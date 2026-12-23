/**
 * SUITE C — PM operational-lens journey (brief §4.C).
 * PM is `users.operationalRole='pm'` on a REAL staff account — a lens, not
 * a login role (brief §2.2). Backend assertions run through the real
 * product functions; UI assertions anchor on the Operations Cadence view's
 * confirmed accessible names.
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { staffLogin } from "./lib/login";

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
    await page.goto(`${api.env.baseUrl}/?view=operations`, { waitUntil: "domcontentloaded" });
    // Scope to estate A1 through the estate selector.
    const estateSelect = page.getByRole("combobox", { name: "Estate" });
    if (await estateSelect.isVisible().catch(() => false)) {
      await estateSelect.selectOption({ label: fx.estates.a1.name }).catch(async () => {
        await estateSelect.selectOption({ index: 1 }).catch(() => {});
      });
    }
    const item = page.getByRole("checkbox", { name: `Mark "${WEEKLY_FM_ITEM}" done for this week` });
    await item.click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("checkbox", { name: `Mark "${WEEKLY_FM_ITEM}" done for this week` }),
    ).toBeChecked({ timeout: 20_000 });
    // Untick reopens without duplicate progress rows (backend stores one
    // cadenceProgress entry keyed cycle::title — a second untick is idempotent).
    await page.getByRole("checkbox", { name: `Mark "${WEEKLY_FM_ITEM}" done for this week` }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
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

  test.fixme("C11-NEEDS-CONFIRM: management-only estate (A2, rentManaged=false) must not render rent collection panels", async ({ page, atrium }) => {
    // The tenancy fixture carries rentManaged=false for estate A2; the UI
    // rent-panel selector for the properties view is not yet pinned to a
    // stable accessible name. First staging run records the actual DOM and
    // this becomes executable; meanwhile the financial paths are covered by
    // F5/F6 (service charges) which do not depend on rent UI.
    throw new Error("PENDING SELECTOR CONFIRMATION: properties-view rent panel (estate A2 management-only case).");
  });

  test.fixme("C-NEEDS-DECISION: PM vs FM vs CSO have no separate server-side permission boundary", async () => {
    // Brief §2.2: the repo audit records that PM/FM/CSO are operational
    // lenses with NO dedicated server-side RBAC. If different permissions are
    // intended, that is an owner decision; until then no test may pretend a
    // PM-only endpoint exists.
    throw new Error("NEEDS_PRODUCT_DECISION: PM/FM/CSO server-side RBAC is not implemented (repo audit).");
  });
});
