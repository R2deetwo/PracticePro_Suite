/**
 * SUITE E — CSO operational lens + SentryPass visitor security (brief §4.E).
 * Runs the REAL gatehouse journey: station provisioning (admin) → station
 * PIN login → resident visitor code → verify → check-in → check-out, plus
 * fail-closed negatives (wrong estate, revoked, disabled estate).
 * CSO is a lens on a real staff account (brief §2.2) — asserted as such.
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { staffLogin } from "./lib/login";

const NG_TEST_PHONE = "+2348010000077";

test.describe("E: CSO lens and SentryPass visitor security", () => {
  test("E1/E2: the CSO lens is set self-service and the security cadence rows exist", async ({ page, atrium }) => {
    const { fx, api, client, tokens } = atrium;
    await client.mutation(convexApi.estateOperations.setOperationalRole, { role: "cso", sessionToken: tokens.csoA });
    await staffLogin(page, api.env.baseUrl, fx.staff.csoA.email, api.password);
    await page.goto(`${api.env.baseUrl}/?view=operations`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toContainText(/security|gatehouse|incident/i, { timeout: 20_000 });
  });

  test("E5/E6: full visitor journey on the SentryPass-ENABLED estate (A1)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    // Admin provisions a gatehouse station with a known QA PIN.
    const station: any = await client.mutation(convexApi.gatehouseAccounts.provisionGatehouseAccount, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      stationName: `QA Main Gate ${fx.runId}`,
      pin: "930216",
      sessionToken: tokens.adminA,
    });
    const accountId = station.accountId ?? station._id ?? station;
    const login: any = await client.mutation(convexApi.gatehouseAccounts.gatehouseLogin, {
      accountId,
      pin: "930216",
    });
    expect(login.stationToken).toBeTruthy();

    // Resident mints a personal visitor code on A1 (entitled estate).
    const pass: any = await client.mutation(convexApi.visitorManagement.generateVisitorToken, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      residentId: fx.residents.r1.userId,
      visitorName: `QA Visitor ${fx.runId}`,
      visitorPhone: NG_TEST_PHONE,
      visitDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
      expiryWindowHours: 24,
      deliveryMethod: "portal_api",
      visitType: "personal",
      sessionToken: tokens.r1,
    } as any);
    const tokenCode = pass.tokenCode;
    expect(tokenCode).toBeTruthy();

    // Gatehouse verifies → check-in → check-out, all under the station session.
    const verified: any = await client.mutation(convexApi.visitorManagement.verifyToken, {
      tokenCode,
      propertyId: fx.estates.a1.propertyId,
      stationToken: login.stationToken,
    } as any);
    expect(verified).toBeTruthy();
    await client.mutation(convexApi.visitorManagement.checkInVisitor, {
      tokenCode,
      propertyId: fx.estates.a1.propertyId,
      stationToken: login.stationToken,
      gatekeeperName: `QA Gate ${fx.runId}`,
    } as any);
    await client.mutation(convexApi.visitorManagement.checkOutVisitor, {
      tokenCode,
      propertyId: fx.estates.a1.propertyId,
      stationToken: login.stationToken,
    } as any);
  });

  test("E7: wrong-estate verification is hard-rejected (cross-estate code probing)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const pass: any = await client.mutation(convexApi.visitorManagement.generateVisitorToken, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      residentId: fx.residents.r1.userId,
      visitorName: `QA WrongEstate ${fx.runId}`,
      visitorPhone: NG_TEST_PHONE,
      visitDate: new Date().toISOString().slice(0, 10),
      expiryWindowHours: 24,
      deliveryMethod: "portal_api",
      sessionToken: tokens.r1,
    } as any);
    await expect(
      client.mutation(convexApi.visitorManagement.verifyToken, {
        tokenCode: pass.tokenCode,
        propertyId: fx.estates.a2.propertyId, // DIFFERENT estate
      } as any),
    ).rejects.toThrow();
  });

  test("E7b: a revoked code fails closed at the gate", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const pass: any = await client.mutation(convexApi.visitorManagement.generateVisitorToken, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      residentId: fx.residents.r1.userId,
      visitorName: `QA Revoked ${fx.runId}`,
      visitorPhone: NG_TEST_PHONE,
      visitDate: new Date().toISOString().slice(0, 10),
      expiryWindowHours: 24,
      deliveryMethod: "portal_api",
      sessionToken: tokens.r1,
    } as any);
    await client.mutation(convexApi.visitorManagement.revokeVisitorToken, {
      tokenId: pass._id ?? pass.tokenId,
      residentId: fx.residents.r1.userId,
      reason: `qa-revoked:${fx.runId}`,
      sessionToken: tokens.r1,
    } as any);
    await expect(
      client.mutation(convexApi.visitorManagement.verifyToken, {
        tokenCode: pass.tokenCode,
        propertyId: fx.estates.a1.propertyId,
      } as any),
    ).rejects.toThrow();
  });

  test("E4: on the SentryPass-DISABLED estate (A2) pass minting does not reach an active mutation", async ({ atrium }) => {
    test.info().annotations.push({
      type: "KNOWN-DEFECT-CANDIDATE",
      description:
        "The Visitors tab is UI-gated (portalSettings.vmsEnabled && firms.vmsEnabled && property toggle). If the backend mint still succeeds on a property-toggled-off estate, this test fails on first staging run and becomes a defect-register entry.",
    });
    const { fx, client, tokens } = atrium;
    // A2 is disabled at the PROPERTY level (automationSettings.vmsEnabled=false).
    const pass: any = await client.mutation(convexApi.visitorManagement.generateVisitorToken, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a2.propertyId,
      unitId: fx.residents.r3.unitKey,
      residentId: fx.residents.r3.userId,
      visitorName: `QA DisabledEstate ${fx.runId}`,
      visitorPhone: NG_TEST_PHONE,
      visitDate: new Date().toISOString().slice(0, 10),
      expiryWindowHours: 24,
      deliveryMethod: "portal_api",
      sessionToken: tokens.r3,
    } as any).then(
      (v: any) => v,
      (err: Error) => {
        throw new Error(`EXPECTED-FAIL-CLOSED: backend rejected mint on disabled estate — ${err.message}`);
      },
    );
    expect(pass).toBeFalsy();
  });

  test("E12: gatehouse PIN rotation — the old PIN stops working, the new one works", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const station: any = await client.mutation(convexApi.gatehouseAccounts.provisionGatehouseAccount, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      stationName: `QA Rotation Gate ${fx.runId}`,
      pin: "111111",
      sessionToken: tokens.adminA,
    });
    const accountId = station.accountId ?? station._id ?? station;
    await client.mutation(convexApi.gatehouseAccounts.resetGatehousePin, {
      firmId: fx.firmAId,
      accountId,
      pin: "222222",
      sessionToken: tokens.adminA,
    });
    await expect(
      client.mutation(convexApi.gatehouseAccounts.gatehouseLogin, { accountId, pin: "111111" }),
    ).rejects.toThrow();
    const fresh: any = await client.mutation(convexApi.gatehouseAccounts.gatehouseLogin, {
      accountId,
      pin: "222222",
    });
    expect(fresh.stationToken).toBeTruthy();
  });

  test("E16: cross-firm gate log access is denied", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.mutation(convexApi.visitorManagement.getGatehouseLogs, {
        firmId: fx.firmBId,
        propertyId: fx.estates.b1.propertyId,
        sessionToken: tokens.csoA, // Firm A CSO lens account
      } as any),
    ).rejects.toThrow();
  });

  test.fixme("E8: walk-in flow on the walkInPolicy='allowed' estate + clear rejection on 'disabled'", async ({ atrium }) => {
    throw new Error("PENDING ARG CONFIRMATION: recordWalkInVisitor arg contract — wire on first staging run (estate settings seeded: A1 allowed, A2 disabled).");
  });

  test.fixme("E10: staff passes + staff time-tracking", async () => {
    throw new Error("PENDING: issueStaffPass arg contract confirmation (visitorManagement.ts:2838).");
  });
});
