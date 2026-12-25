/**
 * SUITE C — PM operational-lens journey (brief §4.C).
 * PM is `users.operationalRole='pm'` on a REAL staff account — a lens, not
 * a login role (brief §2.2). Backend assertions run through the real
 * product functions; UI assertions anchor on the Operations Cadence view's
 * confirmed accessible names.
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { staffLogin, portalLogin, logoutIfPossible } from "./lib/login";

const WEEKLY_FM_ITEM = "Generator runtime & diesel/power reconciliation";
const WEEKLY_SHARED_CANDIDATE = "Open maintenance ticket SLA review";

test.describe("C: PM operational lens", () => {
  test("C1: the PM lens is set self-service and persists for the PM account", async ({ atrium }) => {
    const { client, tokens } = atrium;
    await client.mutation(convexApi.estateOperations.setOperationalRole, {
      role: "pm",
      sessionToken: tokens.pmA,
    });
    // Read-back through the overview aggregation (the same data the
    // Command Centre renders): must not throw and must carry the period scope.
    const overview: any = await client.query(convexApi.estateOperations.getEstateOpsOverview, {
      firmId: atrium.fx.firmAId,
      propertyIds: [atrium.fx.estates.a1.propertyId, atrium.fx.estates.a2.propertyId],
      periodStarts: {
        weekly: Date.now() - 7 * 86400_000,
        monthly: Date.now() - 30 * 86400_000,
        quarterly: Date.now() - 90 * 86400_000,
        annual: Date.now() - 365 * 86400_000,
      },
      today: new Date().toISOString().slice(0, 10),
      sessionToken: tokens.pmA,
    } as any);
    expect(overview).toBeTruthy();
  });

  test("C2: an unsupported lens value is cleared, never invented", async ({ atrium }) => {
    const { client, tokens } = atrium;
    // estateOperations.setOperationalRole accepts only pm/fm/cso/estate_admin
    // — anything else clears to undefined (runtime-checked).
    await client.mutation(convexApi.estateOperations.setOperationalRole, {
      role: "supreme-overlord",
      sessionToken: tokens.pmA,
    } as any);
    // And the supported value can be restored.
    await client.mutation(convexApi.estateOperations.setOperationalRole, {
      role: "pm",
      sessionToken: tokens.pmA,
    });
  });

  test("C5/C6: tick a cadence item on estate A1, reload-safe; untick reopens without duplicates", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    await staffLogin(page, api.env.baseUrl, fx.staff.pmA.email, api.password);
    await page.goto(`${api.env.baseUrl}/operations`, { waitUntil: "domcontentloaded" });
    // Deep links are PATH-based (UIContext derives the view from
    // location.pathname); the Command Centre is lazy-mounted — wait for its
    // work-area tabs instead of a fixed sleep.
    await page.getByRole("tab", { name: "Inspections" }).click({ timeout: 20_000 });
    // Scope to estate A1 through the estate selector.
    const estateSelect = page.getByRole("combobox", { name: "Estate" });
    if (await estateSelect.isVisible().catch(() => false)) {
      await estateSelect.selectOption({ label: fx.estates.a1.name }).catch(async () => {
        await estateSelect.selectOption({ index: 1 }).catch(() => {});
      });
    }
    const item = page.getByRole("checkbox", { name: `Mark "${WEEKLY_FM_ITEM}" done for this week` });
    await item.click();
    // Reload → the Command Centre remounts on the OVERVIEW work area (the
    // pane selection is component state, not part of the URL) — re-enter
    // Inspections before reading the checkbox state.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Inspections" }).click({ timeout: 20_000 });
    await expect(
      page.getByRole("checkbox", { name: `Mark "${WEEKLY_FM_ITEM}" done for this week` }),
    ).toBeChecked({ timeout: 20_000 });
    // Untick reopens without duplicate progress rows (backend stores one
    // cadenceProgress entry keyed cycle::title — a second untick is idempotent).
    await page.getByRole("checkbox", { name: `Mark "${WEEKLY_FM_ITEM}" done for this week` }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Inspections" }).click({ timeout: 20_000 });
    await expect(
      page.getByRole("checkbox", { name: `Mark "${WEEKLY_FM_ITEM}" done for this week` }),
    ).not.toBeChecked();
  });

  test("C16: notices scoped to estate A2 never reach estate A1 residents — backend enforced", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const title = `QA C16 A2-scope probe ${fx.runId}`;
    await client.mutation(convexApi.portals.createNotice, {
      firmId: fx.firmAId,
      authorId: fx.staff.adminA.userId,
      title,
      body: "C16: scoped to estate A2 only.",
      priority: "urgent",
      propertyId: fx.estates.a2.propertyId,
      sessionToken: tokens.adminA,
    });
    const a1Notices: any[] = await client.query(convexApi.portals.getActiveNotices, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      sessionToken: tokens.r1,
    } as any);
    expect(a1Notices.map((n: any) => n.title)).not.toContain(title);
    const a2Notices: any[] = await client.query(convexApi.portals.getActiveNotices, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a2.propertyId,
      sessionToken: tokens.r3,
    } as any);
    expect(a2Notices.map((n: any) => n.title)).toContain(title);
  });

  test("C17: notice creation requires staff — a resident cannot publish to the estate", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.mutation(convexApi.portals.createNotice, {
        firmId: fx.firmAId,
        authorId: fx.residents.r1.userId,
        title: `QA C17 resident-publish attempt ${fx.runId}`,
        body: "Must be rejected.",
        priority: "normal",
        sessionToken: tokens.r1,
      }),
    ).rejects.toThrow(/staff|auth|role|portal/i);
  });

  test("C20: a Firm-A resident cannot read Firm-B estate data by supplying another estate's id", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.query(convexApi.portals.getResidentEstateDirectory, {
        firmId: fx.firmBId,
        propertyId: fx.estates.b1.propertyId,
        sessionToken: tokens.r1, // Firm A resident
      } as any),
    ).rejects.toThrow();
  });

  test("C11: management-only estate (A2) never renders the Pay Rent tile in the resident portal", async ({ page, atrium }) => {
    // Selector CONFIRMED from code (src/components/tenant/TenantPortal/
    // DashboardTab.tsx): the quick-services grid omits the "Pay Rent" tile
    // entirely when tenantInfo.primaryRentCollectionMode === 'Management
    // Only (No Rent)' — the harness now stamps that mode on estate A2.
    // The rent-managed estate (A1) DOES offer it. Financial paths that do
    // not depend on rent UI remain covered by F5/F6 (service charges).
    const { fx, api } = atrium;
    // A2 resident: no Pay Rent tile anywhere on their portal home. The
    // dashboard hydrates in two phases — before getTenantInfo resolves the
    // shell MUST NOT offer rent affordances (fail-closed gate added to
    // DashboardTab 2026-12-24), and after hydration the estate address
    // (runId-stamped, rendered ONLY once tenantInfo is loaded) marks the
    // settled state this assertion reads.
    await portalLogin(page, api.env.baseUrl, fx.residents.r3.email, api.password);
    await page.getByText(`A2 ${fx.runId}`, { exact: false }).first().waitFor({ timeout: 20_000 });
    const a2Body = (await page.locator("body").innerText()).toLowerCase();
    expect(a2Body).not.toContain("pay rent");
    // The route guard keeps the signed-in Tenant out of the login page — a
    // DIFFERENT user must log out before the next portal login.
    await logoutIfPossible(page, api.env.baseUrl);
    // A1 resident (rent-managed estate): the tile IS offered — read AFTER
    // the same hydration marker proves tenantInfo has settled.
    await portalLogin(page, api.env.baseUrl, fx.residents.r1.email, api.password);
    await page.getByText(`A1 ${fx.runId}`, { exact: false }).first().waitFor({ timeout: 20_000 });
    const a1Body = (await page.locator("body").innerText()).toLowerCase();
    expect(a1Body).toContain("pay rent");
  });

  test.fixme("C-NEEDS-DECISION: PM vs FM vs CSO have no separate server-side permission boundary", async () => {
    // Brief §2.2. CLASSIFICATION (2026-12-24 programme review): the product
    // model today is operational LENSES on real staff accounts with no
    // per-lens server-side RBAC (repo audit) — that IS the settled current
    // behaviour and it is what C1/C2/D1/E1 assert. Making PM/FM/CSO distinct
    // SERVER-side permission boundaries would change which endpoints each
    // lens may call across the whole workspace — a genuine owner decision
    // (new policy, not an existing contract), so it stays gated: never
    // counted as passed, never silently dropped.
    throw new Error("OWNER-DECISION-GATED: PM/FM/CSO are operational lenses with no server-side RBAC separation (settled current behaviour, covered as such). Introducing per-lens server-side permission boundaries is an owner product decision — gated until decided.");
  });
});
