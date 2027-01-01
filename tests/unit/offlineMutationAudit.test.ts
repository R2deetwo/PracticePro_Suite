/**
 * Offline-First Part D1 — the mutation coverage matrix produced by
 * scripts/offline_audit.py. The previous script hard-coded an absolute sandbox
 * path and an 11-name copy of the registry and reported ZERO sites on a tree
 * with hundreds; these pins keep the rebuilt audit honest:
 *   - the registry is read LIVE from useOfflineQueue.ts (no second list),
 *   - the tree is resolved from the script's own location,
 *   - every site lands in exactly one Part-D3 class,
 *   - the matrix is generated into docs/offline-mutation-coverage.md and is
 *     current (regenerate when the tree or registry changes).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const run = (args: string[]) => execFileSync('python3', ['scripts/offline_audit.py', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

interface AuditRow { file: string; line: number; module: string; name: string; kind: string; registered: boolean; via_queue_file: boolean; via_provider: boolean; handled: boolean; class: string; reason: string }
interface AuditReport { registry_size: number; sites: number; files: number; counts: Record<string, number>; unhandled_mutation_sites: number; rows: AuditRow[] }

describe('offline_audit — the mutation coverage matrix', () => {
    const rep: AuditReport = JSON.parse(run(['--json']));
    const registryFromSource = [...readFileSync(join(ROOT, 'src/hooks/useOfflineQueue.ts'), 'utf8').match(/const MUTATION_NAMES\s*=\s*\[([\s\S]*?)\];/)![1].matchAll(/'([A-Za-z0-9_]+)'/g)].map((m) => m[1]);

    it('reads the queue registry LIVE from the hook — never a second copy', () => {
        expect(rep.registry_size).toBe(registryFromSource.length);
        expect(registryFromSource.length).toBeGreaterThanOrEqual(13);
        for (const name of ['createItem', 'updateItem', 'deleteItem', 'collectRentPayment', 'createTask']) expect(registryFromSource).toContain(name);
        const script = readFileSync(join(ROOT, 'scripts/offline_audit.py'), 'utf8');
        expect(script).toContain('ROOT = Path(__file__).resolve().parents[1]');
        expect(script).not.toMatch(/ROOT\s*=\s*Path\(\s*["']\/home\//); // never a hard-coded absolute root again
    });

    it('finds the real tree: hundreds of Convex call sites across many files', () => {
        expect(rep.sites).toBeGreaterThan(400);
        expect(rep.files).toBeGreaterThan(120);
    });

    it('every site lands in exactly one Part-D3 class', () => {
        const classes = ['QUEUED', 'REGISTERED_DIRECT', 'PRIVILEGED', 'CONNECTIVITY', 'ONLINE_ONLY', 'UNCLASSIFIED', 'ACTION_READ'];
        for (const r of rep.rows) {
            expect(classes).toContain(r.class);
            expect(r.reason.length).toBeGreaterThan(10);
        }
        const sum = classes.reduce((a, c) => a + (rep.counts[c] || 0), 0);
        expect(sum).toBe(rep.sites);
    });

    it('the registered mutations reach the queue through the offline write path, and the two known direct call sites are named', () => {
        expect(rep.counts.QUEUED).toBeGreaterThan(20);
        expect(rep.counts.REGISTERED_DIRECT).toBeGreaterThan(0);
        const direct = rep.rows.filter((r) => r.class === 'REGISTERED_DIRECT').map((r) => `${r.module}.${r.name}`).sort();
        expect(direct).toEqual(expect.arrayContaining(['myFunctions.updateItem', 'myFunctions.updateTaskStatus']));
    });

    it('privileged, connectivity-dependent and action calls are never reported as queued', () => {
        for (const r of rep.rows) {
            if (r.class === 'PRIVILEGED' || r.class === 'CONNECTIVITY' || r.class === 'ACTION_READ') {
                expect(r.class).not.toBe('QUEUED');
            }
            if (/upload|sendChatMessage|paystack/i.test(r.name)) expect(['CONNECTIVITY', 'UNCLASSIFIED', 'ACTION_READ']).toContain(r.class);
        }
        expect(rep.counts.PRIVILEGED).toBeGreaterThan(10);
        expect(rep.counts.CONNECTIVITY).toBeGreaterThan(5);
    });

    it('the unclassified backlog is counted, not hidden', () => {
        expect(rep.counts.UNCLASSIFIED).toBeGreaterThan(100);
        // --fail-unclassified is NOT wired into CI while the backlog stands; it must exit 1 when asked
        let failed = false;
        try { execFileSync('python3', ['scripts/offline_audit.py', '--json', '--fail-unclassified'], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }); } catch (e: any) { failed = e.status === 1; }
        expect(failed).toBe(true);
    });

    it('the committed matrix artifact is current', () => {
        const artifact = readFileSync(join(ROOT, 'docs/offline-mutation-coverage.md'), 'utf8');
        const fresh = run([]);
        expect(artifact.replace(/\s+$/,'')).toBe(fresh.replace(/\s+$/,''));
    });
});
