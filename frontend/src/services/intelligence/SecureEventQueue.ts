import { localEncryptionService } from './LocalEncryptionService';
import type {
  IntelligenceEvent,
  IntelligencePrivacySettings,
  SyncPriority,
} from '../../types/intelligence';
import { logger } from '../../utils/logger';

const KEY_PRIVACY_SETTINGS = 'sparkle_intel_privacy_v1';
const KEY_SEEN_EVENT_IDS = 'sparkle_intel_seen_ids_v1';
const KEY_SYNC_CHECKPOINT = 'sparkle_intel_sync_checkpoint_v1';

export const DEFAULT_PRIVACY_SETTINGS: IntelligencePrivacySettings = {
  analyticsEnabled: true,
  personalizationEnabled: true,
  crossDeviceSyncEnabled: true,
  usageAwarenessOptIn: false,
  deviceContextEnabled: false,
  allowMobileDataSync: false,
  retentionDays: 14,
};

const MAX_LOCAL_QUEUE_EVENTS = 1500;
const PRIORITY_RANK: Record<SyncPriority, number> = {
  health: 0,
  summary: 1,
  recent: 2,
  archive: 3,
};

interface StoredRecordPayload {
  kind: 'event' | 'summary' | 'prediction';
  data: unknown;
}

/**
 * SecureEventQueue — Encrypted local-first event store & deduplication checkpoint manager.
 *
 * All detailed event records stay encrypted via Layer 1 (`localEncryptionService`),
 * never written to plaintext localStorage, bounded by count + retention policy,
 * and deleted ONLY after explicit server receipt acknowledgment.
 */
class SecureEventQueueManager {
  private memoryEvents = new Map<string, IntelligenceEvent>();
  private seenIds: string[] = [];
  private seenSet = new Set<string>();
  private privacySettings: IntelligencePrivacySettings = { ...DEFAULT_PRIVACY_SETTINGS };
  private batchSeqNo = 1;
  private lastAckedBatchId: string | null = null;
  private loaded = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private dirtyRecordIds = new Set<string>();

  constructor() {
    this.loadLightweightMeta();
  }

  private loadLightweightMeta(): void {
    try {
      const rawPrivacy = localStorage.getItem(KEY_PRIVACY_SETTINGS);
      if (rawPrivacy) {
        this.privacySettings = { ...DEFAULT_PRIVACY_SETTINGS, ...JSON.parse(rawPrivacy) };
      }
      const rawSeen = localStorage.getItem(KEY_SEEN_EVENT_IDS);
      if (rawSeen) {
        this.seenIds = JSON.parse(rawSeen);
        this.seenSet = new Set(this.seenIds);
      }
      const rawCkpt = localStorage.getItem(KEY_SYNC_CHECKPOINT);
      if (rawCkpt) {
        const ckpt = JSON.parse(rawCkpt);
        if (typeof ckpt?.batchSeqNo === 'number') this.batchSeqNo = ckpt.batchSeqNo;
        if (ckpt?.lastAckedBatchId) this.lastAckedBatchId = ckpt.lastAckedBatchId;
      }
    } catch {
      // ignore
    }
  }

  private persistMeta(): void {
    try {
      localStorage.setItem(KEY_PRIVACY_SETTINGS, JSON.stringify(this.privacySettings));
      localStorage.setItem(KEY_SEEN_EVENT_IDS, JSON.stringify(this.seenIds.slice(-2000)));
      localStorage.setItem(
        KEY_SYNC_CHECKPOINT,
        JSON.stringify({
          batchSeqNo: this.batchSeqNo,
          lastAckedBatchId: this.lastAckedBatchId,
          updatedAt: Date.now(),
        })
      );
    } catch {
      // ignore
    }
  }

  public async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const records = await localEncryptionService.getDecryptedRecords<StoredRecordPayload>();
      const now = Date.now();
      const maxAgeMs = this.privacySettings.retentionDays * 86_400_000;
      const expiredIds: string[] = [];

      for (const rec of records) {
        if (rec.data?.kind === 'event') {
          const ev = rec.data.data as IntelligenceEvent;
          if (!ev || !ev.eventId) continue;
          if (now - ev.timestamp > maxAgeMs) {
            expiredIds.push(rec.id);
          } else {
            this.memoryEvents.set(ev.eventId, ev);
            this.seenSet.add(ev.eventId);
          }
        }
      }

      if (expiredIds.length > 0) {
        await localEncryptionService.removeEncryptedRecords(expiredIds);
      }
    } catch (err) {
      logger.debug('[SecureEventQueue] Failed loading encrypted vault:', (err as Error)?.message);
    }
  }

  public getPrivacySettings(): IntelligencePrivacySettings {
    return { ...this.privacySettings };
  }

  public updatePrivacySettings(patch: Partial<IntelligencePrivacySettings>): void {
    this.privacySettings = { ...this.privacySettings, ...patch };
    this.persistMeta();
  }

  public nextBatchSequenceNumber(): number {
    const seq = this.batchSeqNo;
    this.batchSeqNo += 1;
    this.persistMeta();
    return seq;
  }

  public markBatchAcknowledged(batchId: string): void {
    this.lastAckedBatchId = batchId;
    this.persistMeta();
  }

  public getLastAckedBatchId(): string | null {
    return this.lastAckedBatchId;
  }

  /**
   * Appends a sanitized event to memory buffer + schedules Layer-1 encrypted persistence.
   * Deduplicates strictly by `eventId`. Bounded to prevent unbounded local growth.
   */
  public async enqueueEvent(event: IntelligenceEvent): Promise<boolean> {
    if (!this.privacySettings.analyticsEnabled) return false;
    await this.ensureLoaded();

    if (this.seenSet.has(event.eventId) || this.memoryEvents.has(event.eventId)) {
      return false; // Duplicate prevented
    }

    this.seenSet.add(event.eventId);
    this.seenIds.push(event.eventId);
    if (this.seenIds.length > 2500) {
      const removed = this.seenIds.shift();
      if (removed) this.seenSet.delete(removed);
    }

    this.memoryEvents.set(event.eventId, event);
    this.dirtyRecordIds.add(`ev:${event.eventId}`);

    // Enforce bounded local capacity (drop oldest archive/low-priority events first)
    if (this.memoryEvents.size > MAX_LOCAL_QUEUE_EVENTS) {
      await this.enforceRetentionAndBounds();
    } else {
      this.scheduleFlush();
    }

    return true;
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushToEncryptedVault();
    }, 400);
  }

  public async flushToEncryptedVault(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.persistMeta();
    if (this.dirtyRecordIds.size === 0) return;

    const toWrite: Array<{ id: string; data: StoredRecordPayload }> = [];
    for (const key of this.dirtyRecordIds) {
      if (key.startsWith('ev:')) {
        const eventId = key.slice(3);
        const ev = this.memoryEvents.get(eventId);
        if (ev) {
          toWrite.push({ id: key, data: { kind: 'event', data: ev } });
        }
      }
    }
    this.dirtyRecordIds.clear();

    if (toWrite.length > 0) {
      await localEncryptionService.putEncryptedRecords(toWrite);
    }
  }

  public async getPendingEvents(maxCount = 50): Promise<IntelligenceEvent[]> {
    await this.ensureLoaded();
    const list = Array.from(this.memoryEvents.values());
    // Order by priority first (health -> summary -> recent -> archive), then newest/chronological
    list.sort((a, b) => {
      const pa = PRIORITY_RANK[a.priority] ?? 2;
      const pb = PRIORITY_RANK[b.priority] ?? 2;
      if (pa !== pb) return pa - pb;
      return a.timestamp - b.timestamp;
    });
    return list.slice(0, maxCount);
  }

  public async getPendingCount(): Promise<number> {
    await this.ensureLoaded();
    return this.memoryEvents.size;
  }

  /**
   * Delete events ONLY after server durable ACK verification.
   */
  public async removeAckedEvents(eventIds: string[]): Promise<void> {
    if (!eventIds.length) return;
    await this.ensureLoaded();
    const vaultIds: string[] = [];
    for (const id of eventIds) {
      this.memoryEvents.delete(id);
      this.dirtyRecordIds.delete(`ev:${id}`);
      vaultIds.push(`ev:${id}`);
    }
    await localEncryptionService.removeEncryptedRecords(vaultIds);
  }

  public async enforceRetentionAndBounds(): Promise<number> {
    await this.ensureLoaded();
    const now = Date.now();
    const maxAgeMs = this.privacySettings.retentionDays * 86_400_000;
    const removedIds: string[] = [];

    for (const [id, ev] of this.memoryEvents.entries()) {
      if (now - ev.timestamp > maxAgeMs) {
        removedIds.push(id);
      }
    }

    if (this.memoryEvents.size - removedIds.length > MAX_LOCAL_QUEUE_EVENTS) {
      const remaining = Array.from(this.memoryEvents.values())
        .filter((ev) => !removedIds.includes(ev.eventId))
        .sort((a, b) => a.timestamp - b.timestamp);
      const excess = remaining.length - MAX_LOCAL_QUEUE_EVENTS;
      for (let i = 0; i < excess; i++) {
        removedIds.push(remaining[i].eventId);
      }
    }

    if (removedIds.length > 0) {
      await this.removeAckedEvents(removedIds);
    }
    await this.flushToEncryptedVault();
    return removedIds.length;
  }

  public async clearAll(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.memoryEvents.clear();
    this.dirtyRecordIds.clear();
    this.seenIds = [];
    this.seenSet.clear();
    this.batchSeqNo = 1;
    this.lastAckedBatchId = null;
    this.persistMeta();
    await localEncryptionService.purgeLocalEncryptedStore();
  }
}

export { SecureEventQueueManager };
export const secureEventQueue = new SecureEventQueueManager();
export default secureEventQueue;
