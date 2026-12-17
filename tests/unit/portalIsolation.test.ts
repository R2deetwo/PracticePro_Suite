/**
 * Portal isolation — the 2026-12-13 contract (owner directive).
 *
 * "when a Resident or Client logs in directly (even through the main
 *  login/entry flow), they must be routed strictly to their Resident
 *  Portal or Client Portal and never be able to view or access the
 *  internal workspace."
 *
 * This suite locks the CLIENT-side halves of that contract as source
 * assertions (the repo's established pattern — see roundV7WorkflowAcceptance,
 * founderAuditTrail):
 *   1. EVERY session load resolves the user portal-first
 *      (getUser with preferPortalRole: true, unconditionally).
 *   2. login() stores a PORTAL session when verifyLogin returns
 *      portalRedirect (main-login Residents/Clients).
 *   3. Login.tsx hard-navigates the portal user into their portal.
 *   4. App.tsx's portal-boundary guard hard-redirects portal users off
 *      internal routes, and renderView() renders ONLY portal surfaces for
 *      portal roles regardless of the in-app view.
 *   5. The internal shell chrome (Sidebar/Header/BottomNav/CommandPalette/
 *      FullScreenSearch) never mounts for portal users.
 *   6. The impersonation banner wording: "Viewing Portal as X (Resident/
 *      Client)" + "Exit to Admin Workspace" — in BOTH portals.
 *   7. Settings → Portal Access exposes the "Log In As" action.
 * The BACKEND halves (verifyLogin resolution, impersonation mutations,
 * audit rows) are locked in tests/unit/userResolution.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repoRoot = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf-8");

const authCtx = read("src/contexts/AuthContext.tsx");
const login = read("src/components/auth/Login.tsx");
const app = read("src/components/App.tsx");
const portalHeader = read("src/components/tenant/TenantPortal/PortalHeader.tsx");
const clientDash = read("src/components/client/ClientDashboard.tsx");
const portalAccess = read("src/components/settings/PortalAccessSettings.tsx");

describe("1–2. AuthContext — portal-first session resolution + portal routing on login", () => {
  it("getUser passes preferPortalRole: true on EVERY session load (no isPortalRoute() escape hatch)", () => {
    expect(authCtx).toContain("preferPortalRole: true }");
    expect(authCtx).not.toContain("preferPortalRole: isPortalRoute()");
  });

  it("login() stores a PORTAL session when the backend routes a portal account", () => {
    expect(authCtx).toContain("(verifyResult as any).portalRedirect");
    expect(authCtx).toContain("const isPortal = portalRedirect ||");
    // The portal type is persisted (SCOPE-SUFFIXED since the Unified Pass —
    // an installed PWA and browser tabs keep separate portal markers) so
    // refresh/deep-link/restart boots the portal.
    expect(authCtx).toContain("sessionStorage.setItem(PORTAL_TYPE_KEY, type);");
    // And the redirect is surfaced to the caller (Login.tsx navigates on it).
    expect(authCtx).toContain("return { success: true, ...(portalRedirect ? { portalRedirect } : {}) };");
  });

  it("the impersonation exit writes the audit row (endImpersonationSession)", () => {
    expect(authCtx).toContain("endImpersonationSessionMutation");
    expect(authCtx).toContain("impersonation_ended");
  });
});

describe("3. Login.tsx — main-login portal users land in their portal", () => {
  it("navigates on portalRedirect instead of opening the internal app shell", () => {
    expect(login).toContain("(result as any).portalRedirect");
    expect(login).toContain("window.location.href = String((result as any).portalRedirect);");
  });
});

describe("4–5. App.tsx — boundary guards + shell isolation for portal users", () => {
  it("portal users on non-portal routes are hard-redirected into their portal", () => {
    expect(app).toContain("if (currentUser && isPortalUserRole && !landingPaths.includes(location.pathname))");
    expect(app).toContain("window.location.href = portalPath;");
  });

  it("renderView() renders ONLY portal surfaces for Client/Tenant roles, whatever the view", () => {
    expect(app).toContain("if (isClient) {");
    expect(app).toContain("if (isTenant) {");
    // UNIFIED PASS (2026-12-15): standalone product titles (Atrium-only /
    // Vega-only portals) — PracticePro attribution lives in the footer.
    expect(app).toContain("document.title = \"Clients' Portal | Vega\";");
    expect(app).toContain("document.title = \"Residents' Portal | Atrium\";");
  });

  it("the internal chrome never mounts for portal users", () => {
    expect(app).toContain(
      "{currentUser && !isPortalUser && !isQuickCapture && <Sidebar"
    );
    expect(app).toContain(
      "{currentUser && !isPortalUser && !isQuickCapture && <BottomNav"
    );
    expect(app).toContain(
      "{currentUser && flowState === 'app' && !isPortalUser && ("
    );
  });

  it("the failed-impersonation escape hatch exists for the admin", () => {
    expect(app).toContain("if (currentUser && isImpersonating && !isPortalUser)");
    expect(app).toContain("Return to Admin Session");
  });
});

describe("6. Impersonation banners — unmistakable wording in both portals", () => {
  it("TenantPortal shows 'Viewing Portal as X (Resident)' + 'Exit to Admin Workspace'", () => {
    expect(portalHeader).toContain("Viewing Portal as");
    expect(portalHeader).toContain("(Resident)");
    expect(portalHeader).toContain("Exit to Admin Workspace");
    expect(portalHeader).not.toContain("Return to Admin");
  });

  it("ClientDashboard shows 'Viewing Portal as X (Client)' + 'Exit to Admin Workspace'", () => {
    expect(clientDash).toContain("Viewing Portal as");
    expect(clientDash).toContain("(Client)");
    expect(clientDash).toContain("Exit to Admin Workspace");
    expect(clientDash).not.toContain("Return to Admin");
  });
});

describe("7. Settings → Portal Access — the 'Log In As' action", () => {
  it("the action is labeled 'Log In As' and opens the real portal via loginAsUser", () => {
    expect(portalAccess).toContain("Log In As");
    // The real user record is resolved before impersonating.
    expect(portalAccess).toContain("resolvedUser = await convex.query(api.myFunctions.getUser");
    expect(portalAccess).toContain("loginAsUser(portalUser as any);");
    expect(portalAccess).toContain("Exit to Admin Workspace");
  });
});
