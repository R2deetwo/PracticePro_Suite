/**
 * proceduralLifecycle.test.ts — the lifecycle layer (service events, response
 * clocks, close of pleadings, case-management position, FHC writ validity,
 * inconsistency detection) against the verification discipline:
 *
 *   • a deadline is computed ONLY from a verified provision or a period
 *     counsel explicitly supplied — otherwise it renders "confirm with
 *     counsel" and stays null;
 *   • clocks start from RECORDED service, never from document creation;
 *   • close of pleadings is structural arithmetic, labelled as such;
 *   • no CMC provision is verified for any court — always counsel-confirm;
 *   • the FHC writ computation follows the verbatim-quoted Order 3 Rules
 *     15 and 17 (twelve months; two six-month renewals; two-year cap);
 *   • the timeline and the party structure are cross-checked; the engine
 *     reports and never applies a legal consequence by itself.
 */
import { describe, it, expect } from 'vitest';
import {
    applyLifecycleEvent,
    responseClock,
    computeFederalHcWritValidity,
    closeOfPleadings,
    caseManagementPosition,
    detectTimelineInconsistencies,
    type TimelineRecord,
} from '../../../src/legal/procedural/lifecycle';
import { proceduralBasis, COURT_PROFILES, VERIFIED_PROVISIONS } from '../../../src/legal/procedural/jurisdiction';
import { COURT_PROVISIONS } from '../../../src/legal/procedural/courtProvisions';
import type { PartyRecord } from '../../../src/legal/procedural/parties';

const empty: TimelineRecord = { events: [] };

// ─── Response clocks ────────────────────────────────────────────────────────

describe('lifecycle — response clocks refuse to invent deadlines', () => {
    it('service without a counsel-supplied period renders "confirm with counsel", dueOn null', () => {
        const { clocks, warnings } = applyLifecycleEvent(empty, {
            type: 'service-of-process',
            partyId: 'p1',
            document: 'Writ of summons',
            date: Date.parse('2026-12-01T00:00:00Z'),
            reference: 'Affidavit of service sworn 2 December 2026',
        }, 'lagos-hc');
        const clock = clocks[0].deadline;
        expect(clock.dueOn).toBeNull();
        expect(clock.basis).toBe('counsel-confirm-required');
        expect(clock.detail).toContain('will not invent a deadline');
        // A proper reference and date produce NO warning.
        expect(warnings).toHaveLength(0);
    });

    it('a counsel-supplied period is honoured and labelled as counsel-supplied', () => {
        const clock = responseClock('federal-hc', {
            type: 'service-of-process',
            date: Date.parse('2026-12-01T00:00:00Z'),
            counselSuppliedPeriodDays: 30,
            counselNote: 'per Order 30 FHC 2019 as counsel reads it',
        });
        expect(clock.basis).toBe('counsel-supplied');
        expect(clock.dueOn).toBe('2026-12-31');
        expect(clock.detail).toContain('counsel owns this period');
    });

    it('service recorded without a reference or a date is flagged — clocks never run from creation', () => {
        const { warnings } = applyLifecycleEvent(empty, { type: 'service-of-process', partyId: 'p1' }, 'federal-hc');
        expect(warnings.some((w) => w.detail.includes('affidavit of service'))).toBe(true);
        expect(warnings.some((w) => w.detail.includes('cannot run from document creation'))).toBe(true);
    });
});

// ─── Close of pleadings + CMC ───────────────────────────────────────────────

describe('lifecycle — close of pleadings is structural, never a rule claim', () => {
    it('refuses until both claim and defence are on the record', () => {
        const onlyClaim = applyLifecycleEvent(empty, {
            type: 'pleading-filed',
            pleadingKind: 'statement-of-claim',
            date: Date.parse('2026-11-01T00:00:00Z'),
        }, 'lagos-hc').record;
        expect(closeOfPleadings(onlyClaim).dueOn).toBeNull();

        const withDefence = applyLifecycleEvent(onlyClaim, {
            type: 'pleading-filed',
            pleadingKind: 'statement-of-defence',
            date: Date.parse('2026-11-20T00:00:00Z'),
        }, 'lagos-hc').record;
        const close = closeOfPleadings(withDefence);
        expect(close.dueOn).toBe('2026-11-20');
        expect(close.basis).toBe('structural');
    });

    it('a later reply moves the close; the label stays structural', () => {
        let record = empty;
        for (const [kind, day] of [
            ['statement-of-claim', '2026-11-01'],
            ['statement-of-defence', '2026-11-20'],
            ['reply', '2026-12-04'],
        ] as const) {
            record = applyLifecycleEvent(record, {
                type: 'pleading-filed',
                pleadingKind: kind,
                date: Date.parse(`${day}T00:00:00Z`),
            }, 'federal-hc').record;
        }
        expect(closeOfPleadings(record).dueOn).toBe('2026-12-04');
    });

    it('case management is counsel-confirm for every court — no CMC provision is verified', () => {
        let record = applyLifecycleEvent(empty, {
            type: 'pleading-filed', pleadingKind: 'statement-of-claim', date: Date.parse('2026-11-01T00:00:00Z'),
        }, 'lagos-hc').record;
        record = applyLifecycleEvent(record, {
            type: 'pleading-filed', pleadingKind: 'statement-of-defence', date: Date.parse('2026-11-20T00:00:00Z'),
        }, 'lagos-hc').record;
        for (const court of ['lagos-hc', 'federal-hc', 'nicn', 'fct-hc']) {
            const cmc = caseManagementPosition(record, court);
            expect(cmc.basis).toBe('counsel-confirm-required');
            expect(cmc.dueOn).toBeNull();
            expect(cmc.detail).toContain('confirm the CMC obligation');
        }
    });
});

// ─── FHC writ validity — the verified computation ───────────────────────────

describe('lifecycle — FHC writ validity (Order 3 Rules 15 + 17, verbatim-verified)', () => {
    it('a writ is valid twelve months from issue, with two renewals remaining', () => {
        const w = computeFederalHcWritValidity({ issuedOn: '2026-01-01', renewalsUsed: 0 });
        expect(w.validUntil).toBe('2027-01-01');
        expect(w.renewalsRemaining).toBe(2);
        expect(w.absoluteCap).toBe('2028-01-01');
        expect(w.basis).toBe('verified-provision');
        expect(w.ruleText.order3rule15).toContain('valid in the first instance for twelve months');
    });

    it('two renewals bring the process to the two-year cap; a third is refused', () => {
        const w = computeFederalHcWritValidity({ issuedOn: '2026-01-01', renewalsUsed: 2 });
        // 365 + 2 × 183 = 731 days would exceed the cap — the two-year cap binds.
        expect(w.validUntil).toBe(w.absoluteCap);
        expect(w.renewalsRemaining).toBe(0);
        expect(() => computeFederalHcWritValidity({ issuedOn: '2026-01-01', renewalsUsed: 3 as any }))
            .toThrow(/at most two renewals/);
    });

    it('the verbatim rule text is carried on the computation\u2019s face', () => {
        const w = computeFederalHcWritValidity({ issuedOn: '2026-06-01', renewalsUsed: 1 });
        expect(w.ruleText.order3rule17).toContain('no originating process shall be in force for longer than a total of two years');
        expect(w.provisions).toEqual(['Order 3 Rule 15', 'Order 3 Rule 17']);
    });
});

// ─── Inconsistency detection ────────────────────────────────────────────────

describe('lifecycle — timeline × party-structure inconsistencies are detected, not resolved', () => {
    const partyRecord: PartyRecord = {
        parties: [
            { id: 'p_claim', name: 'A. Claimant', role: 'claimant', status: 'existing', capacity: 'individual' },
            { id: 'p_struck', name: 'B. Removed Ltd', role: 'defendant', status: 'struck-out', capacity: 'company' },
            { id: 'p_proposed', name: 'C. Proposed Ltd', role: 'proposed-defendant', status: 'seeking-joinder', capacity: 'company' },
        ],
        history: [],
    };

    it('service on a struck-out party is flagged', () => {
        const timeline = applyLifecycleEvent(empty, {
            type: 'service-of-process',
            partyId: 'p_struck',
            document: 'amended writ',
            date: Date.parse('2026-12-01T00:00:00Z'),
        }, 'lagos-hc').record;
        const findings = detectTimelineInconsistencies(partyRecord, timeline);
        expect(findings.some((f) => f.detail.includes('B. Removed Ltd') && f.detail.includes('struck out'))).toBe(true);
    });

    it('service on a SEEKING-JOINDER party is scoped to the pending application', () => {
        const timeline = applyLifecycleEvent(empty, {
            type: 'service-of-process',
            partyId: 'p_proposed',
            document: 'motion for joinder',
            date: Date.parse('2026-12-01T00:00:00Z'),
        }, 'lagos-hc').record;
        const findings = detectTimelineInconsistencies(partyRecord, timeline);
        expect(findings.some((f) => f.detail.includes('PENDING application'))).toBe(true);
    });

    it('service referencing a party NOT on the record is flagged', () => {
        const timeline = applyLifecycleEvent(empty, {
            type: 'service-of-process', partyId: 'p_ghost', document: 'writ',
        }, 'lagos-hc').record;
        expect(detectTimelineInconsistencies(partyRecord, timeline).some((f) => f.detail.includes('not on the party record'))).toBe(true);
    });
});

// ─── The provision registry (round 2 upgrades) ──────────────────────────────

describe('jurisdiction round 2 — editions confirmed, citations carried with provenance', () => {
    it('FHC edition is the 2019 Rules (confirmed), FCT edition is the 2025 Rules (commenced 3 March 2025)', () => {
        expect(COURT_PROFILES['federal-hc'].civilProcedureInstrument).toContain('Rules 2019');
        expect(COURT_PROFILES['federal-hc'].civilProcedureInstrument).toContain('superseded the 2009 Rules');
        expect(COURT_PROFILES['fct-hc'].civilProcedureInstrument).toContain('Rules 2025');
        expect(COURT_PROFILES['fct-hc'].civilProcedureInstrument).toContain('3 March 2025');
    });

    it('the add-a-party accompaniment rule is identified per court WITH its source', () => {
        const lagos = proceduralBasis('lagos-hc', 'addition-or-striking-out');
        expect(lagos.verified).toBe('instrument-identified');
        expect(lagos.provision).toBe('Order 15 Rule 17(1)-(2)');
        expect(lagos.source?.consultedOn).toBe('2026-12-21');
        expect(lagos.counselNote).toContain('NOT yet quoted in this repository');

        expect(proceduralBasis('federal-hc', 'addition-or-striking-out').provision).toBe('Order 9 Rule 15(1)-(2)');
        expect(proceduralBasis('nicn', 'addition-or-striking-out').provision).toBe('Order 13 Rule 15(1)-(2)');
        expect(proceduralBasis('fct-hc', 'addition-or-striking-out').provision).toBe('Order 13 Rule 19(1)-(2)');
    });

    it('jurisdictional separation holds: a Lagos citation never appears for the FHC', () => {
        const fhc = proceduralBasis('federal-hc', 'addition-or-striking-out');
        expect(fhc.provision).not.toContain('Order 15');
        expect(fhc.court).toBe('Federal High Court of Nigeria');
        expect(fhc.instrument).not.toContain('Lagos');
    });

    it('procedures NOT yet verified still surface NO number', () => {
        for (const court of ['lagos-hc', 'federal-hc', 'nicn', 'fct-hc']) {
            for (const proc of ['third-party', 'substitution', 'continuation-after-death', 'correction-of-name'] as const) {
                const basis = proceduralBasis(court, proc);
                expect(basis.verified).toBe('unverified');
                expect(basis.provision).toBeUndefined();
                expect(basis.source).toBeUndefined();
            }
        }
    });

    it('the FHC Order 3 provisions are VERIFIED with verbatim text on the entry', () => {
        const validity = COURT_PROVISIONS['federal-hc']['writ-validity'];
        expect(validity.verification).toBe('verified');
        expect(validity.verbatimText).toContain('valid in the first instance for twelve months');
        const basis = proceduralBasis('federal-hc', 'joinder'); // joinder itself remains unverified
        expect(basis.verified).toBe('unverified');
        // ...while the VERIFIED allow-list now carries the FHC Order 3 entries.
        expect(VERIFIED_PROVISIONS.length).toBeGreaterThanOrEqual(4);
        expect(VERIFIED_PROVISIONS.some((p) => p.provision === 'Order 3 Rule 15' && p.court.includes('Federal High Court'))).toBe(true);
    });
});
