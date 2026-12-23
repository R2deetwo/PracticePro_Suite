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

  test.fixme("I10: upload endpoints reject dangerous MIME types and oversized files", async () => {
    // Convex storage accepts the POST; MIME/size enforcement lives at the
    // product's consumption/validation layer — needs the attachment
    // processor contract confirmed before an executable assertion is written.
    throw new Error("PENDING: attachment-processor MIME/size contract (uploadBlobToConvex path).");
  });

  test.fixme("I12: rate limits for login, reset and visitor-code generation", async () => {
    // Rate limits exist (login lockout 5/15min; visitor codes 5/h + 20/d;
    // verify 30/min) but automated hammering is deferred to the dedicated
    // staging run with an explicit throttle budget to avoid burning the
    // shared staging lockout windows for other work.
    throw new Error("PENDING: staging-only rate-limit burn budget (brief §4.I12).");
  });
});
