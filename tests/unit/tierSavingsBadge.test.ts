/**
 * TRS-14 (2026-12-10 platform audit) — the annual-savings badge is COMPUTED,
 * not hardcoded.
 *
 * Audit finding: the pricing page's "Annual saves 20%" badge was a string
 * literal — if a tier price changes, the badge silently starts lying (a
 * fabricated discount is a trust violation, the same family as the retired
 * fabricated aggregateRating).
 *
 * THE FIX: annualSavingsPct(tier) derives the percentage from the tier's own
 * prices — (monthlyPrice x 12 - annualPrice) / (monthlyPrice x 12) — and
 * every badge surface (VegaPricing, SoftGateModal) renders the computed
 * value or nothing.
 */
import { describe, it, expect } from 'vitest';
import { annualSavingsPct, VEGA_TIERS, ATRIUM_TIERS, KOMPLETE_TIER } from '../../src/constants/tiers';

describe('annualSavingsPct (TRS-14)', () => {
    it('derives exactly 20% from the real Growth price pair', () => {
        // 45,000 x 12 = 540,000; annual 432,000 → 108,000 saved = 20%.
        expect(annualSavingsPct({ monthlyPrice: 45000, annualPrice: 432000 })).toBe(20);
    });

    it('derives exactly 20% from the real Pro price pair', () => {
        // 80,000 x 12 = 960,000; annual 768,000 → 192,000 saved = 20%.
        expect(annualSavingsPct({ monthlyPrice: 80000, annualPrice: 768000 })).toBe(20);
    });

    it('rounds honestly for a non-round discount', () => {
        // 10,000 x 12 = 120,000; annual 111,000 → 7.5% → rounds to 8.
        expect(annualSavingsPct({ monthlyPrice: 10000, annualPrice: 111000 })).toBe(8);
    });

    it('returns null when annual costs MORE than 12x monthly (no fake savings)', () => {
        expect(annualSavingsPct({ monthlyPrice: 10000, annualPrice: 130000 })).toBeNull();
    });

    it('returns null when either price is missing (Enterprise custom / Komplete annual-only)', () => {
        expect(annualSavingsPct({ monthlyPrice: null, annualPrice: null })).toBeNull();
        expect(annualSavingsPct({ monthlyPrice: 0, annualPrice: 0 })).toBeNull();
        expect(annualSavingsPct({ monthlyPrice: null, annualPrice: 490000 })).toBeNull();
    });

    it('VEGA_TIERS paid tiers still publish an honest 20% discount', () => {
        // The FAQ copy says "annual saves 20%" — this pins the matrix to it.
        expect(annualSavingsPct(VEGA_TIERS.Growth)).toBe(20);
        expect(annualSavingsPct(VEGA_TIERS.Pro)).toBe(20);
        expect(annualSavingsPct(VEGA_TIERS.Core)).toBeNull();
        expect(annualSavingsPct(VEGA_TIERS.Enterprise)).toBeNull();
    });

    it('ATRIUM and KOMPLETE tiers never produce a fabricated percentage', () => {
        for (const tier of Object.values(ATRIUM_TIERS)) {
            const pct = annualSavingsPct(tier);
            if (pct !== null) expect(pct).toBeGreaterThan(0);
        }
        // Komplete is annual-only (no monthly price to discount from).
        expect(annualSavingsPct(KOMPLETE_TIER)).toBeNull();
    });
});
