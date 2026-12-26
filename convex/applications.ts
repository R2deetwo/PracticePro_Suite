/**
 * ROUND 2 — Workstream D2: matter applications — the structured record of
 * what the firm files, with its append-only status chain.
 * ─────────────────────────────────────────────────────────────────────────
 * Before this module an application the firm filed ("Motion on Notice",
 * "Ex Parte", "Summon") lived only as PROSE (docs/audit/round2-workstream-d.md,
 * D0 audit sites A1-A5): endorsement/case-note text, hand-typed diary-event
 * titles, unlinked tasks. Nothing recorded what was moved, when it was
 * filed, what return date the court gave it, or how it was decided.
 *
 * This module owns the application lifecycle (the C1 discipline verbatim):
 *
 *   `recordApplication`          — births a `matter_applications` row
 *                                  (status 'pending', the ONLY status this
 *                                  mutation ever writes) + the birth
 *                                  `application_events` row + the audit
 *                                  row, in ONE transaction;
 *   `updateApplicationStatus`    — the ONLY path a status ever changes:
 *                                  inserts the next `application_events`
 *                                  row (from → to, with a MANDATORY reason)
 *                                  and patches the application's current
 *                                  status pointer. History is append-only:
 *                                  corrections are new rows with reasons,
 *                                  never edits of old rows.
 *   `getApplicationsForMatter`   — the visibility-filtered read (canSee
 *                                  gate + filterByMatter defence-in-depth,
 *                                  both id conventions, deterministic
 *                                  order, non-silent overflow marker at
 *                                  501 — the A3 discipline; the event
 *                                  chains ride with the read).
 *
 * DETERMINISM (the house rule): the server never composes, re-words or
 * interprets ANY legal content. The application description, type label and
 * outcome are the lawyer's verbatim dictation/typing, inserted as received.
 * There is no deadline engine here on purpose: a return date is the court's
 * own date, recorded as given — never computed, never guessed.
 *
 * SECURITY (server-enforced, never client-trusted — the B1 guard family):
 *   - identity from the verified bearer sessionToken (requireFirmUser —
 *     the R16 identity rule; caller-supplied emails are ignored);
 *   - firm ownership (the matter AND the linked proceeding must belong to
 *     the caller's firm);
 *   - private-matter visibility (loadVisibility — a caller who cannot SEE
 *     the matter cannot record an application on it);
 *   - shape validation of every date before any write (real calendar
 *     dates; filedOn today-or-past; the return date never precedes the
 *     filing);
 *   - stale-state rejection on transitions (fromStatus must equal the
 *     application's current status — no double-apply);
 *   - idempotency-key double-submit protection on recording.
 *
 * No money is touched by this module (the money boundary is D3's, with its
 * own kobo discipline — this module records filings, not fees).
 */

import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireFirmUser } from "./authHelpers";
import { resolveMatterAnyId, insertFirmActivity } from "./matterLifecycle";
import { loadVisibility, filterByMatter } from "./matterVisibility";
import { lagosTodayDayKey, isRealDayKey } from "./proceedings";

// ─── The status vocabulary + the typed transition table ────────────────────

export const APPLICATION_STATUSES = ["pending", "decided", "withdrawn"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** The birth status — the only status recordApplication writes. */
export const APPLICATION_BIRTH_STATUS: ApplicationStatus = "pending";

/**
 * The sanctioned transitions. Everything needs a reason (the owner rule);
 * a same-status no-op is refused outright; corrections ('decided' →
 * 'pending', 'withdrawn' → 'pending') are allowed with a reason because
 * mistakes happen and the chain must show them honestly — append-only
 * means we SHOW corrections, not that we pretend they never occur.
 */
const ALLOWED_TRANSITIONS: ReadonlySet<string> = new Set([
  "pending->decided",
  "pending->withdrawn",
  "decided->pending", // wrongly marked — correction with a reason
  "withdrawn->pending", // reinstated on review
]);

export function isAllowedApplicationTransition(from: string, to: string): boolean {
  return ALLOWED_TRANSITIONS.has(`${from}->${to}`);
}

// ─── recordApplication — the birth transaction ──────────────────────────────

// ─── writeApplicationCore — the shared birth transaction ────────────────────
//
// PHASE 9 (demo seeding): the core of recordApplication — idempotency, shape
// validation, the proceeding-linkage check and the three writes — lives HERE
// so both the authenticated mutation and the demo-only internal seeder run
// the SAME rules. The caller supplies a PRE-RESOLVED, FIRM-VERIFIED matter.

export interface ApplicationCoreInput {
  firmId: string;
  matterId: string;
  matter: any;
  actor: { id: string; name: string };
  proceedingId?: string;
  party?: string;
  applicationType?: string;
  description: string;
  filedOn: string;
  returnDate?: string;
  source?: string;
  note?: string;
  idempotencyKey?: string;
  /** PHASE 9: demo seed provenance (absent on every non-demo path). */
  demoSeedKey?: string;
}

export async function writeApplicationCore(ctx: any, input: ApplicationCoreInput) {
  const now = new Date().toISOString();
  const today = lagosTodayDayKey();

  // ── Idempotency — a retried double-submit writes nothing ───────────────
  if (input.idempotencyKey) {
    const existing = (await ctx.db
      .query("matter_applications")
      .withIndex("by_firm_idempotency", (q: any) =>
        q.eq("firmId", String(input.firmId)).eq("idempotencyKey", String(input.idempotencyKey))
      )
      .first()) as any;
    if (existing) {
      return {
        success: true,
        duplicate: true,
        applicationId: existing._id,
        status: existing.status ?? APPLICATION_BIRTH_STATUS,
      };
    }
  }

  // ── Deterministic shape validation (BEFORE any write) ───────────────────
  const description = String(input.description || "");
  if (!description.trim()) {
    throw new Error(
      "The application text is required — an application records what was moved and on what grounds."
    );
  }
  if (description.length > 20000) {
    throw new Error("The application text exceeds the 20,000-character limit.");
  }

  const applicationType = String(input.applicationType || "").trim();
  if (applicationType.length > 200) {
    throw new Error("The application type label exceeds the 200-character limit.");
  }

  // The filing party — a CLOSED two-value vocabulary ('ours' | 'opposing');
  // anything else is refused rather than stored as a mystery value.
  const party = String(input.party || "").trim();
  if (party && party !== "ours" && party !== "opposing") {
    throw new Error(
      "The filing party must be 'ours' or 'opposing' — the two real-world postures of an application."
    );
  }

  const filedOn = String(input.filedOn || "").slice(0, 10);
  if (!isRealDayKey(filedOn)) {
    throw new Error("The filing date must be a real calendar date (YYYY-MM-DD).");
  }
  if (filedOn > today) {
    throw new Error(
      `The filing date (${filedOn}) is in the future — an application that has not been filed cannot be recorded. ` +
      `Today in Lagos is ${today}.`
    );
  }

  const returnDate = String(input.returnDate || "").slice(0, 10);
  if (returnDate) {
    if (!isRealDayKey(returnDate)) {
      throw new Error(`The return date (${returnDate}) is not a real calendar date.`);
    }
    // Mechanical sanity only: the court cannot return an application
    // before it was filed.
    if (returnDate < filedOn) {
      throw new Error(
        `The return date (${returnDate}) cannot precede the day the application was filed (${filedOn}).`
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
        "The linked proceeding does not exist on this matter in this firm — an application cannot cite a sitting that did not happen."
      );
    }
  }

  const viewerId = String(input.actor.id || "");
  const viewerName = String(input.actor.name || "");
  const matter = input.matter;

  // ── The three writes — ONE transaction (any throw rolls back all) ─────

  // The application row — status is ALWAYS 'pending' at birth (the
  // only status this mutation ever writes; changes go through
  // updateApplicationStatus and its append-only event rows).
  const applicationId = await ctx.db.insert("matter_applications", {
    firmId: String(input.firmId),
    matterId: String(input.matterId),
    proceedingId: input.proceedingId || null,
    party: party || null,
    applicationType: applicationType || null,
    description,
    filedOn,
    returnDate: returnDate || null,
    status: APPLICATION_BIRTH_STATUS,
    decidedOn: null,
    outcome: null,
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
  await ctx.db.insert("application_events", {
    firmId: String(input.firmId),
    applicationId: String(applicationId),
    fromStatus: null,
    toStatus: APPLICATION_BIRTH_STATUS,
    reason: String(input.note || "").trim() || "Application recorded",
    decidedOn: null,
    actorId: viewerId,
    actorName: viewerName,
    createdAt: now,
  });

  // The audit row (the one non-blocking write — same as B1/C1).
  try {
    await insertFirmActivity(ctx, {
      firmId: String(input.firmId),
      userId: viewerId,
      userName: viewerName,
      action: "Recorded a filed application",
      targetType: "Matter",
      targetId: String((matter as any).id || matter._id),
      targetName: (matter as any).title || "",
      matterId: String(input.matterId),
      metadata: {
        applicationType: applicationType || null,
        party: party || null,
        filedOn,
        returnDate: returnDate || null,
        linkedToProceeding: Boolean(input.proceedingId),
        source: input.source || null,
      },
    });
  } catch {
    // The audit insert is the one non-blocking write: the two substance
    // rows above are the transaction; a failed audit trail entry must not
    // un-record an application that landed.
  }

  return {
    success: true,
    duplicate: false,
    applicationId,
    status: APPLICATION_BIRTH_STATUS,
  };
}

// ─── applyApplicationStatusTransitionCore — the shared transition core ──────

export interface ApplicationTransitionCoreInput {
  firmId: string;
  matterId: string;
  matter: any;
  actor: { id: string; name: string };
  applicationId: string;
  fromStatus: string;
  toStatus: string;
  reason: string;
  decidedOn?: string;
  outcome?: string;
}

export async function applyApplicationStatusTransitionCore(ctx: any, input: ApplicationTransitionCoreInput) {
  const now = new Date().toISOString();
  const today = lagosTodayDayKey();
  const matter = input.matter;

  // ── The application exists, in this firm, on this matter ─────────────
  const application = await ctx.db.get(input.applicationId as any);
  if (
    !application ||
    String((application as any).firmId || "") !== String(input.firmId) ||
    String((application as any).matterId || "") !== String(input.matterId)
  ) {
    throw new Error(`Application ${input.applicationId} not found on this matter in this firm.`);
  }

  // ── Deterministic shape validation (BEFORE any write) ─────────────────
  const reason = String(input.reason || "").trim();
  if (!reason) {
    throw new Error("The reason is required — an application's status never changes silently.");
  }
  if (reason.length > 2000) {
    throw new Error("The reason exceeds the 2,000-character limit.");
  }

  const toStatus = String(input.toStatus || "");
  if (!(APPLICATION_STATUSES as readonly string[]).includes(toStatus)) {
    throw new Error(`The target status must be one of: ${APPLICATION_STATUSES.join(" | ")}.`);
  }

  const storedStatus = String((application as any).status || APPLICATION_BIRTH_STATUS);
  const fromStatus = String(input.fromStatus || "");
  if (fromStatus !== storedStatus) {
    // Stale-state rejection: the caller is acting on a version of the
    // application that is no longer current (a concurrent transition
    // landed).
    throw new Error(
      `The application is '${storedStatus}', not '${fromStatus}' — reload the application and retry the change.`
    );
  }
  if (toStatus === storedStatus) {
    throw new Error("A same-status change is a no-op — the chain records transitions only.");
  }
  if (!isAllowedApplicationTransition(fromStatus, toStatus)) {
    throw new Error(
      `'${fromStatus}' → '${toStatus}' is not a sanctioned transition. ` +
      `Sanctioned: pending→decided | pending→withdrawn | decided→pending | withdrawn→pending.`
    );
  }

  let decidedOn: string | null = null;
  let outcome: string | null = null;
  if (toStatus === "decided") {
    const day = String(input.decidedOn || "") || today;
    if (!isRealDayKey(day)) {
      throw new Error("The decision date must be a real calendar date (YYYY-MM-DD).");
    }
    if (day > today) {
      throw new Error(
        `The decision date (${day}) is in the future — a ruling that has not been delivered cannot be recorded. ` +
        `Today in Lagos is ${today}.`
      );
    }
    decidedOn = day;
    outcome = String(input.outcome || "").trim() || null;
    if (outcome && outcome.length > 20000) {
      throw new Error("The outcome text exceeds the 20,000-character limit.");
    }
  } else if (input.decidedOn || input.outcome) {
    throw new Error("A decision date or outcome is only carried on a 'decided' change.");
  }

  const viewerId = String(input.actor.id || "");
  const viewerName = String(input.actor.name || "");

  // ── The two writes — ONE transaction (append-only) ──────────────────
  // The NEXT chain row (history rows are never touched).
  await ctx.db.insert("application_events", {
    firmId: String(input.firmId),
    applicationId: String(input.applicationId),
    fromStatus,
    toStatus,
    reason,
    decidedOn,
    actorId: viewerId,
    actorName: viewerName,
    createdAt: now,
  });

  // The application's current-status pointer (the only fields
  // patched — the chain rows above are the truth, this is the
  // projection).
  await ctx.db.patch(input.applicationId as any, {
    status: toStatus,
    decidedOn,
    outcome,
    updatedAt: now,
  });

  // The audit row (the one non-blocking write — same as B1/C1).
  try {
    await insertFirmActivity(ctx, {
      firmId: String(input.firmId),
      userId: viewerId,
      userName: viewerName,
      action: "Updated an application's status",
      targetType: "Matter",
      targetId: String((matter as any).id || matter._id),
      targetName: (matter as any).title || "",
      matterId: String(input.matterId),
      metadata: {
        applicationId: String(input.applicationId),
        fromStatus,
        toStatus,
        reason,
        decidedOn,
      },
    });
  } catch {
    // Non-blocking: the transition landed; the audit entry is retried
    // by the next activity.
  }

  return { success: true, applicationId: input.applicationId, status: toStatus, decidedOn };
}

// ─── recordApplication — the birth transaction ──────────────────────────────

export const recordApplication = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
    /** The sitting's proceeding row (proceedings._id) — optional linkage;
     * when given it must exist in the same firm AND the same matter. */
    proceedingId: v.optional(v.string()),
    /** WHO filed it — 'ours' | 'opposing' (the Applications & Orders
     * brief, 2026-12-12): opposing-party applications are the ones that
     * require a response. '' / undefined = unspecified. The value is a
     * closed two-value vocabulary — anything else is refused. */
    party: v.optional(v.string()),
    /** Free label ('Motion on Notice', 'Ex Parte', … — bounded length). */
    applicationType: v.optional(v.string()),
    /** The application VERBATIM — what was moved and on what grounds. */
    description: v.string(),
    /** The day the application was filed (YYYY-MM-DD, today-or-past). */
    filedOn: v.string(),
    /** The return/adjourned date the court gave (YYYY-MM-DD; '' = none). */
    returnDate: v.optional(v.string()),
    /** Which surface recorded it: court_mode | matter_detail. */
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
      throw new Error("Unauthorized. You can only record applications on matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found in this firm.`);
    }
    // Private-matter visibility: a caller who cannot SEE the matter cannot
    // RECORD an application on it (A1's rule, write-side — the B1 family).
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error(
        "This matter is restricted. Only the lawyers assigned to it can record its applications."
      );
    }

    // ── 2. THE shared transaction core (same rules for the demo seeder). ──
    return await writeApplicationCore(ctx, {
      firmId: String(args.firmId),
      matterId: String(args.matterId),
      matter,
      actor: { id: String(auth.userId || ""), name: String((auth.user as any).name || "") },
      proceedingId: args.proceedingId,
      party: args.party,
      applicationType: args.applicationType,
      description: args.description,
      filedOn: args.filedOn,
      returnDate: args.returnDate,
      source: args.source,
      note: args.note,
      idempotencyKey: args.idempotencyKey,
    });
  },
});

// ─── updateApplicationStatus — the ONLY path a status ever changes ──────────

export const updateApplicationStatus = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
    /** The application being transitioned (matter_applications._id). */
    applicationId: v.string(),
    /** The status the caller BELIEVES the application is in — must match
     * the stored status (stale-state rejection; no double-apply). */
    fromStatus: v.string(),
    /** The target status ('decided' | 'withdrawn' | 'pending'). */
    toStatus: v.string(),
    /** MANDATORY — why the status changed. Refused when empty. */
    reason: v.string(),
    /** When the court decided (YYYY-MM-DD, today-or-past), for 'decided'. */
    decidedOn: v.optional(v.string()),
    /** What the court ruled — verbatim, 'decided' rows only. */
    outcome: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── 1. Identity, firm ownership, the matter, visibility ──────────────
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only update applications on matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found in this firm.`);
    }
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error(
        "This matter is restricted. Only the lawyers assigned to it can update its applications."
      );
    }

    // ── 2. THE shared transition core (same rules for the demo seeder). ───
    return await applyApplicationStatusTransitionCore(ctx, {
      firmId: String(args.firmId),
      matterId: String(args.matterId),
      matter,
      actor: { id: String(auth.userId || ""), name: String((auth.user as any).name || "") },
      applicationId: args.applicationId,
      fromStatus: args.fromStatus,
      toStatus: args.toStatus,
      reason: args.reason,
      decidedOn: args.decidedOn,
      outcome: args.outcome,
    });
  },
});

export const getApplicationsForMatter = query({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only read applications for matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) return { applications: [], events: [], overflow: false };

    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      // Never confirm the matter exists to a caller who cannot see it.
      return { applications: [], events: [], overflow: false };
    }

    // Both matter-id conventions are seeked (the app surfaces pass the
    // legacy custom UUID; older rows may reference the Convex _id).
    const seek = async (convention: string) =>
      (await ctx.db
        .query("matter_applications")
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

    // Deterministic order: the day the application was filed, newest first
    // (ties broken by created time, then id — stable across re-reads).
    capped.sort((a: any, b: any) => {
      const da = String(a.filedOn || "");
      const db = String(b.filedOn || "");
      if (da !== db) return da < db ? 1 : -1;
      const ra = String(a.createdAt || "");
      const rb = String(b.createdAt || "");
      if (ra !== rb) return ra < rb ? 1 : -1;
      return String(b.id || b._id).localeCompare(String(a.id || a._id));
    });

    // A1's linked-row rule: drop application rows only when their matter
    // reference names a hidden private matter (defence-in-depth — the
    // canSee gate above already handled the caller/matter pair).
    const visible = filterByMatter(capped, scope, (r: any) => r.matterId);

    // The applications' event chains — the audit trail rides with the read
    // so the timeline can render the full history without a second
    // round-trip.
    const applicationIds = new Set(visible.map((r: any) => String(r._id)));
    const eventRows = (await ctx.db
      .query("application_events")
      .withIndex("by_firm", (q: any) => q.eq("firmId", String(args.firmId)))
      .take(2000)) as any[];
    const events = eventRows
      .filter((e: any) => applicationIds.has(String(e.applicationId)))
      .sort((a: any, b: any) =>
        String(a.createdAt || "").localeCompare(String(b.createdAt || ""))
      );

    return { applications: visible, events, overflow };
  },
});
