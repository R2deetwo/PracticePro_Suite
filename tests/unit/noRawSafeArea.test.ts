import { readdirSync, readFileSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * APK layout program — inset-architecture lint tests (Phase 4.2, 2026-11-29).
 *
 * Two grep-level guards that keep the Phase 1/2 architecture from regressing:
 *
 * 1. NO RAW env(safe-area-inset-*) in the ALOA family or the PDF viewer.
 *    Raw env() resolves to 0 on WebViews < 140 (most Nigerian-market
 *    Transsion/Tecno builds), silently dropping the safe-area floor. Every
 *    inset must flow through the index.css pipeline variables
 *    (--safe-top/--safe-bottom = max(env, --native-safe-*)) — either via the
 *    pt-safe/pb-safe utilities or arbitrary classes like pb-[max(1rem,var(--safe-bottom))].
 *    index.css itself is the ONE place env() may appear.
 *
 * 2. NO sticky bottom-0 docks in the Court views. Sticky-inside-scroller is
 *    fragile on Android WebViews (resize, keyboard, overscroll) and let the
 *    endorsement content paint beneath/around the Record-outcome dock
 *    (owner report S2). Docks are PaneLayout flex-shrink-0 SIBLINGS after
 *    the scroller — never children of it.
 */
const root = resolve(__dirname, '../..');

const read = (rel: string): string => readFileSync(join(root, rel), 'utf-8');

const walk = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, dir))) {
    const rel = `${dir}/${entry}`;
    if (statSync(join(root, rel)).isDirectory()) {
      out.push(...walk(rel));
    } else if (entry.endsWith('.tsx') || entry.endsWith('.ts')) {
      out.push(rel);
    }
  }
  return out;
};

describe('APK layout — inset pipeline lint (Phase 4.2)', () => {
  const guarded = [
    ...walk('src/components/aloa'),
    ...walk('src/components/quickcapture'),
    'src/components/documents/PdfViewer.tsx',
  ];

  it('zero raw env(safe-area-inset-*) in aloa/, quickcapture/ and PdfViewer.tsx', () => {
    const offenders = guarded.filter((rel) => read(rel).includes('env(safe-area-inset'));
    expect(
      offenders,
      `Raw env(safe-area-inset-*) found in: ${offenders.join(', ')}. Use var(--safe-top)/var(--safe-bottom) (or pt-safe/pb-safe) — the index.css pipeline is the one inset source; raw env() is 0 on WebViews < 140.`
    ).toEqual([]);
  });

  it('every guarded file exists (the lint itself cannot silently skip folders)', () => {
    expect(guarded.length).toBeGreaterThanOrEqual(10);
  });

  it('zero sticky bottom-0 docks in the Court views (docks are PaneLayout siblings)', () => {
    const courtFiles = walk('src/components/aloa/court');
    const offenders = courtFiles.filter((rel) => read(rel).includes('sticky bottom-0'));
    expect(
      offenders,
      `sticky bottom-0 found in: ${offenders.join(', ')}. A sticky dock inside the scroller lets content paint beneath it (owner report S2) — move it to a PaneLayout dock slot (flex-shrink-0 sibling after the scroller).`
    ).toEqual([]);
  });
});
