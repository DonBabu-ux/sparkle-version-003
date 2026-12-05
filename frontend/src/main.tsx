import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter as Router } from 'react-router-dom';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './index.css';
import OtaService from './services/OtaService';
import { initCrashReporting } from './services/crashReporting';
import { analytics } from './services/analytics';
import { initSafeAreaInsets } from './services/safeAreaInsets';
import { initKeyboardHeight } from './services/keyboardHeight';
import { defineCustomElements } from '@ionic/pwa-elements/loader';
import { ToastProvider } from './utils/toast';
import realtimeLogger from './utils/realtimeTrace';
import { logger } from './utils/logger';

// Apply the persisted theme BEFORE React mounts so every route paints in the
// right theme from the first frame (the provider effect runs after mount,
// which let unconverted routes flash paint light in dark mode).
(function applyStoredThemeEarly() {
  try {
    const root = document.documentElement;
    const raw = localStorage.getItem('user-storage');
    const theme = raw ? JSON.parse(raw)?.state?.theme : undefined;
    // No stored choice yet (new visitor): follow the device preference so
    // the very first frame matches the store's initial theme above.
    const resolved =
      theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    if (resolved === 'dark') {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else if (resolved === 'light') {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
  } catch {
    /* storage blocked or unparseable - the provider will settle it after mount */
  }
})();

// ── Crash reporting ──────────────────────────────────────────────────────────
// ErrorBoundary only catches render-phase errors. Unhandled promise rejections
// (failed fetches in event handlers, socket callbacks, etc.) and window errors
// otherwise vanish as invisible white screens. crashReporting installs handlers
// for both and forwards them to the native SparkleDiagnostics/Crashlytics
// bridge (services/crashReporting.ts); on web it logs only.
initCrashReporting();

/** Static visible fallback shown if the React app itself fails to boot. */
const showBootFailure = (reason: unknown) => {
  logger.error('Fatal boot failure:', reason);
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = `
    <div style="min-height:100dvh;display:flex;align-items:center;justify-content:center;
                font-family:system-ui,-apple-system,sans-serif;background:#fff0f4;padding:24px">
      <div style="text-align:center;max-width:420px">
        <div style="font-size:48px;margin-bottom:16px">&#10024;</div>
        <h1 style="font-size:22px;font-weight:700;color:#2D3436;margin:0 0 10px">
          Sparkle needs a quick restart
        </h1>
        <p style="color:#475569;line-height:1.6;margin:0 0 24px">
          Something interrupted startup. Reloading usually fixes it.
        </p>
        <button onclick="window.location.reload()"
          style="padding:12px 28px;border:none;border-radius:14px;cursor:pointer;font-weight:600;font-size:15px;
                 color:#fff;background:#ff1493">
          Reload Sparkle
        </button>
      </div>
    </div>`;
};

import { ServerFailoverManager } from './services/ServerFailoverManager';

(async () => {
  try {
    logger.log('APP STARTED');
    // Funnel start: one event per boot is the denominator everything else
    // (login, session_connected, deposit) is measured against.
    analytics.track('app_started');
    // Initialize active server failover manager early before React mounts
    ServerFailoverManager.init();
    
    // Expose realtime logger globally for debugging
    (window as any).__realtimeLogger = realtimeLogger;

    // 1. Intercept boot to check for and load active dynamic OTA bundles
    const isInjected = await OtaService.bootstrap();
    if (isInjected) {
      return; // Exit early: Let the dynamically loaded bundle mount the application
    }

    // Initialize Capacitor PWA elements
    defineCustomElements(window);

    // Kick off the native inset pipeline before the first React render; the
    // SparkleInsets plugin resolves exact system-bar/cutout padding and keeps
    // --safe-area-inset-* live (chat header jump / cutout overlap fix).
    initSafeAreaInsets();

    // Publish the measured keyboard height as --ime-height. Separate from the
    // inset pipeline above, which handles the system bars: this one reads
    // keyboardWillShow/keyboardWillHide from @capacitor/keyboard, and is what
    // keeps the composer above the keyboard on any device. It used to rely on
    // the SparkleInsets plugin reporting the IME inset, which was never verified
    // and appears not to fire — the insets that do work come from env().
    initKeyboardHeight();

    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <ErrorBoundary>
          <Router>
            <App />
            <ToastProvider />
          </Router>
        </ErrorBoundary>
      </React.StrictMode>
    );
  } catch (err) {
    showBootFailure(err);
  }
})();
