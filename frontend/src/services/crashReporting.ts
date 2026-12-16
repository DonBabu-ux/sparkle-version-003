import { Capacitor } from '@capacitor/core';
import { registerPluginOnce } from '../utils/pluginRegistry';
import { logger } from '../utils/logger';
import { analytics } from './analytics';

/**
 * Crash reporting for the SPA layer (Android/Crashlytics bridge).
 *
 * Native Crashlytics on its own sees only native crashes: renderer kills,
 * FGS start rejections, OEM Telecom quirks. A Capacitor app's most common
 * failures live in the SPA instead — a thrown promise in a handler, a socket
 * reconnect loop that never settles, a render-phase crash that React
 * converts into a white screen. Those reach nobody unless the JS layer hands
 * them over, which is what this module does.
 *
 * Bridge surface (android/app/src/main/java/com/sparkleapp/plugins/
 * SparkleDiagnosticsPlugin.java, registered with Capacitor under the name
 * "SparkleDiagnostics", package `firebase-crashlytics` in app/build.gradle):
 *
 *   recordNonFatal({ message, stack })  → Crashlytics.log + recordException
 *   log({ message })                    → Crashlytics.log (breadcrumb)
 *   setUserId({ id })                   → Crashlytics user attribution
 *   isAvailable()                       → { firebase: true } on native
 *   setCollectionEnabled({ enabled })   → GDPR opt-out toggle
 *   testNativeCrash()                   → one-shot device verification
 *
 * Contract: every exported call is a no-op on the web and must never throw.
 * The web build ships without the plugin, so `registerPlugin` hands back a
 * proxy whose methods reject with "not implemented on web" — the calls below
 * are gated on `Capacitor.isNativePlatform()` and each bridge call is wrapped,
 * so a diagnostics failure can never take the app down with it.
 */

export interface SparkleDiagnosticsPlugin {
  recordNonFatal(options: { message: string; stack?: string }): Promise<void>;
  log(options: { message: string }): Promise<void>;
  setUserId(options: { id: string }): Promise<void>;
  isAvailable(): Promise<{ firebase: boolean }>;
  setCollectionEnabled(options: { enabled: boolean }): Promise<void>;
  testNativeCrash(): Promise<void>;
}

const SparkleDiagnostics = registerPluginOnce<SparkleDiagnosticsPlugin>('SparkleDiagnostics');

/** Keys and log lines are capped by the native side; keep the payload small. */
const MAX_MESSAGE_CHARS = 1024;
const MAX_STACK_CHARS = 16_384;
const MAX_CONTEXT_CHARS = 1024;

/** Flood protection: a crash loop must not exhaust the Crashlytics free quota. */
const MAX_EVENTS_PER_WINDOW = 20;
const WINDOW_MS = 60_000;

export type CrashContext = Record<string, unknown>;

function truncate(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit)}…[truncated]`;
}

/** Describe any thrown value as a message/stack pair without assuming Error. */
export function describeError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message || error.name, stack: truncate(error.stack || '', MAX_STACK_CHARS) || undefined };
  }
  if (typeof error === 'string') return { message: error };
  if (error && typeof error === 'object') {
    try {
      return { message: truncate(JSON.stringify(error), MAX_MESSAGE_CHARS) };
    } catch {
      return { message: truncate(String(error), MAX_MESSAGE_CHARS) };
    }
  }
  return { message: truncate(String(error), MAX_MESSAGE_CHARS) };
}

function formatContext(context?: CrashContext): string {
  if (!context) return '';
  const entries = Object.entries(context).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return '';
  const rendered = entries.map(([k, v]) => {
    const value = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
    return `${k}=${truncate(String(value), 200)}`;
  });
  return ` | ${truncate(rendered.join(' '), MAX_CONTEXT_CHARS)}`;
}

class CrashReporting {
  /** Resolved once per session; false on web and in unit tests. */
  private available: boolean | null = null;
  private windowStart = 0;
  private windowCount = 0;
  private handlersInstalled = false;

  /** True only when the native bridge is present — never throws. */
  isAvailable(): boolean {
    return this.available === true;
  }

  /** Probe the bridge once; cheap and cached. Safe to call on web. */
  async checkAvailability(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      this.available = false;
      return false;
    }
    try {
      const ret = await SparkleDiagnostics.isAvailable();
      this.available = ret?.firebase !== false;
    } catch {
      this.available = false;
    }
    return this.available;
  }

  /** Push a non-fatal error to Crashlytics (no-op on web). */
  async recordException(error: unknown, context?: CrashContext): Promise<void> {
    const { message, stack } = describeError(error);
    const full = `${message}${formatContext(context)}`;
    logger.error('[crashReporting] recordException:', full);
    // Funnel: an unrecoverable client error is a churn signal even when
    // Crashlytics is unavailable (web), so it goes to the local event bus.
    analytics.track('client_error', { message, kind: context?.kind });

    if (!this.allowEvent()) return;
    if (!(await this.ready())) return;

    try {
      await SparkleDiagnostics.recordNonFatal({
        message: truncate(full, MAX_MESSAGE_CHARS),
        stack,
      });
    } catch (bridgeError) {
      // A diagnostics failure is not worth crashing over.
      logger.warn('[crashReporting] recordNonFatal failed:', bridgeError);
    }
  }

  /** Fire-and-forget sibling of recordException, for handlers that can't await. */
  logError(error: unknown, context?: CrashContext): void {
    void this.recordException(error, context);
  }

  /** Breadcrumb: what the user was doing when it broke. */
  log(message: string): void {
    logger.log('[crashReporting]', message);
    if (!this.allowEvent()) return;
    if (!Capacitor.isNativePlatform()) return;
    void SparkleDiagnostics.log({ message: truncate(message, MAX_STACK_CHARS) }).catch(
      (bridgeError: unknown) => logger.warn('[crashReporting] log failed:', bridgeError),
    );
  }

  /**
   * Attribute future crashes to a user. The native side keeps the id for the
   * life of the app process, so a re-render or an OTA swap does not lose it.
   */
  setUserId(id: string): void {
    const safe = truncate(String(id ?? ''), MAX_MESSAGE_CHARS);
    if (!safe) return;
    if (!Capacitor.isNativePlatform()) return;
    void SparkleDiagnostics.setUserId({ id: safe }).catch((bridgeError: unknown) =>
      logger.warn('[crashReporting] setUserId failed:', bridgeError),
    );
  }

  /** GDPR opt-out; also stops the in-memory queue from filling up. */
  setCollectionEnabled(enabled: boolean): void {
    if (!enabled) this.windowCount = MAX_EVENTS_PER_WINDOW;
    if (!Capacitor.isNativePlatform()) return;
    void SparkleDiagnostics.setCollectionEnabled({ enabled }).catch(() => undefined);
  }

  /**
   * One-shot native verification for the device smoke test: deliberately
   * crashes the process so the Firebase console shows the report ~1 min later.
   */
  async testNativeCrash(): Promise<boolean> {
    if (!(await this.ready())) return false;
    try {
      await SparkleDiagnostics.testNativeCrash();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Install the last-resort handlers. ErrorBoundary only sees render-phase
   * errors; unhandled rejections and window errors otherwise vanish, which is
   * how a SPA ends up as an invisible white screen with no report anywhere.
   */
  installGlobalHandlers(): void {
    if (this.handlersInstalled || typeof window === 'undefined') return;
    this.handlersInstalled = true;

    window.addEventListener('error', (event: ErrorEvent) => {
      this.logError(event.error || event.message, {
        source: event.filename ? `${event.filename}:${event.lineno}` : undefined,
        kind: 'window.error',
      });
    });

    window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      this.logError(event.reason, { kind: 'unhandledrejection' });
    });
  }

  private allowEvent(): boolean {
    const now = Date.now();
    if (now - this.windowStart > WINDOW_MS) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    if (this.windowCount >= MAX_EVENTS_PER_WINDOW) return false;
    this.windowCount += 1;
    return true;
  }

  /** Resolve availability lazily so the first call also succeeds. */
  private async ready(): Promise<boolean> {
    if (this.available === true) return true;
    return this.checkAvailability();
  }
}

export const crashReporting = new CrashReporting();

/**
 * App-startup entry point. Call once from main.tsx (and not from tests):
 * attaches the global handlers and probes the bridge in the background.
 */
export function initCrashReporting(): void {
  crashReporting.installGlobalHandlers();
  void crashReporting.checkAvailability();
}

export default crashReporting;