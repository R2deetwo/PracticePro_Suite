/**
 * packetSchedule.test.ts — SEQUENTIAL LEGAL WORKFLOWS, DATE MODES, DIARY
 * (legal-workflow round 2026-12-26).
 *
 * Pins the engine's legal guarantees:
 *  - service-based deadlines are NEVER calculated from a creation date
 *  - counting methods (calendar/business/clear days/months) with the
 *    Interpretation Act first-day-excluded rule
 *  - three date modes (shared / individual / proposed) never touch history
 *  - workflow statuses advance ONLY on confirmed events
 *  - recalculation recomputes downstream PROPOSED dates, preserves confirmed
 *    history, supersedes stale proposals and notifies counsel
 *  - diary payloads are traceable (matter → packet → doc → event → basis →
 *    trigger → dependencies → confirmation) and Lagos day-key safe
 *  - Africa/Lagos day keys never shift under UTC composition
 */
import { describe, it, expect } from 'vitest';
import {
    applyCounting, computeProposed, applyDateMode, confirmMilestone, completeMilestone,
    recalculateSchedule, deriveWorkflowStatus, effectiveStatus, toDiaryEventPayload,
    type PacketSchedule, type PacketMilestone,
} from '../../src/legal/packetSchedule';
import { composeLagosEventDate, lagosDayKeyOf } from '../../src/utils/lagosDate';

const RULE_DAYS = {
    citation: 'Order 6 Rule 1 (illustrative rule text — not a universal notice period)',
    source: 'test rule pack v1',
    windowDays: 14,
    counting: 'days' as const,
    territorialScope: 'lagos-hc',
    verification: 'verified_provision' as const,
};

describe('computeProposed — the trigger discipline', () => {
    it('never calculates a service-based deadline from a creation date — no confirmed trigger means NO date', () => {
        const result = computeProposed({
            id: 'd1:notice_expiry', docKey: 'd1', kind: 'notice_expiry',
            title: 'Notice period expiry',
            trigger: { description: 'service of the claim form', confirmedDate: '' }, // ← the creation date is deliberately NOT passed
            rule: RULE_DAYS,
        });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.reason).toBe('requires_trigger');
            expect(result.milestone.proposedDate).toBeUndefined();
            expect(result.note).toMatch(/never computed from the document's creation date/i);
        }
    });

    it('computes a proposed date from a CONFIRMED trigger with the first day excluded (Interpretation Act)', () => {
        const result = computeProposed({
            id: 'd1:notice_expiry', docKey: 'd1', kind: 'notice_expiry',
            title: 'Notice period expiry',
            trigger: { description: 'service of the claim form', confirmedDate: '2026-01-05' }, // Monday
            rule: RULE_DAYS,
        });
        expect(result.ok).toBe(true);
        if (result.ok) {
            // 14 days from Mon 5 Jan 2026, first day excluded → Mon 19 Jan 2026.
            expect(result.milestone.proposedDate).toBe('2026-01-19');
            expect(result.milestone.basis?.calculation?.countedFrom).toBe('2026-01-05');
            expect(result.milestone.basis?.confirmedTriggerDate).toBe('2026-01-05');
        }
    });

    it('a rule below verified_provision is flagged for counsel confirmation', () => {
        const result = computeProposed({
            id: 'd1:notice_expiry', docKey: 'd1', kind: 'notice_expiry', title: 'Expiry',
            trigger: { description: 'service', confirmedDate: '2026-01-05' },
            rule: { ...RULE_DAYS, verification: 'instrument_identified' },
        });
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.milestone.requiresCounselConfirmation).toBe(true);
    });

    it('clear days exclude BOTH endpoint days', () => {
        const result = applyCounting('2026-03-02', { clearDays: 2, counting: 'clear_days' }); // Monday
        // Monday + 2 clear days: Tue is day 1, Wed is day 2 → the event is Thursday.
        expect(result.date).toBe('2026-03-05');
        expect(result.note).toMatch(/clear day/);
    });

    it('month counting lands on the nominal day, rolled to the working day when it falls on a weekend', () => {
        const result = applyCounting('2026-01-05', { months: 3, counting: 'months' });
        // Apr 5 2026 is a Sunday — the shared month rollover shifts it to the
        // next working day (Apr 7), the same behaviour the order-deadline
        // engine applies.
        expect(result.date).toBe('2026-04-07');
    });
});

describe('date modes (requirement 3/4) — shared, individual, proposed', () => {
    const schedule = (): PacketSchedule => ({
        packetId: 'packet:b1', bundleId: 'b1', dateMode: 'proposed',
        milestones: [
            { id: 'd1:service', docKey: 'd1', kind: 'service', title: 'Serve A', dateMode: 'proposed', proposedDate: '2026-02-01', dependsOn: [], status: 'proposed', updatedAt: 1 },
            { id: 'd2:service', docKey: 'd2', kind: 'service', title: 'Serve B', dateMode: 'proposed', proposedDate: '2026-02-03', dependsOn: [], status: 'proposed', updatedAt: 1 },
            { id: 'd1:filing', docKey: 'd1', kind: 'filing', title: 'File A', dateMode: 'proposed', proposedDate: '2026-02-10', dependsOn: [], status: 'confirmed', confirmedDate: '2026-02-10', updatedAt: 1 },
        ],
        updatedAt: 1,
    });

    it('a SHARED date applies one deliberate date to every proposed milestone — and never to a confirmed one', () => {
        const next = applyDateMode(schedule(), 'shared', { sharedDate: '2026-03-15' });
        const byId = Object.fromEntries(next.milestones.map((m) => [m.id, m]));
        expect(byId['d1:service'].proposedDate).toBe('2026-03-15');
        expect(byId['d2:service'].proposedDate).toBe('2026-03-15');
        expect(byId['d1:service'].dateMode).toBe('shared');
        // history untouched
        expect(byId['d1:filing'].confirmedDate).toBe('2026-02-10');
        expect(byId['d1:filing'].dateMode).toBe('proposed');
    });

    it('INDIVIDUAL dates apply per milestone — two documents in one packet keep different dates', () => {
        const next = applyDateMode(schedule(), 'individual', { individualDates: { 'd1:service': '2026-03-01', 'd2:service': '2026-03-20' } });
        const byId = Object.fromEntries(next.milestones.map((m) => [m.id, m]));
        expect(byId['d1:service'].proposedDate).toBe('2026-03-01');
        expect(byId['d2:service'].proposedDate).toBe('2026-03-20');
        // not assumed equal (requirement 4)
        expect(byId['d1:service'].proposedDate).not.toBe(byId['d2:service'].proposedDate);
    });

    it('PROPOSED mode leaves the rule-derived dates untouched', () => {
        const next = applyDateMode(schedule(), 'proposed', { sharedDate: '2026-04-01' });
        expect(next.milestones.find((m) => m.id === 'd1:service')?.proposedDate).toBe('2026-02-01');
    });

    it('Lagos day keys survive the mode application (no UTC drift)', () => {
        const next = applyDateMode(schedule(), 'shared', { sharedDate: '2026-03-15' });
        expect(lagosDayKeyOf(next.milestones[0].proposedDate)).toBe('2026-03-15');
    });
});

describe('workflow derivation — advance ONLY on confirmed events', () => {
    const docs = (status: string) => [{ docKey: 'd1', status, required: true }];
    const milestones = (): PacketMilestone[] => [
        { id: 'd1:approval', docKey: 'd1', kind: 'approval', title: 'Approve', dateMode: 'proposed', dependsOn: [], status: 'completed', updatedAt: 1 },
        { id: 'd1:service', docKey: 'd1', kind: 'service', title: 'Serve', dateMode: 'proposed', proposedDate: '2026-02-01', dependsOn: ['d1:approval'], status: 'proposed', updatedAt: 1 },
    ];

    it('pending generation → awaiting_preparation', () => {
        expect(deriveWorkflowStatus(docs('generating'), milestones())).toBe('awaiting_preparation');
    });

    it('generated but unreviewed → awaiting_approval', () => {
        expect(deriveWorkflowStatus(docs('awaiting_review'), milestones())).toBe('awaiting_approval');
    });

    it('approved with a service date PROPOSED but unconfirmed → awaiting_service_confirmation (a proposed date is not proof of service)', () => {
        expect(deriveWorkflowStatus(docs('approved'), milestones())).toBe('awaiting_service_confirmation');
    });

    it('approved with NO service step at all → ready_for_service (the lawyer decides how to effect service)', () => {
        const noService: PacketMilestone[] = milestones().filter((m) => m.kind !== 'service');
        expect(deriveWorkflowStatus(docs('approved'), noService)).toBe('ready_for_service');
    });

    it('service CONFIRMED → notice_period_running while the notice window is ahead', () => {
        const ms: PacketMilestone[] = [
            { id: 'd1:service', docKey: 'd1', kind: 'service', title: 'Serve', dateMode: 'individual', confirmedDate: '2026-02-01', dependsOn: [], status: 'confirmed', updatedAt: 1 },
            { id: 'd1:notice_expiry', docKey: 'd1', kind: 'notice_expiry', title: 'Notice expiry', dateMode: 'proposed', proposedDate: '2999-01-01', dependsOn: ['d1:service'], status: 'proposed', updatedAt: 1 },
        ];
        expect(deriveWorkflowStatus(docs('approved'), ms, { today: '2026-02-05' })).toBe('notice_period_running');
    });

    it('service confirmed with the notice date still unconfirmed → next_action_available (confirm the expiry is the next action; the status never fabricates a date)', () => {
        const ms: PacketMilestone[] = [
            { id: 'd1:service', docKey: 'd1', kind: 'service', title: 'Serve', dateMode: 'individual', confirmedDate: '2026-02-01', dependsOn: [], status: 'confirmed', updatedAt: 1 },
            { id: 'd1:notice_expiry', docKey: 'd1', kind: 'notice_expiry', title: 'Notice expiry', dateMode: 'proposed', dependsOn: ['d1:service'], status: 'proposed', updatedAt: 1 },
        ];
        expect(deriveWorkflowStatus(docs('approved'), ms, { today: '2026-02-05' })).toBe('next_action_available');
    });

    it('everything completed → completed', () => {
        const ms: PacketMilestone[] = milestones().map((m) => ({ ...m, status: 'completed' as const, confirmedDate: '2026-01-01', completedAt: '2026-01-10' }));
        expect(deriveWorkflowStatus(docs('approved'), ms, { today: '2026-03-01' })).toBe('completed');
    });
});

describe('recalculation — upstream change → downstream proposed dates', () => {
    const build = (): PacketSchedule => ({
        packetId: 'packet:b1', bundleId: 'b1', dateMode: 'proposed',
        milestones: [
            { id: 'd1:service', docKey: 'd1', kind: 'service', title: 'Serve claim form', dateMode: 'proposed', confirmedDate: '2026-01-05', dependsOn: [], status: 'confirmed', updatedAt: 1 },
            {
                id: 'd1:notice_expiry', docKey: 'd1', kind: 'notice_expiry', title: 'Notice expiry', dateMode: 'proposed',
                proposedDate: '2026-01-19', dependsOn: ['d1:service'], status: 'proposed', updatedAt: 1,
                basis: {
                    triggerDescription: 'service of the claim form', confirmedTriggerDate: '2026-01-05',
                    rule: RULE_DAYS,
                    calculation: { countedFrom: '2026-01-05', rawDate: '2026-01-19', note: '14 days from 2026-01-05' },
                },
            },
            { id: 'd1:filing', docKey: 'd1', kind: 'filing', title: 'File', dateMode: 'proposed', confirmedDate: '2026-01-03', completedAt: '2026-01-03', dependsOn: [], status: 'completed', updatedAt: 1 },
        ],
        updatedAt: 1,
    });

    it('a corrected trigger date recomputes the downstream PROPOSED date and notifies counsel', () => {
        const result = recalculateSchedule(build(), { changedTriggerMilestoneId: 'd1:service', correctedTriggerDate: '2026-01-12' });
        const expiry = result.schedule.milestones.find((m) => m.id === 'd1:notice_expiry')!;
        // 14 days from Mon 12 Jan 2026 → Mon 26 Jan 2026.
        expect(expiry.proposedDate).toBe('2026-01-26');
        expect(expiry.basis?.confirmedTriggerDate).toBe('2026-01-12');
        expect(result.notices.length).toBe(1);
        expect(result.notices[0]).toMatchObject({ milestoneId: 'd1:notice_expiry', from: '2026-01-19', to: '2026-01-26' });
        expect(result.notices[0].reason).toContain('service of the claim form');
    });

    it('CONFIRMED history is preserved verbatim when a trigger moves', () => {
        const result = recalculateSchedule(build(), { changedTriggerMilestoneId: 'd1:service', correctedTriggerDate: '2026-01-12' });
        const filing = result.schedule.milestones.find((m) => m.id === 'd1:filing')!;
        expect(filing.status).toBe('completed');
        expect(filing.completedAt).toBe('2026-01-03');
        expect(result.preserved.some((m) => m.id === 'd1:filing')).toBe(true);
    });

    it('a downstream milestone whose trigger is LOST loses its date (requires trigger — nothing invented)', () => {
        // Cancel the trigger: the downstream proposal must not survive with a date.
        const cancelled = build();
        cancelled.milestones = cancelled.milestones.map((m) => m.id === 'd1:service' ? { ...m, status: 'cancelled' as const, confirmedDate: undefined } : m);
        const result = recalculateSchedule(cancelled, {});
        const expiry = result.schedule.milestones.find((m) => m.id === 'd1:notice_expiry')!;
        expect(expiry.proposedDate).toBeUndefined();
        expect(result.requiresTrigger.some((m) => m.id === 'd1:notice_expiry')).toBe(true);
    });

    it('an unchanged schedule produces no notices', () => {
        const result = recalculateSchedule(build(), {});
        expect(result.notices.length).toBe(0);
    });
});

describe('confirmation + overdue view', () => {
    it('confirmMilestone stores the Lagos day key and flips the mode off "proposed"', () => {
        const schedule: PacketSchedule = {
            packetId: 'p', dateMode: 'proposed', updatedAt: 1,
            milestones: [{ id: 'm1', docKey: null, kind: 'service', title: 'Serve', dateMode: 'proposed', proposedDate: '2026-02-01', dependsOn: [], status: 'proposed', updatedAt: 1 }],
        };
        const next = confirmMilestone(schedule, 'm1', '2026-02-02');
        const m = next.milestones[0];
        expect(m.status).toBe('confirmed');
        expect(m.confirmedDate).toBe('2026-02-02');
        expect(m.dateMode).not.toBe('proposed');
    });

    it('a confirmed milestone past its date without completion reads OVERDUE', () => {
        const m: PacketMilestone = { id: 'm1', docKey: null, kind: 'service', title: 'Serve', dateMode: 'individual', confirmedDate: '2026-01-01', dependsOn: [], status: 'confirmed', updatedAt: 1 };
        expect(effectiveStatus(m, { today: '2026-02-15' } as any)).toBe('overdue');
    });

    it('completeMilestone refuses to complete an unconfirmed milestone', () => {
        const schedule: PacketSchedule = {
            packetId: 'p', dateMode: 'proposed', updatedAt: 1,
            milestones: [{ id: 'm1', docKey: null, kind: 'service', title: 'Serve', dateMode: 'proposed', proposedDate: '2026-02-01', dependsOn: [], status: 'proposed', updatedAt: 1 }],
        };
        const next = completeMilestone(schedule, 'm1');
        expect(next.milestones[0].status).toBe('proposed');
    });
});

describe('diary payloads — traceable, Lagos-safe, confirmed-only', () => {
    const schedule = (): PacketSchedule => ({
        packetId: 'packet:b1', bundleId: 'b1', matterId: 'm1', dateMode: 'proposed', updatedAt: 1,
        milestones: [
            {
                id: 'd1:service', docKey: 'd1', documentTitle: 'Writ of Summons', kind: 'service', title: 'Serve the writ',
                dateMode: 'individual', confirmedDate: '2026-02-02', dependsOn: ['d1:approval'], status: 'confirmed', updatedAt: 1,
                basis: {
                    triggerDescription: 'service of the writ', confirmedTriggerDate: '2026-02-02',
                    rule: { ...RULE_DAYS, serviceRequirement: 'personal service on the defendant' },
                    calculation: { countedFrom: '2026-02-02', rawDate: '2026-02-16', note: '14 days from service' },
                },
            },
            { id: 'd2:service', docKey: 'd2', kind: 'service', title: 'Serve B', dateMode: 'proposed', proposedDate: '2026-03-01', dependsOn: [], status: 'proposed', updatedAt: 1 },
        ],
    });

    it('a CONFIRMED milestone yields a fully traceable event', () => {
        const result = toDiaryEventPayload(schedule(), 'd1:service', { firmId: 'f1', matterId: 'm1', matterTitle: 'Okonkwo v. Ade' });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.event.dateDayKey).toBe('2026-02-02');
        expect(result.event.type).toBe('packet_milestone');
        expect(result.event.source).toBe('packet_schedule');
        expect(result.event.packetRef).toMatchObject({
            packetId: 'packet:b1', bundleId: 'b1',
            docKey: 'd1', documentTitle: 'Writ of Summons', milestoneId: 'd1:service',
            eventKind: 'service', dateMode: 'individual',
            ruleCitation: RULE_DAYS.citation, countingMethod: 'days',
            territorialScope: 'lagos-hc', serviceRequirement: 'personal service on the defendant',
            triggerDescription: 'service of the writ', confirmedTriggerDate: '2026-02-02',
            confirmationStatus: 'confirmed',
        });
        expect(result.event.packetRef.dependsOn).toEqual(['d1:approval']);
    });

    it('a PROPOSED milestone is never written to the diary', () => {
        const result = toDiaryEventPayload(schedule(), 'd2:service', { firmId: 'f1' });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason).toBe('not_confirmed');
    });

    it('the Lagos day key composes to the SAME wall-clock day — UTC never shifts a legal date', () => {
        // composeLagosEventDate with no time returns the bare day key (the
        // diary stores the day); with a time it anchors at +01:00. Either
        // way the Lagos wall-clock day reads back unchanged.
        expect(composeLagosEventDate('2026-02-02')).toBe('2026-02-02');
        const timed = composeLagosEventDate('2026-02-02', '09:30');
        expect(new Date(timed).toISOString()).toBe('2026-02-02T08:30:00.000Z'); // 09:30 Lagos = 08:30 UTC
        expect(lagosDayKeyOf(new Date(timed))).toBe('2026-02-02'); // Lagos wall clock round-trip
    });
});
