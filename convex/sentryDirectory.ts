/**
 * sentryDirectory.ts — the STANDALONE host / resident / authorised-person
 * directory (Sentry standalone productisation Phase 2; brief §7B, audit
 * §10 item 2).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Before this module the ONLY way to bring hosts in was the roster CSV /
 * quick-add card, and resident *accounts* rode the Atrium tenant portal
 * (`portals.ts`) — a standalone Sentry organisation (no Atrium workspace, no
 * tenant portal) could import names but never manage them. This module is the
 * directory that works WITHOUT that context, REUSING the roster machinery:
 *
 *   • the rows ARE the roster rows — `tenancies` written by
 *     sentryOnboarding.importRows (source 'sentry_onboarding', null rent
 *     fields, no lease workflow). No second host table, no parallel schema.
 *   • CREATE delegates to importRows (find-by-phone contact, find-by-unit
 *     tenancy, never duplicates) — the same write path the CSV import uses.
 *   • UPDATE patches the tenancy + its linked contact in place.
 *   • DEACTIVATE / REACTIVATE flip the tenancy between the roster's 'active'
 *     and Atrium's canonical 'ended' (move_out) vocabulary, so every existing
 *     reader that asks "is this unit occupied?" answers correctly — and
 *     nothing is ever deleted (downgrade-safety: existing records, passes and
 *     history stay intact; a deactivated host simply cannot be named on a NEW
 *     pass — visitorManagement.resolveActiveHostTenancy).
 *   • SEARCH is a pure, tested filter over the directory rows.
 *
 * SCOPE GUARD (Atrium preserved): only rows the roster machinery wrote
 * (source 'sentry_onboarding') are managed here. Atrium lease tenancies —
 * with their ledgers, notices and lifecycle — are never listed, edited or
 * ended through this directory.
 *
 * Every function is admin-session only (requireFirmUser, firm-bound) and
 * runs behind the SAME Sentry entitlement gate as the rest of the product.
 * MODULE BOUNDARY: imports only shared helpers + the Sentry roster — never
 * financial/legal modules (the sentryStandalone landmark).
 */
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { normaliseNgPhone } from "./ngPhone";
import { assertVmsEntitlement, assertVmsEntitlementReadOnly } from "./visitorManagement";
import { importRows, rosterUnitKey, type ImportCounts } from "./sentryOnboarding";
import { assertCreationAllowed } from "./capacity";

/** The roster's own row marker — the only tenancies this directory manages. */
export const ROSTER_SOURCE = "sentry_onboarding";

export type DirectoryStatus = "active" | "inactive";

export interface DirectoryRow {
  _id: string;
  firmId?: string | null;
  propertyId?: string | null;
  propertyName?: string | null;
  unitKey?: string | null;
  unitName?: string | null;
  tenantName?: string | null;
  tenantPhone?: string | null;
  tenantUserId?: string | null;
  externalUnitId?: string | null;
  source?: string | null;
  status?: string | null;
  updatedAt?: string | null;
}

export interface DirectoryFilters {
  propertyId?: string;
  status?: DirectoryStatus | "all";
  q?: string;
}

export interface DirectoryHost {
  tenancyId: string;
  propertyId: string;
  propertyName: string | null;
  unitName: string | null;
  residentName: string | null;
  phone: string | null;
  externalUnitId: string | null;
  status: DirectoryStatus;
  hasPortalAccount: boolean;
  updatedAt: string | null;
}

/** The directory's status vocabulary over the tenancy status string. */
export function directoryStatusOf(tenancyStatus: string | null | undefined): DirectoryStatus {
  return String(tenancyStatus ?? "active") === "active" ? "active" : "inactive";
}

/** Day string for the end/reactivation stamps (YYYY-MM-DD, UTC). */
function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Pure directory filter — exported for unit tests and used by the query.
 *   • only roster rows (ROSTER_SOURCE) pass;
 *   • propertyId narrows to one estate;
 *   • status 'active' | 'inactive' | 'all' (default active);
 *   • q matches resident name, unit label, external unit id or phone
 *     (case-insensitive contains; phone digits compared loosely).
 * Sorted by unit label, then resident name.
 */
export function filterDirectoryRows(rows: DirectoryRow[], filters: DirectoryFilters = {}): DirectoryHost[] {
  const needle = String(filters.q ?? "").trim().toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const status = filters.status ?? "active";
  return rows
    .filter((r) => String(r?.source ?? "") === ROSTER_SOURCE)
    .filter((r) => (filters.propertyId ? String(r?.propertyId ?? "") === String(filters.propertyId) : true))
    .filter((r) => (status === "all" ? true : directoryStatusOf(r?.status) === status))
    .filter((r) => {
      if (!needle) return true;
      const name = String(r?.tenantName ?? "").toLowerCase();
      const unit = String(r?.unitName ?? r?.unitKey ?? "").toLowerCase();
      const ext = String(r?.externalUnitId ?? "").toLowerCase();
      if (name.includes(needle) || unit.includes(needle) || ext.includes(needle)) return true;
      // Phone: compare digits only so "8031" finds "+234 8031…" and vice
      // versa (the roster stores clean E.164; a legacy formatted number still
      // matches because both sides are stripped to digits).
      if (digits.length >= 4 && String(r?.tenantPhone ?? "").replace(/\D/g, "").includes(digits)) return true;
      return false;
    })
    .map((r) => ({
      tenancyId: String(r._id),
      propertyId: String(r?.propertyId ?? ""),
      propertyName: r?.propertyName ?? null,
      unitName: r?.unitName ?? r?.unitKey ?? null,
      residentName: r?.tenantName ?? null,
      phone: r?.tenantPhone ?? null,
      externalUnitId: r?.externalUnitId ?? null,
      status: directoryStatusOf(r?.status),
      hasPortalAccount: !!r?.tenantUserId,
      updatedAt: r?.updatedAt ?? null,
    }))
    .sort(
      (a, b) =>
        String(a.unitName ?? "").localeCompare(String(b.unitName ?? "")) ||
        String(a.residentName ?? "").localeCompare(String(b.residentName ?? "")),
    );
}

/** Best-effort audit row for every directory write. */
async function directoryAudit(ctx: any, firmId: string, user: any, action: string, resourceId: string, metadata: Record<string, any>) {
  try {
    await ctx.db.insert("audit_logs", {
      firmId,
      actorId: user._id,
      actorName: user.name || user.email || "",
      actorRole: user.role || "firm_user",
      action,
      resource: "sentry_host_directory",
      resourceId,
      metadata,
      timestamp: Date.now(),
    });
  } catch { /* best-effort audit */ }
}

/** Admin + firm + estate binding shared by the directory mutations. */
async function assertDirectoryContext(
  ctx: any,
  args: { firmId: string; userEmail?: string; sessionToken?: string },
  propertyId?: string,
): Promise<{ user: any; property: any | null }> {
  const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
  if (user.firmId && user.firmId !== args.firmId) {
    throw new Error("Not authorized: firm mismatch.");
  }
  await assertVmsEntitlement(ctx, args.firmId);
  let property: any = null;
  if (propertyId) {
    property = await ctx.db.get(propertyId as any).catch(() => null);
    if (!property || String(property.firmId) !== String(args.firmId)) {
      throw new Error("Estate not found in this firm — pick one of your estates.");
    }
  }
  return { user, property };
}

/** Load a roster row that belongs to this firm — or refuse. */
async function loadRosterHost(ctx: any, firmId: string, tenancyId: string): Promise<any> {
  const row: any = await ctx.db.get(tenancyId as any).catch(() => null);
  if (!row) throw new Error("That host record no longer exists.");
  if (String(row.firmId ?? "") !== String(firmId)) {
    throw new Error("That host belongs to another organisation.");
  }
  if (String(row.source ?? "") !== ROSTER_SOURCE) {
    throw new Error("Only roster hosts are managed here — this record came from a lease workflow and keeps its own lifecycle.");
  }
  return row;
}

/** The estate's ACTIVE roster unit keys (dedupe guard for a unit relabel). */
async function activeRosterUnitKeysAtProperty(
  ctx: any,
  propertyId: string,
  excludeTenancyId?: string,
): Promise<Set<string>> {
  const rows: any[] = await ctx.db
    .query("tenancies")
    .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
    .collect();
  return new Set(
    rows
      .filter((t) => String(t.status ?? "") === "active" && String(t.source ?? "") === ROSTER_SOURCE && String(t._id) !== String(excludeTenancyId ?? ""))
      .map((t) => rosterUnitKey(String(t.unitKey ?? t.unitName ?? ""))),
  );
}

/** Best-effort: keep the linked contact's name + phone in step with the host. */
async function syncHostContact(ctx: any, firmId: string, contactId: string | null | undefined, name: string, phone: string): Promise<void> {
  if (!contactId) return;
  try {
    const contact: any = await ctx.db.get(contactId);
    if (!contact || String(contact.firmId ?? "") !== String(firmId)) return;
    const patch: Record<string, string> = { updatedAt: new Date().toISOString() };
    if (name) patch.name = name;
    if (phone) patch.phone = phone;
    await ctx.db.patch(contact._id, patch);
  } catch { /* the contact is a convenience link — never blocks the host edit */ }
}

// ─── Query: the directory ─────────────────────────────────────────────────

/** List / search the standalone host directory (admin session). */
export const listSentryHosts = query({
  args: {
    firmId: v.string(),
    propertyId: v.optional(v.string()),
    status: v.optional(v.union(v.literal("active"), v.literal("inactive"), v.literal("all"))),
    q: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    // Read-only entitlement variant (queries cannot perform the expiry write).
    await assertVmsEntitlementReadOnly(ctx, args.firmId);
    const rows: any[] = await ctx.db
      .query("tenancies")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(2000);
    const hosts = filterDirectoryRows(rows, {
      propertyId: args.propertyId,
      status: args.status ?? "active",
      q: args.q,
    });
    return {
      hosts,
      total: hosts.length,
      filters: { propertyId: args.propertyId ?? null, status: args.status ?? "active", q: args.q ?? "" },
    };
  },
});

// ─── Mutation: create or update a host ────────────────────────────────────

export interface UpsertHostResult extends ImportCounts {
  success: boolean;
  mode: "created" | "updated" | "exists";
  tenancyId: string;
}

/** Create (through the roster write path) or update a host. */
export const upsertSentryHost = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    tenancyId: v.optional(v.id("tenancies")),   // present → update; absent → create
    unit: v.string(),
    residentName: v.string(),
    phone: v.string(),
    externalUnitId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<UpsertHostResult> => {
    const { user, property } = await assertDirectoryContext(ctx, args, args.propertyId);
    const propertyName = String(property?.name || property?.address || "estate");

    const unit = args.unit.trim().slice(0, 60);
    const residentName = args.residentName.trim().slice(0, 80);
    if (!unit || !residentName) {
      throw new Error("Unit and resident name are required.");
    }
    const phone = normaliseNgPhone(args.phone);
    if (!phone) {
      throw new Error(`"${args.phone}" is not a usable phone number. Use a local format (0801…) or international (+234…).`);
    }
    const externalUnitId = args.externalUnitId?.trim().slice(0, 60) || undefined;

    // ─── UPDATE ────────────────────────────────────────────────────────
    if (args.tenancyId) {
      const row = await loadRosterHost(ctx, args.firmId, args.tenancyId);
      if (String(row.propertyId ?? "") !== String(args.propertyId)) {
        throw new Error("That host lives at another estate — pick them from that estate's directory.");
      }
      const unitKey = rosterUnitKey(unit);
      // A unit relabel must not collide with another ACTIVE host's unit.
      if (unitKey !== rosterUnitKey(String(row.unitKey ?? ""))) {
        const taken = await activeRosterUnitKeysAtProperty(ctx, args.propertyId, String(row._id));
        if (taken.has(unitKey)) {
          throw new Error(`Unit ${unit} already has an active host — deactivate them first or pick another unit.`);
        }
      }
      const now = new Date().toISOString();
      await ctx.db.patch(row._id, {
        unitName: unit,
        unitKey,
        unitId: `${args.propertyId}:${unitKey}`,
        tenantName: residentName,
        tenantPhone: phone,
        externalUnitId: externalUnitId ?? row.externalUnitId ?? unitKey,
        updatedAt: now,
      });
      await syncHostContact(ctx, args.firmId, row.tenantContactId, residentName, phone);
      await directoryAudit(ctx, args.firmId, user, "update", String(row._id), {
        propertyId: args.propertyId, unit, residentName,
      });
      return {
        success: true, mode: "updated", tenancyId: String(row._id),
        rows: 1, contactsCreated: 0, contactsExisting: row.tenantContactId ? 1 : 0,
        tenanciesCreated: 0, tenanciesExisting: 1, errors: [],
      };
    }

    // ─── CREATE — the roster write path (importRows), capacity-gated like quick add.
    const fresh = !(await activeRosterUnitKeysAtProperty(ctx, args.propertyId)).has(rosterUnitKey(unit));
    if (fresh) {
      await assertCreationAllowed(ctx, args.firmId, "tenancies", { propertyId: args.propertyId });
    }
    const counts = await importRows(
      ctx, args.firmId, args.propertyId, propertyName,
      [{ unit, residentName, phone, externalUnitId: externalUnitId ?? null }],
      [],
    );
    const existing: any[] = await ctx.db
      .query("tenancies")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .collect();
    const row = existing.find(
      (t) => String(t.unitKey ?? "").toLowerCase() === rosterUnitKey(unit) && String(t.status ?? "") === "active",
    );
    const mode = counts.tenanciesCreated > 0 ? "created" : "exists";
    await directoryAudit(ctx, args.firmId, user, counts.tenanciesCreated > 0 ? "create" : "update", String(row?._id ?? ""), {
      propertyId: args.propertyId, unit, residentName, mode,
    });
    return {
      success: true, mode, tenancyId: String(row?._id ?? ""), ...counts,
      errors: counts.errors,
    };
  },
});

// ─── Mutation: deactivate / reactivate ───────────────────────────────────

/** Flip a roster host between active and inactive (never deletes). */
export const setSentryHostStatus = mutation({
  args: {
    firmId: v.string(),
    tenancyId: v.id("tenancies"),
    status: v.union(v.literal("active"), v.literal("inactive")),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await assertDirectoryContext(ctx, args);
    const row = await loadRosterHost(ctx, args.firmId, args.tenancyId);
    const current = directoryStatusOf(row.status);
    if (current === args.status) {
      return { success: true, tenancyId: String(row._id), status: current, changed: false };
    }
    const today = todayISO();
    if (args.status === "inactive") {
      // Atrium's canonical end vocabulary (move_out) so history reads stay coherent.
      await ctx.db.patch(row._id, {
        status: "ended",
        endReason: "move_out",
        endDate: today,
        endedAt: today,
        updatedAt: new Date().toISOString(),
      });
    } else {
      // Reactivation: a fresh active occupancy — the end stamps clear.
      // Capacity never blocks this: an EXISTING record is never retroactively
      // gated (doc 05 §4 rule 3); only creation is.
      await ctx.db.patch(row._id, {
        status: "active",
        endReason: undefined,
        endDate: undefined,
        endedAt: undefined,
        updatedAt: new Date().toISOString(),
      });
    }
    await directoryAudit(ctx, args.firmId, user, "update", String(row._id), {
      propertyId: row.propertyId ?? null, unitName: row.unitName ?? null, status: args.status,
    });
    return { success: true, tenancyId: String(row._id), status: args.status, changed: true };
  },
});
