/**
 * PHASE 3.5 (the "my hearings" rule, 2026-12-29) — golden tests for
 * `selectMyHearings` (src/legal/myHearings.ts).
 *
 * Phase 0's D5 audit found Ask and Court Mode disagreeing about "my court
 * dates", with Ask having no ownership predicate at all. The rule is now ONE
 * pure selector both surfaces read. These are the goldens the brief asked for:
 * a matter-team hearing, a holding-brief hearing (an event attendee who is not
 * on the matter), a Move-to-my-diary entry, a hearing at 23:30 Lagos, and a
 * private matter the viewer cannot see.
 */

import { describe, it, expect } from 'vitest';
import { selectMyHearings, ownsHearing } from '../../src/legal/myHearings';

const VIEWER = 'user_amara';
const OTHER = 'user_bayo';

const matter = (id: string, assigned: string[] = []) => ({ id, assignedUsers: assigned });
const event = (id: string, over: Record<string, any>) => ({
    id,
    matterId: 'M1',
    date: '2027-01-05T09:00:00.000Z',
    ...over,
});

/** A fixed "now" so the window is deterministic. */
const NOW = Date.parse('2026-12-29T10:00:00.000Z');

describe('ownsHearing — the one ownership rule', () => {
    it('is true when the viewer is on the matter team', () => {
        expect(ownsHearing(event('e', {}), matter('M1', [VIEWER]), VIEWER)).toBe(true);
    });

    it('is true for a HOLDING BRIEF — an event attendee who is not on the matter', () => {
        expect(ownsHearing(event('e', { assignedUsers: [VIEWER] }), matter('M1', [OTHER]), VIEWER)).toBe(true);
    });

    it('is true when the viewer CREATED the event (the Move-to-my-diary case)', () => {
        expect(ownsHearing(event('e', { created_by: VIEWER }), matter('M1', [OTHER]), VIEWER)).toBe(true);
    });

    it('is false when the viewer is nowhere on the hearing or its matter', () => {
        expect(ownsHearing(event('e', { assignedUsers: [OTHER], created_by: OTHER }), matter('M1', [OTHER]), VIEWER)).toBe(false);
    });

    it('is false with no viewer id', () => {
        expect(ownsHearing(event('e', {}), matter('M1', [VIEWER]), '')).toBe(false);
    });
});

describe('selectMyHearings — the goldens', () => {
    const matters = [matter('M1', [VIEWER]), matter('M2', [OTHER]), matter('M3', [])];

    it('returns a matter-team hearing', () => {
        const events = [event('e1', { date: '2027-01-05T09:00:00.000Z' })];
        expect(selectMyHearings(events, matters, { id: VIEWER }, {}, NOW).map((e) => e.id)).toEqual(['e1']);
    });

    it('returns a holding-brief hearing on a matter the viewer is NOT on', () => {
        const events = [event('e2', { matterId: 'M2', assignedUsers: [VIEWER], date: '2027-01-06T09:00:00.000Z' })];
        expect(selectMyHearings(events, matters, { id: VIEWER }, {}, NOW).map((e) => e.id)).toEqual(['e2']);
    });

    it('returns a Move-to-my-diary entry (created_by, no assignment)', () => {
        const events = [event('e3', { matterId: 'M3', created_by: VIEWER, date: '2027-01-07T09:00:00.000Z' })];
        expect(selectMyHearings(events, matters, { id: VIEWER }, {}, NOW).map((e) => e.id)).toEqual(['e3']);
    });

    it('returns a hearing at 23:30 LAGOS on its Lagos day (not the UTC day)', () => {
        // 2027-01-05T23:30Z is 06 Jan 00:30 Lagos — it belongs to the 6th in Lagos.
        const events = [event('e4', { date: '2027-01-05T23:30:00.000Z' })];
        const got = selectMyHearings(events, matters, { id: VIEWER }, { fromDayKey: '2027-01-06' }, NOW);
        expect(got.map((e) => e.id)).toEqual(['e4']);
    });

    it('excludes a hearing the viewer has nothing to do with', () => {
        const events = [event('e5', { matterId: 'M2', assignedUsers: [OTHER], date: '2027-01-05T09:00:00.000Z' })];
        expect(selectMyHearings(events, matters, { id: VIEWER }, {}, NOW)).toEqual([]);
    });

    it('excludes a hearing in the PAST (before the window)', () => {
        const events = [event('e6', { date: '2026-12-01T09:00:00.000Z' })];
        expect(selectMyHearings(events, matters, { id: VIEWER }, {}, NOW)).toEqual([]);
    });

    it('respects an upper bound', () => {
        const events = [
            event('e7', { date: '2027-01-05T09:00:00.000Z' }),
            event('e8', { date: '2027-03-05T09:00:00.000Z' }),
        ];
        const got = selectMyHearings(events, matters, { id: VIEWER }, { toDayKey: '2027-01-31' }, NOW);
        expect(got.map((e) => e.id)).toEqual(['e7']);
    });

    it('orders the result earliest first — the order a diary reads', () => {
        const events = [
            event('late', { date: '2027-02-01T09:00:00.000Z' }),
            event('early', { date: '2027-01-02T09:00:00.000Z' }),
        ];
        expect(selectMyHearings(events, matters, { id: VIEWER }, {}, NOW).map((e) => e.id)).toEqual(['early', 'late']);
    });

    it('skips an event whose date cannot be parsed — never a "my hearing"', () => {
        const events = [event('bad', { date: 'not-a-date' })];
        expect(selectMyHearings(events, matters, { id: VIEWER }, {}, NOW)).toEqual([]);
    });

    it('never decides visibility — a private matter the caller cannot see is the CALLER\'s problem upstream', () => {
        // The selector receives only the matters/events the caller may see; it
        // must not silently admit a matter that was never passed in.
        const events = [event('e9', { matterId: 'M_PRIVATE', date: '2027-01-05T09:00:00.000Z' })];
        // M_PRIVATE is NOT in the visible matters list, so the matter lookup
        // misses; ownership then falls back to the event's own assignees.
        expect(selectMyHearings(events, [matter('M1', [VIEWER])], { id: VIEWER }, {}, NOW)).toEqual([]);
    });

    it('returns nothing with no viewer', () => {
        expect(selectMyHearings([event('e', {})], matters, { id: '' }, {}, NOW)).toEqual([]);
    });
});
