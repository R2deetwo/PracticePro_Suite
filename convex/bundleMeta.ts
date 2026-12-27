/**
 * convex/bundleMeta.ts — DEPLOYED-BUNDLE FRESHNESS MARKER (public query).
 *
 * Returns the commit sha baked into THIS functions bundle at deploy time
 * by scripts/generate-bundle-sha.cjs (see that file for the 2026-12-28
 * incident this closes). Public on purpose: the production verifier and
 * any operator can curl it with NO credentials:
 *
 *   curl -X POST https://<prod>.convex.cloud/api/query \
 *     -H 'Content-Type: application/json' \
 *     -d '{"path":"bundleMeta:getDeployedBundle","args":{},"format":"json"}'
 *
 * and compare `sha` with the commit the pipeline gated. "unknown" means
 * the bundle was pushed without the generator — treat as stale and fail
 * the deployment. This query exposes no data: it returns one opaque
 * string.
 */

import { query } from "./_generated/server";
import { BUNDLE_SHA } from "./bundle_sha";

export const getDeployedBundle = query({
  args: {},
  handler: async () => {
    return {
      sha: BUNDLE_SHA,
      generatedAt: null as string | null,
      contract: 1 as const,
    };
  },
});
