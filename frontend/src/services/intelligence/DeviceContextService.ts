import { Capacitor } from '@capacitor/core';
import {
  SparkleIntelligenceNative,
  type NativeDeviceContextPayload,
  type NotificationVolumeCategory,
  type AudioRouteCategory,
} from './SparkleIntelligenceBridge';
import { useNetworkStore } from '../../store/networkStore';
import type {
  DeviceContextSnapshot,
  DevicePerfClass,
  NetworkQualityClass,
  NetworkTransport,
  ThermalClass,
} from '../../types/intelligence';
import { logger } from '../../utils/logger';

export interface AdaptiveDataPolicy {
  allowVideoPreload: boolean;
  preferLightweightPreviews: boolean;
  allowOptionalPrefetch: boolean;
  allowMediaDownloads: boolean;
  maxSyncBatchEvents: number;
  suspendNonEssentialAnalytics: boolean;
  throttleBackgroundSync: boolean;
  preferredMediaQuality: 'low' | 'standard' | 'high';
}

type ContextListener = (snapshot: DeviceContextSnapshot) => void;

/**
 * DeviceContextService & NetworkIntelligenceService (unified reactive monitor)
 *
 * Uses Android native BroadcastReceivers (BatteryManager, PowerManager, ConnectivityManager)
 * when running in Capacitor Android, and Web Battery Status + Network Information APIs
 * in browsers — zero continuous battery polling loops.
 */
class DeviceContextManager {
  private snapshot: DeviceContextSnapshot = {
    timestamp: Date.now(),
    batteryLevel: -1,
    isCharging: false,
    chargingSource: 'none',
    batterySaver: false,
    isLowBattery: false,
    isCriticalBattery: false,
    thermalState: 'nominal',
    networkTransport: typeof navigator !== 'undefined' && navigator.onLine ? 'unknown' : 'offline',
    isMetered: false,
    effectiveType: 'unknown',
    saveData: false,
    networkQuality: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'strong',
    estimatedBandwidthMbps: null,
    avgLatencyMs: null,
    failedRequestsCount: 0,
    failedUploadsCount: 0,
    perfClass: 'mid',
    totalMemoryMb: 0,
    availableMemoryMb: 0,
    isLowMemory: false,
  };

  private latencySamples: number[] = [];
  private listeners = new Set<ContextListener>();
  private initialized = false;

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (Capacitor.isNativePlatform()) {
      try {
        const nativeSnap = await SparkleIntelligenceNative.getDeviceContext();
        this.mergeNativePayload(nativeSnap);

        await SparkleIntelligenceNative.addListener('deviceContextChanged', (payload) => {
          this.mergeNativePayload(payload);
        });
      } catch (err) {
        logger.debug('[DeviceContextService] Native bridge unavailable, using web fallback:', (err as Error)?.message);
      }
    }

    this.attachWebListeners();
  }

  private mergeNativePayload(p: NativeDeviceContextPayload): void {
    const netStore = useNetworkStore.getState();
    const transport: NetworkTransport = p.networkTransport || (netStore.isOffline ? 'offline' : 'unknown');
    this.snapshot = {
      ...this.snapshot,
      timestamp: p.timestamp || Date.now(),
      batteryLevel: p.batteryLevel,
      isCharging: p.isCharging,
      chargingSource: p.chargingSource,
      batterySaver: p.batterySaver,
      isLowBattery: p.isLowBattery,
      isCriticalBattery: p.isCriticalBattery,
      thermalState: (p.thermalState || 'nominal') as ThermalClass,
      networkTransport: transport,
      isMetered: p.isMetered,
      networkQuality: transport === 'offline' ? 'offline' : (netStore.quality as NetworkQualityClass),
      perfClass: (p.perfClass || 'mid') as DevicePerfClass,
      totalMemoryMb: p.totalMemoryMb,
      availableMemoryMb: p.availableMemoryMb,
      isLowMemory: p.isLowMemory,
    };
    this.emit();
  }

  private attachWebListeners(): void {
    if (typeof window === 'undefined') return;

    const syncNet = () => {
      const conn = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
      const online = navigator.onLine;
      const netState = useNetworkStore.getState();

      let transport: NetworkTransport = this.snapshot.networkTransport;
      if (!online) {
        transport = 'offline';
      } else if (conn?.type === 'wifi' || conn?.type === 'ethernet') {
        transport = conn.type;
      } else if (conn?.type === 'cellular') {
        transport = 'cellular';
      } else if (transport === 'offline') {
        transport = conn?.saveData ? 'cellular' : 'unknown';
      }

      const downlink = typeof conn?.downlink === 'number' ? conn.downlink : null;
      const effectiveType = typeof conn?.effectiveType === 'string' ? conn.effectiveType : 'unknown';
      this.snapshot = {
        ...this.snapshot,
        timestamp: Date.now(),
        networkTransport: transport,
        isMetered: Boolean(conn?.saveData || transport === 'cellular'),
        effectiveType,
        saveData: Boolean(conn?.saveData),
        networkQuality: !online ? 'offline' : (netState.quality as NetworkQualityClass),
        estimatedBandwidthMbps: downlink,
      };
      this.emit();
    };

    window.addEventListener('online', syncNet);
    window.addEventListener('offline', syncNet);
    const conn = (navigator as any).connection;
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', syncNet);
    }
    syncNet();

    // Event-driven Web Battery API when supported (non-polling)
    if (typeof (navigator as any).getBattery === 'function') {
      (navigator as any)
        .getBattery()
        .then((battery: any) => {
          const updateBat = () => {
            const level = Math.round((battery.level ?? 1) * 100);
            this.snapshot = {
              ...this.snapshot,
              timestamp: Date.now(),
              batteryLevel: level,
              isCharging: Boolean(battery.charging),
              chargingSource: battery.charging ? 'ac' : 'none',
              isLowBattery: level <= 15,
              isCriticalBattery: level <= 5,
            };
            this.emit();
          };
          updateBat();
          battery.addEventListener('levelchange', updateBat);
          battery.addEventListener('chargingchange', updateBat);
        })
        .catch(() => {});
    }

    // Approximate Web perf class via deviceMemory if present
    const dm = (navigator as any).deviceMemory;
    if (typeof dm === 'number') {
      const perfClass: DevicePerfClass = dm >= 6 ? 'high' : dm <= 3 ? 'low' : 'mid';
      this.snapshot = { ...this.snapshot, perfClass, totalMemoryMb: dm * 1024 };
    }
  }

  public recordNetworkLatency(durationMs: number, failed = false): void {
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      this.latencySamples.push(durationMs);
      if (this.latencySamples.length > 30) this.latencySamples.shift();
      const sum = this.latencySamples.reduce((a, b) => a + b, 0);
      this.snapshot.avgLatencyMs = Math.round(sum / this.latencySamples.length);
    }
    if (failed) {
      this.snapshot.failedRequestsCount += 1;
    }
    this.snapshot.timestamp = Date.now();
  }

  public recordUploadFailure(): void {
    this.snapshot.failedUploadsCount += 1;
    this.snapshot.timestamp = Date.now();
  }

  public getSnapshot(): DeviceContextSnapshot {
    return { ...this.snapshot };
  }

  public getAdaptiveDataPolicy(userSettings?: { dataSaving?: boolean; allowMobileSync?: boolean }): AdaptiveDataPolicy {
    const s = this.snapshot;
    const isOffline = s.networkTransport === 'offline' || s.networkQuality === 'offline';
    const isWifi = s.networkTransport === 'wifi' || s.networkTransport === 'ethernet';
    const isCellular = s.networkTransport === 'cellular' || s.isMetered;
    const conservePower = s.isLowBattery || s.isCriticalBattery || s.batterySaver || s.thermalState === 'severe';
    const conserveData = Boolean(userSettings?.dataSaving) || isCellular || s.networkQuality === 'weak' || s.networkQuality === 'unstable';

    if (s.isCriticalBattery) {
      return {
        allowVideoPreload: false,
        preferLightweightPreviews: true,
        allowOptionalPrefetch: false,
        allowMediaDownloads: false,
        maxSyncBatchEvents: 0,
        suspendNonEssentialAnalytics: true,
        throttleBackgroundSync: true,
        preferredMediaQuality: 'low',
      };
    }

    return {
      allowVideoPreload: !isOffline && isWifi && !conservePower && !conserveData,
      preferLightweightPreviews: isCellular || conservePower || s.perfClass === 'low' || s.isLowMemory,
      allowOptionalPrefetch: !isOffline && (isWifi || (s.isCharging && !conserveData)) && !conservePower && !s.isLowMemory,
      allowMediaDownloads: !isOffline && (!conserveData || s.isCharging),
      maxSyncBatchEvents: isWifi && s.isCharging ? 100 : isWifi ? 50 : isCellular && s.isCharging ? 25 : 0,
      suspendNonEssentialAnalytics: s.batterySaver && s.isLowBattery,
      throttleBackgroundSync: conservePower || isCellular || isOffline,
      preferredMediaQuality: conserveData || s.perfClass === 'low' ? 'low' : isWifi && !conservePower ? 'high' : 'standard',
    };
  }

  /**
   * Snapshot-only coarse device context at notification interaction time.
   * Unavailable or restricted signals safely resolve to 'UNKNOWN'.
   */
  public async getNotificationContextSnapshot(): Promise<{
    notificationVolumeCategory: NotificationVolumeCategory;
    audioRouteCategory: AudioRouteCategory;
    networkCategory: 'WIFI' | 'MOBILE_DATA' | 'OFFLINE' | 'LOW_CONNECTIVITY' | 'UNKNOWN';
    androidVersion: string | null;
    contextConfidence: 'high' | 'partial' | 'low';
  }> {
    const snap = this.getSnapshot();
    let networkCategory: 'WIFI' | 'MOBILE_DATA' | 'OFFLINE' | 'LOW_CONNECTIVITY' | 'UNKNOWN' = 'UNKNOWN';
    if (snap.networkQuality === 'offline' || snap.networkTransport === 'offline') {
      networkCategory = 'OFFLINE';
    } else if (snap.networkQuality === 'weak' || snap.networkQuality === 'unstable') {
      // 'weak' / 'unstable' are the only degraded classes NetworkQualityClass
      // defines (see NetworkStatusProvider's 2g/3g mapping); comparing against
      // a 'poor' class that no producer can emit left LOW_CONNECTIVITY dead.
      networkCategory = 'LOW_CONNECTIVITY';
    } else if (snap.networkTransport === 'wifi') {
      networkCategory = 'WIFI';
    } else if (snap.networkTransport === 'cellular') {
      networkCategory = 'MOBILE_DATA';
    }

    if (Capacitor.isNativePlatform()) {
      try {
        const nativeCtx = await SparkleIntelligenceNative.getNotificationContextSnapshot();
        return {
          notificationVolumeCategory: nativeCtx.notificationVolumeCategory || 'UNKNOWN',
          audioRouteCategory: nativeCtx.audioRouteCategory || 'UNKNOWN',
          networkCategory,
          androidVersion: nativeCtx.androidVersion || null,
          contextConfidence: nativeCtx.contextConfidence || 'low',
        };
      } catch {
        // Fallback to UNKNOWN if native call is unavailable
      }
    }

    return {
      notificationVolumeCategory: 'UNKNOWN',
      audioRouteCategory: 'UNKNOWN',
      networkCategory,
      androidVersion: null,
      contextConfidence: networkCategory === 'UNKNOWN' ? 'low' : 'partial',
    };
  }

  public subscribe(listener: ContextListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {
        // ignore observer exceptions
      }
    });
  }
}

export const deviceContextService = new DeviceContextManager();
export const networkIntelligenceService = deviceContextService;
export default deviceContextService;
