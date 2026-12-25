/**
 * R13 — Session token foundation (Phase 3 of the SaaS hardening plan).
 *
 * PROBLEM being solved: the app's "session" is a plain email string in
 * localStorage. Every backend call passes `userEmail` as an argument, and
 * the backend verifies the email EXISTS — never that the caller IS that
 * person. The Convex URL is public in the JS bundle, so anyone who knows
 * a staff email can call the API as them.
 *
 * This module introduces REAL bearer sessions:
 *   - verifyLogin issues an opaque 256-bit token (crypto-secure via
 *     secureRandom) and returns it to the client.
 *   - Only the SHA-256 hash of the token is stored server-side, so a
 *     database leak does not leak usable session tokens.
 *   - validateSessionToken(token) resolves the caller's user by hashing
 *     the presented token (pure-TS sha256 — runs in queries/mutations,
 *     where node:crypto is unavailable).
 *   - Sessions expire (30 days) and are revoked on logout / on demand.
 *   - resolveCaller (callerAuth.ts) trusts a valid session first. The
 *     legacy email acceptance branch was DELETED at the Round 16 cutover:
 *     email-only identity is REJECTED (proven live by production spoof
 *     probes).
 *
 * MIGRATION WINDOW (Rounds 13→15) — CLOSED at Round 16: callers still send
 * userEmail for API-shape compatibility, but it is ignored by auth.
 * AuthContext stores the session token from login and revokes it on
 * logout. The ~165 call-site sweep to `sessionToken` completed in
 * Round 15; this module is now the only accepted identity proof.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { randomHex } from "./secureRandom";
import { sha256Hex } from "./sha256";
// Product-surface resolver (2026-12-22): the canonical product aliases live
// in the entitlement mirror. tierLimits imports ONLY the dependency-free
// sentryTiers catalogue — no import cycle with this module.
import { normalizeServerProduct } from "./tierLimits";

/** 30-day session lifetime — matches the "remember me" UX expectations. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Opaque bearer token: 64 hex chars = 256 bits of entropy from
 * crypto.randomUUID (unbiased — see secureRandom.ts). 2^256 search space
 * makes enumeration infeasible.
 */
export function generateSessionToken(): string {
  return randomHex(64);
}

/** Server-side storage form: SHA-256 hex of the token (never the token). */
export function hashSessionToken(token: string): string {
  return sha256Hex(token);
}

/** Expiry timestamp for a session created at `now`. Pure, testable. */
export function sessionExpiry(now: number): number {
  return now + SESSION_TTL_MS;
}

/**
 * Pure validation of a session row against `now`.
 * Returns the failure reason (null = valid) so both callers and tests can
 * assert exact semantics: revoked beats expired beats mismatched user.
 */
export function sessionInvalidReason(
  session: { revokedAt?: number | null; expiresAt: number; userId: string } | null | undefined,
  now: number
): "not_found" | "revoked" | "expired" | null {
  if (!session) return "not_found";
  if (session.revokedAt != null && session.revokedAt <= now) return "revoked";
  if (session.expiresAt <= now) return "expired";
  return null;
}

// ─── Convex functions ──────────────────────────────────────────────────────

/** Create a session for a verified user; returns the plaintext token ONCE. */
export const createSession = internalMutation({
  args: {
    userId: v.id("users"),
    userEmail: v.string(),
    device: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Opportunistic hygiene: cap concurrent sessions per user (keep the
    // newest — oldest are pruned). Bounded work, no full scan.
    //
    // CAP RAISED 10 → 25 (2026-09-14, "messaging stops working after a
    // while"): every fresh APK install/re-login creates a NEW session row
    // (the APK pipeline ships multiple builds a day during active
    // development, and the founder tests on several devices). At a cap of
    // 10, the 11th login silently revoked the session on the device the
    // user was actively using — every mutation then failed with
    // "Unauthenticated" (messaging "broken", test push erroring) until a
    // manual re-login. 25 concurrent sessions absorbs realistic device
    // churn while still bounding the table.
    const SESSION_SOFT_CAP = 25;
    const existing = await ctx.db
      .query("sessions")
      .withIndex("by_user", (q: any) => q.eq("userId", args.userId))
      .order("desc")
      .collect();
    const active = existing.filter((s: any) => s.revokedAt == null);
    if (active.length >= SESSION_SOFT_CAP) {
      const toRevoke = active.slice(SESSION_SOFT_CAP - 1);
      for (const s of toRevoke) {
        await ctx.db.patch(s._id, { revokedAt: Date.now() });
      }
    }

    const token = generateSessionToken();
    const now = Date.now();
    await ctx.db.insert("sessions", {
      tokenHash: hashSessionToken(token),
      userId: args.userId,
      userEmail: args.userEmail,
      device: args.device,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: sessionExpiry(now),
    });
    return { token };
  },
});

/**
 * Validate a presented session token → the resolved users-table row
 * (sensitive fields stripped), or null. PUBLIC query: it authenticates the
 * bearer, leaks nothing, and is the primitive Round 15's call-site sweep
 * will use (callers pass sessionToken; resolveCaller consumes it).
 */
export const validateSessionToken = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const user = await resolveUserBySessionToken(ctx, args.token);
    if (!user) return null;
    const { password, mfaCode, verificationCode, failedLoginAttempts, lockedUntil, recoveryCode, recoveryCodeHash, ...safe } =
      user as any;
    return safe;
  },
});

/** Shared resolver (used by this module AND callerAuth.resolveCaller).
 *\n * ACTION-SAFE (2026-09-23 ALOA audit): Convex ACTIONS have no `ctx.db` —
 * every action that authenticated via resolveCaller crashed with
 * "Cannot read properties of undefined (reading 'query')" (Brain
 * searchMemories, Rules & Forms searchKnowledge, legalRepo searchStatutes,
 * portal invites). In an action context we now route the lookup through
 * the internal query below (ctx.runQuery) instead of touching ctx.db.
 */
export async function resolveUserBySessionToken(ctx: any, token: string): Promise<any | null> {
  if (!token || typeof token !== "string") return null;
  const tokenHash = hashSessionToken(token);
  if (!ctx.db) {
    // Action context: no ctx.db — resolve via the internal query.
    return await ctx.runQuery(internal.sessions.lookupUserByTokenHash, { tokenHash });
  }
  const session = await ctx.db
    .query("sessions")
    .withIndex("by_tokenHash", (q: any) => q.eq("tokenHash", tokenHash))
    .first();
  const reason = sessionInvalidReason(session, Date.now());
  if (reason) return null;
  if (!session) return null;
  return await ctx.db.get(session.userId);
}

/**
 * Internal query — session-token → full user row, for ACTIONS (which have
 * no ctx.db). Returns the RAW user row (resolveCaller needs role/firmId);
 * never exposed publicly.
 */
export const lookupUserByTokenHash = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_tokenHash", (q: any) => q.eq("tokenHash", args.tokenHash))
      .first();
    const reason = sessionInvalidReason(session, Date.now());
    if (reason || !session) return null;
    return await ctx.db.get(session.userId);
  },
});

/** Revoke the session presented by the token (logout). Idempotent. */
export const revokeSession = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const tokenHash = hashSessionToken(args.token);
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_tokenHash", (q: any) => q.eq("tokenHash", tokenHash))
      .first();
    if (session && session.revokedAt == null) {
      await ctx.db.patch(session._id, { revokedAt: Date.now() });
    }
    return { success: true };
  },
});

/**
 * Revoke every active session for a user (password change / compromise).
 *
 * ROUND D (D4): this was a PUBLIC mutation with NO authentication — any
 * caller could force-logout ANY user by id (unauthenticated DoS on arbitrary
 * accounts). Now session-gated with two legitimate paths, mirroring the
 * R16b requireFounder convention (inlined here because founderMetrics
 * imports this module — importing requireFounder back would create a cycle):
 *   • SELF-SERVICE: the caller's own userId (password change → kill my other
 *     sessions);
 *   • PLATFORM FOUNDER: any user (the SecurityCenter suspend flow revokes
 *     the suspended user's sessions so a live bearer can't outlive the ban).
 */
export const revokeAllUserSessions = mutation({
  args: {
    userId: v.id("users"),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!args.sessionToken) {
      throw new Error("Unauthenticated: a verified session is required. Please sign in again.");
    }
    const caller: any = await resolveUserBySessionToken(ctx, args.sessionToken);
    if (!caller) {
      throw new Error("Unauthenticated: the session token is invalid, expired, or revoked. Please sign in again.");
    }
    const isSelf = String(caller._id) === String(args.userId);
    const isFounder = String(caller.role || "") === "Founder";
    if (!isSelf && !isFounder) {
      throw new Error(`Unauthorized: you may only revoke your own sessions (your role is '${caller.role || "unknown"}').`);
    }
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_user", (q: any) => q.eq("userId", args.userId))
      .collect();
    const now = Date.now();
    for (const s of sessions) {
      if (s.revokedAt == null) {
        await ctx.db.patch(s._id, { revokedAt: now });
      }
    }
    return { revoked: sessions.length };
  },
});

/**
 * internalMutation: revokeOtherSessions — password-change companion
 * (changeOwnPassword, 2026-11-19). Revokes every ACTIVE session for the
 * user EXCEPT the one matching `exceptTokenHash` (the session that just
 * proved itself by presenting the current password). A password change
 * means "somewhere I don't trust has my password" — all other logged-in
 * devices are logged out immediately.
 */
export const revokeOtherSessions = internalMutation({
  args: {
    userId: v.id("users"),
    exceptTokenHash: v.string(),
  },
  handler: async (ctx, args) => {
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_user", (q: any) => q.eq("userId", args.userId))
      .collect();
    const now = Date.now();
    let revoked = 0;
    for (const s of sessions) {
      if (s.revokedAt == null && s.tokenHash !== args.exceptTokenHash) {
        await ctx.db.patch(s._id, { revokedAt: now });
        revoked++;
      }
    }
    return { revoked };
  },
});

/** Cron: delete session rows expired > 7 days ago (post-graveyard purge). */
export const cleanupExpiredSessions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const stale = await ctx.db
      .query("sessions")
      .withIndex("by_expiresAt", (q: any) => q.lt("expiresAt", cutoff))
      .collect();
    for (const s of stale) {
      await ctx.db.delete(s._id);
    }
    return { deleted: stale.length };
  },
});

// ════════════════════════════════════════════════════════════════════════
// PRODUCT-SURFACE ACCESS RESOLVER (product-scoped PWA round, 2026-12-22)
// ════════════════════════════════════════════════════════════════════════

/**
 * THE AUTHORITATIVE PRODUCT-ACCESS VERDICT (Phase 5 of the product-scoped
 * PWA architecture).
 *
 * "Which products may THIS session open?" resolved entirely server-side
 * from trusted anchors — the bearer session (SHA-256-verified) and the
 * firm/user rows it resolves to. No client-supplied firm id, product
 * string or plan name is ever accepted: the caller identity IS the bearer;
 * the firm IS the user's firm; the product IS the firm record's product.
 *
 * Consumers:
 *   - the workspace-shell gate (ProductSurfaceGate) verifies the verdict
 *     BEFORE mounting any product workspace (after login, on session
 *     restore, after a firm switch — the query is reactive, so a firm or
 *     entitlement change re-runs it automatically);
 *   - the Sentry admin surface uses `sentry` for the standalone-org /
 *     vms-add-on admission check.
 *
 * It is a RESOLUTION, not an enforcement replacement: protected queries
 * and mutations keep their requireStaffCaller/assertSameFirm/tierLimits
 * gates. This function never grants anything — it tells the client what
 * the server already believes, so the client can refuse to mount a
 * workspace the session does not belong to.
 *
 * Return contract:
 *   null                              — invalid/expired/revoked session.
 *   { authenticated: false, reason }  — verified login row but no usable
 *                                       workspace identity (pending users,
 *                                       unverified accounts).
 *   { authenticated: true, ... }      — full verdict (see ProductSurfaceAccess).
 */
/**
 * The verdict shape (explicit — annotating the handler's return breaks the
 * type-inference cycle that would otherwise run sessions → the generated
 * api → visitorManagement → callerAuth → back into this module's own
 * in-flight const).
 */
export interface ProductSurfaceAccessVerdict {
  authenticated: true;
  userId: string;
  role: string;
  email: string | null;
  firmId: string | null;
  firmName: string | null;
  product: string | null;
  productNormalized: 'vega' | 'atrium' | 'unified' | 'sentry' | 'shortlet' | null;
  billingPlan: string;
  plan: string;
  isOnTrial: boolean;
  trialPlan: string | null;
  trialEndsAt: number | null;
  sentry: {
    entitled: boolean;
    reason: string;
    capability: boolean;
    planActive: boolean;
    addonStatus: string;
  } | null;
  resolvedAt: number;
}

export const resolveProductSurfaceAccess = query({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<ProductSurfaceAccessVerdict | { authenticated: false; reason: string } | null> => {
    const user: any = await resolveUserBySessionToken(ctx, args.token);
    if (!user) return null;

    // ── Identity sanity (mirrors AuthContext's own rejection rules) ──
    const role = String(user.role || '');
    if (!user.isVerified) {
      return { authenticated: false as const, reason: 'unverified' };
    }
    if (role === 'Pending') {
      return { authenticated: false as const, reason: 'pending' };
    }
    if (!role) {
      return { authenticated: false as const, reason: 'no_role' };
    }

    // ── Firm + product (trusted anchors ONLY — nothing caller-supplied) ──
    // (users.firmId is stored as a plain nullable string in the schema, so
    // the lookup casts to the branded id type like the rest of the codebase.)
    const firmId: string | null = user.firmId || null;
    const firm: any = firmId ? await ctx.db.get(firmId as any) : null;
    const rawProduct: string | null = (firm?.product ?? user.product ?? null) || null;
    // WP2/F-003 (Master Remediation Programme, 2026-12-25): FAIL CLOSED.
    // The historical behaviour — `normalizeServerProduct(raw) ?? (firm ?
    // 'unified' : null)` — silently converted an empty, missing or unknown
    // product into KOMPLETE ('unified') at the server resolver. That fail-
    // open default is the same defect class that showed the Atrium demo
    // organisation as Komplete. Now: an unresolved product stays null; the
    // client mirror (ProductSurfaceGate) renders the honest
    // PWA_PRODUCT_UNRESOLVED screen and never mounts a workspace identity
    // the server could not establish. A legitimately-known organisation is
    // repaired with the specifically-scoped repairFirmProduct mutation
    // (owner-triggered via the demo/repair workflow) — never mass-converted.
    const productNormalized =
      normalizeServerProduct(rawProduct) ?? null;

    // ── Trial-aware plan state (the same resolution tierLimits applies) ──
    const billingPlan = String(firm?.subscriptionPlan || 'Core');
    const trialEndsAt = firm?.trialEndsAt ?? null;
    const trialPlan = firm?.trialPlan ?? null;
    const isOnTrial = !!(trialEndsAt && trialPlan && trialEndsAt > Date.now());
    const plan = isOnTrial ? String(trialPlan) : billingPlan;

    // ── Sentry entitlement (read-only snapshot — the real VMS gate still
    //    enforces on every Sentry/visitor call; this only drives whether
    //    the Sentry surfaces may present themselves to this firm) ──
    const sentry: ProductSurfaceAccessVerdict['sentry'] = firmId
      ? await ctx.runQuery(internal.visitorManagement.resolveVmsEntitlementSnapshot, {
          firmId,
        })
      : null;

    return {
      authenticated: true as const,
      userId: user._id,
      role,
      email: user.email || null,
      firmId,
      firmName: firm?.name || null,
      product: rawProduct,
      productNormalized,
      billingPlan,
      plan,
      isOnTrial,
      trialPlan: isOnTrial ? trialPlan : null,
      trialEndsAt: isOnTrial ? trialEndsAt : null,
      sentry,
      resolvedAt: Date.now(),
    };
  },
});
