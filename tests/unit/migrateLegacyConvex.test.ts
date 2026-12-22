/**
 * migrate-legacy-convex — synthetic-fixture suite (no real legacy data used).
 *
 * The legacy export has NOT been obtained yet (see the round report — the
 * token in hand is scoped to the wrong team). This suite proves the whole
 * reconciliation + dry-run workflow against a SYNTHETIC export built in a
 * temp directory, so the moment a real export lands, the same workflow runs
 * unchanged. It pins:
 *
 *   1. Current-schema parsing (real convex/schema.ts, read-only): table
 *      inventory, fields, required/optional, v.id() reference extraction,
 *      nested-object safety (a bag with its own `email:` key must not leak).
 *   2. Record classification: safe / transform (unknown fields) / manual
 *      (missing required, type mismatch, bad reference) / exclude (map).
 *   3. The genuine dry-run contract: writes ONLY the report file; refuses to
 *      overwrite an existing report; no deployment contact of any kind.
 *   4. The STOP gate: --import / --approve-table exit with code 3 and no
 *      import exists to run (§13: "Do not execute an actual import").
 *   5. ZIP loading (jszip) with the documented per-table documents.jsonl
 *      + generated_schema.jsonl layout.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  parseCurrentSchema,
  loadLegacyExport,
  parseJsonl,
  emitMapProposal,
  reconcileLegacyAgainstSchema,
  buildDryRunReport,
  classifyRecord,
  orderApprovedTables,
  transformRecord,
  runControlledImport,
  importCredentialVar,
  main,
  type TableMap,
  type CurrentTable,
} from '../../scripts/migrate-legacy-convex';

const REPO_ROOT = resolve(__dirname, '..', '..');
let work: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'migrate-legacy-test-'));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

// ─── Synthetic legacy export fixtures ────────────────────────────────────────

function writeFixtureExport(dir: string): void {
  mkdirSync(dir, { recursive: true });
  // users — one clean record, one missing optional fields (harmless), one
  // with an unknown field (schema drift) and a cross-table reference.
  mkdirSync(join(dir, 'users'), { recursive: true });
  writeFileSync(join(dir, 'users', 'documents.jsonl'), [
    JSON.stringify({ _id: 'u1', _creationTime: 1700000000000, email: 'counsel@firm.example', name: 'Ada Counsel', password: 'pbkdf2$hash', role: 'Admin', firmId: 'f1' }),
    JSON.stringify({ _id: 'u2', _creationTime: 1700000001000, email: 'paralegal@firm.example', name: 'Ben Paralegal' }),
    JSON.stringify({ _id: 'u3', _creationTime: 1700000002000, email: 'clerk@firm.example', name: 'Cara Clerk', password: 'h', role: 'Staff', firmId: 'f1', legacyBadgeNumber: 'X-909' }),
  ].join('\n'));

  // firms — clean, referenced by users.firmId
  mkdirSync(join(dir, 'firms'), { recursive: true });
  writeFileSync(join(dir, 'firms', 'documents.jsonl'), [
    JSON.stringify({ _id: 'f1', _creationTime: 1699990000000, name: 'Adeyemi & Partners', inviteCode: 'ADE-2024' }),
  ].join('\n'));

  // a table with NO current equivalent (zombie from a removed feature)
  mkdirSync(join(dir, 'old_onboarding_wizard'), { recursive: true });
  writeFileSync(join(dir, 'old_onboarding_wizard', 'documents.jsonl'), [
    JSON.stringify({ _id: 'o1', _creationTime: 1699900000000, step: 3, draft: '{}' }),
    JSON.stringify({ _id: 'o2', _creationTime: 1699900001000, step: 1, draft: '{}' }),
  ].join('\n'));

  writeFileSync(join(dir, 'generated_schema.jsonl'), JSON.stringify({ tables: ['users', 'firms', 'old_onboarding_wizard'] }));
}

// ─── Current schema parsing (REAL repo schema — read-only) ───────────────────

describe('parseCurrentSchema (real convex/schema.ts)', () => {
  const schemaPath = join(REPO_ROOT, 'convex/schema.ts');

  it('inventories the defineTable tables with fields', () => {
    const tables = parseCurrentSchema(schemaPath);
    const names = tables.map((t) => t.name);
    expect(names.length).toBeGreaterThanOrEqual(150);
    for (const expected of ['firms', 'users', 'matters', 'contacts', 'tasks', 'documents', 'invoices']) {
      expect(names, expected).toContain(expected);
    }
  });

  it('extracts v.id() references and required fields (real schema: sessions)', () => {
    const tables = parseCurrentSchema(schemaPath);
    const users = tables.find((t) => t.name === 'users');
    expect(users).toBeTruthy();
    expect(users!.external).toBeFalsy();
    expect(users!.fields.every((f) => f.validator.startsWith('v.'))).toBe(true);
    // NOTE (a finding of this round): users.firmId is loosened to a nullable
    // string in the current schema — most legacy ID references are.
    // v.id() references DO exist elsewhere: sessions.userId → users.
    const sessions = tables.find((t) => t.name === 'sessions');
    const userId = sessions!.fields.find((f) => f.name === 'userId');
    expect(userId!.refTable).toBe('users');
    expect(userId!.required).toBe(true);
    expect(sessions!.fields.filter((f) => f.required).map((f) => f.name))
      .toEqual(expect.arrayContaining(['tokenHash', 'userEmail', 'createdAt']));
  });

  it('nested objects never leak as top-level fields (users.email parsed once)', () => {
    const tables = parseCurrentSchema(schemaPath);
    const users = tables.find((t) => t.name === 'users')!;
    // The real users table carries a notification-preferences bag containing
    // its own `email:` key — the depth-aware scan must not flatten it in.
    expect(users.fields.filter((f) => f.name === 'email').length).toBe(1);
    expect(users.fields.filter((f) => f.name === 'email')[0].validator).not.toContain('boolean');
  });

  it('registers external-validator tables (legal schema) as external', () => {
    const tables = parseCurrentSchema(schemaPath);
    const legal = tables.find((t) => t.name === 'legal_scrape_queue');
    expect(legal).toBeTruthy();
    expect(legal!.external).toBe(true);
  });

  it('never treats commented-out tables as real', () => {
    const tmpSchema = join(work, 'schema.ts');
    writeFileSync(tmpSchema, [
      'export default defineSchema({',
      '  //  firms: defineTable({ name: v.string() }),',
      '  users: defineTable({ name: v.string() }),',
      '});',
    ].join('\n'));
    const names = parseCurrentSchema(tmpSchema).map((t) => t.name);
    expect(names).toEqual(['users']);
  });
});

// ─── Export loading ──────────────────────────────────────────────────────────

describe('loadLegacyExport', () => {
  it('loads a directory export: tables, records', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const loaded = await loadLegacyExport(dir);
    expect(loaded.kind).toBe('directory');
    const names = loaded.tables.map((t) => t.name).sort();
    expect(names).toEqual(['firms', 'old_onboarding_wizard', 'users']);
    const users = loaded.tables.find((t) => t.name === 'users')!;
    expect(users.records.length).toBe(3);
    expect(users.records[0]._id).toBe('u1');
  });

  it('loads a zip export (jszip) with per-table documents.jsonl', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('users/documents.jsonl', JSON.stringify({ _id: 'u1', email: 'a@b.example', name: 'A', password: 'h', role: 'Admin' }) + '\n');
    zip.file('firms/documents.jsonl', JSON.stringify({ _id: 'f1', name: 'F' }) + '\n');
    zip.file('generated_schema.jsonl', '{"tables":["users","firms"]}\n');
    const zipPath = join(work, 'legacy-export.zip');
    writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const loaded = await loadLegacyExport(zipPath);
    expect(loaded.kind).toBe('zip');
    expect(loaded.tables.map((t) => t.name).sort()).toEqual(['firms', 'users']);
    expect(loaded.schemaLines.length).toBe(1);
  });

  it('counts malformed JSONL lines instead of crashing', () => {
    const { malformed, records } = parseJsonl('{"_id":"ok1"}\nNOT JSON AT ALL\n{"_id":"ok2"}\n');
    expect(records.length).toBe(2);
    expect(malformed).toBe(1);
  });
});

// ─── Classification ──────────────────────────────────────────────────────────

describe('record classification', () => {
  // A SYNTHETIC current table with precisely-known validators — the real
  // schema drifts (and most legacy ID fields are loosened to nullable
  // strings), so classification is pinned on a deterministic shape.
  const synthetic: CurrentTable = {
    name: 'synthetic_users',
    fields: [
      { name: 'email', required: true, validator: 'v.string()' },
      { name: 'name', required: false, validator: 'v.optional(v.union(v.string(), v.null()))' },
      { name: 'firmId', required: false, validator: 'v.optional(v.id("firms"))', refTable: 'firms' },
      { name: 'attempts', required: false, validator: 'v.optional(v.number())' },
    ],
  };
  const currentNames = new Set(['synthetic_users', 'firms', 'users', 'matters']);
  const map: TableMap = {
    synthetic_users: { target: 'synthetic_users', status: 'safe', matchKeys: ['email'] },
  };

  it('clean record → safe', () => {
    const { cls, issues } = classifyRecord({ _id: 'uX', email: 'a@b.example' } as any, synthetic, map.synthetic_users, currentNames);
    expect(cls).toBe('safe');
    expect(issues.length).toBe(0);
  });

  it('record missing a required field → manual', () => {
    const { cls, issues } = classifyRecord({ _id: 'uY', name: 'No Email' } as any, synthetic, map.synthetic_users, currentNames);
    expect(cls).toBe('manual');
    expect(issues.some((i) => i.kind === 'missing-required' && i.field === 'email')).toBe(true);
  });

  it('record with a type-invalid required field → manual', () => {
    const { cls, issues } = classifyRecord({ _id: 'uT', email: 42 } as any, synthetic, map.synthetic_users, currentNames);
    expect(cls).toBe('manual');
    expect(issues.some((i) => i.kind === 'type-mismatch' && i.field === 'email')).toBe(true);
  });

  it('record with unknown field → transform', () => {
    const rec: any = { _id: 'uZ', email: 'a@b.example', definitelyNotInTheSchema: 42 };
    const { cls, issues } = classifyRecord(rec, synthetic, map.synthetic_users, currentNames);
    expect(cls).toBe('transform');
    expect(issues.some((i) => i.kind === 'unknown-field' && i.field === 'definitelyNotInTheSchema')).toBe(true);
  });

  it('nullable-union optional fields accept null without complaint', () => {
    const { cls } = classifyRecord({ _id: 'uN', email: 'a@b.example', name: null } as any, synthetic, map.synthetic_users, currentNames);
    expect(cls).toBe('safe');
  });

  it('a reference to a current table is type-valid; a reference to a REMOVED table is flagged manual', () => {
    const ok = classifyRecord({ _id: 'r1', email: 'a@b.example', firmId: 'legacy-firm-id' } as any, synthetic, map.synthetic_users, currentNames);
    expect(ok.cls).toBe('safe');
    const removed: CurrentTable = {
      name: 'synthetic_users',
      fields: [{ name: 'ghostId', required: false, validator: 'v.optional(v.id("ghost_table"))', refTable: 'ghost_table' }],
    };
    const bad = classifyRecord({ _id: 'r2', email: 'a@b.example', ghostId: 'g1' } as any, removed, map.synthetic_users, new Set(['synthetic_users']));
    expect(bad.cls).toBe('manual');
    expect(bad.issues.some((i) => i.kind === 'bad-reference')).toBe(true);
  });
});

// ─── Reconciliation + proposal ───────────────────────────────────────────────

describe('reconciliation dry run (synthetic fixture)', () => {
  it('classifies counts per table and flags the unmapped zombie table', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const loaded = await loadLegacyExport(dir);
    const currentTables = parseCurrentSchema(join(REPO_ROOT, 'convex/schema.ts'));
    const map: TableMap = {
      users: { target: 'users', status: 'manual', note: 'proposal' },
      firms: { target: 'firms', status: 'manual', note: 'proposal' },
      // old_onboarding_wizard intentionally unmapped
    };

    const report = reconcileLegacyAgainstSchema(loaded, currentTables, map);
    expect(report.legacyTables).toBe(3);
    expect(report.totalRecords).toBe(6);
    const users = report.tables.find((t) => t.legacyTable === 'users')!;
    expect(users.recordCount).toBe(3);
    // The real users table has NO required fields (everything optional/nullable)
    // so no record goes manual there; the schema-drift record goes transform.
    expect(users.classification.safe).toBe(2);
    expect(users.classification.transform).toBe(1);
    expect(users.classification.manual).toBe(0);

    const zombie = report.tables.find((t) => t.legacyTable === 'old_onboarding_wizard')!;
    expect(zombie.status).toBe('exclude'); // unmapped ⇒ excluded by default
    expect(zombie.classification.exclude).toBe(2);
    expect(report.unmappedLegacyTables).toContain('old_onboarding_wizard');
  });

  it('a synthetic map with a v.id() reference marks the field for remap in the report', async () => {
    // Written as a synthetic current table so the reference check does not
    // depend on the real schema's loosened ID fields.
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const loaded = await loadLegacyExport(dir);
    const synthetic: CurrentTable[] = [
      {
        name: 'users',
        fields: [
          { name: 'email', required: true, validator: 'v.string()' },
          { name: 'firmId', required: false, validator: 'v.id("firms")', refTable: 'firms' },
        ],
      },
      { name: 'firms', fields: [{ name: 'name', required: true, validator: 'v.string()' }] },
    ];
    const report = reconcileLegacyAgainstSchema(loaded, synthetic, {
      users: { target: 'users', status: 'safe', matchKeys: ['email'] },
      firms: { target: 'firms', status: 'safe' },
    });
    const users = report.tables.find((t) => t.legacyTable === 'users')!;
    expect(users.references).toContainEqual({ field: 'firmId', targets: 'firms', needsRemap: true });
    const md = buildDryRunReport(report);
    expect(md).toContain('`firmId`→`firms`');
  });

  it('name-matching proposal marks manual, never safe', async () => {
    const currentTables = parseCurrentSchema(join(REPO_ROOT, 'convex/schema.ts'));
    const proposal = emitMapProposal(['users', 'old_onboarding_wizard', 'contact'], currentTables);
    expect(proposal.users.status).toBe('manual');
    expect(proposal.users.target).toBe('users');
    expect(proposal.old_onboarding_wizard.target).toBeNull();
    // "contact" → plural hint at "contacts", still manual (never auto-approved)
    expect(proposal.contact.target).toBe('contacts');
    expect(proposal.contact.status).toBe('manual');
  });

  it('open questions surface missing match keys and external validators', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const loaded = await loadLegacyExport(dir);
    const currentTables = parseCurrentSchema(join(REPO_ROOT, 'convex/schema.ts'));
    const map: TableMap = {
      // Non-external target with a bogus match key → match-key question.
      firms: { target: 'sessions', status: 'safe', matchKeys: ['dedupKey'] },
      // External-module target → field-level manual review question.
      users: { target: 'legal_scrape_queue', status: 'safe' },
    };
    const report = reconcileLegacyAgainstSchema(loaded, currentTables, map);
    const firms = report.tables.find((t) => t.legacyTable === 'firms')!;
    expect(firms.openQuestions.some((q) => q.includes('Match key'))).toBe(true);
    const users = report.tables.find((t) => t.legacyTable === 'users')!;
    expect(users.openQuestions.some((q) => q.includes('external module'))).toBe(true);
  });

  it('the report markdown contains the dry-run banner and the blocks section', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const loaded = await loadLegacyExport(dir);
    const currentTables = parseCurrentSchema(join(REPO_ROOT, 'convex/schema.ts'));
    const report = reconcileLegacyAgainstSchema(loaded, currentTables, {
      users: { target: 'users', status: 'manual' },
    });
    const md = buildDryRunReport(report);
    expect(md).toContain('DRY RUN');
    expect(md).toContain('Blocks and open questions');
    // 2026-12-22 ID policy (controlled import executor): source IDs are
    // PRESERVED so references survive the move; the verification pass then
    // reports every reference whose target was not imported in the same run.
    expect(md).toContain('PRESERVES source IDs');
    expect(md).toContain('Reference integrity policy');
  });
});

// ─── CLI behaviour: genuine dry-run + STOP gate ──────────────────────────────

describe('CLI: dry-run writes only the report; import gate exits with STOP', () => {
  it('dry-run creates ONLY the report file in the sandbox dir and exits 0', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const reportPath = join(work, 'report.md');
    const before = new Set(readdirSync(work));
    const code = await main(['--export', dir, '--report', reportPath]);
    expect(code).toBe(0);
    const after = readdirSync(work);
    expect(after.filter((f) => !before.has(f))).toEqual(['report.md']);
    expect(readFileSync(reportPath, 'utf8')).toContain('DRY RUN');
  }, 20000);

  it('refuses to overwrite an existing report (exit 2)', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const reportPath = join(work, 'report.md');
    writeFileSync(reportPath, 'existing');
    const code = await main(['--export', dir, '--report', reportPath]);
    expect(code).toBe(2);
    expect(readFileSync(reportPath, 'utf8')).toBe('existing');
  }, 20000);

  it('--import with NO other preconditions exits 3 (STOP gate: approvals + deployment + credential required)', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const code = await main(['--export', dir, '--import']);
    expect(code).toBe(3);
  }, 20000);

  it('--approve-table (any table) without --import/--deployment/credential also hits the STOP gate', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const code = await main(['--export', dir, '--approve-table', 'users']);
    expect(code).toBe(3);
  }, 20000);

  it('full approval EXCEPT the credential exits 3 (fail-closed)', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const mapPath = join(work, 'map.json');
    writeFileSync(mapPath, JSON.stringify({ users: { status: 'safe', target: 'users' } }));
    const saved = process.env.CONVEX_OVERRIDE_ACCESS_TOKEN;
    delete process.env.CONVEX_OVERRIDE_ACCESS_TOKEN;
    delete process.env.CONVEX_DEPLOY_KEY;
    try {
      const code = await main(['--export', dir, '--map', mapPath, '--import', '--approve-table', 'users', '--deployment', 'any-deployment', '--run-dir', join(work, 'run-neg')]);
      expect(code).toBe(3);
      expect(existsSync(join(work, 'run-neg'))).toBe(false); // nothing was even set up
    } finally {
      if (saved !== undefined) process.env.CONVEX_OVERRIDE_ACCESS_TOKEN = saved;
    }
  }, 20000);

  it('credential + approvals + deployment + --no-execute runs the executor and exits 0 (journal-only rehearsal)', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const mapPath = join(work, 'map.json');
    writeFileSync(mapPath, JSON.stringify({
      firms: { status: 'safe', target: 'firms' },
      users: { status: 'safe', target: 'users' },
    }));
    const saved = process.env.CONVEX_OVERRIDE_ACCESS_TOKEN;
    process.env.CONVEX_OVERRIDE_ACCESS_TOKEN = 'test-only-not-a-real-token';
    try {
      const code = await main(['--export', dir, '--map', mapPath, '--import', '--approve-table', 'firms', '--approve-table', 'users', '--deployment', 'test-deployment', '--run-dir', join(work, 'run-rehearsal'), '--batch-size', '2', '--no-execute']);
      expect(code).toBe(0);
      const journal = JSON.parse(readFileSync(join(work, 'run-rehearsal', 'journal.json'), 'utf8'));
      expect(journal.deployment).toBe('test-deployment');
      for (const t of Object.values<any>(journal.tables)) {
        for (const b of t.batches) expect(b.status).toBe('pending'); // NOTHING executed
      }
      const verification = readFileSync(join(work, 'run-rehearsal', 'verification-report.md'), 'utf8');
      expect(verification).toContain('NO-EXECUTE REHEARSAL');
    } finally {
      if (saved !== undefined) process.env.CONVEX_OVERRIDE_ACCESS_TOKEN = saved;
      else delete process.env.CONVEX_OVERRIDE_ACCESS_TOKEN;
    }
  }, 20000);
});

// ─── Controlled import executor (2026-12-22) ─────────────────────────────────

/** Extended fixture: adds contacts (nullableString refs) and sessions (REAL
 *  v.id('users') + required fields) so reference integrity + quarantine paths
 *  run against the same table shapes the production deployment uses. */
function writeExecutorFixtureExport(dir: string): void {
  writeFixtureExport(dir);
  mkdirSync(join(dir, 'contacts'), { recursive: true });
  writeFileSync(join(dir, 'contacts', 'documents.jsonl'), [
    JSON.stringify({ _id: 'c1', _creationTime: 1700000003000, name: 'Chi Client', email: 'chi@client.example', firmId: 'f1', userId: 'u1' }),
    JSON.stringify({ _id: 'c2', _creationTime: 1700000004000, name: 'Dan Client', firmId: 'f1', userId: 'u9' }),
  ].join('\n'));
  mkdirSync(join(dir, 'sessions'), { recursive: true });
  writeFileSync(join(dir, 'sessions', 'documents.jsonl'), [
    JSON.stringify({ _id: 's1', _creationTime: 1700000005000, tokenHash: 'a'.repeat(64), userId: 'u1', userEmail: 'counsel@firm.example', createdAt: 1700000005000, lastSeenAt: 1700000005000, expiresAt: 1900000000000 }),
    JSON.stringify({ _id: 's2', _creationTime: 1700000006000, tokenHash: 'b'.repeat(64), userId: 'uX', userEmail: 'ghost@firm.example', createdAt: 1700000006000, lastSeenAt: 1700000006000, expiresAt: 1900000000000 }),
    // s3 is MISSING required tokenHash/userEmail → must be QUARANTINED, never batched.
    JSON.stringify({ _id: 's3', _creationTime: 1700000007000, userId: 'u1', createdAt: 1700000007000, lastSeenAt: 1700000007000, expiresAt: 1900000000000 }),
  ].join('\n'));
  writeFileSync(join(dir, 'generated_schema.jsonl'), JSON.stringify({ tables: ['users', 'firms', 'old_onboarding_wizard', 'contacts', 'sessions'] }));
}

function executorMap(): TableMap {
  return {
    firms: { status: 'safe', target: 'firms' },
    users: { status: 'safe', target: 'users' },
    contacts: { status: 'safe', target: 'contacts' },
    sessions: { status: 'safe', target: 'sessions' },
  };
}

const SCHEMA = join(REPO_ROOT, 'convex/schema.ts');
const okImport = () => ({ ok: true, output: 'imported' });

describe('orderApprovedTables (parents-first by v.id() dependency)', () => {
  it('imports users before sessions (sessions.userId → users)', () => {
    const current = parseCurrentSchema(SCHEMA);
    const { order, cycleNote } = orderApprovedTables(['sessions', 'users', 'firms'], executorMap(), current);
    expect(order.indexOf('users')).toBeLessThan(order.indexOf('sessions'));
    expect(cycleNote).toBeNull();
  });

  it('falls back to name order with a note on a reference cycle', () => {
    const synthetic: CurrentTable[] = [
      { name: 'a', external: false, fields: [{ name: 'bRef', required: false, validator: 'v.id("b")', refTable: 'b' }] },
      { name: 'b', external: false, fields: [{ name: 'aRef', required: false, validator: 'v.id("a")', refTable: 'a' }] },
    ];
    const map: TableMap = { a: { status: 'safe', target: 'a' }, b: { status: 'safe', target: 'b' } };
    const { cycleNote } = orderApprovedTables(['a', 'b'], map, synthetic);
    expect(cycleNote).toContain('cycle');
  });
});

describe('transformRecord (map renames + dropFields + unknown-field strip)', () => {
  const target: CurrentTable = {
    name: 'users',
    external: false,
    fields: [
      { name: 'name', required: false, validator: 'v.string()' },
      { name: 'email', required: false, validator: 'v.string()' },
      { name: 'phoneNumber', required: false, validator: 'v.string()' },
    ],
  };
  const mapEntry: TableMap['users'] = { status: 'transform', target: 'users', renames: { phone: 'phoneNumber' }, dropFields: ['internalScore'] };

  it('renames, drops and strips unknown fields; preserves system fields', () => {
    const rec = { _id: 'u1', _creationTime: 123, name: 'Ada', email: 'a@b.c', phone: '080…', internalScore: 9, notInSchema: true };
    const { record, changed } = transformRecord(rec, target, mapEntry);
    expect(changed).toBe(true);
    expect(record).toEqual({ _id: 'u1', _creationTime: 123, name: 'Ada', email: 'a@b.c', phoneNumber: '080…' });
  });

  it('reports changed=false for an already-clean record', () => {
    const { changed } = transformRecord({ _id: 'u2', name: 'Ben' }, target, mapEntry);
    expect(changed).toBe(false);
  });
});

describe('runControlledImport — NO-EXECUTE rehearsal (nothing written to any deployment)', () => {
  it('builds journal + batch files + quarantine + verification WITHOUT contacting anything', async () => {
    const dir = join(work, 'export');
    writeExecutorFixtureExport(dir);
    const runDir = join(work, 'run');
    const res = await runControlledImport({
      exportPath: dir, schemaPath: SCHEMA, map: executorMap(),
      approvedLegacyTables: ['firms', 'users', 'contacts', 'sessions'],
      deployment: 'test-deployment', runDir, batchSize: 2, noExecute: true,
    });
    // s3 (missing required) is quarantined, everything else validated.
    const st = res.journal.tables;
    expect(st['sessions'].sourceCount).toBe(3);
    expect(st['sessions'].passedValidation).toBe(2);
    expect(st['sessions'].quarantined).toBe(1);
    expect(st['users'].transformApplied).toBe(1); // u3 legacyBadgeNumber stripped
    // ALL batches pending — the executor never called the CLI.
    for (const t of Object.values(st)) for (const b of t.batches) expect(b.status).toBe('pending');
    // Quarantine file exists with machine-readable reasons; batch files exist.
    expect(existsSync(join(runDir, 'quarantine', 'sessions.jsonl'))).toBe(true);
    const q = readFileSync(join(runDir, 'quarantine', 'sessions.jsonl'), 'utf8').trim().split('\n');
    expect(JSON.parse(q[0])._quarantine.legacyId).toBe('s3');
    expect(existsSync(st['users'].batches[0].file)).toBe(true);
    // Verification is honest: zero documents imported, rehearsal note present.
    expect(res.verification.rows.every((r) => r.documentsReportedImported === 0)).toBe(true);
    expect(res.reportMd).toContain('NO-EXECUTE REHEARSAL');
  }, 20000);
});

describe('runControlledImport — approved execution (injected import fn, no real deployment)', () => {
  it('imports every batch, records parsed counts, and flags the dangling session reference', async () => {
    const dir = join(work, 'export');
    writeExecutorFixtureExport(dir);
    const res = await runControlledImport({
      exportPath: dir, schemaPath: SCHEMA, map: executorMap(),
      approvedLegacyTables: ['firms', 'users', 'contacts', 'sessions'],
      deployment: 'test-deployment', runDir: join(work, 'run'), batchSize: 2,
      runImportFn: okImport,
    });
    const st = res.journal.tables;
    expect(st['users'].batches.every((b) => b.status === 'imported')).toBe(true);
    expect(st['sessions'].batches.every((b) => b.status === 'imported')).toBe(true);
    expect(st['sessions'].batches[0].ids).toEqual(['s1', 's2']); // s3 was quarantined, not batched
    expect(res.verification.completed).toBe(true);
    const idsTotal = res.verification.rows.reduce((a, r) => a + r.idsImported, 0);
    expect(idsTotal).toBe(1 + 3 + 2 + 2); // firms + users + contacts + sessions
    // s2 → uX: uX was NOT imported in this run → UNRESOLVED, never silently accepted.
    expect(res.verification.unresolvedReferences).toEqual([
      { table: 'sessions', field: 'userId', fromId: 's2', toId: 'uX', toTable: 'users' },
    ]);
    expect(res.reportMd).toContain('Unresolved references (1)');
  }, 20000);

  it('fail-closed: a failed batch stops the WHOLE run — later tables never import', async () => {
    const dir = join(work, 'export');
    writeExecutorFixtureExport(dir);
    const res = await runControlledImport({
      exportPath: dir, schemaPath: SCHEMA, map: executorMap(),
      approvedLegacyTables: ['firms', 'users', 'contacts', 'sessions'],
      deployment: 'test-deployment', runDir: join(work, 'run'), batchSize: 2,
      runImportFn: ({ table }) => (table === 'firms' ? { ok: false, output: 'simulated deploy failure' } : okImport()),
    });
    expect(res.journal.tables['firms'].batches[0].status).toBe('failed');
    expect(res.journal.tables['firms'].batches[0].error).toContain('simulated deploy failure');
    // contacts is first in name order and imported; everything after firms is UNTOUCHED.
    expect(res.journal.tables['contacts'].batches[0].status).toBe('imported');
    for (const lt of ['users', 'sessions']) {
      expect(res.journal.tables[lt].batches.every((b) => b.status === 'pending')).toBe(true);
    }
    expect(res.verification.completed).toBe(false);
    expect(res.verification.unresolvedReferences.length).toBe(0); // nothing after the failure imported
  }, 20000);

  it('resume with the SAME journal never re-imports or blind-retries; foreign deployment is refused', async () => {
    const dir = join(work, 'export');
    writeExecutorFixtureExport(dir);
    const runDir = join(work, 'run');
    const first = await runControlledImport({
      exportPath: dir, schemaPath: SCHEMA, map: executorMap(),
      approvedLegacyTables: ['firms', 'users', 'contacts', 'sessions'],
      deployment: 'test-deployment', runDir, batchSize: 2,
      runImportFn: ({ table }) => (table === 'sessions' ? { ok: false, output: 'boom' } : okImport()),
    });
    expect(first.journal.tables['sessions'].batches[0].status).toBe('failed');

    let calls = 0;
    const second = await runControlledImport({
      exportPath: dir, schemaPath: SCHEMA, map: executorMap(),
      approvedLegacyTables: ['firms', 'users', 'contacts', 'sessions'],
      deployment: 'test-deployment', runDir, batchSize: 2,
      runImportFn: () => { calls++; return okImport(); },
    });
    expect(calls).toBe(0); // imported batches skipped; failed batches are NEVER blind-retried
    expect(second.journal.tables['users'].batches[0].status).toBe('imported');
    expect(second.journal.tables['sessions'].batches[0].status).toBe('failed');
    expect(second.verification.completed).toBe(false);

    await expect(runControlledImport({
      exportPath: dir, schemaPath: SCHEMA, map: executorMap(),
      approvedLegacyTables: ['firms'], deployment: 'OTHER-deployment', runDir, batchSize: 2,
      runImportFn: okImport,
    })).rejects.toThrow(/journal belongs to deployment/);
  }, 20000);

  it('refuses to import a table whose map status is not safe/transform', async () => {
    const dir = join(work, 'export');
    writeExecutorFixtureExport(dir);
    const map = executorMap();
    map.users = { status: 'manual', target: 'users' };
    await expect(runControlledImport({
      exportPath: dir, schemaPath: SCHEMA, map,
      approvedLegacyTables: ['users'], deployment: 'test-deployment',
      runDir: join(work, 'run'), runImportFn: okImport,
    })).rejects.toThrow(/only 'safe' or 'transform'/);
  }, 20000);
});

describe('importCredentialVar (custody discipline: credential from the environment only)', () => {
  it('detects whichever deployment credential is present, never a hardcoded one', () => {
    const savedToken = process.env.CONVEX_OVERRIDE_ACCESS_TOKEN;
    const savedKey = process.env.CONVEX_DEPLOY_KEY;
    try {
      delete process.env.CONVEX_OVERRIDE_ACCESS_TOKEN;
      delete process.env.CONVEX_DEPLOY_KEY;
      expect(importCredentialVar()).toBeNull();
      process.env.CONVEX_DEPLOY_KEY = 'x';
      expect(importCredentialVar()).toBe('CONVEX_DEPLOY_KEY');
      delete process.env.CONVEX_DEPLOY_KEY;
      process.env.CONVEX_OVERRIDE_ACCESS_TOKEN = 'x';
      expect(importCredentialVar()).toBe('CONVEX_OVERRIDE_ACCESS_TOKEN');
    } finally {
      if (savedToken !== undefined) process.env.CONVEX_OVERRIDE_ACCESS_TOKEN = savedToken; else delete process.env.CONVEX_OVERRIDE_ACCESS_TOKEN;
      if (savedKey !== undefined) process.env.CONVEX_DEPLOY_KEY = savedKey; else delete process.env.CONVEX_DEPLOY_KEY;
    }
  });
});
