import React from 'react';
import { Button } from './ui';
import { Logo } from '../constants';
import { useAuth } from '../contexts/AuthContext';
import {
    PRODUCT_SURFACES,
    surfacePermitsFirmProduct,
    type SurfaceId,
} from '../config/productSurfaces';
import { productDisplayName } from '../utils/productAccess';
import { openMainSiteExternal } from '../utils/pwaInstall';
import {
    surfaceErrorCopy,
    type ProductSurfaceErrorCode,
} from '../utils/productSurfaceErrors';
import {
    useProductSurfaceAccess,
    type ProductSurfaceVerdict,
} from '../hooks/useProductSurfaceAccess';

/**
 * ProductSurfaceGate — the HARD product-surface gate for the staff
 * workspace shell (product-scoped PWA round, Phase 5, 2026-12-22).
 *
 * THE RULE THIS ENFORCES: a manifest marker, a route, a client-side
 * product setting, a cached user record or a localStorage value is never
 * sufficient authorisation. The workspace mounts ONLY when the server's
 * verdict (api.sessions.resolveProductSurfaceAccess — bearer-verified
 * session → user → firm → canonical product → trial-aware plan → Sentry
 * entitlement) admits the attempted surface.
 *
 * Matching matrix (server verdict compared with the attempted surface):
 *   Vega PWA      admits server-verified Vega + Komplete firms
 *   Atrium PWA    admits server-verified Atrium + Komplete firms
 *   Komplete PWA  admits server-verified Komplete firms ONLY
 *   (the mirror lives in productSurfaces.surfacePermitsFirmProduct — pure,
 *   tested; the SERVER verdict is authoritative, this is its renderer)
 *
 * A neutral surface (browser tab, no start marker) applies NO product
 * expectation — every staff workspace keeps opening as it does today.
 *
 * Mismatch behaviour (owner spec): the unauthorised workspace NEVER
 * mounts, product-specific data never loads into the wrong shell, nothing
 * is silently switched and no firm is created or changed. The screen
 * offers "Open correct workspace" (the EXTERNAL browser at the firm's own
 * product page — in-shell navigation would keep this shell's identity)
 * and "Sign out" (which clears this surface's namespace only and revokes
 * the presented session server-side). An upgrade trail is a plain link to
 * the public website — it never implies payment has already changed
 * entitlement.
 *
 * OFFLINE: while the verdict is pending because the device is offline, the
 * gate defers to the EXISTING offline access rules (cached user + boot
 * grace) — this gate does not introduce a new connectivity requirement.
 */
export const ProductSurfaceGate: React.FC<{
    /** The attempted PWA surface (null/neutral = no product expectation). */
    surface: SurfaceId | 'practicepro' | null;
    children: React.ReactNode;
}> = ({ surface, children }) => {
    const attempted: SurfaceId | 'practicepro' = surface ?? 'practicepro';
    const verdict: ProductSurfaceVerdict = useProductSurfaceAccess(attempted);

    if (verdict.state === 'legacy') {
        // Bearer-less sessions (DEV demo user / the R17 retirement window):
        // no verdict exists to resolve — hand through; the R17 boot gate
        // owns retiring these sessions and the server gates keep ruling.
        return <>{children}</>;
    }

    if (verdict.state === 'pending') {
        // Hold the workspace until the verdict lands (transient for an
        // authenticated session — the user query already reached Convex).
        return <GateHoldState />;
    }

    if (verdict.state === 'unavailable') {
        return (
            <GateMessageScreen
                code="PWA_ENTITLEMENT_UNAVAILABLE"
                onPrimary={() => window.location.reload()}
                primaryLabel="Try again"
            />
        );
    }

    if (verdict.state === 'invalid') {
        return (
            <GateMessageScreen
                code="PWA_SESSION_INVALID"
                onPrimary={() => window.location.reload()}
                primaryLabel="Sign in again"
            />
        );
    }

    if (verdict.state === 'not_admissible') {
        // Pending/unverified accounts are normally handled earlier in the
        // router (the awaiting-approval screen); reaching the gate with
        // this state means the account may not enter any workspace.
        return <GateMessageScreen code="PWA_ROLE_NOT_ALLOWED" onPrimary={() => window.location.reload()} primaryLabel="Refresh" />;
    }

    // ── Resolved ─────────────────────────────────────────────────────────
    const { product } = verdict;

    if (!product) {
        // A verified staff session with NO resolvable firm row — the
        // workspace identity cannot be established server-side.
        return (
            <GateMessageScreen
                code="PWA_PRODUCT_UNRESOLVED"
                onPrimary={() => window.location.reload()}
                primaryLabel="Try again"
            />
        );
    }

    // Sentry surface in the workspace gate: standalone orgs only (vms-
    // entitled Atrium staff reach Sentry through their own workflows).
    if (attempted === 'sentry') {
        const standalone = product === 'sentry' || !!verdict.sentry?.entitled;
        if (!standalone) {
            return <GateMessageScreen code="PWA_SENTRY_ACCESS_REQUIRED" onPrimary={() => window.location.reload()} primaryLabel="Refresh" />;
        }
        return <>{children}</>;
    }

    // Concrete product surfaces apply the matching matrix; the neutral
    // surface grants every staff workspace (existing behaviour).
    if (attempted !== 'practicepro') {
        const permitted = surfacePermitsFirmProduct(attempted, product);
        if (!permitted) {
            return <ProductMismatchScreen attempted={attempted} firmProduct={product} />;
        }
    }

    return <>{children}</>;
};

export default ProductSurfaceGate;

/**
 * SentryAdminGate — admission for the standalone Sentry admin surface
 * (/sentry/admin, Phase 5: "Sentry PWA permitted identities"). A firm
 * enters ONLY when the server verdict says the organisation holds Sentry:
 * a standalone Sentry organisation (product 'sentry') OR a vms-entitled
 * firm (vmsEnabled capability + add-on/plan blob — the SAME rules
 * assertVmsEntitlement enforces on every Sentry call). Atrium membership
 * alone is never access; a Komplete subscription is never proof of Sentry.
 */
export const SentryAdminGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const attempted: SurfaceId | 'practicepro' = 'sentry';
    const verdict: ProductSurfaceVerdict = useProductSurfaceAccess(attempted);

    if (verdict.state === 'legacy') return <>{children}</>; // R17's jurisdiction (see ProductSurfaceGate)
    if (verdict.state === 'pending') return <GateHoldState />;
    if (verdict.state === 'unavailable') {
        return (
            <GateMessageScreen
                code="PWA_ENTITLEMENT_UNAVAILABLE"
                onPrimary={() => window.location.reload()}
                primaryLabel="Try again"
            />
        );
    }
    if (verdict.state === 'invalid') {
        return (
            <GateMessageScreen
                code="PWA_SESSION_INVALID"
                onPrimary={() => window.location.reload()}
                primaryLabel="Sign in again"
            />
        );
    }
    if (verdict.state === 'not_admissible') {
        return <GateMessageScreen code="PWA_ROLE_NOT_ALLOWED" onPrimary={() => window.location.reload()} primaryLabel="Refresh" />;
    }

    const entitled =
        verdict.product === 'sentry' || !!verdict.sentry?.entitled;
    if (!entitled) {
        return (
            <GateMessageScreen
                code="PWA_SENTRY_ACCESS_REQUIRED"
                onPrimary={() => window.location.reload()}
                primaryLabel="Refresh"
            />
        );
    }
    return <>{children}</>;
};

// ─── Sub-screens ─────────────────────────────────────────────────────────────

/** Minimal branded hold state (no workspace chrome, no data). */
const GateHoldState: React.FC = () => (
    <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-slate-950" role="status" aria-label="Verifying your workspace">
        <Logo className="w-14 h-14 text-emerald-500 animate-pulse" />
        <p className="mt-4 text-sm text-slate-400">Verifying your workspace…</p>
    </div>
);

/** A single-code message screen (session invalid / unavailable / role). */
const GateMessageScreen: React.FC<{
    code: ProductSurfaceErrorCode;
    onPrimary: () => void;
    primaryLabel: string;
}> = ({ code, onPrimary, primaryLabel }) => {
    const copy = surfaceErrorCopy(code);
    return (
        <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-slate-950 px-6">
            <Logo className="w-14 h-14 text-emerald-500 mb-6" />
            <div className="max-w-md w-full text-center bg-slate-900 border border-slate-800 rounded-2xl p-6">
                <h1 className="text-lg font-bold text-white mb-2">{copy.title}</h1>
                <p className="text-sm text-slate-400 leading-relaxed mb-6">{copy.message}</p>
                <Button variant="primary" className="w-full" onClick={onPrimary}>
                    {primaryLabel}
                </Button>
            </div>
        </div>
    );
};

/**
 * The product-mismatch screen (Phase 5). Shows the attempted product, the
 * firm's server-verified product, a clear explanation, "Open correct
 * workspace" where a valid destination exists, and "Sign out".
 */
const ProductMismatchScreen: React.FC<{
    attempted: SurfaceId;
    firmProduct: 'vega' | 'atrium' | 'unified' | 'sentry';
}> = ({ attempted, firmProduct }) => {
    const { logout } = useAuth();
    const attemptedConfig = PRODUCT_SURFACES[attempted];
    const copy = surfaceErrorCopy('PWA_PRODUCT_MISMATCH');

    // "Open correct workspace": the firm's own product page, opened in the
    // EXTERNAL browser. In-shell navigation cannot work here — this shell's
    // persisted identity IS the attempted surface, so opening the correct
    // workspace in this window would re-trigger the same verdict.
    const correctDestination =
        firmProduct === 'vega' ? '/vega'
        : firmProduct === 'atrium' ? '/atrium'
        : '/'; // unified (Komplete) — the hub is the Komplete workspace
    const openCorrect = () => openMainSiteExternal(correctDestination);

    const upgradeDestination =
        attempted === 'komplete' ? '/'
        : attempted === 'vega' ? '/vega'
        : attempted === 'atrium' ? '/atrium'
        : '/';

    return (
        <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-slate-950 px-6">
            <Logo className="w-14 h-14 text-emerald-500 mb-6" />
            <div className="max-w-md w-full text-center bg-slate-900 border border-slate-800 rounded-2xl p-6">
                <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/10 border border-amber-500/20 px-3 py-1 mb-4">
                    <svg aria-hidden="true" className="h-3.5 w-3.5 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>
                    <span className="text-2xs font-bold tracking-wide text-amber-400">{copy.code}</span>
                </div>
                <h1 className="text-lg font-bold text-white mb-2">{copy.title}</h1>
                <p className="text-sm text-slate-400 leading-relaxed mb-5">{copy.message}</p>

                {/* Attempted vs authorised — honest, specific, no internal
                    identifiers (display names only). */}
                <div className="grid grid-cols-2 gap-3 mb-5 text-left">
                    <div className="rounded-2xl bg-slate-800/60 border border-slate-700/60 px-3 py-2.5">
                        <p className="text-2xs uppercase tracking-wider text-slate-500 mb-1">You opened</p>
                        <p className="text-sm font-bold text-white">{attemptedConfig.displayName}</p>
                    </div>
                    <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/20 px-3 py-2.5">
                        <p className="text-2xs uppercase tracking-wider text-emerald-600/80 mb-1">Your workspace</p>
                        <p className="text-sm font-bold text-emerald-400">{productDisplayName(firmProduct)}</p>
                    </div>
                </div>

                <div className="space-y-2">
                    <Button variant="primary" className="w-full" onClick={openCorrect}>
                        Open correct workspace
                    </Button>
                    <Button variant="secondary" className="w-full" onClick={() => { void logout(); }}>
                        Sign out
                    </Button>
                    <button
                        onClick={() => openMainSiteExternal(upgradeDestination)}
                        className="w-full text-xs text-slate-500 hover:text-slate-300 transition-colors pt-1"
                    >
                        Learn about {attemptedConfig.shortName} on the PracticePro website
                    </button>
                </div>
            </div>
        </div>
    );
};
