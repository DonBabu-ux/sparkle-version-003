import { Capacitor } from '@capacitor/core';
import { SparkleIntelligenceNative } from './SparkleIntelligenceBridge';
import type { UsageAwarenessSummary } from '../../types/intelligence';

const KEY_USAGE_SUMMARY = 'sparkle_intel_usage_awareness_local_v1';

/**
 * OptionalUsageAwarenessService — Strictly opt-in Android Usage Access summary.
 *
 * Privacy guarantees:
 *  - Requires explicit user opt-in + Android Settings Usage Access permission.
 *  - Collects ONLY aggregate foreground minutes and active bucket counts.
 *  - Never accesses other apps' messages, screen contents, passwords, or browsing histories.
 *  - Kept strictly local on device; raw cross-app data is NEVER uploaded to the server.
 */
class OptionalUsageAwarenessManager {
  private lastSummary: UsageAwarenessSummary | null = null;

  constructor() {
    this.loadLocal();
  }

  private loadLocal(): void {
    try {
      const raw = localStorage.getItem(KEY_USAGE_SUMMARY);
      if (raw) this.lastSummary = JSON.parse(raw);
    } catch {
      this.lastSummary = null;
    }
  }

  public async hasPermission(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    try {
      const res = await SparkleIntelligenceNative.hasUsageAccessPermission();
      return Boolean(res?.granted);
    } catch {
      return false;
    }
  }

  public async requestPermission(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    await SparkleIntelligenceNative.requestUsageAccessPermission();
  }

  public async refreshLocalSummary(isOptedIn: boolean): Promise<UsageAwarenessSummary | null> {
    if (!isOptedIn || !Capacitor.isNativePlatform()) return null;
    try {
      const res = await SparkleIntelligenceNative.getAggregatedUsageSummary();
      if (!res?.granted) return null;

      const summary: UsageAwarenessSummary = {
        granted: true,
        windowHours: res.windowHours ?? 24,
        nonSparkleForegroundMinutes: res.nonSparkleForegroundMinutes ?? 0,
        sparkleForegroundMinutes: res.sparkleForegroundMinutes ?? 0,
        distinctActiveBuckets: res.distinctActiveBuckets ?? 0,
        capturedAt: Date.now(),
      };
      this.lastSummary = summary;
      try {
        localStorage.setItem(KEY_USAGE_SUMMARY, JSON.stringify(summary));
      } catch {
        // ignore
      }
      return summary;
    } catch {
      return null;
    }
  }

  public getCachedSummary(): UsageAwarenessSummary | null {
    return this.lastSummary ? { ...this.lastSummary } : null;
  }

  public deleteLocalUsageData(): void {
    this.lastSummary = null;
    try {
      localStorage.removeItem(KEY_USAGE_SUMMARY);
    } catch {
      // ignore
    }
  }
}

export const optionalUsageAwarenessService = new OptionalUsageAwarenessManager();
export default optionalUsageAwarenessService;
