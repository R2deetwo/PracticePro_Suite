/**
 * Typed access to the (already fail-closed validated) Atrium E2E
 * environment. The config and the seed helper both go through
 * validateAtriumEnv — importing from here guarantees the guard runs
 * BEFORE any browser launches or any seed call leaves the process.
 */
import { validateAtriumEnv, type AtriumE2eEnv, type RawEnv } from "./guards";

let cached: AtriumE2eEnv | null = null;

export function parseAtriumEnv(raw: RawEnv = process.env, mode: "mutating" | "readonly" = "mutating"): AtriumE2eEnv {
  if (cached) return cached;
  cached = validateAtriumEnv(raw, mode);
  return cached;
}

/** Test-only reset so vitest can exercise the guard repeatedly. */
export function resetAtriumEnvCache(): void {
  cached = null;
}

export type { AtriumE2eEnv };
