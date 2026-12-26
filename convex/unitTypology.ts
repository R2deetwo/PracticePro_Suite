/**
 * unitTypology — the server-side typology normalisation (Atrium remediation §8).
 * ─────────────────────────────────────────────────────────────────────────
 * normaliseUnitTypology — an IDEMPOTENT, additive, non-destructive pass
 * over a firm's portfolio that stamps the two optional typology fields
 * (`accommodationType`, `block`) ONLY where the classification is
 * UNAMBIGUOUS from data the manager already recorded:
 *
 *   • a unit/row whose accommodationType is already set → skipped (never
 *     rewritten — idempotent by construction);
 *   • explicit wording in the label ("Bungalow 12B", "Detached Duplex",
 *     "Semi-Detached", "House 4", "Flat 3", "Apartment", "Penthouse",
 *     "Shop", "Office") → stamped with that type;
 *   • an explicit "Block X" segment in the label of a flat-like unit →
 *     stamped as its block (the manager WROTE it, so it is not invented);
 *   • everything else → left untouched. A legacy record with an empty
 *     Block field is NOT auto-classified as a standalone house — absence
 *     of evidence is never evidence (§8: "without inventing property
 *     classifications").
 *
 * Nothing is deleted, nothing is reassigned, no ids change. Safe to retry:
 * a second run finds every stamp already in place and skips it.
 *
 * The client-side twin is src/utils/unitTypology.ts; the grouping rule
 * (Group: Block) treats unstamped legacy rows as the honest neutral groups
 * ('Flats & Apartments — Block not set' / 'Other Units'), never as
 * standalone dwellings.
 */
import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";

const TYPE_PATTERNS: Array<[RegExp, string]> = [
  [/\bbungalow\b/i, "Bungalow"],
  [/\bdetached duplex\b/i, "Detached Duplex"],
  [/\bsemi[- ]?detached\b/i, "Semi-Detached"],
  [/\bpenthouse\b/i, "Penthouse"],
  [/\bmaisonette\b/i, "Maisonette"],
  [/\bapartment\b/i, "Apartment"],
  [/\bflats?\b/i, "Flat"],
  [/\bshop\b/i, "Shop"],
  [/\boffice\b/i, "Office"],
  [/\b(house|villa)\b/i, "House"],
];

const BLOCK_PATTERN = /\bblock\s+[a-z0-9]+\b/i;

interface Stamp {
  accommodationType?: string;
  block?: string;
}

function evidenceStamp(label: string): Stamp {
  const out: Stamp = {};
  for (const [re, type] of TYPE_PATTERNS) {
    if (re.test(label)) {
      out.accommodationType = type;
      break; // first explicit wording wins (patterns are most-specific first)
    }
  }
  const blockMatch = label.match(BLOCK_PATTERN);
  if (blockMatch) {
    const segment = blockMatch[0];
    if (/\b(flat|apartment|penthouse|maisonette)\b/i.test(label)) {
      out.block = segment.replace(/\s+/g, " ").trim();
    }
  }
  return out;
}

export const normaliseUnitTypology = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    /** Dry run — report what WOULD be stamped without writing anything. */
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
      firmId: args.firmId,
    });
    const firmId = String(caller.firmId || args.firmId);

    const props = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();

    let scanned = 0;
    let stamped = 0;
    let skipped = 0;
    const sample: Array<{ label: string; stamped: Stamp }> = [];

    for (const p of props || []) {
      const embedded: any[] = Array.isArray(p.units) ? p.units : [];

      // Embedded legacy units on a parent row.
      if (embedded.length > 0) {
        let changed = false;
        const nextUnits = embedded.map((u: any) => {
          scanned += 1;
          const label = String(u?.unitName ?? u?.name ?? "");
          if (u?.accommodationType || !label.trim()) {
            skipped += 1;
            return u;
          }
          const stamp = evidenceStamp(label);
          if (!stamp.accommodationType && !stamp.block) {
            skipped += 1;
            return u;
          }
          if (sample.length < 25) sample.push({ label, stamped: stamp });
          stamped += 1;
          changed = true;
          return { ...u, ...stamp };
        });
        if (changed && !args.dryRun) {
          await ctx.db.patch(p._id, { units: nextUnits, updatedAt: new Date().toISOString() } as any);
        }
        continue;
      }

      // Property-as-unit row: the row IS the unit.
      scanned += 1;
      const label = String((p as any).name ?? p.address ?? "");
      if ((p as any).accommodationType || !label.trim()) {
        skipped += 1;
        continue;
      }
      const stamp = evidenceStamp(label);
      if (!stamp.accommodationType && !stamp.block) {
        skipped += 1;
        continue;
      }
      if (sample.length < 25) sample.push({ label, stamped: stamp });
      stamped += 1;
      if (!args.dryRun) {
        await ctx.db.patch(p._id, { ...stamp, updatedAt: new Date().toISOString() } as any);
      }
    }

    return { scanned, stamped, skipped, dryRun: !!args.dryRun, sample };
  },
});
