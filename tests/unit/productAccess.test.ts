/**
 * R13 regression suite — product feature access (src/utils/productAccess.ts).
 *
 * Locks the exact access matrix the FeatureGuard enforces, and the
 * auto-redirect behavior introduced to kill the "Feature not available"
 * dead-end wall (user report: a fresh Atrium signup's first screen was
 * the Vega wall because their tab carried a stale /matters URL).
 *
 * FeatureGuard now:
 *   1. consults this pure matrix (unchanged semantics from the pre-R13
 *      inline logic);
 *   2. AUTO-REDIRECTS blocked users to the dashboard with a friendly,
 *      product-named toast — never a dead end.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isFeatureAllowed, productDisplayName, featureRedirectMessage, canOpenAloaX, aloaXAccessMessage } from "../../src/utils/productAccess";

const read = (...p: string[]) => readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..', ...p), 'utf8');

describe("isFeatureAllowed — the access matrix", () => {
  it("unified (Komplete) workspaces include every feature", () => {
    for (const req of ["legal", "property", "vega", "atrium", "unified"] as const) {
      expect(isFeatureAllowed(req, "unified")).toBe(true);
    }
  });

  it("undefined product (data still loading) allows everything — no flash of the wall", () => {
    expect(isFeatureAllowed("legal", undefined)).toBe(true);
    expect(isFeatureAllowed("property", undefined)).toBe(true);
  });

  it("vega workspaces: legal features allowed, property blocked", () => {
    expect(isFeatureAllowed("legal", "vega")).toBe(true);
    expect(isFeatureAllowed("vega", "vega")).toBe(true);
    expect(isFeatureAllowed("property", "vega")).toBe(false);
    expect(isFeatureAllowed("atrium", "vega")).toBe(false);
  });

  it("legal alias is accepted as the current product (legacy naming)", () => {
    expect(isFeatureAllowed("legal", "legal" as any)).toBe(true);
    expect(isFeatureAllowed("vega", "legal" as any)).toBe(true);
    expect(isFeatureAllowed("property", "legal" as any)).toBe(false);
  });

  it("atrium workspaces: property features allowed, legal blocked", () => {
    expect(isFeatureAllowed("property", "atrium")).toBe(true);
    expect(isFeatureAllowed("atrium", "atrium")).toBe(true);
    expect(isFeatureAllowed("legal", "atrium")).toBe(false);
    expect(isFeatureAllowed("vega", "atrium")).toBe(false);
  });

  it("property alias is accepted as the current product (legacy naming)", () => {
    expect(isFeatureAllowed("property", "property" as any)).toBe(true);
    expect(isFeatureAllowed("atrium", "property" as any)).toBe(true);
    expect(isFeatureAllowed("legal", "property" as any)).toBe(false);
  });

  it("array requirement: allowed if ANY listed product matches", () => {
    expect(isFeatureAllowed(["legal", "property"], "atrium")).toBe(true);
    expect(isFeatureAllowed(["legal", "property"], "vega")).toBe(true);
    expect(isFeatureAllowed(["legal", "property"], "unified")).toBe(true);
  });

  it("the fresh-Atrium-user-on-matters case (the reported bug) is blocked", () => {
    // FeatureGuard(requiredProduct="legal") with product="atrium" — the
    // exact state that produced the user's "Feature not available … part
    // of Vega" wall. Still blocked (correct) — but now auto-redirects.
    expect(isFeatureAllowed("legal", "atrium")).toBe(false);
  });
});

describe("productDisplayName", () => {
  it("maps every accepted identifier to the user-facing name", () => {
    expect(productDisplayName("legal")).toBe("Vega");
    expect(productDisplayName("vega")).toBe("Vega");
    expect(productDisplayName("property")).toBe("Atrium");
    expect(productDisplayName("atrium")).toBe("Atrium");
    expect(productDisplayName("unified")).toBe("Komplete");
  });
});

describe("featureRedirectMessage — the auto-redirect toast copy", () => {
  it("names the owning product and the user's workspace, never a dead end", () => {
    const msg = featureRedirectMessage("legal", "atrium");
    expect(msg).toContain("Vega");
    expect(msg).toContain("Atrium");
    expect(msg).toContain("dashboard");
    // The old wall said "Feature not available" / "does not include this
    // module" — the new copy must not reuse that dead-end framing.
    expect(msg).not.toMatch(/not available/i);
  });

  it("joins array requirements with 'or'", () => {
    const msg = featureRedirectMessage(["legal", "property"], "unified");
    expect(msg).toContain("Vega or Atrium");
  });
});

describe("canOpenAloaX — the /indexer double gate (S2, doc 04 §3.1)", () => {
  // The Sidebar rule, now applied at the route too: trial-aware plan AND the
  // device opt-in. Before S2 the URL rendered the indexer for anyone.
  it("needs BOTH an Enterprise/Komplete plan and the device opt-in", () => {
    expect(canOpenAloaX({ currentPlan: 'Enterprise', optInEnabled: true })).toBe(true);
    expect(canOpenAloaX({ currentPlan: 'Komplete', optInEnabled: true })).toBe(true);
    expect(canOpenAloaX({ currentPlan: 'Enterprise', optInEnabled: false })).toBe(false);
    expect(canOpenAloaX({ currentPlan: 'Pro', optInEnabled: true })).toBe(false);
    expect(canOpenAloaX({ currentPlan: 'Growth', optInEnabled: true })).toBe(false);
    expect(canOpenAloaX({ currentPlan: 'Core', optInEnabled: true })).toBe(false);
  });

  it("never opens on a missing plan or opt-in (fail closed)", () => {
    expect(canOpenAloaX({ currentPlan: null, optInEnabled: true })).toBe(false);
    expect(canOpenAloaX({ currentPlan: 'Komplete', optInEnabled: undefined })).toBe(false);
    expect(canOpenAloaX({ currentPlan: 'Komplete', optInEnabled: null })).toBe(false);
  });

  it("the toast names the missing half: the plan, or the Settings opt-in", () => {
    expect(aloaXAccessMessage({ currentPlan: 'Pro', optInEnabled: true })).toContain('Enterprise and Komplete');
    expect(aloaXAccessMessage({ currentPlan: 'Komplete', optInEnabled: false })).toContain('Settings → Legal Intelligence');
  });

  it("the route is really wrapped (App.tsx), and the lazy chunk contract stays", () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain("case 'indexer': return <ViewWrapper><AloaXRouteGate>");
    // AloaXView still loads lazily inside the gate.
    expect(app).toContain("<AloaXRouteGate><React.Suspense fallback={<GenericSkeleton />}><AloaXView />");
    const gate = read('src/components/AloaXRouteGate.tsx');
    expect(gate).toContain('canOpenAloaX({ currentPlan, optInEnabled: optIn })');
    expect(gate).toContain("window.addEventListener('aloa_x_toggled', sync)");
    // Redirect, never a dead-end wall.
    expect(gate).toContain("navigate('/', { replace: true })");
  });
});
