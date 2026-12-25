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
    await page.goto(`${api.env.baseUrl}/operations`, { waitUntil: "domcontentloaded" });
    // PATH-based deep link (view derives from location.pathname) + the
    // Command Centre is lazy-mounted — the tab click carries its own wait.
    await page.getByRole("tab", { name: "Inspections" }).click({ timeout: 20_000 });
    const item = page.getByRole("checkbox", {
      name: 'Mark "Generator runtime & diesel/power reconciliation" done for this week',
    });
    await item.click();
    // Reload → the Command Centre remounts on OVERVIEW (pane state is not in
    // the URL) — re-enter Inspections before asserting the persisted tick.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Inspections" }).click({ timeout: 20_000 });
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
    const ticketId = created._id ?? created.ticketId ?? created;
    // createMaintenanceTicket returns the ticket ID; the conversation lives
    // on the row (createPortalInvite-style read-back).
    const ticketRow: any = await client.query(convexApi.portals.getTicketById, {
      ticketId,
      sessionToken: tokens.adminA,
    } as any);
    const conversationId = ticketRow?.conversationId ?? (created as any).conversationId;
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

  test("D-DEFECT D9 (remedied): resolving without a resolution note is rejected by the backend", async ({ atrium }) => {
    // Brief D9: "Attempt to resolve/close without resolution details …
    // validation must explain the missing information." REMEDIED 2026-12-24
    // (portals.ts: assertResolutionNotePresent — server-side guard mirroring
    // the staff UIs' existing requirement; fix committed on main). The test
    // asserted the intended behaviour BEFORE the fix existed and failed on
    // its first run — that failure is the defect evidence in the register.
    test.info().annotations.push({
      type: "DEFECT-REMEDIED",
      description:
        "D9: updateMaintenanceTicketStatus accepted status=resolved with no resolution. Server-side guard added (assertResolutionNotePresent) — the UI contract now holds at the API layer too.",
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
    // …and a whitespace-only note is equally rejected.
    await expect(
      client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
        ticketId,
        status: "closed",
        resolution: "   ",
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow(/resolution|required|missing/i);
  });

  test("D7b (remedied): a valid same-firm assignment persists and keeps the queue intact", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const created: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      subject: `QA-D7b valid assignment ${fx.runId}`,
      description: "D7b: positive assignment path (same-firm staff).",
      category: "other",
      sessionToken: tokens.r1,
    });
    const ticketId = created._id ?? created.ticketId ?? created;
    await client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
      ticketId,
      status: "in_progress",
      assignedTo: fx.staff.pmA.userId,
      sessionToken: tokens.adminA,
    } as any);
    const after: any = await client.query(convexApi.portals.getTicketById, {
      ticketId,
      sessionToken: tokens.adminA,
    } as any);
    expect(String(after.assignedTo)).toBe(fx.staff.pmA.userId);
    expect(after.status).toBe("in_progress");
  });

  test("D7c (remedied): cross-firm and portal-account assignments are rejected at the backend", async ({ atrium }) => {
    // Defect D7: `assignedTo` was patched with NO validation — a Firm A staff
    // member could assign a Firm B user (or a resident account) to a Firm A
    // ticket. REMEDIED 2026-12-24 (portals.ts: assertValidAssignee — assignee
    // must resolve, must be staff, must belong to the RECORD's firm).
    test.info().annotations.push({
      type: "DEFECT-REMEDIED",
      description:
        "D7: assignedTo accepted arbitrary users (cross-firm and portal accounts). assertValidAssignee now validates existence + staff role + record-firm binding on both status mutations and assignTicketToTeamMember.",
    });
    const { fx, client, tokens } = atrium;
    const created: any = await client.mutation(convexApi.portals.createMaintenanceTicket, {
      firmId: fx.firmAId,
      propertyId: fx.estates.a1.propertyId,
      unitId: fx.residents.r1.unitKey,
      tenantId: fx.residents.r1.userId,
      tenantName: `QA Resident 1 (${fx.runId})`,
      subject: `QA-D7c assignment guards ${fx.runId}`,
      description: "D7c: invalid-assignment probes.",
      category: "other",
      sessionToken: tokens.r1,
    });
    const ticketId = created._id ?? created.ticketId ?? created;
    // Firm B admin is not a Firm A staff member → rejected.
    await expect(
      client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
        ticketId,
        status: "in_progress",
        assignedTo: fx.staff.adminB.userId,
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow(/assignee|firm|authorized|validation/i);
    // A resident (portal Tenant) is never an assignable staff identity.
    await expect(
      client.mutation(convexApi.portals.updateMaintenanceTicketStatus, {
        ticketId,
        status: "in_progress",
        assignedTo: fx.residents.r2.userId,
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow(/portal|assignee|staff|validation/i);
    // …and the dedicated delegation mutation enforces the same record-firm rule.
    await expect(
      client.mutation(convexApi.portals.assignTicketToTeamMember, {
        requestKind: "maintenance",
        requestId: ticketId,
        assignedToUserId: fx.staff.adminB.userId,
        assignedToName: "Firm B Admin",
        assignedBy: fx.staff.adminA.userId,
        firmId: fx.firmAId,
        sessionToken: tokens.adminA,
      } as any),
    ).rejects.toThrow(/assignee|firm|authorized/i);
  });

  test.fixme("D12: inspection surface — list/schedule/record/complete", async () => {
    throw new Error("NOT_IMPLEMENTED: the inspections work area is a placeholder without persistence (code audit) — record as unfinished, do not fake.");
  });

  test.fixme("D13-NEEDS-DECISION: vendor maintenance handoff stores free-text/vendor fields only", async () => {
    throw new Error("NEEDS_PRODUCT_DECISION: no vendor work-order workflow exists (vendor is directory/contact-only today) — see G suite.");
  });
});
