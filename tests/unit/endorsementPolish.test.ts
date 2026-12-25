import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import {
  displayEndorsementBody,
  parseEndorsementFollowUps,
  toggleFollowUpInContent,
} from '../../src/utils/endorsementFollowUps';

/**
 * Post-Round-6 polish round (owner spec 2026-12-16) — the Endorsements /
 * Notes surface: honest appearances, the single-source-of-truth display,
 * the Endorsements | Notes switcher, editable note headings, the full
 * adjourned pill and the folded completed follow-ups. Pure-function tests
 * + source-scan pins, so the round's rules cannot regress silently.
 */
const read = (rel: string): string => readFileSync(resolve(__dirname, '../..', rel), 'utf-8');

describe('Polish §4 — displayEndorsementBody: the body never duplicates the interactive controls', () => {
  it('strips a plain-text NEXT ADJOURNED DATE line (any casing) — the pill owns it', () => {
    const out = displayEndorsementBody(
      'Date: 04/12/2026\n\nAppearances:\n- Ada Uzo for the Claimant\n- Defendant — representation unrecorded\n\nEndorsement:\nMatter came up. Adjourned.\n\nNEXT ADJOURNED DATE: 4 January 2027 — Mention',
    );
    expect(out).toContain('Matter came up. Adjourned.');
    expect(out).not.toContain('NEXT ADJOURNED DATE');
    expect(out).not.toContain('4 January 2027');
  });

  it('strips the jacket-style "Next Adjourned Date:" line too', () => {
    const out = displayEndorsementBody(
      'Endorsement:\nMatter came up.\n\nNext Adjourned Date: 04/01/2027 — For Hearing',
    );
    expect(out).toContain('Matter came up.');
    expect(out).not.toContain('Next Adjourned Date');
  });

  it('strips FOLLOW-UP: sections and raw checklist lines — the checkboxes own them', () => {
    const out = displayEndorsementBody(
      'Endorsement:\nMatter came up. Adjourned.\n\nFOLLOW-UP:\n- [ ] File brief of arguments\n- [x] Serve the process\n- Plain bullet follow-up\n\nThe counsel requested costs.',
    );
    expect(out).toContain('Matter came up. Adjourned.');
    expect(out).toContain('The counsel requested costs.');
    expect(out).not.toContain('FOLLOW-UP');
    expect(out).not.toContain('[ ]');
    expect(out).not.toContain('[x]');
    expect(out).not.toContain('Plain bullet follow-up');
  });

  it('keeps the paragraph separator between body and a paragraph after the follow-up block', () => {
    const out = displayEndorsementBody(
      'Endorsement:\nMatter came up.\n\nFOLLOW-UP:\n- [ ] File brief\n\nThe counsel requested costs.',
    );
    expect(out).toBe('Endorsement:\nMatter came up.\n\nThe counsel requested costs.');
  });

  it('leaves non-endorsement bodies byte-for-byte (the raw record is only re-displayed for endorsements)', () => {
    const raw = 'Endorsement:\nBody.\n\nNEXT ADJOURNED DATE: 4 January 2027 — Mention';
    // The helper itself is endorsement-shaped by contract; a body with no
    // follow-up/adjourned material comes back unchanged.
    expect(displayEndorsementBody('Just a body line.')).toBe('Just a body line.');
    expect(displayEndorsementBody('')).toBe('');
    expect(displayEndorsementBody(raw)).not.toContain('NEXT ADJOURNED');
  });
});

describe('Polish §5 — toggling a follow-up never duplicates it', () => {
  it('ticking writes [x] in the record; the display copy hides the literal mark', () => {
    const content = 'Endorsement:\nBody.\n\nFOLLOW-UP:\n- [ ] File brief of arguments';
    const ticked = toggleFollowUpInContent(content, 4, true);
    expect(ticked).toContain('- [x] File brief of arguments');
    // one interactive item — and the display body carries no [x] duplicate
    expect(parseEndorsementFollowUps(ticked)).toHaveLength(1);
    expect(displayEndorsementBody(ticked)).not.toContain('[x]');
  });

  it('unticking restores the active line — still exactly one item', () => {
    const ticked = 'Endorsement:\nBody.\n\nFOLLOW-UP:\n- [x] File brief of arguments';
    const unticked = toggleFollowUpInContent(ticked, 4, false);
    expect(unticked).toContain('- [ ] File brief of arguments');
    expect(parseEndorsementFollowUps(unticked)).toHaveLength(1);
  });
});

describe('Polish §3/§4/§5 — the Endorsements surface (source pins)', () => {
  it('carries the Endorsements | Notes switcher with each surface\u2019s own creation trigger on one row', () => {
    const tab = read('src/components/details/TeamDiscussionTab.tsx');
    expect(tab).toContain("activeSurface, setActiveSurface");
    expect(tab).toContain('aria-selected={surface === \'endorsements\'}');
    expect(tab).toContain('aria-selected={surface === \'notes\'}');
    expect(tab).toMatch(/role="tab"\s+aria-selected=\{surface === 'endorsements'\}/);
    expect(tab).toMatch(/role="tab"\s+aria-selected=\{surface === 'notes'\}/);
    expect(tab).toContain('New Endorsement');
    expect(tab).toContain('New Note');
    // one non-wrapping row for the switcher + trigger
    expect(tab).toContain('flex items-center justify-between gap-2 mb-4');
    expect(tab).toContain('min-w-0 flex-nowrap');
  });

  it('note headings edit alongside the body in edit mode', () => {
    const tab = read('src/components/details/TeamDiscussionTab.tsx');
    expect(tab).toContain('const [editTitle, setEditTitle] = useState(note.title');
    expect(tab).toContain('label="Heading"');
    expect(tab).toContain('title: note.type === \'endorsement\' ? note.title : (editTitle.trim() || note.title)');
  });

  it('the adjourned pill shows the full date with year and purpose', () => {
    const tab = read('src/components/details/TeamDiscussionTab.tsx');
    expect(tab).toContain('const fullDateOf =');
    expect(tab).toContain('Next Adjourned: {adjournedPillLabel}');
    expect(tab).toContain('month: \'long\', year: \'numeric\'');
    expect(tab).toContain('matterNextAdjournedPurpose');
  });

  it('completed follow-ups fold with a green checkmark; untick restores cleanly', () => {
    const tab = read('src/components/details/TeamDiscussionTab.tsx');
    expect(tab).toContain('activeFollowUps');
    expect(tab).toContain('doneFollowUps');
    expect(tab).toContain('Completed ({doneFollowUps.length})');
    expect(tab).toContain('bg-emerald-500 border-emerald-500');
    // the literal [x] indicator is never displayed in the task row
    expect(tab).not.toContain('{`[x] ${item.text}`}');
  });

  it('appearances never assume absence — unrecorded is the honest label', () => {
    const utils = read('src/components/aloa/courtModeUtils.ts');
    expect(utils).toContain('representation unrecorded');
    expect(utils).not.toContain('absent / unrepresented');
  });
});
