/**
 * UI polish round (owner spec: appeal switcher/badge containment) —
 * source contract for the appeal-chain chips on BOTH surfaces:
 *
 *   1. Matter Detail view  — src/components/details/MatterDetailView.tsx
 *   2. ALOA pullout drawer — src/components/aloa/court/MatterBriefing.tsx
 *
 * The bug: the chips pinned their tier label and Appeal No with `shrink-0`
 * inside a fixed `max-w-[240px]` (detail) / `max-w-[200px]` (drawer) pill, so
 * `COURT OF APPEAL` + `CA/LAG/CV/1206/2026` could not shrink — the text
 * spilled past the pill's (and the card's) right edge in Matter Detail, and
 * in the narrow ALOA drawer the leading "C" clipped on the left edge while
 * the rest spilled right (the drawer itself is `overflow-hidden`).
 *
 * The fix, pinned here: `min-w-0` + `max-w-full` on the flex wrappers AND
 * the pill, `flex-wrap` + `break-words` INSIDE the pill so long court names
 * and appeal numbers wrap or truncate within the box, the active-toggle
 * colour feedback untouched, and NO fixed max-w left on either surface.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

const CHIP_CONTAINER = 'inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-full border px-2 py-1 text-2xs font-semibold transition-colors';

describe('appeal chain chip containment — Matter Detail view', () => {
  const view = read('src/components/details/MatterDetailView.tsx');

  it('the header meta row and the Linked-matters row can shrink and never exceed their parent', () => {
    // The reference/Appeal-No/on-appeal row.
    expect(view).toContain('flex items-center gap-2 mt-0.5 flex-wrap min-w-0 max-w-full');
    // The chain row itself.
    expect(view).toContain('mb-2 flex flex-wrap items-center gap-1.5 min-w-0 max-w-full');
  });

  it('the Appeal No line and the on-appeal badge wrap instead of overflowing', () => {
    expect(view).toContain(
      'text-2xs font-mono text-amber-700 dark:text-amber-400 min-w-0 max-w-full break-words'
    );
    expect(view).toContain('rounded-full px-2 py-0.5 min-w-0 max-w-full');
  });

  it('every chain chip carries the containment container (min-w-0 + max-w-full + flex-wrap)', () => {
    expect(view).toContain('`' + CHIP_CONTAINER + ' ${');
  });

  it('the tier label and Appeal No wrap INSIDE the pill — no shrink-0 floors left', () => {
    const chips = view.slice(view.indexOf('Linked matters'));
    const tier = 'min-w-0 max-w-full break-words uppercase tracking-wide font-black opacity-80';
    const appealNo = 'min-w-0 max-w-full break-words font-mono opacity-75';
    expect(chips).toContain(tier);
    expect(chips).toContain(appealNo);
    // The three spans are shrinkable: no shrink-0 remains between the chip
    // container and the closing </Button>.
    const buttonBlock = chips.slice(chips.indexOf(CHIP_CONTAINER), chips.indexOf('</Button>'));
    expect(buttonBlock).not.toContain('shrink-0');
    // The matter title still truncates gracefully (ellipsis + tooltip).
    expect(chips).toContain('min-w-0 max-w-full truncate');
  });

  it('no fixed pixel max-w remains on the detail chips (they cap at the parent, not 240px)', () => {
    expect(view).not.toContain('max-w-[240px]');
    expect(view).not.toContain('max-w-[200px]');
  });

  it('the active-toggle colour feedback survives the containment change', () => {
    expect(view).toContain(
      'border-primary-300 bg-primary-50 dark:border-primary-700 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300'
    );
  });
});

describe('appeal chain chip containment — ALOA pullout drawer (Court Mode briefing)', () => {
  const briefing = read('src/components/aloa/court/MatterBriefing.tsx');

  it('the appeal-chain row can shrink and never exceeds the briefing card', () => {
    expect(briefing).toContain('mt-2 flex flex-wrap items-center gap-1.5 min-w-0 max-w-full');
  });

  it('every chain chip carries the SAME containment container as Matter Detail (consistent styling)', () => {
    expect(briefing).toContain('`' + CHIP_CONTAINER + ' ${');
  });

  it('the tier label and Appeal No wrap INSIDE the pill — the leading "C" can never clip', () => {
    const chips = briefing.slice(briefing.indexOf('Appeal chain'));
    expect(chips).toContain('min-w-0 max-w-full break-words font-black uppercase tracking-wide opacity-80');
    expect(chips).toContain('min-w-0 max-w-full break-words font-mono opacity-75');
    expect(chips).toContain('min-w-0 max-w-full truncate');
    const buttonBlock = chips.slice(chips.indexOf(CHIP_CONTAINER), chips.indexOf('</Button>'));
    expect(buttonBlock).not.toContain('shrink-0');
  });

  it('no fixed pixel max-w remains on the drawer chips (they cap at the card, not 200px)', () => {
    expect(briefing).not.toContain('max-w-[200px]');
    expect(briefing).not.toContain('max-w-[240px]');
  });

  it('the active-toggle colour feedback survives the containment change', () => {
    expect(briefing).toContain(
      'border-primary-300 bg-primary-50 text-primary-700 dark:border-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
    );
  });
});
