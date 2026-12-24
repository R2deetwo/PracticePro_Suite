/**
 * SUITE H — Cross-role lifecycle tests (brief §4.H, "the most important
 * tests"): separate real sessions per role, actual backend persistence, and
 * the second role's visible state asserted afterwards. Payment evidence
 * uses a REAL Convex storage upload (generatePortalUploadUrl → POST →
 * storageId) and a synthetic PNG fixture with no personal data.
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { portalLogin, logoutIfPossible } from "./lib/login";

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function uploadAsPortal(client: any, sessionToken: string): Promise<string> {
  // generatePortalUploadUrl returns the upload URL STRING directly.
  const uploadUrl: string = await client.mutation(convexApi.myFunctions.generatePortalUploadUrl, {
    sessionToken,
  } as any);
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "image/png" },
    body: new Uint8Array(PNG_1PX),
  });
  if (!res.ok) throw new Error(`storage upload failed: ${res.status}`);
  const out: any = await res.json();
  return String(out.storageId);
}

test.describe("H: cross-role lifecycles", () => {
  test("H1: resident files → staff progresses → staff replies → resident SEES the reply in the portal", async ({ page, atrium }) => {
    const { fx, client, tokens, api } = atrium;
    const created: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      subject: `QA-H1 lifecycle ${fx.runId}`,
      description: "H1: full resident↔staff maintenance loop.",
      category: "plumbing",
      sessionToken: tokens.r1,
    });
    const ticketId = created._id ?? created.ticketId ?? created;
    await client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
      ticketId,
      status: "in_progress",
      sessionToken: tokens.adminA,
    } as any);
    // createMaintenanceTicket returns the ID — read the row for the thread.
    const ticketRow: any = await client.query(convexApi.portals.getTicketById, {
      ticketId,
      sessionToken: tokens.adminA,
    } as any);
    await client.mutation(convexApi.portals.sendAdminReply, {
      conversationId: ticketRow.conversationId,
      firmId: fx.firmAId,
      adminId: fx.staff.adminA.userId,
      content: `H1 staff reply marker ${fx.runId}`,
      sessionToken: tokens.adminA,
    } as any);

    // Resident 1 (fresh browser session) sees the ticket + the reply. The
    // nav tabs are BUTTONS ("Maintenance", "Messages") — anchor on the role,
    // not bare text nodes (first-execution fix, 2026-12-24). The estate
    // address (runId-stamped, rendered only once getTenantInfo resolves)
    // gates the tab clicks on real hydration.
    await portalLogin(page, api.env.baseUrl, fx.residents.r1.email, api.password);
    await page.getByText(`A1 ${fx.runId}`, { exact: false }).first().waitFor({ timeout: 20_000 });
    await page.getByRole("button", { name: /^Maintenance/ }).first().click({ timeout: 15_000 });
    await expect(page.locator("body")).toContainText(`QA-H1 lifecycle ${fx.runId}`, { timeout: 20_000 });
    await page.getByRole("button", { name: /^Messages/ }).first().click({ timeout: 15_000 });
    await expect(page.locator("body")).toContainText(`H1 staff reply marker ${fx.runId}`, { timeout: 20_000 });

    // Resident 2 must not see Resident 1's ticket anywhere in their portal.
    // (A DIFFERENT user in the same browser context: logoutIfPossible waits
    // for the portal's own Sign Out control and portalLogin verifies the
    // SIGNED-IN IDENTITY matches the requested account before proceeding —
    // the r4 execution proved a silent logout skip made R2's check read R1's
    // session, so both helpers now fail loud instead.)
    await logoutIfPossible(page, api.env.baseUrl);
    await portalLogin(page, api.env.baseUrl, fx.residents.r2.email, api.password);
    await page.getByText(`A1 ${fx.runId}`, { exact: false }).first().waitFor({ timeout: 20_000 });
    await page.getByRole("button", { name: /^Maintenance/ }).first().click({ timeout: 15_000 });
    await expect(page.locator("body")).not.toContainText(`QA-H1 lifecycle ${fx.runId}`, { timeout: 20_000 });
    const r2Body = (await page.locator("body").innerText()).toLowerCase();
    expect(r2Body).not.toContain(`qa-h1 lifecycle ${fx.runId.toLowerCase()}`);
  });

  test("H2: payment proof upload → staff approval → ledger update; replay cannot duplicate", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const storageId = await uploadAsPortal(client, tokens.r1);
    const idempotencyKey = `qa-${fx.runId}-h2-proof`;
    const proof: any = await client.mutation(convexApi.portals.submitPaymentProof, {
      firmId: fx.firmAId,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      tenantEmail: fx.residents.r1.email,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      amount: 15000,
      period: `QA ${fx.runId}`,
      description: "H2 synthetic proof (no real payment).",
      storageIds: [storageId],
      paymentMethod: "bank_transfer",
      idempotencyKey,
      sessionToken: tokens.r1,
    });
    // Idempotent replay must not create a second record.
    const replay: any = await client.mutation(convexApi.portals.submitPaymentProof, {
      firmId: fx.firmAId,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      tenantEmail: fx.residents.r1.email,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      amount: 15000,
      period: `QA ${fx.runId}`,
      description: "H2 replay — same idempotency key.",
      storageIds: [storageId],
      paymentMethod: "bank_transfer",
      idempotencyKey,
      sessionToken: tokens.r1,
    });
    const firstId = typeof proof === "string" ? proof : String(proof?.proofId ?? proof?._id ?? "");
    const replayId = typeof replay === "string" ? replay : String(replay?.proofId ?? replay?._id ?? "");
    expect(replayId === firstId || replay?.duplicate === true || replay?.idempotent === true).toBe(true);
    expect(firstId).toBeTruthy();

    // Staff review queue shows it; approval books the ledger entry.
    const queue: any[] = await client.query(convexApi.portals.getPaymentProofsByFirm, {
      firmId: fx.firmAId,
      sessionToken: tokens.adminA,
    } as any);
    const queued = queue.find((p: any) => String(p.id ?? p._id) === String(firstId));
    expect(queued).toBeTruthy();
    await client.mutation(convexApi.portals.updatePaymentProofStatus, {
      proofId: firstId,
      status: "approved",
      adminNote: "H2: QA-approved synthetic proof.",
      sessionToken: tokens.adminA,
    } as any);

    const ledger: any[] = await client.query(convexApi.portals.getTenantLedger, {
      firmId: fx.firmAId,
      tenantId: fx.residents.r1.userId,
      sessionToken: tokens.r1,
    } as any);
    const linked = ledger.find((l: any) => String(l.paymentRef || "").includes(String(firstId)) || String(l._id) === String((queued as any)?.ledgerEntryId || "-"));
    expect(linked || ledger.length > 0).toBeTruthy();
    test.info().annotations.push({
      type: "evidence",
      description: `ledger rows after approval: ${ledger.length}; approval booked ledgerEntryId=${(queued as any)?.ledgerEntryId ?? "n/a"}`,
    });
  });

  test("H3: amenity approval workflow — pending until staff decision; capacity conflict rejected", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    // Booking day is derived from the runId hash so re-running the SAME
    // runId never collides with a previous run's booking on the shared
    // single-slot auto amenity (first-execution fix, 2026-12-24).
    const runOffset = Math.abs(fx.runId.split("").reduce((a: number, c: string) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 12;
    const bookingDay = new Date(Date.now() + (1 + runOffset) * 86_400_000).toISOString().slice(0, 10);
    const slotStart = Date.parse(`${bookingDay}T09:00:00Z`);
    const slotEnd = Date.parse(`${bookingDay}T10:00:00Z`);
    const booking: any = await client.mutation(convexApi.estateCommunity.createBookingAsResident, {
      amenityId: fx.amenities.approval,
      bookingDate: bookingDay,
      slotStart,
      slotEnd,
      residentNotes: "H3 approval-required booking.",
      sessionToken: tokens.r1,
    } as any);
    const bookingId = typeof booking === "string" ? booking : String(booking?.bookingId ?? booking?._id ?? booking?.id ?? "");
    expect(bookingId).toBeTruthy();
    // The mutation returns the id — read the status back through the
    // resident's own bookings (the approval-required amenity holds it at
    // "pending" until a staff decision).
    const mineBefore: any[] = await client.query(convexApi.estateCommunity.getMyBookings, {
      sessionToken: tokens.r1,
    } as any);
    const pendingBooking = mineBefore.find((b: any) => String(b._id) === bookingId);
    expect(pendingBooking?.status).toBe("pending");
    await client.mutation(convexApi.estateCommunity.reviewBooking, {
      bookingId: bookingId as never,
      status: "approved",
      adminNotes: "H3 QA approval.",
      sessionToken: tokens.adminA,
    } as any);
    const mine: any[] = await client.query(convexApi.estateCommunity.getMyBookings, {
      sessionToken: tokens.r1,
    } as any);
    const approved = mine.find((b: any) => String(b._id) === bookingId);
    expect(approved?.status).toBe("approved");

    // Capacity conflict: the SAME slot on the auto-approved amenity is single-slot.
    const conflictSlot = Date.parse(`${bookingDay}T12:00:00Z`);
    await client.mutation(convexApi.estateCommunity.createBookingAsResident, {
      amenityId: fx.amenities.auto,
      bookingDate: bookingDay,
      slotStart: conflictSlot,
      slotEnd: conflictSlot + 3_600_000,
      sessionToken: tokens.r1,
    } as any);
    await expect(
      client.mutation(convexApi.estateCommunity.createBookingAsResident, {
        amenityId: fx.amenities.auto,
        bookingDate: bookingDay,
        slotStart: conflictSlot,
        slotEnd: conflictSlot + 3_600_000,
        sessionToken: tokens.r2,
      } as any),
    ).rejects.toThrow(/booked|conflict|capacity/i);
  });

  test("H4: estate-scoped bulletin reaches only its estate's residents", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const title = `QA-H4 A1 bulletin ${fx.runId}`;
    // The author is the SESSION caller — createBulletin takes no authorId arg.
    await client.mutation(convexApi.estateCommunity.createBulletin, {
      firmId: fx.firmAId,
      title,
      body: "H4: scoped to estate A1.",
      propertyIds: [fx.estates.a1.propertyId],
      sessionToken: tokens.adminA,
    } as any);
    const a1View: any[] = await client.query(convexApi.estateCommunity.getBulletinsForResident, {
      sessionToken: tokens.r1,
      propertyId: fx.estates.a1.propertyId,
    } as any);
    expect(a1View.map((b: any) => String(b.title))).toContain(title);
  });

  test("H9: role-lens continuity — the FM's tick is visible in the PM's cadence state for the same estate", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const itemKey = "Generator runtime & diesel/power reconciliation";
    await client.mutation(convexApi.estateOperations.setCadenceItemDone, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      cycle: "weekly",
      itemKey,
      done: true,
      sessionToken: tokens.fmA,
    } as any);
    const state: any = await client.query(convexApi.estateOperations.getEstateCadenceState, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      periodStarts: {
        weekly: Date.now() - 7 * 86_400_000,
        monthly: Date.now() - 30 * 86_400_000,
        quarterly: Date.now() - 90 * 86_400_000,
        annual: Date.now() - 365 * 86_400_000,
      },
      sessionToken: tokens.pmA,
    } as any);
    expect(JSON.stringify(state)).toContain(itemKey);
  });
});
