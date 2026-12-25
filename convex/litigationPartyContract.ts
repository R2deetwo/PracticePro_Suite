/**
 * litigationPartyContract.ts — the LitigationParty contract, DEPENDENCY-FREE
 * (Round 2, D4 + D6).
 *
 * The pure half of the server contract (the validator + the array gate +
 * the schema validator), split out of litigationParties.ts so EVERY writer
 * of matters.parties can import it without an import cycle:
 *
 *   schema.ts            — the NARROW (D6): the parties field's Convex
 *                          validator is litigationPartyValidator (the typed
 *                          shape replaces the v.any() — the widen step was
 *                          implicit here: v.array(v.any()) is maximally
 *                          wide, so the recipe goes straight to
 *                          migrate→narrow);
 *   myFunctions.ts       — the createItem gate (the updateItem gate landed
 *                          in D4);
 *   matterLifecycle.ts   — the restore gate (an old archive snapshot
 *                          normalizes leniently before re-insert);
 *   contactIntegrity.ts  — the merge-sweep gate (a contact merge rewrites
 *                          parties[].contactId — the rows stay typed);
 *   litigationParties.ts — the writer (setMatterParties) + the read
 *                          (getMatterParties) + the backfill (D6).
 *
 * The shape is the client's existing interface (src/types.ts:432) — nothing
 * new invented. Pure functions + the validator only; no server imports.
 */

import { v } from "convex/values";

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

/**
 * The NARROW (D6): the Convex validator matters.parties carries from now on.
 * The normalized writer shape has contactId/capacity as null-or-string and
 * the two flags as booleans; the criminal-representative strip (Round 54)
 * drops isRepresentative/capacity on criminal matters — optional keeps both
 * writer shapes valid.
 */
export const litigationPartyValidator = v.object({
  id: v.string(),
  name: v.string(),
  contactId: v.union(v.string(), v.null()),
  role: v.string(),
  isRepresentative: v.optional(v.boolean()),
  capacity: v.union(v.string(), v.null()),
  isRepresented: v.optional(v.boolean()),
});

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

  const idCheck = cleanStringChecked(row.id, PARTY_LIMITS.id, lenient);
  if (idCheck.overLimit) {
    return { ok: false, error: `A party's id exceeds the ${PARTY_LIMITS.id}-character limit.` };
  }
  const id = idCheck.value;
  if (!id) {
    return { ok: false, error: `A party is missing its id${lenient ? " — dropped" : " (the editor assigns one)"}.` };
  }
  const nameCheck = cleanStringChecked(row.name, PARTY_LIMITS.name, lenient);
  if (nameCheck.overLimit) {
    return { ok: false, error: `Party "${id}"'s name exceeds the ${PARTY_LIMITS.name}-character limit.` };
  }
  const name = nameCheck.value;
  if (!name) {
    return { ok: false, error: `Party "${id}" is missing its name — who is on the record?` };
  }
  const roleCheck = cleanStringChecked(row.role, PARTY_LIMITS.role, lenient);
  if (roleCheck.overLimit) {
    return { ok: false, error: `Party "${name}"'s role exceeds the ${PARTY_LIMITS.role}-character limit.` };
  }
  const role = roleCheck.value;
  if (!role) {
    return { ok: false, error: `Party "${name}" is missing its role (Claimant / Defendant / Applicant / Respondent…).` };
  }
  const contactCheck = cleanStringChecked(row.contactId, PARTY_LIMITS.contactId, lenient);
  if (contactCheck.overLimit) {
    return { ok: false, error: `Party "${name}"'s contactId exceeds the ${PARTY_LIMITS.contactId}-character limit.` };
  }
  const contactId = contactCheck.value;
  const capacityCheck = cleanStringChecked(row.capacity, PARTY_LIMITS.capacity, lenient);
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

/** Lenient normalization that DROPS unfixable entries instead of failing —
 *  the migration/restore instrument: a legacy snapshot with one junk row
 *  still migrates (the good rows), the junk is counted, never invented. */
export function normalizeLitigationPartiesLenient(
  raw: unknown
): { parties: NormalizedLitigationParty[]; dropped: number } {
  if (!Array.isArray(raw)) return { parties: [], dropped: 0 };
  const parties: NormalizedLitigationParty[] = [];
  let dropped = 0;
  for (const entry of raw) {
    const check = normalizeLitigationParty(entry, { lenient: true });
    if (check.ok) parties.push(check.party);
    else dropped++;
  }
  return { parties, dropped };
}

/** Key-sorted JSON — the backfill's stability check (a row whose content is
 *  already normalized must NOT be rewritten: idempotency). */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value as object).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
    .join(",")}}`;
}
