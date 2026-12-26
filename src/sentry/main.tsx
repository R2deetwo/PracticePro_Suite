/**
 * Sentry standalone application entry — src/sentry/main.tsx
 * ═══════════════════════════════════════════════════════════════════════
 *
 * THE INDEPENDENT APPLICATION ENTRY POINT for SENTRY, the standalone
 * visitor-management / security-operations product (owner programme brief,
 * "Establish the actual product boundary": SENTRY must be independently
 * deployable, independently accessible and independently usable).
 *
 * This entry is booted by sentry.html — the product's own HTML shell with
 * the Sentry brand head (gatehouse-dark #0B1220, Sentry favicons, the
 * /brand/sentry/manifest.webmanifest identity and the product's OG card).
 *
 * THE LANDMARK CONTRACT (pinned by tests/unit/sentryStandaloneApp.test.ts):
 * this module graph NEVER imports src/components/App.tsx. There is no
 * workspace router, no VEGA/ATRIUM navigation, no marketing landing and no
 * shared workspace shell anywhere downstream of this file. The dedicated
 * build (npm run build:sentry → vite.sentry.config.ts) emits THIS entry as
 * dist/index.html, so a Sentry deployment literally ships without the
 * workspace bundle.
 *
 * What IS shared (deliberately — reuse, never rewrite, per the brief):
 *   • the Convex data layer and contexts (AuthProvider / DataProvider /
 *     UIProvider) — the same server-verified session the admin surface and
 *     entitlement verdicts ride;
 *   • the sentry backend modules and entitlement gating (VmsAccessGate /
 *     SentryAdminGate — server-enforced, assertVmsEntitlementCore);
 *   • the ui/ primitives, the product marks and the sentry panels.
 *
 * NOT registered here (differences from the workspace boot in src/main.tsx):
 *   • the PWA service worker (the workspace shell cache — the Sentry
 *     product carries its own install identity via
 *     /brand/sentry/manifest.webmanifest and runs online-first);
 *   • Capacitor/native hooks (Sentry web product);
 *   • the workspace analytics/product-signal publishers.
 */
import * as React from 'react';
import ReactDOM from 'react-dom/client';
import '../index.css';
// P0 contrast fix — MUST come after index.css (same ordering rule as the
// workspace boot: generated utilities land last, the foreground re-pointings
// have to win the cascade).
import '../styles/foreground-overrides.css';
// Dark-theme text foreground layer + .paper-surface (2026-12-26 legibility overhaul).
import '../styles/dark-text-foreground.css';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { BrowserRouter } from 'react-router-dom';
import { AppProvider } from '../contexts/AppProvider';

import GlobalErrorBoundary from '../components/GlobalErrorBoundary';
import ConvexErrorBoundary from '../components/ConvexErrorBoundary';
import { SentryStandaloneApp } from './SentryApp';
// D3 / B1 (standalone experience): the shared feedback surface rides the SAME
// ActivityIsland the workspace boots — one island, no second toast store.
// It is mounted HERE, in the entry file, so the embedded shape (App.tsx
// mounting SentryStandaloneApp under the workspace's own island) can never
// render two. This is a ui component, NOT a workspace shell module (the
// landmark test bans shell imports; the island is shell-free).
import ActivityIsland from '../components/ActivityIsland';
import ErrorBoundary from '../components/ErrorBoundary';
// ONE Convex URL resolver app-wide — no hardcoded fallback ever.
import { convexUrlFromEnv } from '../utils/convexEnv';

// ─── Global unhandled promise rejection handler (same contract as the
//     workspace boot — Safari/iOS must never hard-crash on a stray
//     rejection) ─────────────────────────────────────────────────────────
window.addEventListener('unhandledrejection', (event) => {
    console.error('[Sentry unhandled rejection]', event.reason);
    event.preventDefault();
});

const CONVEX_URL = convexUrlFromEnv();
const convex = new ConvexReactClient(CONVEX_URL, { unsavedChangesWarning: false });

const rootElement = document.getElementById('root');
if (!rootElement) {
    throw new Error('Could not find root element to mount the Sentry application');
}

const root = ReactDOM.createRoot(rootElement);

root.render(
    <React.StrictMode>
        <GlobalErrorBoundary>
            <ConvexProvider client={convex}>
                <ConvexErrorBoundary>
                    {/* UIProvider consumes useNavigate/useLocation — the
                        standalone boot MUST supply a Router context like the
                        workspace and admin boots do. SentryApp drives the
                        URL itself with history.pushState; the Router here
                        only hosts the shared context (real pathname → the
                        same SEO/telemetry mapping the workspace gets). */}
                    <BrowserRouter>
                        <AppProvider>
                            <SentryStandaloneApp />
                            {/* The ONE island — the same component the
                                workspace mounts, under the same UIProvider.
                                ErrorBoundary keeps a feedback-surface crash
                                from taking the product down. */}
                            <ErrorBoundary fallback={null}>
                                <ActivityIsland />
                            </ErrorBoundary>
                        </AppProvider>
                    </BrowserRouter>
                </ConvexErrorBoundary>
            </ConvexProvider>
        </GlobalErrorBoundary>
    </React.StrictMode>,
);
