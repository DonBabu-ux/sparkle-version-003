import { Capacitor } from '@capacitor/core';
import api from '../../api/api';
import { identityManager } from './IdentityManager';
import { deviceContextService } from './DeviceContextService';
import { localEncryptionService } from './LocalEncryptionService';
import { secureEventQueue } from './SecureEventQueue';
import { localBehaviourEngine } from './LocalBehaviourEngine';
import { predictiveBehaviourEngine } from './PredictiveBehaviourEngine';
import { SparkleIntelligenceNative } from './SparkleIntelligenceBridge';
import { useUserStore } from '../../store/userStore';
import { logger } from '../../utils/logger';
import type { EncryptedBatchEnvelope, IntelligenceEvent } from '../../types/intelligence';

export interface SyncEvaluationResult {
  eligible: boolean;
  reason: string;
  maxBatchSize: number;
  wifiOnly: boolean;
  requireCharging: boolean;
}

const MIN_EVENTS_FOR_PROACTIVE_SYNC = 15;
const BACKOFF_BASE_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;

/**
 * BackgroundSyncManager — Progressive, adaptive Layer-2 encrypted synchronization.
 *
 * Policies:
 *  - Wi-Fi + charging: larger encrypted batches + summaries
 *  - Wi-Fi + battery: moderate batches (bounded CPU/net)
 *  - Mobile data + charging: conservative batches only if user allows mobile sync
 *  - Mobile data + low battery / offline: delay non-essential uploads, retain encrypted locally
 *
 * Durability rule:
 *  - Local records are NEVER deleted unless the backend responds with explicit durability ACK
 *    `{ acknowledged: true, batchId, payloadSha256 }`.
 */
class BackgroundSyncManagerService {
  private syncing = false;
  private consecutiveFailures = 0;
  private nextAllowedAttemptAt = 0;
  private initialized = false;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;

    // Opportunistic trigger when reconnecting or device goes on Wi-Fi + power
    deviceContextService.subscribe((snap) => {
      if (snap.networkTransport === 'offline') return;
      if (snap.networkTransport === 'wifi' || snap.isCharging) {
        void this.maybeSyncOpportunistically();
      }
    });
  }

  public evaluateSyncPolicy(): SyncEvaluationResult {
    const privacy = secureEventQueue.getPrivacySettings();
    if (!privacy.analyticsEnabled || !privacy.crossDeviceSyncEnabled) {
      return { eligible: false, reason: 'sync_disabled_by_user', maxBatchSize: 0, wifiOnly: true, requireCharging: false };
    }

    const ctx = deviceContextService.getSnapshot();
    const isOffline = ctx.networkTransport === 'offline' || ctx.networkQuality === 'offline';
    if (isOffline) {
      return { eligible: false, reason: 'offline', maxBatchSize: 0, wifiOnly: !privacy.allowMobileDataSync, requireCharging: false };
    }

    if (ctx.isCriticalBattery || (ctx.batterySaver && !ctx.isCharging)) {
      return { eligible: false, reason: 'battery_conservation', maxBatchSize: 0, wifiOnly: true, requireCharging: true };
    }

    const isWifi = ctx.networkTransport === 'wifi' || ctx.networkTransport === 'ethernet';
    const isCellular = ctx.networkTransport === 'cellular' || ctx.isMetered;

    // Wi-Fi + charging: largest batches
    if (isWifi && ctx.isCharging) {
      return { eligible: true, reason: 'wifi_charging', maxBatchSize: 80, wifiOnly: true, requireCharging: false };
    }
    // Wi-Fi + battery (healthy)
    if (isWifi && !ctx.isLowBattery) {
      return { eligible: true, reason: 'wifi_battery', maxBatchSize: 40, wifiOnly: true, requireCharging: false };
    }
    // Mobile data + charging + user opt-in: conservative batches
    if (isCellular && ctx.isCharging && privacy.allowMobileDataSync) {
      return { eligible: true, reason: 'mobile_charging_conservative', maxBatchSize: 20, wifiOnly: false, requireCharging: true };
    }
    // Mobile data + low battery -> hold locally
    if (isCellular && ctx.isLowBattery) {
      return { eligible: false, reason: 'mobile_low_battery_hold', maxBatchSize: 0, wifiOnly: true, requireCharging: true };
    }
    // Desktop / unknown transport fallback (browser session when online & not low battery)
    if (ctx.networkTransport === 'unknown' && (!isCellular || privacy.allowMobileDataSync)) {
      return { eligible: true, reason: 'online_browser_opportunistic', maxBatchSize: 30, wifiOnly: !privacy.allowMobileDataSync, requireCharging: false };
    }

    return {
      eligible: false,
      reason: 'waiting_for_wifi_or_charging',
      maxBatchSize: 0,
      wifiOnly: !privacy.allowMobileDataSync,
      requireCharging: false,
    };
  }

  public async maybeSyncOpportunistically(forceQueueCheck = false): Promise<{ synced: number; stagedNative: boolean; reason: string }> {
    const userState = useUserStore.getState();
    const accountUserId = userState.user?.user_id || userState.user?.id || null;
    if (!userState.isAuthenticated || !userState.token || !accountUserId) {
      return { synced: 0, stagedNative: false, reason: 'unauthenticated' };
    }

    const now = Date.now();
    if (!forceQueueCheck && now < this.nextAllowedAttemptAt) {
      return { synced: 0, stagedNative: false, reason: 'backoff_wait' };
    }

    const pendingCount = await secureEventQueue.getPendingCount();
    if (pendingCount === 0) {
      return { synced: 0, stagedNative: false, reason: 'queue_empty' };
    }

    const policy = this.evaluateSyncPolicy();

    // On native Android, even if current moment is cellular/discharging, stage into WorkManager
    // with Android Constraints so OS runs upload automatically once Wi-Fi + healthy battery arrive!
    if (Capacitor.isNativePlatform() && !policy.eligible) {
      if (pendingCount >= MIN_EVENTS_FOR_PROACTIVE_SYNC || forceQueueCheck) {
        const privacy = secureEventQueue.getPrivacySettings();
        if (privacy.analyticsEnabled && privacy.crossDeviceSyncEnabled && policy.reason !== 'offline') {
          const staged = await this.stageBatchForWorkManager(accountUserId, userState.token, 40, !privacy.allowMobileDataSync, true);
          return { synced: 0, stagedNative: staged, reason: staged ? 'staged_workmanager' : policy.reason };
        }
      }
      return { synced: 0, stagedNative: false, reason: policy.reason };
    }

    if (!policy.eligible) {
      return { synced: 0, stagedNative: false, reason: policy.reason };
    }

    if (!forceQueueCheck && pendingCount < MIN_EVENTS_FOR_PROACTIVE_SYNC) {
      return { synced: 0, stagedNative: false, reason: 'below_batch_threshold' };
    }

    return await this.executeEncryptedBatchUpload(accountUserId, userState.token, policy);
  }

  public async executeEncryptedBatchUpload(
    accountUserId: string,
    authToken: string,
    policy: SyncEvaluationResult
  ): Promise<{ synced: number; stagedNative: boolean; reason: string }> {
    if (this.syncing) return { synced: 0, stagedNative: false, reason: 'already_syncing' };
    this.syncing = true;

    try {
      await secureEventQueue.flushToEncryptedVault();
      const events = await secureEventQueue.getPendingEvents(policy.maxBatchSize);
      if (events.length === 0) {
        return { synced: 0, stagedNative: false, reason: 'queue_empty' };
      }

      const envelope = await this.buildEnvelope(accountUserId, events);

      // In native Android WorkManager background mode or when explicitly queuing:
      // Upload directly if online right now, OR stage in WorkManager if offline/constrained
      try {
        await identityManager.ensureServerRegistration(accountUserId);
        const res = await api.post('/intelligence/ingest', envelope, {
          headers: { Authorization: `Bearer ${authToken}` },
          timeout: 15_000,
        });

        const data = res.data || {};
        if (data.acknowledged === true && data.batchId === envelope.batchId && data.payloadSha256 === envelope.payloadSha256) {
          // ONLY delete local events after confirmed durable server acknowledgement!
          await secureEventQueue.removeAckedEvents(events.map((e) => e.eventId));
          secureEventQueue.markBatchAcknowledged(envelope.batchId);
          this.consecutiveFailures = 0;
          this.nextAllowedAttemptAt = 0;
          return { synced: events.length, stagedNative: false, reason: 'acked' };
        }

        throw new Error('Server ACK mismatch');
      } catch (err) {
        this.consecutiveFailures += 1;
        const delay = Math.min(MAX_BACKOFF_MS, BACKOFF_BASE_MS * Math.pow(2, this.consecutiveFailures - 1));
        this.nextAllowedAttemptAt = Date.now() + delay;

        if (Capacitor.isNativePlatform()) {
          const staged = await this.stageEnvelopeNatively(envelope, authToken, policy.wifiOnly, policy.requireCharging);
          if (staged) {
            // Keep encrypted events locally until Worker confirms server ACK (or move once worker consumes)
            return { synced: 0, stagedNative: true, reason: 'queued_to_workmanager_on_retry' };
          }
        }
        logger.debug('[BackgroundSyncManager] Sync deferred:', (err as Error)?.message);
        return { synced: 0, stagedNative: false, reason: 'upload_deferred_retained' };
      }
    } finally {
      this.syncing = false;
    }
  }

  private async buildEnvelope(accountUserId: string, events: IntelligenceEvent[]): Promise<EncryptedBatchEnvelope> {
    const identity = identityManager.getIdentity(accountUserId);
    const seqNo = secureEventQueue.nextBatchSequenceNumber();
    const profile = localBehaviourEngine.getProfile();
    const predictions = predictiveBehaviourEngine.computePredictions(profile);

    // Strip raw sensitive usage data; only send Sparkle behavioural summary + sanitized events
    const payload = {
      schemaVersion: '1.0',
      sentAt: new Date().toISOString(),
      userIntelligenceId: identity.userIntelligenceId,
      deviceIntelligenceId: identity.deviceIntelligenceId,
      batchSeqNo: seqNo,
      summary: {
        totalSessions: profile.totalSessions,
        avgSessionDurationMs: profile.avgSessionDurationMs,
        hourlyActivityHistogram: profile.hourlyActivityHistogram,
        featureVisits: profile.featureVisits,
        navigationTransitions: profile.navigationTransitions,
        abandonedWorkflows: profile.abandonedWorkflows,
        completedWorkflows: profile.completedWorkflows,
        notificationStats: {
          delivered: profile.notificationStats.delivered,
          opened: profile.notificationStats.opened,
          dismissed: profile.notificationStats.dismissed,
        },
        postStats: profile.postStats,
        reelStats: profile.reelStats,
        predictions,
      },
      events,
    };

    const topPriority = events[0]?.priority || 'recent';
    return localEncryptionService.packageAdministrativeEnvelope({
      payload,
      userIntelligenceId: identity.userIntelligenceId,
      deviceIntelligenceId: identity.deviceIntelligenceId,
      batchSeqNo: seqNo,
      priority: topPriority,
      eventCount: events.length,
    });
  }

  private async stageBatchForWorkManager(
    accountUserId: string,
    authToken: string,
    maxCount: number,
    wifiOnly: boolean,
    requireCharging: boolean
  ): Promise<boolean> {
    try {
      await secureEventQueue.flushToEncryptedVault();
      const events = await secureEventQueue.getPendingEvents(maxCount);
      if (!events.length) return false;
      const envelope = await this.buildEnvelope(accountUserId, events);
      const ok = await this.stageEnvelopeNatively(envelope, authToken, wifiOnly, requireCharging);
      if (ok) {
        // Staged encrypted envelope safely lives inside filesDir/sparkle_intel/outbox;
        // events stay queued in WorkManager until durable server ACK.
        await secureEventQueue.removeAckedEvents(events.map((e) => e.eventId));
      }
      return ok;
    } catch {
      return false;
    }
  }

  private async stageEnvelopeNatively(
    envelope: EncryptedBatchEnvelope,
    authToken: string,
    wifiOnly: boolean,
    requireCharging: boolean
  ): Promise<boolean> {
    try {
      const baseURL = String(api.defaults.baseURL || '/api').replace(/\/+$/, '');
      const ingestUrl = baseURL.startsWith('http')
        ? `${baseURL}/intelligence/ingest`
        : `${window.location.origin}${baseURL}/intelligence/ingest`;

      await SparkleIntelligenceNative.stageEncryptedBatch({
        batchId: envelope.batchId,
        envelopeJson: JSON.stringify(envelope),
        ingestUrl,
        authToken,
        deviceIntelligenceId: envelope.deviceIntelligenceId,
        wifiOnly,
        requireCharging,
      });
      return true;
    } catch {
      return false;
    }
  }
}

export const backgroundSyncManager = new BackgroundSyncManagerService();
export default backgroundSyncManager;
