
import * as React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
// P0 contrast fix — MUST come after index.css: Tailwind emits generated
// utilities (incl. dark: variants) at the end of the compiled stylesheet,
// so the foreground re-pointings have to land after them to win the cascade.
import './styles/foreground-overrides.css';
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { AppProvider } from './contexts/AppProvider';

import GlobalErrorBoundary from './components/GlobalErrorBoundary';
import ConvexErrorBoundary from './components/ConvexErrorBoundary';
import App from './components/App';
import { initSentry } from './utils/sentry';
import { installClientErrorTelemetry } from './utils/clientErrorTelemetry';
import { installNativeSafeAreaGuard } from './utils/nativeSafeAreaGuard';
import { installAppHeightPublisher } from './utils/appHeight';
// 2026-12-21 resource round: ONE Convex URL resolver app-wide. A missing
// VITE_CONVEX_URL now fails at boot with an actionable message — the old
// silent `|| 'https://<prod>.convex.cloud'` fallback sent dev servers,
// previews and misconfigured builds to production. Never returns a default.
import { convexUrlFromEnv } from './utils/convexEnv';
// Boot guard (Android white-screen remediation, 2026-12-25): captures module/
// runtime failures from the earliest possible moment, arms the 20s watchdog
// and renders the branded recovery card instead of ever leaving a white
// screen. The inline half lives in index.html; this module is the app half.
import { bootGuard } from './boot/bootGuard';
// Offline application shell (Offline-First round, Part B1): PWA service
// worker registration — production/staging WEB builds only; the Android APK
// ships its shell packaged. Never blocks boot.
import { registerServiceWorker } from './utils/serviceWorkerRegistration';

// ─── Initialize crash reporting BEFORE anything else ────────────────────
// OPS-12 + TRS-12 (2026-12-10 audit): analytics (PostHog) is NO LONGER
// initialised at boot. It is consent-gated: an authenticated session
// initialises it in AuthContext (ToS + Privacy accepted at signup), a public
// visitor initialises it by acknowledging the cookie bar (CookieConsent).
initSentry();

// ─── Boot guard install (BEFORE anything that can throw) ───────────────
// Captures startup errors and arms the 20s watchdog: if React never
// commits, the user sees the branded recovery card, never a white screen.
bootGuard.install();
bootGuard.armWatchdog();

// ─── Client error telemetry (intelligence round, 2026-12-23) ──────────
// window.error + unhandledrejection flow into error_events scope 'client'
// (verified-session-gated, truncated, deduplicated) so the founder's
// SystemStatus board sees frontend failures even without a vendor DSN.
// Production-only sends; report-before-session errors are dropped by the
// binding check until the staff session binds in AuthContext.
installClientErrorTelemetry();

// ─── Native safe-area guard (APK layout fix 2026-11-29) ─────────────────
// Clamps impossibly large --native-safe-* values (physical-px bug class)
// before the app renders. No-op in plain browsers (values never set).
installNativeSafeAreaGuard();

// ─── App-height publisher (APK layout program, Phase 1.2) ───────────────
// Publishes visualViewport.height as --app-height for .h-app (keyboard-open
// layouts + engines without dvh). No-op-safe.
installAppHeightPublisher();

// ─── Offline application shell (Offline-First round, Part B1) ────────────
// Registers the PWA service worker on production/staging WEB builds only
// (the Android APK ships its shell packaged; dev servers skip it). The
// worker caches the static shell — never authenticated API traffic — and
// IndexedDB offline work is untouched by updates. Fire-and-forget: a
// failed registration never blocks boot.
registerServiceWorker();

// ─── Global unhandled promise rejection handler ─────────────────────────
// Safari/iOS shows "Application Error" and resets the app when a promise
// rejection is unhandled. This catches ALL unhandled rejections and logs
// them silently instead of crashing the app.
window.addEventListener('unhandledrejection', (event) => {
    console.error('[Unhandled Promise Rejection]', event.reason);
    event.preventDefault(); // Prevents the "Application Error" crash
});

// --- DATABASE CONNECTION CONFIGURATION ---
// 2026-12-21: the ONLY source of truth is the explicitly configured
// VITE_CONVEX_URL, validated by the shared resolver. No fallback exists.
// 2026-12-25: a missing/malformed URL now surfaces through the boot guard —
// the branded recovery card explains the failure instead of a white screen.
let CONVEX_URL: string;
try {
  CONVEX_URL = convexUrlFromEnv();
} catch (error) {
  console.error('[boot] VITE_CONVEX_URL resolution failed:', error);
  bootGuard.showStartupFailure({ source: 'module', message: error instanceof Error ? error.message : String(error) });
  throw error;
}

// Initialize Client
//
// unsavedChangesWarning: false — Task-74 sign-out "Leave site?" fix (2026-11-22).
// By default the Convex client registers a `beforeunload` listener that
// calls preventDefault (→ the browser's native "Leave site? / Changes you
// may not be saved" dialog) whenever ANY mutation is still in flight.
// logout() fires revokeSessionMutation + the User Logout tracking mutation
// and then hard-navigates 200ms later (window.location.replace) — those
// mutations are still in flight at that moment, so EVERY sign-out showed
// the native dialog over the already-client-side-rendered landing page
// (the "it's already been left" phantom question the owner reported).
// Our own suppression (AuthContext's __suppressBeforeUnload flag +
// removeAllBeforeUnloadGuards) cannot reach this listener — it is Convex's,
// registered at construction, outside our registry.
//
// Disabling it is the documented option for apps that manage their own
// unsaved-changes UX, which this app does: DraftPro's dirty-state guard
// (installBeforeUnloadGuard) still intercepts tab close / refresh with
// unsaved documents, and intentional hard navigations (sign-out, inactivity
// logout, revoked-session redirect, payment-gateway handoff) no longer
// trigger a dialog that protects nothing — the in-flight mutations are
// abandoned by the navigation either way, and the session revoke is
// guaranteed by logout()'s sendBeacon fallback, which survives unload.
const convex = new ConvexReactClient(CONVEX_URL, { unsavedChangesWarning: false });

// ─── Native reply endpoint discovery (WhatsApp-grade push, 2026-09-14) ────
// PushReplyReceiver (Android) POSTs notification-shade replies to
// <convexUrl>/api/push-reply. The native side can't read VITE_CONVEX_URL,
// so we persist it once per boot into @capacitor/preferences (SharedPreferences
// "CapacitorStorage") where the receiver reads it. Web/no-op safe.
try {
  if (typeof window !== 'undefined' && (window as any).Capacitor?.isNativePlatform?.()) {
    import('@capacitor/preferences').then(({ Preferences }) =>
      Preferences.set({ key: 'pp_convex_url', value: CONVEX_URL })
    ).catch(() => {});
  }
} catch { /* never block boot on this */ }

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);

import { BrowserRouter } from 'react-router-dom';

root.render(
  <React.StrictMode>
    <GlobalErrorBoundary>
      <ConvexProvider client={convex}>
        <ConvexErrorBoundary>
          <BrowserRouter>
            <AppProvider>
              <App />
            </AppProvider>
          </BrowserRouter>
        </ConvexErrorBoundary>
      </ConvexProvider>
    </GlobalErrorBoundary>
  </React.StrictMode>
);


