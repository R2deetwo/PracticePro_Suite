import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";

/**
 * checkEmailForPortalConflict — Pre-flight security check
 * ─────────────────────────────────────────────────────────────────────────────
 * Called BEFORE creating a portal invitation. Checks if the email is already
 * registered as an internal staff member (Admin/Lawyer/Paralegal/ExternalCounsel)
 * in the specified firm. If so, the invitation must be BLOCKED to prevent
 * cross-portal session contamination.
 *
 * Returns:
 *   { hasConflict: false } — safe to proceed with invitation
 *   { hasConflict: true, role: "Admin", name: "John Doe" } — BLOCK the invitation
 *
 * SECURITY HARDENING (staff-directory oracle): this query previously ran
 * anonymously and answered "is this email a staff member of firm X, what is
 * their name and role" for ANY caller — a firm-internal directory probe.
 * It is now an internal pre-flight for the INVITE flow only: the caller
 * must be a verified staff member of the very firm they are inviting into.
 */
export const checkEmailForPortalConflict = query({
  args: {
    email: v.string(),
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let caller: any;
    try {
      caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, firmId: args.firmId });
    } catch {
      // Unauthenticated or cross-firm callers learn nothing at all.
      return { hasConflict: false };
    }

    const email = args.email.toLowerCase().trim();
    if (!email || !args.firmId) return { hasConflict: false };

    // Search for users with this email in the same firm
    const allUsers = await ctx.db.query("users").take(500);
    const matches = allUsers.filter((u: any) =>
      u.tokenIdentifier &&
      u.tokenIdentifier.toLowerCase() === email &&
      u.firmId === args.firmId
    );

    const ADMIN_ROLES = new Set(["Admin", "Lawyer", "Paralegal", "ExternalCounsel"]);
    // The caller never learns about themselves — inviting yourself to a
    // portal you already staff is reported as a plain conflict-free no-op.
    const conflictingUser = matches.find((u: any) =>
      ADMIN_ROLES.has(u.role) && String(u._id) !== String(caller._id)
    );

    if (conflictingUser) {
      return {
        hasConflict: true,
        role: conflictingUser.role,
        name: conflictingUser.name || email,
      };
    }

    return { hasConflict: false };
  },
});
