/**
 * emailOps.test.ts — the 2026-12-23 "F. Remaining work" round: provision the
 * six functional aliases as Woosh identities + EMAIL_* overrides, branded
 * From (BREVO_SENDER_EMAIL), Brevo event-tracking confirmation.
 *
 * The pure half (convex/emailOpsModel.ts) is tested directly; the ops
 * workflow (.github/workflows/email-registry-ops.yml) is drift-pinned to the
 * registry so the env overrides it sets can never silently diverge from
 * FUNCTIONAL_ROLES on the owner's mail domain, and every convex function it
 * invokes must exist in the deployed module.
 *
 * Run: npx vitest run tests/unit/emailOps.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  functionalAliasSpecs,
  decideProvisionPath,
  summarizeEventsByName,
  maskLocalPart,
  bodyPreview,
} from '../../convex/emailOpsModel';
import { FUNCTIONAL_ROLES } from '../../convex/emailRegistry';
import { wooshMailDomain } from '../../convex/woosh';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const readRepo = (rel: string) => readFileSync(join(repoRoot, rel), 'utf8');

describe('emailOpsModel — alias derivation (single source of truth)', () => {
    it('derives exactly the six registry roles on the owner mail domain', () => {
        const domain = wooshMailDomain();
        const specs = functionalAliasSpecs(domain);
        expect(specs.map((s) => s.role)).toEqual(FUNCTIONAL_ROLES.map((r) => r.role));
        expect(specs.map((s) => s.address)).toEqual(
            FUNCTIONAL_ROLES.map((r) => `${r.local}@${domain}`),
        );
    });

    it('display names carry the PracticePro brand + registry label', () => {
        const specs = functionalAliasSpecs('woosh.dpdns.org');
        expect(specs[0]).toMatchObject({ role: 'support', local: 'support', address: 'support@woosh.dpdns.org', displayName: 'PracticePro Support' });
        expect(specs[specs.length - 1]).toMatchObject({ role: 'noreply', address: 'noreply@woosh.dpdns.org' });
    });

    it('an explicit domain argument re-homes every alias (test rigs)', () => {
        const specs = functionalAliasSpecs('mail.example.invalid');
        expect(specs.every((s) => s.address.endsWith('@mail.example.invalid'))).toBe(true);
    });
});

describe('emailOpsModel — provision lane decision', () => {
    it('prefers the org key when present', () => {
        expect(decideProvisionPath({ orgKeyPresent: true, legacyKeyPresent: true })).toBe('v1-org-key');
        expect(decideProvisionPath({ orgKeyPresent: true, legacyKeyPresent: false })).toBe('v1-org-key');
    });
    it('uses the legacy key on v1 only when proven (whoami ok)', () => {
        expect(decideProvisionPath({ orgKeyPresent: false, legacyKeyPresent: true, legacyKeyV1Ok: true })).toBe('v1-legacy-key');
    });
    it('falls back to the legacy receive-only inbox otherwise', () => {
        expect(decideProvisionPath({ orgKeyPresent: false, legacyKeyPresent: true, legacyKeyV1Ok: false })).toBe('legacy-inbox');
        expect(decideProvisionPath({ orgKeyPresent: false, legacyKeyPresent: false })).toBe('legacy-inbox');
    });
});

describe('emailOpsModel — evidence hygiene', () => {
    it('summarises events by name without touching addresses', () => {
        const tally = summarizeEventsByName([
            { name: 'delivered' },
            { name: 'delivered' },
            { name: 'sent' },
            {},
        ]);
        expect(tally).toEqual({ delivered: 2, sent: 1, unknown: 1 });
    });
    it('masks foreign local parts, keeps own operational surfaces readable', () => {
        const own = ['support@woosh.dpdns.org', 'practiceprosystems@gmail.com'];
        expect(maskLocalPart('support@woosh.dpdns.org', own)).toBe('support@woosh.dpdns.org');
        expect(maskLocalPart('jane.doe@example.com', own)).toBe('j***@example.com');
        expect(maskLocalPart('not-an-address', own)).toBe('***');
    });
    it('bounds response previews (no unbounded provider bodies in logs)', () => {
        expect(bodyPreview({ a: 'x'.repeat(5000) }, 100)).toHaveLength(100);
        expect(bodyPreview('plain')).toBe('plain');
        expect(bodyPreview(null)).toBe('null');
    });
});

describe('email-registry-ops.yml — drift pins against the central registry', () => {
    const wf = readRepo('.github/workflows/email-registry-ops.yml');

    it('runs on the production deploy key (grand-starfish-982), never the retired one', () => {
        expect(wf).toContain('CONVEX_DEPLOY_KEY: ${{ secrets.CONVEX_CONTINUATION_DEPLOY_KEY }}');
        expect(wf).not.toMatch(/CONVEX_DEPLOY_KEY:\s*\$\{\{\s*secrets\.CONVEX_DEPLOY_KEY\s*\}\}/);
    });

    it('the EMAIL_* overrides it sets mirror FUNCTIONAL_ROLES on the mail domain', () => {
        const domain = wooshMailDomain();
        const lines = wf.split('\n').filter((l) => /^\s*npx convex env set EMAIL_[A-Z_]+ \S+ --prod\s*$/.test(l));
        const got = new Map(
            lines.map((l) => {
                const m = l.match(/npx convex env set (EMAIL_[A-Z_]+) (\S+) --prod/)!;
                return [m[1], m[2]];
            }),
        );
        // CONTACT_DOMAIN + the provisioned roles. support@ is deliberately
        // absent (live 409: the name is reserved by a Woosh org workspace —
        // owner confirms the org before publishing that address).
        const expected = new Map<string, string>([['EMAIL_CONTACT_DOMAIN', domain]]);
        for (const r of FUNCTIONAL_ROLES) {
            if (r.role === 'support') continue;
            expected.set(r.envVar, `${r.local}@${domain}`);
        }
        expect([...got.keys()].sort()).toEqual([...expected.keys()].sort());
        for (const [k, v] of expected) expect(got.get(k)).toBe(v);
        // The support@ directive must survive as a commented line carrying the
        // owner condition — the intent (and its evidence) stays explainable.
        expect(wf).toMatch(/# npx convex env set EMAIL_SUPPORT_ADDRESS support@woosh\.dpdns\.org --prod/);
        expect(wf).toContain('reserved by an organisation workspace');
    });

    it('every internal.emailOps.* function it invokes is exported by the module', () => {
        const module = readRepo('convex/emailOps.ts');
        const fns = [...new Set([...wf.matchAll(/internal\.emailOps\.(\w+)/g)].map((m) => m[1]))];
        expect(fns.length).toBeGreaterThan(3);
        for (const fn of fns) {
            expect(module, `convex/emailOps.ts must export ${fn}`).toMatch(
                new RegExp(`export const ${fn} = internalAction`),
            );
        }
    });

    it('never runs convex env list (it would print provider secrets into the log)', () => {
        expect(wf).not.toContain('env list');
    });

    it('the sender flip auto-rolls back when strict verification fails', () => {
        expect(wf).toContain('Rollback applied');
        expect(wf).toMatch(/if ! npx convex run internal\.emailOps\.verifyAliasReceive[\s\S]{0,600}?Rollback applied/);
    });
});

describe('production-deploy.yml — VITE_EMAIL_* client-mirror parity (activated once baked)', () => {
    const deploy = readRepo('.github/workflows/production-deploy.yml');
    const lines = deploy
        .split('\n')
        .map((l) => l.match(/^\s*(VITE_EMAIL_[A-Z_]+):\s*(\S+)\s*$/))
        .filter(Boolean) as Array<RegExpMatchArray>;

    it('when baked, carries exactly CONTACT_DOMAIN + the provisioned role overrides — matching the registry', () => {
        if (lines.length === 0) return; // pre-provisioning state — nothing pinned yet
        const domain = wooshMailDomain();
        // support@ is deliberately absent everywhere until the owner confirms
        // the Woosh org holding that name (409 evidence, 2026-12-23).
        const expected = new Map<string, string>([['VITE_EMAIL_CONTACT_DOMAIN', domain]]);
        for (const r of FUNCTIONAL_ROLES) {
            if (r.role === 'support') continue;
            expected.set(`VITE_${r.envVar}`, `${r.local}@${domain}`);
        }
        expect(lines.length).toBe(expected.size);
        for (const [, key, value] of lines) {
            expect(expected.has(key), `unexpected ${key}`).toBe(true);
            expect(value).toBe(expected.get(key));
        }
    });
});
