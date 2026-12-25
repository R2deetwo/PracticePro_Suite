/**
 * propertyFormIa.test.ts — Phase 4 (property form information architecture
 * + editing safeguards) of the Atrium/Komplete Properties & Units plan
 * (docs/audits/ATRIUM_KOMPLETE_Properties_Units_Discovery_and_Implementation_Plan.md,
 * "Phase 4", chunks 4a-4e):
 *
 *   4a six-job section sequence + property-level vs per-unit scope chips
 *   4b conditional fields (Minimum Vend off-state; Management-Only rent hiding)
 *   4c recurring vs one-off & refundable grouping
 *   4d scope-and-effect preview for the Unit 1 auto-copy ripple
 *   4e explicit "defaults for future units" vs "existing units follow" scopes
 *
 * Testing style: source-contract tests for the JSX truths (the
 * atriumBriefPartA / R16 pattern) + pure behavioural tests for the extracted
 * ripple brain (wouldRippleToSibling / computeRipplePreview).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { wouldRippleToSibling, computeRipplePreview, RIPPLE_GENERAL_FIELDS, RIPPLE_FIELD_FAMILIES, type UnitRentalInput } from '../../src/utils/propertyPayload';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

const form = read('src/components/forms/PropertyForm.tsx');
const payload = read('src/utils/propertyPayload.ts');

function unitRow(overrides: Partial<UnitRentalInput> = {}): UnitRentalInput {
    return {
        id: `u-${Math.random().toString(36).slice(2, 7)}`,
        unitName: 'Unit X',
        rentAmount: 0,
        rentFrequency: 'Monthly',
        leaseStart: '',
        leaseEnd: '',
        tenantName: '',
        tenantPhone: '',
        nextRentReview: '',
        isPeriodicReviewEnabled: false,
        status: 'Vacant',
        ...overrides,
    } as UnitRentalInput;
}

describe('Phase 4a — the six-job section sequence', () => {
    it('sections render in the six-job order: identify > charge > lease > automate > document > context', () => {
        const marks = [
            form.indexOf('id="primary"'),
            form.indexOf('id="fees"'),
            form.indexOf('id="rental"'),
            form.indexOf('id="automation"'),
            form.indexOf('id="media"'),
            form.indexOf('{isDisputed && ('),
            form.indexOf('{isSale && ('),
        ];
        expect(marks.every(m => m >= 0)).toBe(true);
        expect([...marks].every((m, i) => i === 0 || m > marks[i - 1])).toBe(true);
    });

    it('the fees section is named for its job: "Service Charges & Fees" (the Phase 5 plan name)', () => {
        expect(form).toContain('title="Service Charges & Fees"');
        expect(form).not.toContain('title="Minimum Vend / Estate Fees"');
    });

    it('every accordion section declares its scope (level prop) — property vs unit labels', () => {
        // 5 AccordionSection invocations carry level=; rental is the only per-unit one
        const levels = form.split('level="property"').length - 1;
        expect(levels).toBe(4); // primary, fees, automation, media
        expect(form).toContain('level="unit"');
        // the chip renders in the module-level header component
        expect(form).toContain("level === 'unit' ? 'Per unit' : 'Property-level'");
    });

    it('AccordionSection stays a module-level memo (focus-preservation contract intact)', () => {
        const sliceStart = form.indexOf('const AccordionSectionInner');
        const sliceEnd = form.indexOf('const AccordionSection = React.memo');
        expect(sliceStart).toBeGreaterThan(-1);
        expect(sliceEnd).toBeGreaterThan(sliceStart);
        const slice = form.slice(sliceStart, sliceEnd);
        // the scope prop is declared on AccordionSectionProps (just above the memo component)
        const propsSlice = form.slice(form.indexOf('interface AccordionSectionProps'), sliceStart);
        expect(propsSlice).toContain("level?: 'property' | 'unit'");
        // the chip renders inside the memo component itself
        expect(slice).toContain("'Per unit' : 'Property-level'");
        expect(slice).not.toContain('scrollIntoView');
        expect(slice).not.toMatch(/\bmax-h-/);
    });

    it('dispute/sale blocks moved to the end carry the same scope chip', () => {
        const contextStart = form.indexOf('6 · CONTEXT');
        expect(contextStart).toBeGreaterThan(form.indexOf('id="media"'));
        const chipCount = form.split('>Property-level</span>').length - 1;
        expect(chipCount).toBeGreaterThanOrEqual(2); // dispute + sale headers
    });
});

describe('Phase 4b — conditional fields surface only when their switch is on', () => {
    it('Minimum Vend: an OFF state is explained, not silent', () => {
        expect(form).toContain('!minimumVendEnabled && (');
        expect(form).toContain('Minimum Vend is off');
    });

    it('Minimum Vend: amount/label fields stay conditional on the toggle', () => {
        expect(form).toContain('{minimumVendEnabled && (');
    });

    it('Management Only hides the rent inputs (info box replaces them)', () => {
        expect(form).toContain("rentCollectionMode === 'Management Only (No Rent)' ?");
        expect(form).toContain('Management Only — No Rent Collection');
        expect(form).toContain('Rent fields are hidden because this property is set to Management Only mode');
    });

    it("'% of rent' hints also require rentCollecting (no % of a rent the firm never collects)", () => {
        expect(form).toContain('!unitsData[activeUnitIndex].isLegalNA && rentCollecting &&');
        expect(form).toContain('!unitsData[activeUnitIndex].isAgencyNA && rentCollecting &&');
    });

    it('the MV ledger-settle button stays gated on the toggle + a positive amount', () => {
        expect(form).toContain('minimumVendEnabled && Number(minimumVendAmount) > 0');
    });
});

describe('Phase 4c — recurring vs one-off & refundable grouping', () => {
    it('one group card wraps professional fees + caution deposit, badged "One-off & refundable"', () => {
        expect(form).toContain('Move-in &amp; One-off Fees');
        expect(form).toContain('>One-off &amp; refundable</span>');
    });

    it('the service charge card keeps the Recurring badge as the ONLY recurring charge', () => {
        expect(form).toContain('>Recurring</span>');
    });

    it('inner identities survive: professional fees (sky/one-time) and caution deposit (emerald/refundable)', () => {
        expect(form).toContain('>Professional Fees</p>');
        expect(form).toContain('>One-time</span>');
        expect(form).toContain('>Refundable</span>');
        expect(form).toContain('rounded-xl border border-sky-200/80 dark:border-sky-900/40 bg-sky-50/40 dark:bg-sky-950/10');
        expect(form).toContain('rounded-xl border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/10');
    });

    it('field labels are unchanged (Legal Fee / Agency Fee / Caution Deposit with N/A toggles)', () => {
        expect(form).toContain('Legal Fee (<NairaSymbol />)');
        expect(form).toContain('Agency Fee (<NairaSymbol />)');
        expect(form).toContain('Caution Deposit (<NairaSymbol />)');
    });
});

describe('Phase 4d — the ripple brain + scope-and-effect preview', () => {
    it('PropertyForm consults the extracted predicate (one source of truth, no inline copy)', () => {
        expect(form).toContain('RIPPLE_GENERAL_FIELDS');
        expect(form).toContain('wouldRippleToSibling(targetValue, oldValue)');
        // the old inline condition is gone from the form
        expect(form).not.toContain("targetValue === (false as any)");
        // the field list lives in the payload util, verbatim
        expect(payload).toContain("'serviceChargeFrequency', 'serviceChargeMonthsInAdvance',");
    });

    it('wouldRippleToSibling — exact semantics: same value, empty, seed defaults, false, 0', () => {
        expect(wouldRippleToSibling(50000, 50000)).toBe(true);   // still holds the old value
        expect(wouldRippleToSibling('', 50000)).toBe(true);      // empty
        expect(wouldRippleToSibling(undefined, 50000)).toBe(true);
        expect(wouldRippleToSibling(0, 50000)).toBe(true);       // numeric default
        expect(wouldRippleToSibling(false, true)).toBe(true);    // boolean default
        expect(wouldRippleToSibling('Annually', 'Quarterly')).toBe(true); // seed default (E3)
        expect(wouldRippleToSibling('Monthly', 'Annually')).toBe(true);   // seed default (E3)
        expect(wouldRippleToSibling(70000, 50000)).toBe(false);  // explicit override sticks
        expect(wouldRippleToSibling('Quarterly', 'Annually')).toBe(false);
        expect(wouldRippleToSibling(true, false)).toBe(false);
    });

    it('computeRipplePreview — lists each sibling + human-readable families, skips fully-overridden units', () => {
        const units = [
            unitRow({ unitName: 'A1', rentAmount: 500000, cautionDeposit: 200000 }),
            // follows on rent (same value) but keeps its own caution deposit
            unitRow({ unitName: 'A2', rentAmount: 500000, cautionDeposit: 350000 }),
            // fully overridden on EVERY ripple field (non-default AND different
            // from A1) — nothing follows
            unitRow({
                unitName: 'A3', rentAmount: 999, rentFrequency: 'Quarterly',
                leaseStart: '2026-01-01', leaseEnd: '2026-12-31', nextRentReview: '2027-01-01',
                isPeriodicReviewEnabled: true, legalFeePercentage: 10, agencyFeePercentage: 12,
                legalFee: 50000, agencyFee: 45000, serviceCharge: 100, serviceChargeAmount: 1200,
                serviceChargeStatus: 'PAID_FULLY', outstandingServiceChargeBalance: 300,
                serviceChargeFrequency: 'Quarterly', serviceChargeMonthsInAdvance: 2,
                isLegalNA: true, isAgencyNA: true, isCautionNA: true, cautionDeposit: 111,
                unitDescription: ' bespoke ',
            }),
        ];
        const rows = computeRipplePreview(units);
        expect(rows.map(r => r.unitName)).toEqual(['A2']);
        expect(rows[0].families).toContain('rent');
        expect(rows[0].fields).toContain('rentAmount');
        expect(rows[0].fields).not.toContain('cautionDeposit');
    });

    it('a seeded (default) sibling follows every ripple field', () => {
        const units = [
            unitRow({ unitName: 'A1', rentAmount: 300000, rentFrequency: 'Annually' }),
            unitRow({ unitName: 'A2' }), // all defaults
        ];
        const rows = computeRipplePreview(units);
        expect(rows).toHaveLength(1);
        expect(rows[0].fields.length).toBe(RIPPLE_GENERAL_FIELDS.length);
    });

    it('single-unit forms have no preview; every ripple field maps to a family label', () => {
        expect(computeRipplePreview([unitRow()])).toEqual([]);
        expect(computeRipplePreview([])).toEqual([]);
        for (const f of RIPPLE_GENERAL_FIELDS) {
            expect(RIPPLE_FIELD_FAMILIES[f].length).toBeGreaterThan(0);
        }
    });

    it('the preview renders in the form with its three-line contract', () => {
        expect(form).toContain('Auto-copy preview — editing Unit 1 now also updates');
        expect(form).toContain("ripplePreview.map(r => `${r.unitName}: ${r.families.join(', ')}`).join(' · ')");
        expect(form).toContain('Turn auto-copy off to stop the ripple');
        // computed with the same gate the editor applies
        expect(form).toContain('autoSyncUnits && activeUnitIndex === 0 ? computeRipplePreview(unitsData) : []');
    });
});

describe('Phase 4e — the two scopes of auto-copy are explicit', () => {
    it('new-units seeding vs existing-units ripple, stated separately', () => {
        expect(form).toContain('<span className="font-bold text-slate-500 dark:text-zinc-400">New units</span>');
        expect(form).toContain("<span className=\"font-bold text-slate-500 dark:text-zinc-400\">Existing units</span>");
        expect(form).toContain('always start from Unit 1\'s details — automatic, regardless of this switch');
        expect(form).toContain('follow Unit 1 edits only while this is ON');
    });

    it('the toggle label is unchanged (behaviour contract untouched)', () => {
        expect(form).toContain('Copy Unit 1 fields to other units automatically');
    });
});

describe('Phase 4 — preserved contracts (untouched by the IA round)', () => {
    it('error routing keys survive: submit auto-opens rental/primary/fees by the same ids', () => {
        expect(form).toContain("rental: true, primary: false, fees: false");
    });

    it('the seven tenancy-locked controls are intact (UX-36 write path)', () => {
        expect(form.split('disabled={tenancyLocked}').length - 1).toBe(7);
    });

    it('mobile accordion fixes survive: interaction guard, sticky footer, Enter guard', () => {
        expect(form).toContain('if (userInteractedRef.current) return;');
        expect(form).toContain('sticky -bottom-4 sm:-bottom-5 -mx-3 sm:-mx-6 px-3 sm:px-6');
    });

    it('no gray-* tokens and no animate-pulse added by the IA round', () => {
        expect(form).not.toMatch(/\bgray-\d{2,3}\b/);
        expect(form).not.toContain('animate-pulse');
    });
});
