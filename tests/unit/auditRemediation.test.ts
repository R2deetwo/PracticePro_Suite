/**
 * auditRemediation.test.ts — Public Website Audit Remediation pins (2026-12-18).
 *
 * SOURCE-SCAN pattern (the house style from vmsEntitlement.test.ts): the
 * public marketing surfaces are static copy, so the contract is pinned on
 * the source files that render them. If any of these regress — a Komplete
 * price reappearing in a release note, a universal-trial promise, Research
 * Studio advertised to Atrium buyers, invalid JSON-LD in a product shell —
 * this file fails CI before the defect ships.
 *
 * Owner decisions pinned here:
 *   D3 (2026-12-18): KOMPLETE is internal-only — never marketed publicly.
 *   D-S5: neutral unified-workspace wording in legal prose; trademark
 *         listing retained.
 *   D-S7: SentryPass approval gate + 50-unit cap disclosed publicly.
 *   Approved trial register: "Start free. Growth and Starter plans include
 *   a 30-day trial. Annual plans carry a 30-day money-back guarantee."
 *   (Ground truth: trials ride Vega Growth / Atrium Starter+Growth; Core is
 *   free forever; Pro/Enterprise/Komplete are payment-only.)
 *   P0.5: Atrium monthly billing exists in the pricing source of truth —
 *   public copy may no longer claim annual-only.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../convex/myFunctions.ts'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

// ── Public marketing surfaces ────────────────────────────────────────────────
const indexHtml = read('index.html');
const vegaHtml = read('vega.html');
const atriumHtml = read('atrium.html');
const manifest = read('public/manifest.webmanifest');
const atriumResources = read('src/components/resources/AtriumResourcesPage.tsx');
const legalResources = read('src/components/resources/LegalResourcesPage.tsx');
const resourcesShell = read('src/components/resources/ResourcesShell.tsx');
const usagePolicy = read('src/components/UsagePolicy.tsx');
const termsOfService = read('src/components/TermsOfService.tsx');
const seo = read('src/utils/seo.ts');
const atriumFeatures = read('src/sites/atrium/sections/AtriumFeatures.tsx');
const atriumSentryPass = read('src/sites/atrium/sections/AtriumSentryPass.tsx');
const atriumFaq = read('src/sites/atrium/sections/AtriumFAQ.tsx');
const atriumStats = read('src/sites/atrium/sections/AtriumStats.tsx');
const atriumHero = read('src/sites/atrium/sections/AtriumHero.tsx');
const atriumFinalCta = read('src/sites/atrium/sections/AtriumFinalCTA.tsx');
const atriumShell = read('src/sites/atrium/AtriumShell.tsx');
const vegaHero = read('src/sites/vega/sections/VegaHero.tsx');
const vegaFinalCta = read('src/sites/vega/sections/VegaFinalCTA.tsx');
const vegaShell = read('src/sites/vega/VegaShell.tsx');
const onboardingWizard = read('src/components/modals/OnboardingWizard.tsx');

describe('Audit remediation P0.4 — no visitor-visible KOMPLETE marketing', () => {
    it('the public release notes never advertise a Komplete subscription or price', () => {
        // Historical release data keeps its 'komplete' audience tags (the
        // chip renderer filters them), but the NOTE TEXT must not sell the
        // product: no ₦2.5M price line, no "Komplete Fixed" advertisement.
        for (const src of [atriumResources, legalResources]) {
            expect(src).not.toContain('Komplete Fixed');
            expect(src).not.toContain('₦2.5M');
            expect(src).not.toContain('N2.5M');
            expect(src).not.toContain('unlimited seats, storage and a dedicated account manager');
            // The neutral rewrite replaced the Komplete-named architecture line.
            expect(src).not.toContain('Full Komplete (unified) product support');
            expect(src).toContain('the workspace adapts to the product you run');
        }
    });

    it('historical audience chips never render the Komplete badge', () => {
        expect(resourcesShell).toContain("entry.audience.filter(a => a !== 'komplete')");
    });

    it('the root PWA manifest does not name Komplete (R4: it names the three public products)', () => {
        expect(manifest).not.toContain('Komplete');
        expect(manifest).toContain('Vega for law firms, Atrium for property portfolios, and Sentry for the gate');
    });

    it('the Usage Policy names the three public products (D-S3); billing line has no Komplete clause', () => {
        expect(usagePolicy).toContain('the Vega (Legal Practice Management), Atrium (Property Management) and Sentry (Visitor Management &amp; Access Control) products');
        expect(usagePolicy).not.toContain('Komplete (unified) products');
        expect(usagePolicy).not.toContain('Komplete is billed annually only');
        // D-S5: the trademark listing is legitimate and stays.
        expect(usagePolicy).toContain('"Komplete,"');
    });

    it('Terms of Service §26.1 names the three public products (D-S3) with neutral unified wording', () => {
        expect(termsOfService).toContain('PracticePro ships as Vega (legal practice management), Atrium (property/estate management) and Sentry (visitor management and access control)');
        expect(termsOfService).toContain('unified workspaces that combine product scopes exist by internal arrangement and are not offered as a public subscription tier');
        expect(termsOfService).not.toContain('Komplete (the combined bundle)');
        expect(termsOfService).not.toContain('balanced property bridge');
    });

    it('the de-indexed /komplet route serves neutral hub metadata — no Komplete branding', () => {
        const entry = seo.slice(seo.indexOf("path: '/komplet'"), seo.indexOf("path: '/privacy-policy'"));
        expect(entry).toContain("title: 'PracticePro Systems — Build Systems That Help Scale Your Business'");
        expect(entry).not.toContain('Komplete — Custom Business Systems');
        expect(entry).not.toContain('Komplete is the bespoke track');
        expect(entry).toContain('indexable: false');
    });

    it('the internal brand-architecture standard records the internal-only rule', () => {
        const doc = read('docs/brand-architecture.md');
        expect(doc).toContain('INTERNAL-ONLY (owner decision D3');
        expect(doc).toContain('Komplete never appears in structured data');
        // The superseded offer-of-Vega rule must be recorded AS superseded,
        // so future work does not re-introduce it.
        expect(doc).toContain('This supersedes the earlier "Komplete appears as an offer of Vega" rule');
        expect(doc).not.toContain('| **Komplete** — the Vega + Atrium bundle |');
    });
});

describe('Audit remediation P0.2 — Research Studio never marketed on Atrium', () => {
    it('the Atrium features rail has no Research Studio card', () => {
        expect(atriumFeatures).not.toContain("title: 'Research Studio'");
        expect(atriumFeatures).not.toContain('Research workspace with document analysis');
        // ARIA remains the AI band's capability.
        expect(atriumFeatures).toContain('ARIA AI Copilot');
    });
});

describe('Audit remediation P0.3 — the approved trial register everywhere', () => {
    // The universal-trial promise was false: trials ride Vega Growth and
    // Atrium Starter/Growth only; Pro/Enterprise are payment-only; Core is
    // free forever (OnboardingWizard hides the trial button on the highest
    // tier and on free tiers).
    it('no surface promises a universal 30-day trial', () => {
        const publicSources = [indexHtml, vegaHero, vegaFinalCta, vegaShell, atriumHero, atriumFinalCta, atriumShell, atriumFaq, atriumResources, legalResources];
        for (const src of publicSources) {
            expect(src).not.toContain('Every subscription starts with a 30-day free trial');
            expect(src).not.toContain('Every Atrium subscription starts with a 30-day free trial');
            expect(src).not.toContain('NO CREDIT CARD · 30-DAY TRIAL');
            expect(src).not.toContain('30-DAY TRIAL · CANCEL ANYTIME');
            expect(src).not.toContain('Cancel anytime');
        }
        expect(indexHtml).not.toContain('Every subscription starts with a 30-day free trial');
    });

    it('the wizard upsell no longer promises a trial of a payment-only tier', () => {
        expect(onboardingWizard).not.toContain('Try Pro free for 30 days');
        expect(onboardingWizard).toContain('Explore Pro');
    });

    it('the JSON-LD FAQ states the tiered trial register', () => {
        expect(indexHtml).toContain('Growth and Starter plans include a 30-day trial');
        expect(indexHtml).toContain('annual plans carry a 30-day money-back guarantee');
    });

    it('the product surfaces carry the product-scoped register', () => {
        expect(vegaHero).toContain('START FREE · GROWTH INCLUDES A 30-DAY TRIAL · DRAFTPRO INCLUDED');
        expect(vegaFinalCta).toContain('START FREE · 30-DAY TRIAL ON GROWTH PLANS · MONEY-BACK ON ANNUAL');
        expect(vegaShell).toContain('Start free · Growth plans include a 30-day trial');
        expect(atriumHero).toContain('Start free. Starter and Growth plans include a 30-day trial.');
        expect(atriumFinalCta).toContain('Start free — no credit card. Starter and Growth plans include a 30-day trial.');
        expect(atriumShell).toContain('Start free · Starter and Growth plans include a 30-day trial');
        expect(atriumFaq).toContain('Starter and Growth plans include a 30-day trial');
        expect(atriumResources).toContain('Starter and Growth plans include a 30-day trial');
        expect(legalResources).toContain('Growth plans include a 30-day trial');
    });

    it('the index.html FAQ uses the NDPA-aligned register (no certification claim)', () => {
        expect(indexHtml).toContain('NDPA 2023-aligned safeguards');
        expect(indexHtml).not.toContain("We're NDPA 2023 compliant");
        expect(indexHtml).not.toContain('NDPA 2023 compliant');
    });
});

describe('Audit remediation P0.5 — commercial claims match the pricing source of truth', () => {
    it('the Atrium FAQ states annual-first billing with matrix-derived figures (2026-12-22 reset)', () => {
        // Ground truth: ATRIUM_TIERS (src/constants/tiers.ts) — the FAQ builds
        // its figures from the matrix, so a price change updates the answer.
        expect(atriumFaq).toContain('Annual upfront billing is the primary model');
        expect(atriumFaq).toContain('Monthly billing is available as a deliberate alternative');
        expect(atriumFaq).toContain('ATRIUM_TIERS');
        expect(atriumFaq).toContain('STARTER.annualPriceDisplay');
        expect(atriumFaq).not.toContain('billed annually');
        expect(atriumFaq).not.toContain('not a monthly billing option');
        // Old figures are gone everywhere in the FAQ.
        expect(atriumFaq).not.toContain('₦49,000');
        expect(atriumFaq).not.toContain('₦490,000');
    });

    it('the unit stat band reflects the enforced plan ladder, not an invented floor', () => {
        // Commercial reset 2026-12-22: the enforced self-serve ladder spans
        // Starter's 20 included units to Pro's 500-unit hard cap.
        expect(atriumStats).toContain("{ value: '20-500', label: 'Units per Portfolio' }");
    });

    it('the hub states bank transfer as live and Paystack as activating', () => {
        const ledger = read('src/sites/hub/sections/OperationalLedgerSection.tsx');
        const whatWeDo = read('src/sites/hub/sections/WhatWeDoSection.tsx');
        expect(ledger).not.toContain('Paystack and WhatsApp, in production');
        expect(ledger).toContain('Card and USSD payments via Paystack are activating');
        expect(whatWeDo).toContain('bank transfer is live today, with card payments via Paystack activating');
        expect(whatWeDo).not.toContain('flows already in production');
    });

    it('historical release-note prices carry the at-the-time caveat', () => {
        // P2.4 rule: history is not rewritten — stale figures stay but are
        // framed as release-date pricing, with the current SentryPass price
        // stated next to the old one.
        expect(atriumResources).toContain('at the time of release');
        expect(atriumResources).toContain('the current add-on price is ₦7,500/month');
    });
});

describe('Audit remediation P0.6 — SentryPass restrictions disclosed (D-S7)', () => {
    it('the Atrium marketing surfaces disclose the activation gate and the 50-unit cap', () => {
        for (const src of [atriumSentryPass, atriumFaq]) {
            expect(src).toContain('brief setup review');
            expect(src).toContain('up to 50 units');
        }
        // The economics are unchanged (owner rule 2026-11-22; test-pinned in
        // vmsEntitlement.test.ts). The FAQ now sources the add-on price from
        // the canonical addonCatalog (2026-12-22) — pin the sourcing, not a
        // literal that could drift from the catalogue.
        expect(atriumFaq).toContain("getAddonById('vms')");
        expect(atriumFaq).toContain('/month as an add-on');
        expect(atriumSentryPass).toContain('7,500/mo');
    });
});

describe('Audit remediation P0.1 — valid strict JSON-LD on every public shell', () => {
    const extractLd = (html: string) =>
        (html.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g) || []).map(
            (block) => block.replace(/^<script type="application\/ld\+json">/, '').replace(/<\/script>$/, ''),
        );

    it('every application/ld+json block parses with JSON.parse (strict)', () => {
        for (const [name, html] of [['index.html', indexHtml], ['vega.html', vegaHtml], ['atrium.html', atriumHtml]] as const) {
            const blocks = extractLd(html);
            expect(blocks.length, `${name} should ship structured data`).toBeGreaterThan(0);
            blocks.forEach((body, i) => {
                let parsed: unknown;
                expect(() => {
                    parsed = JSON.parse(body);
                }, `${name} block ${i + 1} is invalid strict JSON`).not.toThrow();
                expect(parsed, `${name} block ${i + 1} should be an object`).toBeTypeOf('object');
            });
        }
    });

    it('no @graph block ends with a trailing comma before the closing bracket', () => {
        for (const html of [indexHtml, vegaHtml, atriumHtml]) {
            for (const body of extractLd(html)) {
                expect(body).not.toMatch(/,\s*\]/);
                expect(body).not.toMatch(/,\s*\}/);
            }
        }
    });

    it('each product shell keeps its own SoftwareApplication node and the shared Organization', () => {
        const vegaGraph = extractLd(vegaHtml)[0];
        const atriumGraph = extractLd(atriumHtml)[0];
        expect(vegaGraph).toContain('"name": "Vega"');
        expect(vegaGraph).not.toContain('"name": "Atrium"');
        expect(vegaGraph).toContain('"@type": "Organization"');
        expect(atriumGraph).toContain('"name": "Atrium"');
        expect(atriumGraph).not.toContain('"name": "Vega"');
        expect(atriumGraph).toContain('"@type": "Organization"');
        // The generator, not a manual patch, is the source of the fix.
        const generator = read('scripts/generate-product-pages.cjs');
        expect(generator).toContain('AUDIT REMEDIATION P0.1');
        expect(generator).toContain('Validating JSON-LD (strict JSON.parse)');
    });
});

describe('Audit remediation P2.2 (pulled forward) — zoom is not disabled on the root shell', () => {
    const viewportMeta = (html: string) =>
        html.match(/<meta\s+name="viewport"\s+content="([^"]+)"\s*\/>/i)?.[1] ?? '';

    it('the viewport keeps WCAG 1.4.4-compliant zoom', () => {
        expect(viewportMeta(indexHtml)).toMatch(/maximum-scale=5\.0/);
        expect(viewportMeta(indexHtml)).toContain('user-scalable=yes');
        expect(viewportMeta(indexHtml)).not.toContain('user-scalable=no');
        // The product shells are generated FROM index.html — they inherit it.
        expect(viewportMeta(vegaHtml)).toMatch(/maximum-scale=5\.0/);
        expect(viewportMeta(atriumHtml)).toMatch(/maximum-scale=5\.0/);
    });
});

// ── Round 2 — SENTRY as the third public product (D-S1/D-S2/D-S3) ───────────
const sentrySite = read('src/sites/sentry/index.tsx');
const sentryLanding = read('src/sites/sentry/SentryLanding.tsx');
const sentryShellHtml = read('visitormanagement.html');
const landingPageRouter = read('src/components/LandingPage.tsx');
const appRouter = read('src/components/App.tsx');
const hubShellSrc = read('src/sites/hub/HubShell.tsx');
const vegaShellSrc = read('src/sites/vega/VegaShell.tsx');
const atriumShellSrc = read('src/sites/atrium/AtriumShell.tsx');
const contactDrawer = read('src/sites/shared/ContactSalesDrawer.tsx');
const sentryBand = read('src/sites/atrium/sections/AtriumSentryPass.tsx');

describe('Audit remediation Round 2 — SENTRY public product discovery', () => {
    it('the /visitormanagement marketing route is wired end to end', () => {
        // Route surface: shell + vercel rewrite + App routing + site router.
        expect(sentryShellHtml).toContain('Sentry — Visitor Management & Access Control | PracticePro');
        expect(read('vercel.json')).toContain('/visitormanagement');
        expect(appRouter).toContain("location.pathname === '/visitormanagement' ? 'sentry' : undefined");
        expect(landingPageRouter).toContain("initialProduct === 'sentry' ? (");
        // SEO: the route table carries the indexable entry.
        const entry = seo.slice(seo.indexOf("path: '/visitormanagement'"), seo.indexOf("path: '/komplet'"));
        expect(entry).toContain('indexable: true');
        expect(entry).toContain('Visitor Management');
        // The sitemap was regenerated to include it.
        const sitemap = read('public/sitemap.xml');
        expect(sitemap).toContain('/visitormanagement');
        expect(sitemap).not.toContain('/komplet');
    });

    it('/sentry remains the operations portal — marketing must not hijack it', () => {
        // The landing page lives at /visitormanagement; /sentry renders
        // SentryPortal (App.tsx) and is never repointed.
        expect(appRouter).toContain("if (location.pathname === '/sentry')");
        expect(appRouter).toContain('<SentryPortal />');
        // The landing page links the portal as a SIGN-IN door, distinct
        // from the marketing CTAs.
        expect(sentrySite).toContain('href="/sentry"');
        expect(sentrySite).toContain('SentryPass Portal — sign in');
        // No marketing route rewrite may exist for /sentry.
        expect(read('vercel.json')).not.toContain('"/sentry"');
    });

    it('the standalone route is SELF-SERVE and product-attributed (Phase 4, S-DEC-9)', () => {
        // The contact-led-only rule is RETIRED: the primary CTA is now the
        // Sentry-scoped signup (a Sentry organisation with a live 30-day trial),
        // and the enquiry drawer stays for the demo route with product="sentry".
        expect(sentrySite).toContain('product="sentry"');
        expect(sentrySite).toMatch(/useSignupOpener\('sentry'\)/);
        expect(sentrySite).toContain('Start 30-day free trial');
        // The old contact-led-only CTA is gone from the page.
        expect(sentrySite).not.toContain('Enquire about Sentry');
        // The drawer records the product of interest and states the real,
        // self-serve buying process (the stale "no self-service yet" copy is retired).
        expect(contactDrawer).toContain("productInterest: pc?.productInterest");
        expect(contactDrawer).toContain("productInterest: 'Sentry'");
        expect(contactDrawer).toContain('your 30-day free trial starts immediately');
        expect(contactDrawer).not.toContain('No self-service subscription yet');
    });

    it('SENTRY is discoverable from every public navigation (D-S3)', () => {
        // Hub: dropdown + mobile menu + pathway strip.
        expect(hubShellSrc).toContain("onOpenProduct('sentry')");
        expect(hubShellSrc).toContain('Sentry — For Visitor Management');
        expect(read('src/sites/hub/sections/HubFinalCTASection.tsx')).toContain('The gatehouse');
        // Product navs: Vega and Atrium dropdowns + mobile menus.
        expect(vegaShellSrc).toContain("onOpenProduct('sentry')");
        expect(atriumShellSrc).toContain("onOpenProduct('sentry')");
        // Atrium footer: portal link distinct from the marketing link.
        // WP3/F-002 (2026-12-25): the footer label uses the APPROVED
        // standalone identity — the legacy SentryPass label is retired on
        // the standalone portal's entry points.
        expect(atriumShellSrc).toContain('Sentry Portal (sign-in)');
        expect(atriumShellSrc).not.toContain('SentryPass Portal (sign-in)');
        expect(atriumShellSrc).toContain('href="/visitormanagement"');
        // The strict-isolation comment is superseded, not silently restored.
        expect(atriumShellSrc).toContain('SUPERSEDED by the owner');
    });

    it('the Sentry landing page sells the shipped behaviour — no fabrication', () => {
        // Verified capabilities only — and NO QR-pass claim: the QR renderer
        // was removed for privacy (docs/SENTRY_ACCESS.md), so the audit defect
        // ("hero still claims QR passes") is pinned as FIXED, not as a feature.
        for (const claim of ['6-digit', '12-character pass ID', 'gatehouse verification', '100', 'audit', 'offline']) {
            expect(sentryLanding.toLowerCase()).toContain(claim.toLowerCase());
        }
        expect(sentryLanding).not.toMatch(/QR passes|QR pass/);
        expect(sentrySite).not.toMatch(/QR passes|QR pass/);
        // Honest-exhibit discipline: the gate-log exhibit is a labelled
        // illustration, and no fake capture/app-store claims exist.
        expect(sentryLanding).toContain('illustration');
        expect(sentryLanding).not.toContain('app-store');
        expect(sentryLanding).not.toContain('App Store');
        expect(sentryLanding).not.toContain('uptime');
        expect(sentryLanding).not.toContain('mytripp');
        // The Atrium add-on economics are preserved verbatim (owner rule
        // 2026-11-22) with the D-S7 disclosures.
        expect(sentryLanding).toContain('7,500/month');
        expect(sentryLanding).toContain('30-day free trial');
        expect(sentryLanding).toContain('up to 50 units');
        expect(sentryLanding).toContain('brief setup review');
    });

    it('the Atrium page presents both commercial paths and links the product page', () => {
        expect(sentryBand).toContain('Sentry is also available standalone');
        expect(sentryBand).toContain('href="/visitormanagement"');
        // The Atrium FAQ's standalone sentence (with the catalogue-sourced
        // add-on price the vmsEntitlement pin guards — 2026-12-22).
        expect(atriumFaq).toContain('Sentry is also available standalone');
        expect(atriumFaq).toContain('/month as an add-on');
        expect(atriumFaq).toContain("getAddonById('vms')");
    });
});
