/**
 * UI polish rounds (owner specs: chip containment + the clean pill labels)
 * — source contract for the appeal-chain pills on BOTH surfaces:
 *
 *   1. Matter Detail view  — src/components/details/MatterDetailView.tsx
 *   2. ALOA pullout drawer — src/components/aloa/court/MatterBriefing.tsx
 *
 * Containment round (the earlier bug): the chips pinned their tier label and
 * Appeal No with `shrink-0` inside FIXED `max-w-[240px]`/`max-w-[200px]`
 * pills — flex children that cannot shrink make the pill's min-content
 * exceed its own cap, so `COURT OF APPEAL` + `CA/LAG/CV/1206/2026` spilled
 * past the card's right edge (and the drawer clipped the leading "C").
 * Fixed with `min-w-0` + `max-w-full` + `flex-wrap` + `break-words`.
 *
 * Clean-label round (this spec): the pill is the COURT RUNG + its
 * IDENTIFIER — `High Court · LSD/54321/2026`, `Court of Appeal ·
 * CA/LAG/CV/1206/2026` — through the pure helpers appealChipTier /
 * appealChipIdentifier. The matter title is NEVER repeated inside the pill
 * (it lives on the tooltip), there is no `(originating)` suffix, no
 * `State ` prefix, no `Appeal —` prefix, and no forced uppercase. The
 * active-toggle colour feedback and the containment grammar stay intact.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import {
  appealChipTier,
  appealChipIdentifier,
} from '../../src/utils/matterAppeals';
import type { Matter } from '../../src/types';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

// 2026-12-16 (owner brief §3 "Hit Targets"): px-3 py-1.5 — the pill grew to
// a ~30px touch target so a mis-tap never lands on the tab strip beneath.
const CHIP_CONTAINER = 'inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-full border px-3 py-1.5 text-2xs font-semibold transition-colors';
const TIER_SPAN = 'min-w-0 max-w-full break-words font-black opacity-80';
const IDENTIFIER_SPAN = 'min-w-0 max-w-full break-words font-mono opacity-75';

describe('clean pill labels — the pure helpers (matterAppeals)', () => {
  const make = (over: Partial<Matter>): Matter =>
    ({
      id: 'm', firmId: 'f', referenceNumber: 'R', title: 'Chinedu & Sons',
      type: 'Litigation', clientId: 'c', court: 'State High Court',
      judicialDivision: '', stage: 'Intake', stageLastUpdated: '',
      createdAt: '', status: 'Active', assignedUsers: [],
      ...over,
    }) as Matter;

  it('the trial-level tier reads as "High Court" — no "State", no "(originating)"', () => {
    expect(appealChipTier(make({ court: 'State High Court' }))).toBe('High Court');
    expect(appealChipTier(make({ court: 'State High Court (Commercial Division)' }))).toBe('High Court');
  });

  it('the appellate tiers keep their proper-case names', () => {
    expect(appealChipTier(make({ court: 'Court of Appeal' }))).toBe('Court of Appeal');
    expect(appealChipTier(make({ court: 'Supreme Court' }))).toBe('Supreme Court');
  });

  it('other courts keep their own names; the empty fallback stays honest', () => {
    expect(appealChipTier(make({ court: 'Federal High Court' }))).toBe('Federal High Court');
    expect(appealChipTier(make({ court: 'Magistrate Court' }))).toBe('Magistrate Court');
    expect(appealChipTier(make({ court: '' }))).toBe('Originating matter');
  });

  it('the identifier is the Appeal No for appellate matters, the Suit No for trial matters', () => {
    expect(
      appealChipIdentifier(make({ court: 'Court of Appeal', appealNumber: 'CA/LAG/CV/1206/2026', suitNumber: '' }))
    ).toBe('CA/LAG/CV/1206/2026');
    expect(
      appealChipIdentifier(make({ court: 'State High Court', appealNumber: '', suitNumber: 'LSD/54321/2026' }))
    ).toBe('LSD/54321/2026');
    expect(appealChipIdentifier(make({ court: 'State High Court' }))).toBe('');
  });
});

describe('clean pill labels + containment — Matter Detail view', () => {
  const view = read('src/components/details/MatterDetailView.tsx');

  it('the pills run on the clean helpers — never the verbose tier label', () => {
    expect(view).toContain('appealChipTier(chainMatter)');
    expect(view).toContain('appealChipIdentifier(chainMatter)');
    expect(view).not.toContain('appealTierLabel');
  });

  it('the pill renders tier · identifier with NO matter title inside it', () => {
    const chips = view.slice(view.indexOf('Linked matters'));
    // the separator + the mono identifier
    expect(chips).toContain('opacity-40" aria-hidden="true">·</span>');
    expect(chips).toContain('font-mono opacity-75">{appealChipIdentifier(chainMatter)}');
    // the tier span (proper case — no forced uppercase class)
    expect(chips).not.toContain('uppercase tracking-wide font-black');
    // the matter title never renders as chip TEXT — only the tooltip
    expect(chips).toContain('title={chainMatter.title}');
    expect(chips).not.toContain('{chainMatter.title}</span>');
  });

  it('every chip carries the containment container (min-w-0 + max-w-full + flex-wrap)', () => {
    expect(view).toContain('`' + CHIP_CONTAINER + ' ${');
  });

  it('no fixed pixel max-w remains and the active-toggle colour feedback survives', () => {
    expect(view).not.toContain('max-w-[240px]');
    expect(view).not.toContain('max-w-[200px]');
    expect(view).toContain(
      'border-primary-300 bg-primary-50 dark:border-primary-700 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300'
    );
  });

  it('the meta row and the Linked-matters row can shrink and never exceed their parent', () => {
    expect(view).toContain('flex items-center gap-2 mt-0.5 flex-wrap min-w-0 max-w-full');
    // 2026-12-16 (owner brief §3): the row carries mb-3 + pb-3 — the pill
    // row ENDS well above the tab strip (the nav below is mt-3), so clicking
    // a linked matter can never trigger a tab underneath, or vice versa.
    expect(view).toContain('mb-3 pb-3 flex flex-wrap items-center gap-2 min-w-0 max-w-full');
    expect(view).toContain('<nav className="mt-3 flex w-full overflow-x-auto');
  });
});

describe('clean pill labels + containment — ALOA pullout drawer (Court Mode briefing)', () => {
  const briefing = read('src/components/aloa/court/MatterBriefing.tsx');

  it('the pills run on the clean helpers — never the verbose tier label', () => {
    expect(briefing).toContain('appealChipTier(chainMatter)');
    expect(briefing).toContain('appealChipIdentifier(chainMatter)');
    expect(briefing).not.toContain('appealTierLabel');
  });

  it('the pill renders tier · identifier with NO matter title inside it (proper case)', () => {
    const chips = briefing.slice(briefing.indexOf('Appeal chain'));
    expect(chips).toContain('opacity-40" aria-hidden="true">·</span>');
    expect(chips).toContain('font-mono opacity-75">{appealChipIdentifier(chainMatter)}');
    expect(chips).not.toContain('font-black uppercase tracking-wide opacity-80');
    expect(chips).toContain('title={chainMatter.title}');
    expect(chips).not.toContain('{chainMatter.title}</span>');
  });

  it('every chip carries the SAME containment container as Matter Detail (consistent styling)', () => {
    expect(briefing).toContain('`' + CHIP_CONTAINER + ' ${');
  });

  it('no fixed pixel max-w remains and the active-toggle colour feedback survives', () => {
    expect(briefing).not.toContain('max-w-[200px]');
    expect(briefing).not.toContain('max-w-[240px]');
    expect(briefing).toContain(
      'border-primary-300 bg-primary-50 text-primary-700 dark:border-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
    );
  });

  it('the appeal-chain row can shrink and never exceeds the briefing card', () => {
    expect(briefing).toContain('mt-2 flex flex-wrap items-center gap-1.5 min-w-0 max-w-full');
  });
});

describe('clean chain rows — the Edit Matter form', () => {
  const form = read('src/components/forms/MatterForm.tsx');

  it('the chain rows use the clean tier + identifier (no verbose labels)', () => {
    expect(form).toContain('appealChipTier(chainMatter)');
    expect(form).toContain('appealChipIdentifier(chainMatter)');
    expect(form).not.toContain('appealTierLabel');
  });
});
