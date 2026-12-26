#!/usr/bin/env node
/**
 * assert-release-config.mjs — fail-closed release configuration gate.
 *
 * Runs BEFORE a release build (APK or production frontend) and answers two
 * questions with evidence:
 *   1. Is this build wired to a backend at all, and is that backend one this
 *      environment is allowed to use? (configuration)
 *   2. Is that backend actually serving data right now? (live ping)
 *
 * WHY
 * ---
 * The 2026-12-25 Android white-screen defect shipped because a build reached
 * the store with no usable backend: the bundle threw at boot and React never
 * mounted. A build-time manifest that says "backend: unconfigured" is not a
 * release identity — it is a warning that was ignored. This script makes the
 * warning fatal.
 *
 * It NEVER prints credentials. The only backend value it handles is the
 * public client URL (https://<deployment>.convex.cloud), which is already
 * baked into every shipped bundle.
 *
 * Usage:
 *   RELEASE_ENV=production VITE_CONVEX_URL=https://x.convex.cloud \
 *     node scripts/assert-release-config.mjs
 *
 *   RELEASE_ENV=development node scripts/assert-release-config.mjs
 *     → passes with backendConfigured=false (local builds are allowed)
 *
 *   SKIP_BACKEND_PROBE=1 ... → skip the live ping (offline local runs only;
 *     the summary records that it was skipped, so a CI log cannot mistake a
 *     skipped probe for a healthy backend).
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
    buildReleaseIdentity,
    assertBackendForEnvironment,
    isKnownDisabledBackend,
} = require('./lib/release-identity.cjs');

const env = process.env;
const releaseEnv = env.RELEASE_ENV || env.VERCEL_ENV || env.NODE_ENV || 'development';
const backendUrl = env.VITE_CONVEX_URL || '';
const skipProbe = env.SKIP_BACKEND_PROBE === '1';
const expectBackend = (env.EXPECT_BACKEND || '').trim();

function fail(message) {
    console.error(`::error::${message}`);
    process.exit(1);
}

let identity;
try {
    identity = buildReleaseIdentity({
        sha: env.GITHUB_SHA || env.COMMIT_SHA || 'unknown',
        branch: env.GITHUB_REF_NAME || 'unknown',
        backendUrl,
        buildNumber: env.BUILD_NUMBER || env.GITHUB_RUN_NUMBER || null,
        product: env.PRODUCT_NAME || 'universal',
        version: env.VITE_APP_VERSION || null,
        releaseEnv,
        vercelEnv: env.VERCEL_ENV,
        nodeEnv: env.NODE_ENV,
        status: 'building',
    });
    assertBackendForEnvironment(identity);
} catch (error) {
    fail(error.message);
}

if (expectBackend && identity.backend !== expectBackend) {
    fail(
        `release backend mismatch: expected "${expectBackend}" but VITE_CONVEX_URL resolves to ` +
        `"${identity.backend}". Refusing to build — this is how a release silently talks to the ` +
        'wrong deployment.',
    );
}

if (isKnownDisabledBackend(identity.backend)) {
    // assertBackendForEnvironment already fails strict environments; this
    // covers a non-strict environment that explicitly expects a backend.
    fail(`backend "${identity.backend}" is on the known-disabled list (see docs/ops/ENVIRONMENTS.md).`);
}

async function probeBackend(url) {
    const endpoint = `${url}/api/query`;
    const body = JSON.stringify({ path: 'myFunctions:ping', args: {}, format: 'json' });
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            signal: AbortSignal.timeout(20000),
        });
        const text = await response.text();
        let payload = null;
        try {
            payload = JSON.parse(text);
        } catch {
            payload = null;
        }
        if (response.status === 404) {
            return { ok: false, state: 'not-found', httpStatus: 404, detail: 'deployment does not exist (404)' };
        }
        const errorMessage = String(payload?.errorMessage || '');
        if (/free plan limits|deployments have been disabled/i.test(errorMessage)) {
            return { ok: false, state: 'disabled', httpStatus: response.status, detail: 'deployment disabled by Convex plan limits' };
        }
        if (payload?.status === 'success' && payload?.value?.ok === true) {
            return { ok: true, state: 'ok', httpStatus: response.status, detail: 'myFunctions:ping returned ok' };
        }
        return {
            ok: false,
            state: 'error',
            httpStatus: response.status,
            detail: errorMessage ? errorMessage.slice(0, 200) : 'unexpected ping response',
        };
    } catch (error) {
        return { ok: false, state: 'unreachable', httpStatus: null, detail: String(error?.message || error).slice(0, 200) };
    }
}

let probe = { ok: null, state: 'skipped', httpStatus: null, detail: 'SKIP_BACKEND_PROBE=1' };
if (identity.backendConfigured && !skipProbe) {
    probe = await probeBackend(identity.backendUrl);
} else if (!identity.backendConfigured) {
    probe = { ok: null, state: 'not-configured', httpStatus: null, detail: 'no backend URL in this build' };
}

const strict = identity.environment === 'production' || identity.environment === 'apk' || identity.environment === 'staging';
if (strict && identity.backendConfigured && !skipProbe && !probe.ok) {
    fail(
        `backend "${identity.backend}" is not serving data (${probe.state}: ${probe.detail}). ` +
        'A release build must not ship against a dead backend. Fix the deployment or point ' +
        'VITE_CONVEX_URL at the active one (docs/ops/ENVIRONMENTS.md).',
    );
}

const summary = {
    result: 'pass',
    environment: identity.environment,
    product: identity.product,
    sha: identity.sha.slice(0, 12),
    backend: identity.backend,
    backendHost: identity.backendHost,
    backendConfigured: identity.backendConfigured,
    backendProbe: probe,
    buildNumber: identity.buildNumber,
    note: 'Build status and backend identity are separate facts; this gate verifies configuration and liveness, not application correctness.',
};
console.log('[release-config] ' + JSON.stringify(summary, null, 2));
process.exit(0);
