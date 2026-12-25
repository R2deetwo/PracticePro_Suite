import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    ATRIUM_TIERS,
    VEGA_TIERS,
    KOMPLETE_TIER,
    annualSavingsPct,
    computeAtriumQuote,
    type TierId,
} from '../../src/constants/tiers';
import { resolveExpectedPlanKobo } from '../../convex/planCatalog';
import { ATRIUM_LIMITS } from '../../convex/tierLimits';

/**
 * ATRIUM COMMERCIAL RESET (2026-12-22) — the integrity suite.
 *
 * The pricing exercise (owner brief: "ATRIUM — Commercial Model, Pricing
 * Architecture, Website & Investor-Readiness Reset") replaced the estimated
 * ladder with a market-checked one:
 *
 *     Starter    ₦290,000/yr   20 units included, cap 35, overage ₦2,000
 *     Growth     ₦780,000/yr   60 units included, cap 120, overage ₦1,600
 *     Pro        ₦1,950,000/yr 250 units included, cap 500, overage ₦1,300
 *     Enterprise custom — 500+
 *
 * This suite pins the THREE invariants the reset promised:
 *   1. ONE PRICING SOURCE — the website matrix, the server-side payment
 *      catalogue, the backend limits and the founder metrics all agree.
 *      A drift fails CI instead of surfacing at checkout.
 *   2. THE ANTI-PUNISH RULE — at EVERY unit count 1..500, a portfolio never
 *      pays more by staying on a lower tier than by upgrading.
 *   3. THE CALCULATOR IS THE MATRIX — the public pricing band and the
 *      restored calculator read computeAtriumQuote()/ATRIUM_TIERS only;
 *      no hardcoded tier figure can drift again.
 */

const read = (p: string) => readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..', p), 'utf8');

const ATri = ATRIUM_TIERS;

// ═══ 1. ONE PRICING SOURCE ══════════════════════════════════════════════

describe('one pricing source — tiers.ts ↔ planCatalog.ts (the webhook money truth)', () => {
    it('every Atrium price matches, both cycles, kobo-exact', () => {
        for (const [plan, tier] of Object.entries(ATri)) {
            const t = tier!;
            if (t.annualPrice === null) continue; // Enterprise: custom, catalogue rejects
            expect(resolveExpectedPlanKobo('property', plan, 'annual')).toBe(t.annualPrice * 100);
            expect(resolveExpectedPlanKobo('property', plan, 'monthly')).toBe(t.monthlyPrice! * 100);
        }
    });

    it('Vega and Komplete still match (the reset did not touch them)', () => {
        for (const [plan, tier] of Object.entries(VEGA_TIERS)) {
            const t = tier!;
            if (t.annualPrice === null) continue;
            expect(resolveExpectedPlanKobo('legal', plan, 'annual')).toBe(t.annualPrice * 100);
            expect(resolveExpectedPlanKobo('legal', plan, 'monthly')).toBe(t.monthlyPrice! * 100);
        }
        expect(resolveExpectedPlanKobo('unified', 'Komplete', 'annual')).toBe(KOMPLETE_TIER.annualPrice! * 100);
        expect(resolveExpectedPlanKobo('unified', 'Komplete', 'monthly')).toBeNull();
    });

    it('Enterprise stays custom-quoted — the catalogue must never price it', () => {
        expect(resolveExpectedPlanKobo('property', 'Enterprise', 'annual')).toBeNull();
        expect(resolveExpectedPlanKobo('property', 'Enterprise', 'monthly')).toBeNull();
    });

    it('monthly = annual ÷ 10 on every Atrium tier (the deliberate 20% premium)', () => {
        for (const tier of [ATri.Core, ATri.Growth, ATri.Pro]) {
            expect(tier.monthlyPrice! * 10).toBe(tier.annualPrice!);
        }
    });

    it('founderMetrics mirrors the matrix (source-scan — the module is convex-bound)', () => {
        const fm = read('convex/founderMetrics.ts');
        expect(fm).toContain('Core: 29000');
        expect(fm).toContain('Growth: 78000');
        expect(fm).toContain('Pro: 195000');
        expect(fm).toContain('Core: 290000');
        expect(fm).toContain('Growth: 780000');
        expect(fm).toContain('Pro: 1950000');
        // The old figures must be gone.
        for (const stale of ['Core: 49000', 'Growth: 96500', 'Pro: 210000', 'Core: 490000', 'Growth: 965000', 'Pro: 2100000']) {
            expect(fm).not.toContain(stale);
        }
    });
});

describe('one limits source — tiers.ts ↔ convex/tierLimits.ts (ATRIUM_LIMITS)', () => {
    const WH = 999999; // the sentinel this table uses for "unlimited"

    it('Core/Starter: 20 included, 30 tenants, cap 35, overage ₦2,000 from unit 21', () => {
        for (const key of ['Core', 'Starter']) {
            const row = ATRIUM_LIMITS[key];
            expect(row.units).toBe(ATri.Core.maxUnits);
            expect(row.tenants).toBe(ATri.Core.maxActiveTenants);
            expect(row.whatsapp).toBe(WH);
            expect(row.overageRate).toBe(ATri.Core.overageRate);
            expect(row.overageStartUnit).toBe(ATri.Core.overageStartUnit);
            expect(row.forcedUpgradeCap).toBe(ATri.Core.forcedUpgradeCap);
        }
    });

    it('Growth: 60 included, 90 tenants, cap 120, overage ₦1,600 from unit 61', () => {
        const row = ATRIUM_LIMITS.Growth;
        expect(row.units).toBe(ATri.Growth.maxUnits);
        expect(row.tenants).toBe(ATri.Growth.maxActiveTenants);
        expect(row.overageRate).toBe(ATri.Growth.overageRate);
        expect(row.overageStartUnit).toBe(ATri.Growth.overageStartUnit);
        expect(row.forcedUpgradeCap).toBe(ATri.Growth.forcedUpgradeCap);
    });

    it('Pro: 250 included, unlimited tenants, cap 500, overage ₦1,300 from unit 251', () => {
        const row = ATRIUM_LIMITS.Pro;
        expect(row.units).toBe(ATri.Pro.maxUnits);
        expect(row.tenants).toBe(WH);
        expect(row.overageRate).toBe(ATri.Pro.overageRate);
        expect(row.overageStartUnit).toBe(ATri.Pro.overageStartUnit);
        expect(row.forcedUpgradeCap).toBe(ATri.Pro.forcedUpgradeCap);
    });

    it('feature strings agree with the enforced numbers (publish only what is enforced)', () => {
        const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`;
        expect(ATri.Core.features.join(' | ')).toContain(`Includes ${ATri.Core.maxUnits} units, then ${naira(ATri.Core.overageRate!)}/unit/month up to the ${ATri.Core.forcedUpgradeCap}-unit cap`);
        expect(ATri.Growth.features.join(' | ')).toContain(`Includes ${ATri.Growth.maxUnits} units, then ${naira(ATri.Growth.overageRate!)}/unit/month up to the ${ATri.Growth.forcedUpgradeCap}-unit cap`);
        expect(ATri.Pro.features.join(' | ')).toContain(`Includes ${ATri.Pro.maxUnits} units, then ${naira(ATri.Pro.overageRate!)}/unit/month up to the ${ATri.Pro.forcedUpgradeCap}-unit cap`);
    });
});

// ═══ 2. THE ANTI-PUNISH RULE ════════════════════════════════════════════

describe('the quote engine — computeAtriumQuote', () => {
    it('quotes Starter inside the allowance: 20 units → ₦290K/yr, no overage', () => {
        const q = computeAtriumQuote(20, 'annual');
        expect(q.recommended).toBe('Core');
        const core = q.tiers.find((t) => t.tierId === 'Core')!;
        expect(core.fits).toBe(true);
        expect(core.overageUnits).toBe(0);
        expect(core.overageMonthly).toBe(0);
        expect(core.estimatedAnnualTotal).toBe(290000);
        expect(core.monthlyEquivalent).toBe(Math.round(290000 / 12));
        expect(core.perUnitMonthly).toBe(Math.round(290000 / 12 / 20));
    });

    it('the overage zone: 35 Starter units → ₦290K + 15 × ₦2,000 × 12', () => {
        const q = computeAtriumQuote(35, 'annual');
        const core = q.tiers.find((t) => t.tierId === 'Core')!;
        expect(core.fits).toBe(true);
        expect(core.overageUnits).toBe(15);
        expect(core.overageMonthly).toBe(30_000);
        expect(core.estimatedAnnualTotal).toBe(290_000 + 15 * 2_000 * 12); // ₦650,000
        // The anti-punish rule in action: Starter-at-cap (₦650K) stays BELOW
        // Growth's flat ₦780K, so the cheapest fitting plan is still Starter.
        expect(core.estimatedAnnualTotal as number).toBeLessThan(
            q.tiers.find((t) => t.tierId === 'Growth')!.estimatedAnnualTotal as number
        );
    });

    it('band boundaries route exactly — cheapest fitting plan wins (anti-punish by design)', () => {
        expect(computeAtriumQuote(20, 'annual').recommended).toBe('Core');
        expect(computeAtriumQuote(21, 'annual').recommended).toBe('Core'); // overage, not upgrade
        // At 35 units Starter+overage totals ₦650K < Growth ₦780K — staying lower
        // is the CHEAPER path, exactly what the anti-punish rule demands.
        expect(computeAtriumQuote(35, 'annual').recommended).toBe('Core');
        expect(computeAtriumQuote(36, 'annual').recommended).toBe('Growth'); // Starter cap reached
        expect(computeAtriumQuote(60, 'annual').recommended).toBe('Growth');
        expect(computeAtriumQuote(61, 'annual').recommended).toBe('Growth'); // Growth overage
        // At 120 units Growth+overage totals ₦1.932M < Pro ₦1.95M — again, staying is cheaper.
        expect(computeAtriumQuote(120, 'annual').recommended).toBe('Growth');
        expect(computeAtriumQuote(121, 'annual').recommended).toBe('Pro'); // Growth cap reached
        expect(computeAtriumQuote(250, 'annual').recommended).toBe('Pro');
        expect(computeAtriumQuote(251, 'annual').recommended).toBe('Pro'); // Pro overage
        expect(computeAtriumQuote(500, 'annual').recommended).toBe('Pro');
        expect(computeAtriumQuote(501, 'annual').recommended).toBe('Enterprise');
    });

    it('monthly cycle quotes the deliberate premium (annual ÷ 10)', () => {
        const q = computeAtriumQuote(20, 'monthly');
        const core = q.tiers.find((t) => t.tierId === 'Core')!;
        expect(core.basePrice).toBe(29_000);
        expect(core.estimatedAnnualTotal).toBe(29_000 * 12);
    });

    it('Enterprise rows are custom and never estimated', () => {
        const q = computeAtriumQuote(600, 'annual');
        expect(q.recommended).toBe('Enterprise');
        const ent = q.tiers.find((t) => t.tierId === 'Enterprise')!;
        expect(ent.basePrice).toBeNull();
        expect(ent.estimatedAnnualTotal).toBeNull();
    });
});

describe('the anti-punish rule — swept across every portfolio size', () => {
    it('for every unit count 1..500 the recommended plan is the cheapest FITTING option', () => {
        for (let u = 1; u <= 500; u++) {
            const q = computeAtriumQuote(u, 'annual');
            const recommended = q.tiers.find((t) => t.tierId === q.recommended)!;
            if (q.recommended === 'Enterprise') continue; // custom-quoted, out of the sweep
            for (const t of q.tiers) {
                if (!t.fits || t.estimatedAnnualTotal === null) continue;
                expect(
                    t.estimatedAnnualTotal,
                    `${t.label} must not undercut the recommendation at ${u} units`
                ).toBeGreaterThanOrEqual(recommended.estimatedAnnualTotal as number);
            }
        }
    });

    it('staying lower NEVER costs more than upgrading — Starter ≤ Growth ≤ Pro wherever both fit', () => {
        for (let u = 1; u <= 500; u++) {
            const q = computeAtriumQuote(u, 'annual');
            const byId = Object.fromEntries(q.tiers.map((t) => [t.tierId, t])) as Record<TierId, (typeof q.tiers)[number]>;
            const core = byId.Core, growth = byId.Growth, pro = byId.Pro;
            if (core.fits && growth.fits && core.estimatedAnnualTotal !== null && growth.estimatedAnnualTotal !== null) {
                expect(core.estimatedAnnualTotal, `Starter at ${u}u`).toBeLessThanOrEqual(growth.estimatedAnnualTotal);
            }
            if (growth.fits && pro.fits && growth.estimatedAnnualTotal !== null && pro.estimatedAnnualTotal !== null) {
                expect(growth.estimatedAnnualTotal, `Growth at ${u}u`).toBeLessThanOrEqual(pro.estimatedAnnualTotal);
            }
        }
    });

    it('per-unit cost FALLS with scale: Starter > Growth > Pro at their included allowances', () => {
        const sce = (tierId: TierId) => {
            const t = ATri[tierId];
            return (t.annualPrice as number) / 12 / (t.maxUnits as number);
        };
        expect(sce('Core')).toBeGreaterThan(sce('Growth'));
        expect(sce('Growth')).toBeGreaterThan(sce('Pro'));
    });
});

describe('the savings badge is computed, never invented (TRS-14)', () => {
    it('the badge matches the matrix arithmetic for every Atrium tier', () => {
        for (const tier of [ATri.Core, ATri.Growth, ATri.Pro]) {
            const pct = annualSavingsPct(tier);
            const full = tier.monthlyPrice! * 12;
            expect(pct).toBe(Math.round(((full - tier.annualPrice!) / full) * 100));
        }
        // ~17% for the ÷10 convention — the old hardcoded "Save 20%" was wrong.
        expect(annualSavingsPct(ATri.Core)).toBe(17);
    });
});

// ═══ 3. THE WEBSITE IS THE MATRIX ═══════════════════════════════════════

describe('the restored pricing band cannot drift from the matrix', () => {
    const pricing = read('src/sites/atrium/sections/AtriumPricing.tsx');

    it('the calculator reads the canonical engine, not its own maths', () => {
        expect(pricing).toContain('computeAtriumQuote');
        expect(pricing).toContain('ATRIUM_TIERS');
        expect(pricing).toContain("from '../../../constants/tiers'");
    });

    it('no tier price is hardcoded in the band (service bands are the only literals)', () => {
        for (const stale of ['290000', '780000', '1950000', '29000', '78000', '195000', '₦290', '₦780', '₦1.95']) {
            expect(pricing, `stale literal ${stale}`).not.toContain(stale);
        }
        // The optional-service bands ARE deliberately literal (they are
        // quoted services, not plan prices).
        expect(pricing).toContain('₦150,000');
        expect(pricing).toContain('₦450,000');
        expect(pricing).toContain('₦250,000');
        expect(pricing).toContain('₦7,500/month');
    });

    it('annual is the default cycle — the primary commercial model', () => {
        expect(pricing).toContain("// ANNUAL FIRST");
        const annualDefaults = pricing.match(/useState<AtriumBillingCycle>\('annual'\)/g) || [];
        expect(annualDefaults.length).toBe(2); // the band toggle AND the calculator
    });

    it('the landing page renders the band in order and the nav keys on it', () => {
        const index = read('src/sites/atrium/index.tsx');
        const whyPos = index.indexOf('AtriumWhyRunOn />');
        const pricingPos = index.indexOf('<AtriumPricing');
        const diasporaPos = index.indexOf('<AtriumDiaspora />');
        expect(pricingPos).toBeGreaterThan(whyPos);
        expect(diasporaPos).toBeGreaterThan(pricingPos);
        expect(index).toContain("'home', 'features', 'howItWorks', 'pricing'");

        const shell = read('src/sites/atrium/AtriumShell.tsx');
        expect(shell).toContain('data-nav-id="pricing"');
        expect(shell).toContain("scrollTo('pricing')");
    });

    it('FAQ and Final CTA derive their figures from the matrix', () => {
        const faq = read('src/sites/atrium/sections/AtriumFAQ.tsx');
        expect(faq).toContain('ATRIUM_TIERS');
        expect(faq).not.toContain('₦49,000');
        expect(faq).not.toContain('₦490,000');

        const cta = read('src/sites/atrium/sections/AtriumFinalCTA.tsx');
        expect(cta).toContain('ATRIUM_TIERS.Core.annualPriceDisplay');
        expect(cta).not.toContain('₦490,000');
    });

    it('no old figure survives anywhere in the Atrium pricing surface', () => {
        for (const file of [
            'src/constants/tiers.ts',
            'convex/planCatalog.ts',
            'convex/founderMetrics.ts',
            'src/sites/atrium/sections/AtriumFAQ.tsx',
            'src/sites/atrium/sections/AtriumFinalCTA.tsx',
            'src/sites/atrium/sections/AtriumPricing.tsx',
        ]) {
            const src = read(file);
            for (const stale of ['490000', '965000', '2100000', '₦49,000', '₦96,500', '₦210,000', '₦490,000', '₦965,000', '₦2,100,000']) {
                expect(src, `${file} still carries ${stale}`).not.toContain(stale);
            }
        }
    });
});
