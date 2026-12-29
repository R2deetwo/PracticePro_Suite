/**
 * PHASE 1 (matter-bound threads, 2026-12-29) — behaviour pins for the new
 * conversation functions in convex/myFunctions.ts.
 *
 * Add-only: nothing here weakens an existing pin. The harness follows the
 * fixture-backed ctx pattern the repo already uses (see
 * tests/unit/roundV1ASecurity.test.ts) because these functions cannot be
 * exercised without a live Convex deployment.
 *
 * What is pinned:
 *   • the OWNER can rename, pin and archive their own thread, and none of those
 *     bumps `updatedAt` (it would reorder history);
 *   • another user in the SAME FIRM cannot touch it — ownership is the
 *     session caller's id, never a client-supplied id;
 *   • a matter from ANOTHER FIRM cannot be bound, and neither can a private
 *     matter the caller cannot see;
 *   • pre-phase rows (no new fields at all) still list exactly as before;
 *   • archived rows are hidden by default and returned on request.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import {
    createAloaConversation,
    updateAloaConversation,
    bindAloaConversationToMatter,
    getAloaConversations,
} from '../../convex/myFunctions';
import { hashSessionToken } from '../../convex/sessions';

type Row = Record<string, any>;

/** A compact Convex-shaped ctx over in-memory tables (same contract as the
 *  Round V1-A harness). */
function makeCtx() {
    const tables: Record<string, Row[]> = {
        sessions: [],
        users: [],
        firms: [],
        matters: [],
        aloaConversations: [],
        aloaMessages: [],
    };

    const rowsMatching = (table: string, conds: Array<[string, any]>) =>
        (tables[table] ?? []).filter((r) =>
            conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)),
        );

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
            withIndex: (_name: string, fn: (q: any) => any) => {
                const conds: Array<[string, any]> = [];
                const q: any = {
                    eq: (field: string, value: any) => { conds.push([field, value]); return q; },
                };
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
        delete: async (id: any) => {
            const idStr = String(id);
            for (const rows of Object.values(tables)) {
                const i = rows.findIndex((r) => String(r._id) === idStr);
                if (i >= 0) rows.splice(i, 1);
            }
            return null;
        },
    };

    const ctx: any = {
        db,
        auth: { getUserIdentity: async () => null },
    };
    return { ctx, tables };
}

/** Register a staff user plus a VALID bearer session; returns the auth args. */
function registerUser(tables: Record<string, Row[]>, user: Row, token: string) {
    tables.users.push(user);
    tables.sessions.push({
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

/** Build the world: firm A (two staff), firm B (one staff), three matters. */
function makeWorld() {
    const w = makeCtx();
    w.tables.firms.push({ _id: 'firm_A', name: 'Firm A' }, { _id: 'firm_B', name: 'Firm B' });
    w.tables.users.push(
        { _id: 'user_A1', id: 'legacy_A1', email: 'a1@firm.test', firmId: 'firm_A', role: 'Admin', name: 'A One' },
        { _id: 'user_A2', id: 'legacy_A2', email: 'a2@firm.test', firmId: 'firm_A', role: 'Lawyer', name: 'A Two' },
        { _id: 'user_B1', id: 'legacy_B1', email: 'b1@firm.test', firmId: 'firm_B', role: 'Admin', name: 'B One' },
    );
    w.tables.matters.push(
        { _id: 'matter_A1', id: 'legacy_MA1', firmId: 'firm_A', title: 'Okafor v Nwosu', assignedUsers: ['user_A1'] },
        { _id: 'matter_A_PRIVATE', id: 'legacy_MAP', firmId: 'firm_A', title: 'Secret matter', isPrivate: true, assignedUsers: ['user_A2'] },
        { _id: 'matter_B1', id: 'legacy_MB1', firmId: 'firm_B', title: 'Other firm matter', assignedUsers: ['user_B1'] },
    );
    const authA1 = registerUser(w.tables, w.tables.users[0], 'token-a1');
    const authA2 = registerUser(w.tables, w.tables.users[1], 'token-a2');
    const authB1 = registerUser(w.tables, w.tables.users[2], 'token-b1');
    return { w, authA1, authA2, authB1 };
}

describe('Phase 1 — createAloaConversation binds to a matter server-side', () => {
    it('stores the matter title from the ROW, never from the client', async () => {
        const { w, authA1 } = makeWorld();
        const id = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A thread', matterId: 'matter_A1', ...authA1,
        });
        const row = w.tables.aloaConversations.find((r) => r._id === id) as Row;
        expect(row.matterId).toBe('matter_A1');
        expect(row.matterTitle).toBe('Okafor v Nwosu');
        expect(row.kind).toBe('matter');
    });

    it('rejects a matter belonging to ANOTHER FIRM', async () => {
        const { w, authA1 } = makeWorld();
        await expect(call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A thread', matterId: 'matter_B1', ...authA1,
        })).rejects.toThrow(/not found in your firm/i);
    });

    it('rejects a PRIVATE matter this caller cannot see (same firm)', async () => {
        const { w, authA1 } = makeWorld();
        await expect(call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A thread', matterId: 'matter_A_PRIVATE', ...authA1,
        })).rejects.toThrow(/not available to you/i);
    });

    it('a thread with no matter stays unbound (pre-phase shape plus nothing)', async () => {
        const { w, authA1 } = makeWorld();
        const id = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'Plain', ...authA1,
        });
        const row = w.tables.aloaConversations.find((r) => r._id === id) as Row;
        expect(row.matterId).toBeUndefined();
        expect(row.kind).toBeUndefined();
    });
});

describe('Phase 1 — the owner can rename, pin and archive their own thread', () => {
    let w: { ctx: any; tables: Record<string, Row[]> };
    let authA1: any;
    let convId: any;

    beforeAll(async () => {
        const world = makeWorld();
        w = world.w;
        authA1 = world.authA1;
        convId = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'Original title', ...authA1,
        });
    });

    const row = () => w.tables.aloaConversations.find((r) => r._id === convId) as Row;

    it('renames, and never bumps updatedAt', async () => {
        const before = row().updatedAt;
        await call(updateAloaConversation, w.ctx, { conversationId: convId, title: '  Renamed thread  ', ...authA1 });
        expect(row().title).toBe('Renamed thread');
        expect(row().updatedAt).toBe(before);
    });

    it('rejects an empty or over-long title', async () => {
        await expect(call(updateAloaConversation, w.ctx, { conversationId: convId, title: '   ', ...authA1 }))
            .rejects.toThrow(/1 to 120/);
        await expect(call(updateAloaConversation, w.ctx, { conversationId: convId, title: 'x'.repeat(121), ...authA1 }))
            .rejects.toThrow(/1 to 120/);
    });

    it('pins, unpins and never bumps updatedAt', async () => {
        const before = row().updatedAt;
        await call(updateAloaConversation, w.ctx, { conversationId: convId, pinned: true, ...authA1 });
        expect(row().pinned).toBe(true);
        await call(updateAloaConversation, w.ctx, { conversationId: convId, pinned: false, ...authA1 });
        expect(row().pinned).toBe(false);
        expect(row().updatedAt).toBe(before);
    });

    it('archives and restores without reordering history', async () => {
        const before = row().updatedAt;
        await call(updateAloaConversation, w.ctx, { conversationId: convId, archived: true, ...authA1 });
        expect(row().archivedAt).toBeGreaterThan(0);
        await call(updateAloaConversation, w.ctx, { conversationId: convId, archived: false, ...authA1 });
        expect(!row().archivedAt).toBe(true);
        expect(row().updatedAt).toBe(before);
    });
});

describe('Phase 1 — another user in the same firm cannot touch the thread', () => {
    it('rejects rename, pin and archive for a colleague', async () => {
        const { w, authA1, authA2 } = makeWorld();
        const convId = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A1 thread', ...authA1,
        });
        await expect(call(updateAloaConversation, w.ctx, { conversationId: convId, title: 'Hijacked', ...authA2 }))
            .rejects.toThrow(/not found in your account/i);
        await expect(call(updateAloaConversation, w.ctx, { conversationId: convId, pinned: true, ...authA2 }))
            .rejects.toThrow(/not found in your account/i);
        await expect(call(updateAloaConversation, w.ctx, { conversationId: convId, archived: true, ...authA2 }))
            .rejects.toThrow(/not found in your account/i);
    });

    it('rejects binding a colleague\'s thread', async () => {
        const { w, authA1, authA2 } = makeWorld();
        const convId = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A1 thread', ...authA1,
        });
        await expect(call(bindAloaConversationToMatter, w.ctx, {
            conversationId: convId, matterId: 'matter_A1', ...authA2,
        })).rejects.toThrow(/not found in your account/i);
    });
});

describe('Phase 1 — binding a thread to a matter', () => {
    it('binds with the live title, and unbinds back to general', async () => {
        const { w, authA1 } = makeWorld();
        const convId = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A thread', ...authA1,
        });
        await call(bindAloaConversationToMatter, w.ctx, { conversationId: convId, matterId: 'matter_A1', ...authA1 });
        let row = w.tables.aloaConversations.find((r) => r._id === convId) as Row;
        expect(row.matterId).toBe('matter_A1');
        expect(row.matterTitle).toBe('Okafor v Nwosu');
        expect(row.kind).toBe('matter');

        await call(bindAloaConversationToMatter, w.ctx, { conversationId: convId, matterId: null, ...authA1 });
        row = w.tables.aloaConversations.find((r) => r._id === convId) as Row;
        expect(!row.matterId).toBe(true);
        expect(!row.matterTitle).toBe(true);
        expect(row.kind).toBe('general');
    });

    it('never touches the messages table', async () => {
        const { w, authA1 } = makeWorld();
        const convId = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A thread', ...authA1,
        });
        w.tables.aloaMessages.push({ _id: 'msg_1', conversationId: convId, firmId: 'firm_A', role: 'user' });
        await call(bindAloaConversationToMatter, w.ctx, { conversationId: convId, matterId: 'matter_A1', ...authA1 });
        expect(w.tables.aloaMessages).toHaveLength(1);
        expect(w.tables.aloaMessages[0]._id).toBe('msg_1');
    });

    it('rejects a matter from ANOTHER FIRM', async () => {
        const { w, authA1 } = makeWorld();
        const convId = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'A thread', ...authA1,
        });
        await expect(call(bindAloaConversationToMatter, w.ctx, {
            conversationId: convId, matterId: 'matter_B1', ...authA1,
        })).rejects.toThrow(/not found in your firm/i);
    });
});

describe('Phase 1 — listing: legacy rows, archived rows and the limit', () => {
    it('lists pre-phase rows (no new fields) exactly as before', async () => {
        const { w, authA1 } = makeWorld();
        // A row with NONE of the Phase 1 fields — the pre-phase shape.
        w.tables.aloaConversations.push({
            _id: 'legacy_1', firmId: 'firm_A', userId: 'user_A1', title: 'Legacy', createdAt: 1, updatedAt: 1,
        });
        const rows = await call(getAloaConversations, w.ctx, {
            userId: 'user_A1', firmId: 'firm_A', ...authA1,
        });
        expect(rows.some((r: any) => r._id === 'legacy_1')).toBe(true);
    });

    it('hides archived rows by default and returns them on request', async () => {
        const { w, authA1 } = makeWorld();
        const live = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'Live', ...authA1,
        });
        const archived = await call(createAloaConversation, w.ctx, {
            firmId: 'firm_A', userId: 'user_A1', title: 'Archived', ...authA1,
        });
        await call(updateAloaConversation, w.ctx, { conversationId: archived, archived: true, ...authA1 });

        const byDefault = await call(getAloaConversations, w.ctx, {
            userId: 'user_A1', firmId: 'firm_A', ...authA1,
        });
        expect(byDefault.some((r: any) => r._id === live)).toBe(true);
        expect(byDefault.some((r: any) => r._id === archived)).toBe(false);

        const withArchived = await call(getAloaConversations, w.ctx, {
            userId: 'user_A1', firmId: 'firm_A', includeArchived: true, ...authA1,
        });
        expect(withArchived.some((r: any) => r._id === archived)).toBe(true);
    });

    it('still refuses to list ANOTHER user\'s conversations', async () => {
        const { w, authA1 } = makeWorld();
        w.tables.aloaConversations.push({
            _id: 'someone_elses', firmId: 'firm_A', userId: 'user_A2', title: 'Not yours', createdAt: 1, updatedAt: 1,
        });
        const rows: any[] = await call(getAloaConversations, w.ctx, {
            userId: 'user_A2', firmId: 'firm_A', ...authA1,
        });
        expect(rows).toEqual([]);
    });
});
