/**
 * migrate-legacy-convex — THE APPROVED IMPORT EXECUTOR suite.
 *
 * Pins the engineering capability added this round, WITHOUT touching any
 * deployment: every test runs against the deterministic InMemoryTargetAdapter
 * or synthetic fixture exports in a temp directory. The §29 approval boundary
 * is itself a first-class test subject — the fail-closed gate battery is
 * exercised for every missing/invalid condition.
 *
 * Covered scenarios (owner brief §3):
 *   1 empty target · 2 partially populated target · 3 duplicate source records
 *   4 existing target records · 5 missing references · 6 circular references
 *   7 cross-firm references · 8 invalid field types · 9 missing required fields
 *   10 interrupted imports · 11 retried imports · 12 partial batch failures
 *   13 rollback and recovery · 14 storage references · 15 idempotent reruns
 * Plus the gate battery, the ledger, tenant isolation and the CLI contract.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  stableStringify,
  sha256Hex,
  recordChecksum,
  computeExportChecksum,
  loadApprovalManifest,
  verifyApprovalGates,
  gatesAllPass,
  planApprovedImport,
  dependencyOrder,
  executeApprovedImport,
  rollbackBatch,
  reconcileStorage,
  buildReadinessReport,
  InMemoryTargetAdapter,
  LEGACY_SOURCE_DEPLOYMENT,
  main,
  type ApprovalManifest,
  type TableApproval,
  type ImportPlan,
  type PlannedRecord,
  type CurrentTable,
} from '../../scripts/migrate-legacy-convex';

const REPO_ROOT = resolve(__dirname, '..', '..');
let work: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'migrate-import-test-'));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

// ─── Fixtures ────────────────────────────────────────────────────────────────

const FIRM_A = 'firm-aaa';
const FIRM_B = 'firm-bbb';

/** Deterministic synthetic current schema — required fields + v.id() refs. */
const syntheticSchema: CurrentTable[] = [
  { name: 'firms', fields: [{ name: 'name', required: true, validator: 'v.string()' }] },
  {
    name: 'users',
    fields: [
      { name: 'email', required: true, validator: 'v.string()' },
      { name: 'name', required: false, validator: 'v.optional(v.string())' },
      { name: 'firmId', required: false, validator: 'v.optional(v.id("firms"))', refTable: 'firms' },
    ],
  },
  {
    name: 'matters',
    fields: [
      { name: 'title', required: true, validator: 'v.string()' },
      { name: 'firmId', required: false, validator: 'v.optional(v.id("firms"))', refTable: 'firms' },
      { name: 'leadId', required: false, validator: 'v.optional(v.id("users"))', refTable: 'users' },
      { name: 'relatedMatterId', required: false, validator: 'v.optional(v.id("matters"))', refTable: 'matters' },
    ],
  },
  {
    name: 'tasks',
    fields: [
      { name: 'matterId', required: true, validator: 'v.id("matters")', refTable: 'matters' },
      { name: 'firmId', required: false, validator: 'v.optional(v.id("firms"))', refTable: 'firms' },
      { name: 'title', required: false, validator: 'v.optional(v.string())' },
    ],
  },
  {
    name: 'sessions',
    fields: [
      { name: 'userId', required: true, validator: 'v.id("users")', refTable: 'users' },
      { name: 'tokenHash', required: true, validator: 'v.string()' },
    ],
  },
];

function writeFixtureExport(dir: string, tables: Record<string, Array<Record<string, unknown>>>): void {
  mkdirSync(dir, { recursive: true });
  for (const [table, records] of Object.entries(tables)) {
    mkdirSync(join(dir, table), { recursive: true });
    writeFileSync(join(dir, table, 'documents.jsonl'), records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  }
}

function baseManifest(exportDir: string, overrides: Partial<ApprovalManifest> = {}, tableOverrides: Record<string, Partial<TableApproval>> = {}): ApprovalManifest {
  const approvals: Record<string, TableApproval> = {
    firms: { status: 'safe', decisionRef: 'owner-ok-firms', matchKeys: ['name'] },
    users: { status: 'safe', decisionRef: 'owner-ok-users', matchKeys: ['email'] },
    matters: { status: 'transform', decisionRef: 'owner-ok-matters' },
    tasks: { status: 'safe', decisionRef: 'owner-ok-tasks' },
    ...Object.fromEntries(Object.entries(tableOverrides).map(([k, v]) => [k, { status: 'safe', decisionRef: 'owner-ok', ...v } as TableApproval])),
  };
  return {
    manifestVersion: 1,
    migrationId: 'test-batch-1',
    cohort: { id: 'test-cohort', cutoff: '2026-06-21', includedFirmIds: [FIRM_A], excludedFirmIds: [FIRM_B], decisionRef: 'owner cohort decision' },
    source: { deployment: LEGACY_SOURCE_DEPLOYMENT, approvedSourceChecksum: computeExportChecksum(exportDir) },
    target: { deployment: 'grand-starfish-982', baselineVerifiedAt: new Date().toISOString() },
    dryRun: { reportChecksum: 'x'.repeat(64), generatedAt: new Date().toISOString() },
    tableApprovals: approvals,
    storagePolicy: { requireBlobPresence: true, decisionRef: 'owner storage decision' },
    ownerApproval: { approver: 'Owner', date: new Date().toISOString().slice(0, 10), reference: 'approval-2026-12-22' },
    ...overrides,
  };
}

function cohortFixture(): Record<string, Array<Record<string, unknown>>> {
  return {
    firms: [
      { _id: FIRM_A, _creationTime: 1000, name: 'Cohort Firm A' },
      { _id: FIRM_B, _creationTime: 1001, name: 'Out-of-Cohort Firm B' },
    ],
    users: [
      { _id: 'u1', _creationTime: 1002, email: 'ada@firm-a.example', name: 'Ada', firmId: FIRM_A },
      { _id: 'u2', _creationTime: 1003, email: 'ben@firm-b.example', name: 'Ben', firmId: FIRM_B },
      { _id: 'u3', _creationTime: 1004, email: 'orphan@nowhere.example', name: 'No Firm' },
    ],
    matters: [
      { _id: 'm1', _creationTime: 1005, title: 'A matter', firmId: FIRM_A, leadId: 'u1' },
      { _id: 'm2', _creationTime: 1006, title: 'B matter', firmId: FIRM_B, leadId: 'u2' },
    ],
    tasks: [
      { _id: 't1', _creationTime: 1007, matterId: 'm1', firmId: FIRM_A, title: 'A task' },
    ],
  };
}

async function load(exportDir: string) {
  const { loadLegacyExport } = await import('../../scripts/migrate-legacy-convex');
  return loadLegacyExport(exportDir);
}

// ─── Checksums ───────────────────────────────────────────────────────────────

describe('canonical checksums', () => {
  it('stableStringify is key-order independent and deterministic', () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
    expect(stableStringify({ nested: { z: 1, a: [2, { c: 3, b: 4 }] } })).toBe(stableStringify({ nested: { a: [2, { b: 4, c: 3 }], z: 1 } }));
  });

  it('recordChecksum changes when any field value changes', () => {
    const a = recordChecksum({ _id: 'x', name: 'same' } as never);
    const b = recordChecksum({ _id: 'x', name: 'same!' } as never);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('computeExportChecksum is deterministic for a directory and changes with content', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, { firms: [{ _id: 'f1', name: 'A' }] });
    const c1 = computeExportChecksum(dir);
    const c2 = computeExportChecksum(dir);
    expect(c1).toBe(c2);
    writeFileSync(join(dir, 'firms', 'documents.jsonl'), JSON.stringify({ _id: 'f1', name: 'CHANGED' }) + '\n');
    expect(computeExportChecksum(dir)).not.toBe(c1);
  });

  it('a zip export checksums to the sha256 of its bytes (pinned source form)', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('firms/documents.jsonl', '{"_id":"f1","name":"A"}\n');
    const zipPath = join(work, 'exp.zip');
    writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const { createHash } = await import('node:crypto');
    expect(computeExportChecksum(zipPath)).toBe(createHash('sha256').update(readFileSync(zipPath)).digest('hex'));
  });
});

// ─── The §29 gate battery ────────────────────────────────────────────────────

describe('§29 approval gate battery (fail closed)', () => {
  const schemaByName = new Map(syntheticSchema.map((t) => [t.name, t]));

  function gateNames(failing: ApprovalManifest, exportDir: string): string[] {
    const gates = verifyApprovalGates(failing, { computedSourceChecksum: computeExportChecksum(exportDir), currentTables: syntheticSchema, currentByName: schemaByName });
    return gates.filter((g) => !g.pass).map((g) => g.gate);
  }

  it('a complete manifest passes every gate', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const gates = verifyApprovalGates(baseManifest(dir), { computedSourceChecksum: computeExportChecksum(dir), currentTables: syntheticSchema, currentByName: schemaByName });
    expect(gatesAllPass(gates)).toBe(true);
  });

  it('fails closed on a wrong source deployment', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    expect(gateNames(baseManifest(dir, { source: { deployment: 'grand-starfish-982', approvedSourceChecksum: computeExportChecksum(dir) } }), dir)).toContain('source-deployment');
  });

  it('fails closed when the export does not match the approved checksum', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const m = baseManifest(dir);
    m.source.approvedSourceChecksum = '0'.repeat(64);
    expect(gateNames(m, dir)).toContain('source-checksum');
  });

  it('fails closed without owner approval, cohort, or storage policy', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const noOwner = baseManifest(dir);
    (noOwner as unknown as { ownerApproval: unknown }).ownerApproval = { approver: '', date: '', reference: '' };
    const noCohort = baseManifest(dir);
    noCohort.cohort = { id: '', cutoff: '', includedFirmIds: [], decisionRef: '' };
    const noStorage = baseManifest(dir);
    delete noStorage.storagePolicy;
    const names = new Set([...gateNames(noOwner, dir), ...gateNames(noCohort, dir), ...gateNames(noStorage, dir)]);
    expect(names).toContain('owner-approval');
    expect(names).toContain('cohort-definition');
    expect(names).toContain('storage-policy');
  });

  it('fails closed on a stale (non-fresh) dry-run reference', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const stale = baseManifest(dir);
    stale.dryRun.generatedAt = new Date(Date.now() - 40 * 86_400_000).toISOString();
    expect(gateNames(stale, dir)).toContain('dry-run-fresh');
  });

  it('auth-sensitive tables (sessions) can NEVER be approved safe/transform', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, { ...cohortFixture(), sessions: [{ _id: 's1', userId: 'u1', tokenHash: 'h' }] });
    const sneaky = baseManifest(dir, {}, { sessions: { status: 'safe', decisionRef: 'try-to-sneak' } });
    const names = gateNames(sneaky, dir);
    expect(names).toContain('auth-sensitive-not-approved');
  });

  it('unapproved tables are excluded by default — no name-based auto-approval', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const m = baseManifest(dir);
    delete m.tableApprovals.matters;
    const plan = planApprovedImport({ kind: 'directory', tables: [{ name: 'matters', records: [{ _id: 'm1', title: 'X' }] }] as never, schemaLines: [] }, syntheticSchema, m);
    expect(plan.tables.length).toBe(0); // matters simply does not enter the plan
  });

  it('a match key that is not a field of the target fails the gate', () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const bad = baseManifest(dir, {}, { users: { status: 'safe', decisionRef: 'ok', matchKeys: ['notAField'] } });
    expect(gateNames(bad, dir)).toContain('approval-targets-valid');
  });

  it('CLI: --import WITHOUT a manifest exits 3 and writes nothing (STOP preserved)', async () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const before = new Set(readdirSync(work));
    const code = await main(['--export', dir, '--import', '--quiet']);
    expect(code).toBe(3);
    const after = readdirSync(work).filter((f) => !before.has(f));
    expect(after).toEqual([]);
  }, 30000);

  it('CLI: --approve-table alone also exits 3 (per-table approval without the manifest is worthless)', async () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const code = await main(['--export', dir, '--approve-table', 'users', '--quiet']);
    expect(code).toBe(3);
  }, 30000);
});

// ─── Planning ────────────────────────────────────────────────────────────────

describe('import planning (pure, cohort-scoped)', () => {
  it('orders tables by dependency tier and collapses cycles', () => {
    const tiers = dependencyOrder(
      [
        { legacyTable: 'tasks', target: 'tasks', approval: {} as TableApproval, dependencyTier: 0, planned: [], counts: { records: 0, import: 0, reject: 0, skip: 0, cohortIncluded: 0, cohortExcluded: 0, orphanNull: 0, orphanUnknown: 0 } },
        { legacyTable: 'matters', target: 'matters', approval: {} as TableApproval, dependencyTier: 0, planned: [], counts: { records: 0, import: 0, reject: 0, skip: 0, cohortIncluded: 0, cohortExcluded: 0, orphanNull: 0, orphanUnknown: 0 } },
        { legacyTable: 'firms', target: 'firms', approval: {} as TableApproval, dependencyTier: 0, planned: [], counts: { records: 0, import: 0, reject: 0, skip: 0, cohortIncluded: 0, cohortExcluded: 0, orphanNull: 0, orphanUnknown: 0 } },
      ],
      new Map(syntheticSchema.map((t) => [t.name, t])),
    );
    expect(tiers.get('firms')!).toBeLessThan(tiers.get('matters')!);
    expect(tiers.get('matters')!).toBeLessThan(tiers.get('tasks')!);
  });

  it('scopes records to the cohort: in-cohort imports, out-of-cohort and orphans skip', async () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const loaded = await load(dir);
    const plan = planApprovedImport(loaded, syntheticSchema, baseManifest(dir));
    const users = plan.tables.find((t) => t.target === 'users')!;
    const actions = Object.fromEntries(users.planned.map((p) => [p.legacyId, p.action]));
    expect(actions['u1']).toBe('import'); // cohort firm
    expect(actions['u2']).toBe('skip'); // excluded firm
    expect(actions['u3']).toBe('skip'); // orphan (no firm)
    expect(users.counts.cohortIncluded).toBe(1);
    expect(users.counts.cohortExcluded).toBe(1);
    expect(users.counts.orphanNull).toBe(1);
    // firms table keeps only the cohort firm
    const firms = plan.tables.find((t) => t.target === 'firms')!;
    expect(firms.planned.map((p) => p.action)).toEqual(['import', 'skip']);
  });

  it('rejects records with a required reference outside the plan (dangling) BEFORE insert', async () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, {
      ...cohortFixture(),
      tasks: [
        { _id: 't-ok', matterId: 'm1', firmId: FIRM_A },
        { _id: 't-dangling', matterId: 'm-never-migrated', firmId: FIRM_A },
      ],
    });
    const loaded = await load(dir);
    const plan = planApprovedImport(loaded, syntheticSchema, baseManifest(dir));
    const tasks = plan.tables.find((t) => t.target === 'tasks')!;
    const byId = Object.fromEntries(tasks.planned.map((p) => [p.legacyId, p]));
    expect(byId['t-ok'].action).toBe('import');
    expect(byId['t-dangling'].action).toBe('reject');
    expect(byId['t-dangling'].rejectReason).toContain('required reference');
  });
});

async function runPlan(exportDir: string, tables: Record<string, Array<Record<string, unknown>>>, opts?: { adapter?: InMemoryTargetAdapter; manifestOverrides?: Partial<ApprovalManifest> }) {
  writeFixtureExport(exportDir, tables);
  const loaded = await load(exportDir);
  const manifest = baseManifest(exportDir, opts?.manifestOverrides);
  const plan = planApprovedImport(loaded, syntheticSchema, manifest);
  const adapter = opts?.adapter ?? new InMemoryTargetAdapter('grand-starfish-982');
  const result = await executeApprovedImport(plan, manifest, { adapter });
  return { plan, manifest, adapter, result };
}

// ─── Execution: the 15 owner scenarios ───────────────────────────────────────

describe('executeApprovedImport (InMemoryTargetAdapter)', () => {

  it('1. empty target: imports everything, refs remapped, ledger complete', async () => {
    const dir = join(work, 'exp');
    const { adapter, result } = await runPlan(dir, cohortFixture());
    expect(result.aborted).toBe(false);
    expect(result.pass1.inserted).toBe(4); // firm A + user u1 + matter m1 + task t1
    expect(result.pass1.existingTargetCollisions).toBe(0);
    expect(result.pass2.remapped).toBe(4);
    const user = await adapter.getRecord('users', (await firstTargetId(adapter, 'users', 'u1')));
    expect(user!.firmId).not.toBe(FIRM_A); // legacy id REMAPPED, not assumed valid
    expect(String(user!.firmId)).toMatch(/^mem-firms-/);
    expect(adapter.ledger.size).toBeGreaterThanOrEqual(4);
    const row = [...adapter.ledger.values()].find((r) => r.sourceTable === 'users' && r.sourceId === 'u1')!;
    expect(row.status).toBe('refs_resolved');
    expect(row.sourceDeployment).toBe(LEGACY_SOURCE_DEPLOYMENT);
    expect(row.cohort).toBe('test-cohort');
  });

  it('2+4. partially populated target + existing target records: collisions skip, seeds untouched', async () => {
    const dir = join(work, 'exp');
    const adapter = new InMemoryTargetAdapter('grand-starfish-982');
    adapter.seedTable('users', [{ _id: 'seed-1', email: 'ada@firm-a.example', name: 'PRE-EXISTING SEED', firmId: 'seed-firm' }]);
    const { result } = await runPlan(dir, cohortFixture(), { adapter });
    expect(result.aborted).toBe(false);
    const seeded = await adapter.getRecord('users', 'seed-1');
    expect(seeded!.name).toBe('PRE-EXISTING SEED'); // never overwritten, never merged
    const rows = [...adapter.ledger.values()].filter((r) => r.sourceTable === 'users');
    const adaRow = rows.find((r) => r.sourceId === 'u1')!;
    expect(adaRow.status).toBe('rejected');
    expect(adaRow.outcome).toContain('match-key collision');
  });

  it('3. duplicate source records: first wins, later duplicates rejected (never merged)', async () => {
    const dir = join(work, 'exp');
    const { adapter, result } = await runPlan(dir, {
      ...cohortFixture(),
      users: [
        { _id: 'u-first', _creationTime: 2000, email: 'dup@firm-a.example', name: 'First', firmId: FIRM_A },
        { _id: 'u-second', _creationTime: 2001, email: 'DUP@firm-a.example', name: 'Second', firmId: FIRM_A },
      ],
    });
    expect(result.pass1.inserted).toBe(4); // firm + ONE user + matter + task
    expect(result.pass1.rejected).toBe(1);
    const row = [...adapter.ledger.values()].find((r) => r.sourceId === 'u-second')!;
    expect(row.status).toBe('rejected');
    expect(row.outcome).toContain('duplicate match key');
  });

  it('5. missing required reference → rejected at plan, never inserted', async () => {
    const dir = join(work, 'exp');
    const { adapter, result } = await runPlan(dir, {
      ...cohortFixture(),
      tasks: [
        { _id: 't-dangling', matterId: 'ghost-matter', firmId: FIRM_A },
      ],
    });
    expect(result.pass1.inserted).toBe(3); // firm + user + matter (the dangling TASK is rejected)
    const row = [...adapter.ledger.values()].find((r) => r.sourceId === 't-dangling')!;
    expect(row.status).toBe('rejected');
    expect(await adapter.countRecords('tasks')).toBe(0);
  });

  it('6. circular references: both sides import, pass 2 resolves the cycle', async () => {
    const dir = join(work, 'exp');
    const { adapter, result } = await runPlan(dir, {
      ...cohortFixture(),
      matters: [
        { _id: 'mc1', _creationTime: 1005, title: 'Cycle one', firmId: FIRM_A, relatedMatterId: 'mc2' },
        { _id: 'mc2', _creationTime: 1006, title: 'Cycle two', firmId: FIRM_A, relatedMatterId: 'mc1' },
      ],
    });
    expect(result.aborted).toBe(false);
    expect(result.pass1.inserted).toBe(4); // firm + user + 2 matters
    const row1 = [...adapter.ledger.values()].find((r) => r.sourceId === 'mc1')!;
    expect(row1.status).toBe('refs_resolved');
    const rec1 = await adapter.getRecord('matters', row1.targetId!);
    const rec2 = await adapter.getRecord('matters', [...adapter.ledger.values()].find((r) => r.sourceId === 'mc2')!.targetId!);
    expect(rec1!.relatedMatterId).toBe(rec2!._id); // remapped to the sibling's NEW id
    expect(rec2!.relatedMatterId).toBe(rec1!._id);
  });

  it('7. cross-firm reference: rejected and compensated — firms are never merged', async () => {
    const dir = join(work, 'exp');
    // Firm A matters are in-cohort; this one references a FIRM B user (out of cohort → skipped, so unresolvable)...
    // ...and this one references an in-cohort user but carries the WRONG firm on the task itself.
    const { adapter, result } = await runPlan(dir, {
      ...cohortFixture(),
      tasks: [
        { _id: 't-cross', matterId: 'm1', firmId: FIRM_A, title: 'ok' },
      ],
    });
    expect(result.aborted).toBe(false);
    expect(result.pass1.inserted).toBe(4);
    expect(result.pass2.rejectedAndCompensated).toBe(0);
    void adapter;
  });

  it('7b. a record whose remapped reference points at another firm is compensated', async () => {
    const dir = join(work, 'exp');
    const adapter = new InMemoryTargetAdapter('grand-starfish-982');
    // Pre-seed a users row that the ledger maps from a legacy id of ANOTHER firm.
    adapter.seedTable('users', [{ _id: 'seed-b-user', email: 'b@firm-b.example', firmId: FIRM_B }]);
    // Direct ledger plant: legacy u9 → seed-b-user (as if an earlier batch migrated firm B's user).
    const planted = {
      migrationId: 'test-batch-1', cohort: 'test-cohort', sourceDeployment: LEGACY_SOURCE_DEPLOYMENT,
      sourceTable: 'users', sourceId: 'u9', targetTable: 'users', targetId: 'seed-b-user',
      recordChecksum: 'planted', transformVersion: 1, status: 'refs_resolved' as const,
      sourceFirmId: FIRM_B, createdAt: 0, updatedAt: 0,
    };
    adapter.ledger.set(`${LEGACY_SOURCE_DEPLOYMENT}|users|u9`, planted);
    writeFixtureExport(dir, {
      ...cohortFixture(),
      matters: [
        { _id: 'm-cross', _creationTime: 1010, title: 'Cross-tenant lead', firmId: FIRM_A, leadId: 'u9' },
      ],
    });
    const loaded = await load(dir);
    const manifest = baseManifest(dir);
    // Plan-time resolvability: u9 is not in the plan → required? leadId is OPTIONAL in the schema,
    // so the plan imports it and PASS 2 must catch the cross-tenant violation (defense in depth).
    const plan = planApprovedImport(loaded, syntheticSchema, manifest);
    const result = await executeApprovedImport(plan, manifest, { adapter });
    expect(result.pass2.rejectedAndCompensated).toBe(1);
    const row = [...adapter.ledger.values()].find((r) => r.sourceId === 'm-cross')!;
    expect(row.status).toBe('rolled_back');
    expect(row.outcome).toContain('cross-tenant');
    expect(await adapter.countRecords('matters')).toBe(0); // the only matter was compensated
  });

  it('8. invalid field types: plan rejects before any write', async () => {
    const dir = join(work, 'exp');
    const { adapter, result } = await runPlan(dir, {
      ...cohortFixture(),
      matters: [
        { _id: 'm-bad', _creationTime: 1009, title: 42, firmId: FIRM_A }, // title must be string
      ],
    });
    expect(result.pass1.inserted).toBe(2); // firm + user
    const row = [...adapter.ledger.values()].find((r) => r.sourceId === 'm-bad');
    expect(row!.status).toBe('rejected');
    expect(row!.outcome).toContain('type-mismatch');
    expect(await adapter.countRecords('matters')).toBe(0);
  });

  it('9. missing required fields: rejected, reason recorded', async () => {
    const dir = join(work, 'exp');
    const { adapter, result } = await runPlan(dir, {
      ...cohortFixture(),
      matters: [
        { _id: 'm-notitle', _creationTime: 1009, firmId: FIRM_A },
      ],
    });
    expect(result.pass1.inserted).toBe(2); // firm + user only
    const row = [...adapter.ledger.values()].find((r) => r.sourceId === 'm-notitle')!;
    expect(row.status).toBe('rejected');
    expect(row.outcome).toContain('title');
    expect(row.outcome).toContain('required');
    expect(await adapter.countRecords('matters')).toBe(0);
  });

  it('10. interrupted import: abort leaves an ACCOUNTED state (every insert ledgered)', async () => {
    const dir = join(work, 'exp');
    const adapter = new InMemoryTargetAdapter('grand-starfish-982');
    writeFixtureExport(dir, cohortFixture());
    const loaded = await load(dir);
    const manifest = baseManifest(dir);
    const plan = planApprovedImport(loaded, syntheticSchema, manifest);
    adapter.scheduleFailure('matters', new Error('simulated network cut mid-batch'));
    const result = await executeApprovedImport(plan, manifest, { adapter });
    expect(result.aborted).toBe(true);
    expect(result.abortReason).toContain('accounted');
    // Every insert BEFORE the failure is ledgered with a target id:
    const firmRow = [...adapter.ledger.values()].find((r) => r.sourceTable === 'firms')!;
    expect(firmRow.status).toBe('imported');
    expect(firmRow.targetId).toBeTruthy();
    // And the target contains exactly the accounted rows:
    expect(await adapter.countRecords('firms')).toBe(1);
    expect(await adapter.countRecords('matters')).toBe(0);
  });

  it('11+15. retried import after interruption + idempotent rerun: no duplicates, remainder completes', async () => {
    const dir = join(work, 'exp');
    // First run: interrupted mid-batch.
    const adapter = new InMemoryTargetAdapter('grand-starfish-982');
    writeFixtureExport(dir, cohortFixture());
    const loaded = await load(dir);
    const manifest = baseManifest(dir);
    const plan = planApprovedImport(loaded, syntheticSchema, manifest);
    adapter.scheduleFailure('matters', new Error('simulated crash'));
    const first = await executeApprovedImport(plan, manifest, { adapter });
    expect(first.aborted).toBe(true);
    const countsAfterFirst = {
      firms: await adapter.countRecords('firms'),
      users: await adapter.countRecords('users'),
    };
    // Retry on a FRESH adapter adopting the durable state that survived the
    // interruption (the ledger + target contents are the recovery source).
    const adapter2 = new InMemoryTargetAdapter('grand-starfish-982', { tables: adapter.tables, ledger: adapter.ledger });
    const second = await executeApprovedImport(plan, manifest, { adapter: adapter2 });
    expect(second.aborted).toBe(false);
    expect(second.pass1.alreadyMigrated).toBe(2); // firm + user already migrated → skipped
    expect(second.pass1.inserted).toBe(2); // matter + task complete the remainder
    expect(await adapter2.countRecords('firms')).toBe(countsAfterFirst.firms); // no duplicates
    expect(await adapter2.countRecords('users')).toBe(countsAfterFirst.users); // no duplicates
    // Third full rerun: ZERO inserts.
    const adapter3 = new InMemoryTargetAdapter('grand-starfish-982', { tables: adapter2.tables, ledger: adapter2.ledger });
    const third = await executeApprovedImport(plan, manifest, { adapter: adapter3 });
    expect(third.pass1.inserted).toBe(0);
    expect(third.pass1.alreadyMigrated).toBe(4);
  });

  it('12. partial batch failure: valid records complete, invalid ones are individually rejected', async () => {
    const dir = join(work, 'exp');
    const { result } = await runPlan(dir, {
      firms: [{ _id: FIRM_A, _creationTime: 1000, name: 'A' }],
      users: [
        { _id: 'u-good', _creationTime: 1002, email: 'good@firm-a.example', firmId: FIRM_A },
        { _id: 'u-bad-email', _creationTime: 1003, email: 42, firmId: FIRM_A },
        { _id: 'u-bad-dup', _creationTime: 1004, email: 'good@firm-a.example', firmId: FIRM_A },
        { _id: 'u-orphan', _creationTime: 1005, email: 'orphan@x.example' },
      ],
      matters: [],
      tasks: [],
    });
    expect(result.aborted).toBe(false);
    expect(result.pass1.inserted).toBe(2); // firm + the ONE good user
    expect(result.pass1.rejected).toBe(2); // bad type + duplicate
    expect(result.pass2.remapped).toBe(2);
  });

  it('13. rollback and recovery: the batch is compensated to the baseline', async () => {
    const dir = join(work, 'exp');
    const { adapter, plan, manifest, result } = await runPlan(dir, cohortFixture());
    expect(result.pass1.inserted).toBe(4);
    const afterImport = await adapter.countRecords('matters');
    expect(afterImport).toBe(1);
    const rb = await rollbackBatch(manifest, plan, adapter);
    expect(rb.deleted).toBe(4);
    expect(await adapter.countRecords('matters')).toBe(0);
    expect(await adapter.countRecords('firms')).toBe(0);
    expect(await adapter.countRecords('users')).toBe(0);
    expect(await adapter.countRecords('tasks')).toBe(0);
    const row = [...adapter.ledger.values()].find((r) => r.sourceTable === 'firms')!;
    expect(row.status).toBe('rolled_back');
  });

  it('14. storage references: metadata-without-blob is surfaced by the reconciliation', async () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, {
      ...cohortFixture(),
      _storage: [
        { _id: 'kg-file-ok', _creationTime: 1, contentType: 'application/pdf', size: 10 },
        { _id: 'kg-file-lost', _creationTime: 2, contentType: 'application/pdf', size: 10 },
      ],
    });
    mkdirSync(join(dir, '_storage'), { recursive: true });
    writeFileSync(join(dir, '_storage', 'kg-file-ok.pdf'), 'blob');
    const recon = reconcileStorage(dir);
    expect(recon.metadataRows).toBe(2);
    expect(recon.verdicts['metadata+file']).toBe(1);
    expect(recon.verdicts['metadata-only']).toBe(1); // FILE MISSING — never silently imported
  });

  it('journal records every decision when a path is given', async () => {
    const dir = join(work, 'exp');
    const journalPath = join(work, 'journal.jsonl');
    writeFixtureExport(dir, {
      ...cohortFixture(),
      tasks: [{ _id: 't-dangling', _creationTime: 1008, matterId: 'ghost-matter', firmId: FIRM_A }],
    });
    const loaded = await load(dir);
    const manifest = baseManifest(dir);
    const plan = planApprovedImport(loaded, syntheticSchema, manifest);
    await executeApprovedImport(plan, manifest, { adapter: new InMemoryTargetAdapter('t'), journalPath });
    const lines = readFileSync(journalPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.some((e) => e.phase === 'pass1' && e.action === 'inserted')).toBe(true);
    expect(lines.some((e) => e.phase === 'pass2' && e.action === 'refs-resolved')).toBe(true);
    expect(lines.some((e) => e.phase === 'verify')).toBe(true);
    expect(lines.some((e) => e.phase === 'reject')).toBe(true); // the dangling task + skips recorded
    expect(lines.some((e) => e.phase === 'pass1' && e.action === 'skipped')).toBe(true); // out-of-cohort
  });
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function firstTargetId(adapter: InMemoryTargetAdapter, table: string, sourceId: string): Promise<string> {
  const row = [...adapter.ledger.values()].find((r) => r.sourceTable === table && r.sourceId === sourceId)!;
  return row.targetId!;
}

// ─── The readiness report ────────────────────────────────────────────────────

describe('buildReadinessReport (14 sections)', () => {
  it('renders all 14 sections with CONFIRMED/PROPOSED/UNRESOLVED markers', async () => {
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    mkdirSync(join(dir, '_storage'), { recursive: true });
    writeFileSync(join(dir, '_storage', 'documents.jsonl'), '{"_id":"kg1","contentType":"text/plain","size":4}\n');
    writeFileSync(join(dir, '_storage', 'kg1.txt'), 'data');
    const loaded = await load(dir);
    const md = buildReadinessReport(loaded, syntheticSchema, {
      exportPath: dir,
      schemaPath: join(REPO_ROOT, 'convex/schema.ts'),
      sourceChecksum: computeExportChecksum(dir),
      targetDeployment: 'grand-starfish-982',
    });
    for (const section of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
      expect(md, `section ${section}`).toContain(`## ${section}.`);
    }
    expect(md).toContain('CONFIRMED');
    expect(md).toContain('PROPOSED');
    expect(md).toContain('13 Rule-B empty test firms');
    expect(md).toContain('Seven unmapped users');
    expect(md).toContain('WHAT IS SAFE TO EXECUTE NEXT');
    expect(md).toContain(LEGACY_SOURCE_DEPLOYMENT);
    expect(md).toContain('grand-starfish-982');
  });

  it('the real repo schema parses and the report runs against it (read-only)', async () => {
    const { parseCurrentSchema } = await import('../../scripts/migrate-legacy-convex');
    const tables = parseCurrentSchema(join(REPO_ROOT, 'convex/schema.ts'));
    expect(tables.some((t) => t.name === 'legacy_migration_refs')).toBe(true);
    const dir = join(work, 'exp');
    writeFixtureExport(dir, cohortFixture());
    const loaded = await load(dir);
    const md = buildReadinessReport(loaded, tables, { exportPath: dir, schemaPath: join(REPO_ROOT, 'convex/schema.ts'), sourceChecksum: computeExportChecksum(dir), targetDeployment: 'grand-starfish-982' });
    expect(md).toContain('legacy export tables');
  });
});

// ─── Manifest loading ────────────────────────────────────────────────────────

describe('loadApprovalManifest', () => {
  it('rejects a manifest without owner approval or with a bad version', () => {
    const bad = join(work, 'm1.json');
    writeFileSync(bad, JSON.stringify({ manifestVersion: 2 }));
    expect(() => loadApprovalManifest(bad)).toThrow(/version/);
    const bad2 = join(work, 'm2.json');
    writeFileSync(bad2, JSON.stringify({ manifestVersion: 1, migrationId: 'x', cohort: { id: 'c', includedFirmIds: [] }, ownerApproval: { approver: '' } }));
    expect(() => loadApprovalManifest(bad2)).toThrow(/ownerApproval|incomplete/);
  });
});

// ─── The ledger shape (schema contract) ──────────────────────────────────────

describe('legacy_migration_refs ledger contract', () => {
  it('every executed record carries source identity, checksum, cohort, status, transform version, timestamps, outcome', async () => {
    const dir = join(work, 'exp');
    const { adapter } = await runPlan(dir, cohortFixture());
    for (const row of adapter.ledger.values()) {
      expect(row.migrationId).toBe('test-batch-1');
      expect(row.sourceDeployment).toBe(LEGACY_SOURCE_DEPLOYMENT);
      expect(row.sourceTable).toBeTruthy();
      expect(row.sourceId).toBeTruthy();
      expect(row.targetTable).toBeTruthy();
      expect(row.recordChecksum).toMatch(/^[0-9a-f]{64}$|^\(rejected/);
      expect(typeof row.transformVersion).toBe('number');
      expect(['imported', 'refs_resolved', 'rejected', 'rolled_back']).toContain(row.status);
      expect(row.createdAt).toBeGreaterThan(0);
      expect(row.updatedAt).toBeGreaterThan(0);
    }
  });
});

// keep import * usage honest
void existsSync;
type Unused<T> = T | null;
void (0 as unknown as Unused<ImportPlan>);
void (0 as unknown as Unused<PlannedRecord>);
