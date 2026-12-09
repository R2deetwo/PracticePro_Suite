/**
 * ROUND 2 — Workstream D4: the LitigationParty server contract + the
 * external-counsel read linkage.
 * ─────────────────────────────────────────────────────────────────────────
 * The strict client-side contract has existed since the parties editor
 * shipped (src/types.ts:432 — `{ id, name, contactId?, role, isRepresentative?,
 * capacity?, isRepresented? }`), but the server stored `matters.parties`
 * as `v.array(v.any())` and trusted whatever the form sent (the D0 audit's
 * P1/P2). This module makes the server BELIEVE the contract:
 *
 *   `normalizeLitigationParty`   — the ONE validator for the P1 shape
 *                                  (strict for writes; a lenient mode for
 *                                  the D6 widen→migrate→narrow backfill
 *                                  that coerces legacy rows instead of
 *                                  refusing them);
 *   `normalizeLitigationParties` — the array gate (bounds + per-entry
 *                                  errors naming the offending index);
 *   `setMatterParties`           — the sanctioned writer: validates EVERY
 *                                  party server-side, strips anything the
 *                                  contract does not model, and replaces
 *                                  the array in ONE audited write;
 *   `getMatterParties`           — the visibility-filtered read with the
 *                                  external-counsel linkage: the matter's
 *                                  ACCEPTED external-counsel invites
 *                                  (minimal projection) ride with the
 *                                  read, and a party whose contact email
 *                                  matches an accepted invite on the
 *                                  matter gets counselOfRecord resolved
 *                                  READ-ONLY (never written back —
 *                                  isRepresented stays what the lawyer
 *                                  set).
 *
 * NOTHING NEW IS INVENTED: the shape is the existing client interface
 * verbatim; the external-counsel side is the EXISTING invite machinery
 * (externalCounselInvites, the Round 4 state machine) read through the
 * same firm+matter+visibility gates; the nominal complainant (Round 54)
 * is explicitly NOT a party and is never absorbed.
 *
 * The generic matter-update path (myFunctions updateItem) calls
 * `normalizeLitigationParties` on every save that carries parties — the
 * server stops trusting the form in D4; the schema narrow itself (the
 * v.any() → v.array(litigationPartyValidator) flip) is D6's.
 */

import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireFirmUser } from "./authHelpers";
import { resolveMatterAnyId, insertFirmActivity } from "./matterLifecycle";
import { loadVisibility, filterByMatter } from "./matterVisibility";

// ─── The P1 contract, server-side ───────────────────────────────────────────

/** The limits — bounded, so a party row can never become a data dump. */
export const PARTY_LIMITS = {
  id: 100,
  name: 300,
  contactId: 100,
  role: 100,
  capacity: 200,
  maxParties: 100,
} as const;

export interface NormalizedLitigationParty {
  id: string;
  name: string;
  contactId: string | null;
  role: string;
  isRepresentative: boolean;
  capacity: string | null;
  isRepresented: boolean;
}

function cleanString(value: unknown, limit: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, limit);
}

/** Strict mode refuses an over-limit field (truncation would INVENT a
 *  different role/name than the lawyer typed); lenient mode truncates. */
function cleanStringChecked(
  value: unknown,
  limit: number,
  what: string,
  lenient: boolean
): { value: string | null; overLimit: boolean } {
  if (typeof value !== "string") return { value: null, overLimit: false };
  const trimmed = value.trim();
  if (!trimmed) return { value: null, overLimit: false };
  if (!lenient && trimmed.length > limit) return { value: null, overLimit: true };
  return { value: trimmed.slice(0, limit), overLimit: false };
}

function coerceBoolean(value: unknown, lenient: boolean): boolean | "invalid" {
  if (value === undefined || value === null) return false;
  if (typeof value === "boolean") return value;
  if (lenient && typeof value === "string") {
    if (value === "true") return true;
    if (value === "false") return false;
  }
  return "invalid";
}

/**
 * The ONE validator for the P1 shape. Strict mode (writes): a party that
 * does not match the contract is an ERROR — the server never repairs a
 * write it does not trust. Lenient mode (the D6 migration): legacy junk
 * (string booleans, over-limit fields, missing contact ids) is coerced or
 * dropped, never invented.
 */
export function normalizeLitigationParty(
  raw: unknown,
  options: { lenient?: boolean } = {}
): { ok: true; party: NormalizedLitigationParty } | { ok: false; error: string } {
  const lenient = Boolean(options.lenient);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "A party must be an object with id and name." };
  }
  const row = raw as Record<string, unknown>;

  const idCheck = cleanStringChecked(row.id, PARTY_LIMITS.id, "id", lenient);
  if (idCheck.overLimit) {
    return { ok: false, error: `A party's id exceeds the ${PARTY_LIMITS.id}-character limit.` };
  }
  const id = idCheck.value;
  if (!id) {
    return { ok: false, error: `A party is missing its id${lenient ? " — dropped" : " (the editor assigns one)"}.` };
  }
  const nameCheck = cleanStringChecked(row.name, PARTY_LIMITS.name, "name", lenient);
  if (nameCheck.overLimit) {
    return { ok: false, error: `Party "${id}"'s name exceeds the ${PARTY_LIMITS.name}-character limit.` };
  }
  const name = nameCheck.value;
  if (!name) {
    return { ok: false, error: `Party "${id}" is missing its name — who is on the record?` };
  }
  const roleCheck = cleanStringChecked(row.role, PARTY_LIMITS.role, "role", lenient);
  if (roleCheck.overLimit) {
    return { ok: false, error: `Party "${name}"'s role exceeds the ${PARTY_LIMITS.role}-character limit.` };
  }
  const role = roleCheck.value;
  if (!role) {
    return { ok: false, error: `Party "${name}" is missing its role (Claimant / Defendant / Applicant / Respondent…).` };
  }
  const contactCheck = cleanStringChecked(row.contactId, PARTY_LIMITS.contactId, "contactId", lenient);
  if (contactCheck.overLimit) {
    return { ok: false, error: `Party "${name}"'s contactId exceeds the ${PARTY_LIMITS.contactId}-character limit.` };
  }
  const contactId = contactCheck.value;
  const capacityCheck = cleanStringChecked(row.capacity, PARTY_LIMITS.capacity, "capacity", lenient);
  if (capacityCheck.overLimit) {
    return { ok: false, error: `Party "${name}"'s capacity exceeds the ${PARTY_LIMITS.capacity}-character limit.` };
  }
  const capacity = capacityCheck.value;

  const repCheck = coerceBoolean(row.isRepresentative, lenient);
  if (repCheck === "invalid") {
    return { ok: false, error: `Party "${name}" has a non-boolean isRepresentative flag.` };
  }
  const representedCheck = coerceBoolean(row.isRepresented, lenient);
  if (representedCheck === "invalid") {
    return { ok: false, error: `Party "${name}" has a non-boolean isRepresented flag.` };
  }

  // Anything the contract does not model is stripped — the server does not
  // store fields it cannot validate (and MatterForm carries none today).
  return {
    ok: true,
    party: {
      id,
      name,
      contactId,
      role,
      isRepresentative: repCheck,
      capacity,
      isRepresented: representedCheck,
    },
  };
}

export function normalizeLitigationParties(
  raw: unknown,
  options: { lenient?: boolean } = {}
): { ok: true; parties: NormalizedLitigationParty[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, parties: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: "The parties must be an array of LitigationParty records." };
  }
  if (raw.length > PARTY_LIMITS.maxParties) {
    return { ok: false, error: `A matter carries at most ${PARTY_LIMITS.maxParties} parties — split complex multi-party records into capacity notes.` };
  }
  const parties: NormalizedLitigationParty[] = [];
  for (let i = 0; i < raw.length; i++) {
    const check = normalizeLitigationParty(raw[i], options);
    if (!check.ok) return { ok: false, error: `Parties[${i}]: ${check.error}` };
    parties.push(check.party);
  }
  // Duplicate party ids would make the editor's keyed updates ambiguous.
  const seen = new Set<string>();
  for (const p of parties) {
    if (seen.has(p.id)) {
      return { ok: false, error: `Duplicate party id "${p.id}" — each party needs its own id.` };
    }
    seen.add(p.id);
  }
  return { ok: true, parties };
}

// ─── setMatterParties — the sanctioned writer ───────────────────────────────

export const setMatterParties = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
    /** The FULL replacement array — validated party-by-party server-side. */
    parties: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only update parties on matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found in this firm.`);
    }
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error(
        "This matter is restricted. Only the lawyers assigned to it can update its parties."
      );
    }

    // Validate EVERY party server-side — the form's word is not trusted.
    const check = normalizeLitigationParties(args.parties);
    if (!check.ok) {
      throw new Error(check.error);
    }

    const now = new Date().toISOString();
    await ctx.db.patch(matter._id as any, {
      parties: check.parties,
      updatedAt: now,
    });

    try {
      await insertFirmActivity(ctx, {
        firmId: String(args.firmId),
        userId: String(auth.userId || ""),
        userName: String((auth.user as any).name || ""),
        action: "Updated the matter's parties",
        targetType: "Matter",
        targetId: String((matter as any).id || matter._id),
        targetName: (matter as any).title || "",
        matterId: String(args.matterId),
        metadata: {
          count: check.parties.length,
          roles: check.parties.map((p) => p.role),
          representatives: check.parties.filter((p) => p.isRepresentative).length,
        },
      });
    } catch {
      // The audit insert is the one non-blocking write.
    }

    return { success: true, count: check.parties.length, parties: check.parties };
  },
});

// ─── getMatterParties — the read with the external-counsel linkage ──────────

export interface PartyCounselLink {
  partyId: string;
  inviteId: string;
  counselName: string;
  counselFirm: string;
  roleInMatter: string | null;
}

export const getMatterParties = query({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only read parties for matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) return { parties: [], externalCounsel: [], counselLinks: [] };

    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      // Never confirm the matter exists to a caller who cannot see it.
      return { parties: [], externalCounsel: [], counselLinks: [] };
    }

    const rawParties = Array.isArray((matter as any).parties) ? (matter as any).parties : [];
    // The read normalizes LENIENTLY: a legacy row that drifted from the
    // contract is coerced for display (the D6 narrow will make the storage
    // itself typed) — never invented, junk fields dropped.
    const parties: NormalizedLitigationParty[] = [];
    for (const raw of rawParties) {
      const check = normalizeLitigationParty(raw, { lenient: true });
      if (check.ok) parties.push(check.party);
    }

    // The matter's external-counsel machinery, read-only: the ACCEPTED
    // invites on this matter (the minimal projection — name, firm, role).
    const inviteRows = (await ctx.db
      .query("externalCounselInvites")
      .withIndex("by_matter", (q: any) => q.eq("matterId", String(args.matterId)))
      .take(201)) as any[];
    const overflow = inviteRows.length > 200;
    const accepted = inviteRows
      .filter((i: any) => String(i.firmId || "") === String(args.firmId) && String(i.status || "") === "accepted")
      .slice(0, 200)
      .map((i: any) => ({
        inviteId: String(i._id),
        name: String(i.name || ""),
        firmName: String(i.firmName || ""),
        email: String(i.email || ""),
        roleInMatter: i.roleInMatter ? String(i.roleInMatter) : null,
      }));

    // The party↔counsel read join: a party whose contact email matches an
    // accepted invite on the matter is linked READ-ONLY. No write, no
    // inference about who represents whom beyond the firm's own invite
    // records — isRepresented stays exactly what the lawyer set.
    const emailToInvite = new Map<string, (typeof accepted)[number]>();
    for (const invite of accepted) {
      const email = invite.email.trim().toLowerCase();
      if (email && !emailToInvite.has(email)) emailToInvite.set(email, invite);
    }
    const counselLinks: PartyCounselLink[] = [];
    for (const party of parties) {
      if (!party.contactId) continue;
      const contact = await ctx.db.get(party.contactId as any);
      const email = String((contact as any)?.email || "").trim().toLowerCase();
      if (!email) continue;
      const invite = emailToInvite.get(email);
      if (invite) {
        counselLinks.push({
          partyId: party.id,
          inviteId: invite.inviteId,
          counselName: invite.name,
          counselFirm: invite.firmName,
          roleInMatter: invite.roleInMatter,
        });
      }
    }

    return { parties, externalCounsel: accepted, counselLinks, overflow };
  },
});
