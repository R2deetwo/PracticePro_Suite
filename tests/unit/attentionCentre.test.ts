/**
 * attentionCentre.test.ts — Intelligent Workspace round (2026-12-21).
 *
 * Pins the model the dashboard and the assistant now share:
 *   1. Ordering is deterministic and explainable (overdue task > hearing >
 *      review reminder > insight), with bounded modifiers that cannot
 *      override the documented hierarchy.
 *   2. Visibility is applied inside the model — a paralegal never sees another
 *      lawyer's task, matter or entity-bound insight.
 *   3. Money items respect billing rights; estate items respect product scope.
 *   4. A hearing is never duplicated by the matter-posture collector.
 *   5. `source` separates workspace records from generated recommendations.
 *   6. Nothing is fabricated: no court-order item without court orders in state.
 */
import { describe, it, expect } from 'vitest';
import {
    buildAttentionFeed,
    buildAttentionScope,
    topAttentionItems,
    hasUrgentAttention,
    describeDaysUntil,
    groupAttentionItems,
    ATTENTION_BASE_SCORE,
    ATTENTION_GROUP_LABELS,
    type AttentionInput,
} from '../../src/utils/attentionCentre';

const TODAY = '2026-12-21';

const baseInput = (overrides: Partial<AttentionInput> = {}): AttentionInput => ({
    todayDayKey: TODAY,
    userId: 'u1',
    isFirmWide: false,
    canViewBilling: false,
    hasPropertyFeatures: false,
    tasks: [],
    matters: [],
    events: [],
    invoices: [],
    serviceCharges: [],
    insights: [],
    estateActions: [],
    ...overrides,
});

describe('attentionCentre — empty and malformed input', () => {
    it('an empty workspace produces an empty feed with zero counts', () => {
        const feed = buildAttentionFeed(baseInput());
        expect(feed.total).toBe(0);
        expect(feed.items).toEqual([]);
        expect(feed.counts).toEqual({ critical: 0, warning: 0, notice: 0, info: 0 });
        expect(hasUrgentAttention(feed)).toBe(false);
    });

    it('ghost rows (no id / no title) never produce items', () => {
        const feed = buildAttentionFeed(baseInput({
            tasks: [{ title: 'No id', dueDate: '2026-12-01' } as any, { id: 't1', dueDate: '2026-12-01' } as any],
            matters: [{ title: 'No id' } as any],
        }));
        expect(feed.total).toBe(0);
    });

    it('a done task is never surfaced', () => {
        const feed = buildAttentionFeed(baseInput({
            tasks: [{ id: 't1', title: 'Filed', status: 'Done', dueDate: '2020-01-01', assignedUsers: ['u1'] }],
        }));
        expect(feed.total).toBe(0);
    });
});

describe('attentionCentre — task attention', () => {
    it('an overdue task assigned to me is critical, with reasons and a record route', () => {
        const feed = buildAttentionFeed(baseInput({
            tasks: [{ id: 't1', title: 'File defence', status: 'todo', dueDate: '2026-12-18', priority: 'High', assignedUsers: ['u1'] }],
        }));
        expect(feed.total).toBe(1);
        const item = feed.items[0];
        expect(item.kind).toBe('task_overdue');
        expect(item.urgency).toBe('critical');
        expect(item.source).toBe('verified');
        expect(item.daysUntil).toBe(-3);
        expect(item.dueLabel).toBe('3 days overdue');
        expect(item.reasons).toContain('3 day(s) overdue');
        expect(item.reasons).toContain('high priority');
        expect(item.reasons).toContain('assigned to you');
        expect(item.record?.view).toBe('tasks');
        expect(item.record?.context?.openTask).toBe('t1');
        expect(item.recommendedAction).toContain('Review');
    });

    it('a task due today is warning; due soon is notice; further out is not surfaced', () => {
        const feed = buildAttentionFeed(baseInput({
            tasks: [
                { id: 'a', title: 'Today', status: 'todo', dueDate: '2026-12-21', assignedUsers: ['u1'] },
                { id: 'b', title: 'Soon', status: 'todo', dueDate: '2026-12-24', assignedUsers: ['u1'] },
                { id: 'c', title: 'Later', status: 'todo', dueDate: '2027-01-20', assignedUsers: ['u1'] },
            ],
        }));
        expect(feed.items.map((i) => i.title)).toEqual(['Today', 'Soon']);
        expect(feed.items[0].urgency).toBe('warning');
        expect(feed.items[1].urgency).toBe('notice');
    });

    it('visibility: a paralegal does not see another user\'s task; an admin does', () => {
        const tasks = [{ id: 't1', title: 'Other lawyer task', status: 'todo', dueDate: '2026-12-01', assignedUsers: ['u9'] }];
        expect(buildAttentionFeed(baseInput({ tasks })).total).toBe(0);
        expect(buildAttentionFeed(baseInput({ tasks, isFirmWide: true })).total).toBe(1);
    });
});

describe('attentionCentre — hearings and matter postures', () => {
    it('a hearing within 7 days is surfaced with a matter route', () => {
        const feed = buildAttentionFeed(baseInput({
            matters: [{ id: 'm1', title: 'Ade v Bola', status: 'Active', assignedUsers: ['u1'] }],
            events: [{ id: 'e1', title: 'Mention', type: 'Mention', date: '2026-12-23', matterId: 'm1', status: 'Active' }],
        }));
        expect(feed.total).toBe(1);
        expect(feed.items[0].kind).toBe('hearing_due');
        expect(feed.items[0].daysUntil).toBe(2);
        expect(feed.items[0].record?.view).toBe('matterDetail');
        expect(feed.items[0].record?.id).toBe('m1');
    });

    it('a hearing on a matter I cannot see is hidden from me', () => {
        const feed = buildAttentionFeed(baseInput({
            matters: [{ id: 'm1', title: 'Secret matter', status: 'Active', assignedUsers: ['u9'] }],
            events: [{ id: 'e1', title: 'Mention', type: 'Mention', date: '2026-12-23', matterId: 'm1', status: 'Active' }],
        }));
        expect(feed.total).toBe(0);
    });

    it('a past hearing or a cancelled event is not attention', () => {
        const feed = buildAttentionFeed(baseInput({
            matters: [{ id: 'm1', title: 'M', status: 'Active', assignedUsers: ['u1'] }],
            events: [
                { id: 'e1', title: 'Past', type: 'Trial', date: '2026-12-01', matterId: 'm1', status: 'Active' },
                { id: 'e2', title: 'Cancelled', type: 'Trial', date: '2026-12-23', matterId: 'm1', status: 'Cancelled' },
            ],
        }));
        expect(feed.total).toBe(0);
    });

    it('a review reminder produces a posture item; the hearing leg is NOT duplicated', () => {
        const feed = buildAttentionFeed(baseInput({
            matters: [{
                id: 'm1', title: 'Ade v Bola', status: 'Active', assignedUsers: ['u1'],
                nextAdjournedDate: '2026-12-23',
                reviewReminder: { remindAt: '2026-12-22', dismissed: false },
            }],
            events: [{ id: 'e1', title: 'Mention', type: 'Mention', date: '2026-12-23', matterId: 'm1', status: 'Active' }],
        }));
        const kinds = feed.items.map((i) => i.kind).sort();
        // One hearing (from the event) + one review (from the review ladder).
        // The posture engine would only report the most severe leg, so the feed
        // uses the review ladder directly and the events collector owns hearings.
        expect(kinds).toEqual(['hearing_due', 'review_due']);
        expect(feed.items.filter((i) => i.kind === 'hearing_due')).toHaveLength(1);
    });
});

describe('attentionCentre — money and estate scope', () => {
    const invoice = { id: 'inv1', invoiceNumber: 'INV-1', status: 'Unpaid', dueDate: '2026-12-01', total_amount: 500000, amountPaid: 0 };

    it('an overdue invoice is hidden without billing rights and visible with them', () => {
        expect(buildAttentionFeed(baseInput({ invoices: [invoice] })).total).toBe(0);
        const feed = buildAttentionFeed(baseInput({ invoices: [invoice], canViewBilling: true }));
        expect(feed.total).toBe(1);
        expect(feed.items[0].kind).toBe('invoice_overdue');
        expect(feed.items[0].record?.view).toBe('invoiceDetail');
    });

    it('a voided or test invoice never surfaces', () => {
        const feed = buildAttentionFeed(baseInput({
            canViewBilling: true,
            invoices: [{ ...invoice, recordStatus: 'voided' }, { ...invoice, id: 'inv2', recordStatus: 'test' }],
        }));
        expect(feed.total).toBe(0);
    });

    it('service charges are property-scoped and hidden on a legal-only workspace', () => {
        const charges = [{ _id: 'sc1', category: 'Estate levy', amount: 100000, nextDueDate: Date.parse('2026-12-01'), isDefaulter: true }];
        expect(buildAttentionFeed(baseInput({ serviceCharges: charges })).total).toBe(0);
        const feed = buildAttentionFeed(baseInput({ serviceCharges: charges, hasPropertyFeatures: true }));
        expect(feed.total).toBe(1);
        expect(feed.items[0].kind).toBe('service_charge_overdue');
        expect(feed.items[0].record?.view).toBe('billing');
    });

    it('estate operations actions are property-scoped', () => {
        const actions = [{ key: 'tickets-open', label: 'Handle 3 — Maintenance received', count: 3, target: 'maintenance', tone: 'danger' as const }];
        expect(buildAttentionFeed(baseInput({ estateActions: actions })).total).toBe(0);
        const feed = buildAttentionFeed(baseInput({ estateActions: actions, hasPropertyFeatures: true }));
        expect(feed.items[0].kind).toBe('estate_operations');
        expect(feed.items[0].urgency).toBe('critical');
        expect(feed.items[0].record?.view).toBe('operations');
    });
});

describe('attentionCentre — insights are recommendations, not records', () => {
    it('an entity-bound insight is hidden when the entity is not visible', () => {
        const insight = { _id: 'i1', category: 'deadline', severity: 'critical', title: 'Overdue Task: X', body: 'b', entityType: 'task', entityId: 't9' };
        const tasks = [{ id: 't9', title: 'X', status: 'todo', dueDate: '2026-12-01', assignedUsers: ['u9'] }];
        expect(buildAttentionFeed(baseInput({ insights: [insight], tasks })).total).toBe(0);
        const feed = buildAttentionFeed(baseInput({ insights: [insight], tasks, isFirmWide: true }));
        const insightItem = feed.items.find((i) => i.kind === 'insight');
        expect(insightItem).toBeTruthy();
        expect(insightItem?.source).toBe('insight');
        // The underlying task still ranks above the recommendation about it.
        expect(feed.items[0].kind).toBe('task_overdue');
    });

    it('a firm-scoped insight is admin-only', () => {
        const insight = { _id: 'i1', category: 'anomaly', severity: 'warning', title: 'Stalled matters', body: 'b' };
        expect(buildAttentionFeed(baseInput({ insights: [insight] })).total).toBe(0);
        expect(buildAttentionFeed(baseInput({ insights: [insight], isFirmWide: true })).total).toBe(1);
    });
});

describe('attentionCentre — ordering is explainable and stable', () => {
    it('the documented base hierarchy holds: overdue task > hearing > review reminder > insight', () => {
        expect(ATTENTION_BASE_SCORE.task_overdue).toBeGreaterThan(ATTENTION_BASE_SCORE.hearing_due);
        expect(ATTENTION_BASE_SCORE.hearing_due).toBeGreaterThan(ATTENTION_BASE_SCORE.review_due);
        expect(ATTENTION_BASE_SCORE.review_due).toBeGreaterThan(ATTENTION_BASE_SCORE.insight);
    });

    it('bounded modifiers reorder within the hierarchy without overriding it', () => {
        const feed = buildAttentionFeed(baseInput({
            isFirmWide: true,
            // 20 days overdue: the review modifier caps at +20 → 96, above a
            // hearing one day out (94) but below a task two days overdue (110).
            matters: [{ id: 'm1', title: 'Matter A', status: 'Active', reviewReminder: { remindAt: '2026-12-01', dismissed: false } }],
            events: [{ id: 'e1', title: 'Mention', type: 'Mention', date: '2026-12-22', matterId: 'm1', status: 'Active' }],
            tasks: [{ id: 't1', title: 'Overdue task', status: 'todo', dueDate: '2026-12-19', assignedUsers: ['u1'] }],
            insights: [{ _id: 'i1', category: 'anomaly', severity: 'info', title: 'Note' }],
        }));
        expect(feed.items.map((i) => i.kind)).toEqual(['task_overdue', 'review_due', 'hearing_due', 'insight']);
        // Every score is explainable by the item's own reasons.
        for (const item of feed.items) {
            expect(item.reasons.length).toBeGreaterThan(0);
            expect(item.score).toBeGreaterThanOrEqual(ATTENTION_BASE_SCORE[item.kind]);
        }
    });

    it('two items with the same score order by proximity then title, deterministically', () => {
        const feed = buildAttentionFeed(baseInput({
            tasks: [
                { id: 'b', title: 'Zulu', status: 'todo', dueDate: '2026-12-23', assignedUsers: ['u1'] },
                { id: 'a', title: 'Alpha', status: 'todo', dueDate: '2026-12-23', assignedUsers: ['u1'] },
            ],
        }));
        expect(feed.items.map((i) => i.title)).toEqual(['Alpha', 'Zulu']);
    });

    it('topAttentionItems limits without mutating the feed', () => {
        const feed = buildAttentionFeed(baseInput({
            isFirmWide: true,
            tasks: Array.from({ length: 10 }, (_, n) => ({ id: `t${n}`, title: `T${n}`, status: 'todo', dueDate: '2026-12-01', assignedUsers: ['u1'] })),
        }));
        expect(topAttentionItems(feed, 4)).toHaveLength(4);
        expect(feed.items).toHaveLength(10);
    });

    it('a court-order item is never fabricated: court orders are not in client state', () => {
        const feed = buildAttentionFeed(baseInput({
            isFirmWide: true,
            matters: [{ id: 'm1', title: 'M', status: 'Active' }],
        }));
        expect(feed.items.some((i) => (i.kind as string) === 'order_deadline')).toBe(false);
    });
});

describe('attentionCentre — helpers', () => {
    it('describeDaysUntil is stable', () => {
        expect(describeDaysUntil(0)).toBe('Due today');
        expect(describeDaysUntil(1)).toBe('Due tomorrow');
        expect(describeDaysUntil(4)).toBe('In 4 days');
        expect(describeDaysUntil(-2)).toBe('2 days overdue');
        expect(describeDaysUntil(null)).toBe('');
    });

    it('buildAttentionScope exposes the visible matter set used by every collector', () => {
        const scope = buildAttentionScope(baseInput({
            matters: [
                { id: 'm1', title: 'Mine', status: 'Active', assignedUsers: ['u1'] },
                { id: 'm2', title: 'Theirs', status: 'Active', assignedUsers: ['u9'] },
                { id: 'm3', title: 'Archived', status: 'Archived', assignedUsers: ['u1'], archivedAt: '2026-01-01' },
            ],
        }));
        expect([...scope.visibleMatterIds]).toEqual(['m1']);
        expect(scope.matterTitleById.get('m1')).toBe('Mine');
    });
});

describe('attentionCentre — the accordion model (owner brief: the flat feed is unwieldy)', () => {
    it('groups are non-empty, ladder-ordered, and labelled with the documented vocabulary', () => {
        const feed = buildAttentionFeed(baseInput({
            userId: 'u1',
            isFirmWide: true,
            canViewBilling: true,
            tasks: [{ id: 't1', title: 'File defence', status: 'todo', dueDate: '2026-12-18', assignedUsers: ['u1'] }],
            matters: [{ id: 'm1', title: 'Chinedu & Sons', status: 'Active', assignedUsers: ['u1'] }],
            events: [{ id: 'e1', title: 'Hearing', type: 'Court Hearing', date: '2026-12-21', matterId: 'm1' }],
            insights: [{ _id: 'i1', title: 'Briefing ready', severity: 'info', category: 'briefing' }],
        }));
        const groups = groupAttentionItems(feed.items);
        // Ladder order: overdue task → hearing → insight.
        expect(groups.map((g) => g.key)).toEqual(['task_overdue', 'hearing_due', 'insight']);
        expect(groups.map((g) => g.label))
            .toEqual(groups.map((g) => ATTENTION_GROUP_LABELS[g.key]));
        expect(groups.every((g) => g.items.length > 0)).toBe(true);
        expect(groups[0].urgency).toBe('critical');
        // The most urgent group leads, generated advice trails.
        expect(groups[groups.length - 1].key).toBe('insight');
    });

    it('a group carries its WORST urgency, not its first item\'s', () => {
        const feed = buildAttentionFeed(baseInput({
            isFirmWide: true,
            tasks: [
                { id: 't1', title: 'Due soon', status: 'todo', dueDate: '2026-12-22', assignedUsers: ['u1'] },
                { id: 't2', title: 'Lapsed', status: 'todo', dueDate: '2026-12-18', assignedUsers: ['u1'] },
            ],
        }));
        // task_overdue and task_due are different kinds → different groups.
        const groups = groupAttentionItems(feed.items);
        expect(groups.map((g) => g.key)).toEqual(['task_overdue', 'task_due']);
        expect(groups[0].urgency).toBe('critical');
        expect(groups[1].urgency).toBe('notice'); // due soon, not today
    });

    it('an empty feed produces no groups (the calm empty state)', () => {
        expect(groupAttentionItems([])).toEqual([]);
    });

    it('THREE identical insight headlines collapse to ONE — the screenshot failure', () => {
        const feed = buildAttentionFeed(baseInput({
            isFirmWide: true,
            insights: [1, 2, 3].map((n) => ({
                _id: `i${n}`,
                title: 'Past Event: Appeal — Chinedu & Sons — Hearing',
                body: 'Verify the outcome was recorded.',
                severity: 'warning',
                category: 'anomaly',
            })),
        }));
        expect(feed.byKind.insight).toBe(1);
        expect(feed.items).toHaveLength(1);
        // The FIRST row wins — getInsights returns newest first, so the
        // freshest advice survives and the stale repeats disappear.
        expect(feed.items[0].key).toBe('insight:i1');
    });

    it('headlines differing only in whitespace or case still collapse', () => {
        const feed = buildAttentionFeed(baseInput({
            isFirmWide: true,
            insights: [
                { _id: 'i1', title: 'Past Event: Appeal — Hearing', severity: 'warning' },
                { _id: 'i2', title: 'past event:   appeal — hearing', severity: 'warning' },
            ],
        }));
        expect(feed.byKind.insight).toBe(1);
    });

    it('distinct insight headlines never collapse into each other', () => {
        const feed = buildAttentionFeed(baseInput({
            isFirmWide: true,
            insights: [
                { _id: 'i1', title: 'Past Event: Appeal — Hearing', severity: 'warning' },
                { _id: 'i2', title: 'Lease expiry escalation — Unit B2', severity: 'warning' },
            ],
        }));
        expect(feed.byKind.insight).toBe(2);
    });
});
