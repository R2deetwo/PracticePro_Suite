/**
 * sentryOnboarding.ts — lightweight estate onboarding (standalone plan
 * Phase 3, 2026-12-15): CSV import + quick add.
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The plan's Phase 3: "onboarding completes in minutes and ends with passes
 * live — no rent ledger, no service charge, no lease workflow touched."
 *
 *   CSV columns: unit, residentName, phone (an optional externalUnitId
 *   column carries the PMS's own unit code; without it the unit label
 *   doubles as the external id).
 *   Quick add: the manual single-entry fallback for estates with no roster
 *   file.
 *
 * WHAT EACH ROW WRITES (the minimum SentryPass needs — nothing else):
 *   • one CONTACT (the resident; find-by-phone dedupe, never duplicates),
 *   • one ACTIVE TENANCY linking estate+unit+resident, carrying
 *     externalUnitId + accessStatus 'active' (the Phase 1 sync surface).
 * NO rent amounts, NO service charge, NO lease dates, NO fees — the
 * tenancy/lease workflows in tenancyLifecycle.ts are never touched, and
 * property.units (the untyped embedded array) is never modified.
 *
 * MODULE BOUNDARY: imports only shared helpers — no financial/legal.
 */
import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { normaliseNgPhone } from "./ngPhone";
// Sentry Access (2026-12-20): standalone estates are entitlement-gated the
// same as every other Sentry surface.
import { assertVmsEntitlement } from "./visitorManagement";
// Sentry standalone productisation Phase 2 (S-ARCH-4): every creation path
// the roster owns runs through the ONE capacity choke point — estates
// (ESTATES) and units-under-management (UNITS), Sentry firms only.
import { assertCreationAllowed } from "./capacity";

// ─── Pure CSV parsing (unit-tested) ────────────────────────────────────────

export interface RosterRow {
  unit: string;
  residentName: string;
  phone: string;
  externalUnitId: string | null;
}

export interface ParseResult {
  rows: RosterRow[];
  errors: { line: number; reason: string }[];
}

/** Split one CSV line honouring double-quoted values (no escaped quotes in
 *  practice — roster files are simple; stray quotes are stripped). */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (const ch of line) {
    if (ch === '"') { inQuotes = !inQuotes; continue; }
    if (ch === "," && !inQuotes) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const HEADER_ALIASES: Record<string, keyof RosterRow | "externalUnitId"> = {
  unit: "unit",
  unitid: "unit",
  unitcode: "unit",
  unitname: "unit",
  resident: "residentName",
  residentname: "residentName",
  name: "residentName",
  phone: "phone",
  phonenumber: "phone",
  whatsapp: "phone",
  externalunitid: "externalUnitId",
  pmsunitid: "externalUnitId",
  externalid: "externalUnitId",
};

/**
 * Parse a roster CSV. Pure — injected into tests and the mutation.
 * Header row REQUIRED (case-insensitive aliases); body rows must carry
 * unit + residentName + a usable phone.
 */
export function parseRosterCsv(csv: string): ParseResult {
  const errors: ParseResult["errors"] = [];
  const rows: RosterRow[] = [];
  const lines = String(csv || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return { rows, errors: [{ line: 0, reason: "Empty file" }] };

  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const colIndex: Partial<Record<keyof RosterRow, number>> = {};
  let externalIdx: number | null = null;
  header.forEach((h, i) => {
    const mapped = HEADER_ALIASES[h];
    if (mapped === "unit" && colIndex.unit === undefined) colIndex.unit = i;
    if (mapped === "residentName" && colIndex.residentName === undefined) colIndex.residentName = i;
    if (mapped === "phone" && colIndex.phone === undefined) colIndex.phone = i;
    // The external-id column may be named externalUnitId / PMSUnitID /
    // externalId — the FIRST alias hit wins.
    if (mapped === "externalUnitId" && externalIdx === null) externalIdx = i;
  });
  if (colIndex.unit === undefined || colIndex.residentName === undefined || colIndex.phone === undefined) {
    return {
      rows,
      errors: [{ line: 1, reason: "Header must include unit, residentName and phone columns (e.g. 'unit,residentName,phone[,externalUnitId]')" }],
    };
  }

  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const unit = cells[colIndex.unit] ?? "";
    const residentName = cells[colIndex.residentName] ?? "";
    const phone = cells[colIndex.phone] ?? "";
    const externalUnitId = externalIdx !== null ? (cells[externalIdx] || "") : "";
    if (!unit || !residentName || !phone) {
      errors.push({ line: i + 1, reason: `Missing unit, residentName or phone ("${lines[i].slice(0, 60)}…")` });
      continue;
    }
    const normalizedPhone = normaliseNgPhone(phone);
    if (!normalizedPhone) {
      errors.push({ line: i + 1, reason: `"${phone}" is not a usable phone number for ${residentName}` });
      continue;
    }
    rows.push({
      unit: unit.slice(0, 60),
      residentName: residentName.slice(0, 80),
      phone: normalizedPhone,
      externalUnitId: externalUnitId ? externalUnitId.slice(0, 60) : null,
    });
  }
  return { rows, errors };
}

/** Stable synthetic unit key for tenancy dedupe: "B14" → "b14". */
export function rosterUnitKey(unit: string): string {
  return String(unit || "").trim().toLowerCase().slice(0, 60) || "unit";
}

// ─── The shared import core ────────────────────────────────────────────────
// Phase 2: exported so the standalone host directory (sentryDirectory.ts)
// reuses the EXACT roster write path — never a second copy of the row shape.

interface ImportCounts {
  rows: number;
  contactsCreated: number;
  contactsExisting: number;
  tenanciesCreated: number;
  tenanciesExisting: number;
  errors: { line: number; reason: string }[];
}

export type { ImportCounts };

/** How many roster rows would be NEW units at this property — the capacity
 *  gate counts creations, so a re-import of an existing roster (0 new) must
 *  pass even when the organisation is at its cap. Pure over the rows. */
export function countNewRosterUnits(existingUnitKeys: Set<string>, rows: RosterRow[]): number {
  const seen = new Set<string>();
  let fresh = 0;
  for (const row of rows) {
    const key = rosterUnitKey(row.unit);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!existingUnitKeys.has(key)) fresh++;
  }
  return fresh;
}

async function activeUnitKeysAtProperty(ctx: any, propertyId: string): Promise<Set<string>> {
  const existing: any[] = await ctx.db
    .query("tenancies")
    .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
    .collect();
  return new Set(
    existing
      .filter((t) => t.status === "active" && String(t.unitKey))
      .map((t) => String(t.unitKey).toLowerCase()),
  );
}

export async function importRows(
  ctx: any,
  firmId: string,
  propertyId: string,
  propertyName: string,
  rows: RosterRow[],
  parseErrors: { line: number; reason: string }[],
): Promise<ImportCounts> {
  const now = new Date().toISOString();
  const counts: ImportCounts = {
    rows: rows.length,
    contactsCreated: 0,
    contactsExisting: 0,
    tenanciesCreated: 0,
    tenanciesExisting: 0,
    errors: [...parseErrors],
  };

  for (const row of rows) {
    // 1. Find-or-create the resident CONTACT by phone (never duplicates).
    //    H-5 FIX (Sentry Access, 2026-12-20): the phone match is scoped to
    //    THIS firm — previously the by_phone lookup matched ANY firm's
    //    contact, silently linking another customer's resident row into
    //    this estate's tenancy (cross-tenant PII). A same-phone contact
    //    under a different firm no longer matches; this firm gets its own
    //    contact row (roster re-import stays idempotent per firm).
    const phoneMatches: any[] = await ctx.db
      .query("contacts")
      .withIndex("by_phone", (q: any) => q.eq("phone", row.phone))
      .collect();
    let contact: any = phoneMatches.find(
      (c) => String(c.firmId ?? "") === String(firmId),
    ) ?? null;
    if (!contact) {
      const contactId = await ctx.db.insert("contacts", {
        firmId,
        name: row.residentName,
        phone: row.phone,
        contactType: "Resident",
        category: "Resident",
        createdAt: now,
        updatedAt: now,
      });
      contact = await ctx.db.get(contactId);
      counts.contactsCreated++;
    } else {
      counts.contactsExisting++;
    }

    // 2. Find-or-create the ACTIVE tenancy for (estate, unit label). The
    //    dedupe key is the normalized label — re-importing the same roster
    //    never duplicates. externalUnitId (the PMS code) rides the row for
    //    the Phase 1 sync surface; accessStatus starts 'active'.
    const unitKey = rosterUnitKey(row.unit);
    const existing: any[] = await ctx.db
      .query("tenancies")
      .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
      .collect();
    const already = existing.find(
      (t) => String(t.unitKey).toLowerCase() === unitKey && t.status === "active",
    );
    if (already) {
      counts.tenanciesExisting++;
      // Still keep the contact linkage + PMS id fresh on re-import.
      await ctx.db.patch(already._id, {
        tenantContactId: already.tenantContactId ?? (contact ? String(contact._id) : null),
        externalUnitId: row.externalUnitId ?? already.externalUnitId ?? undefined,
        updatedAt: now,
      });
      continue;
    }

    await ctx.db.insert("tenancies", {
      firmId,
      propertyId,
      propertyName,
      unitId: `${propertyId}:${unitKey}`,
      unitKey,
      unitName: row.unit,
      tenantId: null,
      tenantUserId: null,
      tenantContactId: contact ? String(contact._id) : null,
      tenantName: row.residentName,
      tenantPhone: row.phone,
      tenantEmail: contact?.email ?? null,
      status: "active",
      startDate: null,
      endDate: null,
      rentAmount: null,
      paymentFrequency: null,
      cautionDeposit: null,
      legalFee: null,
      agencyFee: null,
      notes: null,
      source: "sentry_onboarding",
      idempotencyKey: null,
      // The Phase 1 external-sync surface:
      externalUnitId: row.externalUnitId ?? unitKey,
      accessStatus: "active",
      createdAt: now,
      updatedAt: now,
    });
    counts.tenanciesCreated++;
  }
  return counts;
}

/** CSV import (admin session). Accepts the raw file text. */
export const importEstateRoster = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    csv: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<ImportCounts & { success: boolean }> => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property || String(property.firmId) !== String(args.firmId)) {
      throw new Error("Estate not found in this firm — pick one of your estates.");
    }

    const parsed = parseRosterCsv(args.csv);
    if (parsed.rows.length === 0 && parsed.errors.length > 0) {
      return {
        success: false,
        rows: 0, contactsCreated: 0, contactsExisting: 0,
        tenanciesCreated: 0, tenanciesExisting: 0,
        errors: parsed.errors,
      };
    }
    // Capacity (Phase 2): the import may create MANY units in one call — the
    // gate receives the number of NEW units (re-imports of existing rows are
    // not creations and never trip the cap).
    const newUnits = countNewRosterUnits(await activeUnitKeysAtProperty(ctx, args.propertyId), parsed.rows);
    await assertCreationAllowed(ctx, args.firmId, "tenancies", { propertyId: args.propertyId }, newUnits);
    const counts = await importRows(
      ctx,
      args.firmId,
      args.propertyId,
      String(property.name || property.address || "estate"),
      parsed.rows,
      parsed.errors,
    );
    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "create",
        resource: "sentry_onboarding_csv",
        resourceId: args.propertyId,
        metadata: { ...counts, propertyId: args.propertyId },
        timestamp: Date.now(),
      });
    } catch { /* best-effort audit */ }
    return { success: counts.errors.length === 0, ...counts };
  },
});

/** Quick add — the manual single-entry fallback (no roster file needed). */
export const quickAddResident = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    unit: v.string(),
    residentName: v.string(),
    phone: v.string(),
    externalUnitId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<ImportCounts & { success: boolean }> => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property || String(property.firmId) !== String(args.firmId)) {
      throw new Error("Estate not found in this firm — pick one of your estates.");
    }

    const phone = normaliseNgPhone(args.phone);
    if (!phone) {
      throw new Error(`"${args.phone}" is not a usable phone number. Use a local format (0801…) or international (+234…).`);
    }
    if (!args.unit.trim() || !args.residentName.trim()) {
      throw new Error("Unit and resident name are required.");
    }
    // Capacity (Phase 2): one unit per call; an existing unit (dedupe) is not
    // a creation, so the gate only runs when the unit label is fresh.
    if (!(await activeUnitKeysAtProperty(ctx, args.propertyId)).has(rosterUnitKey(args.unit))) {
      await assertCreationAllowed(ctx, args.firmId, "tenancies", { propertyId: args.propertyId });
    }

    const counts = await importRows(
      ctx,
      args.firmId,
      args.propertyId,
      String(property.name || property.address || "estate"),
      [{
        unit: args.unit.trim().slice(0, 60),
        residentName: args.residentName.trim().slice(0, 80),
        phone,
        externalUnitId: args.externalUnitId?.trim().slice(0, 60) || null,
      }],
      [],
    );
    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "create",
        resource: "sentry_onboarding_quick_add",
        resourceId: args.propertyId,
        metadata: { ...counts, unit: args.unit, residentName: args.residentName },
        timestamp: Date.now(),
      });
    } catch { /* best-effort audit */ }
    return { success: counts.errors.length === 0, ...counts };
  },
});

// ─── SENTRY ACCESS (2026-12-20): the standalone estate journey ────────────
// Before this mutation, an estate could ONLY come into existence through
// the Atrium property pipeline (myFunctions.createItem) — a standalone
// Sentry customer had no way to create their first estate without walking
// an Atrium flow. createSentryEstate is the Sentry-owned entry point: a
// firm with the Sentry entitlement can stand up an estate in one call.
//
// WHAT IT WRITES (the minimum — nothing else):
//   • one `properties` row (the shared estate table — NO duplicated
//     schema): name, optional address, status 'active', category 'Estate'.
//     NO rent, NO service charge, NO ownership/lease fields.
//   • one `sentry_estate_settings` row (estateName + slug) so the CSO
//     portal, rotation sweep and gate logs work immediately.
// Units/residents follow via importEstateRoster / quickAddResident.
export const createSentryEstate = mutation({
  args: {
    firmId: v.string(),
    estateName: v.string(),
    address: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ propertyId: string; estateName: string }> => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    // Every other Sentry surface requires the entitlement — so does the
    // one that creates estates (a firm without Sentry cannot mint estates).
    await assertVmsEntitlement(ctx, args.firmId);

    const estateName = args.estateName.trim().slice(0, 100);
    if (estateName.length < 2) {
      throw new Error("Give the estate a name (at least 2 characters).");
    }
    const address = args.address?.trim().slice(0, 300) || undefined;
    const slug =
      estateName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "estate";

    // One settings row per estate is the engine's invariant (unique by
    // propertyId) — guard against double-submit creating two estates for
    // the same firm + name (best-effort: names are not globally unique,
    // but an exact firm+name pair is a double-click, not a portfolio).
    const existingRows: any[] = await ctx.db
      .query("sentry_estate_settings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const duplicate = existingRows.find(
      (r) => String(r.estateName ?? "").toLowerCase() === estateName.toLowerCase(),
    );
    if (duplicate) {
      return { propertyId: String(duplicate.propertyId), estateName };
    }

    // Capacity (Phase 2, S-ARCH-4): the ESTATES code — a double-submit above
    // never reaches here, so the gate counts genuine creations only.
    await assertCreationAllowed(ctx, args.firmId, "properties", { category: "Estate" });

    const now = Date.now();
    const propertyId = await ctx.db.insert("properties", {
      firmId: args.firmId,
      name: estateName,
      address,
      // Estate display copy rides `description` too (the long-standing
      // convention where estate names lived before the name field existed).
      description: estateName,
      category: "Estate",
      propertyType: "gated_estate",
      status: "active",
      // The Sentry estate envelope: no rentalDetails, no units array, no
      // owner/landlord/tenant links, no money fields.
      rentalDetails: undefined,
      numberOfUnits: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    } as any);

    await ctx.db.insert("sentry_estate_settings", {
      firmId: args.firmId,
      propertyId,
      estateName,
      estateSlug: slug,
      createdAt: now,
      updatedAt: now,
    });

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "create",
        resource: "sentry_estate_create",
        resourceId: propertyId,
        metadata: { propertyId, estateName, address: address ?? null },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { propertyId, estateName };
  },
});
