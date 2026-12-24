/**
 * productSurfaces — the CANONICAL product-surface registry (Phase 1 of the
 * product-scoped PWA round, 2026-12-22).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * One typed home for everything that identifies an installed PracticePro
 * PWA: display names, manifest identity, start URLs, the auth landing
 * copy, the entry points that landing may show, and — the security
 * boundary — which SERVER-VERIFIED firm products may open that PWA.
 *
 * WHAT THIS MODULE IS NOT (the concepts it must never absorb):
 *   - NOT the subscription plan (Core/Growth/Pro/Enterprise/Komplete) —
 *     plan lives in entitlements.ts / tierLimits.ts and decides DEPTH.
 *   - NOT the feature-entitlement engine — entitlements.ts computes what a
 *     firm can DO; this file only decides which INSTALLATION may open
 *     which workspace. The two vocabularies must stay distinct.
 *   - NOT the user role — roles gate features, never installations.
 *   - NOT the Sentry entitlement — Sentry access is `firms.vmsEnabled`
 *     (founder capability) + the `subscriptionAddons.vms` blob, enforced
 *     server-side (assertVmsEntitlement). A Komplete subscription is NOT
 *     proof that Sentry is included; this registry never implies it.
 *
 * The SERVER remains authoritative (api.sessions.resolveProductSurfaceAccess
 * resolves the real product + entitlements from the bearer session). The
 * matching matrix below is the CLIENT MIRROR used to render the correct
 * interface — never a substitute for the server verdict.
 *
 * SURFACE vs FIRM-PRODUCT vocabularies (deliberately two names):
 *   - Surface (the installed app): 'vega' | 'atrium' | 'komplete' | 'sentry'
 *   - Firm product (what the backend stores, normalised): 'vega' |
 *     'atrium' | 'unified' | 'sentry'. The backend stores 'unified' for
 *     Komplete firms (aliases 'legal'/'property'/'komplete' persist in
 *     legacy rows) — normalizeFirmProduct() is the ONLY tested mapping.
 */

// ─── Canonical identifiers ──────────────────────────────────────────────────

/** The four installed applications. */
export type SurfaceId = 'vega' | 'atrium' | 'komplete' | 'sentry';

/**
 * The canonical firm product after alias normalisation — mirrors
 * entitlements.ts NormalizedProduct ('unified' = Komplete). Hydration
 * (absent/unknown raw values) resolves to null HERE: this module never
 * guesses a product — callers own their defaults.
 */
export type FirmProduct = 'vega' | 'atrium' | 'unified' | 'sentry';

// ─── Tested alias mappings (legacy backend values keep resolving) ──────────

/**
 * Every product spelling the backend has ever stored, mapped to the
 * canonical FirmProduct. Mirrors the aliases in ProductContext and
 * entitlements.ts — the three must agree; the mapping is locked by tests.
 * Legacy values ('legal', 'property') MUST continue resolving safely —
 * historical sessions and firm rows carry them.
 */
const FIRM_PRODUCT_ALIASES: Record<string, FirmProduct> = {
    vega: 'vega',
    legal: 'vega',
    atrium: 'atrium',
    property: 'atrium',
    unified: 'unified',
    komplete: 'unified',
    sentry: 'sentry',
};

/**
 * Normalise any stored/legacy product value to the canonical FirmProduct.
 * Absent or unknown values → null (the caller's hydration default owns
 * the decision — this registry never fabricates identity).
 */
export function normalizeFirmProduct(raw?: string | null): FirmProduct | null {
    if (!raw) return null;
    return FIRM_PRODUCT_ALIASES[String(raw).toLowerCase().trim()] ?? null;
}

// ─── Auth-landing entry points ──────────────────────────────────────────────

/** One pre-authentication entry button on a surface's auth landing. */
export interface SurfaceAuthEntry {
    /** Stable id — asserted by the launcher tests. */
    id: 'login' | 'signup' | 'residents-portal' | 'clients-portal' | 'gatehouse-signin' | 'sentry-signin';
    label: string;
    /** In-app destination (an authenticated-landing route, not marketing). */
    destination: string;
    /** Tailwind tone classes for the chip-style buttons (existing look). */
    tone: string;
}

// ─── The registry ───────────────────────────────────────────────────────────

export interface ProductSurfaceConfig {
    id: SurfaceId;
    /** "PracticePro Vega" — the full product name (manifest + landing). */
    displayName: string;
    /** Home-screen label ("Vega"). */
    shortName: string;
    /** Workspace = staff product workspace; security = Sentry operations. */
    kind: 'workspace' | 'security';
    /** The manifest the browser installs under this surface. */
    manifestUrl: string;
    /** The manifest's stable `id` (installation identity across updates). */
    manifestId: string;
    /** The manifest's start_url — carries the surface marker. */
    startUrl: string;
    /** The start-URL query marker identifying the surface (?shell= / ?app=). */
    startMarker: string;
    /** Manifest theme_color (matches the product's established colour). */
    themeColor: string;
    /** iOS home-screen label (apple-mobile-web-app-title). */
    appleTitle: string;
    /** Auth landing copy (owner-specified, Phase 4). */
    authLanding: { title: string; subtitle: string };
    /** The marketing page "Open website" hands off to (surface-aware). */
    websitePath: '/vega' | '/atrium' | '/';
    /** pwaInstall.ts install-variant key this surface installs under. */
    installVariant: 'vega' | 'atrium' | 'komplete' | 'sentry';
    /**
     * SECURITY MATRIX — the server-verified firm products that may open
     * this installation. Client mirror of the Phase-5 rules; the server
     * resolver is authoritative and renders this advisory only.
     */
    permittedWorkspaceProducts: readonly FirmProduct[];
    /** Buttons rendered on the auth landing (Phase 4 per-surface rules). */
    authEntries: readonly SurfaceAuthEntry[];
    /**
     * True when the surface routes through the workspace shell and thus
     * behind the server-verified ProductSurfaceGate. Sentry is a dedicated
     * portal/security application with its OWN session architecture —
     * never mounted inside the workspace shell.
     */
    behindWorkspaceGate: boolean;
}

export const PRODUCT_SURFACES: Record<SurfaceId, ProductSurfaceConfig> = {
    vega: {
        id: 'vega',
        displayName: 'PracticePro Vega',
        shortName: 'Vega',
        kind: 'workspace',
        manifestUrl: '/brand/vega/manifest.webmanifest',
        manifestId: '/vega',
        startUrl: '/vega?shell=vega',
        startMarker: 'shell=vega',
        themeColor: '#1E3A8A',
        appleTitle: 'Vega',
        authLanding: {
            title: 'PracticePro Vega',
            subtitle: 'Your legal practice workspace.',
        },
        websitePath: '/vega',
        installVariant: 'vega',
        permittedWorkspaceProducts: ['vega', 'unified'],
        authEntries: [
            { id: 'login', label: 'Log In', destination: 'login', tone: '' },
            { id: 'signup', label: 'Sign Up', destination: 'signup', tone: '' },
        ],
        behindWorkspaceGate: true,
    },
    atrium: {
        id: 'atrium',
        displayName: 'PracticePro Atrium',
        shortName: 'Atrium',
        kind: 'workspace',
        manifestUrl: '/brand/atrium/manifest.webmanifest',
        manifestId: '/atrium',
        startUrl: '/atrium?shell=atrium',
        startMarker: 'shell=atrium',
        themeColor: '#D97706',
        appleTitle: 'Atrium',
        authLanding: {
            title: 'PracticePro Atrium',
            subtitle: 'Your property and estate management workspace.',
        },
        websitePath: '/atrium',
        installVariant: 'atrium',
        permittedWorkspaceProducts: ['atrium', 'unified'],
        authEntries: [
            { id: 'login', label: 'Log In', destination: 'login', tone: '' },
            { id: 'signup', label: 'Sign Up', destination: 'signup', tone: '' },
            {
                id: 'residents-portal',
                label: "Residents' Portal",
                destination: '/portal/tenant/login',
                tone: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
            },
        ],
        behindWorkspaceGate: true,
    },
    komplete: {
        id: 'komplete',
        displayName: 'PracticePro Komplete',
        shortName: 'Komplete',
        kind: 'workspace',
        manifestUrl: '/brand/komplete/manifest.webmanifest',
        manifestId: '/komplete',
        startUrl: '/?shell=komplete',
        startMarker: 'shell=komplete',
        // WP5/F-005 (Master Remediation Programme, 2026-12-25): the Komplete
        // PWA installs under its REGISTERED violet identity #7C3AED (the
        // same accent the backend brand table uses). The previous value
        // #0B1220 was the gatehouse-dark SENTRY ground — two products
        // cannot share an installation theme colour.
        themeColor: '#7C3AED',
        appleTitle: 'Komplete',
        authLanding: {
            title: 'PracticePro Komplete',
            subtitle: 'One workspace for legal and property operations.',
        },
        websitePath: '/',
        installVariant: 'komplete',
        // Komplete PWA admits ONLY Komplete firms — a Vega-only or
        // Atrium-only account is never silently turned into a Komplete
        // workspace (Phase 5).
        permittedWorkspaceProducts: ['unified'],
        authEntries: [
            { id: 'login', label: 'Log In', destination: 'login', tone: '' },
            { id: 'signup', label: 'Sign Up', destination: 'signup', tone: '' },
        ],
        behindWorkspaceGate: true,
    },
    sentry: {
        id: 'sentry',
        displayName: 'PracticePro Sentry',
        shortName: 'Sentry',
        kind: 'security',
        manifestUrl: '/brand/sentry/manifest.webmanifest',
        manifestId: '/sentry-app',
        startUrl: '/sentry?app=sentry',
        startMarker: 'app=sentry',
        themeColor: '#0B1220',
        appleTitle: 'Sentry',
        authLanding: {
            title: 'PracticePro Sentry',
            subtitle: 'Secure visitor verification and gatehouse operations.',
        },
        websitePath: '/',
        installVariant: 'sentry',
        // Sentry admission is NOT a product match: standalone Sentry
        // organisations (product 'sentry') AND specifically-entitled Sentry
        // staff (vmsEnabled + subscriptionAddons.vms — the Atrium add-on
        // path) both exist. The server resolver decides; the client never
        // infers Sentry access from any product/plan value.
        permittedWorkspaceProducts: ['sentry'],
        authEntries: [
            {
                id: 'gatehouse-signin',
                label: 'Gatehouse Sign In',
                destination: '/gatehouse',
                tone: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
            },
            {
                id: 'sentry-signin',
                label: 'Staff / CSO Sign In',
                destination: '/sentry',
                tone: 'text-slate-300 bg-white/10 border-white/20',
            },
        ],
        behindWorkspaceGate: false,
    },
};

/** The four canonical surface ids, in launch order. */
export const SURFACE_IDS: readonly SurfaceId[] = ['vega', 'atrium', 'komplete', 'sentry'];

// ─── Matching rules (client mirror of the Phase-5 security matrix) ─────────

/**
 * May a workspace on `firmProduct` open the `surface` installation?
 *
 * Pure + tested. The SERVER verdict (resolveProductSurfaceAccess) is the
 * authority — this mirror renders the right interface while the verdict
 * is in flight and keeps the mismatch screen honest. Sentry is matched
 * only for standalone organisations; vms-entitled Atrium staff reach
 * Sentry through their existing Atrium workflows, never through this
 * product matrix.
 */
export function surfacePermitsFirmProduct(
    surface: SurfaceId,
    firmProduct: string | null | undefined,
): boolean {
    const product = normalizeFirmProduct(firmProduct);
    if (!product) return false; // unresolved identity never matches
    return PRODUCT_SURFACES[surface].permittedWorkspaceProducts.includes(product);
}

// ─── Route classification (Phase 6) ─────────────────────────────────────────

/**
 * The route classes the router distinguishes. Staff-product gating
 * applies ONLY to 'workspace' — every other class keeps its own
 * authentication context and is EXEMPT (portals have their own identity;
 * recovery routes must keep working; public surfaces never gate).
 */
export type RouteClass =
    | 'public-marketing'
    | 'workspace'
    | 'resident-portal'
    | 'client-portal'
    | 'sentry-portal'
    | 'sentry-admin'
    | 'gatehouse'
    | 'auth-recovery'
    | 'public-application'
    | 'legal-doc'
    | 'unclassified';

/**
 * Classify a pathname. Pure + tested; mirrors the renderAppContent router
 * order in App.tsx. A class is NOT an authorisation — it only picks which
 * guard (or exemption) applies.
 */
export function classifyRoute(pathname: string): RouteClass {
    const p = pathname || '/';
    // Longest-prefix, most-specific first.
    if (p === '/portal/tenant' || p.startsWith('/portal/tenant/')) return 'resident-portal';
    if (p === '/portal/client' || p.startsWith('/portal/client/')) return 'client-portal';
    if (p === '/portal-terms-of-use') return 'legal-doc';
    if (p === '/sentry/admin' || p.startsWith('/sentry/admin/')) return 'sentry-admin';
    if (p === '/sentry' || p.startsWith('/sentry/')) return 'sentry-portal';
    if (p === '/gatehouse' || p.startsWith('/gatehouse/')) return 'gatehouse';
    if (p === '/reset-password' || p === '/setup-password') return 'auth-recovery';
    if (p === '/apply' || p.startsWith('/apply/')) return 'public-application';
    // Product marketing landing pages (public; authenticated users are
    // redirected to the dashboard by App.tsx's landingRoutes effect).
    if (p === '/' || p === '/vega' || p === '/atrium' || p === '/komplet' || p === '/visitormanagement') {
        return 'public-marketing';
    }
    if (
        p === '/privacy-policy' || p === '/terms-of-service' ||
        p === '/data-processing-agreement' || p === '/cookie-policy' ||
        p === '/usage-policy' || p === '/resources' ||
        p === '/vega/resources' || p === '/atrium/resources'
    ) {
        return 'legal-doc';
    }
    return 'unclassified';
}

/**
 * Does this route class go behind the server-verified product-surface
 * gate? DEFAULT-GATE: the workspace class and every UNCLASSIFIED path
 * (the authenticated staff shell lives at root-level routes) are gated.
 * Exempt ONLY the classes with their own independent authentication:
 * portal logins/dashboards, the Sentry portal + admin, the gatehouse
 * terminal, password recovery, public applications, marketing landings
 * and the public legal docs. A user may legitimately reach an exempt
 * class through its own portal URL regardless of the firm's product —
 * portal identity is not staff entitlement and must never be blocked by
 * staff-product gating.
 */
export function routeClassBehindWorkspaceGate(cls: RouteClass): boolean {
    switch (cls) {
        case 'resident-portal':
        case 'client-portal':
        case 'sentry-portal':
        case 'sentry-admin':
        case 'gatehouse':
        case 'auth-recovery':
        case 'public-application':
        case 'public-marketing':
        case 'legal-doc':
            return false;
        case 'workspace':
        case 'unclassified':
        default:
            return true;
    }
}
