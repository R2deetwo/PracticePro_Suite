/**
 * generate-version-manifest.cjs
 *
 * Writes /public/version.json with build metadata. This file is served as a
 * static asset by Vercel and fetched by the client to detect when a new
 * deploy has shipped AND whether it's safe to refresh to.
 *
 * BUILD HEALTH PROTECTION:
 * The manifest includes a `status` field that the client checks before
 * prompting the user to refresh:
 *   - 'building'  → build in progress, don't prompt yet
 *   - 'healthy'   → build succeeded and passed smoke test, safe to prompt
 *   - 'broken'    → build failed or smoke test failed, DO NOT prompt
 *
 * The CI workflow sets status to 'healthy' ONLY after:
 *   1. vite build succeeds
 *   2. A basic smoke test verifies the build output is valid
 *   3. The Vercel deploy completes
 *
 * If a build is later discovered to be broken, we can manually update
 * version.json on the server (or push a fix) and the client will stop
 * prompting users to refresh to the broken version.
 *
 * STABLE-SINCE DELAY:
 * `stableSince` is the timestamp when the build was marked healthy. The
 * client waits 5 minutes after this before prompting — this gives time
 * for runtime issues to be detected and reported before any user is
 * asked to refresh.
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'version.json');

function run(cmd, fallback = '') {
  try {
    return execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return fallback;
  }
}

// CRO AUDIT FIX — Use GITHUB_SHA when available (GitHub Actions), because
// `git rev-parse HEAD` during CI returns the bot's version-bump commit, not
// the user's code commit. GITHUB_SHA is always the commit that triggered the
// workflow run — exactly what we want for version comparison.
// Fall back to `git rev-parse HEAD` for local builds.
//
// VERCEL FALLBACK — Vercel's build environment is NOT a git repo (the CLI
// uploads the working tree, not the .git directory), so `git rev-parse HEAD`
// fails with "fatal: not a git repository". Vercel sets VERCEL_GIT_COMMIT_SHA
// automatically when deploying from a Git integration. For CLI deploys without
// Git integration, we also accept an explicit COMMIT_SHA env var (passed via
// `vercel --prod --env COMMIT_SHA=...` or set in the project env vars).
//
// PROMOTE FIX (2026-09-12) — COMMIT_SHA now has TOP priority: on a
// workflow_dispatch promote, GITHUB_SHA is the sha of the ref at DISPATCH
// time (main HEAD — which the APK bot may have bumped AFTER the pinned
// commit), NOT the pinned commit the job checked out. An explicitly passed
// COMMIT_SHA is always the deliberate choice, so it wins. Discovered when a
// promote of a pinned sha served the bot's metadata-bump sha in version.json
// and the Cloudflare mirror verify failed on the mismatch.
const sha =
  process.env.COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  run('git rev-parse HEAD', '') ||
  `build-${Date.now()}`;  // Fallback: unique per-build timestamp so version check always works
const branch =
  process.env.GITHUB_REF_NAME ||
  process.env.VERCEL_GIT_COMMIT_REF ||
  run('git rev-parse --abbrev-ref HEAD', 'unknown');
const timestamp = new Date().toISOString();
const isoTimestamp = run('git log -1 --format=%cI', timestamp);

// Status starts as 'building'. The CI workflow updates this to 'healthy'
// after the smoke test passes. If the smoke test fails, it stays 'building'
// (which the client treats as "don't prompt yet") and a subsequent fix
// push will overwrite it.
//
// APK fields: read from android/app/version.properties if it exists.
// These are populated at build time. The GH Actions workflow updates
// apkUrl after publishing the release. apkBuildStatus starts as 'building'
// and is set to 'healthy' only after the APK build succeeds + release is
// published. Failed APK builds leave apkBuildStatus as 'building' (or
// 'broken' if explicitly set), so the APK update check never prompts
// users to download a failed build.
//
// IMPORTANT: If an existing version.json is found (e.g. committed by the
// GH Actions workflow with APK release info), PRESERVE the APK fields
// (apkUrl, apkBuildStatus, apkBuiltAt) instead of overwriting them.
// This ensures the APK update info survives Vercel's build process.

// Preserve APK fields from existing version.json if present.
// PARSED FIRST because it is also the FALLBACK SOURCE for apkVersion /
// apkVersionCode: .vercelignore excludes `android/` from Vercel builds,
// so on Vercel version.properties does not exist and the fresh derivation
// below yields null. Without this fallback, every Vercel auto-deploy
// (i.e. every push to main) nulls the APK update fields and hard-breaks
// the in-app updater's apkVersionCode gate (GATE 3) — the phone stops
// seeing APK updates until the next workflow-written version.json wins
// the deploy race. Discovered 2026-09-08 after the v1.0.565 release.
let existingApkUrl = null;
let existingApkBuildStatus = 'building';
let existingApkBuiltAt = null;
let existingApkVersion = null;
let existingApkVersionCode = null;
let existingApkSha256 = null;
let existingApkSizeBytes = null;
if (fs.existsSync(OUT)) {
  try {
    const existing = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    existingApkUrl = existing.apkUrl || null;
    existingApkBuildStatus = existing.apkBuildStatus || 'building';
    existingApkBuiltAt = existing.apkBuiltAt || null;
    existingApkVersion = existing.apkVersion || null;
    existingApkVersionCode = existing.apkVersionCode ?? null;
    existingApkSha256 = existing.apkSha256 || null;
    existingApkSizeBytes = existing.apkSizeBytes ?? null;
    console.log(`[version] Preserving APK fields from existing version.json: apkUrl=${existingApkUrl ? 'set' : 'null'}, apkVersion=${existingApkVersion || 'null'}, apkBuildStatus=${existingApkBuildStatus}, apkSha256=${existingApkSha256 ? 'set' : 'null'}`);
  } catch {
    // File exists but is invalid JSON — ignore and generate fresh
  }
}

const versionPropsPath = path.join(ROOT, 'android', 'app', 'version.properties');
let apkVersion = null;
let apkVersionCode = null;
if (fs.existsSync(versionPropsPath)) {
  const props = fs.readFileSync(versionPropsPath, 'utf8');
  const major = parseInt((props.match(/^MAJOR=(\d+)/m) || [])[1] || '1');
  const minor = parseInt((props.match(/^MINOR=(\d+)/m) || [])[1] || '0');
  const patch = parseInt((props.match(/^PATCH=(\d+)/m) || [])[1] || '0');
  apkVersion = `${major}.${minor}.${patch}`;
  apkVersionCode = major * 10000 + minor * 100 + patch;
}
if (apkVersion == null) {
  // No version.properties in this build context (Vercel excludes android/).
  // Fall back to the APK workflow-committed values so Vercel auto-deploys
  // never wipe them. GH Actions builds always have version.properties, so
  // the fresh (just-bumped) values remain authoritative there.
  apkVersion = existingApkVersion;
  apkVersionCode = existingApkVersionCode;
}

// RELEASE IDENTITY (2026-12-25 release-integrity round): the manifest is
// now produced by scripts/lib/release-identity.cjs — the single pure
// source of truth. It adds the fields a release must answer for itself
// (build number, environment, product, backendConfigured) and keeps every
// legacy field the deployed client reads. `backend` stays the deployment
// NAME for compatibility; `backendHost`/`backendUrl` carry the public host.
// Never contains credentials — only the public deployment host.
const {
  buildReleaseIdentity,
  assertBackendForEnvironment,
} = require('./lib/release-identity.cjs');

let packageVersion = null;
try {
  packageVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || null;
} catch {
  packageVersion = null;
}

const identity = buildReleaseIdentity({
  sha,
  branch,
  commitTime: isoTimestamp,
  backendUrl: process.env.VITE_CONVEX_URL || '',
  buildNumber: process.env.BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || null,
  product: process.env.PRODUCT_NAME || 'universal',
  version: apkVersion || packageVersion,
  releaseEnv: process.env.RELEASE_ENV,
  vercelEnv: process.env.VERCEL_ENV,
  nodeEnv: process.env.NODE_ENV,
  status: 'building',
  now: new Date(timestamp),
});

// Fail closed for release builds: a production/staging/APK build with no
// backend (or a known-disabled one) must not produce a manifest that looks
// healthy. Local/dev builds may legitimately have no backend.
assertBackendForEnvironment(identity);

const manifest = {
  ...identity,
  status: 'building',        // 'building' | 'healthy' | 'broken'
  stableSince: null,         // ISO timestamp when status became 'healthy'
  // APK update fields — preserved from existing version.json if present
  apkVersion,                // e.g. "1.0.282" — from version.properties
  apkVersionCode,            // e.g. 10282
  apkUrl: existingApkUrl,    // preserved from GH Actions workflow
  apkBuildStatus: existingApkBuildStatus, // preserved — 'building' | 'healthy' | 'broken'
  apkBuiltAt: existingApkBuiltAt || timestamp, // preserved or current
  // Integrity fingerprint of the release APK (2026-11-28): a truncated
  // phone-side download reports "failed to extract" — the exact size lets
  // users verify the download completed; the SHA-256 is the strict check.
  apkSha256: existingApkSha256,        // preserved from GH Actions workflow
  apkSizeBytes: existingApkSizeBytes,  // preserved — exact byte size
};

fs.writeFileSync(OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`[version] wrote public/version.json  sha=${sha.slice(0, 8)}  branch=${branch}  backend=${manifest.backend}  backendConfigured=${manifest.backendConfigured}  environment=${manifest.environment}  status=${manifest.status}`);
