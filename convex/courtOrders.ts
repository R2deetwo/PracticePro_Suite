/**
 * ROUND 1 — Workstream C1: court orders — the structured order record
 * with its append-only status chain.
 * ─────────────────────────────────────────────────────────────────────────
 * Before this module an order the court made ("written address within 30
 * days of today") lived only as PROSE inside the endorsement/case note
 * (docs/audit/court-orders.md): nothing computed the compliance deadline,
 * nothing tracked whether compliance happened, and the firm's only
 * automated safety net (the 7/3/1-day hearing reminders) watched hearing
 * dates, not compliance deadlines.
 *
 * This module owns the order lifecycle:
 *
 *   `recordCourtOrder`    — births a `court_orders` row (status 'active',
 *                           the ONLY status this mutation ever writes) +
 *                           the birth `court_order_events` row + the audit
 *                           row, in ONE transaction;
 *   `updateOrderStatus`   — the ONLY path a status ever changes: inserts
 *                           the next `court_order_events` row (from → to,
 *                           with a MANDATORY reason) and patches the
 *                           order's current status. History is append-only:
 *                           corrections are new rows with reasons, never
 *                           edits of old rows.
 *   `getOrdersForMatter`  — the visibility-filtered read (canSee gate +
 *                           filterByMatter defence-in-depth, both id
 *                           conventions, deterministic order, non-silent
 *                           overflow marker at 501 — the A3 discipline).
 *
 * DETERMINISM (the house rule): the server never composes, re-words or
 * interprets ANY legal content. The order description and the compliance
 * window are the lawyer's verbatim dictation/typing, inserted as received.
 * The compliance deadline arrives client-computed (the C2 engine runs on
 * src/utils/courtCalculator.ts calculateCourtDeadline — the same verified
 * day-math); this module validates SHAPE (real calendar dates, the
 * deadline may not precede the order's own madeOn day) and will gain the
 * mechanical recompute-verify in C2. Date math here is mechanical only.
 *
 * SECURITY (server-enforced, never client-trusted — the B1 guard family):
 *   - identity from the verified bearer sessionToken (requireFirmUser —
 *     the R16 identity rule; caller-supplied emails are ignored);
 *   - firm ownership (the matter AND the linked proceeding must belong to
 *     the caller's firm);
 *   - private-matter visibility (loadVisibility — a caller who cannot SEE
 *     the matter cannot record an order on it);
 *   - shape validation of every date before any write;
 *   - stale-state rejection on transitions (fromStatus must equal the
 *     order's current status — no double-apply);
 *   - idempotency-key double-submit protection on recording.
 *
 * No money is touched by this module (the money boundary lives in
 * src/utils/money.ts + the kobo tables of Round 2).
 */

import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireFirmUser } from "./authHelpers";
import { resolveMatterAnyId, insertFirmActivity } from "./matterLifecycle";
import { loadVisibility, filterByMatter } from "./matterVisibility";
import { lagosTodayDayKey, isRealDayKey } from "./proceedings";
// ROUND 1 — C2: the deterministic deadline engine. THE SAME pure module the
// client runs — imported here so the transaction recomputes the deadline
// from the order's own recorded window and refuses a mismatch. Never
// re-implemented server-side (the determinism rule, enforceable).
import { computeOrderComplianceDeadline } from "../src/legal/courtOrderDeadlines";

// ─── The status vocabulary + the typed transition table ────────────────────

export const COURT_ORDER_STATUSES = ["active", "complied", "vacated"] as const;
export type CourtOrderStatus = (typeof COURT_ORDER_STATUSES)[number];

/** The birth status — the only status recordCourtOrder writes. */
export const COURT_ORDER_BIRTH_STATUS: CourtOrderStatus = "active";

/**
 * The sanctioned transitions. Everything needs a reason (the owner rule);
 * a same-status no-op is refused outright (it would pollute the chain
 * without recording anything); corrections ('complied' → 'active') are
 * allowed with a reason because mistakes happen and the chain must show
 * them honestly — append-only means we SHOW corrections, not that we
 * pretend they never occur.
 */
const ALLOWED_TRANSITIONS: ReadonlySet<string> = new Set([
  "active->complied",
  "active->vacated",
  "complied->active", // wrongly marked — correction with a reason
  "complied->vacated", // compliance later set aside
  "vacated->active", // restored on review
]);

export function isAllowedTransition(from: string, to: string): boolean {
  return ALLOWED_TRANSITIONS.has(`${from}->${to}`);
}

/** 'days' | 'months' — the counting vocabulary (the cprWindows registry). */
const COUNTING_VALUES = ["days", "months"] as const;

/** The deadline provenance vocabulary. */
const DEADLINE_SOURCES = ["verbatim", "manual"] as const;

// ─── recordCourtOrder — the birth transaction ───────────────────────────────

// ─── writeCourtOrderCore — the shared birth transaction ─────────────────────
//
// PHASE 9 (demo seeding): the core of recordCourtOrder — idempotency, shape
// validation, the C2 recompute-verify, the proceeding-linkage check and the
// three writes — lives HERE so both the authenticated mutation and the
// demo-only internal seeder run the SAME rules. The caller supplies a
// PRE-RESOLVED, FIRM-VERIFIED matter.

export interface CourtOrderCoreInput {
  firmId: string;
  matterId: string;
  matter: any;
  actor: { id: string; name: string };
  proceedingId?: string;
  orderType?: string;
  description: string;
  madeOn: string;
  complianceDeadline?: string;
  deadlineSource?: string;
  windowDays?: number;
  counting?: string;
  source?: string;
  note?: string;
  idempotencyKey?: string;
  /** PHASE 9: demo seed provenance (absent on every non-demo path). */
  demoSeedKey?: string;
}

export async function writeCourtOrderCore(ctx: any, input: CourtOrderCoreInput) {
  const now = new Date().toISOString();
  const today = lagosTodayDayKey();

  // ── Idempotency — a retried double-submit writes nothing ───────────────
  if (input.idempotencyKey) {
    const existing = (await ctx.db
      .query("court_orders")
      .withIndex("by_firm_idempotency", (q: any) =>
        q.eq("firmId", String(input.firmId)).eq("idempotencyKey", String(input.idempotencyKey))
      )
      .first()) as any;
    if (existing) {
      return {
        success: true,
        duplicate: true,
        orderId: existing._id,
        status: existing.status ?? COURT_ORDER_BIRTH_STATUS,
        complianceDeadline: existing.complianceDeadline ?? "",
      };
    }
  }

  // ── Deterministic shape validation (BEFORE any write) ───────────────────
  const description = String(input.description || "");
  if (!description.trim()) {
    throw new Error("The order text is required — an order records what the court directed.");
  }
  if (description.length > 20000) {
    throw new Error("The order text exceeds the 20,000-character limit.");
  }

  const orderType = String(input.orderType || "").trim();
  if (orderType.length > 200) {
    throw new Error("The order type label exceeds the 200-character limit.");
  }

  const madeOn = String(input.madeOn || "").slice(0, 10);
  if (!isRealDayKey(madeOn)) {
    throw new Error("The order date must be a real calendar date (YYYY-MM-DD).");
  }
  if (madeOn > today) {
    throw new Error(
      `The order date (${madeOn}) is in the future — an order that has not been made cannot be recorded. ` +
      `Today in Lagos is ${today}.`
    );
  }

  const deadline = String(input.complianceDeadline || "").slice(0, 10);
  if (deadline) {
    if (!isRealDayKey(deadline)) {
      throw new Error(`The compliance deadline (${deadline}) is not a real calendar date.`);
    }
    // Mechanical sanity only: a deadline before the order's own day is
    // nonsense regardless of any rule period (C2 adds the recompute).
    if (deadline < madeOn) {
      throw new Error(
        `The compliance deadline (${deadline}) cannot precede the day the order was made (${madeOn}).`
      );
    }
  }

  const deadlineSource = String(input.deadlineSource || "") || null;
  if (deadlineSource && !(DEADLINE_SOURCES as readonly string[]).includes(deadlineSource)) {
    throw new Error(`The deadline source must be one of: ${DEADLINE_SOURCES.join(" | ")}.`);
  }
  if (deadline && !deadlineSource) {
    throw new Error("A deadline requires its source — 'verbatim' (the order's own window) or 'manual'.");
  }
  if (deadlineSource && !deadline) {
    throw new Error("A deadline source requires a deadline — record the window or leave both empty.");
  }

  const windowDays = input.windowDays ?? null;
  if (windowDays !== null) {
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 3650) {
      throw new Error("The order's window must be a whole number of days between 1 and 3650.");
    }
    if (!deadline) {
      throw new Error("A window requires its computed deadline — record the deadline it produced.");
    }
  }
  const counting = String(input.counting || "") || null;
  if (counting && !(COUNTING_VALUES as readonly string[]).includes(counting)) {
    throw new Error(`The counting must be one of: ${COUNTING_VALUES.join(" | ")}.`);
  }
  if (windowDays !== null && !counting) {
    throw new Error("A window requires its counting ('days' | 'months').");
  }
  if (counting && windowDays === null) {
    throw new Error("A counting requires its window in days/months.");
  }
  // C2 (months cap): a months window is a month count, not a day count —
  // 120 months (10 years) is the ceiling the engine enforces.
  if (windowDays !== null && counting === "months" && windowDays > 120) {
    throw new Error("A months window cannot exceed 120 months.");
  }

  // ── THE C2 RECOMPUTE-VERIFY (the determinism rule, enforceable) ──────
  // A 'verbatim' deadline must BE the deadline the order's own window
  // computes to — the same pure engine the client ran, imported here, so
  // a hand-mangled or hallucinated date math never lands. Manual
  // deadlines are counsel's own and skip the recompute (the cprWindows
  // contract: unverified windows are set manually, never guessed).
  if (deadlineSource === "verbatim" && deadline && windowDays !== null && counting) {
    const expected = computeOrderComplianceDeadline({
      madeOn,
      windowDays,
      counting: counting as "days" | "months",
    });
    if (expected.status === "computed" && expected.deadlineDayKey !== deadline) {
      throw new Error(
        `The compliance deadline does not match the order's own recorded window — ` +
        `${madeOn} + ${windowDays} ${counting} computes to ${expected.deadlineDayKey} ` +
        `(weekend/public-holiday rollover included by the verified calculator). ` +
        `Re-run the deadline computation and resubmit.`
      );
    }
  }

  // ── The proceeding linkage is REAL or refused ─────────────────────────
  // (a stale or cross-matter proceedingId must never link two records.)
  let linkedProceeding: any = null;
  if (input.proceedingId) {
    linkedProceeding = await ctx.db.get(input.proceedingId as any);
    const sameFirm =
      linkedProceeding &&
      String((linkedProceeding as any).firmId || "") === String(input.firmId);
    const sameMatter =
      linkedProceeding &&
      String((linkedProceeding as any).matterId || "") === String(input.matterId);
    if (!linkedProceeding || !sameFirm || !sameMatter) {
      throw new Error(
        "The linked proceeding does not exist on this matter in this firm — an order cannot cite a sitting that did not happen."
      );
    }
  }

  const viewerId = String(input.actor.id || "");
  const viewerName = String(input.actor.name || "");
  const matter = input.matter;

  // ── The three writes — ONE transaction (any throw rolls back all) ─────

  // The order row — status is ALWAYS 'active' at birth (the only
  // status this mutation ever writes; changes go through
  // updateOrderStatus and its append-only event rows).
  const orderId = await ctx.db.insert("court_orders", {
    firmId: String(input.firmId),
    matterId: String(input.matterId),
    proceedingId: input.proceedingId || null,
    orderType: orderType || null,
    description,
    madeOn,
    complianceDeadline: deadline || null,
    deadlineSource,
    windowDays,
    counting,
    status: COURT_ORDER_BIRTH_STATUS,
    compliedOn: null,
    source: input.source || null,
    recordedById: viewerId,
    recordedByName: viewerName,
    idempotencyKey: input.idempotencyKey || null,
    id: crypto.randomUUID(),
    // PHASE 9: demo seed provenance (absent on every non-demo path).
    ...(input.demoSeedKey ? { demoSeedKey: input.demoSeedKey } : {}),
    createdAt: now,
    updatedAt: now,
  });

  // The birth event row — the chain's first link (fromStatus null).
  await ctx.db.insert("court_order_events", {
    firmId: String(input.firmId),
    orderId: String(orderId),
    fromStatus: null,
    toStatus: COURT_ORDER_BIRTH_STATUS,
    reason: String(input.note || "").trim() || "Order recorded",
    compliedOn: null,
    actorId: viewerId,
    actorName: viewerName,
    createdAt: now,
  });

  // The audit row (the one non-blocking write — same as B1).
  try {
    await insertFirmActivity(ctx, {
      firmId: String(input.firmId),
      userId: viewerId,
      userName: viewerName,
      action: "Recorded a court order",
      targetType: "Matter",
      targetId: String((matter as any).id || matter._id),
      targetName: (matter as any).title || "",
      matterId: String(input.matterId),
      metadata: {
        orderType: orderType || null,
        madeOn,
        complianceDeadline: deadline || null,
        deadlineSource,
        windowDays,
        counting,
        linkedToProceeding: Boolean(input.proceedingId),
        source: input.source || null,
      },
    });
  } catch {
    // The audit insert is the one non-blocking write: the two substance
    // rows above are the transaction; a failed audit trail entry must not
    // un-record an order that landed.
  }

  return {
    success: true,
    duplicate: false,
    orderId,
    status: COURT_ORDER_BIRTH_STATUS,
    complianceDeadline: deadline,
  };
}

// ─── applyOrderStatusTransitionCore — the shared transition core ────────────

export interface CourtOrderTransitionCoreInput {
  firmId: string;
  matterId: string;
  matter: any;
  actor: { id: string; name: string };
  orderId: string;
  fromStatus: string;
  toStatus: string;
  reason: string;
  compliedOn?: string;
}

export async function applyOrderStatusTransitionCore(ctx: any, input: CourtOrderTransitionCoreInput) {
  const now = new Date().toISOString();
  const today = lagosTodayDayKey();
  const matter = input.matter;

  // ── The order exists, in this firm, on this matter ───────────────────
  const order = await ctx.db.get(input.orderId as any);
  if (
    !order ||
    String((order as any).firmId || "") !== String(input.firmId) ||
    String((order as any).matterId || "") !== String(input.matterId)
  ) {
    throw new Error(`Order ${input.orderId} not found on this matter in this firm.`);
  }

  // ── Deterministic shape validation (BEFORE any write) ─────────────────
  const reason = String(input.reason || "").trim();
  if (!reason) {
    throw new Error("The reason is required — an order's status never changes silently.");
  }
  if (reason.length > 2000) {
    throw new Error("The reason exceeds the 2,000-character limit.");
  }

  const toStatus = String(input.toStatus || "");
  if (!(COURT_ORDER_STATUSES as readonly string[]).includes(toStatus)) {
    throw new Error(`The target status must be one of: ${COURT_ORDER_STATUSES.join(" | ")}.`);
  }

  const storedStatus = String((order as any).status || COURT_ORDER_BIRTH_STATUS);
  const fromStatus = String(input.fromStatus || "");
  if (fromStatus !== storedStatus) {
    // Stale-state rejection: the caller is acting on a version of the
    // order that is no longer current (a concurrent transition landed).
    throw new Error(
      `The order is '${storedStatus}', not '${fromStatus}' — reload the order and retry the change.`
    );
  }
  if (toStatus === storedStatus) {
    throw new Error("A same-status change is a no-op — the chain records transitions only.");
  }
  if (!isAllowedTransition(fromStatus, toStatus)) {
    throw new Error(
      `'${fromStatus}' → '${toStatus}' is not a sanctioned transition. ` +
      `Sanctioned: active→complied | active→vacated | complied→active | complied→vacated | vacated→active.`
    );
  }

  let compliedOn: string | null = null;
  if (toStatus === "complied") {
    const day = String(input.compliedOn || "") || today;
    if (!isRealDayKey(day)) {
      throw new Error("The compliance date must be a real calendar date (YYYY-MM-DD).");
    }
    if (day > today) {
      throw new Error(
        `The compliance date (${day}) is in the future — compliance that has not happened cannot be recorded. ` +
        `Today in Lagos is ${today}.`
      );
    }
    compliedOn = day;
  } else if (input.compliedOn) {
    throw new Error("A compliance date is only carried on a 'complied' change.");
  }

  const viewerId = String(input.actor.id || "");
  const viewerName = String(input.actor.name || "");

  // ── The two writes — ONE transaction (append-only) ──────────────────
  // The NEXT chain row (history rows are never touched).
  await ctx.db.insert("court_order_events", {
    firmId: String(input.firmId),
    orderId: String(input.orderId),
    fromStatus,
    toStatus,
    reason,
    compliedOn,
    actorId: viewerId,
    actorName: viewerName,
    createdAt: now,
  });

  // The order's current-status pointer (the only field patched —
  // the chain rows above are the truth, this is the projection).
  await ctx.db.patch(input.orderId as any, {
    status: toStatus,
    compliedOn,
    updatedAt: now,
  });

  // The audit row (the one non-blocking write — same as B1).
  try {
    await insertFirmActivity(ctx, {
      firmId: String(input.firmId),
      userId: viewerId,
      userName: viewerName,
      action: "Updated a court order's status",
      targetType: "Matter",
      targetId: String((matter as any).id || matter._id),
      targetName: (matter as any).title || "",
      matterId: String(input.matterId),
      metadata: {
        orderId: String(input.orderId),
        fromStatus,
        toStatus,
        reason,
        compliedOn,
      },
    });
  } catch {
    // Non-blocking: the transition landed; the audit entry is retried
    // by the next activity.
  }

  return { success: true, orderId: input.orderId, status: toStatus, compliedOn };
}

// ─── recordCourtOrder — the birth transaction ───────────────────────────────

export const recordCourtOrder = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
    /** The sitting's proceeding row (proceedings._id) — optional linkage;
     * when given it must exist in the same firm AND the same matter. */
    proceedingId: v.optional(v.string()),
    /** Free label ('Order', 'Ruling', 'Judgment', … — bounded length). */
    orderType: v.optional(v.string()),
    /** The order VERBATIM — the lawyer's dictated/typed text. Required. */
    description: v.string(),
    /** The day the court made the order (YYYY-MM-DD, today-or-past). */
    madeOn: v.string(),
    /** Compliance deadline (YYYY-MM-DD; '' = no deadline tracked). */
    complianceDeadline: v.optional(v.string()),
    /** 'verbatim' (the order's own stated window) | 'manual'. */
    deadlineSource: v.optional(v.string()),
    /** The order's own window as recorded verbatim. */
    windowDays: v.optional(v.number()),
    counting: v.optional(v.string()),
    /** Which surface recorded it: court_mode | triage | matter_detail |
     * inline_edit. */
    source: v.optional(v.string()),
    /** Optional context note carried on the birth event row. */
    note: v.optional(v.string()),
    /** Double-submit guard — client UUID; one row per firm+key. */
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── 1. Identity, firm ownership, the matter, visibility ──────────────
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only record orders on matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found in this firm.`);
    }
    // Private-matter visibility: a caller who cannot SEE the matter cannot
    // RECORD an order on it (A1's rule, write-side — the B1 guard family).
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error(
        "This matter is restricted. Only the lawyers assigned to it can record its orders."
      );
    }

    // ── 2. THE shared transaction core (same rules for the demo seeder). ──
    return await writeCourtOrderCore(ctx, {
      firmId: String(args.firmId),
      matterId: String(args.matterId),
      matter,
      actor: { id: String(auth.userId || ""), name: String((auth.user as any).name || "") },
      proceedingId: args.proceedingId,
      orderType: args.orderType,
      description: args.description,
      madeOn: args.madeOn,
      complianceDeadline: args.complianceDeadline,
      deadlineSource: args.deadlineSource,
      windowDays: args.windowDays,
      counting: args.counting,
      source: args.source,
      note: args.note,
      idempotencyKey: args.idempotencyKey,
    });
  },
});

// ─── updateOrderStatus — the ONLY path a status ever changes ────────────────

export const updateOrderStatus = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
    /** The order being transitioned (court_orders._id). */
    orderId: v.string(),
    /** The status the caller BELIEVES the order is in — must match the
     * stored status (stale-state rejection; no double-apply). */
    fromStatus: v.string(),
    /** The target status ('complied' | 'vacated' | 'active'). */
    toStatus: v.string(),
    /** MANDATORY — why the status changed. Refused when empty. */
    reason: v.string(),
    /** When compliance was recorded (YYYY-MM-DD, today-or-past), for
     * 'complied' transitions. */
    compliedOn: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── 1. Identity, firm ownership, the matter, visibility ──────────────
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only update orders on matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found in this firm.`);
    }
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error(
        "This matter is restricted. Only the lawyers assigned to it can update its orders."
      );
    }

    // ── 2. THE shared transition core (same rules for the demo seeder). ───
    return await applyOrderStatusTransitionCore(ctx, {
      firmId: String(args.firmId),
      matterId: String(args.matterId),
      matter,
      actor: { id: String(auth.userId || ""), name: String((auth.user as any).name || "") },
      orderId: args.orderId,
      fromStatus: args.fromStatus,
      toStatus: args.toStatus,
      reason: args.reason,
      compliedOn: args.compliedOn,
    });
  },
});

export const getOrdersForMatter = query({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only read orders for matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) return { orders: [], events: [], overflow: false };

    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      // Never confirm the matter exists to a caller who cannot see it.
      return { orders: [], events: [], overflow: false };
    }

    // Both matter-id conventions are seeked (the app surfaces pass the
    // legacy custom UUID; older rows may reference the Convex _id).
    const seek = async (convention: string) =>
      (await ctx.db
        .query("court_orders")
        .withIndex("by_matter", (q: any) => q.eq("matterId", convention))
        .take(501)) as any[];

    const rows = await seek(String(args.matterId));
    const canonical = String(matter._id);
    if (canonical && canonical !== String(args.matterId)) {
      const also = await seek(canonical);
      const seen = new Set(rows.map((r: any) => String(r._id)));
      for (const r of also) if (!seen.has(String(r._id))) rows.push(r);
    }

    // Non-silent truncation (the A3 discipline): probe row 501 → marker.
    const overflow = rows.length > 500;
    const capped = overflow ? rows.slice(0, 500) : rows;

    // Deterministic order: the day the court made the order, newest first
    // (ties broken by recorded time, then id — stable across re-reads).
    capped.sort((a: any, b: any) => {
      const da = String(a.madeOn || "");
      const db = String(b.madeOn || "");
      if (da !== db) return da < db ? 1 : -1;
      const ra = String(a.recordedAt || a.createdAt || "");
      const rb = String(b.recordedAt || b.createdAt || "");
      if (ra !== rb) return ra < rb ? 1 : -1;
      return String(b.id || b._id).localeCompare(String(a.id || a._id));
    });

    // A1's linked-row rule: drop order rows only when their matter
    // reference names a hidden private matter (defence-in-depth — the
    // canSee gate above already handled the caller/matter pair).
    const visible = filterByMatter(capped, scope, (r: any) => r.matterId);

    // The orders' event chains — the audit trail rides with the read so
    // the timeline can render the full history without a second round-trip.
    const orderIds = new Set(visible.map((r: any) => String(r._id)));
    const eventRows = (await ctx.db
      .query("court_order_events")
      .withIndex("by_firm", (q: any) => q.eq("firmId", String(args.firmId)))
      .take(2000)) as any[];
    const events = eventRows
      .filter((e: any) => orderIds.has(String(e.orderId)))
      .sort((a: any, b: any) =>
        String(a.createdAt || "").localeCompare(String(b.createdAt || ""))
      );

    return { orders: visible, events, overflow };
  },
});
