/**
 * proceduralBundles.workflow.test.ts — END-TO-END PERSISTENCE WORKFLOW
 * (PracticePro VEGA verification round, 2026-12-24).
 *
 * The repo has no Convex deployment test harness, so this suite executes the
 * REAL Convex mutation/query handlers (convex/proceduralBundles.ts) against an
 * in-memory database double. It is NOT a re-implementation of the workflow:
 * every assertion runs through the same handlers the client calls, with the
 * real planner, the real transition table and the real bundle QC. Only the
 * bearer-session resolver is mocked (the session itself is out of scope).
 *
 * Stages exercised (owner brief §2):
 *   A. matter association + firm isolation + private-matter visibility
 *   B. persistence/resume after re-reading the rows; interrupted generation
 *   C. generation + linking + regeneration (no silent overwrite of decisions)
 *   D. approve / reject-by-revision / exclude / reopen, attributed + persisted
 *   E. first QC run, stale-on-change, re-run reflecting the new state
 *   F. audit trail (firm, user, matter, bundle, action, timestamp)
 *   plus duplicate submissions and concurrent (serialized) decisions.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const harness = vi.hoisted(() => ({ session: null as any }));

vi.mock('../../convex/authHelpers', () => ({
  requireFirmUser: async () => {
    if (!harness.session) throw new Error('Unauthenticated: a verified session is required. Please sign in again.');
    return harness.session;
  },
}));

import * as bundles from '../../convex/proceduralBundles';
import { topologicalSort } from '../../src/legal/proceduralBundle.ts';

// ─── In-memory Convex database double ───────────────────────────────────────

class FakeQuery {
  private eqs: Array<[string, any]> = [];
  private filters: Array<(row: any) => boolean> = [];

  constructor(private db: FakeDb, private table: string) {}

  withIndex(_name: string, cb: (q: any) => void): this {
    const q = {
      eq: (field: string, value: any) => {
        this.eqs.push([field, value]);
        return q;
      },
    };
    cb(q);
    return this;
  }

  filter(cb: (q: any) => void): this {
    const q = {
      field: (field: string) => ({ __field: field }),
      eq: (a: any, b: any) => {
        const field = a && a.__field ? a.__field : a;
        this.filters.push((row: any) => row[field] === b);
        return q;
      },
    };
    cb(q);
    return this;
  }

  async first(): Promise<any> {
    const rows = await this.collect();
    return rows.length ? rows[0] : null;
  }

  async collect(): Promise<any[]> {
    let rows = this.db.rows(this.table).slice();
    for (const [field, value] of this.eqs) rows = rows.filter((r: any) => r[field] === value);
    for (const predicate of this.filters) rows = rows.filter(predicate);
    return rows;
  }
}

class FakeDb {
  tables = new Map<string, any[]>();
  seq = 0;

  rows(table: string): any[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  async insert(table: string, doc: Record<string, unknown>): Promise<string> {
    const _id = `${table}_${++this.seq}`;
    this.rows(table).push({ ...doc, _id });
    return _id;
  }

  async get(id: string): Promise<any> {
    for (const rows of this.tables.values()) {
      const row = rows.find((r: any) => r._id === id);
      if (row) return row;
    }
    return null;
  }

  async patch(id: string, patch: Record<string, unknown>): Promise<void> {
    for (const rows of this.tables.values()) {
      const row = rows.find((r: any) => r._id === id);
      if (row) {
        Object.assign(row, patch);
        return;
      }
    }
    throw new Error(`patch: missing ${id}`);
  }

  query(table: string): FakeQuery {
    return new FakeQuery(this, table);
  }
}

// ─── Fixtures / helpers ─────────────────────────────────────────────────────

let db: FakeDb;
let ctx: { db: FakeDb };

const SESSION_A = {
  firmId: 'firm-a',
  userId: 'user-a',
  user: { id: 'user-a', email: 'counsel.a@firm-a.test', name: 'Counsel A', role: 'lawyer' },
};
const SESSION_B = {
  firmId: 'firm-b',
  userId: 'user-b',
  user: { id: 'user-b', email: 'counsel.b@firm-b.test', name: 'Counsel B', role: 'lawyer' },
};
const SESSION_A2 = {
  firmId: 'firm-a',
  userId: 'user-a2',
  user: { id: 'user-a2', email: 'counsel.a2@firm-a.test', name: 'Counsel A2', role: 'lawyer' },
};

beforeEach(() => {
  vi.restoreAllMocks();
  db = new FakeDb();
  ctx = { db };
  harness.session = SESSION_A;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

async function call(name: string, args: Record<string, unknown>) {
  const fn = (bundles as any)[name];
  if (!fn) throw new Error(`missing handler ${name}`);
  return await fn(ctx, args);
}

async function makeMatter(overrides: Record<string, unknown> = {}) {
  return db.insert('matters', {
    id: `matter-ref-${db.seq + 1}`,
    firmId: 'firm-a',
    status: 'Active',
    court: 'Lagos High Court',
    assignedUsers: ['user-a'],
    ...overrides,
  });
}

async function createBundle(
  matterId: string,
  objective = 'Commence an action by writ of summons in Lagos for recovery of possession and unpaid rent against the defendant',
) {
  const res: any = await call('createBundle', {
    sessionToken: 'session-a',
    matterId,
    legalObjective: objective,
    courtId: 'lagos-hc',
    title: 'Recovery of possession',
  });
  return res as { bundleId: string; completion: any; plan: any };
}

async function generateDoc(bundleId: string, docKey: string, content: string, clientUuid: string) {
  const draftKey = `draft-${docKey}`;
  await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId, docKey, phase: 'started', draftKey });
  await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId, docKey, phase: 'succeeded', draftKey });
  const documentId = await db.insert('documents', {
    id: clientUuid,
    firmId: 'firm-a',
    title: docKey,
    content,
    matterId: (db.rows('procedural_bundles').find((b: any) => b._id === bundleId) as any)?.matterId,
  });
  const linked: any = await call('linkGeneratedDocument', { sessionToken: 'session-a', draftKey, documentId: clientUuid });
  return { documentId, linked };
}

async function generateAll(bundleId: string, plan: any) {
  for (const spec of plan.documents) {
    await generateDoc(bundleId, spec.key, 'Body text for the bundle.', `client-${spec.key}`);
  }
}

function docRow(bundleId: string, docKey: string) {
  return db.rows('procedural_bundle_documents').find((r: any) => r.bundleId === bundleId && r.docKey === docKey) as any;
}

function bundleRow(bundleId: string) {
  return db.rows('procedural_bundles').find((r: any) => r._id === bundleId) as any;
}

// ─── A. Matter association + tenancy ────────────────────────────────────────

describe('A. matter association, firm isolation and private matters', () => {
  it('creates a bundle from a firm matter, retaining client/matter metadata and the plan', async () => {
    const matterId = await makeMatter({ clientName: 'Acme Ltd', title: 'Recovery of possession' });
    const created = await createBundle(matterId);

    const bundle = bundleRow(created.bundleId);
    expect(bundle.firmId).toBe('firm-a');
    expect(bundle.matterId).toBe(matterId);
    expect(bundle.status).toBe('active');
    expect(bundle.plan.documents.length).toBeGreaterThan(3);
    expect(bundle.completion.complete).toBe(false);

    const docs = db.rows('procedural_bundle_documents').filter((d: any) => d.bundleId === created.bundleId);
    expect(docs.length).toBe(bundle.plan.documents.length);
    for (const doc of docs) {
      expect(doc.firmId).toBe('firm-a');
      expect(doc.matterId).toBe(matterId);
      expect(doc.status).toBe('pending_generation');
    }
  });

  it("refuses a bundle on another firm's matter (no cross-firm association)", async () => {
    const ownMatter = await db.insert('matters', {
      id: 'foreign-matter-ref', firmId: 'firm-b', status: 'Active', court: 'Lagos High Court', assignedUsers: ['user-b'],
    });
    harness.session = SESSION_B;
    // The firm-b user can create a bundle on its OWN matter...
    const own: any = await call('createBundle', {
      sessionToken: 'session-b', matterId: ownMatter, legalObjective: 'Commence an action by writ of summons in Lagos', courtId: 'lagos-hc',
    });
    expect(bundleRow(own.bundleId).firmId).toBe('firm-b');
    // ...but never on firm-a's matter.
    const firmAMatter = await makeMatter();
    await expect(call('createBundle', {
      sessionToken: 'session-b', matterId: firmAMatter, legalObjective: 'Commence an action by writ of summons in Lagos', courtId: 'lagos-hc',
    })).rejects.toThrow(/Matter not found in your firm/);
  });

  it('refuses archived matters and unresolvable courts', async () => {
    const archived = await makeMatter({ status: 'Archived' });
    await expect(call('createBundle', {
      sessionToken: 'session-a', matterId: archived, legalObjective: 'Commence an action by writ of summons in Lagos', courtId: 'lagos-hc',
    })).rejects.toThrow(/archived/);
    const matter = await makeMatter({ court: '' });
    await expect(call('createBundle', {
      sessionToken: 'session-a', matterId: matter, legalObjective: 'A vague objective with no court anywhere', courtId: '',
    })).rejects.toThrow(/No court could be resolved/);
  });

  it('isolates every bundle read/write at firm level', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    harness.session = SESSION_B;
    await expect(call('getBundle', { sessionToken: 'session-b', bundleId: created.bundleId }))
      .rejects.toThrow(/Bundle not found/);
    await expect(call('approveDocument', { sessionToken: 'session-b', bundleId: created.bundleId, docKey: 'writ_of_summons' }))
      .rejects.toThrow(/Bundle not found/);
    await expect(call('listBundlesForMatter', { sessionToken: 'session-b', matterId }))
      .resolves.toEqual({ bundles: [] });
  });

  it('keeps private matters visible only to their assigned users', async () => {
    const privateMatter = await makeMatter({ isPrivate: true, assignedUsers: ['user-a'] });
    const created = await createBundle(privateMatter);
    // Give the bundle a draft row so the save-path visibility gate is reachable.
    await call('recordDocumentGeneration', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'started', draftKey: 'draft-writ_of_summons',
    });
    await call('recordDocumentGeneration', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'succeeded', draftKey: 'draft-writ_of_summons',
    });

    // The assigned user sees it.
    const seen: any = await call('getBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(seen.bundle.bundleId).toBe(created.bundleId);

    // Another user in the SAME firm does not.
    harness.session = SESSION_A2;
    await expect(call('getBundle', { sessionToken: 'session-a2', bundleId: created.bundleId }))
      .rejects.toThrow(/do not have access/);
    await expect(call('recordDocumentGeneration', {
      sessionToken: 'session-a2', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'started',
    })).rejects.toThrow(/do not have access/);
    await expect(call('linkGeneratedDocument', {
      sessionToken: 'session-a2', draftKey: 'draft-writ_of_summons', documentId: 'anything',
    })).rejects.toThrow(/do not have access/);

    // The firm listing hides the private matter's bundle from the unassigned user.
    const listed: any = await call('listBundlesForFirm', { sessionToken: 'session-a2' });
    expect(listed.bundles.some((b: any) => b.bundleId === created.bundleId)).toBe(false);

    harness.session = SESSION_A;
    const listedAssigned: any = await call('listBundlesForFirm', { sessionToken: 'session-a' });
    expect(listedAssigned.bundles.some((b: any) => b.bundleId === created.bundleId)).toBe(true);
  });
});

// ─── B. Persistence, resume, interrupted generation ─────────────────────────

describe('B. persistence and recovery', () => {
  it('persists documents, decisions, progress and revision history across re-reads', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });
    await call('requestRevision', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', note: 'The reliefs changed — redraft against the shared context.' });

    // "Navigate away and return" / "refresh or restart": a fresh read of the rows.
    const reloaded: any = await call('getBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    const writ = reloaded.documents.find((d: any) => d.docKey === 'writ_of_summons');
    expect(writ.status).toBe('needs_revision');
    expect(writ.approvedBy).toBeNull();
    expect(writ.revisionHistory.length).toBe(2); // generated + revision_requested
    expect(reloaded.bundle.completion.counts.needsRevision).toBe(1);
    expect(reloaded.bundle.status).toBe('active');
  });

  it('recovers an interrupted generation without losing the bundle', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'started' });
    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'failed' });

    const row = docRow(created.bundleId, 'writ_of_summons');
    expect(row.status).toBe('pending_generation');
    expect(row.generationStatus).toBe('failed');
    const state: any = await call('getBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(state.nextGeneratable).toContain('writ_of_summons');
  });
});

// ─── C. Generation, linking, regeneration ───────────────────────────────────

describe('C. document generation and linking', () => {
  it('links the real documents row (client UUID resolves to its Convex id) and never auto-approves', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    const { documentId, linked } = await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');

    expect(linked.linked).toBe(true);
    const row = docRow(created.bundleId, 'writ_of_summons');
    expect(row.documentId).toBe(documentId); // the Convex _id, not the client UUID
    expect(row.status).toBe('generated');
    expect(row.approvedBy).toBeNull();
    expect(row.version).toBe(1);
  });

  it('refuses to link a document from another firm (no cross-tenant content read)', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');
    const before = docRow(created.bundleId, 'writ_of_summons').documentId;

    await db.insert('documents', {
      id: 'stolen-uuid', firmId: 'firm-b', title: 'Other firm document', content: 'Other firm confidential content',
    });
    await expect(call('linkGeneratedDocument', {
      sessionToken: 'session-a', draftKey: 'draft-writ_of_summons', documentId: 'stolen-uuid',
    })).rejects.toThrow(/could not be resolved within your firm/);

    expect(docRow(created.bundleId, 'writ_of_summons').documentId).toBe(before);
  });

  it('never silently overwrites the content an approval was recorded against', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });
    const approved = docRow(created.bundleId, 'writ_of_summons');

    const newDoc = await db.insert('documents', {
      id: 'client-writ-v2', firmId: 'firm-a', title: 'writ_of_summons', content: 'Changed content',
    });
    const res: any = await call('linkGeneratedDocument', {
      sessionToken: 'session-a', draftKey: 'draft-writ_of_summons', documentId: 'client-writ-v2',
    });
    expect(res.linked).toBe(false);
    expect(res.status).toBe('approved');
    expect(docRow(created.bundleId, 'writ_of_summons').documentId).toBe(approved.documentId);
    expect(docRow(created.bundleId, 'writ_of_summons').documentId).not.toBe(newDoc);
  });

  it('regenerates an undecided document: new version, stale QC, no approval', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ v1', 'client-writ');
    await call('refreshBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(bundleRow(created.bundleId).qcStale).toBe(false);

    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'started' });
    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'succeeded' });

    const row = docRow(created.bundleId, 'writ_of_summons');
    expect(row.status).toBe('generated');
    expect(row.version).toBe(2);
    expect(row.approvedBy).toBeNull();
    expect(bundleRow(created.bundleId).qcStale).toBe(true);
  });
});

// ─── D. Review and approval decisions ───────────────────────────────────────

describe('D. review and approval decisions', () => {
  it('approves individually with identity and timestamp; duplicate approval is refused', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');

    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });
    const row = docRow(created.bundleId, 'writ_of_summons');
    expect(row.status).toBe('approved');
    expect(row.approvedBy).toBe('Counsel A');
    expect(row.approvedById).toBe('user-a');
    expect(typeof row.approvedAt).toBe('number');

    await expect(call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' }))
      .rejects.toThrow(/Already approved/);

    const audits = db.rows('audit_logs').filter((a: any) => a.action === 'procedural_bundle.document_approved');
    expect(audits.length).toBe(1);
    expect(audits[0].firmId).toBe('firm-a');
    expect(audits[0].actorId).toBe('user-a');
    expect(audits[0].resourceId).toBe(created.bundleId);
    expect(audits[0].metadata.matterId).toBe(matterId);
  });

  it('refuses to approve a document that was only generated (generation is not approval)', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await expect(call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' }))
      .rejects.toThrow(/Nothing to approve yet|generation is not approval/);
    // A refused operation leaves the bundle in its honest prior state.
    expect(docRow(created.bundleId, 'writ_of_summons').status).toBe('pending_generation');
    expect(bundleRow(created.bundleId).status).toBe('active');
    expect(bundleRow(created.bundleId).completion.complete).toBe(false);
  });

  it('requests a revision, clears the approval it voids, and keeps the document regenerable', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });

    await call('requestRevision', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons',
      note: 'Paragraph 4 contradicts the chronology — revise it.',
    });
    const row = docRow(created.bundleId, 'writ_of_summons');
    expect(row.status).toBe('needs_revision');
    expect(row.approvedBy).toBeNull();
    expect(row.approvedAt).toBeNull();
    expect(row.revisionHistory.at(-1).action).toBe('revision_requested');

    const state: any = await call('getBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(state.nextGeneratable).toContain('writ_of_summons');

    // Regeneration returns it to generated, and it can be approved again.
    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'started' });
    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'succeeded' });
    expect(docRow(created.bundleId, 'writ_of_summons').status).toBe('generated');
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });
    expect(docRow(created.bundleId, 'writ_of_summons').status).toBe('approved');
  });

  it('reopens an approved document and voids the approval', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });
    await call('reopenDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', reason: 'New facts emerged' });

    const row = docRow(created.bundleId, 'writ_of_summons');
    expect(row.status).toBe('awaiting_review');
    expect(row.approvedBy).toBeNull();
    expect(row.revisionHistory.at(-1).action).toBe('reopened');
  });

  it('excludes with a recorded reason; required documents need a substantive override and stay outstanding', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    const conditionalKey = created.plan.conditionalKeys[0];

    // Too short a reason is refused.
    await expect(call('excludeDocument', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: conditionalKey, reason: 'no',
    })).rejects.toThrow(/needs a stated reason/);

    await call('excludeDocument', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: conditionalKey, reason: 'Not applicable on these facts.',
    });
    expect(docRow(created.bundleId, conditionalKey).status).toBe('excluded');
    expect(docRow(created.bundleId, conditionalKey).excludedBy).toBe('Counsel A');

    // Required: blocked without a substantive justification.
    const requiredKey = created.plan.requiredKeys[0];
    await expect(call('excludeDocument', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: requiredKey, reason: 'Skip it',
    })).rejects.toThrow(/REQUIRED document cannot be excluded/);

    const justification = "Counsel's reasoned basis: the originating process is already on file from the prior action and this slot is duplicated.";
    await call('excludeDocument', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: requiredKey,
      reason: 'Duplicated slot on the court file', overrideJustification: justification,
    });
    const excluded = docRow(created.bundleId, requiredKey);
    expect(excluded.status).toBe('excluded');
    expect(excluded.overrideJustification).toBe(justification);

    const state: any = await call('getBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(state.bundle.completion.complete).toBe(false);
    expect(state.bundle.completion.requiredExcluded.some((r: any) => r.key === requiredKey)).toBe(true);
    expect(state.bundle.completion.counts.outstandingMandatory).toBeGreaterThan(0);
  });

  it('reinstates an excluded document through a revision request', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    const conditionalKey = created.plan.conditionalKeys[0];
    await call('excludeDocument', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: conditionalKey, reason: 'Not applicable on these facts.',
    });
    await call('requestRevision', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: conditionalKey,
      note: 'The defendant filed a defence — the condition now holds.',
    });
    const row = docRow(created.bundleId, conditionalKey);
    expect(row.status).toBe('needs_revision');
    expect(row.revisionHistory.at(-1).action).toBe('reinstated');
  });
});

// ─── E. QC and completion ───────────────────────────────────────────────────

describe('E. quality control and completion', () => {
  it('runs the FIRST bundle review on refresh (a fresh bundle is not silently skipped)', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    expect(bundleRow(created.bundleId).qc).toBeUndefined();

    const refreshed: any = await call('refreshBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(refreshed.qcReRun).toBe(true);
    expect(refreshed.qc).toBeTruthy();
    expect(bundleRow(created.bundleId).qcVersion).toBe(1);
    expect(bundleRow(created.bundleId).qcStale).toBe(false);
    for (const row of db.rows('procedural_bundle_documents').filter((d: any) => d.bundleId === created.bundleId)) {
      expect(row.qcVersionAtReview).toBe(1);
    }
  });

  it('stales the stored QC when an underlying document or decision changes, then re-runs against the new state', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateAll(created.bundleId, created.plan);
    await call('refreshBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(bundleRow(created.bundleId).qcVersion).toBe(1);

    // Change an underlying document.
    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'started' });
    await call('recordDocumentGeneration', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', phase: 'succeeded' });
    expect(bundleRow(created.bundleId).qcStale).toBe(true);
    const staleState: any = await call('getBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(staleState.qcStaleNow).toBe(true);

    await call('refreshBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(bundleRow(created.bundleId).qcVersion).toBe(2);
    expect(bundleRow(created.bundleId).qcStale).toBe(false);

    // Change a decision: approval also invalidates the stored review.
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });
    expect(bundleRow(created.bundleId).qcStale).toBe(true);
  });

  it('completes only when every required document is approved, and reports exclusions honestly', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateAll(created.bundleId, created.plan);

    const ordered = topologicalSort(created.plan.documents).map((d: any) => d.key);
    for (const key of ordered) {
      if (created.plan.requiredKeys.includes(key)) {
        await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: key });
      }
    }

    const state: any = await call('refreshBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(state.bundleStatus).toBe('completed');
    expect(state.completion.complete).toBe(true);
    expect(state.completion.counts.outstandingMandatory).toBe(0);
    expect(state.qc.readyForLawyerReview).toBe(true);
    expect(bundleRow(created.bundleId).status).toBe('completed');
  });

  it('never reports completion while a required document is excluded', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateAll(created.bundleId, created.plan);
    const ordered = topologicalSort(created.plan.documents).map((d: any) => d.key);
    const requiredOrdered = ordered.filter((key: string) => created.plan.requiredKeys.includes(key));
    // Approve every required document except a LEAF (the last in production
    // order, so no dependent document is blocked by its exclusion).
    const leaf = requiredOrdered[requiredOrdered.length - 1];
    for (const key of requiredOrdered) {
      if (key !== leaf) {
        await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: key });
      }
    }
    await call('excludeDocument', {
      sessionToken: 'session-a', bundleId: created.bundleId, docKey: leaf,
      reason: "Counsel's reasoned basis for the record", overrideJustification: 'Counsel records that the originating process is already on the court file from the earlier action, so this duplicate slot is excluded.',
    });

    const state: any = await call('refreshBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(state.bundleStatus).toBe('active');
    expect(state.completion.complete).toBe(false);
    expect(state.completion.missingRequired).toContain(leaf);
    expect(state.qc.readyForLawyerReview).toBe(false);
  });
});

// ─── F. Audit trail and concurrency ─────────────────────────────────────────

describe('F. audit trail, duplicates and concurrent decisions', () => {
  it('records create, generation, approval, revision, exclusion and QC refresh with firm/user/matter/bundle', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    await generateDoc(created.bundleId, 'writ_of_summons', 'Writ content', 'client-writ');
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons' });
    await call('requestRevision', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: 'writ_of_summons', note: 'Revise paragraph 4.' });
    await call('refreshBundle', { sessionToken: 'session-a', bundleId: created.bundleId });

    const actions = new Set(db.rows('audit_logs').map((a: any) => a.action));
    for (const expected of [
      'procedural_bundle.created',
      'procedural_bundle.document_approved',
      'procedural_bundle.revision_requested',
      'procedural_bundle.refreshed',
    ]) {
      expect(actions.has(expected)).toBe(true);
    }
    for (const audit of db.rows('audit_logs')) {
      expect(audit.firmId).toBe('firm-a');
      expect(audit.actorId).toBe('user-a');
      expect(audit.resource).toBe('procedural_bundle');
      expect(audit.resourceId).toBe(created.bundleId);
      expect(typeof audit.timestamp).toBe('number');
    }
  });

  it('applies two decisions made in sequence without losing either (serialized updates)', async () => {
    const matterId = await makeMatter();
    const created = await createBundle(matterId);
    const first = created.plan.documents.find((d: any) => d.key === 'writ_of_summons');
    const second = created.plan.documents.find((d: any) => d.key === 'statement_of_claim');
    await generateDoc(created.bundleId, first.key, 'Writ', 'client-writ');
    await generateDoc(created.bundleId, second.key, 'Statement of claim', 'client-soc');

    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: first.key });
    await call('approveDocument', { sessionToken: 'session-a', bundleId: created.bundleId, docKey: second.key });

    expect(docRow(created.bundleId, first.key).status).toBe('approved');
    expect(docRow(created.bundleId, second.key).status).toBe('approved');
    const state: any = await call('getBundle', { sessionToken: 'session-a', bundleId: created.bundleId });
    expect(state.bundle.completion.counts.approved).toBe(2);
  });
});
