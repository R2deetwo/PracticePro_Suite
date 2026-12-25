/**
 * sentryIncidents — SENTRY INCIDENT MANAGEMENT (decoupling round 2026-12-24,
 * owner brief Phase 5F)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The incident workflow the Action Centre was missing: creation, categories,
 * assignment, escalation, resolution with a mandatory note, and an audit
 * history on every record. Deliberately HONEST scope:
 *
 *   • Incidents are HUMAN-CREATED operational records. No CCTV, camera,
 *     device or automated-detection claim is made anywhere — the owner's
 *     boundary rules forbid inventing hardware capabilities.
 *   • Authors are authorised, never anonymous: a verified firm user of the
 *     estate's organisation (requireFirmUser) OR a signed-in gatehouse
 *     operator (requireGatehouseOperator — the SAME proof the walk-in flow
 *     uses, reused not duplicated).
 *   • Transitions and assignment are ADMIN-ONLY on the server
 *     (requireAdmin) — hiding buttons in the UI is never the security
 *     boundary.
 *   • Tenant isolation on every read and write: the incident's firmId must
 *     match the caller's session firm (or the gate session's estate), and
 *     the estate must belong to that firm. Cross-estate access is refused.
 *   • Entitlement: every function asserts the organisation holds Sentry
 *     (assertVmsEntitlement / read-only variant) — incidents are a Sentry
 *     capability, not a general firm feature.
 *   • Visitor personal data: referenced BY pass id/code only. An incident
 *     row duplicates no visitor record (the pass pipeline stays the single
 *     source of truth) and adds no new personal data beyond the free-text
 *     description the reporter chose to write.
 *   • Every material action writes BOTH an embedded history entry (the
 *     record shows its own audit trail) and a firm-level audit_logs row.
 *
 * Status machine (server-enforced):
 *   open ──investigate──▶ investigating
 *   open|investigating ──escalate──▶ escalated
 *   open|investigating|escalated ──resolve (note REQUIRED)──▶ resolved
 *   resolved ──reopen──▶ open
 */
import { query, mutation } from "./_generated/server";
import { v } from "convex/values";

import { requireFirmUser, requireAdmin } from "./authHelpers";
import { assertVmsEntitlement, assertVmsEntitlementReadOnly, requireGatehouseOperator } from "./visitorManagement";
import { checkRateLimit } from "./securityHelpers";

// ─── Shared validation bounds ───────────────────────────────────────────────

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;
const NOTE_MAX = 500;
const CODE_MAX = 32;
const HISTORY_MAX = 50;

/** Bounded, trimmed free text — "" when nothing usable was supplied. */
function cleanText(raw: string | undefined, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

function incidentCategory(v: string): string {
  const allowed = [
    "unauthorised_access",
    "suspicious_activity",
    "pass_issue",
    "disturbance",
    "property_damage",
    "safety_emergency",
    "other",
  ];
  if (!allowed.includes(v)) {
    throw new Error("VALIDATION: unknown incident category.");
  }
  return v;
}

function incidentSeverity(v: string): "low" | "medium" | "high" {
  if (v !== "low" && v !== "medium" && v !== "high") {
    throw new Error("VALIDATION: incident severity must be low, medium or high.");
  }
  return v;
}

/**
 * Validate the OPTIONAL pass linkage: the pass must exist and belong to the
 * SAME estate (a cross-estate pass reference would leak another estate's
 * gate data into this incident).
 */
async function validatePassLink(
  ctx: any,
  visitorTokenId: string | undefined,
  propertyId: string,
): Promise<string | undefined> {
  if (!visitorTokenId) return undefined;
  const token: any = await ctx.db.get(visitorTokenId as any).catch(() => null);
  if (!token) throw new Error("VALIDATION: the referenced visitor pass does not exist.");
  if (String(token.propertyId) !== String(propertyId)) {
    throw new Error("VALIDATION: the referenced pass belongs to a different estate.");
  }
  return String(token._id);
}

async function pushHistory(row: any, entry: { at: number; actor: string; action: string; note?: string }) {
  const history = [...(row.history ?? []), entry].slice(-HISTORY_MAX);
  return history;
}

// ─── createIncident ─────────────────────────────────────────────────────────
// Authorised authorship, in precedence order: a gate session (station PIN or
// /sentry portal) when one is presented, else a verified firm session. The
// firm identity ALWAYS comes from the estate row (never the caller's claim)
// so the record is anchored to the right organisation.
export const createIncident = mutation({
  args: {
    propertyId: v.string(),
    category: v.string(),
    severity: v.string(),
    title: v.string(),
    description: v.string(),
    visitorTokenId: v.optional(v.string()),
    visitorCode: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    stationToken: v.optional(v.string()),
    portalToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Per-estate throttle (the gate endpoints' family budget).
    const allowed = await checkRateLimit(ctx, `vms-incident:${args.propertyId}`, 10, 60_000);
    if (!allowed) {
      throw new Error("Too many incident reports for this estate right now. Please wait a moment.");
    }

    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property?.firmId) throw new Error("Estate not found.");
    const firmId = String(property.firmId);

    // ─── AUTHOR — gate operator first (a gate tablet never carries a firm
    // session), else a verified firm user. Both paths are session-proven.
    let actor: string;
    let reportedByUserId: string | undefined;
    let reportedByName: string | undefined;
    let reportedBySession: string | undefined;
    const hasGateSession = !!(args.stationToken || args.portalToken);

    if (hasGateSession) {
      const operator = await requireGatehouseOperator(ctx, args.propertyId, args.stationToken, args.portalToken);
      actor = operator.label || "Gatehouse";
      reportedBySession = operator.issuedBy; // 'station:<accountId>' | 'shift:<shiftId>'
      reportedByName = operator.label;
    } else {
      const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
      if (user.firmId && String(user.firmId) !== firmId) {
        throw new Error("Not authorized: this estate belongs to a different organisation.");
      }
      reportedByUserId = String(user._id);
      reportedByName = user.name || user.email || "";
      actor = reportedByName;
    }

    // ─── ENTITLEMENT — the estate's organisation must hold Sentry.
    await assertVmsEntitlement(ctx, firmId);

    // ─── VALIDATION.
    const title = cleanText(args.title, TITLE_MAX);
    if (title.length < 3) throw new Error("VALIDATION: give the incident a short title (at least 3 characters).");
    const description = cleanText(args.description, DESCRIPTION_MAX);
    if (description.length < 3) throw new Error("VALIDATION: describe what happened (at least 3 characters).");
    const category = incidentCategory(String(args.category || ""));
    const severity = incidentSeverity(String(args.severity || "medium"));
    const visitorCode = cleanText(args.visitorCode, CODE_MAX) || undefined;
    const visitorTokenId = await validatePassLink(ctx, args.visitorTokenId, args.propertyId);

    const now = Date.now();
    const row = {
      firmId,
      propertyId: args.propertyId,
      category,
      severity,
      title,
      description,
      status: "open" as const,
      visitorTokenId: visitorTokenId as any,
      visitorCode,
      reportedByUserId,
      reportedByName,
      reportedBySession,
      history: [{ at: now, actor, action: "created", note: undefined }],
      createdAt: now,
      updatedAt: now,
    };
    const id = await ctx.db.insert("sentry_incidents", row as any);

    try {
      await ctx.db.insert("audit_logs", {
        firmId,
        actorId: reportedByUserId ?? actor,
        actorName: actor,
        actorRole: reportedByUserId ? "firm_user" : "gatehouse_operator",
        action: "create",
        resource: "sentry_incident",
        resourceId: String(id),
        metadata: {
          propertyId: args.propertyId,
          category,
          severity,
          title,
          via: hasGateSession ? "gate_session" : "firm_session",
        },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { incidentId: String(id), status: "open" as const };
  },
});

// ─── listIncidentsForFirm (query) ───────────────────────────────────────────
// Admin-console read: the caller's own firm only, newest first, optional
// status/estate filters. Server-scoped — the firmId ALWAYS comes from the
// session; the optional client-supplied firmId (the admin console passes it
// for consistency with its other panels) is only CROSS-CHECKED, never used
// for scoping. (2026-12-24 defect closure: the validator did not accept the
// firmId the Sentry admin console sends, so every mount of the incidents
// panel threw ArgumentValidationError and took the whole /sentry/admin
// surface into the error boundary — ERR-SVC-503 refresh loop.)
export const listIncidentsForFirm = query({
  args: {
    firmId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    status: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (args.firmId && args.firmId !== firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    await assertVmsEntitlementReadOnly(ctx, firmId);

    const take = Math.min(Math.max(args.limit ?? 100, 1), 200);
    let rows: any[];
    if (args.status) {
      const status = String(args.status);
      if (!["open", "investigating", "escalated", "resolved"].includes(status)) {
        throw new Error("VALIDATION: unknown incident status filter.");
      }
      rows = await ctx.db
        .query("sentry_incidents")
        .withIndex("by_firm_status", (q: any) => q.eq("firmId", firmId).eq("status", status))
        .take(take);
    } else {
      rows = await ctx.db
        .query("sentry_incidents")
        .withIndex("by_firm_status", (q: any) => q.eq("firmId", firmId))
        .take(take);
    }
    if (args.propertyId) {
      rows = rows.filter((r) => String(r.propertyId) === String(args.propertyId));
    }
    return rows
      .sort((a: any, b: any) => Number(b.createdAt) - Number(a.createdAt))
      .slice(0, take);
  },
});

// ─── listIncidentsForGate (query) ───────────────────────────────────────────
// The gate's awareness feed: a signed-in operator sees THEIR estate's recent
// incidents (open/unresolved first). Minimal projection — no reporter
// internals, no history bulk.
export const listIncidentsForGate = query({
  args: {
    propertyId: v.string(),
    stationToken: v.optional(v.string()),
    portalToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireGatehouseOperator(ctx, args.propertyId, args.stationToken, args.portalToken, false);
    const rows: any[] = await ctx.db
      .query("sentry_incidents")
      .withIndex("by_property_status", (q: any) => q.eq("propertyId", args.propertyId))
      .take(200);
    return rows
      .sort((a: any, b: any) => {
        const unresolved = (r: any) => (r.status === "resolved" ? 1 : 0);
        if (unresolved(a) !== unresolved(b)) return unresolved(a) - unresolved(b);
        return Number(b.createdAt) - Number(a.createdAt);
      })
      .slice(0, 20)
      .map((r) => ({
        incidentId: String(r._id),
        category: r.category,
        severity: r.severity,
        title: r.title,
        status: r.status,
        visitorCode: r.visitorCode ?? null,
        createdAt: r.createdAt,
      }));
  },
});

// ─── updateIncidentStatus ───────────────────────────────────────────────────
// ADMIN-ONLY transitions with the server-enforced status machine above.
// Resolving REQUIRES a resolution note (the honest closure record).
export const updateIncidentStatus = mutation({
  args: {
    incidentId: v.string(),
    action: v.union(
      v.literal("investigate"),
      v.literal("escalate"),
      v.literal("resolve"),
      v.literal("reopen"),
    ),
    note: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const incident: any = await ctx.db.get(args.incidentId as any).catch(() => null);
    if (!incident) throw new Error("Incident not found.");
    if (String(incident.firmId) !== String(firmId)) {
      throw new Error("Not authorized: this incident belongs to a different organisation.");
    }
    await assertVmsEntitlement(ctx, firmId);

    const now = Date.now();
    const note = cleanText(args.note, NOTE_MAX) || undefined;
    const actor = user.name || user.email || "Administrator";
    const status = String(incident.status);
    let nextStatus: string;
    const patch: Record<string, any> = { updatedAt: now };

    switch (args.action) {
      case "investigate": {
        if (status !== "open" && status !== "escalated") {
          throw new Error(`VALIDATION: cannot start investigating from status '${status}'.`);
        }
        nextStatus = "investigating";
        patch.assignedToUserId = patch.assignedToUserId ?? String(user._id);
        patch.assignedToName = patch.assignedToName ?? actor;
        break;
      }
      case "escalate": {
        if (status === "resolved" || status === "escalated") {
          throw new Error(`VALIDATION: cannot escalate from status '${status}'.`);
        }
        nextStatus = "escalated";
        patch.escalatedAt = now;
        break;
      }
      case "resolve": {
        if (status === "resolved") {
          throw new Error("VALIDATION: this incident is already resolved.");
        }
        if (!note || note.length < 3) {
          throw new Error("VALIDATION: a resolution note is required to resolve an incident.");
        }
        nextStatus = "resolved";
        patch.resolvedAt = now;
        patch.resolutionNote = note;
        patch.resolvedByUserId = String(user._id);
        break;
      }
      case "reopen": {
        if (status !== "resolved") {
          throw new Error("VALIDATION: only a resolved incident can be reopened.");
        }
        nextStatus = "open";
        break;
      }
      default:
        throw new Error("VALIDATION: unknown transition.");
    }
    patch.status = nextStatus;

    const history = await pushHistory(incident, {
      at: now,
      actor,
      action: nextStatus === "investigating" ? "investigating"
        : nextStatus === "escalated" ? "escalated"
        : nextStatus === "resolved" ? "resolved"
        : "reopened",
      note,
    });
    patch.history = history;

    await ctx.db.patch(args.incidentId as any, patch);

    try {
      await ctx.db.insert("audit_logs", {
        firmId,
        actorId: String(user._id),
        actorName: actor,
        actorRole: user.role || "Admin",
        action: "update",
        resource: "sentry_incident",
        resourceId: String(args.incidentId),
        metadata: {
          from: status,
          to: nextStatus,
          note: note ?? null,
          propertyId: incident.propertyId,
        },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { status: nextStatus };
  },
});

// ─── assignIncident ─────────────────────────────────────────────────────────
// ADMIN-ONLY assignment. The assignee must be a user of the SAME
// organisation — an incident can never be shipped to an outsider.
export const assignIncident = mutation({
  args: {
    incidentId: v.string(),
    assignedToUserId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const incident: any = await ctx.db.get(args.incidentId as any).catch(() => null);
    if (!incident) throw new Error("Incident not found.");
    if (String(incident.firmId) !== String(firmId)) {
      throw new Error("Not authorized: this incident belongs to a different organisation.");
    }
    await assertVmsEntitlement(ctx, firmId);

    if (incident.status === "resolved") {
      throw new Error("VALIDATION: this incident is resolved — reopen it before reassigning.");
    }

    const assignee: any = await ctx.db.get(args.assignedToUserId as any).catch(() => null);
    if (!assignee || String(assignee.firmId ?? "") !== String(firmId)) {
      throw new Error("VALIDATION: the assignee must be a user of this organisation.");
    }

    const now = Date.now();
    const actor = user.name || user.email || "Administrator";
    const assigneeName = assignee.name || assignee.email || "Team member";
    const history = await pushHistory(incident, {
      at: now,
      actor,
      action: "assigned",
      note: `Assigned to ${assigneeName}`,
    });
    await ctx.db.patch(args.incidentId as any, {
      assignedToUserId: String(assignee._id),
      assignedToName: assigneeName,
      updatedAt: now,
      history,
    });

    try {
      await ctx.db.insert("audit_logs", {
        firmId,
        actorId: String(user._id),
        actorName: actor,
        actorRole: user.role || "Admin",
        action: "assign",
        resource: "sentry_incident",
        resourceId: String(args.incidentId),
        metadata: {
          assignedToUserId: String(assignee._id),
          assignedToName: assigneeName,
          propertyId: incident.propertyId,
        },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { assignedToName: assigneeName };
  },
});
