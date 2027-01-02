/**
 * Offline-First Part E2 — server-side optimistic concurrency for task writes.
 *
 * `updateItem` already refused to overwrite a newer revision when the caller
 * stated `expectedUpdatedAt`; the two dedicated task mutations had no such
 * guard, so a queued task status/edit made offline could silently clobber a
 * colleague's newer change. Both now run `assertTaskRevision` before patching,
 * and the queue/hook/dashboard carry the row's base revision.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertTaskRevision, toMs } from '../../convex/taskRevision';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const FNS = read('convex/myFunctions.ts');
const HOOK = read('src/hooks/useOfflineQueue.ts');
const TASKS = read('src/hooks/useTasks.ts');
const DASH = read('src/components/Dashboard.tsx');

describe('assertTaskRevision — refuses to clobber a newer server revision', () => {
    it('passes when the stated revision matches the row', () => {
        expect(() => assertTaskRevision({ updatedAt: '2027-01-02T10:00:00.000Z' }, Date.parse('2027-01-02T10:00:00.000Z'))).not.toThrow();
        expect(() => assertTaskRevision({ updatedAt: '2027-01-02T10:00:00.000Z' }, Date.parse('2027-01-02T10:00:00.000Z') + 1)).toThrow(/CONFLICT: this task changed on the server/);
    });

    it('a missing or non-finite expected revision is an explicit opt-out (legacy callers), never a silent pass for a stated one', () => {
        for (const v of [undefined, null, NaN, Infinity]) expect(() => assertTaskRevision({ updatedAt: '2027-01-02T10:00:00.000Z' }, v as any)).not.toThrow();
    });

    it('a row without a parseable revision cannot be compared — the write proceeds (legacy rows)', () => {
        for (const row of [null, undefined, {}, { updatedAt: 'not-a-date' }]) {
            expect(() => assertTaskRevision(row as any, 1_700_000_000_000)).not.toThrow();
        }
    });

    it('toMs parses ISO and epoch values and reports NaN for garbage', () => {
        expect(toMs('2027-01-02T10:00:00.000Z')).toBe(Date.parse('2027-01-02T10:00:00.000Z'));
        expect(toMs(1790000000000)).toBe(1790000000000);
        expect(Number.isNaN(toMs('garbage'))).toBe(true);
        expect(Number.isNaN(toMs(undefined))).toBe(true);
    });
});

describe('both task mutations run the guard before patching', () => {
    const body = (name: string) => {
        const start = FNS.indexOf(`export const ${name} = mutation({`);
        expect(start).toBeGreaterThan(0);
        const rest = FNS.slice(start + 1);
        const end = rest.indexOf('\nexport const ');
        return end < 0 ? FNS.slice(start) : FNS.slice(start, start + 1 + end);
    };
    it('updateTaskStatus and updateTask accept expectedUpdatedAt and check it before the patch', () => {
        for (const name of ['updateTaskStatus', 'updateTask']) {
            const src = body(name);
            expect(src, name).toContain('expectedUpdatedAt: v.optional(v.number()),');
            expect(src, name).toContain('assertTaskRevision(task, args.expectedUpdatedAt);');
            expect(src.indexOf('assertTaskRevision(task, args.expectedUpdatedAt);')).toBeLessThan(src.indexOf('ctx.db.patch(task._id'));
        }
        expect(FNS).toContain('import { assertTaskRevision } from "./taskRevision";');
        // the pre-existing updateItem contract is untouched
        expect(body('updateItem')).toContain('if (typeof args.expectedUpdatedAt === "number" && Number.isFinite(args.expectedUpdatedAt)) {');
    });
});

describe('the client carries the base revision on every queued task write', () => {
    it('the replay passes expectedUpdatedAt for every revision-checked mutation', () => {
        expect(HOOK).toContain("const REVISION_CHECKED_MUTATIONS = new Set<string>(['updateItem', 'updateTask', 'updateTaskStatus']);");
        expect(HOOK).toContain('if (REVISION_CHECKED_MUTATIONS.has(item.mutationName) && typeof item.baseUpdatedAt === \'number\') {');
        expect(HOOK).not.toMatch(/item\.mutationName === 'updateItem' && typeof item\.baseUpdatedAt/);
    });
    it('useTasks attaches baseUpdatedAt + localBefore to both queued task paths', () => {
        const statusBlock = TASKS.slice(TASKS.indexOf("mutationName: 'updateTaskStatus'"), TASKS.indexOf("addToast(`Task status saved offline."));
        expect(statusBlock).toContain('baseUpdatedAt: toEpochMs(row?.updatedAt ?? row?._updatedAt),');
        expect(statusBlock).toContain('localBefore: row ?? null,');
        const editBlock = TASKS.slice(TASKS.indexOf("mutationName: 'updateTask'"), TASKS.indexOf('addToast(`Task edit saved offline.'));
        expect(editBlock).toContain('baseUpdatedAt: toEpochMs(task.updatedAt ?? task._updatedAt),');
        expect(editBlock).toContain('localBefore: task ?? null,');
    });
    it('the dashboard feed completion carries the record revision too', () => {
        expect(DASH).toContain('baseUpdatedAt: toEpochMs((item.record as any)?.updatedAt ?? (item.record as any)?._updatedAt),');
    });
});
