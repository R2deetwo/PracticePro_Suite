import React, { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Logo } from '../constants';
import { useUI } from '../contexts/UIContext';
import { cachedUserStorageKey } from '../utils/authStorage';
import { openMainSiteExternal, resolvePwaSurface, surfaceWebsitePath, websiteUrlForShell, type PwaSurface } from '../utils/pwaInstall';

/**
 * PwaAuthLanding — the direct-to-auth screen for installed workspace PWAs
 * (Unified Builder Pass Chunk 1, 2026-12-15).
 *
 * An installed standalone PWA must NEVER open on the marketing landing
 * pages. Without an active (or remembered) session the shell lands here —
 * the surface's own Login / Sign-Up screen — mirroring the native APK's
 * auth landing. Portal login routes (/portal/tenant/login, /portal/client/login), the Sentry/CSO
 * portal (/sentry) and the gatehouse terminal (/gatehouse) each have their
 * own dedicated login screens mounted earlier in the router; this screen
 * covers the workspace surfaces (Atrium, Vega, Komplete).
 *
 * Surface resolution (resolvePwaSurface): the ?shell= marker on the
 * workspace manifests' start_url → the route itself → the last cached
 * user's product → the neutral PracticePro surface (SIMPLIFY S1, doc 04
 * §3 action 5: the pre-auth default no longer advertises the internal-only
 * Komplete brand; explicit komplete markers / cached unified users still
 * resolve to Komplete — D3 keeps their in-app identity unchanged).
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
        name: string;
        tagline: string;
        bg: string;
        logoColor: string;
        primaryBtn: string;
        primaryHover: string;
        chip: string;
    }
> = {
    atrium: {
        name: 'PracticePro Atrium',
        tagline: 'Property management for Nigerian portfolios — rent, service charge, residents and maintenance.',
        bg: 'bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950',
        logoColor: 'text-emerald-500',
        primaryBtn: 'bg-emerald-600 hover:bg-emerald-700 shadow-xl shadow-emerald-600/30',
        primaryHover: 'hover:bg-emerald-700',
        chip: 'text-emerald-400 border-emerald-500/20 bg-emerald-500/10',
    },
    vega: {
        name: 'PracticePro Vega',
        tagline: 'The legal practice operating system — matters, court tracking, documents and research.',
        bg: 'bg-gradient-to-br from-blue-950 via-slate-900 to-slate-950',
        logoColor: 'text-blue-500',
        primaryBtn: 'bg-blue-700 hover:bg-blue-800 shadow-xl shadow-blue-700/30',
        primaryHover: 'hover:bg-blue-800',
        chip: 'text-blue-400 border-blue-500/20 bg-blue-500/10',
    },
    komplete: {
        name: 'PracticePro Komplete',
        tagline: 'One workspace for legal and property operations — the complete operating system.',
        bg: 'bg-gradient-to-br from-slate-900 via-zinc-950 to-slate-950',
        logoColor: 'text-emerald-500',
        primaryBtn: 'bg-primary-600 hover:bg-primary-700 shadow-xl shadow-primary-600/30',
        primaryHover: 'hover:bg-primary-700',
        chip: 'text-primary-400 border-primary-500/20 bg-primary-500/10',
    },
    // SIMPLIFY S1 (owner decision 2026-12-18, doc 04 §3 action 5): the
    // no-signal pre-auth default — the SUITE brand, not any one product.
    // Komplete branding stays exactly where it is legitimate: an explicit
    // ?shell=komplete marker or a cached unified tenant (post-auth, D3).
    practicepro: {
        name: 'PracticePro',
        tagline: 'Sign in to your legal or property workspace.',
        bg: 'bg-gradient-to-br from-slate-900 via-zinc-950 to-slate-950',
        logoColor: 'text-emerald-500',
        primaryBtn: 'bg-primary-600 hover:bg-primary-700 shadow-xl shadow-primary-600/30',
        primaryHover: 'hover:bg-primary-700',
        chip: 'text-primary-400 border-primary-500/20 bg-primary-500/10',
    },
};

/** Best-effort read of the last cached user's product (scope-aware key —
 *  the :pwa namespace inside an installed shell, :web in a browser tab). */
function readCachedProduct(): string | null {
    try {
        const raw = localStorage.getItem(cachedUserStorageKey());
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed?.product ?? null;
    } catch {
        return null;
    }
}

const PwaAuthLanding: React.FC = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { openModal, navigateTo } = useUI();

    const surface = useMemo(
        () => resolvePwaSurface(location.pathname, location.search, readCachedProduct()),
        [location.pathname, location.search],
    );
    const justSignedOut = useMemo(
        () => new URLSearchParams(location.search).get('signedout') === '1',
        [location.search],
    );
    const brand = SURFACE[surface];

    return (
        <div className={`h-[100dvh] flex flex-col items-center justify-between ${brand.bg} px-6 pt-safe pb-safe`}>
            {/* Top spacer */}
            <div className="flex-1" />

            {/* Logo + Branding */}
            <div className="flex flex-col items-center gap-4">
                <Logo className={`w-20 h-20 ${brand.logoColor}`} />
                <div className="text-center">
                    <h1 className="text-2xl font-bold text-white tracking-tight">{brand.name}</h1>
                    <p className="text-sm text-slate-400 mt-1 max-w-xs leading-relaxed">{brand.tagline}</p>
                </div>
                {justSignedOut && (
                    <p className="text-xs font-semibold text-slate-400 bg-white/5 border border-white/10 rounded-full px-3 py-1.5">
                        You've been signed out
                    </p>
                )}
            </div>

            {/* Auth actions — PERMANENT, the shell's whole purpose */}
            <div className="w-full max-w-sm space-y-3 pb-8 pt-8">
                <button
                    onClick={() => openModal('login')}
                    className={`active-press-lg w-full py-4 text-white font-bold text-base rounded-2xl transition-all ${brand.primaryBtn}`}
                >
                    Log In
                </button>
                <button
                    onClick={() => openModal('signup')}
                    className="active-press-lg w-full py-4 bg-white/10 hover:bg-white/20 text-white font-bold text-base rounded-2xl border border-white/20 backdrop-blur-sm transition-all"
                >
                    Sign Up
                </button>

                {/* Portal + gatehouse entry points — dedicated login screens,
                    kept one tap away (in-app routes, not marketing). */}
                <div className="pt-3 border-t border-white/10">
                    <p className="text-xs text-slate-500 text-center mb-2">
                        Portal or gatehouse user?
                    </p>
                    <div className="flex gap-2 justify-center">
                        <button
                            onClick={() => navigate('/portal/tenant/login')}
                            className="active-press touch-target flex-1 py-2.5 text-xs font-bold text-emerald-400 rounded-lg bg-emerald-500/10 border border-emerald-500/20 transition-all"
                        >
                            Residents' Portal
                        </button>
                        <button
                            onClick={() => navigate('/portal/client/login')}
                            className="active-press touch-target flex-1 py-2.5 text-xs font-bold text-blue-400 rounded-lg bg-blue-500/10 border border-blue-500/20 transition-all"
                        >
                            Clients' Portal
                        </button>
                        <button
                            onClick={() => navigate('/sentry')}
                            className="active-press touch-target flex-1 py-2.5 text-xs font-bold text-amber-400 rounded-lg bg-amber-500/10 border border-amber-500/20 transition-all"
                        >
                            Gatehouse
                        </button>
                    </div>
                </div>

                {/* Unobtrusive legal + external website hand-off (Chunk 2:
                    marketing opens in the EXTERNAL browser, never in-shell;
                    Terms/Privacy are in-app doc views, not a marketing page). */}
                <div className="flex items-center justify-center gap-3 pt-3 text-xs text-slate-500">
                    <button
                        onClick={() => openMainSiteExternal(websiteUrlForShell(surfaceWebsitePath(surface)))}
                        className="inline-flex items-center gap-1 hover:text-slate-300 transition-colors"
                    >
                        Open website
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
