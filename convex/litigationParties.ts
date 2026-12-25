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
import { query, mutation, internalMutation } from "./_generated/server";
import { requireFirmUser } from "./authHelpers";
import { resolveMatterAnyId, insertFirmActivity } from "./matterLifecycle";
import { loadVisibility, filterByMatter } from "./matterVisibility";
// ROUND 2 — D6: the pure contract lives in its own dependency-free module so
// EVERY writer of matters.parties (schema narrow, the generic paths, the
// restore, the merge sweep) can import it without a cycle.
import {
  normalizeLitigationParty,
  normalizeLitigationParties,
  normalizeLitigationPartiesLenient,
  stableStringify,
  PARTY_LIMITS,
} from "./litigationPartyContract";

// The public surface (D4) — the contract re-exported for every consumer.
export {
  normalizeLitigationParty,
  normalizeLitigationParties,
  normalizeLitigationPartiesLenient,
  stableStringify,
  PARTY_LIMITS,
};
export type { NormalizedLitigationParty } from "./litigationPartyContract";
import type { NormalizedLitigationParty } from "./litigationPartyContract";
export { litigationPartyValidator } from "./litigationPartyContract";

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

// ─── backfillMatterParties — the D6 MIGRATE step ────────────────────────────

/**
 * The one-shot parties backfill (the widen→migrate→narrow recipe's MIGRATE):
 * sweeps matters and rewrites every parties array LENIENTLY into the typed
 * shape — legacy junk (string booleans, unknown keys) coerced/stripped,
 * unfixable rows (missing id/name) DROPPED-and-counted, never invented.
 *
 * IDEMPOTENT: a row whose content is already the normalized shape is
 * detected by the key-sorted stable stringify and NOT rewritten — running
 * the backfill twice migrates zero the second time (pinned by test).
 *
 * BOUNDED: a single invocation sweeps at most `batchSize` matters (default
 * 5000); re-run until `migrated === 0` for a full sweep. Internal only (no
 * session gate — it is the deploy-time migration; firm scoping is
 * unnecessary because it normalizes rows in place, it never moves data
 * across firms).
 */
export const backfillMatterParties = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const batchSize = Math.min(Math.max(args.batchSize ?? 5000, 1), 10000);
    const rows = (await ctx.db.query("matters").take(batchSize)) as any[];

    let scanned = 0;
    let withParties = 0;
    let migrated = 0;
    let droppedRows = 0;
    const skippedMatterIds: string[] = [];

    for (const matter of rows) {
      scanned++;
      const raw = (matter as any).parties;
      if (!Array.isArray(raw)) continue;
      withParties++;
      const result = normalizeLitigationPartiesLenient(raw);
      if (result.dropped > 0) {
        droppedRows++;
        if (skippedMatterIds.length < 20) {
          skippedMatterIds.push(String((matter as any).id || matter._id));
        }
      }
      // Rewrite ONLY when the content actually changes (the stability check
      // is key-sorted, so a re-run never rewrites — idempotency).
      if (stableStringify(result.parties) !== stableStringify(raw)) {
        await ctx.db.patch(matter._id, { parties: result.parties, updatedAt: new Date().toISOString() });
        migrated++;
      }
    }

    return {
      scanned,
      withParties,
      migrated,
      droppedRows,
      skippedMatterIds,
      complete: rows.length < batchSize,
    };
  },
});
