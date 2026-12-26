/**
 * tenancyDeadlineEngine.test.ts — procedural deadline computation for the
 * recovery of premises, with diary/packet traceability (owner direction,
 * 2026-12-27).
 *
 * Pins the hard rules: no universal six-month / seven-day figure (periods
 * come from the encoded statute + territorial applicability + tenancy type
 * + confirmed facts, everything else refuses); every deadline carries rule,
 * territorial scope, trigger event, CONFIRMED trigger date, counting
 * method, service requirements, prerequisites and verified/provisional
 * status; nothing is computed from a document creation date; the notice to
 * quit and the owner's-intention notice are SEQUENTIAL steps whose
 * deviations are surfaced, never silently reconciled; recalculation on an
 * upstream change supersedes only PROPOSED milestones — confirmed
 * historical service records are never overwritten; every date is an
 * Africa/Lagos day key.
 */
import { describe, expect, it } from 'vitest';

import {
    addCalendarDays,
    addCalendarMonths,
    applyOverdueStatus,
    buildDeadlineDiaryEntries,
    completeDiaryEntry,
    computeRecoveryOfPossessionDeadlines,
    confirmDiaryEntry,
    recalculateOnUpstreamChange,
} from '../../src/legal/tenancyDeadlines';
import {
    activeBaselineForTenancy,
    getLegislationRecord,
    refuseUnsupportedBasis,
} from '../../src/legal/legislationStatus';

const LAGOS_OK = {
    state: 'Lagos',
    address: 'No. 20 Westsyde Drive, Ogombo, Ajah, Lagos', // no exempted-area match
};

const verifiedCounsel = { territorialExclusionConfirmed: false, noticePeriodVerified: true };

// ─── Day-key arithmetic ─────────────────────────────────────────────────────

describe('deadline arithmetic — Africa/Lagos day keys, drift-free', () => {
    it('adds calendar days (service day excluded downstream by convention)', () => {
        expect(addCalendarDays('2026-01-15', 7)).toBe('2026-01-22');
        expect(addCalendarDays('2026-12-28', 7)).toBe('2027-01-04'); // year rollover
    });

    it('adds calendar MONTHS, not a 30-day approximation, clamping short months', () => {
        expect(addCalendarMonths('2026-01-15', 6)).toBe('2026-07-15');
        expect(addCalendarMonths('2026-01-31', 1)).toBe('2026-02-28'); // clamp
        expect(addCalendarMonths('2026-01-31', 6)).toBe('2026-07-31');
        expect(addCalendarMonths('2024-02-29', 12)).toBe('2025-02-28'); // leap clamp
    });
});

// ─── The engine ─────────────────────────────────────────────────────────────

describe('deadline engine — verified computation (Lagos, encoded statute)', () => {
    const input = {
        ...LAGOS_OK,
        tenancyPeriod: 'yearly',
        counsel: verifiedCounsel,
        facts: {
            noticeToQuit: {
                servedDate: '2026-01-15',
                serviceConfirmed: true,
                serviceMethod: 'Personal service',
                statedExpiryDate: '2026-07-16',
            },
        },
    };

    it('computes the schedule with every deadline carrying rule + trigger + counting + service + prerequisites', () => {
        const result = computeRecoveryOfPossessionDeadlines(input);
        expect(result.computed).toBe(true);
        expect(result.refusalReasons).toHaveLength(0);
        const ntq = result.milestones.find((m) => m.id === 'notice_to_quit_expiry')!;
        expect(ntq.resultDate).toBe('2026-07-16'); // the notice's stated expiry, validated
        expect(ntq.countingMethod).toBe('stated_expiry_in_notice');
        expect(ntq.triggerDate).toBe('2026-01-15');
        expect(ntq.triggerEvent).toMatch(/Service of the notice to quit/);
        expect(ntq.applicableRule).toMatch(/Tenancy Law of Lagos State 2011/);
        expect(ntq.territorialScope).toMatch(/Lagos/);
        expect(ntq.serviceRequirements).toMatch(/NOT proof of service|not proof of service/i);
        expect(ntq.prerequisites.length).toBeGreaterThan(0);
        expect(ntq.verified).toBe(true);
        expect(ntq.provisionalReasons).toHaveLength(0);
    });

    it('validates the stated expiry against the statutory minimum and flags an understated notice', () => {
        const short = computeRecoveryOfPossessionDeadlines({
            ...input,
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true, statedExpiryDate: '2026-03-01' } },
        });
        const ntq = short.milestones.find((m) => m.id === 'notice_to_quit_expiry')!;
        expect(ntq.resultDate).toBe('2026-03-01');
        expect(ntq.provisionalReasons.join(' ')).toMatch(/EARLIER than the statutory minimum/);
        expect(ntq.verified).toBe(false);
    });

    it('computes the earliest compliant expiry when the notice states none (calendar months, never 182 days)', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...input,
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
        });
        const ntq = result.milestones.find((m) => m.id === 'notice_to_quit_expiry')!;
        expect(ntq.resultDate).toBe('2026-07-15'); // Jan 15 + six calendar months
        expect(ntq.countingMethod).toBe('calendar_months_matching_day');
        expect(ntq.verified).toBe(false); // no stated expiry validated yet
    });

    it('keeps a monthly tenancy on the calendar (Jan 31 + 1 month = Feb 28, not Mar 2)', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...LAGOS_OK,
            tenancyPeriod: 'monthly',
            counsel: verifiedCounsel,
            facts: { noticeToQuit: { servedDate: '2026-01-31', serviceConfirmed: true } },
        });
        const ntq = result.milestones.find((m) => m.id === 'notice_to_quit_expiry')!;
        expect(ntq.resultDate).toBe('2026-02-28');
    });

    it('anchors the trigger on the Africa/Lagos day of a stored instant (no UTC shift)', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...input,
            facts: { noticeToQuit: { servedDate: '2026-01-15T23:30:00Z', serviceConfirmed: true } },
        });
        const ntq = result.milestones.find((m) => m.id === 'notice_to_quit_expiry')!;
        expect(ntq.triggerDate).toBe('2026-01-16'); // 23:30Z is 00:30 WAT next day
        expect(ntq.resultDate).toBe('2026-07-16');
    });

    it('composes the SEQUENTIAL steps: owner\u2019s-intention notice follows the notice-to-quit expiry', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...input,
            facts: {
                noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true, statedExpiryDate: '2026-07-16' },
                ownerIntentionNotice: { servedDate: '2026-07-20', serviceConfirmed: true },
            },
        });
        const serveAfter = result.milestones.find((m) => m.id === 'owner_intention_serve_after')!;
        const ownerExpiry = result.milestones.find((m) => m.id === 'owner_intention_expiry')!;
        const court = result.milestones.find((m) => m.id === 'court_process_available')!;
        expect(serveAfter.resultDate).toBe('2026-07-16');
        expect(serveAfter.prerequisites.join(' ')).toMatch(/expired first|after the notice to quit/i);
        expect(ownerExpiry.triggerDate).toBe('2026-07-20');
        expect(ownerExpiry.resultDate).toBe('2026-07-27'); // 7 days, first day excluded
        expect(ownerExpiry.countingMethod).toBe('calendar_days_first_day_excluded');
        expect(court.resultDate).toBe('2026-07-27');
        expect(court.applicableRule).toMatch(/court order|self-help/i);
        expect(result.sequenceWarnings).toHaveLength(0);
    });

    it('surfaces a sequence CONFLICT instead of silently reconciling (no assumed universal sequence)', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...input,
            facts: {
                noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true, statedExpiryDate: '2026-07-16' },
                ownerIntentionNotice: { servedDate: '2026-07-10', serviceConfirmed: true }, // before expiry
            },
        });
        expect(result.sequenceWarnings).toHaveLength(1);
        expect(result.sequenceWarnings[0].message).toMatch(/BEFORE the notice to quit|not every tenancy/i);
    });
});

// ─── Refusals: no invented periods, no invented dates ───────────────────────

describe('deadline engine — refusals prevent unsupported deadlines', () => {
    it('refuses a non-Lagos state — never fills a period from memory', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            state: 'Ogun',
            address: 'Abeokuta',
            tenancyPeriod: 'yearly',
            counsel: verifiedCounsel,
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
        });
        expect(result.computed).toBe(false);
        expect(result.refusalReasons.join(' ')).toMatch(/verify|Recovery of Premises/i);
        expect(result.milestones.every((m) => m.resultDate === null)).toBe(true);
    });

    it('refuses an at-will tenancy — the payment interval must be established first', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...LAGOS_OK,
            tenancyPeriod: 'at-will',
            counsel: verifiedCounsel,
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
        });
        expect(result.computed).toBe(false);
        expect(result.refusalReasons.join(' ')).toMatch(/payment interval/);
    });

    it('refuses to compute when a POSSIBLE exempted-area exclusion is unconfirmed', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            state: 'Lagos',
            address: 'Flat 2, Kingsway Road, Ikoyi, Lagos',
            tenancyPeriod: 'yearly',
            counsel: { territorialExclusionConfirmed: false, noticePeriodVerified: true },
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
        });
        expect(result.computed).toBe(false);
        expect(result.territorial.applicability).toBe('possible_exclusion');
        expect(result.refusalReasons.join(' ')).toMatch(/territorial applicability/i);
        expect(result.counselConfirmationsRequired.some((c) => c.match(/Gazette/))).toBe(true);
    });

    it('also refuses under a CONFIRMED exclusion — the 2011 schedule cannot run a different regime', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            state: 'Lagos',
            address: 'Flat 2, Kingsway Road, Ikoyi, Lagos',
            tenancyPeriod: 'yearly',
            counsel: { territorialExclusionConfirmed: true, noticePeriodVerified: true },
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
        });
        expect(result.computed).toBe(false);
        expect(result.territorial.applicability).toBe('confirmed_exclusion');
        expect(result.refusalReasons.join(' ')).toMatch(/not settled|regime/i);
    });

    it('BLOCKS the notice-to-quit expiry on a missing service date — never computes from document creation', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...LAGOS_OK,
            tenancyPeriod: 'yearly',
            counsel: verifiedCounsel,
            facts: {}, // no service facts at all — nothing the engine could misuse
        });
        expect(result.computed).toBe(true); // the schedule frame computes; the DATE does not
        const ntq = result.milestones.find((m) => m.id === 'notice_to_quit_expiry')!;
        expect(ntq.resultDate).toBeNull();
        expect(ntq.triggerDate).toBeNull();
        expect(ntq.blockedReason).toMatch(/No confirmed service date/);
        expect(ntq.blockedReason).toMatch(/document creation date/);
        expect(result.counselConfirmationsRequired.join(' ')).toMatch(/ACTUAL service date/);
    });

    it('BLOCKS when service is recorded but not CONFIRMED by counsel', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...LAGOS_OK,
            tenancyPeriod: 'yearly',
            counsel: verifiedCounsel,
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: false } },
        });
        const ntq = result.milestones.find((m) => m.id === 'notice_to_quit_expiry')!;
        expect(ntq.resultDate).toBeNull();
        expect(ntq.triggerDate).toBeNull();
    });

    it('BLOCKS the downstream steps until the upstream step exists (sequential honesty)', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...LAGOS_OK,
            tenancyPeriod: 'yearly',
            counsel: verifiedCounsel,
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
        });
        const ownerExpiry = result.milestones.find((m) => m.id === 'owner_intention_expiry')!;
        const court = result.milestones.find((m) => m.id === 'court_process_available')!;
        expect(ownerExpiry.resultDate).toBeNull();
        expect(ownerExpiry.blockedReason).toMatch(/No confirmed service date/);
        expect(court.resultDate).toBeNull();
        expect(court.blockedReason).toBeTruthy();
    });

    it('never cites the proposed bill as the basis of any milestone', () => {
        const result = computeRecoveryOfPossessionDeadlines({
            ...LAGOS_OK,
            tenancyPeriod: 'yearly',
            counsel: verifiedCounsel,
            facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
        });
        const text = result.milestones.map((m) => m.applicableRule).join(' ');
        expect(text).not.toMatch(/Bill/i);
        expect(text).toMatch(/Tenancy Law of Lagos State 2011/);
        // And the engine-level guard refuses a bill basis outright.
        const bill = getLegislationRecord('lagos_tenancy_recovery_premises_bill_2025')!;
        expect(refuseUnsupportedBasis([bill])!).toMatch(/Proposed bill/);
    });
});

// ─── Diary integration ──────────────────────────────────────────────────────

describe('deadline diary — traceable, confirmable, never invented', () => {
    const fullHappy = computeRecoveryOfPossessionDeadlines({
        ...LAGOS_OK,
        tenancyPeriod: 'yearly',
        counsel: verifiedCounsel,
        facts: {
            noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true, statedExpiryDate: '2026-07-16' },
        },
    });

    it('builds entries carrying packet, document, matter, trigger, rule and dependencies', () => {
        const entries = buildDeadlineDiaryEntries(fullHappy, {
            matterId: 'm-1',
            packetId: 'pkt-abc',
            documentId: 'doc-9',
            documentName: 'Notice to Quit',
            now: '2026-01-20T10:00:00Z',
        });
        // Only milestones with a computable date produce entries — the
        // unserved owner's-intention steps produce NO fabricated dates.
        expect(entries.map((e) => e.step)).toEqual(['notice_to_quit_expiry', 'owner_intention_serve_after']);
        const ntq = entries[0];
        expect(ntq.matterId).toBe('m-1');
        expect(ntq.packetId).toBe('pkt-abc');
        expect(ntq.documentId).toBe('doc-9');
        expect(ntq.status).toBe('proposed');
        expect(ntq.proposedDate).toBe('2026-07-16');
        expect(ntq.confirmedDate).toBeNull();
        expect(ntq.triggerEvent).toMatch(/Service of the notice to quit/);
        expect(ntq.triggerDate).toBe('2026-01-15');
        expect(ntq.legalBasis).toMatch(/Tenancy Law of Lagos State 2011/);
        expect(ntq.dependencies).toEqual([]);
        expect(entries[1].dependencies).toContain('notice_to_quit_expiry');
    });

    it('marks a proposed entry OVERDUE once its date passes without confirmation', () => {
        const entries = buildDeadlineDiaryEntries(fullHappy, { now: '2026-01-20T10:00:00Z' });
        const marked = applyOverdueStatus(entries, '2026-08-01');
        expect(marked.every((e) => e.status === 'overdue')).toBe(true);
        // A confirmed entry is never demoted by the overdue scan.
        const confirmed = confirmDiaryEntry(entries[0], '2026-07-16', { actor: 'Counsel A', at: '2026-02-01T09:00:00Z' });
        const after = applyOverdueStatus([confirmed], '2026-08-01');
        expect(after[0].status).toBe('confirmed');
    });

    it('confirms and completes entries with the actor recorded in history', () => {
        const entries = buildDeadlineDiaryEntries(fullHappy, { now: '2026-01-20T10:00:00Z' });
        const confirmed = confirmDiaryEntry(entries[0], null, { actor: 'Counsel A', at: '2026-02-01T09:00:00Z' });
        expect(confirmed.status).toBe('confirmed');
        expect(confirmed.confirmedDate).toBe('2026-07-16');
        expect(confirmed.history[confirmed.history.length - 1].actor).toBe('Counsel A');
        const completed = completeDiaryEntry(confirmed, { actor: 'Counsel A', at: '2026-07-18T09:00:00Z' }, 'tenant yielded possession');
        expect(completed.status).toBe('completed');
        expect(completed.history[completed.history.length - 1].note).toMatch(/tenant yielded/);
    });
});

// ─── Recalculation + historical preservation ────────────────────────────────

describe('recalculation on upstream change — proposed recalculated, history preserved', () => {
    const baseInput = {
        ...LAGOS_OK,
        tenancyPeriod: 'yearly' as const,
        counsel: verifiedCounsel,
        facts: { noticeToQuit: { servedDate: '2026-01-15', serviceConfirmed: true } },
    };

    const makePrevious = () => {
        const computed = computeRecoveryOfPossessionDeadlines(baseInput);
        return buildDeadlineDiaryEntries(computed, {
            packetId: 'pkt-abc',
            documentId: 'doc-9',
            matterId: 'm-1',
            now: '2026-01-20T10:00:00Z',
        });
    };

    it('supersedes PROPOSED entries and recomputes downstream dates when the service date changes', () => {
        const previous = makePrevious();
        expect(previous[0].proposedDate).toBe('2026-07-15');
        const { entries, notifications, computed } = recalculateOnUpstreamChange(
            previous,
            { kind: 'service_date_changed', step: 'notice_to_quit', newServedDate: '2026-02-01' },
            baseInput,
            { now: '2026-01-25T10:00:00Z' }
        );
        expect(computed.computed).toBe(true);
        const oldEntry = entries.find((e) => e.id === previous[0].id)!;
        expect(oldEntry.status).toBe('superseded');
        expect(oldEntry.previousCalculation).toEqual({ proposedDate: '2026-07-15' });
        expect(oldEntry.history[oldEntry.history.length - 1].action).toBe('superseded');
        const fresh = entries.find((e) => e.step === 'notice_to_quit_expiry' && e.status === 'proposed')!;
        expect(fresh.id).not.toBe(previous[0].id);
        expect(fresh.proposedDate).toBe('2026-08-01'); // Feb 1 + six calendar months
        expect(notifications.some((n) => n.type === 'recalculated')).toBe(true);
    });

    it('never overwrites CONFIRMED historical events — counsel is notified instead', () => {
        const previous = makePrevious();
        const confirmedEntry = confirmDiaryEntry(previous[0], '2026-07-15', { actor: 'Counsel A', at: '2026-02-01T09:00:00Z' });
        const { entries, notifications } = recalculateOnUpstreamChange(
            [confirmedEntry, previous[1]],
            { kind: 'service_date_changed', step: 'notice_to_quit', newServedDate: '2026-02-01' },
            baseInput,
            { now: '2026-01-25T10:00:00Z' }
        );
        const untouched = entries.find((e) => e.id === confirmedEntry.id)!;
        expect(untouched.status).toBe('confirmed');
        expect(untouched.confirmedDate).toBe('2026-07-15'); // the actual service record survives
        expect(untouched.previousCalculation).toBeUndefined();
        const preserved = notifications.find((n) => n.type === 'preserved_confirmed');
        expect(preserved).toBeTruthy();
        expect(preserved!.message).toMatch(/never overwritten/i);
        // The downstream PROPOSED entry was still recalculated.
        const downstream = entries.find((e) => e.id === previous[1].id)!;
        expect(downstream.status).toBe('superseded');
    });

    it('keeps COMPLETED and CANCELLED entries intact through recalculation', () => {
        const previous = makePrevious();
        const completed = completeDiaryEntry(confirmDiaryEntry(previous[0], '2026-07-15', { actor: 'Counsel A' }), { actor: 'Counsel A' });
        const cancelled = { ...previous[1], status: 'cancelled' as const };
        const { entries } = recalculateOnUpstreamChange(
            [completed, cancelled],
            { kind: 'tenancy_period_changed', tenancyPeriod: 'monthly' },
            baseInput,
            { now: '2026-01-25T10:00:00Z' }
        );
        expect(entries.find((e) => e.id === completed.id)!.status).toBe('completed');
        expect(entries.find((e) => e.id === cancelled.id)!.status).toBe('cancelled');
    });

    it('blocks downstream entries with a reason when the change makes them incomputable', () => {
        const previous = makePrevious();
        // Move the tenancy to a state whose statute is not encoded.
        const ogunInput = { ...baseInput, state: 'Ogun', address: 'Abeokuta' };
        const { entries, notifications } = recalculateOnUpstreamChange(
            previous,
            { kind: 'tenancy_period_changed', tenancyPeriod: 'yearly' },
            ogunInput,
            { now: '2026-01-25T10:00:00Z' }
        );
        expect(entries.find((e) => e.id === previous[0].id)!.status).toBe('superseded');
        expect(notifications.filter((n) => n.type === 'blocked').length).toBeGreaterThan(0);
        expect(notifications.some((n) => n.message.match(/verif/i))).toBe(true);
    });

    it('reports no_change when the recomputation produces the same dates', () => {
        const previous = makePrevious();
        const { notifications } = recalculateOnUpstreamChange(
            previous,
            { kind: 'service_details_changed', step: 'notice_to_quit', serviceMethod: 'Registered mail' },
            baseInput,
            { now: '2026-01-25T10:00:00Z' }
        );
        expect(notifications.some((n) => n.type === 'no_change')).toBe(true);
    });
});
