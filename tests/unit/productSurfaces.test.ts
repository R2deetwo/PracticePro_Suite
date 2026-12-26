/**
 * Product-scoped PWA round (2026-12-22) — the canonical surface registry,
 * the manifest identities, the launcher rules, the admission matrix, the
 * route exemptions and the PWA_* error codes.
 *
 * The SERVER verdict (api.sessions.resolveProductSurfaceAccess) is the
 * authority; everything here is the tested client mirror that renders it.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
    PRODUCT_SURFACES,
    SURFACE_IDS,
    normalizeFirmProduct,
    surfacePermitsFirmProduct,
    classifyRoute,
    routeClassBehindWorkspaceGate,
    type SurfaceId,
} from "../../src/config/productSurfaces";
import {
    surfaceMarkerFromSearch,
    resolvePwaSurface,
    INSTALL_COPY,
    appleTitleFor,
    manifestHrefFor,
} from "../../src/utils/pwaInstall";
import { PWA_SURFACE_ERRORS, surfaceErrorCopy } from "../../src/utils/productSurfaceErrors";

const repoRoot = resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p: string[]) => readFileSync(resolvePath(repoRoot, ...p), 'utf8');

// ─── Phase 1 — the canonical registry ────────────────────────────────────────

describe('productSurfaces — the canonical registry', () => {
    it('registers exactly the four canonical surfaces', () => {
        expect(SURFACE_IDS).toEqual(['vega', 'atrium', 'komplete', 'sentry']);
    });

    it('carries the owner-specified auth landing copy (Phase 4)', () => {
        expect(PRODUCT_SURFACES.vega.authLanding).toEqual({
            title: 'PracticePro Vega',
            subtitle: 'Your legal practice workspace.',
        });
        expect(PRODUCT_SURFACES.atrium.authLanding).toEqual({
            title: 'PracticePro Atrium',
            subtitle: 'Your property and estate management workspace.',
        });
        expect(PRODUCT_SURFACES.komplete.authLanding).toEqual({
            title: 'PracticePro Komplete',
            subtitle: 'One workspace for legal and property operations.',
        });
        expect(PRODUCT_SURFACES.sentry.authLanding).toEqual({
            title: 'PracticePro Sentry',
            subtitle: 'Secure visitor verification and gatehouse operations.',
        });
    });

    it('marks the three workspaces behind the workspace gate and Sentry as its own security application', () => {
        expect(PRODUCT_SURFACES.vega.behindWorkspaceGate).toBe(true);
        expect(PRODUCT_SURFACES.atrium.behindWorkspaceGate).toBe(true);
        expect(PRODUCT_SURFACES.komplete.behindWorkspaceGate).toBe(true);
        expect(PRODUCT_SURFACES.sentry.kind).toBe('security');
        expect(PRODUCT_SURFACES.sentry.behindWorkspaceGate).toBe(false);
    });
});

describe('normalizeFirmProduct — the tested alias mappings (legacy values keep resolving)', () => {
    it('maps every legacy backend spelling to the canonical product', () => {
        expect(normalizeFirmProduct('legal')).toBe('vega');
        expect(normalizeFirmProduct('vega')).toBe('vega');
        expect(normalizeFirmProduct('property')).toBe('atrium');
        expect(normalizeFirmProduct('atrium')).toBe('atrium');
        expect(normalizeFirmProduct('unified')).toBe('unified');
        expect(normalizeFirmProduct('komplete')).toBe('unified');
        expect(normalizeFirmProduct('sentry')).toBe('sentry');
    });

    it('is case/whitespace tolerant and never guesses for unknown values', () => {
        expect(normalizeFirmProduct('  Legal ')).toBe('vega');
        expect(normalizeFirmProduct('UNIFIED')).toBe('unified');
        expect(normalizeFirmProduct('banana')).toBe(null);
        expect(normalizeFirmProduct('')).toBe(null);
        expect(normalizeFirmProduct(null)).toBe(null);
        expect(normalizeFirmProduct(undefined)).toBe(null);
    });
});

// ─── Phase 5 — the admission matrix (server verdict rendered client-side) ───

describe('surfacePermitsFirmProduct — the Phase-10 authentication matrix', () => {
    const matrix: Array<[SurfaceId, string, boolean]> = [
        // Vega PWA
        ['vega', 'vega', true],
        ['vega', 'legal', true],
        ['vega', 'unified', true],
        ['vega', 'komplete', true],
        ['vega', 'atrium', false],
        ['vega', 'property', false],
        ['vega', 'sentry', false],
        // Atrium PWA
        ['atrium', 'atrium', true],
        ['atrium', 'property', true],
        ['atrium', 'unified', true],
        ['atrium', 'komplete', true],
        ['atrium', 'vega', false],
        ['atrium', 'legal', false],
        ['atrium', 'sentry', false],
        // Komplete PWA admits ONLY Komplete firms
        ['komplete', 'unified', true],
        ['komplete', 'komplete', true],
        ['komplete', 'vega', false],
        ['komplete', 'legal', false],
        ['komplete', 'atrium', false],
        ['komplete', 'property', false],
        ['komplete', 'sentry', false],
        // Sentry surface: standalone organisations only (the vms ADD-ON
        // path is decided by the server entitlement snapshot, never here).
        ['sentry', 'sentry', true],
        ['sentry', 'atrium', false],
        ['sentry', 'unified', false],
        ['sentry', 'vega', false],
    ];
    for (const [surface, product, allowed] of matrix) {
        it(`${surface} PWA ${allowed ? 'admits' : 'rejects'} a ${product} firm`, () => {
            expect(surfacePermitsFirmProduct(surface, product)).toBe(allowed);
        });
    }

    it('never matches an unresolved product (hydration cannot grant access)', () => {
        expect(surfacePermitsFirmProduct('vega', null)).toBe(false);
        expect(surfacePermitsFirmProduct('vega', undefined)).toBe(false);
        expect(surfacePermitsFirmProduct('komplete', '')).toBe(false);
    });
});

// ─── Phase 2 — manifest identities ───────────────────────────────────────────

describe('PWA manifests — one stable installation identity per product', () => {
    const manifestPaths: Array<[SurfaceId, string]> = [
        ['vega', 'public/brand/vega/manifest.webmanifest'],
        ['atrium', 'public/brand/atrium/manifest.webmanifest'],
        ['komplete', 'public/brand/komplete/manifest.webmanifest'],
        ['sentry', 'public/brand/sentry/manifest.webmanifest'],
    ];

    it('every product has a manifest on disk matching the canonical config', () => {
        for (const [surface, path] of manifestPaths) {
            const cfg = PRODUCT_SURFACES[surface];
            const manifest = JSON.parse(read(path));
            expect(manifest.id).toBe(cfg.manifestId);
            expect(manifest.name).toBe(cfg.displayName);
            expect(manifest.short_name).toBe(cfg.shortName);
            expect(manifest.start_url).toBe(cfg.startUrl);
            expect(manifest.theme_color).toBe(cfg.themeColor);
            expect(manifest.display).toBe('standalone');
        }
    });

    it('stable IDs match the Phase-2 table exactly', () => {
        const manifest = (p: string) => JSON.parse(read(p));
        expect(manifest('public/brand/vega/manifest.webmanifest').id).toBe('/vega');
        expect(manifest('public/brand/atrium/manifest.webmanifest').id).toBe('/atrium');
        expect(manifest('public/brand/komplete/manifest.webmanifest').id).toBe('/komplete');
        expect(manifest('public/brand/sentry/manifest.webmanifest').id).toBe('/sentry-app');
    });

    it('start URLs carry the product markers (?shell= / ?app=sentry)', () => {
        const manifest = (p: string) => JSON.parse(read(p));
        expect(manifest('public/brand/vega/manifest.webmanifest').start_url).toBe('/vega?shell=vega');
        expect(manifest('public/brand/atrium/manifest.webmanifest').start_url).toBe('/atrium?shell=atrium');
        expect(manifest('public/brand/komplete/manifest.webmanifest').start_url).toBe('/?shell=komplete');
        expect(manifest('public/brand/sentry/manifest.webmanifest').start_url).toBe('/sentry?app=sentry');
    });

    it('no manifest accidentally points at another product\u2019s start URL', () => {
        const starts = manifestPaths.map(([s, p]) => ({ surface: s, url: JSON.parse(read(p)).start_url as string }));
        for (const { surface, url } of starts) {
            if (surface === 'komplete') {
                expect(url).not.toContain('shell=vega');
                expect(url).not.toContain('shell=atrium');
            } else if (surface === 'sentry') {
                expect(url).toContain('app=sentry');
                expect(url).not.toContain('shell=');
            } else {
                expect(url).toContain(`shell=${surface}`);
            }
        }
        // The Sentry marker is ?app=sentry — never a workspace shell marker.
        expect(JSON.parse(read('public/brand/sentry/manifest.webmanifest')).start_url).not.toContain('shell=');
    });

    it('unique stable IDs across ALL installations (products + portals + root)', () => {
        const ids = [
            JSON.parse(read('public/manifest.webmanifest')).id,
            ...manifestPaths.map(([, p]) => JSON.parse(read(p)).id),
            JSON.parse(read('public/brand/vega/manifest-client.webmanifest')).id,
            JSON.parse(read('public/brand/atrium/manifest-resident.webmanifest')).id,
        ];
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('every product manifest has 192/512 icons + maskable variants ON DISK', () => {
        for (const [surface, manifestPath] of manifestPaths) {
            const manifest = JSON.parse(read(manifestPath));
            const srcs: string[] = manifest.icons.map((i: any) => i.src);
            expect(srcs.some((s) => s.endsWith('icon-192.png'))).toBe(true);
            expect(srcs.some((s) => s.endsWith('icon-512.png'))).toBe(true);
            expect(srcs.some((s) => s.includes('maskable-192'))).toBe(true);
            expect(srcs.some((s) => s.includes('maskable-512'))).toBe(true);
            for (const src of srcs) {
                expect(existsSync(resolvePath(repoRoot, 'public', src.replace(/^\//, '')))).toBe(true);
            }
        }
    });

    it('the Sentry manifest carries the SENTRY mark, not the generic PracticePro logo', () => {
        const manifest = JSON.parse(read('public/brand/sentry/manifest.webmanifest'));
        for (const icon of manifest.icons) {
            expect(icon.src).toContain('/brand/sentry/');
        }
        expect(manifest.theme_color).toBe('#0B1220'); // the gatehouse dark
    });

    it('the Komplete manifest installs under its registered violet identity (WP5/F-005)', () => {
        const manifest = JSON.parse(read('public/brand/komplete/manifest.webmanifest'));
        // F-005: the manifest carried the gatehouse-dark #0B1220 (Sentry's
        // ground) — the registered Komplete identity is violet #7C3AED,
        // matching the backend brand accent and the client brand record.
        expect(manifest.theme_color).toBe('#7C3AED');
        const registry = read('src/config/productSurfaces.ts');
        expect(registry).toContain("themeColor: '#7C3AED'");
        const branding = read('src/components/marketing/brand/useProductBranding.ts');
        expect(branding).toContain("themeColor: '#7C3AED'");
    });

    it('the portal manifests keep their own installation identities (never collapsed)', () => {
        const client = JSON.parse(read('public/brand/vega/manifest-client.webmanifest'));
        const resident = JSON.parse(read('public/brand/atrium/manifest-resident.webmanifest'));
        expect(client.id).toBe('/portal/client/');
        expect(client.start_url).toBe('/portal/client/login');
        expect(client.scope).toBe('/portal/client');
        expect(resident.id).toBe('/portal/tenant/');
        expect(resident.start_url).toBe('/portal/tenant/login');
        expect(resident.scope).toBe('/portal/tenant');
    });

    it('workspace manifests keep the whole-origin scope their root-level routes need', () => {
        for (const [, p] of manifestPaths) {
            expect(JSON.parse(read(p)).scope).toBe('/');
        }
    });
});

// ─── Phase 2 — install prompt rules ─────────────────────────────────────────

describe('install prompt rules — product-scoped cards, never a generic install', () => {
    it('every surface has an install card with its own manifest and mark', () => {
        for (const surface of SURFACE_IDS) {
            const copy = INSTALL_COPY[PRODUCT_SURFACES[surface].installVariant];
            expect(copy.manifestUrl).toBe(PRODUCT_SURFACES[surface].manifestUrl);
            expect(copy.title).toContain(PRODUCT_SURFACES[surface].displayName);
        }
        expect(INSTALL_COPY.sentry.title).toBe('Add PracticePro Sentry to Home Screen');
        expect(INSTALL_COPY.sentry.markUrl).toBe('/brand/sentry/apple-touch-icon.png');
    });

    it('portal cards stay portal-scoped and untouched', () => {
        expect(INSTALL_COPY['resident-portal'].title).toBe('Add Resident Portal to Home Screen');
        expect(INSTALL_COPY['client-portal'].title).toBe('Add Client Portal to Home Screen');
    });

    it('apple titles are per-product (Sentry included)', () => {
        expect(appleTitleFor('vega')).toBe('Vega');
        expect(appleTitleFor('atrium')).toBe('Atrium');
        expect(appleTitleFor('komplete')).toBe('Komplete');
        expect(appleTitleFor('sentry')).toBe('Sentry');
        expect(appleTitleFor('resident-portal')).toBe("Residents' Portal");
        expect(appleTitleFor('client-portal')).toBe("Clients' Portal");
    });

    it('manifest hrefs are stable, query-free URLs', () => {
        for (const surface of SURFACE_IDS) {
            expect(manifestHrefFor(PRODUCT_SURFACES[surface].installVariant)).not.toContain('?');
        }
    });
});

// ─── Phase 4 — launcher visibility ───────────────────────────────────────────

describe('auth-landing entry points — per-surface launcher rules', () => {
    it('Vega displays ONLY Vega workspace login/signup', () => {
        const ids = PRODUCT_SURFACES.vega.authEntries.map((e) => e.id);
        expect(ids).toEqual(['login', 'signup']);
    });

    it('Vega does NOT display Residents\u2019 Portal, Gatehouse or Clients\u2019 Portal', () => {
        const ids = PRODUCT_SURFACES.vega.authEntries.map((e) => e.id);
        expect(ids).not.toContain('residents-portal');
        expect(ids).not.toContain('gatehouse-signin');
        expect(ids).not.toContain('clients-portal');
    });

    it('Atrium displays the Residents\u2019 Portal and no unrelated legal-only entry', () => {
        const ids = PRODUCT_SURFACES.atrium.authEntries.map((e) => e.id);
        expect(ids).toEqual(['login', 'signup', 'residents-portal']);
        expect(ids).not.toContain('gatehouse-signin');
        expect(ids).not.toContain('clients-portal');
    });

    it('Komplete displays only the combined workspace login/signup (no portal strip)', () => {
        const ids = PRODUCT_SURFACES.komplete.authEntries.map((e) => e.id);
        expect(ids).toEqual(['login', 'signup']);
    });

    it('Sentry displays only its authorised Gatehouse/CSO entry points', () => {
        const ids = PRODUCT_SURFACES.sentry.authEntries.map((e) => e.id);
        expect(ids).toEqual(['gatehouse-signin', 'sentry-signin']);
        const destinations = PRODUCT_SURFACES.sentry.authEntries.map((e) => e.destination);
        expect(destinations).toEqual(['/gatehouse', '/sentry']);
    });

    it('NO registry entry anywhere puts a Clients\u2019 Portal or Gatehouse button on a workspace launcher', () => {
        for (const surface of ['vega', 'atrium', 'komplete'] as const) {
            const ids = PRODUCT_SURFACES[surface].authEntries.map((e) => e.id);
            expect(ids).not.toContain('clients-portal');
            expect(ids).not.toContain('gatehouse-signin');
        }
    });

    it('the landing component renders FROM the registry (the unconditional portal strip is gone)', () => {
        const src = read('src/components/PwaAuthLanding.tsx');
        expect(src).toContain('PRODUCT_SURFACES');
        expect(src).toContain('surfaceAuthEntries');
        // The pre-round landing showed every portal button on every surface:
        expect(src).not.toContain("Portal or gatehouse user?");
        expect(src).not.toContain("navigate('/portal/client/login')");
        expect(src).not.toContain("navigate('/sentry')");
        // The per-surface browser title sync exists (Phase 8).
        expect(src).toContain('document.title = brand.browserTitle');
    });
});

// ─── Phase 3/6 — surface resolution + route exemptions ──────────────────────

describe('surface resolution — markers, persistence priority', () => {
    it('the start-URL markers resolve (including the Sentry ?app= marker)', () => {
        expect(surfaceMarkerFromSearch('?shell=vega')).toBe('vega');
        expect(surfaceMarkerFromSearch('?shell=atrium')).toBe('atrium');
        expect(surfaceMarkerFromSearch('?shell=komplete')).toBe('komplete');
        expect(surfaceMarkerFromSearch('?app=sentry')).toBe('sentry');
        expect(surfaceMarkerFromSearch('?shell=banana')).toBe(null);
        expect(surfaceMarkerFromSearch('')).toBe(null);
    });

    it('a persisted marker outranks the route (an in-shell navigation must not rebrand)', () => {
        expect(resolvePwaSurface('/atrium', '', 'vega', 'vega')).toBe('vega');
        expect(resolvePwaSurface('/vega', '', 'atrium', 'atrium')).toBe('atrium');
    });

    it('the ?shell= marker still wins over the persisted marker (fresh identity signal)', () => {
        expect(resolvePwaSurface('/', '?shell=atrium', 'vega', 'vega')).toBe('atrium');
    });

    it('no signal → the neutral PracticePro surface', () => {
        expect(resolvePwaSurface('/matters', '', null, null)).toBe('practicepro');
    });
});

describe('route classification — portal and recovery exemptions (Phase 6)', () => {
    const exempt: Array<[string, ReturnType<typeof classifyRoute>]> = [
        ['/portal/tenant/login', 'resident-portal'],
        ['/portal/tenant/abc-123', 'resident-portal'],
        ['/portal/client/login', 'client-portal'],
        ['/portal/client/abc-123', 'client-portal'],
        ['/sentry', 'sentry-portal'],
        ['/sentry/shift', 'sentry-portal'],
        ['/sentry/admin', 'sentry-admin'],
        ['/gatehouse', 'gatehouse'],
        ['/reset-password', 'auth-recovery'],
        ['/setup-password', 'auth-recovery'],
        ['/apply/property123', 'public-application'],
        ['/', 'public-marketing'],
        ['/vega', 'public-marketing'],
        ['/atrium', 'public-marketing'],
        ['/komplet', 'public-marketing'],
        ['/visitormanagement', 'public-marketing'],
        ['/privacy-policy', 'legal-doc'],
        ['/portal-terms-of-use', 'legal-doc'],
    ];
    for (const [path, expected] of exempt) {
        it(`${path} classifies as ${expected} and is EXEMPT from staff gating`, () => {
            expect(classifyRoute(path)).toBe(expected);
            expect(routeClassBehindWorkspaceGate(expected)).toBe(false);
        });
    }

    it('workspace-class routes (and unclassified staff paths) ARE gated', () => {
        expect(routeClassBehindWorkspaceGate('workspace')).toBe(true);
        expect(routeClassBehindWorkspaceGate('unclassified')).toBe(true);
        expect(routeClassBehindWorkspaceGate(classifyRoute('/matters'))).toBe(true);
        expect(routeClassBehindWorkspaceGate(classifyRoute('/dashboard'))).toBe(true);
        expect(routeClassBehindWorkspaceGate(classifyRoute('/units'))).toBe(true);
    });
});

// ─── Phase 5 — safe error codes ──────────────────────────────────────────────

describe('PWA_* surface error codes — stable, user-safe, no backend leakage', () => {
    it('registers the six owner-specified codes', () => {
        expect(Object.keys(PWA_SURFACE_ERRORS).sort()).toEqual([
            'PWA_ENTITLEMENT_UNAVAILABLE',
            'PWA_PRODUCT_MISMATCH',
            'PWA_PRODUCT_UNRESOLVED',
            'PWA_ROLE_NOT_ALLOWED',
            'PWA_SENTRY_ACCESS_REQUIRED',
            'PWA_SESSION_INVALID',
        ].sort());
    });

    it('messages never leak raw backend internals', () => {
        for (const code of Object.keys(PWA_SURFACE_ERRORS) as Array<keyof typeof PWA_SURFACE_ERRORS>) {
            const copy = surfaceErrorCopy(code);
            expect(copy.message).not.toMatch(/convex|deployment|bearer|token id|stack/i);
            expect(copy.message).not.toMatch(/https?:\/\/(?!practicepro)/i);
            // The code itself is appended (the support workflow: ask for the code).
            expect(copy.message).toContain(code);
        }
    });

    it('unknown codes fall back to a safe generic (a screen can always render)', () => {
        const copy = surfaceErrorCopy('NOT_A_CODE' as any);
        expect(copy.code).toBe('PWA_ENTITLEMENT_UNAVAILABLE');
    });
});

// ─── Phase 5 — the server resolver (source pins) ─────────────────────────────

describe('resolveProductSurfaceAccess — the authoritative server resolver', () => {
    const sessionsSrc = read('convex/sessions.ts');

    it('exists in the Convex backend with a bearer-only argument contract', () => {
        expect(sessionsSrc).toContain('export const resolveProductSurfaceAccess = query({');
        expect(sessionsSrc).toContain('args: { token: v.string() }');
        // No client-supplied firm/product/plan is ever accepted.
        const resolverBody = sessionsSrc.slice(sessionsSrc.indexOf('resolveProductSurfaceAccess = query'));
        expect(resolverBody).not.toMatch(/args\.\s*(firmId|product|plan|surface)/);
    });

    it('resolves identity ONLY from the verified session (never a caller-supplied string)', () => {
        expect(sessionsSrc).toContain('resolveUserBySessionToken(ctx, args.token)');
        expect(sessionsSrc).toContain('normalizeServerProduct(rawProduct)');
    });

    it('the canonical product aliases live server-side too (same vocabulary)', () => {
        const tierSrc = read('convex/tierLimits.ts');
        expect(tierSrc).toContain('export function normalizeServerProduct');
        expect(tierSrc).toContain("legal: 'vega'");
        expect(tierSrc).toContain("property: 'atrium'");
        expect(tierSrc).toContain("komplete: 'unified'");
        expect(tierSrc).toContain("sentry: 'sentry'");
    });

    it('the Sentry entitlement snapshot mirrors the entitlement arms read-only', () => {
        const vmSrc = read('convex/visitorManagement.ts');
        expect(vmSrc).toContain('export function vmsEntitlementSnapshotOf');
        // Same arm order + literals as assertVmsEntitlementCore.
        expect(vmSrc).toContain("vmsAddon.status === 'superseded'");
        expect(vmSrc).toContain('VMS_PERIOD_GRACE_MS');
        expect(vmSrc).toContain('sentryPlanStateOf(firm, now)');
        // The real gate still exists and is unchanged in role.
        expect(vmSrc).toContain('export async function assertVmsEntitlement');
    });

    it('the resolver uses the snapshot via an internal query (no cross-module cycle)', () => {
        expect(sessionsSrc).toContain('internal.visitorManagement.resolveVmsEntitlementSnapshot');
    });
});

// ─── Phase 5 — the client gate (source pins) ─────────────────────────────────

describe('ProductSurfaceGate — the workspace mounts only behind the verdict', () => {
    const gateSrc = read('src/components/ProductSurfaceGate.tsx');
    const appSrc = read('src/components/App.tsx');
    const hookSrc = read('src/hooks/useProductSurfaceAccess.ts');

    it('the gate wraps the workspace shell in App.tsx (gate-lifecycle fix 2026-12-23)', () => {
        expect(appSrc).toContain('<ProductSurfaceGate surface={attemptedSurface}>');
        // GATE LIFECYCLE FIX: the gate wraps EVERY render of the staff shell
        // in ONE tree position — never toggled by the route. (The dashboard
        // lives at '/', classifyRoute('/') is 'public-marketing', and the old
        // route-conditional wiring unmounted/remounted the gate — and the
        // whole workspace — on every dashboard⇄module navigation, flashing
        // the "Verifying your workspace…" hold state each time.)
        expect(appSrc).not.toContain('routeBehindGate ?');
        // The exemption classifier stays exported and tested (Part 6 below);
        // it is used by tests and documentation, no longer by App's render
        // switch.
        expect(appSrc).toContain("import type { SurfaceId } from '../config/productSurfaces'");
    });

    it('the Sentry admin surface sits behind its own entitlement gate', () => {
        // 2026-12-24: /sentry/admin and /sentry/app mount the standalone
        // Sentry APPLICATION (src/sentry/SentryApp) — the entitlement gate
        // rides INSIDE it (SentryAdminGate wraps the product shell there).
        expect(appSrc).toContain('<SentryStandaloneApp />');
        // 2026-12-26: the gate rides INSIDE the standalone app, PER VIEW —
        // every operational view behind VmsAccessGate, the commercial
        // surface (Plans & billing) outside it (the self-serve paywall is
        // reachable to an expired trial).
        const appRoot = readFileSync(resolvePath(repoRoot, 'src/sentry/SentryApp.tsx'), 'utf8');
        expect(appRoot).toContain('<VmsAccessGate>');
        expect(appRoot).toMatch(/active\.id === 'plans' \? active\.view\(\) : <VmsAccessGate>/);
    });

    it('the mismatch screen never mounts the workspace and offers the safe actions', () => {
        expect(gateSrc).toContain('ProductMismatchScreen');
        expect(gateSrc).toContain('Open correct workspace');
        expect(gateSrc).toContain('Sign out');
        expect(gateSrc).toContain('PWA_PRODUCT_MISMATCH');
    });

    it('the verdict rides the bearer and re-runs reactively (firm switches revalidate)', () => {
        expect(hookSrc).toContain('api.sessions.resolveProductSurfaceAccess');
        expect(hookSrc).toContain('bearerToken');
        // The offline continuity cache is bound to the bearer + surface.
        expect(hookSrc).toContain('bearer.slice(-8)');
        expect(hookSrc).toContain('parsed.s !== surface');
    });

    it('offline pending NEVER escalates to a silent grant (grace then unavailable)', () => {
        expect(hookSrc).toContain('VERDICT_PENDING_GRACE_MS');
        expect(hookSrc).toContain("state: 'unavailable'");
    });
});
