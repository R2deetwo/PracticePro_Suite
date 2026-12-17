import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FOLDER_TAXONOMY,
  FOLDER_CLASSES,
  resolveFolderMetadata,
  validateItemAgainstFolder,
  type FolderLike,
} from '../../src/agent-system/folders.ts';

function folder(partial: Partial<FolderLike> & { key: string }): FolderLike {
  return {
    _id: partial.key,
    name: partial.key,
    folderClass: 'B_knowledge_reference',
    product: 'all',
    jurisdiction: 'all',
    ...partial,
  };
}

test('folder taxonomy defines all six classes A–F', () => {
  assert.deepEqual(
    FOLDER_CLASSES.map((c) => c.key),
    ['A_agent_instructions', 'B_knowledge_reference', 'C_templates_examples', 'D_procedures_workflows', 'E_approved_institutional', 'F_evaluation_testing'],
  );
});

test('default taxonomy seeds only classes A–F and parents exist', () => {
  const keys = new Set(DEFAULT_FOLDER_TAXONOMY.map((f) => f.key));
  for (const seed of DEFAULT_FOLDER_TAXONOMY) {
    assert.ok(FOLDER_CLASSES.some((c) => c.key === seed.folderClass), `${seed.key} has a valid class`);
    if (seed.parentKey) assert.ok(keys.has(seed.parentKey), `${seed.key} parent exists`);
  }
  assert.ok(DEFAULT_FOLDER_TAXONOMY.some((f) => f.folderClass === 'E_approved_institutional'));
});

test('a child inherits product, jurisdiction and floor from its parent', () => {
  const parent = folder({ key: 'k', product: 'atrium', jurisdiction: 'NG-LA', authorityFloor: 5 });
  // A child created without explicit overrides stores "inherit" for product and jurisdiction.
  const child = folder({ key: 'c', parentId: 'k', product: 'inherit', jurisdiction: 'inherit', authorityFloor: null });
  const meta = resolveFolderMetadata(child, new Map([['k', parent], ['c', child]]));
  assert.equal(meta.product, 'atrium');
  assert.equal(meta.jurisdiction, 'NG-LA');
  assert.equal(meta.authorityFloor, 5);
  assert.deepEqual(meta.pathIds, ['k', 'c']);
  assert.equal(meta.floorClamped, false);
});

test('a child may tighten (raise) the authority floor in strict mode', () => {
  const parent = folder({ key: 'k', authorityFloor: 5 });
  const child = folder({ key: 'c', parentId: 'k', authorityFloor: 7 });
  const meta = resolveFolderMetadata(child, new Map([['k', parent], ['c', child]]));
  assert.equal(meta.authorityFloor, 7);
});

test('a child cannot loosen the authority floor in strict mode — the parent value is kept and the clamp is reported', () => {
  const parent = folder({ key: 'k', authorityFloor: 5, inheritanceMode: 'strict' });
  const child = folder({ key: 'c', parentId: 'k', authorityFloor: 2 });
  const meta = resolveFolderMetadata(child, new Map([['k', parent], ['c', child]]));
  assert.equal(meta.authorityFloor, 5);
  assert.equal(meta.floorClamped, true);
});

test('in open mode a child may loosen the floor (explicit opt-in by the parent)', () => {
  const parent = folder({ key: 'k', authorityFloor: 5, inheritanceMode: 'open' });
  const child = folder({ key: 'c', parentId: 'k', authorityFloor: 2 });
  const meta = resolveFolderMetadata(child, new Map([['k', parent], ['c', child]]));
  assert.equal(meta.authorityFloor, 2);
  assert.equal(meta.floorClamped, false);
});

test('missing floor falls back to the class default', () => {
  const f = folder({ key: 'k', folderClass: 'B_knowledge_reference', authorityFloor: null });
  assert.equal(resolveFolderMetadata(f, new Map([['k', f]])).authorityFloor, 6);
});

test('inheritance cycles are rejected', () => {
  const a = folder({ key: 'a', parentId: 'b' });
  const b = folder({ key: 'b', parentId: 'a' });
  assert.throws(() => resolveFolderMetadata(a, new Map([['a', a], ['b', b]])), /cycle/i);
});

test('item validation rejects weaker authority and product mismatch', () => {
  const meta = resolveFolderMetadata(folder({ key: 'k', authorityFloor: 5, product: 'vega' }), new Map());
  assert.deepEqual(validateItemAgainstFolder({ authorityRank: 7, jurisdiction: 'NG', product: 'vega' }, meta), [
    'Authority rank 7 is weaker than the folder floor (5).',
  ]);
  assert.deepEqual(validateItemAgainstFolder({ authorityRank: 5, jurisdiction: 'NG', product: 'atrium' }, meta), [
    'Item product "atrium" does not match folder product "vega".',
  ]);
  assert.deepEqual(validateItemAgainstFolder({ authorityRank: 1, jurisdiction: 'NG', product: 'all' }, meta), []);
});
