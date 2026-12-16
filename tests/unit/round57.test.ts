/**
 * ROUND 57 (owner spec 2026-12-09) — four-chunk source contract.
 *
 *  • CHUNK 1 — layered appeals: schema fields + by_parent index; the
 *    "Gone on Appeal" control in Edit Matter (who appealed, appellate
 *    court/tier, Appeal No, create-or-link actions, chain chips); Linked
 *    Matters navigation in Matter Details + the Court Mode briefing.
 *  • CHUNK 2 — Edit Matter accordions start collapsed except Case Details
 *    (when populated) or a deep-linked target section (opens alone).
 *  • CHUNK 3 — the Court Mode bottom dock button reads "Record"; the
 *    Notes accordion box spans edge-to-edge (-mx-3) in both states.
 *  • CHUNK 4 — high-contrast text/controls on the light/tan Vox cards.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('ROUND 57 — CHUNK 1: layered appeals, Appeal No, who appealed, Linked Matters', () => {
  it('the matters table carries the appeal-chain fields and a by_parent index', () => {
    const schema = read('convex/schema.ts');
    expect(schema).toContain('appealNumber: nullableString');
    expect(schema).toContain("appealType: nullableString,    // 'final' | 'interlocutory'");
    expect(schema).toContain("whoAppealed: nullableString,   // 'client' | 'opposing' | 'cross'");
    expect(schema).toContain('parentMatterId: nullableString');
    expect(schema).toContain('onAppeal: nullableBoolean');
    expect(schema).toContain('.index("by_parent", ["firmId", "parentMatterId"])');
  });

  it('the Matter type exposes the same fields', () => {
    const types = read('src/types.ts');
    expect(types).toContain('appealNumber?: string');
    expect(types).toContain('appealType?: string;   // \'final\' | \'interlocutory\'');
    expect(types).toContain('whoAppealed?: string;  // \'client\' | \'opposing\' | \'cross\'');
    expect(types).toContain('parentMatterId?: string');
    expect(types).toContain('onAppeal?: boolean');
  });

  it('Edit Matter carries the explicit "Gone on Appeal" control with create-or-link actions', () => {
    const form = read('src/components/forms/MatterForm.tsx');
    // The control itself.
    expect(form).toContain("'Gone on appeal?'");
    expect(form).toContain("'Further appeal from this court?'");
    expect(form).toContain('aria-label="Toggle appeal status"');
    // Who appealed / appellate court/tier / Appeal No / posture fields.
    expect(form).toContain('>Who Appealed</label>');
    expect(form).toContain('>Appellate Court / Tier</label>');
    expect(form).toContain('>Appeal Number</label>');
    expect(form).toContain('APPEAL_TYPE_OPTIONS.map');
    expect(form).toContain('APPEAL_WHO_OPTIONS.map');
    // Create or link the corresponding appellate matter.
    expect(form).toContain('Create appellate matter ({appealCourtChoice})');
    expect(form).toContain('handleCreateAppellateMatter');
    expect(form).toContain('handleLinkAppealMatter');
    expect(form).toContain('buildAppellateMatterDraft');
    // The appellate matter's own fields + originating link.
    expect(form).toContain('>Originating Matter</label>');
    // Chain chips navigation inside the form.
    expect(form).toContain('Linked matters (this chain)');
    // The submit writes the appeal fields.
    expect(form).toContain('matterData.appealNumber = formIsAppellate ? appealNumber.trim() : draftAppealNumber.trim()');
    expect(form).toContain('matterData.onAppeal = isEditing ? (goneOnAppeal || linkedChildren > 0) : false');
  });

  it('Matter Details shows the compact appeal toggle + the derived On-appeal marker', () => {
    const view = read('src/components/details/MatterDetailView.tsx');
    // Owner polish round (2026-12-16): the "LINKED MATTERS" strip is GONE —
    // the chain renders as compact toggle pills in the title row instead of
    // the stacked per-rung boxes.
    expect(view).not.toContain('>Linked matters</span>');
    expect(view).toContain('appealChainOf(matterData, matterState.matters)');
    expect(view).toContain('isOnAppeal(matterData, matterState.matters)');
    // The current file's number rides the title row verbatim (suit number on
    // the trial file, appeal number on the appellate file) — the old
    // "Appeal No:" prefix span is gone.
    expect(view).toContain('appealChipIdentifier(matterData)');
    expect(view).not.toContain('Appeal No: {matterData.appealNumber}');
    // The toggle pills navigate the chain.
    expect(view).toContain("navigateTo('matterDetail', chainMatter.id)");
  });

  it('the Court Mode briefing navigates the chain and shows the Appeal No / on-appeal line', () => {
    const briefing = read('src/components/aloa/court/MatterBriefing.tsx');
    expect(briefing).toContain('onOpenMatter?: (matterId: string) => void');
    expect(briefing).toContain('Appeal No: {matter.appealNumber}');
    expect(briefing).toContain('isOnAppeal(matter, matters)');
    expect(briefing).toContain('onOpenMatter(chainMatter.id)');
    const court = read('src/components/aloa/AloaCourtMode.tsx');
    expect(court).toContain('openMatter(matterId)');
    expect(court).toContain('openModal("editMatter", selectedMatter.id, { focusSection: "court" })');
  });
});

describe('ROUND 57 — CHUNK 2: Edit Matter accordions start collapsed (one exception)', () => {
  it('the initial state opens ONLY Case Details (when the matter has case details) or the targeted section', () => {
    const form = read('src/components/forms/MatterForm.tsx');
    // The focus target opens alone…
    expect(form).toContain('[focusTarget]: true,');
    // …the edit defaults keep everything else closed…
    expect(form).toContain('litigation: matterToEdit ? hasCaseDetails(matterToEdit) : false,');
    // …and the litigation fields load on ANY case detail, not just suit/court.
    expect(form).toContain('if (hasCaseDetails(matterToEdit)) {');
  });

  it('a deep-linked target suppresses the late litigation auto-open (that section stays the only one)', () => {
    const form = read('src/components/forms/MatterForm.tsx');
    expect(form).toContain('!focusTargetRef.current)');
  });
});

describe('ROUND 57 — CHUNK 3: Court Mode visibility, Record CTA, edge-to-edge Notes bar', () => {
  it('the bottom dock button reads "Record" (not "Record outcome")', () => {
    const briefing = read('src/components/aloa/court/MatterBriefing.tsx');
    const dock = briefing.slice(briefing.indexOf('dock={'), briefing.indexOf('</PaneLayout>'));
    expect(dock).toMatch(/Record\s*<\/Button>/);
    expect(dock).not.toContain('Record outcome');
  });

  it('the Notes accordion box spans edge-to-edge (-mx-3 cancels the pane body padding; px-5 keeps the text put)', () => {
    const accordions = read('src/components/aloa/court/BriefingAccordions.tsx');
    expect(accordions).toContain('"-mx-3 rounded-sm border border-hairline bg-white px-5 dark:border-zinc-800 dark:bg-zinc-900"');
    // All four briefing accordion boxes share the edge-to-edge treatment.
    expect(accordions.match(/EDGE_TO_EDGE_ACCORDION}/g)?.length).toBe(4);
  });

  it('case-detail matters surface in Court Mode without any voice note (shared predicate)', () => {
    const utils = read('src/components/aloa/courtModeUtils.ts');
    expect(utils).toContain('export function hasCaseDetails(');
    expect(utils).toContain('.filter(({ matter, hearings }) => hasCaseDetails(matter, hearings.length))');
  });
});

describe('ROUND 57 — CHUNK 4: high-contrast text & controls on light/tan Vox and action cards', () => {
  it('the tinted proposal cards use dark secondary text and strong-outline buttons', () => {
    const card = read('src/components/quickcapture/TriageCard.tsx');
    // The shared high-contrast outline override…
    expect(card).toContain('const CONTRAST_OUTLINE =');
    expect(card).toContain('!border-slate-400 !text-slate-900');
    // …applied to ALL five outline buttons: the new-matter "Link to
    // Existing Matter", contact "Save/Update Contact", property note
    // "Log Property Note", financial "Log Entry" and the tan courtroom
    // endorsement "Add adjourned date" buttons.
    expect(card.match(/CONTRAST_OUTLINE}/g)?.length).toBe(5);
    // Dark secondary metadata lines on the tinted cards.
    expect(card.match(/text-2xs text-slate-700 dark:text-zinc-300 mt-0\.5/g)?.length).toBeGreaterThanOrEqual(4);
    // The tan courtroom endorsement card: strong text + footer.
    expect(card).toContain('border-amber-300 bg-amber-50/60');
    expect(card).toContain('text-xs text-slate-800 dark:text-zinc-300">Suit No:');
    expect(card).toContain('text-amber-800 dark:text-amber-300 leading-snug');
    // Dismiss icons legible (slate-600, not slate-400).
    expect(card.match(/!text-slate-600 dark:text-zinc-400/g)?.length).toBeGreaterThanOrEqual(5);
    // No low-contrast dismiss icons left on the tinted cards.
    expect(card).not.toContain('!text-slate-400 dark:text-zinc-500 shrink-0');
  });

  it('courtroom detected-action rows and capture bars carry dark secondary text', () => {
    const detected = read('src/components/aloa/court/DetectedActionsList.tsx');
    expect(detected).toContain('className="block text-2xs text-body"');
    expect(detected).toContain('tracking-widest text-body">Detected actions');
    const capture = read('src/components/aloa/court/CourtCaptureBar.tsx');
    expect(capture).toContain('text-amber-700 dark:text-amber-400');
  });
});
