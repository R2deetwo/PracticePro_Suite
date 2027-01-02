/**
 * Offline-First Part E2 (continued) — server-side optimistic concurrency for
 * the tenancy lifecycle, and the one shared revision guard.
 *
 * renew / end / transfer tenancy had ONLY status guards (`status === "active"`,
 * "already ended") — a queued renew replayed after a colleague's concurrent
 * change would silently overwrite their lease terms. All three now take
 * `expectedUpdatedAt` and run the shared `assertRowRevision` after the status
 * check and before any write; the TenancyLifecyclePanel passes the row's
 * revision in all three flows. The task guard delegates to the same code.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertRowRevision, toMs } from '../../convex/rowRevision';
import { assertTaskRevision } from '../../convex/taskRevision';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const TEN = read('convex/tenancyLifecycle.ts');
const PANEL = read('src/components/details/TenancyLifecyclePanel.tsx');
const TASK = read('convex/taskRevision.ts');

describe('assertRowRevision — one guard for every consequential single-row update', () => {
    it('passes on a matching revision, refuses a stale one naming the KIND of record', () => {
        const row = { updatedAt: '2027-01-02T09:00:00.000Z' };
        expect(() => assertRowRevision('tenancy', row, Date.parse('2027-01-02T09:00:00.000Z'))).not.toThrow();
        expect(() => assertRowRevision('tenancy', row, 1)).toThrow(/CONFLICT: this tenancy changed on the server after your edit \(expected revision 1, found \d+\)/);
        expect(() => assertRowRevision('lease', row, 1)).toThrow(/this lease changed/);
    });
    it('no stated revision is an explicit opt-out; a row without a parseable revision cannot be compared', () => {
        for (const v of [undefined, null, NaN, Infinity]) expect(() => assertRowRevision('tenancy', { updatedAt: 'x' }, v as any)).not.toThrow();
        for (const r of [null, undefined, {}, { updatedAt: 'not-a-date' }]) expect(() => assertRowRevision('tenancy', r as any, 1)).not.toThrow();
    });
    it('toMs accepts ISO strings and epoch numbers', () => {
        expect(toMs('2027-01-02T09:00:00.000Z')).toBe(Date.parse('2027-01-02T09:00:00.000Z'));
        expect(toMs(1_700_000_000_000)).toBe(1_700_000_000_000);
        expect(Number.isNaN(toMs('nope'))).toBe(true);
    });
    it('the task guard delegates to the shared guard (same message, same semantics)', () => {
        expect(TASK).toContain("import { assertRowRevision, toMs } from './rowRevision';");
        expect(TASK).toContain("assertRowRevision('task', task, expectedUpdatedAt);");
        expect(() => assertTaskRevision({ updatedAt: '2027-01-02T09:00:00.000Z' }, 1)).toThrow(/this task changed on the server/);
    });
});

describe('tenancy lifecycle — every consequential mutation runs the guard after the status check', () => {
    const body = (name: string) => {
        const start = TEN.indexOf(`export const ${name} = mutation({`);
        expect(start, name).toBeGreaterThan(0);
        const rest = TEN.slice(start + 1);
        const end = rest.indexOf('\nexport const ');
        return end < 0 ? TEN.slice(start) : TEN.slice(start, start + 1 + end);
    };
    it.each(['renewTenancy', 'endTenancy', 'transferTenant'])('%s takes expectedUpdatedAt and checks it after the status guard, before any write', (name) => {
        const src = body(name);
        expect(src).toContain('expectedUpdatedAt: v.optional(v.number()),');
        expect(src).toContain('assertRowRevision("tenancy", t, args.expectedUpdatedAt);');
        expect(src.indexOf('assertRowRevision("tenancy", t, args.expectedUpdatedAt);')).toBeGreaterThan(src.indexOf('!== "active")'));
        expect(src.indexOf('assertRowRevision("tenancy", t, args.expectedUpdatedAt);')).toBeLessThan(src.indexOf('ctx.db.patch('));
        // the pre-existing state-machine guards are untouched
        expect(src).toMatch(/status \?\? ""\) !== "active"/);
    });
    it('the three writes land once each — the guard is the only addition to their argument lists', () => {
        expect(TEN.match(/assertRowRevision\("tenancy", t, args\.expectedUpdatedAt\);/g)?.length).toBe(3);
        expect(TEN).toContain('import { assertRowRevision } from "./rowRevision";');
    });
});

describe('TenancyLifecyclePanel — the three flows pass the row the user actually saw', () => {
    it('renew, end and transfer each carry expectedUpdatedAt from the tenancy row', () => {
        expect(PANEL.match(/expectedUpdatedAt: toEpochMs\(tenancy\?\.updatedAt \?\? tenancy\?\._updatedAt\),/g)?.length).toBe(3);
        expect(PANEL).toContain("import { toEpochMs } from '../../services/offline/syncPolicy';");
    });
});
