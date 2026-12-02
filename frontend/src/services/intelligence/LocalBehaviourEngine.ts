import { localEncryptionService } from './LocalEncryptionService';
import type { BehaviouralProfile, IntelligenceEvent } from '../../types/intelligence';

const PROFILE_RECORD_ID = 'meta:behaviour_profile';

export function createEmptyProfile(userIntelligenceId: string): BehaviouralProfile {
  return {
    userIntelligenceId,
    updatedAt: Date.now(),
    totalSessions: 0,
    sessionsToday: 0,
    sessionsDate: new Date().toISOString().slice(0, 10),
    avgSessionDurationMs: 0,
    lastActiveAt: Date.now(),
    hourlyActivityHistogram: new Array(24).fill(0),
    weeklyActivityHistogram: new Array(7).fill(0),
    featureVisits: {},
    featureTimeMs: {},
    navigationTransitions: {},
    abandonedWorkflows: {},
    completedWorkflows: {},
    contentFormatAffinity: {
      photo: 0,
      video: 0,
      reel: 0,
      story: 0,
      text: 0,
      marketplace: 0,
    },
    notificationStats: {
      delivered: 0,
      opened: 0,
      openedWithin5m: 0,
      openedLater: 0,
      dismissed: 0,
      ignored: 0,
      ewmaResponseSec: 300,
      byCategory: {},
    },
    messageMetaStats: {
      incomingSignals: 0,
      repliedCount: 0,
      ewmaReplyLatencySec: 600,
      conversationRevisits: 0,
      notifOpens: 0,
    },
    postStats: {
      opens: 0,
      likes: 0,
      commentOpens: 0,
      comments: 0,
      shares: 0,
      creatorVisits: 0,
    },
    reelStats: {
      views: 0,
      completions: 0,
      replays: 0,
      likes: 0,
      shares: 0,
      creatorVisits: 0,
      avgWatchDurationSec: 0,
    },
    connectivityStats: {
      wifiSamples: 0,
      cellularSamples: 0,
      offlineSamples: 0,
      lowBatterySamples: 0,
      chargingSamples: 0,
      avgLatencyMs: 0,
    },
    usabilitySignals: {
      dismissedModals: {},
      slowScreens: {},
      failedInteractions: {},
    },
  };
}

/**
 * LocalBehaviourEngine — builds & encrypts a rolling on-device probabilistic
 * behavioural profile from sanitized events. Persists encrypted via Layer 1.
 */
class LocalBehaviourEngineService {
  private profile: BehaviouralProfile = createEmptyProfile('local');
  private loaded = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  public async ensureLoaded(userIntelligenceId: string): Promise<BehaviouralProfile> {
    if (this.loaded && this.profile.userIntelligenceId === userIntelligenceId) {
      return this.profile;
    }
    this.loaded = true;
    try {
      const records = await localEncryptionService.getDecryptedRecords<{ kind: string; data: BehaviouralProfile }>();
      const hit = records.find((r) => r.id === PROFILE_RECORD_ID);
      if (hit?.data?.data && hit.data.data.userIntelligenceId === userIntelligenceId) {
        this.profile = hit.data.data;
        return this.profile;
      }
    } catch {
      // ignore
    }
    this.profile = createEmptyProfile(userIntelligenceId);
    return this.profile;
  }

  public getProfile(): BehaviouralProfile {
    return this.profile;
  }

  public async processEvent(ev: IntelligenceEvent): Promise<void> {
    const p = await this.ensureLoaded(ev.userIntelligenceId);
    const now = new Date(ev.timestamp);
    const todayStr = now.toISOString().slice(0, 10);

    if (p.sessionsDate !== todayStr) {
      p.sessionsDate = todayStr;
      p.sessionsToday = 0;
    }

    p.updatedAt = ev.timestamp;
    p.lastActiveAt = ev.timestamp;
    p.hourlyActivityHistogram[now.getHours()] += 1;
    p.weeklyActivityHistogram[now.getDay()] += 1;

    // Connectivity & battery context rolling tallies
    if (ev.context.networkTransport === 'wifi' || ev.context.networkTransport === 'ethernet') {
      p.connectivityStats.wifiSamples += 1;
    } else if (ev.context.networkTransport === 'cellular') {
      p.connectivityStats.cellularSamples += 1;
    } else if (ev.context.networkTransport === 'offline') {
      p.connectivityStats.offlineSamples += 1;
    }
    if (ev.context.isCharging) p.connectivityStats.chargingSamples += 1;
    if (ev.context.batteryLevel >= 0 && ev.context.batteryLevel <= 15) {
      p.connectivityStats.lowBatterySamples += 1;
    }

    switch (ev.category) {
      case 'lifecycle':
        this.applyLifecycleEvent(p, ev);
        break;
      case 'navigation':
        this.applyNavigationEvent(p, ev);
        break;
      case 'interaction':
        this.applyInteractionEvent(p, ev);
        break;
      case 'notification':
        this.applyNotificationEvent(p, ev);
        break;
      case 'message_meta':
        this.applyMessageMetaEvent(p, ev);
        break;
      case 'performance':
        if (ev.durationMs && ev.durationMs > 2000) {
          p.usabilitySignals.slowScreens[ev.feature] = (p.usabilitySignals.slowScreens[ev.feature] || 0) + 1;
        }
        break;
    }

    if (ev.success === false) {
      p.usabilitySignals.failedInteractions[ev.eventType] =
        (p.usabilitySignals.failedInteractions[ev.eventType] || 0) + 1;
    }

    this.schedulePersist();
  }

  private applyLifecycleEvent(p: BehaviouralProfile, ev: IntelligenceEvent): void {
    if (ev.eventType === 'session_start') {
      p.totalSessions += 1;
      p.sessionsToday += 1;
    } else if (ev.eventType === 'session_end' && typeof ev.durationMs === 'number' && ev.durationMs > 0) {
      const n = Math.max(1, p.totalSessions);
      p.avgSessionDurationMs = Math.round(((p.avgSessionDurationMs * (n - 1)) + ev.durationMs) / n);
    }
  }

  private applyNavigationEvent(p: BehaviouralProfile, ev: IntelligenceEvent): void {
    if (ev.eventType === 'screen_enter') {
      p.featureVisits[ev.feature] = (p.featureVisits[ev.feature] || 0) + 1;
      const prev = ev.metadata?.previousScreen;
      if (typeof prev === 'string' && prev && prev !== ev.feature) {
        const key = `${prev}->${ev.feature}`;
        p.navigationTransitions[key] = (p.navigationTransitions[key] || 0) + 1;
      }
    } else if (ev.eventType === 'screen_exit' && typeof ev.durationMs === 'number') {
      p.featureTimeMs[ev.feature] = (p.featureTimeMs[ev.feature] || 0) + ev.durationMs;
    } else if (ev.eventType === 'workflow_abandoned') {
      p.abandonedWorkflows[ev.feature] = (p.abandonedWorkflows[ev.feature] || 0) + 1;
    } else if (ev.eventType === 'workflow_completed') {
      p.completedWorkflows[ev.feature] = (p.completedWorkflows[ev.feature] || 0) + 1;
    }
  }

  private applyInteractionEvent(p: BehaviouralProfile, ev: IntelligenceEvent): void {
    switch (ev.eventType) {
      case 'post_open':
        p.postStats.opens += 1;
        p.contentFormatAffinity.photo += 0.5;
        break;
      case 'post_like':
        p.postStats.likes += 1;
        break;
      case 'comment_open':
        p.postStats.commentOpens += 1;
        break;
      case 'comment_submit':
        p.postStats.comments += 1;
        break;
      case 'post_share':
        p.postStats.shares += 1;
        break;
      case 'creator_visit':
        if (ev.feature === 'reels') p.reelStats.creatorVisits += 1;
        else p.postStats.creatorVisits += 1;
        break;
      case 'reel_play':
        p.reelStats.views += 1;
        p.contentFormatAffinity.reel += 1;
        break;
      case 'reel_complete': {
        p.reelStats.completions += 1;
        const sec = (ev.durationMs || 0) / 1000;
        const count = Math.max(1, p.reelStats.completions);
        p.reelStats.avgWatchDurationSec = ((p.reelStats.avgWatchDurationSec * (count - 1)) + sec) / count;
        break;
      }
      case 'reel_replay':
        p.reelStats.replays += 1;
        break;
      case 'reel_like':
        p.reelStats.likes += 1;
        break;
      case 'reel_share':
        p.reelStats.shares += 1;
        break;
      case 'story_view':
        p.contentFormatAffinity.story += 1;
        break;
      case 'modal_dismiss': {
        const modalName = String(ev.metadata?.modal || ev.feature || 'unknown');
        p.usabilitySignals.dismissedModals[modalName] =
          (p.usabilitySignals.dismissedModals[modalName] || 0) + 1;
        break;
      }
    }
  }

  private applyNotificationEvent(p: BehaviouralProfile, ev: IntelligenceEvent): void {
    const cat = String(ev.metadata?.notifCategory || 'general');
    if (!p.notificationStats.byCategory[cat]) {
      p.notificationStats.byCategory[cat] = { delivered: 0, opened: 0, dismissed: 0 };
    }
    if (ev.eventType === 'notif_delivered') {
      p.notificationStats.delivered += 1;
      p.notificationStats.byCategory[cat].delivered += 1;
    } else if (ev.eventType === 'notif_opened') {
      p.notificationStats.opened += 1;
      p.notificationStats.byCategory[cat].opened += 1;
      const delaySec = typeof ev.durationMs === 'number' ? ev.durationMs / 1000 : 120;
      if (delaySec <= 300) p.notificationStats.openedWithin5m += 1;
      else p.notificationStats.openedLater += 1;
      p.notificationStats.ewmaResponseSec = 0.3 * delaySec + 0.7 * p.notificationStats.ewmaResponseSec;
    } else if (ev.eventType === 'notif_dismissed') {
      p.notificationStats.dismissed += 1;
      p.notificationStats.byCategory[cat].dismissed += 1;
    } else if (ev.eventType === 'notif_ignored') {
      p.notificationStats.ignored += 1;
    }
  }

  private applyMessageMetaEvent(p: BehaviouralProfile, ev: IntelligenceEvent): void {
    if (ev.eventType === 'message_received_meta') {
      p.messageMetaStats.incomingSignals += 1;
    } else if (ev.eventType === 'message_sent_meta') {
      p.messageMetaStats.repliedCount += 1;
      if (typeof ev.durationMs === 'number' && ev.durationMs > 0) {
        const sec = Math.min(86400, ev.durationMs / 1000);
        p.messageMetaStats.ewmaReplyLatencySec =
          0.3 * sec + 0.7 * p.messageMetaStats.ewmaReplyLatencySec;
      }
    } else if (ev.eventType === 'conversation_revisit') {
      p.messageMetaStats.conversationRevisits += 1;
    } else if (ev.eventType === 'message_notif_open') {
      p.messageMetaStats.notifOpens += 1;
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flush();
    }, 800);
  }

  public async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await localEncryptionService.putEncryptedRecords([
      { id: PROFILE_RECORD_ID, data: { kind: 'summary', data: this.profile } },
    ]);
  }

  public async reset(userIntelligenceId: string): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.profile = createEmptyProfile(userIntelligenceId);
    await this.flush();
  }
}

export { LocalBehaviourEngineService };
export const localBehaviourEngine = new LocalBehaviourEngineService();
export default localBehaviourEngine;
