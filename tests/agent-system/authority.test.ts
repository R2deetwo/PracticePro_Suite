import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  authorityRank,
  detectConflicts,
  jurisdictionMatches,
  meetsAuthorityFloor,
  normaliseJurisdiction,
  normaliseTopicKey,
  SOURCE_AUTHORITY_LEVELS,
} from '../../src/agent-system/authority.ts';

test('authority hierarchy has 8 levels in strictly increasing rank order', () => {
  assert.equal(SOURCE_AUTHORITY_LEVELS.length, 8);
  SOURCE_AUTHORITY_LEVELS.forEach((level, index) => assert.equal(level.rank, index + 1));
  assert.equal(authorityRank('primary_legislation'), 1);
  assert.equal(authorityRank('case_law'), 4);
  assert.equal(authorityRank('unverified'), 8);
});

test('unknown authority resolves to unverified (rank 8), never to a strong source', () => {
  assert.equal(authorityRank('something_made_up'), 8);
  assert.equal(authorityRank(null), 8);
  assert.equal(authorityRank(undefined), 8);
  assert.equal(authorityRank(99), 8);
  assert.equal(authorityRank(3), 3);
});

test('authority floor: stronger or equal sources pass, weaker are rejected', () => {
  assert.equal(meetsAuthorityFloor(1, 6), true);
  assert.equal(meetsAuthorityFloor(6, 6), true);
  assert.equal(meetsAuthorityFloor(7, 6), false);
  assert.equal(meetsAuthorityFloor(8, null), true);
});

test('jurisdiction normalisation covers Nigerian states, FCT, federal and all', () => {
  assert.equal(normaliseJurisdiction('Lagos'), 'NG-LA');
  assert.equal(normaliseJurisdiction('lagos state'), 'NG-LA');
  assert.equal(normaliseJurisdiction('Kano State'), 'NG-KN');
  assert.equal(normaliseJurisdiction('FCT'), 'NG-FC');
  assert.equal(normaliseJurisdiction('Abuja'), 'NG-FC');
  assert.equal(normaliseJurisdiction('Nigeria'), 'NG');
  assert.equal(normaliseJurisdiction('all'), 'all');
  assert.equal(normaliseJurisdiction('NG-RI'), 'NG-RI');
  assert.equal(normaliseJurisdiction('Atlantis'), 'NG');
  assert.equal(normaliseJurisdiction(''), 'NG');
});

test('federal and "all" items apply to every firm; state items only to firms practising there', () => {
  assert.equal(jurisdictionMatches('NG', ['NG-KN']), true);
  assert.equal(jurisdictionMatches('all', []), true);
  assert.equal(jurisdictionMatches('NG-LA', ['NG-LA', 'NG-FC']), true);
  assert.equal(jurisdictionMatches('NG-LA', ['Lagos']), true);
  assert.equal(jurisdictionMatches('NG-LA', ['NG-KN', 'NG-FC']), false);
  assert.equal(jurisdictionMatches('NG-LA', []), false);
});

test('conflict detection prefers stronger authority and reports the conflict explicitly', () => {
  const conflicts = detectConflicts([
    { id: 'a', topicKey: 'tenancy notice period', status: 'approved', authorityRank: 1, jurisdiction: 'NG-LA', content: 'Six months notice for a yearly tenant.', createdAt: 100 },
    { id: 'b', topicKey: 'Tenancy Notice Period', status: 'approved', authorityRank: 6, jurisdiction: 'NG-LA', content: 'Three months notice for a yearly tenant.', createdAt: 200 },
  ]);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].resolution, 'authority');
  assert.equal(conflicts[0].preferredItemId, 'a');
  assert.equal(conflicts[0].otherItemId, 'b');
});

test('equal authority with different verification dates resolves by recency', () => {
  const conflicts = detectConflicts([
    { id: 'new', topicKey: 'x', status: 'approved', authorityRank: 4, jurisdiction: 'NG', content: 'Held: notice must be in writing.', createdAt: 10, verifiedAt: 500 },
    { id: 'old', topicKey: 'x', status: 'approved', authorityRank: 4, jurisdiction: 'NG', content: 'Held: oral notice suffices.', createdAt: 10, verifiedAt: 100 },
  ]);
  assert.equal(conflicts[0].resolution, 'recency');
  assert.equal(conflicts[0].preferredItemId, 'new');
});

test('equal authority and no dates → manual review (never silently resolved)', () => {
  const conflicts = detectConflicts([
    { id: 'p', topicKey: 'x', status: 'approved', authorityRank: 5, jurisdiction: 'NG', content: 'Position one.', createdAt: 0 },
    { id: 'q', topicKey: 'x', status: 'approved', authorityRank: 5, jurisdiction: 'NG', content: 'Position two.', createdAt: 0 },
  ]);
  assert.equal(conflicts[0].resolution, 'manual_review');
  assert.equal(conflicts[0].preferredItemId, null);
});

test('draft items, different topics and identical content do not create conflicts', () => {
  const conflicts = detectConflicts([
    { id: 'd1', topicKey: 'x', status: 'draft', authorityRank: 1, jurisdiction: 'NG', content: 'Draft text A.', createdAt: 1 },
    { id: 'd2', topicKey: 'x', status: 'approved', authorityRank: 1, jurisdiction: 'NG', content: 'Approved text B.', createdAt: 2 },
    { id: 't1', topicKey: 'y', status: 'approved', authorityRank: 1, jurisdiction: 'NG', content: 'Topic y.', createdAt: 3 },
    { id: 't2', topicKey: 'z', status: 'approved', authorityRank: 1, jurisdiction: 'NG', content: 'Topic z.', createdAt: 4 },
    { id: 's1', topicKey: 'same', status: 'approved', authorityRank: 1, jurisdiction: 'NG', content: '<p>Same text.</p>', createdAt: 5 },
    { id: 's2', topicKey: 'same', status: 'approved', authorityRank: 2, jurisdiction: 'NG', content: 'same   text', createdAt: 6 },
  ]);
  assert.equal(conflicts.length, 0);
});

test('topic keys are normalised so casing and punctuation do not hide conflicts', () => {
  assert.equal(normaliseTopicKey('Lagos Tenancy — Notice Period!'), normaliseTopicKey('lagos tenancy notice period'));
});
