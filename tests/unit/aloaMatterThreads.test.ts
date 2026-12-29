/**
 * PHASE 1 (matter-bound threads, 2026-12-29) — static pins for the
 * matter-bound thread wiring. Add-only: nothing here weakens an existing pin.
 *
 * These are source-level pins in the style of tests/unit/skillDrivenRound.test.ts:
 * the behaviour under test is "the code says this", which is exactly what needs
 * to hold for a security-adjacent change that cannot be exercised without a
 * live Convex deployment.
 *
 *   1. Every new conversation mutation resolves the caller with
 *      `requireStaffCaller` BEFORE its first `ctx.db` read, and never trusts a
 *      client-supplied id for ownership or for matter display copy.
 *   2. Every new schema field is optional and additive (the repo runs
 *      schemaValidation: false, so shape discipline is on the caller).
 *   3. `getAloaConversations` excludes archived rows by default and keeps the
 *      pre-phase 100-row default.
 *   4. Pin/archive never write `updatedAt` (it would reorder history).
 *   5. The single matter-context builder is the one the chat surface uses, and a
 *      bound thread's skills context yields the entity type.
 *   6. The sidebar carries no raw slate/zinc class (the acceptance grep, pinned).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const FNS = read('convex/myFunctions.ts');
const SCHEMA = read('convex/schema.ts');
const ALOA_CHAT = read('src/components/aloa/AloaChat.tsx');
const LIST = read('src/components/aloa/ConversationList.tsx');

/** The body of an exported convex function, from its declaration to the next one. */
const bodyOf = (name: string): string => {
    const start = FNS.indexOf(`export const ${name} =`);
    if (start < 0) return '';
    const rest = FNS.slice(start + 1);
    const next = rest.indexOf('\nexport const ');
    return next < 0 ? FNS.slice(start) : FNS.slice(start, start + 1 + next);
};

/** True when the caller is RESOLVED (directly, or through the shared
 *  requireOwnedConversation helper, which calls requireStaffCaller first thing)
 *  before any `ctx.db` use. */
const authBeforeDb = (name: string): boolean => {
    const body = bodyOf(name);
    const direct = body.indexOf('requireStaffCaller');
    const viaHelper = body.indexOf('requireOwnedConversation');
    const auth = direct < 0 ? viaHelper : viaHelper < 0 ? direct : Math.min(direct, viaHelper);
    const db = body.search(/ctx\.db/);
    if (auth < 0) return false;
    return db < 0 ? true : auth < db;
};

describe('Phase 1 — server-side auth on the new conversation mutations', () => {
    it('createAloaConversation resolves the caller before touching ctx.db', () => {
        expect(authBeforeDb('createAloaConversation')).toBe(true);
    });
    it('updateAloaConversation resolves the caller before touching ctx.db', () => {
        expect(authBeforeDb('updateAloaConversation')).toBe(true);
    });
    it('bindAloaConversationToMatter resolves the caller before touching ctx.db', () => {
        expect(authBeforeDb('bindAloaConversationToMatter')).toBe(true);
    });
    it('getAloaConversations still resolves the caller before touching ctx.db', () => {
        expect(authBeforeDb('getAloaConversations')).toBe(true);
    });

    it('ownership is derived from the session caller, never from a client-supplied id', () => {
        // The shared helper compares the row's userId against the caller's OWN
        // id aliases (the SEC-4 pattern getAloaConversations already used).
        expect(FNS).toContain("if (!callerIds.has(String(conversation.userId)))");
        expect(FNS).toContain("if (!callerFirms.has(String(conversation.firmId)))");
    });

    it('a bound matter goes through the private-matter visibility helper (not just the firm check)', () => {
        expect(FNS).toContain('scope.canSee(matter)');
        // …and the helper is reached from BOTH binding paths.
        const create = bodyOf('createAloaConversation');
        const bind = bodyOf('bindAloaConversationToMatter');
        expect(create).toContain('requireBindableMatter');
        expect(bind).toContain('requireBindableMatter');
    });

    it('the stored matter title is written from the ROW, never taken from the client', () => {
        const create = bodyOf('createAloaConversation');
        expect(create).not.toContain('args.matterTitle');
        expect(create).toContain('String(matter.title || "").trim().slice(0, 200)');
    });

    it('pin and archive never bump updatedAt (that would reorder history)', () => {
        const update = bodyOf('updateAloaConversation');
        expect(update).not.toContain('updatedAt');
    });

    it('binding never touches the messages table', () => {
        const bind = bodyOf('bindAloaConversationToMatter');
        expect(bind).not.toContain('aloaMessages');
    });
});

describe('Phase 1 — the schema stays additive and optional', () => {
    const table = SCHEMA.slice(
        SCHEMA.indexOf('aloaConversations: defineTable({'),
        SCHEMA.indexOf('}).index("by_firm", ["firmId"])', SCHEMA.indexOf('aloaConversations: defineTable({')),
    );

    it('adds matterId, matterTitle, kind, pinned, archivedAt and preview as optional', () => {
        for (const field of ['matterId', 'matterTitle', 'kind', 'pinned', 'archivedAt', 'preview']) {
            expect(table).toMatch(new RegExp(`${field}: v\\.optional\\(`));
        }
    });

    it('adds no index (pre-phase rows and the existing indexes are untouched)', () => {
        const tail = SCHEMA.slice(SCHEMA.indexOf('}).index("by_firm", ["firmId"]).index("by_user", ["userId"])', SCHEMA.indexOf('aloaConversations: defineTable({')));
        expect(tail.startsWith('}).index("by_firm", ["firmId"]).index("by_user", ["userId"])')).toBe(true);
    });

    it('a row without `kind` is still valid (kind is optional, not required)', () => {
        expect(table).not.toMatch(/\bkind:\s*v\.(union|string)\(/);
    });
});

describe('Phase 1 — archived rows are excluded by default', () => {
    it('getAloaConversations filters archivedAt unless includeArchived is requested', () => {
        const body = bodyOf('getAloaConversations');
        expect(body).toContain('const includeArchived = args.includeArchived === true');
        expect(body).toContain('rows.filter((r: any) => !r.archivedAt)');
    });

    it('keeps the pre-phase default of 100 rows (clamped to 300)', () => {
        const body = bodyOf('getAloaConversations');
        expect(body).toContain('Math.min(300, Math.round(args.limit ?? 100))');
    });

    it('still reads through the by_user index — no capped scan regression', () => {
        const body = bodyOf('getAloaConversations');
        expect(body).toContain('.withIndex("by_user"');
        expect(body).not.toContain('take(500)');
    });
});

describe('Phase 1 — the client rebuilds a bound thread from live data', () => {
    it('a thread opened on a matter is BORN bound to it (matterId + kind passed at creation)', () => {
        expect(ALOA_CHAT).toContain("...(boundMatter ? { matterId: boundMatter.id, kind: 'matter' as const } : {})");
        expect(ALOA_CHAT).toContain('preview: content.slice(0, 140)');
    });

    it('never binds to a matter that is not in the caller\'s visible set', () => {
        expect(ALOA_CHAT).toContain("matterState.matters.find((m) => m.id === injectedContext.entityId)");
    });

    it('uses the ONE matter-context builder (in the thread-context modules), not a hand-built payload', () => {
        const bound = read('src/components/aloa/useBoundThreadMatter.ts');
        const actions = read('src/components/aloa/useThreadActions.ts');
        for (const src of [bound, actions]) {
            expect(src).toContain("import { buildMatterChatContext } from './matterContext'");
            expect(src).toContain('buildMatterChatContext(');
        }
        // The builder itself must stay the single definition.
        expect(read('src/components/aloa/matterContext.ts')).toContain('export function buildMatterChatContext(');
    });

    it('passes the entity type into the per-turn skills context (a bound thread yields "matter")', () => {
        expect(ALOA_CHAT).toContain('...(injectedContext ? [injectedContext.entityType] : [])');
    });
});

describe('Phase 1 — the sidebar uses semantic tokens only', () => {
    it('carries no raw slate- or zinc- class (the acceptance grep, pinned)', () => {
        expect(LIST).not.toMatch(/\b(?:slate|zinc)-\d{2,3}\b/);
    });

    it('keeps the reactive query and the touch-target rows', () => {
        expect(LIST).toContain('useQuery(');
        expect(LIST).toContain('touch-target');
    });

    it('renders skeleton rows while loading, not a bare text string', () => {
        expect(LIST).toContain('<SkeletonList');
        expect(LIST).not.toContain('Loading history');
    });
});
