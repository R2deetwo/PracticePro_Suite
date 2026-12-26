/**
 * SentryApp — the standalone SENTRY application root and router
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The product's own app: auth → onboarding → entitlement gate → shell.
 * This is the component sentry.html boots (via src/sentry/main.tsx) on a
 * dedicated Sentry deployment, and the component App.tsx mounts at
 * /sentry/admin (and the /sentry/app preview surface) on the shared
 * deployment — ONE product experience on every deployment shape.
 *
 * ROUTING (pathname-based, the same contract the workspace uses — no
 * react-router dependency): the shell mounts under whichever base path
 * the deployment uses:
 *
 *   dedicated domain      base ''            →  /operations/live, …
 *   shared preview        base '/sentry/app' →  /sentry/app/operations/live, …
 *   shared admin route    base '/sentry/admin' (the historical entry)
 *
 * The nav-registry paths are appended to the base. The gatehouse portal
 * (/sentry) renders INSIDE this app on a dedicated deployment (the
 * product owns its whole surface) via the real SentryPortal component.
 *
 * AUTH: the shared AuthContext (server-verified sessions). Unauthenticated
 * → the product's own sign-in screen (SentrySignIn). A firm-less sentry
 * product user → the standalone org + facility journey (SentryOnboarding).
 * Everything else sits behind the SentryAdminGate — the same server-verdict
 * entitlement gate the standalone console has always used (Atrium membership
 * alone is never access).
 *
 * LEGACY ANCHORS: old #sentry-admin-<id> deep links resolve onto the new
 * information architecture (navigation.tsx legacyAnchor map) — bookmarks
 * from the intermediate surface keep landing on the same capability.
 *
 * TAB IDENTITY: the shell owns the tab title (the workspace title/?app=
 * writer skips Sentry-owned routes — see App.tsx TASK 16).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { useAuth } from '../contexts/AuthContext';
import { VmsAccessGate } from '../components/SecurityAccessView';
import { SentrySignIn } from './SentrySignIn';
import { SentryShell } from './SentryShell';
import { SentryScopeProvider } from './SentryScopeProvider';
import { SentryNavContext } from './navContext';
import {
    SENTRY_HOME_PATH,
    SENTRY_NAV,
    sentryNavItemForLegacyAnchor,
    sentryNavItemForPath,
    type SentryNavItem,
} from './navigation';

const SentryPortal = React.lazy(() =>
    import('../components/sentry/SentryPortal').then((m) => ({ default: m.SentryPortal })),
);
const SentryOnboarding = React.lazy(() =>
    import('../components/sentry/SentryOnboarding').then((m) => ({ default: m.SentryOnboarding })),
);

/** Detect the base path this deployment mounts the app under (exported
 *  for the standalone-app contract tests). */
export function sentryBasePath(pathname: string): string {
    if (pathname === '/sentry/app' || pathname.startsWith('/sentry/app/')) return '/sentry/app';
    if (pathname === '/sentry/admin' || pathname.startsWith('/sentry/admin/')) return '/sentry/admin';
    return '';
}

const Splash: React.FC<{ message: string }> = ({ message }) => (
    <div className="min-h-[100dvh] bg-slate-950 flex items-center justify-center" role="status" aria-label={message} data-testid="sentry-app-splash">
        <div className="text-center">
            <p className="text-sm font-black tracking-[0.18em] text-slate-200">SENTRY</p>
            <p className="text-xs text-slate-500 mt-1.5">{message}</p>
        </div>
    </div>
);

const legacyAnchorOf = (): string | null => {
    const m = window.location.hash.match(/^#sentry-admin-([a-z]+)$/);
    return m ? m[1] : null;
};

export const SentryStandaloneApp: React.FC = () => {
    const { currentUser, isLoadingSession } = useAuth();

    const [pathname, setPathname] = useState<string>(() =>
        typeof window === 'undefined' ? '/' : window.location.pathname,
    );

    // ── History plumbing (pathname is the routing contract) ──────────────
    useEffect(() => {
        const onPop = () => setPathname(window.location.pathname);
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    const basePath = sentryBasePath(pathname);
    const subPath = basePath ? pathname.slice(basePath.length) || '/' : pathname;

    const navigate = useCallback((path: string) => {
        const target = `${sentryBasePath(window.location.pathname)}${path}`;
        window.history.pushState({}, '', target);
        setPathname(target);
    }, []);

    // ── Legacy #sentry-admin-<id> anchors resolve onto the new IA ────────
    useEffect(() => {
        const anchor = legacyAnchorOf();
        if (!anchor) return;
        const mapped = sentryNavItemForLegacyAnchor(anchor);
        if (mapped) navigate(mapped.path);
    }, [navigate]);

    // ── Auth states ──────────────────────────────────────────────────────
    if (isLoadingSession) {
        return <Splash message="Starting…" />;
    }

    if (!currentUser) {
        return <SentrySignIn />;
    }

    const firmId = String((currentUser as any)?.firmId || '');
    const product = String((currentUser as any)?.product || '');

    // A verified user who has not finished the standalone organisation
    // journey completes it HERE (never in the workspace wizard).
    if (!firmId) {
        if (product === 'sentry') {
            return (
                <React.Suspense fallback={<Splash message="Preparing your organisation setup…" />}>
                    <SentryOnboarding onComplete={() => navigate(SENTRY_HOME_PATH)} />
                </React.Suspense>
            );
        }
        // A firm-less non-sentry user has nothing to do in this product —
        // the sign-in screen is the honest stop (their workspace lives in
        // the main app on the shared deployment).
        return <SentrySignIn />;
    }

    return <SentryAuthenticatedApp basePath={basePath} subPath={subPath} navigate={navigate} firmId={firmId} />;
};

/**
 * The authenticated product: route resolution + the entitlement gate +
 * the shell. Split so the auth states above stay flat and readable.
 */
const SentryAuthenticatedApp: React.FC<{
    basePath: string;
    subPath: string;
    navigate: (path: string) => void;
    firmId: string;
}> = ({ basePath, subPath, navigate, firmId }) => {
    // Route resolution — the gatehouse portal is part of the product on a
    // dedicated deployment; every other sub-path maps to the nav registry
    // (unknown paths fall back to the home screen, never a 404).
    const isPortalRoute = subPath === '/sentry';

    const active: SentryNavItem = useMemo(() => {
        const hit = sentryNavItemForPath(subPath);
        return hit ?? SENTRY_NAV.find((n) => n.path === SENTRY_HOME_PATH)!;
    }, [subPath]);

    // ── Tab identity: the product owns its title on every surface (the
    //    portal carries its own — never fight it) ──────────────────────────
    useEffect(() => {
        if (isPortalRoute) return;
        const previous = document.title;
        document.title = `Sentry — ${active.label} | PracticePro`;
        return () => { document.title = previous; };
    }, [active.label, isPortalRoute]);

    const navApi = useMemo(() => ({ navigate, basePath }), [navigate, basePath]);

    if (isPortalRoute) {
        return (
            <React.Suspense fallback={<Splash message="Opening the gatehouse portal…" />}>
                <SentryPortal />
            </React.Suspense>
        );
    }

    // ── Entitlement gating — PER VIEW, the commercial surface OUTSIDE it
    // (the standalone admin surface's S-ARCH contract): an expired trial
    // must still reach Plans & billing (the self-serve paywall) — gating
    // the WHOLE shell would lock the user out of the one view that lets
    // them re-subscribe. Every non-commercial view sits behind the SAME
    // VmsAccessGate the workspace and the retired admin surface used; the
    // server re-asserts entitlement on every call regardless (the gate is
    // UX, the backend is the boundary).
    const view = active.id === 'plans' ? active.view() : <VmsAccessGate>{active.view()}</VmsAccessGate>;

    return (
        <SentryNavContext.Provider value={navApi}>
            <SentryScopeProvider firmId={firmId}>
                <SentryShell active={active}>
                    {view}
                </SentryShell>
            </SentryScopeProvider>
        </SentryNavContext.Provider>
    );
};

export default SentryStandaloneApp;
