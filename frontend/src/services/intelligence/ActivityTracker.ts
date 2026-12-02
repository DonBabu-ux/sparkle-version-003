import { identityManager } from './IdentityManager';
import { deviceContextService } from './DeviceContextService';
import { secureEventQueue } from './SecureEventQueue';
import { localBehaviourEngine } from './LocalBehaviourEngine';
import { predictiveBehaviourEngine } from './PredictiveBehaviourEngine';
import { appLifecycleTracker } from './AppLifecycleTracker';
import { navigationIntelligenceService } from './NavigationIntelligenceService';
import { interactionTracker } from './InteractionTracker';
import { sanitizeContentRef, sanitizeMetadata } from './piiSanitizer';
import type { IntelligenceEvent, IntelligenceEventCategory, SyncPriority } from '../../types/intelligence';
import { logger } from '../../utils/logger';

export interface RecordActivityInput {
  category: IntelligenceEventCategory;
  eventType: string;
  feature: string;
  contentRef?: string;
  durationMs?: number;
  success?: boolean;
  metadata?: Record<string, unknown>;
  priority?: SyncPriority;
}

/**
 * ActivityTracker — central coordinator for all Sparkle Local-First User Intelligence.
 * Never throws or blocks normal Sparkle UI/network features.
 */
class ActivityTrackerService {
  private accountUserId: string | null = null;
  private initialized = false;
  private onBackgroundSyncHook: (() => void) | null = null;

  public async init(params: {
    userId?: string | null;
    onBackgroundSync?: () => void;
    onForegroundResume?: () => void;
  }): Promise<void> {
    this.accountUserId = params.userId || null;
    if (params.onBackgroundSync) this.onBackgroundSyncHook = params.onBackgroundSync;

    if (this.initialized) return;
    this.initialized = true;

    try {
      await deviceContextService.init();
      const identity = identityManager.getIdentity(this.accountUserId);
      await localBehaviourEngine.ensureLoaded(identity.userIntelligenceId);
      await secureEventQueue.ensureLoaded();

      if (this.accountUserId) {
        void identityManager.ensureServerRegistration(this.accountUserId);
      }

      navigationIntelligenceService.bindEmitter((ev) => {
        void this.record({
          category: 'navigation',
          eventType: ev.eventType,
          feature: ev.feature,
          durationMs: ev.durationMs,
          success: ev.success,
          metadata: ev.metadata,
        });
      });

      interactionTracker.bindEmitter((ev) => {
        void this.record({
          category: ev.category,
          eventType: ev.eventType,
          feature: ev.feature,
          contentRef: ev.contentRef,
          durationMs: ev.durationMs,
          success: ev.success,
          metadata: ev.metadata,
          priority: ev.category === 'performance' || ev.success === false ? 'health' : 'recent',
        });
      });

      await appLifecycleTracker.init({
        emit: (ev) => {
          void this.record({
            category: 'lifecycle',
            eventType: ev.eventType,
            feature: ev.feature,
            durationMs: ev.durationMs,
            metadata: ev.metadata,
            priority: 'summary',
          });
        },
        onForeground: () => {
          predictiveBehaviourEngine.computePredictions();
          params.onForegroundResume?.();
        },
        onBackground: () => {
          void this.flushAll();
          this.onBackgroundSyncHook?.();
        },
      });
    } catch (err) {
      // Intelligence subsystem failures must NEVER affect normal app startup
      logger.debug('[ActivityTracker] Non-fatal init issue:', (err as Error)?.message);
    }
  }

  public setAuthenticatedUser(userId: string | null): void {
    this.accountUserId = userId;
    if (userId) {
      const uid = identityManager.getUserIntelligenceId(userId);
      void localBehaviourEngine.ensureLoaded(uid);
      void identityManager.ensureServerRegistration(userId);
    }
  }

  public async record(input: RecordActivityInput): Promise<void> {
    try {
      const privacy = secureEventQueue.getPrivacySettings();
      if (!privacy.analyticsEnabled) return;

      const ctx = deviceContextService.getSnapshot();
      // Respect critical battery safeguard: suspend non-essential analytics processing
      if (ctx.isCriticalBattery && input.priority !== 'health') {
        return;
      }

      const id = identityManager.getIdentity(this.accountUserId);
      const ev: IntelligenceEvent = {
        eventId: identityManager.generateEventId(),
        userIntelligenceId: id.userIntelligenceId,
        deviceIntelligenceId: id.deviceIntelligenceId,
        sessionId: id.sessionId,
        category: input.category,
        eventType: input.eventType.slice(0, 64),
        feature: input.feature.slice(0, 64),
        contentRef: sanitizeContentRef(input.contentRef),
        durationMs: typeof input.durationMs === 'number' ? Math.max(0, Math.round(input.durationMs)) : undefined,
        success: input.success,
        metadata: sanitizeMetadata(input.metadata),
        context: {
          batteryLevel: ctx.batteryLevel,
          isCharging: ctx.isCharging,
          batterySaver: ctx.batterySaver,
          networkTransport: ctx.networkTransport,
          networkQuality: ctx.networkQuality,
          perfClass: ctx.perfClass,
        },
        schemaVersion: '1.0',
        priority: input.priority || 'recent',
        timestamp: Date.now(),
      };

      await secureEventQueue.enqueueEvent(ev);
      await localBehaviourEngine.processEvent(ev);
    } catch {
      // Silent by design: telemetry never interrupts UI
    }
  }

  public async flushAll(): Promise<void> {
    try {
      await secureEventQueue.flushToEncryptedVault();
      await localBehaviourEngine.flush();
      predictiveBehaviourEngine.computePredictions();
    } catch {
      // ignore
    }
  }
}

export const activityTracker = new ActivityTrackerService();
export default activityTracker;
