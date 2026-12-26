import React, { useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { Download, Share, MonitorDown } from 'lucide-react';

import { Button } from './ui';
import { Z_CLASS } from '../overlays/constants';
import { useAuth } from '../contexts/AuthContext';
import { useProduct } from '../contexts/ProductContext';
import { UserRole } from '../types';
import { usePwaInstallPrompt } from '../hooks/usePwaInstallPrompt';
import {
  INSTALL_COPY,
  appleTitleFor,
  defaultManifestHref,
  DEFAULT_APPLE_TITLE,
  dismissedAtKeyFor,
  isAppShell,
  manifestHrefFor,
  resolveInstallVariant,
  resolveInstallVariantForRoute,
  resolvePwaSurfaceLive,
  setAppleTitle,
  setManifestLink,
} from '../utils/pwaInstall';

/**
 * InstallPromptCard — the "Add to Home Screen" nudge (bottom-right,
 * PracticePro light aesthetic, product-scoped).
 *
 * WHEN IT SHOWS (all must hold — see usePwaInstallPrompt for the event
 * half and pwaInstall.ts for the pure gates):
 *   - the user is signed in (never during impersonation — the admin
 *     previewing a portal is not the portal's device), OR — since the
 *     Portal PWA round (CSO brief, Chunk 6) — an ANONYMOUS visitor standing
 *     on /portal/tenant/login or /portal/client/login (pre-auth nudge),
 *   - a plain browser tab: not the Capacitor APK, not an already
 *     installed standalone window,
 *   - the browser can actually install (Chromium beforeinstallprompt) or
 *     is iOS/desktop-Safari, which get a manual Add-to-Home-Screen/Add-to-
 *     Dock hint instead of a dead button,
 *   - the product/portal context has resolved (no wrong-name flashes),
 *   - 8s after all of the above, and never within the 21-day "Not now"
 *     cooldown (remembered PER PORTAL) or after a completed install.
 *
 * WHAT IT SAYS (owner-approved, 2026-12-13):
 *   workspace → "Add PracticePro Atrium | Vega | Komplete to Home Screen"
 *   residents → "Add Resident Portal to Home Screen"
 *   clients   → "Add Client Portal to Home Screen"
 * The subtitle promises one-tap access only — no offline claims (there
 * is no service worker to back them).
 *
 * The card also keeps <link rel="manifest"> pointed at the CURRENT
 * context's manifest (name/mark/theme of the product or portal), so what
 * the browser installs is what the card advertised.
 */
const InstallPromptCard: React.FC<{ hidden?: boolean }> = ({ hidden = false }) => {
    const { currentUser, isImpersonating } = useAuth();
    const { product, isProductResolved } = useProduct();
    const location = useLocation();

    const role: string | undefined = currentUser?.role;
    const isPortalUser = role === UserRole.Tenant || role === UserRole.Client;

    // Portal roles resolve straight from the role (a Komplete firm's
    // tenant is still a resident); workspace users need the product
    // context to have resolved from real data.
    // VEGA TITLE ISOLATION (owner directive §8): the surface refines the
    // workspace resolution — the Vega shell never swaps to Komplete copy or
    // manifest, whatever the firm's product record says.
    const pwaSurface = resolvePwaSurfaceLive(location.pathname, location.search, product);
    const roleVariant = useMemo(
        () => resolveInstallVariant(role, product, isPortalUser || isProductResolved, pwaSurface),
        [role, product, isPortalUser, isProductResolved, pwaSurface],
    );

    // PORTAL PWA (CSO brief, Chunk 6.2): an ANONYMOUS visitor standing on
    // one of the two portal login routes gets the matching PORTAL card —
    // "when a resident or client VISITS or logs into" the portal. Signed-in
    // users keep the role/product resolution above; nobody else gets a
    // pre-auth card.
    const routeVariant = useMemo(
        () => (roleVariant ? null : resolveInstallVariantForRoute(location.pathname, role)),
        [roleVariant, location.pathname, role],
    );
    const variant = roleVariant ?? routeVariant;

    // The card's auth gate: signed in (never impersonating), OR standing
    // on a portal login route as the pre-auth install nudge.
    const authed = (!!currentUser && !isImpersonating) || routeVariant !== null;
    const { platform, canPrompt, promptInstall, dismiss } = usePwaInstallPrompt(
        authed,
        variant !== null,
        8000,
        dismissedAtKeyFor(variant),
    );

    // ── Manifest swap: install what the card advertised ─────────────────
    // Also swaps the home-screen label (apple-mobile-web-app-title) so an
    // installed Residents'/Clients' Portal is NAMED as the portal, not the
    // main PracticePro app (restored on unmount).
    //
    // LOGO-SWAP LOOP FIX (2026-12-15, owner direction): the swap is FROZEN
    // inside an app shell (installed standalone PWA or the APK). Switching
    // workspaces or themes inside the app must never mutate the installed
    // PWA's manifest identity — the recurring Chrome "Review logo and
    // name updates" dialog was fed by exactly that in-shell churn. In a
    // shell the link keeps whatever index.html shipped (the stable root
    // manifest); the browser is not re-installing an already-installed app.
    // In regular browser tabs the swap still runs so each surface can
    // offer its own product-scoped install.
    const inAppShell = isAppShell();
    useEffect(() => {
        if (inAppShell) return;
        if (!variant) return;
        setManifestLink(manifestHrefFor(variant));
        setAppleTitle(appleTitleFor(variant));
        return () => {
            setManifestLink(defaultManifestHref());
            setAppleTitle(DEFAULT_APPLE_TITLE);
        };
    }, [variant, inAppShell]);

    if (!canPrompt || hidden || !variant) return null;

    const copy = INSTALL_COPY[variant];
    const isHint = platform === 'ios' || platform === 'safari-desktop';

    return (
        <div
            role="status"
            aria-label={copy.title}
            // Placement (owner spec: bottom-right, never over working
            // chrome). WORKSPACE mobile sits above the bottom nav (3.5rem)
            // + the ALOA FAB (bottom-20 + ~3.5rem); desktop sits above the
            // FAB (bottom-8 + 3.5rem). PORTALS have their own slimmer
            // bottom nav and no FAB, so they hug the corner — above the
            // portal nav + safe area on mobile.
            className={`fixed right-4 md:right-6 ${Z_CLASS.installPrompt} animate-slide-in-up ${
                isPortalUser
                    ? 'bottom-[calc(5.5rem+var(--safe-bottom,0px))] md:bottom-6'
                    : 'bottom-[10rem] md:bottom-28'
            } w-[min(92vw,340px)] pointer-events-auto`}
        >
            <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-slate-200/80 dark:border-zinc-700/60 overflow-hidden">
                {/* Brand accent bar — the corporate green, like the APK
                    update banner (one system, one accent). */}
                <div className="h-1 w-full bg-gradient-to-r from-primary-600 to-primary-500" />

                <div className="p-4">
                    <div className="flex items-start gap-3 mb-3">
                        <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center overflow-hidden">
                            <img src={copy.markUrl} alt={copy.markAlt} width={40} height={40} className="w-10 h-10 rounded-lg" />
                        </div>
                        <div className="flex-1 min-w-0">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                                {copy.title}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
                                {copy.subtitle}
                            </p>
                        </div>
                    </div>

                    {isHint ? (
                        /* iOS / desktop Safari: beforeinstallprompt never
                           fires — guide the manual path instead of a dead
                           button (owner spec §1.3). */
                        <div className="mb-3 rounded-lg bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800/50 px-3 py-2.5">
                            <div className="flex items-start gap-2.5">
                                {platform === 'ios' ? (
                                    <Share className="w-4 h-4 mt-0.5 text-primary-700 dark:text-primary-300 shrink-0" aria-hidden="true" />
                                ) : (
                                    <MonitorDown className="w-4 h-4 mt-0.5 text-primary-700 dark:text-primary-300 shrink-0" aria-hidden="true" />
                                )}
                                <p className="text-xs text-primary-900 dark:text-primary-100 leading-relaxed">
                                    {platform === 'ios'
                                        ? "In your browser's menu, tap Share, then choose Add to Home Screen."
                                        : 'In Safari, open the File menu and choose Add to Dock.'}
                                </p>
                            </div>
                        </div>
                    ) : null}

                    <div className="flex gap-2">
                        {!isHint && (
                            <Button
                                variant="primary"
                                size="sm"
                                icon={Download}
                                activePress
                                onClick={() => { void promptInstall(); }}
                                className="flex-1"
                            >
                                {copy.installLabel}
                            </Button>
                        )}
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={dismiss}
                            className={isHint ? 'flex-1' : undefined}
                        >
                            Not now
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default InstallPromptCard;
