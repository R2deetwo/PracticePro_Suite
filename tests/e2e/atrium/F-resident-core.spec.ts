/**
 * SUITE F — RESIDENT portal journey, part 1: directory, notices, ledger and
 * the cross-resident isolation guarantees (brief §4.F1–F5). Resident reads
 * go through the real portal queries; isolation is asserted on backend
 * behaviour (the ledger resolver CLAMPS a foreign tenantId to the caller's
 * own identity — asserted as "no leak", not "error").
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { portalLogin } from "./lib/login";

test.describe("F: resident portal — directory, notices, ledger, isolation", () => {
  test("F2: resident login reaches the portal and the Home dashboard shows their own estate + unit", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    await portalLogin(page, api.env.baseUrl, fx.residents.r1.email, api.password);
    await page.waitForTimeout(2500);
    const body = (await page.locator("body").innerText()).toLowerCase();
    expect(body).toContain("unit");
    expect(body).not.toContain(fx.residents.r2.email.toLowerCase());
  });

  test("F3: the estate directory exposes ONLY published public fields (no internal notes/KYC)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const rows: any[] = await client.query(convexApi.portals.getResidentEstateDirectory, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      sessionToken: tokens.r1,
    } as any);
    const roles = rows.map((r) => r.role);
    expect(roles).toContain("pm");
    expect(roles).toContain("fm");
    expect(roles).toContain("cso");
    expect(roles).toContain("maintenance");
    expect(roles).not.toContain("gatehouse"); // unpublished flag → absent
    for (const row of rows) {
      const serialized = JSON.stringify(row).toLowerCase();
      expect(serialized).not.toContain("notes");
      expect(serialized).not.toContain("kyc");
      expect(serialized).not.toContain("identificationnumber");
    }
  });

  test("F3-DEFECT (known): a unit-level resident (not the property-level tenant) is denied the estate directory", async ({ atrium }) => {
    // The residency guard in getResidentEstateDirectory only checks the
    // PROPERTY-level tenant id / rentalDetails.tenantEmail. Resident 2 lives
    // in A1-Unit 2 (unit-level match only), so the intended "residents of the
    // estate see the estate directory" contract is currently violated for
    // them. Intended behaviour asserted → first staging run FAILS here →
    // defect register.
    test.info().annotations.push({
      type: "KNOWN-DEFECT",
      description:
        "getResidentEstateDirectory residency check is property-level only — unit-level residents of the same estate are denied (portals.ts:8357).",
    });
    const { fx, client, tokens } = atrium;
    const rows: any[] = await client.query(convexApi.portals.getResidentEstateDirectory, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      sessionToken: tokens.r2,
    } as any);
    expect(rows.length).toBeGreaterThan(0);
  });

  test("F4/C16: resident notices carry priority, pin and expiry semantics from the seed", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const notices: any[] = await client.query(convexApi.portals.getActiveNotices, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      sessionToken: tokens.r1,
    } as any);
    const urgent = notices.find((n: any) => String(n.title).includes("Urgent Pinned"));
    expect(urgent?.priority).toBe("urgent");
    expect(urgent?.isPinned).toBe(true);
  });

  test("F5: the resident ledger shows the seeded service-charge states (outstanding/part-paid/paid)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const charges: any[] = await client.query(convexApi.portals.getTenantServiceCharges, {
      firmId: fx.firmAId,
      tenantId: fx.residents.r1.userId,
      sessionToken: tokens.r1,
    } as any);
    const statuses = charges.map((c: any) => c.serviceChargeStatus);
    expect(statuses).toContain("UNPAID");
    expect(statuses).toContain("PARTIALLY_PAID");
    expect(statuses).toContain("PAID_FULLY");
  });

  test("F5/F7-ISO: Resident 2 can never read Resident 1's ledger — foreign tenantId is clamped to the caller", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const rows: any[] = await client.query(convexApi.portals.getTenantLedger, {
      firmId: fx.firmAId,
      tenantId: fx.residents.r1.userId, // R1's id, supplied by R2
      sessionToken: tokens.r2,
    } as any);
    // The resolver overwrites a foreign tenantId with the CALLER's identity —
    // every returned row must therefore be R2-visible data only (no leak).
    for (const row of rows) {
      const rowTenant = String((row as any).tenantId || "");
      if (rowTenant) expect(rowTenant).toBe(fx.residents.r2.userId);
    }
  });

  test("F5-ISO: the ledger read is portal-gated — a staff session is not a portal identity", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.query(convexApi.portals.getTenantLedger, {
        firmId: fx.firmAId,
        tenantId: fx.residents.r1.userId,
        sessionToken: tokens.adminA, // staff, not portal
      } as any),
    ).rejects.toThrow(/portal/i);
  });
});
