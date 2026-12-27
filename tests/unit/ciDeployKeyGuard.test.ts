/**
 * ciDeployKeyGuard.test.ts — the 2026-12-23 deploy-key migration guard
 * (round: "the recorded one-line migration of the remaining non-email
 * workflows off the retired deployment").
 *
 * Background: the 2026-12-22 backend cutover moved production to the
 * `grand-starfish-982` deployment; its deploy key lives in
 * `secrets.CONVEX_CONTINUATION_DEPLOY_KEY`. The OLD `secrets.CONVEX_DEPLOY_KEY`
 * binds to the RETIRED `gregarious-malamute-537` deployment — free-plan-
 * DISABLED, so every workflow run against it fails with "You have exceeded
 * the free plan limits" (see commit 3880009d, run 51203812588).
 *
 * The email round fixed 2 workflows; this round migrates the remaining 12.
 * This guard fails CI the moment ANY workflow binds the retired secret again.
 *
 * Run: npx vitest run tests/unit/ciDeployKeyGuard.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve as resolvePath, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const workflowsDir = join(repoRoot, '.github', 'workflows');

const RETIRED_BINDING = /CONVEX_DEPLOY_KEY:\s*\$\{\{\s*secrets\.CONVEX_DEPLOY_KEY\s*\}\}/;

function workflowFiles(): string[] {
    return readdirSync(workflowsDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
}

describe('CI deploy keys — the retired deployment must never be a target', () => {
    it('NO workflow binds secrets.CONVEX_DEPLOY_KEY (gregarious-malamute-537, free-plan-DISABLED)', () => {
        const offenders: string[] = [];
        for (const f of workflowFiles()) {
            const text = readFileSync(join(workflowsDir, f), 'utf8');
            if (RETIRED_BINDING.test(text)) offenders.push(f);
        }
        expect(offenders, `these workflows still target the retired deployment: ${offenders.join(', ')}`).toEqual([]);
    });

    it('production-critical Convex workflows explicitly use CONVEX_CONTINUATION_DEPLOY_KEY (grand-starfish-982)', () => {
        const critical = [
            // production-deploy.yml REMOVED 2026-12-27 (marketplace cutover):
            // it no longer deploys Convex at all — it VERIFIES the marketplace
            // deployment, so there is no deploy key to bind.
            'email-e2e-test.yml',
            'round54-live-test.yml',
            'convex-receipt-audit.yml',
            'convex-tenancy-reconcile.yml',
            'email-registry-ops.yml',
        ];
        for (const f of critical) {
            const text = readFileSync(join(workflowsDir, f), 'utf8');
            expect(text, `${f} must bind CONVEX_CONTINUATION_DEPLOY_KEY`).toContain(
                'CONVEX_DEPLOY_KEY: ${{ secrets.CONVEX_CONTINUATION_DEPLOY_KEY }}',
            );
        }
    });

    it('every CONVEX_DEPLOY_KEY binding in every workflow resolves to a LIVE secret (continuation=production, staging=staging) — never the retired one', () => {
        // LIVE deploy-key bindings (2026-12-27): continuation → production
        // grand-starfish-982; staging → the staging deployment;
        // pink-kite → the NEW demo-data deployment (convex-pink-kite, ID
        // 3729213, owner-minted deploy key, used ONLY by pink-kite-seed.yml).
        // Anything else (especially the retired gregarious-malamute-537 /
        // happy-otter-123 keys) fails this guard.
        const LIVE_BINDINGS = [
            'secrets.CONVEX_CONTINUATION_DEPLOY_KEY',
            'secrets.CONVEX_STAGING_DEPLOY_KEY',
            'secrets.CONVEX_PINK_KITE_DEPLOY_KEY',
        ];
        for (const f of workflowFiles()) {
            const lines = readFileSync(join(workflowsDir, f), 'utf8').split('\n');
            for (const [i, line] of lines.entries()) {
                if (/^\s*CONVEX_DEPLOY_KEY:/.test(line)) {
                    const live = LIVE_BINDINGS.some((secret) => line.includes(secret));
                    expect(
                        live,
                        `${f}:${i + 1} must use a live deploy secret (${LIVE_BINDINGS.join(' or ')}): ${line.trim()}`,
                    ).toBe(true);
                }
            }
        }
    });
});
