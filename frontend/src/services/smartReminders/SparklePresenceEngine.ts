import {
  adaptiveFrequencyController,
  TWO_HOUR_WINDOW_MS,
  type DeliveredPresenceEntry,
} from './AdaptiveFrequencyController';
import type {
  PresenceState,
  PresenceContentCategory,
  SmartReminderSettings,
} from '../../types/smartReminders';

const STORAGE_KEY_PRESENCE = 'sparkle_presence_engine_state_v1';

const ACTIVE_THRESHOLD_MS = 5 * 60 * 1000;          // 5 minutes
const RECENTLY_ACTIVE_THRESHOLD_MS = 30 * 60 * 1000; // 30 minutes
const RETURNING_AWAY_THRESHOLD_MS = 48 * 3600 * 1000; // 48 hours

interface PersistedPresenceState {
  lastActivityAt: number;
  previousActivityAt: number;
  history: DeliveredPresenceEntry[];
}

export function isTimestampInQuietHours(
  timestampMs: number,
  quietHours: SmartReminderSettings['quietHours']
): boolean {
  if (!quietHours.enabled) return false;
  const d = new Date(timestampMs);
  const currentMins = d.getHours() * 60 + d.getMinutes();
  const [sh, sm] = quietHours.start.split(':').map(Number);
  const [eh, em] = quietHours.end.split(':').map(Number);
  const startMins = (Number.isFinite(sh) ? sh : 22) * 60 + (Number.isFinite(sm) ? sm : 0);
  const endMins = (Number.isFinite(eh) ? eh : 8) * 60 + (Number.isFinite(em) ? em : 0);

  if (startMins > endMins) {
    return currentMins >= startMins || currentMins < endMins;
  }
  return currentMins >= startMins && currentMins < endMins;
}

/**
 * SparklePresenceEngine — determines Sparkle's internal scheduling presence
 * state (`ACTIVE`, `RECENTLY_ACTIVE`, `IDLE`, `RETURNING`, `QUIET`, `COOLDOWN`,
 * `DISABLED`) and gates optional engagement notifications so Sparkle stays
 * relevant without ever notifying merely because a timer elapsed.
 */
class SparklePresenceEngineService {
  private state: PersistedPresenceState = this.loadState();
  private isForeground = false;

  private loadState(): PersistedPresenceState {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_PRESENCE);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedPresenceState>;
        return {
          lastActivityAt: Number(parsed.lastActivityAt) || 0,
          previousActivityAt: Number(parsed.previousActivityAt) || 0,
          history: Array.isArray(parsed.history) ? parsed.history.slice(-40) : [],
        };
      }
    } catch {
      // ignore storage errors
    }
    return { lastActivityAt: 0, previousActivityAt: 0, history: [] };
  }

  private persistState(): void {
    try {
      localStorage.setItem(STORAGE_KEY_PRESENCE, JSON.stringify(this.state));
    } catch {
      // ignore storage errors
    }
  }

  public recordActivity(isForeground: boolean, nowMs = Date.now()): void {
    this.isForeground = isForeground;
    if (this.state.lastActivityAt > 0 && nowMs - this.state.lastActivityAt > 60_000) {
      this.state.previousActivityAt = this.state.lastActivityAt;
    }
    this.state.lastActivityAt = nowMs;
    this.persistState();
  }

  public setForeground(isForeground: boolean): void {
    this.isForeground = isForeground;
  }

  public recordDeliveredPresence(entry: DeliveredPresenceEntry): void {
    const cutoff = entry.timestamp - 7 * 86400 * 1000;
    this.state.history = [...this.state.history.filter((h) => h.timestamp >= cutoff), entry].slice(-40);
    this.persistState();
  }

  public getHistory(): DeliveredPresenceEntry[] {
    return [...this.state.history];
  }

  public getLastActivityAt(): number {
    return this.state.lastActivityAt;
  }

  public computePresenceState(nowMs: number, settings: SmartReminderSettings): PresenceState {
    if (!settings.enabled || settings.presenceEnabled === false) {
      return 'DISABLED';
    }

    if (isTimestampInQuietHours(nowMs, settings.quietHours)) {
      return 'QUIET';
    }

    const elapsedSinceActivity =
      this.state.lastActivityAt > 0 ? Math.max(0, nowMs - this.state.lastActivityAt) : Infinity;

    if (this.isForeground && elapsedSinceActivity < ACTIVE_THRESHOLD_MS) {
      // Check if user just returned after a long absence
      if (
        this.state.previousActivityAt > 0 &&
        this.state.lastActivityAt - this.state.previousActivityAt >= RETURNING_AWAY_THRESHOLD_MS &&
        elapsedSinceActivity < 2 * 60 * 1000
      ) {
        return 'RETURNING';
      }
      return 'ACTIVE';
    }

    if (elapsedSinceActivity < RECENTLY_ACTIVE_THRESHOLD_MS) {
      return 'RECENTLY_ACTIVE';
    }

    // Check if daily limit or 2-hour window is saturated
    const dailyMax = adaptiveFrequencyController.getDailyMax(settings);
    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    const todayCount = this.state.history.filter(
      (h) => new Date(h.timestamp).toISOString().slice(0, 10) === todayIso
    ).length;
    if (todayCount >= dailyMax) {
      return 'COOLDOWN';
    }

    const windowCount = this.state.history.filter(
      (h) => h.timestamp >= nowMs - TWO_HOUR_WINDOW_MS && h.timestamp <= nowMs
    ).length;
    if (windowCount >= 2) {
      return 'COOLDOWN';
    }

    return 'IDLE';
  }

  public evaluateOpportunity(params: {
    nowMs: number;
    settings: SmartReminderSettings;
    candidateCategory: PresenceContentCategory;
    candidateDedupKey: string;
    hasValidReason: boolean;
    hasDistinctHighValueReason?: boolean;
  }) {
    const presenceState = this.computePresenceState(params.nowMs, params.settings);
    if (!params.hasValidReason) {
      return {
        presenceState,
        decision: {
          allowed: false,
          reason: 'no_valid_reason',
          maxInCurrentWindow: 0 as const,
          remainingInWindow: 0,
          remainingToday: adaptiveFrequencyController.getDailyMax(params.settings),
          cooldownMultiplier: 1,
        },
      };
    }

    const decision = adaptiveFrequencyController.evaluateWindow({
      nowMs: params.nowMs,
      presenceState,
      settings: params.settings,
      history: this.state.history,
      candidateCategory: params.candidateCategory,
      candidateDedupKey: params.candidateDedupKey,
      hasDistinctHighValueReason: Boolean(params.hasDistinctHighValueReason),
    });

    return { presenceState, decision };
  }

  public resetForTest(): void {
    this.state = { lastActivityAt: 0, previousActivityAt: 0, history: [] };
    this.isForeground = false;
    try {
      localStorage.removeItem(STORAGE_KEY_PRESENCE);
    } catch {
      // ignore
    }
  }
}

export const sparklePresenceEngine = new SparklePresenceEngineService();
export default sparklePresenceEngine;
