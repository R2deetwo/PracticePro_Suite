/**
 * VEGA E2E DRAFT SCAFFOLD — DO NOT RUN.
 *
 * Every case here is test.fixme. This file is DISCOVERED BY NOTHING: the
 * default playwright.config.ts ignores tests/e2e/vega-draft/**, the Atrium
 * config's testDir is tests/e2e/atrium, playwright.vega.draft.config.ts
 * throws at load time, and no CI workflow references it. Owner brief
 * (ATRIUM_E2E_MASTER_TEST_BRIEF.md §1 scope controls) and
 * docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md both forbid execution.
 */
import { test, expect } from "@playwright/test";

test.describe("Vega draft — NOT RUN (scaffold only)", () => {
  test.fixme("V-2: authentication and account lifecycle (draft §2)", async () => {
    throw new Error("DRAFT ONLY — future Vega staging environment required.");
  });
  test.fixme("V-3: lawyer and firm operations (draft §3)", async () => {
    throw new Error("DRAFT ONLY — future Vega staging environment required.");
  });
  test.fixme("V-4: client portal journey (draft §4)", async () => {
    throw new Error("DRAFT ONLY — future Vega staging environment required.");
  });
  test.fixme("V-5: cross-role legal workflow journeys (draft §5)", async () => {
    throw new Error("DRAFT ONLY — future Vega staging environment required.");
  });
  test.fixme("V-6: security and data integrity (draft §6)", async () => {
    throw new Error("DRAFT ONLY — future Vega staging environment required.");
  });
});

// Silence the unused-import lint until the draft is activated.
void expect;
