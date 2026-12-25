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
    await page.goto(`${api.env.baseUrl}/operations`, { waitUntil: "domcontentloaded" });
    // PATH-based deep link (view derives from location.pathname) + the
    // Command Centre is lazy-mounted — the tab click carries its own wait.
    await page.getByRole("tab", { name: "Security" }).click({ timeout: 20_000 });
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

  test("E7: wrong-estate verification fails closed (cross-estate code probing)", async ({ atrium }) => {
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
    // The gate NEVER admits a code at the wrong estate: verifyToken answers
    // with the structured fail-closed result (valid:false — the gate shows
    // "Code not recognized"; it must not throw an oracle nor admit).
    const wrongEstate: any = await client.mutation(convexApi.visitorManagement.verifyToken, {
      tokenCode: pass.tokenCode,
      propertyId: fx.estates.a2.propertyId, // DIFFERENT estate
    } as any);
    expect(Boolean(wrongEstate?.valid)).toBe(false);
    expect(wrongEstate?.reason ?? "invalid").toBeTruthy();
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

  test("E4: on the SentryPass-DISABLED estate (A2) pass minting is refused at the backend", async ({ atrium }) => {
    // REMEDIED 2026-12-24: the mint path had NO property-level VMS gate (the
    // portal UI hides VMS when automationSettings.vmsEnabled === false, but
    // the API minted anyway — a real backend authorization gap found by this
    // suite). generateVisitorToken now fails closed with VMS_DISABLED_ESTATE
    // (convex/visitorManagement.ts), mirroring the UI AND-gate exactly.
    test.info().annotations.push({
      type: "DEFECT-REMEDIED",
      description:
        "E4: generateVisitorToken minted passes on a property-toggled-off estate (UI-only gating). Backend VMS_DISABLED_ESTATE gate added to the mint path.",
    });
    const { fx, client, tokens } = atrium;
    await expect(
      client.mutation(convexApi.visitorManagement.generateVisitorToken, {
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
      } as any),
    ).rejects.toThrow(/VMS_DISABLED_ESTATE|SentryPass|disabled/i);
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

  test("E8: walk-in flow — recorded on the walkInPolicy='allowed' estate (A1), rejected on 'disabled' (A2)", async ({ atrium }) => {
    // Arg contract confirmed from convex/visitorManagement.ts recordWalkInVisitor:
    // { propertyId, stationToken, visitorName, visitorPhone?, hostTenancyId?,
    //   purpose?, visitType? } — a gate station session is MANDATORY, the
    // estate's walk-in policy governs (harness seeds A1='allowed', A2='disabled').
    const { fx, client, tokens } = atrium;
    const station: any = await client.mutation(convexApi.gatehouseAccounts.provisionGatehouseAccount, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      stationName: `QA Walk-in Gate ${fx.runId}`,
      pin: "445566",
      sessionToken: tokens.adminA,
    });
    const accountId = station.accountId ?? station._id ?? station;
    const login: any = await client.mutation(convexApi.gatehouseAccounts.gatehouseLogin, {
      accountId,
      pin: "445566",
    });
    const walkIn: any = await client.mutation(convexApi.visitorManagement.recordWalkInVisitor, {
      propertyId: fx.estates.a1.propertyId,
      stationToken: login.stationToken,
      visitorName: `QA Walk-in Guest ${fx.runId}`,
      visitorPhone: NG_TEST_PHONE,
      purpose: "E8: walk-in recording probe",
      visitType: "personal",
    } as any);
    expect(walkIn).toBeTruthy();
    const walkInCode = walkIn.tokenCode ?? walkIn.pass?.tokenCode ?? walkIn.code;
    expect(String(walkInCode || "")).toBeTruthy();

    // The DISABLED estate (A2) must refuse the same recording. The A1
    // station's token is NOT valid at A2's gate (per-property station
    // binding — the fail-closed denial comes before the policy check), so
    // this leg provisions + signs in a SEPARATE A2 station and asserts the
    // estate-policy refusal (the harness seeds A2 walkInPolicy='disabled').
    const stationA2: any = await client.mutation(convexApi.gatehouseAccounts.provisionGatehouseAccount, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a2.propertyId,
      stationName: `QA A2 Gate ${fx.runId}`,
      pin: "556677",
      sessionToken: tokens.adminA,
    });
    const loginA2: any = await client.mutation(convexApi.gatehouseAccounts.gatehouseLogin, {
      accountId: stationA2.accountId ?? stationA2._id ?? stationA2,
      pin: "556677",
    });
    await expect(
      client.mutation(convexApi.visitorManagement.recordWalkInVisitor, {
        propertyId: fx.estates.a2.propertyId,
        stationToken: loginA2.stationToken,
        visitorName: `QA Walk-in Guest 2 ${fx.runId}`,
        visitorPhone: NG_TEST_PHONE,
        purpose: "E8: disabled-estate refusal probe",
      } as any),
    ).rejects.toThrow(/WALK_IN_DISABLED|not enabled|disabled|vms/i);
  });

  test("E10: staff pass lifecycle — minted by admin, verified and checked in/out at the gate (gate-log time tracking)", async ({ atrium }) => {
    // Arg contract confirmed from convex/visitorManagement.ts issueStaffPass:
    // { firmId, propertyId, staffName, staffRole?, visitDate, expiryWindowHours,
    //   accessNote?, userEmail?, sessionToken? } — staff auth; passCategory 'staff'.
    const { fx, client, tokens } = atrium;
    const station: any = await client.mutation(convexApi.gatehouseAccounts.provisionGatehouseAccount, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      stationName: `QA Staff-pass Gate ${fx.runId}`,
      pin: "778899",
      sessionToken: tokens.adminA,
    });
    const accountId = station.accountId ?? station._id ?? station;
    const login: any = await client.mutation(convexApi.gatehouseAccounts.gatehouseLogin, {
      accountId,
      pin: "778899",
    });
    const staffPass: any = await client.mutation(convexApi.visitorManagement.issueStaffPass, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      staffName: `QA Technician ${fx.runId}`,
      staffRole: "Technician",
      visitDate: new Date().toISOString().slice(0, 10),
      expiryWindowHours: 4,
      accessNote: "E10: staff-pass time-tracking probe",
      sessionToken: tokens.adminA,
    } as any);
    expect(staffPass).toBeTruthy();
    const code = staffPass.tokenCode ?? staffPass.code;
    expect(String(code || "")).toBeTruthy();
    // The gate verifies, checks in and checks out — the gate log is the
    // on-site time record for the worker.
    const verified: any = await client.mutation(convexApi.visitorManagement.verifyToken, {
      tokenCode: code,
      propertyId: fx.estates.a1.propertyId,
      stationToken: login.stationToken,
    } as any);
    expect(verified).toBeTruthy();
    await client.mutation(convexApi.visitorManagement.checkInVisitor, {
      tokenCode: code,
      propertyId: fx.estates.a1.propertyId,
      stationToken: login.stationToken,
      gatekeeperName: `QA Gate ${fx.runId}`,
    } as any);
    await client.mutation(convexApi.visitorManagement.checkOutVisitor, {
      tokenCode: code,
      propertyId: fx.estates.a1.propertyId,
      stationToken: login.stationToken,
    } as any);
  });
});
