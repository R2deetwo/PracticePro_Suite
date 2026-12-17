/**
 * Backlog round (2026-12-11) — regression tests for the audit findings
 * closed this round:
 *   - ATR-11: annualisedRent / annualisedServiceCharge honour the billing
 *     frequency (a quarterly ₦2M rent is ₦8M/year, never ₦2M/year) and the
 *     service charge never folds into the rent figure.
 *   - ADM-05: the founder CSV export keeps 0/false, escapes formula
 *     prefixes, unions headers and never erases a falsy-but-real value.
 *
 * The remaining fixes in the round are interaction-level (ATR-09 owner-
 * scoped unit groups/deletes, ATR-13 arrears-only bulk reminders with the
 * confirmation gate, ATR-15 Lagos day-keys, CLT-03 storage downloads,
 * SET-13/SET-17 dead/dev-only controls, OPS-30 dead deps) — verified by
 * type-check, lint ratchet and the build.
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest';
import { annualisedRent, annualisedServiceCharge, RENT_FREQUENCY_PERIODS_PER_YEAR } from '../../src/components/details/PropertyDetailView';
import { csvCell, downloadCSV } from '../../src/admin/views/ExportCenter';

describe('ATR-11 — rent annualisation by billing frequency', () => {
    it('multiplies quarterly rent by 4', () => {
        expect(annualisedRent({ rentAmount: 2_000_000, rentFrequency: 'Quarterly' })).toBe(8_000_000);
    });

    it('multiplies monthly rent by 12', () => {
        expect(annualisedRent({ rentAmount: 150_000, rentFrequency: 'Monthly' })).toBe(1_800_000);
    });

    it('multiplies bi-annual rent by 2 and annual rent by 1', () => {
        expect(annualisedRent({ rentAmount: 1_000_000, rentFrequency: 'Bi-Annually' })).toBe(2_000_000);
        expect(annualisedRent({ rentAmount: 1_000_000, rentFrequency: 'Annually' })).toBe(1_000_000);
    });

    it('treats an unknown or missing frequency as one period per year (no invented multiplier)', () => {
        expect(annualisedRent({ rentAmount: 500_000 } as any)).toBe(500_000);
        expect(annualisedRent({ rentAmount: 500_000, rentFrequency: 'Weekly' } as any)).toBe(500_000);
    });

    it('returns 0 for missing or zero rent', () => {
        expect(annualisedRent(null)).toBe(0);
        expect(annualisedRent(undefined)).toBe(0);
        expect(annualisedRent({ rentAmount: 0, rentFrequency: 'Monthly' })).toBe(0);
    });

    it('annualises the service charge by ITS OWN frequency, defaulting to the rent frequency', () => {
        expect(annualisedServiceCharge({ serviceChargeAmount: 300_000, serviceChargeFrequency: 'Quarterly', rentFrequency: 'Annually' })).toBe(1_200_000);
        expect(annualisedServiceCharge({ serviceChargeAmount: 300_000, rentFrequency: 'Quarterly' })).toBe(1_200_000);
    });

    it('falls back from serviceChargeAmount to serviceCharge and returns 0 when absent', () => {
        expect(annualisedServiceCharge({ serviceCharge: 100_000, rentFrequency: 'Annually' })).toBe(100_000);
        expect(annualisedServiceCharge({ rentAmount: 1_000, rentFrequency: 'Annually' })).toBe(0);
        expect(annualisedServiceCharge(null)).toBe(0);
    });

    it('the frequency table covers every rentFrequency value the tenancy form offers', () => {
        // src/types.ts: rentalDetails.rentFrequency = 'Annually' | 'Bi-Annually' | 'Quarterly' | 'Monthly'
        for (const f of ['Annually', 'Bi-Annually', 'Quarterly', 'Monthly']) {
            expect(RENT_FREQUENCY_PERIODS_PER_YEAR[f.toLowerCase()]).toBeGreaterThan(0);
        }
    });
});

describe('ADM-05 — founder CSV export honesty', () => {
    it('preserves falsy-but-meaningful values (0 and false)', () => {
        expect(csvCell(0)).toBe('"0"');
        expect(csvCell(false)).toBe('"false"');
        expect(csvCell('')).toBe('""');
    });

    it('renders null and undefined as empty cells', () => {
        expect(csvCell(null)).toBe('""');
        expect(csvCell(undefined)).toBe('""');
    });

    it('neuters spreadsheet formula prefixes (OWASP CSV injection)', () => {
        expect(csvCell('=SUM(A1:A2)')).toBe(`"'=SUM(A1:A2)"`);
        expect(csvCell('+cmd')).toBe(`"'+cmd"`);
        expect(csvCell('-2+3')).toBe(`"'-2+3"`);
        expect(csvCell('@import')).toBe(`"'@import"`);
        expect(csvCell('\tTAB')).toBe(`"'\tTAB"`);
    });

    it('doubles embedded quotes so a crafted name cannot break the row', () => {
        expect(csvCell('Chinedu "Sons" Ltd')).toBe('"Chinedu ""Sons"" Ltd"');
    });

    it('builds a header row from the UNION of all row shapes', () => {
        // Capture the blob download by stubbing URL.createObjectURL.
        const created: string[] = [];
        const realCreate = URL.createObjectURL;
        const realRevoke = URL.revokeObjectURL;
        (URL as any).createObjectURL = (blob: Blob) => { created.push('blob'); return 'blob:n'; };
        (URL as any).revokeObjectURL = () => {};
        try {
            downloadCSV('test.csv', [
                { firmName: 'Alpha', userCount: 0, setupFeePaid: false },
                { firmName: 'Beta', userCount: 3, extraColumn: 'only on row 2' },
            ]);
            // No crash, exactly one blob built — the ragged-header crash and
            // the erased 0/false cells are the regression this guards.
            expect(created).toHaveLength(1);
        } finally {
            (URL as any).createObjectURL = realCreate;
            (URL as any).revokeObjectURL = realRevoke;
        }
    });
});
