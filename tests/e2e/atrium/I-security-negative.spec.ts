/**
 * SUITE I — Security, privacy, audit and negative testing (brief §4.I).
 * Every denial is asserted at the BACKEND (ConvexHttpClient against the
 * real functions), never merely hidden-UI.
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";

test.describe("I: security and negative testing", () => {
  test("I1: unauthenticated callers are rejected on staff AND portal endpoints", async ({ atrium }) => {
    const { fx, client } = atrium;
    await expect(
      client.query(convexApi.portals.getMaintenanceTicketsByFirm, { firmId: fx.firmAId } as any),
    ).rejects.toThrow(/session|auth|unauthenticated|invalid/i);
    await expect(
      client.query(convexApi.portals.getActiveNotices, { firmId: fx.firmAId } as any),
    ).rejects.toThrow(/session|auth|unauthenticated|invalid/i);
  });

  test("I2: an invalid bearer is rejected and caller-supplied email cannot override identity", async ({ atrium }) => {
    const { fx, client } = atrium;
    await expect(
      client.query(convexApi.portals.getMaintenanceTicketsByFirm, {
        firmId: fx.firmAId,
        sessionToken: "not-a-valid-bearer",
        userEmail: fx.staff.adminA.email, // must be IGNORED (strict identity)
      } as any),
    ).rejects.toThrow(/invalid|expired|revoked|auth/i);
  });

  test("I3: a portal (Tenant) session cannot call staff-only operations", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.query(convexApi.portals.getMaintenanceTicketsByFirm, {
        firmId: fx.firmAId,
        sessionToken: tokens.r1,
      } as any),
    ).rejects.toThrow(/staff|portal|role/i);
    await expect(
      client.mutation(convexApi.portals.updatePaymentProofStatus, {
        proofId: fx.residents.r1.userId as never, // even a syntactically wrong id must not pass the guard first
        status: "approved",
        sessionToken: tokens.r1,
      } as any),
    ).rejects.toThrow();
  });

  test("I4: a staff session cannot call resident-only self-service endpoints", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.query(convexApi.portals.getTenantLedger, {
        firmId: fx.firmAId,
        tenantId: fx.residents.r1.userId,
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow(/portal/i);
    await expect(
      client.mutation(convexApi.estateCommunity.createBookingAsResident, {
        amenityId: fx.amenities.auto,
        bookingDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
        slotStart: Date.now() + 172_800_000,
        slotEnd: Date.now() + 176_400_000,
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow(/portal/i);
  });

  test("I5: resident cannot cancel another resident's ticket (submitter-identity guard)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const created: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      subject: `QA-I5 r1 ticket ${fx.runId}`,
      description: "I5 ownership probe.",
      category: "other",
      sessionToken: tokens.r1,
    });
    const ticketId = created._id ?? created.ticketId ?? created;
    await expect(
      client.mutation(convexApi.portals.cancelMaintenanceTicket, {
        ticketId,
        cancellationNote: "I5: R2 attempting to cancel R1's ticket.",
        cancelledBy: fx.residents.r2.userId,
        sessionToken: tokens.r2,
      } as any),
    ).rejects.toThrow(/original submitter|only|owner|not authorized/i);
  });

  test("I6: a portal user cannot perform Admin-or-Founder community mutations", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.mutation(convexApi.estateCommunity.createAmenity, {
        firmId: fx.firmAId,
        propertyId: fx.estates.a1.propertyId,
        name: `QA-I6 forged amenity ${fx.runId}`,
        slotDurationMinutes: 60,
        isActive: true,
        sessionToken: tokens.r2,
      } as any),
    ).rejects.toThrow();
  });

  test("I13: cross-firm staff reads are denied (Firm A admin → Firm B queue)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.query(convexApi.portals.getMaintenanceTicketsByFirm, {
        firmId: fx.firmBId,
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow();
  });

  // I12 — RESOLVED 2026-12-24 (was PENDING): the lockout contract is
  // executable with a BOUNDED burn on a dedicated fixture account (adminB)
  // on the isolated staging deployment: 5 consecutive wrong passwords lock
  // the account (MAX_ATTEMPTS=5, LOCKOUT_DURATION_MS=15min — verifyLogin),
  // and the 6th attempt is rejected EVEN WITH the correct password. The
  // harness reseed clears lockedUntil/failedLoginAttempts so reruns never
  // inherit a live lockout, and adminB is not used again after Suite I in
  // the sequential run — the burn cannot poison other suites.
  test("I12: login lockout — 5 wrong passwords lock the account; the correct password is rejected while locked", async ({ atrium }) => {
    const { fx, client, api } = atrium;
    const target = fx.staff.adminB.email;
    // Sanity: the account signs in cleanly BEFORE the burn (the harness
    // reseed just cleared any prior lockout state).
    const clean: any = await client.action(convexApi.myFunctions.verifyLogin, {
      email: target, passwordHash: "", rawPassword: api.password,
    });
    expect(clean?.success).toBe(true);

    // The bounded burn: exactly MAX_ATTEMPTS wrong passwords.
    for (let i = 0; i < 5; i++) {
      const wrong: any = await client.action(convexApi.myFunctions.verifyLogin, {
        email: target, passwordHash: "", rawPassword: `definitely-wrong-${i}`,
      });
      expect(wrong?.success).toBe(false);
    }
    // Attempt 6: the CORRECT password — still rejected, lockout active.
    const locked: any = await client.action(convexApi.myFunctions.verifyLogin, {
      email: target, passwordHash: "", rawPassword: api.password,
    });
    expect(locked?.success).toBe(false);
    test.info().annotations.push({
      type: "assertion",
      description: `lockout active after 5 wrong passwords: ${JSON.stringify(String(locked?.message || "")).slice(0, 120)}`,
    });
    expect(String(locked?.message || "")).toMatch(/locked|too many|attempts|try again/i);
    // The WRONG-password burn itself must have failed with auth errors — the
    // FIRST wrong attempts are plain "incorrect" errors, not lockouts.
  });

  // I10 — sharpened gate (2026-12-24 programme review, evidence-first): the
  // server-side upload pipeline is Convex storage's own single-use POST
  // ticket (generateUploadUrl → ctx.storage.generateUploadUrl(), bare —
  // code evidence) gated ONLY on caller identity (staff: requireFirmUser;
  // portal: requirePortalCaller). There is NO server-side MIME/size
  // rejection anywhere in the product: the 10MB cap is a CLIENT-side UX
  // guard (src/utils/convexUpload.ts surfaceUploadError maxMb=10). Making
  // the server reject dangerous MIME types / oversized files would be NEW
  // enforcement policy — an owner security decision, explicitly gated:
  test.fixme("I10: upload endpoints reject dangerous MIME types and oversized files", async () => {
    throw new Error("OWNER-DECISION-GATED: server-side MIME/size enforcement does not exist (uploads are identity-gated Convex storage POSTs; the 10MB cap is client UX only). Adding server-side validation is an owner security decision — gated until decided; never counted as passed.");
  });
});
