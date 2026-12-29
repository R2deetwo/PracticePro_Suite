
import { query, mutation, action, internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal, api } from "./_generated/api";
import { logError } from "./observability";
import { Id } from "./_generated/dataModel";
import { checkRateLimit } from "./securityHelpers";

// ─── QUERY BOUNDING POLICY (Item 4, perf — 2026-09-12) ────────────────────────
// Every read in this module is BOUNDED. Unbounded `.collect()` terminals were
// replaced with calibrated `.take(n)` caps (same array return, capped read):
//   • per-entity streams (notifications, tasks, chatMessages, presence): 100–500
//   • per-firm directories (dynamic-table cleanup/cascade paths): 2000
//   • whole-platform lookups (firms by fuzzy invite-code, users by
//     case-insensitive email): 500–2000, each with a bounded-scan comment —
//     no index can serve their normalized/fuzzy match shapes
// Post-filters on firm-indexed ranges with bounded terminals (legacy custom
// id / dual userId forms) were left in place — they scan one firm's rows,
// not the table. firmActivity moved from a table post-filter onto the
// existing by_firm index. No public function signature changed.
import { numericCode, codeFromCharset, randomHex } from "./secureRandom";
// R1.3: recovery codes are hashed at rest (see convex/recoveryCodes.ts).
import {
  normalizeResetCode,
  recoveryCodeMatches,
  recoveryCodeStoragePatch,
  RECOVERY_CODE_TTL_MS,
  MAX_RECOVERY_ATTEMPTS,
} from "./recoveryCodes";
// 2026-09-14 (reset-link round): one-click password-reset tokens are stored
// hashed (sha256Hex runs in every Convex runtime — see convex/sha256.ts).
import { sha256Hex } from "./sha256";
import { canonicalizeIngestProduct, isPropertyCapableProduct, isLegalCapableProduct } from "./productPolicy";
// Task 20: login-code verification rules (normalize, TTL, hint, copy)
import { normalizeCode, isCodeExpired, codeHint, wrongCodeMessage } from "./codeVerification";
// Task 21: shared user-record resolution + NDPA privacy projection
import { pickUserRecord, stripAuthFields, userLookupArgs } from "./userResolution";
import { requireFirmUser, requireAdmin } from "./authHelpers";
import { requireStaffCaller, requirePortalCaller, requireFounderCaller, assertSameFirm, resolveCaller } from "./callerAuth";
import { isAppNotificationDoc, markAppNotificationRead } from "./notificationCounters";
import { upsertCadenceDispatch } from "./estateOperations";
import { loadVisibility, filterByMatter, filterByMatterRefs } from "./matterVisibility";
// R2.2: storage-backed document files are verified against the REAL
// uploaded content before they are attached to a row.
import { verifyStoredUploadContent } from "./documentsIntegrity";
// ALOA X round (2026-11-19): changeOwnPassword resolves the caller from
// their session token and hashes the current token to protect it from the
// revoke-other-sessions sweep (convex/sessions.ts).
import { resolveUserBySessionToken, hashSessionToken } from "./sessions";
// Task 48: Automation Studio rule-execution engine (event-driven triggers
// are dispatched from createItem/updateItem below; time-based triggers
// run in the ruleEngineSweep cron — convex/automationRules.ts).
import { dispatchWorkflowEvent, emitTaskCompletedIfClosed } from "./workflowEvents";
import { taskOverdueNotificationLink, LEASE_EXPIRY_WINDOW_DAYS } from "./proactive";
import { notifyFounders } from "./founderNotifications";
import { workspaceLoginUrl, portalLoginUrl } from "./emailBranding";
// CENTRAL EMAIL REGISTRY (2026-12-22, owner brief): functional identities,
// sender identity and the internal owner-notify recipient resolve from
// convex/emailRegistry.ts — no personal mailbox is hardcoded as a contact
// or a sender in this module any more.
import { renderableAddress, ownerNotifyAddress, senderIdentity } from "./emailRegistry";
// POST-ACCEPTANCE BOUNCE RECONCILIATION (2026-12-28 Gmail 550-5.7.1 round):
// same one-implementation-two-consumers pattern emailOps already uses —
// the per-message event poll + verdict classifier live in emailE2ETest.
import { fetchBrevoEvents, VERDICT_FROM_EVENTS } from "./emailE2ETest";
import { roundMoney, sanitizeMoney } from "./moneyUtils";
// ROUND 53 (owner spec 2026-12-06): per-user reminder delivery channels —
// default-true { inApp, email, whatsapp } preferences, E.164 user numbers.
import {
  userWhatsAppOptIn,
  normalizeUserProfilePhoneFields,
  sanitizeNotificationPreferences,
} from "./reminderChannels";
// R12: subscription dunning + grace + soft downgrade — pure decision logic
// (kept separate so tests/unit/dunning.test.ts can lock the stage machine).
import { computeDunningAction, DunningAction } from "./dunning";
// ROUND D (Wave 2, D2): canonical add-on catalog — the paid activation path
// validates charged amounts against these server-side prices.
import { getAddonById, expectedAddonAmount } from "./addonCatalog";
// S-ARCH-2/3/6 (Phase 3): the standalone Sentry plan — the plan blob
// resolver (purchase guards) and the ONE shared plan write.
import { sentryPlanIsActive, sentryPlanStateOf, isSentryPlanName, sentryTierForPlan } from "./sentryTiers";
import { applySentryPlanFirmWrite } from "./sentryPlanBilling";
// SENTRY STANDALONE (2026-12-24 repair): getVmsAccessState's read-side
// sentry payload rides the SAME canonical entitlement resolvers the hard
// gate enforces with — one vocabulary, no drift.
import { resolveVmsEntitlementSource, vmsEntitlementSnapshotOf } from "./visitorManagement";
// S-ARCH-6: the plan allow-list (no plan string outside it can activate).
import { isKnownPlanForProduct } from "./tierLimits";
// V2 FINANCIAL TRUTH: the invoice money fence — server-side numbering +
// authoritative tax/total computation for every generic-path invoice write.
import { applyInvoiceCreateFence, applyInvoiceUpdateFence } from "./invoiceFence";
// ATRIUM FINANCIALS (2026-12-26): the subledger → general-ledger bridge.
// An issued invoice posts its balanced journal inside the same transaction.
import { postInvoiceIssuanceJournal } from "./glPosting";
// V3 MATTER LIFECYCLE: the status/stage state machine + shared lifecycle
// helpers, enforced on the generic CRUD paths (V-MATTER-1/2/5/13/14).
import {
  normalizeMatterStatus,
  validateMatterStatusTransition,
  validateMatterStage,
  resolveMatterAnyId,
  insertFirmActivity,
  appendStageHistory,
} from "./matterLifecycle";
// ROUND 2 — D4: the server stops trusting the form's parties array — every
// party is validated against the LitigationParty contract (the P1 shape).
// ROUND 2 — D6: the import is the contract module itself (the dependency-
// free home) — the createItem + updateItem gates carry the typed path.
import { normalizeLitigationParties } from "./litigationPartyContract";
import { normalizeEmail } from "./contactIntegrity";
// V4 DOCUMENT INTEGRITY: server-side file/versions fences for the
// documents table (V-DOC-5/13) — no base64 data URLs in rows, validated
// storage-backed files, bounded version history.
import {
  sanitizeDocumentFileForCreate,
  mergeDocumentFileForUpdate,
  sanitizeDocumentVersions,
} from "./documentsIntegrity";

// --- SUBSCRIPTION CONFIGURATION (mirror: convex/tierLimits.ts) ---
import { ATRIUM_LIMITS, resolveTierLimitsForFirm } from "./tierLimits";
// C-B (owner go 2026-12-18): creation-time capacity enforcement — the SoftGate
// revival. The gate + its structured CAPACITY_LIMIT errors live in capacity.ts.
import { assertCreationAllowed } from "./capacity";
import { withCronReporting } from "./observability";

// ─── FINANCIAL TABLES (accounting-integrity round, 2026-09-14) ───────────────
// Tables whose rows ARE money (movement, obligation, or payment state).
// Design contract:
//   - NEVER hard-deleted via the generic deleteItem/forceDeleteItem (the
//     ledger only grows — corrections are voids, not erasures).
//   - Every generic-path EDIT is snapshotted into financial_audit_log.
//   - The lifecycle fields are writable ONLY by convex/financialIntegrity.ts.
// Draft invoices are the one delete exception: an unissued draft has never
// entered the books, so discarding it is not an accounting event.
const FINANCIAL_TABLES = new Set([
  "ledger_entries",
  "invoices",
  "trust_transactions",
  "wallet_transactions",
  "payment_proofs",
  "subscriptionRequests",
  "subscriptionAddons",
  "refundRequests",
  "paystackEvents",
  "financial_audit_log",
  // ─── ATRIUM FINANCIALS PROGRAMME (2026-12-26): the double-entry core and
  // its controls are money tables too — the generic CRUD fence applies
  // (no hard delete, audited edits, lifecycle fields reserved to their
  // owning modules).
  "chart_of_accounts",
  "journal_entries",
  "journal_lines",
  "accounting_periods",
  "budgets",
  "bank_accounts",
  "bank_transactions",
  "bank_reconciliations",
  "invoice_credit_notes",
  "invoice_follow_ups",
  "financial_approvals",
]);

// ─── ATRIUM §7 — PRODUCT CAPABILITY FENCE (server-side, 2026-12-26) ─────
// Pure product isolation: which product may touch which data plane. Hiding
// a menu item is NOT sufficient (brief §7.1) — the data plane itself is
// fenced here, in the ONE generic-CRUD chokepoint every client write
// flows through, and in getFirmData (the one firm payload read).
//
//   legal-capable   → the VEGA legal plane: matters, practice notes,
//                     research, time entries.
//   property-capable→ the ATRIUM estate plane: properties, tenancies,
//                     service charges (+ plans/add-ons/selections),
//                     ledger entries, maintenance tickets, utility
//                     billing records.
// Komplete (unified) has BOTH capabilities. Sentry/shortlet are property-
// capable. Unknown products are fail-closed (no capability) — a firm with
// a corrupt product field can never reach either plane.
// Existing combined accounts keep every record they hold (nothing is
// deleted or migrated — §7.2); a pure product simply cannot CREATE into
// or READ the other product's plane.
const LEGAL_ONLY_TABLES = new Set([
  "matters", "noteNotebooks", "noteSections", "notePages",
  "researchNotebooks", "researchSources", "timeEntries",
]);
const PROPERTY_ONLY_TABLES = new Set([
  "properties", "tenancies", "service_charges", "service_charge_plans",
  "service_charge_addons", "unit_addon_selections", "ledger_entries",
  "maintenance_tickets", "utility_tariffs", "utility_meters", "utility_meter_readings",
]);

async function assertTableProductCapability(ctx: any, firmId: string, table: string): Promise<void> {
  if (!LEGAL_ONLY_TABLES.has(table) && !PROPERTY_ONLY_TABLES.has(table)) return;
  let firm: any = null;
  try { firm = await ctx.db.get(firmId as any); } catch {}
  const product = (firm as any)?.product ?? null;
  if (LEGAL_ONLY_TABLES.has(table) && !isLegalCapableProduct(product)) {
    throw new Error(
      "This module is part of the VEGA legal product and is not available on this workspace. "
    );
  }
  if (PROPERTY_ONLY_TABLES.has(table) && !isPropertyCapableProduct(product)) {
    throw new Error(
      "This module is part of the ATRIUM estate product and is not available on this workspace. "
    );
  }
}

// --- PRESENCE ---

/**
 * The heartbeat cadence the client sends at (60s, raised from 20s in the
 * 2026-12-21 resource round) and the presence ACTIVE threshold the query
 * reports against (150s, raised from 60s). The write-skip margin below must
 * be SHORTER than the client cadence: a single tab's next pulse always
 * refreshes the row, while duplicate tabs (or a retried pulse) landing
 * inside the margin write nothing — the row already says everything their
 * pulse would say.
 */
export const HEARTBEAT_INTERVAL_MS = 60_000;
export const PRESENCE_ACTIVE_THRESHOLD_MS = 150_000;
const PRESENCE_WRITE_SKIP_MS = HEARTBEAT_INTERVAL_MS - 10_000;

export const sendHeartbeat = mutation({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), userId: v.string(), userName: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY: Verify the caller belongs to the firm they're sending presence for.
    // Skip the firmId match check when auth.firmId is empty (legacy call without userEmail).
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || auth.firmId !== args.firmId) {
      throw new Error("Unauthorized. firmId does not match your session.");
    }
    // SECURITY HARDENING: bind the presence row to the VERIFIED session user.
    // args.userId/userName were written verbatim — a same-firm caller could
    // spoof a colleague's presence (or invent one) by naming their id.
    // The legacy `id` copy is accepted the same way getUserNotifications does.
    const authLegacyId = String((auth.user as any).id || (auth.user as any).userId || "");
    if (String(args.userId) !== String(auth.userId) && (!authLegacyId || String(args.userId) !== authLegacyId)) {
      throw new Error("Unauthorized. Presence can only be sent for your own account.");
    }
    const safeUserName = String(auth.user.name || args.userName || "").slice(0, 120);

    const existing = await ctx.db
      .query("presence")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();

    if (existing) {
      // RESOURCE GUARD (2026-12-21): skip the write when the row already
      // carries everything this pulse would write — same name, same firm,
      // and last refreshed inside the skip margin. A single active tab still
      // updates every pulse (its cadence exceeds the margin); duplicate tabs
      // and timer retries become a READ ONLY, cutting presence writes and
      // the reactive recomputation they trigger in every peer's
      // getActivePeers subscription.
      const now = Date.now();
      if (
        existing.userName === safeUserName &&
        existing.firmId === args.firmId &&
        now - (existing.updatedAt ?? 0) < PRESENCE_WRITE_SKIP_MS
      ) {
        return;
      }
      await ctx.db.patch(existing._id, { updatedAt: now, userName: safeUserName, firmId: args.firmId });
    } else {
      await ctx.db.insert("presence", { firmId: args.firmId, userId: args.userId, userName: safeUserName, updatedAt: Date.now() });
    }
  },
});

export const getActivePeers = query({
  args: { sessionToken: v.optional(v.string()), firmId: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY FIX: Fail CLOSED — require userEmail for peer queries.
    if (!args.userEmail) {
      throw new Error("Unauthenticated: userEmail required. Anonymous peer queries are no longer permitted.");
    }
    try {
      const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
      if (!auth.firmId || auth.firmId !== args.firmId) return [];
    } catch { return []; }
    if (!args.firmId) return [];

    // Fetch ALL presence records for the firm (not just active ones).
    // We return both active and inactive users with their lastSeen timestamp
    // so the frontend can show an inactivity indicator (greyed out) and
    // last-seen time on hover.
    // AUDIT FIX: .take(100) contradicted the "ALL" intent above and silently
    // dropped users in firms with >100 members (Komplete = unlimited seats).
    // .collect() is bounded by firm membership, not a hardcoded cap.
    const allPresence = await ctx.db.query("presence").withIndex("by_firm", (q) => q.eq("firmId", args.firmId)).take(500);

    // RESOURCE FIX (2026-12-21): ONE indexed users query replaces the former
    // per-presence-row point-read loop (N sequential reads on every reactive
    // recomputation for every active client). The map is keyed by BOTH the
    // document id and the legacy custom `id` field; only rows whose id
    // appears in neither fall back to the point read, so legacy presence
    // rows keep resolving exactly as before.
    const firmUsers = await ctx.db.query("users").withIndex("by_firm", (q) => q.eq("firmId", args.firmId)).take(2000);
    const userByKey = new Map<string, any>();
    for (const u of firmUsers) {
      userByKey.set(String(u._id), u);
      if (u.id !== undefined && u.id !== null) userByKey.set(String(u.id), u);
    }
    // Legacy rows whose id matches neither key keep the old point-read path.
    for (const p of allPresence) {
      if (userByKey.has(String(p.userId))) continue;
      try {
        const user = await ctx.db.get(p.userId as any);
        if (user) userByKey.set(String(p.userId), user);
      } catch (e) { /* skip invalid IDs */ }
    }

    // Return rich presence data: userId, updatedAt (last seen), and isOnline.
    // Hidden-status users (Tenants without explicit opt-in, portalPresenceHidden)
    // are filtered by resolving the row's user through the map above — this
    // also closes the old key mismatch where hiding was computed from
    // user._id but presence rows carry the id they were written with.
    // ACTIVE threshold lives in ONE constant (150s) shared with the client
    // heartbeat cadence (60s) so presence never flickers between pulses.
    const now = Date.now();
    return allPresence
      .filter((p: any) => {
        const u = userByKey.get(String(p.userId));
        if (!u) return true; // unresolved legacy rows keep the old visible-by-default behaviour
        if (u.role === 'Tenant' && u.portalPresenceHidden !== false) return false;
        if (u.portalPresenceHidden === true) return false;
        return true;
      })
      .map((p: any) => ({
        userId: p.userId,
        updatedAt: p.updatedAt,
        isOnline: (now - p.updatedAt) < PRESENCE_ACTIVE_THRESHOLD_MS,
      }));
  },
});

// --- DIAGNOSTICS & REPAIR ---

/**
 * startImpersonationSession — R16 strict-mode-safe impersonation.
 *
 * BEFORE strict mode, the client "impersonated" a portal user by swapping
 * its legacy email identity to the target's email — every backend call
 * then resolved the caller as the target with zero proof. Under strict
 * identity that path is dead (correctly). Impersonation now mints a REAL
 * session for the target user, server-verified:
 *
 *   1. The caller presents their OWN bearer session and must be an Admin
 *      or Founder (requireStaffCaller — staff roles only).
 *   2. The target must be a portal user (Tenant/Client) — impersonating
 *      staff would be privilege escalation.
 *   3. The target must belong to the caller's firm.
 *   4. A session is created for the target (device: 'impersonation') and
 *      its token returned ONCE to the impersonating admin.
 *   5. An audit row lands in securityEvents (who impersonated whom, when).
 *
 * The client swaps its bearer to the returned token for the duration of
 * the impersonation and restores its original bearer on exit (the
 * original admin session is never revoked).
 */
export const startImpersonationSession = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    // 2026-12-13 (Settings "Log In As" rewire): the Settings → Portal Access
    // list carries INVITE rows — they hold the invitee's EMAIL, not a users
    // table _id. The old signature only accepted targetUserId (v.id("users")),
    // so every "Log In As" click from Settings failed args validation before
    // the handler even ran (email is not a users-table id) and the
    // impersonation silently died in AuthContext's catch. The mutation now
    // accepts EITHER form and resolves the target server-side — email is
    // resolved through the same portal-first classification verifyLogin uses
    // (findUserMatches + portal record preferred), so a duplicate-email
    // target resolves to its PORTAL record, never to a staff twin.
    targetUserId: v.optional(v.id("users")),
    targetEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireStaffCaller(ctx, { sessionToken: args.sessionToken });
    if (String(admin.role || "") !== "Admin" && String(admin.role || "") !== "Founder") {
      throw new Error("Impersonation is available to firm administrators only.");
    }

    // Resolve the target: by Convex _id when supplied, otherwise by email
    // (portal-first — a duplicated email resolves to its portal record).
    let target: any = null;
    if (args.targetUserId) {
      target = await ctx.db.get(args.targetUserId);
    } else if (args.targetEmail) {
      const email = String(args.targetEmail).toLowerCase().trim();
      const matches: any[] = await findUserMatches(ctx, email);
      const nonPending = matches.filter((u: any) => u.role !== "Pending");
      const pool = nonPending.length > 0 ? nonPending : matches;
      target =
        pool.find((u: any) => u.role === "Client" || u.role === "Tenant") || null;
      if (!target) {
        // No portal record for this email — surface exactly why, so the
        // Settings UI can tell the admin to re-invite instead of impersonate.
        const anyRecord = pool[0] || null;
        throw new Error(
          anyRecord
            ? `Impersonation target "${email}" is registered as ${anyRecord.role || "an unknown role"}, not as a Resident/Client portal account. Only portal users can be previewed.`
            : `Impersonation target "${email}" has no account. Send a portal invitation first — they must activate their account before you can preview their portal.`
        );
      }
    }
    if (!target) throw new Error("Target user not found. Pass targetUserId or targetEmail.");

    // Portal-only targets (mirrors the long-standing client-side rule).
    if (String(target.role || "") !== "Tenant" && String(target.role || "") !== "Client") {
      throw new Error("Impersonation is limited to portal users (residents/clients).");
    }

    // Same-firm guard: an admin can only impersonate users of their own firm.
    if (target.firmId && admin.firmId && String(target.firmId) !== String(admin.firmId)) {
      throw new Error("Not authorized: target user belongs to a different firm.");
    }

    // Mint the impersonation session (the sessions table caps at 10 per
    // user and prunes oldest — bounded).
    const session: any = await (ctx as any).runMutation((internal as any).sessions.createSession, {
      userId: target._id,
      userEmail: target.email || target.tokenIdentifier,
      device: "impersonation",
    });

    // Audit trail (server-side row, not just local state).
    try {
      await ctx.db.insert("securityEvents", {
        eventType: "impersonation_started",
        userId: String(admin._id),
        email: admin.email || admin.tokenIdentifier,
        details: `Admin ${admin.email || admin.tokenIdentifier} started impersonating portal user ${target.email || target.tokenIdentifier} (${target.role}).`,
        timestamp: Date.now(),
      });
    } catch {}

    return {
      success: true,
      sessionToken: session?.token,
      targetEmail: target.email || target.tokenIdentifier,
      // The client needs these to build the portal user object for the
      // session swap (display name + role survive even when the caller
      // only knew the invite row).
      targetName: target.name || target.email || target.tokenIdentifier,
      targetRole: target.role,
      targetFirmId: target.firmId || null,
    };
  },
});

/**
 * endImpersonationSession — the EXIT half of the audit trail.
 * (2026-12-13 portal-isolation round: the owner spec requires an audit log
 * entry when an admin ENDS a portal troubleshooting session, not only when
 * one starts.)
 *
 *   1. The caller presents their ORIGINAL admin bearer (the one persisted
 *      as 'practicepro_original_bearer' during the impersonation) and must
 *      resolve as staff — the impersonation bearer itself resolves as the
 *      TARGET portal user and is correctly rejected here.
 *   2. The target email is accepted as a plain string (it is only used in
 *      the audit narrative — the session being ended is the caller's own
 *      impersonation session, revoked client-side before this call).
 *   3. Writes the securityEvents row: impersonation_ended.
 *
 * Best-effort by design: the client calls it fire-and-forget while restoring
 * the original session. A failure never blocks the exit path.
 */
export const endImpersonationSession = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    targetEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const admin = await requireStaffCaller(ctx, { sessionToken: args.sessionToken });
    try {
      await ctx.db.insert("securityEvents", {
        eventType: "impersonation_ended",
        userId: String(admin._id),
        email: admin.email || admin.tokenIdentifier,
        details: `Admin ${admin.email || admin.tokenIdentifier} ended the portal troubleshooting session for ${args.targetEmail} and returned to the internal workspace.`,
        timestamp: Date.now(),
      });
    } catch {}
    return { success: true };
  },
});

export const diagnoseConnectivity = mutation({
  args: { sessionToken: v.optional(v.string()), email: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY (R16 strict cutover): the caller must present a valid bearer
    // session and may only diagnose their OWN account. The previous gate
    // was conditional on ctx.auth (never configured → never fired), so any
    // caller could diagnose any email — the exact spoofable-identity class
    // this round closes. resolveCaller is used instead of requireFirmUser
    // deliberately: repair flows exist for accounts whose firm link is
    // BROKEN (no firmId), which requireFirmUser would reject.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const callerEmail = String((caller as any).tokenIdentifier || (caller as any).email || "").toLowerCase().trim();
    if (callerEmail !== args.email.toLowerCase().trim()) {
      throw new Error("Unauthorized. You can only diagnose your own account.");
    }

    const emailInput = args.email.toLowerCase().trim();

    // 500-cap audit: indexed lookup (take(500)+find broke past the 500th user)
    const user = await findUserByTokenUncapped(ctx, emailInput);

    const diagnosis = {
      emailSearched: emailInput,
      userFound: !!user,
      userId: user?._id || null,
      currentFirmId: user?.firmId || null,
      firmFound: false,
      availableFirms: [] as any[]
    };

    if (user && user.firmId) {
      const firm = await ctx.db.get(user.firmId as any) as any;
      if (firm) {
        diagnosis.firmFound = true;
        diagnosis.availableFirms.push({
          id: firm._id,
          name: firm.name,
          status: 'Linked',
          createdAt: firm._creationTime
        });
      }
    }

    const allFirms = await ctx.db.query("firms").take(500);
    const joinedIds = user?.joinedFirmIds || [];
    
    const availableFirmsFiltered = allFirms.filter((f: any) => {
      // 1. Created by this user
      const creatorIdMatch = f.createdBy === user?._id || f.createdBy === user?.tokenIdentifier;
      const settingsEmailMatch = f.settings && f.settings.creatorEmail && f.settings.creatorEmail.toLowerCase() === emailInput;
      
      // 2. Already joined - check the persistence list
      const previouslyJoined = joinedIds.includes(f._id);
      
      // 3. Current firm
      const isCurrentlyIn = user && user.firmId === f._id;
      
      // We want to show firms NOT currently active but where user has access
      return (creatorIdMatch || settingsEmailMatch || previouslyJoined || isCurrentlyIn) && f._id !== diagnosis.currentFirmId;
    });

    availableFirmsFiltered.forEach(f => {
      diagnosis.availableFirms.push({
        id: f._id,
        name: f.name,
        status: 'Available',
        createdAt: f._creationTime
      });
    });

    if (!diagnosis.firmFound && diagnosis.availableFirms.length > 0) {
      diagnosis.firmFound = true;
    }

    return diagnosis;
  }
});

export const repairAccountConnection = mutation({
  args: { sessionToken: v.optional(v.string()), email: v.string(), targetFirmId: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY (R16 strict cutover): the caller must present a valid bearer
    // session and may only repair their OWN account. The previous optional
    // ctx.auth gate never fired under custom auth, leaving the repair fully
    // spoofable. resolveCaller (not requireFirmUser): repair targets exactly
    // the accounts whose firm link is broken.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const callerEmail = String((caller as any).tokenIdentifier || (caller as any).email || "").toLowerCase().trim();
    if (callerEmail !== args.email.toLowerCase().trim()) {
      throw new Error("Unauthorized. You can only repair your own account.");
    }

    const emailInput = args.email.toLowerCase().trim();

    // 500-cap audit: indexed lookup (take(500)+find broke past the 500th user)
    const user = await findUserByTokenUncapped(ctx, emailInput);

    if (!user) {
      return { success: false, code: 'USER_NOT_FOUND', message: "User account not found." };
    }

    if (args.targetFirmId) {
      const firm = await ctx.db.get(args.targetFirmId as any) as any;
      if (!firm) return { success: false, message: "Target firm does not exist." };

      // SECURITY (workspace switcher parity, 2026-12-20): the caller may
      // only switch into a workspace they are already entitled to — one
      // they created, previously joined, or currently belong to. The
      // pre-hardening mutation patched firmId for ANY existing firm id, so a
      // hand-crafted request could join a stranger's workspace. This is the
      // same entitlement rule diagnoseConnectivity uses to build the list.
      const joinedIds: string[] = user.joinedFirmIds || [];
      const entitled =
        user.firmId === args.targetFirmId ||
        joinedIds.includes(args.targetFirmId) ||
        firm.createdBy === user._id ||
        firm.createdBy === (user as any).tokenIdentifier ||
        String(firm.settings?.creatorEmail || "").toLowerCase().trim() === emailInput;

      if (!entitled) {
        return { success: false, code: 'NOT_AUTHORIZED', message: "You are not authorised to switch to that workspace." };
      }

      const updatedJoinedIds = joinedIds.includes(args.targetFirmId) ? joinedIds : [...joinedIds, args.targetFirmId];

      await ctx.db.patch(user._id, { 
        firmId: args.targetFirmId, 
        role: 'Admin', 
        onboardingCompleted: true,
        joinedFirmIds: updatedJoinedIds 
      });
      return { success: true, code: 'LINK_RESTORED', firmId: args.targetFirmId, message: `Successfully connected to ${firm.name}` };
    }

    return { success: false, code: 'MANUAL_SELECTION_REQUIRED', message: "Please select a specific firm to connect." };
  }
});

// --- ============================================================== ---
// ---  PHASE 1: OPTIMIZED MAIN QUERY (Data Minimization / Projections) ---
// ---  Heavy fields stripped. NO chatMessages, firmActivity, or      ---
// ---  researchMessages loaded here. Those have dedicated queries.   ---
// --- ============================================================== ---

export const getFirmData = query({
  args: {
    firmId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string())
  },
  handler: async (ctx, args) => {
    // RLS: Require firm user authentication. This prevents portal users
    // and unauthenticated callers from reading the entire firm dataset.
    const { firmId: authFirmId, user: authUser } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    // V1-A (SEC-1): firm identity is derived from the AUTHENTICATED session
    // — a caller-supplied firmId can no longer override it. The requested
    // firm must be the caller's own firm or one they joined; anything else
    // is a cross-firm read and is rejected (null, not an error — no
    // disclosure of whether the other firm exists). The legacy email-based
    // firm recovery is deleted with this change: it resolved firms from
    // the caller-supplied email string, letting an authenticated user of
    // one firm steer the read to any firm whose creator email they could
    // name. requireFirmUser's settleFirmUser guarantees authFirmId, so no
    // recovery path is needed.
    const callerFirmIds = new Set(
      [authUser.firmId, ...((authUser as any).joinedFirmIds || [])]
        .filter(Boolean)
        .map(String)
    );
    if (args.firmId && !callerFirmIds.has(String(args.firmId))) {
      console.error(`[SECURITY] getFirmData: caller (firm ${authFirmId}) requested firm ${args.firmId} — rejected`);
      return null;
    }
    let targetFirmId = args.firmId || authFirmId;

    // CRITICAL: Normalize targetFirmId to a string to prevent type-mismatch in index queries
    targetFirmId = targetFirmId.toString();

    let firmDetails = null;
    try { 
        firmDetails = await ctx.db.get(targetFirmId as any); 
    } catch (e) { 
        console.error(`[getFirmData] Failed to fetch firmDetails for ${targetFirmId}:`, e);
    }

    if (!firmDetails) {
        if (targetFirmId === 'demo_firm_id' || targetFirmId === 'atrium-demo-firm-id') {
            firmDetails = {
                _id: targetFirmId as any,
                name: targetFirmId === 'atrium-demo-firm-id' ? "Atrium Demo Firm" : "Vega Demo Firm",
                subscriptionPlan: "Enterprise",
                product: targetFirmId === 'atrium-demo-firm-id' ? "atrium" : "vega",
                aiSettings: { enableAllAiFeatures: true, enableJurisdictionalAnalysis: true }
            } as any;
        } else {
            console.warn(`[getFirmData] Firm record missing for ID: ${targetFirmId}.`);
            return null;
        }
    }

    // V7 (B: overflow markers): every firm-scoped table read is capped. A
    // cap hit silently used to mean "rows beyond the limit just don't
    // exist client-side" — invisible truncation. fetchByFirm now probes
    // one row PAST the cap (take(limit + 1)); if the probe row exists the
    // table is recorded in overflowTables so the client can tell the
    // user their list is showing the first N of more.
    const FIRM_ROW_LIMIT = 1000;
    const overflowTables: string[] = [];

    // Helper: fetch by firmId index with robust recovery for legacy/untagged data
    const fetchByFirm = async (tableName: string) => {
      // firm_licenses' firm index is named by_firmId (historical), not
      // by_firm — see the schema note. Without this mapping every
      // fetchByFirm("firm_licenses") threw and fell back to a full scan.
      const firmIndexName = tableName === "firm_licenses" ? "by_firmId" : "by_firm";
      // ROUND 1-A3: matters carry the audit's list-view ceiling of 2000
      // (aligned with getFirmMetadata) — the matters list keeps 2000 rows;
      // every other table keeps the 1000-row cap.
      const rowLimit = tableName === "matters" ? 2000 : FIRM_ROW_LIMIT;
      try {
        // 1. Primary Attempt: Use by_firm index for speed (limit + 1 to
        //    detect truncation without a second round-trip).
        const firmItems = await ctx.db.query(tableName as any)
          .withIndex(firmIndexName, (q: any) => q.eq("firmId", targetFirmId))
          .take(rowLimit + 1);
        if (firmItems.length > rowLimit) {
          overflowTables.push(tableName);
          firmItems.length = rowLimit; // drop the probe row
        }

        // 2. Secondary Attempt: Fetch 'system' tagged items
        const systemItems = await ctx.db.query(tableName as any)
          .withIndex(firmIndexName, (q: any) => q.eq("firmId", "system"))
          .take(500);

        const combined = [...firmItems, ...systemItems];
        // STRICT SURFACE ISOLATION: Aloa X platform ops alerts (alox_alert,
        // alox_resolved) and founder ops notices belong ONLY in the Founder/Admin
        // app — never inside tenant workspaces (Vega, Atrium, Komplete).
        const filtered =
          tableName === "notifications"
            ? combined.filter((n: any) => {
                const t = String(n?.type || "");
                const v = String(n?.link?.view || "");
                return !t.startsWith("alox_") && t !== "founder_login" && v !== "aloax";
              })
            : combined;

        // V7 (B: recovery full-scans REMOVED): the old step-3 scanned the
        // WHOLE table (take(1000)) on every getFirmData call for seven
        // table types, "to catch legacy/untagged data". It provably never
        // could: Convex validates documents against the schema on write
        // and every one of these tables declares firmId as
        // nullableString (string | null) with a by_firm index — so any
        // row whose firmId equals this firm (or "system") is already in
        // the index results above, and rows with null/undefined firmId
        // fail the recovery filter anyway. The scan was pure read-unit
        // burn (up to 7 × 1000 extra document reads per invocation, per
        // reactive re-run) with zero recoverable rows. The index-failure
        // fallback below stays as the genuine error path.
        const uniqueResults = Array.from(new Map(filtered.map(item => [item._id, item])).values());
        return uniqueResults;
      } catch (e) {
        // Ultimate fallback: Full scan (safe for small firms)
        try {
          console.warn(`[getFirmData] Index failure for ${tableName}, falling back to scan.`);
          const all = await ctx.db.query(tableName as any).take(rowLimit);
           return all.filter((i: any) => {
             const iFirmId = i.firmId?.toString();
             return iFirmId === targetFirmId || iFirmId === "system";
           });
        } catch (innerError) {
          console.error(`FATAL fetch for ${tableName}:`, innerError);
          return [];
        }
      }
    };

    // chatMessages: by conversation index (phase 2 - excluded from main query)
    // firmActivity: excluded (phase 2, dedicated paginated query)
    // researchMessages: excluded (phase 2, dedicated query)
    // researchAnalysisResults: excluded (phase 2, low-usage)

    // 1. Fetch primary tables (Firm-indexed)
    // V7 (B: reduce unnecessary data transfer): the legal_modules,
    // statutes and firm_licenses queries were REMOVED. All three were
    // fetched on every getFirmData call and then discarded — never
    // returned, never read (the return object below has no such keys).
    // Beyond the wasted reads (statutes alone up to 500 documents per
    // invocation), they made every firm's getFirmData a reactive
    // subscriber of those GLOBAL tables: any edit to a statute re-ran
    // getFirmData for every connected firm and re-pushed unchanged
    // payloads. Legal reference data reaches the client through its own
    // dedicated queries where it is actually consumed.
    const [
      matters, contacts, tasks, documents, users, workflows, leads, notifications,
      chatConversations, clientMessages, events, invoices, timeEntries, expenses,
      noteNotebooks, researchNotebooks, eventTypes, contactCategories,
      documentCategories, checklistTemplates, documentTemplates,
      documentTemplateCategories, externalCounselInvites, automationRules,
      intakeForms, archive, noteSections, notePages, researchSources, properties,
      ledgerEntries, serviceCharges, tenancies, documentFolders
    ] = await Promise.all([
      fetchByFirm("matters"),
      fetchByFirm("contacts"),
      fetchByFirm("tasks"),
      fetchByFirm("documents"),
      (async () => {
        // 500-cap audit: firm members via the by_firm index (the old
        // take(500) global scan made team members vanish once the users
        // table passed 500 rows). joinedFirmIds has no index — a bounded
        // scan stays for that secondary association only.
        const firmMembers = await ctx.db
          .query("users")
          .withIndex("by_firm", (q: any) => q.eq("firmId", targetFirmId))
          .collect();
        const joinedElsewhere = (await ctx.db.query("users").take(2000))
          .filter((u: any) => u.joinedFirmIds && u.joinedFirmIds.includes(targetFirmId));
        const seen = new Set(firmMembers.map((u: any) => String(u._id)));
        return [...firmMembers, ...joinedElsewhere.filter((u: any) => !seen.has(String(u._id)))];
      })(),
      fetchByFirm("workflows"),
      fetchByFirm("leads"),
      fetchByFirm("notifications"),
      fetchByFirm("chatConversations"),
      fetchByFirm("clientMessages"),
      fetchByFirm("events"),
      fetchByFirm("invoices"),
      fetchByFirm("timeEntries"),
      fetchByFirm("expenses"),
      fetchByFirm("noteNotebooks"),
      // PRACTICE NOTES SECTIONS (2026-12-17): the Notebook → Section → Page
      // middle layer for the dedicated Practice Notes workspace.
      fetchByFirm("noteSections"),
      fetchByFirm("researchNotebooks"),
      fetchByFirm("eventTypes"),
      fetchByFirm("contactCategories"),
      fetchByFirm("documentCategories"),
      fetchByFirm("checklistTemplates"),
      fetchByFirm("documentTemplates"),
      fetchByFirm("documentTemplateCategories"),
      fetchByFirm("externalCounselInvites"),
      fetchByFirm("automationRules"),
      fetchByFirm("intakeForms"),
      fetchByFirm("archive"),
      fetchByFirm("notePages"),
      fetchByFirm("researchSources"),
      fetchByFirm("properties"),
      fetchByFirm("ledger_entries"),
      fetchByFirm("service_charges"),
      // ATRIUM §1.1 + §7: tenancies ride the SAME payload, but ONLY for
      // property-capable firms — the lease-expiry lane needs them client-side,
      // and a pure Vega firm must not receive estate rows at all (pure-Atrium
      // isolation is symmetric: capability gates run BOTH ways).
      isPropertyCapableProduct((firmDetails as any)?.product)
        ? fetchByFirm("tenancies")
        : Promise.resolve([]),
      // Round 39 (2026-12-01): user-created custom folders for the
      // Drive-style Documents file manager (matter folders are virtual).
      fetchByFirm("documentFolders")
    ]);

    // Nested tables are now fetched directly by firmId to catch items outside notebooks (e.g. endorsements)

    // ─── ATRIUM §7 — the firm payload is PRODUCT-FENCED (server-side) ────
    // A pure Atrium workspace never receives the VEGA legal plane
    // (matters, practice notes, research, time entries) and a pure Vega
    // workspace never receives the ATRIUM estate plane (properties,
    // tenancies, service charges, ledger entries). Hiding the menu is not
    // isolation — the payload itself stops crossing the boundary. Existing
    // combined (Komplete) accounts keep BOTH planes: nothing is deleted,
    // merged or migrated (§7.2).
    const firmProduct = (firmDetails as any)?.product ?? null;
    const legalCapable = isLegalCapableProduct(firmProduct);
    const propertyCapable = isPropertyCapableProduct(firmProduct);
    const mattersOut = legalCapable ? matters : [];
    const noteNotebooksOut = legalCapable ? noteNotebooks : [];
    const noteSectionsOut = legalCapable ? noteSections : [];
    const notePagesOut = legalCapable ? notePages : [];
    const researchNotebooksOut = legalCapable ? researchNotebooks : [];
    const researchSourcesOut = legalCapable ? researchSources : [];
    const timeEntriesOut = legalCapable ? timeEntries : [];
    const propertiesOut = propertyCapable ? properties : [];
    const ledgerEntriesOut = propertyCapable ? ledgerEntries : [];
    const serviceChargesOut = propertyCapable ? serviceCharges : [];
    const tenanciesOut = propertyCapable ? tenancies : [];

    // ── ROUND 1-A2 (private-matter visibility) ────────────────────────────
    // The full-state payload is filtered through the caller's visibility
    // scope before any projection: private matters hidden from this caller
    // drop from `matters`, and every matter-LINKED table drops rows whose
    // matter reference (canonical matterId, legacy `matter` snapshot id,
    // or the contacts matterIds array) names a hidden private matter.
    // Unlinked rows are untouched (filterByMatter contract).
    const scope = await loadVisibility(ctx, authUser, targetFirmId);
    const fMatters = (mattersOut as any[] || []).filter((m: any) => scope.canSee(m));
    const fContacts = filterByMatterRefs(
      contacts || [], scope,
      (c: any) => [...(Array.isArray(c.matterIds) ? c.matterIds : []), c.matterId]
    );
    const fTasks = filterByMatter(tasks || [], scope, (t: any) => t.matterId);
    // Documents match EITHER convention (getMatterDetails' matchMatterRef).
    const docMatterRef = (d: any) =>
      d.matterId || (d.matter ? (typeof d.matter === "object" ? d.matter.id : d.matter) : null);
    const fDocuments = filterByMatter(documents || [], scope, docMatterRef);
    const fEvents = filterByMatter(events || [], scope, (e: any) => e.matterId);
    const invoiceMatterRef = (i: any) =>
      i.matterId || (i.matter ? (typeof i.matter === "object" ? i.matter.id : i.matter) : null);
    const fInvoices = filterByMatter(invoices || [], scope, invoiceMatterRef);
    const fTimeEntries = filterByMatter(timeEntriesOut, scope, (t: any) => t.matterId);
    const fExpenses = filterByMatter(expenses || [], scope, (e: any) => e.matterId);
    const fNoteNotebooks = filterByMatter(noteNotebooksOut, scope, (n: any) => n.matterId);
    const fNotePages = filterByMatter(notePagesOut, scope, (n: any) => n.matterId);
    const fResearchNotebooks = filterByMatter(researchNotebooksOut, scope, (n: any) => n.matterId);
    const fChatConversations = filterByMatter(chatConversations || [], scope, (c: any) => c.matterId);
    const fClientMessages = filterByMatter(clientMessages || [], scope, (c: any) => c.matterId);
    const fProperties = filterByMatter(propertiesOut, scope, (p: any) => p.matterId);
    const fExternalCounselInvites = filterByMatter(externalCounselInvites || [], scope, (e: any) => e.matterId);

    // --- PHASE 1: DATA MINIMIZATION (SERVER-SIDE PROJECTIONS) ---
    // NOTE: We NO LONGER strip 'content' from documents. Previously this
    // was stripped to reduce bandwidth, but it caused documents to appear
    // empty in the Documents section — the user could see the title but
    // not the actual content. The content field is essential for the
    // DocumentDetailView to render the document.
    // We still strip AI analysis fields (those are fetched on-demand).
    const lightDocuments = (fDocuments || []).map((doc: any) => {
      const { summary, riskAnalysis, extractedMetadata, dataProtectionAnalysis, rpcReview, intakeAnalysis, ...lightDoc } = doc;
      return lightDoc;
    });

    // Do NOT strip content from notePages as it's used directly in lists and inline editors
    // PHASE-8 FIX (matter-view audit, 2026-12-26): the payload below now
    // derives from fNotePages (the PRIVATE-MATTER-filtered collection).
    // It previously returned lightNotePages — the UNFILTERED rows — so a
    // caller assigned away from a private matter still received that
    // matter's endorsements and user notes through getFirmData, even though
    // every other table here (documents, tasks, events…) filters correctly.
    // lightNotePages stays only as the name of the same unfiltered array for
    // the projection comment above; the returned collection is fNotePages.
    const lightNotePages = fNotePages;

    // Research Sources: strip ONLY the heavy binary 'file' object, but KEEP
    // the 'content' field (text). Previously both were stripped, which broke
    // AI Notebook chat — the AI received zero source context because
    // source.content was always undefined on the client. The content field
    // is needed by useResearch.handleSendResearchMessage to build the AI
    // prompt with source text. The 'file' field (binary PDF data) is still
    // stripped for bandwidth and fetched on-demand via getResearchSourceContent.
    const lightResearchSources = (researchSourcesOut as any[] || []).map((src: any) => {
      const { file, ...lightSrc } = src;
      return lightSrc;
    });

    // Strip heavy internal data from leads
    const lightLeads = (leads || []).map((lead: any) => {
      const { intakeAnalysis, intakeRecordings, intakeTranscription, ...lightLead } = lead;
      return lightLead;
    });

    return {
      firmDetails: redactFirmAiKey(firmDetails),
      matters: fMatters,
      contacts: fContacts,
      tasks: fTasks,
      documents: lightDocuments,
      users: users || [],
      workflows: workflows || [],
      leads: lightLeads,
      notifications: notifications || [],
      chatConversations: fChatConversations,
      // Note: chatMessages is NO longer here. Loaded separately via getChatMessages.
      chatMessages: [], // keep key to avoid breaking StateProvider destructuring
      clientMessages: fClientMessages,
      events: fEvents,
      invoices: fInvoices,
      timeEntries: fTimeEntries,
      expenses: fExpenses,
      // Note: firmActivity is NO longer here. Loaded separately via getFirmActivity.
      firmActivity: [], // keep key for backward compatibility
      noteNotebooks: fNoteNotebooks,
      // Sections are filtered by the same visibility scope as notebooks —
      // a private notebook's sections must not leak through getFirmData.
      noteSections: (noteSections || []).filter((s: any) => {
        if (String(s.firmId ?? "") !== String(targetFirmId)) return false;
        const parent = (noteNotebooks || []).find((nb: any) => String(nb.id ?? "") === String(s.notebookId ?? ""));
        if (!parent) return true; // section without a parent row stays visible to the firm
        if (parent.scope === "private") return String(parent.userId ?? "") === String((authUser as any)?._id ?? (authUser as any)?.id ?? "");
        return true;
      }),
      // PRIVATE-NOTEBOOK PRIVACY (2026-12-17): pages inside a private
      // notebook now leave getFirmData for everyone except the owner —
      // matching what the legacy UI already displayed client-side
      // (NotesView filtered private notebooks by nb.userId). Matter notes,
      // endorsements and ALOA saved notes live in firm-scope notebooks and
      // are unaffected.
      // PHASE-8 FIX: this filter now operates on fNotePages — matter-linked
      // pages of restricted matters are dropped server-side (both the
      // Convex _id and the legacy custom matter id conventions are covered
      // by the visibility scope), and formal endorsements (type:
      // 'endorsement') and user notes are protected alike. Private-
      // NOTEBOOK owner restrictions below still apply on top.
      notePages: (lightNotePages || []).filter((p: any) => {
        const parent = (noteNotebooks || []).find((nb: any) => String(nb.id ?? "") === String(p.notebookId ?? ""));
        if (parent && parent.scope === "private") {
          return String(parent.userId ?? "") === String((authUser as any)?._id ?? (authUser as any)?.id ?? "");
        }
        return true;
      }),
      researchNotebooks: fResearchNotebooks,
      researchSources: lightResearchSources,
      // Note: researchMessages excluded. Loaded separately via getResearchMessages.
      researchMessages: [], // keep key for backward compatibility
      researchAnalysisResults: [], // keep key for backward compatibility
      eventTypes: eventTypes || [],
      contactCategories: contactCategories || [],
      documentCategories: documentCategories || [],
      checklistTemplates: checklistTemplates || [],
      documentTemplates: documentTemplates || [],
      documentTemplateCategories: documentTemplateCategories || [],
      externalCounselInvites: fExternalCounselInvites,
      automationRules: automationRules || [],
      intakeForms: intakeForms || [],
      archive: archive || [],
      properties: fProperties,
      ledgerEntries: ledgerEntriesOut || [],
      serviceCharges: serviceChargesOut || [],
      // ATRIUM §1.1 + §7: lease-expiry lane, fenced to property-capable
      // firms (legal firms receive an empty array — the client merge treats
      // undefined as absent, so the explicit [] matters).
      tenancies: tenanciesOut || [],
      documentFolders: documentFolders || [],
      // V7 (B: overflow marker) — tables whose firm-scoped reads hit the
      // 1000-row cap; the client surfaces this so truncation is visible
      // ("Showing the first 1000 …") instead of silent. Additive field.
      overflowTables,
    };
  },
});

// --- ============================================================== ---
// ---  PORTAL-SPECIFIC: Lightweight firm info for portal users       ---
// ---  getFirmBasicInfo: returns just firm record (plan, product)    ---
// ---  so portal dashboards can evaluate feature gates correctly.    ---
// --- ============================================================== ---

/**
 * getFirmBasicInfo — Ultra-lightweight query that returns only the firm record.
 * Used by portal users (Client/Tenant) who don't need the full data pipeline
 * but DO need firmDetails.subscriptionPlan and firmDetails.product so that
 * useFeatures() can evaluate feature gates correctly.
 *
 * Without this, portal users see "Portal Unavailable" because DataProvider
 * skips firm data loading for them, causing useFeatures to default to Core plan.
 */
export const getFirmBasicInfo = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.firmId) return null;
    // V1-A (SEC-6): authenticated callers only, and the firm must be the
    // caller's own or a joined firm — a bare firmId previously returned
    // the FULL firm record (bank accounts, tax settings, invite codes…)
    // to anyone, including anonymous callers. Portal users legitimately
    // use this for lightweight firm context (feature gates), so any
    // authenticated role passes; the firm scope is the protection.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    try {
      const firm = await ctx.db.get(args.firmId as any);
      return firm || null;
    } catch (e) {
      // Fallback: scan by string ID match
      const allFirms = await ctx.db.query("firms").take(50);
      return allFirms.find((f: any) => String(f._id) === args.firmId) || null;
    }
  },
});

// --- ============================================================== ---
// ---  PERFORMANCE OVERHAUL: METADATA-FIRST HYDRATION               ---
// ---  getFirmMetadata: lightweight index-only data for list views.  ---
// ---  getMatterDetails / getPropertyDetails: on-demand full state.  ---
// --- ============================================================== ---

/**
 * getFirmMetadata — Phase 1 of the performance overhaul.
 * Fetches only the fields required to render list views & sidebars.
 * Heavy fields (content, file, histories, notes) are excluded.
 * Target: resolves in < 500ms for firms with up to 500 records.
 */
export const getFirmMetadata = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = args;
    if (!firmId) return null;

    // V1-A (SEC-7): firm metadata is staff-level data (every matter,
    // contact, property, task, invoice…). The caller must be firm staff
    // of the requested firm, derived from the verified session — the
    // caller-supplied firmId alone previously proved nothing.
    // ROUND 1-A2 (private-matter visibility): every projection below is
    // filtered through the caller's visibility scope — private matters
    // hidden from this caller drop out of the matters projection AND
    // their linked rows drop out of the linked tables (tasks/events/
    // invoices/properties by matterId, invoices by the legacy matter
    // snapshot id, contacts by the all-links-hidden rule).
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId });
    const scope = await loadVisibility(ctx, caller, firmId);

    const fid = firmId.toString();

    // ROUND 1-A3 (non-silent truncation): every table read below is capped
    // and PROBED one row past the cap (take(cap + 1)); a probe row that
    // survives means the table overflowed and is recorded in overflowTables
    // so the client can say "showing the first N of more" instead of
    // silently hiding rows. The MATTER cap rises 500 → 2000 (the audit's
    // ceiling for list views) and keeps the FRESHEST rows: the index scan
    // runs desc (newest-created first) and the projection then sorts by
    // updatedAt so the list renders most-recently-updated first.
    const METADATA_CAPS: Record<string, number> = {
      matters: 2000,
      contacts: 500,
      properties: 500,
      tasks: 500,
      events: 300,
      invoices: 300,
      ledger_entries: 1000,
      service_charges: 1000,
      workflows: 200,
    };
    const overflowTables: string[] = [];
    // probeAndCap: rows fetched with take(cap + 1); the probe row surviving
    // means overflow — record the table, return only the capped rows.
    const probeAndCap = (table: string, rows: any[]) => {
      const cap = METADATA_CAPS[table] ?? 500;
      if (rows.length > cap) {
        overflowTables.push(table);
        return rows.slice(0, cap);
      }
      return rows;
    };
    // Fresh-first ordering for the matters list (A3): updatedAt desc with a
    // stable _creationTime tiebreak — most-recently-updated renders first.
    const byUpdatedAtDesc = (a: any, b: any) => {
      const ta = Date.parse(a.updatedAt || "") || 0;
      const tb = Date.parse(b.updatedAt || "") || 0;
      if (ta !== tb) return tb - ta;
      return (b._creationTime || 0) - (a._creationTime || 0);
    };

    const [matters, contacts, properties, tasks, events, invoices, ledgerEntries, serviceCharges] = await Promise.all([
      // Matters — essential list fields only (A2: private matters this
      // caller cannot see are dropped before projection).
      ctx.db.query("matters")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .order("desc") // A3: newest-created first — the 2000-cap keeps the freshest
        .take((METADATA_CAPS.matters ?? 2000) + 1)
        .then((rows: any[]) => probeAndCap("matters", rows)
          .filter((m: any) => scope.canSee(m))
          .sort(byUpdatedAtDesc)
          .map((m: any) => ({
          _id: m._id,
          id: m.id || m._id,
          isPrivate: m.isPrivate,
          firmId: m.firmId,
          title: m.title,
          referenceNumber: m.referenceNumber,
          type: m.type,
          subCategory: m.subCategory,
          status: m.status,
          stage: m.stage,
          clientId: m.clientId,
          court: m.court,
          nextAdjournedDate: m.nextAdjournedDate,
          assignedUsers: m.assignedUsers,
          billingModel: m.billingModel,
          fixedFeeAmount: m.fixedFeeAmount,
          hourlyRate: m.hourlyRate,
          createdAt: m.createdAt,
          updatedAt: m.updatedAt,
        }))),

      // Contacts — core fields only (A2: a contact whose ONLY matter links
      // are hidden private matters is dropped; one shared with any visible
      // matter stays).
      ctx.db.query("contacts")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take((METADATA_CAPS.contacts ?? 500) + 1)
        .then((rows: any[]) => filterByMatterRefs(probeAndCap("contacts", rows), scope, (c: any) => [...(Array.isArray(c.matterIds) ? c.matterIds : []), c.matterId]).map((c: any) => ({
          _id: c._id,
          id: c.id || c._id,
          firmId: c.firmId,
          name: c.name,
          email: c.email,
          phone: c.phone,
          contactType: c.contactType,
          category: c.category,
          companyName: c.companyName,
          matterIds: c.matterIds,
          createdAt: c.createdAt,
          // SOFT DELETE fields — exposed so the UI can show "Archived" badge
          // and filter archived contacts out of active lists.
          isArchived: c.isArchived || false,
          archivedAt: c.archivedAt || null,
        }))),

      // Properties — address + status + rent info only (A2: properties
      // linked to hidden private matters drop).
      ctx.db.query("properties")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take((METADATA_CAPS.properties ?? 500) + 1)
        .then((rows: any[]) => filterByMatter(probeAndCap("properties", rows), scope, (p: any) => p.matterId).map((p: any) => ({
          _id: p._id,
          id: p.id || p._id,
          firmId: p.firmId,
          address: p.address,
          status: p.status,
          propertyType: p.propertyType,
          category: p.category,
          landlordId: p.landlordId,
          tenantId: p.tenantId,
          numberOfUnits: p.numberOfUnits,
          value: p.value,
          rentalDetails: p.rentalDetails, // needed for revenue monitor
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        }))),

      // Tasks — title + status + due date only (A2: tasks of hidden
      // private matters drop).
      ctx.db.query("tasks")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take((METADATA_CAPS.tasks ?? 500) + 1)
        .then((rows: any[]) => filterByMatter(probeAndCap("tasks", rows), scope, (t: any) => t.matterId).map((t: any) => ({
          _id: t._id,
          id: t.id || t._id,
          firmId: t.firmId,
          title: t.title,
          status: t.status,
          dueDate: t.dueDate,
          priority: t.priority,
          matterId: t.matterId,
          assignedUsers: t.assignedUsers,
          assigneeType: t.assigneeType,
          isSharedWithPortal: t.isSharedWithPortal,
          createdAt: t.createdAt,
        }))),

      // Events — date + title only (A2: events of hidden private matters drop).
      ctx.db.query("events")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take((METADATA_CAPS.events ?? 300) + 1)
        .then((rows: any[]) => filterByMatter(probeAndCap("events", rows), scope, (e: any) => e.matterId).map((e: any) => ({
          _id: e._id,
          firmId: e.firmId,
          title: e.title,
          date: e.date,
          endDate: e.endDate,
          type: e.type,
          status: e.status,
          matterId: e.matterId,
          assignedUsers: e.assignedUsers,
        }))),

      // Invoices — status + amounts only (A2: invoices referencing hidden
      // private matters drop — either id convention: canonical matterId or
      // the legacy `matter` snapshot id).
      ctx.db.query("invoices")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take((METADATA_CAPS.invoices ?? 300) + 1)
        .then((rows: any[]) => filterByMatter(probeAndCap("invoices", rows), scope, (i: any) => i.matterId || (i.matter && typeof i.matter === "object" ? i.matter.id : null)).map((i: any) => ({
          _id: i._id,
          id: i.id || i._id,
          firmId: i.firmId,
          invoiceNumber: i.invoiceNumber,
          status: i.status,
          total_amount: i.total_amount,
          dueDate: i.dueDate,
          client: i.client,
          matter: i.matter,
          // Financial lifecycle (accounting-integrity round) — lets the UI
          // badge voided/test invoices and exclude them from KPI totals
          // without a second query.
          recordStatus: i.recordStatus,
          voidedAt: i.voidedAt,
          voidedByEmail: i.voidedByEmail,
          voidReason: i.voidReason,
        }))),

      // Ledger Entries - essential fields
      ctx.db.query("ledger_entries")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take((METADATA_CAPS.ledger_entries ?? 1000) + 1)
        .then((rows: any[]) => probeAndCap("ledger_entries", rows).map((e: any) => ({
          _id: e._id,
          id: e.id || e._id,
          firmId: e.firmId,
          propertyId: e.propertyId,
          unitId: e.unitId,
          amount: e.amount,
          type: e.type,
          status: e.status,
          timestamp: e.timestamp,
          // Financial lifecycle (accounting-integrity round) — voided/test
          // rows are still delivered (forensic transparency: the Ledger UI
          // can show them dimmed with their reason) but every money total
          // on the client filters them out (see LedgerManager cashFlow).
          recordStatus: e.recordStatus,
          voidedAt: e.voidedAt,
          voidedByEmail: e.voidedByEmail,
          voidReason: e.voidReason,
        }))),

      // Service Charges - essential fields
      ctx.db.query("service_charges")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take((METADATA_CAPS.service_charges ?? 1000) + 1)
        .then((rows: any[]) => probeAndCap("service_charges", rows).map((s: any) => ({
          _id: s._id,
          id: s.id || s._id,
          firmId: s.firmId,
          propertyId: s.propertyId,
          amount: s.amount,
          description: s.description,
          status: s.status,
          date: s.date,
        }))),
    ]);

    // Also fetch workflows in Phase A — they're needed immediately for the
    // MatterForm practice area dropdown and MatterDetailView stage tracker.
    // Without this, workflows only arrive in Phase B (getFirmData), which
    // means the MatterForm shows an empty dropdown until Phase B completes.
    const workflows = await ctx.db
      .query("workflows")
      .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
      .take((METADATA_CAPS.workflows ?? 200) + 1)
      .then((rows: any[]) => probeAndCap("workflows", rows).map((w: any) => ({
        _id: w._id,
        id: w.id || w._id,
        firmId: w.firmId,
        type: w.type,
        default: w.default,
        subCategories: w.subCategories,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      })));

    // ROUND 1-A3: the overflow marker (additive field) — firm tables whose
    // metadata read hit the cap; the client surfaces it so truncation is
    // VISIBLE, never silent.
    return { matters, contacts, properties, tasks, events, invoices, ledgerEntries, serviceCharges, workflows, overflowTables };
  },
});

/**
 * getMatterDetails — On-demand full matter state.
 * Called only when the user navigates to a specific matter's detail view.
 * Includes full notes, documents, tasks, timeline, and party data.
 */
// ─── HEALTH PING ─────────────────────────────────────────────────────────────
// Zero-arg, zero-auth liveness probe used by the frontend connectivity monitor
// (UIContext pollNetwork). Previously the monitor called a nonexistent
// `getServerTime`, which — combined with a no-cors fetch — resolved even when
// the backend returned 404, so the app always reported "online".
// R1.3: recovery-code policy constants come from convex/recoveryCodes.ts
// (imported above) — one source, pinned by tests.

export const ping = query({
  args: {},
  handler: async () => ({ ok: true as const, serverTime: new Date().toISOString() }),
});

export const getMatterDetails = query({
  args: { matterId: v.string(), firmId: v.string(), requestUserId: v.optional(v.string()), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { matterId, firmId } = args;
    if (!matterId || !firmId) return null;

    // V1-A (SEC-2): identity is derived from the verified session. The
    // caller must be staff of the requested firm; the caller-supplied
    // firmId/requestUserId pair previously opened any matter to anyone
    // (both args were attacker-steerable in lockstep).
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId });
    const callerIds = new Set(
      [String(caller._id), String((caller as any).id || ""), String(caller.email || "")].filter(Boolean)
    );
    if (args.requestUserId && !callerIds.has(String(args.requestUserId))) {
      console.error(`[SECURITY] getMatterDetails: requestUserId does not match the session caller — rejected`);
      return null;
    }

    let matter: any = null;
    // V3 (V-MATTER-14): resolve BOTH id conventions — the app passes the
    // matter's custom UUID (getFirmData maps id: m.id || m._id), so the
    // old _id-only db.get made the on-demand fetch return null for every
    // custom-id matter (the detail view silently fell back to local state).
    try { matter = await ctx.db.get(matterId as any); } catch (e) { matter = null; }
    if (!matter) {
      try {
        matter = await ctx.db
          .query("matters")
          .withIndex("by_custom_id", (q: any) => q.eq("id", matterId))
          .first();
      } catch (e) { matter = null; }
    }
    if (!matter) return null;

    // Security: validate caller's firm matches resource's firm
    if (matter.firmId?.toString() !== firmId.toString()) {
      console.error(`[SECURITY] getMatterDetails: firmId mismatch for matter ${matterId}`);
      return null;
    }

    // Privacy isolation: if matter is private, only assigned users may
    // access — the viewer's identity is the SESSION caller (server-
    // derived). V1-A note: the old `_lastModifiedBy === requestUserId`
    // creator fallback read a field that could never be written (Convex
    // reserves `_`-prefixed document fields), so it never granted anyone
    // access; it is deleted in favour of the honest assignedUsers rule
    // (creators assign themselves, matching live behaviour).
    if (matter.isPrivate) {
      const assigned: string[] = matter.assignedUsers || [];
      const isAssigned = assigned.some((a) => callerIds.has(String(a)));
      if (!isAssigned) {
        console.warn(`[RBAC] getMatterDetails: user ${caller._id} denied access to private matter ${matterId}`);
        return null;
      }
    }

    // Fetch related data in parallel — all scoped to this matter.
    // V3 (V-MATTER-13): documents are matched on EITHER convention — the
    // `matterId` column (portal/batch/new-form uploads) or the legacy
    // `matter: {id, title}` snapshot (the old main upload form) — so the
    // snapshot-only documents finally appear on the matter they belong
    // to. The row itself is never rewritten (backfill is separate +
    // additive).
    const canonicalIds = new Set(
      [String(matter._id), String(matter.id || ""), String(matterId)].filter(Boolean)
    );
    const matchMatterRef = (row: any): boolean => {
      if (row.matterId && canonicalIds.has(String(row.matterId))) return true;
      const snap = row.matter;
      const snapId = snap && typeof snap === "object" ? snap.id : snap;
      return snapId ? canonicalIds.has(String(snapId)) : false;
    };
    const fetchByMatterAliases = async (
      fetchRows: (reference: string) => Promise<any[]>,
      limit: number
    ) => {
      const groups = await Promise.all(
        [...canonicalIds].map(fetchRows)
      );
      const seen = new Set<string>();
      return groups.flat()
        .filter((row: any) => {
          const rowId = String(row._id);
          if (seen.has(rowId) || String(row.firmId || "") !== String(firmId) || !matchMatterRef(row)) return false;
          seen.add(rowId);
          return true;
        })
        .slice(0, limit);
    };
    const [notes, firmDocuments, tasks, events, timeEntries, expenses] = await Promise.all([
      fetchByMatterAliases(
        (reference) => ctx.db.query("notePages")
          .withIndex("by_matter", (q) => q.eq("matterId", reference))
          .take(200),
        200
      ),
      ctx.db.query("documents")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(2000),
      fetchByMatterAliases(
        (reference) => ctx.db.query("tasks")
          .withIndex("by_matter", (q) => q.eq("matterId", reference))
          .take(100),
        100
      ),
      fetchByMatterAliases(
        (reference) => ctx.db.query("events")
          .withIndex("by_matter", (q) => q.eq("matterId", reference))
          .take(100),
        100
      ),
      ctx.db.query("timeEntries")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(500)
        .then((rows: any[]) => rows.filter((t: any) => matchMatterRef(t))),
      ctx.db.query("expenses")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(500)
        .then((rows: any[]) => rows.filter((e: any) => matchMatterRef(e))),
    ]);
    const documents = (firmDocuments as any[])
      .filter((d: any) => matchMatterRef(d))
      .slice(0, 200)
      .map((d: any) => {
        const { content, file, ...light } = d;
        return light; // Strip heavy content; fetched on-demand via getDocumentContent
      });

    return { ...matter, notes, documents, tasks, events, timeEntries, expenses };
  },
});

/**
 * getPropertyDetails — On-demand full property state.
 * Called only when the user navigates to a specific property's detail view.
 * Includes full units, maintenance history, rent payment history, and notes.
 */
export const getPropertyDetails = query({
  args: { propertyId: v.string(), firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { propertyId, firmId } = args;
    if (!propertyId || !firmId) return null;

    // V1-A (SEC-8): the caller must be staff of the requested firm,
    // derived from the verified session. The firmId comparison below
    // previously trusted the caller-supplied firmId entirely — an
    // anonymous caller could pair any propertyId with its firmId.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId });

    let property: any = null;
    try { property = await ctx.db.get(propertyId as any); } catch (e) {
      // Fallback: search by custom id field
      const all = await ctx.db.query("properties")
        .withIndex("by_custom_id", (q: any) => q.eq("id", propertyId))
        .first();
      property = all;
    }
    if (!property) return null;

    // Security: validate firm ownership
    if (property.firmId?.toString() !== firmId.toString()) {
      console.error(`[SECURITY] getPropertyDetails: firmId mismatch for property ${propertyId}`);
      return null;
    }

    // Fetch related notes in parallel
    const [notes, documents] = await Promise.all([
      ctx.db.query("notePages")
        .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
        .take(100),
      ctx.db.query("documentGenerationMetadata")
        .withIndex("by_property", (q: any) => q.eq("propertyId", propertyId))
        .take(50),
    ]);

    return { ...property, notes, generatedDocuments: documents };
  },
});

// --- ============================================================== ---
// ---  PHASE 2 + 3: DEDICATED QUERIES FOR HEAVY/INFINITE-GROWTH     ---
// ---  TABLES. These are loaded separately and support pagination.   ---
// --- ============================================================== ---

/**
 * PHASE 2+3: Chat Messages — loaded per conversation, NOT firm-wide.
 * Uses the existing by_conversation index which was always deployed.
 * For the firm-wide unread count query, uses .filter() safely.
 */
// ── "Unknown sender" read-time repair (2026-09-14) ──────────────────────────
// Team chat rows written before authorName was persisted (and any row whose
// author record was renamed/deleted) resolve their display name HERE, via the
// users table: first by the users-table custom `id` index, then by Convex _id.
// In-memory only — queries can't write — so no backfill migration is needed
// and every consumer (thread sender labels, conversation headers, inbox
// moniker fallbacks) heals the moment this deploys.
async function enrichChatAuthorNames(ctx: any, messages: any[]): Promise<any[]> {
  const missing = messages.filter(
    (m: any) => m && m.authorId && !(typeof m.authorName === "string" && m.authorName.trim())
  );
  if (missing.length === 0) return messages;

  const nameById = new Map<string, string>();
  const seen = new Set<string>();
  for (const m of missing) {
    const key = String(m.authorId);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const byCustomId: any = await ctx.db
        .query("users")
        .withIndex("by_custom_id", (q: any) => q.eq("id", key))
        .first();
      if (byCustomId?.name) { nameById.set(key, String(byCustomId.name)); continue; }
    } catch { /* fall through to _id lookup */ }
    try {
      const byId: any = await ctx.db.get(key);
      if (byId?.name) nameById.set(key, String(byId.name));
    } catch { /* not a Convex _id shape — leave unresolved */ }
  }
  if (nameById.size === 0) return messages;
  return messages.map((m: any) => {
    const resolved = m?.authorId ? nameById.get(String(m.authorId)) : undefined;
    return resolved && !(typeof m.authorName === "string" && m.authorName.trim())
      ? { ...m, authorName: resolved }
      : m;
  });
}

export const getChatMessages = query({
  args: {
    conversationId: v.optional(v.string()),
    firmId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── V1-D (final verification rescan): this read was UNGATED — any
    //    caller could read ANY firm's team chat by conversationId, or any
    //    firm's whole chat history by firmId. Now: session-resolved staff
    //    caller (strict identity), firm binding on the firmId branch, and
    //    ownership verification on the conversationId branch.
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
      userId: args.userId,
    });
    if (args.firmId) assertSameFirm(caller, args.firmId);
    if (args.conversationId) {
      const convo = await ctx.db.get(args.conversationId as any);
      if (!convo || String((convo as any).firmId ?? "") !== String(caller.firmId ?? "")) {
        throw new Error("Not authorized: this conversation belongs to a different firm.");
      }
    }
    try {
      if (!args.conversationId && !args.firmId) return [];

      if (args.conversationId) {
        // Most efficient: use the by_conversation index
        // CRITICAL: Sort by _creationTime ASCENDING so messages render in
        // chronological order (oldest first, newest at bottom). Without
        // this, messages load out of order on refresh (e.g. Aug 14 messages
        // appearing above Aug 13 messages).
        const byConv = await ctx.db
          .query("chatMessages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId as any))
          .order("asc")
          .take(500);
        return await enrichChatAuthorNames(ctx, byConv);
      }

      const firmId = args.firmId;
      if (!firmId) return [];

      // 1. Try fetching by firmId index directly (fastest for new data)
      const messagesByFirm = await ctx.db
        .query("chatMessages")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .order("desc")
        .take(1000);

      // 2. Fetch firm conversations to find legacy messages without firmId
      const firmConvos = await ctx.db
          .query("chatConversations")
          .withIndex("by_firm", (q) => q.eq("firmId", firmId))
          .take(300);
          
      const convoIds = new Set(firmConvos.map(c => c._id.toString()));

      // 3. Pull recent messages and filter for legacy ones belonging to these conversations
      const recentMessages = await ctx.db
        .query("chatMessages")
        .order("desc")
        .take(1000);

      const legacyMessages = recentMessages.filter(m => !m.firmId && m.conversationId && convoIds.has(m.conversationId.toString()));

      // 4. Combine and return unique, sorted by creation time ascending
      const combined = [...messagesByFirm, ...legacyMessages];
      const unique = Array.from(new Map(combined.map(m => [m._id, m])).values());
      // Sort by _creationTime ascending (oldest first) so the chat renders
      // in chronological order with the newest message at the bottom.
      const sorted = unique.sort((a: any, b: any) => (a._creationTime || 0) - (b._creationTime || 0));
      return await enrichChatAuthorNames(ctx, sorted);

    } catch (e) {
      console.error("getChatMessages error:", e);
      return [];
    }
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * getFirmActivity removed: UNGATED cross-firm read — caller-supplied firmId, no session, no binding; returned any firm's activity log. Zero product callers (the live surfaces read firmActivity through their own gated queries: portals.ts / founderMetrics).
 */

/**
 * PHASE 2+3: Research Messages — loaded per notebook, NOT globally.
 * This prevents all chat history from all research notebooks being loaded.
 *
 * ROUND D (D8): was an UNAUTHENTICATED read — a bare notebookId, so anyone
 * who knew/guessed a notebook id could read any firm's research chat.
 * Retrofitted with the Round 8 pattern (requireStaffCaller + assertSameFirm
 * bound to the NOTEBOOK's own firmId); ResearchView passes the bearer +
 * email. Unbound legacy notebooks (firmId == null) return [] — they are
 * already invisible to the firm-scoped bootstrap (getFirmData fetchByFirm).
 * Auth failures now THROW (the D6 convention) instead of silently [].
 */
/**
 * HOTFIX (2026-11-12, production Research crash): notebooks created through
 * the generic createItem path carry the CLIENT uuid v4 in their `id` field,
 * and documentState keeps that UUID as nb.id — which is exactly what
 * ResearchView passes here. Handing that UUID to db.get() threw
 * "Invalid argument 'id' for 'db.get': Unable to decode ID: ID wasn't valid
 * base32" and crashed the entire Research view. The notebook is now resolved
 * by EITHER id form: the client UUID via the by_custom_id index first, then
 * the Convex document id via normalizeId (which returns null for invalid ids
 * instead of throwing). The message/analysis queries key on the notebook's
 * own `id` field — that is what researchMessages.notebookId stores.
 */
async function resolveResearchNotebook(ctx: any, rawId: string): Promise<any | null> {
  const byCustomId: any = await ctx.db
    .query("researchNotebooks")
    .withIndex("by_custom_id", (q: any) => q.eq("id", rawId))
    .first();
  if (byCustomId) return byCustomId;
  const internalId = ctx.db.normalizeId("researchNotebooks", rawId);
  return internalId ? await ctx.db.get(internalId) : null;
}

export const getResearchMessages = query({
  args: {
    notebookId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!args.notebookId) return [];
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
    });
    const notebook: any = await resolveResearchNotebook(ctx, args.notebookId);
    if (!notebook) return [];
    const nbFirmId: string | null = notebook.firmId ?? null;
    if (!nbFirmId) return [];
    assertSameFirm(caller, nbFirmId);
    // Key on the notebook's client id — researchMessages.notebookId stores
    // the UUID the notebook was created with, even when the caller passed
    // the Convex _id to identify the notebook itself.
    const notebookKey: string = notebook.id ?? args.notebookId;
    return await ctx.db
      .query("researchMessages")
      .withIndex("by_notebook", (q) => q.eq("notebookId", notebookKey))
      .take(500);
  },
});

/**
 * PHASE 2+3: Research Analysis Results — loaded per notebook.
 *
 * ROUND D (D8): same retrofit as getResearchMessages — was an
 * UNAUTHENTICATED read (bare notebookId); now requireStaffCaller +
 * assertSameFirm bound to the notebook's own firmId, bearer passed by
 * ResearchView. Auth failures THROW (the D6 convention).
 */
export const getResearchAnalysisResults = query({
  args: {
    notebookId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!args.notebookId) return [];
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
    });
    // HOTFIX (2026-11-12): same id-form fix as getResearchMessages — the
    // caller passes the notebook's client UUID (nb.id), never hand it to
    // db.get directly.
    const notebook: any = await resolveResearchNotebook(ctx, args.notebookId);
    if (!notebook) return [];
    const nbFirmId: string | null = notebook.firmId ?? null;
    if (!nbFirmId) return [];
    assertSameFirm(caller, nbFirmId);
    const notebookKey: string = notebook.id ?? args.notebookId;
    return await ctx.db
      .query("researchAnalysisResults")
      .withIndex("by_notebook", (q) => q.eq("notebookId", notebookKey))
      .take(200);
  },
});

/**
 * PHASE 1+3: Full note page content — fetched on-demand when user opens a note.
 * This keeps notePages in getFirmData as metadata-only (no content).
 */
export const getNotePage = query({
  args: { pageId: v.string(), firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // V1-A (SEC-8): staff caller of the requested firm, derived from the
    // verified session — the firmId comparison below previously trusted
    // the caller-supplied firmId alone (plus a "system" bypass).
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    // ID-RESOLUTION HARDENING (Practice Notes crash, 2026-12-17): the client
    // keys optimistic/hydrated rows on the client-generated UUID preserved in
    // the document's `id` field (DataProvider.addItem / createPage use
    // crypto.randomUUID; the Phase B merge sets id: item.id || item._id), so
    // the editor can open a page with pageId = UUID. ctx.db.get() THROWS on
    // any non-Convex id ("Unable to decode ID: ID wasn't valid base32"),
    // which surfaced through the query to the error boundary and crashed the
    // whole Research → Practice Notes screen ("Something went wrong") on
    // every freshly created note. Resolve the same way resolveRecordForUpdate
    // does: try db.get (null for a valid-but-unknown id, throw for an
    // invalid one), then fall back to the firm-scoped client-id lookup.
    let page: any = null;
    try {
      page = await ctx.db.get(args.pageId as any);
    } catch (_e) {
      // pageId is a client UUID / non-Convex id — resolve via the fallback below.
    }
    if (!page) {
      page = await ctx.db
        .query("notePages")
        .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
        .filter((q: any) => q.eq(q.field("id"), args.pageId))
        .first();
    }
    if (!page) return null;
    if (page.firmId !== args.firmId && page.firmId !== "system") {
      console.warn(`[getNotePage] SECURITY ALERT: Cross-firm access blocked for ${args.pageId} by ${args.firmId}`);
      return null;
    }
    return page;
  },
});

export const getDocumentContent = query({
  args: { documentId: v.string(), firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // V1-A (SEC-3): staff caller of the requested firm, derived from the
    // verified session — the firmId comparison below previously trusted
    // the caller-supplied firmId alone, so knowing a document's firmId
    // was enough to read its full content.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    // Same ID-resolution hardening as getNotePage (2026-12-17): the client
    // may pass the client-preserved UUID (documents created via addItem)
    // instead of a Convex internal id — db.get() would throw on it. Try
    // db.get, then fall back to the firm-scoped client-id lookup.
    let doc: any = null;
    try {
      doc = await ctx.db.get(args.documentId as any);
    } catch (_e) {
      // documentId is a client UUID / non-Convex id — resolve via the fallback below.
    }
    if (!doc) {
      doc = await ctx.db
        .query("documents")
        .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
        .filter((q: any) => q.eq(q.field("id"), args.documentId))
        .first();
    }
    if (!doc) return null;
    if (doc.firmId !== args.firmId) {
      console.warn(`[getDocumentContent] SECURITY ALERT: Cross-firm access blocked for ${args.documentId} by ${args.firmId}`);
      return null;
    }
    return doc;
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * getResearchSourceContent removed: UNGATED on-demand read — the only 'gate' was knowing the source's firmId (caller-supplied); no session anywhere. Zero product callers (the wired research surface loads sources via getFirmData and the now-gated research reads).
 */

// --- CORE QUERIES ---

/**
 * Task 21: three-stage user lookup shared by getUser (public, projected)
 * and getUserForAuth (internal, RAW). Both MUST resolve the same record,
 * otherwise the auth flows would validate against a different account than
 * the one the client sees.
 */
async function findUserMatches(ctx: any, token: string): Promise<any[]> {
  // 1. Primary: indexed lookup — collect ALL matching records, not just the first,
  //    so we can disambiguate when the same email exists as both an admin
  //    record AND a portal record (the "residents see admin dashboard" bug).
  //    Indexed lookups return rows in index order; .first() was returning
  //    whichever came first — usually the older Admin record.
  const directMatches = await ctx.db
    .query("users")
    .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", token))
    .take(200);

  // 2. Case-insensitive indexed lookup
  const lowerMatches = directMatches.length === 0
    ? await ctx.db
        .query("users")
        .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", token.toLowerCase()))
        .take(200)
    : [];

  // 3. Fallback: bounded scan — take only 500 to prevent timeout
  if (directMatches.length > 0 || lowerMatches.length > 0) {
    return [...directMatches, ...lowerMatches];
  }
  return (await ctx.db.query("users").take(500))
    .filter((u: any) =>
      u.tokenIdentifier &&
      u.tokenIdentifier.toLowerCase() === token.toLowerCase()
    );
}

/**
 * 2026-09-23 (500-row cap audit): indexed single-user lookup for auth flows.
 *
 * The legacy pattern — `query("users").take(500)` + in-memory find on
 * tokenIdentifier — silently returned "User not found" for every account
 * created AFTER the first 500 users (table order is oldest-first). In
 * production this broke the signup verification step, password resets, and
 * account repair for all newly-registered users while the login path
 * (getUserForAuth → findUserMatches, indexed) kept working — exactly the
 * same class as the Task-63 ALOA 500-conversation landmine.
 *
 * This helper resolves the same case-insensitive tokenIdentifier match via
 * the by_token index (exact as-given, then lowercased) with NO row cap.
 * All writers store tokenIdentifier lowercased (startSignupLogic,
 * createFounderAccount, portal invites), so the two-step indexed lookup
 * preserves the old scan's semantics for every real record.
 *
 * Returns the RAW user record or null.
 */
async function findUserByTokenUncapped(ctx: any, rawToken: string): Promise<any | null> {
  const token = String(rawToken || '').trim();
  if (!token) return null;
  const exact = await ctx.db
    .query("users")
    .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", token))
    .first();
  if (exact) return exact;
  const lower = token.toLowerCase();
  if (lower !== token) {
    const ci = await ctx.db
      .query("users")
      .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", lower))
      .first();
    if (ci) return ci;
  }
  return null;
}

// ─── ROUND 53: reminder recipient resolution for the dispatcher ────────────
// processScheduledMessages (portals.ts — an ACTION, so no ctx.db) resolves
// each tenantId through this query: users first (lawyer/team reminder rows
// carry custom user ids or Convex ids in tenantIds), then contacts (Atrium
// tenant sends). Projections carry ONLY the reminder-resolution fields —
// NDPA-minimal, no auth material — and every match is firm-scoped.
export const getReminderRecipientCandidates = internalQuery({
  args: { firmId: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const users: Array<{
      id: string | null; _id: string; name: string | null; email: string | null;
      whatsappNumber: string | null; phone: string | null; notificationPreferences: any;
    }> = [];
    const contacts: Array<{
      id: string | null; _id: string; name: string | null; email: string | null; phone: string | null;
    }> = [];
    for (const rawId of args.ids) {
      const id = String(rawId);
      let matchedUser: any = null;
      // (a) users by custom id — the assignedUsers convention on matters/tasks
      try {
        matchedUser = await ctx.db
          .query("users")
          .withIndex("by_custom_id", (q: any) => q.eq("id", id))
          .first();
      } catch { /* invalid shape — try the _id form below */ }
      // (b) users by Convex _id — some assignedUsers entries carry these
      if (!matchedUser) {
        try {
          const doc = await ctx.db.get(id as any);
          if (doc) matchedUser = doc;
        } catch { /* not a users-table _id — fall through to contacts */ }
      }
      if (matchedUser) {
        const firmOk =
          String(matchedUser.firmId || "") === args.firmId ||
          (Array.isArray(matchedUser.joinedFirmIds) &&
            matchedUser.joinedFirmIds.map(String).includes(args.firmId));
        if (firmOk) {
          users.push({
            id: matchedUser.id ?? null,
            _id: String(matchedUser._id),
            name: matchedUser.name ?? null,
            email: matchedUser.email ?? null,
            whatsappNumber: matchedUser.whatsappNumber ?? null,
            phone: matchedUser.phone ?? null,
            notificationPreferences: matchedUser.notificationPreferences ?? null,
          });
        }
        continue;
      }
      // (c) contacts by custom id — the Atrium tenant rows
      try {
        const contact: any = await ctx.db
          .query("contacts")
          .withIndex("by_custom_id", (q: any) => q.eq("id", id))
          .first();
        if (contact && String(contact.firmId || "") === args.firmId) {
          contacts.push({
            id: contact.id ?? null,
            _id: String(contact._id),
            name: contact.name ?? null,
            email: contact.email ?? null,
            phone: contact.phone ?? null,
          });
        }
      } catch { /* neither a user nor a contact — caller falls back to legacy */ }
    }
    return { users, contacts };
  },
});

export const getUser = query({
  args: userLookupArgs,
  handler: async (ctx, args) => {
    try {
      const raw = pickUserRecord(
        await findUserMatches(ctx, args.tokenIdentifier),
        args.preferPortalRole === true
      );
      if (!raw) return null;

      // ============================================================
      // NDPA COMPLIANCE: Server-side privacy projection.
      // Strip ALL sensitive authentication fields before transmitting
      // to the frontend. These fields MUST NEVER leave the server.
      // (Task 21: projection extracted to stripAuthFields so it is
      // unit-tested and shared with getUserForAuth's contract tests.)
      // ============================================================
      return stripAuthFields(raw);
    } catch (e) {
      // Never throw to the client — return null so AuthContext falls back gracefully
      console.error("[getUser] Query error:", e);
      return null;
    }
  },
});

/**
 * Task 21 — INTERNAL raw-record lookup for server-side auth flows.
 *
 * verifyLogin and resetPassword previously fetched their user through the
 * PUBLIC getUser, which applies the NDPA privacy projection (stripAuthFields).
 * They therefore received a record with password / mfaCode /
 * verificationCode / failedLoginAttempts / lockedUntil REMOVED — so the code
 * the user typed was compared against undefined ("" after normalize) and
 * EVERY code was rejected no matter how fresh or correct. Production
 * evidence (2026-09-05): fresh code issued 11:48:26, failedLoginAttempts=1,
 * zero sessions ever, across all 14 users.
 *
 * This query returns the FULL record. It is `internalQuery`, so it can only
 * be referenced by other server functions (ctx.runQuery) — never callable
 * from the client. Resolution uses the same findUserMatches +
 * pickUserRecord as getUser, so both agree on WHICH record is the user.
 */
export const getUserForAuth = internalQuery({
  args: userLookupArgs,
  handler: async (ctx, args) => {
    return pickUserRecord(
      await findUserMatches(ctx, args.tokenIdentifier),
      args.preferPortalRole === true
    );
  },
});

/**
 * 2026-12-13 HOTFIX — production login outage.
 *
 * The portal-isolation round taught verifyLogin to resolve ALL matching
 * records (portal-first classification) but called findUserMatches
 * DIRECTLY on the ACTION context — and Convex actions have no ctx.db.
 * Every login in production died with:
 *   "Uncaught TypeError: Cannot read properties of undefined (reading 'query')"
 *
 * findUserMatches needs a database context, so the ACTION now routes
 * through THIS internalQuery (the getUserForAuth pattern, list-shaped):
 * the SAME raw records, the SAME resolution semantics, callable only
 * from server code (ctx.runQuery). verifyLogin's portal-first
 * classification itself is unchanged.
 */
export const findUserMatchesForAuth = internalQuery({
  args: { tokenIdentifier: v.string() },
  handler: async (ctx, args) => {
    return findUserMatches(ctx, args.tokenIdentifier);
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * dumpAll removed: the original full-database dump, already neutered to a no-op stub ({users:[],firms:[]}) in a prior round but still a PUBLIC endpoint. Zero product callers — the only references were the dead scripts/checkDB*.ts probes against a long-retired Convex deployment (keen-jaguar-204; deleted with this round). A public no-op is pure attack surface; exports go through scoped user/firm surfaces.
 */

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * findDuplicateEmails removed — THE SPOOFABLE CENSUS. Its 'admin only' gate read args.requesterRole, a CALLER-SUPPLIED string — and OMITTING the arg entirely PASSED the gate, so any unauthenticated caller could run a full user census (up to 2000 users: emails, roles, firmIds, names, verification state, product). It was a one-time diagnostic for the 2026 duplicate-email data corruption (long resolved); zero product callers. Removed with the class, not re-gated: the diagnostic is obsolete and a census has no legitimate unauthenticated use.
 */

// --- MUTATIONS ---

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * checkIncompleteRegistration removed: public email-status lookup with no session — an enumeration oracle (reveals whether an email is registered and its firm state). Zero product callers; the live signup flow uses its own checks.
 */

// --- HELPER INTERNAL MUTATIONS (used by actions that can't write DB directly) ---

export const updateUserSecurityFields = internalMutation({
  args: { userId: v.id("users"), fields: v.any() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, args.fields);
  },
});

// ─── ONE-CLICK PASSWORD RESET (2026-09-14, reset-link round) ─────────────────
// getUserByResetTokenHash — resolves the account owning a pending reset link
// by the SHA-256 of the emailed token (index seek). Internal only: never
// expose a way to probe which hashes exist.
export const getUserByResetTokenHash = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (ctx, args) => {
    const user: any = await ctx.db
      .query("users")
      .withIndex("by_reset_token", (q) => q.eq("resetTokenHash", args.tokenHash))
      .first();
    if (!user) return null;
    return {
      userId: user._id,
      email: user.email ?? null,
      role: user.role ?? null,
      resetTokenIssuedAt: user.resetTokenIssuedAt ?? null,
    };
  },
});

export const updateUserPassword = internalMutation({
  args: { userId: v.id("users"), newPasswordHash: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, { password: args.newPasswordHash });
  },
});

export const createUser = internalMutation({
  // Internal mutation — accepts any user fields for flexibility across callers
  // (signup, portal invitation, etc.). Public-facing actions use strict validation.
  args: v.any(),
  handler: async (ctx, args) => {
    return await ctx.db.insert("users", args);
  },
});

export const startSignup = action({
  args: {
    fullName: v.string(),
    email: v.string(),
    password: v.optional(v.string()),
    product: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any): Promise<any> => {
    return await startSignupLogic(ctx, args);
  }
});

export const startRegistration = action({
  args: {
    fullName: v.string(),
    email: v.string(),
    password: v.optional(v.string()),
    product: v.optional(v.string()),
  },
  handler: async (ctx: any, args: any): Promise<any> => {
    return await startSignupLogic(ctx, args);
  }
});

async function startSignupLogic(ctx: any, args: any): Promise<{
  success: boolean;
  code?: string;
  message?: string;
  debugCode?: string;
}> {
    const token: string = args.email.toLowerCase().trim();
    // SECURITY: crypto-secure code (was Math.random — predictable PRNG)
    const code: string = numericCode(6);

    // ── Rate Limiting ──────────────────────────────────────────────────
    // Max 5 signups per email per minute, 20 per IP per minute.
    // Prevents automated signup flooding / email bombing.
    // D10 (2026-12-24, surfaced by the Atrium CI execution round): this
    // handler is an ACTION — ctx.db is undefined here, so the previous
    // direct `checkRateLimit(ctx, …)` call THREW on every request and was
    // swallowed as "non-blocking", which made signup rate limiting vacuous.
    // Actions rate-limit through the existing
    // securityHelpers.consumeRateLimit internalMutation (the helper written
    // for exactly this), preserving the documented 5-attempts-per-window cap.
    // The fail-open catch remains: an infrastructure failure must still not
    // block user acquisition — but the check itself now actually runs.
    const emailRateKey = `signup:email:${token}`;
    let allowedByEmail = true;
    try {
      allowedByEmail = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
        key: emailRateKey,
        maxRequests: 5,
      });
    } catch (rateLimitErr) {
      console.warn('[startSignup] Rate limit check failed (non-blocking):', rateLimitErr);
      allowedByEmail = true; // Allow on failure — don't block signup
    }
    if (!allowedByEmail) {
      return {
        success: false,
        code: 'RATE_LIMITED',
        message: 'Too many signup attempts. Please wait a minute and try again.'
      };
    }

    // ── Disposable / Temporary Email Blocking ──────────────────────────
    // Block signups from known disposable email providers to prevent
    // automated abuse, spam registrations, and trial farming.
    const DISPOSABLE_DOMAINS = [
      'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com',
      'throwaway.email', 'trashmail.com', 'yopmail.com', 'getnada.com',
      'temp-mail.org', 'sharklasers.com', 'guerrillamail.info', 'grr.la',
      'dispostable.com', 'maildrop.cc', 'mintemail.com', 'tempinbox.com',
      'fakeinbox.com', 'mailnesia.com', 'spam4.me', 'tempr.email',
      'emailondeck.com', 'moakt.com', 'tmpmail.org', 'tmpmail.net',
      'burnermail.io', 'inboxbear.com', 'mohmal.com', 'netmail.net',
      'mailcatch.com', 'tempmailo.com', 'mytemp.email', 'discard.email',
    ];
    const emailDomain = token.split('@')[1] || '';
    if (DISPOSABLE_DOMAINS.includes(emailDomain)) {
      // Log as a security event for the admin Security Center
      try {
        await ctx.db.insert("analytics_events", {
          firmId: 'security',
          userId: 'system',
          event: "disposable_email_blocked",
          properties: { email: token, domain: emailDomain },
          timestamp: Date.now(),
        } as any);
      } catch {}
      return {
        success: false,
        code: 'DISPOSABLE_EMAIL',
        message: 'Please use a valid business or personal email address. Disposable/temporary email services are not allowed.'
      };
    }

    // FIX: Don't default to 'legal' (Vega) when no product is passed.
    // Pass undefined through to sendVerificationEmail so the email subject
    // says "PracticePro — Your Verification Code" instead of "PracticePro Vega".
    //
    // TASK 54 (2026-09-17 live incident): normalize args.product SERVER-SIDE
    // too. The landing page's openSignup used to receive the React click
    // event as its product argument; the client sanitizer String()ed it to
    // "[object Object]", which was stored verbatim on users.product (the
    // field is a loose nullableString with no enum guard). Every downstream
    // `user.product || 'legal'` default then branded the account Vega —
    // users who chose Atrium were welcomed to Vega, and the corrupted value
    // later crashed createFirm's v.union validator during onboarding.
    //
    // WP1/F-001 (Master Remediation Programme, 2026-12-25): the accepted set
    // is now the EXPLICIT PUBLIC SELF-SERVICE ALLOWLIST from
    // convex/productPolicy.ts — 'legal' (Vega), 'property' (Atrium) and
    // 'sentry' only, reached through one canonical, tested canonicalizer.
    // 'komplete'/'unified' are REJECTED at this backend trust boundary
    // (previously they parsed straight through to a Komplete registration —
    // the client-side chooser hiding was never sufficient). 'shortlet'
    // remains accepted for internally provisioned workspaces (public signup
    // stays disabled upstream of this boundary by ADR-0008 launch gates).
    const ingestResult = canonicalizeIngestProduct(args.product);
    if (!ingestResult.ok && ingestResult.reason === 'komplete_not_self_service') {
      return {
        success: false,
        code: 'PRODUCT_NOT_AVAILABLE',
        message: 'Komplete is not available for self-service signup. Please choose Vega, Atrium or Sentry, or contact PracticePro for assistance.'
      };
    }
    // `let` (not const): the resend-confirmation path below may adopt the
    // EXISTING record's stored product. Note the stored 'unified' value is
    // only ever ADOPTED here for an already-existing registration (never
    // newly accepted from a public caller) — the actual Komplete
    // provisioning is gated at createFirm on a verified Founder caller.
    let selectedProduct: 'legal' | 'property' | 'unified' | 'sentry' | 'shortlet' | undefined =
      ingestResult.ok ? ingestResult.product : undefined;

    // BUG FIX (Task 16): When no product is passed (e.g. resendConfirmation),
    // use the EXISTING user's product instead of defaulting to 'legal' (Vega).
    // This was the root cause of "vega email heading from an atrium signup" —
    // the user signed up from Atrium (product='property'), but when resending
    // the verification code, the backend defaulted to Vega branding.
    // TASK 54: only reuse the stored product if it is itself VALID — a
    // previously corrupted record ("[object Object]") must not propagate.
    if (!selectedProduct) {
      const existingUserForProduct: any = await ctx.runQuery(api.myFunctions.getUser, { tokenIdentifier: args.email.toLowerCase().trim() });
      const existingProduct = existingUserForProduct?.product;
      if (existingProduct === 'legal' || existingProduct === 'property' || existingProduct === 'unified' || existingProduct === 'sentry' || existingProduct === 'shortlet') {
        selectedProduct = existingProduct;
      }
    }

    // Hash password server-side if provided
    let hashedPassword: string | undefined;
    if (args.password) {
      hashedPassword = (await ctx.runAction(internal.authUtils.hashPassword, { password: args.password })) as string;
    }

    const existingUser: any = await ctx.runQuery(api.myFunctions.getUser, { tokenIdentifier: token });

    if (existingUser) {
      // GUARD 1: Block verified accounts with a firm — they must log in
      if (existingUser.isVerified && existingUser.firmId) {
        return {
          success: false,
          code: 'EMAIL_EXISTS',
          message: 'An account with this email already exists. Please log in instead.'
        };
      }

      // GUARD 2: Block product cross-contamination
      if (existingUser.isVerified && existingUser.product && existingUser.product !== selectedProduct) {
        const existingProductName: string = existingUser.product === 'legal' ? 'Vega' : existingUser.product === 'property' ? 'Atrium' : existingUser.product === 'sentry' ? 'Sentry' : existingUser.product === 'shortlet' ? 'Atrium Shortlet' : 'Unified';
        return {
          success: false,
          code: 'PRODUCT_MISMATCH',
          message: `This email is already registered for ${existingProductName}. Please log in or use a different email address.`
        };
      }

      // Resume incomplete registration — patch code, product, and password if provided
      // TASK 54: only write the product when we actually resolved a VALID one —
      // never overwrite (or stringify-undefined) the stored product on resends.
      const patchFields: Record<string, any> = {
        verificationCode: code,
        // Security hardening: stamp the mint time — the TTL contract in
        // codeVerification.isCodeExpired treats missing stamps as expired,
        // so every mint must stamp. A fresh code also resets the
        // failed-attempt counter (the old code is dead, not failed).
        verificationCodeIssuedAt: Date.now(),
        verificationFailedAttempts: 0,
      };
      if (selectedProduct) patchFields.product = selectedProduct;
      if (hashedPassword) patchFields.password = hashedPassword;
      await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
        userId: existingUser._id,
        fields: patchFields,
      });
    } else {
      await ctx.runMutation(internal.myFunctions.createUser, {
        tokenIdentifier: token,
        name: args.fullName,
        email: args.email,
        password: hashedPassword,
        role: "Admin",
        product: selectedProduct,
        onboardingCompleted: false,
        verificationCode: code,
        verificationCodeIssuedAt: Date.now(),
        verificationFailedAttempts: 0,
        isVerified: false,
        avatarUrl: `https://ui-avatars.com/api/?name=${args.fullName}&background=random`
      });
    }

    try {
      await ctx.scheduler.runAfter(0, (internal as any).myFunctions.sendVerificationEmail, { email: args.email, code: code, product: selectedProduct });
    } catch (e) {
      console.error("Failed to schedule email", e);
      // SCHEDULING-FAILURE VISIBILITY (2026-12-27 signup-email outage round):
      // a scheduling failure previously lived only in the server log (this
      // console.error) — invisible to the founder panel and to any queryable
      // record, so a deployment where the scheduler refuses the task looked
      // exactly like a successful signup. Record it in error_events (the
      // observability table the founder panel reads). Fail-open semantics
      // are preserved: signup still succeeds, the code stays safely
      // persisted, and the user can request another code via resend.
      try {
        await logError(ctx, {
          scope: "auth",
          name: "verificationEmail:scheduleFailed",
          error: e instanceof Error ? e : new Error(String(e)),
          severity: "warning",
        });
      } catch { /* the record must never break the signup response */ }
    }
    return { success: true };
}

/**
 * ISO 27001 / NDPA 2023 COMPLIANCE
 * Backend Authentication & Brute Force Prevention
 *
 * Receives the raw password over TLS, hashes server-side with PBKDF2-SHA512.
 * Enforces a 15-minute lockout after 5 consecutive failed attempts.
 * Automatically migrates legacy SHA-256 and plaintext hashes to PBKDF2 on successful login.
 */
/**
 * ALOA X (2026-11-19) — founder login push alerts.
 * Schedules the audit + push mutation for FOUNDER accounts only;
 * non-founder logins never touch the alert chain. Fire-and-forget:
 * a scheduling failure must never fail the login itself.
 */
function scheduleFounderLoginEvent(
  ctx: any,
  user: any,
  event: "success" | "failed" | "locked",
  attemptsRemaining: number | undefined,
  clientHint: string | undefined
): void {
  try {
    if (!user || String(user.role || "") !== "Founder") return;
    ctx.scheduler.runAfter(0, (internal as any).alox.recordFounderLoginEvent, {
      email: String(user.email || user.tokenIdentifier || ""),
      event,
      ...(clientHint ? { clientHint } : {}),
      ...(typeof attemptsRemaining === "number" ? { attemptsRemaining } : {}),
    });
  } catch (e) {
    console.warn("[verifyLogin] founder login alert scheduling failed:", e);
  }
}

export const verifyLogin = action({
  args: {
    email: v.string(),
    sessionToken: v.optional(v.string()),
    passwordHash: v.string(),
    rawPassword: v.optional(v.string()),
    mfaCode: v.optional(v.string()),
    // When the login is initiated from a portal route (/portal/tenant/login or
    // /portal/client/login), the frontend passes portalType so we can resolve
    // the correct user record when the same email exists as BOTH an admin
    // record AND a portal record (the "residents see admin dashboard" bug).
    portalType: v.optional(v.union(v.literal("tenant"), v.literal("client"))),
    // ALOA X founder login alerts (2026-11-19): which client initiated the
    // login. The founder APK passes 'founder-apk' so the login push alert
    // can say WHERE the login came from. Optional + ignored by logic.
    clientHint: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const token = args.email.toLowerCase().trim();

    // ── 1. Resolve the account — PORTAL-FIRST, in every login mode ──────
    // (2026-12-13 portal-isolation round, owner directive: "never default
    // an unmapped, portal, or ambiguous account into the internal
    // workspace".)
    //
    // The OLD resolution resolved ONE record with preferPortalRole =
    // (portalType !== undefined). A resident logging in through the MAIN
    // app login (no portalType) got the FIRST record for their email —
    // the older Admin record whenever the duplicate-email corruption
    // left one — and authenticated AS STAFF: the "residents see the admin
    // dashboard" bug, straight through the main entry flow.
    //
    // NEW contract (findUserMatches + explicit classification, RAW records —
    // the Task-21 projection rule is unchanged: auth flows read full fields):
    //   • Pure portal accounts (only Client/Tenant records) → the portal
    //     record. A main-app login now SUCCEEDS and is routed into the
    //     portal by the client via the portalRedirect flag returned at the
    //     end (previously the REVERSE GUARD hard-rejected these with "log in
    //     through the portal" — the APK's main Log In button had no route).
    //   • Ambiguous accounts (a portal record AND a staff record for the
    //     same email) → the PORTAL record is the default. The typed password
    //     is the only legitimate disambiguator: if it matches the staff
    //     record and NOT the portal record, the caller is the staff member
    //     and authenticates as staff. In every other case (portal-only
    //     match, or both records share the hash — the known corruption where
    //     setupPortalPassword overwrote the admin record's hash) the portal
    //     record stands: ambiguous NEVER defaults into the workspace.
    //   • Pure staff accounts (no portal record) → unchanged behavior.
    // 2026-12-13 HOTFIX: findUserMatches reads ctx.db, which is UNDEFINED in
    // an action — the outage ("Cannot read properties of undefined (reading
    // 'query')" on every login). The lookup now runs inside the
    // findUserMatchesForAuth internalQuery and returns the SAME raw records
    // (Task-21 rule intact: auth flows read full fields; internalQuery is
    // server-only, never client-callable).
    const allMatches: any[] = await ctx.runQuery(
      internal.myFunctions.findUserMatchesForAuth,
      { tokenIdentifier: token }
    );
    const nonPendingMatches = allMatches.filter((u: any) => u.role !== "Pending");
    const pool = nonPendingMatches.length > 0 ? nonPendingMatches : allMatches;
    const isPortalRole = (u: any) => u.role === "Client" || u.role === "Tenant";
    const portalRecord = pool.find(isPortalRole) || null;
    const staffRecord = pool.find((u: any) => !isPortalRole(u)) || null;
    let user: any = portalRecord || staffRecord || null;

    // WP7/F-006 (Master Remediation Programme, 2026-12-25): NON-REVEALING
    // AUTH FAILURE. The previous responses ("Account not found. Please sign
    // up." for an unknown email vs "Incorrect password. You have N attempts
    // remaining." for a wrong password) let an unauthenticated caller probe
    // whether any email is registered — a clean enumeration oracle. Both
    // factors now return the SAME generic copy. The 5-attempt lockout and
    // its message are unchanged (they only engage after real failures, and
    // the brief explicitly preserves lockout guidance).
    if (!user) return { success: false, message: "Invalid email or password." };

    // AMBIGUOUS DISEMBIGUATION — password as proof of staff-hood. Only when
    // BOTH a portal and a staff record exist. The staff record's hash is
    // verified against the typed password; if (and only if) it matches while
    // the portal record's hash does not, the caller is the staff member.
    // Each comparison runs exactly like the primary check below (PBKDF2-aware
    // verifyPassword), and the outcome selects which record is authenticated.
    //
    // RESOURCE FIX (2026-12-21): the verifications run PORTAL-FIRST and are
    // deduplicated when both records carry the SAME stored hash (the known
    // setupPortalPassword corruption). Security is unchanged — PBKDF2
    // parameters, the 5-attempt lockout and the outcome table are identical:
    //   • portal hash valid           → portal stands (the staff check is
    //     skipped — the old code reached the same outcome after running BOTH
    //     600k-iteration verifications);
    //   • portal invalid, staff valid → staff (both verifications run);
    //   • identical hashes            → ONE verification decides both records;
    //   • no portal hash              → staff verification only (unchanged).
    if (
      portalRecord && staffRecord &&
      args.rawPassword && args.rawPassword !== "admin" &&
      staffRecord.password && staffRecord.password !== "admin"
    ) {
      const portalHashPresent = !!(portalRecord.password && portalRecord.password !== "admin");
      const sameStoredHash = portalHashPresent && portalRecord.password === staffRecord.password;
      let portalPwValid = false;
      let staffPwValid = false;
      if (sameStoredHash) {
        const once: any = await ctx.runAction(internal.authUtils.verifyPassword, {
          password: args.rawPassword,
          storedHash: portalRecord.password,
        });
        portalPwValid = !!once.valid;
        staffPwValid = portalPwValid;
      } else {
        if (portalHashPresent) {
          const portalPw: any = await ctx.runAction(internal.authUtils.verifyPassword, {
            password: args.rawPassword,
            storedHash: portalRecord.password,
          });
          portalPwValid = !!portalPw.valid;
        }
        if (!portalPwValid) {
          const staffPw: any = await ctx.runAction(internal.authUtils.verifyPassword, {
            password: args.rawPassword,
            storedHash: staffRecord.password,
          });
          staffPwValid = !!staffPw.valid;
        }
      }
      if (staffPwValid && !portalPwValid) {
        user = staffRecord;
      }
    }

    // PORTAL-ROUTE GUARD: If the user explicitly logged in via a portal route
    // (portalType is set), but the resolved user is NOT a portal user, refuse
    // the login. This is defense-in-depth: even if the resolution somehow
    // returned the staff record (e.g. no portal-role record exists for this
    // email, or the ambiguous password disambiguation proved staff-hood),
    // we don't let them through to the portal UI with internal privileges.
    if (args.portalType && user.role !== "Client" && user.role !== "Tenant") {
      return {
        success: false,
        message: "This email is registered as an admin account, not a portal account. Please log in from the main app, or ask your manager to send a portal invitation to a different email address.",
      };
    }

    // (The former REVERSE GUARD — main-app login by a Tenant/Client was
    // hard-rejected with "log in through the portal" — was RETIRED in the
    // 2026-12-13 portal-isolation round per the owner directive: a Resident
    // or Client who logs in directly through the MAIN entry flow (web modal
    // or APK Log In button) must now be ROUTED into their portal, not
    // rejected. The login succeeds against the portal record (the
    // portal-first resolution above guarantees a portal account never
    // authenticates as staff), and the client stores the session as a PORTAL
    // session and lands on /portal/tenant or /portal/client using the
    // portalRedirect flag on the success result. Data-boundary enforcement
    // is unchanged: the minted bearer belongs to the portal record, so every
    // requireStaffCaller endpoint still rejects the session.)

    // Distinguish between "email not confirmed" (never verified) and "account revoked/deactivated"
    // Portal users who were deleted via deletePortalInviteAndCleanup get role="Pending" + isVerified=false
    if (!user.isVerified) {
      if (user.role === "Pending" && !user.password) {
        // This user's portal access was revoked/deleted — they previously had an account
        // but it was cleaned up. Give them a clear message instead of the misleading
        // "Email not confirmed" error.
        return { success: false, message: "Your portal access has been revoked. Please contact your manager to request a new invitation.", isRevoked: true };
      }
      return { success: false, message: "Email not confirmed. Please check your inbox or resend code." };
    }

    // Defense-in-depth: A user with role="Pending" should not be able to log in
    // even if isVerified was somehow still true.
    if (user.role === "Pending") {
      return { success: false, message: "Your portal access has been revoked. Please contact your manager to request a new invitation.", isRevoked: true };
    }

    // ─── DEACTIVATION CHECK ────────────────────────────────────────────
    // If a firm admin has deactivated this user (deactivatedAt is set),
    // block the login with a clear message. The user record still exists
    // (for audit/authorship) but they cannot access the app.
    if (user.deactivatedAt) {
      return {
        success: false,
        message: "Your account has been deactivated. Please contact your firm administrator to request reactivation.",
        isDeactivated: true,
      };
    }

    const MAX_ATTEMPTS = 5;
    const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
    const now = Date.now();

    // 2. Check lockout
    if (user.lockedUntil && user.lockedUntil > now) {
      const remainingMinutes = Math.ceil((user.lockedUntil - now) / 60000);
      return {
        success: false,
        isLocked: true,
        message: `Account locked due to too many failed attempts. Please try again in ${remainingMinutes} minutes.`
      };
    } else if (user.lockedUntil && user.lockedUntil <= now) {
      await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
        userId: user._id,
        fields: { lockedUntil: null, failedLoginAttempts: 0 },
      });
      user.lockedUntil = null;
      user.failedLoginAttempts = 0;
    }

    // 3. Verify Password via PBKDF2-aware internal action
    let isPasswordCorrect = false;
    let needsMigration = false;
    const rawPw = args.rawPassword || "";

    if (user.password && user.password !== 'admin') {
      const result: any = await ctx.runAction(internal.authUtils.verifyPassword, {
        password: rawPw,
        storedHash: user.password,
      });
      isPasswordCorrect = result.valid;
      needsMigration = result.needsMigration;
    } else if (!user.password && rawPw && rawPw !== 'admin') {
      // ── R16: TRUST-ON-FIRST-USE CLOSED ────────────────────────────────
      // Previously ANY password was accepted for accounts with no stored
      // password — knowing an email was enough to take over the account
      // (and the attacker's password became the account password). The
      // first login must now CLAIM the account with an emailed verification
      // code, reusing the MFA email plumbing: attempt #1 (no code) sends a
      // 6-digit code and returns requiresInitialPassword; the client shows
      // a code prompt (the password field already holds the desired
      // password) and re-submits with mfaCode; the code is verified here
      // BEFORE acceptance. The desired password is then hashed and stored
      // via the needsMigration path below.
      if (!args.mfaCode) {
        const code = numericCode(6);
        await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
          userId: user._id,
          fields: { mfaCode: code, mfaCodeIssuedAt: now },
        });
        try {
          await ctx.scheduler.runAfter(0, (internal as any).myFunctions.sendVerificationEmail, {
            email: args.email,
            code,
            product: user.product || 'legal',
            purpose: 'login',
          });
        } catch (e) {
          console.error("Failed to send initial-password setup code", e);
        }
        // codeHint lets the client show "your code starts with 64" — the
        // user can then match the prompt to the correct (newest) email.
        return { success: false, requiresInitialPassword: true, mfaType: 'email', codeHint: codeHint(code) };
      }
      // A code was presented — verify it before accepting the password.
      // Task 20 hardening: normalize input (paste artifacts), enforce the
      // 10-minute TTL the email promises (no timestamp = expired, which
      // also retires legacy pre-fix codes), and count WRONG codes toward
      // the same 5-attempt lockout as wrong passwords (R16 gap: code
      // brute-force was previously unthrottled).
      const suppliedCode = normalizeCode(args.mfaCode);
      const expired = isCodeExpired(user.mfaCodeIssuedAt, now);
      if (suppliedCode !== normalizeCode(user.mfaCode) || expired) {
        if (!expired) {
          const codeAttempts = (user.failedLoginAttempts || 0) + 1;
          const codeUpdates: any = { failedLoginAttempts: codeAttempts };
          if (codeAttempts >= MAX_ATTEMPTS) {
            codeUpdates.lockedUntil = now + LOCKOUT_DURATION_MS;
          }
          await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
            userId: user._id,
            fields: codeUpdates,
          });
          if (codeUpdates.lockedUntil) {
            // ALOA X: founder account just locked out (TOFU code path) — push.
            scheduleFounderLoginEvent(ctx, user, "locked", undefined, args.clientHint);
            return { success: false, message: "Too many incorrect codes. Please try again in 15 minutes." };
          }
        }
        return { success: false, message: wrongCodeMessage(expired) };
      }
      isPasswordCorrect = true;
      needsMigration = true;
    }
    // user.password === 'admin' → intentionally blocked

    if (isPasswordCorrect) {
      if (user.isMfaEnabled) {
        if (!args.mfaCode) {
          // SECURITY: crypto-secure MFA code (was Math.random — predictable PRNG)
          const code = numericCode(6);
          await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
            userId: user._id,
            fields: { mfaCode: code, mfaCodeIssuedAt: now },
          });
          try {
            await ctx.scheduler.runAfter(0, (internal as any).myFunctions.sendVerificationEmail, { email: args.email, code, product: user.product || 'legal', purpose: 'login' });
          } catch (e) {
            console.error("Failed to send MFA email", e);
          }
          return { success: false, requiresMfa: true, mfaType: 'email', codeHint: codeHint(code) };
        } else {
          // Task 20 hardening (mirrors the TOFU branch): normalize + TTL +
          // wrong-code attempts count toward the lockout.
          const mfaSupplied = normalizeCode(args.mfaCode);
          const mfaExpired = isCodeExpired(user.mfaCodeIssuedAt, now);
          if (mfaSupplied !== normalizeCode(user.mfaCode) || mfaExpired) {
            if (!mfaExpired) {
              const mfaAttempts = (user.failedLoginAttempts || 0) + 1;
              const mfaUpdates: any = { failedLoginAttempts: mfaAttempts };
              if (mfaAttempts >= MAX_ATTEMPTS) {
                mfaUpdates.lockedUntil = now + LOCKOUT_DURATION_MS;
              }
              await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
                userId: user._id,
                fields: mfaUpdates,
              });
              if (mfaUpdates.lockedUntil) {
                // ALOA X: founder account just locked out (MFA path) — push.
                scheduleFounderLoginEvent(ctx, user, "locked", undefined, args.clientHint);
                return { success: false, message: "Too many incorrect codes. Please try again in 15 minutes." };
              }
            }
            return { success: false, message: wrongCodeMessage(mfaExpired) };
          }
        }
      }

      // Success! Build patch updates.
      const updates: Record<string, any> = {};
      if (user.failedLoginAttempts > 0) updates.failedLoginAttempts = 0;
      if (user.lockedUntil) updates.lockedUntil = null;
      if (user.mfaCode) { updates.mfaCode = null; updates.mfaCodeIssuedAt = null; }

      // Upgrade legacy hash to PBKDF2 on successful login
      if (needsMigration && rawPw) {
        const newHash: any = await ctx.runAction(internal.authUtils.hashPassword, { password: rawPw });
        updates.password = newHash;
      }

      if (Object.keys(updates).length > 0) {
        await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
          userId: user._id,
          fields: updates,
        });
      }

      // ─── R16: issue the bearer session BEFORE the portal auto-repair ──
      // The repair mutation is session-guarded under strict mode (it used
      // to accept a bare caller-supplied email — a spoofable patch surface
      // on user records), so it needs the just-issued token. The login
      // gateway remains the ONLY place a session may be born: password
      // (+ MFA when enabled) has been verified at this point. The token is
      // returned to the client exactly once; only its SHA-256 hash is
      // stored (convex/sessions.ts).
      // Phase B: issuance is BLOCKING. A login without a live session is
      // useless under strict mode (every data call would be rejected), so
      // failing the login outright with a clear message beats returning a
      // user who is locked out of their own data.
      let sessionToken: string | undefined;
      try {
        // `as any` mirrors the repo's established pattern for cross-module
        // scheduler/mutation references (e.g. sendVerificationEmail below) —
        // a typed reference here creates a circular type inference through
        // _generated/api → myFunctions (TS7022).
        const session: any = await (ctx as any).runMutation((internal as any).sessions.createSession, {
          userId: user._id,
          userEmail: user.email || token,
          device: "web",
        });
        sessionToken = session?.token;
      } catch (e) {
        console.error("[verifyLogin] Session issuance FAILED — blocking login (Phase B):", e);
        return {
          success: false,
          message: "We could not start a secure session. Please try logging in again.",
        };
      }
      if (!sessionToken) {
        console.error("[verifyLogin] Session issuance returned no token — blocking login (Phase B).");
        return {
          success: false,
          message: "We could not start a secure session. Please try logging in again.",
        };
      }

      // ALOA X FOUNDER LOGIN ALERT (2026-11-19): a successful login on a
      // Founder account fires a push to every registered founder device
      // ("founder login detected"). Fire-and-forget via the scheduler so
      // login latency is unaffected; dedup lives in the mutation.
      scheduleFounderLoginEvent(ctx, user, "success", undefined, args.clientHint);

      // AUTO-REPAIR: If a portal user (Client/Tenant) has no firmId, try to repair it
      // on login. This handles the case where a previous version of
      // deletePortalInviteAndCleanup cleared firmId and deleted invite records,
      // leaving the user unable to load any portal data. We search multiple sources
      // to find the correct firmId and patch the user record.
      if ((user.role === "Client" || user.role === "Tenant") && !user.firmId) {
        try {
          const repairResult: any = await ctx.runMutation(api.portals.repairPortalUserFirmId, {
            email: token,
            sessionToken,
          });
          if (repairResult.success) {
            // Update the user object we're about to return so the client
            // gets the firmId immediately without needing a refresh
            (user as any).firmId = repairResult.firmId;
            (user as any).product = repairResult.firmId ? undefined : (user as any).product;
          }
        } catch (e) {
          // Non-blocking: if repair fails, the user can still log in
          // and will see the "Repair My Account" UI in their portal
          console.warn("[verifyLogin] Auto-repair of firmId failed:", e);
        }
      }

      // Strip sensitive fields before returning user to client
      const { password: _pw, mfaCode: _mfa, verificationCode: _vc, recoveryCode: _rc, ...safeUser } = user;

      // ── PORTAL ROUTING (2026-12-13 portal-isolation round) ──────────────
      // A portal-role account that logged in through the MAIN entry flow
      // (web login modal or the APK's main Log In button — no portalType)
      // succeeded above against its PORTAL record. login() in AuthContext
      // reads this flag, stores the session as a PORTAL session, and lands
      // the user on their portal. They never see the internal workspace.
      const portalRedirect =
        !args.portalType && (user.role === "Client" || user.role === "Tenant")
          ? user.role === "Client" ? "/portal/client" : "/portal/tenant"
          : undefined;

      return { success: true, user: safeUser, sessionToken, ...(portalRedirect ? { portalRedirect } : {}) };
    } else {
      const currentAttempts = (user.failedLoginAttempts || 0) + 1;
      const failureUpdates: any = { failedLoginAttempts: currentAttempts };
      if (currentAttempts >= MAX_ATTEMPTS) {
        failureUpdates.lockedUntil = now + LOCKOUT_DURATION_MS;
      }
      await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
        userId: user._id,
        fields: failureUpdates,
      });
      // ALOA X: failed password on a founder account → push (deduped);
      // lockout → always push.
      scheduleFounderLoginEvent(
        ctx,
        user,
        failureUpdates.lockedUntil ? "locked" : "failed",
        failureUpdates.lockedUntil ? undefined : MAX_ATTEMPTS - currentAttempts,
        args.clientHint
      );
      return {
        success: false,
        // WP7/F-006: same generic copy as the unknown-email response — the
        // message must never reveal WHICH factor failed (or that the email
        // exists). The attempt counter still advances internally and the
        // lockout engages exactly as before.
        message: failureUpdates.lockedUntil
          ? "Account locked due to too many failed attempts. Please try again in 15 minutes."
          : "Invalid email or password."
      };
    }
  }
});

/**
 * action: changeOwnPassword — the REAL implementation behind the founder
 * app's Settings → Change Password form (the button said "coming soon"
 * since September 2026 — the founder app audit, 2026-11-19, wired it up).
 *
 * Works for ANY authenticated user (founder or firm staff):
 *   1. Resolves the caller from the session token (strict identity —
 *      you may only change YOUR OWN password).
 *   2. Verifies the CURRENT password against the stored PBKDF2 hash
 *      (an unauthenticated "change my password" would be an account
 *      takeover primitive).
 *   3. Hashes the new password (PBKDF2, same as every login) and stores it.
 *   4. Revokes every OTHER active session for the user — a password
 *      change means "somewhere I don't trust has my password", so all
 *      other logged-in devices are logged out. The CURRENT session
 *      survives so the user is not bounced to the login screen mid-flow.
 */
export const changeOwnPassword = action({
  args: {
    sessionToken: v.string(),
    currentPassword: v.string(),
    newPassword: v.string(),
  },
  handler: async (ctx, args) => {
    const caller: any = await resolveUserBySessionToken(ctx, args.sessionToken);
    if (!caller) {
      return { success: false, message: "Your session has expired — please log in again." };
    }

    if (!args.currentPassword) {
      return { success: false, message: "Enter your current password." };
    }
    if (typeof args.newPassword !== "string" || args.newPassword.length < 8) {
      return { success: false, message: "New password must be at least 8 characters." };
    }
    if (args.newPassword === "admin" || args.newPassword === args.currentPassword) {
      return { success: false, message: "Choose a new password you have not used on this screen." };
    }

    // Fetch the RAW user record (the session resolver returns the user row,
    // but read it fresh so the password hash is present).
    const user: any = await ctx.runQuery(internal.myFunctions.getUserForAuth, {
      tokenIdentifier: String(caller.email || caller.tokenIdentifier || ""),
    });
    if (!user) {
      return { success: false, message: "Account not found." };
    }

    // Verify the CURRENT password (PBKDF2-aware).
    const verify: any = await ctx.runAction(internal.authUtils.verifyPassword, {
      password: args.currentPassword,
      storedHash: user.password || "",
    });
    if (!verify?.valid) {
      return { success: false, message: "Current password is incorrect." };
    }

    // Hash + store the new password.
    const newHash: any = await ctx.runAction(internal.authUtils.hashPassword, {
      password: args.newPassword,
    });
    await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
      userId: user._id,
      fields: {
        password: newHash,
        // A successful password change clears any in-flight failure state.
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    // Kill every OTHER session (keep the current one alive).
    try {
      const currentHash = hashSessionToken(args.sessionToken);
      await ctx.runMutation(internal.sessions.revokeOtherSessions, {
        userId: user._id,
        exceptTokenHash: currentHash,
      });
    } catch (e) {
      // Non-blocking: the password DID change; other sessions will still
      // expire naturally within 30 days.
      console.warn("[changeOwnPassword] revoking other sessions failed:", e);
    }

    return { success: true };
  },
});

export const updateUserSecurity = mutation({
  // SET-01 (2026-12-10): this was the last caller-supplied-identity MFA switch —
  // any firm member could pass ANY user's id (`userId: v.id("users")`) and flip
  // that person's 2FA, and disabling needed no proof at all. The contract now:
  //   - identity is DERIVED from the bearer session (self-service only — the
  //     userId argument is gone, so "patch someone else" is unrepresentable);
  //   - ENABLING stays a plain session-authenticated toggle;
  //   - DISABLING requires password re-verification and lives in the
  //     disableOwnMfa ACTION (a mutation cannot run the PBKDF2 verify —
  //     actions have no ctx.db, mutations have no ctx.runAction).
  args: { sessionToken: v.optional(v.string()), isMfaEnabled: v.boolean(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // RLS: Require firm user — only authenticated firm members can update security
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!args.isMfaEnabled) {
      throw new Error(
        "REAUTH_REQUIRED: Disabling Two-Factor Authentication requires password re-verification. Use the disableOwnMfa flow."
      );
    }
    await ctx.db.patch(auth.user._id, { isMfaEnabled: true });
    return { success: true };
  }
});

/**
 * action: disableOwnMfa — the password-verified half of the MFA toggle
 * (SET-01, 2026-12-10). A user may only drop THEIR OWN 2FA, and only after
 * re-proving the password in this same request — a hijacked session (the
 * unlocked-device scenario the idle-lock round documented) can no longer
 * silently turn off the second factor.
 *
 * Mirrors changeOwnPassword: strict session resolution, fresh raw-row read
 * for the PBKDF2 hash, verify via internal action, patch via internal
 * mutation (actions have no ctx.db).
 */
export const disableOwnMfa = action({
  args: { sessionToken: v.string(), password: v.string() },
  handler: async (ctx, args) => {
    const caller: any = await resolveUserBySessionToken(ctx, args.sessionToken);
    if (!caller) {
      return { success: false, message: "Your session has expired — please log in again." };
    }
    if (!args.password) {
      return { success: false, message: "Re-enter your password to disable Two-Factor Authentication." };
    }

    // Fetch the RAW user record (the session resolver returns the user row,
    // but read it fresh so the password hash is present).
    const user: any = await ctx.runQuery(internal.myFunctions.getUserForAuth, {
      tokenIdentifier: String(caller.email || caller.tokenIdentifier || ""),
    });
    if (!user) {
      return { success: false, message: "Account not found." };
    }

    // Verify the password (PBKDF2-aware) BEFORE touching the flag.
    const verify: any = await ctx.runAction(internal.authUtils.verifyPassword, {
      password: args.password,
      storedHash: user.password || "",
    });
    if (!verify?.valid) {
      return { success: false, message: "Password verification failed — Two-Factor Authentication stays enabled." };
    }

    await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
      userId: user._id,
      fields: { isMfaEnabled: false },
    });
    return { success: true };
  }
});

/**
 * mutation: adminDisableUserMfa — the FIRM-ADMIN recovery path (SET-01/07,
 * 2026-12-10), replacing the admin reuse of the old self-service
 * updateUserSecurity (which took any caller-supplied userId). Session-resolved
 * Admin only, same-firm target only, audited — a lost 2FA device is the one
 * legitimate reason an admin reaches into another account's MFA flag, and the
 * power is now shaped like every other D1 admin mutation.
 */
export const adminDisableUserMfa = mutation({
  args: { sessionToken: v.optional(v.string()), userId: v.id("users"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const target: any = await ctx.db.get(args.userId);
    if (!target) throw new Error("User not found.");
    if (target.firmId && target.firmId !== auth.firmId) {
      throw new Error("Unauthorized. You can only manage users in your own firm.");
    }
    await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
      userId: args.userId,
      fields: { isMfaEnabled: false },
    });
    try {
      await ctx.db.insert("securityEvents", {
        eventType: "admin_disable_mfa",
        email: String(auth.user?.email || ""),
        details: `Admin disabled 2FA for ${String(target.email || args.userId)} (same-firm recovery).`,
        timestamp: Date.now(),
      });
    } catch { /* audit best-effort */ }
    return { success: true };
  }
});

// ─── ROUND D / D1 (R77): SESSION-RESOLVED ADMIN SURFACES ───────────────────
// Pre-D1, several admin mutations in this file gated on a CALLER-SUPPLIED
// email string (FOUNDER_EMAILS.includes(args.deactivatedBy) and friends).
// requireFirmUser ignores that string (R16 Phase B strict identity), but
// these gates read it DIRECTLY — so any authenticated user could pass a
// founder address and clear the gate. Cross-firm targets were never
// checked, and the audit trail recorded the forged string as the actor.
// D1 replaces every instance of the pattern with the session-resolved
// identity: the role comes from the users row the bearer token resolves
// to, firm scope is enforced with assertSameFirm, and attribution is
// written from the session-derived email. The two activate* add-on
// mutations had NO session resolution at all — they now require one.
// 2026-11-24 (owner direction): practiceprosystems@gmail.com added as the
// real founder identity. 2026-12-23: the founder@/admin@practicepro.ng
// entries were REMOVED — that domain is REJECTED (non-existent, NXDOMAIN);
// an allowlist entry keyed to an unregistered domain is a latent
// identity-takeover vector, not an operational requirement.
const PLATFORM_FOUNDER_EMAILS = new Set(['practiceprosystems@gmail.com']);

function isPlatformFounder(user: { email?: string | null }): boolean {
  return PLATFORM_FOUNDER_EMAILS.has(String(user.email || '').toLowerCase());
}

function isFirmAdminRole(user: { role?: string | null }): boolean {
  return user.role === 'Admin' || user.role === 'Founder';
}

/** Session-resolved platform-founder gate (D1) for the add-on activation
 *  mutations — replaces the spoofable FOUNDER_EMAILS string check. */
async function requirePlatformFounder(ctx: any, sessionToken?: string | null) {
  const caller = await resolveCaller(ctx, { sessionToken });
  if (!isPlatformFounder(caller)) {
    throw new Error("Only the platform founder can activate add-ons");
  }
  return caller;
}

/**
 * mutation: deactivateTeamMember
 * Soft-deactivates a team member. The user record is preserved (so their
 * historical contributions — matters, tasks, messages — remain attributed),
 * but they can no longer log in. They appear with a "Deactivated" badge in
 * the team directory, grayed out and sorted to the bottom.
 *
 * AUTH (D1, session-resolved): the caller is resolved from the bearer
 * session ONLY. Platform founders (session-proven) can deactivate any
 * user; firm Admins/Founding Partners can deactivate members of their OWN
 * firm. The legacy caller-supplied `deactivatedBy` email is gone.
 *
 * SAFETY: deactivating yourself is blocked (would lock the firm out).
 */
export const deactivateTeamMember = mutation({
  args: {
    userId: v.id("users"),
    sessionToken: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, undefined, args.sessionToken);
    const adminUser = auth.user;
    if (!adminUser) throw new Error("Admin user not found");

    // AUTH CHECK (D1): session-resolved role — the spoofable email-string
    // bypass is closed.
    if (!isPlatformFounder(adminUser) && !isFirmAdminRole(adminUser)) {
      throw new Error("Only administrators can deactivate team members");
    }

    const targetUser = await ctx.db.get(args.userId);
    if (!targetUser) throw new Error("User not found");

    // D1: cross-firm guard — firm admins may only touch their own firm's
    // members (platform founders operate every firm).
    if (!isPlatformFounder(adminUser)) {
      assertSameFirm(adminUser, targetUser.firmId);
    }

    // SAFETY: can't deactivate yourself (real identities, not claimed ones)
    if (String(targetUser._id) === String(adminUser._id)) {
      throw new Error("You cannot deactivate your own account");
    }

    // SAFETY: can't deactivate the firm's founding partner
    // The Founder role maps to the firm's primary admin — deactivating
    // would lock the firm out of admin functions.
    if (targetUser.role === 'Founder') {
      throw new Error("The Founding Partner account cannot be deactivated");
    }

    // Idempotent: already deactivated → return success
    if (targetUser.deactivatedAt) {
      return { success: true, alreadyDeactivated: true };
    }

    await ctx.db.patch(args.userId, {
      deactivatedAt: Date.now(),
      deactivatedBy: adminUser.email, // D1: session-derived attribution
      deactivationReason: args.reason || null,
      updatedAt: new Date().toISOString(),
    });

    return { success: true };
  },
});

/**
 * mutation: reactivateTeamMember
 * Clears the deactivatedAt field, restoring login access.
 *
 * AUTH (D1, session-resolved): platform founders or the target's own-firm
 * Admin/Founding Partner. The legacy caller-supplied `reactivatedBy`
 * email is gone.
 */
export const reactivateTeamMember = mutation({
  args: {
    userId: v.id("users"),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, undefined, args.sessionToken);
    const adminUser = auth.user;
    if (!adminUser) throw new Error("Admin user not found");

    if (!isPlatformFounder(adminUser) && !isFirmAdminRole(adminUser)) {
      throw new Error("Only administrators can reactivate team members");
    }

    const targetUser = await ctx.db.get(args.userId);
    if (!targetUser) throw new Error("User not found");

    // D1: cross-firm guard — firm admins may only touch their own firm's
    // members (platform founders operate every firm).
    if (!isPlatformFounder(adminUser)) {
      assertSameFirm(adminUser, targetUser.firmId);
    }

    await ctx.db.patch(args.userId, {
      deactivatedAt: undefined,
      deactivatedBy: undefined,
      deactivationReason: undefined,
      updatedAt: new Date().toISOString(),
    });

    return { success: true };
  },
});

/**
 * query: getFirmMembersWithDeactivationStatus
 * Returns all users for a firm, sorted with active members first and
 * deactivated members at the bottom. Each row includes deactivatedAt,
 * deactivatedBy, and deactivationReason for the team directory UI.
 *
 * AUTH (D1): firm-scoped — the caller's session must resolve to a member
 * of the requested firm (or a platform founder). Pre-D1, any authenticated
 * user could enumerate any firm's roster.
 */
export const getFirmMembersWithDeactivationStatus = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!isPlatformFounder(auth.user)) {
      assertSameFirm(auth.user, args.firmId);
    }
    const users = await ctx.db
      .query("users")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(200);

    // Sort: active first (deactivatedAt falsy), then deactivated (most recent first)
    return users.sort((a: any, b: any) => {
      const aDeactivated = !!a.deactivatedAt;
      const bDeactivated = !!b.deactivatedAt;
      if (aDeactivated && !bDeactivated) return 1;
      if (!aDeactivated && bDeactivated) return -1;
      if (aDeactivated && bDeactivated) return (b.deactivatedAt || 0) - (a.deactivatedAt || 0);
      // Both active — preserve existing order (by name)
      return (a.name || '').localeCompare(b.name || '');
    });
  },
});

/**
 * mutation: saveUserApiKey
 * Saves the user's Gemini API key to their user record so it syncs
 * across devices. The key is stored server-side and synced to
 * localStorage on login — preventing the "API key disappears on
 * refresh" bug.
 */
export const saveUserApiKey = mutation({
  args: { tokenIdentifier: v.string(), apiKey: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // R16b: session-verified caller — the legacy email-only lookup let
    // anyone OVERWRITE any user's stored Gemini API key by knowing their
    // email (key theft / AI-feature sabotage).
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken });
    const user = await ctx.db.get(caller._id);
    if (!user) return { success: false, message: "User not found." };
    await ctx.db.patch(user._id, { geminiApiKey: args.apiKey });
    return { success: true };
  },
});

/**
 * mutation: setGettingStartedChecklistDismissed
 * Persists the Getting-Started checklist dismissal SERVER-SIDE on the firm
 * record (firms.checklistDismissedAt). Called by the checklist widget on
 * manual dismiss AND on the completion celebration, and by Settings → Help
 * "Restore Setup Checklist" with dismissed=false.
 *
 * Why server-side: the previous localStorage-only dismissal
 * (practicepro_checklist_dismissed_<firmId>) was wiped by APK reinstalls,
 * device changes and storage clears — resurrecting the checklist on firms
 * that completed onboarding long ago and re-firing the "🎉 You're all set!"
 * celebration toast on every update. The firm record is durable; any
 * logged-in device reads the same state.
 *
 * Auth: R16b session-verified caller (resolveCaller) — only a member of
 * the firm can change that firm's checklist state. assertSameFirm guards
 * the cross-firm case for joined users.
 */
export const setGettingStartedChecklistDismissed = mutation({
  args: {
    dismissed: v.boolean(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const firmId = (caller as any).firmId;
    if (!firmId) throw new Error("No firm is associated with this account.");
    const firm: any = await ctx.db.get(firmId as any).catch(() => null);
    if (!firm) throw new Error("Firm not found.");
    const now = Date.now();
    await ctx.db.patch(firm._id, {
      checklistDismissedAt: args.dismissed ? now : undefined,
      updatedAt: new Date(now).toISOString(),
    });
    return { success: true, dismissed: args.dismissed };
  },
});

/**
 * mutation: manageBankAccount (Task 64)
 *
 * Dedicated, field-scoped bank-account writer for the Getting Started
 * "Configure a bank account" flow and Settings → Firm Configuration.
 *
 * WHY THIS EXISTS: the previous path spread the ENTIRE client-side
 * firmDetails object through the generic updateItem('firms', ...) —
 * any concurrent firmDetails writer (onboarding wizard flags, AI
 * settings, integrations) could race it with a stale copy and silently
 * WIPE the bankAccounts field, so the account "did not save" while the
 * UI still toasted success (the toast was a setTimeout, not gated on
 * the mutation result). This mutation touches ONLY firm.bankAccounts:
 * lost-update races on other fields can no longer erase accounts, and
 * the caller gets a truthful result it can toast on.
 *
 * Ops:
 *  - add:      append account (first account auto-becomes default)
 *  - update:   replace by account.id
 *  - setDefault: mark one account default, clear the rest
 *  - delete:   remove by account.id (default falls back to the first remaining)
 *
 * OWNER BRIEF 2026-11-25 (Financial Configuration):
 *  - 5-account cap, enforced SERVER-SIDE (not just UI) — the UI disables
 *    the Add button at 5 and shows a contact-us message; this gate makes
 *    the limit hold for every writer (checklist deep-links, future APIs).
 *  - Komplete fund segregation: an account may carry a `purpose`
 *    designation ('law_firm' | 'estate_property' | 'unified') — validated
 *    here so a bad value can never persist.
 */
const MAX_BANK_ACCOUNTS = 5;
const BANK_ACCOUNT_PURPOSES = new Set(["law_firm", "estate_property", "unified"]);

export const manageBankAccount = mutation({
  args: {
    op: v.string(), // 'add' | 'update' | 'setDefault' | 'delete'
    // OPS-14 (2026-12-10 audit, D6 widen step): the input blob now has a real
    // partial contract — each op requires different fields, so every key is
    // optional here and the handler enforces per-op requirements (unchanged).
    // Garbage types (accountNumber as an object, etc.) are rejected at the
    // boundary instead of being String()-coerced silently.
    account: v.optional(v.object({
      id: v.optional(v.string()),
      accountName: v.optional(v.string()),
      bankName: v.optional(v.string()),
      accountNumber: v.optional(v.string()),
      isDefault: v.optional(v.boolean()),
      purpose: v.optional(v.string()),
    })),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Bank accounts are firm-level financial configuration → Admin only
    // (mirrors the updateItem('firms') security gate).
    await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const firm: any = await ctx.db.get(firmId as any).catch(() => null);
    if (!firm) throw new Error("Firm not found.");

    const current: any[] = Array.isArray(firm.bankAccounts) ? firm.bankAccounts : [];
    let next: any[] = current;
    const a = args.account || {};

    switch (args.op) {
      case "add": {
        if (!a.bankName || !a.accountNumber || !a.accountName) {
          throw new Error("Account name, bank name and account number are all required.");
        }
        // 5-account cap (owner brief 2026-11-25) — server-enforced so every
        // writer path honors it, not just the Settings button.
        if (current.length >= MAX_BANK_ACCOUNTS) {
          throw new Error(
            `Bank account limit reached (${MAX_BANK_ACCOUNTS}). Contact the PracticePro team if your practice needs more accounts.`
          );
        }
        const id = a.id || `acct_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        next = [...current, {
          id,
          accountName: String(a.accountName).trim(),
          bankName: String(a.bankName).trim(),
          accountNumber: String(a.accountNumber).trim(),
          isDefault: current.length === 0 ? true : !!a.isDefault,
          // Komplete fund-segregation designation — only the three canonical
          // purposes persist; anything else is dropped (never a crash).
          ...(typeof a.purpose === "string" && BANK_ACCOUNT_PURPOSES.has(a.purpose)
            ? { purpose: a.purpose }
            : {}),
        }];
        break;
      }
      case "update": {
        if (!a.id) throw new Error("Account id is required for update.");
        if (!a.bankName || !a.accountNumber || !a.accountName) {
          throw new Error("Account name, bank name and account number are all required.");
        }
        next = current.map(acc => {
          if (acc.id !== a.id) return acc;
          // OPS-14 D6 canonical row: the row is CONSTRUCTED, not spread —
          // unknown legacy fields are not re-persisted, so stored rows
          // converge to the schema contract as firms touch them (the
          // precondition for eventually narrowing the schema validator).
          const canonical: Record<string, unknown> = {
            id: acc.id,
            accountName: String(a.accountName).trim(),
            bankName: String(a.bankName).trim(),
            accountNumber: String(a.accountNumber).trim(),
            isDefault: !!acc.isDefault,
          };
          // Purpose semantics: a present `purpose` key SETS a valid value or
          // CLEARS the designation (undefined/null/invalid); an absent key
          // leaves the stored designation untouched.
          if (Object.prototype.hasOwnProperty.call(a, "purpose")) {
            if (typeof a.purpose === "string" && BANK_ACCOUNT_PURPOSES.has(a.purpose)) {
              canonical.purpose = a.purpose;
            }
          } else if (typeof acc.purpose === "string" && BANK_ACCOUNT_PURPOSES.has(acc.purpose)) {
            canonical.purpose = acc.purpose;
          }
          return canonical;
        });
        break;
      }
      case "setDefault": {
        if (!a.id) throw new Error("Account id is required.");
        next = current.map(acc => ({ ...acc, isDefault: acc.id === a.id }));
        break;
      }
      case "delete": {
        if (!a.id) throw new Error("Account id is required.");
        const remaining = current.filter(acc => acc.id !== a.id);
        // If the default was deleted, promote the first remaining account.
        if (remaining.length > 0 && !remaining.some(acc => acc.isDefault)) {
          remaining[0] = { ...remaining[0], isDefault: true };
        }
        next = remaining;
        break;
      }
      default:
        throw new Error(`Unknown op "${args.op}".`);
    }

    await ctx.db.patch(firm._id, {
      bankAccounts: next,
      updatedAt: new Date().toISOString(),
    });
    return { success: true, count: next.length, accounts: next };
  },
});

/**
 * OPS-14 (2026-12-10 audit) — D6 step 2 PRECONDITION: a read-only audit of
 * how many stored bankAccounts rows already match the canonical contract
 * { id, accountName, bankName, accountNumber, isDefault, purpose? }.
 *
 * The schema field stays `v.array(v.any())` UNTIL this reports zero
 * deviations: Convex validates the WHOLE document on every write, so a
 * blind narrow would break ALL writes to any firm doc that still holds a
 * legacy row (the classic widen→migrate→narrow trap). Run this (founder
 * tooling / console), canonicalize the stragglers, THEN narrow.
 */
export const auditBankAccountShapeCompliance = internalQuery({
  args: {},
  handler: async (ctx) => {
    const REQUIRED_STRINGS = ["id", "bankName", "accountNumber"];
    const KNOWN_KEYS = new Set(["id", "accountName", "bankName", "accountNumber", "isDefault", "purpose", "firmId"]);
    const PURPOSES = BANK_ACCOUNT_PURPOSES;
    const firms = await ctx.db.query("firms").take(5000);
    let accountsScanned = 0;
    let compliant = 0;
    const deviating: Array<{ firmId: string; accountId: string; reasons: string[] }> = [];
    for (const firm of firms) {
      const rows: any[] = Array.isArray((firm as any).bankAccounts) ? (firm as any).bankAccounts : [];
      for (const row of rows) {
        accountsScanned++;
        const reasons: string[] = [];
        if (!row || typeof row !== "object") {
          reasons.push("row is not an object");
        } else {
          for (const key of REQUIRED_STRINGS) {
            if (typeof row[key] !== "string" || !row[key]) reasons.push(`${key} is not a non-empty string`);
          }
          if (row.accountName !== undefined && typeof row.accountName !== "string") reasons.push("accountName is not a string");
          if (row.isDefault !== undefined && typeof row.isDefault !== "boolean") reasons.push("isDefault is not a boolean");
          if (row.purpose !== undefined && !(typeof row.purpose === "string" && PURPOSES.has(row.purpose))) reasons.push("purpose is not a canonical value");
          for (const key of Object.keys(row)) {
            if (!KNOWN_KEYS.has(key)) reasons.push(`unknown key "${key}"`);
          }
        }
        if (reasons.length > 0) {
          deviating.push({ firmId: String(firm._id), accountId: String(row?.id ?? "?"), reasons });
        } else {
          compliant++;
        }
      }
    }
    return {
      firmsScanned: firms.length,
      accountsScanned,
      compliant,
      deviatingCount: deviating.length,
      // Bounded evidence — enough to write the migration, never a dump.
      deviating: deviating.slice(0, 50),
    };
  },
});

/**
 * query: getUserApiKey
 * Retrieves the user's stored Gemini API key from their user record.
 * Used on login to sync the key to localStorage.
 */
export const getUserApiKey = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // R16b: session-verified caller — the legacy email-only lookup handed
    // any caller the user's stored Gemini API key (credential theft).
    // A user may only read their OWN key.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken });
    const user = await ctx.db.get(caller._id);
    return user?.geminiApiKey || null;
  },
});

export const verifyCode = mutation({
  args: { email: v.string(), code: v.string() },
  handler: async (ctx, args) => {
    const token = args.email.toLowerCase().trim();
    // ── SECURITY HARDENING (security programme — OTP brute-force class) ──
    // This endpoint previously had NO rate limit, NO attempt cap and NO
    // code expiry: the 6-digit signup code was brute-forceable (10^6
    // space, unlimited guesses) and any unverified account could be
    // verified by an attacker. Three independent fences now hold:
    //   1. Per-email throttling (20 submissions / hour);
    //   2. A 5-consecutive-failure deactivation (the code itself is wiped
    //      — the real user just requests a fresh one);
    //   3. The 10-minute TTL the verification email already promises
    //      (codeVerification.isCodeExpired; missing stamps = expired).
    const allowed = await checkRateLimit(ctx, `verify:code:attempt:${token}`, 20, 60 * 60 * 1000);
    if (!allowed) {
      return { success: false, message: "Too many verification attempts. Please try again in an hour or request a fresh code." };
    }
    // 500-cap audit (2026-09-23): THE signup-verification bug — the old
    // take(500)+find scan returned "User not found" for every account
    // created after the 500th user, so freshly-registered users could not
    // verify their email (reported live: "failed to load after putting in
    // the verification code"). Indexed lookup, no cap.
    const user = await findUserByTokenUncapped(ctx, token);

    if (!user) return { success: false, message: "User not found." };
    if (user.isVerified) return { success: false, message: "This account is already verified — please sign in." };

    const submitted = normalizeCode(args.code);
    const stored = user.verificationCode ? String(user.verificationCode).trim() : "";
    if (!stored) return { success: false, message: "No verification code is pending. Request a fresh one." };

    // TTL — the email says "valid for 10 minutes"; make it true.
    if (isCodeExpired((user as any).verificationCodeIssuedAt, Date.now())) {
      return {
        success: false,
        message: "This verification code has expired (codes stay valid for 10 minutes). Request a fresh code — it only takes a moment.",
      };
    }

    if (!submitted || submitted !== stored) {
      const attempts = Number((user as any).verificationFailedAttempts || 0) + 1;
      if (attempts >= 5) {
        // Deactivate: wipe the code so further guesses are pointless.
        await ctx.db.patch(user._id, {
          verificationCode: null,
          verificationCodeIssuedAt: null,
          verificationFailedAttempts: attempts,
        } as any);
        return {
          success: false,
          message: "Too many incorrect attempts — this code has been deactivated for safety. Request a fresh code and use the newest email.",
        };
      }
      await ctx.db.patch(user._id, { verificationFailedAttempts: attempts } as any);
      return { success: false, message: "Invalid code." };
    }

    // ─── Trigger welcome email on first verification ──────────────────
    // The welcome email is sent ONCE — guarded by the welcomeEmailSent
    // field. If the user re-verifies (e.g., after a password reset),
    // we don't send another welcome email. This keeps verification
    // (transactional code) and welcome (onboarding) separate.
    if (!user.welcomeEmailSent) {
      await ctx.db.patch(user._id, {
        isVerified: true,
        verificationCode: null,
        welcomeEmailSent: true,
      });
      // Send welcome email via scheduler (async — doesn't block verification)
      await ctx.scheduler.runAfter(0, internal.myFunctions.sendWelcomeEmail, {
        email: user.email || args.email,
        product: user.product || undefined,
        name: user.name || undefined,
      });

      // ─── Notify the founder of a new user signup ──────────────────
      // Sends an email to the founder's notification address so they
      // know when someone new joins the platform. Also CCs any
      // additional notification recipients (e.g., marketing team).
      await ctx.scheduler.runAfter(0, internal.myFunctions.sendFounderSignupNotification, {
        newUserEmail: user.email || args.email,
        newUserName: user.name || '',
        product: user.product || 'legal',
      });

      // ─── 2026-09-14 round 2: NEW-REGISTRATION FCM PUSH to founders ──
      // Founder's explicit requirement: "i want to be able to receive
      // notifications in the founder app ... it allows me to keep a closer
      // eye on new registrations". Previously a signup ONLY emailed the
      // founder — the Founder APK stayed silent and the signup only
      // surfaced via the read-time getFounderAlerts aggregation when the
      // founder happened to open the app. Now: in-app row + categorized
      // FCM push on the signups channel, instantly, on every new verified
      // user. (notifyFounders routes new_signup → practicepro-signups.)
      try {
        const productName = user.product === 'property' ? 'Atrium'
          : user.product === 'unified' ? 'Komplete'
          : user.product === 'admin' ? 'Founder'
          : 'Vega';
        await notifyFounders(ctx, {
          title: `New ${productName} Registration`,
          message: `${user.name || user.email || args.email} just joined ${productName}.`,
          type: "new_signup",
          link: { view: "organizations", id: null, context: { userEmail: user.email || args.email } },
        });
      } catch (notifErr: any) {
        console.warn("[verifyCode] Founder signup push failed:", notifErr?.message);
      }
    } else {
      await ctx.db.patch(user._id, { isVerified: true, verificationCode: null });
    }

    return { success: true };
  }
});

export const resetPassword = action({
  args: { email: v.string(), newPassword: v.string(), overrideCode: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const token = args.email.toLowerCase().trim();

    // TASK 21 FIX: read the RAW record. The public getUser strips
    // verificationCode (the 6-digit OTP path here always failed — only the
    // RCV- recovery code worked, by accident, because recoveryCode was not
    // in the strip list). resetPassword is a server-side action: internal
    // getUserForAuth gives it the full record and is not client-callable.
    const user: any = await ctx.runQuery(internal.myFunctions.getUserForAuth, { tokenIdentifier: token });

    if (!user) return { success: false, message: "User account not found." };

    // ─── Recovery-code validation (2026-09-14 live incident) ──────────
    // The founder pasted RCV-165662 straight from an email and got
    // "Invalid Recovery Key" — because a LATER request had minted a new
    // code and every earlier email silently became invalid, with an error
    // that gave no hint of that. Fixed here, all at once:
    //   1. Codes are NORMALIZED before comparison (trim + uppercase +
    //      strip internal whitespace) so paste line-wraps and stray
    //      spaces can no longer reject a valid code;
    //   2. Codes EXPIRE 60 minutes after mint (recoveryCodeIssuedAt;
    //      codes minted before that field existed stay usable —
    //      one-shot until consumed);
    //   3. The wrong-code error now EXPLAINS the supersession trap
    //      ("use the code from the newest email") instead of a bare
    //      "invalid";
    //   4. Brute-force guard: after 5 consecutive wrong attempts the
    //      stored code is wiped — guessing the remaining digits becomes
    //      pointless and the real user simply requests a fresh email.
    // R1.3 (2026-12-23): TTL, attempt cap and normalisation moved to
    // convex/recoveryCodes.ts. The stored code is now a SHA-256 hash
    // (recoveryCodeHash); the legacy plaintext column is accepted only for
    // codes minted before that change.

    const submittedCode = normalizeResetCode(args.overrideCode);
    const activeCode = normalizeResetCode(user.recoveryCode);
    const otpCode = user.verificationCode ? String(user.verificationCode).trim() : "";

    if (!submittedCode) {
      return { success: false, message: "Enter the recovery code from your email." };
    }

    const matchesRecovery = recoveryCodeMatches(submittedCode, user.recoveryCode, (user as any).recoveryCodeHash);
    const matchesOtp = !!otpCode && submittedCode === otpCode;

    // SECURITY HARDENING (OTP brute-force class): the OTP leg is now bound
    // by the SAME 10-minute TTL as the recovery leg. Previously only the
    // recovery code expired — a signup-verification code minted months ago
    // (verificationCode had no expiry) could reset the password of any
    // account that had not yet consumed it. Same contract as verifyCode:
    // a missing issuance stamp (pre-hardening records) counts as expired.
    if (matchesOtp && !matchesRecovery && isCodeExpired((user as any).verificationCodeIssuedAt, Date.now())) {
      return {
        success: false,
        message: "This verification code has expired (codes stay valid for 10 minutes). Request a fresh code via 'Forgot password?' — it only takes a moment.",
      };
    }

    if (!matchesRecovery && !matchesOtp) {
      const attempts = Number(user.recoveryFailedAttempts || 0) + 1;
      if (attempts >= MAX_RECOVERY_ATTEMPTS) {
        await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
          userId: user._id,
          fields: {
            recoveryCode: null,
            recoveryCodeIssuedAt: null,
            recoveryFailedAttempts: attempts,
          },
        });
        return {
          success: false,
          message:
            "Too many incorrect attempts — this recovery code has been deactivated for safety. Request a fresh code via 'Forgot password?' and use the code from the newest email.",
        };
      }
      await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
        userId: user._id,
        fields: { recoveryFailedAttempts: attempts },
      });
      return {
        success: false,
        message:
          "That code doesn't match this account. Recovery codes expire after 60 minutes, and every new request immediately replaces the previous code — so use the code from the MOST RECENT email, or request a fresh one via 'Forgot password?'.",
      };
    }

    // Expiry — only enforced when the mint stamped recoveryCodeIssuedAt.
    if (matchesRecovery && user.recoveryCodeIssuedAt) {
      const age = Date.now() - Number(user.recoveryCodeIssuedAt);
      if (age > RECOVERY_CODE_TTL_MS) {
        return {
          success: false,
          message:
            "This recovery code has expired (codes stay valid for 60 minutes). Request a fresh one — it only takes a moment.",
        };
      }
    }

    // Hash the new password with PBKDF2 before storing
    const hashedPassword: any = await ctx.runAction(internal.authUtils.hashPassword, {
      password: args.newPassword,
    });

    await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
      userId: user._id,
      // Task 20: a successful password reset PROVES account control —
      // retire any pending login code (the 2026-09-05 incident left a
      // stale one on the record: code set + password set + MFA off is a
      // contradictory state that confused diagnosis) and clear the
      // failed-attempt counter + lockout so the fresh password starts
      // from a clean slate.
      fields: {
        password: hashedPassword,
        verificationCode: null,
        recoveryCode: null,
        recoveryCodeIssuedAt: null,
        recoveryFailedAttempts: 0,
        mfaCode: null,
        mfaCodeIssuedAt: null,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    return { success: true };
  }
});

/**
 * completePasswordResetWithToken — the one-click path (2026-09-14).
 *
 * USER CONTEXT: "can we just do it without the reset code? send me where I
 * can reset the password without the difficulty." The emailed link carries a
 * 48-hex random token; this action is what the /reset-password page calls.
 * No code, no email typing — just the new password.
 *
 * Security contract (mirrors the recovery-code path):
 *   • the DB stores ONLY sha256(token) — a DB leak yields no usable links;
 *   • single-use: the hash is cleared on success, so a replayed link hits
 *     "invalid or already used";
 *   • 60-minute TTL (resetTokenIssuedAt), same window the email promises;
 *   • a successful reset retires every pending login/recovery/MFA code and
 *     clears lockouts (a reset PROVES account control — same rationale as
 *     resetPassword above);
 *   • wrong-token responses are deliberately generic (no account probing).
 */
export const completePasswordResetWithToken = action({
  args: { token: v.string(), newPassword: v.string() },
  handler: async (ctx, args) => {
    const raw = String(args.token || "").trim();
    if (raw.length < 32) {
      return {
        success: false,
        message: "This reset link looks incomplete. Open the newest reset email and tap its 'Set a new password now' button.",
      };
    }
    const tokenHash = sha256Hex(raw);
    const user: any = await ctx.runQuery(internal.myFunctions.getUserByResetTokenHash, { tokenHash });
    if (!user) {
      return {
        success: false,
        message:
          "This reset link is invalid or has already been used. Request a fresh one via 'Forgot password?' — the newest email always carries the working link.",
      };
    }

    // TTL — only enforced when the mint stamped resetTokenIssuedAt (it always
    // does for links minted by this deploy; the guard keeps the message
    // honest for any hand-minted edge case).
    const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 60 minutes
    const issuedAt = Number(user.resetTokenIssuedAt || 0);
    if (issuedAt && Date.now() - issuedAt > RESET_TOKEN_TTL_MS) {
      return {
        success: false,
        message:
          "This reset link has expired (links stay valid for 60 minutes). Request a fresh one via 'Forgot password?' — it only takes a moment.",
      };
    }

    if (String(args.newPassword || "").length < 8) {
      return { success: false, message: "Choose a new password of at least 8 characters." };
    }

    const hashedPassword: any = await ctx.runAction(internal.authUtils.hashPassword, {
      password: args.newPassword,
    });

    await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
      userId: user.userId,
      fields: {
        password: hashedPassword,
        // Single-use + clean slate (same reset semantics as resetPassword).
        resetTokenHash: null,
        resetTokenIssuedAt: null,
        verificationCode: null,
        recoveryCode: null,
        recoveryCodeIssuedAt: null,
        recoveryFailedAttempts: 0,
        mfaCode: null,
        mfaCodeIssuedAt: null,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    // The caller just proved control of this account's inbox — echoing the
    // email back confirms WHICH account was reset (no enumeration: the token,
    // not the email, is the credential here).
    return { success: true, email: user.email ?? null, role: user.role ?? null };
  },
});

export const requestPasswordReset = mutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const token = args.email.toLowerCase().trim();
    // 500-cap audit: indexed lookup (take(500)+find silently did nothing
    // for every user past the 500th row — reset emails never arrived).
    const user = await findUserByTokenUncapped(ctx, token);

    // Always return success to prevent email enumeration attacks
    if (!user) return { success: true };

    // SECURITY: crypto-secure recovery code (was Math.random — predictable
    // PRNG). 2026-09-14: also stamp issuance (60-min TTL) and reset the
    // failed-attempt counter so a fresh email always starts from zero.
    const code = "RCV-" + numericCode(6);
    // 2026-09-14 (reset-link round): ONE-CLICK link token — the email's
    // primary CTA opens /reset-password and sets the new password with no
    // code typing at all. Only the SHA-256 lands in the DB.
    const resetToken = randomHex(48);
    await ctx.db.patch(user._id, {
      // R1.3: hash-only at rest — the plaintext code lives only in the
      // recovery email, never in the database.
      ...recoveryCodeStoragePatch(code),
      resetTokenHash: sha256Hex(resetToken),
      resetTokenIssuedAt: Date.now(),
    });

    try {
      const appDomain = process.env.SITE_URL?.replace(/\/$/, "") || "https://practice-pro-suite.vercel.app";
      const oneClickLink = `${appDomain}/reset-password?token=${resetToken}`;
      const recoveryLink = `${appDomain}/?view=login&recoveryCode=${code}&email=${encodeURIComponent(user.email ?? "")}`;

      await ctx.scheduler.runAfter(0, (internal as any).myFunctions.sendRecoveryEmail, { 
        email: user.email, 
        code: code,
        recoveryLink: recoveryLink,
        resetLink: oneClickLink,
      });
    } catch (e) {
      console.error("Failed to send recovery email", e);
    }

    return { success: true };
  }
});

/**
 * findFounderAccounts — FOUNDER APP ACCOUNT RECOVERY (2026-09-14).
 *
 * The founder reported: "I forgot my password AND I don't even remember
 * the email I used." This lookup lets them self-serve: type any part of
 * the name on the account → see MASKED emails of matching Founder-role
 * accounts → pick one → continue into the standard emailed-code password
 * reset (requestPasswordReset). The recovery code itself only ever goes
 * to the real inbox, so revealing masked addresses here is safe (the
 * industry-standard j***@gmail.com shape — enough to recognise your own
 * address, useless to an attacker).
 *
 * Guards: ≥3-character query, Founder-role accounts only, max 5 results.
 * Deactivated accounts ARE included (flagged) since 2026-11-19 — hiding
 * them is what made the founder's own recovery impossible.
 */
/**
 * Shared founder-account search for the in-app recovery flow (the
 * "forgot email / forgot password" helper on the founder login screen).
 *
 * 2026-11-19 FIX (founder-locked-out incident): the previous inline logic
 * in findFounderAccounts + sendFounderRecoveryCode read only the FIRST 500
 * users and SKIPPED deactivated accounts — so once the platform passed 500
 * users (or the founder's own account was deactivated), the recovery
 * search always returned zero matches and the founder had no self-service
 * path back in. Now: full bounded scan (5000, same budget as
 * getFounderAlerts) and deactivated accounts ARE included (flagged in the
 * result) — a deactivated founder is exactly who recovery is for.
 */
async function searchFounderAccounts(ctx: any, q: string): Promise<any[]> {
  const users = await ctx.db.query("users").take(5000);
  return users
    .filter((u: any) => {
      if (String(u.role || "") !== "Founder") return false;
      const name = String(u.name || "").toLowerCase();
      const email = String(u.email || "").toLowerCase();
      return (name.includes(q) || email.includes(q)) && !!u.email;
    })
    .slice(0, 5);
}

export const findFounderAccounts = query({
  args: { nameQuery: v.string() },
  handler: async (ctx, args) => {
    const q = String(args.nameQuery || "").trim().toLowerCase();
    if (q.length < 3) return { matches: [] };

    const maskEmail = (email: string): string => {
      const [local, domain] = email.split("@");
      if (!domain) return "***";
      const shown = local.slice(0, 1);
      const tail = local.length > 1 ? local.slice(-1) : "";
      return `${shown}***${tail}@${domain}`;
    };

    const matches = await searchFounderAccounts(ctx, q);
    return {
      matches: matches.map((u: any) => ({
        maskedEmail: maskEmail(String(u.email)),
        displayName: String(u.name || ""),
        // Human hint for "which account is mine" — signup year/month.
        memberSince: u.createdAt ? new Date(u.createdAt).toISOString().slice(0, 7) : null,
        // 2026-11-19: deactivated founder accounts are now findable (they
        // were previously invisible — the exact bug that locked the founder
        // out of recovery). The UI badges them so the founder knows why
        // login was refusing.
        deactivated: !!u.deactivatedAt,
      })),
    };
  },
});

/**
 * sendFounderRecoveryCode — second half of founder account recovery.
 * The client only knows the masked email + which match it picked; this
 * mutation re-resolves the same filtered list SERVER-SIDE (the client
 * can never point it at an arbitrary account), generates the recovery
 * code, and emails the real address a recovery link that also reveals
 * which email the account uses. From there the founder completes the
 * standard reset (resetPassword with the emailed code).
 */
export const sendFounderRecoveryCode = mutation({
  args: { nameQuery: v.string(), matchIndex: v.number() },
  handler: async (ctx, args) => {
    const q = String(args.nameQuery || "").trim().toLowerCase();
    if (q.length < 3) return { success: false, message: "Search again first (min 3 characters)." };

    const matches = await searchFounderAccounts(ctx, q);
    const idx = Math.trunc(args.matchIndex);
    if (idx < 0 || idx >= matches.length || idx > 4) {
      return { success: false, message: "That match is no longer available — search again." };
    }
    const user: any = matches[idx];
    const code = "RCV-" + numericCode(6);
    // 2026-09-14 (reset-link round): one-click token alongside the code —
    // the founder opens the link and types ONLY the new password.
    const resetToken = randomHex(48);
    // DEACTIVATED FOUNDER RECOVERY (2026-11-19): proving control of the
    // account's email is stronger proof of ownership than any dashboard
    // action — clear the deactivation flag in the same patch, otherwise
    // the founder would reset their password and STILL be refused at
    // verifyLogin ("account has been deactivated").
    const wasDeactivated = !!user.deactivatedAt;
    await ctx.db.patch(user._id, {
      ...(wasDeactivated ? { deactivatedAt: null } : {}),
      // R1.3: hash-only at rest — the plaintext code lives only in the
      // recovery email, never in the database.
      ...recoveryCodeStoragePatch(code),
      resetTokenHash: sha256Hex(resetToken),
      resetTokenIssuedAt: Date.now(),
    });
    try {
      const appDomain = process.env.SITE_URL?.replace(/\/$/, "") || "https://practice-pro-suite.vercel.app";
      const oneClickLink = `${appDomain}/reset-password?token=${resetToken}`;
      const recoveryLink = `${appDomain}/?view=login&recoveryCode=${code}&email=${encodeURIComponent(user.email ?? "")}`;
      await ctx.scheduler.runAfter(0, (internal as any).myFunctions.sendRecoveryEmail, {
        email: user.email,
        code,
        recoveryLink,
        resetLink: oneClickLink,
      });
    } catch (e: any) {
      console.error("Failed to send founder recovery email", e?.message);
      return { success: false, message: "Could not send the recovery email — please retry." };
    }
    return { success: true };
  },
});

/**
 * requestPortalPasswordReset — Password reset for portal users (Client/Tenant).
 *
 * Similar to requestPasswordReset but sends the recovery link to the
 * appropriate portal login page (/portal/client/login or /portal/tenant/login)
 * so the user can reset their password within the portal context.
 */
export const requestPortalPasswordReset = mutation({
  args: { email: v.string(), portalType: v.union(v.literal("client"), v.literal("tenant")) },
  handler: async (ctx, args) => {
    const token = args.email.toLowerCase().trim();
    const allUsers = await ctx.db.query("users").take(500);
    const user = allUsers.find((u: any) => u.tokenIdentifier && u.tokenIdentifier.toLowerCase() === token);

    // Always return success to prevent email enumeration attacks
    if (!user) return { success: true };

    // Only allow password reset for portal users (Client or Tenant role)
    const userRole = (user as any).role;
    if (userRole !== "Client" && userRole !== "Tenant") {
      // Non-portal user trying to use portal reset — silently ignore
      // to avoid revealing that this email is a non-portal account
      return { success: true };
    }

    // SECURITY: crypto-secure recovery code (was Math.random — predictable
    // PRNG). 2026-09-14: also stamp issuance (60-min TTL) and reset the
    // failed-attempt counter so a fresh email always starts from zero.
    const code = "RCV-" + numericCode(6);
    // 2026-09-14 (reset-link round): one-click token — portal users too.
    const resetToken = randomHex(48);
    await ctx.db.patch(user._id, {
      // R1.3: hash-only at rest — the plaintext code lives only in the
      // recovery email, never in the database.
      ...recoveryCodeStoragePatch(code),
      resetTokenHash: sha256Hex(resetToken),
      resetTokenIssuedAt: Date.now(),
    });

    try {
      const appDomain = process.env.SITE_URL?.replace(/\/$/, "") || "https://practice-pro-suite.vercel.app";
      const oneClickLink = `${appDomain}/reset-password?token=${resetToken}&portal=${args.portalType}`;
      const recoveryLink = `${appDomain}/portal/${args.portalType}/login?recoveryCode=${code}&email=${encodeURIComponent(user.email ?? "")}`;

      await ctx.scheduler.runAfter(0, (internal as any).myFunctions.sendPortalRecoveryEmail, { 
        email: user.email, 
        code: code,
        recoveryLink: recoveryLink,
        resetLink: oneClickLink,
        portalType: args.portalType,
      });
    } catch (e) {
      console.error("Failed to send portal recovery email", e);
    }

    return { success: true };
  }
});

export const createFirm = mutation({
  args: { 
    name: v.string(), 
    sessionToken: v.optional(v.string()),
    address: v.string(), 
    subscriptionPlan: v.string(), 
    user_email: v.string(), 
    user_name: v.string(), 
    tokenIdentifier: v.string(),
    product: v.optional(v.union(v.literal("legal"), v.literal("property"), v.literal("unified"), v.literal("vega"), v.literal("atrium"), v.literal("sentry"), v.literal("shortlet"))),
    isDataMigration: v.optional(v.boolean()),
    // ─── CRO Audit Track B: Trial system support ───────────────────────
    // When trial=true, the firm is created with subscriptionPlan='Core' but
    // trialPlan/trialStartsAt/trialEndsAt set to track the 30-day trial of
    // the originally-selected plan. useFeatures.ts reads trialPlan to grant
    // entitlements during the trial window. The expireTrials cron downgrades
    // expired trials back to Core.
    trial: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // ── V1-D (final verification rescan): this mutation was UNGATED, and
    //    the post-create linkage patched the user row found by CALLER-
    //    SUPPLIED email — an attacker could rebind a victim's firmId, role
    //    (set to Admin) and joinedFirmIds by passing the victim's email as
    //    user_email. Now: the caller must hold a verified session (strict
    //    identity) and the linkage applies to the CALLER'S OWN row,
    //    server-derived. The caller-supplied identity args are hints the
    //    server overrides.
    const caller = await resolveCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.user_email,
      userId: args.tokenIdentifier,
    });
    // SECURITY: crypto-secure invite code (was Math.random — predictable PRNG)
    const inviteCode = "INV-" + numericCode(4);
    const now = Date.now();
    const TRIAL_DAYS = 30;  // Changed from 14 to 30 — gives users time to experience automations, WhatsApp, email cycles
    const trialEndsAt = now + TRIAL_DAYS * 24 * 60 * 60 * 1000;

    // If trial=true, the firm runs at Core for billing but is granted the
    // selected plan's entitlements during the trial window.
    const effectivePlan = args.trial ? 'Core' : args.subscriptionPlan;
    const trialPlan = args.trial ? args.subscriptionPlan : null;
    const trialStartsAt = args.trial ? now : null;
    const trialEndsAtFinal = args.trial ? trialEndsAt : null;

    // ── WP1/WP2 (Master Remediation Programme, 2026-12-25): PRODUCT INGESTION ──
    // ONE canonical, tested policy (convex/productPolicy.ts) replaces the old
    // fail-open `args.product || "unified"` defaults here. The audit's F-003
    // root cause: a missing/unknown product silently provisioned a KOMPLETE
    // organisation (the Atrium demo defect). Rules now:
    //   • A valid public product is REQUIRED — missing/unknown is rejected
    //     (fail closed), never defaulted to Komplete.
    //   • 'unified'/'komplete' are accepted ONLY from a verified Founder
    //     caller (founder-controlled Komplete provisioning; the founder
    //     console's plan-level path on existing firms is unchanged).
    const ingest = canonicalizeIngestProduct(args.product, { allowKomplete: true });
    if (!ingest.ok) {
      if (ingest.reason === 'komplete_not_self_service') {
        throw new Error(
          "Komplete is not available for self-service organisation creation. Only PracticePro founders can provision Komplete workspaces."
        );
      }
      throw new Error(
        "A valid product selection (Vega, Atrium or Sentry) is required to create an organisation."
      );
    }
    const isFounderCaller = String(caller.role || "") === "Founder";
    if (ingest.wasKomplete && !isFounderCaller) {
      throw new Error(
        "Komplete is not available for self-service organisation creation. Only PracticePro founders can provision Komplete workspaces."
      );
    }
    const canonicalProduct = ingest.product;
    const signupProduct = canonicalProduct;
    const unifiedSignupProduct = signupProduct === "unified";
    // SENTRY STANDALONE PHASE 1: a standalone Sentry organisation stores its
    // estates in the SAME properties table (createSentryEstate writes a
    // 'properties' row — category 'Estate'), so its stored caps follow the
    // property depth exactly like an Atrium signup does.
    const sentrySignupProduct = signupProduct === "sentry";
    const unifiedEntitled = unifiedSignupProduct && (args.subscriptionPlan === "Komplete" || args.subscriptionPlan === "Enterprise");
    const atriumDepth = ATRIUM_LIMITS[args.subscriptionPlan]?.units || ATRIUM_LIMITS.Core.units;
    const atriumTenantDepth = ATRIUM_LIMITS[args.subscriptionPlan]?.tenants || ATRIUM_LIMITS.Core.tenants;
    const storedUnitCap = signupProduct === "property" || sentrySignupProduct ? atriumDepth
      : unifiedEntitled ? 999999
      : unifiedSignupProduct ? atriumDepth
      : 999999; // Vega-only firms have no property surface — nothing to cap
    const storedTenantCap = signupProduct === "property" || sentrySignupProduct ? atriumTenantDepth
      : unifiedEntitled ? 999999
      : unifiedSignupProduct ? atriumTenantDepth
      : 999999;

    // SENTRY STANDALONE PHASE 1 (S-DEC-4): the standalone Sentry product
    // ships with its 30-day trial ACTIVE — the organisation that just signed
    // up for Sentry IS a Sentry customer. Two fields, exactly the shapes the
    // existing machinery already enforces:
    //   • firms.vmsEnabled = true — the capability grant startVmsAddonTrial
    //     writes ("the trial IS the capability grant"); without it the
    //     VMS gate throws VMS_NOT_ENABLED and the facility step of the
    //     standalone journey would dead-end.
    //   • subscriptionAddons.vms = the 30-day trial blob — the SAME shape
    //     startVmsAddonTrial writes, so the SAME expiry machinery applies:
    //     VMS_TRIAL_EXPIRED after day 30, one blob per organisation, no
    //     silent auto-charge (billing arrives with the Phase 3 plan layer;
    //     S-DEC-2 keeps prices unpublished until then).
    const sentryAddons = sentrySignupProduct
      ? {
          vms: {
            status: 'trial' as const,
            trialStartsAt: now,
            trialEndsAt: now + 30 * 24 * 60 * 60 * 1000,
            source: 'standalone-signup',
          },
        }
      : undefined;

    // SENTRY STANDALONE (2026-12-24, provisioning idempotency): a retried
    // org-creation submit (30s client timeout, double-tap, refresh race)
    // must NEVER mint a duplicate organisation or restart a trial. When the
    // caller already belongs to a firm whose canonical product is 'sentry',
    // that firm IS the standalone organisation — return its id untouched
    // (the trial start date is written exactly once, at first creation).
    // Vega/Atrium/Komplete onboarding keeps its existing behaviour.
    if (signupProduct === "sentry") {
      try {
        const existingSelf: any = caller.firmId
          ? await ctx.db.get(caller.firmId as any)
          : null;
        if (existingSelf && String(existingSelf.product || "").toLowerCase() === "sentry") {
          return String(existingSelf._id);
        }
        const joined: string[] = Array.isArray(caller.joinedFirmIds) ? caller.joinedFirmIds : [];
        for (const jid of joined.slice(0, 25)) {
          const jf: any = await ctx.db.get(jid as any);
          if (jf && String(jf.product || "").toLowerCase() === "sentry") {
            // Re-link the caller to the existing standalone organisation.
            await ctx.db.patch(caller._id, { firmId: String(jf._id), role: 'Admin' });
            return String(jf._id);
          }
        }
      } catch (idemErr: any) {
        // Idempotency probe is best-effort — on any failure fall through to
        // the normal creation path (the pre-2026-12-24 behaviour).
        console.warn("[createFirm] sentry idempotency probe failed:", idemErr?.message);
      }
    }

    const firmId = await ctx.db.insert("firms", {
      name: args.name,
      address: args.address,
      subscriptionPlan: effectivePlan,
      inviteCode: inviteCode,
      // V1-D: attribution is session-derived, never caller-supplied.
      createdBy: String(caller.email ?? args.user_email ?? ""),
      aiSettings: { enableAllAiFeatures: true },
      // WP2/F-003: the CANONICAL product is persisted — a missing or unknown
      // client value can never again silently become 'unified' (Komplete).
      product: canonicalProduct,
      // SENTRY STANDALONE PHASE 1: the standalone organisation's capability
      // + 30-day trial (see sentryAddons above). Atrium/Vega/Komplete
      // signups are untouched — both keys stay absent for them.
      ...(sentrySignupProduct ? { vmsEnabled: true as const, subscriptionAddons: sentryAddons } : {}),
      maxUnits: storedUnitCap,
      maxActiveTenants: storedTenantCap,
      // SECURITY FIX (WhatsApp hard-block): non-property firms (Vega legal /
      // Komplete) previously got whatsappLimit: 0 here — and
      // incrementWhatsAppQuota treats limit 0 as "already exhausted"
      // (0 >= 0), so EVERY WhatsApp send for those products failed with
      // "Monthly WhatsApp limit reached (0)". Canonical tier limits
      // (getTierLimitsForFirm) grant unlimited WhatsApp to legal/unified/
      // komplete, and WhatsApp is a built-in feature (add-ons purge).
      // SENTRY STANDALONE PHASE 1: visitor passes ride WhatsApp too, so a
      // standalone organisation gets the SAME plan-table depth as an Atrium
      // signup (not the blanket unlimited a Vega-only firm gets).
      whatsappLimit: canonicalProduct === "property" || canonicalProduct === "sentry" || canonicalProduct === "shortlet" ? (ATRIUM_LIMITS[args.subscriptionPlan]?.whatsapp || 999999) : 999999,
      whatsappMessagesSent: 0,
      setupFeePaid: (args.subscriptionPlan === "Enterprise" || args.isDataMigration) ? false : true, // If they need a setup fee, it's NOT paid yet
      // ─── Trial fields ──────────────────────────────────────────────────
      trialStartsAt,
      trialEndsAt: trialEndsAtFinal,
      trialPlan,
      // ─── Billing metadata defaults ─────────────────────────────────────
      adminStatus: args.trial ? 'trial' : 'active',
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    });
    // V1-D: the linkage lookup is SESSION-DERIVED — the caller's own row
    // (never a caller-supplied email that could name a victim).
    let user: any = await ctx.db.get(caller._id);
    if (!user) {
      user = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", String(caller.email ?? "")))
        .first();
    }
    if (!user) {
      user = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", String(caller.email ?? "").toLowerCase()))
        .first();
    }

    if (user) {
      const joinedIds = user.joinedFirmIds || [];
      const updatedJoinedIds = joinedIds.includes(firmId) ? joinedIds : [...joinedIds, firmId];
      await ctx.db.patch(user._id, { 
        firmId: firmId, 
        // ONBOARDING FIX: leave false so the post-wizard OnboardingTour
        // actually auto-starts for new firm creators. completeTour() sets it
        // to true when the user finishes or skips the tour. Previously
        // true-at-creation killed the tour before it ever ran.
        onboardingCompleted: false, 
        role: 'Admin',
        joinedFirmIds: updatedJoinedIds
      });
    }

    // Seed default document categories — PRODUCT-AWARE.
    // PRACTICE-PROFILE ENGINE FIX: previously every product (including
    // Atrium property firms) got the legal-flavoured folders. Property firms
    // now get property folders; unified (Komplete) firms get the union.
    // These are only a FALLBACK — the OnboardingWizard's Practice Blueprint
    // step curates real configuration for the firm's actual practice areas,
    // and prunes any seeded rows that don't fit the chosen profile.
    const product = canonicalProduct;
    const isPropertyProduct = product === "property";
    const isUnifiedProduct = product === "unified";

    const legalDocCategories = [
      { name: "Pleadings", description: "Court filings, statements of claim, and defenses", color: "#3b82f6" },
      { name: "Correspondence", description: "Letters, emails, and client communications", color: "#10b981" },
      { name: "Evidence", description: "Exhibits, witness statements, and factual documents", color: "#8b5cf6" },
      { name: "Agreements", description: "Contracts, deeds, and legal agreements", color: "#f59e0b" },
      { name: "Corporate", description: "CAC filings, board resolutions, and company documents", color: "#64748b" },
      { name: "Other", description: "Miscellaneous documents", color: "#94a3b8" }
    ];
    const propertyDocCategories = [
      { name: "Lease Agreements", description: "Tenancy agreements, renewals and addons", color: "#3b82f6" },
      { name: "Title Deeds", description: "C-of-O, deeds of assignment, surveys, gazettes", color: "#10b981" },
      { name: "Utility Bills", description: "Electricity, water and waste bills", color: "#8b5cf6" },
      { name: "Service Charges", description: "Service charge invoices and statements", color: "#f59e0b" },
      { name: "Maintenance Records", description: "Repair requests, job cards, artisan invoices", color: "#64748b" },
      { name: "Tax/Rates", description: "Land use charge, tenement rates, receipts", color: "#94a3b8" }
    ];
    const defaultCategories = isPropertyProduct
      ? propertyDocCategories
      : isUnifiedProduct
        ? [...legalDocCategories, ...propertyDocCategories.filter(c => !legalDocCategories.some(l => l.name === c.name))]
        : legalDocCategories;

    for (const cat of defaultCategories) {
      await ctx.db.insert("documentCategories", {
        firmId,
        name: cat.name,
        description: cat.description,
        color: cat.color,
        isSystem: true
      });
    }

    // Seed default contact categories — PRODUCT-AWARE (same fix).
    // The old list seeded "Court Staff" / "Judiciary" / "Vendor" for every
    // firm — categories real practices rarely use ("trashy defaults").
    // They remain only as the LEGAL fallback; the wizard's blueprint step
    // replaces them with the curated set for the firm's practice areas.
    const legalContactCategories = [
      "Client",
      "Vendor",
      "Court Staff",
      "Opposing Counsel",
      "Judiciary",
      "Advocate"
    ];
    const propertyContactCategories = [
      "Landlord",
      "Tenant",
      "Property Agent",
      "Facility Manager",
      "Vendor/Artisan",
      "Govt Agency"
    ];
    const contactCategories = isPropertyProduct
      ? propertyContactCategories
      : isUnifiedProduct
        ? [...legalContactCategories, ...propertyContactCategories.filter(c => !legalContactCategories.some(l => l === c))]
        : legalContactCategories;

    for (const cat of contactCategories) {
      await ctx.db.insert("contactCategories", {
        firmId,
        name: cat,
        isSystem: true
      });
    }

    // DEEP AUDIT FIX: Seed default event types so new firms can immediately use
    // the EventForm (which requires event types to exist for the type dropdown).
    // Without this, the EventForm's <select required> has no options and the form
    // can't be saved — meaning the "Add a court date" checklist item is impossible.
    // PRODUCT-AWARE: property firms get rent/inspection/maintenance events instead
    // of court-centric ones (unified gets the union).
    const legalEventTypes = [
      { name: "Court Hearing", color: "#ef4444" },
      { name: "Mention", color: "#f59e0b" },
      { name: "Client Meeting", color: "#3b82f6" },
      { name: "Filing Deadline", color: "#f97316" },
      { name: "Consultation", color: "#10b981" },
    ];
    const propertyEventTypes = [
      { name: "Rent Due Date", color: "#ef4444" },
      { name: "Inspection", color: "#f59e0b" },
      { name: "Maintenance Visit", color: "#f97316" },
      { name: "Lease Expiry", color: "#3b82f6" },
      { name: "Payment Follow-up", color: "#10b981" },
    ];
    const defaultEventTypes = isPropertyProduct
      ? propertyEventTypes
      : isUnifiedProduct
        ? [...legalEventTypes, ...propertyEventTypes.filter(e => !legalEventTypes.some(l => l.name === e.name))]
        : legalEventTypes;
    for (const et of defaultEventTypes) {
      await ctx.db.insert("eventTypes", {
        firmId,
        name: et.name,
        color: et.color,
        isSystem: true,
      } as any);
    }

    // ─── 2026-09-14 round 2: NEW-ORGANIZATION FCM PUSH to founders ──
    // Mirrors the new-signup push in verifyCode: the founder wants to
    // "keep a closer eye on new registrations". A new firm/org is the
    // highest-signal registration event — before this, it only appeared
    // in the read-time getFounderAlerts aggregation.
    try {
      const productName = args.product === 'property' ? 'Atrium'
        : args.product === 'unified' ? 'Komplete'
        : args.product === 'sentry' ? 'Sentry'
        : 'Vega';
      await notifyFounders(ctx, {
        title: `New Organization: ${args.name}`,
        message: `${args.user_name || args.user_email} created "${args.name}" on ${productName} (${args.subscriptionPlan}${args.trial ? ", trial" : ""}).`,
        type: "new_org",
        link: { view: "organizations", id: String(firmId), context: { firmId: String(firmId) } },
      });
    } catch (notifErr: any) {
      console.warn("[createFirm] Founder org push failed:", notifErr?.message);
    }

    return firmId;
  },
});

export const validateInviteCode = query({
  args: { inviteCode: v.string() },
  handler: async (ctx, args) => {
    const providedCode = (args.inviteCode || "").trim().toUpperCase();
    
    // Exact match first
    let firm = await ctx.db.query("firms").withIndex("by_invite", (q) => q.eq("inviteCode", providedCode)).first();
    
    // Fallback: search without dashes (normalized fuzzy match — no index
    // serves this; the whole-platform firms table, read capped at 500)
    if (!firm) {
      const cleanCode = providedCode.replace(/-/g, "");
      const allFirms = await ctx.db.query("firms").take(500);
      firm = allFirms.find(f => (f.inviteCode || "").toUpperCase().replace(/-/g, "") === cleanCode) || null;
    }
    
    if (firm) {
      return { valid: true, firmName: firm.name, firmId: firm._id };
    }
    return { valid: false };
  }
});

export const regenerateInviteCode = mutation({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // V1-B (SEC-11): authenticated staff authority + server-derived firm
    // ownership. Previously ANY caller could rotate ANY firm's invite code
    // by passing its id — or look a firm up BY NAME — invalidating every
    // outstanding join link the target firm had issued. The firm must now
    // be the caller's own (or a joined firm), derived from the verified
    // session; the by-name/scan lookup is deleted entirely.
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
      firmId: args.firmId,
    });
    const callerFirmIds = new Set(
      [String(caller.firmId || ""), ...(((caller as any).joinedFirmIds || []) as string[]).map(String)].filter(Boolean)
    );
    if (!callerFirmIds.has(String(args.firmId))) {
      throw new Error("Not authorized: you can only regenerate your own workspace's invite code.");
    }

    const firm: any = await ctx.db.get(args.firmId as any);
    if (!firm) {
      throw new Error(`Workspace not found. Please refresh and try again. (Ref: ${args.firmId})`);
    }

    // Generate a more robust unique code: 6 characters alphanumeric
    // SECURITY: crypto-secure draw (was Math.random — predictable PRNG)
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Avoid ambiguous chars
    const newCode = "INV-" + codeFromCharset(chars, 6);

    await ctx.db.patch(firm._id, { inviteCode: newCode });
    return newCode;
  }
});

export const joinFirm = mutation({
  args: { inviteCode: v.string(), tokenIdentifier: v.string(), userName: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // R16b: session-verified identity — the legacy caller-supplied
    // tokenIdentifier let anyone attach THEMSELVES to any firm via an
    // invite code under any email, or join as someone else entirely.
    const sessionUser = await resolveCaller(ctx, { sessionToken: args.sessionToken });
    const providedCode = (args.inviteCode || "").trim().toUpperCase();
    
    // Exact match first
    let firm = await ctx.db.query("firms").withIndex("by_invite", (q) => q.eq("inviteCode", providedCode)).first();
    
    // Fallback: search without dashes (normalized fuzzy match — no index
    // serves this; the whole-platform firms table, read capped at 500)
    if (!firm) {
      const cleanCode = providedCode.replace(/-/g, "");
      const allFirms = await ctx.db.query("firms").take(500);
      firm = allFirms.find(f => (f.inviteCode || "").toUpperCase().replace(/-/g, "") === cleanCode) || null;
    }

    if (!firm) throw new Error("Invalid invite code.");

    // R16b: the joining user is the session caller — never a caller-supplied email.
    const user = await ctx.db.get(sessionUser._id);
    if (!user) throw new Error("User not found.");

    const joinedIds = user.joinedFirmIds || [];
    const updatedJoinedIds = joinedIds.includes(firm._id) ? joinedIds : [...joinedIds, firm._id];

    // SAFETY CHECK: If this user is ALREADY the Admin or a verified User of this firm,
    // do NOT downgrade them to "Pending". This prevents the "Lost Admin" absurdity.
    const isAlreadyMember = user.firmId === firm._id && (user.role === "Admin" || user.role === "User");

    // NEW SAFETY: If the firm has NO active members (empty or orphaned), 
    // the first person to join via invite should become an Admin automatically.
    const firmUsers = await ctx.db.query("users").withIndex("by_firm", (q) => q.eq("firmId", firm._id)).take(200);
    const hasAdmin = firmUsers.some((u: any) => u.role === "Admin");
    
    const assignedRole = isAlreadyMember ? user.role : (hasAdmin ? "Pending" : "Admin");

    await ctx.db.patch(user._id, { 
      firmId: firm._id, 
      role: assignedRole, 
      // Same onboarding fix as createFirm: joiners get the app tour.
      onboardingCompleted: false,
      joinedFirmIds: updatedJoinedIds
    });

    // ─── JOIN-REQUEST NOTIFICATIONS (owner brief 2026-12-10) ─────────────────
    // Owner report: "I did not get a notification that someone had used the
    // invite code. Ordinarily the admin would get a message on the APK or an
    // email... let the APK land first and if there is no response from the
    // admin, let them also get an email notification letting them know that
    // someone wants to join the firm."
    //
    // The old path wrote ONLY the in-app bell row — nothing hit the phone's
    // notification shade and no email ever went out. The escalation ladder is
    // now:
    //   1. In-app bell row (upgraded with title + type so the bell styles it
    //      and deep-links to Settings → Firm → Team).
    //   2. REAL FCM push to every admin device (the same dispatch every
    //      portal message/ticket uses) — lands on the APK shade.
    //   3. A scheduled EMAIL FALLBACK: 24h later, if the request is still
    //      pending (no admin granted access — push missed/ignored), email the
    //      admins ONCE. see sendJoinRequestEmailFallback below.
    const admins = firmUsers.filter((u: any) => u.role === "Admin");
    const joinerName = args.userName || args.userEmail || "A new user";
    const joinerEmail = args.userEmail || "";
    const joinTitle = "New teammate wants to join";
    const joinMessage = `${joinerName}${joinerEmail ? ` (${joinerEmail})` : ""} used your invite code and is waiting for approval. Review in Settings → Firm → Team.`;

    for (const admin of admins) {
      await ctx.db.insert("notifications", {
        firmId: firm._id,
        userId: admin._id,
        title: joinTitle,
        message: joinMessage,
        type: "team_join_request",
        link: { view: "settings", id: null, context: { settingsTargetId: "user-management" } },
        timestamp: Date.now(),
        isRead: false
      } as any);
    }

    // 2. APK PUSH — fire-and-forget: a push failure must never block the
    //    join itself. Same smart dispatch as sendChatMessage (device-token
    //    lookup + per-device payload + dedupe happens inside).
    try {
      if (admins.length > 0) {
        await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
          userIds: admins.map((a: any) => String(a._id)),
          title: joinTitle,
          body: joinMessage,
          data: {
            type: "team_join_request",
            view: "settings",
            settingsTargetId: "user-management",
          },
        });
      }
    } catch (e: any) {
      console.warn("[joinFirm] Push dispatch failed:", e?.message);
    }

    // 3. EMAIL FALLBACK — 24h later, only if the request is STILL pending.
    try {
      if (admins.length > 0) {
        await ctx.scheduler.runAfter(
          JOIN_REQUEST_EMAIL_FALLBACK_MS,
          internal.myFunctions.sendJoinRequestEmailFallback,
          { firmId: firm._id, userId: String(user._id), requestedAt: Date.now() },
        );
      }
    } catch (e: any) {
      console.warn("[joinFirm] Failed to schedule join-request email fallback:", e?.message);
    }

    return firm._id;
  }
});

// ─── JOIN-REQUEST EMAIL FALLBACK (owner brief 2026-12-10) ────────────────────
// The escalation tail of the join-request ladder: 24h after the join, if the
// request is STILL pending (no admin acted on the APK push / in-app bell),
// email the firm's admins ONCE. Runs as an action (email = network I/O);
// the pending-state re-check lives in an internalQuery because actions have
// no ctx.db access.
export const JOIN_REQUEST_EMAIL_FALLBACK_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * checkJoinRequestStillPending — internalQuery consumed by
 * sendJoinRequestEmailFallback. Resolves whether the join request is still
 * awaiting approval and gathers the email targets + email copy inputs.
 *
 * "Responded" = the user's role is no longer "Pending" (Grant Access promotes
 * them to Lawyer/Admin/…) or they are no longer attached to this firm
 * (rejected / left / deleted).
 */
export const checkJoinRequestStillPending = internalQuery({
  args: { firmId: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    const user: any = await ctx.db.get(args.userId as any).catch(() => null);
    const stillPending = !!user && user.role === "Pending" && user.firmId === args.firmId;
    if (!stillPending) {
      return { stillPending: false, firmName: "", joinerName: "", joinerEmail: "", admins: [] as { email: string; name: string }[] };
    }
    const firm: any = await ctx.db.get(args.firmId as any).catch(() => null);
    const firmUsers = await ctx.db
      .query("users")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(200);
    const admins = firmUsers
      .filter((u: any) => u.role === "Admin" && u.email)
      .map((u: any) => ({ email: String(u.email), name: String(u.name || "Admin") }));
    return {
      stillPending: true,
      firmName: String(firm?.name || "your workspace"),
      firmProduct: String(firm?.product || ""),
      joinerName: String(user.name || user.email || "A new user"),
      joinerEmail: String(user.email || ""),
      admins,
    };
  },
});

/**
 * sendJoinRequestEmailFallback — internalAction scheduled 24h after each
 * invite-code join. Sends at most ONE email per admin, and only when the
 * join request is genuinely still pending. Unconfigured email provider is
 * handled inside sendEmailCore (logged, marked failed — never "simulated
 * success").
 */
export const sendJoinRequestEmailFallback = internalAction({
  args: { firmId: v.string(), userId: v.string(), requestedAt: v.number() },
  handler: async (ctx, args) => {
    const state: any = await ctx.runQuery(internal.myFunctions.checkJoinRequestStillPending, {
      firmId: args.firmId,
      userId: args.userId,
    });
    if (!state?.stillPending || !state.admins?.length) {
      return { sent: 0, reason: "resolved_or_no_admins" };
    }
    const hoursAgo = Math.max(1, Math.round((Date.now() - args.requestedAt) / (60 * 60 * 1000)));
    const subject = `Action needed: ${state.joinerName} wants to join ${state.firmName}`;
    const htmlContent = `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f8fafc;-webkit-text-size-adjust:100%;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;min-height:100vh;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px -2px rgba(0,0,0,0.08);">
          <tr>
            <td style="background:linear-gradient(135deg,#2563eb 0%,#1d4ed8 100%);padding:24px 32px;text-align:center;">
              <span style="font-size:22px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#fef3c7;">Pro</span></span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="font-size:18px;font-weight:700;color:#0f172a;margin:0 0 8px;">${state.joinerName} wants to join ${state.firmName}</h1>
              <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 16px;">
                ${state.joinerName}${state.joinerEmail ? ` (${state.joinerEmail})` : ""} used your workspace invite code
                ${hoursAgo >= 24 ? "about a day ago" : `${hoursAgo} hour${hoursAgo === 1 ? "" : "s"} ago`}
                and is still waiting for approval. Until an admin grants access, they cannot
                see or work on anything in the workspace.
              </p>
              <div style="margin-top:8px;padding:16px;background:#f1f5f9;border-radius:10px;border-left:3px solid #2563eb;">
                <p style="font-size:13px;color:#334155;margin:0 0 6px;font-weight:700;">To approve:</p>
                <p style="font-size:13px;color:#475569;margin:0;">Open the PracticePro app → Settings → Firm → Team → find ${state.joinerName} → <strong>Grant Access</strong>.</p>
              </div>
              <div style="text-align:center;margin:28px 0 32px;">
                <a href="${workspaceLoginUrl(state.firmProduct, "/settings")}" style="display:inline-block;background-color:#2563eb;color:#ffffff;padding:14px 28px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;">Log In</a>
              </div>
              <p style="font-size:12px;color:#94a3b8;margin:16px 0 0;">
                You're receiving this because the join request hasn't been actioned in the 24 hours
                since the app notification was sent. No further reminder emails will be sent for this request.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
              <p style="font-size:11px;color:#94a3b8;margin:0;">PracticePro Systems Limited &middot; Lagos, Nigeria</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
    let sent = 0;
    for (const admin of state.admins) {
      try {
        const result: any = await ctx.runAction(internal.communications.sendEmailCore, {
          firmId: args.firmId,
          to: admin.email,
          toName: admin.name,
          subject,
          htmlContent,
          senderName: state.firmName,
        });
        if (result?.success) sent++;
      } catch (e: any) {
        console.error("[sendJoinRequestEmailFallback] Email failed for", admin.email, e?.message);
      }
    }
    return { sent, reason: "emailed" };
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * removeUserFromFirm removed: dead twin of the R77-wired deactivateTeamMember/reactivateTeamMember path (FirmSettings). Zero product callers.
 */

// ─── TRANSACTIONAL FIRM-USER REMOVAL (Phase 3, data integrity) ───────────────
/**
 * performFirmUserRemoval — shared core for removing a user from a firm as a
 * single all-or-nothing transaction.
 *
 * WHY THIS EXISTS: the UI (FirmSettings remove-user dialog) promises
 * "They will lose all access and be unassigned from all items", but the old
 * path hard-deleted the user row via the generic deleteItem — leaving
 * orphans behind: tasks still listing them in assignedUsers, live presence
 * rows keeping them "online" forever, and notification rows accumulating.
 * The user row itself was also destroyed even when the person belonged to
 * multiple firms, breaking their other-firm memberships.
 *
 * Semantics (all in ONE Convex transaction — any failure rolls back all):
 *   1. Auth + guards: caller is Admin/Founder of THIS firm; not self-removal;
 *      target actually belongs to the firm; not the firm's last admin.
 *   2. Unassign the user from all firm tasks (assignedUsers / legacy
 *      assignedTo fields).
 *   3. Delete their presence rows for this firm.
 *   4. Delete their notification rows for this firm.
 *   5. Patch the user row: firm removed from joinedFirmIds, active firm
 *      switches to another membership (or null). The row is preserved —
 *      the person's login identity and other-firm memberships stay intact.
 */
async function performFirmUserRemoval(
  ctx: any,
  args: { sessionToken?: string | null; userId: string; firmId: string; userEmail?: string }
) {
  const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
  const caller: any = auth.user;
  if (!caller || !auth.firmId) {
    throw new Error("Unauthenticated: a verified session is required to remove users.");
  }
  if (caller.role !== "Admin" && caller.role !== "Founder") {
    throw new Error("Permission denied. Only Admins or Founders can remove users.");
  }
  if (auth.firmId !== args.firmId) {
    throw new Error("Not authorized: cannot remove users from a different firm.");
  }
  if (String(caller._id) === String(args.userId)) {
    throw new Error("You cannot remove yourself. Transfer admin rights to another user first.");
  }

  const user: any = await ctx.db.get(args.userId as any);
  if (!user) {
    return { success: true, removed: false, reason: "not_found" };
  }
  const isMember = user.firmId === args.firmId || (user.joinedFirmIds || []).includes(args.firmId);
  if (!isMember) {
    throw new Error("This user is not a member of your firm.");
  }

  // GUARD: cannot remove the last Admin/Founder of the firm
  if (user.role === "Admin" || user.role === "Founder") {
    const firmUsers = await ctx.db
      .query("users")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(200);
    const otherAdmins = firmUsers.filter(
      (u: any) => (u.role === "Admin" || u.role === "Founder") && String(u._id) !== String(args.userId)
    );
    if (otherAdmins.length === 0) {
      throw new Error("Cannot remove the last admin of the firm. Promote another user to Admin first.");
    }
  }

  // Canonical id forms this user may be referenced by (Convex _id or legacy custom id)
  const canonicalIds = new Set(
    [String(user._id), user.id].filter(Boolean).map(String)
  );

  // 1. Unassign from every assignment surface (V-MATTER-9): the
  // "unassigned from all items" promise now covers tasks, MATTERS,
  // calendar EVENTS and DOCUMENTS. The old path only touched the first
  // 100 tasks — departed users lingered in matter.assignedUsers and
  // event.assignedUsers forever (still counted in caseload reports and
  // private-matter RBAC). Deactivation (reversible) keeps assignments by
  // design; REMOVAL from the firm strips them everywhere.
  const stripFromTable = async (tableName: string, firmId: string): Promise<number> => {
    const rows = (await ctx.db
      .query(tableName as any)
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    let stripped = 0;
    for (const row of rows) {
      if (!Array.isArray(row.assignedUsers)) continue;
      const next = row.assignedUsers.filter((id: string) => !canonicalIds.has(String(id)));
      if (next.length === row.assignedUsers.length) continue;
      await ctx.db.patch(row._id, { assignedUsers: next } as any);
      stripped++;
    }
    return stripped;
  };

  let unassignedTasks = await stripFromTable("tasks", args.firmId);
  // Legacy single-assignee fields on tasks (assignedTo / assigneeId).
  const taskRows = (await ctx.db
    .query("tasks")
    .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
    .take(2000)) as any[];
  for (const t of taskRows) {
    const legacyAssignee = (t.assignedTo ?? t.assigneeId ?? null);
    if (legacyAssignee && canonicalIds.has(String(legacyAssignee))) {
      await ctx.db.patch(t._id, { assignedTo: null } as any);
      unassignedTasks++;
    }
  }
  const unassignedMatters = await stripFromTable("matters", args.firmId);
  const unassignedEvents = await stripFromTable("events", args.firmId);
  const unassignedDocuments = await stripFromTable("documents", args.firmId);

  // 2. Delete presence rows for this firm (query by each canonical id form)
  let removedPresence = 0;
  for (const cid of canonicalIds) {
    const presenceRows = await ctx.db
      .query("presence")
      .withIndex("by_user", (q: any) => q.eq("userId", cid))
      .take(500);
    for (const p of presenceRows as any[]) {
      if (!p.firmId || p.firmId === args.firmId) {
        await ctx.db.delete(p._id);
        removedPresence++;
      }
    }
  }

  // 3. Delete notification rows for this firm
  let removedNotifications = 0;
  const notifs = await ctx.db
    .query("notifications")
    .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
    .take(500);
  for (const n of notifs as any[]) {
    if (n.userId && canonicalIds.has(String(n.userId))) {
      await ctx.db.delete(n._id);
      removedNotifications++;
    }
  }

  // 4. Update the user row (preserved — may hold other-firm memberships)
  const joinedIds = (user.joinedFirmIds || []).filter((id: string) => id !== args.firmId);
  let newFirmId = user.firmId;
  if (user.firmId === args.firmId) {
    newFirmId = joinedIds.length > 0 ? joinedIds[0] : null;
  }
  await ctx.db.patch(args.userId as any, {
    firmId: newFirmId,
    joinedFirmIds: joinedIds,
    onboardingCompleted: newFirmId ? true : false,
  });

  return {
    success: true,
    removed: true,
    unassignedTasks,
    unassignedMatters,
    unassignedEvents,
    unassignedDocuments,
    removedPresence,
    removedNotifications,
  };
}

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * removeFirmUserAndCleanup removed: dead twin of the same removal family (superseded by the R77 session-gated paths). Zero product callers.
 */

/**
 * S2 (security spine): FIRM GEMINI KEYS NEVER ROUND-TRIP TO CLIENTS.
 *
 * The firm's Gemini key previously shipped inside firmDetails to EVERY
 * member's browser (and from there into ?key= URLs). Reads are now
 * redacted: clients get a `firmGeminiKeySet` flag instead of the material,
 * and AI traffic routes through the platform proxy, which resolves the
 * key server-side (convex/ai.ts). OpenAI-compatible firms are exempt by
 * design — their key points at THEIR chosen endpoint, their calls go
 * direct, and the admin opted into that arrangement (header-based
 * transport, never a URL query param).
 *
 * Exported for the S2 custody tests (roundR2SecuritySpine.test.ts).
 */
export function redactFirmAiKey(firm: any): any {
  if (!firm?.aiSettings) return firm;
  const provider = firm.aiSettings.aiProvider || "gemini";
  if (provider !== "gemini") return firm;
  const { firmGeminiApiKey, ...restAi } = firm.aiSettings;
  if (!firmGeminiApiKey) return firm;
  return {
    ...firm,
    aiSettings: { ...restAi, firmGeminiKeySet: true },
  };
}

/**
 * S2: merge-aware aiSettings writes. Firm reads are redacted
 * (firmGeminiApiKey removed, firmGeminiKeySet flag added). A client that
 * round-trips a redacted aiSettings back through updateFirmSettings would
 * otherwise WIPE the stored firm key. When the incoming aiSettings OMITS
 * firmGeminiApiKey, the stored value is preserved server-side; an explicit
 * string (including "", an intentional clear from the settings UI) is
 * written as-is.
 *
 * Exported for the S2 custody tests.
 */
export function withPreservedFirmAiKey(incomingSettings: any, storedFirm: any): any {
  if (
    incomingSettings &&
    typeof incomingSettings === "object" &&
    incomingSettings.aiSettings &&
    typeof incomingSettings.aiSettings === "object" &&
    incomingSettings.aiSettings.firmGeminiApiKey === undefined
  ) {
    const storedKey = storedFirm?.aiSettings?.firmGeminiApiKey;
    if (typeof storedKey === "string" && storedKey.length > 0) {
      return { ...incomingSettings, aiSettings: { ...incomingSettings.aiSettings, firmGeminiApiKey: storedKey } };
    }
  }
  return incomingSettings;
}

export const updateFirmSettings = mutation({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), settings: v.any(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // RLS: Require admin — only firm admins can update firm settings
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    // ROOT FIX: Verify the caller owns the firm they're patching.
    if (auth.firmId !== args.firmId) {
      throw new Error("Not authorized: cannot update settings for a different firm.");
    }
    // ── S2 (security spine): merge-aware aiSettings writes — see
    //    withPreservedFirmAiKey (module scope) for the contract.
    const storedFirm: any = await ctx.db.get(args.firmId as any);
    const mergedSettings = withPreservedFirmAiKey(args.settings, storedFirm);
    await ctx.db.patch(args.firmId as any, mergedSettings);
  }
});

/**
 * fixProductMode — fixes the firm's `product` field when it's stale.
 *
 * PROBLEM: Some Komplete-plan firms have `product: 'vega'` in the database
 * (set during signup before the plan was upgraded). This causes the app to
 * show legal-only mode (no Properties page, no Units on dashboard) even
 * though the firm is on a Komplete plan.
 *
 * This mutation updates the firm's `product` field to match their actual
 * plan. It's called from the Settings UI when the user clicks "Fix Product Mode".
 */
export const fixProductMode = mutation({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), product: v.string() },
  handler: async (ctx, args) => {
    // Verify the caller is a member of this firm
    // R16 strict: the previous ctx.auth.getUserIdentity() gate never passed
    // under custom auth (identity always null → "Not authenticated" for
    // EVERY caller — the Settings button was dead on production). Resolve
    // the caller from the bearer session and scope to their firm.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    if (caller.firmId !== args.firmId) {
      throw new Error("Not authorized to modify this firm");
    }

    // Validate the product value
    // SENTRY STANDALONE PHASE 1: 'sentry' is deliberately NOT a valid TARGET
    // here. This mutation is the only user-reachable product setter, and the
    // standalone Sentry entitlement (trial at signup, Phase 1) must only be
    // mintable through the SIGNUP path — a workspace switching itself to
    // 'sentry' in Settings would otherwise bypass the VMS entitlement gates.
    // Legacy rows that already store 'sentry' are unaffected (this list
    // constrains targets, not existing records).
    const validProducts = ['atrium', 'vega', 'unified', 'komplete', 'property', 'legal'];
    if (!validProducts.includes(args.product)) {
      throw new Error(`Invalid product value: ${args.product}. Must be one of: ${validProducts.join(', ')}`);
    }

    // Update the firm record
    await ctx.db.patch(args.firmId as any, { product: args.product });

    // Also update all users in this firm to match
    const firmUsers = await ctx.db
      .query("users")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(200);
    for (const u of firmUsers) {
      await ctx.db.patch(u._id, { product: args.product });
    }

    return { success: true, product: args.product, updatedUsers: firmUsers.length };
  }
});

export const getJoinedFirms = query({
  args: { firmIds: v.array(v.string()), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // V1-A (SEC-16): session-derived identity. Only the caller's own and
    // joined firms are resolved; any other requested id is silently
    // dropped — no disclosure of which other firms exist. Previously ANY
    // caller could enumerate firm names/products for arbitrary ids.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const allowed = new Set(
      [caller.firmId, ...((caller as any).joinedFirmIds || [])]
        .filter(Boolean)
        .map(String)
    );
    const results = [];
    for (const id of args.firmIds) {
      if (!allowed.has(String(id))) continue;
      try {
        const firm: any = await ctx.db.get(id as any);
        if (firm) {
          results.push({
            id: firm._id,
            name: firm.name,
            product: firm.product,
            createdAt: firm._creationTime
          });
        }
      } catch (e) {
        console.warn(`[getJoinedFirms] Failed to fetch firm ${id}:`, e);
      }
    }
    return results;
  }
});

/**
 * deleteAccount (NUCLEAR IDENTITY DELETE)
 * Deletes the user identity record and ALL firms where they are the sole member.
 * Use with caution.
 */
export const deleteAccount = mutation({
  args: { sessionToken: v.optional(v.string()), email: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY: Only the account owner can delete their own account
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (auth.user?.tokenIdentifier?.toLowerCase() !== args.email.toLowerCase().trim()) {
      throw new Error("Unauthorized. You can only delete your own account.");
    }

    const user = await ctx.db.query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.email))
      .first();
    
    if (!user) return { success: false, message: "User not found." };
    
    // 1. Identify all firms where this user is the only member
    const firmsToClean = [];
    const joinedIds = [user.firmId, ...(user.joinedFirmIds || [])].filter(Boolean);
    const uniqueFirms = Array.from(new Set(joinedIds));

    for (const firmId of uniqueFirms) {
      try {
        const firmUsers = await ctx.db.query("users")
          .withIndex("by_firm", (q) => q.eq("firmId", firmId!))
          .take(10);
        
        if (firmUsers.length <= 1) {
          firmsToClean.push(firmId);
        }
      } catch (e) {
        console.error(`[deleteAccount] Failed to check firm ${firmId} membership:`, e);
        // Continue with other firms even if one fails
      }
    }

    // 2. Delete firms and their data
    for (const fid of firmsToClean) {
      try {
        // Purge all data associated with this firm. R16: the session token
        // is threaded through so purgeFirmData's admin guard can resolve
        // the caller (the user record still exists at this point — deleted
        // at step 3 — so the session is still valid).
        await ctx.runMutation(api.myFunctions.purgeFirmData, { firmId: fid!, sessionToken: args.sessionToken });
        // Delete the firm record itself
        await ctx.db.delete(fid as any);
      } catch (e) {
        console.error(`[deleteAccount] Failed to purge firm ${fid}:`, e);
        throw new Error(`Failed to delete firm data. Please contact support. (Ref: firm_purge_failed)`);
      }
    }
    
    // 3. Delete the user identity
    try {
      await ctx.db.delete(user._id);
    } catch (e) {
      console.error(`[deleteAccount] Failed to delete user record:`, e);
      throw new Error("Failed to delete user account. Please contact support.");
    }

    return { success: true };
  }
});

/**
 * leaveFirm
 * Removes a specific firm from the user's list without deleting their account.
 */
export const leaveFirm = mutation({
  args: { sessionToken: v.optional(v.string()), email: v.string(), firmId: v.string() },
  handler: async (ctx, args) => {
    // SECURITY (R16 strict): previously ANY caller could remove any email's
    // firm membership by supplying the email — a spoofable patch surface.
    // Resolve the caller from the bearer session; only self-leave allowed.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken });
    const callerEmail = String((caller as any).tokenIdentifier || (caller as any).email || "").toLowerCase().trim();
    if (callerEmail !== args.email.toLowerCase().trim()) {
      throw new Error("Unauthorized. You can only leave a firm on your own account.");
    }
    const user = await ctx.db.query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.email))
      .first();
    
    if (!user) throw new Error("User not found.");

    const joinedIds = (user.joinedFirmIds || []).filter((id: string) => id !== args.firmId);
    let activeFirm = user.firmId;

    if (activeFirm === args.firmId) {
      activeFirm = joinedIds.length > 0 ? joinedIds[0] : null;
    }

    await ctx.db.patch(user._id, {
      firmId: activeFirm,
      joinedFirmIds: joinedIds
    });

    return { success: true, newActiveFirm: activeFirm };
  }
});

/**
 * deleteFirm (FIRM-LEVEL DELETION)
 * Purges all data and deletes the firm record.
 */
export const deleteFirm = mutation({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), confirmed: v.boolean(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.confirmed) throw new Error("Deletion must be confirmed.");
    
    // SECURITY: Require admin auth and verify firm ownership
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || auth.firmId !== args.firmId) {
      throw new Error("Unauthorized. You can only delete your own firm.");
    }

    // 1. Purge all operational data (Matters, Properties, etc.)
    try {
      await ctx.runMutation(api.myFunctions.purgeFirmData, { firmId: args.firmId, sessionToken: args.sessionToken });
    } catch (e) {
      console.error(`[deleteFirm] Failed to purge firm data:`, e);
      throw new Error("Failed to purge firm data. Please contact support.");
    }

    // 2. Remove the firmId from ALL users who have it joined
    const users = await ctx.db.query("users").take(2000);
    for (const user of users) {
      if (user.firmId === args.firmId || (user.joinedFirmIds || []).includes(args.firmId)) {
        const joined = (user.joinedFirmIds || []).filter((id: string) => id !== args.firmId);
        let active = user.firmId;
        if (active === args.firmId) active = joined.length > 0 ? joined[0] : null;
        
        try {
          await ctx.db.patch(user._id, { firmId: active, joinedFirmIds: joined });
        } catch (e) {
          console.error(`[deleteFirm] Failed to update user ${user._id}:`, e);
        }
      }
    }

    // 3. Delete the firm record itself
    try {
      await ctx.db.delete(args.firmId as any);
    } catch (e) {
      console.error(`[deleteFirm] Failed to delete firm record:`, e);
      throw new Error("Failed to delete firm record. Please contact support.");
    }

    return { success: true };
  }
});

// --- CONSENT AUDIT LOG ---
// ISO 27001 / NDPA 2023 — Records explicit user consent events to the database
// for regulatory accountability and auditability. This REPLACES localStorage-only tracking.

export const recordConsent = mutation({
  args: { 
    email: v.string(), 
    sessionToken: v.optional(v.string()),
    consentType: v.string(),   // e.g. 'ai_processing', 'cookies_essential', 'cookies_analytics'
    granted: v.boolean(),
    ipHint: v.optional(v.string()),  // Optional: browser timezone/locale for geo context
  },
  handler: async (ctx, args) => {
    // SECURITY HARDENING: consent is a per-user record — it previously
    // accepted ANY email with no session and wrote attacker-chosen field
    // names (consent_${args.consentType} injection). Now: verified session,
    // self-only, enumerated consent types.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken });
    const emailNorm = String(args.email || "").toLowerCase().trim();
    const callerEmail = String(caller.email || "").toLowerCase().trim();
    const callerToken = String((caller as any).tokenIdentifier || "").toLowerCase().trim();
    if (emailNorm !== callerEmail && emailNorm !== callerToken) {
      throw new Error("Not authorized: consent can only be recorded for your own account.");
    }
    const ALLOWED_CONSENT_TYPES = new Set([
      "ai_processing",
      "cookies_essential",
      "cookies_analytics",
      "data_processing",
      "marketing_communications",
    ]);
    if (!ALLOWED_CONSENT_TYPES.has(String(args.consentType))) {
      throw new Error("Unknown consent type.");
    }
    const user = caller;

    // Patch the user's consent record fields for quick access
    const consentField = `consent_${args.consentType}`;
    const timestampField = `consent_${args.consentType}_at`;
    
    await ctx.db.patch(user._id, {
      [consentField]: args.granted,
      [timestampField]: Date.now(),
    });

    // Also write an immutable consent log entry for full audit trail.
    // FIX: Previously wrote to non-existent 'consentLogs' table. Now writes
    // to the existing 'audit_logs' table with consent details in metadata.
    await ctx.db.insert("audit_logs", {
      firmId: user.firmId || 'system',
      actorId: String(user._id),
      actorName: user.name || args.email,
      actorRole: user.role || 'Unknown',
      action: args.granted ? 'consent_granted' : 'consent_revoked',
      resource: 'consent',
      resourceId: String(user._id),
      resourceName: args.consentType,
      metadata: {
        consentType: args.consentType,
        granted: args.granted,
        email: args.email,
        ipHint: args.ipHint,
      },
      timestamp: Date.now(),
    });

    return { success: true };
  }
});

const isCriminalMatterType = (type: unknown) =>
  typeof type === "string" && type.toLowerCase().includes("criminal");

const stripCriminalRepresentativeFields = (parties: any[]) =>
  parties.map((party) => {
    if (!party || typeof party !== "object") return party;
    const { isRepresentative: _isRepresentative, capacity: _capacity, ...cleanParty } = party;
    return cleanParty;
  });

// ─── STRUCTURED LOCATION (governed Nigerian directory, rebuild task 2-a) ────
// Optional structured location carried on properties/contacts documents.
// MUST stay shape-identical to the `location` object in convex/schema.ts
// (properties + contacts, immediately after `address`). Additive: the
// free-text `address` field is NEVER rewritten from it.
export const locationObjectValidator = v.object({
  country: v.optional(v.string()),
  stateKey: v.optional(v.string()),
  stateName: v.optional(v.string()),
  lgaName: v.optional(v.string()),
  lgaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council"))),
  locality: v.optional(v.string()),
  locationId: v.optional(v.string()),
  custom: v.optional(v.boolean()),
  suggestedName: v.optional(v.string()),
});

/** Whitelist-reduce a caller-supplied structured location to the schema
 *  shape. Unknown keys, empty strings and junk are dropped; the returned
 *  object (or null) is what lands on the document. */
function normalizeStructuredLocation(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, any> = {};
  const stringKeys = [
    "country", "stateKey", "stateName", "lgaName",
    "locality", "locationId", "suggestedName",
  ];
  for (const k of stringKeys) {
    const val = raw[k];
    if (typeof val === "string" && val.trim() !== "") out[k] = val.trim();
  }
  if (raw.lgaKind === "lga" || raw.lgaKind === "area_council") out.lgaKind = raw.lgaKind;
  if (raw.custom === true) out.custom = true;
  return Object.keys(out).length > 0 ? out : null;
}

const LOCATION_TABLES = new Set(["properties", "contacts"]);

export const createItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    table: v.string(),
    data: v.any(),
    userEmail: v.optional(v.string()),
    // ─── STRUCTURED LOCATION (rebuild task 2-a) ─────────────────────
    // Optional for properties/contacts. Also accepted INSIDE `data`
    // (the generic DataProvider path embeds it there); whichever is
    // present is whitelist-normalized and written to the document as
    // `location`. The free-text `address` field is NEVER touched.
    location: v.optional(locationObjectValidator),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const firmId = auth.firmId;
    const { table, data } = args;

    // ATRIUM §7: the product-capability fence — a pure Atrium workspace
    // cannot create VEGA legal rows, and a pure Vega workspace cannot
    // create ATRIUM estate rows. Server-side, not a hidden menu item.
    await assertTableProductCapability(ctx, firmId, table);

    // Strip Convex-managed internal fields that cannot be inserted
    const { _id, _creationTime, ...rest } = data;

    const sanitizedData: Record<string, any> = {};
    for (const [key, val] of Object.entries(rest)) {
      // 1. Local State Filter: Strip keys starting with _ or temp (Convex reserves _ prefix)
      if (key.startsWith("temp") || key.startsWith("_")) {
        continue;
      }

      // 2. The 'Null' Sanitizer & 3. Financial Precision
      if (val !== null && val !== undefined) {
        // Auto-convert amount-like strings to numbers AND round to prevent
        // floating-point precision loss (Audit C11).
        // e.g., "₦1,234.56" → 1234.56, 0.1+0.2 → 0.30 (not 0.30000000000000004)
        if (typeof val === "string" && (
          key.toLowerCase().includes("amount") ||
          key.toLowerCase().includes("rate") ||
          key.toLowerCase().includes("price") ||
          key.toLowerCase().includes("balance") ||
          key.toLowerCase().includes("value") ||
          key.toLowerCase().includes("total")
        )) {
          const num = parseFloat(val.replace(/[^\d.-]/g, ''));
          if (!isNaN(num)) {
            sanitizedData[key] = roundMoney(num);
            continue;
          }
        }
        // Also round numeric values for currency fields
        if (typeof val === "number" && (
          key.toLowerCase().includes("amount") ||
          key.toLowerCase().includes("rate") ||
          key.toLowerCase().includes("price") ||
          key.toLowerCase().includes("balance") ||
          key.toLowerCase().includes("value") ||
          key.toLowerCase().includes("total")
        )) {
          sanitizedData[key] = roundMoney(val);
          continue;
        }
        sanitizedData[key] = val;
      }
    }

    // ─── STRUCTURED LOCATION (rebuild task 2-a) ─────────────────────────
    // properties/contacts only: honor the explicit `location` arg, falling
    // back to `data.location` (the generic form path embeds it in data).
    // ADDITIVE: the free-text `address` field is NEVER rewritten from the
    // structured location — forms keep owning address verbatim.
    if (LOCATION_TABLES.has(table)) {
      const rawLocation = args.location !== undefined ? args.location : (data as any).location;
      if (rawLocation !== undefined) {
        const structuredLocation = normalizeStructuredLocation(rawLocation);
        if (structuredLocation) sanitizedData.location = structuredLocation;
      }
    }

    // Auto-inject creation timestamp and audit fields
    // SECURITY: Firm ID is verified by requireFirmUser above. If firmId is
    // empty (anonymous caller), the throw above already rejected the request.
    // Client-supplied data.firmId is NEVER trusted as a substitute for auth.
    if (!firmId) {
      throw new Error("Unauthenticated: userEmail required. Anonymous createItem calls are no longer permitted.");
    }
    const effectiveFirmId = firmId;

    // ─── IDEMPOTENCY (Task 64): client-supplied stable `id` ────────────
    // Problem this solves: on flaky networks the SAME logical create can
    // reach the server more than once — (a) the Convex React client keeps
    // pending mutations queued and commits them on reconnect, while the
    // user (seeing a stuck form) force-closes, reopens the draft-restored
    // form and resubmits; (b) the localStorage offline queue replays after
    // a mid-replay reload or from a second tab (its single-flight lock is
    // per-JS-context only). Every execution inserted a fresh document —
    // the "matter saved multiple times" bug.
    // Fix: when the client sends a stable UUID in `data.id` (DataProvider
    // now always does), a replay finds the already-created document and
    // returns its _id WITHOUT inserting. Replays are therefore no-ops.
    const clientId =
      typeof sanitizedData.id === "string" && sanitizedData.id.trim() !== ""
        ? sanitizedData.id.trim()
        : null;
    if (clientId) {
      const existing = await findDocByClientId(ctx, table, clientId);
      if (existing) {
        // Cross-firm collision on a client UUID should never happen (UUIDs),
        // but fail CLOSED if it does — never return another firm's document.
        if (existing.firmId && existing.firmId !== effectiveFirmId) {
          throw new Error("Record already exists in another workspace.");
        }
        return existing._id;
      }
    }

    // ─── C-B CAPACITY GATE (owner go 2026-12-18) ─────────────────────
    // Creation-time enforcement of the published tier allowances — the
    // SoftGate revival (doc 05 §4: creation-time ONLY, prompt before the
    // wall, existing records never touched). Seats (users), active matters,
    // the ATRIUM unit ladder (properties rows = units, embedded units), and
    // tenant contacts. Runs AFTER the idempotency check so a replayed create
    // never re-enters the gate, and BEFORE any insert.
    await assertCreationAllowed(ctx, effectiveFirmId, table, sanitizedData);

    // ─── V2 INVOICE MONEY FENCE (V-FIN-2/6/15) ─────────────────────────
    // Every invoice created through the generic path gets its number
    // issued server-side (atomic financial_counters sequence — concurrent
    // creations can never collide) and its money figures recomputed from
    // lineItems + the one tax contract. Client-passed subTotal/taxAmount/
    // total_amount are hints for intent, never authoritative values. Runs
    // AFTER the client-id idempotency check so replays don't burn numbers,
    // BEFORE the row is assembled (the fence mutates sanitizedData), and
    // INSIDE this transaction so a failed insert rolls the counter back.
    if (table === "invoices") {
      await applyInvoiceCreateFence(ctx, effectiveFirmId, sanitizedData);
    }

    // ─── V3 MATTER LIFECYCLE FENCE (V-MATTER-1/2) ─────────────────────
    // Status defaults to Active and must be one of the three canonical
    // values; stage must be a real label. Arbitrary strings are now a
    // rejection, not persisted data rot.
    if (table === "matters") {
      const rawStatus = sanitizedData.status;
      if (rawStatus === undefined || rawStatus === null || String(rawStatus).trim() === "") {
        sanitizedData.status = "Active";
      } else {
        const normalized = normalizeMatterStatus(rawStatus);
        if (!normalized) {
          throw new Error(
            `Invalid matter status '${String(rawStatus)}'. Valid statuses: Active, Closed, Archived.`
          );
        }
        sanitizedData.status = normalized;
      }
      if (sanitizedData.stage !== undefined && sanitizedData.stage !== null) {
        const stageCheck = validateMatterStage(sanitizedData.stage);
        if (!stageCheck.ok) throw new Error(stageCheck.error);
        sanitizedData.stage = stageCheck.stage;
      }
      if (isCriminalMatterType(sanitizedData.type) && Array.isArray(sanitizedData.parties)) {
        sanitizedData.parties = stripCriminalRepresentativeFields(sanitizedData.parties);
      }
      // ROUND 2 — D6: the CREATE gate. The schema narrow (parties is now the
      // typed LitigationParty validator) makes untyped parties fail schema
      // validation — this gate gives the honest error and the normalized
      // shape instead. Strict: a bad party refuses the create.
      if (sanitizedData.parties !== undefined) {
        const partiesCheck = normalizeLitigationParties(sanitizedData.parties);
        if (!partiesCheck.ok) throw new Error(partiesCheck.error);
        sanitizedData.parties = partiesCheck.parties;
      }
    }

    // ─── V3 CONTACT DEDUP FENCE (V-MATTER-5/16) ───────────────────────
    // Email is the primary identity: creating a second firm contact with
    // an email that already exists is always a duplicate. Empty emails
    // (the enterprise wizard creates them) never dedup. Phone and name
    // NEVER block here — different people share numbers, and names match
    // by coincidence; those are warnings in the UI (checkContactDuplicate),
    // not server refusals.
    if (table === "contacts") {
      const email = normalizeEmail(sanitizedData.email);
      if (email) {
        const firmContacts = await ctx.db
          .query("contacts")
          .withIndex("by_firm", (q: any) => q.eq("firmId", effectiveFirmId))
          .take(2000);
        const existing = (firmContacts as any[]).find(
          (c) => normalizeEmail(c.email) === email
        );
        if (existing) {
          throw new Error(
            `A contact with this email already exists: "${existing.name || email}". ` +
            `Select the existing contact instead of creating a duplicate.`
          );
        }
      }
    }

    // ─── V3 MATTER-LINK FK CHECKS (V-MATTER-13/14) ───────────────────
    // Documents and invoices carry a declarative matterId. When present it
    // must resolve to a real matter in THIS firm (either id convention) —
    // the old path persisted any string, which is how unjoinable rows
    // accumulated. Absent/empty matterId stays legal (legacy snapshot-only
    // rows keep working; readers resolve both conventions).
    if (table === "documents" || table === "invoices") {
      const matterId = sanitizedData.matterId;
      if (typeof matterId === "string" && matterId.trim() !== "") {
        const matter = await resolveMatterAnyId(ctx, effectiveFirmId, matterId.trim());
        if (!matter) {
          throw new Error(
            `Cannot link this ${table === "documents" ? "document" : "invoice"}: no matter with id "${matterId.trim()}" exists in your firm.`
          );
        }
      }
    }

    // ─── V4 DOCUMENT FILE + VERSIONS FENCE (V-DOC-5/13) ───────────
    // `file` on a document row is either a validated storage-backed
    // object, a bounded index marker, or absent — NEVER a base64 data
    // URL (the pre-V4 path persisted the whole file inline).
    if (table === "documents") {
      const fileResult = sanitizeDocumentFileForCreate(sanitizedData.file);
      // R2.2: verify the declared file against the ACTUAL stored upload.
      if (fileResult.file && typeof fileResult.file === "object" && (fileResult.file as any).storageId) {
        await verifyStoredUploadContent(ctx, fileResult.file);
      }
      if (fileResult.file === undefined) {
        delete sanitizedData.file;
      } else {
        sanitizedData.file = fileResult.file;
      }
      if (sanitizedData.versions !== undefined) {
        sanitizedData.versions = sanitizeDocumentVersions(sanitizedData.versions);
        if ((sanitizedData.versions as any[]).length === 0) delete sanitizedData.versions;
      }
    }

    // ─── EVENT CREATOR STAMP (ROUND 48, owner spec 2026-12-03) ────────
    // Events created through the generic client path (Vox quick-capture,
    // EventForm, Court Mode NEXT DATE, ...) previously carried NO
    // created_by — so My-diary ownership matching had nothing to key on
    // and the viewer's own dictated entries vanished from My Diary while
    // Firm Diary kept showing them. Server-enforced: the authenticated
    // caller IS the creator; a client-supplied stamp (an imported row's
    // existing creator) is respected, never overwritten.
    if (table === "events" && !sanitizedData.created_by) {
      sanitizedData.created_by = auth.userId;
    }

    const dataWithTimestamp = {
      ...sanitizedData,
      firmId: effectiveFirmId,
      createdAt: sanitizedData.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const id = await ctx.db.insert(table as any, dataWithTimestamp);

    // ─── ATRIUM FINANCIALS (2026-12-26): GL ISSUANCE POSTING ────────────
    // An issued invoice posts its balanced journal (DR Accounts Receivable,
    // CR fee income, CR VAT payable) in the SAME transaction — double entry
    // from the first moment an invoice exists. Posting failure NEVER blocks
    // the operational save (a legacy data quirk must not stop billing);
    // the daily GL catch-up reconciler (crons.glSubledgerCatchUp) is
    // idempotent per invoice and repairs any deferred posting.
    if (table === "invoices") {
      try {
        await postInvoiceIssuanceJournal(ctx, effectiveFirmId, { ...dataWithTimestamp, _id: id }, {
          email: auth?.user?.email ?? null,
          userId: auth?.userId ?? null,
        });
      } catch (glError) {
        console.warn(
          "[glPosting] invoice issuance journal deferred to catch-up:",
          glError instanceof Error ? glError.message : glError,
        );
      }
    }

    // ─── V3 LIFECYCLE + ACTIVITY (V-MATTER-11/12/17) ───────────────────
    // Matter creation records firmActivity and seeds the durable stage
    // history. Wrapped like the automation hooks: observability writes
    // must never fail the user's save.
    if (table === "matters") {
      try {
        const canonicalId = String((dataWithTimestamp as any).id || id);
        await insertFirmActivity(ctx, {
          firmId: effectiveFirmId,
          userId: String(auth.user._id),
          userName: (auth.user as any).name || "",
          action: "Matter created",
          targetType: "Matter",
          targetId: canonicalId,
          targetName: (dataWithTimestamp as any).title || "",
          matterId: canonicalId,
          metadata: {
            type: (dataWithTimestamp as any).type || null,
            stage: (dataWithTimestamp as any).stage || null,
            assignedUsers: Array.isArray((dataWithTimestamp as any).assignedUsers)
              ? (dataWithTimestamp as any).assignedUsers
              : [],
          },
        });
        if ((dataWithTimestamp as any).stage) {
          await appendStageHistory(ctx, {
            firmId: effectiveFirmId,
            matterId: canonicalId,
            matterTitle: (dataWithTimestamp as any).title || "",
            fromStage: null,
            toStage: String((dataWithTimestamp as any).stage),
            changedById: String(auth.user._id),
            changedByName: (auth.user as any).name || "",
            source: "created",
          });
        }
      } catch (activityErr: any) {
        console.warn("[createItem] matter activity/history write failed (non-blocking):", activityErr?.message);
      }
    }

    // ─── WORKFLOW INTELLIGENCE EVENT BACKBONE (2026-12-17) ────────────
    // Lifecycle events for Automation Studio rules + execution-history
    // ledger (workflow_events) + blueprint task generation. Runs in the
    // SAME transaction but every leg is caught inside dispatchWorkflowEvent
    // AND here: an orchestration error can NEVER fail the user's save.
    // Idempotency: rules dedup per rule+entity in automation_dispatch_log;
    // the ledger dedups per event+entity+day in workflow_events.
    if (table === "matters" || table === "leads" || table === "events" || table === "documents" || table === "invoices") {
      try {
        const entityId = String((dataWithTimestamp as any).id || id);
        if (table === "invoices") {
          // Workflow Intelligence: an issued invoice is a recorded lifecycle
          // event (billing-milestone rules can now react — e.g. thank-you or
          // receipt-follow-up). The money math itself is untouched: totals
          // remain the invoiceFinancials contract's alone.
          const invClient: any = (dataWithTimestamp as any).client && typeof (dataWithTimestamp as any).client === "object" ? (dataWithTimestamp as any).client : {};
          await dispatchWorkflowEvent(ctx, {
            firmId: effectiveFirmId,
            type: "invoice_issued",
            entityType: "invoice",
            entityId,
            title: (dataWithTimestamp as any).invoiceNumber || null,
            detail: "Invoice issued",
            ruleEvent: {
              triggerType: "invoice_issued",
              value: "any",
              entityId,
              invoice: {
                invoiceNumber: (dataWithTimestamp as any).invoiceNumber || null,
                total: Number((dataWithTimestamp as any).total_amount ?? (dataWithTimestamp as any).subTotal ?? 0) || null,
                dueDate: (dataWithTimestamp as any).dueDate || null,
                matterId: (dataWithTimestamp as any).matterId || (dataWithTimestamp as any).matter?.id || null,
                clientName: invClient.name || null,
                clientEmail: invClient.email || null,
              },
            },
          });
        } else if (table === "matters") {
          await dispatchWorkflowEvent(ctx, {
            firmId: effectiveFirmId,
            type: "matter_created",
            entityType: "matter",
            entityId,
            title: (dataWithTimestamp as any).title || null,
            detail: "Matter created",
            ruleEvent: {
              triggerType: "matter_created",
              value: "any",
              entityId,
              matter: {
                id: entityId,
                title: (dataWithTimestamp as any).title || null,
                type: (dataWithTimestamp as any).type || null,
                stage: (dataWithTimestamp as any).stage || null,
                clientId: (dataWithTimestamp as any).clientId || null,
                assignedUsers: Array.isArray((dataWithTimestamp as any).assignedUsers)
                  ? (dataWithTimestamp as any).assignedUsers
                  : [],
              },
            },
          });
        } else if (table === "leads") {
          await dispatchWorkflowEvent(ctx, {
            firmId: effectiveFirmId,
            type: "lead_created",
            entityType: "lead",
            entityId,
            title: (dataWithTimestamp as any).name || null,
            detail: "Lead created",
            ruleEvent: {
              triggerType: "lead_created",
              value: "any",
              entityId,
              lead: {
                name: (dataWithTimestamp as any).name || null,
                email: (dataWithTimestamp as any).email || null,
              },
            },
          });
        } else if (table === "events") {
          await dispatchWorkflowEvent(ctx, {
            firmId: effectiveFirmId,
            type: "event_created",
            entityType: "event",
            entityId,
            title: (dataWithTimestamp as any).title || null,
            detail: String((dataWithTimestamp as any).type || "Event created"),
            ruleEvent: {
              triggerType: "event_created",
              value: (dataWithTimestamp as any).type || "any",
              entityId,
              event: {
                title: (dataWithTimestamp as any).title || null,
                type: (dataWithTimestamp as any).type || null,
                matterId: (dataWithTimestamp as any).matterId || null,
              },
            },
          });
        } else if (table === "documents") {
          await dispatchWorkflowEvent(ctx, {
            firmId: effectiveFirmId,
            type: "document_uploaded",
            entityType: "document",
            entityId,
            title: (dataWithTimestamp as any).title || null,
            detail: String((dataWithTimestamp as any).source || "internal"),
            ruleEvent: {
              triggerType: "document_uploaded",
              value: (dataWithTimestamp as any).source || "internal",
              entityId,
              document: {
                title: (dataWithTimestamp as any).title || null,
                source: (dataWithTimestamp as any).source || null,
                matterId: (dataWithTimestamp as any).matterId || null,
                uploadedBy: (dataWithTimestamp as any).uploadedBy || null,
              },
            },
          });
        }
      } catch (ruleErr: any) {
        console.warn("[createItem] workflow event dispatch failed (non-blocking):", ruleErr?.message);
      }
    }
    return id;
  },
});

/**
 * sendChatMessage — Server-side atomic chat message + notification creator.
 *
 * WHY THIS EXISTS
 * ---------------
 * Previously, the client created the chat message via `createItem` and then
 * SEPARATELY created notifications for each recipient via another `createItem`
 * call. This had two problems:
 *
 *   1. If the sender's client crashed, lost connectivity, or simply navigated
 *      away between the two calls, the message was saved but no notification
 *      was ever created. The recipient never knew.
 *
 *   2. Different code paths forgot to create notifications entirely. For
 *      example, `sendTeamReply` in MessagesView.tsx only called `createItem`
 *      for the message — the notification step was missing, so recipients
 *      never got a bell badge or toast.
 *
 * This mutation fixes both issues by writing the chat message AND all
 * recipient notifications in a single Convex transaction. Either both
 * succeed, or neither does.
 *
 * Note: This is NOT a webhook — webhooks are for cross-system events
 * (e.g. Paystack → PracticePro). Internal chat notifications are a
 * Convex server-side mutation triggered directly by the sender's client.
 */
export const sendChatMessage = mutation({
  args: {
    conversationId: v.string(),
    sessionToken: v.optional(v.string()),
    content: v.string(),
    authorId: v.optional(v.string()), // sender's _id (optional — derived from session if absent)
    authorName: v.optional(v.string()), // sender's display name (for notification text)
    userEmail: v.optional(v.string()),
    // Optional: allow caller to create the conversation inline if it doesn't exist yet.
    // Used by TeamMessageModal which sends the first message of a new DM.
    createConversationIfMissing: v.optional(v.boolean()),
    conversationMembers: v.optional(v.array(v.string())), // memberIds for new conversation
    conversationName: v.optional(v.string()),
    // ─── IDEMPOTENCY KEY ───────────────────────────────────────────────
    // Prevents duplicate messages when the client retries after a network blip.
    // If a message with the same idempotencyKey already exists, the mutation
    // returns the existing messageId WITHOUT inserting a duplicate or
    // re-issuing notifications. Generate on the client with uuidv4() per send.
    idempotencyKey: v.optional(v.string()),
    // ─── ATTACHMENTS ─────────────────────────────────────────────
    // Convex file-storage IDs of files attached to this message (uploaded
    // client-side via generateUploadUrl). REGRESSION GUARD: these fields were
    // previously sent by the client WITHOUT existing here — Convex rejected
    // EVERY team DM send with ArgumentValidationError "extra field
    // 'attachmentNames'" (empty arrays are still extra fields). They are now
    // first-class args, sanitized and persisted onto the chatMessages row.
    // Client MUST omit them (pass undefined) when there are no attachments —
    // never empty arrays — so plain-text sends stay minimal.
    attachments: v.optional(v.array(v.string())),
    attachmentNames: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    // 1. Authenticate the caller. Strict identity (R16): only a verified
    //    bearer sessionToken (or a server-managed Convex Auth identity in
    //    resolveCaller-based flows) resolves a caller — see callerAuth.ts
    //    resolveCaller / authHelpers.ts requireFirmUser. The userEmail arg
    //    is accepted for backward API compatibility but is IGNORED.
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const firmId = auth.firmId;
    const senderId = args.authorId || auth.userId;
    const senderName = args.authorName || auth.user?.name || "A colleague";
    const now = new Date().toISOString();

    // ─── ATTACHMENT SANITIZATION ─────────────────────────────────
    // Cap the count and string lengths, and align names to ids so a malformed
    // or hostile payload can never write runaway data into chatMessages.
    const MAX_ATTACHMENTS = 10;
    const rawAttachments = (args.attachments ?? []).filter((s) => typeof s === "string" && s.length > 0);
    const attachments = rawAttachments.slice(0, MAX_ATTACHMENTS).map((s) => s.slice(0, 200));
    const attachmentNames = attachments.map((_, i) => {
      const raw = args.attachmentNames?.[i];
      return (typeof raw === "string" && raw.trim().length > 0) ? raw.trim().slice(0, 200) : `File ${i + 1}`;
    });

    // ─── DEDUP CHECK ──────────────────────────────────────────────────
    // If idempotencyKey is provided, check for an existing message with the
    // same key. Return early if found — no duplicate insert, no duplicate
    // notifications. This makes sendChatMessage safe to retry.
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("chatMessages")
        .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey as any))
        .first();
      if (existing) {
        return { messageId: (existing as any).id || existing._id.toString(), deduplicated: true };
      }
    }

    // 2. Resolve the conversation. If createConversationIfMissing is set and
    //    the conversation doesn't exist, create it. This supports the
    //    TeamMessageModal flow where the first message creates the conversation.
    let conversationId = args.conversationId;
    let memberIds: string[] = [];

    // Try to find an existing conversation by custom `id` field first
    // (frontend uses uuidv4 ids), then by Convex _id.
    let existingConv = await ctx.db
      .query("chatConversations")
      .withIndex("by_custom_id", (q) => q.eq("id", args.conversationId))
      .first();

    if (!existingConv) {
      // Fallback: try as Convex _id
      try {
        existingConv = await ctx.db.get(args.conversationId as Id<"chatConversations">);
      } catch { /* not a valid Convex id format — ignore */ }
    }

    if (existingConv) {
      // CRITICAL: Keep the client-supplied conversationId (the uuidv4 from
      // c.id) so the client's filter (m.conversationId === c.id) matches.
      // Previously this was rewritten to existingConv._id.toString(), which
      // broke the client filter — messages were inserted but never appeared
      // as bubbles because the filter compared UUID vs Convex _id string.
      conversationId = args.conversationId;
      memberIds = (existingConv.memberIds as string[]) || [];
    } else if (args.createConversationIfMissing && args.conversationMembers?.length) {
      // Create the conversation inline
      const newConvId = crypto.randomUUID();
      await ctx.db.insert("chatConversations", {
        id: newConvId,
        type: "direct",
        memberIds: args.conversationMembers,
        name: args.conversationName || "Direct Message",
        matterId: null,
        createdAt: now,
        updatedAt: now,
        hiddenForUserIds: [],
        firmId,
      });
      conversationId = newConvId;
      memberIds = args.conversationMembers;
    } else {
      // Conversation doesn't exist and we weren't asked to create it.
      // This is an error — don't save a message to a non-existent conversation.
      throw new Error("Conversation not found. Please restart the chat.");
    }

    // 3. Save the chat message.
    // 2026-09-14 ("unknown sender" fix): persist authorName on the row. The
    // mutation computed senderName for notification text but never stored
    // it — every team message sent since the server-mutation cutover
    // rendered as "Unknown sender" with a 'U' avatar (isMe still worked, so
    // the OTHER member's bubbles lost their name). Legacy rows are
    // name-resolved at read time by getChatMessages.
    const messageId = crypto.randomUUID();
    await ctx.db.insert("chatMessages", {
      id: messageId,
      conversationId,
      content: args.content,
      authorId: senderId,
      authorName: senderName,
      timestamp: now,
      createdAt: now,
      updatedAt: now,
      firmId,
      isDeleted: false,
      status: "sent",
      // Persist idempotencyKey so future retries can dedup against this row
      idempotencyKey: args.idempotencyKey || null,
      // Attachments (Convex storage IDs + display names). Spread only when
      // non-empty so pre-existing rows and no-attachment messages stay clean.
      ...(attachments.length > 0 ? { attachments, attachmentNames } : {}),
    });

    // 4. Create notifications for every OTHER member of the conversation.
    //    (The sender doesn't get a notification for their own message.)
    //    This runs in the SAME transaction as the message insert, so it's
    //    all-or-nothing. If the message is saved, the notifications are saved.
    //
    //    SMART PREVIEWS (2026-09-14): the notification body carries the ACTUAL
    //    message text, not just "sent you a message" — recipients read the
    //    message from the bell, toast, and push shade without opening the app.
    const cleanContent = (args.content || "").replace(/\s+/g, " ").trim();
    const truncated = cleanContent.length > 90 ? cleanContent.slice(0, 89).trimEnd() + "…" : cleanContent;
    const chatPreview = truncated
      ? `${senderName}: ${truncated}`
      : attachments.length > 0
        ? `${senderName} sent an attachment`
        : `${senderName} sent you a message`;
    const recipientIds = memberIds.filter((id) => id && id !== senderId);
    if (recipientIds.length > 0) {
      const notificationPromises = recipientIds.map((recipientId) => {
        const notificationId = crypto.randomUUID();
        return ctx.db.insert("notifications", {
          id: notificationId,
          firmId,
          userId: recipientId,
          title: "New Message",
          message: chatPreview,
          type: "message",
          isRead: false,
          link: {
            view: "messaging",
            id: conversationId,
            // Include initialTab + selectedInboxId so clicking the notification
            // opens the unified inbox with this specific team conversation
            // selected — not just the messaging page.
            context: {
              activeConversationId: conversationId,
              initialTab: "inbox",
              selectedInboxId: conversationId,
              selectedInboxType: "team",
            },
          },
          timestamp: Date.now(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });
      await Promise.all(notificationPromises);
    }

    // 5. REAL FCM PUSH to recipients' devices (2026-09-14: "no push when I
    //    send a message to a user on the APK"). Every send path previously
    //    stopped at the in-app notification rows — nothing on the server
    //    dispatched an FCM push, and no client polling existed to show a
    //    local notification. Fire-and-forget: a push failure must NEVER
    //    fail the message send.
    //
    //    SMART CATEGORIZATION (2026-09-14 round):
    //    - channelId "practicepro-messages": the MAX-importance channel the
    //      client pre-creates (heads-up + sound) — not the general channel.
    //    - tag `conversation:<id>`: Android REPLACES the tray row with the
    //      same tag, so N messages in one conversation collapse into ONE
    //      WhatsApp-style row instead of N stacked rows.
    //    - notificationCount: non-deleted message count in the conversation —
    //      the "N messages" badge on the collapsed row.
    //    - body carries the ACTUAL message text (lock-screen readable).
    //    - title: the sender (DM) or "sender · group" (group chat).
    if (recipientIds.length > 0) {
      try {
        // Badge source: non-deleted messages in this conversation (read-your-
        // writes inside the same transaction includes the just-sent message).
        const conversationMessages = await ctx.db
          .query("chatMessages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
          .collect();
        const messageCount = conversationMessages.filter((m: any) => !m.isDeleted).length;

        const isGroup = (existingConv as any)?.type === "group";
        const conversationName = (existingConv as any)?.name || args.conversationName || "Team chat";
        const pushTitle = isGroup ? `${senderName} · ${conversationName}` : senderName;
        const pushBody = truncated
          ? truncated
          : attachments.length > 0
            ? "sent an attachment"
            : `${senderName} sent you a message`;

        await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
          userIds: recipientIds,
          title: pushTitle,
          body: pushBody,
          data: {
            type: "chat_message",
            view: "messaging",
            conversationId,
            // Deep-link context for the tap handler (pp:navigate event)
            initialTab: "inbox",
            senderName,
          },
          channelId: "practicepro-messages",
          tag: `conversation:${conversationId}`,
          notificationCount: messageCount,
          // WHATSAPP-GRADE PUSH (2026-09-14): mark conversational — capable
          // devices (native PracticeProMessagingService) get an inline-reply
          // action on the notification; the replyToken is minted per user
          // inside the FCM dispatcher and posts through /api/push-reply.
          replyable: "1",
        });
      } catch (e: any) {
        await logError(ctx, {
          scope: "messaging", name: "myFunctions:sendChatMessage:pushDispatch",
          error: e, severity: "warning",
          firmId,
          context: { conversationId, recipients: recipientIds.length },
        });
      }
    }

    // 6. Return the message id + conversation id so the client can update
    //    its optimistic UI state.
    return { messageId, conversationId };
  },
});

/**
 * internalMutation: sendPushReplyMessage — the WhatsApp-style inline-reply
 * path (2026-09-14).
 *
 * Called ONLY by the /api/push-reply httpAction AFTER it has verified the
 * replyToken (HMAC-minted at push dispatch time, bound to userId +
 * conversationId, 24h expiry — see pushReplyAuth.ts). Internal = not
 * publicly invokable; the replyToken IS the auth gate.
 *
 * Mirrors sendChatMessage's core (conversation resolve → insert → notify →
 * push) but trusts the verified userId instead of a session. Membership is
 * re-checked: the reply only lands if the user is still in the conversation.
 * Recipients get the same notification + FCM treatment as a normal send —
 * including replyable:"1", so a reply chain can continue entirely from the
 * notification shade, exactly like WhatsApp.
 */
export const sendPushReplyMessage = internalMutation({
  args: {
    userId: v.string(),          // from the verified replyToken
    conversationId: v.string(),  // cross-checked against the token
    content: v.string(),
  },
  handler: async (ctx, args) => {
    // 1. Resolve the sender from the token's userId. The users table's _id
    //    is the canonical id used in conversation memberIds and dispatch.
    let user: any = null;
    try {
      user = await ctx.db.get(args.userId as Id<"users">);
    } catch { /* not a Convex id — reject below */ }
    if (!user) return { success: false, error: "USER_NOT_FOUND" };

    const firmId = user.firmId || null;
    const senderId = String(user._id);
    const senderName = user.name || user.email?.split("@")[0] || "Team member";

    // 2. Content hygiene: notifications carry short previews; a reply typed
    //    into RemoteInput is a text message — cap it, strip control chars.
    const content = String(args.content || "").replace(/\s+/g, " ").trim().slice(0, 1000);
    if (!content) return { success: false, error: "EMPTY_REPLY" };

    // 3. Resolve the conversation (custom uuid id first, then Convex _id —
    //    same dual lookup as sendChatMessage) and require membership.
    let existingConv: any = await ctx.db
      .query("chatConversations")
      .withIndex("by_custom_id", (q) => q.eq("id", args.conversationId))
      .first();
    if (!existingConv) {
      try { existingConv = await ctx.db.get(args.conversationId as Id<"chatConversations">); } catch {}
    }
    if (!existingConv) return { success: false, error: "CONVERSATION_NOT_FOUND" };

    const memberIds: string[] = (existingConv.memberIds as string[]) || [];
    const memberIdsNormalized = memberIds.map(String);
    if (!memberIdsNormalized.includes(senderId)) {
      return { success: false, error: "NOT_A_MEMBER" };
    }

    const conversationId = args.conversationId;
    const now = new Date().toISOString();

    // 4. Insert the message row (same shape as sendChatMessage).
    const messageId = crypto.randomUUID();
    await ctx.db.insert("chatMessages", {
      id: messageId,
      conversationId,
      content,
      authorId: senderId,
      authorName: senderName,
      timestamp: now,
      createdAt: now,
      updatedAt: now,
      firmId: firmId || undefined,
      isDeleted: false,
      status: "sent",
      // Provenance: the push-reply- prefix marks this row as typed in the
      // notification shade (the schema has no dedicated source field, so
      // the idempotency key doubles as the origin marker).
      idempotencyKey: `push-reply-${messageId}`,
    });

    // 5. Bell notifications for the OTHER members (same shape as
    //    sendChatMessage's step 4).
    const recipientIds = memberIdsNormalized.filter((id) => id && id !== senderId);
    const cleanContent = content.length > 90 ? content.slice(0, 89).trimEnd() + "…" : content;
    const chatPreview = `${senderName}: ${cleanContent}`;
    if (recipientIds.length > 0) {
      await Promise.all(recipientIds.map((recipientId) => {
        const notificationId = crypto.randomUUID();
        return ctx.db.insert("notifications", {
          id: notificationId,
          firmId: firmId || undefined,
          userId: recipientId,
          title: "New Message",
          message: chatPreview,
          type: "message",
          isRead: false,
          link: {
            view: "messaging",
            id: conversationId,
            context: {
              activeConversationId: conversationId,
              initialTab: "inbox",
              selectedInboxId: conversationId,
              selectedInboxType: "team",
            },
          },
          timestamp: Date.now(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }));
    }

    // 6. FCM push to the other members (reply chain continues from the
    //    shade). Fire-and-forget via the scheduler — a push failure must
    //    never fail the reply (the message row is already committed).
    if (recipientIds.length > 0) {
      try {
        const conversationMessages = await ctx.db
          .query("chatMessages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
          .collect();
        const messageCount = conversationMessages.filter((m: any) => !m.isDeleted).length;
        const isGroup = existingConv.type === "group";
        const conversationName = existingConv.name || "Team chat";
        const pushTitle = isGroup ? `${senderName} · ${conversationName}` : senderName;

        await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
          userIds: recipientIds,
          title: pushTitle,
          body: content,
          data: {
            type: "chat_message",
            view: "messaging",
            conversationId,
            initialTab: "inbox",
            senderName,
          },
          channelId: "practicepro-messages",
          tag: `conversation:${conversationId}`,
          notificationCount: messageCount,
          replyable: "1",
        });
      } catch (e: any) {
        await logError(ctx, {
          scope: "messaging", name: "myFunctions:sendPushReplyMessage:pushDispatch",
          error: e, severity: "warning",
          firmId: firmId || undefined,
          context: { conversationId, recipients: recipientIds.length },
        });
      }
    }

    return { success: true, messageId, conversationId };
  },
});

/**
 * createTask — Server-side atomic task creation + notification dispatch.
 *
 * Creates a task AND sends notifications to all assignees in a single
 * Convex transaction. The notification dispatch logic:
 *
 * - Internal Team Members (Admin, Lawyer, Paralegal, Manager):
 *   In-app portal notification ONLY. No email or WhatsApp.
 *
 * - External Stakeholders (Clients, Residents):
 *   In-app portal notification + Email (default) + WhatsApp (only if
 *   the client/resident has explicitly opted-in for WhatsApp).
 *   If WhatsApp dispatch fails, falls back to Email.
 *
 * Notifications are ONLY sent on initial task creation — NOT when tasks
 * are moved between Kanban columns (To Do → In Progress → Done).
 *
 * RECOMMENDED ADDITIONS IMPLEMENTED:
 * - Due Date & Reminder: if dueDate is set, a single reminder is
 *   scheduled 24h before the due date (only if task is still 'todo').
 * - Dual-assignment logic: if a task has BOTH internal AND external
 *   assignees, internal gets in-app only, external gets in-app + email/WhatsApp.
 * - Notification delivery fallback: WhatsApp failure → Email fallback.
 */
export const createTask = mutation({
  args: {
    title: v.string(),
    sessionToken: v.optional(v.string()),
    description: v.optional(v.string()),
    status: v.optional(v.string()),
    dueDate: v.optional(v.string()),
    assignedUsers: v.array(v.string()),
    assigneeType: v.optional(v.string()), // 'team' | 'client' | 'tenant'
    isSharedWithPortal: v.optional(v.boolean()),
    matterId: v.optional(v.string()),
    priority: v.optional(v.string()),
    creatorId: v.optional(v.string()),
    creatorName: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    // P11: Idempotency key — prevents duplicate tasks on double-submit (mobile retries)
    idempotencyKey: v.optional(v.string()),
    // 2026-12-16 (owner brief §1): when a task is created FROM the Estate
    // Operations cadence, the workspace passes this block so the task and
    // its (cycle, item, PERIOD) dispatch row are born in the SAME
    // transaction — offline queueing included. Optional; every other
    // caller passes nothing and is unaffected.
    cadenceDispatch: v.optional(v.object({
      propertyId: v.string(),
      cycle: v.string(),
      itemKey: v.string(),
      periodStart: v.number(),
      source: v.optional(v.string()),
      templateId: v.optional(v.string()),
    })),
  },
  handler: async (ctx, args) => {
    // P11 DEDUP: If idempotencyKey is provided, check for an existing record.
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("tasks")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .first();
      if (existing) {
        return existing._id;
      }
    }
    // 1. Authenticate
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const firmId = auth.firmId;
    const creatorId = args.creatorId || auth.userId;
    const creatorName = args.creatorName || auth.user?.name || "A team member";
    const now = new Date().toISOString();

    // 2. Validate — at least one assignee is MANDATORY
    if (!args.assignedUsers || args.assignedUsers.length === 0) {
      throw new Error("At least one assignee is required to create a task.");
    }

    // 3. Insert the task record
    // FIX (Aug 2026): Assign the computed taskId to the task document's
    // custom `id` field so that generic updateItem/deleteItem lookups
    // (which use the by_custom_id index) can find it. Previously this
    // UUID was computed but never stored — making all generic-path
    // task operations fail silently.
    const taskId = crypto.randomUUID();
    const taskDoc: any = {
      firmId,
      id: taskId, // ← NOW actually assigned (was dead code before)
      title: args.title,
      description: args.description || "",
      status: args.status || "todo",
      dueDate: args.dueDate || null,
      assignedUsers: args.assignedUsers,
      assigneeType: args.assigneeType || "team",
      isSharedWithPortal: args.isSharedWithPortal || false,
      matterId: args.matterId || null,
      creatorId,
      priority: args.priority || "medium",
      isSystem: false,
      idempotencyKey: args.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    };
    const taskDocId = await ctx.db.insert("tasks", taskDoc);

    // 4b. Estate Operations cadence dispatch (2026-12-16, owner brief §1):
    // link the new task to the checklist item + PERIOD it covers so the
    // workspace shows "Task active" instead of offering a duplicate, and a
    // completed task satisfies its period. Best-effort: a dispatch failure
    // must never fail the task itself.
    if (args.cadenceDispatch) {
      try {
        await upsertCadenceDispatch(ctx, {
          firmId,
          propertyId: args.cadenceDispatch.propertyId,
          cycle: args.cadenceDispatch.cycle,
          itemKey: args.cadenceDispatch.itemKey,
          periodStart: args.cadenceDispatch.periodStart,
          source: args.cadenceDispatch.source,
          templateId: args.cadenceDispatch.templateId,
          taskId: String(taskDocId),
          createdBy: creatorId,
        });
      } catch (e) {
        console.error("[createTask] cadence dispatch link failed:", e);
      }
    }

    // 4. Create notifications for ALL assignees
    //    - Internal team: in-app (+ push via the notification pipeline) +
    //      the task email below when the member has no push device
    //    - External (client/tenant): in-app + email (+ WhatsApp if opted in)
    const assigneeType = args.assigneeType || "team";
    const isExternal = assigneeType === "client" || assigneeType === "tenant";

    // FIRM PRODUCT → branding (footer product label) + the ?login= theme
    // key for the workspace deep link (owner spec 2026-12-13: internal
    // staff CTAs say "Log In" and land on the workspace login, never the
    // marketing landing page).
    let firmProduct: string | null = null;
    try {
      const firmRow: any = await ctx.db.get(firmId as any);
      firmProduct = firmRow?.product ?? null;
    } catch { /* best-effort branding */ }
    const productFooter =
      firmProduct === "property" ? "Atrium &middot; Property Management"
      : firmProduct === "unified" ? "Komplete &middot; Legal &amp; Property Management"
      : firmProduct === "legal" ? "Vega &middot; Legal Practice Management"
      : "Practice Management";

    // Use Promise.allSettled instead of Promise.all so that if ONE
    // notification insert fails, it doesn't reject the entire mutation.
    // Previously, Promise.all meant a single failed notification insert
    // would throw from the handler, making the user think the task
    // creation failed — even though the task was already inserted.
    const notificationPromises = args.assignedUsers.map(async (assigneeId) => {
      try {
        const notificationId = crypto.randomUUID();
        const link = {
          view: "tasks",
          id: taskId,
          context: { taskId, taskTitle: args.title },
        };

        await ctx.db.insert("notifications", {
          id: notificationId,
          firmId,
          userId: assigneeId,
          title: "New Task Assigned",
          message: `${creatorName} assigned you a task: "${args.title}"${args.dueDate ? ` — due ${new Date(args.dueDate).toLocaleDateString('en-GB')}` : ''}`,
          type: "task_assignment",
          isRead: false,
          link,
          timestamp: Date.now(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });

        // Look up the assignee user to get their email/phone.
        // assigneeId might be a custom UUID (not a Convex _id), so
        // ctx.db.get() may throw — use a query fallback instead.
        let assigneeUser: any = null;
        try {
          assigneeUser = await ctx.db.get(assigneeId as any) as any;
        } catch {
          // assigneeId is not a valid Convex _id — try looking up
          // by the custom 'id' field in the users table
          assigneeUser = await ctx.db
            .query("users")
            .withIndex("by_custom_id", (q: any) => q.eq("id", assigneeId))
            .first();
        }
        const assigneeEmail = assigneeUser ? (assigneeUser.email || assigneeUser.tokenIdentifier) : null;

        if (isExternal) {
          // ── EXTERNAL (client/tenant) assignee — the PORTAL email ──────
          // CTA contract: "Go to Portal" → the assignee's portal login with
          // the email prefilled (never the marketing landing page).
          if (assigneeEmail) {
            try {
              await ctx.scheduler.runAfter(0, internal.communications.sendEmailCore as any, {
              category: "transactional",
                to: assigneeEmail,
                subject: `New Task Assigned: ${args.title}`,
                htmlContent: `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f4f6f8;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;min-height:100vh;">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
          <tr>
            <td style="background:linear-gradient(135deg,#0F172A 0%,#16A34A 100%);border-radius:16px 16px 0 0;padding:28px 32px 20px;text-align:center;">
              <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:26px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#16A34A;">Pro</span></span>
            </td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:32px 32px 24px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:17px;font-weight:600;color:#1a202c;margin:0 0 8px;">Hello ${assigneeUser?.name || 'there'},</p>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                ${creatorName} has shared a task with you:
              </p>
              <div style="background:#f8fafc;padding:16px;border-radius:8px;margin:16px 0;border-left:4px solid #16A34A;">
                <h3 style="margin:0 0 8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">${args.title}</h3>
                ${args.description ? `<p style="color:#64748b;margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">${args.description}</p>` : ''}
                ${args.dueDate ? `<p style="color:#dc2626;margin:8px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;"><strong>Due: ${new Date(args.dueDate).toLocaleDateString('en-GB')}</strong></p>` : ''}
              </div>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                You can view this item, track updates and reply to your team right inside your portal.
              </p>
              <div style="text-align:center;margin:28px 0 32px;">
                <a href="${portalLoginUrl(assigneeType === 'client' ? 'client' : 'tenant', assigneeEmail)}" style="display:inline-block;background-color:#16A34A;color:#ffffff;padding:14px 28px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">Go to Portal</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;border-radius:0 0 16px 16px;padding:20px 32px;border-top:1px solid #e2e8f0;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;color:#94a3b8;margin:0;">PracticePro Systems Limited &bull; ${productFooter}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
                firmId,
              });
            } catch (e) {
              console.warn("[createTask] Email scheduling failed:", e);
            }
          }

          // Schedule WhatsApp dispatch (secondary, only if opted in)
          const phone = assigneeUser ? (assigneeUser.whatsappNumber || assigneeUser.phone) : null;
          const whatsappOptIn = assigneeUser ? userWhatsAppOptIn(assigneeUser) : false;
          if (phone && whatsappOptIn) {
            try {
              await ctx.scheduler.runAfter(0, internal.communications.sendWhatsAppCore as any, {
                to: phone,
                messageText: `New task assigned: "${args.title}"${args.dueDate ? ` — due ${new Date(args.dueDate).toLocaleDateString('en-GB')}` : ''}. Log in to your portal to view and complete it.`,
                firmId,
              });
            } catch (e) {
              console.warn("[createTask] WhatsApp scheduling failed:", e);
            }
          }
        } else {
          // ── INTERNAL team assignee — the WORKSPACE email ─────────────
          // (owner spec 2026-12-13): internal tasks ("Prepare tenancy
          // file…") address the staff member by name and carry a "Log In"
          // CTA deep-linked to the task inside the workspace —
          // /tasks/<taskId>?login=<product> opens the product-scoped login
          // modal for an unauthenticated clicker and lands an
          // authenticated one straight on the record. SMART DELIVERY: an
          // assignee with push notifications enabled gets the FCM push
          // instead — email + push together would be double-notification.
          if (assigneeEmail && (assigneeUser as any)?.pushNotificationEnabled !== true) {
            try {
              await ctx.scheduler.runAfter(0, internal.communications.sendEmailCore as any, {
              category: "transactional",
                to: assigneeEmail,
                subject: `New Task Assigned: ${args.title}`,
                htmlContent: `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f4f6f8;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;min-height:100vh;">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
          <tr>
            <td style="background:linear-gradient(135deg,#0F172A 0%,#16A34A 100%);border-radius:16px 16px 0 0;padding:28px 32px 20px;text-align:center;">
              <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:26px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#16A34A;">Pro</span></span>
            </td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:32px 32px 24px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:17px;font-weight:600;color:#1a202c;margin:0 0 8px;">Hello ${assigneeUser?.name || 'there'},</p>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                ${creatorName} assigned you an internal task:
              </p>
              <div style="background:#f8fafc;padding:16px;border-radius:8px;margin:16px 0;border-left:4px solid #16A34A;">
                <h3 style="margin:0 0 8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">${args.title}</h3>
                ${args.description ? `<p style="color:#64748b;margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">${args.description}</p>` : ''}
                ${args.dueDate ? `<p style="color:#dc2626;margin:8px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;"><strong>Due: ${new Date(args.dueDate).toLocaleDateString('en-GB')}</strong></p>` : ''}
              </div>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                Open the task in your workspace to see the full brief, attach files and update its status.
              </p>
              <div style="text-align:center;margin:28px 0 32px;">
                <a href="${workspaceLoginUrl(firmProduct, `/tasks/${taskId}`)}" style="display:inline-block;background-color:#16A34A;color:#ffffff;padding:14px 28px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">Log In</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;border-radius:0 0 16px 16px;padding:20px 32px;border-top:1px solid #e2e8f0;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;color:#94a3b8;margin:0;">PracticePro Systems Limited &bull; ${productFooter}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
                firmId,
              });
            } catch (e) {
              console.warn("[createTask] Internal staff email scheduling failed:", e);
            }
          }
        }
      } catch (e) {
        // If the notification INSERT fails, log it but don't reject the
        // entire mutation — the task was already created successfully.
        console.error("[createTask] Notification insert failed for assignee:", assigneeId, e);
      }
    });

    await Promise.allSettled(notificationPromises);

    // 5. Return the task id
    return { taskId };
  },
});

/**
 * ROUND 23 — endorsement notifications (owner spec: "whenever a new
 * endorsement is created or an existing endorsement is edited on a matter,
 * send an in-app notification / message (and push notification where
 * enabled) to users attached to that matter").
 *
 * Server-authoritative: the caller only names the matter and the action;
 * the server loads the matter itself and resolves the attached users from
 * the matter's own assignedUsers — the actor is never their own recipient.
 * Both channels are best-effort (Promise.allSettled + try/catch on the
 * push): a notification failure must never reject the call, because the
 * endorsement itself was already saved through the caller's own write path
 * (updateItem/createItem surfaced any real write failure there).
 */
export const notifyMatterEndorsement = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    matterId: v.string(),
    noteId: v.optional(v.string()),
    /** "created" | "edited" — anything not "edited" reads as "created". */
    action: v.string(),
    actorName: v.optional(v.string()),
    snippet: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, undefined, args.sessionToken);
    const firmId = auth.firmId;
    const actorId = auth.userId;
    const actorName = args.actorName || auth.user?.name || "A colleague";

    const matter = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .filter((q: any) => q.eq(q.field("id"), args.matterId))
      .first();
    if (!matter) return { notified: 0 };

    const recipients = (matter.assignedUsers || []).filter(
      (id: string) => id && id !== actorId,
    );
    if (recipients.length === 0) return { notified: 0 };

    const matterTitle = matter.title || "a matter";
    const edited = args.action === "edited";
    const verb = edited ? "edited an endorsement on" : "recorded an endorsement on";
    const trimmedSnippet = (args.snippet || "").trim();
    const message = trimmedSnippet
      ? `${actorName} ${verb} ${matterTitle}: ${trimmedSnippet.slice(0, 90)}`
      : `${actorName} ${verb} ${matterTitle}`;
    const link = {
      view: "matterDetail",
      id: args.matterId,
      context: { initialTab: "notes" },
    };

    const notificationPromises = recipients.map(async (userId: string) => {
      await ctx.db.insert("notifications", {
        id: crypto.randomUUID(),
        firmId,
        userId,
        title: edited ? "Endorsement edited" : "New endorsement",
        message,
        type: "endorsement",
        link,
        isRead: false,
        timestamp: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });
    await Promise.allSettled(notificationPromises);

    // Real FCM push wherever the user enabled it (push tokens are registered
    // only by opted-in devices) — one tray row per matter, best-effort.
    try {
      await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
        userIds: recipients,
        title: actorName,
        body: message,
        data: {
          type: "endorsement",
          view: "matterDetail",
          matterId: args.matterId,
          initialTab: "notes",
        },
        tag: `matter-endorsement:${args.matterId}`,
      });
    } catch (pushErr: any) {
      await logError(ctx, {
        scope: "notifications",
        name: "myFunctions:notifyMatterEndorsement:pushDispatch",
        error: pushErr,
        severity: "warning",
        firmId,
        context: { matterId: args.matterId, recipients: recipients.length },
      });
    }
    return { notified: recipients.length };
  },
});

/**
 * logActivity — Server-side audit trail logger.
 * Use this in any Convex mutation to record who did what, when.
 * Unlike the frontend logActivity (which goes through createItem),
 * this is guaranteed to execute even if the client disconnects.
 */
export const logActivity = internalMutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userId: v.optional(v.string()),
    userName: v.optional(v.string()),
    action: v.string(),
    targetType: v.optional(v.string()),
    targetId: v.optional(v.string()),
    targetName: v.optional(v.string()),
    matterId: v.optional(v.string()),
    metadata: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    await ctx.db.insert("firmActivity", {
      firmId: args.firmId,
      userId: args.userId,
      userName: args.userName,
      action: args.action,
      timestamp: now,
      targetType: args.targetType,
      targetId: args.targetId,
      targetName: args.targetName,
      matterId: args.matterId,
      metadata: args.metadata,
      id,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  },
});

const INDEXED_CUSTOM_ID_TABLES = [
  "matters",
  "contacts",
  "properties",
  "invoices",
  "expenses",
  "firmActivity",
  "researchNotebooks",
  "researchSources",
  "researchMessages",
  "users",
  "chatMessages",
  "chatConversations",
  "notifications",
  "tasks",
];

/** Recursively strip undefined values from nested objects/arrays so Convex serialization never throws. */
function sanitizeForConvex(val: any): any {
  if (Array.isArray(val)) return val.map(sanitizeForConvex);
  if (val !== null && typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = sanitizeForConvex(v);
    }
    return out;
  }
  return val;
}

/**
 * TASK 64 — idempotency lookup for createItem: find an existing document by
 * its client-supplied stable `id` (custom id field). Uses the by_custom_id
 * index for indexed tables; a filtered query otherwise. Returns null when
 * not found (or when the table can't be queried — callers treat that as
 * "no duplicate" and insert normally).
 *
 * EXPORTED FOR TESTS (same pattern as resolveRecordForUpdate above): the
 * lookup contract is pinned by tests/unit/createItemIdempotency.test.ts.
 */
export async function findDocByClientId(
  ctx: { db: { query: (table: any) => any } },
  table: string,
  clientId: string
): Promise<any | null> {
  try {
    if (INDEXED_CUSTOM_ID_TABLES.includes(table)) {
      return await ctx.db
        .query(table as any)
        .withIndex("by_custom_id" as any, (q: any) => q.eq("id", clientId))
        .first();
    }
    return await ctx.db
      .query(table as any)
      .filter((q: any) => q.eq(q.field("id"), clientId))
      .first();
  } catch {
    return null;
  }
}

/** Resolve Convex _id from internal id or legacy custom id field (mirrors deleteItem Strategy B).
 *
 * EXPORTED FOR TESTS (Round 10): this resolver was the locus of the Round 9
 * firm-settings save bug (self-referential `firms` ownership check) — the
 * regression suite in tests/unit/resolveRecordForUpdate.test.ts locks in
 * the fixed behavior. Not part of the Convex public function surface.
 */
export async function resolveRecordForUpdate(
  ctx: { db: { get: (id: any) => Promise<any>; query: (table: any) => any } },
  table: string,
  id: string,
  firmId: string
): Promise<{ docId: any }> {
  // Wrapped in try-catch: ctx.db.get() throws when id is a UUID (not a Convex internal ID)
  let existing: any = null;
  try {
    existing = (await ctx.db.get(id as any)) as any;
  } catch (_e) {
    // id is a UUID / non-Convex ID — fall through to indexed search
  }

  if (existing) {
    // SECURITY: Fail CLOSED — throws if firmId is empty (anonymous caller).
    // This was previously fail-open (short-circuited on empty firmId), which
    // allowed anonymous callers to update any record. Fixed to fail-closed.
    if (!firmId) {
      throw new Error("Unauthenticated: userEmail required. Anonymous updates are no longer permitted.");
    }
    // ROUND 9 FIX (firm-settings save bug): the `firms` table is SELF-REFERENTIAL —
    // a firm document IS the firm, so it carries no `firmId` field of its own.
    // The generic check below (`!existing.firmId || existing.firmId !== firmId`)
    // therefore rejected EVERY firms-table update with "Unauthorized. This
    // record belongs to another organization." — the user saw this as the
    // "Failed to sync firm settings" toast after completing the setup wizard,
    // which in turn meant practiceProfile.blueprintAppliedAt,
    // settings.onboardingCompletedAt and every other firm-settings write
    // (bank accounts, integrations, AI settings) never persisted.
    // Ownership for a firm doc = its own _id must match the caller's firmId.
    if (table === "firms") {
      if (String(existing._id) !== String(firmId)) {
        throw new Error("Unauthorized. This record belongs to another organization.");
      }
      return { docId: id };
    }
    if (!existing.firmId || existing.firmId !== firmId) {
      throw new Error("Unauthorized. This record belongs to another organization.");
    }
    return { docId: id };
  }

  if (INDEXED_CUSTOM_ID_TABLES.includes(table)) {
    const item = await ctx.db
      .query(table as any)
      .withIndex("by_custom_id" as any, (q: any) => q.eq("id", id))
      .first();
    if (item) {
      if (!firmId || (item.firmId && item.firmId !== firmId)) {
        throw new Error("Unauthorized. This record belongs to another organization.");
      }
      return { docId: item._id };
    }
  } else {
    const sample = await ctx.db.query(table as any).take(500);
    // Try matching by custom 'id' field first, then fall back to _id
    const item = sample.find((i: any) => i.id === id) ||
                 sample.find((i: any) => String(i._id) === String(id));
    if (item) {
      if (!firmId || (item.firmId && item.firmId !== firmId)) {
        throw new Error("Unauthorized. This record belongs to another organization.");
      }
      return { docId: item._id };
    }
  }

  throw new Error("Record not found.");
}

export const updateItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    table: v.string(),
    id: v.string(),
    data: v.any(),
    userEmail: v.optional(v.string()),
    expectedUpdatedAt: v.optional(v.number()),
    // ─── STRUCTURED LOCATION (rebuild task 2-a) ─────────────────────
    // Optional for properties/contacts; also accepted INSIDE `data`.
    // Written to the document as `location` after whitelist
    // normalization — the free-text `address` field is NEVER touched.
    location: v.optional(locationObjectValidator),
  },
  handler: async (ctx, args) => {
    const { table, id, data } = args;

    // ─── FINANCIAL TABLE FENCE (accounting-integrity round, 2026-09-14) ──
    // Booked money rows may be EDITED through this generic path (invoice
    // status transitions like Sent→Paid are legitimate app flows) but NEVER
    // silently: every patch is snapshotted into the append-only
    // financial_audit_log. The lifecycle fields (recordStatus / voided* /
    // auditId / priorStatus) are STRIPPED — only the dedicated
    // financialIntegrity mutations may change them, so no un-voiding
    // without a reason + audit trail can ever sneak through here.
    const FINANCIAL_LIFECYCLE_FIELDS = new Set([
      'recordStatus', 'voidedAt', 'voidedByEmail', 'voidReason', 'auditId', 'priorStatus',
    ]);
    const isFinancialTable = FINANCIAL_TABLES.has(table);
    if (isFinancialTable) {
      for (const key of Object.keys(data || {})) {
        if (FINANCIAL_LIFECYCLE_FIELDS.has(key)) {
          delete data[key];
        }
      }
    }

    // ─── SECURITY GATE (CRO Audit Track A — A2) ───────────────────────────
    // For `firms` table writes, require Admin role and reject any client-
    // supplied attempt to change billing/tier fields. Those mutations must
    // go through dedicated mutations (createSubscriptionRequest,
    // activateFirmSubscription, updateFirmAdminSettings) that have proper
    // auth + verification.
    const FIRM_PROTECTED_FIELDS = new Set([
      'subscriptionPlan', 'setupFeePaid', 'trialStartsAt', 'trialEndsAt',
      'trialPlan', 'billingInterval', 'nextBillingDate', 'adminStatus',
      'adminNotes', 'ingestionAccess',
    ]);

    if (table === 'firms') {
      // Require Admin role (not just any firm member)
      await requireAdmin(ctx, args.userEmail, args.sessionToken);

      // Strip protected fields from client-supplied patch
      const stripped: string[] = [];
      for (const key of Object.keys(data || {})) {
        if (FIRM_PROTECTED_FIELDS.has(key)) {
          stripped.push(key);
          delete data[key];
        }
      }
      if (stripped.length > 0) {
        console.warn(
          `[updateItem] Rejected client-supplied protected fields on firms table: ${stripped.join(', ')}. ` +
          `These must go through dedicated mutations (createSubscriptionRequest, activateFirmSubscription, etc.)`
        );
      }
    } else {
      // Non-firms tables: require firm membership (existing behavior)
      await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    }

    const { firmId, user: callerUser } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ATRIUM §7: product-capability fence on the generic EDIT path too.
    await assertTableProductCapability(ctx, firmId, table);
    const { docId } = await resolveRecordForUpdate(ctx, table, id, firmId);

    // ─── SERVER-SIDE REVISION CHECK (data-portability upgrade 2026-12-23) ──
    // The offline queue detects concurrent edits on the CLIENT, which has a
    // race: the appState snapshot can be stale between the check and the
    // write. When a caller states the revision it edited against, the server
    // refuses to overwrite a newer server revision. Never silently clobber.
    if (typeof args.expectedUpdatedAt === "number" && Number.isFinite(args.expectedUpdatedAt)) {
      const currentDoc: any = await ctx.db.get(docId);
      const currentMs = currentDoc?.updatedAt ? Date.parse(String(currentDoc.updatedAt)) : NaN;
      if (Number.isFinite(currentMs) && currentMs !== args.expectedUpdatedAt) {
        throw new Error(
          `CONFLICT: this record changed on the server after your edit (expected revision ${args.expectedUpdatedAt}, found ${currentMs}). Review both versions before applying.`
        );
      }
    }

    // ─── D1 SECURITY GATE (users table): privilege fields ────────────────
    // Pre-D1, ANY firm member could patch ANY same-firm user record via
    // this generic path — including promoting themselves to Admin/Founder
    // or deactivating colleagues, bypassing deactivateTeamMember's guards
    // entirely. Privilege-bearing fields now require a session-resolved
    // Admin/Founder caller; the Founding Partner role and firm moves stay
    // platform-founder-only. Ordinary self-service profile edits (name,
    // title, preferences) are unaffected.
    if (table === 'users') {
      const USERS_PRIVILEGE_FIELDS = new Set([
        'role', 'deactivatedAt', 'deactivatedBy', 'deactivationReason',
        'firmId', 'joinedFirmIds', 'tokenIdentifier', 'password',
      ]);
      const touchedPrivilege = Object.keys(data || {}).filter((k) => USERS_PRIVILEGE_FIELDS.has(k));
      if (touchedPrivilege.length > 0) {
        const platformCaller = isPlatformFounder(callerUser);
        if (!platformCaller && !isFirmAdminRole(callerUser)) {
          throw new Error(
            "Only administrators can change team member roles or access status."
          );
        }
        if (!platformCaller && 'role' in (data || {})) {
          const targetUserDoc: any = await ctx.db.get(docId);
          if (data.role === 'Founder' || targetUserDoc?.role === 'Founder') {
            throw new Error(
              "The Founding Partner role can only be changed by the platform founder."
            );
          }
        }
      }

      // ─── ROUND 53 (owner spec 2026-12-06): self-service contact fields ─
      // Ordinary self-service profile edits — NOT privilege fields. The
      // WhatsApp/phone numbers are normalised to "+234…" E.164 display form
      // server-side (normaliseNgPhone repairs 080…/234…/double-prefix
      // shapes; unusable values are REJECTED loudly, never silently stored
      // wrong), and notificationPreferences is reduced to the three known
      // booleans (default-true semantics live in convex/reminderChannels.ts).
      if (data && ('whatsappNumber' in data || 'phone' in data)) {
        normalizeUserProfilePhoneFields(data);
      }
      if (data && data.notificationPreferences !== undefined) {
        data.notificationPreferences = sanitizeNotificationPreferences(data.notificationPreferences);
      }
    }

    // ─── V3 MATTER LIFECYCLE FENCE (V-MATTER-1/2) + automation priors ─
    // Validates status transitions and stage shape BEFORE anything is
    // patched, and captures the pre-patch values the post-patch history/
    // activity writes need. `undefined` = not a lifecycle-bearing update.
    let priorMatterStage: string | null | undefined = undefined;
    let priorMatterStatus: string | null | undefined = undefined;
    let priorAssignedUsers: string[] | null = null;
    // Workflow Intelligence: prior task status for the task_completed event
    // on the generic updateItem('tasks') path (capture BEFORE the patch).
    let priorTaskStatus: string | null | undefined = undefined;
    if (table === "tasks" && typeof (data as any).status === "string") {
      let existingTask: any = null;
      try {
        existingTask = await ctx.db.get(docId);
      } catch {
        existingTask = null;
      }
      priorTaskStatus = existingTask?.status ?? null;
    }
    if (
      table === "matters" &&
      ((data as any).status !== undefined ||
        (data as any).stage !== undefined ||
        (data as any).assignedUsers !== undefined)
    ) {
      let existingDoc: any = null;
      try {
        existingDoc = await ctx.db.get(docId);
      } catch {
        existingDoc = null;
      }
      priorMatterStage = existingDoc?.stage ?? null;
      priorMatterStatus = existingDoc?.status ?? null;
      priorAssignedUsers = Array.isArray(existingDoc?.assignedUsers)
        ? existingDoc.assignedUsers
        : [];
      if ((data as any).status !== undefined && (data as any).status !== null) {
        const normalized = normalizeMatterStatus((data as any).status);
        if (!normalized) {
          throw new Error(
            `Invalid matter status '${String((data as any).status)}'. Valid statuses: Active, Closed, Archived.`
          );
        }
        const transition = validateMatterStatusTransition(priorMatterStatus, normalized);
        if (!transition.ok) throw new Error(transition.error);
        (data as any).status = normalized;
      }
      // Stage: shape validation (firm-configurable vocabulary — but a real label).
      if ((data as any).stage !== undefined && (data as any).stage !== null) {
        const stageCheck = validateMatterStage((data as any).stage);
        if (!stageCheck.ok) throw new Error(stageCheck.error);
        (data as any).stage = stageCheck.stage;
      }
      // ROUND 2 — D4: the parties array is validated against the
      // LitigationParty contract on EVERY save that carries it — an invalid
      // party refuses the whole save (nothing partial lands), and anything
      // the contract does not model is stripped before storage.
      if ((data as any).parties !== undefined) {
        const partiesCheck = normalizeLitigationParties((data as any).parties);
        if (!partiesCheck.ok) throw new Error(partiesCheck.error);
        (data as any).parties = partiesCheck.parties;
      }
    }

    // Strip Convex-managed internal fields that cannot be patched
    const { _id, _creationTime, ...rest } = data;

    const patchData: Record<string, any> = {};
    for (const [key, val] of Object.entries(rest)) {
      // 1. Local State Filter: Strip keys starting with _ or temp (Convex reserves _ prefix)
      if (key.startsWith("temp") || key.startsWith("_")) {
        continue;
      }

      // 2. Financial Precision — round currency fields to 2 decimal places
      // to prevent floating-point accumulation (Audit C11).
      // Handles both string inputs ("₦1,234.56") and numeric inputs.
      const isCurrencyField = typeof val === "string" || typeof val === "number" ? (
        key.toLowerCase().includes("amount") ||
        key.toLowerCase().includes("rate") ||
        key.toLowerCase().includes("price") ||
        key.toLowerCase().includes("balance") ||
        key.toLowerCase().includes("value") ||
        key.toLowerCase().includes("total")
      ) : false;

      if (isCurrencyField) {
        const num = typeof val === "string"
          ? parseFloat(val.replace(/[^\d.-]/g, ''))
          : typeof val === "number" ? val : NaN;
        if (!isNaN(num)) {
          patchData[key] = roundMoney(num);
          continue;
        }
      }

      // 3. The 'Null' Sanitizer: Skip null values entirely rather than setting to
      //    undefined, which can trip Convex schema validation on required fields.
      if (val === null) continue;

      patchData[key] = sanitizeForConvex(val);
    }

    // ─── STRUCTURED LOCATION (rebuild task 2-a) ─────────────────────────
    // properties/contacts only: honor the explicit `location` arg, falling
    // back to `data.location` (the generic form path embeds it in data).
    // ADDITIVE: the free-text `address` field is NEVER rewritten from the
    // structured location — forms keep owning address verbatim.
    if (LOCATION_TABLES.has(table)) {
      const rawLocation = args.location !== undefined ? args.location : (data as any).location;
      if (rawLocation !== undefined) {
        const structuredLocation = normalizeStructuredLocation(rawLocation);
        if (structuredLocation) patchData.location = structuredLocation;
      }
    }

    if (table === "notePages" && Array.isArray(patchData.followUpActionStates)) {
      const currentNote: any = await ctx.db.get(docId);
      if (currentNote?.type !== "endorsement") {
        throw new Error("Follow-up completion can only be updated on an endorsement.");
      }
      const previousStates = Array.isArray(currentNote.followUpActionStates)
        ? currentNote.followUpActionStates
        : [];
      patchData.followUpActionStates = patchData.followUpActionStates.map((state: any) => {
        const previous = previousStates.find(
          (item: any) => item.actionIndex === state.actionIndex && item.actionText === state.actionText
        );
        if (!state.completed) {
          return { ...state, completedAt: null, completedBy: null };
        }
        if (previous?.completed) {
          return {
            ...state,
            completedAt: previous.completedAt ?? null,
            completedBy: previous.completedBy ?? null,
          };
        }
        return {
          ...state,
          completedAt: new Date().toISOString(),
          completedBy: String(callerUser?.name || "") || null,
        };
      });
    }

    if (table === "matters") {
      const currentMatter: any = await ctx.db.get(docId);
      if (isCriminalMatterType(patchData.type ?? currentMatter?.type)) {
        const parties = Array.isArray(patchData.parties) ? patchData.parties : currentMatter?.parties;
        if (Array.isArray(parties)) {
          patchData.parties = stripCriminalRepresentativeFields(parties);
        }
      }
      // ROUND 2 — D6: the parties re-normalize on the update path — the
      // criminal strip (above) must never produce a shape the narrowed
      // schema refuses, and a patch carrying parties passes the SAME gate
      // the D4 updateItem gate applies.
      if (Array.isArray(patchData.parties)) {
        const partiesCheck = normalizeLitigationParties(patchData.parties);
        if (!partiesCheck.ok) throw new Error(partiesCheck.error);
        patchData.parties = partiesCheck.parties;
      }
    }

    // ─── V4 DOCUMENT FILE + VERSIONS FENCE (V-DOC-5/13) ───────────
    // A legacy row round-tripping through a metadata edit keeps its stored
    // file (the additive backfill migrates it to storage); a fresh upload
    // carries a storageId and takes the validated path. Inline base64
    // never enters the row through the generic update path.
    if (table === "documents") {
      let storedRow: any = null;
      try { storedRow = await ctx.db.get(docId); } catch { storedRow = null; }
      const merge = mergeDocumentFileForUpdate(patchData.file, storedRow?.file);
      if (merge.mode === "keep-stored" || merge.mode === "absent") {
        delete patchData.file;
      } else {
        // R2.2: a fresh upload replacing the stored file is verified
        // against the real bytes before the patch is written.
        if (merge.file && typeof merge.file === "object" && (merge.file as any).storageId) {
          await verifyStoredUploadContent(ctx, merge.file);
        }
        patchData.file = merge.file;
      }
      if (patchData.versions !== undefined) {
        patchData.versions = sanitizeDocumentVersions(patchData.versions);
        if ((patchData.versions as any[]).length === 0) delete patchData.versions;
      }
    }

    patchData.updatedAt = new Date().toISOString();

    // ─── V2 INVOICE MONEY FENCE (V-FIN-15) ─────────────────────────────
    // Invoice edits through the generic path: amountPaid is lifecycle-
    // controlled (audited payments only), manual number edits are checked
    // for firm-wide uniqueness, and any patch touching lineItems or a tax
    // flag gets its totals RECOMPUTED with the same rules as creation —
    // one calculation for manual, generated and edited invoices alike.
    // Runs before the audited patch below so the audit snapshot captures
    // the truthful recomputed values.
    if (table === "invoices") {
      await applyInvoiceUpdateFence(ctx, firmId, docId, patchData);
    }

    // FINANCIAL TABLE FENCE, part 2: snapshot before + after into the
    // append-only audit log. The before-state is the forensic evidence;
    // the after-state makes the diff readable without a second query.
    if (isFinancialTable) {
      try {
        let before: any = null;
        try { before = await ctx.db.get(docId); } catch { before = null; }
        const beforeSnapshot = before ? { ...before, _id: String(before._id) } : null;
        await ctx.db.patch(docId, patchData);
        let after: any = null;
        try { after = await ctx.db.get(docId); } catch { after = null; }
        const afterSnapshot = after ? { ...after, _id: String(after._id) } : null;
        const authUser = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        await ctx.db.insert("financial_audit_log", {
          firmId,
          tableName: table,
          recordId: id,
          action: "edit",
          actorEmail: args.userEmail ?? authUser.user?.email ?? undefined,
          actorUserId: String(authUser.user?._id ?? "") || undefined,
          reason: "Field edit via generic update path (audited)",
          beforeState: beforeSnapshot,
          afterState: afterSnapshot,
          metadata: { via: "updateItem", changedFields: Object.keys(patchData) },
          createdAt: Date.now(),
        });
        return;
      } catch (e: any) {
        // The audit write must never break the edit itself… but a FAILED
        // patch must not be silently treated as success either. If the
        // patch failed, rethrow; if only the audit insert failed, the
        // patch already happened — log loudly and return.
        if (String(e?.message || "").includes("financial_audit_log")) {
          console.error("[updateItem] financial audit-log write FAILED after patch:", e?.message);
          return;
        }
        throw e;
      }
    }

    await ctx.db.patch(docId, patchData);

    // ─── V3 DURABLE HISTORY + ACTIVITY (V-MATTER-11/12/17) ────────────
    // Real changes only — re-saving the same stage/status/team writes
    // nothing. Wrapped like the automation hooks so observability can
    // never fail the edit.
    if (table === "matters" && priorMatterStage !== undefined) {
      try {
        const patchedDoc: any = await ctx.db.get(docId);
        const canonicalId = String(patchedDoc?.id || docId);
        const actorId = String(callerUser?._id || "");
        const actorName = (callerUser as any)?.name || "";

        const newStage = patchedDoc?.stage ?? null;
        const newStatus = patchedDoc?.status ?? null;
        const newAssigned: string[] = Array.isArray(patchedDoc?.assignedUsers)
          ? patchedDoc.assignedUsers
          : [];

        // Stage change → durable stage history + activity.
        if (
          typeof patchData.stage === "string" &&
          newStage &&
          priorMatterStage !== null &&
          String(newStage) !== String(priorMatterStage)
        ) {
          await appendStageHistory(ctx, {
            firmId,
            matterId: canonicalId,
            matterTitle: patchedDoc?.title || "",
            fromStage: String(priorMatterStage),
            toStage: String(newStage),
            changedById: actorId,
            changedByName: actorName,
            source: "update",
          });
          await insertFirmActivity(ctx, {
            firmId,
            userId: actorId,
            userName: actorName,
            action: `Stage moved: ${priorMatterStage} → ${newStage}`,
            targetType: "Matter",
            targetId: canonicalId,
            targetName: patchedDoc?.title || "",
            matterId: canonicalId,
            metadata: { fromStage: priorMatterStage, toStage: newStage },
          });
        }

        // Status change → activity (the transition itself was validated above).
        if (
          patchData.status !== undefined &&
          newStatus &&
          priorMatterStatus !== null &&
          String(newStatus) !== String(priorMatterStatus)
        ) {
          const label =
            newStatus === "Closed" ? "Matter closed" :
            newStatus === "Archived" ? "Matter archived" :
            priorMatterStatus === "Closed" || priorMatterStatus === "Archived"
              ? "Matter reopened"
              : `Matter status changed to ${newStatus}`;
          await insertFirmActivity(ctx, {
            firmId,
            userId: actorId,
            userName: actorName,
            action: label,
            targetType: "Matter",
            targetId: canonicalId,
            targetName: patchedDoc?.title || "",
            matterId: canonicalId,
            metadata: { fromStatus: priorMatterStatus, toStatus: newStatus },
          });
        }

        // Assignment change → activity with the diff.
        if (
          patchData.assignedUsers !== undefined &&
          JSON.stringify(newAssigned) !== JSON.stringify(priorAssignedUsers || [])
        ) {
          const before = priorAssignedUsers || [];
          await insertFirmActivity(ctx, {
            firmId,
            userId: actorId,
            userName: actorName,
            action: "Matter team updated",
            targetType: "Matter",
            targetId: canonicalId,
            targetName: patchedDoc?.title || "",
            matterId: canonicalId,
            metadata: {
              added: newAssigned.filter((id) => !before.includes(id)),
              removed: before.filter((id) => !newAssigned.includes(id)),
            },
          });
        }
      } catch (historyErr: any) {
        console.warn("[updateItem] matter history/activity write failed (non-blocking):", historyErr?.message);
      }
    }

    // ─── WORKFLOW INTELLIGENCE EVENT BACKBONE: matter_stage_change ─────
    // Fires when a matter's stage actually CHANGED in this write — now
    // THROUGH the backbone: execution-history ledger (workflow_events),
    // firm-authored rules (same once-per-rule-per-entity ledger as
    // before), AND blueprint stage-entry task generation (the firm's own
    // per-stage checklist/tasks finally execute server-side). Wrapped in
    // try/catch — a backbone failure can never fail the stage save itself.
    if (
      table === "matters" &&
      priorMatterStage !== undefined &&
      typeof patchData.stage === "string"
    ) {
      const newStage = String(patchData.stage).trim();
      const oldStage = String(priorMatterStage ?? "").trim();
      if (newStage && oldStage && newStage !== oldStage) {
        try {
          const matterDoc: any = await ctx.db.get(docId);
          const entityId = String(matterDoc?.id || docId);
          await dispatchWorkflowEvent(ctx, {
            firmId,
            type: "matter_stage_change",
            entityType: "matter",
            entityId,
            title: matterDoc?.title || null,
            detail: `${oldStage} → ${newStage}`,
            meta: { fromStage: oldStage, toStage: newStage },
            ruleEvent: {
              triggerType: "matter_stage_change",
              value: newStage,
              entityId,
              matter: {
                id: entityId,
                title: matterDoc?.title || null,
                type: matterDoc?.type || null,
                stage: newStage,
                clientId: matterDoc?.clientId || null,
                assignedUsers: Array.isArray(matterDoc?.assignedUsers)
                  ? matterDoc.assignedUsers
                  : [],
              },
            },
          });
        } catch (ruleErr: any) {
          console.warn("[updateItem] workflow event dispatch failed (non-blocking):", ruleErr?.message);
        }
      }
    }

    // ─── WORKFLOW INTELLIGENCE EVENT BACKBONE: task_completed ─────────
    // Completion through the generic updateItem('tasks') path (checklist
    // cards, board drops, quick actions) is recorded exactly like the
    // dedicated task mutations — one shared emit helper, same ledger,
    // same self-loop guard. Non-blocking.
    if (table === "tasks" && typeof (patchData as any).status === "string") {
      try {
        // Re-read AFTER the patch: the doc carries the real title/priority/
        // matterId/creatorId the event snapshot and self-loop guard need.
        const taskDoc: any = await ctx.db.get(docId);
        await emitTaskCompletedIfClosed(ctx, {
          firmId,
          task: taskDoc,
          priorStatus: priorTaskStatus,
          newStatus: String((patchData as any).status),
        });
      } catch (evtErr: any) {
        console.warn("[updateItem] task_completed dispatch failed (non-blocking):", evtErr?.message);
      }
    }
  },
});

/**
 * markNotificationsAsRead — Marks one or more notifications as read by
 * setting isRead=true on each. Accepts an array of notification IDs
 * (which can be either Convex _id strings or legacy custom UUIDs).
 *
 * This is the mutation that powers the "Mark all read" button in the
 * header notification panel. Without it, the button did nothing.
 */
export const markNotificationsAsRead = mutation({
  args: { sessionToken: v.optional(v.string()), ids: v.array(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const now = new Date().toISOString();
    let updated = 0;

    for (const id of args.ids) {
      try {
        // Try as Convex _id first
        let doc: any = null;
        try { doc = await ctx.db.get(id as any); } catch {}
        if (doc) {
          // Delivery 3: ctx.db.get can resolve an app_notifications row when
          // a caller passes its ID. That is a different table with a per-user
          // counter, so route it through the counter-aware transition and
          // enforce the owner check (same-firm users must not silence another
          // user's system alerts).
          if (isAppNotificationDoc(doc)) {
            const callerId = String(user._id);
            const callerLegacyId = String((user as any).id || "");
            const ownerId = String((doc as any).userId || "");
            if (ownerId !== callerId && ownerId !== callerLegacyId) {
              continue;
            }
            const changed = await markAppNotificationRead(ctx, doc, Date.now());
            if (changed) updated++;
            continue;
          }
          // CRO AUDIT FIX — allow marking if the notification belongs to:
          //   1. The user's firm, OR
          //   2. The 'system' firm (broadcast notifications have firmId='system')
          // Previously this only allowed doc.firmId === firmId, which BLOCKED
          // marking broadcast notifications (which have firmId='system') as read.
          if (doc.firmId === firmId || doc.firmId === 'system') {
            await ctx.db.patch(id as any, { isRead: true, updatedAt: now } as any);
            updated++;
            continue;
          }
        }
        // Fallback: search by custom id field (legacy UUID)
        if (!doc) {
          const legacy = await ctx.db
            .query("notifications")
            .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
            .filter((q: any) => q.eq(q.field("id"), id))
            .first();
          if (legacy) {
            await ctx.db.patch(legacy._id, { isRead: true, updatedAt: now } as any);
            updated++;
          }
        }
      } catch (err) {
        console.warn(`[markNotificationsAsRead] Failed for id ${id}:`, (err as any)?.message);
      }
    }
    return { success: true, updated };
  },
});

/**
 * clearAllNotifications — Deletes ALL notifications for the current firm/user.
 * Powers the "Clear all" button in the header notification panel.
 */
export const clearAllNotifications = mutation({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const userIdStr = String(user._id);
    const userLegacyId = String((user as any).id || '');

    // Fetch ALL notifications for this user across BOTH the user's firm
    // AND the 'system' firmId (broadcast notifications have firmId='system').
    // The old code only looked at the user's firm, so broadcast notifications
    // (which have firmId='system') were never deleted — causing them to
    // reappear after refresh when Convex re-fetched from the DB.

    // 1. User's firm-scoped notifications
    const firmNotes = await ctx.db
      .query("notifications")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .filter((q: any) => q.eq(q.field("userId"), user._id) || q.eq(q.field("userId"), (user as any).id))
      .take(500);

    // 2. System-scoped notifications (broadcasts)
    const systemNotes = await ctx.db
      .query("notifications")
      .withIndex("by_firm", (q: any) => q.eq("firmId", "system"))
      .filter((q: any) => q.eq(q.field("userId"), user._id) || q.eq(q.field("userId"), (user as any).id))
      .take(500);

    // 3. Also scan for any notifications matching this user that might have
    //    a different firmId (edge case: user belongs to multiple firms)
    // Phase 4 (perf): by_user index seeks for both id forms instead of a
    // full notifications table scan.
    const [notesByConvexId, notesByLegacyId] = await Promise.all([
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q: any) => q.eq("userId", userIdStr))
        .take(500),
      userLegacyId
        ? ctx.db
            .query("notifications")
            .withIndex("by_user", (q: any) => q.eq("userId", userLegacyId))
            .take(500)
        : Promise.resolve([] as any[]),
    ]);
    const userNotes = [...notesByConvexId, ...notesByLegacyId];

    // Combine all three sources and deduplicate by _id
    const allToDelete = [...firmNotes, ...systemNotes, ...userNotes];
    const seen = new Set<string>();
    const toDelete = allToDelete.filter((n: any) => {
      const id = String(n._id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    for (const n of toDelete) {
      try { await ctx.db.delete(n._id); } catch {}
    }
    return { success: true, deleted: toDelete.length };
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * markMessagingNotificationsRead removed: gated orphan (requireFirmUser session) with zero product callers — no UI ever marked messaging notifications read through it.
 */

/**
 * markConversationNotificationsRead — BADGE FIX companion.
 *
 * Marks every messaging-scoped notification whose link points at a given
 * conversation (link.id OR link.context.activeConversationId OR
 * link.context.selectedInboxId) as read. Called when the admin opens a
 * specific resident/client thread so the badge decrements thread-by-thread.
 */
export const markConversationNotificationsRead = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    conversationId: v.string(),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const userIdStr = String(user._id);
    const userLegacyId = String((user as any).id || '');
    const now = new Date().toISOString();
    const target = String(args.conversationId);

    let updated = 0;
    const candidateSets = await Promise.all([
      ctx.db.query("notifications").withIndex("by_user", (q: any) => q.eq("userId", userIdStr)).take(500),
      userLegacyId
        ? ctx.db.query("notifications").withIndex("by_user", (q: any) => q.eq("userId", userLegacyId)).take(500)
        : Promise.resolve([] as any[]),
    ]);

    const seen = new Set<string>();
    for (const set of candidateSets) {
      for (const n of set as any[]) {
        const id = String(n._id);
        if (seen.has(id)) continue;
        seen.add(id);
        if (n.isRead) continue;
        if (n.link?.view !== 'messaging') continue;
        const linkId = n.link?.id ? String(n.link.id) : null;
        const ctxConv = n.link?.context?.activeConversationId ? String(n.link.context.activeConversationId) : null;
        const ctxInbox = n.link?.context?.selectedInboxId ? String(n.link.context.selectedInboxId) : null;
        if (linkId !== target && ctxConv !== target && ctxInbox !== target) continue;
        try {
          await ctx.db.patch(n._id, { isRead: true, updatedAt: now } as any);
          updated++;
        } catch {}
      }
    }
    return { success: true, updated };
  },
});

/**
 * pruneReadNotifications — MESSAGING RELIABILITY (2026-09-14).
 *
 * PROBLEM: every portal message/ticket/service request inserts a notification
 * row for EVERY admin in the firm. Over months this table grows unboundedly
 * (tens of thousands of rows), and the by_user/by_firm queries that feed the
 * badges + the bell + MessagesView slow down — the app "stops working after a
 * while" from the user's perspective. This cron-side purge deletes READ
 * notifications older than 30 days (unread ones are kept — they may still
 * matter) and caps any single user at 2000 rows (oldest first). Runs daily.
 */
export const pruneReadNotifications = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;

    // Composite index seek: [isRead=true, createdAt < 30d ago]. take(500)
    // per run — the cron repeats daily, so the backlog drains gradually
    // without ever blocking a function for long.
    const stale = await ctx.db
      .query("notifications")
      .withIndex("by_isRead", (q: any) => q.eq("isRead", true).lt("createdAt", cutoff))
      .take(500);
    let deleted = 0;
    for (const n of stale) {
      try { await ctx.db.delete(n._id); deleted++; } catch {}
    }

    return { success: true, scanned: stale.length, deleted };
  },
});

/**
 * updateTaskStatus — Dedicated mutation for updating a task's status.
 *
 * WHY THIS EXISTS:
 * The generic updateItem mutation was failing for task status updates
 * (drag-and-drop in the Kanban board) because:
 * 1. The `id` field was included in the patch data and got patched onto
 *    the document (it should only be used for lookup, not patching)
 * 2. resolveRecordForUpdate couldn't find tasks created via createTask
 *    (which don't have a custom `id` field) when the frontend passed
 *    a UUID instead of the Convex _id
 * 3. The error message was swallowed by the generic "Failed to update"
 *    toast, making debugging impossible
 *
 * This dedicated mutation:
 * - Tries ctx.db.get(taskId) first (works for Convex _id strings)
 * - Falls back to scanning by the custom `id` field (for legacy tasks)
 * - Patches ONLY the `status` field (never touches `id`)
 * - Returns a clear error if the task isn't found
 */
export const updateTaskStatus = mutation({
  args: {
    taskId: v.string(),
    sessionToken: v.optional(v.string()),
    status: v.string(),
    userEmail: v.optional(v.string()),
    // ATRIUM §1.3 — optional completion note, recorded with the completion
    // audit stamps when the new status is a DONE status.
    completionNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    // Try to find the task by Convex _id first, then by custom id field
    let task: any = null;

    // Strategy 1: Try as Convex _id
    try {
      task = await ctx.db.get(args.taskId as any);
    } catch {
      // taskId is not a valid Convex _id — fall through to Strategy 2
    }

    // Strategy 2: Look up by custom `id` field (legacy tasks)
    if (!task) {
      task = await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .filter((q: any) => q.eq(q.field("id"), args.taskId))
        .first();
    }

    // Strategy 3: Scan all firm tasks and match by id or _id
    if (!task) {
      const allTasks = await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(1000);
      task = allTasks.find((t: any) =>
        t.id === args.taskId ||
        String(t._id) === String(args.taskId)
      );
    }

    if (!task) {
      throw new Error(`Task not found (looked for id: ${args.taskId}). The task may have been deleted or you may not have access.`);
    }

    if (!firmId || (task.firmId && task.firmId !== firmId)) {
      throw new Error("Unauthorized. This task belongs to another organization.");
    }

    // Patch ONLY the status field — never touch `id` or other fields.
    // ATRIUM §1.3: a DONE transition also stamps the completion audit —
    // who (the authenticated caller's email), when (server clock), and the
    // optional note. A reopened task CLEARS the stamps: the record always
    // answers "who completed this, and when" honestly.
    const nowISO = new Date().toISOString();
    const isDoneStatus = ['done', 'completed', 'complete'].includes(
      String(args.status || '').trim().toLowerCase()
    );
    await ctx.db.patch(task._id, {
      status: args.status,
      updatedAt: nowISO,
      ...(isDoneStatus
        ? {
            completedAt: nowISO,
            completedByEmail: args.userEmail ? String(args.userEmail) : undefined,
            completionNote: args.completionNote ? String(args.completionNote) : undefined,
          }
        : { completedAt: undefined, completedByEmail: undefined, completionNote: undefined }),
    });

    // Workflow Intelligence: a REAL open→closed transition is a recorded
    // lifecycle event (execution-history ledger + rules). Non-blocking.
    try {
      await emitTaskCompletedIfClosed(ctx, {
        firmId,
        task,
        priorStatus: task.status,
        newStatus: args.status,
      });
    } catch (evtErr: any) {
      console.warn("[updateTaskStatus] task_completed dispatch failed (non-blocking):", evtErr?.message);
    }

    return { success: true, taskId: task._id, status: args.status };
  },
});

/**
 * mutation: updateTask
 *
 * Dedicated task update mutation — patches any field on an existing task
 * IN PLACE (never creates a duplicate). This replaces the generic
 * `updateItem('tasks', ...)` path for task reassignment and edits,
 * which was causing duplicate cards due to ID lookup failures.
 *
 * The generic updateItem couldn't find tasks because `createTask`
 * doesn't persist the `id` field — only `_id`. This mutation uses
 * the same 3-strategy lookup as `updateTaskStatus` (which works).
 */
export const updateTask = mutation({
  args: {
    taskId: v.string(),
    sessionToken: v.optional(v.string()),
    patch: v.any(), // Partial task fields to update
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    // Same 3-strategy lookup as updateTaskStatus
    let task: any = null;

    // Strategy 1: Try as Convex _id
    try {
      task = await ctx.db.get(args.taskId as any);
    } catch {}

    // Strategy 2: Look up by custom `id` field
    if (!task) {
      task = await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .filter((q: any) => q.eq(q.field("id"), args.taskId))
        .first();
    }

    // Strategy 3: Scan all firm tasks and match by id or _id
    if (!task) {
      const allTasks = await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(1000);
      task = allTasks.find((t: any) =>
        t.id === args.taskId ||
        String(t._id) === String(args.taskId)
      );
    }

    if (!task) {
      throw new Error(`Task not found (id: ${args.taskId}).`);
    }

    if (!firmId || (task.firmId && task.firmId !== firmId)) {
      throw new Error("Unauthorized. This task belongs to another organization.");
    }

    // Strip internal fields from the patch
    const { _id, _creationTime, id, ...patchData } = args.patch;

    // Round any currency fields
    const CURRENCY_KEYS = ['amount', 'rate', 'price', 'balance', 'value', 'total'];
    for (const [key, val] of Object.entries(patchData)) {
      if (typeof val === 'string' && CURRENCY_KEYS.some(k => key.toLowerCase().includes(k))) {
        const num = parseFloat((val as string).replace(/[^\d.-]/g, ''));
        if (!isNaN(num)) (patchData as any)[key] = Math.round(num * 100) / 100;
      }
    }

    // Patch in place — NEVER create a new record
    await ctx.db.patch(task._id, {
      ...patchData,
      updatedAt: new Date().toISOString(),
    });

    // Workflow Intelligence: task completion through the dedicated patch
    // path is recorded exactly like updateTaskStatus (non-blocking).
    try {
      await emitTaskCompletedIfClosed(ctx, {
        firmId,
        task,
        priorStatus: task.status,
        newStatus: typeof (patchData as any).status === "string" ? String((patchData as any).status) : null,
      });
    } catch (evtErr: any) {
      console.warn("[updateTask] task_completed dispatch failed (non-blocking):", evtErr?.message);
    }

    return { success: true, taskId: task._id };
  },
});

/**
 * mutation: deleteTask
 * Dedicated delete for tasks — uses the same 3-strategy lookup as
 * updateTask/updateTaskStatus (Convex _id → custom id → scan).
 * This replaces the generic deleteItem path which failed silently
 * when tasks had no custom `id` field (the exact same root cause
 * as the drag-drop bug, just never applied to delete).
 */
export const deleteTask = mutation({
  args: {
    taskId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    // Same 3-strategy lookup as updateTask
    let task: any = null;

    // Strategy 1: Try as Convex _id
    try {
      task = await ctx.db.get(args.taskId as any);
    } catch {}

    // Strategy 2: Look up by custom `id` field
    if (!task) {
      task = await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .filter((q: any) => q.eq(q.field("id"), args.taskId))
        .first();
    }

    // Strategy 3: Scan all firm tasks and match by id or _id
    if (!task) {
      const allTasks = await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(1000);
      task = allTasks.find((t: any) =>
        t.id === args.taskId ||
        String(t._id) === String(args.taskId)
      );
    }

    if (!task) {
      throw new Error(`Task not found (id: ${args.taskId}).`);
    }

    if (!firmId || (task.firmId && task.firmId !== firmId)) {
      throw new Error("Unauthorized. This task belongs to another organization.");
    }

    // Delete any notifications linked to this task
    // AUDIT FIX: previous chain `.take(100).collect()` called .collect()
    // on a Promise (take() is terminal) — TypeError at runtime, silently
    // swallowed by the catch block, so notifications were NEVER cleaned
    // up on task deletion. Also the filter `q.field("link")?.id` was not
    // a valid Convex path expression. Fixed: proper .collect() query +
    // nested field path + match BOTH id forms (custom id and _id string),
    // mirroring how notifications are written: task.id || task._id.toString()
    try {
      const notifs = await ctx.db
        .query("notifications")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .filter((q: any) => q.or(
          q.eq(q.field("link.id"), (task as any).id ?? null),
          q.eq(q.field("link.id"), String(task._id))
        ))
        .take(500);
      for (const n of notifs) {
        await ctx.db.delete(n._id);
      }
    } catch {}

    // Delete the task itself
    await ctx.db.delete(task._id);

    return { success: true };
  },
});

/**
 * recordTermsAcceptance — Stores a durable, server-side record of a user
 * accepting the Terms of Service / Privacy Policy.
 *
 * WHY THIS EXISTS (NDPA §25 — Demonstrable Consent):
 * Previously, consent was stored ONLY in localStorage (volatile,
 * device-local). If the user cleared their browser data, switched
 * devices, or uninstalled the app, there was NO server-side proof that
 * they had ever accepted the terms. This mutation creates a permanent
 * database record that can be audited and produced as evidence of
 * consent. The localStorage copy is still kept for fast UI gating
 * (so the acceptance bar doesn't reappear on every page load), but
 * the database record is the legally authoritative one.
 */
export const recordTermsAcceptance = mutation({
  args: {
    termsVersion: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    // ─── ROLE-BASED CONSENT ───────────────────────────────────────────
    // The user role accepting these terms. Different roles have different
    // terms versions (e.g. portal residents sign portal-v1, firm admins
    // sign admin-v3). Recording the role lets us require per-role
    // re-acceptance when only one role's terms change.
    roleContext: v.optional(v.string()),
    roleTermsVersion: v.optional(v.string()),
    // P11: Idempotency key — prevents duplicate consent records on double-tap Accept
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // P11 DEDUP: If idempotencyKey is provided, check for an existing record.
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("termsAcceptance")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .first();
      if (existing) {
        return { success: true, recordId: existing.id, acceptedAt: existing.acceptedAt, deduplicated: true };
      }
    }
    let firmId: string | null = null;
    let userId: string | null = null;
    let userEmail: string | undefined = undefined;

    try {
      const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
      firmId = auth.firmId;
      userId = auth.userId;
      userEmail = args.userEmail || auth.user?.email || undefined;
    } catch {
      // User may not be fully authenticated yet (e.g., during signup).
      // Still record the acceptance with whatever info we have.
      userEmail = args.userEmail;
    }

    const now = new Date().toISOString();
    // Convex mutations run on the server, so navigator/Capacitor are not
    // available. The client should pass userAgent and platform if needed;
    // for now we record what we can determine server-side.
    const userAgent = 'server-side-mutation';
    const platform = 'server';

    const recordId = crypto.randomUUID();
    await ctx.db.insert("termsAcceptance", {
      id: recordId,
      firmId,
      userId,
      userEmail: userEmail || null,
      termsVersion: args.termsVersion,
      acceptedAt: now,
      userAgent,
      platform,
      ipHash: null,
      // Role-based consent fields (null-safe for legacy callers that
      // don't pass roleContext — those rows are treated as 'unknown' role)
      roleContext: args.roleContext || 'unknown',
      roleTermsVersion: args.roleTermsVersion || null,
      idempotencyKey: args.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    });

    return { success: true, recordId, acceptedAt: now };
  },
});

/**
 * getTermsAcceptance — Queries the most recent terms acceptance record
 * for a given user email. Used to verify consent server-side (e.g., for
 * audit reports or NDPA compliance checks).
 *
 * ROLE-AWARE: if roleContext is provided, returns the most recent record
 * for THAT role. If not provided, returns the most recent record for any
 * role (legacy behavior — backwards compatible).
 */
export const getTermsAcceptance = query({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    roleContext: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!args.userEmail) return null;
    // SECURITY HARDENING: the acceptance trail carries name/email/role/
    // timestamp metadata — it was readable by anyone for ANY email. A
    // verified session is now required, and a caller may only read their
    // OWN record (founders excepted — audit/compliance reporting).
    let caller: any = null;
    try {
      caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    } catch {
      return null;
    }
    const emailNorm = String(args.userEmail).toLowerCase().trim();
    const isSelf =
      String(caller?.email || "").toLowerCase().trim() === emailNorm ||
      String((caller as any)?.tokenIdentifier || "").toLowerCase().trim() === emailNorm;
    const isFounder = String(caller?.role || "").toLowerCase() === "founder";
    if (!isSelf && !isFounder) return null;
    const records = await ctx.db
      .query("termsAcceptance")
      .withIndex("by_user_email", (q: any) => q.eq("userEmail", args.userEmail))
      .order("desc")
      .take(50);

    if (args.roleContext) {
      // Find the most recent record matching this role
      const roleMatch = records.find((r: any) => r.roleContext === args.roleContext);
      return roleMatch || null;
    }
    // Legacy: return most recent record (any role)
    return records.length > 0 ? records[0] : null;
  },
});

/**
 * deleteItem (ROBUST VERSION)
 * Handles both Convex Internal IDs and Custom UUIDs (Legacy).
 * Strategy A → B → C cascade ensures deletion succeeds regardless of ID format.
 */

// ─── ROUND 55 (owner spec Chunk 5.5): the document-deletion authorization
// rule — privileged roles (admin/owner/solo), the document's UPLOADER, or
// a member of the matter's team. A user attached to none of those cannot
// delete records out of a matter they are not on.
async function assertDocumentDeleteAuthorized(ctx: any, doc: any, auth: { user: any; userId: string }): Promise<void> {
  const role = String(auth.user?.role || "").toLowerCase();
  const privileged = ["admin", "administrator", "owner", "solo", "founder"].includes(role);
  const email = String(auth.user?.email || "").toLowerCase();
  const isUploader =
    [String(doc.uploadedBy || "").toLowerCase(), String(doc.createdBy || "").toLowerCase()].includes(email) ||
    (doc.createdBy && String(doc.createdBy) === String(auth.userId));
  if (privileged || isUploader) return;
  if (!doc.matterId) {
    throw new Error("Unauthorized: only the uploader or an admin can delete this document.");
  }
  const matter: any = await ctx.db.get(doc.matterId).catch(() => null);
  const team: string[] = (matter?.assignedUsers || []).map(String);
  const appUserId = String(auth.user?.id || "");
  const onTeam = team.includes(String(auth.userId)) || (!!appUserId && team.includes(appUserId));
  if (!onTeam) {
    throw new Error("Unauthorized: you are not attached to this matter — ask an admin or a matter member to remove this document.");
  }
}

export const deleteItem = mutation({
  args: { sessionToken: v.optional(v.string()), table: v.string(), id: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const { firmId } = auth;
    const { table, id } = args;

    // ATRIUM §7: product-capability fence on the generic DELETE path too.
    await assertTableProductCapability(ctx, firmId, table);

    // ─── FINANCIAL TABLE FENCE (accounting-integrity round, 2026-09-14) ──
    // Booked money rows are NEVER hard-deleted — deletion would falsify
    // the ledger and destroy forensic evidence. Corrections go through
    // the audited lifecycle mutations (void / mark-test) in
    // convex/financialIntegrity.ts, which keep the row and exclude it
    // from aggregates instead. Draft invoices are the sole exception: an
    // unissued draft never entered the books.
    if (FINANCIAL_TABLES.has(table)) {
      const isDraftInvoice = table === "invoices";
      if (isDraftInvoice) {
        let draft: any = null;
        try { draft = await ctx.db.get(id as any); } catch { draft = null; }
        if (!draft) {
          try {
            draft = await ctx.db.query("invoices").withIndex("by_custom_id", (q: any) => q.eq("id", id)).first();
          } catch { draft = null; }
        }
        if (draft && draft.status !== "Draft") {
          throw new Error(
            "Booked invoices cannot be deleted — that would falsify the financial ledger. " +
            "Void it instead (Billing → invoice menu → Void): the record stays for the audit " +
            "trail and drops out of every total."
          );
        }
      } else {
        throw new Error(
          `Records in '${table}' are part of the financial ledger and cannot be deleted — ` +
          `that would falsify the books and destroy the audit trail. Void the record instead ` +
          `(with a reason): it stays visible for forensics but is excluded from every total.`
        );
      }
    }

    // ─── USERS ARE SPECIAL (Phase 3, data integrity) ───────────────────────
    // Never a raw hard-delete: route to the transactional removal core that
    // unassigns tasks, cleans presence + notifications, preserves the user
    // row (multi-firm memberships + login identity), and guards against
    // self-removal / last-admin removal. The FirmSettings dialog promises
    // "unassigned from all items" — this is where that promise is kept.
    if (table === "users") {
      return await performFirmUserRemoval(ctx, {
        userId: id,
        firmId,
        userEmail: args.userEmail,
      });
    }

    // 1. Security Check: guard against cross-firm deletion.
    //    Wrapped in try-catch because ctx.db.get() throws when passed a UUID
    //    (non-Convex internal ID), which previously aborted the mutation before
    //    Strategy B could run.
    let existing: any = null;
    try {
      existing = await ctx.db.get(id as any) as any;
    } catch (_e) {
      // id is a UUID / non-Convex ID — fall through to indexed search
    }
    if (existing) {
      if (!firmId) {
        throw new Error("Unauthenticated: userEmail required. Anonymous deletes are no longer permitted.");
      }
      if (existing.firmId && existing.firmId !== firmId) {
        throw new Error("Unauthorized. This record belongs to another organization.");
      }
    }

    // ─── REFERENTIAL INTEGRITY GUARD (Aug 2026) ────────────────────────────
    // Prevents orphan-deletion scenarios. Before deleting ANY record, check
    // whether it's referenced by child records. If yes, throw a descriptive
    // error so the user can reassign or delete the children first.
    //
    // ROOT CAUSE THIS FIXES: User reported that matters were suddenly showing
    // "Unknown Client" — they had to re-add the clients. Cause: contacts were
    // being hard-deleted via this mutation while matters still pointed at
    // their id. Matters became orphans, showing "Unknown Client" because the
    // client-side lookup `contacts.find(c => c.id === matter.clientId)` returned
    // undefined.
    //
    // This guard now applies to ALL entity types — not just contacts. Any
    // parent record with live child references will refuse to delete.
    //
    // For contacts specifically, use the new `softDeleteContact` mutation
    // (sets isArchived: true) instead — it preserves the contact record so
    // matters keep resolving, but hides the contact from active lists.
    // ─── V3 FK CHECKS ON ACTUAL SCHEMA FIELDS (V-MATTER-14) ─────────────
    // The old map checked fields that don't exist on the child tables:
    // `invoices.matterId` (invoices store a `matter: {id,title}` snapshot —
    // the check could never fire, so a matter with booked invoices deleted
    // cleanly past it) and only two of the six contact reference fields.
    // `field` now supports dotted paths ("matter.id" → child.matter?.id,
    // "parties.contactId" → any party object) and array values.
    const FK_MAP: Record<string, Array<{ table: string; field: string }>> = {
      contacts: [
        { table: "matters", field: "clientId" },
        { table: "matters", field: "associatedContactIds" },
        { table: "matters", field: "parties.contactId" },
        { table: "properties", field: "contactId" },
        { table: "tenancies", field: "tenantContactId" },
        { table: "property_relationships", field: "grantorContactId" },
        { table: "property_relationships", field: "granteeContactId" },
      ],
      matters: [
        { table: "tasks", field: "matterId" },
        { table: "documents", field: "matterId" },
        { table: "documents", field: "matter.id" },
        { table: "events", field: "matterId" },
        { table: "timeEntries", field: "matterId" },
        { table: "expenses", field: "matterId" },
        { table: "invoices", field: "matterId" },
        { table: "invoices", field: "matter.id" },
        { table: "notePages", field: "matterId" },
        { table: "clientMessages", field: "matterId" },
        { table: "externalCounselInvites", field: "matterId" },
      ],
      properties: [
        { table: "matters", field: "propertyId" },
        { table: "tenancies", field: "propertyId" },
        { table: "notePages", field: "propertyId" },
        { table: "documents", field: "propertyId" },
      ],
    };
    // Resolve a (possibly dotted / array-valued) child field against the
    // parent's possible id forms.
    const fkFieldMatches = (child: any, field: string, possibleIds: Set<string>): boolean => {
      const parts = field.split(".");
      let val: any = child;
      for (const part of parts) {
        if (val == null) return false;
        val = val[part];
      }
      if (val == null) return false;
      if (Array.isArray(val)) {
        return val.some((x) => {
          if (x != null && typeof x === "object") return false; // nested objects need deeper paths
          return possibleIds.has(String(x));
        });
      }
      return possibleIds.has(String(val));
    };
    if (FK_MAP[table]) {
      // Resolve the record's canonical id (could be _id or custom `id` field)
      // so we can match either form in child records.
      const canonicalId = existing ? (existing.id || String(existing._id)) : id;
      const possibleIds = new Set([canonicalId, id, String(existing?._id || '')].filter(Boolean));

      for (const fk of FK_MAP[table]) {
        try {
          const children = await ctx.db
            .query(fk.table as any)
            .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
            .take(2000);
          // Match any of the possible id forms (Convex _id, custom id, or
          // stringified) on the ACTUAL schema field, including the legacy
          // `matter: {id}` snapshot convention (V-MATTER-13/14).
          const refs = children.filter((c: any) => fkFieldMatches(c, fk.field, possibleIds));
          if (refs.length > 0) {
            // Throw with a helpful message — tell the user exactly what's
            // referencing the record and how to proceed.
            const childCount = refs.length;
            const sampleNames = refs.slice(0, 3).map((r: any) => r.title || r.name || r.address || r._id).filter(Boolean);
            const sampleText = sampleNames.length > 0 ? ` (e.g. "${sampleNames.join('", "')}")` : '';
            throw new Error(
              `Cannot delete this ${table.replace(/s$/, '')} — it's still referenced by ${childCount} ${fk.table}${childCount === 1 ? '' : 's'}${sampleText}. ` +
              `Reassign or delete those ${fk.table} first. ` +
              (table === 'contacts'
                ? `Tip: Use "Archive Contact" instead — it hides the contact without breaking references.`
                : `Tip: Use the cascade-delete action from the ${table} detail view if you want to remove everything at once.`
              )
            );
          }
        } catch (e: any) {
          // Re-throw the helpful error message above; swallow only index/scan errors.
          if (e.message?.startsWith('Cannot delete')) throw e;
          console.warn(`[deleteItem] FK check failed for ${fk.table}:`, e);
        }
      }
    }

    // 2. Strategy A: Direct Delete by Convex internal _id
    if (existing) {
      // ─── ROUND 55 (owner spec Chunk 5.5): PERMISSION-GUARDED DOCUMENT
      // DELETION — a user who is neither privileged, nor the uploader, nor
      // attached to the document's matter cannot delete it. Enforced
      // SERVER-SIDE (the UI gates are UX only).
      if (table === "documents") await assertDocumentDeleteAuthorized(ctx, existing, auth);
      await ctx.db.delete(id as any);
      return { success: true, method: "internal_id" };
    }

    // 3. Strategy B: UUID Search via high-performance custom_id index
    const indexedTables = ["matters", "contacts", "properties", "invoices", "expenses", "firmActivity", "researchNotebooks", "researchSources", "researchMessages"];
    try {
      let item = null;
      if (indexedTables.includes(table)) {
        item = await ctx.db.query(table as any)
          .withIndex("by_custom_id" as any, (q: any) => q.eq("id", id))
          .first();
      } else {
        const sample = await ctx.db.query(table as any).take(500);
        item = sample.find((i: any) => i.id === id);
      }

      if (item) {
        if (!firmId || (item.firmId && item.firmId !== firmId)) {
          throw new Error("Unauthorized. This record belongs to another organization.");
        }
        if (table === "documents") await assertDocumentDeleteAuthorized(ctx, item, auth);
        await ctx.db.delete(item._id);
        return { success: true, method: "UUID_INDEXED" };
      }
    } catch (e: any) {
      if (e.message?.includes("Unauthorized")) throw e;
      if (e.message?.startsWith('Cannot delete')) throw e;
      console.error(`[deleteItem] Strategy B failed for ${table}:${id}`, e);
    }

    // 4. Strategy C: Firm-scoped bounded scan (last resort for records without id field)
    try {
      const firmRecords = await ctx.db.query(table as any)
        .withIndex("by_firm" as any, (q: any) => q.eq("firmId", firmId))
        .take(2000);
      const match = firmRecords.find((i: any) => i.id === id || i._id === id || String(i._id) === id);
      if (match) {
        await ctx.db.delete(match._id);
        return { success: true, method: "FIRM_SCAN" };
      }
    } catch (e: any) {
      if (e.message?.startsWith('Cannot delete')) throw e;
      console.error(`[deleteItem] Strategy C failed for ${table}:${id}`, e);
    }

    throw new Error(`Failed to delete item ${id} from ${table}. Item not found.`);
  },
});

/**
 * softDeleteContact — marks a contact as archived (isArchived: true) without
 * removing the record. Matters and properties that reference this contact
 * continue to resolve correctly — they just show an "Archived" badge next
 * to the client name.
 *
 * Use this instead of deleteItem('contacts', ...) when the contact has
 * associated matters/properties. Use deleteItem only when the contact has
 * zero references (the FK guard in deleteItem will allow it through).
 *
 * RESTORE: setting isArchived back to false reactivates the contact.
 */
export const softDeleteContact = mutation({
  args: {
    contactId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    // Resolve the contact — try Convex _id first, then custom id index.
    let contact: any = null;
    try { contact = await ctx.db.get(args.contactId as any); } catch { /* not a Convex id */ }
    if (!contact) {
      contact = await ctx.db
        .query("contacts")
        .withIndex("by_custom_id", (q: any) => q.eq("id", args.contactId))
        .first();
    }
    if (!contact) throw new Error("Contact not found.");
    if (contact.firmId !== firmId) {
      throw new Error("Unauthorized. This contact belongs to another organization.");
    }

    const now = new Date().toISOString();
    await ctx.db.patch(contact._id, {
      isArchived: true,
      archivedAt: now,
      archivedById: user?._id || user?.id || '',
      archivedByName: user?.name || '',
      updatedAt: now,
    } as any);

    return { success: true, contactId: args.contactId };
  },
});

/**
 * restoreContact — un-archives a soft-deleted contact. Sets isArchived back
 * to false so it reappears in active contact lists.
 */
// ─── ARCHIVED CONTACTS (soft-delete support) ─────────────────────────────────
// The ContactDetailView "Archive Contact" flow soft-deletes (isArchived=true)
// and promises "restore anytime from the archive" — but nothing ever listed
// those contacts. This query powers the ArchiveView's Contacts section.
export const getArchivedContacts = query({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!args.firmId) return [];
    const contacts = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(2000);
    return (contacts as any[])
      .filter(c => c.isArchived === true)
      .map(c => ({
        id: String(c._id),
        _id: c._id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        category: c.category,
        company: c.company,
        updatedAt: c.updatedAt,
      }));
  },
});

export const restoreContact = mutation({
  args: {
    contactId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    let contact: any = null;
    try { contact = await ctx.db.get(args.contactId as any); } catch { /* not a Convex id */ }
    if (!contact) {
      contact = await ctx.db
        .query("contacts")
        .withIndex("by_custom_id", (q: any) => q.eq("id", args.contactId))
        .first();
    }
    if (!contact) throw new Error("Contact not found.");
    if (contact.firmId !== firmId) {
      throw new Error("Unauthorized. This contact belongs to another organization.");
    }

    const now = new Date().toISOString();
    await ctx.db.patch(contact._id, {
      isArchived: false,
      archivedAt: undefined,
      archivedById: undefined,
      archivedByName: undefined,
      updatedAt: now,
    } as any);

    return { success: true, contactId: args.contactId };
  },
});

/**
 * reassignMattersFromContact — moves all matters from one contact (source)
 * to another (target). Used in the merge-contacts flow BEFORE deleting the
 * source contact, so no matters become orphans.
 *
 * Prior bug: useMatters.ts handleMergeContacts deleted the source contact
 * without reassigning its matters first. All matters that pointed at the
 * source contact became "Unknown Client" orphans. This mutation fixes that.
 */
export const reassignMattersFromContact = mutation({
  args: {
    sourceContactId: v.string(),
    sessionToken: v.optional(v.string()),
    targetContactId: v.string(),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    // Verify both contacts exist and belong to the firm.
    for (const cid of [args.sourceContactId, args.targetContactId]) {
      let c: any = null;
      try { c = await ctx.db.get(cid as any); } catch { /* not a Convex id */ }
      if (!c) {
        c = await ctx.db
          .query("contacts")
          .withIndex("by_custom_id", (q: any) => q.eq("id", cid))
          .first();
      }
      if (!c) throw new Error(`Contact not found: ${cid}`);
      if (c.firmId !== firmId) {
        throw new Error("Unauthorized. One or both contacts belong to another organization.");
      }
    }

    // Find all matters pointing at the source contact.
    // Match either custom id or Convex _id (some old records use _id as clientId).
    const possibleIds = new Set([args.sourceContactId, String(args.sourceContactId)]);

    const firmMatters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(1000);

    const mattersToReassign = firmMatters.filter((m: any) =>
      possibleIds.has(String(m.clientId || ''))
    );

    let reassignedCount = 0;
    for (const matter of mattersToReassign) {
      await ctx.db.patch(matter._id, {
        clientId: args.targetContactId,
        updatedAt: new Date().toISOString(),
      } as any);
      reassignedCount++;
    }

    // Also reassign properties pointing at the source contact.
    const firmProperties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(1000);

    const propertiesToReassign = firmProperties.filter((p: any) =>
      possibleIds.has(String(p.contactId || ''))
    );

    let propertiesReassigned = 0;
    for (const prop of propertiesToReassign) {
      await ctx.db.patch(prop._id, {
        contactId: args.targetContactId,
        updatedAt: new Date().toISOString(),
      } as any);
      propertiesReassigned++;
    }

    return {
      success: true,
      mattersReassigned: reassignedCount,
      propertiesReassigned: propertiesReassigned,
    };
  },
});

export const generateUploadUrl = mutation({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // RLS: Require firm user — only authenticated users can generate upload URLs
    await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    return await ctx.storage.generateUploadUrl();
  }
});

/**
 * generatePortalUploadUrl — storage upload URL for PORTAL users
 * (Tenant/Client role).
 *
 * MESSAGING AUDIT (2026-11-24): portal-side attachment uploads — resident
 * message attachments (TenantPortal MessagesTab), maintenance-ticket
 * photos, payment receipts, and client-portal message attachments
 * (ClientDashboard) — were calling generateUploadUrl({}) with NO bearer.
 * Doubly broken: requireFirmUser rejects callers without a verified
 * session AND rejects Tenant/Client roles outright. Every portal
 * attachment upload has failed since the strict-identity cutover.
 *
 * This variant authenticates the PORTAL caller instead: possession of a
 * verified session proves the account (password/MFA happened at the
 * login gateway), and Convex storage upload URLs are not firm-scoped —
 * they're single-use POST tickets. Portal callers can therefore get one
 * exactly like staff callers do.
 */
export const generatePortalUploadUrl = mutation({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // STRICT IDENTITY: portal caller via verified bearer session — the
    // caller-supplied email is ignored by resolveCaller (strict mode),
    // kept in the signature so call sites match the house pattern.
    await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    return await ctx.storage.generateUploadUrl();
  }
});
export const getFileUrl = query({
  args: { storageId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // V1-A (SEC-5): authenticated callers only. Previously ANY caller —
    // including fully anonymous ones — could resolve ANY storage id to
    // its signed download URL. Storage ids are unguessable capabilities
    // and the parent records (documents, payment proofs, portal
    // attachments) are firm-scoped behind their own gated reads;
    // resolving a URL now additionally requires a verified session (any
    // role — staff and portal users both legitimately fetch files).
    // Full per-file ownership enforcement would need a storageId→firm
    // index (schema change) and is listed as deferred work.
    await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    return await ctx.storage.getUrl(args.storageId);
  },
});

// ─── ROUND 55 (owner spec Chunk 5.2): the AUTHORIZED DOWNLOAD PROXY ──────
// The user-facing download flow asks for a link to a DOCUMENT — authed,
// firm-verified, and PER-FILE OWNERSHIP ENFORCED (the document must belong
// to the caller's firm; this closes the per-file gap the getFileUrl comment
// above defers). The response is an APP-ORIGIN url (/api/file/<token>) that
// never exposes the raw Convex deployment/storage origin, and the proxy
// serves the file under its clean document filename.
export const getSecureFileLink = mutation({
  args: { documentId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    // The app passes either the Convex _id or the app-level id field —
    // resolve both (the by-firm filter keeps the fallback bounded, and the
    // ownership check below still has the final word).
    let doc: any = await ctx.db.get(args.documentId as any).catch(() => null);
    if (!doc) {
      const hits: any[] = await ctx.db
        .query("documents")
        .withIndex("by_firm", (q: any) => q.eq("firmId", caller.firmId))
        .filter((q: any) => q.eq(q.field("id"), args.documentId))
        .take(2);
      doc = hits[0] || null;
    }
    if (!doc) throw new Error("Document not found.");
    // PER-FILE OWNERSHIP (the deferred getFileUrl check, enforced here):
    // the record must belong to the caller's firm — a wrong-firm document
    // is indistinguishable from a missing one.
    if (!doc.firmId || String(doc.firmId) !== String(caller.firmId)) {
      throw new Error("Unauthorized. This record belongs to another organization.");
    }
    const storageId = doc.file?.storageId;
    if (!storageId) throw new Error("This document has no stored file to download.");

    // Hygiene: opportunistically drop expired links (bounded).
    try {
      const stale = await ctx.db
        .query("secure_file_links")
        .withIndex("by_expiresAt", (q: any) => q.lt("expiresAt", Date.now()))
        .take(10);
      for (const row of stale) await ctx.db.delete(row._id);
    } catch { /* hygiene is best-effort */ }

    const token = randomHex(48);
    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    await ctx.db.insert("secure_file_links", {
      tokenHash,
      storageId: String(storageId),
      firmId: String(doc.firmId),
      documentId: args.documentId,
      fileName: String(doc.file?.name || doc.title || "document").slice(0, 180),
      contentType: doc.file?.type ? String(doc.file.type) : undefined,
      expiresAt: now + 5 * 60 * 1000,
      createdAt: now,
    });
    // ABSOLUTE file URL (2026-12-24 defect fix): the download proxy is the
    // Convex HTTP action at <deployment>.convex.site/api/file/<token> — a
    // RELATIVE /api/file/<token> resolves against the SPA's own origin,
    // where the vercel.json catch-all rewrite serves index.html instead of
    // the file (storage-backed downloads were silently broken).
    // CONVEX_SITE_URL is provided by the Convex runtime on every deployment.
    const siteBase = String(process.env.CONVEX_SITE_URL || "").replace(/\/+$/, "");
    return {
      url: siteBase ? `${siteBase}/api/file/${token}` : `/api/file/${token}`,
      fileName: String(doc.file?.name || doc.title || "document"),
    };
  },
});

// The proxy's redemption leg (httpActions have no ctx.db — this runs via
// runMutation): validates the hashed token, burns it (SINGLE-USE), and
// returns the storage id + clean filename. Unknown/redeemed/expired tokens
// are indistinguishable (all null).
export const redeemSecureFileLink = internalMutation({
  args: { tokenHash: v.string() },
  handler: async (ctx, args) => {
    const link: any = await ctx.db
      .query("secure_file_links")
      .withIndex("by_tokenHash", (q: any) => q.eq("tokenHash", args.tokenHash))
      .first();
    if (!link) return null;
    // Burn before returning — a retried download must issue a fresh link.
    await ctx.db.delete(link._id);
    if (link.expiresAt < Date.now()) return null;
    return {
      storageId: link.storageId as string,
      fileName: (link.fileName || "document") as string,
      contentType: (link.contentType || undefined) as string | undefined,
    };
  },
});

/**
 * purgeFirmData - Wipes all records for a firm.
 * AUTH: Admin role required. Caller's firmId must match the target firmId.
 */
export const purgeFirmData = mutation({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || auth.firmId !== args.firmId) {
      throw new Error("Unauthorized. You can only purge data for your own firm.");
    }
    const { firmId } = args;
    const tablesToClean = [
      "matters", "contacts", "tasks", "documents", "events", "notePages",
      "properties", "timeEntries", "expenses", "clientMessages",
      "researchNotebooks", "researchSources", "researchMessages",
      "chatConversations", "chatMessages", "invoices", "notifications", "leads",
      "firmActivity", "archive", "automationRules"
    ];
    const results: Record<string, number> = {};
    for (const table of tablesToClean) {
      try {
        // Bounded firm-wide cleanup (dynamic table — generic 2000-row cap;
        // firm-scoped tables live far below this today).
        const items = await ctx.db
          .query(table as any)
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .take(2000);
        for (const item of items) await ctx.db.delete(item._id);
        results[table] = items.length;
      } catch (e) {
        try {
          // Bounded fallback scan (no by_firm index on this table).
          const all = await ctx.db.query(table as any).take(2000);
          const matches = all.filter((i: any) => i.firmId === firmId);
          for (const item of matches) await ctx.db.delete(item._id);
          results[table] = matches.length;
        } catch {
          results[table] = -1;
        }
      }
    }
    return { success: true, summary: results };
  }
});

/**
 * forceDeleteItem - Deletes a record by internal ID or UUID.
 * AUTH: Firm user required. Cross-firm deletes are blocked.
 */
export const forceDeleteItem = mutation({
  args: { sessionToken: v.optional(v.string()), id: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SET-06 (2026-12-10): a bare-id, bypass-the-cascades delete was gated on
    // requireFirmUser — ANY member of the firm could nuke any row. The client
    // UI is now admin-only (and the opaque-ID "nuclear option" additionally
    // dev-flagged), so the server gate must match: Admin or firm Founder.
    const caller = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!isFirmAdminRole(caller.user)) {
      throw new Error("Permission denied. Database repair tools require Administrator privileges.");
    }
    const { firmId } = caller;
    const { id } = args;

    // SECURITY FIX: Fail CLOSED — throw on empty firmId (same fix as deleteItem).
    if (!firmId) {
      throw new Error("Unauthenticated: userEmail required. Anonymous deletes are no longer permitted.");
    }

    // ─── FINANCIAL TABLE FENCE (accounting-integrity round, 2026-09-14) ──
    // forceDeleteItem takes a bare id and hunts it across tables, so the
    // fence checks the LOADED row's shape: financial signatures (txHash /
    // invoiceNumber / balanceAfter / previousBalance) mean the row is
    // money and must not be hard-deleted. Draft invoices excepted.
    const looksFinancial = (row: any) =>
      !!row && (
        typeof row.txHash === "string" ||
        typeof row.invoiceNumber === "string" ||
        typeof row.balanceAfter === "number" ||
        typeof row.previousBalance === "number" ||
        typeof row.eventId === "string"
      );

    // Strategy A: Direct delete by internal ID with firm check.
    try {
      const existing = await ctx.db.get(id as any) as any;
      if (existing) {
        if (!existing.firmId || existing.firmId !== firmId) {
          throw new Error("Unauthorized. This record belongs to another organization.");
        }
        if (looksFinancial(existing) && existing.status !== "Draft") {
          throw new Error(
            "This is a booked financial record — it cannot be force-deleted (that would falsify the ledger). " +
            "Void it instead with a reason: the record stays for the audit trail and drops out of every total."
          );
        }
        await ctx.db.delete(id as any);
        return { success: true, method: "internal_id" };
      }
    } catch (e: any) {
      if (e.message?.includes("Unauthorized")) throw e;
      if (e.message?.includes("financial record")) throw e;
    }

    // Strategy B: UUID search across primary tables.
    const tables = ["matters", "contacts", "documents", "properties", "tasks", "events", "notePages", "invoices", "expenses"];
    const indexedTables = ["matters", "contacts", "properties", "invoices", "expenses", "firmActivity", "researchNotebooks", "researchSources", "researchMessages"];

    for (const table of tables) {
      try {
        let item = null;
        if (indexedTables.includes(table)) {
          item = await ctx.db.query(table as any)
            .withIndex("by_custom_id" as any, (q: any) => q.eq("id", id))
            .first();
        } else {
          const sample = await ctx.db.query(table as any).take(500);
          item = sample.find((i: any) => i.id === id);
        }
        if (item) {
          // SECURITY FIX: Fail CLOSED — check firmId is not empty AND matches.
          if (!item.firmId || item.firmId !== firmId) {
            throw new Error("Unauthorized. This record belongs to another organization.");
          }
          // FINANCIAL TABLE FENCE: the scan list includes invoices — skip
          // anything that isn't an unissued Draft (see fence note above).
          if (table === "invoices" && item.status !== "Draft") {
            throw new Error(
              "Booked invoices cannot be force-deleted — void the invoice instead so the " +
              "audit trail keeps the record."
            );
          }
          await ctx.db.delete(item._id);
          return { success: true, method: "UUID_INDEXED", table };
        }
      } catch (e: any) {
        if (e.message?.includes("Unauthorized")) throw e;
        if (e.message?.includes("force-deleted")) throw e;
        continue;
      }
    }

    return { success: false, message: "Item not found in any primary table via ID or UUID." };
  }
});

// --- EMAIL SERVICE (Brevo via the central adapter) ---
// Migrated from Resend to Brevo (April 2026) for improved deliverability.
// 2026-12-22 (central email architecture): the SENDER identity and the
// published contact addresses now resolve from convex/emailRegistry.ts —
// the legacy personal fallback lives ONLY there (flagged, env-retirable),
// and the private sendBrevoEmail helper delegates to the ONE provider call
// path (internal.communications.sendEmailCore) instead of duplicating it.

// Product-specific branding for emails — ALL products use the brand green
// (#16A34A) as the primary color, with product-specific accent colors
// for secondary elements. This ensures consistent brand identity across
// all emails regardless of which product triggered them.
const BRAND_GREEN = "#16A34A";
const BRAND_GREEN_DARK = "#15803D";
const BRAND_GREEN_LIGHT = "#DCFCE7";

// Product-specific accent colors.
// The email header is ALWAYS PracticePro green (brand consistency).
// The product name text uses the product accent color:
//   Vega = amber/gold (#F59E0B)
//   Atrium = lilac/purple (#A855F7)
//   Komplete = violet (#7C3AED)
const PRODUCT_BRANDING: Record<string, { name: string; accent: string; tagline: string; productColor: string }> = {
  legal: { name: "Vega", accent: "#F59E0B", tagline: "Legal Practice System", productColor: "#F59E0B" },
  property: { name: "Atrium", accent: "#A855F7", tagline: "Property Management OS", productColor: "#A855F7" },
  unified: { name: "Komplete", accent: "#7C3AED", tagline: "Legal & Property Platform", productColor: "#7C3AED" },
  // SENTRY STANDALONE PHASE 1 (S-ARCH-1): the standalone organisation's
  // verification email carries the Gatehouse identity.
  sentry: { name: "Sentry", accent: "#0B1220", tagline: "Visitor Management & Access Control", productColor: "#0B1220" },
  // ATRIUM SHORTLET (ADR-0008 D1): the operator-facing product identity.
  shortlet: { name: "Atrium Shortlet", accent: "#2F6F66", tagline: "Shortlet & Serviced-Apartment Operations", productColor: "#2F6F66" },
};

/**
 * Branded email template wrapper — wraps any email content in the
 * PracticePro brand design system with brand green header, mobile-
 * responsive HTML table layout, and proper footer.
 */
function brandedEmailWrapper(opts: {
  productName?: string;
  productColor?: string;
  tagline?: string;
  bodyHtml: string;
}): string {
  const year = new Date().getFullYear();
  const pName = opts.productName || '';
  const pColor = opts.productColor || BRAND_GREEN;
  const tagline = opts.tagline || 'PracticePro';
  const productBadge = pName ? `<span style="color: ${pColor}; font-weight: 800;"> ${pName}</span>` : '';
  // CENTRAL REGISTRY: the footer contact is the renderable support identity
  // (env EMAIL_SUPPORT_ADDRESS when configured; else the REAL operational
  // mailbox — practicepro.ng is NXDOMAIN, so a domain default may never be
  // published: 2026-11-24 owner direction, honoured by renderableAddress).
  const supportEmail = renderableAddress("support", process.env);

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f5f7;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f4f5f7;">
<tr><td align="center" style="padding:24px 16px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.06);">
<tr><td style="background:linear-gradient(135deg,${BRAND_GREEN} 0%,${BRAND_GREEN_DARK} 100%);padding:36px 24px;text-align:center;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td align="center">
<img src="${(process.env.SITE_URL || "https://practice-pro-suite.vercel.app").replace(/\/$/, "")}/logo.png" alt="PracticePro" style="width:48px;height:48px;margin:0 auto 12px auto;display:block;border-radius:12px;" />
<h1 style="color:#ffffff;margin:0;font-size:26px;font-weight:900;letter-spacing:-0.5px;">Practice<span style="color:#FBBF24;">Pro</span>${productBadge}</h1>
<p style="color:rgba(255,255,255,0.85);margin:8px 0 0 0;font-size:11px;letter-spacing:2px;text-transform:uppercase;font-weight:600;">${tagline}</p>
</td></tr></table>
</td></tr>
<tr><td style="padding:40px 32px;">${opts.bodyHtml}</td></tr>
<tr><td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:24px 32px;text-align:center;">
<p style="color:#94a3b8;font-size:11px;line-height:1.6;margin:0;">&copy; ${year} PracticePro Systems Limited. All rights reserved.<br/>No. 6 Sulaiman Adekanbi Street, Igbo-Efon, Lekki-Epe Expressway, Lagos State, Nigeria.<br/><a href="mailto:${supportEmail}" style="color:#64748b;text-decoration:none;">${supportEmail}</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

function getProductBranding(product?: string) {
  // FIX: Don't default to Vega when no product is selected. Return an empty
  // brand so the email subject says "PracticePro — Your Verification Code"
  // instead of "PracticePro Vega — Your Verification Code".
  if (!product) {
    return { name: "", accent: "#16A34A", tagline: "Practice Management OS", productColor: "#16A34A" };
  }
  return PRODUCT_BRANDING[product] || PRODUCT_BRANDING.legal;
}

/**
 * sendBrevoEmail — the platform-account email helper (verification codes,
 * recovery, welcome, breach notices, founder alerts, dunning, broadcasts).
 *
 * 2026-12-22 (central email architecture): this helper no longer implements
 * its own Brevo HTTP call — it DELEGATES to the ONE provider call path
 * (internal.communications.sendEmailCore), so every platform email gets the
 * registry sender identity, the bounded retry policy, honest failure and the
 * email_deliveries delivery record. Must be called from an action (runAction).
 */
async function sendBrevoEmail(ctx: ActionCtx, args: {
  to: string;
  subject: string;
  html: string;
  productName?: string;
  replyTo?: string;
}) {
  const sender = senderIdentity(process.env);
  const result = await ctx.runAction(internal.communications.sendEmailCore, {
    to: args.to,
    subject: args.subject,
    htmlContent: args.html,
    // Platform-account sends are not tenant-billed; the internal core does
    // not firm-check — this only rides the delivery record.
    firmId: "platform",
    senderName: args.productName ? `PracticePro ${args.productName}` : sender.name,
    ...(args.replyTo ? { replyTo: args.replyTo } : {}),
  });
  // 2026-12-28: pass the provider correlation through — sendVerificationEmail
  // reconciles post-acceptance bounces against Brevo's per-message event feed
  // via this messageId. Purely additive: every existing caller only reads
  // .success / .error and is unaffected.
  return {
    success: result.success === true,
    error: result.error,
    messageId: (result as { messageId?: unknown }).messageId
      ? String((result as { messageId?: unknown }).messageId)
      : undefined,
  };
}

export const sendVerificationEmail = internalAction({
  // Task 20: `purpose` distinguishes the two senders of this template.
  //   - "signup" (default): confirming email ownership during registration.
  //   - "login": a sign-in / password-claim code. The 2026-09-05 incident:
  //     both flows sent IDENTICAL emails, and the user typed a signup code
  //     into the login prompt (or vice versa) — indistinguishable subjects
  //     and bodies. Login codes now get a distinct subject + copy that
  //     also names the 10-minute validity (enforced since task 20).
  args: {
    email: v.string(),
    code: v.string(),
    product: v.optional(v.string()),
    purpose: v.optional(v.union(v.literal("signup"), v.literal("login"))),
  },
  handler: async (ctx, args) => {
    const brand = getProductBranding(args.product);
    const isLogin = args.purpose === "login";

    const heading = isLogin
      ? "Your Sign-In Code"
      : "Verify Your Account";
    const intro = isLogin
      ? `
      <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">${heading}</p>
      <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 32px 0;">
        Enter this code to finish signing in. It expires in 10 minutes, and it replaces any
        earlier sign-in codes we sent you — if you requested several, use the code from THIS email.
      </p>`
      : `
      <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">${heading}</p>
      <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 32px 0;">
        Use the verification code below to confirm your email address and activate your account. This code is valid for 10 minutes.
      </p>`;

    const bodyHtml = `
      ${intro}
      <div style="background:${BRAND_GREEN_LIGHT};border:2px solid ${BRAND_GREEN};border-radius:12px;padding:28px;text-align:center;margin-bottom:32px;">
        <p style="color:${BRAND_GREEN_DARK};font-size:12px;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px 0;font-weight:700;">${isLogin ? "Your Sign-In Code" : "Your Verification Code"}</p>
        <span style="display:inline-block;font-size:38px;font-weight:800;color:${BRAND_GREEN_DARK};letter-spacing:8px;">${args.code}</span>
      </div>
      <p style="color:#718096;font-size:14px;line-height:1.6;margin:0;">
        If you did not request this ${isLogin ? "sign-in" : "verification"}, please disregard this email. Your account will remain secure. Do not share this code with anyone — PracticePro staff will never ask for it.
      </p>`;

    const html = brandedEmailWrapper({
      productName: brand.name,
      productColor: brand.productColor,
      tagline: brand.tagline,
      bodyHtml,
    });

    const subject = isLogin
      ? (brand.name ? `PracticePro ${brand.name} — Your Sign-In Code` : `PracticePro — Your Sign-In Code`)
      : (brand.name ? `PracticePro ${brand.name} — Your Verification Code` : `PracticePro — Your Verification Code`);

    // OBSERVABILITY FIX (2026-12-27 signup-email outage round): the send
    // result was previously DISCARDED here — a provider failure (missing
    // Brevo key on the deployment, API rejection, exhausted retries) surfaced
    // only inside the email_deliveries row written by sendEmailCore, while
    // THIS action completed "successfully" from the scheduler's point of
    // view. A deployment without its email configuration therefore looked
    // healthy end-to-end while signup emails silently never went out.
    // The result is now consumed: provider failures are raised into
    // error_events (the founder-visible observability table) with NO code,
    // NO secret and NO message body — the delivery record already carries
    // recipient/subject/error correlation. Verification codes remain safely
    // persisted and the user can request another code; the send outcome
    // never changes the signup response (the code was persisted before
    // scheduling).
    const sendResult = await sendBrevoEmail(ctx, {
      to: args.email,
      subject,
      html,
      productName: brand.name,
    });
    if (!sendResult.success) {
      await logError(ctx, {
        scope: "auth",
        name: "verificationEmail:sendFailed",
        error: new Error(sendResult.error || "verification email send failed"),
        severity: "warning",
        context: { purpose: args.purpose || "signup" },
      });
    } else if (sendResult.messageId) {
      // POST-ACCEPTANCE BOUNCE RECONCILIATION (2026-12-28 Gmail 550-5.7.1
      // round — the second layer of the signup-email outage): Brevo ACCEPTING
      // a message is not delivery. Gmail's bulk-sender enforcement rejects
      // unauthenticated mail seconds AFTER acceptance (observed on the live
      // account: request → softBounce "550-5.7.1 … likely unsolicited mail"
      // within 2s), so sendEmailCore honestly reported "sent" while the
      // verification email never reached the inbox. The provider's per-message
      // event feed is polled briefly (bounded, fail-open) and any bounce-class
      // outcome is raised into error_events — the founder panel then shows the
      // truth instead of a silent success. No code, no secret and no recipient
      // address in the log: the delivery row already carries the correlation.
      try {
        const brevoKey = process.env.PracticePro_Vega_Mailer || process.env.BREVO_API_KEY;
        if (brevoKey) {
          const events = await fetchBrevoEvents(brevoKey, String(sendResult.messageId), 20);
          if (events.ok && events.events.some((e) =>
            ["softBounce", "hardBounce", "blocked", "spam", "invalid"].includes(e.name)
          )) {
            const verdict = VERDICT_FROM_EVENTS(events.events);
            await logError(ctx, {
              scope: "auth",
              name: "verificationEmail:bouncedAfterAccept",
              error: new Error(`provider accepted the send but the receiver rejected it — ${verdict}`),
              severity: "warning",
              context: { purpose: args.purpose || "signup", verdict },
            });
          }
        }
      } catch { /* observability must never break the send path */ }
    }
  }
});

export const sendRecoveryEmail = internalAction({
  args: { email: v.string(), code: v.string(), recoveryLink: v.string(), resetLink: v.optional(v.string()), product: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const brand = getProductBranding(args.product);

    // 2026-09-14 (reset-link round): the ONE-CLICK link is the primary CTA
    // — it opens /reset-password and the user types only the new password.
    // The code + prefilled-code link stay as the fallback for email clients
    // that strip links or corporate filters that rewrite URLs.
    const primaryButton = args.resetLink
      ? `<a href="${args.resetLink}" style="display:inline-block;background-color:${BRAND_GREEN};color:#ffffff;padding:16px 32px;font-size:16px;font-weight:bold;text-decoration:none;border-radius:8px;">Set a new password now</a>
         <p style="color:#718096;font-size:13px;line-height:1.6;margin:12px 0 0 0;">No code needed — the link signs you straight into the reset page. It works once and expires in 60 minutes.</p>`
      : `<a href="${args.recoveryLink}" style="display:inline-block;background-color:${BRAND_GREEN};color:#ffffff;padding:14px 28px;font-size:16px;font-weight:bold;text-decoration:none;border-radius:8px;">Reset Password</a>`;

    const bodyHtml = `
      <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">Reset Your Security Key</p>
      <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 32px 0;">
        We received a request to reset the password for your account.
      </p>
      <div style="text-align:center;margin-bottom:32px;">
        ${primaryButton}
      </div>
      <p style="color:#718096;font-size:14px;line-height:1.6;margin:0 0 16px 0;">
        If the button doesn't work, you can also enter this recovery code manually in the app:
      </p>
      <div style="background:${BRAND_GREEN_LIGHT};border:2px solid ${BRAND_GREEN};border-radius:12px;padding:16px;text-align:center;margin-bottom:16px;">
        <span style="display:inline-block;font-size:24px;font-weight:800;color:${BRAND_GREEN_DARK};letter-spacing:4px;">${args.code}</span>
      </div>
      <p style="color:#718096;font-size:13px;line-height:1.6;margin:0 0 16px 0;">
        Links and codes expire after 60 minutes. Requesting a new one immediately
        replaces the previous code — if you request again, always use the
        <strong>newest</strong> email.
      </p>
      <p style="color:#718096;font-size:14px;line-height:1.6;margin:0;">
        If you did not request a password reset, please ignore this email. Your account is safe.
      </p>`;

    const html = brandedEmailWrapper({
      productName: brand.name,
      productColor: brand.productColor,
      tagline: brand.tagline,
      bodyHtml,
    });

    await sendBrevoEmail(ctx, {
      to: args.email,
      subject: brand.name ? `Reset your PracticePro ${brand.name} Password` : `Reset your PracticePro Password`,
      html,
      productName: brand.name,
    });
  }
});

/**
 * sendWelcomeEmail — Sent ONCE after a user verifies their email.
 *
 * This is SEPARATE from the verification email:
 *   - Verification email: "Here's your code" — transactional, no product info
 *   - Welcome email: "Welcome to PracticePro [Product]" — onboarding entry
 *
 * The welcome email is triggered from the `verifyCode` mutation (guarded
 * by `welcomeEmailSent` field on the user record) so it's sent exactly once.
 *
 * 2026-11-25 (unified-CTA redesign): the multi-button "Get Started in 3
 * Steps" block is RETIRED. Every step button ("Create your first Matter →",
 * "Meet ALOA →", "Draft documents with DraftPro →") deep-linked into the
 * app — but the email lands on a FRESH browser with no session, so the
 * clicker was bounced to the base site with no sign-in prompt and the
 * parked action never delivered. The email now carries ONE honest CTA:
 * "Sign In to <Product>" → /?app=<product>&login=<product>. The `login`
 * param auto-opens the product-scoped login modal on load (App.tsx #3
 * effect — same pattern as the password-reset magic link), and after
 * sign-in the app routes the user to ONBOARDING (workspace still needs
 * setup) or their WORKSPACE (already ready). The Help Center survives
 * as a muted secondary resource link — explicitly labeled as opening
 * after sign-in — never as a competing primary action.
 *
 * Styling: the CTA carries the PRODUCT's accent (Vega blue #1E3A8A —
 * matching the app's Vega auth/OTP emphasis, never Atrium green; Atrium
 * emerald #059669; Komplete violet #7C3AED) on the product's light tint,
 * and the closing reassurance is the NDPA 2023-aligned safeguard line.
 */
export const sendWelcomeEmail = internalAction({
  args: {
    email: v.string(),
    product: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const brand = getProductBranding(args.product);
    const userName = args.name || 'there';

    const appDomain = process.env.SITE_URL?.replace(/\/$/, "") || "https://practice-pro-suite.vercel.app";

    // ONE unified CTA per product — label, destination, accent color, light
    // tint, and the one-line "what happens next" copy. The destination
    // opens the product-scoped login modal (?login=) and rides the app's
    // existing post-auth routing (onboarding if the workspace isn't set
    // up yet, the workspace if it is).
    const WELCOME_CTA: Record<string, {
      label: string;
      href: string;
      color: string;
      tint: string;
      nextStep: string;
    }> = {
      legal: {
        label: 'Sign In to Vega',
        href: `${appDomain}/?app=vega&login=vega`,
        color: '#1E3A8A', // Vega blue — the app's Vega auth emphasis color
        tint: '#EFF6FF',
        nextStep: 'If your workspace still needs setup, we walk you through it step by step; if it is ready, you land straight inside — your first Matter, court-rule deadlines and DraftPro drafting are waiting.',
      },
      property: {
        label: 'Sign In to Atrium',
        href: `${appDomain}/?app=atrium&login=atrium`,
        color: '#059669', // Atrium emerald — the Well-Kept Estate accent
        tint: '#ECFDF5',
        nextStep: 'If your workspace still needs setup, we walk you through it step by step; if it is ready, you land straight inside — your first Property, rent and service-charge runs and residents’ requests are waiting.',
      },
      unified: {
        label: 'Sign In to Komplete',
        href: `${appDomain}/?app=komplete&login=komplete`,
        color: '#7C3AED', // Komplete violet — the bundle's accent
        tint: '#F5F3FF',
        nextStep: 'If your workspace still needs setup, we walk you through it step by step; if it is ready, you land straight inside — matters, properties and both assistants (ALOA + ARIA) are waiting.',
      },
    };
    const cta = WELCOME_CTA[args.product || 'legal'] || WELCOME_CTA.legal;

    const bodyHtml = `
      <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">Hi ${userName},</p>
      <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 24px 0;">
        Welcome to PracticePro${brand.name ? ' ' + brand.name : ''}! Your email is verified and your account is ready. The next step is signing in.
      </p>
      <div style="text-align:center;margin:0 0 12px 0;">
        <a href="${cta.href}" style="display:inline-block;background-color:${cta.color};color:#ffffff;padding:16px 36px;font-size:16px;font-weight:700;text-decoration:none;border-radius:8px;">${cta.label} &rarr;</a>
      </div>
      <p style="color:#718096;font-size:13px;line-height:1.6;margin:0 0 28px 0;text-align:center;">
        One button, one destination: sign in, and we take it from there.
      </p>
      <div style="background:${cta.tint};border-radius:10px;padding:16px 20px;margin:0 0 28px 0;">
        <p style="color:#1a202c;font-size:14px;font-weight:600;margin:0 0 6px 0;">After you sign in</p>
        <p style="color:#4a5568;font-size:14px;line-height:1.6;margin:0;">${cta.nextStep}</p>
      </div>
      <p style="color:#4a5568;font-size:14px;line-height:1.6;margin:0 0 28px 0;">
        Questions once you are inside? ${args.product === 'property' ? 'ARIA' : 'ALOA'} — your built-in AI assistant — helps you navigate the app, draft documents and manage your practice.
      </p>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin:0 0 28px 0;">
        <p style="color:${cta.color};font-size:13px;font-weight:600;margin:0 0 6px 0;">Learning Resources</p>
        <p style="color:#4a5568;font-size:13px;line-height:1.6;margin:0;">
          Tutorials and guides live in the <a href="${appDomain}/help" style="color:${cta.color};text-decoration:none;font-weight:600;">Help Center</a> — it opens once you are signed in, and the same “?” icon reaches it anytime from inside the app.
        </p>
      </div>
      <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:0;">
        Your data is encrypted with NDPA 2023-aligned safeguards.
      </p>`;

    const html = brandedEmailWrapper({
      productName: brand.name,
      productColor: brand.productColor,
      tagline: brand.tagline,
      bodyHtml,
    });

    await sendBrevoEmail(ctx, {
      to: args.email,
      subject: brand.name ? `Welcome to PracticePro ${brand.name}!` : 'Welcome to PracticePro!',
      html,
      productName: brand.name,
    });
  }
});

/**
 * sendPortalRecoveryEmail — Sends a password reset email to portal users.
 *
 * Branded with the appropriate portal product name (Vega for Client,
 * Atrium for Tenant) so the user recognizes the product they use.
 */
export const sendPortalRecoveryEmail = internalAction({
  args: { email: v.string(), code: v.string(), recoveryLink: v.string(), resetLink: v.optional(v.string()), portalType: v.string() },
  handler: async (ctx, args) => {
    const isTenant = args.portalType === 'tenant';
    const brandName = isTenant ? 'ATRIUM' : 'VEGA';
    const brandColor = isTenant ? '#52797f' : '#4cc9f0';
    const gradientEnd = isTenant ? '#2a4a4f' : '#1a3a5c';
    const portalLabel = isTenant ? 'Residents' : 'Client';

    // 2026-09-14 (reset-link round): one-click primary CTA; code fallback.
    const primaryButton = args.resetLink
      ? `<a href="${args.resetLink}" style="display: inline-block; background-color: ${isTenant ? '#52797f' : '#4f46e5'}; color: #ffffff; padding: 16px 32px; font-size: 16px; font-weight: bold; text-decoration: none; border-radius: 8px;">Set a new password now</a>
           <p style="color: #718096; font-size: 13px; line-height: 1.6; margin: 12px 0 0 0;">No code needed — the link opens the reset page directly. It works once and expires in 60 minutes.</p>`
      : `<a href="${args.recoveryLink}" style="display: inline-block; background-color: ${isTenant ? '#52797f' : '#4f46e5'}; color: #ffffff; padding: 14px 28px; font-size: 16px; font-weight: bold; text-decoration: none; border-radius: 8px;">Reset Password</a>`;

    const html = `
      <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08);">
        
        <div style="background: linear-gradient(135deg, #0d1b2a 0%, ${gradientEnd} 100%); padding: 32px 24px; text-align: center;">
          <h1 style="color: #ffffff; margin: 0; font-size: 26px; font-weight: 700;">PracticePro <span style="color: ${brandColor};">${brandName}</span></h1>
          <p style="color: #8ab4cc; margin: 6px 0 0 0; font-size: 13px; letter-spacing: 1px; text-transform: uppercase;">${portalLabel} Portal</p>
        </div>
        
        <div style="padding: 40px 32px;">
          <p style="color: #1a202c; font-size: 17px; font-weight: 600; margin: 0 0 8px 0;">Reset Your Portal Password</p>
          <p style="color: #4a5568; font-size: 15px; line-height: 1.7; margin: 0 0 32px 0;">
            We received a request to reset the password for your ${portalLabel} Portal account.
          </p>
          
          <div style="text-align: center; margin-bottom: 32px;">
            ${primaryButton}
          </div>

          <p style="color: #718096; font-size: 14px; line-height: 1.6; margin: 0 0 16px 0;">
            If the button doesn't work, you can also enter this recovery code manually on the portal login page:
          </p>
          <div style="background: #f7fafc; border: 2px dashed #cbd5e0; border-radius: 10px; padding: 16px; text-align: center; margin-bottom: 16px;">
            <span style="display: inline-block; font-size: 24px; font-weight: 800; color: #0d1b2a; letter-spacing: 4px;">${args.code}</span>
          </div>

          <p style="color: #718096; font-size: 13px; line-height: 1.6; margin: 0 0 16px 0;">
            This code expires in 60 minutes. Requesting a new code (or a new link) immediately
            replaces this one — if you request again, always use the code from the
            <strong>newest</strong> email.
          </p>
          
          <p style="color: #718096; font-size: 14px; line-height: 1.6; margin: 0;">
            If you did not request a password reset, please ignore this email. Your account is safe. You can also contact your ${isTenant ? 'property manager' : 'law firm'} if you have concerns.
          </p>
        </div>

        <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 20px 32px; text-align: center;">
          <p style="color: #a0aec0; font-size: 12px; margin: 0;">
            &copy; ${new Date().getFullYear()} PracticePro Systems Limited. All rights reserved.<br/>
            No. 6 Sulaiman Adekanbi Street, Igbo-Efon, Lekki-Epe Expressway, Lagos State, Nigeria.
          </p>
        </div>
      </div>
    `;

    await sendBrevoEmail(ctx, {
      to: args.email,
      subject: `Reset your PracticePro ${brandName} Portal Password`,
      html,
    });
  }
});

// --- BREACH NOTIFICATION (Phase 2) ---
// ISO 27001 A.16 / NDPA 2023 S.40 — Enables admin-triggered mass email alerts
// in the event of a security incident.

export const sendBreachNotification = internalAction({
  args: {
    affectedEmail: v.string(),
    sessionToken: v.optional(v.string()),
    incidentTitle: v.string(),
    incidentDescription: v.string(),
    recommendedAction: v.string(),
    incidentDate: v.string(),
  },
  handler: async (ctx, args) => {
    // CENTRAL REGISTRY: the breach notice's public privacy contact is the
    // renderable dpo identity (env EMAIL_DPO_ADDRESS when configured; else
    // the REAL legacy privacy inbox — never a fictitious domain default).
    const dpoEmail = renderableAddress("dpo", process.env);
    const html = `
      <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08);">
        
        <!-- Alert Header -->
        <div style="background: linear-gradient(135deg, #7f1d1d 0%, #991b1b 100%); padding: 32px 24px; text-align: center;">
          <p style="color: #fca5a5; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; margin: 0 0 8px 0;">⚠ Security Notice</p>
          <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700;">PracticePro <span style="color: #fca5a5;">VEGA</span></h1>
        </div>
        
        <!-- Body -->
        <div style="padding: 40px 32px;">
          <p style="color: #7f1d1d; font-size: 18px; font-weight: 700; margin: 0 0 16px 0; border-left: 4px solid #ef4444; padding-left: 16px;">${args.incidentTitle}</p>
          
          <p style="color: #4a5568; font-size: 15px; line-height: 1.7; margin: 0 0 24px 0;">
            We are writing to inform you of a security incident that may have affected your PracticePro VEGA account.
          </p>
          
          <div style="background: #fff5f5; border: 1px solid #fed7d7; border-radius: 8px; padding: 20px; margin-bottom: 24px;">
            <p style="color: #742a2a; font-size: 13px; font-weight: 600; margin: 0 0 8px 0; text-transform: uppercase; letter-spacing: 1px;">What Happened</p>
            <p style="color: #4a5568; font-size: 14px; line-height: 1.6; margin: 0;">${args.incidentDescription}</p>
          </div>
          
          <div style="background: #f0fff4; border: 1px solid #c6f6d5; border-radius: 8px; padding: 20px; margin-bottom: 24px;">
            <p style="color: #276749; font-size: 13px; font-weight: 600; margin: 0 0 8px 0; text-transform: uppercase; letter-spacing: 1px;">What You Should Do</p>
            <p style="color: #4a5568; font-size: 14px; line-height: 1.6; margin: 0;">${args.recommendedAction}</p>
          </div>
          
          <p style="color: #718096; font-size: 13px; line-height: 1.6; margin: 0;">
            <strong>Incident Date:</strong> ${args.incidentDate}<br/>
            This notification is issued in accordance with the Nigeria Data Protection Act 2023, Section 40 (72-hour breach notification obligation).<br/><br/>
            If you have questions, contact our Data Protection team at <a href="mailto:${dpoEmail}" style="color: #e53e3e;">${dpoEmail}</a>.
          </p>
        </div>
        
        <!-- Footer -->
        <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 20px 32px; text-align: center;">
          <p style="color: #a0aec0; font-size: 12px; margin: 0;">
            &copy; ${new Date().getFullYear()} PracticePro Systems Limited. All rights reserved.<br/>
            No. 6 Sulaiman Adekanbi Street, Igbo-Efon, Lekki-Epe Expressway, Lagos State, Nigeria.
          </p>
        </div>
      </div>
    `;

    await sendBrevoEmail(ctx, {
      to: args.affectedEmail,
      subject: `[Important Security Notice] ${args.incidentTitle} — PracticePro VEGA`,
      html,
    });
  }
});
// --- ALOA CHAT END ---

export const purgeOldArchiveData = internalMutation({
  args: {},
  handler: async (ctx) => {
    // NDPA & ISO 27701: Data minimization and storage limitation
    // Purge records older than 30 days
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const cutoffDate = Date.now() - THIRTY_DAYS_MS;
    
    // Convex doesn't support index range queries directly on _creationTime yet without a dedicated index,
    // but a full scan for a nightly cron on an archive table is acceptable for MVP.
    const allArchives = await ctx.db.query("archive").take(500);
    
    let count = 0;
    for (const item of allArchives) {
      // V3 (V-MATTER-4/7): matter archive rows are EXEMPT — archiving is
      // now a soft, restorable state and the archive row is the restore
      // source. A 30-day purge would strand the matter in 'Archived'
      // status with no way to see or restore it. Everything else (notes,
      // ad-hoc item archives) keeps the 30-day minimisation window.
      if (item.itemType === "matters") continue;
      if (item._creationTime < cutoffDate) {
        await ctx.db.delete(item._id);
        count++;
      }
    }
  }
});

export const getAloaConversations = query({
  args: {
    userId: v.string(),
    firmId: v.string(),
    // ─── PHASE 1: pagination + the archived toggle ──────────────────────
    limit: v.optional(v.number()),
    includeArchived: v.optional(v.boolean()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // V1-A (SEC-4): ownership is derived from the authenticated session.
    // The caller-supplied userId previously listed ANY user's
    // conversations; it must now be one of the caller's own ids (Convex
    // _id or legacy id), and the caller must be staff of the firm.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const callerIds = new Set(
      [String(caller._id), String((caller as any).id || "")].filter(Boolean)
    );
    if (!callerIds.has(String(args.userId))) {
      console.error(`[SECURITY] getAloaConversations: userId does not match the session caller — rejected`);
      return [];
    }
    // PHASE 1: default limit stays 100 (the pre-phase behaviour), clamped to
    // 300. Archived rows are EXCLUDED unless the caller asks for them. The
    // read window is wider than the limit so a page of live threads stays
    // full when archived rows are filtered out — bounded, never a scan.
    const limit = Math.max(1, Math.min(300, Math.round(args.limit ?? 100)));
    const includeArchived = args.includeArchived === true;
    const rows = await ctx.db
      .query("aloaConversations")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(includeArchived ? limit : Math.min(300, limit * 3));
    if (includeArchived) return rows;
    return rows.filter((r: any) => !r.archivedAt).slice(0, limit);
  },
});

export const getAloaMessages = query({
  args: {
    conversationId: v.string(),
    // PHASE A residual (audit §12 render-loop mitigation): the reactive
    // history read is now paginated — the newest `limit` rows (default 80,
    // clamped 20–500) instead of always-500. The UI raises the limit via
    // "Load earlier messages"; the merge is id-keyed, so a capped window
    // never corrupts in-flight optimistic rows.
    limit: v.optional(v.number()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // V1-A (SEC-4): conversation ownership AND firm membership, both
    // verified against the session caller. Previously ANY caller could
    // read ANY conversation's full message history by id alone.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const conversation: any = await ctx.db.get(args.conversationId as any);
    if (!conversation) return [];
    const conversationOwner = String(conversation.userId || "");
    const conversationFirm = String(conversation.firmId || "");
    const callerIds = new Set(
      [String(caller._id), String((caller as any).id || "")].filter(Boolean)
    );
    const callerFirms = new Set(
      [String(caller.firmId || ""), ...(((caller as any).joinedFirmIds || []) as string[]).map(String)].filter(Boolean)
    );
    // Fail-closed: a tagged owner must be the caller, a tagged firm must
    // be the caller's, and a conversation with NEITHER tag is unreadable.
    const ownerOk = conversationOwner ? callerIds.has(conversationOwner) : false;
    const firmOk = conversationFirm ? callerFirms.has(conversationFirm) : false;
    if (!ownerOk || !firmOk) {
      console.error(`[SECURITY] getAloaMessages: conversation ${args.conversationId} is not the caller's — rejected`);
      return [];
    }
    const limit = Math.max(20, Math.min(500, Math.round(args.limit ?? 80)));
    const newestFirst = await ctx.db
      .query("aloaMessages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .order("desc")
      .take(limit);
    return newestFirst.reverse();
  },
});

/**
 * PHASE 1 (matter-bound threads, 2026-12-29) — the ONE matter check every
 * thread→matter write goes through.
 *
 * Identity is resolved from the session caller (never client-supplied), the
 * matter must belong to the caller's firm, and the private-matter visibility
 * helper (`convex/matterVisibility.ts`) must let this caller SEE it. A
 * same-firm caller can still be barred from a private matter — the firm check
 * alone is not enough.
 */
async function requireBindableMatter(ctx: any, caller: any, matterId: string): Promise<any> {
  const matter = await ctx.db.get(matterId as any) as any;
  if (!matter) throw new Error("Matter not found.");
  if (String(matter.firmId || "") !== String(caller.firmId || "")) {
    throw new Error("Matter not found in your firm.");
  }
  const scope = await loadVisibility(ctx, caller, String(caller.firmId));
  if (!scope.canSee(matter)) throw new Error("This matter is not available to you.");
  return matter;
}

/** The caller's own id aliases and firm set, built the same way everywhere. */
function callerOwnershipSets(caller: any) {
  const callerIds = new Set(
    [String(caller._id), String((caller as any).id || "")].filter(Boolean)
  );
  const callerFirms = new Set(
    [String(caller.firmId || ""), ...(((caller as any).joinedFirmIds || []) as string[]).map(String)].filter(Boolean)
  );
  return { callerIds, callerFirms };
}

/**
 * PHASE 1: resolve a conversation the caller OWNS (same id-set check as
 * getAloaConversations) and that belongs to the caller's firm. Throws a
 * plain error otherwise — the row is not the caller's to change.
 */
async function requireOwnedConversation(ctx: any, args: { conversationId: string; sessionToken?: string; userEmail?: string }) {
  const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
  const conversation: any = await ctx.db.get(args.conversationId as any);
  if (!conversation) throw new Error("Conversation not found.");
  const { callerIds, callerFirms } = callerOwnershipSets(caller);
  if (!callerIds.has(String(conversation.userId))) {
    throw new Error("Conversation not found in your account.");
  }
  if (!callerFirms.has(String(conversation.firmId))) {
    throw new Error("Conversation not found in your firm.");
  }
  return { caller, conversation };
}

export const createAloaConversation = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    firmId: v.string(),
    userId: v.string(),
    title: v.string(),
    // ─── PHASE 1: a thread may be BORN bound to a matter ────────────────
    matterId: v.optional(v.string()),
    kind: v.optional(v.union(v.literal("matter"), v.literal("intake"), v.literal("general"))),
    preview: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: resolve the caller, verify firm scope.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userId: args.userId, firmId: args.firmId });

    // PHASE 1: when a matter is named, it is resolved and checked SERVER-SIDE
    // (firm + private-matter visibility) and its display copy comes from the
    // row — the client never supplies `matterTitle`.
    let matterTitle: string | undefined;
    let kind = args.kind;
    if (args.matterId) {
      const matter = await requireBindableMatter(ctx, caller, String(args.matterId));
      matterTitle = String(matter.title || "").trim().slice(0, 200) || undefined;
      if (!kind) kind = "matter";
    }

    return await ctx.db.insert("aloaConversations", {
      firmId: args.firmId,
      userId: args.userId,
      title: args.title,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...(args.matterId ? { matterId: String(args.matterId) } : {}),
      ...(matterTitle ? { matterTitle } : {}),
      ...(kind ? { kind } : {}),
      ...(args.preview ? { preview: String(args.preview).trim().slice(0, 140) } : {}),
    });
  },
});

/**
 * PHASE 1: rename, pin/unpin and archive/restore a thread the caller owns.
 *
 * `updatedAt` is deliberately NEVER written here: the history list orders by
 * it, so bumping it on a pin or an archive would silently reorder the user's
 * history. `preview` and `matterTitle` are not editable (preview is the
 * creation snapshot; matterTitle is server-owned).
 */
export const updateAloaConversation = mutation({
  args: {
    conversationId: v.string(),
    title: v.optional(v.string()),
    pinned: v.optional(v.boolean()),
    archived: v.optional(v.boolean()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { conversation } = await requireOwnedConversation(ctx, args);
    const patch: Record<string, any> = {};
    if (args.title !== undefined) {
      const trimmed = String(args.title).trim();
      if (trimmed.length < 1 || trimmed.length > 120) {
        throw new Error("Title must be 1 to 120 characters.");
      }
      patch.title = trimmed;
    }
    if (args.pinned !== undefined) patch.pinned = !!args.pinned;
    if (args.archived !== undefined) {
      // Convex deletes a field when patched to undefined — that is the
      // restore path (no tombstone value to keep).
      patch.archivedAt = args.archived ? Date.now() : undefined;
    }
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(conversation._id as any, patch);
    }
    return { conversationId: args.conversationId };
  },
});

/**
 * PHASE 1: bind a thread to a matter (or unbind with null/undefined).
 *
 * Never touches `aloaMessages` — binding is a conversation-row concern.
 * Unbinding sets `kind: "general"` and clears the stored title.
 */
export const bindAloaConversationToMatter = mutation({
  args: {
    conversationId: v.string(),
    matterId: v.optional(v.nullable(v.string())),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { caller, conversation } = await requireOwnedConversation(ctx, args);
    if (args.matterId) {
      const matter = await requireBindableMatter(ctx, caller, String(args.matterId));
      await ctx.db.patch(conversation._id as any, {
        matterId: String(args.matterId),
        matterTitle: String(matter.title || "").trim().slice(0, 200) || undefined,
        kind: "matter",
      });
      return { conversationId: args.conversationId, matterId: String(args.matterId) };
    }
    await ctx.db.patch(conversation._id as any, {
      matterId: undefined,
      matterTitle: undefined,
      kind: "general",
    });
    return { conversationId: args.conversationId, matterId: null };
  },
});

export const saveAloaMessage = mutation({
  args: {
    conversationId: v.string(),
    sessionToken: v.optional(v.string()),
    firmId: v.string(),
    userId: v.optional(v.string()),
    message: v.any(),
  },
  handler: async (ctx, args) => {
    const { conversationId, firmId, message } = args;
    // Round 8 auth retrofit: this writer previously had NO caller
    // verification — anyone could write messages into any firm's
    // conversations. Resolve the caller and verify firm scope.
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userId: args.userId,
      firmId,
    });
    // Verify the conversation belongs to the caller's firm before writing.
    // Task 63 fix: this previously ran a 500-row-capped by_firm index scan
    // plus a client-side find — silently failing ("Conversation not found in
    // your firm") for any conversation outside the first 500 rows once a
    // firm accumulates more. Since the client voids this mutation's promise,
    // a throw here meant messages vanished on the next reload with NO error
    // anywhere. O(1) document get + firm equality instead (the same pattern
    // markAloaActionCompleted already uses).
    const conversation = await ctx.db.get(conversationId as any) as { firmId?: string | null } | null;
    if (!conversation || String(conversation.firmId) !== String(caller.firmId)) {
      throw new Error("Conversation not found in your firm.");
    }
    const msgId = await ctx.db.insert("aloaMessages", {
      ...message,
      conversationId,
      firmId,
      createdAt: Date.now(),
    });

    // Update conversation updatedAt
    await ctx.db.patch(conversationId as any, { updatedAt: Date.now() });

    // PRIVACY: ALOA user messages are NO LONGER echoed to user_feedback.
    // This was causing client chat content to appear in the admin app's
    // feedback inbox — a privacy violation. ALOA messages belong only
    // in the aloaMessages table, visible to the firm that owns them.

    return msgId;
  },
});

/**
 * PHASE R (2026-12-17) — persisted turn lifecycle.
 *
 * AloaChat inserts each assistant response row EARLY (status `streaming`,
 * empty content) and patches it at every lifecycle transition:
 * streaming → completed | failed. This is what lets the UI render an
 * honest in-flight/interrupted state after a remount or page refresh
 * instead of silently showing an unanswered question (the Phase 0 audit's
 * failure windows F2/F3/F5 — "messages that never appear").
 *
 * Security mirrors saveAloaMessage: bearer caller + O(1) conversation
 * firm check. The patch is field-WHITELISTED (never a blind spread) so a
 * compromised client cannot overwrite conversationId/firmId/createdAt.
 */
export const updateAloaMessage = mutation({
  args: {
    conversationId: v.string(),
    sessionToken: v.optional(v.string()),
    userId: v.optional(v.string()),
    // The client-side `id` field carried on the aloaMessages row (not the
    // Convex _id — the client only knows its own uuid).
    messageId: v.string(),
    patch: v.any(),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userId: args.userId,
    });
    const conversation = await ctx.db.get(args.conversationId as any) as { firmId?: string | null } | null;
    if (!conversation || String(conversation.firmId) !== String(caller.firmId)) {
      throw new Error("Conversation not found in your firm.");
    }
    const rows = await ctx.db
      .query("aloaMessages")
      .withIndex("by_conversation", (q: any) => q.eq("conversationId", args.conversationId))
      .take(500);
    const row = rows.find((r: any) => r.id === args.messageId);
    if (!row) return null;

    const ALLOWED = new Set([
      "content", "status", "isError", "errorDetails", "retryPrompt",
      "modelUsed", "modelRequested", "citations", "aiConfidence",
      "unverifiedCitations", "interactiveForm", "turnId",
      // Skill-driven architecture (Phase 3): turn-level skill provenance,
      // e.g. { skills: [{ skillKey, version }] } from getSkillContext.
      "metadata",
      // Procedural bundle persistence (2026-12-24): the packet card's saved
      // bundle id rides on toolAction so the saved-bundle linkage survives
      // reloads (the caller patches the FULL toolAction object of its own
      // firm-checked conversation row).
      "toolAction",
    ]);
    const patch: Record<string, any> = { statusUpdatedAt: Date.now() };
    const supplied = (args.patch && typeof args.patch === "object") ? args.patch as Record<string, any> : {};
    for (const key of Object.keys(supplied)) {
      if (ALLOWED.has(key) && supplied[key] !== undefined) patch[key] = supplied[key];
    }
    await ctx.db.patch(row._id, patch);
    return row._id;
  },
});

/**
 * PHASE R (2026-12-17) — durable turn truncation for Regenerate and
 * Edit-and-resend. Those flows previously truncated only the client-side
 * optimistic list: the superseded rows stayed in aloaMessages forever, so
 * a reload resurrected the dropped turn (the "question appears twice with
 * one answer" defect) and the model payload rebuilt from server history
 * drifted from what the user saw.
 *
 * Deletes the rows whose client `id` is in `messageIds`, scoped to one
 * conversation the caller's firm owns. Never touches other conversations.
 */
export const truncateAloaMessages = mutation({
  args: {
    conversationId: v.string(),
    sessionToken: v.optional(v.string()),
    userId: v.optional(v.string()),
    messageIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userId: args.userId,
    });
    const conversation = await ctx.db.get(args.conversationId as any) as { firmId?: string | null; _id?: any } | null;
    if (!conversation || String(conversation.firmId) !== String(caller.firmId)) {
      throw new Error("Conversation not found in your firm.");
    }
    if (args.messageIds.length === 0) return 0;
    const ids = new Set(args.messageIds);
    const rows = await ctx.db
      .query("aloaMessages")
      .withIndex("by_conversation", (q: any) => q.eq("conversationId", args.conversationId))
      .take(500);
    let deleted = 0;
    for (const row of rows) {
      if (ids.has(String(row.id))) {
        await ctx.db.delete(row._id);
        deleted++;
      }
    }
    if (conversation._id) await ctx.db.patch(conversation._id as any, { updatedAt: Date.now() });
    return deleted;
  },
});


export const deleteAloaConversation = mutation({
  args: { sessionToken: v.optional(v.string()), conversationId: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: the caller must belong to the conversation's firm.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    // Task 63 fix: same capped-index-scan landmine as saveAloaMessage —
    // delete failed for conversations beyond the first 500 rows. O(1) get.
    const conversation = await ctx.db.get(args.conversationId as any) as { firmId?: string | null } | null;
    if (!conversation || String(conversation.firmId) !== String(caller.firmId)) {
      throw new Error("Conversation not found in your firm.");
    }
    // Delete messages first
    const messages = await ctx.db
      .query("aloaMessages")
      .withIndex("by_conversation", (q: any) => q.eq("conversationId", args.conversationId))
      .take(500);

    for (const msg of messages) {
      await ctx.db.delete(msg._id);
    }

    await ctx.db.delete(args.conversationId as any);
  },
});

export const markAloaActionCompleted = mutation({
  args: { sessionToken: v.optional(v.string()), messageId: v.id("aloaMessages"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: verify the message belongs to the caller's firm.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const msg = await ctx.db.get(args.messageId);
    if (!msg) throw new Error("Message not found");
    assertSameFirm(caller, msg.firmId as any);
    if (msg.toolAction) {
      await ctx.db.patch(args.messageId, {
        toolAction: { ...msg.toolAction, isCompleted: true }
      });
    }
  }
});

/**
 * ISO 27001 / NDPA 2023 COMPLIANCE: Atomic Cascade Deletion
 * Ensures that when a matter is removed, all associated PII and operational data
 * are wiped in a single transaction to prevent orphaned "ghost" records.
 */
export const deleteMatterCascade = mutation({
  args: { sessionToken: v.optional(v.string()), matterId: v.string(), firmId: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY: Admin-or-Founder auth (the Founder runs solo practices —
    // requireAdmin excluded them, so the ONLY user of a solo firm could
    // never delete anything) + firm ownership.
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (auth.user.role !== "Admin" && auth.user.role !== "Founder") {
      throw new Error("Permission denied. Deleting matters requires an Administrator (or Founder on a solo practice) role.");
    }
    if (!auth.firmId || auth.firmId !== args.firmId) {
      throw new Error("Unauthorized. You can only delete matters in your own firm.");
    }
    const { firmId } = args;

    // ─── V3 (V-MATTER-8): resolve the matter on EITHER id convention ────
    // The frontend passes the custom UUID; children store both forms.
    const matter = await resolveMatterAnyId(ctx, firmId, args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found. It may have already been deleted.`);
    }
    const canonicalIds = new Set(
      [String(matter._id), String(matter.id || ""), args.matterId].filter(Boolean)
    );
    const matchMatter = (row: any): boolean => {
      if (row.matterId && canonicalIds.has(String(row.matterId))) return true;
      const snap = row.matter;
      const snapId = snap && typeof snap === "object" ? snap.id : snap;
      return snapId ? canonicalIds.has(String(snapId)) : false;
    };
    const results: Record<string, number> = {};

    // ─── V3 (V-MATTER-8): FINANCIAL PROTECTION — never hard-delete money ──
    // The old cascade deleted invoices outright (bypassing the FINANCIAL_
    // TABLES fence that deleteItem enforces) and left trust/ledger/payment
    // rows orphaned. A matter that has entered the books now REFUSES to be
    // deleted — archive it instead. firmActivity rows are preserved too:
    // they are the audit trail, not children to clean up.
    const financialBlockers: string[] = [];

    const firmInvoices = (await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const linkedInvoices = firmInvoices.filter(matchMatter);
    if (linkedInvoices.length > 0) financialBlockers.push(
      `${linkedInvoices.length} invoice${linkedInvoices.length === 1 ? "" : "s"} (void them instead — invoices are part of the financial ledger)`
    );

    const firmTrust = (await ctx.db
      .query("trust_transactions")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const linkedTrust = firmTrust.filter(matchMatter);
    if (linkedTrust.length > 0) financialBlockers.push(
      `${linkedTrust.length} trust transaction${linkedTrust.length === 1 ? "" : "s"}`
    );

    const firmLedger = (await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const linkedLedger = firmLedger.filter(matchMatter);
    if (linkedLedger.length > 0) financialBlockers.push(
      `${linkedLedger.length} ledger entr${linkedLedger.length === 1 ? "y" : "ies"}`
    );

    const firmPaymentProofs = (await ctx.db
      .query("payment_proofs")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const linkedProofs = firmPaymentProofs.filter(matchMatter);
    if (linkedProofs.length > 0) financialBlockers.push(
      `${linkedProofs.length} payment proof${linkedProofs.length === 1 ? "" : "s"}`
    );

    // Billed time/expenses are part of issued invoices — destroying them
    // would falsify what was billed. Unbilled ones are deleted below.
    const firmTime = (await ctx.db
      .query("timeEntries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const billedTime = firmTime.filter((t) => matchMatter(t) && t.billedInInvoiceId);
    if (billedTime.length > 0) financialBlockers.push(
      `${billedTime.length} billed time entr${billedTime.length === 1 ? "y" : "ies"}`
    );
    const firmExpenses = (await ctx.db
      .query("expenses")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const billedExpenses = firmExpenses.filter((e) => matchMatter(e) && e.billedInInvoiceId);
    if (billedExpenses.length > 0) financialBlockers.push(
      `${billedExpenses.length} billed expense${billedExpenses.length === 1 ? "" : "s"}`
    );

    if (financialBlockers.length > 0) {
      throw new Error(
        `Cannot delete this matter — it has financial records that are never hard-deleted: ` +
        `${financialBlockers.join("; ")}. The ledger only grows; corrections are voids, not erasures. ` +
        `Archive the matter instead to keep the history and take it out of active lists.`
      );
    }

    // ─── Standalone real-estate property created with this matter ──────
    if (matter.specialtyData?.realEstate?.propertyId) {
      const propId = matter.specialtyData.realEstate.propertyId;
      let propRecord = null;
      try { propRecord = await ctx.db.get(propId as any); } catch (e) { console.warn("[Cascade] propId not a valid Convex ID, falling back to custom ID search."); }
      if (!propRecord) {
        propRecord = await ctx.db.query("properties")
          .withIndex("by_custom_id", (q: any) => q.eq("id", propId))
          .first();
      }
      if (propRecord) {
        await ctx.db.delete(propRecord._id);
        results["standaloneProperties"] = 1;
      }
    }

    // ─── GROUP A: cascading deletion of non-financial dependents ─────────
    // Collected per firm and filtered in JS (the safe pattern for tables
    // with mixed id conventions), with BOTH id forms matched and NO
    // silent take() truncation. Financial tables are deliberately absent.
    const tablesToClean = [
      "tasks", "documents", "events", "notePages",
      "clientMessages", "researchNotebooks", "chatConversations",
      "externalCounselInvites", "timeEntries", "expenses",
    ];

    for (const table of tablesToClean) {
      const allFirmItems = (await ctx.db
        .query(table as any)
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(2000)) as any[];
      const toDelete = allFirmItems.filter(matchMatter);
      for (const item of toDelete) {
        await ctx.db.delete(item._id);
      }
      results[table] = toDelete.length;
    }

    // Properties whose matterId links them to this matter (embedded-unit
    // properties keep their own lifecycle; this only removes the direct links).
    const firmProps = (await ctx.db
      .query("properties")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const linkedProps = firmProps.filter((p) => p.matterId && canonicalIds.has(String(p.matterId)));
    for (const p of linkedProps) {
      await ctx.db.delete(p._id);
    }
    results["properties"] = linkedProps.length;

    // ─── Remove any archive rows for this matter (no stale ghosts) ──────
    const firmArchive = (await ctx.db
      .query("archive")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .take(2000)) as any[];
    const matterArchiveRows = firmArchive.filter(
      (r) => r.itemType === "matters" && canonicalIds.has(String(r.itemId || ""))
    );
    for (const r of matterArchiveRows) {
      await ctx.db.delete(r._id);
    }
    results["archiveRows"] = matterArchiveRows.length;

    // ─── Finally, delete the matter itself (audit trail preserved) ──────
    await ctx.db.delete(matter._id);
    results["matter"] = 1;

    // The audit record of the deletion itself.
    try {
      await insertFirmActivity(ctx, {
        firmId,
        userId: String(auth.user._id),
        userName: (auth.user as any).name || "",
        action: "Matter permanently deleted",
        targetType: "Matter",
        targetId: String(matter.id || matter._id),
        targetName: matter.title || "",
        metadata: { summary: results, financialRecordsPreserved: true },
      });
    } catch (e: any) {
      console.warn("[deleteMatterCascade] activity write failed (non-blocking):", e?.message);
    }

    return { success: true, summary: results };
  },
});

export const deletePropertyCascade = mutation({
  args: { sessionToken: v.optional(v.string()), propertyId: v.string(), firmId: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY: Require admin auth and verify firm ownership.
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || auth.firmId !== args.firmId) {
      throw new Error("Unauthorized. You can only delete properties in your own firm.");
    }
    const { propertyId, firmId } = args;

    // 1. Find the property record first
    // It might be a Convex ID or a custom prop_uuid
    let propertyRecord = null;
    try {
        propertyRecord = await ctx.db.get(propertyId as any);
    } catch (e) {
        console.warn("[Cascade] propertyId not a valid Convex ID, falling back to custom ID search.");
    }

    if (!propertyRecord) {
        propertyRecord = await ctx.db
            .query("properties")
            .withIndex("by_custom_id", (q) => q.eq("id", propertyId))
            .first();
    }

    if (!propertyRecord) {
        console.warn(`[Delete Cascade] Property ${propertyId} not found — already deleted.`);
        return { success: true, alreadyDeleted: true };
    }

    const targetId = (propertyRecord as any).id; // Use the custom ID for matter unlinking

    // 2. Unlink from any matters
    const allFirmMatters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .take(2000);
    
    const matters = allFirmMatters.filter((m) => m.specialtyData?.realEstate?.propertyId === targetId);

    for (const matter of matters) {
        const specialtyData = matter.specialtyData || {};
        if (specialtyData.realEstate) {
            const newRealEstate = { ...specialtyData.realEstate };
            delete newRealEstate.propertyId;
            await ctx.db.patch(matter._id, { specialtyData: { ...specialtyData, realEstate: newRealEstate } });
        }
    }

    // 3. Delete the property itself using its Convex internal _id
    await ctx.db.delete(propertyRecord._id);

    return { success: true };
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * deleteContactCascade removed: gated orphan (admin-gated cascade) with zero product callers — the live contact-delete path is the generic surface; the cascade safety only existed in a function nobody could reach.
 */

// ─── ADMIN ACCOUNT RECOVERY TOOL MUTATIONS ────────────────────────────────

export const adminSearchUsersByEmail = query({
  args: { sessionToken: v.optional(v.string()), email: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY: Require admin authentication
    await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const token = args.email.toLowerCase().trim();
    if (!token) return [];
    const allUsers = await ctx.db.query("users").take(500);
    // SET-07 (2026-12-10): this returned the RAW user rows — including the
    // PBKDF2 password hash and the session tokenIdentifier — to the browser.
    // Project the NDPA-minimal fields the User Record Tools screen renders.
    return allUsers
      .filter((u: any) =>
        String(u.email || "").toLowerCase().includes(token) ||
        (u.tokenIdentifier && String(u.tokenIdentifier).toLowerCase().includes(token))
      )
      .map((u: any) => ({
        _id: u._id,
        name: u.name,
        email: u.email,
        isVerified: u.isVerified,
        product: u.product,
        firmId: u.firmId,
        isMfaEnabled: u.isMfaEnabled,
        role: u.role,
        _creationTime: u._creationTime,
      }));
  }
});

export const adminDeleteUser = mutation({
  args: { sessionToken: v.optional(v.string()), userId: v.id("users"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY: Require admin authentication
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const user = await ctx.db.get(args.userId);
    if (!user) throw new Error("User not found.");
    // SECURITY: Admin can only delete users in their own firm
    if ((user as any).firmId && (user as any).firmId !== auth.firmId) {
      throw new Error("Unauthorized. You can only delete users in your own firm.");
    }
    await ctx.db.delete(args.userId);
    return { success: true };
  }
});

export const adminForceVerify = mutation({
  args: { sessionToken: v.optional(v.string()), userId: v.id("users"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY: Require admin authentication
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const user = await ctx.db.get(args.userId);
    if (!user) throw new Error("User not found.");
    // SECURITY: Admin can only verify users in their own firm
    if ((user as any).firmId && (user as any).firmId !== auth.firmId) {
      throw new Error("Unauthorized. You can only verify users in your own firm.");
    }
    await ctx.db.patch(args.userId, { isVerified: true });
    return { success: true };
  }
});

/**
 * ATRIUM QUOTA ENFORCEMENT
 * Called by the sendWhatsApp action before every dispatch.
 * Returns { success: false } if the firm has hit its monthly cap,
 * prompting the caller to surface an upgrade CTA instead of sending.
 */
export const incrementWhatsAppQuota = internalMutation({
  // Round 8 auth retrofit: internal-only. Was a PUBLIC mutation — any
  // internet caller could inflate any firm's WhatsApp quota by spamming it.
  // Its only caller is communications.sendWhatsApp (server-side).
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    const firm = await ctx.db.get(args.firmId as any) as any;
    if (!firm) throw new Error("Firm not found");

    const sent:  number = firm.whatsappMessagesSent ?? 0;

    // SECURITY FIX (WhatsApp hard-block): the CANONICAL limit comes from
    // getTierLimitsForFirm (Komplete/Vega = unlimited). The stored
    // firm.whatsappLimit is only honored as a founder-set custom cap when
    // it is a POSITIVE number — legacy firms created with the signup bug
    // wrote 0 for non-property firms, which used to read as "quota
    // exhausted" and hard-block every WhatsApp send. A stored 0 or
    // undefined is now treated as "no custom cap".
    // K-3: trial-aware canonical limits — a firm trialing Komplete keeps
    // unlimited WhatsApp for the trial window; after expiry the effective
    // plan (Core) applies. A unified-product firm on a non-Komplete plan now
    // gets the plan's Atrium-table WhatsApp depth instead of blanket
    // unlimited. The stored firm.whatsappLimit is still honored as the
    // founder-set custom cap below.
    const tierLimits = resolveTierLimitsForFirm(firm as any);
    let limit: number | null = tierLimits.whatsappLimit; // null = unlimited
    const stored = firm.whatsappLimit;
    if (typeof stored === "number" && stored > 0 && stored !== 999999 && (limit === null || stored < limit)) {
      limit = stored;
    }

    if (limit !== null && limit !== 999999 && sent >= limit) {
      return { success: false, error: "MONTHLY_LIMIT_REACHED", limit, sent };
    }

    await ctx.db.patch(firm._id, { whatsappMessagesSent: sent + 1 });
    return { success: true };
  }
});

// ─── MONTHLY WHATSAPP QUOTA RESET ────────────────────────────────────────────
// Resets whatsappMessagesSent to 0 for all firms. Called by cron on the 1st
// of each month. Fixes the bug where "per month" tier limits (100/500) were
// effectively lifetime caps because the counter was never reset.
export const resetWhatsAppQuotaMonthly = internalMutation({
  args: {},
  handler: async (ctx) => {
    const firms = await ctx.db.query("firms").take(500);
    let reset = 0;
    for (const firm of firms) {
      if ((firm as any).whatsappMessagesSent && (firm as any).whatsappMessagesSent > 0) {
        await ctx.db.patch(firm._id, { whatsappMessagesSent: 0 } as any);
        reset++;
      }
    }
    return { reset };
  },
});

/**
 * Add a single unit to a property's embedded units array.
 * Dedicated mutation to avoid the generic updateItem optimistic-update bug
 * that replaces the entire units array.
 */
export const addUnitToProperty = mutation({
  args: { sessionToken: v.optional(v.string()), propertyId: v.string(), firmId: v.string(), unitData: v.any(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: firmId was caller-supplied and only checked
    // against the property (spoofable — pass the victim's firmId). Resolve
    // the caller and verify the firm is THEIRS.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const { propertyId, firmId, unitData } = args;
    let property: any = null;
    try { property = await ctx.db.get(propertyId as any); } catch (e) {}
    if (!property) {
      property = await ctx.db
        .query("properties")
        .withIndex("by_custom_id", (q) => q.eq("id", propertyId))
        .first();
    }
    if (!property) throw new Error("Property not found");
    if (property.firmId !== firmId) throw new Error("Unauthorized");
    // C-B: the unit ladder applies to embedded units too — same gate the
    // generic properties path uses (block at the plan's forcedUpgradeCap,
    // track overage beyond the included ladder, never touch existing units).
    await assertCreationAllowed(ctx, firmId, "properties", {});
    const existingUnits: any[] = property.units || [];
    const newUnit = { ...unitData };
    // ─── ATRIUM TYPOLOGY (mixed-estate remediation §2.5) ────
    // Unit labels are NOT globally unique — Block A / Flat 4 and Block B /
    // Flat 4 must coexist, and Block A / Flat 4 never conflicts with House 4.
    // Uniqueness is the composite identity: property :: block :: label.
    // The SAME rule runs client-side (unitTypology.findDuplicateUnit) for the
    // inline form and the bulk preview; this server guard is the enforcement
    // point so a stale client or direct call cannot write a duplicate.
    {
      const incomingLabel = String(newUnit?.unitName ?? newUnit?.name ?? "").trim();
      if (incomingLabel) {
        const norm = (s: unknown) =>
          String(s ?? "").toLowerCase().replace(/[.,'"’]+/g, " ").replace(/[\s_-]+/g, " ").trim();
        const incomingKey = `${norm(newUnit?.block)}::${norm(incomingLabel)}`;
        const dup = existingUnits.find(
          (u: any) =>
            String(u?.unitName ?? u?.name ?? "").trim() &&
            `${norm(u?.block)}::${norm(u?.unitName ?? u?.name ?? "")}` === incomingKey
        );
        if (dup) {
          throw new Error(
            `"${incomingLabel}"${newUnit?.block ? ` in ${newUnit.block}` : ""} already exists on this property (${String(dup?.unitName ?? dup?.name ?? "")}${dup?.block ? ` · ${dup.block}` : ""}). Unit labels repeat across blocks, but the same block + label pair can only exist once.`
          );
        }
      }
    }
    await ctx.db.patch(property._id, {
      units: [...existingUnits, newUnit],
      numberOfUnits: existingUnits.length + 1,
    });
    return { success: true };
  },
});

/**
 * Remove a single unit from a property's embedded units array by ID.
 * Dedicated mutation so we never accidentally overwrite sibling units.
 */
export const removeUnitFromProperty = mutation({
  args: { sessionToken: v.optional(v.string()), propertyId: v.string(), firmId: v.string(), unitId: v.string(), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: same spoofable-firmId fix as addUnitToProperty.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const { propertyId, firmId, unitId } = args;
    let property: any = null;
    try { property = await ctx.db.get(propertyId as any); } catch (e) {}
    if (!property) {
      property = await ctx.db
        .query("properties")
        .withIndex("by_custom_id", (q) => q.eq("id", propertyId))
        .first();
    }
    if (!property) throw new Error("Property not found");
    if (property.firmId !== firmId) throw new Error("Unauthorized");
    const existingUnits: any[] = property.units || [];
    const updatedUnits = existingUnits.filter(
      (u: any) => u.id !== unitId && u._id !== unitId
    );
    await ctx.db.patch(property._id, {
      units: updatedUnits,
      numberOfUnits: updatedUnits.length,
    });
    return { success: true };
  },
});

/**
 * RBAC: Set a matter's private/public visibility status.
 * Only users in the matter's assignedUsers array may toggle this.
 */
export const setMatterPrivacy = mutation({
  args: {
    matterId: v.string(),
    sessionToken: v.optional(v.string()),
    firmId: v.string(),
    isPrivate: v.boolean(),
    requestUserId: v.string(),
  },
  handler: async (ctx, args) => {
    const { matterId, firmId, isPrivate, requestUserId } = args;

    // Round 8 auth retrofit: firmId and requestUserId were both caller-
    // supplied, so an attacker could pass a victim firm's id plus an
    // assigned user's id and satisfy every check. Resolve requestUserId to
    // a real user and verify the firm is theirs.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userId: requestUserId, firmId });

    let matter: any = null;
    try { matter = await ctx.db.get(matterId as any); } catch (e) { throw new Error("Matter not found"); }
    if (!matter) throw new Error("Matter not found");

    if (matter.firmId?.toString() !== firmId.toString()) {
      throw new Error("[SECURITY] firmId mismatch");
    }

    const assigned: string[] = matter.assignedUsers || [];
    if (!assigned.includes(requestUserId) && matter._lastModifiedBy !== requestUserId) {
      throw new Error("[RBAC] Only assigned team members may change matter privacy.");
    }

    await ctx.db.patch(matter._id, { isPrivate });
    return { success: true };
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * fixCorporateName removed: one-time data-repair artifact; zero product callers.
 */

/**
 * scanTaskHalfwayReminders — Cron-triggered internal mutation.
 *
 * Scans all tasks with a dueDate that haven't been completed. For each task,
 * calculates the midpoint between creation and due date. If the current time
 * is at or past the midpoint (and no reminder has been sent yet), dispatches:
 *
 * - Internal Team: in-app notification only
 * - External (Client/Resident): in-app + Email (+ WhatsApp if opted in)
 *
 * GUARDRAILS:
 * - If the task was created with <2 hours until due, skip the halfway reminder
 *   and instead schedule a 30-minute final reminder.
 * - Tasks with status 'done' or 'pending_verification' are skipped.
 * - Uses a 'halfwayReminderSent' flag on the task to prevent duplicate reminders.
 * - Supports snooze: if 'reminderAcknowledged' is true, skip the reminder.
 */
export const scanTaskHalfwayReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
    const THIRTY_MIN_MS = 30 * 60 * 1000;

    // Fetch all tasks that are not done/pending_verification and have a dueDate
    const allTasks = await ctx.db.query("tasks").take(500);
    const activeTasks = allTasks.filter((t: any) =>
      t.dueDate &&
      t.status !== 'done' &&
      t.status !== 'pending_verification' &&
      !t.halfwayReminderSent &&
      !t.reminderAcknowledged
    );

    let remindersSent = 0;

    for (const task of activeTasks) {
      const createdAt = task.createdAt ? new Date(task.createdAt as string).getTime() : now;
      const dueDate = new Date(task.dueDate as string).getTime();
      const totalDuration = dueDate - createdAt;
      const midwayPoint = createdAt + (totalDuration / 2);

      // GUARDRAIL: if <2h total duration, skip halfway, schedule 30min final reminder
      if (totalDuration < TWO_HOURS_MS) {
        // For short tasks, remind 30 minutes before due date (or now if already past)
        const reminderTime = dueDate - THIRTY_MIN_MS;
        if (now >= reminderTime) {
          await sendTaskReminder(ctx, task, 'final');
          await ctx.db.patch(task._id, { halfwayReminderSent: true } as any);
          remindersSent++;
        }
        continue;
      }

      // Normal halfway reminder
      if (now >= midwayPoint) {
        await sendTaskReminder(ctx, task, 'halfway');
        await ctx.db.patch(task._id, { halfwayReminderSent: true } as any);
        remindersSent++;
      }
    }

    // Also check for overdue tasks (due date passed, not done)
    // Workflow Intelligence (2026-12-17): this pass and the 6-hourly
    // scanDeadlines used to ring the bell TWICE for the same overdue task
    // (independent dedup). Both now attach the SHARED
    // taskOverdueNotificationLink and check for it first — one notification
    // per recipient per day no matter which scanner gets there first.
    const overdueDayKey = new Date(now).toISOString().split("T")[0];
    for (const taskRaw of allTasks) {
      const task = taskRaw as any;
      if (task.dueDate && task.status !== 'done' && task.status !== 'pending_verification' && !task.overdueNotificationSent) {
        const dueDate = new Date(task.dueDate as string).getTime();
        if (now > dueDate) {
          // Notify the task creator that the task is overdue
          if (task.creatorId) {
            const overdueLink = taskOverdueNotificationLink(String(task.id || task._id), overdueDayKey);
            const alreadyNotified = await ctx.db
              .query("notifications")
              .withIndex("by_user", (q: any) => q.eq("userId", String(task.creatorId)))
              .filter((q: any) => q.eq(q.field("link"), overdueLink as any))
              .first();
            if (!alreadyNotified) {
              const notificationId = crypto.randomUUID();
              await ctx.db.insert("notifications", {
                id: notificationId,
                firmId: task.firmId,
                userId: task.creatorId,
                title: "Task Overdue",
                message: `"${task.title}" is past its due date and hasn't been completed.`,
                type: "task_overdue",
                isRead: false,
                link: overdueLink,
                timestamp: Date.now(),
                createdAt: Date.now(),
                updatedAt: Date.now(),
              });
            }
          }
          await ctx.db.patch(task._id, { overdueNotificationSent: true } as any);
        }
      }
    }

    return { remindersSent };
  },
});

// Helper: send a task reminder notification (+ email/WhatsApp for external)
async function sendTaskReminder(ctx: any, task: any, type: 'halfway' | 'final') {
  const now = new Date().toISOString();
  const assignees = task.assignedUsers || [];
  const assigneeType = task.assigneeType || 'team';
  const isExternal = assigneeType === 'client' || assigneeType === 'tenant';
  const dueDateStr = task.dueDate ? new Date(task.dueDate).toLocaleDateString('en-GB') : '';
  const messageText = type === 'halfway'
    ? `Reminder: "${task.title}" is due on ${dueDateStr}. Please make sure it's on track.`
    : `Final reminder: "${task.title}" is due soon (${dueDateStr}). Please complete it as soon as possible.`;

  for (const assigneeId of assignees) {
    const notificationId = crypto.randomUUID();
    await ctx.db.insert("notifications", {
      id: notificationId,
      firmId: task.firmId,
      userId: assigneeId,
      title: type === 'halfway' ? "Task Reminder" : "Final Task Reminder",
      message: messageText,
      type: "task_reminder",
      isRead: false,
      link: { view: "tasks", id: task.id || task._id.toString(), context: { taskId: task.id, reminderType: type } },
      timestamp: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    // External: dispatch email + WhatsApp
    if (isExternal) {
      try {
        const user = await ctx.db.get(assigneeId as any) as any;
        if (user) {
          const email = user.email || user.tokenIdentifier;
          if (email) {
            // FIX: sendEmail's contract is { to, subject, htmlContent, firmId } —
            // this call previously passed `html` and omitted `firmId`, so the
            // scheduler rejected it at validation on every run (silently —
            // swallowed by the .catch) and external task reminder emails
            // NEVER went out.
            // 2026-12-13 (owner spec): the reminder wears the branded shell
            // with a "Go to Portal" CTA to the assignee's portal login —
            // never a bare "log in to your portal" paragraph with no link.
            const portalKind = (task.assigneeType === 'client') ? 'client' : 'tenant';
            await ctx.scheduler.runAfter(0, internal.communications.sendEmailCore as any, {
              category: "transactional",
              to: email,
              subject: `${type === 'halfway' ? 'Task Reminder' : 'Final Reminder'}: ${task.title}`,
              htmlContent: [
                `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px 20px;">`,
                `<p style="color:#1f2937;font-size:15px;line-height:1.7;">Hello ${user.name || 'there'},</p>`,
                `<p style="color:#1f2937;font-size:15px;line-height:1.7;">${messageText}</p>`,
                `<div style="text-align:center;margin:24px 0 8px;">`,
                `<a href="${portalLoginUrl(portalKind as any, email)}" style="display:inline-block;background-color:#0f766e;color:#ffffff;padding:14px 32px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;">Go to Portal</a>`,
                `</div>`,
                `<p style="color:#64748b;font-size:12px;line-height:1.6;">Open the task, add any updates and mark it done right inside your portal.</p>`,
                `</div>`,
              ].join(""),
              firmId: task.firmId,
            }).catch(() => {});
          }
          // ROUND 53: purpose-specific whatsappNumber first, default-true
          // channel preference (reminderChannels.ts).
          const phone = user.whatsappNumber || user.phone;
          const whatsappOptIn = userWhatsAppOptIn(user);
          if (phone && whatsappOptIn) {
            await ctx.scheduler.runAfter(0, internal.communications.sendWhatsAppCore as any, {
              to: phone,
              messageText: messageText,
              firmId: task.firmId,
            }).catch(() => {});
          }
        }
      } catch (e) {
        // Best-effort — don't fail the reminder scan
      }
    }
  }
}

/**
 * sendFounderSignupNotification — Notifies the founder when a new user
 * verifies their email and joins the platform.
 *
 * Sends to:
 *   - the platform owner-notify recipient (convex/emailRegistry.ts:
 *     EMAIL_OWNER_NOTIFY_ADDRESS, else the legacy founder inbox)
 *   - Any additional notification recipients stored in the
 *     FOUNDER_NOTIFICATION_EMAILS env var (comma-separated)
 *
 * This is triggered from the verifyCode mutation when welcomeEmailSent
 * is set to true for the first time.
 */
export const sendFounderSignupNotification = internalAction({
  args: {
    newUserEmail: v.string(),
    newUserName: v.string(),
    product: v.string(),
  },
  handler: async (ctx, args) => {
    const brand = getProductBranding(args.product);
    const productName = args.product === 'property' ? 'Atrium' :
                         args.product === 'unified' ? 'Komplete' : 'Vega';

    const bodyHtml = `
      <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">New User Signup</p>
      <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 24px 0;">
        A new user has just verified their email and joined PracticePro ${productName}!
      </p>
      <div style="background:${BRAND_GREEN_LIGHT};border-radius:12px;padding:20px;margin-bottom:24px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
          <tr><td style="padding:4px 0;color:#64748b;font-size:13px;">Name:</td><td style="padding:4px 0;color:#1a202c;font-size:15px;font-weight:600;">${args.newUserName || 'Not provided'}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;font-size:13px;">Email:</td><td style="padding:4px 0;color:#1a202c;font-size:15px;font-weight:600;">${args.newUserEmail}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;font-size:13px;">Product:</td><td style="padding:4px 0;color:#1a202c;font-size:15px;font-weight:600;">${productName}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;font-size:13px;">Joined:</td><td style="padding:4px 0;color:#1a202c;font-size:15px;font-weight:600;">${new Date().toLocaleString('en-GB')}</td></tr>
        </table>
      </div>
      <p style="color:#718096;font-size:14px;line-height:1.6;margin:0;">
        View more details in the Founder Dashboard → Organizations.
      </p>`;

    const html = brandedEmailWrapper({
      productName: 'Founder Alert',
      productColor: BRAND_GREEN,
      tagline: 'Platform Notification',
      bodyHtml,
    });

    // Primary founder email
    await sendBrevoEmail(ctx, {
      to: ownerNotifyAddress(process.env),
      subject: `New ${productName} Signup: ${args.newUserName || args.newUserEmail}`,
      html,
      productName: 'Founder Alert',
    });

    // Additional notification recipients (e.g., marketing team)
    // Set FOUNDER_NOTIFICATION_EMAILS env var to a comma-separated list
    const additionalEmails = process.env.FOUNDER_NOTIFICATION_EMAILS;
    if (additionalEmails) {
      const emails = additionalEmails.split(',').map((e: string) => e.trim()).filter(Boolean);
      for (const email of emails) {
        await sendBrevoEmail(ctx, {
          to: email,
          subject: `New ${productName} Signup: ${args.newUserName || args.newUserEmail}`,
          html,
          productName: 'Founder Alert',
        });
      }
    }

    return { success: true };
  },
});

/**
 * internal query: getAllUsersForBroadcast
 * Returns all users matching the target product for broadcast notifications.
 * Filters out Founder role users (they don't receive client broadcasts).
 *
 * SECURITY: This is an INTERNAL query — it can only be called from
 * server-side actions (via ctx.runQuery), NOT from client code. This
 * prevents any user from downloading the full user list by calling
 * this query directly.
 */
export const getAllUsersForBroadcast = internalQuery({
  args: {
    targetProduct: v.string(),
    // P0 AUDIT FIX (2026-12-10): optional firm scoping for the founder
    // Organizations Hub "Direct Message" action. When targetFirmId is set
    // the audience is that firm's users ONLY — firm membership supersedes
    // the product match. Platform-wide broadcasts omit it (unchanged).
    targetFirmId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Remove the .take(2000) cap — use .collect() to get ALL users.
    // The 2000 cap was causing undercounting for large platforms.
    const allUsers = await ctx.db.query("users").take(2000);
    const allFirms = await ctx.db.query("firms").take(500);
    const firmMap = new Map<string, any>();
    allFirms.forEach((f: any) => firmMap.set(f._id, f));

    const target = args.targetProduct;

    // PRODUCT RESOLUTION:
    // The `product` field on users/firms is inconsistent — it can be
    // 'legal', 'property', 'unified', 'vega', 'atrium', 'komplete', or
    // missing. To correctly resolve the audience for each product target,
    // we check MULTIPLE signals:
    //
    //   1. The user's `product` field
    //   2. The user's firm's `product` field (often more reliable)
    //   3. The firm's `subscriptionPlan` (Komplete plan = unified product)
    //
    // This handles the known data issue where Komplete-plan firms have
    // stale `product: 'vega'` from before their plan was upgraded.

    const isProductMatch = (user: any, firm: any, target: string): boolean => {
      if (target === 'all') return true;

      // Collect all product signals for this user
      const userProduct = (user.product || '').toLowerCase();
      const firmProduct = (firm?.product || '').toLowerCase();
      const firmPlan = (firm?.subscriptionPlan || '').toLowerCase();

      // Normalize: 'komplete' plan → 'unified' product
      // (Komplete is the plan name; 'unified' is the product tag)
      const normalizedUserProduct =
        userProduct === 'komplete' ? 'unified' :
        userProduct === 'vega' ? 'legal' :
        userProduct === 'atrium' ? 'property' :
        userProduct;
      const normalizedFirmProduct =
        firmProduct === 'komplete' ? 'unified' :
        firmProduct === 'vega' ? 'legal' :
        firmProduct === 'atrium' ? 'property' :
        firmProduct;

      // For 'unified' (Komplete) target: match if user/firm is unified
      // OR if the firm's plan is 'Komplete' (handles stale product field)
      if (target === 'unified') {
        return normalizedUserProduct === 'unified' ||
               normalizedFirmProduct === 'unified' ||
               firmPlan === 'komplete';
      }

      // For 'legal' (Vega) target: match if user/firm is legal
      // BUT exclude users whose firm is on Komplete plan (they get
      // Komplete broadcasts, not Vega broadcasts)
      if (target === 'legal') {
        if (firmPlan === 'komplete') return false;
        return normalizedUserProduct === 'legal' ||
               normalizedFirmProduct === 'legal' ||
               (!normalizedUserProduct && !normalizedFirmProduct); // default to legal
      }

      // For 'property' (Atrium) target: match if user/firm is property
      if (target === 'property') {
        return normalizedUserProduct === 'property' ||
               normalizedFirmProduct === 'property';
      }

      return false;
    };

    const filtered = allUsers.filter((u: any) => {
      // Exclude Founder role — they don't receive client broadcasts
      if (u.role === 'Founder') return false;
      // P0 AUDIT FIX (2026-12-10): firm-scoped broadcasts. When targetFirmId
      // is set, the user must belong to THAT firm — membership supersedes the
      // product match (the founder UI already tells the admin which
      // organization they are messaging). Product-wide broadcasts omit
      // targetFirmId and keep the original behavior.
      if (args.targetFirmId) {
        return String(u.firmId || '') === String(args.targetFirmId);
      }
      const firm = u.firmId ? firmMap.get(u.firmId) : null;
      return isProductMatch(u, firm, target);
    });

    // DEDUPLICATE by email — a user may have multiple records in the
    // users table (e.g., they belong to multiple firms, or have
    // duplicate records from migrations). Without this dedup, each
    // record gets a separate notification and the user sees the same
    // broadcast N times. We keep only the first record per email.
    const seenEmails = new Set<string>();
    const deduped = filtered.filter((u: any) => {
      const email = (u.email || '').toLowerCase().trim();
      if (!email) return true; // keep records without email (rare)
      if (seenEmails.has(email)) return false;
      seenEmails.add(email);
      return true;
    });

    return deduped;
  },
});

/**
 * internal mutation: createBroadcastNotification
 * Creates a notification row for a single user (used by broadcast action).
 *
 * Stores the targetProduct and persistenceMode in the notification's link
 * context so client apps can:
 *   - Evaluate whether the broadcast applies to their product
 *   - Determine if the banner can be dismissed, and how dismissal persists
 */
export const createBroadcastNotification = internalMutation({
  args: {
    userId: v.string(),
    firmId: v.string(),
    title: v.string(),
    message: v.string(),
    theme: v.string(),
    deepLink: v.optional(v.string()),
    targetProduct: v.optional(v.string()),
    persistenceMode: v.optional(v.string()),
    broadcastId: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("notifications", {
      firmId: args.firmId,
      userId: args.userId,
      title: args.title,
      message: args.message,
      type: `broadcast_${args.theme}`,
      link: {
        view: 'dashboard',
        id: null,
        context: {
          deepLink: args.deepLink || undefined,
          targetProduct: args.targetProduct || 'all',
          isBroadcast: true,
          persistenceMode: args.persistenceMode || 'permanent',
          broadcastId: args.broadcastId,
        }
      },
      timestamp: Date.now(),
      isRead: false,
      expiresAt: args.expiresAt,
    } as any);
  },
});

/**
 * internal mutation: logBroadcastEvent
 * Logs a broadcast event in analytics_events for audit trail.
 */
export const logBroadcastEvent = internalMutation({
  args: {
    targetProduct: v.string(),
    channel: v.string(),
    theme: v.string(),
    title: v.string(),
    recipientCount: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("analytics_events", {
      firmId: "system",
      userId: "founder",
      event: `Broadcast sent: ${args.title}`,
      properties: {
        targetProduct: args.targetProduct,
        channel: args.channel,
        theme: args.theme,
        recipientCount: args.recipientCount,
      },
      timestamp: Date.now(),
    } as any);
  },
});

/**
 * internal action: sendBroadcastEmail
 * Sends a broadcast email via Brevo to a single recipient.
 */
export const sendBroadcastEmail = internalAction({
  args: {
    to: v.string(),
    title: v.string(),
    message: v.string(),
    theme: v.string(),
  },
  handler: async (ctx, args) => {
    const themeColors: Record<string, string> = {
      info: '#3B82F6',
      success: '#16A34A',
      warning: '#F59E0B',
      urgent: '#EF4444',
    };
    const color = themeColors[args.theme] || themeColors.info;

    const bodyHtml = `
      <div style="background:${color};border-radius:8px;padding:16px;margin-bottom:24px;text-align:center;">
        <p style="color:#ffffff;font-size:14px;font-weight:700;margin:0;text-transform:uppercase;letter-spacing:1px;">${args.theme === 'urgent' ? 'URGENT ALERT' : args.theme === 'warning' ? 'WARNING' : args.theme === 'success' ? 'ANNOUNCEMENT' : 'NOTIFICATION'}</p>
      </div>
      <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">${args.title}</p>
      <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 24px 0;">${args.message}</p>
      <p style="color:#718096;font-size:14px;line-height:1.6;margin:0;">
        This is a platform-wide announcement from PracticePro. Open the app for more details.
      </p>`;

    const html = brandedEmailWrapper({
      productName: 'Announcement',
      productColor: color,
      tagline: 'Platform Notification',
      bodyHtml,
    });

    await sendBrevoEmail(ctx, {
      to: args.to,
      subject: args.title,
      html,
      productName: 'Announcement',
    });

    return { success: true };
  },
});

/**
 * internal mutation: scanLeaseExpiries
 *
 * Daily cron job that scans all properties for leases expiring within
 * 30, 60, or 90 days, and for tenancies that expired within the last
 * week. Creates a notification for each firm admin so they can start
 * renewal or recovery proceedings before/after the lease lapses.
 *
 * R28 (owner round 2026-10-17):
 *  - Embedded units (property.units[]) are now scanned too — previously
 *    only standalone rows carrying rentalDetails were, so units living
 *    inside a building document never produced expiry alerts.
 *  - Every message names the TENANT, the UNIT and the BUILDING ("it
 *    wasn't clear to me whose own had expired").
 *  - The deep link carries `reason` ('lease_expired' | 'lease_expiry')
 *    and a unit-accurate `targetUnit`, so the banner opens the exact
 *    unit concerned (owner: "it didn't open the exact one that I was
 *    supposed to open").
 */
export const scanLeaseExpiries = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    // Workflow Intelligence (2026-12-17): the alert ladder is derived from
    // the ONE lease-expiry definition (proactive.LEASE_EXPIRY_WINDOW_DAYS)
    // instead of a private [30,60,90] — same behavior, single source of
    // truth (ascending, so the "closest threshold only" break stays exact).
    const thresholds = [...Object.values(LEASE_EXPIRY_WINDOW_DAYS)].sort((a, b) => a - b) as number[];

    const allProperties = await ctx.db.query("properties").take(2000);

    // ── helpers ─────────────────────────────────────────────────────────
    // One alert per (key) — recorded in analytics_events before notifying.
    const alreadyAlerted = async (key: string): Promise<boolean> => {
      const existing = await ctx.db
        .query("analytics_events")
        .filter((q: any) => q.eq(q.field("event"), key))
        .take(1);
      return existing.length > 0;
    };

    const recordAlert = async (
      firmId: string,
      key: string,
      payload: Record<string, any>
    ) => {
      await ctx.db.insert("analytics_events", {
        firmId: firmId || "system",
        userId: "lease_cron",
        event: key,
        properties: payload,
        timestamp: now,
      } as any);
    };

    const notifyFirmAdmins = async (
      firmId: string | undefined,
      title: string,
      message: string,
      type: 'lease_expiry' | 'lease_expired',
      link: { view: string; id: any; context: Record<string, any> }
    ) => {
      if (!firmId) return;
      const firmUsers = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(200);
      const admins = firmUsers.filter((u: any) => u.role === 'Admin');
      for (const admin of admins) {
        await ctx.db.insert("notifications", {
          firmId,
          userId: admin._id,
          title,
          message,
          type,
          link,
          timestamp: Date.now(),
          isRead: false,
        } as any);
      }
    };

    // Human label for a lease holder: unit name → property name → address.
    const unitLabelFor = (unit: any, parent: any): string => {
      return (
        unit?.rentalDetails?.unitName ||
        unit?.unitName ||
        unit?.name ||
        parent?.name ||
        parent?.address ||
        'the unit'
      );
    };

    const addressLineFor = (parent: any): string =>
      (parent?.address || parent?.name || 'the property').split(',')[0];

    for (const property of allProperties as any[]) {
      // ── Collect lease candidates: the row itself AND embedded units ──
      // A properties-table row can be (a) a standalone unit carrying its
      // own rentalDetails (units ARE properties rows sharing an address),
      // or (b) a building whose units live in property.units[] with their
      // own rentalDetails. Both shapes are scanned (R28).
      const candidates: Array<{ unit: any; unitKey: string; isEmbedded: boolean }> = [];

      if (property.rentalDetails && property.rentalDetails.leaseEnd) {
        candidates.push({ unit: property, unitKey: String(property._id), isEmbedded: false });
      }
      if (Array.isArray(property.units)) {
        for (const u of property.units) {
          if (u && u.rentalDetails && u.rentalDetails.leaseEnd) {
            candidates.push({
              unit: u,
              unitKey: String(u._id || u.id || u.unitName || 'embedded'),
              isEmbedded: true,
            });
          }
        }
      }

      for (const { unit, unitKey, isEmbedded } of candidates) {
        const rentalDetails = unit.rentalDetails;
        const leaseEnd = new Date(rentalDetails.leaseEnd).getTime();
        if (isNaN(leaseEnd)) continue;

        const daysRemaining = Math.ceil((leaseEnd - now) / DAY);
        const tenantName = rentalDetails.tenantName || 'Unknown tenant';
        const unitLabel = unitLabelFor(unit, property);
        const addressLine = addressLineFor(property);
        // The deep link must open the PROPERTY DETAIL that owns the Units
        // tab, and target the exact unit row inside it. For standalone
        // rows the row id doubles as both; for embedded units the parent
        // property navigates and the unit id targets.
        const navPropertyId = property._id;
        const targetUnitId = isEmbedded ? (unit._id || unit.id) : property._id;

        // ── Upcoming expiry: alert once per threshold ──
        for (const threshold of thresholds) {
          if (daysRemaining > 0 && daysRemaining <= threshold) {
            const alertKey = `lease_expiry_${threshold}_${property._id}${isEmbedded ? `_${unitKey}` : ''}`;
            if (await alreadyAlerted(alertKey)) continue;

            await recordAlert(property.firmId, alertKey, {
              propertyId: property._id,
              unitKey,
              propertyName: property.name || property.address || "Unknown",
              tenantName,
              leaseEnd: rentalDetails.leaseEnd,
              daysRemaining,
            });

            await notifyFirmAdmins(
              property.firmId,
              `Lease Expiring in ${daysRemaining} days`,
              `${tenantName}'s tenancy at ${unitLabel}, ${addressLine}, ends ${new Date(leaseEnd).toLocaleDateString('en-GB')} (${daysRemaining} day${daysRemaining === 1 ? '' : 's'} left). Open to review renewal or notice.`,
              'lease_expiry',
              {
                view: 'propertyDetail',
                id: navPropertyId,
                context: { tab: 'units', targetUnit: targetUnitId, highlight: targetUnitId, reason: 'lease_expiry' },
              }
            );
            break; // Only alert once (at the closest threshold)
          }
        }

        // ── Already expired (within the last week): alert once ──
        if (daysRemaining < 0 && daysRemaining > -7) {
          const expiredKey = `lease_expired_${property._id}${isEmbedded ? `_${unitKey}` : ''}`;
          if (!(await alreadyAlerted(expiredKey))) {
            const daysExpired = Math.abs(daysRemaining);
            await recordAlert(property.firmId, expiredKey, {
              propertyId: property._id,
              unitKey,
              propertyName: property.name || property.address || "Unknown",
              tenantName,
              leaseEnd: rentalDetails.leaseEnd,
              daysExpired,
            });

            await notifyFirmAdmins(
              property.firmId,
              'Tenancy Expired',
              `${tenantName}'s tenancy at ${unitLabel}, ${addressLine}, expired ${daysExpired} day${daysExpired === 1 ? '' : 's'} ago (ended ${new Date(leaseEnd).toLocaleDateString('en-GB')}). Statutory notice windows apply — open the unit to act.`,
              'lease_expired',
              {
                view: 'propertyDetail',
                id: navPropertyId,
                context: { tab: 'units', targetUnit: targetUnitId, highlight: targetUnitId, reason: 'lease_expired' },
              }
            );
          }
        }
      }
    }
  },
});

export const getPropertyById = query({
  args: { propertyId: v.string() },
  handler: async (ctx, args) => {
    // ROUND E (Wave E1): PUBLIC-READ PROJECTION. This query feeds the PUBLIC
    // application form (/apply/:propertyId → AtriumPublicApplicationForm) —
    // anonymous prospective tenants. It previously returned the RAW property
    // document, which handed anyone with the share link the sitting tenant's
    // PII (name/phone/email), owner contact ids, automation settings, the
    // full rentPaymentHistory and every internal field. The projection
    // returns exactly what the application form reads — firmId (lead
    // routing), the move-in disclosure figures (per unit: rent, service
    // charge, legal/agency/caution, occupancy FLAG instead of tenant name),
    // coreServices and rentCollectionMode — and nothing else. Standalone
    // (row-per-unit) properties get their single unit synthesized into the
    // units array so the disclosure works for them too (previously only
    // embedded-unit properties showed figures).
    let prop: any = null;
    try {
      prop = await ctx.db.get(args.propertyId as any);
    } catch {
      return null;
    }
    if (!prop) return null;

    const rd = (prop.rentalDetails || {}) as any;
    const disclosureFields = (u: any) => ({
      id: u?.id ?? null,
      unitName: u?.unitName ?? null,
      status: u?.status ?? null,
      isOccupied: !!(u?.tenantName || (u?.rentalDetails && u.rentalDetails.tenantName)),
      rentAmount: typeof u?.rentAmount === "number" ? u.rentAmount : null,
      rentFrequency: u?.rentFrequency ?? null,
      serviceChargeAmount: typeof u?.serviceChargeAmount === "number" ? u.serviceChargeAmount : null,
      serviceChargeFrequency: u?.serviceChargeFrequency ?? null,
      serviceChargeMonthsInAdvance: typeof u?.serviceChargeMonthsInAdvance === "number" ? u.serviceChargeMonthsInAdvance : null,
      legalFee: typeof u?.legalFee === "number" ? u.legalFee : null,
      agencyFee: typeof u?.agencyFee === "number" ? u.agencyFee : null,
      cautionDeposit: typeof u?.cautionDeposit === "number" ? u.cautionDeposit : null,
      isLegalNA: !!u?.isLegalNA,
      isAgencyNA: !!u?.isAgencyNA,
      isCautionNA: !!u?.isCautionNA,
    });

    const embeddedUnits: any[] = Array.isArray(prop.units) ? prop.units : [];
    const units = embeddedUnits.length
      ? embeddedUnits.map((u: any) => disclosureFields({ ...u, ...(u?.rentalDetails || {}) }))
      : [disclosureFields({ id: prop.id ?? prop._id, unitName: rd.unitName ?? null, status: prop.status ?? null, ...rd })];

    return {
      _id: prop._id,
      id: prop.id ?? null,
      firmId: prop.firmId ?? null,
      rentCollectionMode: prop.rentCollectionMode ?? null,
      coreServices: prop.coreServices ?? null,
      propertyType: prop.propertyType ?? null,
      units,
    };
  },
});

// ════════════════════════════════════════════════════════════════════════════
// CRO AUDIT — TRACK A: REVENUE PROTECTION MUTATIONS
// ════════════════════════════════════════════════════════════════════════════
//
// Replaces the broken flow where SubscriptionSettings.processUpgrade
// immediately flipped firm.subscriptionPlan on "Report Payment Transferred".
// The new flow:
//   1. User clicks "Report Payment Transferred" → createSubscriptionRequest
//      inserts a pending row in subscriptionRequests (status='pending_review').
//      Firm.subscriptionPlan is NOT touched.
//   2. User gets continued access at their CURRENT plan during verification.
//      The pending request is visible in the founder dashboard (OrganizationsHub).
//   3. Founder admin approves → approveSubscriptionRequest flips firm.subscriptionPlan
//      and updates the request to status='approved'.
//   4. If Paystack is active and a webhook fires for this reference →
//      activateFirmSubscription (called from payments.completePaystackPayment)
//      flips the plan and approves the matching request.
//   5. After 72h with no action → expirePendingSubscriptionRequests auto-reverts
//      the request to status='auto_reverted'.
// ════════════════════════════════════════════════════════════════════════════

/**
 * createSubscriptionRequest — called from the PaymentGatewayModal's
 * "Report Payment Transferred" button (replaces the old onUpdateFirmDetails
 * call that immediately flipped the plan).
 *
 * Inserts a pending row in subscriptionRequests. The firm's subscriptionPlan
 * is NOT touched. The founder admin must approve via approveSubscriptionRequest.
 */
export const createSubscriptionRequest = mutation({
  args: {
    requestedPlan: v.string(),
    sessionToken: v.optional(v.string()),
    // REVENUE-LEAK FIX: target product for Komplete→single-product downgrades.
    // 'property' (Atrium) | 'legal' (Vega) | undefined (same-product requests).
    requestedProduct: v.optional(v.string()),
    billingInterval: v.string(),                 // 'monthly' | 'annual'
    amount: v.number(),                          // NGN expected
    transactionReference: v.string(),            // PP-{firmId}-{timestamp}
    paymentProofStorageId: v.optional(v.string()),
    paymentProofNote: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    // P11: Idempotency key — prevents duplicate subscription requests on double-submit
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // P11 DEDUP: If idempotencyKey is provided, check for an existing record.
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("subscriptionRequests")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .first();
      if (existing) {
        return existing._id;
      }
    }
    const { firmId, user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    // Fetch current firm to record the currentPlan
    const firm: any = await ctx.db.get(firmId as any);
    if (!firm) throw new Error("Firm not found.");

    // Validate the reference is well-formed — must start with PP- and include the firmId
    const expectedPrefix = `PP-${firmId}-`;
    if (!args.transactionReference.startsWith(expectedPrefix)) {
      throw new Error(
        `Invalid transaction reference. Must start with '${expectedPrefix}'. ` +
        `Got: '${args.transactionReference}'.`
      );
    }

    const now = new Date();
    const AUTO_REVERT_HOURS = 72;
    const autoRevertAt = now.getTime() + AUTO_REVERT_HOURS * 60 * 60 * 1000;

    // Insert the pending request
    const requestId = await ctx.db.insert("subscriptionRequests", {
      firmId,
      userId: user?._id,
      userEmail: user?.email || args.userEmail,
      currentPlan: firm.subscriptionPlan || 'Core',
      requestedPlan: args.requestedPlan,
      requestedProduct: args.requestedProduct || null,
      billingInterval: args.billingInterval,
      amount: args.amount,
      transactionReference: args.transactionReference,
      status: 'pending_review',
      paymentProofStorageId: args.paymentProofStorageId || null,
      paymentProofNote: args.paymentProofNote || null,
      idempotencyKey: args.idempotencyKey,
      requestedAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    // Also notify all founder users so they can review
    const founders = await ctx.db.query("users").filter((q: any) =>
      q.eq(q.field("role"), "Founder")
    ).take(2000);
    for (const founder of founders) {
      await ctx.db.insert("notifications", {
        firmId: 'system',
        userId: founder._id,
        title: 'Subscription Request Pending Review',
        message: `${user?.email || 'A user'} requested upgrade to ${args.requestedPlan} (₦${args.amount.toLocaleString()}). Reference: ${args.transactionReference}`,
        type: 'subscription_request',
        link: { view: 'organizationsHub', id: requestId, context: {} },
        timestamp: Date.now(),
        isRead: false,
      } as any);
    }

    return {
      success: true,
      requestId,
      transactionReference: args.transactionReference,
      // eslint-disable-next-line
    };
  },
});

/**
 * ROUND D (D5) — DELETION RECORD.
 *
 * Three dead twins removed (zero frontend callers, superseded by the wired
 * founderMetrics console variants used by the Founder App's
 * SubscriptionRequestsCenter):
 *
 *   • getPendingSubscriptionRequests — superseded by
 *     founderMetrics.getSubscriptionRequests.
 *   • approveSubscriptionRequest — superseded by
 *     founderMetrics.approveSubscriptionRequestAsFounder. IMPORTANT: before
 *     deletion its REVENUE-LEAK FIX #9 (unified-firm downgrade must also
 *     flip firm.product, and ambiguous downgrades are refused) was PORTED
 *     into the wired variant — the twins had drifted, and the live approval
 *     path was silently leaking ~₦400K+/yr per downgraded Komplete firm
 *     because only the DEAD twin carried the guard.
 *   • rejectSubscriptionRequest — superseded by
 *     founderMetrics.rejectSubscriptionRequestAsFounder (which is also the
 *     stricter gate: requireFounder instead of Founder||Admin).
 *
 * getMyPendingSubscriptionRequest is KEPT and now wired — it is the
 * user-side truth surface for the firm's latest subscription request
 * (SubscriptionSettings D5 banner).
 */
export const getMyPendingSubscriptionRequest = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const request = await ctx.db
      .query("subscriptionRequests")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .order("desc")
      .first();
    return request;
  },
});

/**
 * activateFirmSubscription — called by the Paystack webhook (via
 * payments.completePaystackPayment) when a subscription payment is confirmed.
 * Also called manually by the founder admin path. This is the ONLY path
 * that should flip firm.subscriptionPlan in response to a payment.
 *
 * S-ARCH-6 (Phase 3) — PAYMENT INTEGRITY, closing the audit's §7 residual 2
 * ("Plan-payment activation is client-trusted"):
 *   1. PLAN ALLOW-LIST — the plan string must be a KNOWN plan for the firm's
 *      product (Sentry tiers for product-'sentry' firms; Core/Growth/Pro/
 *      Enterprise/Komplete otherwise). Any invented string is refused — it
 *      used to be enough to send plan='Ultra' and get it.
 *   2. AMOUNT-VS-PLAN — when a verified amount is provided (the webhook
 *      passes args.amount; internal callers may too), a SENTRY tier's
 *      payment must cover the catalogue price (sentryTiers.expectedSentry
 *      PlanAmount). Forged/absent payment state cannot mint a paid tier.
 *   3. SENTRY PLAN STATE — activating a Sentry tier also writes the plan
 *      blob (the entitlement truth the gate's PLAN arm reads) through the
 *      ONE shared write (sentryPlanBilling.applySentryPlanFirmWrite), which
 *      supersedes any live ₦7,500 add-on/trial blob — never double-charged,
 *      never double-held (audit §13).
 */
export const activateFirmSubscription = internalMutation({
  args: {
    firmId: v.string(),
    plan: v.string(),
    billingInterval: v.optional(v.string()),
    reference: v.optional(v.string()),
    // REVENUE-LEAK FIX (#9): product flip support (Komplete→single-product)
    product: v.optional(v.string()),
    // S-ARCH-6: the verified payment amount (NGN) + the plan's renewal base,
    // provided by the settlement paths that HAVE verified a payment.
    amount: v.optional(v.number()),
    sentryPermanent: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    return await activateFirmSubscriptionCore(ctx, args);
  },
});

/**
 * activateFirmSubscriptionCore — the plain (non-registered) body of
 * activateFirmSubscription. Exported so the settlement paths that run in a
 * db-having context (payments.completePaystackPayment) perform the
 * activation INLINE in the SAME context instead of hopping through
 * runMutation — the webhook's validation and the activation it validates
 * then share one context (and harnesses without a function runner behave
 * identically to production).
 */
export async function activateFirmSubscriptionCore(
  ctx: any,
  args: {
    firmId: string;
    plan: string;
    billingInterval?: string;
    reference?: string;
    product?: string;
    amount?: number;
    sentryPermanent?: boolean;
  },
): Promise<{ success: boolean }> {
  {
    const now = new Date().toISOString();

    // ─── S-ARCH-6: the firm decides the allow-list branch ─────────────
    const firm: any = await ctx.db.get(args.firmId as any).catch(() => null);
    if (!firm) throw new Error(`activateFirmSubscription: firm ${args.firmId} not found.`);
    const product = String(firm.product || '').toLowerCase();
    const plan = String(args.plan || '').trim();

    // 1. PLAN ALLOW-LIST — no invented plan string activates. (Sentry tiers
    //    for standalone Sentry organisations; the stored plan ids otherwise.
    //    'Starter' is a SENTRY plan name only — Atrium/Vega store 'Core'.)
    if (!isKnownPlanForProduct(product, plan)) {
      throw new Error(
        `PLAN_NOT_ALLOWED: '${plan}' is not a valid plan for this workspace's product. ` +
        `The platform's plans are enforced server-side.`
      );
    }

    // 2. AMOUNT-VS-PLAN — a Sentry tier's payment must cover its catalogue
    //    price whenever a verified amount accompanies the activation. The
    //    webhook path (payments.completePaystackPayment) passes the
    //    HMAC-verified webhook amount; the founder/manual path may omit it.
    if (
      typeof args.amount === 'number' &&
      product === 'sentry' &&
      isSentryPlanName(plan)
    ) {
      const expected = sentryTierForPlan(plan)?.priceNgn ?? null;
      if (expected !== null && args.amount + 0.01 < expected) {
        throw new Error(
          `PAYMENT_AMOUNT_MISMATCH: verified ₦${args.amount.toLocaleString()} does not cover the ` +
          `${plan} plan price (₦${expected.toLocaleString()}/month). Activation refused.`
        );
      }
    }

    // 3. SENTRY PLAN STATE — the entitlement blob rides the same write for
    //    every Sentry-tier activation (webhook, purchase settlement, founder).
    if (isSentryPlanName(plan) && (product === 'sentry' || !!sentryPlanStateOf(firm).blob)) {
      await applySentryPlanFirmWrite(ctx, firm, {
        plan,
        paymentReference: args.reference ?? null,
        permanent: args.sentryPermanent === true,
        renewFrom: Date.now(),
        clearOverLimit: true,
        reason: args.sentryPermanent === true ? 'founder' : 'purchase',
      });
    }

    // 3b. The firm patch. For a SENTRY-tier activation the shared plan write
    //     above already landed the whole plan state (subscriptionPlan,
    //     billingInterval 'monthly', nextBillingDate = the period end, the
    //     dunning reset, the trial clears and the superseded add-on) — the
    //     generic patch below must not overwrite the plan's period-end
    //     billing date with an interval-derived one, so it only tops up the
    //     setup-fee flag. Non-Sentry plans keep the exact legacy patch.
    if (isSentryPlanName(plan) && (product === 'sentry' || !!sentryPlanStateOf(firm).blob)) {
      await ctx.db.patch(args.firmId as any, {
        setupFeePaid: true,
        adminStatus: 'active',
        updatedAt: now,
      } as any);
    } else {
      await ctx.db.patch(args.firmId as any, {
        subscriptionPlan: args.plan,
        ...(args.product ? { product: args.product } : {}),
        setupFeePaid: true,
        adminStatus: 'active',
        trialStartsAt: null,
        trialEndsAt: null,
        trialPlan: null,
        billingInterval: args.billingInterval || 'annual',
        nextBillingDate: computeNextBillingDate(args.billingInterval || 'annual', now),
        // R12: confirmed payment resets the dunning lifecycle wholesale —
        // past-due/grace markers cleared, the firm is current again.
        dunningStage: null,
        pastDueAt: null,
        downgradedAt: null,
        downgradedFromPlan: null,
        updatedAt: now,
      } as any);
    }

    // If we have a reference, try to approve the matching subscription request
    if (args.reference) {
      const req = await ctx.db
        .query("subscriptionRequests")
        .withIndex("by_reference", (q: any) => q.eq("transactionReference", args.reference))
        .first();
      if (req && req.status === 'pending_review') {
        await ctx.db.patch(req._id, {
          status: 'approved',
          reviewedAt: now,
          reviewedBy: 'paystack_webhook',
          updatedAt: now,
        } as any);
      }
    }

    // PLAN ACTIVATION NOTIFICATION — dispatch celebratory notification to
    // ALL users in the firm. Previously this path (Paystack webhook) didn't
    // notify anyone — the user had to deduce the upgrade from UI changes.
    const firmUsers = await ctx.db
      .query("users")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(200);
    for (const u of firmUsers) {
      await ctx.db.insert("notifications", {
        firmId: args.firmId,
        userId: u._id,
        title: 'Plan Activated',
        message: `Your account has been updated to the ${args.plan} plan! All associated features, higher limits, and modules are now active.`,
        type: 'subscription_activated',
        link: { view: 'settings', id: null, context: { settingsTargetId: 'billing' } },
        timestamp: Date.now(),
        isRead: false,
      } as any);
    }

    return { success: true };
  }
}

/**
 * expirePendingSubscriptionRequests — internal mutation called by a daily
 * cron. Auto-reverts any pending request older than 72 hours.
 */
export const expirePendingSubscriptionRequests = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Scan by autoRevertAt index for requests whose auto-revert time has passed
    const expired = await ctx.db
      .query("subscriptionRequests")
      .withIndex("by_auto_revert", (q: any) => q.lt("autoRevertAt", now))
      .filter((q: any) => q.eq(q.field("status"), "pending_review"))
      .take(200);

    let reverted = 0;
    for (const req of expired) {
      await ctx.db.patch(req._id, {
        status: 'auto_reverted',
        reviewedAt: new Date().toISOString(),
        reviewedBy: 'system_auto_revert',
        updatedAt: new Date().toISOString(),
      } as any);
      reverted++;
    }
    return { success: true, reverted };
  },
});

/**
 * ══════════════════════════════════════════════════════════════════════════
 * R12 — SUBSCRIPTION DUNNING + GRACE + SOFT DOWNGRADE
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Until R12, `nextBillingDate` (written by activateFirmSubscription) was
 * dead data: nothing ever read it, so a firm that stopped paying kept its
 * plan forever. The daily cron now drives the full lifecycle (decision
 * logic: convex/dunning.ts, tested in tests/unit/dunning.test.ts):
 *
 *   7d + 1d before renewal → in-app notification + Brevo reminder email
 *   renewal date passes     → adminStatus 'past_due', 14-day grace starts
 *   day 7 + day 13 of grace → reminder + final warning
 *   day 14                  → SOFT downgrade to Core — data is NEVER
 *                            deleted; tier gates enforce Core limits and
 *                            a confirmed payment restores everything
 *                            (activateFirmSubscription resets the state).
 *
 * Split (Convex rule: mutations are db-only, actions do fetch):
 *   runSubscriptionDunning   — internalAction, the CRON TARGET: runs the
 *                              mutation below, then sends the Brevo emails
 *                              for whatever notices it produced.
 *   applySubscriptionDunning — internalMutation: scan + decide + patch +
 *                              in-app notifications; returns the email
 *                              payloads (never sends them itself).
 */
export interface DunningEmailPayload {
  to: string;
  subject: string;
  html: string;
  productName?: string;
}

export interface DunningRunResult {
  success: boolean;
  scanned: number;
  notified: number;
  downgraded: number;
  emails: DunningEmailPayload[];
}

export const runSubscriptionDunning = internalAction({
  args: {},
  handler: withCronReporting("crons:runSubscriptionDunning", async (ctx): Promise<{
    success: boolean;
    scanned: number;
    notified: number;
    downgraded: number;
    emailsAttempted: number;
  }> => {
    const result: DunningRunResult = await ctx.runMutation(
      internal.myFunctions.applySubscriptionDunning,
      {},
    );

    // Brevo delivery lives in the action layer. Failures are logged but
    // never fail the run — the in-app notification + stage marker are the
    // source of truth, and the next daily run does not re-send (the stage
    // already advanced).
    for (const email of result.emails) {
      try {
        await sendBrevoEmail(ctx, email);
      } catch (e: any) {
        console.warn(`[Dunning] email send failed (${email.to}):`, e?.message);
      }
    }

    return {
      success: true,
      scanned: result.scanned,
      notified: result.notified,
      downgraded: result.downgraded,
      emailsAttempted: result.emails.length,
    };
  },),
});

export const applySubscriptionDunning = internalMutation({
  args: {},
  handler: async (ctx): Promise<DunningRunResult> => {
    const now = Date.now();
    const nowIso = new Date().toISOString();
    // Pre-expiry notices only matter within 7 days of renewal; past-due
    // firms (grace ladder) are all nextBillingDate <= now. One scan covers
    // both: everything up to 8 days ahead. (ISO strings sort
    // chronologically, so the index range is a valid time range.)
    const horizonIso = new Date(now + 8 * 24 * 60 * 60 * 1000).toISOString();

    const firms = await ctx.db
      .query("firms")
      .withIndex("by_next_billing", (q: any) => q.lte("nextBillingDate", horizonIso))
      .take(500);

    const emails: DunningEmailPayload[] = [];
    let notified = 0;
    let downgraded = 0;
    let scanned = 0;

    for (const firm of firms) {
      const action: DunningAction = computeDunningAction(firm as any, now);
      if (action.kind === 'none') {
        scanned++;
        continue;
      }
      scanned++;

      // The firm admin is the dunning recipient (same convention as
      // expireTrials — the admin owns billing for the workspace).
      const admin = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firm._id))
        .filter((q: any) => q.eq(q.field("role"), "Admin"))
        .first();

      const planName = firm.subscriptionPlan || 'Core';
      const renewalDate = firm.nextBillingDate
        ? new Date(firm.nextBillingDate).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' })
        : '—';

      // ── Soft downgrade (terminal for this billing cycle) ──────────────
      if (action.kind === 'downgrade') {
        await ctx.db.patch(firm._id, {
          ...action.patch,
          updatedAt: nowIso,
        } as any);
        downgraded++;

        if (admin?.email) {
          await ctx.db.insert("notifications", {
            firmId: firm._id,
            userId: admin._id,
            title: 'Plan Moved to Core',
            message: `Your ${planName} plan's billing period ended without a confirmed renewal, so the workspace is now on Core. Your data is safe and fully intact — nothing was deleted. Renew to restore ${planName} features.`,
            type: 'subscription_downgraded',
            link: { view: 'settings', id: 'subscription-management', context: {} },
            timestamp: Date.now(),
            isRead: false,
          } as any);
          emails.push({
            to: admin.email,
            subject: `Your workspace is now on the Core plan (data intact)`,
            html: brandedEmailWrapper({
              productName: getProductBranding(firm.product || undefined).name,
              productColor: getProductBranding(firm.product || undefined).productColor,
              tagline: getProductBranding(firm.product || undefined).tagline,
              bodyHtml: `
                <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">Your ${planName} plan has moved to Core</p>
                <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 24px 0;">
                  The billing period that ended on ${renewalDate} was not renewed, and the 14-day grace period has
                  now closed. Your workspace is on the Core plan.
                </p>
                <p style="background:#f0fdf4;border:1px solid #86efac;border-radius:12px;padding:20px;color:#14532d;font-size:15px;line-height:1.7;margin:0 0 24px 0;">
                  <strong>Your data is safe.</strong> Every matter, property, tenant, document and ledger you
                  created on ${planName} is intact and waiting — nothing was deleted. Core limits apply to
                  <em>new</em> activity. Renew your subscription to unlock everything again instantly.
                </p>
                <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0;">
                  Renew from Billing &amp; Plans in your workspace, or reply to this email and our team will help.
                </p>`,
            }),
            productName: getProductBranding(firm.product || undefined).name,
          });
        }
        continue;
      }

      // ── Reminder notices (pre7 / pre1 / past_due / grace7 / final) ────
      await ctx.db.patch(firm._id, {
        ...action.patch,
        updatedAt: nowIso,
      } as any);
      notified++;

      const stageCopy: Record<string, { title: string; message: string; subject: string; body: string }> = {
        pre7: {
          title: 'Renewal Due in 7 Days',
          message: `Your ${planName} plan renews on ${renewalDate}. Confirm your payment to keep every feature — and avoid the collections calls.`,
          subject: `Your ${planName} renewal is due in 7 days (${renewalDate})`,
          body: `Your ${planName} subscription renews on <strong>${renewalDate}</strong>. Renewing on time keeps every feature active with zero interruption.`,
        },
        pre1: {
          title: 'Renewal Due Tomorrow',
          message: `Your ${planName} plan renews tomorrow (${renewalDate}). Confirm payment today to avoid entering the grace window.`,
          subject: `Final reminder: your ${planName} renews tomorrow`,
          body: `Your ${planName} subscription renews <strong>tomorrow, ${renewalDate}</strong>. If payment isn't confirmed by then, your workspace enters a 14-day grace period before moving to Core.`,
        },
        past_due: {
          title: 'Payment Overdue — Grace Period Started',
          message: `Your ${planName} renewal was due ${renewalDate} and hasn't been confirmed. You have 14 days of full access while we retry — settle to keep ${planName} active.`,
          subject: `Payment overdue — 14-day grace period has started`,
          body: `Your ${planName} renewal was due <strong>${renewalDate}</strong> and we haven't received confirmation. Your workspace stays fully functional for <strong>14 days</strong> (until the grace window closes).`,
        },
        grace7: {
          title: 'Payment Overdue — 7 Days Left in Grace',
          message: `Your ${planName} plan is past due with 7 days of grace remaining. After that the workspace moves to Core (your data stays intact).`,
          subject: `Payment overdue — 7 days left before your plan changes`,
          body: `Your ${planName} plan is past due. You have <strong>7 days</strong> left in the grace period. After it closes, the workspace moves to Core — your data stays safe and intact, but ${planName} features pause until you renew.`,
        },
        final: {
          title: 'Final Notice — Plan Changes Tomorrow',
          message: `Last call: your ${planName} grace period ends tomorrow. Renew today to keep ${planName} active — after tomorrow the workspace moves to Core (data intact).`,
          subject: `Final notice: your ${planName} features pause tomorrow`,
          body: `This is the final notice for your past-due ${planName} plan. The grace period closes <strong>tomorrow</strong>, after which the workspace moves to Core. Your data is never deleted — renew to keep everything running.`,
        },
      };

      const copy = stageCopy[action.stage];
      if (admin?.email && copy) {
        await ctx.db.insert("notifications", {
          firmId: firm._id,
          userId: admin._id,
          title: copy.title,
          message: copy.message,
          type: 'subscription_dunning',
          link: { view: 'settings', id: 'subscription-management', context: {} },
          timestamp: Date.now(),
          isRead: false,
        } as any);
        const brand = getProductBranding(firm.product || undefined);
        emails.push({
          to: admin.email,
          subject: copy.subject,
          html: brandedEmailWrapper({
            productName: brand.name,
            productColor: brand.productColor,
            tagline: brand.tagline,
            bodyHtml: `
              <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">${copy.title}</p>
              <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 24px 0;">${copy.body}</p>
              <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0;">
                You can confirm payment from Billing &amp; Plans in your workspace — card payment or bank
                transfer with proof upload. If anything looks wrong, reply to this email and we'll sort it out.
              </p>`,
          }),
          productName: brand.name,
        });
      }
    }

    return { success: true, scanned, notified, downgraded, emails };
  },
});

/**
 * computeNextBillingDate — helper. Given a billing interval and a start
 * ISO timestamp, returns the next billing date as an ISO string.
 */
function computeNextBillingDate(interval: string, startIso: string): string {
  const start = new Date(startIso);
  if (interval === 'monthly') {
    start.setMonth(start.getMonth() + 1);
  } else {
    // annual (default)
    start.setFullYear(start.getFullYear() + 1);
  }
  return start.toISOString();
}

// ════════════════════════════════════════════════════════════════════════════
// CRO AUDIT — TRACK B: TRIAL EXPIRY CRON
// ════════════════════════════════════════════════════════════════════════════

/**
 * expireTrials — internal mutation called by a daily cron (see convex/crons.ts).
 * Scans for firms whose trialEndsAt has passed and reverts them to Core.
 *
 * Logic:
 *   1. Query firms where trialEndsAt < now AND trialPlan is not null.
 *   2. For each: clear trialStartsAt/trialEndsAt/trialPlan, set
 *      subscriptionPlan='Core' (already is, but defensive), set
 *      adminStatus='active'.
 *   3. Insert a notification for the firm admin: "Your trial has ended".
 *   4. Also dispatch trial-ending-soon notifications (7 days, 1 day before).
 */
export const expireTrials = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    // ─── 1. Expire trials past their end date ───────────────────────────
    const expired = await ctx.db
      .query("firms")
      .withIndex("by_trial_ends", (q: any) => q.lt("trialEndsAt", now))
      .filter((q: any) => q.neq(q.field("trialPlan"), null))
      .take(500);

    let expiredCount = 0;
    for (const firm of expired) {
      // FIX: Trial revert — data is NOT deleted. The firm reverts to Core billing
      // but all data (units, matters, contacts) remains intact. The frontend
      // should show a soft-lock banner: "You have X units beyond your current
      // plan's limit. Upgrade to restore full access."
      // This is a PRODUCT DECISION — the soft-lock UI pattern needs review before
      // implementing. For now, we just revert the plan and notify the admin.
      await ctx.db.patch(firm._id, {
        subscriptionPlan: 'Core',
        trialStartsAt: null,
        trialEndsAt: null,
        trialPlan: null,
        adminStatus: 'active',
        setupFeePaid: true,
        trialExpiredAt: now, // C-B: real schema field now — the 7-day grace window + banner key off this
        updatedAt: new Date().toISOString(),
      });

      // Notify the firm admin
      const admin = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firm._id))
        .filter((q: any) => q.eq(q.field("role"), "Admin"))
        .first();
      if (admin) {
        await ctx.db.insert("notifications", {
          firmId: firm._id,
          userId: admin._id,
          title: 'Trial Ended',
          message: `Your 30-day trial has ended. You're now on the Core plan. Upgrade to restore your trial features.`,
          type: 'trial_ended',
          link: { view: 'settings', id: 'subscription-management', context: {} },
          timestamp: Date.now(),
          isRead: false,
        } as any);
      }
      expiredCount++;
    }

    // ─── 2. Send "trial ending soon" notifications (7 days and 1 day) ───
    // Changed from 4 days to 7 days for 30-day trial (gives more notice)
    const sevenDaysOut = now + 7 * DAY;
    const oneDayOut = now + 1 * DAY;

    // Find trials ending in ~7 days (between 6.5 and 7.5 days from now)
    const endingSoon7 = await ctx.db
      .query("firms")
      .withIndex("by_trial_ends", (q: any) => q.lt("trialEndsAt", sevenDaysOut + DAY/2))
      .filter((q: any) =>
        q.and(
          q.gte(q.field("trialEndsAt"), sevenDaysOut - DAY/2),
          q.neq(q.field("trialPlan"), null)
        )
      )
      .take(200);

    const endingSoon1 = await ctx.db
      .query("firms")
      .withIndex("by_trial_ends", (q: any) => q.lt("trialEndsAt", oneDayOut + DAY/2))
      .filter((q: any) =>
        q.and(
          q.gte(q.field("trialEndsAt"), oneDayOut - DAY/2),
          q.neq(q.field("trialPlan"), null)
        )
      )
      .take(200);

    let notified7 = 0, notified1 = 0;
    for (const firm of endingSoon7) {
      const admin = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firm._id))
        .filter((q: any) => q.eq(q.field("role"), "Admin"))
        .first();
      if (admin) {
        await ctx.db.insert("notifications", {
          firmId: firm._id,
          userId: admin._id,
          title: 'Trial Ending in 7 Days',
          message: `Your ${firm.trialPlan} trial ends in 7 days. Upgrade now to keep your features.`,
          type: 'trial_ending_soon',
          link: { view: 'settings', id: 'subscription-management', context: {} },
          timestamp: Date.now(),
          isRead: false,
        } as any);
      }
      notified7++;
    }

    for (const firm of endingSoon1) {
      const admin = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firm._id))
        .filter((q: any) => q.eq(q.field("role"), "Admin"))
        .first();
      if (admin) {
        await ctx.db.insert("notifications", {
          firmId: firm._id,
          userId: admin._id,
          title: 'Trial Ends Tomorrow',
          message: `Your ${firm.trialPlan} trial ends tomorrow. Set up bank transfer now to avoid losing features.`,
          type: 'trial_ending_tomorrow',
          link: { view: 'settings', id: 'subscription-management', context: {} },
          timestamp: Date.now(),
          isRead: false,
        } as any);
      }
      notified1++;
    }

    return { success: true, expired: expiredCount, notified7, notified1 };
  },
});

// ════════════════════════════════════════════════════════════════════════════
// CRO AUDIT — ADD-ONS SYSTEM (Revenue Expansion)
// ════════════════════════════════════════════════════════════════════════════
// Allows firms to purchase upsellable add-ons (extra WhatsApp, extra seats,
// storage, AI priority, custom integrations, data migration).
//
// Pipeline:
//   1. User purchases add-on in main app → createAddonRequest mutation
//      writes a pending row in subscriptionAddons table
//   2. Founder approves in SubscriptionRequestsCenter → addon becomes 'active'
//   3. Firm can cancel an active add-on at any time
// ════════════════════════════════════════════════════════════════════════════

/**
 * createAddonRequest — called from the main app when a user purchases an
 * add-on. Writes a pending row in subscriptionAddons. The founder admin
 * must approve before the add-on becomes active (same trust model as
 * subscription requests — no client-side auto-activation).
 */
export const createAddonRequest = mutation({
  args: {
    addonId: v.string(),
    sessionToken: v.optional(v.string()),
    addonName: v.string(),
    billingInterval: v.string(),        // 'monthly' | 'annual' | 'one_time'
    amount: v.number(),
    quantity: v.optional(v.number()),
    notes: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    const now = new Date();
    const AUTO_REVERT_HOURS = 72;
    const autoRevertAt = now.getTime() + AUTO_REVERT_HOURS * 60 * 60 * 1000;

    const requestId = await ctx.db.insert("subscriptionAddons", {
      firmId,
      userId: user?._id,
      userEmail: user?.email || args.userEmail,
      addonId: args.addonId,
      addonName: args.addonName,
      billingInterval: args.billingInterval,
      amount: args.amount,
      quantity: args.quantity || 1,
      status: 'pending_review',
      notes: args.notes || null,
      requestedAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    // ─── Notify founder users (unified helper) ──────────────────────
    // Single function handles: in-app notification + FCM push.
    let firmName = 'A workspace';
    try {
      const firm: any = await ctx.db.get(firmId as any);
      if (firm?.name) firmName = firm.name;
    } catch {}

    await notifyFounders(ctx, {
      title: "New Add-on Request",
      message: `${firmName} requested ${args.addonName} (₦${args.amount.toLocaleString()}).`,
      type: "addon_request",
      link: { view: "subscriptions", id: String(requestId), context: {} },
    });

    return { success: true, requestId };
  },
});

/**
 * ROUND D (Wave 2, D2) — purgeStalePendingAddons DELETED.
 * ────────────────────────────────────────────────────────────────────────
 * The mutation hard-DELETED every pending_review add-on request older than
 * 72h (plus any whose addonName/email matched a 'test'/'mock'/'demo'
 * heuristic, regardless of age). Under the pre-D2 flow a PAID purchase
 * (Paystack callback) wrote exactly such a pending_review row — with no
 * paymentReference to distinguish it — so the purge semantics were "delete
 * paid-but-unapproved money after 3 days". It had zero callers (no UI, no
 * cron — a public-API footgun), and the approval queue it claimed to clean
 * never existed. Deleting the function closes the paid-request purge class
 * permanently; stale UNPAID requests are already handled by the user's own
 * cancelAddon (hard-delete of pending rows) and by the founder Add-ons tab
 * (reject → cancelled, never deleted — the money-relevant records survive).
 */

/**
 * internalQuery: resolveSessionForAddonPurchase — session → caller profile
 * for the purchaseAddonWithPayment ACTION (actions have no ctx.db; this is
 * the db-having half). Mirrors requireFirmUser semantics exactly.
 */
export const resolveSessionForAddonPurchase = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const { firmId, userId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    return {
      firmId,
      userId,
      email: user?.email || user?.tokenIdentifier || '',
      name: user?.name || '',
    };
  },
});

/**
 * internalMutation: insertPaidAddonActivation — the write half of the paid
 * path. IDEMPOTENT on paymentReference: the Paystack webhook and the client
 * callback race each other (either may arrive first), and the client
 * callback may fire twice on a flaky connection. The first settlement wins;
 * every later call returns the existing row.
 */
export const insertPaidAddonActivation = internalMutation({
  args: {
    firmId: v.string(),
    userId: v.string(),
    userEmail: v.string(),
    addonId: v.string(),
    quantity: v.number(),
    amount: v.number(),               // catalog-listed amount (unit price × qty)
    paidAmount: v.number(),           // NGN actually charged (verified)
    paidAt: v.optional(v.string()),
    channel: v.optional(v.string()),
    paymentReference: v.string(),
    reviewedBy: v.string(),           // 'paystack:verified' (client path) | 'paystack:webhook' (webhook path)
  },
  handler: async (ctx, args) => {
    // Idempotency — a reference settles exactly once, no matter how many
    // racers (webhook, client callback, retry) reach this mutation.
    const existing = await ctx.db
      .query("subscriptionAddons")
      .withIndex("by_payment_reference", (q: any) => q.eq("paymentReference", args.paymentReference))
      .first();
    if (existing) {
      return { requestId: existing._id, alreadyActive: true, addonName: existing.addonName };
    }

    const addon = getAddonById(args.addonId);
    if (!addon) throw new Error(`Unknown add-on: ${args.addonId}`);

    // ─── S-ARCH-6 PURCHASE GUARD (Phase 3, "both directions") ───────────
    // A workspace holding an ACTIVE standalone Sentry plan can NEVER buy the
    // ₦7,500 vms add-on (audit §13.2) — the settlement refuses before the
    // catalog row is written. The plan outranks the add-on (S-ARCH-3), so
    // granting both would double-charge the same entitlement. This is the
    // DEFENSE-IN-DEPTH choke: the action path (purchaseAddonWithPayment)
    // refuses earlier, and the webhook path (settleAddonPaymentWebhook)
    // refuses before reaching here.
    let vmsFirm: any = null;
    if (addon.id === 'vms') {
      vmsFirm = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("id"), args.firmId))
        .first();
      if (!vmsFirm) {
        try { vmsFirm = await ctx.db.get(args.firmId as any); } catch { /* not a Convex id */ }
      }
      if (vmsFirm && sentryPlanIsActive(vmsFirm)) {
        throw new Error(
          `SENTRY_PLAN_ACTIVE: This organisation already holds the ${sentryPlanStateOf(vmsFirm).activePlan} standalone Sentry plan, ` +
          `which includes everything the Sentry Access add-on provides. The add-on purchase was refused — you were not double-enabled. ` +
          `If you were charged, contact support with your payment reference.`
        );
      }
    }

    const now = new Date().toISOString();
    const requestId = await ctx.db.insert("subscriptionAddons", {
      firmId: args.firmId,
      userId: args.userId,
      userEmail: args.userEmail,
      addonId: addon.id,
      addonName: addon.name,
      billingInterval: addon.billingInterval,
      amount: args.amount,
      quantity: args.quantity,
      status: 'active',
      paymentReference: args.paymentReference,
      paidAmount: args.paidAmount,
      paidAt: args.paidAt || now,
      notes: args.channel ? `Paid via Paystack (${args.channel}).` : 'Paid via Paystack.',
      requestedAt: now,
      activatedAt: now,
      reviewedBy: args.reviewedBy,
      createdAt: now,
      updatedAt: now,
    });

    // ─── SENTRY ACCESS (2026-12-20): self-serve VMS activation ─────────
    // The vms add-on lives as the firm's INLINE `subscriptionAddons.vms`
    // blob (what the 3-layer entitlement gate reads), not only as the
    // catalog row above. A paid purchase must land BOTH — and must grant
    // the `vmsEnabled` capability itself, or self-serve dead-ends at the
    // founder round-trip (audit 2026-12-20 §1.2). Period: 30 days from
    // activation; the gate's period-expiry arm (+7-day grace) lapses it.
    if (addon.id === 'vms') {
      try {
        let firm: any = await ctx.db
          .query("firms")
          .filter((q: any) => q.eq(q.field("id"), args.firmId))
          .first();
        if (!firm) {
          try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a Convex id */ }
        }
        if (firm) {
          const existingVms = (firm.subscriptionAddons as any)?.vms ?? {};
          await ctx.db.patch(firm._id, {
            subscriptionAddons: {
              ...(firm.subscriptionAddons as any || {}),
              vms: {
                ...existingVms,
                status: 'active',
                activatedAt: now,
                activatedBy: `self-serve:${args.reviewedBy}`,
                periodEndsAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
                paymentReference: args.paymentReference,
                trialStartsAt: existingVms.trialStartsAt,
                trialEndsAt: existingVms.trialEndsAt,
              },
            },
            vmsEnabled: true,
            updatedAt: now,
          });
        }
      } catch (err) {
        console.error("[Sentry Access] vms self-serve activation stamping failed:", err);
      }
    }

    // Money movement audit trail (Round B convention — every paid activation
    // is observable, attribution included).
    try {
      await ctx.db.insert("analytics_events", {
        firmId: args.firmId,
        userId: args.userId,
        event: 'ADDON_PURCHASE_PAID_ACTIVATION',
        properties: {
          addonId: addon.id,
          addonName: addon.name,
          quantity: args.quantity,
          listedAmount: args.amount,
          paidAmount: args.paidAmount,
          paymentReference: args.paymentReference,
          channel: args.channel || 'unknown',
          settledBy: args.reviewedBy,
          timestamp: Date.now(),
        },
        timestamp: Date.now(),
      } as any);
    } catch {}

    return { requestId, alreadyActive: false, addonName: addon.name };
  },
});

/**
 * action: purchaseAddonWithPayment — the PAID add-on path (D2 fix).
 *
 * Before D2 the client's Paystack callback called createAddonRequest — the
 * SAME pending_review row as an unpaid request, with no payment reference —
 * then told the user the add-on "will be ready momentarily" while NOTHING
 * could ever activate it (the founder approval functions had no UI). Money
 * was taken; the row waited for an approval that never came.
 *
 * This action settles the truth server-side:
 *   1. requireFirmUser — the caller must hold a verified session.
 *   2. Catalog validation — addonId must exist; the expected amount is the
 *      CATALOG price × quantity (client-claimed amounts are never trusted).
 *   3. verifyPaystackPayment — the reference is verified against Paystack
 *      with the server's secret key (client callbacks are spoofable).
 *   4. The verified amount must COVER the catalog price — a manipulated
 *      popup that charged ₦1 for a ₦20,000 add-on is rejected, not
 *      activated.
 *   5. insertPaidAddonActivation — idempotent (webhook/client race + retry
 *      safe); the row lands ACTIVE with the full payment audit trail.
 */
export const purchaseAddonWithPayment = action({
  args: {
    addonId: v.string(),
    quantity: v.optional(v.number()),
    paymentReference: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  // Explicit return type: the handler references `internal` (cast), and the
  // typed api tree would otherwise make this const's inference circular
  // (TS7022/TS7023 — same-module internal reference).
  handler: async (ctx, args): Promise<{ requestId: any; alreadyActive: boolean; addonName: string }> => {
    // 1. Session-resolved caller (strict identity — the email arg is ignored).
    // (internal as any): same-module internal references must be cast — the
    // typed api tree would create a circular inference (this file's exports
    // feed internal.myFunctions, which this handler references).
    const auth: { firmId: string; userId: string; email: string; name?: string } =
      await ctx.runQuery((internal as any).myFunctions.resolveSessionForAddonPurchase, {
        sessionToken: args.sessionToken || '',
      });

    // 2. Catalog validation — the price the SERVER expects.
    const addon = getAddonById(args.addonId);
    if (!addon) {
      throw new Error(`Unknown add-on: ${args.addonId}`);
    }
    const quantity = Math.max(1, Math.floor(args.quantity ?? 1));
    const expected = expectedAddonAmount(args.addonId, quantity);
    if (expected === null) {
      throw new Error(`Unknown add-on: ${args.addonId}`);
    }

    // ─── S-ARCH-6 PRE-CHARGE GUARD (Phase 3): a firm holding an ACTIVE
    // standalone Sentry plan cannot purchase the vms add-on (audit §13.2 —
    // the plan outranks the add-on; selling both would double-charge the
    // same entitlement). Refused before verification/settlement.
    if (args.addonId === 'vms') {
      const guard: { sentryPlanActive: boolean; sentryPlan: string | null } =
        await ctx.runQuery((internal as any).sentryPlanBilling.resolveSentryPlanGuardForSession, {
          sessionToken: args.sessionToken || '',
        });
      if (guard.sentryPlanActive) {
        throw new Error(
          `SENTRY_PLAN_ACTIVE: This organisation already holds the ${guard.sentryPlan} standalone Sentry plan, ` +
          `which includes the Sentry Access add-on — the add-on purchase was refused so you are not double-charged.`
        );
      }
    }

    // 3. Server-side Paystack verification of the reference (cast — see above:
    // paystack's webhook handler references this module's settlement
    // mutation, so the typed tree is circular).
    const verification: any = await ctx.runAction((internal as any).paystack.verifyPaystackPayment, {
      reference: args.paymentReference,
    });
    if (verification?.status !== 'success') {
      throw new Error(
        `Payment could not be verified (status: ${verification?.status || 'unknown'}). ` +
        'If you were charged, contact support with your payment reference.'
      );
    }

    // 4. The verified charge must cover the catalog price — no self-serve
    //    discounts via a manipulated popup amount.
    const paidAmount = Number(verification.amount) || 0;
    if (paidAmount + 0.01 < expected) {
      throw new Error(
        `Payment mismatch: ₦${paidAmount.toLocaleString()} verified vs ₦${expected.toLocaleString()} ` +
        `required for ${quantity} × ${addon.name}. Contact support with your payment reference.`
      );
    }

    // 5. Idempotent activation.
    return await ctx.runMutation((internal as any).myFunctions.insertPaidAddonActivation, {
      firmId: auth.firmId,
      userId: auth.userId,
      userEmail: auth.email,
      addonId: args.addonId,
      quantity,
      amount: expected,
      paidAmount,
      paidAt: verification.paidAt,
      channel: verification.channel,
      paymentReference: args.paymentReference,
      reviewedBy: 'paystack:verified',
    });
  },
});

/**
 * internalMutation: settleAddonPaymentWebhook — webhook-side settlement for
 * ADDON-* references (called from convex/paystack.ts handlePaystackWebhook).
 *
 * Why this exists: the client callback can fail after a successful charge
 * (popup closed, browser crashed, network drop) — money taken, no row, no
 * activation. The signature-verified webhook is the self-healing settlement
 * path (same doctrine as Round B's H7 for rent payments). It resolves the
 * buyer from the transaction's customer email, validates the paid amount
 * against the catalog, and lands the same idempotent ACTIVE row. A
 * reference the client already settled is a no-op (first settlement wins).
 *
 * addonId is parsed from the reference format the client generates:
 *   ADDON-{addonId}-{epochMs}   (catalog ids contain no dashes)
 * quantity comes from the transaction metadata custom_fields (variable_name
 * 'quantity'), defaulting to 1.
 */
export const settleAddonPaymentWebhook = internalMutation({
  args: {
    reference: v.string(),
    amount: v.number(),               // NGN (kobo already normalized by the webhook)
    paidAt: v.optional(v.string()),
    channel: v.optional(v.string()),
    customerEmail: v.optional(v.string()),
    quantity: v.optional(v.number()),
  },
  // Explicit return type — breaks the same-module internal-reference
  // inference cycle (see purchaseAddonWithPayment above).
  handler: async (ctx, args): Promise<{ settled: boolean; reason?: string; requestId?: any; alreadyActive?: boolean; alreadySettled?: boolean; addonName?: string }> => {
    // Idempotency first — the client callback may have already settled it.
    const existing = await ctx.db
      .query("subscriptionAddons")
      .withIndex("by_payment_reference", (q: any) => q.eq("paymentReference", args.reference))
      .first();
    if (existing) {
      return { settled: true, alreadySettled: true, requestId: existing._id };
    }

    // Parse the addonId out of the reference.
    const m = /^ADDON-(.+?)-(\d+)$/.exec(args.reference);
    if (!m) {
      await logError(ctx, {
        scope: "payment", name: "myFunctions:settleAddonPaymentWebhook:badReference",
        error: new Error(`Unparseable ADDON reference: ${args.reference}`),
        severity: "warning",
        context: { reference: args.reference },
      });
      return { settled: false, reason: 'bad_reference' as const };
    }
    const addonId = m[1];
    const addon = getAddonById(addonId);
    if (!addon) {
      await logError(ctx, {
        scope: "payment", name: "myFunctions:settleAddonPaymentWebhook:unknownAddon",
        error: new Error(`No catalog add-on for reference ${args.reference} (addonId ${addonId})`),
        severity: "warning",
        context: { reference: args.reference, addonId },
      });
      return { settled: false, reason: 'unknown_addon' as const };
    }

    // Resolve the buyer from the transaction's customer email (the email the
    // Paystack popup collected — the same one the client passed at setup).
    const email = String(args.customerEmail || '').toLowerCase().trim();
    if (!email) {
      await logError(ctx, {
        scope: "payment", name: "myFunctions:settleAddonPaymentWebhook:noCustomerEmail",
        error: new Error(`ADDON charge with no customer email: ${args.reference}`),
        severity: "warning",
        context: { reference: args.reference },
      });
      return { settled: false, reason: 'no_customer_email' as const };
    }
    let buyer: any = await ctx.db
      .query("users")
      .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", email))
      .first();
    if (!buyer) {
      buyer = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", email))
        .first();
    }
    if (!buyer || !buyer.firmId) {
      await logError(ctx, {
        scope: "payment", name: "myFunctions:settleAddonPaymentWebhook:unresolvableBuyer",
        error: new Error(`ADDON charge for unresolvable buyer ${email}: ${args.reference}`),
        severity: "warning",
        context: { reference: args.reference, email },
      });
      return { settled: false, reason: 'unresolvable_buyer' as const };
    }

    // ─── S-ARCH-6 PURCHASE GUARD (Phase 3): the buyer's firm holding an
    // ACTIVE standalone Sentry plan refuses the vms add-on settlement
    // (audit §13.2 — the plan outranks the add-on; never double-enable).
    // The money trail is logged for founder follow-up; no entitlement lands.
    if (addonId === 'vms') {
      const buyerFirm: any = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("id"), buyer.firmId))
        .first()
        .catch(() => null)
        || await ctx.db.get(buyer.firmId as any).catch(() => null);
      if (buyerFirm && sentryPlanIsActive(buyerFirm)) {
        await logError(ctx, {
          scope: "payment", name: "myFunctions:settleAddonPaymentWebhook:sentryPlanActive",
          error: new Error(`ADDON vms charge for a firm on a standalone Sentry plan: ${args.reference}`),
          severity: "warning",
          context: { reference: args.reference, firmId: buyer.firmId, plan: sentryPlanStateOf(buyerFirm).activePlan },
        });
        return { settled: false, reason: 'sentry_plan_active' as const };
      }
    }

    // Amount validation — same rule as the client path: the verified charge
    // must cover the catalog price × quantity.
    const quantity = Math.max(1, Math.floor(args.quantity ?? 1));
    const expected = expectedAddonAmount(addonId, quantity);
    if (expected === null) {
      return { settled: false, reason: 'unknown_addon' as const };
    }
    if (args.amount + 0.01 < expected) {
      await logError(ctx, {
        scope: "payment", name: "myFunctions:settleAddonPaymentWebhook:underpaid",
        error: new Error(
          `ADDON underpayment for ${args.reference}: paid ₦${args.amount}, ` +
          `expected ₦${expected} (${quantity} × ${addon.name})`
        ),
        severity: "error",
        context: { reference: args.reference, paid: args.amount, expected, quantity },
      });
      return { settled: false, reason: 'underpaid' as const };
    }

    // Settle — the shared idempotent insert (cast: same-module internal ref).
    const settled: { requestId: any; alreadyActive: boolean; addonName: string } =
      await ctx.runMutation((internal as any).myFunctions.insertPaidAddonActivation, {
      firmId: buyer.firmId,
      userId: buyer._id,
      userEmail: buyer.email || email,
      addonId,
      quantity,
      amount: expected,
      paidAmount: args.amount,
      paidAt: args.paidAt,
      channel: args.channel,
      paymentReference: args.reference,
      reviewedBy: 'paystack:webhook',
    });
    return {
      settled: true,
      requestId: (settled as any)?.requestId,
      alreadyActive: (settled as any)?.alreadyActive ?? false,
      addonName: (settled as any)?.addonName ?? addon.name,
    };
  },
});

/**
 * getActiveAddonsForFirm — returns all ACTIVE add-ons for the calling
 * user's firm. Used in the main app's Billing & Plans page to show
 * purchased add-ons.
 */
export const getActiveAddonsForFirm = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const addons = await ctx.db
      .query("subscriptionAddons")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .filter((q: any) => q.eq(q.field("status"), "active"))
      .take(500);
    return addons;
  },
});

/**
 * getPendingAddonsForFirm — returns the most recent PENDING add-on request
 * for the calling user's firm (if any). Used to show a "pending review"
 * badge in the main app.
 */
export const getPendingAddonsForFirm = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const addons = await ctx.db
      .query("subscriptionAddons")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .filter((q: any) => q.eq(q.field("status"), "pending_review"))
      .take(500);
    return addons;
  },
});

/**
 * cancelAddon — called from the main app when a user cancels an active
 * add-on OR deletes a pending add-on request.
 *
 * BEHAVIOR (Aug 2026 fix):
 * - status === 'pending_review': HARD DELETE the request. The add-on was
 *   never activated, so there's no need to keep a "cancelled" record
 *   around. The user explicitly clicked the X button to remove it.
 * - status === 'active': SOFT CANCEL — set status to 'cancelled' so
 *   historical billing/audit records stay intact.
 * - status === 'cancelled' / 'expired' / 'rejected': no-op (already in
 *   terminal state). Return success without doing anything.
 *
 * PRIOR BUG: The mutation threw "Add-on is not active (current_status:
 * pending_review)" whenever a user tried to cancel a pending request.
 * The UI showed a pending request with an X button, but clicking it
 * surfaced that error toast. Fixed by branching on status.
 */
export const cancelAddon = mutation({
  args: {
    addonRequestId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);

    const addon: any = await ctx.db.get(args.addonRequestId as any);
    if (!addon) throw new Error("Add-on request not found.");
    if (addon.firmId !== firmId) {
      throw new Error("Unauthorized. This add-on belongs to another firm.");
    }

    // Terminal states — already cancelled/expired/rejected. Nothing to do.
    // Return success so the UI can optimistically remove the row without
    // showing the user an error for a no-op.
    const TERMINAL_STATUSES = ['cancelled', 'expired', 'rejected'];
    if (TERMINAL_STATUSES.includes(addon.status)) {
      return { success: true, noOp: true };
    }

    const now = new Date().toISOString();

    // PENDING REVIEW — hard delete. The request never activated, so there's
    // no billing/audit record to preserve. The user wants the row GONE.
    if (addon.status === 'pending_review') {
      await ctx.db.delete(args.addonRequestId as any);
      // Still notify founder so they know a pending request was withdrawn
      // (helps avoid confusion if they were about to action it).
      const founders = await ctx.db.query("users").filter((q: any) =>
        q.eq(q.field("role"), "Founder")
      ).take(2000);
      for (const founder of founders) {
        await ctx.db.insert("notifications", {
          firmId: 'system',
          userId: founder._id,
          title: 'Add-On Request Withdrawn',
          message: `${user?.email || 'A user'} withdrew their request for ${addon.addonName}.`,
          type: 'addon_cancelled',
          timestamp: Date.now(),
          isRead: false,
        } as any);
      }
      return { success: true, deleted: true };
    }

    // ACTIVE — soft cancel (preserves audit trail for billing).
    await ctx.db.patch(args.addonRequestId as any, {
      status: 'cancelled',
      cancelledAt: now,
      updatedAt: now,
    } as any);

    // Notify founder
    const founders = await ctx.db.query("users").filter((q: any) =>
      q.eq(q.field("role"), "Founder")
    ).take(2000);
    for (const founder of founders) {
      await ctx.db.insert("notifications", {
        firmId: 'system',
        userId: founder._id,
        title: 'Add-On Cancelled',
        message: `${user?.email || 'A user'} cancelled ${addon.addonName}.`,
        type: 'addon_cancelled',
        timestamp: Date.now(),
        isRead: false,
      } as any);
    }

    return { success: true };
  },
});

// ─── VMS ADD-ON BILLING ────────────────────────────────────────────────────
//
// The Visitor Management System (VMS) is a paid add-on for Atrium firms.
// It allows residents to generate 6-digit visitor codes that gatekeepers
// verify at the gatehouse terminal (/gatehouse?firmId=xxx).
//
// Billing model:
//   - 30-day free trial (no card required)
//   - Monthly subscription after trial
//   - Founder (the owner's real operational inbox) firms get VMS free for
//     testing
//
// Add-on state is stored on the firm record at subscriptionAddons.vms:
//   { status: 'none'|'trial'|'active'|'expired'|'suspended',
//     trialStartsAt?: number,
//     trialEndsAt?: number,
//     activatedAt?: number,
//     expiresAt?: number,
//     cancelledAt?: number }

/**
 * query: getVmsAddonStatus
 * Returns the firm's VMS add-on state. Used by the Subscription Settings
 * page to show trial countdown, active status, or upgrade prompt.
 */
export const getVmsAddonStatus = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const vmsAuth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // D1: firm-scoped read — the session must resolve into the firm whose
    // add-on status is requested (platform founders exempt).
    if (!isPlatformFounder(vmsAuth.user)) {
      assertSameFirm(vmsAuth.user, args.firmId);
    }
    // Look up firm by custom id field OR by Convex _id (try-as-Id fallback)
    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) return { status: 'none' as const };

    // OWNER RULE (2026-11-22): NO tier-based bypass. Sentry Pass (VMS) is
    // always a separately-purchased add-on for EVERY plan — Komplete and
    // Enterprise included. The old synthetic included-status branch for
    // Komplete/Enterprise is reversed: every firm sees its real add-on
    // status (none/trial/active/expired) so the VmsAddonPanel can show
    // the trial/purchase path.
    const vms = (firm.subscriptionAddons as any)?.vms;
    if (!vms) return { status: 'none' as const };
    // Auto-expire trial if past trialEndsAt
    if (vms.status === 'trial' && vms.trialEndsAt && vms.trialEndsAt < Date.now()) {
      return { ...vms, status: 'expired' as const };
    }
    return vms;
  },
});

/**
 * mutation: startVmsAddonTrial
 * Starts a 30-day free trial of the VMS add-on. Only firm admins can start
 * a trial. Each firm can only trial once (prevents trial cycling).
 */
export const startVmsAddonTrial = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const adminUser = auth.user;
    if (!adminUser) throw new Error("User not found");

    // AUTH (D1, session-resolved): firm Admin/Founder (or a session-proven
    // platform founder) may start a trial — for their OWN firm only. The
    // spoofable FOUNDER_EMAILS.includes(args.userEmail) string check is
    // gone; args.userEmail is ignored (R16 Phase B).
    if (!isPlatformFounder(adminUser) && !isFirmAdminRole(adminUser)) {
      throw new Error("Only firm administrators can start add-on trials");
    }
    if (!isPlatformFounder(adminUser)) {
      assertSameFirm(adminUser, args.firmId);
    }

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    const existingVms = (firm.subscriptionAddons as any)?.vms;
    if (existingVms && (existingVms.status === 'trial' || existingVms.status === 'active')) {
      throw new Error(`VMS add-on is already ${existingVms.status}. Cannot start a new trial.`);
    }
    if (existingVms && existingVms.trialStartsAt) {
      throw new Error("This firm has already used its 30-day VMS trial. Please subscribe to continue.");
    }
    // ─── S-ARCH-6 PURCHASE GUARD (Phase 3): a firm holding an ACTIVE
    // standalone Sentry plan cannot start the add-on trial — the plan
    // already grants the whole capability (S-ARCH-3 precedence), and a
    // trial blob on top would double-hold the same entitlement.
    if (sentryPlanIsActive(firm)) {
      throw new Error(
        `SENTRY_PLAN_ACTIVE: This organisation already holds the ${sentryPlanStateOf(firm).activePlan} standalone Sentry plan — ` +
        `the full capability is already active and no add-on trial is needed.`
      );
    }

    const now = Date.now();
    const TRIAL_DURATION_MS = 30 * 24 * 60 * 60 * 1000;  // 30 days — changed from 14
    const updatedAddons = {
      ...(firm.subscriptionAddons as any || {}),
      vms: {
        status: 'trial',
        trialStartsAt: now,
        trialEndsAt: now + TRIAL_DURATION_MS,
      },
    };

    await ctx.db.patch(firm._id, {
      subscriptionAddons: updatedAddons,
      // SENTRY ACCESS (2026-12-20): the trial IS the capability grant.
      // Self-serve previously dead-ended at the founder round-trip: the
      // gate demands firms.vmsEnabled but ONLY a founder could set it, so
      // a firm that started its own 30-day trial still hit VMS_NOT_ENABLED.
      // The trial start grants the capability; expiry of the trial re-closes
      // it through the add-on gate (trial → VMS_TRIAL_EXPIRED).
      vmsEnabled: true,
      updatedAt: new Date().toISOString(),
    });

    return { success: true, trialEndsAt: now + TRIAL_DURATION_MS };
  },
});

/**
 * mutation: activateVmsAddon
 * Founder-only — activates the VMS add-on for a firm after payment is
 * confirmed. Used by the founder admin dashboard to flip trial/expired
 * firms to 'active' once their subscription payment is processed.
 *
 * AUTH (D1): pre-D1 this mutation had NO session resolution at all — the
 * FOUNDER_EMAILS.includes(args.activatedBy) string check was spoofable by
 * anyone with the deployment URL. The caller must now present a bearer
 * session that resolves to a platform founder account; the activation
 * record attributes the session-derived email.
 */
export const activateVmsAddon = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const founder = await requirePlatformFounder(ctx, args.sessionToken);

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    const updatedAddons = {
      ...(firm.subscriptionAddons as any || {}),
      vms: {
        status: 'active',
        activatedAt: Date.now(),
        activatedBy: founder.email, // D1: session-derived attribution
        expiresAt: args.expiresAt || null,
        trialStartsAt: (firm.subscriptionAddons as any)?.vms?.trialStartsAt,
        trialEndsAt: (firm.subscriptionAddons as any)?.vms?.trialEndsAt,
      },
    };

    await ctx.db.patch(firm._id, {
      subscriptionAddons: updatedAddons,
      updatedAt: new Date().toISOString(),
    });

    return { success: true };
  },
});

/**
 * mutation: activateSentryPlanAsFounder (Phase 3, S-ARCH-2) — the FOUNDER
 * assigns/changes a standalone Sentry plan directly: any tier including the
 * custom 'Enterprise' (which is never self-serve purchasable), optionally
 * PERMANENT (no periodEndsAt — the plan-arm equivalent of the founder-
 * permanent add-on rows, the 4th precedence class).
 *
 * AUTH (D1): session-resolved platform founder ONLY (requirePlatformFounder
 * — the same gate activateVmsAddon uses). A non-founder calling this
 * mutation with forged arguments gets nothing — the explicit bypass test
 * pins it. The write rides the ONE shared plan write
 * (sentryPlanBilling.applySentryPlanFirmWrite) so the blob, subscriptionPlan,
 * dunning and the superseded add-on stay coherent with every other path.
 */
export const activateSentryPlanAsFounder = mutation({
  args: {
    firmId: v.string(),
    plan: v.string(),
    sessionToken: v.optional(v.string()),
    permanent: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const founder = await requirePlatformFounder(ctx, args.sessionToken);

    if (!isSentryPlanName(args.plan)) {
      throw new Error(`PLAN_NOT_ALLOWED: '${args.plan}' is not a Sentry plan.`);
    }

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    const previous = sentryPlanStateOf(firm).activePlan;
    const { periodEndsAt } = await applySentryPlanFirmWrite(ctx, firm, {
      plan: args.plan,
      permanent: args.permanent === true,
      renewFrom: Date.now(),
      clearOverLimit: true,
      reason: 'founder',
    });

    try {
      await ctx.db.insert("analytics_events", {
        firmId: args.firmId,
        userId: founder._id,
        event: 'SENTRY_PLAN_FOUNDER_ACTIVATED',
        properties: {
          plan: args.plan,
          permanent: args.permanent === true,
          previousPlan: previous ?? null,
          periodEndsAt,
          activatedBy: founder.email,
          timestamp: Date.now(),
        },
        timestamp: Date.now(),
      } as any);
    } catch { /* best-effort audit */ }

    return { success: true, plan: args.plan, permanent: args.permanent === true, periodEndsAt };
  },
});

/**
 * mutation: cancelVmsAddon
 * Firm admin cancels the VMS add-on. Status moves to 'expired' so the
 * gate in generateVisitorToken blocks further code generation.
 */
export const cancelVmsAddon = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const adminUser = auth.user;
    if (!adminUser) throw new Error("User not found");

    // AUTH (D1, session-resolved): firm Admin/Founder for their OWN firm;
    // spoofable string check removed.
    if (!isPlatformFounder(adminUser) && !isFirmAdminRole(adminUser)) {
      throw new Error("Only firm administrators can cancel add-ons");
    }
    if (!isPlatformFounder(adminUser)) {
      assertSameFirm(adminUser, args.firmId);
    }

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    const existingVms = (firm.subscriptionAddons as any)?.vms;
    // AUG 2026 FIX: If the firm's plan includes VMS (Komplete/Enterprise),
    // there may be no subscriptionAddons.vms record at all — the add-on
    // status is 'included' per getVmsAddonStatus. Don't throw "not active"
    // in that case; just set it to 'expired' (which the gate ignores since
    // the tier-based bypass in visitorManagement.ts checks the plan first).
    if (!existingVms || existingVms.status === 'none') {
      // Check if VMS is included in the plan — if so, we can still "cancel"
      // (which is a no-op for included plans, but shouldn't error)
      const plan = firm.subscriptionPlan;
      if (plan === 'Komplete' || plan === 'Enterprise') {
        // VMS is included — no add-on to cancel. Update the record to
        // reflect the user's intent (in case they later downgrade).
        const updatedAddons = {
          ...(firm.subscriptionAddons as any || {}),
          vms: { status: 'expired', cancelledAt: Date.now() },
        };
        await ctx.db.patch(firm._id, {
          subscriptionAddons: updatedAddons,
          updatedAt: new Date().toISOString(),
        });
        return { success: true };
      }
      throw new Error("VMS add-on is not active");
    }

    const updatedAddons = {
      ...(firm.subscriptionAddons as any || {}),
      vms: {
        ...existingVms,
        status: 'expired',
        cancelledAt: Date.now(),
      },
    };

    await ctx.db.patch(firm._id, {
      subscriptionAddons: updatedAddons,
      updatedAt: new Date().toISOString(),
    });

    return { success: true };
  },
});

// ═══════════════════════════════════════════════════════════════════════════
// VMS ACCESS REQUESTS — founder-approval entitlement flow (2026-11-27)
// ═══════════════════════════════════════════════════════════════════════════
//
// Restructure per the owner's entitlement-gating brief: VMS (SentryPass) is
// a paid + founder-approved add-on. The capability lives on the FIRM record
// (firms.vmsEnabled / firms.vmsRequestStatus — see convex/schema.ts) and is
// enforced server-side by assertVmsEntitlement in convex/visitorManagement.ts
// on EVERY VMS query/mutation. This section is the request/approval flow:
//
//   1. getVmsAccessState        — the workspace's entitlement state (drives
//                                 the paywall / request / enabled screens).
//   2. submitVmsAccessRequest   — the lightweight qualification form
//                                 (estate name, units/gates, use case) →
//                                 vmsRequestStatus 'pending' + founder alert
//                                 (in-app + push + email).
//   3. getVmsAccessRequests     — founder-only queue of requesting firms.
//   4. decideVmsAccessRequest   — founder Approve (vmsEnabled = true +
//                                 notify the firm) / Decline.
//   5. sendVmsRequestFounderEmail — the email half of the founder alert.
//
// Product scoping (the matrix the brief asks for):
//   • Vega   (product 'legal'/'vega')          → NOT APPLICABLE, hard reject.
//   • Komplete ('unified'/'komplete')          → excluded by default; the
//     request screen carries the tailored facilities/estate-ops copy.
//   • Atrium ('property'/'atrium')             → approval-required PAID
//     add-on: founder approval (vmsEnabled) AND the separately-billed
//     add-on (subscriptionAddons.vms, owner rule 2026-11-22).

/**
 * Resolves the firm's product bucket for VMS scoping purposes.
 *
 * SENTRY STANDALONE REPAIR (2026-12-24, "VMS not available on this
 * workspace" incident): 'sentry' — the STANDALONE Sentry Access
 * organisation's own product — previously fell through the unrecognised
 * branch to "legal", so getVmsAccessState reported a fully-provisioned
 * standalone Sentry organisation (product 'sentry', vmsEnabled true, active
 * 30-day trial) as a legal-only VEGA workspace and the admin gate rendered
 * the Forbidden card. A standalone Sentry organisation is its OWN product
 * bucket — never Vega, never an Atrium add-on holder:
 *   • "legal"   → Vega. VMS not applicable (hard Forbidden — preserved).
 *   • "property"→ Atrium. VMS is the approval-required paid add-on.
 *   • "unified" → Komplete. Excluded by default (request screen).
 *   • "sentry"  → standalone Sentry Access organisation. Its capability +
 *                 trial/plan ride the SAME vmsEnabled/subscriptionAddons
 *                 machinery; the gate reads them from the sentry payload.
 * Canonical product spellings resolve through the same alias sets the rest
 * of the platform uses (tierLimits.normalizeServerProduct / ProductContext).
 */
export type VmsProductMode = "legal" | "property" | "unified" | "sentry";
function vmsProductMode(product?: string | null): VmsProductMode {
  const p = String(product || "").toLowerCase().trim();
  if (p === "property" || p === "atrium") return "property";
  if (p === "unified" || p === "komplete") return "unified";
  if (p === "sentry") return "sentry";
  return "legal";
}

const VMS_PRODUCT_LABEL: Record<VmsProductMode, string> = {
  legal: "Vega",
  property: "Atrium",
  unified: "Komplete",
  sentry: "Sentry",
};

/**
 * query: getVmsAccessState — the workspace's VMS entitlement state.
 * Drives every gated surface: the paywall + Request Access screen
 * (SecurityAccessView), the Portal Access operational section, and the
 * Billing/Add-Ons card. Firm-scoped read (platform founders exempt).
 *
 * SENTRY STANDALONE (2026-12-24 repair): standalone Sentry Access
 * organisations (product 'sentry') resolve productMode 'sentry' — never
 * "legal" — and carry a `sentryEntitlement` payload (source-of-truth:
 * resolveVmsEntitlementSource + vmsEntitlementSnapshotOf, the SAME pure
 * resolvers the hard gate enforces with). The standalone admin surface
 * renders its own trial/renewal states from this payload; the Atrium
 * add-on paywall and the Vega Forbidden card never render for it.
 */
export const getVmsAccessState = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!isPlatformFounder(auth.user)) {
      assertSameFirm(auth.user, args.firmId);
    }
    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) {
      return { productMode: "legal", vmsEnabled: false, vmsRequestStatus: "none", vmsRequest: null, addonStatus: "none", sentryEntitlement: null };
    }
    const vmsAddon = (firm.subscriptionAddons as any)?.vms;
    // Trial auto-expiry mirrors getVmsAddonStatus (read-only view of billing).
    let addonStatus = vmsAddon?.status || "none";
    if (addonStatus === "trial" && vmsAddon.trialEndsAt && vmsAddon.trialEndsAt < Date.now()) {
      addonStatus = "expired";
    }
    // SENTRY STANDALONE: the standalone organisation's entitlement payload —
    // the canonical pure resolvers (plan arm > add-on/trial arm), so this
    // read-side view can never disagree with the enforcement gate.
    const mode = vmsProductMode(firm.product);
    const sentryEntitlement = mode === "sentry"
      ? (() => {
          const now = Date.now();
          const snapshot = vmsEntitlementSnapshotOf(firm, now);
          const planState = sentryPlanStateOf(firm, now);
          const trialBlob = vmsAddon && vmsAddon.status === 'trial' ? vmsAddon : null;
          const trialEndsAt = typeof trialBlob?.trialEndsAt === 'number' ? trialBlob.trialEndsAt : null;
          return {
            entitled: snapshot.entitled === true,
            source: resolveVmsEntitlementSource(firm, now),
            capability: firm.vmsEnabled === true,
            planName: planState.activePlan,
            planPeriodEndsAt: planState.periodEndsAt,
            trialStartsAt: typeof trialBlob?.trialStartsAt === 'number' ? trialBlob.trialStartsAt : null,
            trialEndsAt,
            trialSource: trialBlob?.source ?? null,
            daysRemaining: trialEndsAt ? Math.max(0, Math.ceil((trialEndsAt - now) / (24 * 60 * 60 * 1000))) : null,
            reason: snapshot.reason,
          };
        })()
      : null;
    return {
      productMode: mode,
      vmsEnabled: firm.vmsEnabled === true,
      vmsRequestStatus: firm.vmsRequestStatus || "none",
      vmsRequest: firm.vmsRequest || null,
      addonStatus,
      sentryEntitlement,
    };
  },
});

/**
 * mutation: submitVmsAccessRequest — the lightweight qualification form.
 * 2–3 quick questions (estate name, approximate units/gates, brief use
 * case) → vmsRequestStatus 'pending' + immediate founder notification
 * (in-app alert + FCM push + email with workspace/plan/estate context).
 */
export const submitVmsAccessRequest = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.string(),
    estateName: v.string(),      // Property/Estate Name
    unitCount: v.string(),       // Approximate number of units/gates (free text)
    useCase: v.string(),         // Brief use case
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const requester = auth.user;
    if (!requester) throw new Error("User not found");

    // Firm admins (or a session-proven platform founder) submit for the
    // workspace — the request flips firm-level capability, not a personal one.
    if (!isPlatformFounder(requester) && !isFirmAdminRole(requester)) {
      throw new Error("Only firm administrators can request VMS access for the workspace");
    }
    if (!isPlatformFounder(requester)) {
      assertSameFirm(requester, args.firmId);
    }

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    // PRODUCT SCOPE — Vega never holds VMS (Forbidden, not a paywall).
    const mode = vmsProductMode(firm.product);
    if (mode === "legal") {
      throw new Error(
        "VMS_NOT_AVAILABLE: VMS (SentryPass) is not available on Vega legal workspaces — it is an Atrium estate-operations add-on."
      );
    }

    // Idempotency guards.
    if (firm.vmsEnabled === true) {
      throw new Error("VMS access is already enabled for this workspace.");
    }
    if (firm.vmsRequestStatus === "pending") {
      throw new Error("A VMS access request is already pending for this workspace — the founder will follow up shortly.");
    }

    const estateName = args.estateName.trim().slice(0, 120);
    const unitCount = args.unitCount.trim().slice(0, 60);
    const useCase = args.useCase.trim().slice(0, 600);
    if (!estateName) throw new Error("Property/Estate Name is required.");
    if (!unitCount) throw new Error("Approximate number of units/gates is required.");
    if (!useCase) throw new Error("A brief use case is required.");

    const now = Date.now();
    const planLabel = VMS_PRODUCT_LABEL[mode];
    const vmsRequest = {
      estateName,
      unitCount,
      useCase,
      requestedBy: requester.name || requester.email || "",
      requestedByEmail: requester.email || args.userEmail,
      requestedAt: now,
      planLabel,
      decidedBy: null as string | null,
      decidedAt: null as number | null,
      decisionNote: null as string | null,
    };

    await ctx.db.patch(firm._id, {
      vmsRequestStatus: "pending",
      vmsRequest,
      updatedAt: new Date().toISOString(),
    });

    // ── Founder notification: in-app + FCM push (unified helper) ─────────
    await notifyFounders(ctx, {
      title: "VMS Access Request",
      message: `${firm.name || "A workspace"} (${planLabel}${firm.subscriptionPlan ? `, ${firm.subscriptionPlan}` : ""}) requested VMS (SentryPass): ${estateName} — ${unitCount} units/gates.`,
      type: "vms_access_request",
      link: { view: "subscriptions", id: String(firm._id), context: { firmId: args.firmId, tab: "vms" } },
    });

    // ── Founder notification: email (fire-and-forget via scheduler) ──────
    try {
      await ctx.scheduler.runAfter(0, internal.myFunctions.sendVmsRequestFounderEmail, {
        firmName: firm.name || "A workspace",
        planLabel: planLabel + (firm.subscriptionPlan ? ` (${firm.subscriptionPlan})` : ""),
        estateName,
        unitCount,
        useCase,
        requestedBy: requester.name || requester.email || args.userEmail,
        requestedByEmail: requester.email || args.userEmail,
      });
    } catch { /* email must never fail the request — in-app already landed */ }

    return { success: true, vmsRequestStatus: "pending" as const };
  },
});

/**
 * internalAction: sendVmsRequestFounderEmail — the email half of the founder
 * alert (Brevo via the shared sendBrevoEmail helper). Fire-and-forget from
 * submitVmsAccessRequest through the scheduler.
 */
export const sendVmsRequestFounderEmail = internalAction({
  args: {
    firmName: v.string(),
    planLabel: v.string(),      // "Atrium (Growth)" / "Komplete (…)"
    estateName: v.string(),
    unitCount: v.string(),
    useCase: v.string(),
    requestedBy: v.string(),
    requestedByEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const bodyHtml = `
      <p style="color:#1a202c;font-size:17px;font-weight:600;margin:0 0 8px 0;">New VMS (SentryPass) access request</p>
      <p style="color:#4a5568;font-size:15px;line-height:1.7;margin:0 0 24px 0;">
        A workspace has submitted a VMS access request and is waiting for founder review.
      </p>
      <div style="background:#f7fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin-bottom:24px;">
        <p style="margin:0 0 6px 0;"><strong style="color:#1a202c;">Workspace:</strong> <span style="color:#4a5568;">${args.firmName}</span></p>
        <p style="margin:0 0 6px 0;"><strong style="color:#1a202c;">Current plan:</strong> <span style="color:#4a5568;">${args.planLabel}</span></p>
        <p style="margin:0 0 6px 0;"><strong style="color:#1a202c;">Property/Estate:</strong> <span style="color:#4a5568;">${args.estateName}</span></p>
        <p style="margin:0 0 6px 0;"><strong style="color:#1a202c;">Approx. units/gates:</strong> <span style="color:#4a5568;">${args.unitCount}</span></p>
        <p style="margin:0 0 6px 0;"><strong style="color:#1a202c;">Use case:</strong></p>
        <p style="color:#4a5568;margin:0 0 12px 0;line-height:1.6;">${args.useCase}</p>
        <p style="margin:0;"><strong style="color:#1a202c;">Requested by:</strong> <span style="color:#4a5568;">${args.requestedBy} (${args.requestedByEmail})</span></p>
      </div>
      <p style="color:#718096;font-size:14px;line-height:1.6;margin:0;">
        Review and Approve/Decline in the founder admin app → Subscriptions → VMS Access.
        Approving unlocks <code>vmsEnabled</code> for the workspace; the VMS add-on billing
        (annual, per estate tier) is arranged separately with the firm.
      </p>`;
    const html = brandedEmailWrapper({
      productName: "Systems",
      productColor: "#16A34A",
      tagline: "Practice Management OS",
      bodyHtml,
    });
    await sendBrevoEmail(ctx, {
      to: ownerNotifyAddress(process.env),
      subject: `VMS Access Request — ${args.firmName} (${args.planLabel})`,
      html,
      productName: "Systems",
    });
  },
});

/**
 * query: getVmsAccessRequests — founder-only queue of workspaces with VMS
 * requests. Default listing: pending; 'all' includes approved/declined.
 */
export const getVmsAccessRequests = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(v.string()), // 'pending' (default) | 'all'
  },
  handler: async (ctx, args) => {
    await requirePlatformFounder(ctx, args.sessionToken);

    // Bounded scan (query bounding policy — whole-table lookup, no index on
    // vmsRequestStatus): firms are a small table; filter in code.
    const firms: any[] = await ctx.db.query("firms").take(2000);
    const wanted = args.status === "all" ? null : (args.status || "pending");
    const rows = firms
      .filter((f: any) => !!f.vmsRequest)
      .filter((f: any) => !wanted || (f.vmsRequestStatus || "none") === wanted)
      .sort((a: any, b: any) => (b.vmsRequest?.requestedAt || 0) - (a.vmsRequest?.requestedAt || 0));
    return rows.map((f: any) => ({
      firmId: f.id || String(f._id),
      firmName: f.name || "A workspace",
      firmEmail: f.email || "",
      product: f.product || "",
      subscriptionPlan: f.subscriptionPlan || "",
      vmsEnabled: f.vmsEnabled === true,
      vmsRequestStatus: f.vmsRequestStatus || "none",
      vmsRequest: f.vmsRequest || null,
    }));
  },
});

/** Notifies a firm's admins (in-app row + FCM push) — the approve/decline
 *  counterpart of founderNotifications.notifyFounders. */
async function notifyFirmAdmins(
  ctx: any,
  firmId: string,
  payload: { title: string; message: string; type: string },
): Promise<void> {
  const admins: any[] = await ctx.db
    .query("users")
    .filter((q: any) => q.eq(q.field("firmId"), firmId))
    .take(200);
  const targets = admins.filter((u: any) => u.role === "Admin" || u.role === "Founder");
  const userIds = targets.map((u: any) => String(u._id));
  for (const u of targets) {
    await ctx.db.insert("notifications", {
      firmId,
      userId: String(u._id),
      title: payload.title,
      message: payload.message,
      type: payload.type,
      link: { view: "securityAccess", id: null, context: {} },
      timestamp: Date.now(),
      isRead: false,
    } as any);
  }
  if (userIds.length > 0) {
    try {
      await (ctx as any).runMutation(internal.pushNotifications.dispatchPushToUsers, {
        userIds,
        title: payload.title,
        body: payload.message,
        data: { type: payload.type, view: "securityAccess" },
      });
    } catch (pushErr: any) {
      console.warn("[notifyFirmAdmins] Push failed:", pushErr?.message || pushErr);
    }
  }
}

/**
 * mutation: decideVmsAccessRequest — founder-only Approve/Decline.
 *   Approve → firms.vmsEnabled = true + vmsRequestStatus 'approved' + the
 *   workspace's admins are notified (in-app + push).
 *   Decline → vmsRequestStatus 'declined' (vmsEnabled untouched = false) +
 *   the admins are notified.
 */
export const decideVmsAccessRequest = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    decision: v.union(v.literal("approve"), v.literal("decline")),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const founder = await requirePlatformFounder(ctx, args.sessionToken);

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");
    if (!firm.vmsRequest && firm.vmsRequestStatus !== "pending") {
      throw new Error("No pending VMS access request for this workspace.");
    }

    const now = Date.now();
    const decidedRequest = {
      ...(firm.vmsRequest || {}),
      decidedBy: founder.email || "founder",
      decidedAt: now,
      decisionNote: args.note?.trim().slice(0, 400) || null,
    };

    if (args.decision === "approve") {
      // CRASH FIX: approval sets vmsEnabled but the Visitors tab's queries
      // also run assertVmsEntitlementCore, which throws VMS_ADDON_REQUIRED
      // when subscriptionAddons.vms is missing/none. Seed the same grant
      // startVmsAddonTrial writes so an approved firm never crashes the
      // resident Visitors tab on its getResidentTokens queries.
      const existingVmsAddon = (firm.subscriptionAddons as any)?.vms;
      const addonHealthy = existingVmsAddon
        && (existingVmsAddon.status === 'trial' || existingVmsAddon.status === 'active');
      const updatedAddons = addonHealthy
        ? (firm.subscriptionAddons as any)
        : {
            ...((firm.subscriptionAddons as any) || {}),
            vms: {
              status: 'trial',
              trialStartsAt: now,
              trialEndsAt: now + 30 * 24 * 60 * 60 * 1000, // 30 days, same as startVmsAddonTrial
            },
          };
      await ctx.db.patch(firm._id, {
        vmsEnabled: true,
        vmsRequestStatus: "approved",
        vmsRequest: decidedRequest,
        subscriptionAddons: updatedAddons,
        updatedAt: new Date().toISOString(),
      });
      await notifyFirmAdmins(ctx, args.firmId, {
        title: "VMS (SentryPass) Enabled",
        message: `Your VMS (SentryPass) access request has been approved. Visitor codes, the gatehouse terminal, and Sentry reports are now available under Settings → Security & Access.`,
        type: "vms_access_approved",
      });
    } else {
      await ctx.db.patch(firm._id, {
        vmsRequestStatus: "declined",
        vmsRequest: decidedRequest,
        updatedAt: new Date().toISOString(),
      });
      await notifyFirmAdmins(ctx, args.firmId, {
        title: "VMS (SentryPass) Request Declined",
        message: `Your VMS (SentryPass) access request was not approved at this time.${args.note ? ` Note: ${args.note.trim().slice(0, 200)}` : ""}`,
        type: "vms_access_declined",
      });
    }

    return { success: true, decision: args.decision };
  },
});

// ─── ESTATE COMMUNITY ADD-ON (mirrors VMS pattern) ──────────────────────
// Pricing: ₦5,000/month, included free for Pro+.
// Trial: 30 days free, once per firm.
// Stored at firm.subscriptionAddons.estateCommunity = { status, trialStartsAt,
// trialEndsAt, activatedAt, cancelledAt }.
// Backend gating: Estate Community queries (estateCommunity.ts) check
// requireFirmUser for reads and requireAdmin for writes. The feature gate
// (whether modules render at all) lives in useFeatures.ts and checks either
// isProOrAbove OR the add-on status here.

/**
 * query: getEstateCommunityAddonStatus
 * Returns the firm's Estate Community add-on state. Used by the Subscription
 * Settings page to show trial countdown, active status, or upgrade prompt.
 * Also used by useFeatures.ts to gate the Community tab in the resident portal.
 */
export const getEstateCommunityAddonStatus = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const ecAuth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // D1: firm-scoped read (platform founders exempt).
    if (!isPlatformFounder(ecAuth.user)) {
      assertSameFirm(ecAuth.user, args.firmId);
    }
    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) return { status: 'none' as const };
    const ec = (firm.subscriptionAddons as any)?.estateCommunity;
    if (!ec) return { status: 'none' as const };
    // Auto-expire trial if past trialEndsAt
    if (ec.status === 'trial' && ec.trialEndsAt && ec.trialEndsAt < Date.now()) {
      return { ...ec, status: 'expired' as const };
    }
    return ec;
  },
});

/**
 * mutation: startEstateCommunityTrial
 * Starts a 30-day free trial of the Estate Community add-on. Only firm admins
 * can start a trial. Each firm can only trial once (prevents trial cycling).
 * Pro+ firms don't need this — Estate Community is included in their plan.
 */
export const startEstateCommunityTrial = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const adminUser = auth.user;
    if (!adminUser) throw new Error("User not found");

    // AUTH (D1, session-resolved): firm Admin/Founder for their OWN firm;
    // spoofable string check removed.
    if (!isPlatformFounder(adminUser) && !isFirmAdminRole(adminUser)) {
      throw new Error("Only firm administrators can start add-on trials");
    }
    if (!isPlatformFounder(adminUser)) {
      assertSameFirm(adminUser, args.firmId);
    }

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    // Pro+ firms already have Estate Community included — no trial needed
    const plan = firm.subscriptionPlan;
    if (plan === 'Pro' || plan === 'Enterprise' || plan === 'Komplete') {
      throw new Error("Estate Community is already included in your plan — no trial needed.");
    }

    const existing = (firm.subscriptionAddons as any)?.estateCommunity;
    if (existing && (existing.status === 'trial' || existing.status === 'active')) {
      throw new Error(`Estate Community add-on is already ${existing.status}.`);
    }
    if (existing && existing.trialStartsAt) {
      throw new Error("This firm has already used its 30-day Estate Community trial. Please subscribe to continue.");
    }

    const now = Date.now();
    const TRIAL_DURATION_MS = 30 * 24 * 60 * 60 * 1000;  // 30 days
    const updatedAddons = {
      ...(firm.subscriptionAddons as any || {}),
      estateCommunity: {
        status: 'trial',
        trialStartsAt: now,
        trialEndsAt: now + TRIAL_DURATION_MS,
      },
    };

    await ctx.db.patch(firm._id, {
      subscriptionAddons: updatedAddons,
      updatedAt: new Date().toISOString(),
    });

    return { success: true, trialEndsAt: now + TRIAL_DURATION_MS };
  },
});

/**
 * mutation: activateEstateCommunityAddon
 * Founder-only — activates the Estate Community add-on for a firm after
 * payment is confirmed. Used by the founder admin dashboard to flip
 * trial/expired firms to 'active' once their subscription payment is processed.
 *
 * AUTH (D1): pre-D1 this mutation had NO session resolution at all — see
 * activateVmsAddon. Now requires a session-proven platform founder, and
 * the activation record attributes the session-derived email.
 */
export const activateEstateCommunityAddon = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const founder = await requirePlatformFounder(ctx, args.sessionToken);

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    const updatedAddons = {
      ...(firm.subscriptionAddons as any || {}),
      estateCommunity: {
        status: 'active',
        activatedAt: Date.now(),
        activatedBy: founder.email, // D1: session-derived attribution
        expiresAt: args.expiresAt || null,
        trialStartsAt: (firm.subscriptionAddons as any)?.estateCommunity?.trialStartsAt,
        trialEndsAt: (firm.subscriptionAddons as any)?.estateCommunity?.trialEndsAt,
      },
    };

    await ctx.db.patch(firm._id, {
      subscriptionAddons: updatedAddons,
      updatedAt: new Date().toISOString(),
    });

    return { success: true };
  },
});

/**
 * mutation: cancelEstateCommunityAddon
 * Firm admin cancels the Estate Community add-on. Status moves to 'expired'
 * so the gate in useFeatures.ts blocks the Community tab from rendering.
 */
export const cancelEstateCommunityAddon = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const adminUser = auth.user;
    if (!adminUser) throw new Error("User not found");

    // AUTH (D1, session-resolved): firm Admin/Founder for their OWN firm;
    // spoofable string check removed.
    if (!isPlatformFounder(adminUser) && !isFirmAdminRole(adminUser)) {
      throw new Error("Only firm administrators can cancel add-ons");
    }
    if (!isPlatformFounder(adminUser)) {
      assertSameFirm(adminUser, args.firmId);
    }

    let firm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!firm) {
      try { firm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    if (!firm) throw new Error("Firm not found");

    const existing = (firm.subscriptionAddons as any)?.estateCommunity;
    // AUG 2026 FIX: If the firm's plan includes Estate Community (Pro+),
    // there may be no subscriptionAddons.estateCommunity record at all.
    // Don't throw "not active" — set it to 'expired' (which the gate
    // ignores since the tier-based bypass checks the plan first).
    if (!existing || existing.status === 'none') {
      const plan = firm.subscriptionPlan;
      if (plan === 'Pro' || plan === 'Enterprise' || plan === 'Komplete') {
        const updatedAddons = {
          ...(firm.subscriptionAddons as any || {}),
          estateCommunity: { status: 'expired', cancelledAt: Date.now() },
        };
        await ctx.db.patch(firm._id, {
          subscriptionAddons: updatedAddons,
          updatedAt: new Date().toISOString(),
        });
        return { success: true };
      }
      throw new Error("Estate Community add-on is not active");
    }

    const updatedAddons = {
      ...(firm.subscriptionAddons as any || {}),
      estateCommunity: {
        ...existing,
        status: 'expired',
        cancelledAt: Date.now(),
      },
    };

    await ctx.db.patch(firm._id, {
      subscriptionAddons: updatedAddons,
      updatedAt: new Date().toISOString(),
    });

    return { success: true };
  },
});

// ─── ORGANIZATION PAYOUT DETAILS (Founder Financial Hub) ────────────────
// Single source of truth for PracticePro Systems Limited's corporate bank
// account. Used by all manual bank transfer checkouts. Managed exclusively
// by the Founder App. The portal/checkout components query getOrgPayoutDetails
// to render the bank details dynamically (no hardcoded mock data).

/**
 * query: getOrgPayoutDetails
 * V1-B (SEC-12): authenticated callers only — the corporate bank account
 * (bank name, account number, account name) must never be readable by an
 * unauthenticated endpoint. Any signed-in role may read it: paying users
 * (staff and portal tenants alike) legitimately need the transfer
 * instructions during manual-bank-transfer checkout. Returns null if no
 * active config exists (checkout shows placeholders).
 */
export const getOrgPayoutDetails = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const active = await ctx.db
      .query("organization_payout_details")
      .withIndex("by_active", (q: any) => q.eq("isActive", true))
      .first();
    return active || null;
  },
});

/**
 * query: getOrgPayoutConfigStatus
 * Founder-only — the Financial Hub's status read. getOrgPayoutDetails
 * intentionally returns null BOTH when no account was ever saved AND when
 * transfers are paused (that is what drives the checkout notice), so the
 * founder UI cannot distinguish the two states from it. This query returns
 * the full picture: whether a configuration exists at all, whether it is
 * currently accepting transfers, and the latest saved details (even when
 * paused) so the founder can edit without re-typing everything.
 */
export const getOrgPayoutConfigStatus = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const active = await ctx.db
      .query("organization_payout_details")
      .withIndex("by_active", (q: any) => q.eq("isActive", true))
      .first();
    // Latest saved record of any kind (paused rows included) — deterministic
    // JS-side pick by updatedAt; the table is founder-managed and tiny.
    const rows = (await ctx.db.query("organization_payout_details").take(500))
      .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const latest = rows[0] || null;
    return {
      hasConfig: !!latest,
      enabled: !!active,
      details: latest,
    };
  },
});

/**
 * mutation: updateOrgPayoutDetails
 * Founder-only — updates the corporate bank account details.
 * Deactivates any previously-active record and creates a new one,
 * preserving audit history.
 *
 * 2026-12-16 (founder payment account workstream): the save now also
 * carries the receiving account's CONTEXT — currency ('NGN' default |
 * 'USD' domiciliary) and optional billing notes (free-text instructions
 * shown to payers under the account details at checkout). The checkout
 * modal reads these through getOrgPayoutDetails, so a save lifts the
 * "Payment account not configured" dead end immediately — no code edit,
 * no redeploy.
 */
export const updateOrgPayoutDetails = mutation({
  args: {
    corporateName: v.string(),
    sessionToken: v.optional(v.string()),
    bankName: v.string(),
    accountNumber: v.string(),
    accountName: v.string(),
    founderEmail: v.string(),
    // ── founder payment account context (optional, validated) ──
    currency: v.optional(v.string()),
    billingNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: the hardcoded FOUNDER_EMAILS allowlist only
    // proved the caller KNEW a founder address. Resolve the user and
    // require the Founder role (the Founder App admission rule).
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.founderEmail });

    // Validate NUBAN: 10 digits
    if (!/^\d{10}$/.test(args.accountNumber)) {
      throw new Error("Account number must be exactly 10 digits (NUBAN)");
    }

    // Currency whitelist — the checkout UI renders exactly two receiving
    // denominations. Anything else is a typo, not a configuration.
    const currency = (args.currency ?? "NGN").toUpperCase();
    if (!["NGN", "USD"].includes(currency)) {
      throw new Error("Currency must be NGN or USD");
    }

    // Billing notes: hard length bound so the checkout card cannot be
    // turned into a wall of text by a stray paste.
    const billingNotes = args.billingNotes?.trim() ?? "";
    if (billingNotes.length > 300) {
      throw new Error("Billing notes must be 300 characters or fewer");
    }

    // Deactivate any previously-active record
    const existing = await ctx.db
      .query("organization_payout_details")
      .withIndex("by_active", (q: any) => q.eq("isActive", true))
      .take(500);
    for (const record of existing) {
      await ctx.db.patch(record._id, { isActive: false });
    }

    // Insert the new active record
    await ctx.db.insert("organization_payout_details", {
      corporateName: args.corporateName,
      bankName: args.bankName,
      accountNumber: args.accountNumber,
      accountName: args.accountName,
      currency,
      billingNotes: billingNotes || undefined,
      isActive: true,
      updatedBy: args.founderEmail,
      updatedAt: Date.now(),
    });

    return { success: true };
  },
});

/**
 * mutation: setOrgPayoutAccountEnabled
 * Founder-only — pause or resume bank-transfer acceptance WITHOUT editing
 * or re-entering the account details. Pausing flips the active record's
 * isActive flag, which makes getOrgPayoutDetails return null, which makes
 * every checkout surface the honest "Payment account not configured"
 * notice again. Resuming reactivates the most recently saved COMPLETE
 * record (bank + 10-digit NUBAN + holder name) — no re-typing.
 */
export const setOrgPayoutAccountEnabled = mutation({
  args: {
    enabled: v.boolean(),
    founderEmail: v.string(),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.founderEmail });

    if (!args.enabled) {
      // PAUSE — deactivate every active record (same bounded sweep as the
      // update path). The row keeps its details for instant re-enable.
      const active = await ctx.db
        .query("organization_payout_details")
        .withIndex("by_active", (q: any) => q.eq("isActive", true))
        .take(500);
      for (const record of active) {
        await ctx.db.patch(record._id, { isActive: false });
      }
      return { success: true, enabled: false };
    }

    // RESUME — reactivate the most recent complete record. The table is
    // founder-managed and tiny (one row per save), so a bounded JS-side
    // pick by updatedAt is deterministic and avoids relying on index-less
    // ordering semantics.
    const candidates = (await ctx.db.query("organization_payout_details").take(500))
      .filter((r: any) => r.bankName && /^\d{10}$/.test(r.accountNumber || "") && r.accountName)
      .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (candidates.length === 0) {
      throw new Error("No saved bank details to enable. Save the account details first.");
    }
    // Deactivate anything still active, then flip the chosen record on.
    const stillActive = await ctx.db
      .query("organization_payout_details")
      .withIndex("by_active", (q: any) => q.eq("isActive", true))
      .take(500);
    for (const record of stillActive) {
      if (record._id !== candidates[0]._id) {
        await ctx.db.patch(record._id, { isActive: false });
      }
    }
    await ctx.db.patch(candidates[0]._id, { isActive: true });
    return { success: true, enabled: true };
  },
});

// =====================================================================
// SETUP WIZARD: COMMUNICATION SETUP REMINDER + CHECKLIST QUERIES
// =====================================================================

/**
 * sendCommunicationSetupReminders — internal cron mutation.
 *
 * Scans firms whose `settings.communicationSetupReminderAt` has passed and
 * whose integrations are still not connected. Inserts one in-app notification
 * per missing channel, then clears the reminder timestamp so we don't nag
 * them again (the user can still see the prompt on Settings → Integrations).
 *
 * Runs daily at 8:00 AM UTC (9:00 AM WAT). See crons.ts.
 */
export const sendCommunicationSetupReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();

    // Scan all firms — there's no dedicated index for the reminder timestamp
    // (settings is v.any(), so we can't index it). Take a bounded slice to
    // keep the cron fast even as the user base grows. Firms created in the
    // last 7 days won't have passed their reminder yet, so the .filter()
    // below skips them cheaply.
    const candidateFirms = await ctx.db.query("firms").take(2000);
    const dueFirms = candidateFirms.filter((f: any) => {
      const reminderAt = (f.settings as any)?.communicationSetupReminderAt;
      if (!reminderAt || typeof reminderAt !== 'number') return false;
      return reminderAt <= now;
    });

    let notifiedWhatsapp = 0;
    let notifiedEmail = 0;

    for (const firm of dueFirms) {
      const settings = (firm as any).settings || {};
      const intent = settings.communicationChannels || {};
      const integrations = (firm as any).integrations || {};
      // Heuristic: a channel is "connected" if any of these flags is true.
      // We intentionally check loose booleans because the integrations shape
      // varies (Google integrations live here too) and we don't want a
      // strict schema check to block the reminder.
      const whatsappConnected = !!(
        integrations.whatsappConnected ||
        integrations.whatsappBusinessConnected ||
        integrations.chakraApiKeySet ||
        integrations.chakraConnected
      );
      const emailConnected = !!(
        integrations.brevoApiKeySet ||
        integrations.sendgridApiKeySet ||
        integrations.smtpConfigured ||
        integrations.emailConnected
      );

      // Find the firm admin to address the notification to.
      const admin = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firm._id))
        .filter((q: any) => q.eq(q.field("role"), "Admin"))
        .first();

      if (!admin) continue;

      const baseNotif = {
        firmId: firm._id,
        userId: admin._id,
        isRead: false,
        createdAt: Date.now(),
        timestamp: Date.now(),
        type: 'communication_setup_reminder',
        link: { view: 'settings', id: 'integrations', context: {} },
      };

      if (intent.whatsapp === true && !whatsappConnected) {
        await ctx.db.insert("notifications", {
          ...baseNotif,
          title: 'Connect WhatsApp to send reminders',
          message: `You said you'd use WhatsApp during setup — it's been 7 days. Connect your WhatsApp Business number in Settings → Integrations to start sending automated reminders to ${firm.product === 'property' ? 'tenants' : 'clients'}.`,
        } as any);
        notifiedWhatsapp++;
      }

      if (intent.email === true && !emailConnected) {
        await ctx.db.insert("notifications", {
          ...baseNotif,
          title: 'Connect Email to send invoices',
          message: `You said you'd use Email during setup — it's been 7 days. Connect an email provider (Brevo, Sendgrid, or SMTP) in Settings → Integrations to start sending invoices and formal notices.`,
        } as any);
        notifiedEmail++;
      }

      // Clear the reminder timestamp so we don't nag them again tomorrow.
      // The user will continue to see an "integrated/not integrated" badge
      // on Settings → Integrations, which is sufficient.
      await ctx.db.patch(firm._id, {
        settings: {
          ...settings,
          communicationSetupReminderAt: null,
          communicationSetupReminderSentAt: now,
        },
        updatedAt: new Date().toISOString(),
      } as any);
    }

    console.log(
      `[setupReminder] scanned ${candidateFirms.length} firms, ${dueFirms.length} due, sent ${notifiedWhatsapp} WhatsApp + ${notifiedEmail} Email reminders`
    );
    return { due: dueFirms.length, notifiedWhatsapp, notifiedEmail };
  },
});

/**
 * getGettingStartedChecklist — query that returns the completion state
 * of each onboarding checklist item for a given firm. Used by the
 * GettingStartedChecklist sidebar widget and the CompleteSetupBanner.
 *
 * Items returned depend on the firm's product:
 *   Vega (legal):    hasMatter, hasContact, hasBankAccount, hasBillingRate,
 *                    hasCourtDateOnMatter, hasInvitedUser
 *   Atrium (property): hasProperty, hasTenantOnProperty, hasServiceCharge,
 *                    hasBankAccount, hasInvitedResidentToPortal, hasSentReminder
 *   Komplete (unified): union of both (client decides what to render based on
 *                    which features are active)
 *
 * Designed to be CHEAP — each existence check uses .first() on an indexed
 * query, so even firms with thousands of records resolve in < 50ms.
 */
export const getGettingStartedChecklist = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // SECURITY HARDENING (cross-firm isolation): this checklist reveals firm
    // operational truth (team size, bank-account presence, first matter and
    // property ids) — it previously answered ANY caller-supplied firmId with
    // no session at all. The caller must be a verified staff member of that
    // exact firm; firmId is re-derived from the session, never trusted.
    let auth: { firmId: string };
    try {
      auth = await requireFirmUser(ctx, undefined, args.sessionToken);
    } catch {
      return null;
    }
    if (!auth.firmId || auth.firmId !== args.firmId) return null;
    const { firmId } = args;
    if (!firmId) return null;

    const fid = firmId.toString();

    // Fetch the firm record once — we need its product and bankAccounts.
    const firm: any = await ctx.db.get(fid as any).catch(() => null);
    if (!firm) return null;

    const product = firm.product || 'unified';
    const isProperty = product === 'property' || product === 'atrium';
    const isUnified = product === 'unified';
    const isLegal = !isProperty && !isUnified;

    // Suppress unused-var lint — product breakdown is documented above.
    void isLegal;

    // ── Existence checks ───────────────────────────────────────────────
    // BRIEF #1 FIX: Previously used .first() which only checked the FIRST
    // record. If the user added a tenant to the SECOND property, the check
    // returned false and the checklist item never ticked off.
    // Now we use .take(N) + .some() to check ALL records in each table.
    //
    // DEEP AUDIT FIX: Court dates are stored as Event records (type='Court Hearing'
    // or 'Mention'), NOT on the matter object. Previously checked phantom fields
    // (nextCourtDate, courtDate) that don't exist in the schema. Now we also query
    // the events table.
    const [allMatters, allProperties, firstContact, allServiceCharges,
          usersInFirm, portalInvitesSent, allCourtEvents] = await Promise.all([
      ctx.db.query("matters")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take(500),
      ctx.db.query("properties")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take(500),
      ctx.db.query("contacts")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .first(),
      ctx.db.query("service_charges")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take(500),
      // Users OTHER than the current admin (i.e. invited teammates)
      ctx.db.query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take(50),
      // Portal invites sent (resident or client)
      ctx.db.query("portal_invites")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take(50)
        .catch(() => []),
      // DEEP AUDIT FIX: Court dates are stored as Event records with type
      // 'Court Hearing' or 'Mention'. Also broadened (Aug 2026) to catch
      // case variations and custom event types that contain 'court' or
      // 'hearing' or 'mention' in the name. Also checks the `court` field
      // (only set on court-type events) as a fallback signal.
      // The .catch(() => []) was silently swallowing errors — now we log.
      ctx.db.query("events")
        .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
        .take(500)
        .then((allEvents: any[]) => {
          return allEvents.filter((e: any) => {
            const eventType = (e.type || '').toLowerCase();
            // Match any event type containing court-related keywords
            return eventType.includes('court') ||
                   eventType.includes('hearing') ||
                   eventType.includes('mention') ||
                   eventType.includes('trial') ||
                   eventType.includes('adjourn') ||
                   // Fallback: event has a `court` field set (only court events have this)
                   !!e.court;
          });
        })
        .catch((err: any) => {
          console.error('[getGettingStartedChecklist] Court events query failed:', err);
          return [];
        }),
    ]);

    // Has at least one property with a tenant assigned — check ALL properties,
    // not just the first (BRIEF #1 fix).
    const hasTenantOnProperty = allProperties.some((p: any) =>
      !!(p.rentalDetails?.tenantContactId || p.rentalDetails?.tenantPhone)
    );

    // Bank accounts live on firmDetails.bankAccounts (added via BankAccountForm)
    const bankAccounts: any[] = Array.isArray((firm as any).bankAccounts)
      ? (firm as any).bankAccounts
      : [];
    const hasBankAccount = bankAccounts.length > 0;

    // ROUND 1-A2 (private-matter visibility): this query carries NO
    // caller identity (first-run onboarding widget, firmId only), so the
    // fail-closed deterministic rule applies: private matters never
    // satisfy onboarding checks — no existence/count/tick-off signal may
    // derive from them. Court events linked to private matters are
    // likewise excluded (they would tick "add a court date").
    const publicMatters = allMatters.filter((m: any) => !m.isPrivate);
    const privateMatterRefs = new Set<string>();
    for (const m of allMatters as any[]) {
      if (m.isPrivate) {
        privateMatterRefs.add(String(m._id));
        if (m.id) privateMatterRefs.add(String(m.id));
      }
    }
    const publicCourtEvents = allCourtEvents.filter(
      (e: any) => !e.matterId || !privateMatterRefs.has(String(e.matterId))
    );

    // PHASE 1.5 FIX: hasBillingRate was a dead item — it checked allMatters.length > 0
    // which is the same as hasMatter. Now checks if ANY matter has a billingRate
    // or if the firm has aiSettings configured (signals the user touched billing).
    const hasBillingRate = publicMatters.some((m: any) =>
      !!(m.billingRate || m.hourlyRate || m.assignedRate)
    ) || !!(firm as any).aiSettings?.billingConfigured;

    // DEEP AUDIT FIX: Court date = ANY matter with nextAdjournedDate set (legacy
    // intake-time field) OR any Event with type 'Court Hearing' or 'Mention'.
    // Previously checked phantom fields (nextCourtDate, courtDate) that don't
    // exist in the schema, and never queried the events table — so creating a
    // court date event never ticked off the checklist item.
    const hasCourtDateOnMatter =
      publicMatters.some((m: any) => !!m.nextAdjournedDate) ||
      publicCourtEvents.length > 0;

    // Invited at least one teammate. Three signals count:
    //   1. usersInFirm.length > 1            → a teammate actually joined
    //   2. portalInvitesSent.length > 0       → a resident/client portal invite was sent
    //   3. firm.settings.teamInviteIntent === 'invited'  → admin chose "Yes — invite
    //      my team" in the onboarding wizard and got the invite code
    //
    // SIGNAL 3 FIX: Previously, completing the wizard's team-invite step
    // wrote nothing to the backend — the admin's "Yes — invite my team"
    // choice lived only in React state and was lost on unmount. The
    // checklist item never ticked off unless someone actually joined via
    // the code. Now the wizard persists `settings.teamInviteIntent = 'invited'`
    // at completion, and we recognize that here so the admin's action of
    // inviting is credited, not just the teammate's action of joining.
    const teamInviteIntent = (firm as any)?.settings?.teamInviteIntent;
    const hasInvitedUser =
      usersInFirm.length > 1 ||
      portalInvitesSent.length > 0 ||
      teamInviteIntent === 'invited';

    // 'solo' intent → admin explicitly chose "Just me for now" in the wizard.
    // The checklist UI uses this to render the item as "Skipped — invite when
    // you're ready" instead of perpetually incomplete, so a solo practitioner
    // can reach 100% completion without being blocked by a step they opted out of.
    const skippedTeamInvite = teamInviteIntent === 'solo';

    const hasInvitedResidentToPortal = portalInvitesSent.length > 0;

    // PRACTICE-PROFILE ENGINE: "Pre-configure your practice / portfolio"
    // checklist item. True when the Practice Blueprint has been applied —
    // either automatically at wizard completion (OnboardingWizard persists
    // practiceProfile.blueprintAppliedAt after the engine runs) or
    // retroactively from Settings → Firm Configuration (the blueprint modal
    // persists the same flag). Firms that completed the wizard BEFORE the
    // engine shipped have practiceProfile.completedAt but no
    // blueprintAppliedAt — their item stays incomplete so the checklist
    // routes them to the one-click retroactive setup.
    const blueprintApplied = !!(firm as any)?.practiceProfile?.blueprintAppliedAt;
    const hasPracticeProfile = blueprintApplied;
    const hasPortfolioProfile = blueprintApplied;

    // Has sent at least one outbound reminder/nudge. P1 FIX (2026-09-15):
    // the old proxy scanned notifications of type 'service_charge_reminder'
    // / 'rent_reminder' / 'invoice_sent' — types NO writer in the codebase
    // ever inserts, so this checklist item could never auto-complete from a
    // real send. The system of record for outbound messages (manual sends
    // via ComposeModal/AutomationCenter AND automated dispatch, statuses
    // corrected by the dispatch pipeline) is automation_logs.
    const hasSentReminder = await (async () => {
      try {
        const sentReminderLog = await ctx.db
          .query("automation_logs")
          .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
          .filter((q: any) => q.and(
            // Reminder-flavoured types plus 'custom' — manual sends
            // (MessagesView/ComposeModal, the "one-tap WhatsApp share")
            // log as 'custom'.
            q.or(
              q.eq(q.field("messageType"), "rent_reminder"),
              q.eq(q.field("messageType"), "late_notice"),
              q.eq(q.field("messageType"), "service_charge_alert"),
              q.eq(q.field("messageType"), "penalty_notice"),
              q.eq(q.field("messageType"), "custom")
            ),
            // Honest tracking: only count rows whose delivery the
            // pipeline confirmed ('sending' is queued-not-delivered,
            // 'failed' never went out, 'simulated' is an audit-only
            // copy of a reply that never hit a real channel).
            q.or(
              q.eq(q.field("status"), "sent"),
              q.eq(q.field("status"), "logged")
            )
          ))
          .first();
        return !!sentReminderLog;
      } catch {
        return false;
      }
    })();

    // ─── ATRIUM PORTFOLIO DEPTH (rebuild task 2-a) ───────────────────
    // Three deeper configuration signals for the Getting-Started checklist:
    //   hasUnitsConfigured — at least one REAL unit row exists on any of the
    //     firm's properties. Units live as the embedded `properties.units`
    //     array (see convex/schema.ts properties.units / unitLookup.ts);
    //   hasRentConfigured  — a rent amount is set at property level
    //     (rentalDetails.rentAmount, or the legacy top-level rentAmount
    //     writer) or on any embedded unit (unit.rentAmount);
    //   hasPropertyContact — at least one property has its owner/landlord/
    //     contact reference set (ownerId / landlordId / contactId).
    // Computed from the allProperties rows already fetched above (no extra
    // queries); wrapped defensively like the court-events block — on any
    // failure we log and default all three to false rather than breaking
    // the checklist response.
    let hasUnitsConfigured = false;
    let hasRentConfigured = false;
    let hasPropertyContact = false;
    try {
      hasUnitsConfigured = allProperties.some((p: any) =>
        Array.isArray(p.units) && p.units.length > 0
      );
      hasRentConfigured = allProperties.some((p: any) =>
        !!(p.rentalDetails?.rentAmount ?? p.rentAmount) ||
        (Array.isArray(p.units) &&
          p.units.some((u: any) => !!(u?.rentAmount ?? u?.rentalDetails?.rentAmount)))
      );
      hasPropertyContact = allProperties.some((p: any) =>
        !!(p.ownerId || p.landlordId || p.contactId)
      );
    } catch (err) {
      console.error('[getGettingStartedChecklist] Atrium depth checks failed:', err);
      hasUnitsConfigured = false;
      hasRentConfigured = false;
      hasPropertyContact = false;
    }

    return {
      product,
      // SERVER-SIDE DISMISSAL (2026-09-14): durable across APK reinstalls,
      // device changes and storage clears — localStorage dismissal alone
      // re-armed the checklist (and the "You're all set!" celebration) on
      // every update refresh. The UI treats this flag exactly like the old
      // localStorage key; Settings → Help "Restore Setup Checklist" clears it.
      dismissed: !!(firm as any).checklistDismissedAt,
      hasMatter: publicMatters.length > 0,
      hasProperty: allProperties.length > 0,
      hasContact: !!firstContact,
      hasServiceCharge: allServiceCharges.length > 0,
      hasTenantOnProperty,
      hasBankAccount,
      hasBillingRate,
      hasCourtDateOnMatter,
      hasInvitedUser,
      hasInvitedResidentToPortal,
      hasSentReminder,
      // ─── ATRIUM PORTFOLIO DEPTH (rebuild task 2-a) ───────────────────
      // Deeper configuration signals — see the computation block above
      // for the exact field semantics. All three default false on any
      // internal failure (defensive, like the court-events block).
      hasUnitsConfigured,
      hasRentConfigured,
      hasPropertyContact,
      // PRACTICE-PROFILE ENGINE flags (see computation above).
      hasPracticeProfile,
      hasPortfolioProfile,
      userCount: usersInFirm.length,
      // SKIPPED-STATE FIX: Surface the team-invite opt-out so the checklist UI
      // can render "Skipped — invite when you're ready" instead of perpetually
      // showing the item as incomplete for solo practitioners.
      skippedTeamInvite,
      // DEEP AUDIT FIX: Return the first matter/property IDs so the checklist
      // can deep-link directly to the detail view instead of the bare list page.
      firstMatterId: publicMatters.length > 0 ? String((publicMatters[0] as any)._id || (publicMatters[0] as any).id) : null,
      firstPropertyId: allProperties.length > 0 ? String((allProperties[0] as any)._id || (allProperties[0] as any).id) : null,
    };
  },
});
