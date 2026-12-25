/**
 * sentryPortalCore.ts — shared primitives for the /sentry portal
 * ═══════════════════════════════════════════════════════════════════════
 *
 * SENTRY PORTAL + CSO brief (2026-12-15). Everything here is
 * dependency-light ON PURPOSE: visitorManagement.ts imports the session
 * resolver from this file, so this module must never import
 * visitorManagement back (cycle). The public /sentry API surface lives in
 * sentryPortal.ts; the gate endpoints in visitorManagement.ts call the
 * resolvers below.
 *
 * THE MODEL (additive — gatehouse_accounts/gatehouse_sessions from TASK 94
 * and the Woosh stations from the Unified Pass are untouched):
 *
 *   sentry_estate_settings  one row per estate: CSO contact + rotation
 *                           schedule + in-flight CSO OTP.
 *   sentry_shifts           one row per ROTATION. The active row is the
 *                           only credential set that can sign in to
 *                           /sentry. Email identity
 *                           gatehouse.<estate-slug>.<rand>@woosh.dpdns.org
 *                           (provisioned as a Woosh inbox); password is
 *                           high-entropy, stored ONLY as PBKDF2-SHA512
 *                           (authUtils.hashPassword — the user-password
 *                           scheme, no drift); a 128-bit Shift Quick-Login
 *                           Link token is stored as sha256 only.
 *   sentry_portal_sessions  gatehouse (bound to shift) + CSO sessions.
 *                           Rotation revokes every estate row instantly.
 */
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { normaliseNgPhone } from "./ngPhone";
import { randomHex, randomInt } from "./secureRandom";
import { sha256Hex } from "./sha256";
import { estateSlugify } from "./woosh";

// ─── Constants ────────────────────────────────────────────────────────────

/** The mail domain our gatehouse identities live on (Woosh). */
export const SHIFT_EMAIL_DOMAIN = "woosh.dpdns.org";

/** Gatehouse + CSO portal sessions live for one shift-scale window. */
export const PORTAL_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/** Shift Quick-Login Links: short-lived by design (one shift at most). */
export const QUICK_LOGIN_TTL_MS = 12 * 60 * 60 * 1000;

/** The rotation schedules an admin can pick (same set the panel shows). */
export const ROTATION_SCHEDULES = ["manual", "12h", "24h", "weekly"] as const;
export type RotationSchedule = (typeof ROTATION_SCHEDULES)[number];

/** Interval length per schedule, in ms (null = manual — never auto-rotates). */
export function rotationIntervalMs(schedule: string | null | undefined): number | null {
  switch (schedule) {
    case "12h": return 12 * 60 * 60 * 1000;
    case "24h": return 24 * 60 * 60 * 1000;
    case "weekly": return 7 * 24 * 60 * 60 * 1000;
    default: return null; // 'manual' + absent
  }
}

/** Re-arm time after a rotation at `from` (null keeps it manual). */
export function nextRotationAtFor(schedule: string | null | undefined, from: number): number | null {
  const ms = rotationIntervalMs(schedule);
  return ms == null ? null : from + ms;
}

// ─── Credential material generation (pure, unit-tested) ───────────────────

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";   // no I (confusable)
const LOWER = "abcdefghijkmnpqrstuvwxyz";   // no l (confusable)
const DIGITS = "23456789";                  // no 0/1 (confusable)
const SYMBOLS = "!@#$%^&*-_=+?";            // woosh/brevo-safe, no quotes

function pick(pool: string): string {
  return pool[randomInt(pool.length)];
}

/**
 * High-entropy gatehouse shift password: 12 chars, guaranteed ≥1 upper,
 * ≥1 lower, ≥1 digit, ≥1 symbol (the brief's policy floor is 10–12; we
 * fix at 12). Drawn from crypto-secure randomness (secureRandom.rejection
 * sampling — never Math.random).
 */
export function generateShiftPassword(): string {
  const chars: string[] = [
    pick(UPPER),
    pick(LOWER),
    pick(DIGITS),
    pick(SYMBOLS),
  ];
  const all = UPPER + LOWER + DIGITS + SYMBOLS;
  while (chars.length < 12) chars.push(pick(all));
  // Fisher-Yates with the same secure integer source.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/** Policy check for the generator (and any admin-supplied override):
 * 10–72 chars, upper + lower + digit + symbol. Pure — test-pinned. */
export function shiftPasswordPolicyOk(password: string): boolean {
  if (typeof password !== "string") return false;
  if (password.length < 10 || password.length > 72) return false;
  const classes = [
    /[A-Z]/.test(password),
    /[a-z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ];
  return classes.every(Boolean);
}

/** Unguessable identity tail: [a-z0-9]{4} (e.g. `8k2m`). */
function identityTail(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 4; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/**
 * The strict identity local part:
 * `gatehouse.<estate-slug>.<random-alphanumeric>` (brief, Chunk 3).
 */
export function shiftLocalPart(estateName: string): string {
  return `gatehouse.${estateSlugify(estateName || "estate")}.${identityTail()}`;
}

/** Full identity: `gatehouse.<slug>.<rand>@woosh.dpdns.org`. */
export function shiftEmailAddress(estateName: string): string {
  return `${shiftLocalPart(estateName)}@${SHIFT_EMAIL_DOMAIN}`;
}

/** The audit label stamped on gate logs: `Shift #14 · gatehouse.chancery.8k2m`. */
export function shiftAuditLabel(shift: {
  shiftNumber: number;
  localPart: string;
} | null | undefined): string | null {
  if (!shift) return null;
  return `Shift #${shift.shiftNumber} · ${shift.localPart}`;
}

// ─── Contact normalization (CSO lookups) ───────────────────────────────────

/** Lowercased/trimmed email form. */
export function normalizeEmail(raw: string | null | undefined): string {
  return String(raw || "").trim().toLowerCase();
}

/** Digits-only phone form (E.164-ish) via the canonical NG normaliser. */
export function normalizePhone(raw: string | null | undefined): string {
  return normaliseNgPhone(raw) || "";
}

/**
 * Does a user-supplied contact (email or phone) match a stored CSO email
 * or phone? Emails compare lowercased; phones compare as normalised
 * digit strings so "+234 801…" and "0801…" are the same contact.
 */
export function contactMatches(
  supplied: string,
  storedEmail: string | null | undefined,
  storedPhone: string | null | undefined,
): boolean {
  const s = String(supplied || "").trim();
  if (!s) return false;
  const email = normalizeEmail(s);
  if (email.includes("@")) {
    if (storedEmail && normalizeEmail(storedEmail) === email) return true;
    // A CSO email may also be typed as part of a longer string — no. Exact only.
    return false;
  }
  const phone = normalizePhone(s);
  if (phone && storedPhone && normalizePhone(storedPhone) === phone) return true;
  return false;
}

// ─── Portal session resolvers ─────────────────────────────────────────────

export interface ResolvedPortalSession {
  sessionId: string;
  kind: "gatehouse" | "cso";
  firmId: string;
  propertyId: string;
  shiftId?: string;
  shiftLabel?: string;
  shiftNumber?: number;
  shiftEmail?: string;
  csoEmail?: string;
}

/**
 * Validate a presented /sentry portal token. Pure read + expiry/revocation
 * checks (no writes — safe from queries). For gatehouse sessions the
 * shift row must still be ACTIVE: a rotation kills the shift, and this
 * resolver refuses the session in the same breath.
 */
export async function resolvePortalSession(
  ctx: any,
  portalToken: string | null | undefined,
): Promise<ResolvedPortalSession | null> {
  if (!portalToken) return null;
  const session: any = await ctx.db
    .query("sentry_portal_sessions")
    .withIndex("by_token", (q: any) => q.eq("tokenHash", sha256Hex(portalToken)))
    .first();
  if (!session) return null;
  if (session.revokedAt != null && session.revokedAt <= Date.now()) return null;
  if (session.expiresAt <= Date.now()) return null;

  if (session.kind === "gatehouse") {
    const shift: any = session.shiftId
      ? await ctx.db.get(session.shiftId as any)
      : null;
    // Rotation/revoke kills the session even if the row itself wasn't
    // patched yet — the shift row is the source of truth.
    if (!shift || shift.status !== "active") return null;
    return {
      sessionId: String(session._id),
      kind: "gatehouse",
      firmId: session.firmId,
      propertyId: String(session.propertyId),
      shiftId: String(shift._id),
      shiftLabel: shiftAuditLabel(shift) ?? undefined,
      shiftNumber: shift.shiftNumber,
      shiftEmail: shift.email,
    };
  }

  return {
    sessionId: String(session._id),
    kind: "cso",
    firmId: session.firmId,
    propertyId: String(session.propertyId),
    csoEmail: session.csoEmail ?? undefined,
  };
}

/** Accept only a session of the given kind, else null. */
export async function resolvePortalSessionOfKind(
  ctx: any,
  portalToken: string | null | undefined,
  kind: "gatehouse" | "cso",
): Promise<ResolvedPortalSession | null> {
  const session = await resolvePortalSession(ctx, portalToken);
  return session && session.kind === kind ? session : null;
}

/**
 * Touch lastSeenAt for a session (mutations only — queries cannot write).
 * Best-effort, never throws.
 */
export async function touchPortalSession(ctx: any, portalToken?: string): Promise<void> {
  if (!portalToken) return;
  try {
    const session: any = await ctx.db
      .query("sentry_portal_sessions")
      .withIndex("by_token", (q: any) => q.eq("tokenHash", sha256Hex(portalToken)))
      .first();
    if (session) await ctx.db.patch(session._id, { lastSeenAt: Date.now() });
  } catch { /* best-effort */ }
}

/**
 * Revoke EVERY active portal session for an estate (rotation / revoke).
 * Caller patches rows; this only flips revokedAt. Returns the count.
 */
export async function revokeEstatePortalSessions(ctx: any, propertyId: string): Promise<number> {
  const rows: any[] = await ctx.db
    .query("sentry_portal_sessions")
    .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
    .collect();
  const now = Date.now();
  let revoked = 0;
  for (const r of rows) {
    if (r.revokedAt == null) {
      await ctx.db.patch(r._id, { revokedAt: now });
      revoked++;
    }
  }
  return revoked;
}

// ─── Session minting (internal — sentryPortal.ts actions/mutations call it) ─

/** Mint a session row; returns the plaintext token ONCE. */
export const mintPortalSession = internalMutation({
  args: {
    kind: v.union(v.literal("gatehouse"), v.literal("cso")),
    firmId: v.string(),
    propertyId: v.string(),
    shiftId: v.optional(v.string()),
    csoEmail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ token: string; expiresAt: number }> => {
    const token = randomHex(64); // 256-bit, same shape as user bearer tokens
    const now = Date.now();
    const expiresAt = now + PORTAL_SESSION_TTL_MS;
    await ctx.db.insert("sentry_portal_sessions", {
      tokenHash: sha256Hex(token),
      kind: args.kind,
      firmId: args.firmId,
      propertyId: args.propertyId,
      shiftId: args.shiftId,
      csoEmail: args.csoEmail,
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
    });
    return { token, expiresAt };
  },
});

/** Best-effort security event insert (used by login + verify failure paths). */
export async function recordSecurityEvent(
  ctx: any,
  eventType: string,
  details: Record<string, any>,
): Promise<void> {
  try {
    await ctx.db.insert("securityEvents", {
      firmId: details.firmId ?? undefined,
      eventType,
      details: JSON.stringify(details),
      timestamp: Date.now(),
    });
  } catch { /* best-effort; never blocks the caller */ }
}

/** Look up the estate's settings row (or null). */
export async function getSentryEstateSettingsRow(ctx: any, propertyId: string): Promise<any | null> {
  return await ctx.db
    .query("sentry_estate_settings")
    .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
    .first();
}

/** The estate's ACTIVE shift row (or null). */
export async function getActiveShiftRow(ctx: any, propertyId: string): Promise<any | null> {
  return await ctx.db
    .query("sentry_shifts")
    .withIndex("by_property_status", (q: any) => q.eq("propertyId", propertyId).eq("status", "active"))
    .first();
}
