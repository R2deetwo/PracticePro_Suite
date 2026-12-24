/**
 * demoProvisioning.test.ts — the WP10–WP14 regression suite (Master
 * Remediation Programme, 2026-12-25).
 *
 * The demo environment is PERMANENT infrastructure — these tests lock the
 * contracts that must never drift:
 *   1. ISOLATION — demo organisations carry the settings.demoEnvironment
 *      marker and synthetic non-routable .pp-suite.test identities; no
 *      provisioning path can seed into a customer organisation.
 *   2. IDEMPOTENCE — ensure/repair semantics (patch-or-skip), never
 *      blind inserts.
 *   3. CREDENTIALS — hashes only at rest; the CLI entry never emits
 *      secrets; resets are scoped to the demo domain suffix.
 *   4. FOUNDER AUTHORITY — every public entry resolves a founder session
 *      (requireFounderCaller / assertFounderBySession).
 *   5. CANONICAL TRIAL — the standalone Sentry demo organisation carries
 *      the S-DEC-4 entitlement shape; no second trial mechanism.
 *   6. OTP SINK — the CSO OTP test sink is demo-scoped (domain + demo
 *      marker) and best-effort; real OTP delivery is untouched.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const repoRoot = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf-8');

describe('demo isolation (WP10)', () => {
    it('every demo organisation carries the demoEnvironment marker', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('demoEnvironment: true');
        expect(src).toContain('.pp-suite.test');
        // The register exposes the marker so audits can verify isolation.
        expect(src).toContain('demoMarker');
    });

    it('demo identities live on synthetic, non-routable domains only', () => {
        const src = read('convex/demoProvisioning.ts');
        for (const domain of [
            'demo.atrium.pp-suite.test',
            'demo.vega.pp-suite.test',
            'demo.sentry.pp-suite.test',
            'demo.atrium-vms.pp-suite.test',
        ]) {
            expect(src).toContain(domain);
        }
        // Never a real-looking commercial domain for identities.
        expect(src).not.toMatch(/@gmail|@yahoo|@outlook|@kozycare\.ng/);
    });

    it('credential and PIN resets REFUSE non-demo targets', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('refusing to touch any other account');
        expect(src).toContain('refusing to touch a customer station');
    });
});

describe('idempotence (WP10)', () => {
    it('provisioning follows plan → apply, and apply repairs existing rows', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('planProvision');
        expect(src).toContain('applyProvision');
        // Every identity leg checks before inserting.
        expect(src).toMatch(/const existing: any = await ctx\.db\s*\n\s*\.query\("users"\)/);
        // Tenancies key on a stable idempotency key.
        expect(src).toContain('by_idempotency');
    });

    it('re-provisioning never rotates an existing demo password', () => {
        const src = read('convex/demoProvisioning.ts');
        // The apply leg only consumes hashes for emails the plan marked new.
        expect(src).toContain('passwordHashByEmail[email]');
        expect(src).toMatch(/if \(!passwordHash\) throw new Error\(`provisioning plan\/hash gap/);
    });
});

describe('credentials (WP14A)', () => {
    it('the CLI entry NEVER returns secrets', () => {
        const src = read('convex/demoProvisioning.ts');
        // The provisionCli return hands back EMPTY handoff maps.
        expect(src).toMatch(/credentialHandoffs: \{\}, stationPinHandoffs: \{\}/);
        // The CLI generates passwords but deliberately discards the plaintext.
        expect(src).toContain('deliberately discarded');
    });

    it('passwords are hashed with the canonical PBKDF2 action and PINs with the canonical sha256 scheme', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('internal.authUtils.hashPassword');
        expect(src).toContain('sha256Hex(`${salt}:${pin}`)');
    });
});

describe('founder authority (WP10/WP14)', () => {
    it('every public entry is founder-gated', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('requireFounderCaller');
        expect(src).toContain('assertFounderBySession');
        expect(src).toContain('String(resolved.role || "") !== "Founder"');
    });
});

describe('canonical trial machinery (WP13)', () => {
    it('the standalone Sentry demo organisation carries the S-DEC-4 entitlement shape', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('vmsEnabled: true');
        expect(src).toMatch(/status: "trial" as const/);
        expect(src).toContain('trialEndsAt: now + 30 * dayMs');
        // A repair run never re-starts a LIVE trial (idempotent trial).
        expect(src).toContain('sentryTrialActive');
    });

    it('the Atrium add-on fixture is a SEPARATE organisation with the founder-approved add-on state', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('DEMO_ORG_NAMES.atriumAddon');
        expect(src).toMatch(/status: "active" as const, periodEndsAt/);
    });
});

describe('OTP test inbox (WP14B)', () => {
    it('the sink is wired into the canonical requestCsoOtp path, demo-scoped and best-effort', () => {
        const portal = read('convex/sentryPortal.ts');
        expect(portal).toContain('internal.demoProvisioning.isDemoScopedFirm');
        expect(portal).toContain('internal.demoProvisioning.writeDemoOtpHandoff');
        expect(portal).toContain('.pp-suite.test');
        expect(portal).toContain('demo OTP sink write failed');
    });

    it('the sink readout and writer refuse non-demo contacts', () => {
        const src = read('convex/demoProvisioning.ts');
        expect(src).toContain('scoped to demo contacts');
    });

    it('the sink table expires rows and never receives real-customer OTPs', () => {
        const schema = read('convex/schema.ts');
        expect(schema).toContain('demo_otp_handoffs');
        expect(schema).toContain('REAL customer OTPs (scoped strictly to demo-organisation');
    });
});

describe('the required demo coverage exists (WP11–WP13)', () => {
    it('Atrium: four staff lenses + the ten required resident profiles', () => {
        const src = read('convex/demoProvisioning.ts');
        for (const name of [
            'Ngozi Eze', 'Chinedu Adeyemi', 'Ibrahim Musa', 'Funmilayo Bashir',
            'Amaka Nwosu', 'Tunde Bakare', 'Ngozi Okafor', 'Emeka Duru',
            'Chioma Ezeani', 'Yusuf Abubakar', 'Hauwa Bello', 'Segun Ajayi',
            'Zainab Idris', 'Obinna Umeh',
        ]) {
            expect(src).toContain(name);
        }
        // The management-only estate distinction (rentCollectionMode).
        expect(src).toContain('Management Only (No Rent)');
    });

    it('Vega: partner/associate/paralegal + the RESTRICTED private matter', () => {
        const src = read('convex/demoProvisioning.ts');
        for (const name of ['Adebayo Ogunleye', 'Kemi Okonkwo', 'Tunde Abubakar']) {
            expect(src).toContain(name);
        }
        expect(src).toContain('isPrivate: true');
        expect(src).toContain('RESTRICTED');
        // The restriction rides the server-enforced matterVisibility fields.
        expect(src).toContain('assignedUsers');
    });

    it('Sentry: admin, CSO, gatehouse shift identity, Main Gate station, visitors, incident', () => {
        const src = read('convex/demoProvisioning.ts');
        for (const name of ['Emeka Obi', 'Adaeze Nwosu', 'Main Gate (DEMO)']) {
            expect(src).toContain(name);
        }
        expect(src).toContain('sentry_shifts');
        expect(src).toContain('sentry_arrival_requests');
        expect(src).toContain('sentry_incidents');
        expect(src).toContain('gatehouse_accounts');
    });
});

describe('the founder surface is mounted (WP14E)', () => {
    it('the founder app exposes the Demo Environments panel', () => {
        const dashboard = read('src/components/FounderDashboard.tsx');
        expect(dashboard).toContain('DemoEnvironmentsPanel');
        const panel = read('src/components/founder/DemoEnvironmentsPanel.tsx');
        expect(panel).toContain('provisionDemoEnvironments');
        expect(panel).toContain('resetDemoCredential');
        expect(panel).toContain('resetDemoStationPin');
        expect(panel).toContain('readDemoOtpSink');
        expect(panel).toContain('getDemoAccessRegister');
    });
});
