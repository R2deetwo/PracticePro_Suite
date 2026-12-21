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
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs';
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
    expect(md).toContain('old-to-new ID map');
    expect(md).toContain('legacy_migration_refs');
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

  it('--import exits 3 (STOP gate) and no import executor exists', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const code = await main(['--export', dir, '--import']);
    expect(code).toBe(3);
  }, 20000);

  it('--approve-table (any table) also hits the STOP gate', async () => {
    const dir = join(work, 'export');
    writeFixtureExport(dir);
    const code = await main(['--export', dir, '--approve-table', 'users']);
    expect(code).toBe(3);
  }, 20000);
});
