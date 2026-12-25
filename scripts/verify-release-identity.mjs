#!/usr/bin/env node
/**
 * verify-release-identity.mjs — post-deploy release identity check.
 *
 * Reads the LIVE /version.json from a deployed frontend and proves:
 *   • the deployment serves the commit we think it serves (sha);
 *   • the build is wired to a real backend deployment (not "unconfigured");
 *   • that backend is not one of the known-disabled deployments;
 *   • optionally, that the backend answers a live ping right now.
 *
 * WHY
 * ---
 * The release-identity review found three different SHAs in circulation
 * (worklog, checked-in version.json, main). The served manifest is the only
 * artefact that describes what users actually run, so it — not the repo
 * copy — is what this script verifies. It also refuses to treat
 * `status: "healthy"` as backend health: that field describes the build
 * pipeline only (statusScope: "build").
 *
 * Usage:
 *   node scripts/verify-release-identity.mjs --url https://practice-pro-vega.vercel.app \
 *     --expect-sha 3186dbba --probe-backend
 *
 * Exit codes: 0 = verified, 1 = mismatch/unhealthy, 2 = usage error.
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isKnownDisabledBackend } = require('./lib/release-identity.cjs');

function parseArgs(argv) {
    const out = { url: '', expectSha: '', expectEnvironment: '', probeBackend: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--url') out.url = argv[++i] || '';
        else if (arg === '--expect-sha') out.expectSha = argv[++i] || '';
        else if (arg === '--expect-environment') out.expectEnvironment = argv[++i] || '';
        else if (arg === '--probe-backend') out.probeBackend = true;
    }
    return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.url) {
    console.error('usage: verify-release-identity.mjs --url <deployed-base-url> [--expect-sha <sha>] [--expect-environment <env>] [--probe-backend]');
    process.exit(2);
}

const base = args.url.replace(/\/+$/, '');
const failures = [];

async function fetchJson(url) {
    const response = await fetch(url, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate', Pragma: 'no-cache' },
        signal: AbortSignal.timeout(25000),
    });
    const text = await response.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        json = null;
    }
    return { response, text, json };
}

let manifest;
try {
    const result = await fetchJson(`${base}/version.json?_t=${Date.now()}`);
    if (result.response.status !== 200) {
        failures.push(`version.json returned HTTP ${result.response.status}`);
    } else if (!result.json) {
        failures.push('version.json is not valid JSON');
    } else {
        manifest = result.json;
    }
} catch (error) {
    failures.push(`could not fetch ${base}/version.json: ${String(error?.message || error).slice(0, 200)}`);
}

if (manifest) {
    const sha = String(manifest.sha || '');
    if (!sha || sha === 'unknown') {
        failures.push('version.json has no usable sha');
    }
    if (args.expectSha) {
        const expected = args.expectSha.toLowerCase();
        const actual = sha.toLowerCase();
        const matches = actual === expected || (expected.length >= 7 && actual.startsWith(expected));
        if (!matches) failures.push(`served sha ${actual.slice(0, 12)} does not match expected ${expected.slice(0, 12)}`);
    }
    if (args.expectEnvironment && String(manifest.environment || '') !== args.expectEnvironment) {
        failures.push(`served environment "${manifest.environment}" does not match expected "${args.expectEnvironment}"`);
    }

    const configured = manifest.backendConfigured === true
        || (manifest.backendConfigured === undefined && manifest.backend && manifest.backend !== 'unconfigured');
    if (!configured) {
        failures.push(`build is not wired to a backend (backend=${JSON.stringify(manifest.backend ?? null)})`);
    }
    if (manifest.backend && isKnownDisabledBackend(manifest.backend)) {
        failures.push(`build points at known-disabled backend "${manifest.backend}"`);
    }

    if (args.probeBackend && configured) {
        const backendUrl = manifest.backendUrl || `https://${manifest.backend}.convex.cloud`;
        try {
            const response = await fetch(`${backendUrl}/api/query`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: 'myFunctions:ping', args: {}, format: 'json' }),
                signal: AbortSignal.timeout(25000),
            });
            const text = await response.text();
            let payload = null;
            try { payload = JSON.parse(text); } catch { payload = null; }
            if (response.status === 404) {
                failures.push(`backend ${manifest.backend} does not exist (HTTP 404)`);
            } else if (/free plan limits|deployments have been disabled/i.test(String(payload?.errorMessage || ''))) {
                failures.push(`backend ${manifest.backend} is disabled by Convex plan limits`);
            } else if (!(payload?.status === 'success' && payload?.value?.ok === true)) {
                failures.push(`backend ${manifest.backend} failed the live ping (HTTP ${response.status})`);
            }
        } catch (error) {
            failures.push(`backend ${manifest.backend} ping error: ${String(error?.message || error).slice(0, 200)}`);
        }
    }
}

const summary = manifest
    ? {
        url: base,
        sha: manifest.sha,
        environment: manifest.environment,
        product: manifest.product,
        version: manifest.version,
        buildNumber: manifest.buildNumber,
        backend: manifest.backend,
        backendHost: manifest.backendHost,
        backendConfigured: manifest.backendConfigured,
        buildStatus: manifest.status,
        buildStatusScope: manifest.statusScope,
        builtAt: manifest.builtAt,
        note: 'status is build-pipeline health only; backend liveness is verified separately by --probe-backend.',
    }
    : { url: base, error: 'no manifest' };

console.log('[release-verify] ' + JSON.stringify(summary, null, 2));
if (failures.length) {
    for (const failure of failures) console.error(`::error::${failure}`);
    process.exit(1);
}
console.log(`[release-verify] PASS — ${base} serves ${String(manifest.sha).slice(0, 12)} on backend ${manifest.backend}`);
