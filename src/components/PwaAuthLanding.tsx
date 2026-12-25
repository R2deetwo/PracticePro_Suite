import React, { useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Logo } from '../constants';
import { useUI } from '../contexts/UIContext';
import { cachedUserStorageKey } from '../utils/authStorage';
import {
    openMainSiteExternal,
    resolvePwaSurfaceLive,
    surfaceWebsitePath,
    websiteUrlForShell,
    type PwaSurface,
} from '../utils/pwaInstall';
import { PRODUCT_SURFACES, type SurfaceAuthEntry } from '../config/productSurfaces';

/**
 * PwaAuthLanding — the direct-to-auth screen for installed workspace PWAs
 * (Unified Builder Pass Chunk 1, 2026-12-15; product-scoped round Phase 4,
 * 2026-12-22).
 *
 * An installed standalone PWA must NEVER open on the marketing landing
 * pages. Without an active (or remembered) session the shell lands here —
 * the surface's own Login / Sign-Up screen — mirroring the native APK's
 * auth landing. Portal login routes (/portal/tenant/login, /portal/client/login), the Sentry/CSO
 * portal (/sentry) and the gatehouse terminal (/gatehouse) each have their
 * own dedicated login screens mounted earlier in the router; this screen
 * covers the workspace surfaces (Atrium, Vega, Komplete).
 *
 * PHASE 4 CORRECTION — entry-point visibility is PRODUCT-SPECIFIC and
 * rendered from the canonical registry (src/config/productSurfaces.ts):
 *   - Vega shows ONLY Log In / Sign Up. No Residents' Portal, no
 *     Gatehouse, no Clients' Portal button (the Client Portal keeps its
 *     dedicated portal URL and installation identity).
 *   - Atrium shows Log In / Sign Up and the Residents' Portal secondary
 *     entry. No Gatehouse as a general workspace entry, no legal-only
 *     entries. (Sentry stays behind the firm's existing Sentry entitlement
 *     inside the Atrium security workflows — never a universal launcher.)
 *   - Komplete shows ONLY Log In / Sign Up — no generic portal strip
 *     (portal users use their dedicated portal login URLs; Sentry is
 *     separately entitled and never implied by Komplete).
 * The visual language, layout, responsive behaviour, brand marks and
 * colour tokens are unchanged.
 *
 * Surface resolution (resolvePwaSurfaceLive): the ?shell= marker on the
 * workspace manifests' start_url (persisted per window so it survives
 * navigation) → the persisted marker → the route itself → the last cached
 * user's product → the neutral PracticePro surface (SIMPLIFY S1: the
 * pre-auth default advertises the suite, not the internal-only Komplete
 * brand; explicit komplete markers / cached unified users still resolve
 * to Komplete — D3 keeps their in-app identity unchanged).
 *
 * Chunk 2: the "Open website" link hands off to the EXTERNAL browser
 * (openMainSiteExternal) so a marketing page can never trap the user
 * inside the shell; Terms/Privacy stay as unobtrusive in-app views.
 *
 * HIJACK FIX (2026-12-15): the handoff is now surface-aware (a Vega shell
 * opens the VEGA site, not Atrium's) and carries the ?web=1 marker — on
 * Android it is forced out to the real browser via the Chrome intent; on
 * any platform where the URL is still captured into a shell, the marker
 * makes the shell render the marketing page instead of this login (no
 * login-screen loop).
 */

const SURFACE: Record<
    PwaSurface,
    {
        tagline: string;
        bg: string;
        logoColor: string;
        primaryBtn: string;
        primaryHover: string;
        chip: string;
        websiteLabel: string;
        browserTitle: string;
    }
> = {
    atrium: {
        tagline: PRODUCT_SURFACES.atrium.authLanding.subtitle,
        bg: 'bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950',
        logoColor: 'text-emerald-500',
        primaryBtn: 'bg-emerald-600 hover:bg-emerald-700 shadow-xl shadow-emerald-600/30',
        primaryHover: 'hover:bg-emerald-700',
        chip: 'text-emerald-400 border-emerald-500/20 bg-emerald-500/10',
        websiteLabel: 'Open Atrium website',
        browserTitle: PRODUCT_SURFACES.atrium.displayName,
    },
    vega: {
        tagline: PRODUCT_SURFACES.vega.authLanding.subtitle,
        bg: 'bg-gradient-to-br from-blue-950 via-slate-900 to-slate-950',
        logoColor: 'text-blue-500',
        primaryBtn: 'bg-blue-700 hover:bg-blue-800 shadow-xl shadow-blue-700/30',
        primaryHover: 'hover:bg-blue-800',
        chip: 'text-blue-400 border-blue-500/20 bg-blue-500/10',
        websiteLabel: 'Open Vega website',
        browserTitle: PRODUCT_SURFACES.vega.displayName,
    },
    komplete: {
        tagline: PRODUCT_SURFACES.komplete.authLanding.subtitle,
        bg: 'bg-gradient-to-br from-slate-900 via-zinc-950 to-slate-950',
        logoColor: 'text-emerald-500',
        primaryBtn: 'bg-primary-600 hover:bg-primary-700 shadow-xl shadow-primary-600/30',
        primaryHover: 'hover:bg-primary-700',
        chip: 'text-primary-400 border-primary-500/20 bg-primary-500/10',
        websiteLabel: 'Open website',
        browserTitle: PRODUCT_SURFACES.komplete.displayName,
    },
    // SIMPLIFY S1 (owner decision 2026-12-18, doc 04 §3 action 5): the
    // no-signal pre-auth default — the SUITE brand, not any one product.
    // Komplete branding stays exactly where it is legitimate: an explicit
    // ?shell=komplete marker or a cached unified tenant (post-auth, D3).
    practicepro: {
        tagline: 'Sign in to your legal or property workspace.',
        bg: 'bg-gradient-to-br from-slate-900 via-zinc-950 to-slate-950',
        logoColor: 'text-emerald-500',
        primaryBtn: 'bg-primary-600 hover:bg-primary-700 shadow-xl shadow-primary-600/30',
        primaryHover: 'hover:bg-primary-700',
        chip: 'text-primary-400 border-primary-500/20 bg-primary-500/10',
        websiteLabel: 'Open website',
        browserTitle: 'PracticePro',
    },
    // SENTRY FALLBACK (type-completeness + Phase 4): the router mounts the
    // dedicated Sentry screens at /sentry and /gatehouse BEFORE this
    // component, so a workspace-surface landing with the sentry context is
    // not a normal path — but if the shell ever lands here with the Sentry
    // marker (e.g. a copied start URL onto a workspace route), the screen
    // shows the product's own identity and its two authorised doors —
    // never a Vega/Atrium signup or a portal strip.
    sentry: {
        tagline: PRODUCT_SURFACES.sentry.authLanding.subtitle,
        bg: 'bg-gradient-to-br from-slate-900 via-slate-950 to-slate-950',
        logoColor: 'text-slate-200',
        primaryBtn: 'bg-amber-600 hover:bg-amber-700 shadow-xl shadow-amber-600/30',
        primaryHover: 'hover:bg-amber-700',
        chip: 'text-amber-400 border-amber-500/20 bg-amber-500/10',
        websiteLabel: 'Open website',
        browserTitle: PRODUCT_SURFACES.sentry.displayName,
    },
};

/**
 * The auth actions a surface's landing may show. Login/Sign-Up always come
 * from the canonical registry (the two workspace actions every surface
 * shares); the registry's secondary entries (Atrium → Residents' Portal)
 * are the ONLY pre-auth portal buttons this screen can ever render. There
 * is deliberately NO entry in the registry that would put a Clients'
 * Portal or Gatehouse button on a workspace launcher.
 */
function surfaceAuthEntries(surface: PwaSurface): readonly SurfaceAuthEntry[] {
    if (surface === 'atrium') return PRODUCT_SURFACES.atrium.authEntries;
    if (surface === 'vega') return PRODUCT_SURFACES.vega.authEntries;
    if (surface === 'komplete') return PRODUCT_SURFACES.komplete.authEntries;
    if (surface === 'sentry') return PRODUCT_SURFACES.sentry.authEntries;
    // The neutral suite surface: exactly the two workspace actions — never
    // a generic company launcher with every product's portal buttons.
    return [
        { id: 'login', label: 'Log In', destination: 'login', tone: '' },
        { id: 'signup', label: 'Sign Up', destination: 'signup', tone: '' },
    ];
}

/** Best-effort read of the last cached user's product (scope-aware key —
 *  the :pwa:surface namespace inside an installed shell, :web in a tab). */
function readCachedProduct(): string | null {
    try {
        const raw = localStorage.getItem(cachedUserStorageKey());
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed?.user?.product ?? parsed?.product ?? null;
    } catch {
        return null;
    }
}

const PwaAuthLanding: React.FC = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { openModal, navigateTo } = useUI();

    const surface = useMemo(
        () => resolvePwaSurfaceLive(location.pathname, location.search, readCachedProduct()),
        [location.pathname, location.search],
    );
    const justSignedOut = useMemo(
        () => new URLSearchParams(location.search).get('signedout') === '1',
        [location.search],
    );
    const brand = SURFACE[surface];
    const entries = useMemo(() => surfaceAuthEntries(surface), [surface]);

    // PHASE 8 (brand consistency): the browser title must agree with the
    // manifest identity — an installed Vega PWA never shows a contradicting
    // document.title on its auth screen.
    useEffect(() => {
        const previous = document.title;
        document.title = brand.browserTitle;
        return () => { document.title = previous; };
    }, [brand.browserTitle]);

    const handleEntry = (entry: SurfaceAuthEntry) => {
        if (entry.destination === 'login') { openModal('login'); return; }
        if (entry.destination === 'signup') { openModal('signup'); return; }
        navigate(entry.destination);
    };

    return (
        <div className={`h-[100dvh] flex flex-col items-center justify-between ${brand.bg} px-6 pt-safe pb-safe`}>
            {/* Top spacer */}
            <div className="flex-1" />

            {/* Logo + Branding */}
            <div className="flex flex-col items-center gap-4">
                <Logo className={`w-20 h-20 ${brand.logoColor}`} />
                <div className="text-center">
                    <h1 className="text-2xl font-bold text-white tracking-tight">{brand.browserTitle}</h1>
                    <p className="text-sm text-slate-400 mt-1 max-w-xs leading-relaxed">{brand.tagline}</p>
                </div>
                {justSignedOut && (
                    <p className="text-xs font-semibold text-slate-400 bg-white/5 border border-white/10 rounded-full px-3 py-1.5">
                        You've been signed out
                    </p>
                )}
            </div>

            {/* Auth actions — PERMANENT, the shell's whole purpose. Rendered
                from the canonical registry: product-specific entry points
                only (Atrium adds the Residents' Portal; nothing else adds
                a portal strip). */}
            <div className="w-full max-w-sm space-y-3 pb-8 pt-8">
                {entries.map((entry) => (
                    <button
                        key={entry.id}
                        onClick={() => handleEntry(entry)}
                        className={
                            entry.id === 'login'
                                ? `active-press-lg w-full py-4 text-white font-bold text-base rounded-2xl transition-all ${brand.primaryBtn}`
                                : entry.id === 'signup'
                                    ? 'active-press-lg w-full py-4 bg-white/10 hover:bg-white/20 text-white font-bold text-base rounded-2xl border border-white/20 backdrop-blur-sm transition-all'
                                    : `active-press touch-target w-full py-3 text-xs font-bold rounded-lg border transition-all ${entry.tone}`
                        }
                    >
                        {entry.label}
                    </button>
                ))}

                {/* Unobtrusive legal + external website hand-off (Chunk 2:
                    marketing opens in the EXTERNAL browser, never in-shell;
                    Terms/Privacy are in-app doc views, not a marketing page). */}
                <div className="flex items-center justify-center gap-3 pt-3 text-xs text-slate-500">
                    <button
                        onClick={() => openMainSiteExternal(websiteUrlForShell(surfaceWebsitePath(surface)))}
                        className="inline-flex items-center gap-1 hover:text-slate-300 transition-colors"
                    >
                        {brand.websiteLabel}
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <span className="text-slate-700">·</span>
                    <button
                        onClick={() => navigateTo('termsOfService')}
                        className="hover:text-slate-300 transition-colors"
                    >
                        Terms
                    </button>
                    <span className="text-slate-700">·</span>
                    <button
                        onClick={() => navigateTo('privacyPolicy')}
                        className="hover:text-slate-300 transition-colors"
                    >
                        Privacy
                    </button>
                </div>
            </div>

            {/* Bottom spacer */}
            <div className="flex-1" />
        </div>
    );
};

export default PwaAuthLanding;
