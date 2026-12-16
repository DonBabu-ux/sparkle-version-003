import { type PluginListenerHandle } from '@capacitor/core';
import { registerPluginOnce } from '../../utils/pluginRegistry';

export interface NativeDeviceContextPayload {
  timestamp: number;
  batteryLevel: number;
  isCharging: boolean;
  chargingSource: 'ac' | 'usb' | 'wireless' | 'none';
  batterySaver: boolean;
  isLowBattery: boolean;
  isCriticalBattery: boolean;
  thermalState: 'nominal' | 'light' | 'moderate' | 'severe';
  networkTransport: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'offline';
  isMetered: boolean;
  totalMemoryMb: number;
  availableMemoryMb: number;
  isLowMemory: boolean;
  perfClass: 'low' | 'mid' | 'high';
}

export type NotificationVolumeCategory = 'MUTED' | 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN';
export type AudioRouteCategory = 'BLUETOOTH_AUDIO' | 'WIRED_HEADPHONES' | 'BUILT_IN_SPEAKER' | 'OTHER_AUDIO_ROUTE' | 'UNKNOWN';

export interface NativeNotificationContextSnapshot {
  timestamp: number;
  androidVersion: string;
  notificationVolumeCategory: NotificationVolumeCategory;
  audioRouteCategory: AudioRouteCategory;
  contextConfidence: 'high' | 'partial' | 'low';
}

export interface NativeLifecycleSignal {
  event: 'screen_off' | 'screen_on' | 'device_unlocked';
  timestamp: number;
}

export interface SparkleIntelligencePluginInterface {
  getDeviceContext(): Promise<NativeDeviceContextPayload>;
  getNotificationContextSnapshot(): Promise<NativeNotificationContextSnapshot>;
  getEncryptionStatus(): Promise<{
    keystoreBacked: boolean;
    algorithm: string;
    keyVersion: number;
    privateStorageDir: string;
  }>;
  putEncryptedRecords(options: { records: unknown[] }): Promise<{ saved: number; keyVersion: number }>;
  getEncryptedRecords(): Promise<{ records: unknown[]; keyVersion: number }>;
  removeEncryptedRecords(options: { ids: string[] }): Promise<void>;
  rotateLocalKey(): Promise<{ keyVersion: number }>;
  purgeLocalIntelligence(): Promise<void>;
  stageEncryptedBatch(options: {
    batchId: string;
    envelopeJson: string;
    ingestUrl: string;
    authToken: string;
    deviceIntelligenceId: string;
    wifiOnly: boolean;
    requireCharging: boolean;
  }): Promise<{ staged: boolean; workEnqueued: boolean }>;
  listStagedBatchIds(): Promise<{ batchIds: string[] }>;
  hasUsageAccessPermission(): Promise<{ granted: boolean }>;
  requestUsageAccessPermission(): Promise<void>;
  getAggregatedUsageSummary(): Promise<{
    granted: boolean;
    windowHours?: number;
    nonSparkleForegroundMinutes?: number;
    sparkleForegroundMinutes?: number;
    distinctActiveBuckets?: number;
  }>;
  addListener(
    eventName: 'deviceContextChanged',
    listenerFunc: (data: NativeDeviceContextPayload) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'lifecycleSignal',
    listenerFunc: (data: NativeLifecycleSignal) => void
  ): Promise<PluginListenerHandle>;
}

export const SparkleIntelligenceNative = registerPluginOnce<SparkleIntelligencePluginInterface>('SparkleIntelligence');
