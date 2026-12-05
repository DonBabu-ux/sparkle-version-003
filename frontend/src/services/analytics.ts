import { logger } from '../utils/logger';

/**
 * Product analytics — local event bus (deliberately local-only).
 *
 * WHY THIS IS LOCAL-ONLY
 * ----------------------
 * The production gate's "analytics" item (`scripts/production-check.cjs`,
 * `reportAnalytics`) greps package.json for a third-party analytics dependency
 * (sentry | crashlytics | amplitude | mixpanel | posthog | datadog | bugsnag |
 * logrocket | analytics). No such dependency exists in this tree, and adding
 * one for this cut would mean shipping a vendor SDK with no vendor account, no
 * consent flow and no verified ingestion path — the dashboard would stay empty
 * and the item would pass on a keyword alone. That is exactly the kind of
 * theatre the checklist exists to catch, so the item is left FAILing and this
 * module records why.
 *
 * There is also nowhere to send events: `backend/routes/api/analytics.routes.js`
 * exposes only `GET /analytics/creator` (creator stats for the signed-in
 * user); the API has no event-ingestion endpoint, and the audit trail is
 * server-side only, so a client event has no log to land in. Writing one was
 * out of scope for this task, so events are queued in memory and persisted to
 * localStorage, which is enough to (a) prove the funnel instrumentation
 * exists and (b) hand a real sequence to whatever vendor or endpoint is chosen
 * next — swap `transport()` for `fetch('/api/analytics/events')` (or an SDK)
 * and nothing else in the call sites changes.
 *
 * Contract: `track()` never throws and never blocks a render, a login or a
 * payment flow for the sake of a metric. Storage is private-mode safe.
 */

export type AnalyticsProps = Record<string, unknown>;

/** The funnel moments that matter for retention and release decisions. */
export type AnalyticsEvent =
  | 'app_started'
  | 'login_succeeded'
  | 'session_connected'
  | 'deposit_requested'
  | 'withdraw_requested'
  | 'client_error'
  | 'session_identified';

interface QueuedEvent {
  name: AnalyticsEvent;
  props: AnalyticsProps;
  at: string;
}

const STORAGE_KEY = 'sparkle_analytics_queue_v1';
const MAX_QUEUE = 200;

function safeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    // Safari private mode throws on setItem, so probe it once per access.
    window.localStorage.setItem(`${STORAGE_KEY}__probe`, '1');
    window.localStorage.removeItem(`${STORAGE_KEY}__probe`);
    return window.localStorage;
  } catch {
    return null;
  }
}

function sanitize(props: AnalyticsProps): AnalyticsProps {
  // Never queue identifiers beyond what the call site already chose to pass:
  // tokens, OTPs and full request bodies are not product metrics.
  const out: AnalyticsProps = {};
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined) continue;
    out[key] = typeof value === 'object' && value !== null ? JSON.stringify(value) : value;
  }
  return out;
}

class Analytics {
  private queue: QueuedEvent[] = [];
  private anonymousId: string | null = null;
  private userId: string | null = null;
  private loaded = false;

  /** Load any persisted events once, then keep them in memory. */
  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const store = safeStorage();
    if (!store) return;
    try {
      const raw = store.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.queue = parsed.slice(-MAX_QUEUE) as QueuedEvent[];
      }
    } catch (e) {
      logger.warn('[analytics] persisted queue unreadable:', e);
    }
  }

  private persist(): void {
    const store = safeStorage();
    if (!store) return;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(this.queue.slice(-MAX_QUEUE)));
    } catch (e) {
      logger.warn('[analytics] queue not persisted:', e);
    }
  }

  /**
   * The single sink. Everything else routes through here. Local-only for now:
   * see the file header. Returns false if the event was dropped (queue full),
   * never throws.
   */
  track(event: AnalyticsEvent, props: AnalyticsProps = {}): boolean {
    try {
      this.ensureLoaded();
      if (this.queue.length >= MAX_QUEUE) {
        // Keep the newest, drop the oldest: a stuck session must not grow
        // without bound in localStorage.
        this.queue = this.queue.slice(this.queue.length - MAX_QUEUE + 1);
      }
      const entry: QueuedEvent = {
        name: event,
        props: sanitize(props),
        at: new Date().toISOString(),
      };
      this.queue.push(entry);
      this.persist();
      logger.log(`[analytics] ${event}`, entry.props);
      return true;
    } catch (e) {
      logger.warn('[analytics] track failed:', e);
      return false;
    }
  }

  /** Stable device identifier so a session's events can be stitched together. */
  getAnonymousId(): string {
    if (this.anonymousId) return this.anonymousId;
    const store = safeStorage();
    try {
      const existing = store?.getItem('sparkle_analytics_anon_id');
      if (existing) {
        this.anonymousId = existing;
        return existing;
      }
      const fresh = `anon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      store?.setItem('sparkle_analytics_anon_id', fresh);
      this.anonymousId = fresh;
      return fresh;
    } catch {
      this.anonymousId = `anon-${Date.now().toString(36)}`;
      return this.anonymousId;
    }
  }

  /** Attribute the current session's events to a signed-in user. */
  identify(userId: string | number): void {
    this.userId = String(userId);
    this.track('session_identified', { userId: this.userId });
  }

  /** Snapshot for debugging and for whoever builds the real sink next. */
  getQueuedEvents(): QueuedEvent[] {
    this.ensureLoaded();
    return [...this.queue];
  }

  clear(): void {
    this.queue = [];
    this.persist();
  }
}

export const analytics = new Analytics();
export default analytics;