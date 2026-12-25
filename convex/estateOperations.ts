/**
 * estateOperations.ts — the PM/FM/CSO Operations Cadence backend
 * (owner brief 2026-12-15, Chunk 2 + gate-log retention; extended
 * 2026-12-16 with the custom-template + dispatch model, owner brief §1).
 * ─────────────────────────────────────────────────────────────────────────
 * Surfaces, all guarded (+ audited where it matters):
 *
 *   1. getEstateOperationsSettings — per-estate operating model read
 *      ('shared' peer PM+FM vs 'merged' one operator), staff-only.
 *   2. saveEstateOperatingModel — upsert with an authenticated audit row
 *      (actor, timestamp, estate scope) on every change.
 *   3. setOperationalRole — self-service ONLY: a staff member sets their
 *      own default lens ('pm' | 'fm' | clear → All) for the workspace.
 *   4. purgeExpiredGateLogsInternal — the daily retention cron: per estate,
 *      delete CONCLUDED visitor-pass records older than the estate's
 *      retention window (sentry_estate_settings.logRetentionDays, default
 *      90, clamped 30–180) and write an audit row per purge batch. The
 *      residents' own residentClearedAt flags NEVER affect this clock —
 *      clearing a personal history view is not a retention event.
 *   5. 2026-12-16 (owner brief §1) — the working-checklist backend:
 *      • getEstateCadenceState — the estate's custom templates + the
 *        CURRENT-period dispatches joined with their real task statuses.
 *      • saveEstateCadenceTemplate / deleteEstateCadenceTemplate — the
 *        estate's own recurring routines, validated + estate-scoped.
 *      • upsertCadenceDispatch (internal helper, called by createTask) —
 *        links a created task to the (cycle, item, PERIOD) it covers, so
 *        the workspace can show "Task active" instead of offering a
 *        duplicate, and a completed task satisfies its period.
 *
 * DESIGN NOTE (read-time satisfaction): a dispatch's task status is joined
 * when the workspace is read, not patched by task-completion hooks. Tasks
 * complete through many paths (TasksView, TaskDetailModal, ALOA, the
 * automation engine); ONE read-side join is correct for all of them, where
 * N write-side hooks would silently miss some. The period clock lives in
 * src/utils/operationsCadence.ts and is passed in per read — no cron, no
 * drift between two clocks.
 *
 * Conventions follow sentryPortal.ts / visitorManagement.ts: strict caller
 * resolution (bearer session only), firm-scope assertion on the estate, and
 * best-effort audit_logs rows on every sensitive action.
 */
import { internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { firmHasVmsEntitlementSoft } from "./visitorManagement";
import { hasEstateCommunityAccess } from "./estateCommunity";

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_LOG_RETENTION_DAYS = 90;
export const MIN_LOG_RETENTION_DAYS = 30;
export const MAX_LOG_RETENTION_DAYS = 180;

const OPERATING_MODELS = ["shared", "merged"] as const;

function clampRetention(days: number | null | undefined): number {
  const d = typeof days === "number" && Number.isFinite(days) ? Math.round(days) : DEFAULT_LOG_RETENTION_DAYS;
  return Math.min(MAX_LOG_RETENTION_DAYS, Math.max(MIN_LOG_RETENTION_DAYS, d));
}

/** Shared helper: load the estate (property) row and assert it belongs to
 *  the caller's firm. Accepts the Convex _id (the estate settings rows are
 *  keyed by it, matching SentryCsoPanel's convention). */
async function assertEstateInFirm(ctx: any, propertyId: string, firmId: string): Promise<any> {
  const property: any = await ctx.db.get(propertyId as any).catch(() => null);
  if (!property) throw new Error("Estate not found — pick one of your properties.");
  if (String(property.firmId) !== String(firmId)) {
    throw new Error("Not authorized: estate belongs to another firm.");
  }
  return property;
}

// ─── 1. Read the per-estate operating model ─────────────────────────────
export const getEstateOperationsSettings = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));
    const row: any = await ctx.db
      .query("estate_operations_settings")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .first();
    const operatingModel = row?.operatingModel === "merged" ? "merged" : "shared";
    // The estate's retention window rides along (the workspace explains it).
    const estate: any = await ctx.db
      .query("sentry_estate_settings")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .first();
    return {
      operatingModel,
      logRetentionDays: clampRetention(estate?.logRetentionDays ?? DEFAULT_LOG_RETENTION_DAYS),
      // 2026-12-16: the estate's checklist ticks. The VIEW decides whether a
      // tick still counts (it compares doneAt with the current period start),
      // so this stays a dumb read — no server-side clock to keep in sync.
      cadenceProgress: Array.isArray(row?.cadenceProgress) ? row.cadenceProgress : [],
      updatedAt: row?.updatedAt ?? null,
    };
  },
});

// ─── 2. Save the operating model (audited) ──────────────────────────────
export const saveEstateOperatingModel = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    operatingModel: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const property = await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));

    const model = String(args.operatingModel || "shared").toLowerCase();
    if (!(OPERATING_MODELS as readonly string[]).includes(model)) {
      throw new Error("Operating model must be 'shared' (peer PM + FM) or 'merged' (one operator).");
    }

    const now = Date.now();
    const existing: any = await ctx.db
      .query("estate_operations_settings")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .first();
    const previousModel = existing?.operatingModel === "merged" ? "merged" : existing ? "shared" : null;

    if (existing) {
      await ctx.db.patch(existing._id, { operatingModel: model, updatedAt: now });
    } else {
      await ctx.db.insert("estate_operations_settings", {
        firmId: args.firmId,
        propertyId: args.propertyId,
        operatingModel: model,
        createdAt: now,
        updatedAt: now,
      });
    }

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "update",
        resource: "estate_operations_settings",
        resourceId: args.propertyId,
        resourceName: String(property.name || property.address || "estate"),
        metadata: { propertyId: args.propertyId, operatingModel: model, previousModel },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { success: true, operatingModel: model };
  },
});

// ─── 3. Self-service default lens ('pm' | 'fm' | clear → All) ───────────
// COMMAND CENTRE PHASE 2 (estate-ops audit §7.4, 2026-12-17): the union
// extends to 'cso' (Security) and 'estate_admin' (Estate Administrator) so
// the four role defaults can land. Self-service ONLY, exactly as before.
const OPERATIONAL_ROLE_LENS_VALUES = ["pm", "fm", "cso", "estate_admin"] as const;
export const setOperationalRole = mutation({
  args: {
    role: v.optional(v.string()), // 'pm' | 'fm' | 'cso' | 'estate_admin' | anything else clears
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
    });
    const role = (OPERATIONAL_ROLE_LENS_VALUES as readonly string[]).includes(args.role ?? "")
      ? (args.role as string)
      : null;
    // Self-service ONLY: the caller writes their own record, nobody else's.
    await ctx.db.patch(user._id, { operationalRole: role ?? undefined });
    return { success: true, operationalRole: role };
  },
});

// ─── 4. Checklist tick (per estate, per cadence item) ───────────────────
// 2026-12-16 (owner direction): the Estate Operations checklists are a
// working checklist. One entry per (cycle, item) — ticking again overwrites
// the same key, un-ticking removes it, so the array stays bounded by the
// checklist's size. No audit row: a checklist tick is not a sensitive action
// (the operating-model change above is). No cron either: the reader compares
// doneAt against the current period start, so an old tick simply stops
// counting when the next period begins.
export const setCadenceItemDone = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    cycle: v.string(),
    itemKey: v.string(),
    done: v.boolean(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));

    const CYCLES = ["weekly", "monthly", "quarterly", "annual"] as const;
    const cycle = (CYCLES as readonly string[]).includes(args.cycle) ? args.cycle : null;
    if (!cycle) throw new Error("Unknown checklist cycle.");
    if (!args.itemKey || args.itemKey.length > 200) {
      throw new Error("Unknown checklist item.");
    }

    const key = `${cycle}::${args.itemKey}`;
    const now = Date.now();
    const existing: any = await ctx.db
      .query("estate_operations_settings")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .first();

    const progress: any[] = Array.isArray(existing?.cadenceProgress) ? existing.cadenceProgress : [];
    const next = progress.filter((p: any) => p?.key !== key);
    if (args.done) {
      next.push({ key, cycle, itemKey: args.itemKey, doneAt: now, doneBy: String(user._id) });
    }

    if (existing) {
      await ctx.db.patch(existing._id, { cadenceProgress: next, updatedAt: now });
    } else {
      await ctx.db.insert("estate_operations_settings", {
        firmId: args.firmId,
        propertyId: args.propertyId,
        operatingModel: "shared",
        cadenceProgress: next,
        createdAt: now,
        updatedAt: now,
      });
    }

    return { success: true, key, done: args.done };
  },
});

// ─── 5. Custom cadence templates (2026-12-16, owner brief §1.1) ─────────
// The estate's OWN recurring routines, running alongside the built-in
// PM/FM/CSO checks. Estate-scoped (per-estate licensing), validated, and
// only editable by resolved staff callers.

const CADENCE_CYCLES = ["weekly", "monthly", "quarterly", "annual"] as const;
const CADENCE_DOMAINS = ["pm", "fm", "cso", "shared"] as const;
const MAX_TEMPLATE_TITLE = 140;
const MAX_TEMPLATE_DETAIL = 600;

export const OPERATIONAL_ROLES = ["pm", "fm", "cso", "gatehouse", "maintenance"] as const;

/** Shared validation for a template payload — throws in plain words. */
function validateTemplateInput(title: string, detail: string | undefined, domain: string, cycle: string) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) throw new Error("Give the template a name — what has to happen?");
  if (cleanTitle.length > MAX_TEMPLATE_TITLE) {
    throw new Error(`Keep the template name under ${MAX_TEMPLATE_TITLE} characters.`);
  }
  const cleanDetail = String(detail || "").trim();
  if (cleanDetail.length > MAX_TEMPLATE_DETAIL) {
    throw new Error(`Keep the description under ${MAX_TEMPLATE_DETAIL} characters.`);
  }
  if (!(CADENCE_DOMAINS as readonly string[]).includes(domain)) {
    throw new Error("Pick who owns it: PM, FM, CSO or Shared.");
  }
  if (!(CADENCE_CYCLES as readonly string[]).includes(cycle)) {
    throw new Error("Pick a cycle: weekly, monthly, quarterly or annual.");
  }
  return { cleanTitle, cleanDetail: cleanDetail || undefined, domain, cycle };
}

export const saveEstateCadenceTemplate = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    templateId: v.optional(v.string()), // present = edit, absent = create
    title: v.string(),
    detail: v.optional(v.string()),
    domain: v.string(),
    cycle: v.string(),
    active: v.optional(v.boolean()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));

    const { cleanTitle, cleanDetail, domain, cycle } = validateTemplateInput(
      args.title, args.detail, String(args.domain || ""), String(args.cycle || ""),
    );
    const now = Date.now();

    if (args.templateId) {
      const existing: any = await ctx.db.get(args.templateId as any).catch(() => null);
      if (!existing) throw new Error("That template no longer exists.");
      if (String(existing.firmId) !== String(args.firmId) || String(existing.propertyId) !== String(args.propertyId)) {
        throw new Error("Not authorized: this template belongs to another estate.");
      }
      await ctx.db.patch(existing._id, {
        title: cleanTitle,
        detail: cleanDetail,
        domain,
        cycle,
        active: args.active === false ? false : true,
        updatedAt: now,
      });
      return { success: true, templateId: String(existing._id) };
    }

    const id = await ctx.db.insert("estate_cadence_templates", {
      firmId: args.firmId,
      propertyId: args.propertyId,
      title: cleanTitle,
      detail: cleanDetail,
      domain,
      cycle,
      active: args.active === false ? false : true,
      createdBy: String(user._id),
      createdByName: String(user.name || user.email || ""),
      createdAt: now,
      updatedAt: now,
    });
    return { success: true, templateId: String(id) };
  },
});

export const deleteEstateCadenceTemplate = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    templateId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));
    const existing: any = await ctx.db.get(args.templateId as any).catch(() => null);
    if (!existing) return { success: true, deleted: false };
    if (String(existing.firmId) !== String(args.firmId) || String(existing.propertyId) !== String(args.propertyId)) {
      throw new Error("Not authorized: this template belongs to another estate.");
    }
    await ctx.db.delete(existing._id);
    return { success: true, deleted: true };
  },
});

// ─── 6. Dispatches + the cadence read (2026-12-16, owner brief §1.4) ────

/** Upsert the dispatch row linking a created task to the (cycle, item,
 *  PERIOD) it covers. Called by createTask inside the same transaction —
 *  task + dispatch are born together, offline queueing included. Exported
 *  for myFunctions.createTask; not a public API surface. */
export async function upsertCadenceDispatch(
  ctx: any,
  opts: {
    firmId: string;
    propertyId: string;
    cycle: string;
    itemKey: string;
    periodStart: number;
    source?: string;
    templateId?: string;
    taskId: string;
    createdBy?: string;
  },
): Promise<void> {
  if (!(CADENCE_CYCLES as readonly string[]).includes(opts.cycle)) return;
  if (!opts.itemKey || !opts.taskId) return;
  const existing: any = await ctx.db
    .query("estate_cadence_dispatches")
    .withIndex("by_occurrence", (q: any) =>
      q.eq("propertyId", opts.propertyId)
        .eq("cycle", opts.cycle)
        .eq("itemKey", opts.itemKey)
        .eq("periodStart", opts.periodStart))
    .first();
  if (existing) {
    // Re-creating for the same period (e.g. the earlier task was deleted)
    // relinks the dispatch instead of stacking rows.
    await ctx.db.patch(existing._id, {
      taskId: opts.taskId,
      source: opts.source ?? existing.source ?? "builtin",
      templateId: opts.templateId ?? existing.templateId,
    });
    return;
  }
  await ctx.db.insert("estate_cadence_dispatches", {
    firmId: opts.firmId,
    propertyId: opts.propertyId,
    cycle: opts.cycle,
    itemKey: opts.itemKey,
    periodStart: opts.periodStart,
    source: opts.source ?? "builtin",
    templateId: opts.templateId,
    taskId: opts.taskId,
    createdBy: opts.createdBy,
    createdAt: Date.now(),
  });
}

/**
 * The workspace read: the estate's custom templates + every dispatch in the
 * CURRENT periods, each joined with its real task's status. `periodStarts`
 * comes from the client's period clock (src/utils/operationsCadence.ts) —
 * the same clock that decides tick validity, so there is exactly one clock.
 *
 * COMMAND CENTRE PHASE 2 (2026-12-17): the read body now lives in the
 * shared `readEstateCadenceIngredients` helper below so the Operational
 * Overview aggregation reads the EXACT same ingredients — no second
 * interpretation of the cadence state anywhere.
 */
export const getEstateCadenceState = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    periodStarts: v.object({
      weekly: v.number(),
      monthly: v.number(),
      quarterly: v.number(),
      annual: v.number(),
    }),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));
    return await readEstateCadenceIngredients(ctx, args.propertyId, new Set<number>(Object.values(args.periodStarts)));
  },
});

/**
 * COMMAND CENTRE PHASE 2 helper: the ONE cadence-ingredients read (ticks
 * live on the settings row, dispatched are period-filtered and joined with
 * their real task status at read time, templates are the estate's active
 * routines). Extracted verbatim from getEstateCadenceState — behavior
 * identical — so the overview aggregation consumes the same shape the
 * workspace consumes. The period clock stays CLIENT-side: `starts` is the
 * set of current periodStart values passed in by the caller's clock.
 */
async function readEstateCadenceIngredients(
  ctx: any,
  propertyId: string,
  starts: Set<number>,
): Promise<{ dispatches: any[]; templates: any[]; ticks: any[] }> {
  const all: any[] = await ctx.db
    .query("estate_cadence_dispatches")
    .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
    .collect();

  const dispatches = [];
  for (const d of all) {
    if (!starts.has(d.periodStart)) continue;
    let taskStatus: string | null = null;
    let taskTitle: string | null = null;
    if (d.taskId) {
      const task: any = await ctx.db.get(d.taskId as any).catch(() => null);
      if (task) {
        taskStatus = String(task.status || "todo");
        taskTitle = String(task.title || "");
      }
      // task deleted → taskStatus stays null: the row reads as due again
      // and the next Create task relinks this same dispatch.
    }
    dispatches.push({
      key: `${d.cycle}::${d.itemKey}`,
      cycle: d.cycle,
      itemKey: d.itemKey,
      periodStart: d.periodStart,
      source: d.source ?? "builtin",
      templateId: d.templateId ?? null,
      taskId: d.taskId ?? null,
      taskStatus,
      taskTitle,
    });
  }

  const templates: any[] = await ctx.db
    .query("estate_cadence_templates")
    .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
    .collect();
  const templateRows = templates
    .filter((t) => t.active !== false)
    .map((t) => ({
      id: String(t._id),
      title: t.title,
      detail: t.detail ?? "",
      domain: t.domain,
      cycle: t.cycle,
      createdAt: t.createdAt ?? 0,
    }))
    .sort((a, b) => a.createdAt - b.createdAt);

  const settingsRow: any = await ctx.db
    .query("estate_operations_settings")
    .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
    .first();
  const ticks: any[] = Array.isArray(settingsRow?.cadenceProgress) ? settingsRow.cadenceProgress : [];

  return { dispatches, templates: templateRows, ticks };
}

// ─── 6b. Operational Overview aggregation (Command Centre Phase 2) ─────
// The estate-ops Phase 1 audit's ONE genuinely new backend surface: the
// five-bucket Operational Overview landing. Direct table reads only —
// the VMS report MUTATIONS (getSentryOnSite & co.) write audit + rate
// limit rows on every call and must never be polled from an overview
// (audit §8.3); this query counts the same tables the reports compute
// from, with index seeks. The period clock stays client-side (single
// clock, audit §8.7): `periodStarts` and `today` are the client's local
// values, exactly like the cadence workspace passes them.
//
// Estate identity comes from the CLIENT's address-keyed dedup (the same
// `distinctEstates` the workspace picker uses) — the firm's property rows
// can hold several rows per estate, so the client passes one representative
// id per estate. Every id is re-asserted against the caller's firm here
// (assertEstateInFirm) — client-supplied ids are never trusted for auth.
export const getEstateOpsOverview = query({
  args: {
    firmId: v.string(),
    // One representative property id per estate, from the client's
    // address-keyed dedup. Empty = firm totals only (no per-estate rows).
    propertyIds: v.array(v.string()),
    periodStarts: v.object({
      weekly: v.number(),
      monthly: v.number(),
      quarterly: v.number(),
      annual: v.number(),
    }),
    // Client's local YYYY-MM-DD — decides "today" for bookings/visitors.
    today: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const firmId = String(user.firmId ?? args.firmId);

    // Soft entitlement flags (the SAME gates the source modules enforce —
    // soft-checked here so an unentitled firm gets honest zeros, not an
    // error, from its own landing page).
    const vmsEntitled = await firmHasVmsEntitlementSoft(ctx, firmId);
    const estateCommunityEntitled = await hasEstateCommunityAccess(ctx, firmId);

    const starts = new Set<number>(Object.values(args.periodStarts));
    const now = Date.now();
    const STALE_MS = 24 * 60 * 60 * 1000; // matches portals' isStale (>24h untouched)

    // Firm-level reads, once.
    const activeNotices: any[] = await ctx.db
      .query("portal_notices")
      .withIndex("by_firm_status", (q: any) => q.eq("firmId", firmId).eq("status", "active"))
      .take(200);
    const unexpiredNotices = activeNotices.filter((n) => !n.expiresAt || n.expiresAt > now);

    const conversations: any[] = await ctx.db
      .query("portal_conversations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const unreadConversations = conversations.filter((c) => (c.unreadByAdmin || 0) > 0);

    let pendingBookings = 0;
    let todaysBookings = 0;
    let upcomingBookings = 0;
    if (estateCommunityEntitled) {
      const pending: any[] = await ctx.db
        .query("estate_amenity_bookings")
        .withIndex("by_firm_status", (q: any) => q.eq("firmId", firmId).eq("status", "pending"))
        .collect();
      pendingBookings = pending.length;

      // Today + the next 7 days, via the new by_firm_date compound (the old
      // by_date index is firm-less — a firm-scoped "today" seek was
      // impossible without a filter scan; audit §8.2).
      const bookingsWindow: any[] = await ctx.db
        .query("estate_amenity_bookings")
        .withIndex("by_firm_date", (q: any) =>
          q.eq("firmId", firmId).gte("bookingDate", args.today))
        .collect();
      const sevenDaysOut = addDaysIso(args.today, 7);
      const inWindow = bookingsWindow.filter((b) => b.bookingDate <= sevenDaysOut);
      todaysBookings = inWindow.filter((b) => b.bookingDate === args.today && b.status === "approved").length;
      upcomingBookings = inWindow.filter((b) => b.bookingDate > args.today && b.status === "approved").length;
    }

    // Per-estate slices.
    const estateRows: any[] = [];
    const firmTickets = { open: 0, in_progress: 0, resolved: 0, closed: 0, cancelled: 0, stale: 0 };
    let firmUrgentNotices = 0;
    let firmUnreadThreads = 0;
    let firmVisitorsOnSite = 0;
    let firmExpectedVisitorsToday = 0;

    const seen = new Set<string>();
    for (const propertyId of args.propertyIds) {
      if (seen.has(propertyId)) continue; // client dedup guard — count once
      seen.add(propertyId);
      const property = await assertEstateInFirm(ctx, propertyId, firmId);

      // Tickets: one by_property read, counted in memory (same read the
      // per-property triage view performs; exact, no take-cap).
      const tickets: any[] = await ctx.db
        .query("maintenance_tickets")
        .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
        .collect();
      const counts = { open: 0, in_progress: 0, resolved: 0, closed: 0, cancelled: 0, stale: 0 };
      for (const t of tickets) {
        if (t.status === "open") counts.open++;
        else if (t.status === "in_progress") counts.in_progress++;
        else if (t.status === "resolved") counts.resolved++;
        else if (t.status === "closed") counts.closed++;
        else if (t.status === "cancelled") counts.cancelled++;
        if ((t.status === "open" || t.status === "in_progress") && now - (t.updatedAt ?? now) > STALE_MS) {
          counts.stale++;
        }
      }
      for (const k of Object.keys(firmTickets) as (keyof typeof firmTickets)[]) {
        firmTickets[k] += counts[k];
      }

      // Cadence ingredients (ticks + period dispatches w/ task join +
      // active templates) — the EXACT same read as the workspace.
      const cadence = await readEstateCadenceIngredients(ctx, propertyId, starts);

      // Visitors (VMS-entitled firms only): direct token reads —
      // checked-in-not-out = on-site; dated today, not yet in = expected.
      let visitorsOnSite = 0;
      let expectedVisitorsToday = 0;
      if (vmsEntitled) {
        const tokens: any[] = await ctx.db
          .query("visitor_tokens")
          .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
          .collect();
        for (const t of tokens) {
          if (t.checkedInAt && !t.checkedOutAt) visitorsOnSite++;
          if (t.visitDate === args.today && !t.checkedInAt && t.status === "active") expectedVisitorsToday++;
        }
      }

      const urgentNotices = unexpiredNotices.filter(
        (n) => n.priority === "urgent" && (!n.propertyId || String(n.propertyId) === propertyId),
      ).length;
      const unreadThreads = unreadConversations.filter(
        (c) => String(c.propertyId || "") === propertyId,
      ).length;
      firmUrgentNotices += urgentNotices;
      firmUnreadThreads += unreadThreads;
      firmVisitorsOnSite += visitorsOnSite;
      firmExpectedVisitorsToday += expectedVisitorsToday;

      estateRows.push({
        propertyId,
        label: String(property.name || property.address || "Estate"),
        tickets: counts,
        cadence,
        visitorsOnSite,
        expectedVisitorsToday,
        urgentNotices,
        unreadThreads,
      });
    }

    return {
      vmsEntitled,
      estateCommunityEntitled,
      firm: {
        tickets: firmTickets,
        pendingBookings,
        todaysBookings,
        upcomingBookings,
        urgentNotices: firmUrgentNotices,
        unreadThreads: firmUnreadThreads,
        visitorsOnSite: firmVisitorsOnSite,
        expectedVisitorsToday: firmExpectedVisitorsToday,
      },
      estates: estateRows,
    };
  },
});

/** Client-local YYYY-MM-DD + N days (no server clock — pure string math). */
function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map((x) => parseInt(x, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

// ─── 7. The estate's operational role-holders (2026-12-16, §2) ──────────
// Staff-facing: the PM / FM / CSO / gatehouse / maintenance contacts for one
// estate, projected to the coordination fields only. The Residents' Portal
// reads the same rows through portals.getResidentEstateDirectory (which
// additionally requires the resident to LIVE on the estate and only returns
// rows the firm flagged showInResidentDirectory).
export const getEstateOperationalContacts = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));

    const rows: any[] = await ctx.db
      .query("contacts")
      .withIndex("by_operational_estate", (q: any) =>
        q.eq("firmId", String(user.firmId ?? args.firmId)).eq("operationalEstateId", args.propertyId))
      .collect();

    return rows
      .filter((c) => !!c.operationalRole && !c.isArchived && !c.mergedIntoId)
      .map((c) => ({
        id: String(c._id),
        name: String(c.name || ""),
        role: String(c.operationalRole),
        phone: c.phone ? String(c.phone) : null,
        whatsapp: c.whatsappNumber ? String(c.whatsappNumber) : null,
        email: c.email ? String(c.email) : null,
        dutyHours: c.dutyHours ? String(c.dutyHours) : null,
        showInResidentDirectory: c.showInResidentDirectory === true,
      }))
      .sort((a, b) => a.role.localeCompare(b.role));
  },
});

// ─── 8. Daily retention purge (cron) ────────────────────────────────────
// Per estate: delete CONCLUDED visitor-pass records (any status other than
// 'active') whose visit concluded (checkedOutAt ?? expiresAt ?? createdAt)
// is older than the estate's retention window. An audit row records every
// non-empty batch. Residents' residentClearedAt flags are ignored here —
// that is a VIEW preference, not a retention clock.
export const purgeExpiredGateLogsInternal = internalMutation({
  args: {},
  handler: async (ctx: any) => {
    const estates: any[] = await ctx.db.query("sentry_estate_settings").collect();
    const now = Date.now();
    let totalPurged = 0;
    let estatesTouched = 0;

    for (const estate of estates) {
      const retentionDays = clampRetention(estate.logRetentionDays);
      const cutoff = now - retentionDays * DAY_MS;

      const tokens: any[] = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property", (q: any) => q.eq("propertyId", String(estate.propertyId)))
        .collect();

      const due = tokens.filter((t: any) => {
        if (t.status === "active") return false; // never purge a live pass
        const concludedAt = t.checkedOutAt ?? t.expiresAt ?? t.createdAt;
        return typeof concludedAt === "number" && concludedAt < cutoff;
      });

      if (due.length === 0) continue;
      for (const t of due) {
        await ctx.db.delete(t._id);
      }
      totalPurged += due.length;
      estatesTouched++;

      try {
        await ctx.db.insert("audit_logs", {
          firmId: estate.firmId,
          actorId: null as any,
          actorName: "system (retention cron)",
          actorRole: "system",
          action: "purge",
          resource: "visitor_tokens",
          resourceId: String(estate.propertyId),
          metadata: {
            propertyId: String(estate.propertyId),
            retentionDays,
            purged: due.length,
            cutoff,
          },
          timestamp: now,
        });
      } catch { /* best-effort audit */ }
    }

    return { estates: estates.length, estatesTouched, purged: totalPurged };
  },
});
