/**
 * Sentry standalone productisation Phase 1 — contract/source/asset pins.
 *
 * The founder sign-off (2026-12-20, S-DEC-1): Phase 1 = standalone
 * identity/vocabulary + signup/onboarding + admin extraction + brand
 * record/assets, then STOP for evidence review. These pins hold the round's
 * wiring at the exact scope — including the two doors that must stay SHUT:
 * the VMS entitlement gates are untouched (the trial blob satisfies them),
 * and fixProductMode can no longer mint 'sentry' (the Settings product
 * switcher must never become a paywall bypass).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

describe('S-ARCH-1 — the sentry product vocabulary end-to-end', () => {
    it('signup normalization accepts sentry as a first-class product (server, via the canonical policy)', () => {
        const src = read('convex/myFunctions.ts');
        // WP1 (2026-12-25): the inline parse chain was replaced by the ONE
        // canonical, tested policy (convex/productPolicy.ts) — 'sentry' is
        // in the public self-service allowlist there.
        expect(src).toContain('canonicalizeIngestProduct(args.product)');
        const policy = read('convex/productPolicy.ts');
        expect(policy).toMatch(/PUBLIC_SELF_SERVICE_PRODUCTS/);
        expect(policy).toContain("PUBLIC_SELF_SERVICE_PRODUCTS: readonly CanonicalStoredProduct[] = [\n  'legal',\n  'property',\n  'sentry',\n]");
        // existing-product reuse + mismatch guard know the spelling too
        expect(src).toContain("existingProduct === 'sentry'");
        expect(src).toContain("existingUser.product === 'sentry' ? 'Sentry'");
    });

    it('createFirm accepts and stores product sentry (validator literal)', () => {
        const src = read('convex/myFunctions.ts');
        expect(src).toContain('v.literal("sentry")');
    });

    it('a standalone signup ships with the capability grant + 30-day trial blob (S-DEC-4)', () => {
        const src = read('convex/myFunctions.ts');
        // the capability grant — the same field startVmsAddonTrial writes
        expect(src).toMatch(/sentrySignupProduct \? \{ vmsEnabled: true as const, subscriptionAddons: sentryAddons \}/);
        // the trial blob — the SAME shape startVmsAddonTrial writes
        expect(src).toContain("status: 'trial' as const");
        expect(src).toContain("source: 'standalone-signup'");
        expect(src).toContain('now + 30 * 24 * 60 * 60 * 1000');
    });

    it('stored caps + WhatsApp depth follow the property table for sentry (estates ARE properties rows)', () => {
        const src = read('convex/myFunctions.ts');
        expect(src).toContain('signupProduct === "property" || sentrySignupProduct ? atriumDepth');
        // WP2 (2026-12-25): the WhatsApp depth reads the CANONICAL product
        // (no fail-open default) — 'property'/'sentry'/'shortlet' get the
        // plan table, everything else unlimited.
        expect(src).toContain(
          'whatsappLimit: canonicalProduct === "property" || canonicalProduct === "sentry" || canonicalProduct === "shortlet" ? (ATRIUM_LIMITS[args.subscriptionPlan]?.whatsapp || 999999) : 999999,'
        );
    });

    it('fixProductMode can NO LONGER mint sentry (the paywall-bypass door is shut)', () => {
        const src = read('convex/myFunctions.ts');
        const valid = src.match(/const validProducts = \[([^\]]*)\]/)?.[1] ?? '';
        expect(valid).not.toContain("'sentry'");
        expect(valid).toContain("'atrium'");
        expect(src).toMatch(/must only be\n\s*\/\/ mintable through the SIGNUP path/);
    });

    it('the client vocabulary maps sentry to itself (signupProduct)', () => {
        const src = read('src/utils/signupProduct.ts');
        expect(src).toMatch(/sentry: 'sentry'/);
        expect(src).toContain("sentry: 'Sentry'");
        expect(src).toContain("value === 'legal' || value === 'property' || value === 'unified' || value === 'sentry'");
    });

    it('the entitlement layer resolves sentry as a real product, property-capable, never legal', () => {
        const src = read('src/utils/entitlements.ts');
        // the alias is GONE
        expect(src).not.toMatch(/sentry: 'atrium'/);
        expect(src).toMatch(/sentry: 'sentry'/);
        expect(src).toMatch(/p === 'atrium' \|\| p === 'unified' \|\| p === 'sentry'/);
        expect(src).toMatch(/isPropertyFirm = product === 'atrium' \|\| product === 'unified' \|\| product === 'sentry'/);
    });

    it('ProductContext resolves sentry to itself with the property feature flag', () => {
        const src = read('src/contexts/ProductContext.tsx');
        expect(src).toMatch(/sentry: 'sentry'/);
        expect(src).not.toMatch(/sentry: 'atrium'/);
        expect(src).toMatch(/const isSentry = product === "sentry"/);
        expect(src).toMatch(/hasPropertyFeatures = isAtrium \|\| isUnified \|\| isSentry/);
        expect(src).toContain('isSentry,');
    });

    it('the VMS entitlement gates are UNTOUCHED (trial machinery satisfies them; no product-scope bypass)', () => {
        const src = read('convex/visitorManagement.ts');
        // isLegalOnlyProduct still lists exactly legal/vega — sentry passes
        // the product scope because it is NOT legal-only, and passes the
        // capability + add-on gates via the signup trial. No early-return
        // arm for 'sentry' was added in Phase 1.
        expect(src).toMatch(/product === 'legal' \|\| product === 'vega'/);
        expect(src).not.toMatch(/=== 'sentry'\) return/);
        expect(src).toContain('VMS_TRIAL_EXPIRED');
    });

    it('the verification email carries the Gatehouse identity', () => {
        const src = read('convex/myFunctions.ts');
        expect(src).toContain('name: "Sentry"');
        expect(src).toContain('Visitor Management & Access Control');
    });
});

describe('signup + onboarding journey (Sentry-branded, no Atrium surfaces)', () => {
    it('the hub chooser offers the Sentry card (Vega/Atrium cards unchanged)', () => {
        const src = read('src/components/auth/Signup.tsx');
        expect(src).toContain("setSelectedProduct('sentry')");
        expect(src).toContain('setSelectedProduct(\'legal\')');
        expect(src).toContain("setSelectedProduct('property')");
        // Komplete stays intentionally absent from basic signup
        expect(src).not.toContain("setSelectedProduct('unified')");
        // the org noun — organisations, not workspaces
        expect(src).toContain('Visitor management and gatehouse access control for estates and organisations.');
    });

    it('the auth theme carries the Gatehouse register with the org noun', () => {
        const src = read('src/components/auth/authTheme.tsx');
        expect(src).toContain("id: 'sentry'");
        expect(src).toContain("Mark: SentryMark");
        expect(src).toContain("orgNoun: 'organisation'");
        expect(src).toContain("if (product === 'sentry') return 'sentry'");
        expect(src).toContain("${theme.orgNoun ?? 'workspace'}");
    });

    it('App routes firm-less sentry users to SentryOnboarding (never the workspace wizard)', () => {
        const src = read('src/components/App.tsx');
        expect(src).toContain("import('./sentry/SentryOnboarding')");
        expect(src).toMatch(/product \|\| ''\)\.toLowerCase\(\) === 'sentry'/);
        expect(src).toMatch(/navigate\('\/sentry\/admin', \{ replace: true \}\)/);
    });

    it('the onboarding journey creates the organisation via the SHARED createFirm + the REAL estate mutation', () => {
        const src = read('src/components/sentry/SentryOnboarding.tsx');
        expect(src).toContain('createFirm(orgName.trim(),');
        expect(src).toContain("SubscriptionPlan.Core");
        expect(src).toContain("'sentry', false, true");
        expect(src).toContain('api.sentryOnboarding.createSentryEstate');
        // the same wizard-in-progress flag the workspace wizard uses
        expect(src).toContain('practicepro_wizard_in_progress_ts');
    });
});

describe('standalone admin extraction (/sentry/admin)', () => {
    it('App mounts the standalone PRODUCT as a firm-only route (never in publicPaths)', () => {
        const src = read('src/components/App.tsx');
        expect(src).toContain("import('../sentry/SentryApp')");
        expect(src).toContain("location.pathname === '/sentry/admin'");
        // not reachable anonymously: absent from BOTH publicPaths lists
        const lists = src.match(/const publicPaths = \[[^\]]*\]/g) ?? [];
        expect(lists.length).toBeGreaterThanOrEqual(2);
        for (const list of lists) expect(list).not.toContain("'/sentry/admin'");
    });

    it('the product shell + navigation reuse the SAME workspace panels (no copies)', () => {
        const nav = read('src/sentry/navigation.tsx');
        expect(nav).toContain("from '../components/settings/SentryCsoPanel'");
        expect(nav).toContain("from '../components/settings/GatehouseAccountsPanel'");
        expect(nav).toContain("from '../components/settings/StaffPassesPanel'");
        expect(nav).toContain("from '../components/settings/SentryReportsPanel'");
        // the entitlement gate rides INSIDE the standalone app — PER VIEW,
        // with the commercial surface (Plans & billing) OUTSIDE it (the
        // self-serve paywall is reachable to an expired trial)
        const appRoot = read('src/sentry/SentryApp.tsx');
        expect(appRoot).toContain('VmsAccessGate');
        expect(appRoot).toContain("active.id === 'plans'");
        // the gate is still exported for exactly this reuse
        expect(read('src/components/SecurityAccessView.tsx')).toContain('export const VmsAccessGate');
    });

    it('the standalone chrome links the gatehouse portal, never an Atrium shell', () => {
        const src = read('src/sentry/SentryShell.tsx');
        expect(src).toContain('href="/sentry"');
        // the product boundary: no workspace-chrome IMPORTS (a comment
        // mention is fine — an import would be the real dependency)
        expect(src).not.toMatch(/from ['"].*(Sidebar|BottomNav|SettingsView|ModernWorkspaceShell)/);
    });
});

describe('brand record + assets (the Gatehouse identity)', () => {
    it('PRODUCT_BRANDS carries the sentry entry with real asset paths', () => {
        const src = read('src/components/marketing/brand/useProductBranding.ts');
        expect(src).toMatch(/Record<'vega' \| 'atrium' \| 'komplete' \| 'sentry', ProductBrand>/);
        expect(src).toContain("faviconSvg: '/brand/sentry/favicon.svg'");
        expect(src).toContain("ogImage: `${LIVE_ORIGIN}/assets/landing/og-sentry.png`");
        // the runtime passthrough is retired
        expect(read('src/sites/shared/useSiteChrome.ts')).not.toMatch(/passthrough: product === 'sentry'/);
    });

    it('the SentryMark component mirrors the generated SVG geometry', () => {
        const component = read('src/components/marketing/brand/ProductMarks.tsx');
        const svg = read('public/brand/sentry/favicon.svg');
        expect(component).toContain('export const SentryMark');
        // same construction: lintel / pillars / visitor dot, same fills
        expect(component).toContain('width="29" height="6"');
        expect(component).toContain('width="7.5" height="20.5"');
        expect(component).toContain('cx="24" cy="28.75" r="4.5"');
        for (const hex of ['#0B1220', '#CECFD2', '#9DA0A5']) {
            expect(component).toContain(hex);
            expect(svg).toContain(hex);
        }
    });

    it('every brand asset exists on disk at its recorded path', () => {
        for (const p of [
            'public/brand/sentry/favicon.svg',
            'public/brand/sentry/favicon-48.png',
            'public/brand/sentry/apple-touch-icon.png',
            'public/assets/landing/og-sentry.png',
            'scripts/generate-sentry-brand-assets.py',
        ]) {
            expect(existsSync(resolve(repoRoot, p)), `${p} must exist`).toBe(true);
        }
    });

    it('the generated /visitormanagement shell carries the product marks (copy unchanged)', () => {
        const shell = read('visitormanagement.html');
        expect(shell).toContain('href="/brand/sentry/favicon.svg"');
        expect(shell).toContain('/brand/sentry/favicon-48.png');
        expect(shell).toContain('/brand/sentry/apple-touch-icon.png');
        expect(shell).toContain('/assets/landing/og-sentry.png');
        // the title the tests already pinned stays EXACTLY as it was
        expect(shell).toContain('<title>Sentry — Visitor Management & Access Control | PracticePro</title>');
        // no new /sentry rewrite appeared in vercel.json (the pin upstream stands)
        expect(read('vercel.json')).not.toContain('"/sentry"');
    });
});
