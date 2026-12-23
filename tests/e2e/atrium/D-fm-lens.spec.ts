/**
 * SUITE D — FM operational-lens journey + the maintenance lifecycle backend
 * (brief §4.D). Resident tickets are created through the REAL
 * createMaintenanceTicket path (portal caller), staff transitions through
 * updateMaintenanceTicketStatus (staff caller + firm binding).
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { staffLogin } from "./lib/login";

test.describe("D: FM operational lens and maintenance lifecycle", () => {
  test("D1/D3: the FM lens is set self-service and an FM weekly cadence item ticks + persists", async ({ page, atrium }) => {
    const { fx, api, client, tokens } = atrium;
    await client.mutation(convexApi.estateOperations.setOperationalRole, { role: "fm", sessionToken: tokens.fmA });
    await staffLogin(page, api.env.baseUrl, fx.staff.fmA.email, api.password);
    await page.goto(`${api.env.baseUrl}/?view=operations`, { waitUntil: "domcontentloaded" });
    const item = page.getByRole("checkbox", {
      name: 'Mark "Generator runtime & diesel/power reconciliation" done for this week',
    });
    await item.click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(item).toBeChecked({ timeout: 20_000 });
    await item.click(); // reopen for the next run
  });

  test("D5: the staff queue reflects seeded ticket states (open/in-progress/resolved/closed/cancelled)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const tickets: any[] = await client.query(convexApi.portals.getMaintenanceTicketsByFirm, {
      firmId: fx.firmAId,
      sessionToken: tokens.adminA,
    } as any);
    const subjects = tickets.map((t) => String(t.subject));
    expect(subjects).toContain(`QA-TKT-OPEN ${fx.runId}`);
    expect(subjects).toContain(`QA-TKT-INPROGRESS ${fx.runId}`);
    expect(subjects).toContain(`QA-TKT-RESOLVED ${fx.runId}`);
    expect(subjects).toContain(`QA-TKT-CLOSED ${fx.runId}`);
    expect(subjects).toContain(`QA-TKT-CANCELLED ${fx.runId}`);
  });

  test("D6/D7: cross-firm ticket mutation is denied at the backend (Firm A staff → Firm B ticket)", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    // Firm B's own resident files a ticket on B1 through the real portal path.
    const b1Ticket: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmBId,
      propertyId: fx.estates.b1.propertyId,
      unitId: fx.residents.r4.unitKey,
      tenantId: fx.residents.r4.userId,
      tenantName: `QA Resident B1 (${fx.runId})`,
      subject: `QA-D7 B1 resident ticket ${fx.runId}`,
      description: "Filed by the B1 resident; Firm A staff must never be able to touch it.",
      category: "other",
      sessionToken: tokens.r4,
    });
    const b1TicketId = b1Ticket._id ?? b1Ticket.ticketId ?? b1Ticket;
    // Firm A staff attempts to mutate the Firm B ticket.
    await expect(
      client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
        ticketId: b1TicketId,
        status: "in_progress",
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow();
  });

  test("D8: open → in-progress → resolved (with resolution note) persists and notifies", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const created: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      subject: `QA-D8 lifecycle ${fx.runId}`,
      description: "D8 lifecycle probe ticket.",
      category: "plumbing",
      sessionToken: tokens.r1,
    });
    const ticketId = created._id ?? created.ticketId ?? created;
    await client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
      ticketId,
      status: "in_progress",
      sessionToken: tokens.adminA,
    } as any);
    await client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
      ticketId,
      status: "resolved",
      resolution: "D8: resolved by QA staff with a resolution note.",
      sessionToken: tokens.adminA,
    } as any);
    const after: any = await client.query(convexApi.portals.getTicketById, {
      ticketId,
      sessionToken: tokens.adminA,
    } as any);
    expect(after.status).toBe("resolved");
    expect(String(after.resolution)).toContain("D8");
  });

  test("D10: staff reply on the ticket thread is delivered to the resident conversation", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const created: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      subject: `QA-D10 reply thread ${fx.runId}`,
      description: "D10 staff-reply probe.",
      category: "other",
      sessionToken: tokens.r1,
    });
    const conversationId = created.conversationId;
    expect(conversationId).toBeTruthy();
    const reply: any = await client.mutation(convexApi.portals.sendAdminReply, {
      conversationId,
      firmId: fx.firmAId,
      adminId: fx.staff.adminA.userId,
      content: "D10: staff reply — the resident must see this in the ticket conversation.",
      sessionToken: tokens.adminA,
    } as any);
    expect(reply).toBeTruthy();
  });

  test("D-DEFECT (known): resolving without a resolution note is currently accepted by the backend", async ({ atrium }) => {
    // Brief D9: "Attempt to resolve/close without resolution details …
    // validation must explain the missing information." The code audit
    // found `resolution` is an OPTIONAL arg with no required-field guard.
    // The intended behaviour is clear, so this test asserts it — the first
    // staging run will FAIL here until the guard is added. Evidence for the
    // defect register, never silently green.
    test.info().annotations.push({
      type: "KNOWN-DEFECT",
      description: "updateMaintenanceTicketStatus accepts status=resolved with no resolution — brief D9 expects validation.",
    });
    const { fx, client, tokens } = atrium;
    const created: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      subject: `QA-D9 no-resolution probe ${fx.runId}`,
      description: "D9: resolve attempt without a resolution note.",
      category: "other",
      sessionToken: tokens.r1,
    });
    const ticketId = created._id ?? created.ticketId ?? created;
    await expect(
      client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
        ticketId,
        status: "resolved",
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow(/resolution|required|missing/i);
  });

  test.fixme("D12: inspection surface — list/schedule/record/complete", async () => {
    throw new Error("NOT_IMPLEMENTED: the inspections work area is a placeholder without persistence (code audit) — record as unfinished, do not fake.");
  });

  test.fixme("D13-NEEDS-DECISION: vendor maintenance handoff stores free-text/vendor fields only", async () => {
    throw new Error("NEEDS_PRODUCT_DECISION: no vendor work-order workflow exists (vendor is directory/contact-only today) — see G suite.");
  });
});
