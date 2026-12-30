/**
 * Separation guardrails for the VEGA E2E draft (stabilisation Part E3,
 * 2026-12-30) and the retired-origin regression.
 *
 * Three cheap pins, each one a regression test for a specific way the
 * separation could silently break:
 *   1. the default public smoke config (playwright.config.ts) keeps
 *      vega-draft/**, atrium/** and demo/** out of its discovery — at config
 *      level AND at project level (a project-level testIgnore would REPLACE the
 *      config-level one, Playwright takeFirst semantics);
 *   2. the Atrium config (playwright.atrium.config.ts) is rooted in
 *      tests/e2e/atrium, so it can never discover tests/e2e/vega-draft/**;
 *   3. no public spec under tests/e2e/*.spec.ts falls back to the retired
 *      practice-pro-vega.vercel.app origin (HTTP 402) — the dev-gated specs must
 *      derive BASE_URL exactly like the default config does.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import publicSmokeConfig from "../../playwright.config";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const RETIRED_ORIGIN = "practice-pro-vega.vercel.app";
const ACTIVE_ORIGIN = "https://practice-pro-suite.vercel.app";
const BASE_URL_EXPRESSION = `process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || '${ACTIVE_ORIGIN}'`;
/** The five specs that used to fall back to the retired origin (2026-12-30). */
const DEV_GATED_SPECS = [
  "modern-workspace-draftpro.spec.ts",
  "escape-stack.spec.ts",
  "aloa-fab-busy-guard.spec.ts",
  "overlay-reliability.spec.ts",
  "aloa-fab-viewport-matrix.spec.ts",
];

const SEPARATE_PROGRAMMES = ["vega-draft/**", "atrium/**", "demo/**"];

describe("vega e2e separation — default public smoke config (playwright.config.ts)", () => {
  it("ignores vega-draft/**, atrium/** and demo/** under tests/e2e, with no project override", () => {
    expect(publicSmokeConfig.testDir).toBe("tests/e2e");
    const ignored = [publicSmokeConfig.testIgnore ?? []].flat();
    expect(ignored).toEqual(expect.arrayContaining(SEPARATE_PROGRAMMES));
    const projects = publicSmokeConfig.projects ?? [];
    expect(projects.length).toBeGreaterThan(0);
    for (const project of projects) {
      // A project-level testDir/testIgnore would bypass the config-level rules.
      expect(project.testDir, `project ${project.name} must not widen testDir`).toBeUndefined();
      const projectIgnore = [project.testIgnore ?? []].flat();
      if (projectIgnore.length) {
        expect(projectIgnore, `project ${project.name} testIgnore`).toEqual(expect.arrayContaining(SEPARATE_PROGRAMMES));
      }
    }
  });

  it("resolves baseURL to the env override or the active suite origin — never the retired origin", () => {
    const expected = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || ACTIVE_ORIGIN;
    expect(publicSmokeConfig.use?.baseURL).toBe(expected);
    expect(expected).not.toContain(RETIRED_ORIGIN);
  });
});

describe("vega e2e separation — Atrium programme (playwright.atrium.config.ts)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is rooted in tests/e2e/atrium and can never discover tests/e2e/vega-draft", async () => {
    // Minimal synthetic env so the Atrium config's own fail-closed guard lets
    // the module load. Importing the config executes no test, no global setup
    // and no network call.
    vi.stubEnv("ATRIUM_E2E_ENV", "staging");
    vi.stubEnv("ATRIUM_E2E_BASE_URL", "https://staging-practice-pro-vega.vercel.app");
    vi.stubEnv("ATRIUM_E2E_CONVEX_URL", "https://staging-fixture.convex.cloud");
    vi.stubEnv("ATRIUM_E2E_QA_KEY", "qa-key-staging-only");
    vi.stubEnv("ATRIUM_E2E_TEST_PASSWORD", "qa-synthetic-password");
    vi.stubEnv("ATRIUM_E2E_FIRM_A_ID", "firm-a");
    vi.stubEnv("ATRIUM_E2E_FIRM_B_ID", "firm-b");

    const atrium = (await import("../../playwright.atrium.config")).default;
    expect(atrium.testDir).toBe("tests/e2e/atrium");
    expect(existsSync(join(ROOT, "tests/e2e/atrium/vega-draft"))).toBe(false);
    // The project-level testIgnore/testMatch only NARROW within that root
    // (readonly vs mutating); only a project-level testDir could widen it.
    for (const project of atrium.projects ?? []) {
      expect(project.testDir, `project ${project.name} must not widen testDir`).toBeUndefined();
    }
  });
});

describe("retired practice-pro-vega.vercel.app origin — never a silent fallback", () => {
  const publicSpecs = readdirSync(join(ROOT, "tests/e2e")).filter((f) => f.endsWith(".spec.ts"));

  it("no public spec under tests/e2e/*.spec.ts references the retired origin in code", () => {
    expect(publicSpecs.length).toBeGreaterThan(0);
    for (const spec of publicSpecs) {
      // Comments may NAME the retired origin (e.g. the 2026-12-30 change note);
      // code must never use it as a URL.
      const code = readFileSync(join(ROOT, "tests/e2e", spec), "utf8")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
        .join("\n");
      expect(code, spec).not.toContain(RETIRED_ORIGIN);
    }
  });

  it("the dev-gated specs derive BASE_URL exactly like the default config does", () => {
    for (const spec of DEV_GATED_SPECS) {
      expect(publicSpecs, spec).toContain(spec);
      expect(readFileSync(join(ROOT, "tests/e2e", spec), "utf8"), spec).toContain(BASE_URL_EXPRESSION);
    }
  });
});
