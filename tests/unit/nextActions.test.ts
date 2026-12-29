/**
 * PHASE 3 (feature results flow back to the matter, 2026-12-29) — table tests
 * for the deterministic next-actions lookup (src/legal/nextActions.ts).
 *
 * `buildNextActions` is a LOOKUP, never a model call: the same source and facts
 * must always produce the same actions, an action must only appear when the
 * feature can really offer it, and the labels must fit one line on a phone.
 */

import { describe, it, expect } from 'vitest';
import {
    buildNextActions,
    buildFollowUpPrompt,
    describeFeatureResult,
    MAX_NEXT_ACTIONS,
    MAX_NEXT_ACTION_LABEL_CHARS,
} from '../../src/legal/nextActions';

describe('buildNextActions — the deterministic source mapping', () => {
    it('vox: task actions ONLY when the synthesis extracted action items, plus plan', () => {
        const withItems = buildNextActions('vox', { actionItems: ['Write to the vendor', 'File the motion'] });
        expect(withItems.map((a) => a.kind)).toEqual(['create_tasks', 'start_ask']);
        expect((withItems[0].payload?.items as string[]).sort()).toEqual(['File the motion', 'Write to the vendor']);

        const withoutItems = buildNextActions('vox', { actionItems: [] });
        expect(withoutItems.map((a) => a.kind)).toEqual(['start_ask']);
    });

    it('court: a reminder action ONLY when a computed deadline exists', () => {
        const withDeadline = buildNextActions('court', { orderDeadlines: ['2027-01-15'] });
        expect(withDeadline.map((a) => a.kind)).toEqual(['create_event', 'start_ask', 'open_matter']);
        expect(withDeadline[0].payload?.deadlines).toEqual(['2027-01-15']);

        const withoutDeadline = buildNextActions('court', { orderDeadlines: [] });
        expect(withoutDeadline.map((a) => a.kind)).toEqual(['start_ask', 'open_matter']);
    });

    it('court: one deadline reads as a single deadline, several as several', () => {
        expect(buildNextActions('court', { orderDeadlines: ['2027-01-15'] })[0].label).toBe(
            'Set reminders for the computed deadline',
        );
        expect(buildNextActions('court', { orderDeadlines: ['2027-01-15', '2027-02-01'] })[0].label).toBe(
            'Set reminders for 2 computed deadlines',
        );
    });

    it('packet: schedule + open bundle, carrying the saved bundle id', () => {
        const actions = buildNextActions('packet', { bundleId: 'bundle_1' });
        expect(actions.map((a) => a.kind)).toEqual(['open_schedule', 'open_bundle']);
        expect(actions[1].payload?.bundleId).toBe('bundle_1');
    });

    it('intake: analyse + plan, then open the matter (the Phase 2 success path)', () => {
        expect(buildNextActions('intake').map((a) => a.kind)).toEqual(['start_ask', 'open_matter']);
    });

    it('never exceeds four actions and every label fits the budget', () => {
        for (const source of ['vox', 'court', 'packet', 'intake'] as const) {
            const actions = buildNextActions(source, {
                actionItems: ['a', 'b', 'c'],
                orderDeadlines: ['2027-01-01', '2027-01-02'],
                bundleId: 'b',
            });
            expect(actions.length).toBeLessThanOrEqual(MAX_NEXT_ACTIONS);
            for (const a of actions) {
                expect(a.label.length).toBeLessThanOrEqual(MAX_NEXT_ACTION_LABEL_CHARS);
                expect(a.status).toBe('open');
                expect(a.id).toBeTruthy();
            }
        }
    });

    it('is deterministic — the same input yields the same actions every time', () => {
        expect(buildNextActions('court', { orderDeadlines: ['2027-01-15'] }))
            .toEqual(buildNextActions('court', { orderDeadlines: ['2027-01-15'] }));
    });

    it('ignores blank action items and deadlines rather than emitting empty actions', () => {
        expect(buildNextActions('vox', { actionItems: ['', '   '] }).map((a) => a.kind)).toEqual(['start_ask']);
        expect(buildNextActions('court', { orderDeadlines: ['', ' '] }).map((a) => a.kind)).toEqual(['start_ask', 'open_matter']);
    });
});

describe('buildFollowUpPrompt — bounded, visible, never a transcript', () => {
    const result = {
        matterId: 'matter_okafor',
        source: 'court' as const,
        artifact: { type: 'proceeding' as const, id: 'proc_1' },
        actions: buildNextActions('court', { orderDeadlines: ['2027-01-15'] }),
    };

    it('a start_ask prompt names the source and the ask, and the matter', () => {
        const prompt = buildFollowUpPrompt(result, result.actions[1]);
        expect(prompt).toContain('recorded outcome');
        expect(prompt).toContain('draft the next-step documents');
        expect(prompt).toContain('matter_okafor');
    });

    it('never exceeds the bounded length', () => {
        const long = { ...result, actions: [{ ...result.actions[1], label: 'x'.repeat(500) }] };
        expect(buildFollowUpPrompt(long, long.actions[0]).length).toBeLessThanOrEqual(400);
    });

    it('never carries a transcript — only the action label and the matter id', () => {
        const prompt = buildFollowUpPrompt(result, result.actions[1]);
        expect(prompt).not.toMatch(/transcript|segments|recording/i);
        expect(prompt.split(' ').length).toBeLessThan(40);
    });

    it('says what happened for every source', () => {
        expect(describeFeatureResult({ ...result, source: 'vox' })).toBe('Consultation captured');
        expect(describeFeatureResult({ ...result, source: 'court' })).toBe('Outcome recorded');
        expect(describeFeatureResult({ ...result, source: 'packet' })).toBe('Bundle saved');
        expect(describeFeatureResult({ ...result, source: 'intake' })).toBe('Matter created');
    });
});
