/**
 * ROUND 49 (owner spec 2026-12-03, image_cddce7) — ALOA Court Mode / Vox /
 * Endorsements intelligence.
 *
 * Pins:
 *  • Intent detection & routing: dictated registry-search / follow-up notes
 *    classify as CASE NOTES (never blindly saved as Endorsements); mixed
 *    input stays an endorsement with the follow-ups as separate items.
 *  • Bullet / hyphen formatting for tasks & action items (one per line).
 *  • "Save Case Notes & Add to Diary" + the Vox bridge from Court Mode.
 *  • "Convert to Case Note" on saved endorsements (no re-recording).
 *  • Dictation grounding rules (no hallucinated court divisions).
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

import {
  classifyCourtIntent,
  formatActionItemsAsBullets,
  formatCaseNoteJacket,
  caseNoteFromEndorsementJacket,
  buildOutcomePlan,
  formatEndorsementJacket,
} from '../../src/components/aloa/courtModeUtils';
import type { Matter } from '../../src/types';

const matter = {
  id: 'm1',
  title: 'Chinedu and Sons',
  suitNumber: 'LD/1589/2026',
  court: 'Lagos High Court',
  assignedUsers: ['user_1'],
  specialtyData: { firmRepresentingRole: 'Claimant' },
  parties: [{ id: 'p1', name: 'Chinedu and Sons', role: 'Claimant' }],
} as unknown as Matter;

const OWNER_EXAMPLE =
  'Check up on when it came up last. Conduct a registry search at the appeals section and the commercial division of the courts. Obtain the appeal number.';

describe('ROUND 49 — intent detection & routing (pure)', () => {
  it('the owner\'s registry-search passage routes as a CASE NOTE, not an endorsement', () => {
    expect(classifyCourtIntent(OWNER_EXAMPLE)).toBe('case_note');
  });

  it('registry-search fragments alone are case notes', () => {
    expect(classifyCourtIntent('Check up on when it came up last')).toBe('case_note');
    expect(classifyCourtIntent('Conduct a registry search at the appeals section')).toBe('case_note');
    expect(classifyCourtIntent('Obtain the appeal number')).toBe('case_note');
    expect(classifyCourtIntent('Follow up on the commercial division filing')).toBe('case_note');
  });

  it('courtroom outcomes stay endorsements (mixed input included)', () => {
    expect(classifyCourtIntent('The matter came up and was adjourned to the 4th of December 2026.')).toBe('endorsement');
    expect(classifyCourtIntent('Ruling was delivered in favour of the Claimant.')).toBe('endorsement');
    expect(classifyCourtIntent('Plea was taken and the charge was read to the Defendants.')).toBe('endorsement');
    // MIXED: outcome + follow-ups → endorsement (follow-ups extracted separately).
    expect(classifyCourtIntent(
      'The matter came up and was adjourned to the 4th of December 2026. Also check up on when it came up last and obtain the appeal number.',
    )).toBe('endorsement');
    expect(classifyCourtIntent('')).toBe('endorsement');
  });
});

describe('ROUND 49 — bullet / hyphen formatting for action items (pure)', () => {
  it('every action item renders on its own "- " line — never a run-on paragraph', () => {
    const text = formatActionItemsAsBullets([
      'Check up on when it came up last',
      'Conduct a registry search at the appeals section',
      'Obtain the appeal number',
    ]);
    const lines = text.split('\n');
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(line.startsWith('- ')).toBe(true);
    expect(lines[1]).toBe('- Conduct a registry search at the appeals section');
    // Blank / whitespace entries never produce empty bullets.
    expect(formatActionItemsAsBullets(['', '   ', 'Task']).split('\n')).toHaveLength(1);
  });

  it('the case-note jacket keeps sections separated with vertical spacing + bulleted action items', () => {
    const jacket = formatCaseNoteJacket({
      matter,
      viewerName: 'Chigozie Ubah',
      bodyText: 'Registry search pending at the appeals section.',
      nowISO: '2026-12-04T09:00:00.000Z',
      actionItems: ['Check up on when it came up last', 'Obtain the appeal number'],
      nextDate: { dateISO: '2026-12-10', timeHHmm: '09:00', purpose: 'Hearing' as any, source: 'manual' as const },
    });
    expect(jacket).toContain('Date: 04/12/2026');
    expect(jacket).toContain('Case Notes:');
    expect(jacket).toContain('Registry search pending at the appeals section.');
    expect(jacket).toContain('Action Items:\n- Check up on when it came up last\n- Obtain the appeal number');
    expect(jacket).toContain('Next Adjourned Date: 10/12/2026 — For Hearing');
    // Sections are separated by blank lines.
    expect(jacket).toContain('\n\nCase Notes:');
    expect(jacket).toContain('\n\nAction Items:');
    expect(jacket).toContain('\n\nNext Adjourned Date:');
  });

  it('buildOutcomePlan saves a case note (type "user") as the case-note jacket with bullets', () => {
    const plan = buildOutcomePlan(
      {
        matterId: 'm1',
        noteType: 'user',
        text: 'Registry search pending at the appeals section.',
        nextDate: null,
        addToDiary: true,
        setAsMatterNextDate: true,
      },
      {
        matter,
        events: [],
        viewerId: 'user_1',
        viewerName: 'Chigozie Ubah',
        eventTypeNames: ['Court Hearing', 'Meeting'],
        nowISO: '2026-12-04T09:00:00.000Z',
        actionItems: ['Obtain the appeal number'],
      },
    );
    expect(plan.note.type).toBe('user');
    expect(plan.note.title).toContain('Note — Chinedu and Sons');
    expect(plan.note.content).toContain('Case Notes:');
    expect(plan.note.content).toContain('Action Items:\n- Obtain the appeal number');
    // No date on the draft → note only, diary/matter untouched.
    expect(plan.event).toBeNull();
    expect(plan.matterPatch).toBeNull();
    expect(plan.skipReasons).toContain('no_date');
  });

  it('the endorsement jacket is unchanged for noteType "endorsement" (no regression)', () => {
    const plan = buildOutcomePlan(
      { matterId: 'm1', noteType: 'endorsement', text: 'The matter came up.', nextDate: null, addToDiary: true, setAsMatterNextDate: true },
      { matter, events: [], viewerId: 'user_1', viewerName: 'Chigozie Ubah', eventTypeNames: ['Court Hearing'], nowISO: '2026-12-04T09:00:00.000Z' },
    );
    expect(plan.note.content).toBe(
      formatEndorsementJacket({ matter, viewerName: 'Chigozie Ubah', bodyText: 'The matter came up.', nowISO: '2026-12-04T09:00:00.000Z', nextDate: null }),
    );
  });
});

describe('ROUND 49 — Convert to Case Note (pure relabel, no re-recording)', () => {
  it('the endorsement jacket relabels deterministically — words never change', () => {
    const jacket = formatEndorsementJacket({
      matter,
      viewerName: 'Chigozie Ubah',
      bodyText: 'The matter came up and was adjourned.',
      nowISO: '2026-12-04T09:00:00.000Z',
      nextDate: null,
    });
    const caseNote = caseNoteFromEndorsementJacket(jacket);
    expect(caseNote).toContain('Case Notes:\nThe matter came up and was adjourned.');
    expect(caseNote).not.toContain('Endorsement:');
    expect(caseNote).toContain('Date: 04/12/2026');
    expect(caseNote).toContain('Appearances:');
  });
});

describe('ROUND 49 — Court Mode composer + Vox bridge (source contracts)', () => {
  const composer = read('src/components/aloa/court/OutcomeComposer.tsx');
  const aloaCourtMode = read('src/components/aloa/AloaCourtMode.tsx');
  const aloaPanel = read('src/components/aloa/AloaPanel.tsx');
  const quickCapture = read('src/components/quickcapture/QuickCaptureView.tsx');
  const teamDiscussion = read('src/components/details/TeamDiscussionTab.tsx');
  const voiceCapture = read('convex/voiceCapture.ts');
  const useOutcomeSave = read('src/components/aloa/court/useOutcomeSave.ts');

  it('the composer exposes the Endorsement | Case Note segmented control with classifier suggestion', () => {
    expect(composer).toContain('classifyCourtIntent(text)');
    expect(composer).toContain('value === "endorsement" ? "Endorsement" : "Case Note"');
    expect(composer).toContain('setNoteTypeTouched(true)');
    expect(composer).toContain('Suggested — registry search / follow-up');
  });

  it('"Save Case Notes & Add to Diary" is the case-note CTA in Court Mode', () => {
    expect(composer).toContain('"Save Case Notes & Add to Diary"');
    expect(composer).toContain('"Save Case Notes"');
    expect(composer).toContain('"Save endorsement"');
    expect(composer).toContain('case-note jacket as');
    // The save pipeline threads the extracted action items into the jacket.
    expect(useOutcomeSave).toContain('actionItems');
  });

  it('case notes land on the Notes surface, never in Endorsements', () => {
    expect(composer).toContain("Saves to the matter's Notes surface");
    // useOutcomeSave passes the type straight through to handleAddMatterNote.
    expect(useOutcomeSave).toContain('plan.note.type');
  });

  it('"Open in Vox with Context" bridges Court Mode → Vox with the draft text', () => {
    // ALOA OVERHAUL (2026-12-21): the untyped handoff string is now the typed
    // AloaHandoff contract — same bridge, but the matter actually open in the
    // composer travels with it (not the stale panelInitialMatterId), the text
    // is bounded, and the Vox pane knows where to return.
    expect(composer).toContain('onOpenInVox');
    expect(composer).toContain('Open in Vox →');
    expect(composer).toContain('onOpenInVox(text, matter.id, matter.title)');
    expect(aloaCourtMode).toContain('onOpenInVox={onOpenInVox ?? ((seedText: string, matterId: string, matterTitle: string) => {})}');
    // The panel switches tabs carrying the TYPED handoff and renders the card.
    expect(aloaPanel).toContain("sourceMode: 'court'");
    expect(aloaPanel).toContain("destinationMode: 'vox'");
    expect(aloaPanel).toContain('returnTo: \'court\',');
    expect(aloaPanel).toContain("setMode('capture')");
    expect(quickCapture).toContain('handoff?: AloaHandoff | null');
    expect(quickCapture).toContain('describeHandoff(handoff)');
    expect(quickCapture).toContain('Copy');
  });

  it('"Ask ALOA →" hands the open matter to the Ask pane through the typed contract', () => {
    expect(composer).toContain('onAskAloa(');
    expect(composer).toContain('Ask ALOA →');
    expect(aloaPanel).toContain("destinationMode: 'ask'");
    expect(aloaPanel).toContain("setMode('chat')");
    // Ask consumes it: pre-fills the composer + injects the matter entity.
    const aloaChat = read('src/components/aloa/AloaChat.tsx');
    expect(aloaChat).toContain("handoff.destinationMode !== 'ask'");
    expect(aloaChat).toContain("entityType: 'matter'");
    expect(aloaChat).toContain('onHandoffConsumed?.()');
  });

  it('Vox → Ask rides the same contract from the triage card', () => {
    const triage = read('src/components/quickcapture/TriageCard.tsx');
    expect(triage).toContain('onAskAloa?: (text: string) => void');
    expect(triage).toContain('Ask ALOA');
    expect(quickCapture).toContain("sourceMode: 'vox'");
    expect(quickCapture).toContain("destinationMode: 'ask'");
    expect(quickCapture).toContain('captureId: qc.capture?.clientLocalId');
  });

  it('the Endorsements tab exposes one-click "Convert to Case Note"', () => {
    expect(teamDiscussion).toContain('onConvertToCaseNote');
    expect(teamDiscussion).toContain('caseNoteFromEndorsementJacket(note.content');
    expect(teamDiscussion).toContain('Converted an endorsement to a case note');
  });

  it('the dictation formatting engine carries the grounding rules (no hallucinated divisions)', () => {
    // Rule 6b — court divisions / sections / registries are NEVER substituted
    // or invented; the anti-corruption example from the owner's report is the
    // pinned counter-example.
    expect(voiceCapture).toContain('GROUNDING OF COURT STRUCTURE');
    expect(voiceCapture).toContain('If the lawyer said "appeals section" it stays "appeals section"');
    expect(voiceCapture).toContain('never rewrite "appeals section and commercial division" as "anti-corruption division"');
    // Rule 6c — uncertain proper nouns are flagged, never silently rewritten.
    expect(voiceCapture).toContain('append "(?)"');
  });
});

describe('ROUND 49 — calendar week-view scroll architecture (owner spec, image_cd7be4/cd7bff)', () => {
  const calendarView = read('src/components/CalendarView.tsx');

  it('ONE scroll container — the nested overflow-x-auto day-columns wrapper is GONE', () => {
    // The pre-Round-49 bug: overflow-x-auto on the day-columns wrapper
    // computed overflow-y to auto → a SECOND nested vertical scrollbar, while
    // the per-column sticky headers bound to the non-scrolling inner box.
    const weekBranch = calendarView.split('WEEK / DAY VIEW')[1] ?? '';
    // (The ROUND 49 comment explains the old bug and mentions the old class
    // by name — assert no live CLASS USAGE remains.)
    expect(weekBranch).not.toMatch(/className="[^"]*overflow-x-auto/);
    expect(weekBranch).toContain('flex-1 overflow-auto custom-scrollbar relative overscroll-contain pb-14 md:pb-0');
  });

  it('the day/date header row is pinned above the single scroll flow', () => {
    expect(calendarView).toContain('sticky top-0 z-40 flex bg-white dark:bg-zinc-900/95 backdrop-blur-sm border-b');
    // The corner cell is also sticky-left so the time gutter never slides
    // under the day headers during horizontal scroll.
    expect(calendarView).toContain('sticky left-0 z-30 w-10 sm:w-14 flex-shrink-0 bg-white dark:bg-zinc-900/95 border-r');
    // Wrapper: min-w-max keeps the pinned header row and the body row at
    // identical widths by construction.
    expect(calendarView).toContain('flex flex-col min-w-max');
    expect(calendarView).toContain('flex h-[1920px]');
  });

  it('in-column hour math dropped the +40 header offset (the header moved above the columns)', () => {
    expect(calendarView).toContain('style={{ top: i * 80 }}');
    expect(calendarView).not.toContain('style={{ top: (i * 80) + 40 }}');
    expect(calendarView).toContain("(new Date().getHours() * 80) + (new Date().getMinutes() / 60 * 80);");
    expect(calendarView).not.toContain('mt-10 h-full');
  });

  it('the day-start auto-scroll formula keeps the pinned header in its math (round 37 pin intact)', () => {
    expect(calendarView).toContain('40 + dayStartHour * 80 - 10');
  });
});
