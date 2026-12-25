/**
 * Render harness for the dashboard's NEEDS ATTENTION section accordion.
 *
 * OWNER BRIEF (2026-12-21, twice): the section is "closed ALWAYS on start
 * up" — on load all the owner sees is the heading row; one click expands
 * the grouped feed. The first accordion round shipped the section open (the
 * most urgent lane auto-expanded), which the owner corrected. This test pins
 * the corrected behaviour so it cannot regress:
 *   1. on first paint the section trigger is aria-expanded="false";
 *   2. the lane content is hidden (aria-hidden) until the owner expands;
 *   3. the heading still carries the state — title, count badge, summary;
 *   4. the empty workspace keeps its honest "Nothing needs your attention"
 *      card (no accordion, nothing to expand).
 *
 * There is no Convex backend in this sandbox, so the component is rendered
 * to static markup over a feed built by the REAL model (buildAttentionFeed)
 * — the same pure function the dashboard calls.
 *
 * Run: npx vitest run tests/preview/attentionCentreRender.test.tsx
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { AttentionCentre } from '../../src/components/dashboard/AttentionCentre';
import { buildAttentionFeed, type AttentionInput } from '../../src/utils/attentionCentre';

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

// ONE kind only (a single overdue task) — with a single lane the inner
// lane-accordion starts open on expand, so an aria-expanded="false" in the
// markup can only come from the SECTION trigger. That makes the assertion
// below a precise lock on the owner brief, not a coincidence of lane state.
const feed = buildAttentionFeed(baseInput({
    tasks: [{ id: 't1', title: 'File defence', status: 'todo', dueDate: '2026-12-18', assignedUsers: ['u1'] }],
}));

describe('AttentionCentre — owner accordion brief (2026-12-21)', () => {
    it('starts CLOSED: the section trigger is aria-expanded=false on first paint', () => {
        const html = renderToStaticMarkup(
            <AttentionCentre feed={feed} onOpen={() => {}} />,
        );
        // The section trigger (the heading row) — closed.
        expect(html).toContain('aria-expanded="false"');
        // The single lane inside is ready to show its rows the moment the
        // owner expands the section (most urgent lane open on expand).
        expect(html).toContain('aria-expanded="true"');
        // Content is hidden until expanded.
        expect(html).toContain('aria-hidden="true"');
    });

    it('the collapsed heading still carries the state: title, count badge, summary', () => {
        const html = renderToStaticMarkup(
            <AttentionCentre feed={feed} onOpen={() => {}} />,
        );
        expect(html).toContain('Needs attention');
        expect(html).toContain('1 need action'); // summary line, visible while collapsed
        expect(html).toContain('Overdue tasks'); // lane label is present behind one click
        expect(html).toContain('File defence');  // the row itself is present behind one click
    });

    it('an empty workspace stays the honest one-line card — no accordion to expand', () => {
        const emptyFeed = buildAttentionFeed(baseInput());
        const html = renderToStaticMarkup(
            <AttentionCentre feed={emptyFeed} onOpen={() => {}} />,
        );
        expect(html).toContain('Nothing needs your attention');
        expect(html).not.toContain('aria-expanded');
    });
});
