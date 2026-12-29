/**
 * PHASE 1 (matter-bound threads, 2026-12-29) — pins for the pure grouping the
 * ALOA history sidebar renders (src/components/aloa/conversationGrouping.ts).
 *
 * Pure module, no React, no Convex. The grouping is what makes a bound thread
 * findable again: pinned first, then one section per matter (live title when the
 * firm still holds it, the stored copy marked unavailable when it does not),
 * then general threads in Africa/Lagos day buckets.
 *
 * Every assertion runs on whatever host timezone the suite happens to be in —
 * the Lagos day-key property is the point under test, so the fixtures are built
 * from explicit instants around a Lagos midnight rather than from local dates.
 */

import { describe, expect, it } from 'vitest';
import { groupConversations, dayBucketOf } from '../../src/components/aloa/conversationGrouping';

/** A thread row with only the fields grouping reads. */
const row = (over: Record<string, any>) => ({
    _id: over._id || 'row',
    title: 'A thread',
    updatedAt: 0,
    ...over,
});

/** 2026-12-29 12:00 Lagos = 11:00 UTC. */
const NOON_LAGOS_29 = Date.parse('2026-12-29T11:00:00.000Z');

describe('groupConversations — section order', () => {
    it('puts Pinned first, ahead of matter sections and day buckets', () => {
        const sections = groupConversations(
            [
                row({ _id: 'p', title: 'Pinned one', pinned: true, updatedAt: 1 }),
                row({ _id: 'm', title: 'Bound', matterId: 'M1', updatedAt: NOON_LAGOS_29 }),
                row({ _id: 'g', title: 'General', updatedAt: NOON_LAGOS_29 }),
            ],
            NOON_LAGOS_29,
        );
        expect(sections.map((s) => s.kind)).toEqual(['pinned', 'matter', 'day']);
        expect(sections[0].rows.map((r) => r._id)).toEqual(['p']);
    });

    it('a pinned row appears exactly once (it is not repeated in its matter or day section)', () => {
        const sections = groupConversations(
            [
                row({ _id: 'p', title: 'Pinned bound', pinned: true, matterId: 'M1', updatedAt: NOON_LAGOS_29 }),
                row({ _id: 'm', title: 'Bound', matterId: 'M1', updatedAt: NOON_LAGOS_29 - 1000 }),
            ],
            NOON_LAGOS_29,
        );
        const ids = sections.flatMap((s) => s.rows.map((r) => r._id));
        expect(ids.filter((id) => id === 'p')).toHaveLength(1);
        expect(ids).toEqual(['p', 'm']);
    });

    it('orders matter sections by their NEWEST thread', () => {
        const sections = groupConversations(
            [
                row({ _id: 'old', title: 'Older bound', matterId: 'M_OLD', updatedAt: NOON_LAGOS_29 - 5000 }),
                row({ _id: 'new', title: 'Newer bound', matterId: 'M_NEW', updatedAt: NOON_LAGOS_29 }),
            ],
            NOON_LAGOS_29,
        );
        const matter = sections.filter((s) => s.kind === 'matter');
        expect(matter.map((s) => s.matterId)).toEqual(['M_NEW', 'M_OLD']);
    });

    it('emits the LIVE matter title when the caller can see the matter', () => {
        const sections = groupConversations(
            [row({ _id: 'm', title: 'Bound', matterId: 'M1', matterTitle: 'Stale stored copy', updatedAt: NOON_LAGOS_29 })],
            NOON_LAGOS_29,
            { matterTitleById: { M1: 'Okafor v Nwosu' } },
        );
        expect(sections[0].title).toBe('Okafor v Nwosu');
        expect(sections[0].matterUnavailable).toBe(false);
    });

    it('marks a matter section unavailable when the live title is gone (the stored copy never impersonates a record)', () => {
        const sections = groupConversations(
            [row({ _id: 'm', title: 'Bound', matterId: 'M1', matterTitle: 'Okafor v Nwosu', updatedAt: NOON_LAGOS_29 })],
            NOON_LAGOS_29,
            { matterTitleById: {} },
        );
        expect(sections[0].title).toBe('Okafor v Nwosu (unavailable)');
        expect(sections[0].matterUnavailable).toBe(true);
    });
});

describe('groupConversations — Africa/Lagos day buckets', () => {
    it('buckets a thread by its LAGOS day, across a Lagos midnight', () => {
        // 2026-12-29T23:30Z is 30 Dec 00:30 Lagos — that thread belongs to the
        // 30th in Lagos, not the 29th in UTC.
        const now = Date.parse('2026-12-30T10:00:00.000Z'); // 30 Dec 11:00 Lagos
        const sections = groupConversations(
            [
                row({ _id: 'after-midnight', title: 'Just after Lagos midnight', updatedAt: Date.parse('2026-12-29T23:30:00.000Z') }),
                row({ _id: 'before-midnight', title: 'Earlier on the 29th', updatedAt: Date.parse('2026-12-29T10:00:00.000Z') }),
            ],
            now,
        );
        const byTitle = new Map(sections.map((s) => [s.title, s.rows.map((r) => r._id)]));
        expect(byTitle.get('Today')).toEqual(['after-midnight']);
        expect(byTitle.get('Yesterday')).toEqual(['before-midnight']);
    });

    it('emits the four buckets in Today / Yesterday / This week / Earlier order', () => {
        const now = Date.parse('2026-12-30T10:00:00.000Z');
        const sections = groupConversations(
            [
                row({ _id: 't', title: 'Today', updatedAt: now - 60_000 }),
                row({ _id: 'y', title: 'Yesterday', updatedAt: now - 26 * 60 * 60 * 1000 }),
                row({ _id: 'w', title: 'This week', updatedAt: now - 3 * 24 * 60 * 60 * 1000 }),
                row({ _id: 'e', title: 'Earlier', updatedAt: now - 30 * 24 * 60 * 60 * 1000 }),
            ],
            now,
        );
        expect(sections.map((s) => s.title)).toEqual(['Today', 'Yesterday', 'This week', 'Earlier']);
    });

    it('a thread 7+ Lagos days back is Earlier, never This week', () => {
        const now = Date.parse('2026-12-30T10:00:00.000Z');
        expect(dayBucketOf(now - 8 * 24 * 60 * 60 * 1000, now)).toBe('earlier');
    });
});

describe('groupConversations — archived, search and legacy rows', () => {
    it('excludes archived rows from every section (the Archived toggle owns them)', () => {
        const sections = groupConversations(
            [
                row({ _id: 'live', title: 'Live', updatedAt: NOON_LAGOS_29 }),
                row({ _id: 'arch', title: 'Archived', archivedAt: 1, updatedAt: NOON_LAGOS_29 }),
            ],
            NOON_LAGOS_29,
        );
        expect(sections.flatMap((s) => s.rows.map((r) => r._id))).toEqual(['live']);
    });

    it('matches the search on the thread title', () => {
        const sections = groupConversations(
            [row({ _id: 'a', title: 'Lekki land dispute', updatedAt: NOON_LAGOS_29 })],
            NOON_LAGOS_29,
            { query: 'lekki' },
        );
        expect(sections.flatMap((s) => s.rows.map((r) => r._id))).toEqual(['a']);
    });

    it('matches the search on the stored matter title', () => {
        const sections = groupConversations(
            [row({ _id: 'a', title: 'Untitled thread', matterId: 'M1', matterTitle: 'Okafor v Nwosu', updatedAt: NOON_LAGOS_29 })],
            NOON_LAGOS_29,
            { query: 'nwosu' },
        );
        expect(sections.flatMap((s) => s.rows.map((r) => r._id))).toEqual(['a']);
    });

    it('matches the search on the creation preview', () => {
        const sections = groupConversations(
            [row({ _id: 'a', title: 'Good morning…', preview: 'I want to brief the firm about a land dispute', updatedAt: NOON_LAGOS_29 })],
            NOON_LAGOS_29,
            { query: 'land dispute' },
        );
        expect(sections.flatMap((s) => s.rows.map((r) => r._id))).toEqual(['a']);
    });

    it('is case-insensitive and returns nothing when no field matches', () => {
        const sections = groupConversations(
            [row({ _id: 'a', title: 'NWOSU matter', updatedAt: NOON_LAGOS_29 })],
            NOON_LAGOS_29,
            { query: 'okafor' },
        );
        expect(sections).toEqual([]);
        expect(
            groupConversations(
                [row({ _id: 'a', title: 'NWOSU matter', updatedAt: NOON_LAGOS_29 })],
                NOON_LAGOS_29,
                { query: 'nwosu' },
            ).flatMap((s) => s.rows.map((r) => r._id)),
        ).toEqual(['a']);
    });

    it('groups a pre-phase row (no Phase 1 fields at all) as a plain general thread', () => {
        const sections = groupConversations(
            [{ _id: 'legacy', title: 'Before this phase', updatedAt: NOON_LAGOS_29 }],
            NOON_LAGOS_29,
        );
        expect(sections).toHaveLength(1);
        expect(sections[0].kind).toBe('day');
        expect(sections[0].title).toBe('Today');
        expect(sections[0].rows[0]._id).toBe('legacy');
    });

    it('an empty query returns everything live', () => {
        const sections = groupConversations(
            [
                row({ _id: 'a', title: 'A', updatedAt: NOON_LAGOS_29 }),
                row({ _id: 'b', title: 'B', updatedAt: NOON_LAGOS_29 }),
            ],
            NOON_LAGOS_29,
            { query: '   ' },
        );
        expect(sections.flatMap((s) => s.rows.map((r) => r._id)).sort()).toEqual(['a', 'b']);
    });
});
