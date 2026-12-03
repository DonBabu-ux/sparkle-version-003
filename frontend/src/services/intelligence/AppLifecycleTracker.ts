import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { identityManager } from './IdentityManager';
import { SparkleIntelligenceNative } from './SparkleIntelligenceBridge';
import type { LifecycleReason } from '../../types/intelligence';

export type LifecycleEmitFn = (event: {
  eventType: string;
  feature: string;
  durationMs?: number;
  metadata?: Record<string, string | number | boolean | null>;
}) => void;

/**
 * AppLifecycleTracker — distinguishes between true intentional exit, app switching,
 * screen locking, incoming call interruption, and OS background suspension.
 */
class AppLifecycleTrackerService {
  private sessionStartedAt = Date.now();
  private lastActiveTimestamp = Date.now();
  private lastBackgroundAt: number | null = null;
  private screenLockedRecently = false;
  private activeCallInterruption = false;
  private emitFn: LifecycleEmitFn | null = null;
  private onBackgroundFlushFn: (() => void) | null = null;
  private onForegroundFn: (() => void) | null = null;
  private initialized = false;
  private handles: PluginListenerHandle[] = [];

  public async init(params: {
    emit: LifecycleEmitFn;
    onForeground?: () => void;
    onBackground?: () => void;
  }): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.emitFn = params.emit;
    this.onForegroundFn = params.onForeground || null;
    this.onBackgroundFlushFn = params.onBackground || null;

    this.sessionStartedAt = Date.now();
    this.lastActiveTimestamp = this.sessionStartedAt;
    this.emitEvent('session_start', 'app_launch');

    if (typeof window !== 'undefined') {
      window.addEventListener('sparkle:incoming_call', () => {
        this.activeCallInterruption = true;
        this.emitEvent('session_interrupted', 'incoming_call_interruption');
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.handleBackground('visibility_hidden');
        } else {
          this.handleForeground('visibility_visible');
        }
      });

      window.addEventListener('pagehide', () => {
        this.handleSessionEnd('user_exit');
      });
    }

    if (Capacitor.isNativePlatform()) {
      try {
        const h1 = await CapApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            this.handleForeground('foreground_resume');
          } else {
            const reason: LifecycleReason = this.screenLockedRecently
              ? 'screen_locked'
              : this.activeCallInterruption
              ? 'incoming_call_interruption'
              : 'background_app_switch';
            this.handleBackground(reason);
          }
        });
        this.handles.push(h1);

        const h2 = await SparkleIntelligenceNative.addListener('lifecycleSignal', (sig) => {
          if (sig.event === 'screen_off') {
            this.screenLockedRecently = true;
            this.emitEvent('device_screen_locked', 'screen_locked');
          } else if (sig.event === 'device_unlocked' || sig.event === 'screen_on') {
            this.screenLockedRecently = false;
            this.emitEvent('device_unlocked', 'screen_unlocked');
          }
        });
        this.handles.push(h2);
      } catch {
        // ignore in web/non-native runtime
      }
    }
  }

  private handleForeground(reason: LifecycleReason): void {
    const now = Date.now();
    const awayDurationMs = this.lastBackgroundAt ? Math.max(0, now - this.lastBackgroundAt) : 0;

    // If user was away > 30 minutes, rotate to a new session
    if (awayDurationMs > 30 * 60 * 1000) {
      this.handleSessionEnd('os_suspend');
      identityManager.rotateSessionId();
      this.sessionStartedAt = now;
      this.emitEvent('session_start', 'foreground_resume', undefined, {
        timeBetweenSessionsMs: awayDurationMs,
      });
    } else {
      this.emitEvent('app_foreground', reason, awayDurationMs > 0 ? awayDurationMs : undefined);
    }

    this.lastActiveTimestamp = now;
    this.lastBackgroundAt = null;
    this.activeCallInterruption = false;
    this.onForegroundFn?.();
  }

  private handleBackground(reason: LifecycleReason): void {
    const now = Date.now();
    this.lastBackgroundAt = now;
    const activeDuration = Math.max(0, now - this.lastActiveTimestamp);
    this.emitEvent('app_background', reason, activeDuration);
    this.onBackgroundFlushFn?.();
  }

  private handleSessionEnd(reason: LifecycleReason): void {
    const duration = Math.max(0, Date.now() - this.sessionStartedAt);
    this.emitEvent('session_end', reason, duration);
  }

  private emitEvent(
    eventType: string,
    reason: LifecycleReason,
    durationMs?: number,
    extraMeta?: Record<string, string | number | boolean | null>
  ): void {
    this.emitFn?.({
      eventType,
      feature: 'app_lifecycle',
      durationMs,
      metadata: { reason, ...(extraMeta || {}) },
    });
  }

  public getLastActiveTimestamp(): number {
    return this.lastActiveTimestamp;
  }
}

export const appLifecycleTracker = new AppLifecycleTrackerService();
export default appLifecycleTracker;
