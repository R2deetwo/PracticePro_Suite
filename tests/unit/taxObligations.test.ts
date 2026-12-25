/**
 * taxObligations.test.ts — Guided compliance workflows (owner brief
 * 2026-12-17 §6): real-handler security + workflow tests for the new
 * tax_obligations mutations, using the V1-A/V1-B fixture-backed ctx harness
 * (sessions + strict caller verification + Convex rules).
 *
 * Matrix per the house convention: anonymous / non-admin staff / wrong firm /
 * authorised Admin — plus the workflow behaviours (checklist toggles, status
 * transitions, applicability confirmation, validation).
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  activateTaxObligationTemplate,
  updateTaxObligation,
} from '../../convex/taxCompliance';
import { hashSessionToken } from '../../convex/sessions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

type Row = Record<string, any>;

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
    const tables: Record<string, Row[]> = {
        sessions: [],
        users: [],
        firms: [],
        tax_obligations: [],
        tax_audit_log: [],
        ...(fix.tables ?? {}),
    };

    const findRows = (table: string, conds: Array<[string, any]>) =>
        (tables[table] ?? []).filter((r) => conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));

    const chainFor = (rows: Row[]) => {
        const chain: any = {
            first: async () => (rows[0] ?? null),
            unique: async () => (rows[0] ?? null),
            collect: async () => rows,
            take: async (n: number) => rows.slice(0, n),
            order: (_d: string) => chain,
            filter: (_fn: any) => chain,
        };
        return chain;
    };

    const db: any = {
        query: (table: string) => ({
            withIndex: (_name: string, fn: (q: any) => any) => {
                const conds: Array<[string, any]> = [];
                const q: any = {
                    eq: (field: string, value: any) => { conds.push([field, value]); return q; },
                };
                fn(q);
                return chainFor(findRows(table, conds));
            },
            filter: (fn: (q: any) => any) => {
                const conds: Array<[string, any]> = [];
                const q: any = { field: (f: string) => f, eq: (f: any, v: any) => { conds.push([String(f), v]); return q; } };
                try { fn(q); } catch { /* no conditions */ }
                const rows = (tables[table] ?? []).filter((r) =>
                    conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
                return chainFor(rows);
            },
            order: (_d: string) => chainFor(tables[table] ?? []),
            collect: async () => (tables[table] ?? []),
            take: async (n: number) => (tables[table] ?? []).slice(0, n),
            first: async () => (tables[table] ?? [])[0] ?? null,
        }),
        get: async (id: any) => {
            const idStr = String(id);
            for (const rows of Object.values(tables)) {
                const hit = rows.find((r) => String(r._id) === idStr);
                if (hit) return hit;
            }
            return null;
        },
        insert: async (table: string, value: any) => {
            for (const key of Object.keys(value ?? {})) {
                if (key.startsWith('_')) throw new Error(`[CONVEX-RULE] ${table}: "${key}" is reserved for system fields`);
            }
            const _id = `${table}_${tables[table]?.length ?? 0}_${Math.floor(Math.random() * 1e6)}`;
            (tables[table] = tables[table] ?? []).push({ _id, _creationTime: Date.now(), ...value });
            return _id as any;
        },
        patch: async (id: any, value: any) => {
            for (const key of Object.keys(value ?? {})) {
                if (key.startsWith('_')) throw new Error(`[CONVEX-RULE] patch: "${key}" is reserved for system fields`);
            }
            const idStr = String(id);
            for (const rows of Object.values(tables)) {
                const hit = rows.find((r) => String(r._id) === idStr);
                if (hit) Object.assign(hit, value);
            }
            return null;
        },
        delete: async (id: any) => {
            const idStr = String(id);
            for (const rows of Object.values(tables)) {
                const idx = rows.findIndex((r) => String(r._id) === idStr);
                if (idx >= 0) rows.splice(idx, 1);
            }
            return null;
        },
    };

    const ctx: any = {
        db,
        runMutation: vi.fn(async () => ({ success: true })),
        runAction: vi.fn(async () => ({ success: true })),
        runQuery: vi.fn(async () => null),
        scheduler: { runAfter: vi.fn(async () => null) },
        auth: { getUserIdentity: async () => null },
    };
    return { ctx, tables };
}

function registerUser(w: { tables: Record<string, Row[]> }, user: Row, token: string) {
    w.tables.users.push(user);
    w.tables.sessions.push({
        tokenHash: hashSessionToken(token),
        userId: user._id,
        userEmail: user.email,
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    return { sessionToken: token, userEmail: user.email };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

function makeWorld() {
    const w = makeCtx();
    w.tables.firms.push(
        { _id: 'firm-1', name: 'Ade & Partners', inviteCode: 'INV-AAA111' },
        { _id: 'firm-2', name: 'Beta Chambers', inviteCode: 'INV-BBB222' },
    );
    const ADMIN = { _id: 'u-admin', id: 'u-admin', email: 'admin@firm1.com', tokenIdentifier: 'admin@firm1.com', name: 'Ada Admin', role: 'Admin', firmId: 'firm-1' };
    const LAWYER = { _id: 'u-lawyer', id: 'u-lawyer', email: 'lawyer@firm1.com', tokenIdentifier: 'lawyer@firm1.com', name: 'Lola Lawyer', role: 'Lawyer', firmId: 'firm-1' };
    registerUser(w, ADMIN, 'tok-admin');
    registerUser(w, LAWYER, 'tok-lawyer');
    return { w, ADMIN, LAWYER };
}

const TEMPLATE_ARGS = {
    firmId: 'firm-1',
    product: 'legal' as const,
    templateKey: 'legal_vat_fees',
    title: 'VAT on legal fees — FY 2026',
    category: 'vat',
    periodLabel: 'FY 2026',
    dueDate: '2026-01-31',
    responsiblePerson: 'Ada Admin',
    checklistLabels: [
        'Confirm the VAT registration status',
        'Identify every fee invoice for the period',
        'Record output-VAT evidence entries',
    ],
};

describe('tax obligations — activateTaxObligationTemplate (SEC + workflow)', () => {
    it('rejects an anonymous caller (no session token)', async () => {
        const { w } = makeWorld();
        await expect(call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, sessionToken: undefined, userEmail: undefined }))
            .rejects.toThrow(/session|Unauthenticated|sign in/i);
    });

    it('rejects a revoked / unknown token', async () => {
        const { w } = makeWorld();
        await expect(call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, sessionToken: 'tok-bogus', userEmail: 'admin@firm1.com' }))
            .rejects.toThrow(/session|Unauthenticated|sign in|Invalid/i);
    });

    it('rejects non-Admin staff (Lawyer)', async () => {
        const { w } = makeWorld();
        await expect(call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, sessionToken: 'tok-lawyer', userEmail: 'lawyer@firm1.com' }))
            .rejects.toThrow(/Only a firm Admin/i);
    });

    it('rejects a caller whose session belongs to a different firm', async () => {
        const { w } = makeWorld();
        await expect(call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, firmId: 'firm-2', sessionToken: 'tok-admin', userEmail: 'admin@firm1.com' }))
            .rejects.toThrow(/firm/i);
    });

    it('Admin activation creates an UNVERIFIED workflow with the template checklist + audit entry', async () => {
        const { w } = makeWorld();
        const res = await call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, sessionToken: 'tok-admin', userEmail: 'admin@firm1.com' });
        expect(res.success).toBe(true);

        const ob = w.tables.tax_obligations.find((r) => String(r._id) === res.recordId)!;
        expect(ob.firmId).toBe('firm-1');
        expect(ob.product).toBe('legal');
        expect(ob.status).toBe('not_started');
        // §6.4 safeguard: templates NEVER arrive pre-confirmed.
        expect(ob.verificationBasis).toBe('template_unverified');
        expect(ob.checklist).toHaveLength(3);
        expect(ob.checklist.every((s: Row) => s.done === false)).toBe(true);
        expect(ob.templateKey).toBe('legal_vat_fees');
        expect(ob.dueDate).toBe('2026-01-31');

        const audit = w.tables.tax_audit_log.filter((a) => a.recordType === 'tax_obligation' && a.recordId === res.recordId);
        expect(audit).toHaveLength(1);
        expect(audit[0].action).toBe('obligation_created');
        expect(audit[0].reason).toMatch(/not confirmed|NOT confirmed/i);
    });

    it('rejects an empty checklist and a malformed due date', async () => {
        const { w } = makeWorld();
        await expect(call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, checklistLabels: [], sessionToken: 'tok-admin', userEmail: 'admin@firm1.com' }))
            .rejects.toThrow(/at least one checklist step/i);
        await expect(call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, dueDate: '31-01-2026', sessionToken: 'tok-admin', userEmail: 'admin@firm1.com' }))
            .rejects.toThrow(/valid calendar date/i);
    });
});

describe('tax obligations — updateTaxObligation (SEC + workflow)', () => {
    async function seedObligation(w: ReturnType<typeof makeWorld>['w']) {
        const res = await call(activateTaxObligationTemplate, w.ctx, { ...TEMPLATE_ARGS, sessionToken: 'tok-admin', userEmail: 'admin@firm1.com' });
        return String(res.recordId);
    }

    it('rejects anonymous and non-Admin callers', async () => {
        const { w } = makeWorld();
        const id = await seedObligation(w);
        await expect(call(updateTaxObligation, w.ctx, { firmId: 'firm-1', obligationId: id, status: 'completed' }))
            .rejects.toThrow(/session|Unauthenticated|sign in/i);
        await expect(call(updateTaxObligation, w.ctx, { firmId: 'firm-1', obligationId: id, status: 'completed', sessionToken: 'tok-lawyer', userEmail: 'lawyer@firm1.com' }))
            .rejects.toThrow(/Only a firm Admin/i);
    });

    it('cannot touch another firm\u2019s obligation (wrong-firm id is simply not found)', async () => {
        const { w } = makeWorld();
        const id = await seedObligation(w);
        await expect(call(updateTaxObligation, w.ctx, { firmId: 'firm-2', obligationId: id, status: 'completed', sessionToken: 'tok-admin', userEmail: 'admin@firm1.com' }))
            .rejects.toThrow(/firm/i);
    });

    it('checklist toggle marks a step done with who/when, and reopens cleanly', async () => {
        const { w } = makeWorld();
        const id = await seedObligation(w);
        await call(updateTaxObligation, w.ctx, {
            firmId: 'firm-1', obligationId: id, sessionToken: 'tok-admin', userEmail: 'admin@firm1.com',
            checklistToggle: { stepId: 'step-1', done: true },
        });
        let ob = w.tables.tax_obligations.find((r) => String(r._id) === id)!;
        expect(ob.checklist[0].done).toBe(true);
        expect(typeof ob.checklist[0].doneAt).toBe('number');
        expect(ob.checklist[0].doneBy).toBe('u-admin');

        await call(updateTaxObligation, w.ctx, {
            firmId: 'firm-1', obligationId: id, sessionToken: 'tok-admin', userEmail: 'admin@firm1.com',
            checklistToggle: { stepId: 'step-1', done: false },
        });
        ob = w.tables.tax_obligations.find((r) => String(r._id) === id)!;
        expect(ob.checklist[0].done).toBe(false);
        expect(ob.checklist[0].doneAt).toBeUndefined();
    });

    it('completing sets completedAt; reopening clears it; invalid status rejected', async () => {
        const { w } = makeWorld();
        const id = await seedObligation(w);
        await call(updateTaxObligation, w.ctx, {
            firmId: 'firm-1', obligationId: id, status: 'completed', sessionToken: 'tok-admin', userEmail: 'admin@firm1.com',
        });
        let ob = w.tables.tax_obligations.find((r) => String(r._id) === id)!;
        expect(ob.status).toBe('completed');
        expect(typeof ob.completedAt).toBe('number');

        await call(updateTaxObligation, w.ctx, {
            firmId: 'firm-1', obligationId: id, status: 'in_progress', sessionToken: 'tok-admin', userEmail: 'admin@firm1.com',
        });
        ob = w.tables.tax_obligations.find((r) => String(r._id) === id)!;
        expect(ob.status).toBe('in_progress');
        expect(ob.completedAt).toBeUndefined();

        await expect(call(updateTaxObligation, w.ctx, {
            firmId: 'firm-1', obligationId: id, status: 'finished', sessionToken: 'tok-admin', userEmail: 'admin@firm1.com',
        })).rejects.toThrow(/Unknown obligation status/i);
    });

    it('confirmApplicability flips verificationBasis exactly once, with an audit entry', async () => {
        const { w } = makeWorld();
        const id = await seedObligation(w);
        await call(updateTaxObligation, w.ctx, {
            firmId: 'firm-1', obligationId: id, confirmApplicability: true, sessionToken: 'tok-admin', userEmail: 'admin@firm1.com',
        });
        const ob = w.tables.tax_obligations.find((r) => String(r._id) === id)!;
        expect(ob.verificationBasis).toBe('firm_confirmed');
        const audit = w.tables.tax_audit_log.filter((a) => a.recordType === 'tax_obligation' && a.recordId === id);
        expect(audit.length).toBeGreaterThanOrEqual(2);
        const confirmEntry = audit.find((a) => a.action === 'obligation_updated')!;
        expect(confirmEntry.reason).toMatch(/applicability confirmed/i);
        // beforeState preserved for the audit trail
        expect(confirmEntry.beforeState.verificationBasis).toBe('template_unverified');
    });

    it('every meaningful update lands in tax_audit_log with a human reason', async () => {
        const { w } = makeWorld();
        const id = await seedObligation(w);
        await call(updateTaxObligation, w.ctx, {
            firmId: 'firm-1', obligationId: id, status: 'in_progress', notes: 'Waiting on credit notes from two clients.',
            sessionToken: 'tok-admin', userEmail: 'admin@firm1.com',
        });
        const audit = w.tables.tax_audit_log.filter((a) => a.recordType === 'tax_obligation' && a.recordId === id);
        const updateEntries = audit.filter((a) => a.action === 'obligation_updated');
        expect(updateEntries.length).toBeGreaterThanOrEqual(1);
        const last = updateEntries[updateEntries.length - 1];
        expect(last.reason).toMatch(/status \u2192 in_progress|status → in_progress/);
        expect(last.actorEmail).toBe('admin@firm1.com');
    });
});

describe('tax obligation templates — catalog safeguards (§6.4)', () => {
    it('no template seeds a rate, threshold or statutory deadline', async () => {
        const src = read('src/utils/taxObligationTemplates.ts');
        // No numeric rates/percentages inside template bodies, no hardcoded
        // statutory due dates. (The file ships labels + steps only.)
        expect(src).not.toMatch(/rate\s*[:=]\s*\d/);
        expect(src).not.toMatch(/\d+(\.\d+)?%/);
        expect(src).not.toMatch(/dueDate\s*:/);
        // The disclaimer is exported for the UI.
        expect(src).toContain('TAX_TEMPLATE_DISCLAIMER');
    });

    it('the disclaimer states it is not tax advice', async () => {
        const mod = await import('../../src/utils/taxObligationTemplates');
        expect(mod.TAX_TEMPLATE_DISCLAIMER).toMatch(/not legal or tax advice/i);
        expect(mod.templatesForProduct('legal').length).toBeGreaterThan(0);
        expect(mod.templatesForProduct('property').length).toBeGreaterThan(0);
        // every template carries a checklist
        for (const t of mod.TAX_OBLIGATION_TEMPLATES) {
            expect(t.checklist.length).toBeGreaterThanOrEqual(3);
            expect(t.title.length).toBeGreaterThan(3);
        }
    });
});
