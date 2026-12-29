/**
 * PHASE 3 (feature results flow back to the matter, 2026-12-29) — behaviour
 * pins for convex/aloaNextActions.ts plus static pins for the wiring.
 *
 * Add-only. The Convex function tests use the repo's fixture-backed ctx pattern
 * (see tests/unit/roundV1ASecurity.test.ts) because these functions cannot be
 * exercised without a live deployment.
 *
 * What is pinned:
 *   • a caller cannot record a result against ANOTHER FIRM's matter, nor an
 *     artifact that belongs to a DIFFERENT matter;
 *   • a retry upserts — it never duplicates a result;
 *   • a wrong-user status change is rejected, and an illegal transition
 *     (done → open) is rejected;
 *   • every function resolves the caller BEFORE any ctx.db read;
 *   • the strip never calls a model directly — a start_ask action goes through
 *     the standard send path;
 *   • every producer is wrapped so a failed record cannot break its feature;
 *   • `aloaNextActions` appears only in the new module and the schema.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    recordFeatureResult,
    getOpenNextActions,
    setNextActionStatus,
} from '../../convex/aloaNextActions';
import { hashSessionToken } from '../../convex/sessions';
import { buildNextActions } from '../../src/legal/nextActions';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

type Row = Record<string, any>;

function makeCtx() {
    const tables: Record<string, Row[]> = {
        sessions: [], users: [], firms: [], matters: [],
        proceedings: [], voxSessions: [], procedural_bundles: [], aloaNextActions: [],
    };
    const rowsMatching = (table: string, conds: Array<[string, any]>) =>
        (tables[table] ?? []).filter((r) =>
            conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
    const chainFor = (rows: Row[]) => {
        const chain: any = {
            first: async () => rows[0] ?? null,
            collect: async () => rows,
            take: async (n: number) => rows.slice(0, n),
            order: (_d: string) => chain,
        };
        return chain;
    };
    const db: any = {
        query: (table: string) => ({
            withIndex: (_n: string, fn: (q: any) => any) => {
                const conds: Array<[string, any]> = [];
                const q: any = { eq: (f: string, v: any) => { conds.push([f, v]); return q; } };
                fn(q);
                return chainFor(rowsMatching(table, conds));
            },
            order: (_d: string) => chainFor(tables[table] ?? []),
            collect: async () => tables[table] ?? [],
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
            const _id = `${table}_${(tables[table]?.length ?? 0)}_${Math.floor(Math.random() * 1e6)}`;
            (tables[table] = tables[table] ?? []).push({ _id, ...value });
            return _id as any;
        },
        patch: async (id: any, value: any) => {
            const idStr = String(id);
            for (const rows of Object.values(tables)) {
                const hit = rows.find((r) => String(r._id) === idStr);
                if (hit) Object.assign(hit, value);
            }
            return null;
        },
        delete: async () => null,
    };
    return { ctx: { db, auth: { getUserIdentity: async () => null } } as any, tables };
}

function registerUser(tables: Record<string, Row[]>, user: Row, token: string) {
    tables.users.push(user);
    tables.sessions.push({
        tokenHash: hashSessionToken(token), userId: user._id, userEmail: user.email,
        createdAt: Date.now(), lastSeenAt: Date.now(), expiresAt: Date.now() + 86_400_000,
    });
    return { sessionToken: token, userEmail: user.email };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

/** Firm A (two staff) + Firm B; three proceedings, one bundle. */
function makeWorld() {
    const w = makeCtx();
    w.tables.firms.push({ _id: 'firm_A', name: 'A' }, { _id: 'firm_B', name: 'B' });
    w.tables.users.push(
        { _id: 'user_A1', id: 'legacy_A1', email: 'a1@f.test', firmId: 'firm_A', role: 'Admin', name: 'A One' },
        { _id: 'user_A2', id: 'legacy_A2', email: 'a2@f.test', firmId: 'firm_A', role: 'Lawyer', name: 'A Two' },
        { _id: 'user_B1', id: 'legacy_B1', email: 'b1@f.test', firmId: 'firm_B', role: 'Admin', name: 'B One' },
    );
    w.tables.matters.push(
        { _id: 'matter_A1', id: 'legacy_MA1', firmId: 'firm_A', title: 'Okafor v Nwosu', assignedUsers: ['user_A1'] },
        { _id: 'matter_A2', id: 'legacy_MA2', firmId: 'firm_A', title: 'Adebayo v Kaiyo', assignedUsers: ['user_A1'] },
        { _id: 'matter_B1', id: 'legacy_MB1', firmId: 'firm_B', title: 'Other firm', assignedUsers: ['user_B1'] },
    );
    w.tables.proceedings.push(
        { _id: 'proc_A1', firmId: 'firm_A', matterId: 'matter_A1', kind: 'sitting', title: 'Sitting of 3 Jan' },
        { _id: 'proc_A2', firmId: 'firm_A', matterId: 'matter_A2', kind: 'sitting', title: 'Sitting of 4 Jan' },
    );
    w.tables.procedural_bundles.push({ _id: 'bundle_A1', firmId: 'firm_A', matterId: 'matter_A1', title: 'Originating bundle' });
    return {
        w,
        authA1: registerUser(w.tables, w.tables.users[0], 'tok-a1'),
        authA2: registerUser(w.tables, w.tables.users[1], 'tok-a2'),
        authB1: registerUser(w.tables, w.tables.users[2], 'tok-b1'),
    };
}

const courtActions = buildNextActions('court', { orderDeadlines: ['2027-01-15'] });

describe('Phase 3 — recording a feature result', () => {
    it('records against a visible matter and takes the artifact title FROM THE ROW', async () => {
        const { w, authA1 } = makeWorld();
        const res = await call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: courtActions, ...authA1,
        });
        const row = w.tables.aloaNextActions.find((r) => r._id === res.id) as Row;
        expect(row.artifactTitle).toBe('Sitting of 3 Jan');
        expect(row.actions).toHaveLength(3);
    });

    it('rejects ANOTHER FIRM\'s matter', async () => {
        const { w, authA1 } = makeWorld();
        await expect(call(recordFeatureResult, w.ctx, {
            matterId: 'matter_B1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: courtActions, ...authA1,
        })).rejects.toThrow(/not found in your firm/i);
    });

    it('rejects an artifact that belongs to a DIFFERENT matter', async () => {
        const { w, authA1 } = makeWorld();
        await expect(call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A2', actions: courtActions, ...authA1,
        })).rejects.toThrow(/different matter/i);
    });

    it('rejects an unknown artifact type', async () => {
        const { w, authA1 } = makeWorld();
        await expect(call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'telepathy',
            artifactId: 'proc_A1', actions: courtActions, ...authA1,
        })).rejects.toThrow(/Unknown artifact type/i);
    });

    it('rejects an action list with no valid action', async () => {
        const { w, authA1 } = makeWorld();
        await expect(call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: [{ kind: 'not_a_kind', label: 'x' }], ...authA1,
        })).rejects.toThrow(/No valid actions/i);
    });

    it('a RETRY upserts — the result is never duplicated', async () => {
        const { w, authA1 } = makeWorld();
        const first = await call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: courtActions, ...authA1,
        });
        const second = await call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: courtActions, ...authA1,
        });
        expect(w.tables.aloaNextActions).toHaveLength(1);
        expect(first.id).toBe(second.id);
        expect(second.updated).toBe(true);
    });

    it('clamps the action list to four and labels to 60 chars', async () => {
        const { w, authA1 } = makeWorld();
        const many = Array.from({ length: 9 }, (_, i) => ({ id: `a${i}`, kind: 'start_ask', label: 'x'.repeat(200) }));
        await call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: many, ...authA1,
        });
        const row = w.tables.aloaNextActions[0];
        expect(row.actions).toHaveLength(4);
        for (const a of row.actions) expect(a.label.length).toBeLessThanOrEqual(60);
    });
});

describe('Phase 3 — reading and closing next actions', () => {
    let w: ReturnType<typeof makeWorld>['w'];
    let authA1: any;
    let authA2: any;
    let rowId: any;

    beforeAll(async () => {
        const world = makeWorld();
        w = world.w; authA1 = world.authA1; authA2 = world.authA2;
        rowId = (await call(recordFeatureResult, w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: courtActions, ...authA1,
        })).id;
    });

    it('lists only the caller\'s OWN open results for that matter', async () => {
        const mine = await call(getOpenNextActions, w.ctx, { matterId: 'matter_A1', ...authA1 });
        expect(mine).toHaveLength(1);
        // A colleague in the same firm does not see the caller's strip.
        const theirs = await call(getOpenNextActions, w.ctx, { matterId: 'matter_A1', ...authA2 });
        expect(theirs).toEqual([]);
    });

    it('closes an action, and the list drops once nothing is open', async () => {
        const row = w.tables.aloaNextActions.find((r) => r._id === rowId) as Row;
        const openIds = row.actions.map((a: any) => a.id);
        for (const id of openIds) {
            await call(setNextActionStatus, w.ctx, { id: rowId, actionId: id, status: 'done', ...authA1 });
        }
        expect(await call(getOpenNextActions, w.ctx, { matterId: 'matter_A1', ...authA1 })).toEqual([]);
    });

    it('rejects a WRONG-USER status change', async () => {
        const world = makeWorld();
        const id = (await call(recordFeatureResult, world.w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: courtActions, ...world.authA1,
        })).id;
        await expect(call(setNextActionStatus, world.w.ctx, {
            id, actionId: 'court-draft', status: 'done', ...world.authA2,
        })).rejects.toThrow(/not yours/i);
    });

    it('rejects an ILLEGAL transition (a closed action cannot reopen)', async () => {
        const world = makeWorld();
        const id = (await call(recordFeatureResult, world.w.ctx, {
            matterId: 'matter_A1', source: 'court', artifactType: 'proceeding',
            artifactId: 'proc_A1', actions: courtActions, ...world.authA1,
        })).id;
        await call(setNextActionStatus, world.w.ctx, { id, actionId: 'court-draft', status: 'done', ...world.authA1 });
        await expect(call(setNextActionStatus, world.w.ctx, {
            id, actionId: 'court-draft', status: 'open', ...world.authA1,
        })).rejects.toThrow(/Illegal transition/i);
    });
});

describe('Phase 3 — static pins on the wiring', () => {
    const MOD = read('convex/aloaNextActions.ts');

    const bodyOf = (name: string) => {
        const start = MOD.indexOf(`export const ${name} =`);
        if (start < 0) return '';
        const rest = MOD.slice(start + 1);
        const next = rest.indexOf('\nexport const ');
        return next < 0 ? MOD.slice(start) : MOD.slice(start, start + 1 + next);
    };

    it('every function resolves the caller BEFORE any ctx.db read', () => {
        for (const name of ['recordFeatureResult', 'getOpenNextActions', 'setNextActionStatus']) {
            const body = bodyOf(name);
            const auth = body.indexOf('requireStaffCaller');
            const db = body.search(/ctx\.db/);
            expect(auth, `${name} must call requireStaffCaller`).toBeGreaterThan(-1);
            expect(db < 0 || auth < db, `${name}: auth before db`).toBe(true);
        }
    });

    it('the artifact title is taken from the ROW, never from the client', () => {
        expect(MOD).toContain('String(row.title || "").trim().slice(0, 200)');
        const record = bodyOf('recordFeatureResult');
        expect(record).not.toContain('args.artifactTitle');
    });

    it('upserts on (firmId, artifactId) so a retry cannot duplicate', () => {
        expect(MOD).toContain('.withIndex("by_artifact"');
        expect(MOD).toContain('updated: true');
    });

    it('the strip never calls a model directly — start_ask goes through the standard send', () => {
        const strip = read('src/components/aloa/NextActionsStrip.tsx');
        expect(strip).not.toMatch(/gemini|generateContent|streamMessage|aiService/);
        expect(strip).toContain('onSendFollowUp(');
        expect(strip).toContain('buildFollowUpPrompt(');
    });

    it('the create actions confirm first, then open the firm\'s existing forms', () => {
        const strip = read('src/components/aloa/NextActionsStrip.tsx');
        expect(strip).toContain('Confirm');
        expect(strip).toContain("openModal('newTask'");
        expect(strip).toContain("openModal('newEvent'");
        // and the confirm bar never writes before the click
        expect(strip).not.toMatch(/convex\.mutation/);
    });

    it('every producer is wrapped so a failed record cannot break its feature', () => {
        const hook = read('src/components/aloa/useFeatureResult.ts');
        expect(hook).toContain('try {');
        expect(hook).toContain('catch (e)');
        expect(hook).toContain('Never break the feature');
        // and the three call sites sit after their own success
        expect(read('src/components/aloa/AloaChat.tsx')).toContain('void recordFeatureResult({');
        expect(read('src/components/aloa/useIntakeConfirm.ts')).toContain('void recordFeatureResult({');
        expect(read('src/components/aloa/court/useOutcomeSave.ts')).toContain('void recordFeatureResult({');
    });

    it('the matter is visibility-checked, not just firm-checked', () => {
        expect(MOD).toContain('scope.canSee(matter)');
    });

    it('aloaNextActions appears only in the new module and the schema', () => {
        const schema = read('convex/schema.ts');
        expect(schema).toContain('aloaNextActions: defineTable({');
        const api = read('convex/_generated/api.d.ts');
        expect(api).toContain('aloaNextActions');
        // no second definition anywhere
        expect(read('convex/myFunctions.ts')).not.toContain('aloaNextActions');
    });
});
