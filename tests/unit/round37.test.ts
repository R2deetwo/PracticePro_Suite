import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * ROUND 37 — the owner's directive (2026-11-30), pinned:
 *
 *   A. The verbatim Nigerian-legal STT prompt from the owner's notes is
 *      CONFIRMED in the transcription layer (Round 25 shipped it; this
 *      guards it against drift): the full vocabulary, product names,
 *      Pidgin and inaudible rules, wired into Whisper's prompt param and
 *      the Gemini verbatim + diarizing prompts.
 *   B. Calendar day-start: the week/day time-grid opens at the user's
 *      day-start hour (default 06:00) with a "Day starts at" setting in
 *      both the week toolbar and Settings → Calendar.
 *   C. The Dashboard calendar's colour-coded per-type dots reach Court
 *      Mode (mini-calendar), ALOA Vox (triage date fields) and the
 *      My Diary | Firm Diary scopes — and My diary keeps items the viewer
 *      CREATED (the Nov 19 empty-diary report).
 *   D. Atrium lease-expiry automations surface on the Court Mode
 *      mini-calendar dots with their own distinct colour.
 *   E. Messages: the user's own bubbles are soft blue-gray, the founder
 *      speaks in deep legal navy, and the user can delete their own
 *      messages in the PracticePro Team / Support Channel thread.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

// ─── A. The verbatim Nigerian-legal STT prompt ──────────────────────────────
describe('Round 37 — A: the verbatim Nigerian-legal STT prompt is in the transcription chain', () => {
  const vc = read('convex/voiceCapture.ts');

  it('buildVerbatimPrompt carries the owner\'s notes prompt line for line', () => {
    expect(vc).toContain('You are a verbatim speech-to-text transcription engine for a Nigerian legal practice.');
    expect(vc).toContain('Transcribe EXACTLY what is spoken — word for word.');
    expect(vc).toContain('Preserve Nigerian names');
    expect(vc).toContain('Nigerian litigation vocabulary — transcribe these terms accurately:');
    // The exact mis-hearing guards the owner specified:
    expect(vc).toContain("never 'council'");
    expect(vc).toContain("never 'hearing of emotion'");
    expect(vc).toContain('motion ex parte');
    expect(vc).toContain('notice of preliminary objection, originating summons, originating motion');
    expect(vc).toContain('coram (the judge');
    expect(vc).toContain('FHC/L/CS/1234/2024, NICN/LA/45/2023, CA/L/123/2024, SC/234/2025');
    expect(vc).toContain('locus standi, lis pendens');
    // Product names (escaped as written in the source's double-quoted string):
    expect(vc).toContain('the assistant is \\"ALOA\\"');
    expect(vc).toContain('the voice-capture tool is \\"Vox\\"');
    expect(vc).toContain('\\"PracticePro\\", \\"DraftPro\\", \\"Atrium\\", \\"Vega\\"');
    // Pidgin + inaudible + return contract:
    expect(vc).toContain('transcribe the Pidgin phrasing — do not translate.');
    expect(vc).toContain('[inaudible]');
    expect(vc).toContain('Return ONLY the transcript text — no preamble, no commentary.');
  });

  it('is wired into the Gemini verbatim path, the diarizing path and the Whisper prompt param', () => {
    expect(vc).toContain('text: buildVerbatimPrompt(opts.continuationTail)');
    expect(vc).toContain('text: buildDiarizationTranscriptionPrompt(opts.continuationTail)');
    expect(vc).toContain('prompt: opts.continuationTail || LEGAL_STT_VOCABULARY_HINT');
  });
});

// ─── B. Calendar day-start ─────────────────────────────────────────────────
describe('Round 37 — B: the time-grid opens at the day-start hour (default 6 AM), user-configurable', () => {
  const prefs = read('src/utils/calendarPrefs.ts');
  const cal = read('src/components/CalendarView.tsx');
  const settings = read('src/components/settings/DisplaySettings.tsx');

  it('calendarPrefs defaults to 06:00 and clamps/persists + broadcasts the choice', () => {
    expect(prefs).toContain('DEFAULT_DAY_START_HOUR = 6');
    expect(prefs).toContain("practicepro_calendar_day_start_hour");
    expect(prefs).toContain('DAY_START_HOUR_EVENT');
  });

  it('CalendarView scrolls the week grid to the day-start hour on open', () => {
    expect(cal).toContain('40 + dayStartHour * 80 - 10');
    expect(cal).toContain("localViewMode !== 'week'");
    expect(cal).toContain('getCalendarDayStartHour');
    expect(cal).toContain('setCalendarDayStartHour');
  });

  it('the week toolbar carries a Day starts at control', () => {
    expect(cal).toContain('aria-label="Day starts at"');
    expect(cal).toContain('DAY_START_HOUR_OPTIONS');
  });

  it('Settings → Calendar exposes the same preference and stays in sync', () => {
    expect(settings).toContain('title="Calendar"');
    expect(settings).toContain('CalendarDayStartSetting');
    expect(settings).toContain('Day starts at');
    expect(settings).toContain('DAY_START_HOUR_EVENT');
  });
});

// ─── C/D. Colour-coded dots across Court Mode, Vox and the diary scopes ──────
describe('Round 37 — C: the Dashboard dots reach Court Mode and Vox; My diary keeps created items', () => {
  const mini = read('src/components/aloa/court/MiniCalendar.tsx');
  const briefing = read('src/components/aloa/court/MatterBriefing.tsx');
  const container = read('src/components/aloa/AloaCourtMode.tsx');
  const utils = read('src/components/aloa/courtModeUtils.ts');
  const triage = read('src/components/quickcapture/TriageCard.tsx');
  const quick = read('src/components/quickcapture/QuickCaptureView.tsx');

  it('the mini-calendar renders per-event-type colour dots (Dashboard grammar)', () => {
    expect(mini).toContain('getEventTypeColorClass');
    expect(mini).toContain('dotsForDay');
    expect(mini).toContain('eventTypeColor?: string');
    // one dot per distinct type, capped at four:
    expect(mini).toContain('.slice(0, 4)');
  });

  it('My diary keeps items the viewer created (the Nov 19 empty-diary fix)', () => {
    // ROUND 48: the ownership rule moved to the ONE tested predicate
    // (calendarEntryBelongsToViewer) — the mini-calendar delegates to it
    // instead of re-deriving the filter inline.
    expect(mini).toContain('calendarEntryBelongsToViewer(entry, viewerId, matterId)');
    expect(utils).toContain('entry.createdById === viewerId');
    expect(utils).toContain('created_by === ctx.viewerId');
    expect(utils).toContain('anyCreatedMine');
  });

  it('the briefing feeds every non-cancelled event (typed colours) + Atrium automations', () => {
    expect(briefing).toContain('eventTypes?: { name?: string; color?: string }[]');
    expect(briefing).toContain('atriumEvents?: CalendarEvent[]');
    expect(briefing).toContain('typeColorByName');
    expect(briefing).toContain('event.status !== "Cancelled"');
    // the Atrium lease-expiry dot is its own distinct colour:
    expect(briefing).toContain('isAtriumAuto ? "orange"');
    expect(container).toContain('computeAtriumVirtualEvents(coreState.properties || [])');
    expect(container).toContain('eventTypes={coreState.eventTypes || []}');
  });

  it('ALOA Vox: the triage card\'s date fields show the same colour-coded dots', () => {
    expect(triage).toContain('dateDots?: (dateISO: string) =>');
    expect(triage).toContain('const DateDots');
    expect(quick).toContain('calendarDateDots');
    expect(quick).toContain('dateDots={calendarDateDots}');
    expect(quick).toContain('computeAtriumVirtualEvents');
  });
});

// ─── E. Messages: bubble tiers + own-message deletion ──────────────────────
describe('Round 37 — E: bubble colours and own-message deletion in the Support Channel', () => {
  const view = read('src/components/MessagesView.tsx');
  const bubble = read('src/components/ui/ChatMessageBubble.tsx');
  const feedback = read('convex/feedback.ts');

  it('the user\'s own bubbles are the soft blue-gray tier', () => {
    expect(view).toContain('bg-sky-100/80 text-slate-900 border border-sky-200/80');
    expect(bubble).toContain('bg-sky-100/80 text-slate-900 border border-sky-200/80');
  });

  it('the founder bubble is the deep legal navy — the raw green is retired there', () => {
    expect(view).toContain('bg-blue-950 dark:bg-blue-950 border border-blue-800/60');
    expect(view).not.toContain('bg-emerald-900 dark:bg-emerald-950');
  });

  it('the user can delete their own support messages (root + replies), soft-delete server-side', () => {
    expect(feedback).toContain('export const deleteFeedbackMessage = mutation(');
    expect(feedback).toContain('replyTimestamp: v.optional(v.number())');
    expect(feedback).toContain('isDeleted: true');
    expect(feedback).toContain('userMessageDeletedAt');
    expect(feedback).toContain('You can only delete your own messages');
    // the UI wiring:
    expect(view).toContain('api.feedback.deleteFeedbackMessage');
    expect(view).toContain('handleDeleteSupportMessage');
    expect(view).toContain('You deleted this message.');
    expect(view).toContain("r.adminId !== 'system_auto_reply' && !r.isDeleted");
  });
});
