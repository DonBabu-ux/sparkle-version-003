/**
 * CentralNotificationPolicy — Unified deduplication, cooldown, frequency-cap,
 * and completion-suppression ledger shared across all optional local notification
 * engines (SmartReminderService, LocalMomentsScheduler, SeasonalMomentsEngine,
 * and SparklePresenceEngine).
 *
 * Critical & event-driven notifications (security, auth, transactions, calls, DMs)
 * bypass this policy and are delivered immediately.
 */

export type OptionalNotifDomain =
  | 'incomplete_profile'
  | 'discovery'
  | 'seasonal'
  | 'engagement'
  | 'inactivity'
  | 'unfinished_activity'
  | 'greetings'
  | 'milestones'
  | 'unanswered_messages';

export interface LedgerEntry {
  key: string;
  domain: OptionalNotifDomain;
  templateId: string;
  scheduledFor: number;
  deliveredAt?: number;
  dismissedAt?: number;
  tappedAt?: number;
  expiresAt?: number;
  state: 'scheduled' | 'delivered' | 'dismissed' | 'tapped' | 'suppressed';
}

export interface CentralLedgerState {
  entries: LedgerEntry[];
  completedGoals: Record<string, number>; // e.g. { complete_profile: timestamp }
  lastWindowScheduledAt: number | null;
}

const STORAGE_KEY = 'sparkle_central_notif_ledger_v1';

export const GLOBAL_MIN_SPACING_MS = 4 * 3600 * 1000; // 4 hours minimum between optional notifications
export const ROLLING_24H_MS = 24 * 3600 * 1000;
export const DEFAULT_ROLLING_24H_CAP = 2;

export const DOMAIN_COOLDOWNS_MS: Record<OptionalNotifDomain, number> = {
  incomplete_profile: 7 * 86400 * 1000,   // 7 days
  discovery: 14 * 86400 * 1000,           // 14 days
  seasonal: 365 * 86400 * 1000,           // Event-specific (1x per occasion key)
  engagement: 3 * 86400 * 1000,           // 3 days
  inactivity: 3 * 86400 * 1000,           // 3 days
  unfinished_activity: 2 * 86400 * 1000,  // 2 days
  greetings: 20 * 3600 * 1000,            // 20 hours
  milestones: 7 * 86400 * 1000,           // 7 days
  unanswered_messages: 6 * 3600 * 1000,   // 6 hours
};

export interface EvaluateOptionalParams {
  key: string;
  domain: OptionalNotifDomain;
  templateId: string;
  targetTimeMs: number;
  nowMs?: number;
  expiresAtMs?: number;
  maxPer24h?: number;
  minSpacingMs?: number;
}

export interface EvaluateOptionalResult {
  allowed: boolean;
  reason: string;
}

class CentralNotificationPolicyService {
  private state: CentralLedgerState = {
    entries: [],
    completedGoals: {},
    lastWindowScheduledAt: null,
  };

  constructor() {
    this.load();
  }

  public load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CentralLedgerState;
        this.state = {
          entries: Array.isArray(parsed.entries) ? parsed.entries : [],
          completedGoals: parsed.completedGoals || {},
          lastWindowScheduledAt: parsed.lastWindowScheduledAt || null,
        };
      } else {
        this.state = { entries: [], completedGoals: {}, lastWindowScheduledAt: null };
      }
    } catch {
      this.state = { entries: [], completedGoals: {}, lastWindowScheduledAt: null };
    }
  }

  public removeScheduledByKey(key: string): void {
    const before = this.state.entries.length;
    this.state.entries = this.state.entries.filter(
      (e) => !(e.key === key && e.state === 'scheduled')
    );
    if (this.state.entries.length !== before) {
      this.persist();
    }
  }

  public clearAllScheduled(): void {
    const before = this.state.entries.length;
    this.state.entries = this.state.entries.filter((e) => e.state !== 'scheduled');
    if (this.state.entries.length !== before) {
      this.persist();
    }
  }

  private persist(): void {
    try {
      // Prune entries older than 30 days to keep storage bounded
      const cutoff = Date.now() - 30 * 86400 * 1000;
      this.state.entries = this.state.entries
        .filter((e) => Math.max(e.scheduledFor, e.deliveredAt || 0) >= cutoff)
        .slice(-200);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore storage errors
    }
  }

  public resetForTests(): void {
    this.state = { entries: [], completedGoals: {}, lastWindowScheduledAt: null };
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }

  public markGoalCompleted(goalKey: string): void {
    this.state.completedGoals[goalKey] = Date.now();
    this.persist();
  }

  public clearGoalCompleted(goalKey: string): void {
    if (this.state.completedGoals[goalKey]) {
      delete this.state.completedGoals[goalKey];
      this.persist();
    }
  }

  public isGoalCompleted(goalKey: string): boolean {
    return Boolean(this.state.completedGoals[goalKey]);
  }

  public evaluate(params: EvaluateOptionalParams): EvaluateOptionalResult {
    const nowMs = params.nowMs ?? Date.now();
    const minSpacing = params.minSpacingMs ?? GLOBAL_MIN_SPACING_MS;
    const cap24h = params.maxPer24h ?? DEFAULT_ROLLING_24H_CAP;

    // 1. Expired opportunity check
    if (params.expiresAtMs && params.targetTimeMs > params.expiresAtMs) {
      return { allowed: false, reason: 'expired' };
    }

    // 2. Goal already achieved (e.g. complete_profile)
    if (this.isGoalCompleted(params.key)) {
      return { allowed: false, reason: 'goal_completed' };
    }

    // 3. Per-key & per-template cooldown + dismissal backoff
    const baseCooldown = DOMAIN_COOLDOWNS_MS[params.domain] ?? 3 * 86400 * 1000;
    for (const entry of this.state.entries) {
      const sameIdentity = entry.key === params.key || entry.templateId === params.templateId;
      if (!sameIdentity) continue;

      // Already scheduled in the future
      if (entry.state === 'scheduled' && entry.scheduledFor >= nowMs) {
        return { allowed: false, reason: 'already_scheduled' };
      }

      const refTs = entry.dismissedAt || entry.deliveredAt || entry.scheduledFor;
      const effectiveCooldown = entry.dismissedAt ? baseCooldown * 2 : baseCooldown;
      if (nowMs - refTs < effectiveCooldown) {
        return { allowed: false, reason: entry.dismissedAt ? 'dismiss_cooldown' : 'template_cooldown' };
      }
    }

    // 4. Global minimum spacing across ALL optional engines (at most 1 per 4h window)
    for (const entry of this.state.entries) {
      if (entry.state === 'suppressed') continue;
      if (Math.abs(entry.scheduledFor - params.targetTimeMs) < minSpacing) {
        return { allowed: false, reason: 'window_spacing_active' };
      }
    }

    // 5. Rolling 24-hour cap across ALL optional engines
    const windowStart = params.targetTimeMs - ROLLING_24H_MS;
    const windowEnd = params.targetTimeMs + ROLLING_24H_MS;
    const inRolling24h = this.state.entries.filter(
      (e) =>
        e.state !== 'suppressed' &&
        e.scheduledFor >= windowStart &&
        e.scheduledFor <= params.targetTimeMs
    );
    if (inRolling24h.length >= cap24h) {
      return { allowed: false, reason: 'rolling_24h_cap_reached' };
    }

    // Also ensure not exceeding cap on the target calendar day
    const targetDay = new Date(params.targetTimeMs).toISOString().slice(0, 10);
    const sameDayCount = this.state.entries.filter(
      (e) =>
        e.state !== 'suppressed' &&
        e.scheduledFor <= windowEnd &&
        new Date(e.scheduledFor).toISOString().slice(0, 10) === targetDay
    ).length;
    if (sameDayCount >= cap24h) {
      return { allowed: false, reason: 'daily_cap_reached' };
    }

    return { allowed: true, reason: 'ok' };
  }

  public recordScheduled(params: {
    key: string;
    domain: OptionalNotifDomain;
    templateId: string;
    scheduledFor: number;
    expiresAt?: number;
  }): void {
    // Deduplicate existing future scheduled record with the same key
    this.state.entries = this.state.entries.filter(
      (e) => !(e.key === params.key && e.state === 'scheduled')
    );
    this.state.entries.push({
      key: params.key,
      domain: params.domain,
      templateId: params.templateId,
      scheduledFor: params.scheduledFor,
      expiresAt: params.expiresAt,
      state: 'scheduled',
    });
    this.state.lastWindowScheduledAt = Date.now();
    this.persist();
  }

  public recordInteraction(keyOrTemplateId: string, outcome: 'delivered' | 'dismissed' | 'tapped'): void {
    const now = Date.now();
    for (let i = this.state.entries.length - 1; i >= 0; i--) {
      const e = this.state.entries[i];
      if (e.key === keyOrTemplateId || e.templateId === keyOrTemplateId) {
        if (outcome === 'delivered') e.deliveredAt = now;
        if (outcome === 'dismissed') e.dismissedAt = now;
        if (outcome === 'tapped') e.tappedAt = now;
        e.state = outcome;
        this.persist();
        return;
      }
    }
  }

  public getEntries(): LedgerEntry[] {
    return [...this.state.entries];
  }
}

export const centralNotificationPolicy = new CentralNotificationPolicyService();
export default centralNotificationPolicy;
