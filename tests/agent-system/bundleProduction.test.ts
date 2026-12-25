/**
 * bundleProduction.test.ts — coordinated production acceptance battery.
 * Procedural Bundle Intelligence, PracticePro VEGA (2026-12-24).
 *
 * Covers: the ONE shared process context block, plan→packet conversion
 * (production order vs filing order), the packet augmentation entry point
 * (upgrades proceedings, passes ordinary packets through untouched), the
 * per-document draft annex, and deterministic court detection.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  annexForPacketDoc,
  augmentPacketWithBundle,
  buildBundleContextBlock,
  detectCourtId,
  packetFromBundlePlan,
} from '../../src/agent-system/bundleProduction.ts';
import { planProceduralBundle, type ProceduralBundlePlan } from '../../src/legal/proceduralBundle.ts';
import type { DocumentPacket } from '../../src/utils/documentPacket.ts';

function writPlan(): ProceduralBundlePlan {
  return planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for recovery of possession against the defendant',
    courtId: 'lagos-hc',
    firmId: 'firm_123',
    matterId: 'matter_456',
  });
}

// ─── P1: The shared context block ───────────────────────────────────────────

test('P1 buildBundleContextBlock: one controlled block — court, parties, reliefs, honesty, consistency rules', () => {
  const plan = writPlan();
  const block = buildBundleContextBlock({
    plan,
    parties: [{ name: 'Chief Adewale Smith', capacity: 'Claimant' }, { name: 'Alhaji Musa Bello', capacity: 'Defendant' }],
    reliefs: ['Possession of the property'],
    chronology: [{ date: '1 January 2023', event: 'Tenancy commenced' }],
    witnesses: ['Emeka Obi'],
    exhibits: [{ letter: 'A', description: 'The tenancy agreement' }],
  });

  assert.match(block, /SHARED PROCESS CONTEXT/);
  assert.match(block, /High Court of Lagos State/);
  assert.match(block, /Chief Adewale Smith — Claimant/);
  assert.match(block, /Possession of the property/);
  assert.match(block, /1 January 2023 — Tenancy commenced/);
  assert.match(block, /Emeka Obi/);
  assert.match(block, /Exhibit A — The tenancy agreement/);
  // Honesty: the instrument-identified provisions carry the confirmation duty.
  assert.match(block, /instrument-identified/);
  assert.match(block, /counsel's confirmation|counsel\u2019s confirmation/);
  // The five binding consistency rules travel with every draft.
  assert.match(block, /CONSISTENCY RULES/);
  assert.match(block, /never adds, drops or rewords a relief/);
  assert.match(block, /never introduces a fact the originating process or affidavit does not carry/);
  // Missing information is carried, never filled.
  assert.match(block, /MISSING INFORMATION/);
});

test('P1b context block with NO registered provisions cites the instrument by name only', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Rivers State for trespass',
    courtId: 'rivers-hc',
  });
  const block = buildBundleContextBlock({ plan });
  assert.match(block, /no provision of the governing instrument is verified/);
  assert.doesNotMatch(block, /Order 3 Rule 2/, 'a Lagos provision never leaks into another court\'s bundle');
});

// ─── P2: Plan → packet conversion ───────────────────────────────────────────

test('P2 packetFromBundlePlan: production order rows, requirement labels, filing order kept separate', () => {
  const plan = writPlan();
  const packet = packetFromBundlePlan(plan);

  assert.equal(packet.jobId, plan.bundleId);
  assert.equal(packet.jobTitle, plan.legalObjective);

  // Rows are in PRODUCTION order (topological): writ first, SoC before witness statements.
  const keys = packet.documents.map((d) => d.docKey);
  const prod = plan.documents.length > 0 ? topologicalOrder(plan) : [];
  assert.deepEqual(keys, prod);

  // Requirement labels ride on the rows.
  const soc = packet.documents.find((d) => d.docKey === 'statement_of_claim')!;
  assert.equal(soc.requirement, 'required');
  assert.match(soc.purpose!, /Order 5 Rule 1\(2\)-\(3\)/);
  assert.match(soc.purpose!, /instrument-identified/);
  assert.match(soc.notes!, /Depends on: writ_of_summons/);

  const cond = packet.documents.find((d) => d.docKey === 'pre_action_compliance')!;
  assert.equal(cond.requirement, 'conditional');
  assert.match(cond.notes!, /Applies when:/);

  // The packet prose carries BOTH orders and the honesty banner.
  assert.match(packet.processSummary!, /PRODUCTION ORDER/);
  assert.match(packet.processSummary!, /FILING\/SERVICE ORDER/);
  assert.match(packet.legalRequirements!, /REQUIRED documents/);
  assert.match(packet.legalRequirements!, /never dropped because it is inconvenient/);
  assert.match(packet.legalRequirements!, /Partially verified|NOT verified/);

  function topologicalOrder(p: ProceduralBundlePlan): string[] {
    // Deterministic re-derivation without importing topologicalSort again:
    // dependency-first DFS over declaration order.
    const byKey = new Map(p.documents.map((d) => [d.key, d]));
    const done = new Set<string>();
    const out: string[] = [];
    const visit = (d: typeof p.documents[number]): void => {
      if (done.has(d.key)) return;
      for (const dep of d.dependsOn) visit(byKey.get(dep)!);
      done.add(d.key);
      out.push(d.key);
    };
    for (const d of p.documents) visit(d);
    return out;
  }
});

// ─── P3: Packet augmentation — the ALOA entry point ────────────────────────

function rawPacket(objective: string, extra: Partial<DocumentPacket> = {}): DocumentPacket {
  return {
    jobId: 'pkt-model-1',
    jobTitle: objective,
    documents: [{ name: 'Whatever the model listed', purpose: 'model list' }],
    createdAt: new Date().toISOString(),
    sources: [{ type: 'web', text: 'A research source the model consulted', url: 'https://example.com/rules' }],
    ...extra,
  };
}

test('P3 augmentPacketWithBundle: Lagos writ objective is upgraded with bundle meta; sources survive', () => {
  const { packet, bundleMeta } = augmentPacketWithBundle(
    rawPacket('Commence an action by writ of summons in Lagos for recovery of possession'),
    { courtId: 'lagos-hc', firmId: 'firm_123', matterId: 'matter_456' },
  );
  assert.ok(bundleMeta);
  assert.equal(bundleMeta!.proceedingType, 'civil_action_writ');
  assert.equal(bundleMeta!.courtId, 'lagos-hc');
  assert.ok(['partially_verified', 'unverified'].includes(bundleMeta!.certification), bundleMeta!.certification);
  assert.ok(packet.bundle);
  assert.equal(packet.documents[0].requirement, 'required');
  // The model's research sources survive the upgrade.
  assert.equal(packet.sources?.length, 1);
  // The bundle replaces the model's improvised list with the planned set.
  assert.ok(packet.documents.length >= 5);
});

test('P3b ordinary packets pass through untouched — no court, no proceeding, no bundle', () => {
  const packet = rawPacket('Recover possession of a tenanted flat in Lagos');
  const { packet: out, bundleMeta } = augmentPacketWithBundle(packet);
  assert.equal(bundleMeta, undefined);
  assert.equal(out.bundle, undefined);
  assert.deepEqual(out.documents, packet.documents, 'the model\'s own list stands');
});

test('P3c unsupported proceedings never crash the packet path — the planner stays silent', () => {
  const packet = rawPacket('File an appeal against the judgment of the Court of Appeal');
  const { packet: out, bundleMeta } = augmentPacketWithBundle(packet, { courtId: 'lagos-hc' });
  assert.equal(bundleMeta, undefined);
  assert.equal(out.bundle, undefined);
  assert.deepEqual(out.documents, packet.documents);
});

// ─── P4: The per-document draft annex ──────────────────────────────────────

test('P4 annexForPacketDoc: shared context + document duties for bundle docs; empty for ordinary docs', () => {
  const { packet } = augmentPacketWithBundle(
    rawPacket('Commence an action by writ of summons in Lagos for recovery of possession'),
    { courtId: 'lagos-hc' },
  );
  const writIdx = packet.documents.findIndex((d) => d.docKey === 'writ_of_summons');
  const annex = annexForPacketDoc(packet, writIdx);
  assert.match(annex, /SHARED PROCESS CONTEXT/);
  assert.match(annex, /THIS DOCUMENT'S BUNDLE DUTIES/);
  assert.match(annex, /originating process/);

  const socIdx = packet.documents.findIndex((d) => d.docKey === 'statement_of_claim');
  const socAnnex = annexForPacketDoc(packet, socIdx);
  assert.match(socAnnex, /It depends on: Writ of Summons/);

  // Ordinary packets draft exactly as before — the annex is empty.
  const ordinary = rawPacket('Draft an engagement letter for a new client');
  assert.equal(annexForPacketDoc(ordinary, 0), '');
});

// ─── P5: Deterministic court detection — detect, never guess ───────────────

test('P5 detectCourtId: named courts map; unnamed text yields undefined (never a guess)', () => {
  assert.equal(detectCourtId('writ action before the High Court of Lagos'), 'lagos-hc');
  assert.equal(detectCourtId('FHC action for debt recovery'), 'federal-hc');
  assert.equal(detectCourtId('matter in Abuja'), 'fct-hc');
  assert.equal(detectCourtId('NICN claim'), 'nicn');
  assert.equal(detectCourtId('Court of Appeal'), 'court-of-appeal');
  assert.equal(detectCourtId('Supreme Court'), 'supreme-court');
  assert.equal(detectCourtId('recover possession of a flat'), undefined);
});

// ─── P6: The prompt carries the bundle context via buildPacketDraftPrompt ──

test('P6 buildPacketDraftPrompt renders the bundle context inside the draft prompt', async () => {
  const { buildPacketDraftPrompt } = await import('../../src/utils/documentPacket.ts');
  const { packet } = augmentPacketWithBundle(
    rawPacket('Commence an action by writ of summons in Lagos for recovery of possession'),
    { courtId: 'lagos-hc' },
  );
  const writIdx = packet.documents.findIndex((d) => d.docKey === 'writ_of_summons');
  const prompt = buildPacketDraftPrompt(packet, writIdx, {
    bundleContext: annexForPacketDoc(packet, writIdx),
  });
  assert.match(prompt, /SHARED PROCESS CONTEXT/);
  assert.match(prompt, /CONSISTENCY RULES/);
  assert.match(prompt, /Writ of Summons/);
  // Ordinary packets stay unchanged (no bundle block).
  const ordinaryPrompt = buildPacketDraftPrompt(rawPacket('Draft an engagement letter'), 0);
  assert.doesNotMatch(ordinaryPrompt, /SHARED PROCESS CONTEXT/);
});
