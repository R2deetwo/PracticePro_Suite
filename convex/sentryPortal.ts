/**
 * sentryPortal.ts — the /sentry portal API (CSO brief, 2026-12-15)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The standalone SentryPass Portal: a public route (/sentry, linked from
 * the Atrium landing page ONLY) where gatehouse guards and the estate's
 * Chief Security Officer sign in — never into the firm/property admin
 * workspace. Three doors:
 *
 *   1. GATEHOUSE email + password — the rotating identity
 *      gatehouse.<estate-slug>.<rand>@woosh.dpdns.org (provisioned as a
 *      Woosh inbox) with a high-entropy password re-generated on every
 *      rotation. Ideal for shared gate tablets/PCs and audit trails.
 *   2. SHIFT QUICK-LOGIN LINK — /sentry?quick=<128-bit token>, minted by
 *      the CSO/admin, time-bound (12h), strictly scoped to one estate +
 *      one shift, and invalidated THE INSTANT credentials cycle.
 *   3. CSO — the registered CSO's email/phone → 6-digit OTP (shared
 *      login-code rules from codeVerification.ts) → CSO Security View.
 *
 * ROTATION (manual "Cycle now", CSO "Rotate", or the hourly schedule
 * sweep) — rotateSentryShiftInternal:
 *     preRotate   (mutation) revoke old shift + ALL estate portal
 *                 sessions, supersede stale 'provisioning' rows, insert
 *                 the new row (provisioning) with the fresh identity
 *     action      generate password (policy-pinned) + quick-login token,
 *                 PBKDF2-hash the password (authUtils — the user-password
 *                 scheme), create the Woosh inbox
 *     finalize    (mutation) stamp hash + quick token + status active,
 *                 re-arm nextRotationAt
 *     dispatch    email the credentials to the gatehouse inbox (Brevo →
 *                 the Woosh identity — the automated verification leg
 *                 long-polls and confirms arrival) + to the CSO, with a
 *                 best-effort WhatsApp heads-up to the CSO's phone.
 *
 * NON-ENUMERATION (Chunk 5.3): requestCsoOtp and
 * requestCurrentShiftCredentials ALWAYS return the same confirmation
 * shape whether or not the contact belongs to a registered CSO — an
 * outsider probing contacts learns nothing, and both paths are
 * rate-limited per contact.
 *
 * LEAST PRIVILEGE: sentry_portal_sessions tokens are accepted ONLY by
 * this module + the gate endpoints in visitorManagement.ts (verify /
 * check-in / check-out / estate gate log). Nothing in the admin
 * workspace resolves them.
 */
import { action, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { checkRateLimit } from "./securityHelpers";
import { randomHex, numericCode } from "./secureRandom";
import { sha256Hex } from "./sha256";
import { isCodeExpired, normalizeCode, wrongCodeMessage, CODE_TTL_MS } from "./codeVerification";
import { assertVmsEntitlement, assertSentryTierFeature, sentryTierRetentionMax } from "./visitorManagement";
// Sentry Access (2026-12-20): per-estate integration secrets + outbound
// webhook SSRF guard (pure helpers — no financial/legal imports).
import {
  assertSafeOutboundWebhookUrl,
  generateEstateSyncSecret,
  looksLikeSyncSecret,
} from "./sentrySyncSecurity";
import {
  createWooshInbox,
  listWooshMessages,
  readWooshMessage,
  clearWooshInbox,
  wooshConfigured,
} from "./woosh";
import {
  PORTAL_SESSION_TTL_MS,
  QUICK_LOGIN_TTL_MS,
  ROTATION_SCHEDULES,
  contactMatches,
  generateShiftPassword,
  getActiveShiftRow,
  getSentryEstateSettingsRow,
  mintPortalSession,
  nextRotationAtFor,
  normalizeEmail,
  normalizePhone,
  recordSecurityEvent,
  resolvePortalSession,
  revokeEstatePortalSessions,
  shiftAuditLabel,
  shiftEmailAddress,
  shiftLocalPart,
  touchPortalSession,
} from "./sentryPortalCore";

// ─── Small shared helpers ─────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Handler return shapes — explicit annotations break the TS7022
 *  self-reference cycle (this module calls internal.sentryPortal.* whose
 *  generated type includes this module; same cure as mintPortalSession). */
export interface PortalSignInResult {
  portalToken: string;
  kind: "gatehouse" | "cso";
  estate: { propertyId: string; estateName: string | null };
  shift?: { number: number; label: string | null; email: string; issuedAt: number };
  expiresAt: number;
}

export interface RotationResult {
  shiftId: string;
  shiftNumber: number;
  email: string;
  localPart: string;
  password: string;
  quickLoginToken: string;
  quickLoginLink: string;
  quickLoginExpiresAt: number;
  revokedSessions: number;
  schedule: string;
  nextRotationAt: number | null;
}

function quickLinkFor(origin: string, token: string): string {
  const base = (origin || "").replace(/\/+$/, "");
  return base ? `${base}/sentry?quick=${token}` : `/sentry?quick=${token}`;
}

/** Never-leaky confirmation copy (identical whether or not anything sent). */
const NON_ENUMERATING_CONFIRMATION =
  "If this contact belongs to a registered Chief Security Officer, the current shift sign-in details have been sent to their verified email. Check the inbox (and spam) shortly.";

function passwordHintFor(password: string | null | undefined): string | null {
  if (!password || password.length < 6) return null;
  return `${password.slice(0, 2)}••••${password.slice(-2)} (${password.length} chars)`;
}

// ─── Internal lookups for ACTION contexts (no ctx.db there) ───────────────

/** Resolve a portal session token from an action. */
export const resolvePortalSessionQuery = internalQuery({
  args: { portalToken: v.string() },
  handler: async (ctx, args) => {
    return await resolvePortalSession(ctx, args.portalToken);
  },
});

/** Active shift row by identity email (login path, internal only). */
export const lookupActiveShiftByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("sentry_shifts")
      .withIndex("by_email", (q: any) => q.eq("email", normalizeEmail(args.email)))
      .filter((q: any) => q.eq(q.field("status"), "active"))
      .first();
  },
});

/** ACTION-SAFE lookups (actions have no ctx.db — same pattern as
 *  sessions.lookupUserByTokenHash). */
export const lookupEstateSettingsQuery = internalQuery({
  args: { propertyId: v.string() },
  handler: async (ctx, args) => getSentryEstateSettingsRow(ctx, args.propertyId),
});

export const lookupActiveShiftQuery = internalQuery({
  args: { propertyId: v.string() },
  handler: async (ctx, args) => getActiveShiftRow(ctx, args.propertyId),
});

export const lookupShiftByIdQuery = internalQuery({
  args: { shiftId: v.string() },
  handler: async (ctx, args) => ctx.db.get(args.shiftId as any),
});

export const lookupPropertyQuery = internalQuery({
  args: { propertyId: v.string() },
  handler: async (ctx, args) => ctx.db.get(args.propertyId as any),
});

/** Security event insert from action contexts. */
export const noteSentrySecurityEvent = internalMutation({
  args: { eventType: v.string(), details: v.optional(v.any()) },
  handler: async (ctx, args) => {
    await recordSecurityEvent(ctx, args.eventType, args.details ?? {});
  },
});

// ═══ PUBLIC: GATEHOUSE SIGN-IN ═══════════════════════════════════════════

/**
 * Gatehouse email + password sign-in (ACTION — PBKDF2 verification needs
 * Node). Rate-limited per email (10 / 10 min); failures record
 * securityEvents with no password echo; the response is identical for
 * unknown email and wrong password (no account enumeration).
 */
export const sentryPortalLogin = action({
  args: {
    email: v.string(),
    password: v.string(),
  },
  handler: async (ctx, args): Promise<PortalSignInResult> => {
    const email = normalizeEmail(args.email);
    if (!EMAIL_RE.test(email)) {
      throw new Error("Enter the gatehouse sign-in email (gatehouse.<estate>.<random>@woosh.dpdns.org).");
    }
    if (!args.password || args.password.length < 6) {
      throw new Error("Enter the shift password.");
    }

    const allowed = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: `sentry-login:${email}`,
      maxRequests: 10,
      windowMs: 10 * 60 * 1000,
    });
    if (!allowed) {
      throw new Error("Too many sign-in attempts. Please wait a few minutes and try again.");
    }

    const shift: any = await ctx.runQuery(internal.sentryPortal.lookupActiveShiftByEmail, { email });
    if (!shift || shift.status !== "active") {
      await ctx.runMutation(internal.sentryPortal.noteSentrySecurityEvent, {
        eventType: "sentry_portal_login_failed",
        details: { email, stage: "unknown_identity", propertyId: shift?.propertyId ?? null },
      });
      throw new Error("Invalid sign-in email or password. If credentials were just rotated, use the newest set.");
    }

    const verified = await ctx.runAction(internal.authUtils.verifyPassword, {
      password: args.password,
      storedHash: shift.passwordHash,
    });
    if (!verified?.valid) {
      await ctx.runMutation(internal.sentryPortal.noteSentrySecurityEvent, {
        eventType: "sentry_portal_login_failed",
        details: { email, stage: "wrong_password", propertyId: shift.propertyId },
      });
      throw new Error("Invalid sign-in email or password. If credentials were just rotated, use the newest set.");
    }

    const minted = await ctx.runMutation(internal.sentryPortalCore.mintPortalSession, {
      kind: "gatehouse",
      firmId: shift.firmId,
      propertyId: String(shift.propertyId),
      shiftId: String(shift._id),
    });
    return {
      portalToken: minted.token,
      kind: "gatehouse" as const,
      estate: {
        propertyId: String(shift.propertyId),
        estateName: shift.estateName ?? null,
      },
      shift: {
        number: shift.shiftNumber,
        label: shiftAuditLabel(shift),
        email: shift.email,
        issuedAt: shift.createdAt,
      },
      expiresAt: minted.expiresAt,
    };
  },
});

/**
 * Shift Quick-Login Link sign-in (/sentry?quick=<token>). MUTATION — the
 * token is validated by SHA-256 lookup, no Node needed. The link lives
 * for its TTL, stays scoped to the one shift, and dies the instant that
 * shift is rotated out (the row flips status → resolvePortalSession
 * refuses every session bound to it).
 */
export const sentryQuickLogin = mutation({
  args: { quickToken: v.string() },
  handler: async (ctx, args): Promise<PortalSignInResult> => {
    const token = String(args.quickToken || "").trim();
    if (!token || token.length < 16) {
      throw new Error("This quick-login link is incomplete — open the full link the CSO sent you.");
    }
    const allowed = await checkRateLimit(ctx, `sentry-quick:${sha256Hex(token).slice(0, 16)}`, 20, 60_000);
    if (!allowed) {
      throw new Error("Too many attempts from this link. Please wait a moment.");
    }
    const shift: any = await ctx.db
      .query("sentry_shifts")
      .withIndex("by_quick_token", (q: any) => q.eq("quickLoginTokenHash", sha256Hex(token)))
      .first();
    if (!shift || shift.status !== "active") {
      await recordSecurityEvent(ctx, "sentry_quick_login_failed", {
        stage: "unknown_or_rotated_link",
      });
      throw new Error("This quick-login link has been rotated out. Ask the CSO for the current shift link.");
    }
    if (!shift.quickLoginExpiresAt || shift.quickLoginExpiresAt <= Date.now()) {
      await recordSecurityEvent(ctx, "sentry_quick_login_failed", {
        stage: "expired_link",
        propertyId: shift.propertyId,
      });
      throw new Error("This quick-login link has expired. Ask the CSO to re-send it.");
    }

    const minted = await ctx.runMutation(internal.sentryPortalCore.mintPortalSession, {
      kind: "gatehouse",
      firmId: shift.firmId,
      propertyId: String(shift.propertyId),
      shiftId: String(shift._id),
    });
    return {
      portalToken: minted.token,
      kind: "gatehouse" as const,
      estate: {
        propertyId: String(shift.propertyId),
        estateName: shift.estateName ?? null,
      },
      shift: {
        number: shift.shiftNumber,
        label: shiftAuditLabel(shift),
        email: shift.email,
        issuedAt: shift.createdAt,
      },
      expiresAt: minted.expiresAt,
    };
  },
});

// ═══ PUBLIC: CSO OTP LOGIN (non-enumerating) ═════════════════════════════

/** Find the estate settings row matching a supplied email/phone contact. */
async function findSettingsByContact(ctx: any, contact: string): Promise<any | null> {
  const raw = String(contact || "").trim();
  if (!raw) return null;
  if (raw.includes("@")) {
    const email = normalizeEmail(raw);
    return await ctx.db
      .query("sentry_estate_settings")
      .withIndex("by_cso_email", (q: any) => q.eq("csoEmail", email))
      .first();
  }
  // Phone: settings rows are few (one per estate using the portal) — a
  // bounded scan + normalised comparison (no PII beyond the boolean match).
  const rows: any[] = await ctx.db.query("sentry_estate_settings").take(200);
  const phone = normalizePhone(raw);
  return rows.find((r) => r.csoPhone && phone && normalizePhone(r.csoPhone) === phone) ?? null;
}

/**
 * Request a CSO login code. ALWAYS returns the same confirmation shape
 * (non-enumerating); the code is only generated + emailed when the
 * contact matches a registered CSO. 3 requests per contact per hour.
 */
export const requestCsoOtp = mutation({
  args: { contact: v.string() },
  handler: async (ctx, args) => {
    const raw = String(args.contact || "").trim();
    const key = `sentry-cso-otp:${normalizeEmail(raw.includes("@") ? raw : normalizePhone(raw)) || raw.toLowerCase()}`;
    const allowed = await checkRateLimit(ctx, key, 3, 60 * 60 * 1000);
    if (!allowed) {
      throw new Error("Too many code requests. Please wait an hour and try again.");
    }

    const settings = await findSettingsByContact(ctx, raw);
    if (settings?.csoEmail) {
      const otp = numericCode(6);
      const now = Date.now();
      await ctx.db.patch(settings._id, {
        csoOtpHash: sha256Hex(otp),
        csoOtpIssuedAt: now,
        csoOtpAttempts: 0,
        csoOtpContact: normalizeEmail(settings.csoEmail),
        updatedAt: now,
      });
      // WP14B (Master Remediation Programme, 2026-12-25): DEMO-SCOPED OTP
      // SINK. When the CSO contact belongs to a DEMO organisation
      // (settings.demoEnvironment — the demo provisioning system's isolation
      // marker), the generated code is ALSO written to demo_otp_handoffs so
      // the owner/test interface can read it (the synthetic .pp-suite.test
      // contacts have no real mailbox). Expiry, single-use verification and
      // rate limiting remain governed ENTIRELY by the canonical machinery
      // above — the sink is a read-only mirror, never an alternate door.
      // REAL customer OTPs never enter the sink: the demo-environment check
      // runs first, and a write failure must never affect the real flow.
      try {
        const demoFirmId = settings.firmId ? String(settings.firmId) : "";
        if (demoFirmId && String(settings.csoEmail || "").endsWith(".pp-suite.test")) {
          const isDemo = await ctx.runQuery(internal.demoProvisioning.isDemoScopedFirm, {
            firmId: demoFirmId,
          });
          if (isDemo) {
            await ctx.runMutation(internal.demoProvisioning.writeDemoOtpHandoff, {
              firmId: demoFirmId,
              email: normalizeEmail(settings.csoEmail),
              code: otp,
              purpose: "cso-otp-login",
              ttlMs: 10 * 60 * 1000, // mirrors the 10-minute validity the email promises
            });
          }
        }
      } catch (sinkErr: any) {
        // The sink is best-effort test infrastructure — never blocks the
        // real OTP delivery, and its failure is logged, not surfaced.
        console.warn("[requestCsoOtp] demo OTP sink write failed:", sinkErr?.message);
      }
      await ctx.scheduler.runAfter(0, internal.sentryPortal.emailCsoOtp, {
        propertyId: settings.propertyId,
        estateName: settings.estateName ?? "your estate",
        csoEmail: settings.csoEmail,
        csoName: settings.csoName ?? "",
        firmId: settings.firmId ?? "",
        otp,
      });
    }
    // Unknown contact: nothing sent — identical response (no enumeration).
    return { dispatched: true, message: "If this contact belongs to a registered Chief Security Officer, a 6-digit code has been sent to their email. It is valid for 10 minutes." };
  },
});

/** The OTP email leg (Brevo; scheduled so the mutation returns instantly). */
export const emailCsoOtp = internalAction({
  args: {
    propertyId: v.string(),
    estateName: v.string(),
    csoEmail: v.string(),
    csoName: v.optional(v.string()),
    firmId: v.optional(v.string()),
    otp: v.string(),
  },
  handler: async (ctx, args) => {
    const bodyText = [
      `SENTRYPASS PORTAL — SECURITY CODE`,
      ``,
      `Estate: ${args.estateName}`,
      ``,
      `Your code: ${args.otp}`,
      ``,
      `It is valid for 10 minutes. Enter it on the SentryPass Portal sign-in`,
      `screen (CSO tab) to open the CSO Security View.`,
      ``,
      `If you did not request this code, ignore this email — no action was taken.`,
    ].join("\n");
    const htmlContent = `<pre style="font-family:ui-monospace,monospace;font-size:14px">${bodyText
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;
    try {
      const email = await ctx.runAction(internal.communications.sendEmailCore, {
        to: args.csoEmail,
        subject: `SentryPass security code — ${args.estateName}`,
        htmlContent,
        firmId: args.firmId ?? "",
      });
      await ctx.runMutation(internal.sentryPortal.markCsoOtpDelivery, {
        propertyId: args.propertyId,
        status: email?.success ? "sent" : `failed: ${String(email?.error || "brevo send failed").slice(0, 120)}`,
      });
    } catch (err: any) {
      await ctx.runMutation(internal.sentryPortal.markCsoOtpDelivery, {
        propertyId: args.propertyId,
        status: `failed: ${String(err?.message || err).slice(0, 120)}`,
      });
    }
  },
});

export const markCsoOtpDelivery = internalMutation({
  args: { propertyId: v.string(), status: v.string() },
  handler: async (ctx, args) => {
    const settings = await getSentryEstateSettingsRow(ctx, args.propertyId);
    if (settings) {
      await ctx.db.patch(settings._id, { csoDeliveryStatus: args.status, updatedAt: Date.now() });
    }
  },
});

/**
 * Verify the CSO OTP → mint a CSO session. Failure copy comes from the
 * shared login-code rules (codeVerification.wrongCodeMessage — the same
 * semantics users see elsewhere); 5 wrong attempts burn the code.
 */
export const verifyCsoOtp = mutation({
  args: { contact: v.string(), code: v.string() },
  handler: async (ctx, args): Promise<PortalSignInResult> => {
    const raw = String(args.contact || "").trim();
    const allowed = await checkRateLimit(ctx, `sentry-cso-verify:${raw.toLowerCase().slice(0, 64)}`, 10, 10 * 60 * 1000);
    if (!allowed) {
      throw new Error("Too many attempts. Please wait a few minutes and try again.");
    }

    const settings = await findSettingsByContact(ctx, raw);
    const issuedAt = settings?.csoOtpIssuedAt ?? null;
    const expired = isCodeExpired(issuedAt, Date.now());
    const candidate = sha256Hex(normalizeCode(args.code));

    if (!settings || !settings.csoOtpHash || expired || (settings.csoOtpAttempts ?? 0) >= 5) {
      // Unknown contact / no code / burned code: same copy as a wrong code
      // (never reveals WHICH leg failed).
      if (settings?.csoOtpHash) {
        await recordSecurityEvent(ctx, "sentry_cso_otp_failed", {
          propertyId: settings.propertyId,
          stage: expired ? "expired" : "attempts_exhausted",
        });
      }
      throw new Error(wrongCodeMessage(expired));
    }

    if (candidate !== settings.csoOtpHash) {
      await ctx.db.patch(settings._id, {
        csoOtpAttempts: (settings.csoOtpAttempts ?? 0) + 1,
        updatedAt: Date.now(),
      });
      await recordSecurityEvent(ctx, "sentry_cso_otp_failed", {
        propertyId: settings.propertyId,
        stage: "wrong_code",
      });
      throw new Error(wrongCodeMessage(false));
    }

    // Success — burn the code, mint the CSO session.
    await ctx.db.patch(settings._id, {
      csoOtpHash: undefined,
      csoOtpIssuedAt: undefined,
      csoOtpAttempts: 0,
      updatedAt: Date.now(),
    });
    const minted = await ctx.runMutation(internal.sentryPortalCore.mintPortalSession, {
      kind: "cso",
      firmId: settings.firmId,
      propertyId: String(settings.propertyId),
      csoEmail: settings.csoEmail ?? undefined,
    });
    return {
      portalToken: minted.token,
      kind: "cso" as const,
      estate: {
        propertyId: String(settings.propertyId),
        estateName: settings.estateName ?? null,
      },
      expiresAt: minted.expiresAt,
    };
  },
});

// ═══ PUBLIC: SELF-SERVICE "Request Current Shift Credentials" ════════════

/**
 * If the supplied contact matches the estate's registered CSO, re-send
 * the active gatehouse login + a FRESH Shift Quick-Login Link to the
 * CSO's verified email. ALWAYS the same confirmation response — nothing
 * is exposed to unauthorized visitors (Chunk 3.2 + Chunk 5.3).
 */
export const requestCurrentShiftCredentials = mutation({
  args: { contact: v.string(), origin: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const raw = String(args.contact || "").trim();
    const allowed = await checkRateLimit(ctx, `sentry-selfsvc:${raw.toLowerCase().slice(0, 64)}`, 3, 60 * 60 * 1000);
    if (!allowed) {
      throw new Error("Too many requests. Please wait an hour and try again.");
    }

    const settings = await findSettingsByContact(ctx, raw);
    if (settings?.csoEmail) {
      const shift = await getActiveShiftRow(ctx, String(settings.propertyId));
      if (shift) {
        // Fresh link — the old one dies the moment this is minted.
        const quickToken = randomHex(32);
        const now = Date.now();
        await ctx.db.patch(shift._id, {
          quickLoginTokenHash: sha256Hex(quickToken),
          quickLoginExpiresAt: now + QUICK_LOGIN_TTL_MS,
          quickLoginIssuedAt: now,
          updatedAt: now,
        });
        await ctx.scheduler.runAfter(0, internal.sentryPortal.emailShiftCredentialsToCso, {
          propertyId: settings.propertyId,
          shiftId: shift._id,
          quickToken,
          origin: args.origin ?? "",
          selfService: true,
        });
      }
    }
    return { dispatched: true, message: NON_ENUMERATING_CONFIRMATION };
  },
});

/** Email the CSO the current shift sign-in + a quick-login link. */
export const emailShiftCredentialsToCso = internalAction({
  args: {
    propertyId: v.string(),
    shiftId: v.string(),
    quickToken: v.string(),
    origin: v.string(),
    selfService: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const shift: any = await ctx.runQuery(internal.sentryPortal.lookupShiftByIdQuery, { shiftId: args.shiftId });
    if (!shift) return;
    const settings: any = await ctx.runQuery(internal.sentryPortal.lookupEstateSettingsQuery, {
      propertyId: args.propertyId,
    });
    const csoEmail = settings?.csoEmail;
    if (!csoEmail) return;
    const link = quickLinkFor(args.origin, args.quickToken);
    const bodyText = [
      `SENTRYPASS PORTAL — CURRENT SHIFT SIGN-IN${args.selfService ? " (requested by you)" : ""}`,
      ``,
      `Estate: ${shift.estateName ?? "your estate"}`,
      `Active shift: ${shiftAuditLabel(shift)}`,
      `Sign-in email: ${shift.email}`,
      `One-tap Shift Quick-Login Link (valid ${Math.round(QUICK_LOGIN_TTL_MS / 3600000)}h, dies instantly at the next rotation):`,
      link,
      ``,
      `Open it on the guard device, or sign in at the SentryPass Portal with the`,
      `shift email + password from the rotation email.`,
      ``,
      `If you did not request this, someone knows your registered contact —`,
      `rotate credentials now from the CSO Security View.`,
    ].join("\n");
    const htmlContent = `<pre style="font-family:ui-monospace,monospace;font-size:14px">${bodyText
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;
    try {
      await ctx.runAction(internal.communications.sendEmailCore, {
        to: csoEmail,
        subject: `SentryPass — current shift sign-in for ${shift.estateName ?? "your estate"}`,
        htmlContent,
        firmId: shift.firmId,
      });
      await ctx.runMutation(internal.sentryPortal.markShiftCsoDelivery, {
        shiftId: args.shiftId,
        status: "sent",
      });
    } catch (err: any) {
      await ctx.runMutation(internal.sentryPortal.markShiftCsoDelivery, {
        shiftId: args.shiftId,
        status: `failed: ${String(err?.message || err).slice(0, 120)}`,
      });
    }
  },
});

export const markShiftCsoDelivery = internalMutation({
  args: { shiftId: v.string(), status: v.string() },
  handler: async (ctx, args) => {
    try {
      await ctx.db.patch(args.shiftId as any, {
        csoDeliveryStatus: args.status,
        notifiedCsoAt: Date.now(),
        updatedAt: Date.now(),
      });
    } catch { /* best-effort */ }
  },
});

// ═══ SESSION-SCOPED: PORTAL CONTEXT ══════════════════════════════════════

/** Context for the /sentry shell (either session kind). */
export const getSentryPortalContext = query({
  args: { portalToken: v.string() },
  handler: async (ctx, args) => {
    const session = await resolvePortalSession(ctx, args.portalToken);
    if (!session) return null;
    const settings = await getSentryEstateSettingsRow(ctx, session.propertyId);
    const shift = await getActiveShiftRow(ctx, session.propertyId);

    const property: any = await ctx.db.get(session.propertyId as any).catch(() => null);
    const estate = {
      propertyId: session.propertyId,
      estateName: shift?.estateName ?? settings?.estateName ?? property?.name ?? null,
      estateAddress: property?.address ?? null,
    };
    const shiftView = shift
      ? {
          number: shift.shiftNumber,
          label: shiftAuditLabel(shift),
          email: shift.email,
          issuedAt: shift.createdAt,
          // Display-only hint (first2+••••+last2) — the full password is
          // revealable by the CSO via the Woosh inbox read (below).
          passwordHint: null as string | null,
        }
      : null;

    if (session.kind === "gatehouse") {
      return { kind: "gatehouse" as const, estate, shift: shiftView, expiresAt: null as number | null };
    }

    // CSO view: schedule + settings + hint.
    return {
      kind: "cso" as const,
      estate,
      shift: shiftView,
      cso: {
        name: settings?.csoName ?? null,
        email: settings?.csoEmail ?? null,
        phone: settings?.csoPhone ?? null,
      },
      rotation: {
        schedule: settings?.rotationSchedule ?? "manual",
        lastRotationAt: settings?.lastRotationAt ?? null,
        nextRotationAt: settings?.nextRotationAt ?? null,
      },
      expiresAt: null as number | null,
    };
  },
});

/** Sign out — revokes ONLY the presented token (never other devices). */
export const signOutSentryPortal = mutation({
  args: { portalToken: v.string() },
  handler: async (ctx, args) => {
    const session: any = await ctx.db
      .query("sentry_portal_sessions")
      .withIndex("by_token", (q: any) => q.eq("tokenHash", sha256Hex(args.portalToken)))
      .first();
    if (session && session.revokedAt == null) {
      await ctx.db.patch(session._id, { revokedAt: Date.now() });
    }
    return { success: true };
  },
});

// ═══ ROTATION PIPELINE ═══════════════════════════════════════════════════

/**
 * Pre-rotation (internal mutation): authorise, revoke the old shift +
 * every estate portal session, supersede stale provisioning rows, insert
 * the new row in 'provisioning'. Returns the materials the action needs.
 */
export const preRotateSentryShift = internalMutation({
  args: {
    propertyId: v.string(),
    actorKind: v.string(),          // 'admin' | 'cso' | 'schedule'
    actorName: v.string(),
  },
  handler: async (ctx, args) => {
    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property) throw new Error("Estate not found.");
    const settings = await getSentryEstateSettingsRow(ctx, args.propertyId);
    const estateName: string =
      (property.name || property.address || settings?.estateName || "estate") + "";
    const now = Date.now();

    // 1. Old active shift → rotated_out (its sessions die with it).
    const oldShift = await getActiveShiftRow(ctx, args.propertyId);
    if (oldShift) {
      await ctx.db.patch(oldShift._id, {
        status: "rotated_out",
        rotatedOutAt: now,
        quickLoginTokenHash: undefined, // the old quick-login link dies NOW
        quickLoginExpiresAt: undefined,
        updatedAt: now,
      });
    }

    // 2. Stale 'provisioning' rows (a failed run) → revoked so numbers
    //    never wedge. Anything older than 15 minutes is dead in the water.
    const propertyShifts: any[] = await ctx.db
      .query("sentry_shifts")
      .withIndex("by_property_status", (q: any) => q.eq("propertyId", args.propertyId).eq("status", "provisioning"))
      .collect();
    for (const stale of propertyShifts) {
      if (now - stale.createdAt > 15 * 60 * 1000) {
        await ctx.db.patch(stale._id, {
          status: "revoked",
          revokedAt: now,
          revokedReason: "provisioning_timeout",
          updatedAt: now,
        });
      }
    }

    // 3. Revoke EVERY active portal session for the estate — rotation is
    //    instant death for logged-in tablets and the CSO console alike.
    const revokedSessions = await revokeEstatePortalSessions(ctx, args.propertyId);

    // 4. Fresh identity + row.
    const nextNumber = (oldShift?.shiftNumber ?? 0) + 1;
    const localPart = shiftLocalPart(estateName);
    const email = `${localPart}@woosh.dpdns.org`;
    const shiftId = await ctx.db.insert("sentry_shifts", {
      firmId: property.firmId ?? settings?.firmId ?? "",
      propertyId: args.propertyId,
      estateName,
      estateSlug: estateName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "estate",
      shiftNumber: nextNumber,
      email,
      localPart,
      passwordHash: "", // finalized by the action (PBKDF2 needs Node)
      status: "provisioning",
      provisionedBy: args.actorKind,
      provisionedByName: args.actorName,
      createdAt: now,
      updatedAt: now,
    });

    return {
      shiftId: String(shiftId),
      localPart,
      email,
      shiftNumber: nextNumber,
      estateName,
      oldShiftId: oldShift ? String(oldShift._id) : null,
      oldEmail: oldShift?.email ?? null,
      revokedSessions,
    };
  },
});

/** Finalize (internal mutation): stamp hash + quick token + active. */
export const finalizeSentryShift = internalMutation({
  args: {
    shiftId: v.string(),
    passwordHash: v.string(),
    quickLoginTokenHash: v.string(),
    quickLoginExpiresAt: v.number(),
    nextRotationAt: v.optional(v.number()),
    lastRotationAt: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.shiftId as any, {
      passwordHash: args.passwordHash,
      quickLoginTokenHash: args.quickLoginTokenHash,
      quickLoginExpiresAt: args.quickLoginExpiresAt,
      quickLoginIssuedAt: Date.now(),
      status: "active",
      updatedAt: Date.now(),
    });
    // Re-arm the schedule on the settings row.
    const shift: any = await ctx.db.get(args.shiftId as any);
    if (shift) {
      const settings = await getSentryEstateSettingsRow(ctx, String(shift.propertyId));
      if (settings) {
        await ctx.db.patch(settings._id, {
          lastRotationAt: args.lastRotationAt,
          nextRotationAt: args.nextRotationAt ?? undefined,
          updatedAt: Date.now(),
        });
      } else {
        await ctx.db.insert("sentry_estate_settings", {
          firmId: shift.firmId,
          propertyId: String(shift.propertyId),
          estateName: shift.estateName ?? undefined,
          estateSlug: shift.estateSlug ?? undefined,
          rotationSchedule: "manual",
          lastRotationAt: args.lastRotationAt,
          nextRotationAt: args.nextRotationAt ?? undefined,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
    }
    return { ok: true as const };
  },
});

/** Mark the Woosh delivery leg (best-effort diagnostics). */
export const markShiftWooshDelivery = internalMutation({
  args: { shiftId: v.string(), status: v.string(), messageId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    try {
      await ctx.db.patch(args.shiftId as any, {
        wooshDeliveryStatus: args.status,
        updatedAt: Date.now(),
      });
    } catch { /* best-effort */ }
  },
});

/**
 * The full rotation core (internal action) — called by the public
 * `rotateSentryShift` (after auth) and by the hourly sweep.
 */
export const rotateSentryShiftInternal = internalAction({
  args: {
    propertyId: v.string(),
    actorKind: v.string(),
    actorName: v.string(),
    origin: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<RotationResult> => {
    const pre = await ctx.runMutation(internal.sentryPortal.preRotateSentryShift, {
      propertyId: args.propertyId,
      actorKind: args.actorKind,
      actorName: args.actorName,
    });

    const password = generateShiftPassword();
    const quickToken = randomHex(32);
    const quickExpiresAt = Date.now() + QUICK_LOGIN_TTL_MS;
    const passwordHash = await ctx.runAction(internal.authUtils.hashPassword, { password });

    // Provision the Woosh inbox for the identity (the key OWNS it —
    // rotation clears the OLD inbox and this creates the new one).
    if (pre.oldEmail) {
      await clearWooshInbox(pre.oldEmail); // stale credentials mail must not outlive the shift
    }
    let inboxAddress = pre.email;
    if (wooshConfigured()) {
      try {
        const inbox = await createWooshInbox(pre.localPart, 4320);
        inboxAddress = inbox.address;
      } catch (err: any) {
        await ctx.runMutation(internal.sentryPortal.markShiftWooshDelivery, {
          shiftId: pre.shiftId,
          status: `failed: ${String(err?.message || err).slice(0, 120)}`,
        });
      }
    }

    const settings: any = await ctx
      .runQuery(internal.sentryPortal.lookupEstateSettingsQuery, { propertyId: args.propertyId })
      .catch(() => null);
    const schedule = settings?.rotationSchedule ?? "manual";
    const nextRotationAt = nextRotationAtFor(schedule, Date.now()) ?? undefined;

    await ctx.runMutation(internal.sentryPortal.finalizeSentryShift, {
      shiftId: pre.shiftId,
      passwordHash,
      quickLoginTokenHash: sha256Hex(quickToken),
      quickLoginExpiresAt: quickExpiresAt,
      nextRotationAt,
      lastRotationAt: Date.now(),
    });

    // ── The credentials email (to the gatehouse inbox — Brevo → Woosh).
    const link = quickLinkFor(args.origin ?? "", quickToken);
    const bodyText = [
      `SENTRYPASS GATEHOUSE — SHIFT #${pre.shiftNumber} (ROTATED ${new Date().toLocaleString("en-GB")})`,
      ``,
      `Estate: ${pre.estateName}`,
      `Sign-in email: ${pre.email}`,
      `Shift password: ${password}`,
      `Valid until the next rotation — rotating again kills this set instantly.`,
      ``,
      `Shift Quick-Login Link (valid ${Math.round(QUICK_LOGIN_TTL_MS / 3600000)}h):`,
      link,
      ``,
      `Sign in at the SentryPass Portal (${args.origin || "/sentry"}) with the email + password,`,
      `or open the one-tap link above on the guard device.`,
      ``,
      `If you did not expect these credentials, ignore this email — it dies at`,
      `the next rotation and the inbox is cleared then.`,
    ].join("\n");
    const htmlContent = `<pre style="font-family:ui-monospace,monospace;font-size:14px">${bodyText
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;

    let delivered = false;
    try {
      const email = await ctx.runAction(internal.communications.sendEmailCore, {
        to: inboxAddress,
        subject: `SentryPass gatehouse — rotated credentials for ${pre.estateName} (Shift #${pre.shiftNumber})`,
        htmlContent,
        firmId: settings?.firmId ?? "",
      });
      if (email?.success) {
        // The automated email-verification leg: long-poll the inbox, read
        // the message back — proves delivery into the identity's mailbox.
        const messages = await listWooshMessages(inboxAddress, 20);
        const latest = messages[messages.length - 1];
        if (latest) {
          const full = await readWooshMessage(latest.id);
          delivered = /Shift password:/m.test(String(full.bodyText || ""));
        }
        await ctx.runMutation(internal.sentryPortal.markShiftWooshDelivery, {
          shiftId: pre.shiftId,
          status: delivered ? "delivered" : "sent_unconfirmed",
        });
      } else {
        await ctx.runMutation(internal.sentryPortal.markShiftWooshDelivery, {
          shiftId: pre.shiftId,
          status: `failed: ${String(email?.error || "brevo send failed").slice(0, 120)}`,
        });
      }
    } catch (err: any) {
      await ctx.runMutation(internal.sentryPortal.markShiftWooshDelivery, {
        shiftId: pre.shiftId,
        status: `failed: ${String(err?.message || err).slice(0, 120)}`,
      });
    }

    // ── Notify the CSO: email (full details) + best-effort WhatsApp
    //    heads-up (short notice only — never the secrets themselves).
    if (settings?.csoEmail) {
      await ctx.runAction(internal.sentryPortal.emailShiftCredentialsToCso, {
        propertyId: args.propertyId,
        shiftId: pre.shiftId as any,
        quickToken,
        origin: args.origin ?? "",
        selfService: false,
      });
    }
    if (settings?.csoPhone) {
      try {
        await ctx.runAction(internal.communications.sendWhatsAppCore, {
          firmId: settings.firmId,
          to: settings.csoPhone,
          messageText:
            `SENTRYPASS: Gatehouse credentials for ${pre.estateName} were rotated (Shift #${pre.shiftNumber}). ` +
            `The full sign-in set has been emailed to you.`,
        });
      } catch { /* best-effort — the email leg is the reliable one */ }
    }

    return {
      shiftId: pre.shiftId,
      shiftNumber: pre.shiftNumber,
      email: pre.email,
      localPart: pre.localPart,
      // Plaintext returned ONCE to the rotating caller (admin panel / CSO).
      password,
      quickLoginToken: quickToken,
      quickLoginLink: link,
      quickLoginExpiresAt: quickExpiresAt,
      revokedSessions: pre.revokedSessions,
      schedule,
      nextRotationAt: nextRotationAt ?? null,
    };
  },
});

/**
 * Public rotation entry point: CSO portal session OR firm admin session.
 * One click — old login, sessions and quick-login links die instantly,
 * a fresh set is minted and dispatched.
 */
export const rotateSentryShift = action({
  args: {
    propertyId: v.string(),
    origin: v.optional(v.string()),
    // Either an admin bearer session…
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    // …or a CSO portal session.
    portalToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<RotationResult> => {
    let actorKind = "cso";
    let actorName = "CSO";

    if (args.portalToken) {
      const session = await ctx.runQuery(internal.sentryPortal.resolvePortalSessionQuery, {
        portalToken: args.portalToken,
      });
      if (!session || session.kind !== "cso" || String(session.propertyId) !== String(args.propertyId)) {
        throw new Error("Not authorized: sign in as the CSO for this estate to rotate credentials.");
      }
      actorName = session.csoEmail ?? "CSO";
    } else {
      const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
      if (user.firmId) {
        const property: any = await ctx
          .runQuery(internal.sentryPortal.lookupPropertyQuery, { propertyId: args.propertyId })
          .catch(() => null);
        if (property && String(property.firmId) !== String(user.firmId)) {
          throw new Error("Not authorized: estate belongs to another firm.");
        }
      }
      // Same VMS entitlement gate as every other VMS admin surface.
      await assertVmsEntitlement(ctx, user.firmId || "");
      actorKind = "admin";
      actorName = user.name || user.email || "Admin";
    }

    const out = await ctx.runAction(internal.sentryPortal.rotateSentryShiftInternal, {
      propertyId: args.propertyId,
      actorKind,
      actorName,
      origin: args.origin ?? "",
    });
    return out;
  },
});

// ═══ QUICK-LOGIN LINK MANAGEMENT ═════════════════════════════════════════

/**
 * Mint a FRESH Shift Quick-Login Link for the active shift (the previous
 * link dies the moment this lands). CSO session or admin session.
 */
export const regenerateQuickLoginLink = mutation({
  args: {
    propertyId: v.string(),
    origin: v.optional(v.string()),
    portalToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await assertRotationAuthority(ctx, args, "regenerate the quick-login link");
    const shift = await getActiveShiftRow(ctx, args.propertyId);
    if (!shift) throw new Error("No active shift — rotate credentials first.");
    const quickToken = randomHex(32);
    const now = Date.now();
    await ctx.db.patch(shift._id, {
      quickLoginTokenHash: sha256Hex(quickToken),
      quickLoginExpiresAt: now + QUICK_LOGIN_TTL_MS,
      quickLoginIssuedAt: now,
      updatedAt: now,
    });
    return {
      quickLoginToken: quickToken,
      quickLoginLink: quickLinkFor(args.origin ?? "", quickToken),
      expiresAt: now + QUICK_LOGIN_TTL_MS,
    };
  },
});

/** Shared authority check for CSO/admin-gated mutations. */
async function assertRotationAuthority(
  ctx: any,
  args: { portalToken?: string; userEmail?: string; sessionToken?: string; propertyId: string },
  actionLabel: string,
): Promise<void> {
  if (args.portalToken) {
    const session = await resolvePortalSession(ctx, args.portalToken);
    if (!session || session.kind !== "cso" || String(session.propertyId) !== String(args.propertyId)) {
      throw new Error(`Not authorized: sign in as the CSO for this estate to ${actionLabel}.`);
    }
    return;
  }
  const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
  const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
  if (property && String(property.firmId) !== String(user.firmId ?? property.firmId)) {
    throw new Error("Not authorized: estate belongs to another firm.");
  }
  await assertVmsEntitlement(ctx, user.firmId || "");
}

// ═══ CSO: PASSWORD REVEAL (Woosh inbox read) + SEND TO GUARDS ════════════

/**
 * Reveal the active shift password to the CSO. The plaintext rides the
 * credentials email inside the gatehouse identity's own Woosh inbox —
 * this reads that inbox (server-side, WOOSH_API_KEY) and extracts the
 * `Shift password:` line. No secret is stored reversible anywhere.
 */
export const revealShiftPassword = action({
  args: { propertyId: v.string(), portalToken: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // CSO portal session only (guards never see the password in plain view).
    const session = await ctx.runQuery(internal.sentryPortal.resolvePortalSessionQuery, {
      portalToken: args.portalToken ?? "",
    });
    if (!session || session.kind !== "cso" || String(session.propertyId) !== String(args.propertyId)) {
      throw new Error("Not authorized: only the CSO for this estate can reveal the shift password.");
    }
    const shift: any = await ctx.runQuery(internal.sentryPortal.lookupActiveShiftQuery, {
      propertyId: args.propertyId,
    });
    if (!shift) return { available: false as const, reason: "no_active_shift" };
    if (!wooshConfigured()) {
      return { available: false as const, reason: "woosh_not_configured" };
    }
    try {
      const messages = await listWooshMessages(shift.email, 0);
      for (let i = messages.length - 1; i >= 0; i--) {
        const full = await readWooshMessage(messages[i].id);
        const match = String(full.bodyText || "").match(/Shift password: (\S+)/);
        if (match) {
          return { available: true as const, password: match[1], shiftNumber: shift.shiftNumber, email: shift.email };
        }
      }
      return { available: false as const, reason: "credentials_email_expired" };
    } catch {
      return { available: false as const, reason: "inbox_unreadable" };
    }
  },
});

/**
 * "Send to Guards (Email)" — re-dispatch the current shift sign-in to a
 * guard-supplied address. The password comes from the Woosh inbox read;
 * when unreadable, the email carries the identity + a FRESH quick-login
 * link instead (and says so). Rate-limited 5/hour per estate.
 */
export const sendShiftCredentialsToEmail = action({
  args: {
    propertyId: v.string(),
    toEmail: v.string(),
    note: v.optional(v.string()),
    origin: v.optional(v.string()),
    portalToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; to: string; carriedPassword: boolean }> => {
    // Authority: CSO session or admin session (shared with rotate).
    if (args.portalToken) {
      const session = await ctx.runQuery(internal.sentryPortal.resolvePortalSessionQuery, {
        portalToken: args.portalToken,
      });
      if (!session || session.kind !== "cso" || String(session.propertyId) !== String(args.propertyId)) {
        throw new Error("Not authorized: only the CSO for this estate can send credentials.");
      }
    } else {
      // H-6 FIX (Sentry Access, 2026-12-20): the admin branch resolved the
      // caller and stopped — args.propertyId was NEVER bound to the firm.
      // Any staff session could exfiltrate any estate's shift credentials
      // (sign-in email + password + fresh quick-login link) to an
      // arbitrary email. Same estate-ownership check the rotate path makes.
      const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
      const property: any = await ctx.runQuery(internal.sentryPortal.lookupPropertyQuery, {
        propertyId: args.propertyId,
      });
      if (!property || String(property.firmId) !== String(user.firmId)) {
        throw new Error("Not authorized: this estate does not belong to your workspace.");
      }
    }

    const to = normalizeEmail(args.toEmail);
    if (!EMAIL_RE.test(to)) throw new Error("Enter a valid email address for the guard.");

    const allowed = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: `sentry-send-creds:${args.propertyId}`,
      maxRequests: 5,
      windowMs: 60 * 60 * 1000,
    });
    if (!allowed) throw new Error("Too many credential sends for this estate this hour.");

    const shift: any = await ctx.runQuery(internal.sentryPortal.lookupActiveShiftQuery, {
      propertyId: args.propertyId,
    });
    if (!shift) throw new Error("No active shift — rotate credentials first.");

    // Password from the Woosh inbox (the same source the CSO reveal uses).
    let passwordLine = "";
    if (wooshConfigured()) {
      try {
        const messages = await listWooshMessages(shift.email, 0);
        for (let i = messages.length - 1; i >= 0; i--) {
          const full = await readWooshMessage(messages[i].id);
          const m = String(full.bodyText || "").match(/Shift password: (\S+)/);
          if (m) { passwordLine = `Shift password: ${m[1]}`; break; }
        }
      } catch { /* fall back to the quick link below */ }
    }

    // Fresh quick-login link (the previous one dies with this send).
    const quickToken = randomHex(32);
    await ctx.runMutation(internal.sentryPortal.stampQuickToken, {
      shiftId: String(shift._id),
      quickTokenHash: sha256Hex(quickToken),
      expiresAt: Date.now() + QUICK_LOGIN_TTL_MS,
    });
    const link = quickLinkFor(args.origin ?? "", quickToken);

    const bodyText = [
      `SENTRYPASS GATEHOUSE — CURRENT SHIFT SIGN-IN`,
      args.note ? `Note from CSO: ${args.note}` : "",
      ``,
      `Estate: ${shift.estateName ?? "the estate"}`,
      `Active shift: ${shiftAuditLabel(shift)}`,
      `Sign-in email: ${shift.email}`,
      passwordLine || `(Password omitted — use the one-tap link below, or ask the CSO.)`,
      `Shift Quick-Login Link (valid ${Math.round(QUICK_LOGIN_TTL_MS / 3600000)}h):`,
      link,
      ``,
      `Sign in at the SentryPass Portal (${args.origin || "/sentry"}). This set dies at the`,
      `next credential rotation.`,
    ].filter(Boolean).join("\n");
    const htmlContent = `<pre style="font-family:ui-monospace,monospace;font-size:14px">${bodyText
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;

    const email = await ctx.runAction(internal.communications.sendEmailCore, {
      to,
      subject: `SentryPass gatehouse — current shift sign-in for ${shift.estateName ?? "your estate"}`,
      htmlContent,
      firmId: shift.firmId,
    });
    return { success: !!email?.success, to, carriedPassword: !!passwordLine };
  },
});

/** Internal: stamp a fresh quick-login token hash on the active shift. */
export const stampQuickToken = internalMutation({
  args: { shiftId: v.string(), quickTokenHash: v.string(), expiresAt: v.number() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.shiftId as any, {
      quickLoginTokenHash: args.quickTokenHash,
      quickLoginExpiresAt: args.expiresAt,
      quickLoginIssuedAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

// ═══ ESTATE GATE LOG + SECURITY ALERTS (session-gated) ═══════════════════

/**
 * The estate's gate log for the /sentry portal: who checked in/out, when,
 * visit type, host unit, and WHICH shift credential admitted each visitor
 * (the brief's audit requirement). Either session kind may read it.
 */
export const getEstateGateLogs = query({
  args: { portalToken: v.string() },
  handler: async (ctx, args) => {
    const session = await resolvePortalSession(ctx, args.portalToken);
    if (!session) return null;
    const rows: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_property", (q: any) => q.eq("propertyId", session.propertyId))
      .collect();
    return rows
      .filter((t) => t.checkedInAt || t.status === "active")
      .sort((a, b) => (b.checkedInAt ?? b.createdAt) - (a.checkedInAt ?? a.createdAt))
      .slice(0, 100)
      .map((t) => ({
        visitorName: t.visitorName,
        visitType: t.visitType ?? "personal",
        passCategory: t.passCategory ?? "visitor",
        unitName: t.unitName ?? null,
        residentName: t.residentName ?? null,
        estateName: t.propertyName ?? null,
        status: t.status,
        checkedInAt: t.checkedInAt ?? null,
        checkedInBy: t.checkedInBy ?? null,
        checkedOutAt: t.checkedOutAt ?? null,
        admittedByShiftLabel: t.admittedByShiftLabel ?? null,
        expiresAt: t.expiresAt,
      }));
  },
});

/**
 * Recent security alerts for the CSO: repeated invalid verification
 * attempts, gatehouse/portal login failures, rate-limit breaches.
 * CSO sessions only (guards do not need the security report).
 */
export const getEstateSecurityAlerts = query({
  args: { portalToken: v.string() },
  handler: async (ctx, args) => {
    const session = await resolvePortalSession(ctx, args.portalToken);
    if (!session || session.kind !== "cso") return null;
    const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const rows: any[] = await ctx.db
      .query("securityEvents")
      .withIndex("by_timestamp", (q: any) => q.gte("timestamp", since))
      .collect();
    const WANTED = new Set([
      "sentry_verify_invalid",
      "sentry_portal_login_failed",
      "sentry_quick_login_failed",
      "sentry_cso_otp_failed",
      "gatehouse_login_failed",
      "rate_limit_exceeded",
    ]);
    return rows
      .filter((r) => WANTED.has(r.eventType))
      .map((r) => {
        let details: any = {};
        try { details = JSON.parse(r.details || "{}"); } catch { /* opaque */ }
        return {
          eventType: r.eventType,
          timestamp: r.timestamp,
          propertyId: details.propertyId ?? null,
          stage: details.stage ?? null,
          email: details.email ?? null,
        };
      })
      .filter((r) => r.propertyId && String(r.propertyId) === String(session.propertyId))
      // H-7 FIX (Sentry Access, 2026-12-20): events with NO propertyId are
      // unattributable — they must not flow into every CSO's alert view
      // (previously the `!r.propertyId` arm let every estate's CSO see
      // e.g. login failures from unknown identities across the platform).
      // Only events pinned to THIS estate are shown.
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 50);
  },
});

/**
 * The invalid-attempt alert leg (scheduled from visitorManagement.verifyToken
 * when the /sentry verifier breaches its invalid-attempt budget). Throttled
 * to one email per hour per estate.
 */
export const alertCsoInvalidAttempts = internalAction({
  args: { propertyId: v.string() },
  handler: async (ctx, args) => {
    const allowed = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: `sentry-invalid-alert:${args.propertyId}`,
      maxRequests: 1,
      windowMs: 60 * 60 * 1000,
    });
    if (!allowed) return; // already alerted within the hour

    const settings: any = await ctx
      .runQuery(internal.sentryPortal.lookupEstateSettingsQuery, { propertyId: args.propertyId })
      .catch(() => null);
    if (!settings?.csoEmail) return;
    const shift: any = await ctx
      .runQuery(internal.sentryPortal.lookupActiveShiftQuery, { propertyId: args.propertyId })
      .catch(() => null);
    const bodyText = [
      `SENTRYPASS — REPEATED INVALID VERIFICATION ATTEMPTS`,
      ``,
      `Estate: ${settings.estateName ?? "your estate"}${shift ? ` (active ${shiftAuditLabel(shift)})` : ""}`,
      ``,
      `Someone (or something) has failed too many 6-digit lookups at the gate`,
      `verifier within a short window. This may be probing. The verifier is`,
      `throttled and every failure is recorded.`,
      ``,
      `If this is unexpected: rotate credentials now from the CSO Security View.`,
    ].join("\n");
    const htmlContent = `<pre style="font-family:ui-monospace,monospace;font-size:14px">${bodyText
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;
    try {
      await ctx.runAction(internal.communications.sendEmailCore, {
        to: settings.csoEmail,
        subject: `SentryPass alert — repeated invalid attempts (${settings.estateName ?? "estate"})`,
        htmlContent,
        firmId: settings.firmId,
      });
    } catch { /* best-effort */ }
  },
});

// ═══ ADMIN SETTINGS (Atrium → Security & Access → SentryPass) ════════════

/** Per-estate CSO + rotation settings + active-shift summary (admin list). */
export const getSentryEstateSettingsAdmin = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    const rows: any[] = await ctx.db
      .query("sentry_estate_settings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const out = [];
    for (const r of rows) {
      const shift = await getActiveShiftRow(ctx, String(r.propertyId));
      out.push({
        propertyId: String(r.propertyId),
        estateName: r.estateName ?? null,
        csoName: r.csoName ?? null,
        csoEmail: r.csoEmail ?? null,
        csoPhone: r.csoPhone ?? null,
        rotationSchedule: r.rotationSchedule ?? "manual",
        nextRotationAt: r.nextRotationAt ?? null,
        lastRotationAt: r.lastRotationAt ?? null,
        // SENTRY EXTERNAL SYNC (Phase 1): the outbound gate-event webhook URL.
        outboundWebhookUrl: r.outboundWebhookUrl ?? null,
        // SENTRY ACCESS (2026-12-20): integration-credential presence (the
        // secrets themselves NEVER ride this projection — reveal is a
        // separate admin mutation).
        hasInboundSyncSecret: looksLikeSyncSecret(r.inboundSyncSecret),
        hasOutboundWebhookSecret: looksLikeSyncSecret(r.outboundWebhookSecret),
        // GATE LOG RETENTION (2026-12-15): days; null = the 90-day default.
        logRetentionDays: r.logRetentionDays ?? null,
        activeShift: shift
          ? {
              number: shift.shiftNumber,
              label: shiftAuditLabel(shift),
              email: shift.email,
              issuedAt: shift.createdAt,
              wooshDeliveryStatus: shift.wooshDeliveryStatus ?? null,
              csoDeliveryStatus: shift.csoDeliveryStatus ?? null,
            }
          : null,
      });
    }
    return out.sort((a, b) => String(a.estateName ?? "").localeCompare(String(b.estateName ?? "")));
  },
});

/** Save the CSO + rotation schedule for one estate (admin). */
export const saveSentryEstateSettings = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    csoName: v.optional(v.string()),
    csoEmail: v.optional(v.string()),
    csoPhone: v.optional(v.string()),
    rotationSchedule: v.optional(v.string()),
    // SENTRY EXTERNAL SYNC (Phase 1): outbound gate-event webhook URL
    // (https?:// only; empty clears it).
    outboundWebhookUrl: v.optional(v.string()),
    // GATE LOG RETENTION (2026-12-15): CSO/gatehouse log window in days.
    // null/absent = keep the 90-day default. Clamped to 30–180.
    logRetentionDays: v.optional(v.number()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    await assertVmsEntitlement(ctx, args.firmId);

    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property || String(property.firmId) !== String(args.firmId)) {
      throw new Error("Estate not found in this firm — pick one of your estates.");
    }

    const csoEmail = args.csoEmail ? normalizeEmail(args.csoEmail) : undefined;
    if (csoEmail && !EMAIL_RE.test(csoEmail)) {
      throw new Error("Enter a valid email address for the CSO.");
    }
    const csoPhone = args.csoPhone ? normalizePhone(args.csoPhone) : undefined;
    if (args.csoPhone && !csoPhone) {
      throw new Error(
        `"${args.csoPhone}" is not a valid phone number for the CSO's WhatsApp. Use a local format (0801…) or international (+234…).`
      );
    }
    const schedule = (args.rotationSchedule ?? "manual") as string;
    if (!ROTATION_SCHEDULES.includes(schedule as any)) {
      throw new Error("Rotation schedule must be one of: manual only, every 12 hours, every 24 hours, weekly.");
    }
    const webhookUrl = (args.outboundWebhookUrl || "").trim();
    if (webhookUrl) {
      // S-1 (Sentry Access, 2026-12-20): regex-only validation let estate
      // admins aim the check-in feed (resident/visitor PII) at localhost,
      // private ranges or cloud metadata endpoints. Full guard at save.
      assertSafeOutboundWebhookUrl(webhookUrl);
      // S-ARCH-2 (Phase 3): the tier's webhooks flag. Plan-holding
      // organisations on a tier without the integration flag cannot CONFIGURE
      // a new outbound webhook (prospective only — an already-configured URL
      // is never silently rewritten; clearing stays possible). Firms without
      // a plan are untouched.
      await assertSentryTierFeature(
        ctx, args.firmId, 'webhooks',
        'Outbound gate-event webhooks',
      );
    }

    // S-ARCH-2 (Phase 3): the tier's retention ceiling. The platform clamp
    // (30–180) stays; a live plan caps the window FURTHER, and only for NEW
    // saves — existing settings rows are never rewritten here (the downgrade
    // rule: restrictions are prospective, records are never auto-changed).
    let retentionDays = args.logRetentionDays == null ? null :
      Math.min(180, Math.max(30, Math.round(args.logRetentionDays)));
    if (retentionDays !== null) {
      const tierMax = await sentryTierRetentionMax(ctx, args.firmId);
      if (tierMax !== null && retentionDays > tierMax) {
        throw new Error(
          `SENTRY_TIER_LIMIT: the organisation's Sentry plan allows a gate-log retention of up to ${tierMax} days. ` +
          `Pick ${tierMax} or fewer, or upgrade the plan for a longer window.`
        );
      }
    }

    const now = Date.now();
    const estateName = String(property.name || property.address || "estate");
    const existing = await getSentryEstateSettingsRow(ctx, args.propertyId);
    const lastRotationAt = existing?.lastRotationAt ?? now;
    const nextRotationAt = nextRotationAtFor(schedule, lastRotationAt);

    if (existing) {
      await ctx.db.patch(existing._id, {
        csoName: args.csoName?.trim().slice(0, 80) || undefined,
        csoEmail: csoEmail || undefined,
        csoPhone: csoPhone || undefined,
        estateName,
        rotationSchedule: schedule,
        nextRotationAt: nextRotationAt ?? undefined,
        outboundWebhookUrl: webhookUrl || undefined,
        logRetentionDays: retentionDays ?? undefined,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("sentry_estate_settings", {
        firmId: args.firmId,
        propertyId: args.propertyId,
        estateName,
        estateSlug: estateName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "estate",
        csoName: args.csoName?.trim().slice(0, 80) || undefined,
        csoEmail: csoEmail || undefined,
        csoPhone: csoPhone || undefined,
        rotationSchedule: schedule,
        nextRotationAt: nextRotationAt ?? undefined,
        outboundWebhookUrl: webhookUrl || undefined,
        logRetentionDays: retentionDays ?? undefined,
        createdAt: now,
        updatedAt: now,
      });
    }

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "update",
        resource: "sentry_estate_settings",
        resourceId: args.propertyId,
        metadata: { csoEmail: csoEmail ?? null, schedule, propertyId: args.propertyId, logRetentionDays: retentionDays ?? 90 },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { success: true, rotationSchedule: schedule, nextRotationAt };
  },
});

// ═══ SENTRY STANDALONE PRODUCTISATION PHASE 2 — WALK-IN GATE FLOW ═════════
// brief §7C: a configured walk-in process. The CONFIGURATION is this
// per-estate switch; the gate-side mutation is
// visitorManagement.recordWalkInVisitor (same pass pipeline). Deliberately a
// narrow mutation of its own — saveSentryEstateSettings is a full-form save
// that CLEARS absent fields, so toggling walk-ins through it would wipe the
// CSO/rotation/webhook settings. Admin-only (requireFirmUser), firm-bound,
// entitlement-gated, audited; the gate itself can never flip it.
export const setSentryWalkInPolicy = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    walkInPolicy: v.union(v.literal("disabled"), v.literal("allowed")),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    await assertVmsEntitlement(ctx, args.firmId);

    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property || String(property.firmId) !== String(args.firmId)) {
      throw new Error("Estate not found in this firm — pick one of your estates.");
    }

    // S-ARCH-2 (Phase 3): the tier's walk-in flag — switching a plan-holding
    // organisation's estate ON needs the flag; switching OFF is always free.
    if (args.walkInPolicy === "allowed") {
      await assertSentryTierFeature(
        ctx, args.firmId, 'walkIns',
        'Walk-in recording at the gate',
      );
    }

    const now = Date.now();
    const estateName = String(property.name || property.address || "estate");
    const existing = await getSentryEstateSettingsRow(ctx, args.propertyId);
    if (existing) {
      await ctx.db.patch(existing._id, { walkInPolicy: args.walkInPolicy, updatedAt: now });
    } else {
      await ctx.db.insert("sentry_estate_settings", {
        firmId: args.firmId,
        propertyId: args.propertyId,
        estateName,
        estateSlug: estateName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "estate",
        walkInPolicy: args.walkInPolicy,
        createdAt: now,
        updatedAt: now,
      });
    }

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "update",
        resource: "sentry_walk_in_policy",
        resourceId: args.propertyId,
        metadata: { walkInPolicy: args.walkInPolicy, propertyId: args.propertyId },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { success: true, walkInPolicy: args.walkInPolicy };
  },
});

// ═══ SENTRY ACCESS: PER-ESTATE INTEGRATION SECRETS (2026-12-20) ═════════
// H-4 fix: ONE global env secret must not be the only boundary between
// customers on /sentry/sync. Each estate carries its OWN 256-bit inbound
// secret. Rotation is admin-only, firm-bound, entitlement-gated, audited
// (WITHOUT the secret itself in the audit row), and returns the plaintext
// exactly once — the same reveal-once discipline as station PINs.

/** Shared authority check for the secret surfaces. Returns the session
 *  user + the (already firm-validated) property row. */
async function assertSyncSecretAuthority(ctx: any, args: { firmId: string; propertyId: string; userEmail?: string; sessionToken?: string }): Promise<{ user: any; property: any }> {
  const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
  if (user.firmId && user.firmId !== args.firmId) {
    throw new Error("Not authorized: firm mismatch.");
  }
  const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
  if (!property || String(property.firmId) !== String(args.firmId)) {
    throw new Error("Estate not found in this firm — pick one of your estates.");
  }
  await assertVmsEntitlement(ctx, args.firmId);
  return { user, property };
}

/**
 * Rotate (or revoke) the estate's inbound sync secret. The NEW secret is
 * returned ONCE in this response — configure your PMS with it now; it is
 * not retrievable again without admin reveal.
 */
export const rotateSentrySyncSecret = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    revokeOnly: v.optional(v.boolean()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ secret: string | null; revoked: boolean }> => {
    const { user, property } = await assertSyncSecretAuthority(ctx, args);

    const secret = args.revokeOnly ? null : generateEstateSyncSecret();
    const now = Date.now();
    const existing = await getSentryEstateSettingsRow(ctx, args.propertyId);
    if (existing) {
      await ctx.db.patch(existing._id, {
        inboundSyncSecret: secret ?? undefined,
        updatedAt: now,
      });
    } else {
      // Create the settings row on demand so an estate can integrate
      // before a CSO/rotation profile exists.
      await ctx.db.insert("sentry_estate_settings", {
        firmId: args.firmId,
        propertyId: args.propertyId,
        estateName: String(property?.name || property?.address || "estate"),
        estateSlug: String(property?.name || "estate").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "estate",
        inboundSyncSecret: secret ?? undefined,
        createdAt: now,
        updatedAt: now,
      });
    }

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "update",
        resource: "sentry_sync_secret",
        resourceId: args.propertyId,
        metadata: {
          propertyId: args.propertyId,
          revoked: args.revokeOnly === true,
          // Deliberately NO secret material here.
          action: args.revokeOnly ? "revoke" : "rotate",
        },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { secret, revoked: args.revokeOnly === true };
  },
});

/**
 * Reveal the estate's current inbound sync secret (admin). This is an
 * explicit credential surface: the caller already passes the firm +
 * estate authority check, and every reveal is audited.
 */
export const revealSentrySyncSecret = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ secret: string | null }> => {
    const { user } = await assertSyncSecretAuthority(ctx, args);
    const settings: any = await getSentryEstateSettingsRow(ctx, args.propertyId);
    const secret = looksLikeSyncSecret(settings?.inboundSyncSecret) ? settings.inboundSyncSecret : null;
    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "read",
        resource: "sentry_sync_secret",
        resourceId: args.propertyId,
        metadata: { propertyId: args.propertyId, action: "reveal", hadSecret: !!secret },
        timestamp: Date.now(),
      });
    } catch { /* best-effort audit */ }
    return { secret };
  },
});

// ═══ CRON: THE HOURLY ROTATION SWEEP ═════════════════════════════════════

/**
 * Hourly: every estate whose nextRotationAt has passed gets a rotation
 * scheduled (the action re-arms nextRotationAt on success; a failed run
 * leaves it in the past so the next sweep retries — self-healing).
 */
export const sweepDueRotations = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due: any[] = await ctx.db
      .query("sentry_estate_settings")
      .withIndex("by_next_rotation", (q: any) => q.lt("nextRotationAt", now))
      .collect();
    let scheduled = 0;
    for (const row of due.slice(0, 20)) {
      await ctx.scheduler.runAfter(0, internal.sentryPortal.rotateSentryShiftInternal, {
        propertyId: String(row.propertyId),
        actorKind: "schedule",
        actorName: `Rotation schedule (${row.rotationSchedule})`,
        origin: "",
      });
      scheduled++;
    }
    return { due: due.length, scheduled };
  },
});
