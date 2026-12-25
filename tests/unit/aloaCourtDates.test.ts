/**
 * aloaCourtDates.test.ts — ROUND 48 pins (2026-12-03).
 *
 * The owner's CHECK DATES + ALOA dark-mode directives (screenshots
 * image_cb1b65.png / image_cb1b82.png / image_cb1b86.png):
 *   1. Firm Diary is the DEFAULT scope of CHECK DATES — the lawyer sees the
 *      full firm schedule at a glance before narrowing to My diary;
 *   2. the My-diary ownership engine matches creator / assignee / matter
 *      responsibility (events created/dictated by the viewer never vanish);
 *   3. the calendar's category dots actually RENDER — the old dot span had
 *      width and no height, so an empty flex item rendered at 0px and the
 *      owner's screenshots showed dates with entries and no dots;
 *   4. grid cells key on the date's own local parts (never the UTC
 *      projection, which can shift a day at offset/DST edges);
 *   5. the ALOA drawer (Ask | Vox | Court) carries the aloa-drawer scope
 *      class and the .dark token override flips the P4 semantic tokens
 *      (text-strong/body/subtle, bg-surface-2) to the zinc dark ramp —
 *      dark-on-dark titles, month label, and bright slate-100 boxes are
 *      gone across Court Mode, Vox and Ask;
 *   6. events get a creator stamp — createItem (server-enforced), the Vox
 *      quick-capture save, EventForm, and the Court Mode NEXT DATE plan
 *      (the ownership rule keys on it), plus the idempotent backfill
 *      migration for rows that predate the stamp.
 * Source-contract pins (the established pattern — see
 * aloaTopRowStandard.test.ts): read the component source and pin the
 * structural grammar. The pure ownership/day-key rules are unit-tested in
 * courtModeUtils.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

const read = (rel: string): string =>
  readFileSync(resolvePath(process.cwd(), rel), 'utf8');

const miniCalendar = read('src/components/aloa/court/MiniCalendar.tsx');
const matterBriefing = read('src/components/aloa/court/MatterBriefing.tsx');
const aloaPanel = read('src/components/aloa/AloaPanel.tsx');
const indexCss = read('src/index.css');
const triageCard = read('src/components/quickcapture/TriageCard.tsx');
const eventForm = read('src/components/forms/EventForm.tsx');
const courtModeUtils = read('src/components/aloa/courtModeUtils.ts');
const createItem = read('convex/myFunctions.ts');
const migrations = read('convex/migrations.ts');

describe('CHECK DATES — Firm Diary is the default scope', () => {
  it('the mini-calendar opens on the firm scope, not mine', () => {
    expect(miniCalendar).toContain('useState<CalendarDiaryScope>("firm")');
    // The old default was "mine" — the owner asked for the full firm
    // schedule first. The toggle still offers both scopes.
    expect(miniCalendar).toMatch(/value: "mine", label: "My diary"/);
    expect(miniCalendar).toMatch(/value: "firm", label: "Firm diary"/);
  });
});

describe('CHECK DATES — the My-diary ownership engine is the one tested rule', () => {
  it('the visibleEntries filter delegates to calendarEntryBelongsToViewer (no re-derived logic)', () => {
    expect(miniCalendar).toContain('calendarEntryBelongsToViewer(entry, viewerId, matterId)');
  });

  it('the briefing passes the matter roster so matter-responsibility can match', () => {
    expect(matterBriefing).toContain('matterAssignedIds: eventMatter?.assignedUsers || []');
  });
});

describe('CHECK DATES — the category dots actually render', () => {
  it('every dot span carries BOTH width and height (width alone renders at 0px)', () => {
    // The owner's report: Dec 1 / Dec 4 had entries but no dots — the dot
    // span had w-1.5 and no height class, so the empty flex item was 0px.
    expect(miniCalendar).toContain('h-1.5 w-1.5 rounded-full');
    // The dots stay readable inside the blue selected-day pill.
    expect(miniCalendar).toContain('ring-1 ring-white/70');
  });

  it('dots and the tapped-day agenda read the SAME scope-filtered list', () => {
    // byDay is the single map both the day cells and the agenda read.
    expect(miniCalendar).toContain('const dayEntries = byDay.get(key) || []');
    expect(miniCalendar).toContain('const selectedEntries = selected ? byDay.get(selected) || [] : []');
  });

  it('grid cells key on the date own local parts — never date.toISOString()', () => {
    expect(miniCalendar).toContain('const key = localDayKeyOfDate(date)');
    expect(miniCalendar).not.toContain('dayKeyOf(date.toISOString())');
  });
});

describe('ALOA dark mode — the drawer-wide semantic token flip', () => {
  it('the ALOA drawer root carries the aloa-drawer scope class', () => {
    expect(aloaPanel).toMatch(/aloa-drawer fixed top-0 bottom-0 right-0/);
  });

  it('.dark .aloa-drawer flips the P4 semantic tokens to the zinc dark ramp', () => {
    expect(indexCss).toContain('.dark .aloa-drawer');
    // Text: strong → zinc-100, body → zinc-300, subtle/muted → zinc-400.
    expect(indexCss).toMatch(/--text-strong:\s+var\(--color-zinc-100\)/);
    expect(indexCss).toMatch(/--text-body:\s+var\(--color-zinc-300\)/);
    expect(indexCss).toMatch(/--text-subtle:\s+var\(--color-zinc-400\)/);
    // Surfaces: the agenda / empty-state cards become dark elevated zinc.
    expect(indexCss).toMatch(/--bg-surface-2:\s+var\(--color-zinc-800\)/);
    // Borders stay subtly visible on the dark surfaces.
    expect(indexCss).toMatch(/--border-subtle:\s+var\(--color-zinc-700\)/);
  });
});

describe('Event creator stamping (the ownership key)', () => {
  it('createItem stamps created_by server-side for events when absent', () => {
    expect(createItem).toMatch(/table === "events" && !sanitizedData\.created_by/);
    expect(createItem).toMatch(/sanitizedData\.created_by = auth\.userId/);
  });

  it('the Vox quick-capture save stamps the optimistic row', () => {
    expect(triageCard).toContain('created_by: currentUser?.id');
  });

  it('EventForm stamps the event it saves', () => {
    expect(eventForm).toContain('created_by: currentUser?.id');
  });

  it("the Court Mode NEXT DATE plan stamps the dictating lawyer", () => {
    expect(courtModeUtils).toMatch(/created_by: ctx\.viewerId/);
  });

  it('the idempotent backfill migration exists for pre-stamp rows', () => {
    expect(migrations).toContain('export const backfillEventCreators = internalMutation');
    // Resolves the author from the linked voice capture (both id shapes),
    // never touches already-stamped rows, and reports.
    expect(migrations).toMatch(/authorByEventId\.get\(String\(event\.id \|\| ""\)\)/);
    expect(migrations).toMatch(/authorByEventId\.get\(String\(event\._id \|\| ""\)\)/);
    expect(migrations).toContain('alreadyStamped');
    expect(migrations).toContain('noCaptureLink');
  });
});
