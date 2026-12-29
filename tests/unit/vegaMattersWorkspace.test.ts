import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('P5 VEGA Matters Modern Workspace & Reusable Master-Detail', () => {
  it('Master Matter cards remove the old border-l-4 stripe and expose a ui/Menu three-dot action menu', () => {
    const src = read('src/components/MatterList.tsx');
    const cardSection = src.slice(src.indexOf('const MatterCardItem'), src.indexOf('// ─── Main MatterList'));
    expect(cardSection).not.toContain('border-l-4');
    expect(cardSection).not.toContain('border-l-primary-600');
    expect(cardSection).toContain('aria-haspopup="menu"');
    expect(cardSection).toContain('Open Matter');
    expect(cardSection).toContain('Edit Matter');
    expect(cardSection).toContain('Copy Reference');
    expect(cardSection).toContain('Assign Team');
    expect(cardSection).toContain('Close Matter');
    expect(cardSection).toContain('Reopen Matter');
  });

  it('MatterDetailView renders the four-column metadata grid, Facts tab, and Copy Reference action', () => {
    const src = read('src/components/details/MatterDetailView.tsx');
    expect(src).toContain('data-testid="matter-metadata-grid"');
    expect(src).toContain('lg:grid-cols-4');
    expect(src).toContain('Matter ID');
    expect(src).toContain('Parties & Client');
    expect(src).toContain('Court & Proceedings');
    expect(src).toContain('Counsel & Status');
    expect(src).toContain('Copy Reference');
    expect(src).toContain('<MatterFactsPanel matterId={matterData.id} />');
  });

  it('TeamDiscussionTab provides a functional Endorsements / Notes segmented control', () => {
    const src = read('src/components/details/TeamDiscussionTab.tsx');
    expect(src).toContain('role="tablist"');
    expect(src).toContain('Endorsements');
    expect(src).toContain('Notes');
  });

  it('ResidentDirectory reuses SplitMasterDetail and preserves rentManaged === false semantics', () => {
    const src = read('src/components/atrium/ResidentDirectory.tsx');
    expect(src).toContain('SplitMasterDetail');
    expect(src).toContain('storageKey="residents-directory"');
    expect(src).toContain("rentManaged === false ? 'rent not managed'");
    expect(src).toContain('<ResidentProfilePanel');
  });
});
