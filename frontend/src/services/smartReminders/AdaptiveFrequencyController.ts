import { predictiveBehaviourEngine } from '../intelligence/PredictiveBehaviourEngine';
import type {
  PresenceState,
  PresenceContentCategory,
  SmartReminderSettings,
} from '../../types/smartReminders';

export const TWO_HOUR_WINDOW_MS = 2 * 60 * 60 * 1000;
export const MIN_PRESENCE_SPACING_MS = 35 * 60 * 1000; // 35 min minimum between two engagement notices

export interface DeliveredPresenceEntry {
  timestamp: number;
  category: PresenceContentCategory;
  dedupKey: string;
}

export interface FrequencyDecision {
  allowed: boolean;
  reason: string;
  maxInCurrentWindow: 0 | 1 | 2;
  remainingInWindow: number;
  remainingToday: number;
  cooldownMultiplier: number;
}

const DEFAULT_DAILY_CAPS: Record<SmartReminderSettings['frequency'], number> = {
  low: 2,
  balanced: 4,
  active: 6,
};

/**
 * AdaptiveFrequencyController — governs optional Sparkle Presence / Engagement
 * notifications using a 2-hour opportunity window (1 normally, up to 2 when
 * genuinely distinct, useful reasons exist), daily caps, quiet hours, and
 * SIC feedback learning.
 *
 * Never delays or suppresses critical messages, calls, or security alerts.
 */
class AdaptiveFrequencyControllerService {
  public getDailyMax(settings: SmartReminderSettings): number {
    if (typeof settings.dailyMaxLimit === 'number' && settings.dailyMaxLimit >= 0) {
      return Math.min(12, Math.floor(settings.dailyMaxLimit));
    }
    return DEFAULT_DAILY_CAPS[settings.frequency] ?? 4;
  }

  public evaluateWindow(params: {
    nowMs: number;
    presenceState: PresenceState;
    settings: SmartReminderSettings;
    history: DeliveredPresenceEntry[];
    candidateCategory: PresenceContentCategory;
    candidateDedupKey: string;
    hasDistinctHighValueReason: boolean;
  }): FrequencyDecision {
    const {
      nowMs,
      presenceState,
      settings,
      history,
      candidateCategory,
      candidateDedupKey,
      hasDistinctHighValueReason,
    } = params;

    const dailyMax = this.getDailyMax(settings);
    if (!settings.enabled || settings.presenceEnabled === false || dailyMax === 0) {
      return {
        allowed: false,
        reason: 'presence_disabled',
        maxInCurrentWindow: 0,
        remainingInWindow: 0,
        remainingToday: 0,
        cooldownMultiplier: 1,
      };
    }

    if (presenceState === 'ACTIVE' || presenceState === 'RECENTLY_ACTIVE') {
      return {
        allowed: false,
        reason: 'user_recently_active',
        maxInCurrentWindow: 0,
        remainingInWindow: 0,
        remainingToday: dailyMax,
        cooldownMultiplier: 1,
      };
    }

    if (presenceState === 'QUIET') {
      return {
        allowed: false,
        reason: 'quiet_hours_active',
        maxInCurrentWindow: 0,
        remainingInWindow: 0,
        remainingToday: dailyMax,
        cooldownMultiplier: 1,
      };
    }

    if (presenceState === 'DISABLED') {
      return {
        allowed: false,
        reason: 'user_opted_out',
        maxInCurrentWindow: 0,
        remainingInWindow: 0,
        remainingToday: 0,
        cooldownMultiplier: 1,
      };
    }

    // Count today's deliveries
    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    const todayEntries = history.filter(
      (h) => new Date(h.timestamp).toISOString().slice(0, 10) === todayIso
    );
    const remainingToday = Math.max(0, dailyMax - todayEntries.length);
    if (remainingToday === 0) {
      return {
        allowed: false,
        reason: 'daily_limit_reached',
        maxInCurrentWindow: 0,
        remainingInWindow: 0,
        remainingToday: 0,
        cooldownMultiplier: 1,
      };
    }

    // Inspect recent 2-hour window
    const windowStart = nowMs - TWO_HOUR_WINDOW_MS;
    const windowEntries = history.filter((h) => h.timestamp >= windowStart && h.timestamp <= nowMs);

    // Deduplication check inside 12 hours
    const dedupCutoff = nowMs - 12 * 60 * 60 * 1000;
    if (history.some((h) => h.dedupKey === candidateDedupKey && h.timestamp >= dedupCutoff)) {
      return {
        allowed: false,
        reason: 'duplicate_candidate',
        maxInCurrentWindow: 1,
        remainingInWindow: 0,
        remainingToday,
        cooldownMultiplier: 1,
      };
    }

    // Learn from SIC engagement predictions
    const preds = predictiveBehaviourEngine.computePredictions();
    const ignoreProb = preds.notifications.categoryIgnoreProbs[candidateCategory] ?? preds.notifications.dismissProb;
    const openProb = preds.notifications.openProb;

    let cooldownMultiplier = 1;
    if (ignoreProb > 0.72) {
      cooldownMultiplier = 2.0; // Back off on ignored categories
    } else if (openProb > 0.5 && ignoreProb < 0.35) {
      cooldownMultiplier = 0.85; // Slightly more receptive within limits
    }

    // Determine window cap: 1 normally, up to 2 when genuinely distinct high-value reasons exist
    // and user isn't repeatedly ignoring notifications.
    const canAllowSecondInWindow =
      hasDistinctHighValueReason &&
      ignoreProb <= 0.65 &&
      settings.frequency !== 'low' &&
      !windowEntries.some((e) => e.category === candidateCategory);

    const maxInWindow: 1 | 2 = canAllowSecondInWindow ? 2 : 1;
    const remainingInWindow = Math.max(0, maxInWindow - windowEntries.length);

    if (remainingInWindow === 0) {
      return {
        allowed: false,
        reason: 'two_hour_window_cap_reached',
        maxInCurrentWindow: maxInWindow,
        remainingInWindow: 0,
        remainingToday,
        cooldownMultiplier,
      };
    }

    // Minimum spacing guard inside the 2-hour window
    const latest = windowEntries[windowEntries.length - 1];
    if (latest && nowMs - latest.timestamp < MIN_PRESENCE_SPACING_MS * cooldownMultiplier) {
      return {
        allowed: false,
        reason: 'minimum_spacing_cooldown',
        maxInCurrentWindow: maxInWindow,
        remainingInWindow,
        remainingToday,
        cooldownMultiplier,
      };
    }

    return {
      allowed: true,
      reason: 'eligible',
      maxInCurrentWindow: maxInWindow,
      remainingInWindow,
      remainingToday,
      cooldownMultiplier,
    };
  }
}

export const adaptiveFrequencyController = new AdaptiveFrequencyControllerService();
export default adaptiveFrequencyController;
