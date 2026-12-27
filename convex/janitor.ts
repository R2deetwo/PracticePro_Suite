/**
 * convex/janitor.ts — GUARDED ONE-OFF DATA JANITORIALS (internal only).
 *
 * 2026-12-28 incident cleanup: the production deployment
 * (curious-warthog-757 / convex-pink-kite) went live without its founder
 * account, and an ABANDONED UNVERIFIED signup attempt under the owner's
 * platform address (2026-12-27, never verified, never given a firm) now
 * BLOCKS the Founder APK's bootstrap signup —
 * founderMetrics.createFounderAccount refuses any email that already has a
 * users row, so the owner could not create the account that owns the
 * platform payout configuration ("Payment account not configured" at every
 * checkout).
 *
 * deleteAbandonedUnverifiedSignup removes such a row, with every guard
 * flipped to fail-closed: the row must be UNVERIFIED, must have NO firm,
 * must never have joined any firm, and must never have completed
 * onboarding. Anything else → refused. This is an INTERNAL mutation (no
 * public caller, deploy-key/CLI use only) and is safe to keep deployed for
 * future identical cleanups on fresh deployments.
 */

import { internalMutation } from "./_generated/server";
import { v } from "convex/values";

export const deleteAbandonedUnverifiedSignup = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const email = args.email.toLowerCase().trim();
    const rows = await ctx.db
      .query("users")
      .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", email))
      .collect();
    if (rows.length === 0) return { deleted: 0, reason: "no matching row" };
    let deleted = 0;
    for (const row of rows) {
      const abandoned =
        row.isVerified !== true &&
        !row.firmId &&
        (!row.joinedFirmIds || row.joinedFirmIds.length === 0) &&
        row.onboardingCompleted !== true;
      if (!abandoned) {
        continue; // fail-closed: never touch a verified or attached account
      }
      await ctx.db.delete(row._id);
      deleted += 1;
    }
    return { deleted };
  },
});
