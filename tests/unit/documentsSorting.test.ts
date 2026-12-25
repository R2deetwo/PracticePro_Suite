/**
 * documentsSorting.test.ts — ROUND 45 pins (2026-12-02).
 *
 * The owner's report: "there's newest first, there's oldest first, there's
 * name A to Z, there's name Z to A. And when I press them, they do
 * absolutely nothing." The root view is FOLDER tiles, so sorting only the
 * file list changed nothing visible. sortFolderNodes (documentFolderTree)
 * makes the four sort choices drive the FOLDER tiles too:
 *   - name A→Z / Z→A order by label;
 *   - newest/oldest first order by the folder's rolled-up lastModified
 *     (its newest contained document);
 *   - empty folders (no date) always sort LAST, in BOTH directions — an
 *     empty folder first on "Oldest first" would read as a bug;
 *   - pure: the input array is never mutated.
 */
import { describe, expect, it } from 'vitest';

import { sortFolderNodes, type FolderNode } from '../../src/utils/documentFolderTree';

const node = (id: string, label: string, lastModified?: string): FolderNode =>
  ({ id, kind: 'custom', label, lastModified, docs: [], totalDocs: 0, children: [] } as FolderNode);

describe('sortFolderNodes — the four owner-named sort choices', () => {
  it('Name A to Z orders folders alphabetically by label', () => {
    const folders = [node('b', 'Pretaught Nigeria Limited'), node('a', 'Chinedu and Sons'), node('c', 'General / Unassigned')];
    const sorted = sortFolderNodes(folders, 'name', 'asc');
    expect(sorted.map(f => f.label)).toEqual([
      'Chinedu and Sons',
      'General / Unassigned',
      'Pretaught Nigeria Limited',
    ]);
  });

  it('Name Z to A reverses the alphabetical order', () => {
    const folders = [node('a', 'Chinedu and Sons'), node('b', 'Pretaught Nigeria Limited')];
    const sorted = sortFolderNodes(folders, 'name', 'desc');
    expect(sorted.map(f => f.label)).toEqual(['Pretaught Nigeria Limited', 'Chinedu and Sons']);
  });

  it('Newest first orders folders by their newest contained document (desc)', () => {
    const folders = [
      node('old', 'Old Case', '2026-01-05'),
      node('new', 'New Case', '2026-12-01'),
      node('mid', 'Mid Case', '2026-06-15'),
    ];
    const sorted = sortFolderNodes(folders, 'modified', 'desc');
    expect(sorted.map(f => f.label)).toEqual(['New Case', 'Mid Case', 'Old Case']);
  });

  it('Oldest first orders folders by their oldest newest-document (asc)', () => {
    const folders = [
      node('old', 'Old Case', '2026-01-05'),
      node('new', 'New Case', '2026-12-01'),
      node('mid', 'Mid Case', '2026-06-15'),
    ];
    const sorted = sortFolderNodes(folders, 'modified', 'asc');
    expect(sorted.map(f => f.label)).toEqual(['Old Case', 'Mid Case', 'New Case']);
  });

  it('empty folders (no date) sort LAST in BOTH directions', () => {
    const folders = [
      node('empty', 'Empty Matter'),
      node('new', 'New Case', '2026-12-01'),
      node('old', 'Old Case', '2026-01-05'),
    ];
    expect(sortFolderNodes(folders, 'modified', 'desc').map(f => f.label)).toEqual([
      'New Case', 'Old Case', 'Empty Matter',
    ]);
    expect(sortFolderNodes(folders, 'modified', 'asc').map(f => f.label)).toEqual([
      'Old Case', 'New Case', 'Empty Matter',
    ]);
  });

  it('is pure — the input array is never mutated', () => {
    const folders = [node('b', 'Bravo'), node('a', 'Alpha')];
    const snapshot = [...folders];
    sortFolderNodes(folders, 'name', 'asc');
    expect(folders).toEqual(snapshot);
  });
});
