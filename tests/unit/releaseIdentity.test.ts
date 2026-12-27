// @ts-nocheck — the release-identity module is CommonJS (scripts/lib); vitest
// interops it via the default import.
import { describe, it, expect } from 'vitest';
import releaseIdentity from '../../scripts/lib/release-identity.cjs';

const {
    parseBackend,
    resolveReleaseEnvironment,
    buildReleaseIdentity,
    assertBackendForEnvironment,
    isKnownDisabledBackend,
} = releaseIdentity;

describe('release identity — backend parsing', () => {
    it('parses a valid Convex deployment URL into a public identity', () => {
        expect(parseBackend('https://grand-starfish-982.convex.cloud')).toEqual({
            configured: true,
            name: 'grand-starfish-982',
            host: 'grand-starfish-982.convex.cloud',
            url: 'https://grand-starfish-982.convex.cloud',
            invalid: false,
        });
    });

    it('tolerates a trailing slash and normalises case', () => {
        const parsed = parseBackend('https://Grand-Starfish-982.Convex.Cloud/');
        expect(parsed.configured).toBe(true);
        expect(parsed.name).toBe('grand-starfish-982');
    });

    it('parses region-qualified Convex hosts (marketplace EU deployments)', () => {
        // Marketplace deployments provisioned in aws-eu-west-1 serve
        // https://<name>.eu-west-1.convex.cloud — the deployment NAME must
        // still be the first label and the identity host the full host.
        expect(parseBackend('https://curious-warthog-757.eu-west-1.convex.cloud')).toEqual({
            configured: true,
            name: 'curious-warthog-757',
            host: 'curious-warthog-757.eu-west-1.convex.cloud',
            url: 'https://curious-warthog-757.eu-west-1.convex.cloud',
            invalid: false,
        });
    });

    it('still refuses a non-convex or multi-segment fake host', () => {
        // An extra label beyond name+region+convex.cloud is not a Convex host.
        expect(parseBackend('https://curious-warthog-757.eu-west-1.something.convex.cloud').invalid).toBe(true);
        expect(parseBackend('https://evil.example.convex.cloud.evil.com').invalid).toBe(true);
        expect(parseBackend('https://notconvex.io').invalid).toBe(true);
    });

    it('reports an unconfigured backend without inventing a host', () => {
        expect(parseBackend('')).toEqual({
            configured: false,
            name: 'unconfigured',
            host: null,
            url: null,
            invalid: false,
        });
        expect(parseBackend(undefined).name).toBe('unconfigured');
    });

    it('refuses malformed URLs and never echoes the raw value', () => {
        const parsed = parseBackend('https://example.com/?token=super-secret');
        expect(parsed.configured).toBe(false);
        expect(parsed.name).toBe('invalid');
        expect(parsed.url).toBeNull();
        expect(JSON.stringify(parsed)).not.toContain('super-secret');
    });
});

describe('release identity — environment resolution', () => {
    it('prefers RELEASE_ENV over VERCEL_ENV and NODE_ENV', () => {
        expect(resolveReleaseEnvironment({ releaseEnv: 'production', vercelEnv: 'preview', nodeEnv: 'development' })).toBe('production');
    });

    it('falls back through VERCEL_ENV then NODE_ENV', () => {
        expect(resolveReleaseEnvironment({ vercelEnv: 'production' })).toBe('production');
        expect(resolveReleaseEnvironment({ nodeEnv: 'production' })).toBe('production');
    });

    it('never guesses production for unknown values', () => {
        expect(resolveReleaseEnvironment({ releaseEnv: 'banana' })).toBe('development');
        expect(resolveReleaseEnvironment({})).toBe('development');
    });

    it('maps aliases', () => {
        expect(resolveReleaseEnvironment({ releaseEnv: 'prod' })).toBe('production');
        expect(resolveReleaseEnvironment({ releaseEnv: 'dev' })).toBe('development');
        expect(resolveReleaseEnvironment({ releaseEnv: 'stage' })).toBe('staging');
    });
});

describe('release identity — canonical manifest', () => {
    it('carries product, version, build number, environment and backend identity', () => {
        const identity = buildReleaseIdentity({
            app: 'practice-pro-suite',
            product: 'sentry',
            version: '1.0.1208',
            buildNumber: '1677',
            sha: '3186dbba',
            branch: 'main',
            backendUrl: 'https://grand-starfish-982.convex.cloud',
            releaseEnv: 'production',
            now: new Date('2026-12-25T12:00:00.000Z'),
            status: 'building',
        });
        expect(identity.app).toBe('practice-pro-suite');
        expect(identity.product).toBe('sentry');
        expect(identity.version).toBe('1.0.1208');
        expect(identity.buildNumber).toBe('1677');
        expect(identity.environment).toBe('production');
        expect(identity.releaseId).toBe('practice-pro-suite:sentry:1.0.1208+1677');
        expect(identity.backend).toBe('grand-starfish-982');
        expect(identity.backendHost).toBe('grand-starfish-982.convex.cloud');
        expect(identity.backendConfigured).toBe(true);
        expect(identity.builtAt).toBe('2026-12-25T12:00:00.000Z');
        expect(identity.buildTimestamp).toBe(Date.parse('2026-12-25T12:00:00.000Z'));
    });

    it('marks status as build-scoped, not backend health', () => {
        const identity = buildReleaseIdentity({ backendUrl: 'https://grand-starfish-982.convex.cloud' });
        expect(identity.status).toBe('building');
        expect(identity.statusScope).toBe('build');
    });

    it('defaults product to universal and build number to null', () => {
        const identity = buildReleaseIdentity({ backendUrl: '' });
        expect(identity.product).toBe('universal');
        expect(identity.buildNumber).toBeNull();
        expect(identity.releaseId).toContain('+local');
    });

    it('never emits a credential-looking field', () => {
        const identity = buildReleaseIdentity({ backendUrl: 'https://grand-starfish-982.convex.cloud' });
        const serialised = JSON.stringify(identity);
        expect(serialised).not.toMatch(/token|secret|password|key/i);
    });
});

describe('release identity — fail-closed environment assertion', () => {
    it('allows an unconfigured backend in development', () => {
        const identity = buildReleaseIdentity({ backendUrl: '', releaseEnv: 'development' });
        expect(() => assertBackendForEnvironment(identity)).not.toThrow();
    });

    it('rejects an unconfigured backend for a production build', () => {
        const identity = buildReleaseIdentity({ backendUrl: '', releaseEnv: 'production' });
        expect(() => assertBackendForEnvironment(identity)).toThrow(/no usable backend/);
    });

    it('rejects a known-disabled backend for a release build', () => {
        const identity = buildReleaseIdentity({ backendUrl: 'https://gregarious-malamute-537.convex.cloud', releaseEnv: 'production' });
        expect(() => assertBackendForEnvironment(identity)).toThrow(/disabled Convex deployment/);
    });

    it('rejects a known-disabled backend for an APK build', () => {
        const identity = buildReleaseIdentity({ backendUrl: 'https://shiny-echidna-432.convex.cloud', releaseEnv: 'apk' });
        expect(() => assertBackendForEnvironment(identity)).toThrow(/disabled Convex deployment/);
    });

    it('accepts the active continuation backend for a release build', () => {
        const identity = buildReleaseIdentity({ backendUrl: 'https://grand-starfish-982.convex.cloud', releaseEnv: 'production' });
        expect(() => assertBackendForEnvironment(identity)).not.toThrow();
    });

    it('exposes the advisory disabled list', () => {
        expect(isKnownDisabledBackend('gregarious-malamute-537')).toBe(true);
        expect(isKnownDisabledBackend('grand-starfish-982')).toBe(false);
    });
});
