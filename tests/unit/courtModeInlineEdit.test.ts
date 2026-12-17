import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * ROUND 22 — inline matter/endorsement editing with the institutional audit
 * trail, and the Court Mode calendar's My diary | Firm diary toggle.
 * Source-scan pins (the established style): read the file, pin the wiring, so
 * the audit trail, the visible-Save rule and the diary vocabulary cannot
 * regress silently. The pure jacket/plan behaviour lives in
 * courtModeUtils.test.ts; the pane switcher lives in
 * aloaCourtModeEntry.test.ts.
 */
const read = (rel: string): string => readFileSync(resolve(__dirname, '../..', rel), 'utf-8');

describe('ROUND 22 — inline edits inside Court Mode (audit-trailed)', () => {
  it('both editors exist and stay behind a single visible Save press', () => {
    const endorsement = read('src/components/aloa/court/EndorsementEditor.tsx');
    const nextDate = read('src/components/aloa/court/NextDateEditor.tsx');
    expect(endorsement).toMatch(/>\s*Edit\s*<\/Button>/);
    // 2026-11-28 (owner direction, Round 25): the NEXT DATE affordance says
    // "Edit" when a valid date exists and "Set date" for the clean empty
    // state ("No next date set") — a single button either way.
    expect(nextDate).toContain('{existingDayKey ? "Edit" : "Set date"}');
    for (const source of [endorsement, nextDate]) {
      expect(source).toMatch(/>\s*Save\s*<\/Button>/);
      expect(source).toMatch(/>\s*Cancel\s*<\/Button>/);
      expect(source).not.toMatch(/useEffect\(/); // a save is NEVER effect-driven
    }
  });

  it('the saved endorsement edits through the note table and writes the audit row', () => {
    const hook = read('src/components/aloa/court/useCourtInlineEdit.ts');
    expect(hook).toContain('"notePages"');
    // 2026-11-27 (owner direction): "Endorsement" — never "Court endorsement".
    expect(hook).toContain('"Endorsement"');
    expect(hook).toContain('logActivity("Edited an endorsement", "Matter", matter.id, matter.title, matter.id)');
    // ROUND 23 (owner spec §4): the edit also notifies the matter's attached users.
    expect(hook).toContain('notifyEndorsement({');
    expect(hook).toContain('action: "edited"');
  });

  it('the upcoming matter date moves the real diary event (or the matter flag) with its audit row', () => {
    const hook = read('src/components/aloa/court/useCourtInlineEdit.ts');
    // ROUND 1 (B2): the diary row still moves in place (its duration
    // preserved), but the matter's next-adjourned flag is written ONLY by
    // the server proceedings transaction now — the refix (source
    // 'inline_edit') links the just-moved row (never a duplicate), writes
    // the proceedings row + the audit trail with it.
    expect(hook).toContain('updateItem("events"');
    expect(hook).not.toContain('updateItem("matters"');
    expect(hook).toContain('SYNTHESIZED_HEARING_ID_PREFIX');
    expect(hook).toContain('buildRefixArgs');
    expect(hook).toContain('source: "inline_edit"');
    expect(hook).toContain('recordProceeding');
    // The moved date keeps its duration and the matter's next-adjourned flag
    // is kept in step when it pointed at the moved hearing.
    expect(hook).toContain('patch.endDate');
    expect(hook).toContain('dayKeyOf(matter.nextAdjournedDate) === dayKeyOf(hearing.date)');
  });

  it('a server rejection keeps the editor open — nothing is silently discarded', () => {
    const endorsement = read('src/components/aloa/court/EndorsementEditor.tsx');
    const nextDate = read('src/components/aloa/court/NextDateEditor.tsx');
    expect(endorsement).toContain('if (saved) setEditing(false)');
    // 2026-11-28 (owner direction, Round 25): the NEXT DATE save also reports
    // the committed date so the diary calendar jumps to it — the editor still
    // closes ONLY on a successful save.
    expect(nextDate).toContain('if (saved) {');
    expect(nextDate).toContain('setEditing(false);');
    const hook = read('src/components/aloa/court/useCourtInlineEdit.ts');
    expect(hook).toContain('return false');
  });

  it('editing stays disabled while dictation is busy (the preserved rule)', () => {
    const endorsement = read('src/components/aloa/court/EndorsementEditor.tsx');
    const nextDate = read('src/components/aloa/court/NextDateEditor.tsx');
    expect(endorsement).toContain('disabled={captureBusy}');
    expect(nextDate).toContain('disabled={captureBusy}');
  });

  it('the LAST ENDORSEMENT block renders the full jacket (the standard structure) and marks edits', () => {
    const endorsement = read('src/components/aloa/court/EndorsementEditor.tsx');
    expect(endorsement).toContain('whitespace-pre-wrap');
    // 2026-11-27 (owner direction): "Last endorsement" — never "Last order".
    expect(endorsement).toContain('Last endorsement');
    expect(endorsement).toContain('· edited');
  });
});

describe('ROUND 22 — the Court Mode calendar diary toggle', () => {
  it('the mini-calendar carries My diary | Firm diary (the diary vocabulary, never the court-published list)', () => {
    const calendar = read('src/components/aloa/court/MiniCalendar.tsx');
    expect(calendar).toContain('{ value: "mine", label: "My diary" }');
    expect(calendar).toContain('{ value: "firm", label: "Firm diary" }');
    expect(calendar).not.toMatch(/cause ?list/i);
  });

  it('Firm diary is the default (ROUND 48 owner spec 2026-12-03); this matter\'s own dates always show; the firm view shows all', () => {
    const calendar = read('src/components/aloa/court/MiniCalendar.tsx');
    // ROUND 48 (owner spec 2026-12-03, CHECK DATES §1): the DEFAULT scope is
    // Firm diary — the lawyer sees the full firm schedule at a glance in
    // CHECK DATES before narrowing to My diary (was "mine" through ROUND 37).
    expect(calendar).toContain('useState<CalendarDiaryScope>("firm")');
    // The My-diary ownership filter delegates to the ONE tested predicate
    // (calendarEntryBelongsToViewer — created / assigned / matter-responsible;
    // the on-the-fly-entry scope fix of 2026-11-30 lives on inside it).
    expect(calendar).toContain('calendarEntryBelongsToViewer(entry, viewerId, matterId)');
    expect(calendar).toContain('diaryScope === "firm"');
  });

  it('the briefing feeds the calendar the attendee ids (event assignees, else the matter\'s team)', () => {
    const briefing = read('src/components/aloa/court/MatterBriefing.tsx');
    expect(briefing).toContain('attendeeIds:');
    expect(briefing).toContain('const eventAssignees = event.assignedUsers || []');
    expect(briefing).toContain('eventMatter?.assignedUsers || []');
    expect(briefing).toContain('viewerId={viewerId}');
  });
});

describe('ROUND 22 — the structured endorsement inside the save path', () => {
  it('the composer saves the jacket for endorsements, raw words for plain notes', () => {
    const utils = read('src/components/aloa/courtModeUtils.ts');
    expect(utils).toContain('draft.noteType === "endorsement"');
    // PHASE C (2026-12-17): the jacket's Date line honours the sitting date
    // when counsel backdates the record (ctx.sittingDateISO || ctx.nowISO) —
    // the composer still saves the structured jacket, never raw text.
    expect(utils).toContain('formatEndorsementJacket({ matter, viewerName: ctx.viewerName, bodyText: text, nowISO: ctx.sittingDateISO || ctx.nowISO, nextDate })');
  });

  it('the save is ONE server transaction — a failure keeps the whole draft (no partial state exists)', () => {
    const save = read('src/components/aloa/court/useOutcomeSave.ts');
    // ROUND 1 (B2): the three-step client sequence (note → event → field,
    // with its partial-failure retry machinery) is superseded by ONE
    // atomic server transaction — the retry state can no longer exist.
    expect(save).toContain('recordProceeding');
    expect(save).toContain('kind: "sitting"');
    expect(save).toContain('source: "court_mode"');
    expect(save).not.toContain('PartialFailureState');
    expect(save).not.toContain('partialFailure');
    expect(save).not.toContain('saveState.partialFailure');
    // the draft text survives a failed call — the server's verbatim
    // rejection surfaces and nothing is discarded.
    expect(save).toContain("addToast(serverMessage(error)");
  });

  it('the jacket is built only from existing schema fields (no invented facts)', () => {
    const utils = read('src/components/aloa/courtModeUtils.ts');
    expect(utils).toContain('firmRepresentingRole');
    expect(utils).toContain('matter.opposingCounsel');
    expect(utils).toContain('representation unrecorded');
    expect(utils).toContain('Next Adjourned Date:');
  });
});
