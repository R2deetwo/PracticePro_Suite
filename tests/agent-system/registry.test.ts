import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { AGENT_REGISTRY, findAgentSpec } from '../../src/agent-system/registry.ts';
import { FOLDER_CLASSES } from '../../src/agent-system/folders.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('the registry only lists agents whose implementation file really exists', () => {
  assert.ok(AGENT_REGISTRY.length >= 11);
  for (const agent of AGENT_REGISTRY) {
    const path = resolve(repoRoot, agent.instructionSource);
    assert.ok(existsSync(path), `${agent.agentKey}: ${agent.instructionSource} must exist (no speculative agents)`);
  }
});

test('agent keys are unique and every entry records audit weaknesses and a recommendation', () => {
  const keys = AGENT_REGISTRY.map((a) => a.agentKey);
  assert.equal(new Set(keys).size, keys.length);
  for (const agent of AGENT_REGISTRY) {
    assert.ok(agent.auditWeaknesses.length > 0, `${agent.agentKey} has audited weaknesses`);
    assert.ok(agent.recommendation.length > 0);
    assert.ok(['vega', 'atrium', 'komplete', 'all'].includes(agent.product));
    assert.ok(['client_sdk', 'convex_action'].includes(agent.executionMode));
  }
});

test('default folder roles reference valid folder classes', () => {
  const valid = new Set(FOLDER_CLASSES.map((c) => c.key));
  for (const agent of AGENT_REGISTRY) {
    for (const role of agent.defaultFolderRoles) assert.ok(valid.has(role), `${agent.agentKey} role ${role}`);
  }
});

test('ALOA, ARIA and the drafting agent are registered as the primary entry points', () => {
  assert.equal(findAgentSpec('aloa')?.product, 'vega');
  assert.equal(findAgentSpec('aria')?.product, 'atrium');
  assert.equal(findAgentSpec('drafting')?.executionMode, 'client_sdk');
  assert.equal(findAgentSpec('nope'), undefined);
});
