/**
 * aloaTopRowStandard.test.ts — ROUND 45 pins (2026-12-02).
 *
 * The owner's directives on the ALOA experience (screenshots
 * pasted_image_1796152201707 / 312586 / 218908):
 *   1. "ensure that Vox always appears dead center" — the top row is a
 *      [1fr | auto | 1fr] grid (equal side columns → the segmented pill
 *      sits at the panel's exact center) AND the segments are equal-width
 *      (equalSegments) so "Vox" is dead-center inside the pill;
 *   2. "let's have the settings at the top … so that the settings will
 *      always rest there" — the ⚙ (ALOA settings menu) lives in the top
 *      row beside Close, mounted in EVERY mode;
 *   3. "let's get rid of this [second header]" — the embedded Vox pane's
 *      compact header (the pulsating Vox box strip) renders NOTHING when
 *      embedded; the standalone surface keeps its own header;
 *   4. "we're going to remove that little strip [that says Court Mode]" —
 *      the Court pane renders NO header at the diary root (the panel's
 *      top row already says which pane is active); the inner views keep
 *      their Back+title header.
 * Source-contract pins (the established pattern — see
 * documentPreviewFullscreen.test.ts): read the component source and pin
 * the structural grammar.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

const read = (rel: string): string =>
  readFileSync(resolvePath(process.cwd(), rel), 'utf8');

const aloaPanel = read('src/components/aloa/AloaPanel.tsx');
const quickCapture = read('src/components/quickcapture/QuickCaptureView.tsx');
const courtMode = read('src/components/aloa/AloaCourtMode.tsx');
const segmented = read('src/components/aloa/court/SegmentedToggle.tsx');

describe('ALOA top row — dead center + settings always resting', () => {
  it('is a three-column grid with EQUAL side columns (1fr | auto | 1fr)', () => {
    // Equal fractions on both sides ⇒ the auto middle column is centered
    // on the row's exact midpoint regardless of side-slot widths.
    expect(aloaPanel).toContain('grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]');
  });

  it('the segmented control opts into equal-width segments', () => {
    expect(aloaPanel).toMatch(/<SegmentedToggle[\s\S]*?equalSegments/);
    // The primitive implements it: flex-1 segments.
    expect(segmented).toContain('equalSegments');
    expect(segmented).toContain('flex-1');
  });

  it('the ⚙ settings rests in the top row (before Close), in every mode', () => {
    // The settings button lives between the segmented control and Close —
    // i.e. inside the top-row's right grid cell, rendered unconditionally
    // (NOT gated on `mode === ...`). PRODUCT BOUNDARY: its label comes from
    // the naming authority (ARIA on pure Atrium, ALOA on legal) — never a
    // hardcoded product string.
    expect(aloaPanel).toMatch(
      /aria-label=\{`\$\{assistantName\} settings`\}[\s\S]{0,8400}?aria-label="Close"/
    );
    // And it opens the shared portal Menu (never clipped by the panel's
    // overflow-hidden).
    expect(aloaPanel).toMatch(/<Menu[\s\S]*?ariaLabel=\{`\$\{assistantName\} settings`\}/);
  });

  it('Quiet Mode state is pushed down to the Vox pane (whisperModeOverride)', () => {
    expect(aloaPanel).toContain('whisperModeOverride={whisperMode}');
    expect(quickCapture).toContain('whisperModeOverride');
  });
});

describe('the embedded Vox pane — second header REMOVED', () => {
  it('renders its <header> ONLY when standalone (!embedded)', () => {
    // The whole header block (pulsating Vox box + old ⚙) is gated behind
    // !embedded — inside the ALOA panel the stage starts directly below
    // the panel's one top row.
    expect(quickCapture).toMatch(/\{!embedded && \(\s*<header/);
  });

  it('the panel passes the tips opener down (registerOpenTips)', () => {
    expect(aloaPanel).toContain('registerOpenTips={registerOpenTips}');
    expect(quickCapture).toContain('registerOpenTips');
  });
});

describe('the Court pane — "Court Mode" strip removed at the diary root', () => {
  it('renders its inner header ONLY for the inner views (view !== "diary")', () => {
    expect(courtMode).toMatch(/\{view !== "diary" \? \(\s*<header/);
    // The redundant root title is gone from the render path: the h1 only
    // appears inside the conditional header.
    expect(courtMode).toMatch(/view === "compose" \? "Record outcome" : view === "matter"/);
  });
});
