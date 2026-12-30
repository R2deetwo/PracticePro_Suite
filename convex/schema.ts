
import { defineSchema, defineTable } from "convex/server";
import { litigationPartyValidator } from "./litigationPartyContract";
import { v } from "convex/values";
import {
  legalScrapeQueue,
  legalRawArtifacts,
  legalJudgments,
  legalInstruments,
  legalChunks,
  legalQueryCache,
  systemAuditLogs,
  legalSeedSources,
  legalEngineState,
} from "./legal/schema";

/**
 * Procedural OS / Atrium Property OS - Core Schema
 * Phase 1: Data Integrity (Strict Validation Rollout)
 */

const nullableString = v.optional(v.union(v.string(), v.null()));
const nullableNumber = v.optional(v.union(v.number(), v.null()));
const nullableBoolean = v.optional(v.union(v.boolean(), v.null()));

export default defineSchema({
  // 1. Firms (Organizations)
  firms: defineTable({
    name: nullableString,
    address: nullableString,
    logoUrl: nullableString,
    letterheadUrl: nullableString,
    digitalStampUrl: nullableString,
    headerTextColor: nullableString,
    inviteCode: nullableString,
    areWorkflowsEnabled: nullableBoolean,
    aloaFirmPersonality: nullableString,
    bankAccounts: v.optional(v.array(v.any())),
    aiSettings: v.optional(v.any()),
    integrations: v.optional(v.any()),
    monthlyRevenueTarget: nullableNumber,
    subscriptionPlan: nullableString,
    subscriptionAddons: v.optional(v.any()),
    practiceJurisdictions: v.optional(v.any()),
    customHolidays: v.optional(v.array(v.string())),
    taxSettings: v.optional(v.any()),
    created_by: nullableString,
    createdBy: nullableString,
    settings: v.optional(v.any()),
    localFolderPath: nullableString,
    firmSpecialties: v.optional(v.array(v.string())),
    // ─── PRACTICE PROFILE (Getting-Started wizard Step 3) ───────────────
    // Jurisdictional + practice-type configuration. Without these schema
    // fields, updateItem('firms', { defaultStateOfPractice }) fails Convex
    // schema validation — meaning the Firm Details form's "Default State of
    // Practice" dropdown could never persist. All optional = backward compat.
    defaultStateOfPractice: v.optional(v.string()),
    statesOfPractice: v.optional(v.array(v.string())),
    practiceProfile: v.optional(v.any()),
    legalFormLibrary: v.optional(v.array(v.any())),
    product: nullableString,
    automationSettings: v.optional(v.any()),
    maxUnits: nullableNumber,
    maxActiveTenants: nullableNumber,
    whatsappMessagesSent: nullableNumber,
    whatsappLimit: nullableNumber,
    setupFeePaid: nullableBoolean,
    trustAccountingEnabled: v.optional(v.boolean()),  // Toggle: enable trust accounting for this firm
    // Owner brief 2026-11-25 — firm-wide Compliance & Professional Standards
    // Tracking. OFF by default (absent = off). When ON, members self-fill
    // their Professional Standards record (practicing fee, NBA status, CPD
    // hours, Stamp & Seal slot), visible to the team for verification.
    complianceTrackingEnabled: v.optional(v.boolean()),
    // ─── VMS (SENTRYPASS) ENTITLEMENT GATING (2026-11-27) ──────────────
    // Restructure: VMS access is a paid + founder-approved add-on, NOT a
    // plan-name check scattered across UI components. The capability lives
    // on the workspace (firm) record and every VMS Convex query/mutation
    // enforces it (assertVmsEntitlement in visitorManagement.ts).
    //   • Vega (product 'legal'/'vega') workspaces: never applicable.
    //   • Komplete ('unified'/'komplete'): excluded by default; founder
    //     approval on a case-by-case basis (request flow).
    //   • Atrium ('property'/'atrium'): founder approval + the separately
    //     billed add-on (firm.subscriptionAddons.vms).
    // NOTE: this is the CAPABILITY (founder approval) — distinct from
    // portal_settings.vmsEnabled, which stays the firm admin's own
    // operational on/off switch for visitor codes.
    vmsEnabled: v.optional(v.boolean()),        // true only after founder approval
    vmsRequestStatus: v.optional(v.string()),   // 'none' | 'pending' | 'approved' | 'declined'
    vmsRequest: v.optional(v.any()),           // { estateName, unitCount, useCase, requestedBy, requestedAt, decidedBy, decidedAt }
    // ─── TRIAL SYSTEM (CRO Audit Track B) ───────────────────────────────
    // When trialStartsAt is set, the firm is on a 30-day trial of `trialPlan`.
    // On expiry (cron), trialPlan is cleared and subscriptionPlan reverts to 'Core'.
    trialStartsAt: nullableNumber,       // epoch ms when trial began
    trialEndsAt: nullableNumber,         // epoch ms when trial expires
    trialPlan: nullableString,           // the plan being trialed (e.g. 'Pro', 'Growth')
    // C-B (owner go 2026-12-18): the trial-expiry moment, written by the
    // expireTrials cron and read by the 7-day grace banner + gate messages.
    // Was previously written through `as any` without existing in the schema.
    trialExpiredAt: nullableNumber,      // epoch ms when the trial actually expired
    // C-B Stage 1 overage counter: units beyond the plan's included ladder,
    // TRACKED but unbilled (doc 05 §4 — billing waits for [D14] Paystack).
    // Recomputed (never incremented) by convex/capacity.ts on unit creation.
    overageUnits: nullableNumber,
    // ─── BILLING METADATA (CRO Audit P3 — previously read by founder dashboard but missing) ──
    billingInterval: nullableString,     // 'monthly' | 'annual'
    nextBillingDate: nullableString,     // ISO date string
    adminStatus: nullableString,         // 'active' | 'suspended' | 'trial' | 'pending' | 'past_due'
    adminNotes: nullableString,
    lastActive: nullableString,          // ISO date string of last user activity
    // ─── R12: SUBSCRIPTION DUNNING + GRACE + SOFT DOWNGRADE ──────────────
    // Lifecycle driven by convex/dunning.ts (computeDunningAction) via the
    // daily runSubscriptionDunning cron. Progress markers on the firm:
    //   pre7 → pre1 → past_due → grace7 → final → downgraded
    // 'downgraded' is terminal: the firm rests on Core (data NEVER deleted)
    // until a confirmed payment re-activates it (activateFirmSubscription
    // resets all four fields).
    dunningStage: nullableString,        // current dunning lifecycle stage
    pastDueAt: nullableNumber,           // epoch ms — when the renewal date passed
    downgradedAt: nullableNumber,        // epoch ms — when the soft downgrade fired
    downgradedFromPlan: nullableString,  // the paid plan the firm lost (for restore UX)
    ingestionAccess: v.optional(v.boolean()),
    // ─── GETTING-STARTED CHECKLIST DISMISSAL (server-side, 2026-09-14) ──
    // localStorage dismissal keyed by firmId was wiped by every APK
    // reinstall / device change / storage clear — resurrecting the
    // checklist and re-firing the "You're all set!" celebration on firms
    // that completed onboarding long ago. The firm record is the durable
    // source of truth: set when the checklist is dismissed (manually or
    // via the completion celebration), cleared by the Settings → Help
    // "Restore Setup Checklist" affordance.
    checklistDismissedAt: v.optional(v.number()),
    // ─── ATRIUM FINANCIALS PROGRAMME (2026-12-26) — financial configuration ──
    // Organisation-level reporting/controls configuration (Phase Nine of the
    // Atrium Financials master spec). All optional; absence = sensible
    // defaults (January financial-year start; approvals optional).
    //   financialYearStartMonth: 1–12, the month the reporting year opens.
    //   financialApprovalSettings: { requireApprovalAboveKobo?: number,
    //     approverRoles?: string[], creditNotesRequired?: boolean,
    //     periodReopenRequired?: boolean, journalReversalRequired?: boolean }
    //   accountingBasis: 'accrual' | 'cash' (documentation of the policy the
    //     firm reports under — the GL itself is always double-entry accrual
    //     capable; cash-basis reporting filters are presentation-level).
    //   reportingFramework: 'ifrs' | 'ifrs_sme' | 'other' — a CONFIGURATION
    //     LABEL for report preparation only. The software never claims the
    //     firm is compliant with a framework; that determination belongs to
    //     the firm's accountant (master spec §2, non-negotiable principle 12).
    financialYearStartMonth: v.optional(v.number()),
    financialApprovalSettings: v.optional(v.any()),
    accountingBasis: v.optional(v.string()),
    reportingFramework: v.optional(v.string()),
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_invite", ["inviteCode"])
    .index("by_trial_ends", ["trialEndsAt"])      // for trial-expiry cron scans
    // R12: dunning cron scans (pre-expiry reminders + past-due grace ladder)
    .index("by_next_billing", ["nextBillingDate"]),

  // 2. Users (Profiles)
  users: defineTable({
    firmId: nullableString,
    name: nullableString,
    email: nullableString,
    role: nullableString,
    avatarUrl: nullableString,
    barNumber: nullableString,
    showProTips: nullableBoolean,
    professionalStandards: v.optional(v.any()),
    notificationSettings: v.optional(v.any()),
    // ─── ROUND 53 (owner spec 2026-12-06): reminder delivery channels ──
    // The assigned lawyer's WhatsApp destination + per-channel preferences.
    // whatsappNumber/phone are stored in "+234…" E.164 display form
    // (normalised server-side in updateItem via reminderChannels.ts —
    // normaliseNgPhone repairs 080…/234…/double-prefix shapes and rejects
    // unusable values outright). notificationPreferences is the three-key
    // boolean bag { inApp, email, whatsapp } — ALL DEFAULT TRUE when a key
    // or the whole object is absent (opt-out model: an unset preference
    // must never silently disable a court-date reminder). The scheduled-
    // message dispatcher consults whatsapp at DELIVERY time, so a late
    // opt-out is honoured even for already-queued rows.
    whatsappNumber: nullableString,
    phone: nullableString,
    notificationPreferences: v.optional(v.object({
      inApp: v.optional(v.boolean()),
      email: v.optional(v.boolean()),
      whatsapp: v.optional(v.boolean()),
    })),
    // ── ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline chunk): the
    // opt-in / session state on the STAFF record. whatsappOptIn is absent
    // = legacy default-TRUE parity (notificationPreferences governs); an
    // explicit false is written by the inbound STOP keyword or the profile
    // UI, and re-opting in (START keyword / one-click button) stamps
    // whatsappOptInAt. lastInboundWhatsAppAt advances on EVERY inbound
    // message — it is the 24h free-form session window's clock.
    whatsappOptIn: v.optional(v.boolean()),
    whatsappOptInAt: nullableString,
    lastInboundWhatsAppAt: nullableString,
    defaultViewModes: v.optional(v.any()),
    // ATRIUM SHORTLET (ADR-0008 D6): per-user Shortlet operating role
    // ('property_manager' | 'reservation_manager' | 'finance' | 'housekeeping'
    // | 'maintenance'). Absent = staff default (property_manager capabilities).
    shortletRole: v.optional(v.string()),
    // OPERATIONAL LENS (2026-12-15, PM/FM cadence brief; extended 2026-12-17
    // by the estate-ops audit §7.4): the signed-in user's default role lens
    // in the Operations workspace — 'pm' | 'fm' | 'cso' | 'estate_admin' |
    // absent (admins / merged leads / anyone else see All). Self-service
    // only, via estateOperations.setOperationalRole; the workspace maps
    // 'estate_admin' onto the All lens and 'cso' onto the Security lens.
    operationalRole: v.optional(v.string()),
    accessibleMatterIds: v.optional(v.array(v.string())),
    namePronunciation: nullableString,
    lastViewedPortalAt: nullableString,
    enableLiveFlashes: nullableBoolean,
    defaultMatterType: nullableString,
    onboardingCompleted: nullableBoolean,
    isMfaEnabled: nullableBoolean,
    product: nullableString,
    tokenIdentifier: nullableString,
    joinedFirmIds: v.optional(v.array(v.string())),
    isVerified: nullableBoolean,
    verificationCode: nullableString,
    // Security hardening (security programme — OTP brute-force class):
    // when the current signup-verification code was issued (epoch ms).
    // Same contract as mfaCodeIssuedAt below: absent on legacy records →
    // treated as EXPIRED, forcing a fresh code. Enforces the 10-minute
    // TTL on both the verifyCode path and the resetPassword OTP leg.
    verificationCodeIssuedAt: nullableNumber,
    // Consecutive wrong signup-code submissions; at the cap the stored
    // code is deactivated (user requests a fresh one) — same 5-attempt
    // contract as recoveryFailedAttempts.
    verificationFailedAttempts: nullableNumber,
    welcomeEmailSent: nullableBoolean,
    password: nullableString,
    lockedUntil: nullableNumber,
    failedLoginAttempts: nullableNumber,
    mfaCode: nullableString,
    // Task 20: when the current mfaCode was issued (epoch ms). Absent on
    // legacy records → treated as expired, forcing a fresh code on the
    // next login attempt. Enforces the 10-minute TTL the email promises.
    mfaCodeIssuedAt: nullableNumber,
    recoveryCode: nullableString,
    // R1.3 (2026-12-23): SHA-256 of the current recovery code. New mints
    // store ONLY this hash and clear the legacy plaintext column above;
    // verification accepts either shape so pending codes survive the
    // deploy window. Plaintext codes never rest in the database again.
    recoveryCodeHash: nullableString,
    // 2026-09-14: when the current recoveryCode was issued (epoch ms).
    // Absent on legacy records → still accepted (one-shot until used).
    // New mints stamp this; resetPassword enforces a 60-minute TTL.
    recoveryCodeIssuedAt: nullableNumber,
    // 2026-09-14: consecutive failed recovery-code attempts. After
    // MAX_RECOVERY_ATTEMPTS the stored code is wiped (forces a fresh
    // email; also kills brute-force guessing of the 6-digit suffix).
    recoveryFailedAttempts: nullableNumber,
    // 2026-09-14 (reset-link round): ONE-CLICK password reset links. The
    // emailed link carries a 48-hex-char random token; ONLY its SHA-256
    // is stored here (a DB leak must not yield usable links). The token
    // identifies the user via the by_reset_token index, is single-use
    // (hash cleared on success) and expires 60 minutes after mint —
    // mirroring the recovery-code TTL contract the emails already state.
    resetTokenHash: nullableString,
    resetTokenIssuedAt: nullableNumber,
    emailVerified: nullableBoolean,
    externalCounselId: nullableString,
    // ─── AI API Key (stored server-side so it syncs across devices) ───
    // When a user sets their Gemini API key in Settings, it's saved both
    // to localStorage (for fast access) AND to this field (for durability
    // across devices/reinstalls). On login, the app syncs this to localStorage.
    geminiApiKey: nullableString,
    // Portal access token — unique, random-looking identifier used in portal URLs
    // (e.g. /portal/tenant/2e71135d-003e-42dd-83ff-9f7988e7c6ac)
    // NOT used for authentication — just for routing/identification/bookmarkability.
    portalAccessToken: nullableString,
    // ─── Push Notification Registration ───────────────────────────────
    // When true, the user has the mobile app installed AND has granted
    // notification permission. The backend uses this to decide whether
    // to send a push notification (and skip the email) or send an email
    // (and skip the push). Smart delivery: push OR email, not both.
    pushNotificationEnabled: nullableBoolean,
    pushNotificationRegisteredAt: nullableNumber,
    // ─── DEACTIVATION ───────────────────────────────────────────────────
    // When a firm admin removes a team member, the user record is NOT
    // deleted (preserves authorship of matters, tasks, messages, etc.).
    // Instead, deactivatedAt is set. The user can no longer log in or
    // be assigned new work, but their historical contributions remain
    // attributed to them and they appear with a "Deactivated" badge in
    // the team directory (grayed out, sorted to the bottom).
    // Reactivation clears this field.
    deactivatedAt: nullableNumber,
    deactivatedBy: nullableString,    // email of admin who deactivated
    deactivationReason: nullableString,
    id: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_token", ["tokenIdentifier"]).index("by_firm", ["firmId"]).index("by_portal_access_token", ["portalAccessToken"]).index("by_custom_id", ["id"]).index("by_deactivated", ["deactivatedAt"])
    // Phase 5 (Item 4, perf): portals.ts looked up firm admins via
    // withIndex(by_firm) + post-filter(role==='Admin') — a post-filter scans
    // every firm row. This compound index serves the admin lookup directly.
    .index("by_firm_role", ["firmId", "role"])
    // Phase 4 (perf): login (authHelpers) + portal messaging (portals.ts)
    // previously full-scanned users on every call. Optional-string index:
    // docs without email are excluded from the index.
    .index("by_email", ["email"])
    // 2026-09-14 (reset-link round): one-click password reset links resolve
    // the account by the SHA-256 hash of the emailed token — index seek, no
    // table scan. Optional-string index: only users with an ACTIVE pending
    // link are indexed at all.
    .index("by_reset_token", ["resetTokenHash"]),

  // ─── R13: SESSION TOKENS (Phase 3 identity foundation) ──────────────────
  // Bearer sessions issued by verifyLogin. Only the SHA-256 hash of the
  // token is stored (convex/sha256.ts — pure TS so queries/mutations can
  // validate without node:crypto). See convex/sessions.ts.
  sessions: defineTable({
    // SHA-256 hex of the opaque 256-bit token. Unique per session.
    tokenHash: v.string(),
    userId: v.id("users"),
    userEmail: v.string(),
    device: v.optional(v.string()),
    createdAt: v.number(),
    lastSeenAt: v.number(),
    expiresAt: v.number(),
    // Set on logout / revocation; null while active.
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_user", ["userId"])
    .index("by_expiresAt", ["expiresAt"]),

  // 3. Operational Data
  matters: defineTable({
    firmId: nullableString,
    referenceNumber: nullableString,
    suitNumber: nullableString,
    title: nullableString,
    type: nullableString,
    subCategory: nullableString,
    clientId: nullableString,
    court: nullableString,
    judicialDivision: nullableString,
    stage: nullableString,
    stageLastUpdated: nullableString,
    opposingCounsel: nullableString,
    hourlyRate: nullableNumber,
    fixedFeeAmount: nullableNumber,
    billingModel: nullableString,
    billingPercentage: nullableNumber,
    billingBase: nullableString,
    // ─── Recurring Retainer Auto-Billing Config ───────────────────────
    // billingFrequency: Weekly | Monthly | Quarterly | Bi-Annually | Annually
    // nextBillingDate: ISO string of the next scheduled invoice staging date
    // retainerAutoBillingEnabled: when false, the matter is excluded from cron scans
    billingFrequency: nullableString,
    nextBillingDate: nullableString,
    retainerAutoBillingEnabled: nullableBoolean,
    withholdingTaxApplicable: nullableBoolean,
    status: nullableString,
    assignedUsers: v.optional(v.array(v.string())),
    billingAccess: v.optional(v.array(v.string())),
    trustBalance: nullableNumber,
    associatedContactIds: v.optional(v.array(v.string())),
    attorneyNotes: v.optional(v.array(v.any())),
    jurisdictionalAnalysis: v.optional(v.any()),
    presidingJudge: nullableString,
    courtRoom: nullableString,
    nextAdjournedDate: nullableString,
    originatingProcess: nullableString,
    // ROUND 54 (owner spec 2026-12-07, matter-modal chunk): the NOMINAL
    // COMPLAINANT — criminal matters only, internal metadata (who reported
    // the offence when the prosecution is nominal). NEVER a party, never in
    // the suit title; the matter form is the only writer.
    nominalComplainant: nullableString,
    // ROUND 57 (owner spec 2026-12-09, appeals chunk): multi-tier Nigerian
    // appeal chains — appealNumber/whoAppealed/appealType live on the
    // APPELLATE matter (its own Appeal No alongside the appellate court,
    // division and status); parentMatterId links it to its originating/
    // parent matter (High Court -> Court of Appeal -> Supreme Court); onAppeal
    // is the ORIGINATING matter's "gone on appeal" marker (display state is
    // derived from the linked chain so it never drifts).
    appealNumber: nullableString,
    appealType: nullableString,    // 'final' | 'interlocutory'
    whoAppealed: nullableString,   // 'client' | 'opposing' | 'cross'
    parentMatterId: nullableString,
    onAppeal: nullableBoolean,
    cacAvailabilityCode: nullableString,
    rcNumber: nullableString,
    shareCapital: nullableNumber,
    annualReturnsDueDate: nullableString,
    propertyValue: nullableNumber,
    titleRegistrationDetails: nullableString,
    transactionStage: nullableString,
    billingCurrency: nullableString,
    leadSource: nullableString,
    hasExternalAccess: nullableBoolean,
    isPrivate: v.optional(v.boolean()),
    processTracking: v.optional(v.any()),
    reviewReminder: v.optional(v.any()),
    clientRemindersEnabled: nullableBoolean,
    // ROUND 2 — D6: THE NARROW. The field was v.optional(v.array(v.any()))
    // (the widen was implicit — v.any is maximally wide); the MIGRATE step
    // (litigationParties.backfillMatterParties) rewrites every stored row
    // into the typed shape, and this validator now REFUSES untyped parties:
    // the LitigationParty contract (src/types.ts:432) is the only shape the
    // schema believes. The optional flags keep the criminal-representative
    // strip (Round 54) valid; contactId/capacity are null-or-string (the
    // normalized writer shape).
    parties: v.optional(v.array(litigationPartyValidator)),
    specialtyData: v.optional(v.any()),
    // ─── V3 MATTER LIFECYCLE INTEGRITY (2026-11-11) ─────────────────────
    // Additive audit fields for the server-enforced lifecycle (V-MATTER-1).
    // `status` remains the single source of truth ('Active' | 'Closed' |
    // 'Archived'); these timestamps/actors record WHEN and WHO for the
    // firmActivity trail. Durable stage history lives in the new
    // matterStageHistory table (V-MATTER-12) — stageLastUpdated above stays
    // as the denormalised "current since" marker for existing consumers.
    closedAt: nullableString,
    archivedAt: nullableString,
    archivedById: nullableString,
    archivedByName: nullableString,
    // PHASE 9 (matter-view audit, demo seeding): stable seed identity for
    // demo-authored matters ("VEGA-LIT-08") — reruns recognise and skip,
    // user edits are never reset. Absent on every customer matter.
    demoSeedKey: nullableString,
    demoSeedVersion: nullableString,
    demoSeededAt: nullableString,
    id: nullableString, // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"])
    .index("by_status", ["firmId", "status"])
    .index("by_client", ["firmId", "clientId"])
    // PHASE 9: demo seed identity seeks (firmId + demoSeedKey) — the
    // provisioner's rerun-safety lookup.
    .index("by_firm_demo_seed", ["firmId", "demoSeedKey"])
    // ROUND 1-A1 (private-matter visibility): scope lookups seek a firm's
    // private matters directly instead of scanning the firm's rows —
    // optional-boolean index, docs without the field are excluded.
    .index("by_firm_private", ["firmId", "isPrivate"])
    // ROUND 57 (appeals chunk): parent-chain lookups — appellate matters
    // linked to their originating/parent matter (multi-tier appeal chains).
    .index("by_parent", ["firmId", "parentMatterId"])
    // Phase 4 (perf): retainer billing cron scans every 30 min — seek only
    // matters with auto-billing explicitly enabled instead of a full table
    // read. Optional-boolean index: docs without the field are excluded.
    .index("by_retainer", ["retainerAutoBillingEnabled"])
    .searchIndex("search_title", { searchField: "title" })
    .searchIndex("search_suit", { searchField: "suitNumber" }),

  contacts: defineTable({
    firmId: nullableString,
    name: nullableString,
    email: nullableString,
    phone: nullableString,
    clientRemindersEnabled: nullableBoolean,
    address: nullableString,
    // ─── GOVERNED NIGERIAN LOCATION DIRECTORY (rebuild 2-a) ───────────
    // Structured location is additive; the free-text address field is
    // NEVER rewritten from it. lgaKind distinguishes constitutional LGAs
    // from FCT Area Councils (the FCT is a territory — its 6 units are
    // Area Councils, never LGAs); locationId points at an approved
    // location_directory row. User suggestions stay pending + unverified
    // until a Founder approves (see convex/locations.ts).
    location: v.optional(v.object({
      country: v.optional(v.string()),
      stateKey: v.optional(v.string()),
      stateName: v.optional(v.string()),
      lgaName: v.optional(v.string()),
      lgaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council"))),
      locality: v.optional(v.string()),
      locationId: v.optional(v.string()),
      custom: v.optional(v.boolean()),
      suggestedName: v.optional(v.string()),
    })),
    contactType: nullableString,
    category: nullableString,
    jobTitle: nullableString,
    companyName: nullableString,
    website: nullableString,
    notes: nullableString,
    properties: v.optional(v.array(v.any())),
    userId: nullableString,
    identificationNumber: nullableString,
    taxId: nullableString,
    nextOfKin: nullableString,
    dateOfBirth: nullableString,
    matterId: nullableString, // Legacy singular field
    matterIds: v.optional(v.array(v.string())),
    id: nullableString, // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
    // SOFT DELETE (Aug 2026): When true, the contact is hidden from active
    // lists but NOT removed from the database. Matters/properties that
    // reference this contact still resolve correctly — they show the client
    // name with an "Archived" badge. Set via softDeleteContact mutation;
    // restored via restoreContact mutation. Prevents "Unknown Client"
    // orphan scenarios that were occurring when contacts were hard-deleted
    // while matters still pointed at their id.
    isArchived: v.optional(v.boolean()),
    archivedAt: nullableString,
    archivedById: nullableString,
    archivedByName: nullableString,
    // ─── V3 CONTACT MERGE TOMBSTONE (2026-11-11) ────────────────────────
    // When a contact is merged (convex/contactIntegrity.mergeContacts), the
    // source row is soft-archived with these fields pointing at the survivor
    // — an auditable, reversible tombstone instead of a silent hard delete.
    mergedIntoId: nullableString,
    mergedAt: nullableString,
    // ── ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline chunk): the
    // WhatsApp opt-in / session state on the CLIENT/RESIDENT record
    // (clients and residents are contacts in this model; residents also
    // resolve through their tenancy's contactId). whatsappNumber is the
    // dedicated WhatsApp number (falls back to phone); whatsappOptIn
    // absent = legacy default-allowed (message_opt_outs still governs),
    // explicit true = the handshake/opt-in button or the inbound START
    // keyword ran (whatsappOptInAt stamps the moment), explicit false = the
    // inbound STOP/UNSUBSCRIBE keyword or an explicit opt-out. 
    // lastInboundWhatsAppAt advances on every inbound message — it is the
    // 24h free-form session window's clock for this recipient.
    whatsappNumber: nullableString,
    whatsappOptIn: v.optional(v.boolean()),
    whatsappOptInAt: nullableString,
    lastInboundWhatsAppAt: nullableString,
    // ── SENTRY EXTERNAL SYNC (standalone plan Phase 1, 2026-12-15) ───────
    // The resident's id in an EXTERNAL PMS/FM system (set via CSV import or
    // the sync webhook) + the estate-side suspension flag. Never used for
    // auth — only for the external-matching fields on gate-event webhooks
    // and the enforceActiveUnitStatus pass-minting gate.
    externalResidentId: nullableString,
    accessStatus: v.optional(v.union(v.literal('active'), v.literal('suspended'))),
    // ─── ESTATE OPERATIONAL ROLE (2026-12-16, owner brief §2) ─────────────
    // A contact can BE an estate's operational role-holder: the PM, FM, CSO
    // or a support role (gatehouse / maintenance lead) for ONE estate.
    // operationalEstateId points at the property row; empty = an ordinary
    // contact with no operational duty. dutyHours is the plain availability
    // note ("Mon–Sat, 8am–6pm · emergencies 24/7"); showInResidentDirectory
    // publishes ONLY this role block (name, role, phones, duty hours) to the
    // Residents' Portal Estate Directory — contact notes, matter links and
    // every other field on the row stay strictly internal.
    operationalRole: v.optional(v.union(
      v.literal('pm'),
      v.literal('fm'),
      v.literal('cso'),
      v.literal('gatehouse'),
      v.literal('maintenance'),
    )),
    operationalEstateId: nullableString,
    dutyHours: nullableString,
    showInResidentDirectory: v.optional(v.boolean()),
    // ─── CONTACT COMPLIANCE & FACILITY ASSIGNMENT (2026-12-16, onboarding/
    // contacts brief §5) ──────────────────────────────────────────────────
    // kycDetails: structured role-aware KYC extras — ONLY the fields relevant
    // to the contact's category are collected (tenant: occupation/emergency
    // contact; landlord: title ref/remittance details; vendor: trade/SLA;
    // government: ministry) — never a blanket DOB/NIN on every record.
    // dutySchedule: the structured availability that drives the live
    // On-Duty/Closed badge ({ days, startMinutes, endMinutes, alwaysOn });
    // dutyHours above remains the human-readable rendering for the portal
    // directory and operations views.
    // facilityPropertyId: the explicit property/facility association ("FM /
    // CSO / Landlord FOR THIS property" vs external/general). A DIRECTORY
    // and operations binding only — it NEVER grants app access; workspace
    // authentication flows exclusively through verified users (users table).
    kycDetails: v.optional(v.any()),
    dutySchedule: v.optional(v.any()),
    facilityPropertyId: nullableString,
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"])
    .searchIndex("search_name", { searchField: "name" })
    // Phase 4 (perf): inbound WhatsApp/SMS tenant matching (sentry.ts)
    // previously full-scanned contacts on EVERY message. Exact-match seek.
    .index("by_phone", ["phone"])
    // Sentry external sync: resident lookup by the PMS's own id.
    .index("by_firm_external_resident", ["firmId", "externalResidentId"])
    // Estate operations + the Residents' Portal directory (2026-12-16):
    // the role-holders of one estate, in one seek.
    .index("by_operational_estate", ["firmId", "operationalEstateId"]),

  tasks: defineTable({
    firmId: nullableString,
    title: nullableString,
    description: nullableString,
    status: nullableString,
    dueDate: nullableString,
    assignedUsers: v.optional(v.array(v.string())),
    // assigneeType: 'team' (internal staff), 'client' (legal client), 'tenant' (property resident)
    assigneeType: nullableString,
    // isSharedWithPortal: true when external stakeholders can see/complete this task in their portal
    isSharedWithPortal: nullableBoolean,
    matterId: nullableString,
    creatorId: nullableString,
    priority: nullableString,
    checklist: v.optional(v.any()),
    isSystem: nullableBoolean,
    // ATRIUM SHORTLET: optional reservation link for turnover/housekeeping tasks.
    shortletReservationId: v.optional(v.string()),
    id: nullableString, // Legacy field — frontend copy of _id (used by_custom_id index)
    // P11: Idempotency key for dedup on double-submit (mobile retries, double-tap)
    idempotencyKey: v.optional(v.string()),
    createdAt: nullableString,
    updatedAt: nullableString,
    // ATRIUM §1.3 — task completion audit: WHO completed it, WHEN, and the
    // optional completion note. Written ONLY by the dedicated task mutations
    // (updateTaskStatus / updateTask) — never by the generic CRUD plane.
    completedAt: nullableString,
    completedByEmail: nullableString,
    completionNote: nullableString,
  }).index("by_firm", ["firmId"]).index("by_matter", ["matterId"])
    .index("by_status", ["firmId", "status"])
    .index("by_dueDate", ["firmId", "dueDate"])
    .index("by_assignee_type", ["firmId", "assigneeType"])
    .index("by_custom_id", ["id"])
    .index("by_idempotency", ["idempotencyKey"])
    // Phase 4 (search): server-side task search for FullScreenSearch
    .searchIndex("search_title", { searchField: "title" }),

  documents: defineTable({
    firmId: nullableString,
    title: nullableString,
    matterId: nullableString,
    propertyId: nullableString,
    categoryId: nullableString,
    tag: nullableString,
    processType: nullableString,
    aldiaReport: v.optional(v.any()),
    aldiaTransmission: v.optional(v.any()),
    dateFiled: nullableString,
    assignedUsers: v.optional(v.array(v.string())),
    file: v.optional(v.any()),
    content: nullableString,
    source: nullableString,
    /** VOICE → DRAFTPRO PIPELINE (owner spec 2026-11-19): the canonical
     *  registry value (src/legal/drafting/documentTypes.ts) a voice-blueprint
     *  draft was assembled as, e.g. "motion_on_notice". Optional/additive —
     *  legacy and free-form documents simply leave it unset. */
    documentType: nullableString,
    uploadedBy: nullableString,
    versions: v.optional(v.array(v.any())),
    comments: v.optional(v.array(v.any())),
    analysisState: nullableString,
    summary: nullableString,
    riskAnalysis: v.optional(v.any()),
    extractedMetadata: v.optional(v.any()),
    dataProtectionAnalysis: v.optional(v.any()),
    rpcReview: v.optional(v.any()),
    analysisCompletedAt: nullableString,
    isSharedWithClient: nullableBoolean,
    clientReviewStatus: nullableString,
    isSignatureRequested: nullableBoolean,
    signatureData: nullableString,
    signedAt: nullableString,
    signerId: nullableString,
    metadata: v.optional(v.any()),
    isCourtProcess: nullableBoolean,
    isOriginatingProcess: nullableBoolean,
    litigationStatus: nullableString,
    /** 2026-11-22 litigation lifecycle (the CPR deadline engine): the
     *  registry filing event (date + receipt) captured when a court process
     *  is marked FILED, the recorded service events (date + method + proof)
     *  captured when it is marked SERVED — the human-observed events the
     *  Civil Procedure Rules windows are computed from — and the computed
     *  deadline refs (windowId + dueDate + citation) that keep the tracking
     *  idempotent. See src/legal/cprWindows.ts. */
    filing: v.optional(v.any()),
    serviceEvents: v.optional(v.array(v.any())),
    computedDeadlines: v.optional(v.array(v.any())),
    /** 2026-12-01 Documents file manager (Round 39): the id of a
     *  user-created documentFolders row the file was manually filed into.
     *  Unset = auto-organization (matter folder + category-routed
     *  subfolder, or General/Unassigned). Additive — legacy rows simply
     *  leave it unset and keep their existing placement. */
    customFolderId: nullableString,
    // PHASE 9 (demo seeding): stable seed identity for demo-authored
    // documents ("VEGA-LIT-08:DOCUMENT:01") — reruns recognise and skip.
    demoSeedKey: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_matter", ["matterId"]).index("by_property", ["propertyId"])
    .index("by_category", ["firmId", "categoryId"])
    .index("by_firm_type", ["firmId", "documentType"])
    .index("by_firm_demo_seed", ["firmId", "demoSeedKey"])
    .searchIndex("search_title", { searchField: "title" }),

  // ── Round 39 (2026-12-01): Google Drive–style Documents file manager ──
  // Root-level custom folders created via "+ New → Create Folder". The
  // matter folders themselves are VIRTUAL (derived from matters +
  // document.customFolderId / matterId at render time — never stored
  // copies), so this table only holds the user's own folder shapes.
  documentFolders: defineTable({
    firmId: nullableString,
    name: nullableString,
    parentId: nullableString,
    createdBy: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  // ─── PROCEDURAL BUNDLE PERSISTENCE (VEGA, owner brief 2026-12-24 Part A) ──
  // The deterministic planner (src/legal/proceduralBundle.ts) is explicitly
  // storage-agnostic — "the caller owns persistence". These two tables are
  // that owner: a bundle is a first-class, resumable Convex workflow scoped
  // to a firm AND its matter (ownership is re-checked server-side on EVERY
  // read/write — a caller can never touch another firm's bundle by
  // supplying its id). The plan JSON is the planner's own output, stored as
  // the reviewed snapshot; per-document lifecycle rows carry the lawyer
  // workflow. Rules of record live in src/legal/bundleWorkflow.ts.
  procedural_bundles: defineTable({
    firmId: v.string(),
    /** The owning matter — bundle rows never duplicate matter records, they point at them. */
    matterId: v.string(),
    /** The matter's legacy `id` mirror (frontend identity), when present. */
    matterRef: nullableString,
    title: nullableString,
    description: nullableString,
    legalObjective: v.string(),
    proceedingType: v.string(),
    courtId: v.string(),
    courtLabel: nullableString,
    judicialDivision: nullableString,
    ruleset: nullableString,
    /** The planner's full ProceduralBundlePlan — the reviewed snapshot. */
    plan: v.optional(v.any()),
    /** Planner version tag at generation time (provenance of the snapshot). */
    plannerVersion: nullableString,
    status: v.string(), // 'active' | 'completed' — DERIVED from completion, never declared
    /** The persistent BundleCompletionSnapshot (counts, missing, exclusions). */
    completion: v.optional(v.any()),
    /** Last stored bundle QC result (reviewProceduralBundle) + its version. */
    qc: v.optional(v.any()),
    qcVersion: v.optional(v.number()),
    qcStale: v.optional(v.boolean()),
    createdById: v.string(),
    createdByName: nullableString,
    lastReviewedAt: nullableNumber,
    lastReviewedBy: nullableString,
    completedAt: nullableNumber,
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_firm", ["firmId"])
    .index("by_matter", ["firmId", "matterId"])
    .index("by_status", ["firmId", "status"])
    .index("by_created", ["createdAt"]),

  procedural_bundle_documents: defineTable({
    bundleId: v.id("procedural_bundles"),
    /** Denormalised for fail-closed ownership checks on every row-level write. */
    firmId: v.string(),
    matterId: v.string(),
    /** Stable plan key (dependency targets use these). */
    docKey: v.string(),
    documentType: nullableString,
    title: nullableString,
    /** Procedural position: production order (topological) and filing/service order — never conflated. */
    productionPosition: v.optional(v.number()),
    filingPosition: v.optional(v.number()),
    requirement: v.string(), // 'required' | 'conditional' | 'optional'
    /** Why the document exists (the planner's honesty basis, verbatim). */
    basis: v.optional(v.any()),
    condition: nullableString,
    dependsOn: v.optional(v.array(v.string())),
    /** Canonical lifecycle: pending_generation | generating | generated | awaiting_review | approved | excluded | needs_revision. */
    status: v.string(),
    generationStatus: v.string(), // not_started | queued | in_progress | generated | failed
    version: v.optional(v.number()),
    /** Link to the generated document row in the EXISTING documents table — never a copy. */
    documentId: nullableString,
    draftKey: nullableString,
    approvedBy: nullableString,
    approvedById: nullableString,
    approvedAt: nullableNumber,
    excludedBy: nullableString,
    excludedById: nullableString,
    excludedAt: nullableNumber,
    exclusionReason: nullableString,
    /** Required-only: the recorded lawyer override justification (completeness NEVER satisfies). */
    overrideJustification: nullableString,
    revisionNote: nullableString,
    revisionHistory: v.optional(v.array(v.any())),
    /** QC version this document was last validated at (stale detection). */
    qcVersionAtReview: nullableNumber,
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_bundle", ["bundleId"])
    .index("by_bundle_status", ["bundleId", "status"])
    .index("by_firm", ["firmId"])
    .index("by_document", ["documentId"])
    .index("by_bundle_key", ["bundleId", "docKey"]),

  workflows: defineTable({
    firmId: nullableString,
    type: nullableString,
    default: v.optional(v.any()),
    subCategories: v.optional(v.any()),
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  leads: defineTable({
    firmId: nullableString,
    name: nullableString,
    email: nullableString,
    status: nullableString,
    intakeSentAt: nullableString,
    intakeSubmittedAt: nullableString,
    intakeRecordings: v.optional(v.array(v.any())),
    intakeTranscription: nullableString,
    isAnalyzing: nullableBoolean,
    intakeAnalysis: v.optional(v.any()),
    convertedMatterId: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  notifications: defineTable({
    firmId: nullableString,
    id: nullableString,
    userId: nullableString,
    message: nullableString,
    title: nullableString,
    type: nullableString,
    link: v.optional(v.any()),
    actionLink: nullableString,
    // NOTIFICATION TIMESTAMP NORMALIZATION (2026-09-08): all three time
    // fields are now canonical epoch-ms NUMBERS, matching app_notifications
    // (createdAt: number), user_push_tokens, and the unified messaging model
    // (src/messaging/model.ts toEpochMs). Previously this table mixed ISO
    // strings (34 writers) and one number writer hidden behind an `as any`
    // cast (proactive.ts). All 35 writers now emit Date.now(); legacy string
    // rows are converted by migrations.backfillNotificationTimestamps.
    // Historical note: pushNotifications.markNotificationRead once patched
    // `readAt` onto notification rows — the field existed in app_notifications
    // but was missing here (would throw under schemaValidation=true).
    timestamp: nullableNumber,
    isRead: nullableBoolean,
    readAt: nullableNumber,
    createdAt: nullableNumber,
    updatedAt: nullableNumber,
    expiresAt: v.optional(v.number()), // Auto-expiry timestamp (null = never expires)
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]).index("by_expires", ["expiresAt"]).index("by_user", ["userId"])
    // Phase 4 (perf): broadcast + sales-lead queries previously full-scanned
    .index("by_type", ["type"])
    // MESSAGING RELIABILITY (2026-09-14): pruneReadNotifications seeks read
    // rows older than 30d without a full table scan (the table grows by one
    // row per admin per portal message — unbounded without this purge).
    .index("by_isRead", ["isRead", "createdAt"]),

  invoices: defineTable({
    firmId: nullableString,
    invoiceNumber: nullableString,
    client: v.optional(v.any()),
    matter: v.optional(v.any()),
    lineItems: v.optional(v.array(v.any())),
    status: nullableString,
    issueDate: nullableString,
    dueDate: nullableString,
    paidDate: nullableString,
    paymentDetails: v.optional(v.any()),
    subTotal: nullableNumber,
    taxAmount: nullableNumber,
    total_amount: nullableNumber,
    userId: nullableString,
    id: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
    // ── Paystack-ready billing fields (optional, additive) ──
    // Existing invoices default to provider='manual' with no backfill needed.
    // Paystack fields are only populated when a Paystack transaction is initiated.
    provider: v.optional(v.string()),              // 'manual' | 'paystack' (defaults to 'manual')
    providerReference: v.optional(v.string()),     // Paystack transaction reference
    paymentMethod: v.optional(v.string()),         // 'card' | 'bank' | 'ussd' | 'bank_transfer' | 'manual'
    // ─── FINANCIAL RECORD LIFECYCLE (2026-09-14) ────────────────────
    // Same lifecycle cluster as ledger_entries: void with reason + audit
    // trail, test-data quarantine, aggregate exclusion. The UI already
    // reserves a 'Void' status; these fields carry the WHO/WHEN/WHY the
    // old status-flip reversal path (payments.manualRevertPayment) never
    // recorded.
    recordStatus: v.optional(v.string()),   // 'voided' | 'test' (absent = active)
    voidedAt: v.optional(v.number()),
    voidedByEmail: v.optional(v.string()),
    voidReason: v.optional(v.string()),
    auditId: v.optional(v.string()),
    priorStatus: v.optional(v.string()),    // status before void — enables a faithful reinstate
    // ─── V2 FINANCIAL TRUTH (2026-11-11): the one tax contract ────────
    // Every money figure is computed SERVER-SIDE from lineItems + these
    // flags (convex/invoiceFinancials.computeInvoiceTotals); client-passed
    // subTotal/taxAmount/total_amount are never authoritative. taxRate and
    // withholdingRate are PERCENTAGES (7.5 = 7.5%). taxApplicable=false is a
    // NON-TAXABLE supply; taxApplicable=true with taxRate=0 is EXPLICIT
    // ZERO-RATING — two different financial statements, both persisted.
    // amountPaid accumulates payments recorded through the audited
    // recordInvoicePayment lifecycle (partial payments are visible in
    // outstanding = total_amount − amountPaid).
    taxApplicable: v.optional(v.boolean()),
    taxRate: v.optional(v.number()),              // percent actually applied
    withholdingApplicable: v.optional(v.boolean()),
    withholdingRate: v.optional(v.number()),      // percent actually applied
    withholdingAmount: v.optional(v.number()),
    netReceivable: v.optional(v.number()),        // total_amount − withholdingAmount
    amountPaid: v.optional(v.number()),           // payments recorded (kobo-summed)
    // ─── V3 INVOICE↔MATTER RELATIONSHIP (V-MATTER-14, 2026-11-11) ──────
    // The declarative link, written ALONGSIDE (never instead of) the legacy
    // `matter: {id, title}` snapshot above. The snapshot is historical
    // display data and is never rewritten; matterId is the joinable key
    // (custom matter id — the app-forms convention). Legacy rows without it
    // are backfilled additively by migrations.backfillInvoiceMatterIds and
    // every reader resolves BOTH conventions.
    matterId: nullableString,
    // ─── K-4 INVOICE PRODUCT ATTRIBUTION (KOMPLETE unified-product round) ──
    // Which business operation the invoice belongs to:
    //   'legal'    — matter-backed legal billing (the default: every invoice
    //                created through the standard generate-invoice flow)
    //   'property' — property-operation invoices (management fees, rent
    //                demands issued as invoices) created from property flows
    // Additive and optional: legacy rows without it are classified at read
    // time by src/utils/invoiceOrigin.ts (evidence-based, never guessed) —
    // no backfill required.
    product: v.optional(v.string()),       // 'legal' | 'property' (absent = classify at read time)
    // ATRIUM SHORTLET: optional reservation link for guest-extra invoices.
    shortletReservationId: v.optional(v.string()),
    // ─── ATRIUM FINANCIALS PROGRAMME (2026-12-26) ──────────────────────
    // taxPriceMode: 'exclusive' (default — VAT adds on top of the subtotal)
    // or 'inclusive' (the stated subtotal ALREADY contains the VAT; the
    // server splits it out). Absent = exclusive (every legacy row).
    // creditedAmount (naira @2dp): Σ approved credit notes issued against
    // this invoice. Moves ONLY through convex/creditNotes.ts — never the
    // generic CRUD path, never the payment lifecycle. The outstanding
    // contract becomes total − amountPaid − creditedAmount (floor 0) via
    // invoiceOutstanding (invoiceFinancials), which every reader shares.
    taxPriceMode: v.optional(v.string()),
    creditedAmount: v.optional(v.number()),
    creditNoteCount: v.optional(v.number()),
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]).index("by_provider_reference", ["providerReference"]).index("by_record_status", ["recordStatus"]).index("by_matter", ["matterId"]).index("by_product", ["product"]),

  events: defineTable({
    firmId: nullableString,
    title: nullableString,
    description: nullableString,
    matterTitle: nullableString,
    type: nullableString,
    date: nullableString,
    endDate: nullableString,
    matterId: nullableString,
    status: nullableString,
    court: nullableString,
    judicialDivision: nullableString,
    assignedUsers: v.optional(v.array(v.string())),
    reminder: v.optional(v.any()),
    recurrence: v.optional(v.any()),
    originalId: nullableString,
    created_by: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
    // ── Vox provenance (owner spec 2026-12-03, Nigerian courtroom hardening).
    // All optional/additive — legacy rows simply carry no provenance. The
    // raw transcript the event was dictated from, which Vox surface created
    // it, the Vox mode, and whether the event is Court Mode-eligible (a
    // court appearance that can open the ALOA Court Mode diary for its
    // matter). Event Details renders the traceability block from these.
    rawTranscript: v.optional(v.string()),
    voxSurface: v.optional(v.string()),
    voxMode: v.optional(v.string()),
    courtModeEligible: v.optional(v.boolean()),
    // ROUND 54 (owner spec 2026-12-07, unified dates): provenance for the
    // canonical court-date row created by utils/courtDateSync — marks the
    // event as the matter's synced next-date record (cleared dates cancel
    // ONLY these rows, never a sitting the lawyer scheduled by hand).
    source: v.optional(v.string()),
    // PHASE 9 (demo seeding): stable seed identity for demo-authored diary
    // rows ("VEGA-LIT-08:EVENT:01") — reruns recognise and skip them.
    demoSeedKey: nullableString,
    packetRef: v.optional(
        v.object({
            packetId: nullableString,
            packetTitle: nullableString,
            bundleId: nullableString,
            docKey: nullableString,
            documentTitle: nullableString,
            milestoneId: nullableString,
            eventKind: nullableString,
            dateMode: nullableString,
            legalBasis: nullableString,
            ruleCitation: nullableString,
            countingMethod: nullableString,
            territorialScope: nullableString,
            triggerDescription: nullableString,
            triggerEventId: nullableString,
            confirmedTriggerDate: nullableString,
            serviceRequirement: nullableString,
            dependsOn: v.optional(v.array(v.string())),
            confirmationStatus: nullableString,
        })
    ),
  }).index("by_firm", ["firmId"]).index("by_matter", ["matterId"]).index("by_firm_demo_seed", ["firmId", "demoSeedKey"]),

  timeEntries: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    user_id: nullableString,
    date: nullableString,
    duration: nullableNumber,
    rate: nullableNumber,
    description: nullableString,
    billable: nullableBoolean,
    billedInInvoiceId: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_matter", ["matterId"]),

  expenses: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    date: nullableString,
    amount: nullableNumber,
    description: nullableString,
    isBillable: nullableBoolean,
    billedInInvoiceId: nullableString,
    taxDeductibility: v.optional(v.any()),
    userId: nullableString,
    id: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]).index("by_matter", ["matterId"]),

  firmActivity: defineTable({
    firmId: nullableString,
    userId: nullableString,
    userName: nullableString,
    action: nullableString,
    timestamp: nullableString,
    targetType: nullableString,
    targetId: nullableString,
    targetName: nullableString,
    matterId: nullableString,
    id: nullableString, // Legacy field — frontend copy of _id
    metadata: v.optional(v.any()),
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]),

  // ─── ROUND 1 — Workstream B1 (court proceedings) ────────────────────────
  // The hearing record. Every change to a matter's nextAdjournedDate is a
  // recorded proceeding (convex/proceedings.ts recordProceeding — the
  // field's sole writer): a SITTING (the court met; the endorsement note,
  // the diary row, the next date and the audit trail land in ONE
  // transaction) or an administrative RE-FIX (the date moved without a
  // sitting — the matter form, a diary edit, a re-fixing registry notice).
  // Rows carry the CALLER's matter-id convention (the app surfaces pass the
  // legacy custom UUID; A2's filterByMatter blocks both conventions).
  proceedings: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    // 'sitting' (a real court sitting — endorsement recorded) | 'refix'
    // (administrative date move — no sitting is claimed).
    kind: nullableString,
    // The day the court sat, YYYY-MM-DD. Required for 'sitting' (must be
    // today or in the past — you cannot record a sitting that has not
    // happened); null for 'refix'.
    sittingDate: nullableString,
    // ISO instant the proceeding was recorded.
    recordedAt: nullableString,
    // The endorsement/case note this proceeding created (notePages._id).
    endorsementNoteId: nullableString,
    // The diary row for the recorded next date (events._id) — the EXISTING
    // row's id when one already occupied that day (no duplicate sittings),
    // null when no event was requested/needed.
    eventId: nullableString,
    // What THIS proceeding set the matter's next date to ('' = cleared —
    // concluded or adjourned sine die).
    nextAdjournedDate: nullableString,
    // HH:mm Lagos wall clock of the recorded next date, when timed.
    nextAdjournedTime: nullableString,
    // Hearing purpose ('Hearing', 'Mention', … — free label, never
    // interpreted by the server).
    purpose: nullableString,
    // The jacket's Appearances line ('sitting' rows).
    appearances: nullableString,
    // Court / division / judge snapshots taken at record time.
    court: nullableString,
    judicialDivision: nullableString,
    judge: nullableString,
    // Which surface recorded it: court_mode | triage | inline_edit |
    // matter_form | event_form | date_sync.
    source: nullableString,
    recordedById: nullableString,
    recordedByName: nullableString,
    // Double-submit guard (client UUID; one row per firm+key).
    idempotencyKey: nullableString,
    // PHASE 2.4 (matter-view audit): the endorsement's structured category
    // (validated vocabulary in proceedings.ts — appearance | adjournment |
    // order | costs | substituted_service | further_address | ruling |
    // other). Written alongside the endorsement by the canonical flow; the
    // timeline filters read it with an honest "other" fallback for legacy
    // rows. Null on refixes (they are not endorsements).
    category: nullableString,
    // PHASE 9 (demo seeding): the seed version that wrote this row — demo
    // provenance only, absent on every authenticated path.
    demoSeedVersion: nullableString,
    id: nullableString, // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_matter", ["matterId"])
    .index("by_firm_idempotency", ["firmId", "idempotencyKey"])
    .index("by_firm_sitting", ["firmId", "sittingDate"]),

  // ─── ROUND 1 — Workstream C1 (court orders) ────────────────────────────
  // The structured order the court made, with its own compliance deadline
  // and an APPEND-ONLY status chain (docs/audit/court-orders.md is the
  // audit). Before C1 an order lived only as prose inside the
  // endorsement/case note — nothing computed "comply by X+N", nothing
  // tracked whether compliance happened. Status transitions NEVER mutate
  // history: every change inserts a court_order_events row carrying a
  // MANDATORY reason (convex/courtOrders.ts is the status's only writer).
  court_orders: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    // The sitting's proceeding row this order was recorded at
    // (proceedings._id) — null when recorded standalone.
    proceedingId: nullableString,
    // What the court handed down — a free label ('Order', 'Ruling',
    // 'Judgment', 'Direction', 'Decree', … — never interpreted server-side).
    orderType: nullableString,
    // The order VERBATIM — the lawyer's dictated/typed text, inserted as
    // received (the B1 determinism rule: the server never re-words legal
    // content).
    description: nullableString,
    // The day the court made the order (YYYY-MM-DD, today-or-past — the
    // Round 22 backdating discipline).
    madeOn: nullableString,
    // The compliance deadline (YYYY-MM-DD) — client-computed by the
    // deterministic engine (src/legal/courtOrderDeadlines.ts, C2) or set
    // manually by counsel; ''/null = no deadline tracked.
    complianceDeadline: nullableString,
    // 'verbatim' (the order's own stated window — the court's term, typed
    // by the lawyer) | 'manual' (counsel set the deadline by hand) | null.
    deadlineSource: nullableString,
    // The order's own window as recorded verbatim: windowDays + counting
    // ('days' | 'months') — kept alongside the computed deadline so the
    // C2 engine can mechanically verify the arithmetic, and the entry can
    // recompute if the deadline is ever corrected.
    windowDays: nullableNumber,
    counting: nullableString,
    // 'active' (compliance outstanding — the birth status, the only value
    // recordCourtOrder ever writes) | 'complied' | 'vacated'. Changes land
    // ONLY through updateOrderStatus → an appended court_order_events row.
    status: nullableString,
    // When compliance was recorded (YYYY-MM-DD), 'complied' rows only.
    compliedOn: nullableString,
    // Which surface recorded it: court_mode | triage | matter_detail |
    // inline_edit (source vocabulary mirrors the proceedings convention).
    source: nullableString,
    recordedById: nullableString,
    recordedByName: nullableString,
    // Double-submit guard (client UUID; one row per firm+key).
    idempotencyKey: nullableString,
    // PHASE 9 (demo seeding): demo provenance for seeded orders.
    demoSeedKey: nullableString,
    id: nullableString, // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_matter", ["matterId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_deadline", ["firmId", "complianceDeadline"])
    .index("by_firm_idempotency", ["firmId", "idempotencyKey"]),

  // The append-only status chain of a court order — one row per transition
  // (birth included). History is never edited: a correction is a NEW row
  // with a reason, so the audit trail always tells the truth about what
  // the firm believed and when.
  court_order_events: defineTable({
    firmId: nullableString,
    // The order this event belongs to (court_orders._id).
    orderId: nullableString,
    // The status BEFORE the transition (null on the birth event).
    fromStatus: nullableString,
    // The status AFTER the transition.
    toStatus: nullableString,
    // MANDATORY — why the status changed. The transition is refused
    // without it (the owner rule: no silent status changes).
    reason: nullableString,
    // Compliance date, when the transition is to 'complied'.
    compliedOn: nullableString,
    actorId: nullableString,
    actorName: nullableString,
    createdAt: nullableString,
  })
    .index("by_order", ["orderId"])
    .index("by_firm", ["firmId"]),

  // ─── ROUND 2 — Workstream D2: matter applications ─────────────────────────
  // The structured record of an application the firm files in a matter
  // ("Motion on Notice", "Ex Parte", "Summon"…) — until D2 these lived only
  // as PROSE (endorsement notes, diary-event titles, tasks; the D0 audit's
  // A1-A5). The description/outcome are the lawyer's VERBATIM text, inserted
  // as received (the B1 determinism rule); the application type is a firm-
  // authored label, never interpreted server-side.
  matter_applications: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    // The sitting's proceeding row this application was recorded at
    // (proceedings._id) — null when recorded standalone.
    proceedingId: nullableString,
    // 2026-12-12 (the four-chunk Applications & Orders brief): WHO filed
    // the application — 'ours' (the firm, on its client's behalf) |
    // 'opposing' (the other party — the ones that require a response).
    // null = unspecified (legacy rows + surfaces that don't ask). The
    // field is recorded at birth and never re-interpreted server-side.
    party: nullableString,
    // What was filed — a free label ('Motion on Notice', 'Ex Parte',
    // 'Originating Motion', 'Summon', 'Bail Application', … — bounded
    // length, never interpreted server-side).
    applicationType: nullableString,
    // The application VERBATIM — the lawyer's dictated/typed text
    // (what was moved and on what grounds), inserted as received.
    description: nullableString,
    // The day the application was filed (YYYY-MM-DD, today-or-past —
    // the Round 22 backdating discipline).
    filedOn: nullableString,
    // The return/adjourned date the court gave the application
    // (YYYY-MM-DD; null = none given). May be future (the hearing to
    // come) or past (recorded later); never before filedOn.
    returnDate: nullableString,
    // 'pending' (before the court — the birth status, the only value
    // recordApplication ever writes) | 'decided' | 'withdrawn'. Changes
    // land ONLY through updateApplicationStatus → an appended
    // application_events row.
    status: nullableString,
    // When the court decided it (YYYY-MM-DD), 'decided' rows only.
    decidedOn: nullableString,
    // What the court ruled — verbatim, 'decided' rows only.
    outcome: nullableString,
    // Which surface recorded it: court_mode | matter_detail (the
    // proceedings source vocabulary).
    source: nullableString,
    recordedById: nullableString,
    recordedByName: nullableString,
    // Double-submit guard (client UUID; one row per firm+key).
    idempotencyKey: nullableString,
    // PHASE 9 (demo seeding): demo provenance for seeded applications.
    demoSeedKey: nullableString,
    id: nullableString, // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_matter", ["matterId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_idempotency", ["firmId", "idempotencyKey"]),

  // The append-only status chain of an application — one row per
  // transition (birth included). History is never edited: a correction is
  // a NEW row with a reason (the C1 discipline verbatim).
  application_events: defineTable({
    firmId: nullableString,
    // The application this event belongs to (matter_applications._id).
    applicationId: nullableString,
    // The status BEFORE the transition (null on the birth event).
    fromStatus: nullableString,
    // The status AFTER the transition.
    toStatus: nullableString,
    // MANDATORY — why the status changed. The transition is refused
    // without it (the owner rule: no silent status changes).
    reason: nullableString,
    // Decision date, when the transition is to 'decided'.
    decidedOn: nullableString,
    actorId: nullableString,
    actorName: nullableString,
    createdAt: nullableString,
  })
    .index("by_application", ["applicationId"])
    .index("by_firm", ["firmId"]),

  // ─── ROUND 2 — Workstream D3: kobo fee templates + fee entries ───────────
  // The firm's own fee schedule and the per-matter fee record. MONEY
  // DISCIPLINE (the house rule, made enforceable): every amount is an
  // INTEGER KOBO — the client converts naira with toKobo (src/utils/money.ts)
  // before submit, the server REJECTS non-integers and negatives — no float
  // money ever lands. The schedules are FIRM-AUTHORED and seeded EMPTY: the
  // court filing fees of Nigeria are NOT hardcoded here (the anti-
  // fabrication rule — an invented fee is worse than no fee). The invoice
  // fence (convex/invoiceFence.ts) and the estate charge-types module are
  // untouched: a fee entry is a RECORD, never a ledger write.
  fee_templates: defineTable({
    firmId: nullableString,
    // What the fee is — a free label ('Filing fee', 'Service fee',
    // 'Registry search', … — bounded length, never interpreted server-side).
    name: nullableString,
    // A free grouping label ('Filing', 'Registry', 'Counsel', …).
    category: nullableString,
    // Classification and timing are firm-authored workflow labels, not tax
    // or statutory determinations.
    feeKind: nullableString,
    billingTiming: nullableString,
    // The fee amount in INTEGER KOBO (₦50,000.00 → 5_000_000).
    amountKobo: nullableNumber,
    description: nullableString,
    // Soft-disable only: a template that entries reference is never
    // hard-deleted (the ledger-only-grows spirit).
    isActive: nullableBoolean,
    createdById: nullableString,
    createdByName: nullableString,
    id: nullableString, // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_active", ["firmId", "isActive"]),

  // One recorded fee on a matter — a record of money the matter incurs,
  // never a ledger movement (F4: the invoice fence is untouched).
  fee_entries: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    // The template this entry came from (fee_templates._id) — null when
    // the lawyer typed a one-off amount.
    templateId: nullableString,
    // What the fee was — defaults from the template's name, editable.
    label: nullableString,
    // The fee amount in INTEGER KOBO.
    amountKobo: nullableNumber,
    // The day the fee was incurred (YYYY-MM-DD, today-or-past — the
    // Round 22 backdating discipline).
    incurredOn: nullableString,
    // The day it was paid (YYYY-MM-DD, today-or-past, ≥ incurredOn);
    // null = unpaid.
    paidOn: nullableString,
    notes: nullableString,
    feeKind: nullableString,
    billingTiming: nullableString,
    requiresPreAppearance: nullableBoolean,
    recordedById: nullableString,
    recordedByName: nullableString,
    // Double-submit guard (client UUID; one row per firm+key).
    idempotencyKey: nullableString,
    // ── FEE SETTLEMENT & PORTAL PROOF (2026-12-16, owner brief §4.4/4.5) ──
    // Additive nullable columns only — the table's shape and the existing
    // indexes are untouched. paidOn remains the single settlement authority;
    // these fields carry the HOW: how it was settled (paidVia) and, when the
    // CLIENT submitted proof through the portal, the proof's lifecycle
    // (submitted → validated | rejected). Rows without any of these are
    // exactly the pre-existing records — nothing to backfill.
    // How the fee was settled: 'manual' (lawyer tapped Mark as paid),
    // 'portal_proof' (client-submitted proof validated by the firm).
    paidVia: nullableString,
    // Payment-proof lifecycle: 'submitted' | 'validated' | 'rejected'.
    paymentProofStatus: nullableString,
    // Convex storage id of the uploaded proof file (receipt / teller /
    // transfer confirmation) — resolved with a storage.readUrl by the firm.
    paymentProofStorageId: nullableString,
    paymentProofFileName: nullableString,
    // The client's own note accompanying the proof ("paid via GTBank app").
    paymentProofNote: nullableString,
    paymentProofSubmittedById: nullableString,
    paymentProofSubmittedByName: nullableString,
    paymentProofSubmittedAt: nullableString,
    paymentProofValidatedById: nullableString,
    paymentProofValidatedByName: nullableString,
    paymentProofValidatedAt: nullableString,
    // Reminder audit: when the last "Send payment reminder" fired and how
    // many have gone out — keeps repeat nudges visible on the fee row.
    lastReminderAt: nullableString,
    reminderCount: nullableNumber,
    id: nullableString, // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_matter", ["matterId"])
    .index("by_firm_idempotency", ["firmId", "idempotencyKey"]),

  chatMessages: defineTable({
    firmId: nullableString,
    id: nullableString,
    conversationId: nullableString,
    authorId: nullableString,
    // 2026-09-14: sender display name, denormalized at send time. The
    // server-side sendChatMessage mutation used to persist ONLY authorId —
    // mid-conversation threads started rendering "Unknown sender" with a
    // 'U' avatar because nothing on the row carried the name. New sends
    // persist it; getChatMessages enriches legacy rows via the users table
    // (authorId lookup) so no backfill migration is needed.
    authorName: nullableString,
    userId: nullableString,
    content: nullableString,
    timestamp: nullableString,
    deletedForUserIds: v.optional(v.array(v.string())),
    isDeleted: nullableBoolean,
    isEdited: nullableBoolean,
    editedAt: nullableString,
    status: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
    // ─── IDEMPOTENCY KEY ───────────────────────────────────────────────
    // Prevents duplicate chat messages on network retry. Generated client-side
    // per send attempt; the sendChatMessage mutation dedups on (authorId, idempotencyKey).
    idempotencyKey: nullableString,
    // ─── ATTACHMENTS ───────────────────────────────────────────────────
    // Convex file-storage IDs of files attached to the message (uploaded via
    // generateUploadUrl) + display names. Optional + only written when
    // non-empty — matches the sendChatMessage validator (REGRESSION GUARD:
    // the client previously sent these fields with no schema/validator home,
    // and Convex rejected every team DM send as an "extra field").
    attachments: v.optional(v.array(v.string())),
    attachmentNames: v.optional(v.array(v.string())),
  }).index("by_conversation", ["conversationId"]).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]).index("by_idempotency", ["idempotencyKey"]),

  chatConversations: defineTable({
    firmId: nullableString,
    id: nullableString,
    type: nullableString,
    name: nullableString,
    memberIds: v.optional(v.array(v.string())),
    creatorId: nullableString,
    hiddenForUserIds: v.optional(v.array(v.string())),
    matterId: nullableString,
    userId: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]).index("by_matter", ["matterId"]),

  noteNotebooks: defineTable({
    name: nullableString,
    color: nullableString,
    description: nullableString,
    isShared: nullableBoolean,
    sharedWithIds: v.optional(v.array(v.string())),
    userId: nullableString,
    firmId: nullableString,
    matterId: nullableString,
    scope: nullableString,
    isCore: nullableBoolean,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_user", ["userId"]),

  // PRACTICE NOTES SECTIONS (2026-12-17): the Notebook → Section → Page
  // hierarchy for the dedicated Practice Notes workspace. A notebook may
  // contain multiple sections (e.g. Litigation: Civil Procedure, Evidence,
  // Appeals); pages live inside a section via notePages.sectionId. Fully
  // additive/nullable — the legacy notebook→page flows (matter notes,
  // ALOA saved notes, save-to-note) keep working untouched, and
  // practiceNotes.ensureNotebookSections lazily assigns legacy pages to a
  // default "General" section without touching their content.
  noteSections: defineTable({
    firmId: nullableString,
    notebookId: nullableString,
    name: nullableString,
    color: nullableString,
    order: nullableNumber,
    scope: nullableString, // 'firm' | 'private' — mirrors the parent notebook
    userId: nullableString, // creator
    archivedAt: nullableNumber,
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_notebook", ["notebookId"])
    .index("by_firm", ["firmId"]),

  notePages: defineTable({
    firmId: nullableString,
    title: nullableString,
    content: nullableString,
    notebookId: nullableString,
    // SECTION (2026-12-17): which noteSections row this page belongs to.
    // Null for legacy pages not yet ensured into a default section (the
    // workspace's ensureNotebookSections assigns them on first open).
    sectionId: nullableString,
    parentId: nullableString,
    matterId: nullableString,
    propertyId: nullableString,
    contextType: nullableString,
    archivedAt: nullableNumber,
    authorId: nullableString,
    userId: nullableString, // Legacy field
    createdAt: nullableString,
    updatedAt: nullableString,
    order: nullableNumber,
    type: nullableString,
    systemNoteIcon: nullableString,
    // TAGS + PIN (2026-12-17, Practice Notes workspace): reusable page tags
    // (Urgent, Research, Hearing…) and a pinned timestamp for the sidebar's
    // quick-return area. Both nullable — zero impact on legacy consumers.
    tags: v.optional(v.array(v.string())),
    pinnedAt: nullableNumber,
    // DICTATION (Vega dual-output architecture — Aug 2026)
    // rawTranscript: verbatim transcript exactly as recognized by Web Speech API,
    //   never edited automatically. Preserved so a lawyer can verify the cleaned
    //   version against the original if the cleaned version is ever disputed.
    //   Null for notes never created via dictation. Only populated for Vega
    //   (legal) firms — Atrium uses single-pass mode without raw preservation.
    rawTranscript: nullableString,
    // cleanedTranscript: AI-polished version of rawTranscript (filler words removed,
    //   structured for readability). Null when not yet cleaned. Toggle in UI shows
    //   both raw and cleaned so the user can compare. The `content` field holds
    //   whichever the user is currently viewing/editing.
    cleanedTranscript: nullableString,
    // dictationMode: 'vega_dual' | 'atrium_single' | null. Records which mode
    //   was used when the note was dictated. Used to render the correct toggle UI.
    dictationMode: nullableString,
    followUpActionStates: v.optional(v.array(v.object({
      actionIndex: v.number(),
      actionText: v.string(),
      completed: v.boolean(),
      completedAt: nullableString,
      completedBy: nullableString,
    }))),
    // PHASE 2.4 (matter-view audit): the endorsement's structured category
    // (same vocabulary as proceedings.category), stamped by the canonical
    // proceedings flow on endorsement-type rows. Legacy/seedless notes stay
    // readable — the timeline falls back to "other".
    endorsementCategory: nullableString,
    // PHASE 9 (demo seeding): stable seed identity for demo-authored note
    // rows ("VEGA-LIT-08:ENDORSEMENT:01") — reruns recognise and skip them.
    demoSeedKey: nullableString,
  })
    .index("by_notebook", ["notebookId"])
    .index("by_firm", ["firmId"])
    .index("by_firm_demo_seed", ["firmId", "demoSeedKey"])
    .index("by_matter", ["matterId"])
    .index("by_property", ["propertyId"])
    .index("by_context", ["contextType"])
    .index("by_archived", ["archivedAt"])
    .index("by_section", ["sectionId"])
    // D4.4 (owner decision 2026-12-18, doc 04 §4.1 action 4): NOTES get a
    // global-search category. Server-gated like the property category
    // (legal-capable firms only) and scoped in the query: private-notebook
    // pages stay invisible to non-owners, archived pages never match, and
    // matter-linked notes honour the private-matter visibility rules.
    // Rows without a title are simply not indexed.
    .searchIndex("search_title", { searchField: "title" }),

  eventTypes: defineTable({
    firmId: nullableString,
    name: nullableString,
    color: nullableString,
    isSystem: nullableBoolean,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  contactCategories: defineTable({
    firmId: nullableString,
    name: nullableString,
    isSystem: nullableBoolean,
    product: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  documentCategories: defineTable({
    firmId: nullableString,
    name: nullableString,
    parentId: nullableString,
    isCore: nullableBoolean,
    isSystem: nullableBoolean,
    product: nullableString,
    color: nullableString,
    description: nullableString,

    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  checklistTemplates: defineTable({
    firmId: nullableString,
    name: nullableString,
    items: v.optional(v.array(v.any())),
    relevantMatterTypes: v.optional(v.array(v.string())),
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  documentTemplates: defineTable({
    firmId: nullableString,
    categoryId: nullableString,
    categoryName: nullableString,
    name: nullableString,
    description: nullableString,
    content: nullableString,
    placeholders: v.optional(v.array(v.string())),
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  documentTemplateCategories: defineTable({
    firmId: nullableString,
    name: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  externalCounselInvites: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    email: nullableString,
    name: nullableString,
    firmName: nullableString,
    roleInMatter: nullableString,
    accessLevel: nullableString,
    expiresAt: nullableString,
    status: nullableString,
    invitedBy: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_matter", ["matterId"]),

  automationRules: defineTable({
    firmId: nullableString,
    name: nullableString,
    triggerType: nullableString,
    triggerValue: nullableString,
    actions: v.optional(v.array(v.any())),
    isEnabled: nullableBoolean,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  intakeForms: defineTable({
    firmId: nullableString,
    name: nullableString,
    description: nullableString,
    fields: v.optional(v.array(v.any())),
    publicLink: nullableString,
    responsesCount: nullableNumber,
    isEnabled: nullableBoolean,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  documentGenerationMetadata: defineTable({
    firmId: nullableString,
    documentType: nullableString,
    propertyId: nullableString,
    matterId: nullableString,
    templateId: nullableString,
    generatedBy: nullableString,
    metadata: v.optional(v.any()),
    fieldMappings: nullableString,
    renderedOutput: nullableString,
    createdBy: nullableString,
    missingFields: nullableString,
    createdAt: nullableNumber,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_property", ["propertyId"]).index("by_matter", ["matterId"]),

  clientMessages: defineTable({
    firmId: nullableString,
    matterId: nullableString,
    authorId: nullableString,
    content: nullableString,
    timestamp: nullableString,
    isRead: nullableBoolean,
    status: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  // Item 4 observability: weekly per-table row counts (queryMetrics.ts).
  // One document per weekly recording — growth trends against the bounding
  // caps land here before any cap is ever hit.
  table_size_records: defineTable({
    recordedAt: nullableString,
    weekOf: nullableString,
    sizes: v.optional(v.array(v.object({
      table: v.string(),
      rowCount: v.number(),
      capped: v.boolean(),
    }))),
    totalRows: v.optional(v.number()),
    monitoredCount: v.optional(v.number()),
  }).index("by_recorded_at", ["recordedAt"]),
  archive: defineTable({
    firmId: nullableString,
    itemType: nullableString,
    itemId: nullableString,
    itemName: nullableString,
    archivedAt: nullableString,
    archiverId: nullableString,
    archiverName: nullableString,
    originalData: v.optional(v.any()),
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]),

  researchNotebooks: defineTable({
    firmId: nullableString,
    userId: nullableString,
    name: nullableString,
    matterId: nullableString,
    id: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]),

  researchSources: defineTable({
    firmId: nullableString,
    notebookId: nullableString,
    name: nullableString,
    type: nullableString,
    content: nullableString,
    file: v.optional(v.any()),
    // V5 (research attribution): the URL a 'web' source was actually fetched
    // from — additive, optional, no migration needed.
    url: v.optional(v.string()),
    id: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_notebook", ["notebookId"]).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]),

  researchMessages: defineTable({
    firmId: nullableString,
    notebookId: nullableString,
    role: nullableString,
    content: nullableString,
    timestamp: nullableString,
    citations: v.optional(v.array(v.any())),
    id: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_notebook", ["notebookId"]).index("by_firm", ["firmId"]).index("by_custom_id", ["id"]),

  researchAnalysisResults: defineTable({
    firmId: nullableString,
    notebookId: nullableString,
    type: nullableString,
    title: nullableString,
    content: nullableString,
    timestamp: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_notebook", ["notebookId"]).index("by_firm", ["firmId"]),

  presence: defineTable({
    firmId: nullableString,
    userId: nullableString,
    userName: nullableString,
    updatedAt: nullableNumber,
  }).index("by_firm", ["firmId"]).index("by_user", ["userId"]),

  properties: defineTable({
    firmId: nullableString,
    contactId: nullableString,
    ownerId: nullableString,
    landlordId: nullableString,
    tenantId: nullableString,
    currentTenantId: nullableString,
    matterId: nullableString,
    // SENTRY ACCESS (2026-12-20): the estate display name. The schema never
    // had a `name` field, yet Sentry readers have always read
    // `property.name` — display names silently fell back to the address.
    // Additive + optional: existing rows are untouched; Sentry estates
    // created via createSentryEstate set it.
    name: nullableString,
    address: nullableString,
    // ─── GOVERNED NIGERIAN LOCATION DIRECTORY (rebuild 2-a) ───────────
    // Structured location is additive; the free-text address field is
    // NEVER rewritten from it. lgaKind distinguishes constitutional LGAs
    // from FCT Area Councils (the FCT is a territory — its 6 units are
    // Area Councils, never LGAs); locationId points at an approved
    // location_directory row. User suggestions stay pending + unverified
    // until a Founder approves (see convex/locations.ts).
    location: v.optional(v.object({
      country: v.optional(v.string()),
      stateKey: v.optional(v.string()),
      stateName: v.optional(v.string()),
      lgaName: v.optional(v.string()),
      lgaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council"))),
      locality: v.optional(v.string()),
      locationId: v.optional(v.string()),
      custom: v.optional(v.boolean()),
      suggestedName: v.optional(v.string()),
    })),
    category: nullableString,
    ownershipType: nullableString,
    propertyType: nullableString,
    description: nullableString,
    status: nullableString,
    rentCollectionMode: nullableString,
    value: nullableNumber,
    rentalDetails: v.optional(v.any()),
    disputeDetails: v.optional(v.any()),
    saleDetails: v.optional(v.any()),
    managementFeePercentage: nullableNumber,
    numberOfUnits: nullableNumber,
    units: v.optional(v.array(v.any())),
    images: v.optional(v.array(v.any())),
    automationSettings: v.optional(v.any()),
    trackingTimeline: v.optional(v.array(v.any())),
    maintenanceHistory: v.optional(v.array(v.any())),
    rentPaymentHistory: v.optional(v.array(v.any())),
    // Minimum Vend / Estate Fees toggle (property-wide)
    minimumVendEnabled: nullableBoolean,
    minimumVendAmount: nullableNumber,
    minimumVendLabel: nullableString,
    // ─── CORE SERVICES (Configurable-by-Default) ──────────────────────
    // Per-property toggles for standard services. When a service is
    // 'active', it appears as a functional icon in the Resident Portal.
    // When 'inactive', the icon is grayed out with a tooltip:
    //   "This service is not applicable for your property."
    // This replaces the old "Management-Only" static message with a
    // data-driven, manager-configurable service architecture.
    // Defaults to all-active for backward compatibility with existing
    // properties that don't have this field yet.
    coreServices: v.optional(v.object({
      serviceCharge: v.optional(v.boolean()),
      electricity: v.optional(v.boolean()),
      internet: v.optional(v.boolean()),
      wasteManagement: v.optional(v.boolean()),
    })),
    // Custom fees added by the property manager (label + amount).
    // Rendered in the Resident Portal alongside core services.
    customFees: v.optional(v.array(v.object({
      label: v.string(),
      amount: v.number(),
      active: v.optional(v.boolean()),
    }))),
    // ─── Notification Guardrails ─────────────────────────
    // Property-level global toggle for morning utility reminders
    remindersEnabled: nullableBoolean,
    // Max consecutive reminders before auto-pause (default 7)
    reminderCoolOffDays: nullableNumber,
    // ── SENTRY EXTERNAL SYNC (standalone plan Phase 1, 2026-12-15) ───────
    // Default false. When true AND a synced accessStatus is 'suspended',
    // NEW pass creation for that unit's resident is blocked — while
    // verification of EXISTING passes stays fast (the Gemini spec split).
    enforceActiveUnitStatus: v.optional(v.boolean()),
    // ─── ATRIUM TYPOLOGY (mixed-estate remediation, §2/§8) ────────────────
    // Property rows ARE units in this model (property-as-unit), so the two
    // optional typology fields live here for standalone/row units AND on the
    // embedded units[] objects (v.any — no validator change there). Both are
    // additive and absent on legacy rows; absence NEVER implies a
    // classification (see src/utils/unitTypology.ts — no invented
    // classifications, empty Block ≠ standalone house).
    accommodationType: nullableString, // 'House' | 'Bungalow' | 'Detached Duplex' | 'Flat' | …
    block: nullableString,             // Block/Wing label ('Block A') — legitimately empty for standalone dwellings
    id: nullableString, // Legacy ID from frontend
    userId: nullableString, // Legacy ID from frontend
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_contact", ["contactId"])
    .index("by_matter", ["matterId"])
    .index("by_custom_id", ["id"])
    // K-1 (unified-product integrity): server-side search over property
    // addresses. Documents without an address are simply not indexed —
    // the firmId filter is applied after the search, same as matters.
    .searchIndex("search_address", { searchField: "address" }),

  // ─── ROUND E (Wave E1): THE TENANCY LEDGER ────────────────────────────────
  // The tenancies table existed since the original schema but was DORMANT
  // (zero writers): resident state lived only as denormalized fields on the
  // property/unit rows, so a re-let OVERWROTE the previous resident in place
  // and no renewal/termination/transfer history was preserved anywhere.
  // Round E activates this table as the canonical tenancy lifecycle ledger
  // (see convex/tenancyLifecycle.ts): one row per occupancy, chained via
  // previousTenancyId/renewedToTenancyId, with the denormalized unit fields
  // kept in sync so every existing surface (portal alias matching, unit
  // cards, WhatsApp sends) keeps working unchanged. All new fields are
  // OPTIONAL (nullable) so the dormant legacy rows — if any exist — remain
  // valid documents.
  tenancies: defineTable({
    firmId: nullableString,
    // ── Unit identity (resolved server-side from any of the 4 unitId shapes
    //    via convex/unitLookup.ts; unitKey is the NORMALIZED identity used
    //    for the active-tenancy duplicate guard). ──
    propertyId: nullableString,          // parent property row (Convex _id, snapshot)
    propertyCustomId: nullableString,    // parent property legacy custom id (snapshot)
    unitId: nullableString,              // raw caller-supplied unit key (any of the 4 shapes)
    unitKey: nullableString,             // normalized unit identity (duplicate guard + history reads)
    unitName: nullableString,            // human label snapshot, e.g. "Flat 3B · 12 Marina Rd"
    // ── Resident identity snapshots (survive the resident moving out). ──
    tenantId: nullableString,            // best id at write time (user _id or contact id)
    tenantUserId: nullableString,        // Convex users._id when a portal account exists
    tenantContactId: nullableString,     // linked contacts row (the resident directory)
    tenantName: nullableString,
    tenantPhone: nullableString,
    tenantEmail: nullableString,
    // ── Emergency contact (Round E ask #2). ──
    emergencyContactName: nullableString,
    emergencyContactPhone: nullableString,
    emergencyContactRelationship: nullableString,
    // ── Lease terms at signature (snapshots; the LIVE values stay on the
    //    unit's rentalDetails, synced by the lifecycle mutations). ──
    status: nullableString,              // 'active' | 'ended' (legacy rows may carry other strings)
    startDate: nullableString,           // lease commencement
    endDate: nullableString,             // contractual lease end (or superseded-at on renewal)
    rentAmount: nullableNumber,
    paymentFrequency: nullableString,
    // Property-management scope (2026-12-18): was this firm appointed to
    // collect rent when the tenancy started? Snapshot at signature time so a
    // later property-level change never rewrites the historical arrangement.
    // Absent on legacy rows → treated as managed (the pre-scope behaviour).
    rentManaged: v.optional(v.boolean()),
    cautionDeposit: nullableNumber,
    legalFee: nullableNumber,
    agencyFee: nullableNumber,
    // ── Lifecycle audit (how this tenancy ended — never deleted). ──
    endReason: nullableString,           // 'renewed' | 'transferred' | 'move_out' | 'terminated' | 'other'
    endedAt: nullableString,             // actual effective end date
    endNotes: nullableString,
    previousTenancyId: nullableString,   // renewal/transfer chain (prior occupancy of same resident)
    renewedToTenancyId: nullableString,  // forward link when superseded by a renewal
    notes: nullableString,
    source: nullableString,              // 'allocation' | 'record_existing' | 'renewal' | 'transfer'
    idempotencyKey: nullableString,      // concurrent-submission duplicate guard
    // ── SENTRY EXTERNAL SYNC (standalone plan Phase 1, 2026-12-15) ───────
    // The unit's + resident's ids in an EXTERNAL PMS/FM system, and the
    // estate-side suspension flag synced from it. When the estate turns on
    // properties.enforceActiveUnitStatus, a 'suspended' tenancy blocks NEW
    // pass creation for that unit's resident (verification of EXISTING
    // passes stays fast — exactly the Gemini spec's split).
    externalUnitId: nullableString,
    externalResidentId: nullableString,
    accessStatus: v.optional(v.union(v.literal('active'), v.literal('suspended'))),
    // ── Legacy arrears fields (retained from the original schema). ──
    arrearsFrom: nullableString,
    arrearsTo: nullableString,
    totalArrears: nullableNumber,
    // ─── ATRIUM ALLOCATION (mixed-estate remediation, §4.3/§4.4) ──────────
    // Optional KYC + independent billing-commencement snapshots captured at
    // allocation time. KYC is NEVER auto-verified: an identification
    // reference alone does not make a resident verified — kycStatus only
    // becomes 'verified' through the manager's explicit declaration.
    // NDPA posture: identity references are sensitive — the fields are
    // staff-only surfaces (tenancies are never exposed to portal readers).
    idType: nullableString,        // 'NIN' | "Driver's Licence" | 'International Passport' | other
    idReference: nullableString,
    kycStatus: nullableString,     // 'unverified' | 'verified' (absent/other = unverified)
    rentBillingStart: nullableString,      // rent billing commencement (ISO day) — independent of lease start
    serviceChargeBillingStart: nullableString, // SC billing commencement — independent of rent
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"])
    .index("by_tenant", ["tenantId"])
    // Round E: the active-tenancy duplicate guard + per-unit history reads.
    .index("by_firm_unit_key", ["firmId", "unitKey"])
    .index("by_tenant_user", ["tenantUserId"])
    .index("by_tenant_contact", ["tenantContactId"])
    .index("by_idempotency", ["idempotencyKey"])
    // Sentry external sync: the external PMS's unit id → tenancy lookup.
    .index("by_property_external_unit", ["propertyId", "externalUnitId"]),

  // 4. Pre-typed / System Tables (Maintained as-is)
  memories: defineTable({
    text: v.string(),
    embedding: v.array(v.number()),
    metadata: v.any(),
    firmId: v.string(),
    scope: v.optional(v.string()), 
    userId: v.optional(v.string()),
  })
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 768,
      filterFields: ["firmId", "scope"],
    })
    .index("by_firm", ["firmId"])
    .index("by_scope", ["scope"]),

  aloaConversations: defineTable({
    firmId: v.string(),
    userId: v.string(),
    title: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_firm", ["firmId"]).index("by_user", ["userId"]),

  aloaMessages: defineTable({
    conversationId: v.string(),
    firmId: v.string(),
    role: v.string(),
    content: v.optional(v.string()),
    toolCalls: v.optional(v.any()),
    toolResult: v.optional(v.any()),
    modelUsed: v.optional(v.string()),
    isError: v.optional(v.boolean()),
    errorDetails: v.optional(v.string()),
    toolAction: v.optional(v.any()),
    id: v.string(),
    createdAt: v.number(),
    // ─── PHASE R (2026-12-17): persisted turn lifecycle ───
    // aloaMessages rows for MODEL turns carry an execution status so the UI
    // can render an honest in-flight/interrupted state after a remount or a
    // page refresh instead of silently showing an unanswered question.
    // `queued` | `streaming` | `completed` | `failed`. Rows from before this
    // field have status === undefined, which readers treat as `completed`
    // (no backfill migration needed — additive only).
    status: v.optional(v.string()),
    statusUpdatedAt: v.optional(v.number()),
    // Links the user turn and its assistant response rows; retries reuse the
    // same turnId so a retry can never append a duplicate question.
    turnId: v.optional(v.string()),
    // Skill-driven architecture (Phase 3): turn-level provenance — which
    // skills (keys + versions) were active for this turn, e.g.
    // { skills: [{ skillKey, version }] }. Additive; rows from before this
    // field have metadata === undefined (readers treat as "no skills recorded").
    metadata: v.optional(v.any()),
  }).index("by_conversation", ["conversationId"]).index("by_firm", ["firmId"]),

  analytics_events: defineTable({
    firmId: v.string(),
    userId: v.string(),
    event: v.string(),
    properties: v.any(),
    timestamp: v.number(),
    // Unified-telemetry foundation (2026-12-23, intelligence round) — ALL
    // additive/optional so every pre-existing row and reader is untouched:
    //   product — server-derived firm product ('vega' | 'atrium' |
    //     'komplete' | 'public'), resolved from the firms record at write
    //     time. Never trusted from the client.
    //   source — which emitter produced the row ('usageTelemetry' batch
    //     client, 'pageView', 'legacy', 'adminAction', ...). Diagnostic
    //     lineage for the three-layer data architecture.
    //   clientEventId — caller-generated idempotency key. The batch
    //     ingestion (analytics:trackEvents) looks this up via by_client_event
    //     and silently skips duplicates, so client retries and
    //     pagehide/timer double-flushes can never double-count adoption
    //     signal. Rows without one are simply inserted (legacy writers).
    product: v.optional(v.string()),
    source: v.optional(v.string()),
    clientEventId: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_user", ["userId"])
    .index("by_event", ["event"])
    .index("by_timestamp", ["timestamp"])
    .index("by_client_event", ["clientEventId"])
    .index("by_firm_event", ["firmId", "event"]),

  usage_snapshots: defineTable({
    date: v.string(),
    firmId: v.string(),
    totalMatters: v.number(),
    activeUsers: v.number(),
    revenueToDate: v.number(),
    // Daily operational-activity counters derived from the EXISTING
    // operational records (workflow_events ledger, visitor_tokens gate
    // activity, securityEvents, analytics_events) by aggregateDailyMetrics.
    // Shape (all optional, all plain counts — never record content):
    //   moduleOpens, workflow: { matterCreated, invoiceIssued,
    //     documentUploaded, taskCompleted, tenancyAllocated|Renewed|Ended },
    //   sentry: { gateCheckIns, gateCheckOuts, deniedEntries, rejectedPasses }
    // Additive; rows from before this field have telemetry === undefined.
    telemetry: v.optional(v.any()),
  }).index("by_firm_date", ["firmId", "date"]),

  firm_health_scores: defineTable({
    firmId: v.string(),
    score: v.number(),
    factors: v.object({
      recentLogins: v.number(),
      matterGrowth: v.number(),
    }),
  }).index("by_firm", ["firmId"]),

  user_feedback: defineTable({
    firmId: v.string(),
    userId: v.string(),
    userName: v.string(),
    userEmail: v.string(),
    type: v.optional(v.string()),
    title: v.optional(v.string()),
    message: v.string(),
    rating: v.optional(v.number()),
    status: v.string(),
    adminReply: v.optional(v.string()),
    replies: v.optional(v.array(v.object({
      adminId: v.string(),
      message: v.string(),
      timestamp: v.number(),
    }))),
    source: v.optional(v.string()),  // "feedback" | "aloa_echo" — distinguishes real feedback from Aloa chat echoes
    timestamp: v.number(),
    // ─── IDEMPOTENCY KEY ───────────────────────────────────────────────
    // Prevents duplicate feedback threads on double-submit or network retry.
    // See submitFeedback mutation for the dedup logic.
    idempotencyKey: v.optional(v.string()),
    // ─── SOFT DELETE ───────────────────────────────────────────────────
    // When true, the thread is hidden from both user and admin inboxes.
    // We don't hard-delete to preserve audit trail (founder can review
    // deleted threads if needed for compliance).
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.string()),  // userId or 'admin' for admin-initiated deletion
    // ─── AGENT & KNOWLEDGE SYSTEM — feedback capture (Phase 5) ─────────
    // Agent-related feedback reuses this table instead of a duplicate
    // "agentFeedback" table. Optional + additive: existing rows unaffected.
    agentId: v.optional(v.string()),        // agentDirectory.agentKey
    executionId: v.optional(v.id("agentExecutions")),
    evaluationId: v.optional(v.id("agentEvaluations")),
    category: v.optional(v.string()),       // 'draft_quality' | 'knowledge' | 'retrieval' | 'behaviour' | 'other'
  }).index("by_firm", ["firmId"])
    .index("by_status", ["status"])
    .index("by_timestamp", ["timestamp"])
    .index("by_user_id", ["userId"])
    .index("by_firm_agent", ["firmId", "agentId"]),

  // ─── EMAIL DELIVERIES (central email architecture, 2026-12-22) ─────────
  // One row per outbound transactional send attempt through the central
  // adapter (internal.communications.sendEmailCore). Success AND failure are
  // recorded so a provider outage is visible, never silent — email is
  // best-effort/secondary for receipts and reminders, and the founder
  // Settings → Environment panel reads recent failures from here.
  // `key` carries the caller-supplied idempotency key: a retry/duplicate
  // send with the same key returns the FIRST result instead of double-sending.
  email_deliveries: defineTable({
    key: v.optional(v.string()),
    firmId: v.optional(v.string()),
    provider: v.string(),            // 'brevo' | 'woosh' (adapter seam)
    to: v.string(),                  // recipient address (delivery audit)
    subject: v.optional(v.string()),
    status: v.string(),              // 'sent' | 'failed'
    messageId: v.optional(v.string()),
    error: v.optional(v.string()),   // provider error, truncated — never message bodies
    attempts: v.optional(v.number()),
    createdAt: v.number(),
    // ─── 2026-12-24 monitoring round (all optional — additive, never a body
    // or a secret): the caller-declared message category, the sender
    // identity used, the auditable provider-selection reason, the
    // provider's OWN submission status (verbatim), the submission
    // timestamp, and the RECORDED Brevo fallback fields for a
    // woosh-selected category that could not ride Woosh.
    category: v.optional(v.string()),
    senderEmail: v.optional(v.string()),
    deliveryStatus: v.optional(v.string()),  // queued | provider_accepted | failed | bounced | rejected
    providerStatus: v.optional(v.string()),  // the provider's own status verbatim
    submittedAt: v.optional(v.number()),
    selectionReason: v.optional(v.string()),
    fallbackFrom: v.optional(v.string()),
    fallbackReason: v.optional(v.string()),
  }).index("by_key", ["key"])
    .index("by_created", ["createdAt"])
    // 2026-12-24 monitoring round: the signed Woosh webhook annotates a
    // delivery row by the provider's message id — seek, never scan.
    .index("by_message_id", ["messageId"]),


  // ─── ORGANIZATION PAYOUT DETAILS ───────────────────────────────────
  // Single source of truth for PracticePro Systems Limited's corporate
  // bank account. Used by all manual bank transfer checkouts across
  // Vega, Atrium, Komplete, and add-on purchases.
  // Managed exclusively by the Founder App.
  organization_payout_details: defineTable({
    corporateName: v.string(),         // "PracticePro Systems Limited"
    bankName: v.string(),              // e.g. "Providus Bank"
    accountNumber: v.string(),         // 10-digit NUBAN
    accountName: v.string(),           // verified corporate holder name
    isActive: v.boolean(),
    // Founder-set transfer context (2026-12-16). currency: the receiving
    // account's denomination — plan prices are Naira-denominated, so 'NGN'
    // is the default and 'USD' marks a domiciliary account. billingNotes:
    // free-text instructions shown to payers under the account details at
    // checkout (e.g. "Include your workspace name as the transfer narration").
    currency: v.optional(v.string()),  // 'NGN' (default) | 'USD'
    billingNotes: v.optional(v.string()),
    updatedBy: v.string(),             // founder email
    updatedAt: v.number(),
  }).index("by_active", ["isActive"]),

  // Feature flags — per-firm gating of features without a full deploy
  feature_flags: defineTable({
    firmId: v.string(),
    flagKey: v.string(),        // e.g. 'beta_ai_features', 'new_pricing_tier'
    enabled: v.boolean(),
    setBy: v.optional(v.string()), // founder email who set it
    setAt: v.optional(v.number()),
  }).index("by_firm", ["firmId"])
    .index("by_firm_flag", ["firmId", "flagKey"]),

  legal_modules: defineTable({
    moduleKey: v.string(),
    name: v.string(),
    shortName: v.string(),
    category: v.string(),
    jurisdiction: v.string(),
    authority: v.string(),
    version: v.optional(v.string()),
    description: v.optional(v.string()),
    coverageAreas: v.array(v.string()),
    primaryMatterTypes: v.array(v.string()),
    status: v.string(),
    isBundled: v.boolean(),
    lastUpdated: v.optional(v.string()),
    pricingType: v.optional(v.string()),
    priceAmount: v.optional(v.number()),
    currency: v.optional(v.string()),
    billingInterval: v.optional(v.string()),
  })
  .index("by_moduleKey", ["moduleKey"])
  .index("by_category", ["category"])
  .index("by_status", ["status"]),

  statutes: defineTable({
    moduleKey: v.string(),
    title: v.string(),
    year: v.optional(v.number()),
    chapter: v.optional(v.string()),
    documentType: v.optional(v.string()),
    court: v.optional(v.string()),
    parties: v.optional(v.string()),
    suitNumber: v.optional(v.string()),
    dateOfDelivery: v.optional(v.string()),
    fullText: v.optional(v.string()),
    summary: v.optional(v.string()),
    citation: v.optional(v.string()),
    tags: v.array(v.string()),
    sourceUrl: v.optional(v.string()),
    embedding: v.optional(v.array(v.number())),
  })
  .index("by_moduleKey", ["moduleKey"])
  .vectorIndex("by_embedding", {
    vectorField: "embedding",
    dimensions: 768,
    filterFields: ["moduleKey"],
  }),

  firm_licenses: defineTable({
    firmId: v.string(),
    moduleKey: v.string(),
    isActive: v.boolean(),
    plan: v.string(),
    grantedAt: v.string(),
    revokedAt: v.optional(v.string()),
    expiresAt: v.optional(v.string()),
  })
  // NOTE (2026-09-23): this table's firm index is named "by_firmId", NOT
  // "by_firm" like every other table — getFirmData's fetchByFirm used
  // withIndex("by_firm") on firm_licenses, which threw on EVERY data load
  // ("[getFirmData] Index failure for firm_licenses") and fell back to a
  // take(1000) full scan (silently dropping licenses past the 1000th row).
  // fetchByFirm now maps this table to its real index name.
  .index("by_firmId", ["firmId"])
  .index("by_moduleKey", ["moduleKey"])
  .index("by_firmId_moduleKey", ["firmId", "moduleKey"]),

  // ─────────────────────────────────────────────────────────────────────────────
  // LEGAL KNOWLEDGE ENGINE — rules & forms of Nigerian legal institutions.
  // Hierarchy: institutions → instruments (versioned rules sets / form
  // schedules) → instrument_provisions (rule-level content, embedded for
  // retrieval) / court_forms (form-level content, embedded for retrieval).
  // instrument_changes is the amendment-tracking log ("know when rules and
  // forms change") — entries land pending_review and are confirmed by a
  // Founder, then surfaced to licensed firms.
  // ─────────────────────────────────────────────────────────────────────────────
  institutions: defineTable({
    key: v.string(),                    // "lagos_judiciary", "fhc", "cac"
    name: v.string(),                   // "Lagos State Judiciary"
    type: v.string(),                   // court | tribunal | registry | regulator
    level: v.string(),                  // federal | state | fct
    jurisdictionKey: v.optional(v.string()), // matches JURISDICTION_REGISTRY keys
    divisions: v.array(v.string()),
    website: v.optional(v.string()),
    notes: v.optional(v.string()),
    // deep: provisions + forms seeded; instruments: rules cited, content
    // pending; listed: institution known, instruments pending.
    coverageTier: v.string(),
  })
  .index("by_key", ["key"])
  .index("by_jurisdiction", ["jurisdictionKey"])
  .index("by_type", ["type"]),

  instruments: defineTable({
    key: v.string(),                    // "lagos_hc_cpr_2019"
    institutionKey: v.string(),
    title: v.string(),
    kind: v.string(),                   // rules | practice_direction | forms_schedule | statute | guide
    year: v.optional(v.number()),
    versionLabel: v.optional(v.string()),
    status: v.string(),                 // in_force | repealed | superseded | monitor
    effectiveDate: v.optional(v.string()),
    supersedes: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    summary: v.optional(v.string()),
    // as-at stamp: last time a Founder confirmed this instrument's text is current.
    lastVerifiedAt: v.optional(v.string()),
    // coverage counters, maintained by the seed + index builder (for the
    // coverage manifest without per-instrument table scans).
    provisionCount: v.optional(v.number()),
    formCount: v.optional(v.number()),
  })
  .index("by_key", ["key"])
  .index("by_institution", ["institutionKey"])
  .index("by_status", ["status"]),

  instrument_provisions: defineTable({
    instrumentKey: v.string(),
    ref: v.string(),                    // "Order 3", "s. 251 CFRN", "Practice Guide: …"
    heading: v.string(),
    textType: v.string(),               // verbatim | summary | practice_note
    text: v.string(),
    tags: v.array(v.string()),
    jurisdictionKey: v.optional(v.string()),
    // founder_reviewed = a Founder confirmed the content against the source;
    // needs_review = AI-authored summary pending verification.
    verificationStatus: v.optional(v.string()),
    // set to false at seed, flipped true by the client-side index builder —
    // lets the builder find un-indexed rows and the manifest report index status.
    embedded: v.optional(v.boolean()),
    embedding: v.optional(v.array(v.number())),
  })
  .index("by_instrument", ["instrumentKey"])
  .index("by_jurisdiction", ["jurisdictionKey"])
  .index("by_embedded", ["embedded"])
  .vectorIndex("by_embedding", {
    vectorField: "embedding",
    dimensions: 768,
    filterFields: ["instrumentKey", "jurisdictionKey"],
  }),

  court_forms: defineTable({
    institutionKey: v.string(),
    instrumentKey: v.optional(v.string()),
    formNumber: v.string(),             // "Form 1", "CAC 1.1" ("" when pending verification)
    title: v.string(),
    purpose: v.optional(v.string()),
    fee: v.optional(v.string()),        // descriptive filing fee, as-at stamped
    statutoryRef: v.optional(v.string()),
    contentMarkdown: v.optional(v.string()),
    fields: v.array(v.string()),
    versionLabel: v.optional(v.string()),
    effectiveDate: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    verificationStatus: v.optional(v.string()),
    tags: v.array(v.string()),
    jurisdictionKey: v.optional(v.string()),
    // same index-builder contract as instrument_provisions.embedded
    embedded: v.optional(v.boolean()),
    embedding: v.optional(v.array(v.number())),
  })
  .index("by_institution", ["institutionKey"])
  .index("by_instrument", ["instrumentKey"])
  .index("by_jurisdiction", ["jurisdictionKey"])
  .index("by_embedded", ["embedded"])
  .vectorIndex("by_embedding", {
    vectorField: "embedding",
    dimensions: 768,
    filterFields: ["institutionKey", "jurisdictionKey"],
  }),

  instrument_changes: defineTable({
    instrumentKey: v.string(),
    changeType: v.string(),             // amendment | new_edition | fee_change | practice_direction | form_revision
    summary: v.string(),
    detail: v.optional(v.string()),
    effectiveDate: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    confidence: v.string(),             // verified | monitoring | reported
    status: v.string(),                 // pending_review | confirmed | dismissed
    detectedAt: v.number(),
    reviewedBy: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
  })
  .index("by_instrument", ["instrumentKey"])
  .index("by_status", ["status"])
  .index("by_detected", ["detectedAt"]),

  ledger_entries: defineTable({
    firmId: v.string(),
    propertyId: v.optional(v.string()),
    unitId: v.string(),
    tenantId: v.optional(v.string()),
    amount: v.number(),
    // EXTENSIBLE CHARGES (Task 51): widened from a 5-value union to a free
    // string validated at write time against the firm's charge_types registry
    // (system types always valid; custom types must be active registry
    // entries). Existing rows keep their literal values — a pure widening.
    type: v.string(),
    status: v.union(v.literal("pending"), v.literal("cleared"), v.literal("defaulted")),
    timestamp: v.number(),
    paymentRef: v.optional(v.string()),
    channel: v.optional(v.string()),
    txHash: v.string(), 
    description: v.optional(v.string()),
    period: v.optional(v.string()), 
    // IDEMPOTENCY (Phase 3): client-generated key (uuid) so a retried
    // markChargeAsPaid doesn't double-count revenue. Deduped via
    // by_idempotency index before any write.
    idempotencyKey: v.optional(v.string()),
    // ─── FINANCIAL RECORD LIFECYCLE (2026-09-14, accounting-integrity
    //     round) ─────────────────────────────────────────────────────
    // International bookkeeping norm: booked financial records are never
    // deleted or silently edited — corrections happen via VOID (with a
    // reason + audit trail) and test noise is quarantined as TEST, both
    // excluded from every aggregate. Absent/"active" = business as usual
    // (existing rows need no migration).
    recordStatus: v.optional(v.string()),   // 'voided' | 'test' (absent = active)
    voidedAt: v.optional(v.number()),
    voidedByEmail: v.optional(v.string()),
    voidReason: v.optional(v.string()),
    auditId: v.optional(v.string()),        // financial_audit_log row id for the LAST lifecycle action
  })
    .index("by_firm", ["firmId"])
    .index("by_unit", ["unitId"])
    .index("by_status", ["status"])
    .index("by_timestamp", ["timestamp"])
    .index("by_firm_unit", ["firmId", "unitId"])
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_record_status", ["recordStatus"]),

  // ─── Financial Audit Log (2026-09-14, accounting-integrity round) ─────────
  // APPEND-ONLY by convention and ENFORCED: the generic updateItem/deleteItem
  // mutations refuse to touch this table (see myFunctions.ts FINANCIAL_TABLES
  // fence), and no mutation in the codebase ever patches or deletes a row.
  //
  // WHY: every financial lifecycle action (void, reinstate, mark-test,
  // audited edit, audited delete) must leave an immutable who/when/why with
  // the BEFORE-state snapshot — the forensic trail international
  // bookkeeping standards expect. The pre-existing audit_logs table was
  // consent-scoped; money gets its own, hard-fenced ledger.
  financial_audit_log: defineTable({
    firmId: v.string(),
    tableName: v.string(),          // 'ledger_entries' | 'invoices' | 'trust_transactions' | …
    recordId: v.string(),           // target row id (Convex id or custom id)
    action: v.string(),             // 'void' | 'reinstate' | 'mark_test' | 'unmark_test' | 'edit' | 'delete'
    actorEmail: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
    reason: v.string(),             // REQUIRED — no unexplained financial mutations
    beforeState: v.optional(v.any()), // full JSON snapshot of the row pre-change
    afterState: v.optional(v.any()),  // snapshot post-change (void/edit)
    metadata: v.optional(v.any()),    // e.g. { source: 'ledger_manager', bulkCount }
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_table_record", ["tableName", "recordId"])
    .index("by_firm_created", ["firmId", "createdAt"]),

  // ─── Financial Counters (ROUND B, M8 — server-side sequential numbering) ──
  // Per-firm monotonic counters for financial document numbers. The receipt
  // number previously came from the CLIENT: CollectRentModal stamped
  // `REC-{timestamp}-{random}` (collisions possible, no sequence) while
  // invoiceHelpers counted existing rows client-side (two same-second
  // creations both compute N+1 — duplicate numbers, no uniqueness anywhere).
  // Server-side, the counter row is read-modify-written inside the booking
  // transaction: Convex's serializable isolation makes two concurrent
  // collects conflict on the same row, so one retries and gets the next
  // number — sequential AND unique by construction.
  financial_counters: defineTable({
    firmId: v.string(),
    // 'receipts' | 'invoices' (invoice numbering can migrate here later)
    scope: v.string(),
    value: v.number(),                       // last issued number (1-based)
    updatedAt: v.number(),
  })
    .index("by_firm_scope", ["firmId", "scope"]),

  // ─── Receipts (P0 financial-integrity round, 2026-12-19) ─────────────────
  // THE authoritative receipt registry for SC/MV portal receipts. Before this
  // table a "receipt" was only a client-minted string (`RC-{epoch6}-{index}`)
  // stamped into properties.rentalDetails JSON — no uniqueness, no lifecycle,
  // no dedup, and the Quick Payment Drawer could mint a second number for the
  // same payment with a second click (the Peter Furlong incident:
  // RC-520152-4 + RC-537025-4, both January 2026, ₦40,000 each).
  //
  // Every issuance (auto + manual) now goes through receipts.issueReceipt:
  // one transaction mints the number from financial_counters scope
  // 'portal_receipts', checks the idempotency key + active-receipt guards,
  // persists THIS row, stamps the period rows, writes the portal message and
  // the audit trail. Same operation replayed → the original receipt row is
  // returned, never a second document.
  //
  // Lifecycle (brief §6): ISSUED → VOID (reason + audit) / SUPERSEDED
  // (reissue) / REVERSED (payment reversal). Nothing is ever deleted.
  receipts: defineTable({
    firmId: v.string(),
    propertyId: v.string(),                  // properties row (custom id)
    unitId: v.optional(v.string()),          // portal unit id (conversation routing)
    unitName: v.optional(v.string()),
    // 'SC' | 'MV' — the billing rail this receipt documents.
    chargeType: v.string(),
    // ATRIUM SHORTLET: optional reservation link for guest receipts.
    shortletReservationId: v.optional(v.string()),
    chargeTypeLabel: v.string(),             // "Service Charge" | "Minimum Vend"
    billingPeriod: v.string(),               // "January 2026" (display)
    /** Billing-period indexes covered (advance receipts cover N indexes). */
    periodIndexes: v.array(v.number()),
    anchorIndex: v.number(),
    amount: v.number(),
    settlementMethod: v.string(),            // "Paid On Time" | "Paid Late" | "Advance Payment (…)" | "Manual"
    paymentDate: v.string(),                 // ISO date
    receiptNumber: v.string(),
    /** The stable operation identity — see deriveReceiptIdempotencyKey. */
    idempotencyKey: v.string(),
    /** Explicit client request id (uuid) for retry-safe additional receipts. */
    clientRequestId: v.optional(v.string()),
    status: v.union(v.literal("ISSUED"), v.literal("VOID"), v.literal("SUPERSEDED"), v.literal("REVERSED")),
    issuedBy: v.optional(v.string()),        // staff name
    issuedByEmail: v.optional(v.string()),   // staff email
    channel: v.optional(v.string()),         // 'auto' | 'manual'
    portalMessageId: v.optional(v.string()), // portal_messages row delivered to the resident
    conversationId: v.optional(v.string()),
    // Lifecycle forensics — never overwritten, only appended via new states.
    voidReason: v.optional(v.string()),
    voidedAt: v.optional(v.number()),
    voidedByEmail: v.optional(v.string()),
    replacesReceiptId: v.optional(v.string()),   // SUPERSEDED/REISSUE link
    replacedByReceiptId: v.optional(v.string()),
    linkedPaymentRef: v.optional(v.string()),    // what this receipt documents
    additionalReason: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"])
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_receipt_number", ["receiptNumber"])
    .index("by_firm_property_charge", ["firmId", "propertyId", "chargeType"]),

  // ─── Financial Reconciliation Reports (ROUND B — the reconciliation cron) ──
  // One row per run of financialIntegrity.runFinancialReconciliation (daily
  // cron + on-demand). The checker joins ledger_entries ↔ service_charges ↔
  // wallet_transactions ↔ payment_proofs and proves every post-Round-B money
  // movement is booked exactly once. `ok` is the green/red gate; pre-Round-B
  // rows that predate the fixes are counted in separate `legacy*` buckets so
  // historical data never reds a healthy deployment.
  financial_reconciliation_reports: defineTable({
    ranAt: v.number(),
    ok: v.boolean(),
    // Structural gaps that indicate money moved without a ledger row (or a
    // booked row lost its source): post-cutoff only — these are FAILURES.
    walletDebitsWithoutLedger: v.number(),
    approvedProofsUnbooked: v.number(),
    // Invariant violations in freshly written rows — FAILURES.
    invalidAmountRows: v.number(),
    duplicateIdempotencyKeys: v.number(),
    duplicateReceiptNumbers: v.number(),
    // Informational: wallet stored balances that no longer equal the sum of
    // their transaction rows (legacy manual patches pre-Round-B). Reported
    // for staff follow-up; does not fail the run by itself.
    balanceDriftWallets: v.number(),
    // ─── ROUND F (Wave F2): the unallocated work queues, reported by the
    // daily checker so the reconciliation console always has the current
    // shape even before anyone opens it. INFORMATIONAL — a non-empty queue
    // is work waiting, not a broken invariant (that's what ok means).
    unmatchedSettledProofs: v.optional(v.number()),
    creditsWaiting: v.optional(v.number()),
    // Pre-Round-B rows lacking the new links — expected on upgraded data,
    // informational only.
    legacyWalletDebits: v.number(),
    legacyApprovedProofs: v.number(),
    firmsAffected: v.array(v.string()),
    details: v.optional(v.any()),            // bounded sample of offending row ids per check
  })
    .index("by_ran_at", ["ranAt"]),

  // ─── ROUND F (Wave F2): reconciliation matches ───────────────────────
  // One row per staff match action: a settled payment proof (money already
  // booked to the ledger by the H1 settlement) tied to the service charge it
  // was paying. The match moves NO money — the proof's ledger row already
  // booked it; the match only settles the CHARGE's state (the same state
  // math the settlement-time linkage uses) and records the join.
  //
  // Reversible by design: reverseMatch restores the charge to the exact
  // pre-match state from the stored before-snapshot (the same forensic
  // pattern as reinstateLedgerEntry — faithful, never guessed) and re-opens
  // the proof in the unallocated queue. Every action is audited in
  // financial_audit_log; the money itself is never rewritten.
  reconciliation_matches: defineTable({
    firmId: v.string(),
    // The settled proof (its ledger row booked the money at settlement).
    proofId: v.string(),
    ledgerEntryId: v.optional(v.string()),
    matchedAmount: v.number(),
    // The obligation the payment was matched to.
    chargeId: v.string(),
    // Full pre-match snapshot of the charge row — the reversal restores
    // from THIS, exactly (no recomputation, no drift).
    chargeBefore: v.optional(v.any()),
    // Who/when/why (the reason is REQUIRED — the same audit contract as
    // every financial lifecycle action).
    matchedBy: v.optional(v.string()),
    matchedAt: v.number(),
    reason: v.string(),
    // 'active' | 'reversed'
    status: v.string(),
    reversedAt: v.optional(v.number()),
    reversedBy: v.optional(v.string()),
    reversalReason: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_proof", ["proofId"])
    .index("by_charge", ["chargeId"])
    .index("by_status", ["status"]),

  service_charges: defineTable({
    firmId: v.string(),
    unitId: v.string(),
    tenantId: v.optional(v.string()),
    // EXTENSIBLE CHARGES (Task 51): same registry-validated widening as
    // ledger_entries.type — "Diesel"/"Security"/"Cleaning"/"Water"/"Other"
    // remain valid system categories; firms may define their own.
    category: v.string(),
    amount: v.number(),
    cycle: v.union(v.literal("Monthly"), v.literal("Quarterly"), v.literal("Bi-Annually"), v.literal("Annually")),
    nextDueDate: v.number(), 
    lastPaidDate: v.optional(v.number()),
    isDefaulter: v.boolean(),
    daysOverdue: v.optional(v.number()),
    penaltyApplied: v.optional(v.boolean()),
    notes: v.optional(v.string()),
    // Granular payment status (replaces simple boolean)
    serviceChargeStatus: v.optional(v.union(
      v.literal("PAID_FULLY"),
      v.literal("PARTIALLY_PAID"),
      v.literal("UNPAID"),
    )),
    // ─── PHASE 5 additive stamps (owner-approved design, 2026-12-18) ──
    // Which plan/version produced this demand, and (for add-ons) which
    // add-on the row IS. Rows created before Phase 5 never carry these —
    // every reader treats absence as "legacy per-unit fields rule".
    planId: v.optional(v.string()),
    snapshotVersion: v.optional(v.number()),
    addonId: v.optional(v.string()),
    addonName: v.optional(v.string()),
    demandEffectiveFrom: v.optional(v.number()),
    componentsSnapshot: v.optional(v.array(v.object({
      label: v.string(),
      amount: v.optional(v.number()),
    }))),
    // ATRIUM §3 — consolidated demand + utility stamps (additive; never
    // written by the legacy per-component path). demandKey is the PER-PERIOD
    // dedupe identity ("sc:{firm}:{unitKey}:{period}") — one demand row per
    // unit per billing period, so a retried writer can never double-bill.
    // billingPeriod is the human label ("January 2026"). The utility fields
    // carry the tariff/reading provenance of a metered or flat utility
    // demand — utilities are billed OUTSIDE the standard bundle (§3.3).
    demandKey: v.optional(v.string()),
    billingPeriod: v.optional(v.string()),
    utilityKind: v.optional(v.string()),
    tariffId: v.optional(v.string()),
    tariffVersion: v.optional(v.number()),
    consumptionSnapshot: v.optional(v.any()),
    // Outstanding balance when PARTIALLY_PAID
    outstandingBalance: v.optional(v.number()),
    // Amount paid so far in current cycle
    amountPaidThisCycle: v.optional(v.number()),
    // Last reset timestamp (monthly reset cron)
    lastResetAt: v.optional(v.number()),
    // Whether this is a minimum vend charge
    isMinimumVend: v.optional(v.boolean()),
    // ─── Reminder Guardrails ─────────────────────────────
    // Consecutive days a reminder has been sent without engagement
    consecutiveReminderCount: v.optional(v.number()),
    // Timestamp of last reminder sent for this charge
    lastReminderSentAt: v.optional(v.number()),
    // Per-unit mute toggle — admin can silence reminders for this unit/tenant
    remindersMuted: v.optional(v.boolean()),
    // Auto-paused by cool-off mechanism after max consecutive reminders
    remindersPaused: v.optional(v.boolean()),
    // ─── ROUND B (M5, overpayment credit carry-forward) ───────────────────
    // When a tenant pays MORE than the cycle amount (markChargeAsPaid with
    // paidAmount > outstanding), the excess is recorded here instead of
    // silently vanishing. The next cycle reset (and the overdue flagger)
    // consume it: outstanding = max(0, amount - creditCarriedForward).
    creditCarriedForward: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_unit", ["unitId"])
    .index("by_defaulter", ["isDefaulter"])
    .index("by_next_due", ["nextDueDate"])
    .index("by_firm_defaulter", ["firmId", "isDefaulter"])
    .index("by_status", ["serviceChargeStatus"])
    .index("by_firm_status", ["firmId", "serviceChargeStatus"])
    .index("by_reminders_paused", ["remindersPaused"])
    // ATRIUM §3: per-period demand identity — the consolidated-demand and
    // utility writers look up by (firmId, demandKey) so a replayed write
    // patches the original demand instead of creating a duplicate.
    .index("by_firm_demand", ["firmId", "demandKey"]),

  // ─── PHASE 5: SERVICE CHARGE PLANS & OPTIONAL ADD-ONS ────────────────
  // Owner-approved design (2026-12-18): NEW firm-scoped additive tables —
  // extending coreServices (booleans only) cannot carry amounts, breakdowns
  // or effective dating. All additive; no existing table rewritten; the
  // tenancy ledger untouched. Empty plan data falls back to today's
  // behaviour (plan absent ⇒ the per-unit serviceCharge fields rule).
  // The STANDARD bundle for one property. Components may be a descriptive
  // list (no amounts) OR itemised (every component carries an amount) —
  // itemised components must reconcile to the total, never fabricated.
  service_charge_plans: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    name: v.string(),
    components: v.optional(v.array(v.object({
      label: v.string(),
      amount: v.optional(v.number()),
    }))),
    billingFrequency: v.union(
      v.literal("Monthly"), v.literal("Quarterly"),
      v.literal("Bi-Annually"), v.literal("Annually"),
    ),
    amount: v.optional(v.number()),
    // 'flat' — the plan's amount feeds every unit's standard demand;
    // 'unit_override' — units keep their own resolved amounts (the existing
    // resolveServiceCharge semantics; "0 is a real value").
    allocationMethod: v.union(v.literal("flat"), v.literal("unit_override")),
    effectiveFrom: v.optional(v.number()),
    effectiveTo: v.optional(v.number()),
    active: v.boolean(),
    // Bumped on every edit; demands snapshot the version they were billed
    // under — a tariff change NEVER rewrites historical demands.
    version: v.number(),
    // ATRIUM §3.1/§3.2 — the estate's billing arrangement for the STANDARD
    // bundle: 'per_component' (legacy: one demand row per shared-service
    // category) or 'consolidated' (one demand per unit per billing period
    // carrying the full component breakdown). Absent on legacy plans =
    // per_component; nothing is migrated.
    demandMode: v.optional(v.union(
      v.literal("per_component"), v.literal("consolidated"),
    )),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_property", ["firmId", "propertyId"]),

  // The optional add-on catalogue for one property.
  service_charge_addons: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    amount: v.number(),
    frequency: v.union(
      v.literal("Monthly"), v.literal("Quarterly"),
      v.literal("Bi-Annually"), v.literal("Annually"),
    ),
    available: v.boolean(),
    effectiveFrom: v.optional(v.number()),
    effectiveTo: v.optional(v.number()),
    eligibility: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_property", ["firmId", "propertyId"]),

  // A unit's opt-in/opt-out state for one add-on, with consent metadata and
  // effective dating — no backdating without an audit trail.
  unit_addon_selections: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    addonId: v.string(),
    unitKey: v.string(),        // canonical unit identity (the tenancy-ledger key shape)
    unitLabel: v.optional(v.string()),
    status: v.union(
      v.literal("pending"), v.literal("active"),
      v.literal("opted_out"), v.literal("cancelled"),
    ),
    effectiveFrom: v.number(),
    agreedAmount: v.optional(v.number()),   // unit-level override (0 is a real value)
    consentedAt: v.optional(v.string()),    // ISO — the audit trail
    consentedBy: v.optional(v.string()),
    notes: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_addon", ["firmId", "addonId"])
    .index("by_firm_unit_key", ["firmId", "unitKey"]),

  // ─── ATRIUM §3.3 — UTILITY BILLING (separately configured, never part of
  // the standard service-charge bundle). Three additive records: the tariff
  // (how a utility is charged), the meter (what measures it) and the
  // reading (what was measured). Billing lands in service_charges with
  // utility/tariff provenance stamps — utilities ride the SAME obligation,
  // payment and receipt rails as every other estate charge; this is NOT a
  // parallel billing system. Tariffs are effective-dated + versioned (the
  // plan pattern): a demand snapshots the tariff version it was billed
  // under. NOTHING is invented — metered amounts derive from recorded
  // readings only; a unit without a reading for the period is skipped, not
  // estimated.
  utility_tariffs: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    utilityKind: v.string(),      // 'electricity' | 'water' | 'other'
    label: v.string(),
    chargeMode: v.union(v.literal("metered"), v.literal("flat"), v.literal("allocation")),
    // metered: per consumed unit (kWh / litres…), integer kobo for exactness
    unitRateKobo: v.optional(v.number()),
    // flat: the per-unit flat amount per period (kobo). allocation: the
    // POOL to distribute across units for the period (kobo).
    flatAmountKobo: v.optional(v.number()),
    allocationBasis: v.optional(v.union(
      v.literal("equal"), v.literal("unit_size"), v.literal("occupancy"),
    )),
    cycle: v.union(
      v.literal("Monthly"), v.literal("Quarterly"),
      v.literal("Bi-Annually"), v.literal("Annually"),
    ),
    effectiveFrom: v.optional(v.number()),
    effectiveTo: v.optional(v.number()),
    active: v.boolean(),
    version: v.number(),
    notes: v.optional(v.string()),
    createdBy: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_property", ["firmId", "propertyId"]),

  utility_meters: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    unitKey: v.string(),          // canonical unit identity (tenancy-ledger shape)
    unitLabel: v.optional(v.string()),
    utilityKind: v.string(),      // 'electricity' | 'water' | 'other'
    meterNumber: v.optional(v.string()),
    label: v.optional(v.string()),
    active: v.boolean(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_property", ["firmId", "propertyId"])
    .index("by_firm_unit_key", ["firmId", "unitKey"]),

  utility_meter_readings: defineTable({
    firmId: v.string(),
    meterId: v.string(),
    periodKey: v.string(),        // 'YYYY-MM' — the billing period the reading closes
    previousValue: v.number(),    // meter units (kWh / litres…)
    currentValue: v.number(),
    consumption: v.number(),      // currentValue − previousValue (≥ 0)
    readDate: v.string(),         // ISO — when the meter was read
    readByEmail: v.optional(v.string()),
    notes: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_meter", ["meterId"])
    .index("by_meter_period", ["meterId", "periodKey"]),

  // ─────────────────────────────────────────────────────────────────────────────
  // CHARGE TYPE REGISTRY (Task 51) — firm-scoped, extensible charge types so
  // users can add new charges (diesel levy, waste management, insurance…) and
  // track them exactly like the pre-existing system types. System types are
  // seeded lazily on first read; `kind` separates ledger entry types from
  // service-charge categories so one registry serves both charge surfaces.
  // ─────────────────────────────────────────────────────────────────────────────
  charge_types: defineTable({
    firmId: v.string(),
    key: v.string(),                  // slug: "diesel_levy" (unique per firm)
    label: v.string(),                // "Diesel Levy"
    kind: v.string(),                 // ledger | service
    category: v.string(),             // billing | statutory | utility | service | penalty | deposit | other
    defaultCycle: v.optional(v.string()),   // Monthly | Quarterly | Annually | One-off
    defaultAmount: v.optional(v.number()),
    isSystem: v.boolean(),
    participatesInDunning: v.boolean(),     // reminder ladders / arrears chasing
    refundable: v.boolean(),                // deposit-like
    status: v.string(),                     // active | archived
    createdBy: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_kind", ["firmId", "kind"])
    .index("by_firm_key", ["firmId", "key"]),

  // ─── PROPERTY USE-RELATIONSHIP ONTOLOGY (Task 52, mirrors charge_types) ──
  // Firm-scoped, extensible registry of property-use relationship kinds.
  // The 16 SYSTEM types (convex/propertyRelationships.ts) cover the Nigerian
  // land-law ontology (tenancy, sublease, license, easement, mortgages,
  // customary tenancy/pledge, caretaker, co-ownership, sale-pending,
  // assignment, trust, management agency); firms add custom kinds through
  // the SAME machinery and they flow through tracking, consent and ledger
  // linkage identically. Mirrored in src/utils/relationshipTypes.ts.
  relationship_types: defineTable({
    firmId: v.string(),
    key: v.string(),                  // slug: "church_lease" (unique per firm)
    label: v.string(),                // "Church Lease (Sunday use)"
    legalNature: v.optional(v.string()),    // estate_in_land | license | servitude | security_interest | co_ownership | transactional | management
    grantorRole: v.optional(v.string()),    // "Landlord"
    granteeRole: v.optional(v.string()),    // "Tenant"
    requiresGovernorConsent: v.optional(v.boolean()), // LUA s.22 alienation flag
    drivesRentLedger: v.optional(v.boolean()),        // rent/renewal tracking applies
    lawBasis: v.optional(v.string()),       // short note on the legal basis
    status: v.string(),                     // active | archived
    createdBy: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_key", ["firmId", "key"]),

  // Concrete property-use relationships tracked like tenancies: parties,
  // lifecycle, consideration, Governor's consent (LUA s.22) and document
  // links. Existing tenancies/units are NOT migrated — they import
  // on demand (importTenanciesAsRelationships) so firms opt in.
  property_relationships: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    unitId: v.optional(v.string()),          // optional unit scoping
    typeKey: v.string(),                     // registry-validated relationship kind
    status: v.string(),                      // pending | active | expired | terminated | disputed | redeemed
    grantorContactId: v.optional(v.string()), // owner-side party (contact link)
    granteeContactId: v.optional(v.string()), // right-holder/occupier-side party
    grantorName: v.optional(v.string()),     // free text when not a contact
    granteeName: v.optional(v.string()),
    startDate: v.optional(v.string()),       // ISO
    endDate: v.optional(v.string()),         // ISO; end of term / redemption date
    considerationAmount: v.optional(v.number()), // rent, license fee, loan amount
    considerationFrequency: v.optional(v.string()), // one_off | monthly | quarterly | bi_annually | annually
    drivesRentLedger: v.optional(v.boolean()),     // default inherited from the type
    consentStatus: v.optional(v.string()),   // not_required | not_applied | applied | approved | rejected
    consentReference: v.optional(v.string()), // consent application/file number
    documentId: v.optional(v.string()),      // deed / agreement in documents
    matterId: v.optional(v.string()),        // linked matter
    notes: v.optional(v.string()),
    source: v.optional(v.string()),          // manual | imported_tenancy | imported_unit
    createdAt: v.optional(v.string()),
    updatedAt: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_type", ["firmId", "typeKey"])
    .index("by_contact", ["grantorContactId"])
    .index("by_grantee_contact", ["granteeContactId"]),

  leads_pipeline: defineTable({
    firmId: v.string(),
    unitId: v.string(),
    applicantName: v.string(),
    contactInfo: v.string(), 
    // R4.3 (2026-12-23): widened with "Lost" — a pipeline without a Lost
    // stage forces every dead lead through "Closed", which used to inflate
    // the conversion rate. Pure widening: existing rows are untouched.
    stage: v.union(
      v.literal("Inquiry"),
      v.literal("Vetted"),
      v.literal("Lease_Generated"),
      v.literal("Closed"),
      v.literal("Lost")
    ),
    // R4.3: the tenancy row created when the lead closed (canonical
    // allocateTenant call). Set ⇒ the conversion already happened; a retry
    // never books a second tenancy.
    tenancyId: nullableString,
    closedAt: nullableNumber,
    lostReason: nullableString,
    vettingScore: v.optional(v.number()), 
    proposedRent: v.optional(v.number()),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    convertedTenantId: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_unit", ["unitId"])
    .index("by_stage", ["stage"])
    .index("by_firm_stage", ["firmId", "stage"]),

  automation_logs: defineTable({
    firmId: v.string(),
    unitId: v.optional(v.string()),
    tenantId: v.optional(v.string()),
    // ROUND 49 (owner spec 2026-12-03): legal-matter linkage — every
    // outbound/inbound WhatsApp row for a MATTER (court reminders, post-court
    // client updates, filing/fee milestones) carries the matter id + title
    // snapshot so the Sent tab and the matter timeline read one audit trail.
    matterId: v.optional(v.string()),
    matterTitle: v.optional(v.string()),
    messageType: v.union(
      v.literal("custom"),
      v.literal("rent_reminder"),
      v.literal("late_notice"),
      v.literal("payment_receipt"),
      v.literal("service_charge_alert"),
      v.literal("access_restriction"),
      v.literal("penalty_notice"),
      v.literal("lease_renewal"),
      v.literal("welcome_note"),
      v.literal("promotion"),
      v.literal("vendor_update"),
      v.literal("general_announcement"),
      v.literal("maintenance_update"),
      // ROUND 49 — legal WhatsApp pipeline message types:
      // court_reminder: automated 7/3/1-day hearing reminders (scheduler);
      // court_update: post-court / adjournment / filing / fee-milestone
      // client updates (manual one-click sends + future automations).
      v.literal("court_reminder"),
      v.literal("court_update"),
      // ROUND 53 — lawyer calendar-event reminders (the 7/3/1 sendEvent-
      // Reminders scan in proactive.ts; logged alongside its WhatsApp send
      // exactly like court_reminder rows are).
      v.literal("event_reminder"),
      // ROUND 1 — C3: order-compliance deadline reminders (the 7/2/0-day
      // pre-deadline + overdue pass — sendOrderDeadlineReminders in
      // proactive.ts; logged exactly like court_reminder rows are).
      v.literal("order_deadline")
    ),
    // 'in-app' added 2026-09-08: ComposeModal's in-app channel previously
    // failed logAutomation validation (the union rejected it), so in-app
    // sends were counted as failures even though they WERE delivered.
    channel: v.union(v.literal("whatsapp"), v.literal("email"), v.literal("sms"), v.literal("portal"), v.literal("in-app")),
    recipient: v.string(), 
    messagePreview: v.optional(v.string()),
    messageContent: v.optional(v.string()),
    direction: v.optional(v.union(v.literal("outbound"), v.literal("inbound"))),
    senderName: v.optional(v.string()),
    sentAt: v.number(),
    status: v.union(v.literal("sent"), v.literal("failed"), v.literal("simulated"), v.literal("sending"), v.literal("logged"), v.literal("skipped")),
    errorMessage: v.optional(v.string()),
    // MAPPED failure reason (2026-09-12, Task 39/Item 1): the machine-
    // readable error class (see WHATSAPP_ERROR_CLASS_MESSAGES) — e.g.
    // "plan_upgrade_required" for Chakra's 402 billing gate. The UI shows
    // the mapped reason by default; the raw provider text above stays
    // behind the admin-only Details toggle.
    errorClass: v.optional(v.string()),
    messageId: v.optional(v.string()),
    // OWNER-VISIBILITY CC (owner report 2026-12-08): the firm owner/admin
    // email that also received this automated fallback copy — so the audit
    // trail shows exactly who saw what, and the Sent row is self-explaining.
    ccEmail: v.optional(v.string()),
    triggeredBy: v.optional(v.string()),
    // ── ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline chunk): why a
    // message was never sent (recipient_opted_out | outside_24h_window |
    // no_approved_template | no_email_for_fallback) and — when the Brevo
    // email fallback fired — which channel carried the message instead.
    // The Sent tab renders both directly on the row.
    skipReason: v.optional(v.string()),
    fallbackChannel: v.optional(v.string()),
    // MESSAGES UX FIX (2026-09-14): user asked to manage the Sent tab —
    // rows can be archived (hidden from the main list, restorable) or
    // hard-deleted. Archiving keeps the audit trail intact for compliance.
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_unit", ["unitId"])
    .index("by_tenant", ["tenantId"])
    .index("by_sentAt", ["sentAt"])
    .index("by_firm_type", ["firmId", "messageType"])
    .index("by_firm_channel", ["firmId", "channel"])
    // ROUND 49: matter-scoped audit trail reads (matter timeline / Sent tab
    // matter filters). Rows without a matterId simply never match.
    .index("by_matter", ["matterId"]),

  atrium_inbound_messages: defineTable({
    firmId: v.string(),
    unitId: v.optional(v.string()),
    tenantId: v.optional(v.string()),
    senderName: v.optional(v.string()),
    senderContact: v.string(), 
    channel: v.union(v.literal("whatsapp"), v.literal("email"), v.literal("sms"), v.literal("portal")),
    content: v.string(),
    mediaUrl: v.optional(v.string()), 
    mimeType: v.optional(v.string()), 
    receivedAt: v.number(),
    isRead: v.boolean(),
    aiAnalysis: v.optional(v.object({
      intent: v.string(), 
      sentiment: v.string(),
      suggestedReply: v.optional(v.string()),
    })),
  })
    .index("by_firm", ["firmId"])
    .index("by_unit", ["unitId"])
    .index("by_tenant", ["tenantId"])
    .index("by_receivedAt", ["receivedAt"])
    .index("by_firm_read", ["firmId", "isRead"])
    .index("by_firm_channel", ["firmId", "channel"]),

  index_checkpoints: defineTable({
    sessionId: v.string(),
    sourceFile: v.string(),
    lastProcessedFrame: v.number(),
    totalFrames: v.number(),
    cumulativeText: v.string(),
    metadataSnapshot: v.any(),
    completedFrameIds: v.array(v.string()),
    updatedAt: v.string(),
  }).index("by_sessionId", ["sessionId"]),

  module_usage_logs: defineTable({
    firmId: v.string(),
    moduleKey: v.string(),
    action: v.string(),
    sourceType: v.string(),
    loggedAt: v.string(),
    details: v.optional(v.any()),
  })
  .index("by_firmId", ["firmId"])
  .index("by_moduleKey", ["moduleKey"])
  .index("by_firmId_moduleKey", ["firmId", "moduleKey"])
  .index("by_loggedAt", ["loggedAt"]),

  aloa_documents: defineTable({
    sessionId: v.string(),
    firmId: v.optional(v.string()),
    fileName: v.string(),
    documentType: v.string(),
    totalPages: v.number(),
    totalChunks: v.number(),
    indexData: v.any(),
    processedAt: v.number(),
    status: v.string(),
    confidence: v.optional(v.number()),
    confidenceReasons: v.optional(v.array(v.string())),
    metadata: v.optional(v.any()),
    fullTextLength: v.optional(v.number()),
    fullText: v.optional(v.string()),
  })
  .index("by_sessionId", ["sessionId"])
  .index("by_firmId", ["firmId"])
  .index("by_processedAt", ["processedAt"]),
  // ─── Unauthenticated Sales Inquiries (public-facing Contact Sales drawer) ───
  // NO firmId — these come from anonymous visitors on the marketing site
  sales_inquiries: defineTable({
    email: v.string(),
    name: v.string(),
    companyName: v.optional(v.string()),
    message: v.string(),
    source: v.optional(v.string()),
    productInterest: v.optional(v.string()), // "Vega" | "Atrium" | "Komplete"
    status: v.union(
      v.literal("unread"),
      v.literal("contacted"),
      v.literal("qualified"),
      v.literal("converted"),
      v.literal("closed"),
      v.literal("spam"),
    ),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status", ["status"])
    .index("by_createdAt", ["createdAt"])
    .index("by_email", ["email"]),

  // ─── Service Request Types (admin-configurable catalog) ────────────────
  // Each firm defines its own menu of request types shown in the portal
  // (e.g., "Plumbing", "Electrical", "Document Review", "Meeting Request").
  // Portal users pick from this list when submitting a service request.
  // Falls back to a sensible default set if no firm-specific types exist.
  service_request_types: defineTable({
    firmId: v.string(),
    portalType: v.union(v.literal("resident"), v.literal("client")),
    key: v.string(),                        // stable identifier (slug), e.g. "plumbing"
    label: v.string(),                      // human label, e.g. "Plumbing"
    description: v.optional(v.string()),    // helper text shown under the label
    category: v.optional(v.string()),       // broad bucket: "maintenance" | "legal" | "administrative" | "billing" | "other"
    defaultPriority: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("urgent"))),
    icon: v.optional(v.string()),           // optional emoji or icon name for display
    isActive: v.boolean(),                  // admin can disable without deleting
    sortOrder: v.optional(v.number()),      // lower numbers appear first
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_portal", ["firmId", "portalType"])
    .index("by_firm_active", ["firmId", "isActive"]),

  // ─── Client Service Requests (Vega / legal portal) ─────────────────────
  // The client-portal equivalent of maintenance_tickets. A client submits a
  // request ("Document Review", "Meeting Request", "Billing Inquiry", etc.),
  // and a portal_message is created in their conversation so the practitioner
  // sees it in the unified inbox.
  client_service_requests: defineTable({
    firmId: v.string(),
    clientId: v.optional(v.string()),       // userId of the client who submitted
    clientName: v.optional(v.string()),
    clientEmail: v.optional(v.string()),
    matterId: v.optional(v.string()),       // optional matter context
    requestTypeKey: v.string(),             // key from service_request_types
    requestTypeLabel: v.string(),           // human label snapshot
    subject: v.string(),
    description: v.string(),
    status: v.union(v.literal("open"), v.literal("in_progress"), v.literal("resolved"), v.literal("closed"), v.literal("cancelled")),
    priority: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("urgent"))),
    assignedTo: v.optional(v.string()),     // userId of staff assigned
    resolution: v.optional(v.string()),
    cancellationNote: v.optional(v.string()), // reason the portal user cancelled
    cancelledAt: v.optional(v.number()),
    conversationId: v.optional(v.string()), // links to portal_conversations
    attachments: v.optional(v.array(v.string())),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_client", ["clientId"])
    .index("by_status", ["status"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_client", ["firmId", "clientId"])
    .index("by_conversation", ["conversationId"]),

  maintenance_tickets: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    unitId: v.optional(v.string()),
    tenantId: v.optional(v.string()),       // userId of the tenant who submitted
    tenantName: v.optional(v.string()),
    subject: v.string(),
    description: v.string(),
    category: v.union(v.literal("plumbing"), v.literal("electrical"), v.literal("structural"), v.literal("other")),
    // Admin-configured type (from service_request_types). Falls back to
    // category for backward compat with tickets created before this field.
    requestTypeKey: v.optional(v.string()),
    // ATRIUM SHORTLET: optional reservation link for guest maintenance requests.
    shortletReservationId: v.optional(v.string()),
    requestTypeLabel: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("in_progress"), v.literal("resolved"), v.literal("closed"), v.literal("cancelled")),
    priority: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("urgent"))),
    assignedTo: v.optional(v.string()),     // userId of staff assigned
    resolution: v.optional(v.string()),
    cancellationNote: v.optional(v.string()), // reason the portal user cancelled
    cancelledAt: v.optional(v.number()),
    conversationId: v.optional(v.string()), // links to portal_conversations (NEW)
    images: v.optional(v.array(v.string())), // storageIds for attached images
    // ── COMMAND CENTRE PHASE 2 (estate-ops audit §7.4, 2026-12-17): additive
    // optional SLA due date (epoch ms) — machine-computable per-estate SLA
    // targets. Absent on all rows today; readers treat absent as "no SLA
    // clock" exactly like the legacy behaviour.
    slaDueAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
})
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"])
    .index("by_tenant", ["tenantId"])
    .index("by_status", ["status"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_conversation", ["conversationId"])
    // COMMAND CENTRE PHASE 2 (audit §8.2): status slicing WITHIN an estate
    // (the overview's per-estate live-ticket seeks) previously fell to a
    // post-filter over every estate ticket; this compound makes the
    // status-bucket seek exact.
    .index("by_property_status", ["propertyId", "status"]),

  portal_invites: defineTable({
    firmId: v.string(),
    inviterId: v.string(),                  // userId of the person who sent the invite
    inviteeEmail: v.optional(v.string()),
    inviteeName: v.optional(v.string()),
    inviteePhone: v.optional(v.string()),
    portalType: v.union(v.literal("client"), v.literal("resident")),
    relatedId: v.optional(v.string()),      // matterId for client, propertyId for resident
    token: v.optional(v.string()),           // unique invite token for magic-link URL (old invites may lack this)
    channel: v.optional(v.string()),        // "email" | "whatsapp" | "both" — how the invite was sent
    status: v.union(v.literal("pending"), v.literal("accepted"), v.literal("expired"), v.literal("revoked"), v.literal("superseded")),
    message: v.optional(v.string()),
    acceptedAt: v.optional(v.number()),
    termsAcceptedAt: v.optional(v.number()),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
})
    .index("by_firm", ["firmId"])
    .index("by_email", ["inviteeEmail"])
    .index("by_status", ["status"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_token", ["token"]),

  scheduled_messages: defineTable({
    firmId: v.string(),
    propertyId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    tenantIds: v.optional(v.array(v.string())),  // multiple recipients (can also be lawyer userIds for non-portal messages)
    messageType: v.string(),
    channel: v.union(v.literal("whatsapp"), v.literal("email"), v.literal("sms")),
    content: v.string(),
    scheduledFor: v.number(),               // timestamp when it should go out
    // "sending" = atomically claimed by the dispatch processor (prevents
    // double-send when two processor runs overlap); "paused" = held while a
    // payment receipt is pending verification (resumes if rejected).
    status: v.union(v.literal("scheduled"), v.literal("sending"), v.literal("sent"), v.literal("failed"), v.literal("cancelled"), v.literal("paused")),
    sentAt: v.optional(v.number()),
    failureReason: v.optional(v.string()),
    isAutomation: v.optional(v.boolean()),  // true if triggered by automation rule
    automationRuleId: v.optional(v.string()),
    triggeredBy: v.optional(v.string()),    // userId if manually triggered
    skipConversation: v.optional(v.boolean()), // true = don't create portal conversation (for non-portal messages like court reminders)
    // Messages delivery fix: the resolvable recipient contact is embedded at
    // scheduling time (the crons already know it) so dispatch never depends
    // on a fragile tenantId → users lookup. automationLogId links the
    // scheduled send back to its automation_logs row so the log's status can
    // be corrected to the REAL provider outcome (sent/failed/simulated)
    // instead of the optimistic "sent" written before dispatch.
    recipientPhone: v.optional(v.string()),
    recipientEmail: v.optional(v.string()),
    recipientName: v.optional(v.string()),
    // Template-retry data captured at scheduling time: when the free-form
    // WhatsApp send fails outside the 24h window, processScheduledMessages
    // retries with the firm's mapped template and needs the recipient's
    // name, the amount, the unit, etc. — data the cron ALREADY has here,
    // but which is no longer retrievable at dispatch time.
    templateData: v.optional(v.object({
      tenantName: v.optional(v.string()),
      amount: v.optional(v.number()),
      totalPayable: v.optional(v.number()),
      serviceCharge: v.optional(v.number()),
      address: v.optional(v.string()),
      firmName: v.optional(v.string()),
      dueDate: v.optional(v.string()),
      messageText: v.optional(v.string()),
      // ROUND 53 — the matter title for the legal template retries
      // (vega_court_update renders "an update on your matter {{2}}");
      // event reminders carry the event title in messageText.
      matterTitle: v.optional(v.string()),
    })),
    automationLogId: v.optional(v.id("automation_logs")),
    createdAt: v.number(),
    updatedAt: v.number(),
    // ─── AUTOMATION ENGINE (2026-09-14) ───────────────────────────────
    // The Scheduled Messages area is now the single orchestration point for
    // ALL automated tenant/client/vendor messaging. Every engine-enqueued
    // row stamps its origin (workflowKey/stepKey) and an idempotency key
    // (dedupKey) so a tenant can never receive the same reminder twice for
    // one billing period / milestone.
    workflowKey: v.optional(v.string()),       // e.g. "rent_collection"
    stepKey: v.optional(v.string()),           // e.g. "pre_7", "late_14"
    dedupKey: v.optional(v.string()),          // firm|workflow|step|tenantKey|period
    // Paused rows hold when a tenant uploads a payment receipt pending
    // verification (the WhatsApp-era behaviour the user asked to restore):
    // approved payment → row is cancelled; rejected → row resumes.
    pauseReason: v.optional(v.string()),       // "payment_review" | manual note
    pausedAt: v.optional(v.number()),
})
    .index("by_firm", ["firmId"])
    .index("by_status", ["status"])
    .index("by_scheduled", ["scheduledFor"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_automation", ["isAutomation"])
    .index("by_dedup_key", ["dedupKey"]),

  // ─── AUTOMATION ENGINE: per-firm workflow configs ───────────────────
  // One row per (firmId, workflowKey). Seeded from AUTOMATION_WORKFLOW_DEFAULTS
  // on first read so every firm starts with the Atrium pre-built workflows.
  automation_workflows: defineTable({
    firmId: v.string(),
    workflowKey: v.string(),               // "rent_collection" | "service_charge" | "lease_expiry" | "rent_review" | "utility_recurring"
    enabled: v.boolean(),                  // master toggle shown in the UI
    steps: v.array(v.object({
      key: v.string(),                     // "pre_7" | "due_day" | "late_7" | ...
      enabled: v.boolean(),                // per-step toggle
      offsetDays: v.number(),              // negative = before anchor, 0 = on the day, positive = after
      channel: v.string(),                 // "email" | "whatsapp" (email preferred when the tenant has an email)
      messageType: v.string(),             // scheduled_messages.messageType value
      subject: v.optional(v.string()),     // CUSTOM message template override (undefined = engine default text)
    })),
    scopePropertyIds: v.optional(v.array(v.string())),  // empty/undefined = all properties
    seededAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_workflow", ["firmId", "workflowKey"]),

  // ─── AUTOMATION ENGINE: dispatch ledger (idempotency + audit) ───────
  // One row per (workflow, step, tenantKey, period) the engine ever
  // enqueued or deliberately suppressed. Presence of a row = the tenant
  // has already been handled for that period — the hard no-duplicate
  // guarantee the user demanded.
  automation_dispatch_log: defineTable({
    firmId: v.string(),
    workflowKey: v.string(),
    stepKey: v.string(),
    tenantKey: v.string(),                 // tenantId or normalized contact
    periodKey: v.string(),                 // "2026-09" billing month, or milestone anchor "2026-10-01"
    outcome: v.string(),                   // "enqueued" | "suppressed_paid" | "suppressed_proof_pending" | "suppressed_optout" | "suppressed_muted" | "skipped_no_contact"
    scheduledMessageId: v.optional(v.id("scheduled_messages")),
    detail: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_firm_workflow", ["firmId", "workflowKey"])
    .index("by_dedup", ["firmId", "workflowKey", "stepKey", "tenantKey", "periodKey"]),

  // ─── MESSAGE OPT-OUTS (unsubscribe from automated notices) ──────────
  // Recipients of automated emails can unsubscribe via the footer link.
  // The engine and the dispatch processor both check this table, so an
  // opt-out is enforced even for rows queued before the opt-out happened.
  message_opt_outs: defineTable({
    firmId: v.string(),
    contactKey: v.string(),                // lowercased email or normalized phone
    channel: v.string(),                   // "email" | "whatsapp" | "all"
    token: v.string(),                     // secret embedded in the unsubscribe link
    source: v.string(),                    // "email_footer" | "manual"
    createdAt: v.number(),
  })
    .index("by_firm_contact", ["firmId", "contactKey"])
    .index("by_token", ["token"]),

  // ─── PER-UNIT AUTOMATION OPT-OUTS ───────────────────────────────────
  // The user's spec (2026-09-14): "I also thought that there would be
  // ability to turn it off per unit as well." A row = one unit whose
  // residents are excluded from ALL automated workflows (a landlord who
  // manages a unit personally, a VIP exempt from the ladder, etc.).
  // unitKey is the ENGINE composite (`${property._id}_${unit.id}`); aliases
  // carries every other stored id shape so service-charge targets match
  // no matter which format their rows carry.
  automation_unit_opt_outs: defineTable({
    firmId: v.string(),
    unitKey: v.string(),                   // engine composite unit id
    aliases: v.optional(v.array(v.string())), // other id shapes the unit may be stored as
    label: v.string(),                     // "Flat 2A — Mrs. Adaeze Okonkwo" (display)
    propertyAddress: v.optional(v.string()),
    active: v.boolean(),                   // false = row kept for history, suppression lifted
    createdBy: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm_unit", ["firmId", "unitKey"])
    .index("by_firm_active", ["firmId", "active"]),

  // ─── Portal Conversations ──────────────────────────────────────────
  // Groups portal messages into threaded conversations between a portal
  // user (Tenant/Client) and the firm admin. Each conversation is scoped
  // to a single portal user + firm pair and optionally linked to a matter.
  portal_conversations: defineTable({
    firmId: nullableString,
    participantId: nullableString,       // portal user's user ID
    participantName: nullableString,
    participantEmail: nullableString,
    participantRole: nullableString,     // "Tenant" or "Client"
    propertyId: nullableString,          // Atrium: linked property
    unitId: nullableString,              // Atrium: linked unit
    matterId: nullableString,            // Vega: linked matter
    lastMessageAt: v.number(),
    lastMessagePreview: nullableString,  // first 80 chars of last message
    lastMessageBy: nullableString,       // "participant" or "admin"
    // AUTOMATION TAG FIX (2026-09-14): true when the LAST admin-side message
    // in this conversation was sent by the automation engine (rent ladder,
    // service-charge notices…) rather than a human. The inbox derives its
    // display tag from this: "Automated" instead of "Replied" — a founder
    // opening a resident thread for the first time must never be told a
    // human replied when a scheduled robot did. Cleared (false) whenever a
    // human admin (or the resident) sends the next message.
    lastMessageIsAutomation: v.optional(v.boolean()),
    unreadByAdmin: v.optional(v.number()), // count of unread messages for admin
    unreadByParticipant: v.optional(v.number()), // count of unread replies for participant
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_participant", ["participantId"])
    .index("by_firm_participant", ["firmId", "participantId"])
    .index("by_firm_matter", ["firmId", "matterId"]),

  // ─── Portal Messages ──────────────────────────────────────────────
  // Individual messages within a portal conversation. Each message belongs
  // to a conversation and can have file attachments stored in Convex storage.
  // When linked to a matter, file attachments are also added to the matter's documents.
  portal_messages: defineTable({
    firmId: nullableString,
    conversationId: nullableString,     // links to portal_conversations
    senderId: nullableString,
    senderName: nullableString,
    senderEmail: nullableString,
    senderRole: nullableString,         // "Tenant", "Client", or "Admin"
    subject: nullableString,
    content: nullableString,
    attachments: v.optional(v.array(v.string())), // Convex storage IDs
    attachmentNames: v.optional(v.array(v.string())), // original filenames for display
    propertyId: nullableString,
    unitId: nullableString,
    matterId: nullableString,           // if conversation is linked to a matter
    status: nullableString,             // "unread" | "read" | "replied" (for legacy compat)
    replyContent: nullableString,       // DEPRECATED — kept for backward compat
    repliedAt: nullableNumber,          // DEPRECATED — kept for backward compat
    isRead: v.optional(v.boolean()),    // per-message read state
    isDeleted: v.optional(v.boolean()), // soft-delete — message hidden for sender but preserved for admin
    deletedBy: nullableString,          // ID of the user who deleted the message
    deletedAt: nullableNumber,          // timestamp when the message was deleted
    // ─── Service Request Wiring ─────────────────────────────────────────
    // When a portal user submits a maintenance ticket or a client service
    // request, a portal_message is created in their conversation thread with
    // linkedTicketId set. This way, the request surfaces in the practitioner's
    // unified inbox alongside normal messages — nothing falls through cracks.
    linkedTicketId: nullableString,         // _id of maintenance_tickets row (Atrium)
    linkedRequestId: nullableString,        // _id of client_service_requests row (Vega)
    requestTypeKey: nullableString,         // key of the service_request_types entry chosen
    requestTypeLabel: nullableString,       // human label snapshot (e.g. "Plumbing", "Document Review")
    // ─── Sub-Threading ────────────────────────────────────────────────
    // When a conversation has multiple tickets, replies to a SPECIFIC ticket
    // get threadTicketId set (the _id of the ticket being discussed). This
    // allows the UI to group replies under their originating ticket message,
    // creating sub-threads within the main conversation.
    // Messages WITHOUT threadTicketId are general conversation messages.
    // Messages WITH threadTicketId are replies within that ticket's sub-thread.
    threadTicketId: nullableString,         // groups replies under a specific ticket
    // ─── AUTOMATION PROVENANCE (2026-09-14) ───────────────────────────
    // Set when this message was created by the Scheduled Messages engine
    // (createConversationFromScheduled) rather than a human. Powers the
    // "Automated" badge in the admin thread view and the conversation's
    // lastMessageIsAutomation tag, and links the thread message back to its
    // delivery record (scheduled_messages row: sentAt, provider messageId,
    // failure reason) and its workflow origin (workflowKey/stepKey — e.g.
    // rent_collection / late_7). This is the audit trail that answers
    // "who received what, when, from which automation step".
    isAutomation: v.optional(v.boolean()),
    scheduledMessageId: v.optional(v.id("scheduled_messages")),
    workflowKey: v.optional(v.string()),    // e.g. "rent_collection"
    stepKey: v.optional(v.string()),        // e.g. "pre_7", "late_14"
    // ─── Inline Quick-Action Requests (e.g. Sentry Pass Enablement) ──
    requestActionType: nullableString,      // e.g. "sentry_pass_enable"
    requestActionStatus: nullableString,    // "pending" | "approved" | "declined"
    requestUnitName: nullableString,
    requestPropertyName: nullableString,
    requestPropertyAddress: nullableString,
    requestDecidedAt: nullableNumber,
    requestDecidedBy: nullableString,
    requestDecidedByName: nullableString,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_sender", ["senderId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_conversation", ["conversationId"])
    .index("by_firm_matter", ["firmId", "matterId"])
    .index("by_linked_ticket", ["linkedTicketId"])
    .index("by_linked_request", ["linkedRequestId"])
    .index("by_thread", ["threadTicketId"]),

  // ─── Payment Proofs ───────────────────────────────────────────────
  // Payment proof submissions from tenants (receipts, stubs, transfer slips).
  payment_proofs: defineTable({
    firmId: nullableString,
    tenantId: nullableString,
    tenantName: nullableString,
    tenantEmail: nullableString,
    propertyId: nullableString,
    unitId: nullableString,
    amount: nullableNumber,
    period: nullableString,            // e.g., "January 2025"
    description: nullableString,
    storageIds: v.optional(v.array(v.string())), // Convex storage IDs for uploaded files
    status: nullableString,            // "pending_review" | "pending_verification" | "verified" | "approved" | "rejected" | "declined"
    adminNote: nullableString,
    reviewedAt: nullableNumber,
    reviewedBy: nullableString,
    // ─── UNIFIED PAYMENT PIPELINE ──────────────────────────────────
    // paymentMethod: 'bank_transfer' (manual upload) or 'paystack' (inline SDK)
    paymentMethod: nullableString,
    // paystackReference: Paystack transaction reference (for Paystack payments)
    paystackReference: nullableString,
    // P11: Idempotency key for dedup on double-submit (mobile retries, double-tap)
    idempotencyKey: v.optional(v.string()),
    // ─── ROUND B (H1, money truth): the ledger entry booked when this proof
    // was approved/verified. Set in the SAME transaction as the approval —
    // the reconciliation checker verifies every approved proof with money
    // carries this link and that the ledger row still exists.
    ledgerEntryId: v.optional(v.string()),
    // ─── ROUND F (Wave F2, reconciliation workflow): the service charge this
    // settled proof was LINKED to at settlement time (the approver's optional
    // open-charge pick) — persisted so the unallocated-payments queue can
    // distinguish "payment already tied to an obligation" from "money
    // received with no obligation attached". Absent on historical proofs:
    // they surface in the queue until staff match them explicitly (the
    // match action is the audited, reversible way to tie them).
    linkedChargeId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_tenant", ["tenantId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_paystack_reference", ["paystackReference"])
    .index("by_idempotency", ["idempotencyKey"]),

  // ─── Portal Settings ──────────────────────────────────────────────
  // Per-firm portal configuration. Controls features like messaging,
  // payment proof uploads, etc.
  portal_settings: defineTable({
    firmId: nullableString,
    tenantMessagingEnabled: v.optional(v.boolean()),  // Off by default
    clientMessagingEnabled: v.optional(v.boolean()),  // Off by default
    paymentProofUploadEnabled: v.optional(v.boolean()), // On by default
    // ─── Visitor Management System (VMS) Settings ─────────────────────
    vmsEnabled: v.optional(v.boolean()),              // Master toggle for visitor codes
    vmsGatekeeperNotifications: v.optional(v.boolean()), // Send WhatsApp to gatekeeper on check-in
    vmsResidentNotifications: v.optional(v.boolean()),   // Send WhatsApp to resident when visitor arrives
    vmsGracePeriodMinutes: v.optional(v.number()),    // Default 30 min grace period
    vmsDefaultExpiryHours: v.optional(v.number()),    // Default expiry window (2/6/12/24)
    // Unified Pass (2026-12-15): tight window for Business / Delivery visitor
    // passes — configurable per estate/manager, default 2 hours.
    vmsBusinessExpiryHours: v.optional(v.number()),   // Default 2h cap for business/delivery passes
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"]),

  // ─── Notice Board ──────────────────────────────────────────────────────────
  // Property managers post notices visible to all tenants on their portal.
  // Supports pinning, priority levels, optional property/unit targeting,
  // and soft-delete (archived). Visible to all portal users by default;
  // propertyId/unitId filters scope a notice to specific buildings/units.
  portal_notices: defineTable({
    firmId: v.string(),
    authorId: v.string(),                       // userId of the admin who posted
    authorName: v.optional(v.string()),          // Display name of author
    title: v.string(),                           // Notice headline
    body: v.string(),                            // Notice content (markdown-safe)
    priority: v.union(                           // Visual priority level
      v.literal("normal"),
      v.literal("important"),
      v.literal("urgent"),
    ),
    isPinned: v.optional(v.boolean()),           // Pinned to top of notice board
    propertyId: v.optional(v.string()),          // Scope to a specific property (null = all)
    unitId: v.optional(v.string()),              // Scope to a specific unit (null = all in property)
    status: v.union(                             // Active notices shown; archived = soft-deleted
      v.literal("active"),
      v.literal("archived"),
    ),
    expiresAt: v.optional(v.number()),           // Optional auto-expiry (null = never expires)
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_property", ["firmId", "propertyId"])
    .index("by_firm_pinned", ["firmId", "isPinned"]),

  // ─── WhatsApp Template Registry (synced from Meta) ───────────────────
  // The firm's ACTUAL approved templates as reported by Meta through the
  // Chakra pass-through (GET /{wabaId}/message_templates), plus the
  // per-message-type mapping the app uses when a send needs a template.
  // This exists because hardcoded template guesses ("atrium_rent_reminder")
  // never match what the firm actually registered — the exact root cause
  // of the 2026-09-12 "template approved but send failed" reports.
  whatsapp_templates: defineTable({
    firmId: v.string(),
    // Snapshot of Meta's answer (one row per template+language), replaced
    // wholesale on every sync.
    name: v.string(),                        // Meta template name (exact, case-sensitive)
    language: v.string(),                    // "en" | "en_US" | ... as registered
    status: v.string(),                      // APPROVED | PENDING | REJECTED
    category: v.optional(v.string()),        // UTILITY | MARKETING | AUTHENTICATION
    bodyText: v.optional(v.string()),        // BODY component text with {{1}} placeholders
    variableCount: v.optional(v.number()),   // number of {{n}} placeholders in BODY
    metaId: v.optional(v.string()),          // Meta template id
    syncedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_name", ["firmId", "name"]),

  // The mapping: which of the firm's real templates the app should use for
  // each AutomationMessageType, in which language, and in which variable
  // order. varOrder entries name the app-side field whose value fills the
  // template's nth placeholder.
  whatsapp_template_mappings: defineTable({
    firmId: v.string(),
    messageType: v.string(),                 // AutomationMessageType
    templateName: v.string(),                // must match a synced/registered template name
    templateLanguage: v.string(),            // "en" | "en_US" | ...
    varOrder: v.optional(v.array(            // app field per {{n}} slot
      v.union(
        v.literal("tenantName"),
        v.literal("amount"),
        v.literal("totalPayable"),
        v.literal("serviceCharge"),
        v.literal("address"),
        v.literal("firmName"),
        v.literal("dueDate"),
        v.literal("messageText"),
        // 2026-11-24 payment slots — bank details carry the firm's own
        // default account (Settings → Financial Configuration);
        // paymentKind = "rent"/"service charge"/"invoice" label slot;
        // daysOverdue = the "{{n}} days overdue" slot on late templates.
        v.literal("bankName"),
        v.literal("accountName"),
        v.literal("accountNumber"),
        v.literal("paymentKind"),
        v.literal("daysOverdue")
      )
    )),
    updatedBy: v.optional(v.string()),
    // true when the mapping was created automatically by template-sync
    // keyword matching (as opposed to manually by the firm admin). Auto
    // mappings are good starting points; the badge invites review.
    autoMapped: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_type", ["firmId", "messageType"]),

  // Per-firm WhatsApp connection snapshot written by every template sync.
  // WHY (2026-09-12 user report: "i even see a test number used — the number
  // we are using belongs to practicepro"): the settings UI previously
  // displayed editable PLACEHOLDER fields ("ACxxxx…" / "+234 800 000 0000")
  // that had no relationship to the number actually sending. The gateway is
  // the source of truth — after a sync this row holds the REAL display phone
  // and WABA id verified live from Chakra/Meta, and the UI renders those.
  whatsapp_settings: defineTable({
    firmId: v.string(),
    wabaId: v.optional(v.string()),          // WhatsApp Business Account id
    phoneDisplay: v.optional(v.string()),    // e.g. "+234 801 234 5678" — the SENDING line
    phoneId: v.optional(v.string()),         // phone number id used by the gateway
    templateCount: v.optional(v.number()),   // templates found at last sync
    approvedCount: v.optional(v.number()),   // of which APPROVED
    lastSyncAt: v.optional(v.number()),
    lastSyncSuccessAt: v.optional(v.number()),
    lastSyncError: v.optional(v.string()),
    // ── Gateway health (Task 39/Item 1 — Chakra 402 billing gate) ──────
    // Written by sendWhatsApp after every send: a plan-upgrade/payment
    // failure sets these; a successful send clears them ("" = clear —
    // Convex patch can't write undefined). Drives the persistent admin
    // banner + disabled WhatsApp send in the UI.
    gatewayBlockedClass: v.optional(v.string()),   // "plan_upgrade_required" | "payment_issue" | ""
    gatewayBlockedReason: v.optional(v.string()),  // raw provider reason (admin Details)
    gatewayBlockedAt: v.optional(v.number()),      // when the block was last seen
  })
    .index("by_firm", ["firmId"]),

  // ─── Notification Preferences ─────────────────────────────────────────
  // Per-firm email notification toggles. Each key maps to a notification
  // type; the value controls whether that type triggers an email to the
  // relevant recipient.  Types not present in the object fall back to the
  // built-in defaults (see NOTIFICATION_TYPE_DEFAULTS in portals.ts).
  notification_preferences: defineTable({
    firmId: v.string(),
    preferences: v.any(),   // { [typeKey: string]: boolean } — true = email ON
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"]),

  // ─── Proactive Intelligence Insights ─────────────────────────────────
  // Generated by the Proactive Engine (deadline scanner, anomaly detector,
  // morning briefing). Each insight is deduplicated by `dedupKey` so the
  // same finding isn't re-created on every cron run.
  proactive_insights: defineTable({
    firmId: v.string(),
    // Round G §4: "property" — the property-portfolio scan's insights
    // (lease expiry escalation + money waiting in the reconciliation
    // queues). Additive union member.
    category: v.union(v.literal("deadline"), v.literal("anomaly"), v.literal("briefing"), v.literal("property")),
    severity: v.union(v.literal("info"), v.literal("warning"), v.literal("critical")),
    title: v.string(),
    body: v.string(),
    entityType: v.optional(v.string()),  // "task" | "matter" | "event" | "service_charge" | "firm"
    entityId: v.optional(v.string()),
    dedupKey: v.string(),                // deterministic key for dedup per day
    dismissed: v.boolean(),
    dismissedAt: v.optional(v.number()),
    // Workflow Intelligence (2026-12-17): "Remind me later" is a REAL
    // snooze now — while set (and in the future) the insight is hidden
    // from getInsights and resurfaces automatically when the window
    // passes. Optional/additive; legacy rows simply leave it unset.
    snoozedUntil: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_category", ["firmId", "category"])
    .index("by_firm_dedup", ["firmId", "dedupKey"])
    .index("by_firm_dismissed", ["firmId", "dismissed"])
    .index("by_firm_entity", ["firmId", "entityType", "entityId"]),

  // ─── Conversation Summaries (Cross-Session Memory) ──────────────────
  // AI-generated summaries of past ARIA conversations. Created nightly by
  // the batch summarization cron and injected into new sessions to provide
  // continuity across conversations.
  conversation_summaries: defineTable({
    conversationId: v.string(),          // links back to aloaConversations
    firmId: v.string(),
    userId: v.string(),
    title: v.string(),                   // AI-generated short title
    summary: v.string(),                 // 2-3 sentence summary
    keyTopics: v.array(v.string()),      // e.g. ["rent demand", "eviction", "Lagos Tenancy Law"]
    actionItems: v.optional(v.array(v.string())),  // follow-ups mentioned
    createdAt: v.number(),
  })
    .index("by_firm_user", ["firmId", "userId"])
    .index("by_conversation", ["conversationId"])
    .index("by_firm", ["firmId"]),

  // ─── Audit Logs ──────────────────────────────────────────────────────
  // Server-side audit trail for all significant mutations. Append-only.
  // The auditLog.ts module writes to this table; it was missing from the
  // schema which caused TypeScript errors during Convex deploy.
  audit_logs: defineTable({
    firmId: v.string(),
    actorId: v.optional(v.string()),
    actorName: v.optional(v.string()),
    actorRole: v.optional(v.string()),
    action: v.string(),                 // e.g. "create", "update", "delete", "archive"
    resource: v.string(),               // e.g. "matter", "contact", "property"
    resourceId: v.optional(v.string()),
    resourceName: v.optional(v.string()),
    previousState: v.optional(v.any()),
    metadata: v.optional(v.any()),
    timestamp: v.number(),
  })
    .index("by_firm_timestamp", ["firmId", "timestamp"])
    .index("by_firm", ["firmId"])
    .index("by_actor", ["actorId"])
    .index("by_resource", ["resource"]),

  // ─── Invoice Outbox (Automated Retainer Billing) ───────────────────
  // Tracks every system-generated invoice through a strict state machine:
  //   Staged → Queued → Sent   (happy path)
  //   Staged → Failed          (missing client email / gateway error)
  //   Staged → Paused          (lawyer froze for editing)
  //   Staged → Skipped         (lawyer cancelled this cycle only)
  //
  // Each entry is linked back to its parent matter so the recurring
  // scheduler can keep advancing nextBillingDate without re-sending.
  invoice_outbox: defineTable({
    firmId: v.string(),
    matterId: v.string(),               // source matter (retainer)
    invoiceId: v.optional(v.string()),  // link to invoices table once created
    invoiceNumber: v.optional(v.string()),
    clientId: v.optional(v.string()),
    clientName: v.optional(v.string()),
    clientEmail: v.optional(v.string()),  // resolved at staging time
    matterTitle: v.optional(v.string()),
    cycleLabel: v.optional(v.string()),   // e.g. "June 2026 Retainer — Matter #ABC-001"
    frequency: v.optional(v.string()),     // Weekly | Monthly | Quarterly | Bi-Annually | Annually
    scheduledFor: v.string(),             // ISO datetime — when the staged draft should auto-advance to Queued
    stagedAt: v.string(),                 // ISO datetime — when the cron created this entry
    // ─── V2 RETAINER HONESTY (V-FIN-3/5) ────────────────────────────
    // A staged entry is PENDING REVIEW: it is never auto-issued. The cron
    // only advances entries a lawyer explicitly approved. reviewDueBy is
    // advisory (the review window's display deadline), NOT a send trigger.
    reviewDueBy: v.optional(v.string()),
    approvedAt: v.optional(v.string()),
    approvedBy: v.optional(v.string()),
    // Truthful delivery record: 'emailed' only when the gateway confirmed
    // (messageId stored); 'not_emailed' when the invoice was issued without
    // a confirmed email (no gateway configured / not attempted).
    deliveryStatus: v.optional(v.string()),   // 'emailed' | 'not_emailed'
    emailMessageId: v.optional(v.string()),
    issuedAt: v.optional(v.string()),         // when the invoice row was created
    sentAt: v.optional(v.string()),           // ONLY when email delivery was CONFIRMED
    failedAt: v.optional(v.string()),
    pausedAt: v.optional(v.string()),
    skippedAt: v.optional(v.string()),
    state: v.string(),                    // Staged | Queued | Issued | Sent | Failed | Paused | Skipped
    failureReason: v.optional(v.string()),
    subTotal: v.optional(v.number()),
    taxAmount: v.optional(v.number()),
    totalAmount: v.optional(v.number()),
    currency: v.optional(v.string()),
    lineItems: v.optional(v.array(v.any())),
    lastEditedBy: v.optional(v.string()),
    lastEditedAt: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index("by_firm_state", ["firmId", "state"])
    .index("by_firm", ["firmId"])
    .index("by_firm_matter", ["firmId", "matterId"])
    .index("by_matter", ["matterId"])
    .index("by_state", ["state"])
    .index("by_scheduled_for", ["scheduledFor"]),

  // ─── BACKUP LOG ───────────────────────────────────────────────────────
  // Tracks each backup run so we can:
  //   1. Show backup status in the admin UI
  //   2. Clean up old backups (GitHub file SHAs + Telegram message IDs
  //      are needed to delete via their respective APIs)
  backup_log: defineTable({
    target: v.string(),           // "github" | "telegram"
    backupKey: v.string(),        // e.g. "2026-06-25/convex-backup-020000.json.gz"
    externalId: v.string(),       // GitHub: file SHA, Telegram: message_id
    fileUrl: v.optional(v.string()),
    sizeBytes: v.number(),
    success: v.boolean(),
    error: v.optional(v.string()),
    createdAt: v.string(),        // ISO timestamp
  })
    .index("by_target", ["target"])
    .index("by_created", ["createdAt"])
    .index("by_target_created", ["target", "createdAt"]),

  // ─── VISITOR MANAGEMENT SYSTEM (VMS) ──────────────────────────────────
  // Gated-estate visitor access tokens. Residents generate 6-digit codes
  // for their visitors; gatekeepers verify at the gate.
  visitor_tokens: defineTable({
    firmId: v.string(),
    propertyId: v.string(),           // estate ID
    propertyName: v.optional(v.string()),  // estate name (denormalized for gate display)
    propertyAddress: v.optional(v.string()), // full street address (denormalized)
    unitId: v.optional(v.string()),
    unitName: v.optional(v.string()),  // house number / flat label
    residentId: v.string(),           // userId of the resident
    residentName: v.optional(v.string()),
    residentPhone: v.optional(v.string()),
    // Visitor details
    visitorName: v.string(),
    visitorPhone: v.string(),         // required for portal-API delivery
    // SENTRY ACCESS (2026-12-20): multi-entry passes. When true the pass
    // returns to 'active' at check-out and can be verified again until it
    // expires (guest coming and going through the day). Absent/false keeps
    // the strict single-cycle semantics (verify → in → out → used).
    reusable: v.optional(v.boolean()),
    // ROUND SENTRY 1: expected arrival time ("HH:MM", optional) + optional
    // short gate note from the resident. Both are display-only — they never
    // extend the validity window (expiry semantics unchanged, per the
    // "preserve existing functionality" rule). Collection is minimal:
    // nothing here is gathered unless the resident chooses to provide it.
    expectedArrival: v.optional(v.string()),   // "HH:MM" 24h, resident's estimate
    accessNote: v.optional(v.string()),       // ≤120 chars, e.g. "Gate 2, call on arrival"
    // Unified Pass (2026-12-15): the nature of the visit. 'personal' is the
    // default guest pass (standard window from vmsDefaultExpiryHours);
    // 'business' covers deliveries/vendors/contractors — capped at
    // portal_settings.vmsBusinessExpiryHours (default 2h) and badged
    // Business / Delivery at the gate with an overstayed warning while
    // still on site past expiry. Absent = personal (every earlier row).
    visitType: v.optional(v.union(v.literal("personal"), v.literal("business"))),
    // RESIDENT HISTORY CLEARING (2026-12-15): epoch-ms when the RESIDENT
    // cleared their own pass-history VIEW (clearMyVisitorPassHistory sets
    // it on their unit's tokens). The resident portal list filters these
    // out; the estate gate log / CSO audit chain keeps them until the
    // retention-window purge — clearing a view never edits the audit chain.
    residentClearedAt: v.optional(v.number()),
    // Token
    tokenCode: v.string(),            // 6-digit code, zero-padded
    // ROUND SENTRY 4: non-guessable pass identifier. The 6-digit PIN is
    // convenient for typing but only carries ~20 bits; the passRef is a
    // 12-char crypto-random base32 string (~59.5 bits) that identifies the
    // pass for machine links/QR/audit without exposing the PIN. Both are
    // server-verified; possessing either proves the resident issued the pass.
    passRef: v.optional(v.string()),  // 12 chars, no I/L/O/0/1
    deliveryMethod: v.union(v.literal("client_share"), v.literal("portal_api"), v.literal("none")), // 'none' = admin-issued staff pass (quiet — no WhatsApp dispatch)
    whatsappSentAt: v.optional(v.number()), // timestamp if portal_api delivery succeeded
    // Lifecycle
    status: v.union(
      v.literal("active"),
      v.literal("used"),
      v.literal("expired"),
      v.literal("revoked")
    ),
    visitDate: v.string(),            // YYYY-MM-DD (the date the visit is scheduled)
    expiresAt: v.number(),            // Unix ms — computed from visitDate + expiryWindow
    expiryWindowHours: v.number(),    // 2, 6, 12, or 24
    gracePeriodMinutes: v.optional(v.number()), // default 30 — allows entry slightly before/after
    // Gate logs
    checkedInAt: v.optional(v.number()),
    checkedInBy: v.optional(v.string()),  // gatekeeper userId or name
    checkedOutAt: v.optional(v.number()),
    // ── SENTRY PORTAL (2026-12-15, CSO brief): which rotating shift
    // credential admitted this visitor. Server-side derived from the
    // caller's sentry-portal session — never client-supplied — so the
    // CSO/PM audit trail can show "Shift #14 · gatehouse.<estate>.<rand>
    // admitted this visitor" on every check-in/check-out row.
    admittedByShiftId: v.optional(v.string()),
    admittedByShiftLabel: v.optional(v.string()),
    // ── TASK 94 (2026-11-25): pass category + quiet staff time-tracking. ──
    // 'visitor' (default when absent — every pre-Task-94 row) is a
    // resident-dispatched guest pass. 'staff' is an ESTATE-ADMIN-ISSUED
    // in-house worker/service pass (Sentry Pass §2-repurpose): no resident,
    // no WhatsApp, and the gate badge reads STAFF so guards know it is a
    // worker movement, not a guest visit. Arrival/departure ride the same
    // checkedInAt/checkedOutAt the gate already stamps.
    // Sentry Phase 2 (brief §7C) adds one visitor-side value: 'walk_in' —
    // a pass RECORDED AT THE GATE by a signed-in station/portal operator
    // (visitorManagement.recordWalkInVisitor) when the estate allows
    // walk-ins. Still a VISITOR pass (verify / check-in / check-out / the
    // reports are unchanged) — only the mint path and the badge differ.
    // Admin pre-authorised passes (issueVisitorPass) stay 'visitor' with
    // issuedBy/issuedByName naming the authorising administrator.
    passCategory: v.optional(v.string()),   // 'visitor' | 'staff' | 'walk_in' (absent = visitor)
    issuedBy: v.optional(v.string()),       // issuing admin userId (staff passes, admin pre-authorisation)
    issuedByName: v.optional(v.string()),   // issuer display name (admin, or the gate station/shift for walk-ins)
    staffRole: v.optional(v.string()),       // e.g. 'Cleaner', 'Security', 'Technician'
    // ── TASK 94: non-silent WhatsApp delivery diagnostics on the pass ──
    // portal_api sends used to fail into a console.error only; the resident
    // toast said "sent" regardless. markWhatsAppSent now persists the error
    // class + message so the portal shows Delivered / Failed (reason) per
    // code (invalid_phone, not_configured, window/template rejection…).
    whatsappErrorClass: v.optional(v.string()),
    whatsappError: v.optional(v.string()),
    // Revocation
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
    // PHASE 5 (NDPA 2023): when a subject-level erasure scrubbed this pass.
    // The operational facts (estate, unit, timestamps, status) survive; the
    // personal data does not. See convex/sentryPrivacy.ts.
    subjectErasedAt: v.optional(v.number()),
    // Timestamps
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm",                ["firmId"])
    .index("by_property",            ["propertyId"])
    .index("by_resident",            ["residentId"])
    .index("by_status",              ["status"])
    .index("by_firm_status",         ["firmId", "status"])
    .index("by_property_status",     ["propertyId", "status"])
    .index("by_token_code",          ["tokenCode"])
    .index("by_property_code",       ["propertyId", "tokenCode"])
    // ROUND SENTRY 4: passRef lookups (QR / machine links / audit joins)
    .index("by_property_passref",    ["propertyId", "passRef"])
    .index("by_expires",             ["expiresAt"])
    .index("by_firm_resident",       ["firmId", "residentId"])
    .index("by_firm_category",      ["firmId", "passCategory"]),

  // ─── GATEHOUSE ACCOUNTS (TASK 94, 2026-11-25) ──────────────────────────
  // Sentry Pass gatehouse stations, provisioned by the estate admin
  // (Atrium → Security & Access → Gatehouse). A station is one guard post
  // at ONE property ("Main Gate", "Gate 1") with a 6-digit PIN. Until a
  // property has at least one ACTIVE station, its /gatehouse terminal
  // keeps working in the legacy anonymous mode (back-compat for firms
  // that never provisioned); the moment a station exists, every gate
  // endpoint (verify / check-in / check-out / search / logs / denial)
  // requires a valid station session token. Least privilege by design:
  // a station session can ONLY reach the Sentry Pass verification
  // surface — no financials, leases, tenant directories or settings
  // exist anywhere in the terminal or in the endpoints it can call.
  //
  // GATES AS OBJECTS (Sentry Phase 2, decision S-DEC-3 "station-count
  // semantics"): a station IS the estate's gate / access point. No second
  // access-point table — the per-plan gate capacity (tierLimits
  // SENTRY_LIMITS.gates) counts ACTIVE rows here and is enforced at every
  // provisioning path through capacity.assertCreationAllowed (code GATES).
  gatehouse_accounts: defineTable({
    firmId: v.string(),
    propertyId: v.string(),          // the estate this station guards
    propertyName: v.optional(v.string()),   // denormalized for the admin list
    stationName: v.string(),         // 'Main Gate', 'Gate 1' — ≤60 chars
    pinHash: v.string(),             // sha256(salt + pin) — the PIN is never stored
    pinSalt: v.string(),             // 16-hex random salt
    status: v.union(
      v.literal("active"),
      v.literal("revoked"),
    ),
    // ── WOOSH EMAIL IDENTITY (Unified Pass, 2026-12-15) ────────────────
    // Optional dedicated gatehouse email (gate-<estate-slug>-<rand>@<woosh
    // domain>) provisioned through the Woosh inbox API. Credentials emails
    // (Quick Access Link + PIN) land there; the admin reads them straight
    // from the panel, and rotation re-mails a fresh PIN to the same
    // address. Delivery status: 'pending' → 'delivered' (Woosh confirmed
    // arrival + extracted the code) | 'failed: <reason>'.
    wooshEmail: v.optional(v.string()),
    wooshProvisionedAt: v.optional(v.number()),
    wooshDeliveryStatus: v.optional(v.string()),
    wooshLastCredentialsAt: v.optional(v.number()),
    createdBy: v.optional(v.string()),        // admin userId
    createdByName: v.optional(v.string()),    // admin display name
    lastLoginAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm",              ["firmId"])
    .index("by_property",          ["propertyId"])
    .index("by_property_status",   ["propertyId", "status"])
    .index("by_firm_status",       ["firmId", "status"]),

  // ─── GATEHOUSE SESSIONS (TASK 94) ──────────────────────────────────────
  // One row per station-tablet login. The terminal stores the raw token
  // in localStorage and presents it on every gated Sentry Pass call; the
  // server only ever sees its SHA-256 (same storage form as the user
  // session bearer tokens in sessions.ts). 30-day TTL, sliding — the
  // admin can kill every tablet instantly by revoking the station.
  gatehouse_sessions: defineTable({
    accountId: v.id("gatehouse_accounts"),
    tokenHash: v.string(),           // sha256 hex of the raw station token
    propertyId: v.string(),          // denormalized: the station's property
    createdAt: v.number(),
    lastSeenAt: v.number(),
    expiresAt: v.number(),           // createdAt + 30 days
  })
    .index("by_token",        ["tokenHash"])
    .index("by_account",      ["accountId"])  // for bulk invalidation on revoke
    .index("by_property",     ["propertyId"]),

  // ─── SENTRY ARRIVAL REQUESTS (ROUND SENTRY 2 — RETIRED TASK 94) ────────
  // HISTORICAL: the visitor-facing request-a-pass workflow (gatehouse
  // raises a request, resident approves) was retired 2026-11-25 per the
  // owner's direction — resident's guests must get their pass from the
  // RESIDENT ahead of arrival (the primary dispatch flow), and pass/code
  // request capability now lives quietly with estate admin as STAFF
  // passes (passCategory 'staff' on visitor_tokens). The table and its
  // rows are preserved untouched: approved requests minted real visitor
  // tokens (still valid records), and the expireStaleArrivalRequests
  // cron keeps tidying any old pending rows. No surface writes new rows.
  sentry_arrival_requests: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    propertyName: v.optional(v.string()),
    unitId: v.optional(v.string()),     // tenancy unit snapshot
    unitName: v.optional(v.string()),  // label as typed at the gate
    residentId: v.string(),            // tenantUserId of the active tenancy
    residentName: v.optional(v.string()),
    residentPhone: v.optional(v.string()),
    // Visitor as announced at the gate
    visitorName: v.string(),
    visitorPhone: v.optional(v.string()),   // optional — only if the visitor left one
    notes: v.optional(v.string()),         // gatekeeper context, ≤200 chars
    // Lifecycle: pending → approved | rejected; pending → expired (12h cron)
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("expired"),
    ),
    requestedBy: v.string(),          // gatekeeper name / device label
    requestedAt: v.number(),
    decidedAt: v.optional(v.number()),
    decidedBy: v.optional(v.string()), // resident userId snapshot
    rejectReason: v.optional(v.string()),
    tokenId: v.optional(v.id("visitor_tokens")), // minted on approval
    subjectErasedAt: v.optional(v.number()),  // Phase 5 erasure scrub
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm",                ["firmId"])
    .index("by_property",            ["propertyId"])
    .index("by_resident",            ["residentId"])
    .index("by_status",              ["status"])
    .index("by_firm_status",         ["firmId", "status"])
    .index("by_property_status",     ["propertyId", "status"])
    .index("by_resident_status",     ["residentId", "status"])
    .index("by_requested_at",        ["requestedAt"]),

  // ─── SENTRY ESTATE SETTINGS (CSO brief, 2026-12-15) ────────────────────
  // One row per estate (property): the assigned Chief Security Officer
  // contact + the credential-rotation policy for that estate's gatehouse
  // shift identities. Written from Atrium Settings → Security & Access →
  // SentryPass (SentryCsoPanel); read by the /sentry portal's CSO login
  // (OTP dispatch + verification) and the rotation cron.
  sentry_estate_settings: defineTable({
    firmId: v.string(),
    propertyId: v.string(),          // the estate (unique per row)
    estateName: v.optional(v.string()),      // denormalized for emails
    estateSlug: v.optional(v.string()),      // cached slug for the identity local part
    // ── The assigned CSO ──────────────────────────────────────────────
    csoName: v.optional(v.string()),
    csoEmail: v.optional(v.string()),        // lowercase; OTP + rotation notices
    csoPhone: v.optional(v.string()),        // E.164 digits (WhatsApp-able)
    // ── Rotation policy ───────────────────────────────────────────────
    // 'manual' (default) | '12h' | '24h' | 'weekly'. The hourly sweep
    // rotates estates whose nextRotationAt has passed and re-arms it.
    rotationSchedule: v.optional(v.string()),
    lastRotationAt: v.optional(v.number()),
    nextRotationAt: v.optional(v.number()),  // null while 'manual'
    // ── SENTRY EXTERNAL SYNC (standalone plan Phase 1, 2026-12-15) ───────
    // Outbound gate-event webhook (check-in / check-out): when set, every
    // check-in/out POSTs the event payload (with externalUnitId /
    // externalResidentId when the tenancy carries them) to this URL,
    // signed X-Sentry-Sync-Signature-256. Best-effort delivery — never
    // blocks the gate transaction.
    outboundWebhookUrl: v.optional(v.string()),
    // ── PER-ESTATE INTEGRATION SECRETS (Sentry Access, 2026-12-20) ──────
    // H-4 fix: ONE global env secret was the only boundary between
    // customers on the /sentry/sync webhook. Each estate now carries its
    // OWN 256-bit inbound secret (admin-generated via
    // rotateSentrySyncSecret, shown once, rotatable, revocable by
    // clearing). PHASE 5 (S-DEC-6): the global SENTRY_SYNC_WEBHOOK_SECRET
    // fallback is RETIRED — it no longer authenticates any door. An estate
    // without its own secret is refused (inbound 503) or skipped (outbound,
    // audited). outboundWebhookSecret signs THIS estate's outbound events;
    // without one the delivery is skipped and audited.
    inboundSyncSecret: v.optional(v.string()),   // 64-hex; plaintext by necessity (HMAC signing key)
    outboundWebhookSecret: v.optional(v.string()),
    // ── GATE LOG RETENTION (2026-12-15, PM/FM cadence brief) ────────────
    // CSO/gatehouse security-log retention window in days. Absent = 90
    // (the default; NDPA 2023 storage-limitation posture). The daily cron
    // purges concluded visit records older than this window per estate and
    // writes an audit row per purge batch. Clamped to 30–180 on write.
    logRetentionDays: v.optional(v.number()),
    // ── WALK-IN GATE FLOW (Sentry standalone productisation Phase 2,
    // brief §7C). Per-estate configuration for the gate operator's walk-in
    // recording (visitorManagement.recordWalkInVisitor): 'allowed' lets a
    // signed-in gatehouse station / portal session record a walk-in visitor
    // at the gate (minted through the SAME pass pipeline, passCategory
    // 'walk_in'); absent / 'disabled' = no walk-in recording (every
    // pre-Phase-2 estate keeps that default — no behaviour change). Set via
    // setSentryWalkInPolicy (estate admin), never by the gate itself.
    walkInPolicy: v.optional(v.union(v.literal("disabled"), v.literal("allowed"))),
    // ── In-flight CSO OTP (login codes) ────────────────────────────────
    // sha256 of the 6-digit code; TTL + attempt rules from
    // codeVerification.ts (the shared login-code rules — no second copy).
    csoOtpHash: v.optional(v.string()),
    csoOtpIssuedAt: v.optional(v.number()),
    csoOtpAttempts: v.optional(v.number()),
    csoOtpContact: v.optional(v.string()),   // the contact the code was sent to
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_property",       ["propertyId"])
    .index("by_firm",           ["firmId"])
    .index("by_cso_email",      ["csoEmail"])
    // The hourly rotation sweep: rows with a due nextRotationAt.
    .index("by_next_rotation",  ["nextRotationAt"]),

  // ─── ESTATE OPERATIONS SETTINGS (PM/FM cadence brief, 2026-12-15) ─────
  // One row per estate: how PM and FM operate — 'shared' (co-equal peer
  // domain leads; deliberately NO rank between them, governed by
  // domain-scoped permissions + authenticated audit) or 'merged' (one
  // operator/team holds both — common in smaller portfolios). Drives the
  // Operations workspace's model banner and checklist framing.
  estate_operations_settings: defineTable({
    firmId: v.string(),
    propertyId: v.string(),          // the estate (unique per row)
    // 'shared' (default) | 'merged'
    operatingModel: v.optional(v.string()),
    // 2026-12-16 (owner direction): the Estate Operations checklist is now a
    // working checklist, not a manual. One row per (cycle, item) tick — the
    // doneAt timestamp is compared against the CURRENT period start on read,
    // so a tick clears itself when the next week/month/quarter/year begins
    // and no reset cron is needed. Bounded: at most one entry per cadence
    // item, so the array never grows past the checklist's size.
    cadenceProgress: v.optional(v.array(v.object({
      key: v.string(),               // `${cycle}::${itemKey}`
      cycle: v.string(),             // weekly | monthly | quarterly | annual
      itemKey: v.string(),           // the cadence item title
      doneAt: v.number(),
      doneBy: v.optional(v.string()),
    }))),
    updatedAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"]),

  // ─── ESTATE CADENCE TEMPLATES (2026-12-16, owner brief §1) ───────────────
  // Estate-specific recurring checklist items that run ALONGSIDE the built-in
  // PM/FM/CSO cadence. One row per template, scoped to ONE estate (per-estate
  // licensing: a template never silently spans estates). 'active' is the
  // soft-off switch — an inactive template stops appearing in the cadence
  // but its past dispatch rows keep their copied title.
  estate_cadence_templates: defineTable({
    firmId: v.string(),
    propertyId: v.string(),          // the estate this routine belongs to
    title: v.string(),               // the checklist item ("Dewatering pump check")
    detail: v.optional(v.string()),  // one-plain-sentence how-to
    // 'pm' | 'fm' | 'cso' | 'shared'
    domain: v.string(),
    // 'weekly' | 'monthly' | 'quarterly' | 'annual'
    cycle: v.string(),
    active: v.optional(v.boolean()), // default true
    createdBy: v.optional(v.string()),
    createdByName: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"]),

  // ─── ESTATE CADENCE DISPATCHES (2026-12-16, owner brief §1.4) ────────────
  // The bridge between a checklist item and the REAL task created for it.
  // One row per (estate, cycle, item, PERIOD): creating a task for the week
  // of Dec 14 keys to periodStart = that Monday, so the same item is free
  // again the following week (the period clock in
  // src/utils/operationsCadence.ts decides when a period rolls over — the
  // reader compares doneAt/periodStart against the current window; NO cron).
  // The linked task's status is joined at READ time (a task completed
  // anywhere in the app satisfies the period — no write-path hook needed).
  estate_cadence_dispatches: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    cycle: v.string(),               // weekly | monthly | quarterly | annual
    itemKey: v.string(),             // the checklist item title
    periodStart: v.number(),         // the period window's start (ms)
    // 'builtin' | 'template'
    source: v.optional(v.string()),
    templateId: v.optional(v.string()),
    taskId: v.optional(v.string()),  // the real Atrium task this dispatch created
    createdBy: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"])
    .index("by_occurrence", ["propertyId", "cycle", "itemKey", "periodStart"])
    .index("by_task", ["taskId"]),

  // ─── SENTRY SHIFTS (rotating gatehouse credential sets) ─────────────────
  // One row per rotation. The ACTIVE row for an estate is the only set
  // that can sign in to /sentry; every rotation supersedes the previous
  // row (status 'rotated_out') and instantly revokes all portal sessions
  // and Shift Quick-Login Links tied to it.
  //   email    gatehouse.<estate-slug>.<rand>@woosh.dpdns.org (Woosh inbox)
  //   password high-entropy (12 chars, upper+lower+digit+symbol), stored
  //            ONLY as a PBKDF2-SHA512 hash (authUtils.hashPassword — the
  //            same scheme as user passwords; the plaintext rides the
  //            rotation email to the CSO + the gatehouse inbox).
  //   quick    Shift Quick-Login Link token — 128-bit, only its sha256 is
  //            stored; short-lived (12h) and scoped to this shift+estate.
  sentry_shifts: defineTable({
    firmId: v.string(),
    propertyId: v.string(),
    estateName: v.optional(v.string()),
    estateSlug: v.optional(v.string()),
    shiftNumber: v.number(),               // sequential: 1, 2, 3… ("Shift #14")
    email: v.string(),                     // full identity, unique
    localPart: v.string(),                 // gatehouse.<slug>.<rand>
    passwordHash: v.string(),              // pbkdf2-sha512 string
    status: v.union(
      v.literal("provisioning"),           // inserted, hash pending finalize
      v.literal("active"),
      v.literal("rotated_out"),
      v.literal("revoked"),
    ),
    // Shift Quick-Login Link (rotates with the credential set).
    quickLoginTokenHash: v.optional(v.string()),
    quickLoginExpiresAt: v.optional(v.number()),
    quickLoginIssuedAt: v.optional(v.number()),
    // Delivery diagnostics (same shape as gatehouse_accounts.woosh*).
    wooshDeliveryStatus: v.optional(v.string()),
    notifiedCsoAt: v.optional(v.number()),
    csoDeliveryStatus: v.optional(v.string()),
    // Rotation bookkeeping.
    rotatedOutAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
    provisionedBy: v.optional(v.string()),
    provisionedByName: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_property_status", ["propertyId", "status"])
    .index("by_email",          ["email"])
    // Shift Quick-Login Link validation (hash lookup before expiry check).
    .index("by_quick_token",    ["quickLoginTokenHash"])
    .index("by_firm",           ["firmId"]),

  // ─── SENTRY PORTAL SESSIONS (/sentry shell logins) ──────────────────────
  // Gatehouse (kind 'gatehouse', bound to the active shift) and CSO
  // (kind 'cso') sessions. Strict least privilege: these tokens are only
  // accepted by pass verify / check-in / check-out / estate gate log /
  // CSO console functions — nothing in the firm/property admin workspace
  // reads them. Rotation revokes every estate row instantly.
  sentry_portal_sessions: defineTable({
    tokenHash: v.string(),           // sha256 hex of the raw portal token
    kind: v.union(
      v.literal("gatehouse"),
      v.literal("cso"),
    ),
    firmId: v.string(),
    propertyId: v.string(),          // the estate this session is scoped to
    shiftId: v.optional(v.string()), // gatehouse only — dies with the shift
    csoEmail: v.optional(v.string()), // cso only
    createdAt: v.number(),
    lastSeenAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_token",    ["tokenHash"])
    .index("by_property", ["propertyId"])
    .index("by_shift",    ["shiftId"]),

  // ─── SENTRY SYNC EVENT DEDUPE (Sentry Access, 2026-12-20) ────────────
  // Idempotency ledger for the /sentry/sync webhook: when the external
  // PMS sends an eventId, the first application is recorded here and any
  // replay of the same (estateId, eventId) is answered {duplicate:true}
  // WITHOUT re-applying. Rows are audit-state, not visitor data.
  sentry_sync_events: defineTable({
    estateId: v.string(),
    eventId: v.string(),
    accessStatus: v.string(),          // 'active' | 'suspended'
    tenancies: v.number(),             // rows patched by the first application
    contacts: v.number(),
    source: v.optional(v.string()),    // 'webhook' (always, today)
    receivedAt: v.number(),
  })
    .index("by_estate_event", ["estateId", "eventId"]),

  // ─── SENTRY DATA-SUBJECT REQUESTS (Phase 5, NDPA 2023 posture) ──────────
  // A NAMED visitor can ask an organisation for a copy of their data or for
  // its erasure. This table is the REQUEST LEDGER: it proves the request
  // happened and what was done, WITHOUT keeping the personal data itself —
  // the subject is referenced by a keyed hash of the normalised contact, so
  // the ledger cannot be used to reconstruct a person.
  //   status 'requested' → awaiting an administrator's application
  //   status 'applied'   → records scrubbed (PII removed, facts retained)
  //   status 'refused'   → e.g. a statutory retention hold, with the reason
  sentry_erasure_requests: defineTable({
    firmId: v.string(),
    subjectKey: v.string(),           // sha256 of the normalised contact (never the PII)
    subjectKind: v.optional(v.string()), // 'visitor' (today)
    status: v.string(),                // 'requested' | 'applied' | 'refused'
    requestedBy: v.string(),          // administrator user id
    requestedAt: v.number(),
    appliedAt: v.optional(v.number()),
    appliedBy: v.optional(v.string()),
    recordsScrubbed: v.optional(v.number()),
    reason: v.optional(v.string()),
    retentionBasis: v.optional(v.string()), // why a refusal (if any) is lawful
    source: v.optional(v.string()),   // 'admin' (today; a subject request channel is future work)
  })
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_subject", ["firmId", "subjectKey"]),

  // ─── SENTRY INCIDENTS (decoupling round 2026-12-24, brief Phase 5F) ─────
  // Operational incident records for the estate's security team. Created by
  // an AUTHORISED author — a verified firm user of the estate's organisation
  // OR a signed-in gatehouse operator (station PIN / /sentry portal session)
  // — never anonymously. Transitions (investigating / escalated / resolved /
  // reopened) and assignment are ADMIN-ONLY, enforced server-side
  // (requireAdmin) — not by hiding buttons. Visitors and passes are
  // referenced BY ID/code only: an incident row duplicates no visitor record
  // and adds no personal data beyond the free-text description. `history` is
  // a bounded append-only ledger so the record shows its own audit trail;
  // every material action also writes a firm-level audit_logs row.
  //   status 'open'          → logged, not yet picked up
  //   status 'investigating' → an assigned administrator is on it
  //   status 'escalated'     → raised above the gatehouse (escalation note)
  //   status 'resolved'      → closed with a MANDATORY resolution note
  sentry_incidents: defineTable({
    firmId: v.string(),
    propertyId: v.string(),            // the estate (Atrium property)
    category: v.union(
      v.literal("unauthorised_access"),
      v.literal("suspicious_activity"),
      v.literal("pass_issue"),
      v.literal("disturbance"),
      v.literal("property_damage"),
      v.literal("safety_emergency"),
      v.literal("other"),
    ),
    severity: v.union(
      v.literal("low"),
      v.literal("medium"),
      v.literal("high"),
    ),
    title: v.string(),                 // ≤120 chars
    description: v.string(),           // ≤2000 chars
    status: v.union(
      v.literal("open"),
      v.literal("investigating"),
      v.literal("escalated"),
      v.literal("resolved"),
    ),
    visitorTokenId: v.optional(v.id("visitor_tokens")), // linked pass, if any
    visitorCode: v.optional(v.string()),  // pass code, for gate context
    reportedByUserId: v.optional(v.string()),
    reportedByName: v.optional(v.string()),
    reportedBySession: v.optional(v.string()), // 'station:<id>' / 'shift:<id>' for gate authors
    assignedToUserId: v.optional(v.string()),
    assignedToName: v.optional(v.string()),
    escalatedAt: v.optional(v.number()),
    resolvedAt: v.optional(v.number()),
    resolutionNote: v.optional(v.string()),
    resolvedByUserId: v.optional(v.string()),
    history: v.optional(v.array(v.object({
      at: v.number(),
      actor: v.string(),
      action: v.string(),              // created|assigned|investigating|escalated|resolved|reopened
      note: v.optional(v.string()),    // ≤500 chars
    }))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm_status", ["firmId", "status"])
    .index("by_property_status", ["propertyId", "status"]),

  // ─── TRUST ACCOUNT TRANSACTIONS ────────────────────────────────────────
  // Trust accounting for legal firms that have it enabled. Tracks client
  // funds held in trust (deposits, withdrawals, transfers).
  // Feature-gated by firmDetails.trustAccountingEnabled.
  trust_transactions: defineTable({
    firmId: v.string(),
    matterId: v.optional(v.string()),     // linked matter (which client's money)
    clientName: v.optional(v.string()),   // denormalized for display
    type: v.union(
      v.literal("deposit"),              // money received into trust
      v.literal("withdrawal"),           // money paid out of trust
      v.literal("transfer"),             // transfer to operating account
      v.literal("reversal"),             // V2: explicit contra entry — inverts
                                          // the transaction it references
    ),
    amount: v.number(),
    description: v.string(),             // what was this for?
    reference: v.optional(v.string()),   // bank reference / cheque number
    recordedBy: v.optional(v.string()),  // userId
    recordedByName: v.optional(v.string()),
    balanceAfter: v.number(),            // running balance after this transaction
    // ─── V2 TRUST INTEGRITY (V-FIN-8/13) ─────────────────────────────
    // Idempotency: a client-supplied stable key (the offline queue always
    // sends one). A replay of the same submission returns the ORIGINAL
    // transaction instead of booking a second row — offline replay is safe.
    idempotencyKey: v.optional(v.string()),
    // Explicit reversals (never silent edits): a 'reversal' row points at
    // the transaction it undoes; the undone row carries reversedAt/By and
    // keeps every original field untouched. History is immutable.
    reversalOf: v.optional(v.string()),   // on the reversal row: original tx id
    reversalReason: v.optional(v.string()),
    reversedAt: v.optional(v.number()),   // on the original row: when reversed
    reversedBy: v.optional(v.string()),   // on the original row: who reversed
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm",            ["firmId"])
    .index("by_matter",          ["matterId"])
    .index("by_firm_created",    ["firmId", "createdAt"])
    .index("by_type",            ["type"])
    .index("by_idempotency",     ["idempotencyKey"]),

  // ─── Terms Acceptance Records (NDPA §25 demonstrable consent) ───────
  // Stores a durable, server-side record every time a user accepts the
  // Terms of Service / Privacy Policy. Previously consent was only stored
  // in localStorage (volatile, device-local, not demonstrable). Now both
  // localStorage (for fast UI gating) AND the database (for legal proof)
  // are written.
  termsAcceptance: defineTable({
    firmId: nullableString,
    userId: nullableString,
    userEmail: nullableString,
    termsVersion: nullableString,           // e.g. '2026-07-27-v4'
    acceptedAt: nullableString,             // ISO timestamp
    userAgent: nullableString,              // browser/device fingerprint
    platform: nullableString,               // 'web' | 'android' | 'ios'
    ipHash: nullableString,                 // hashed IP for abuse detection (not raw IP)
    id: nullableString,                     // Legacy field — frontend copy of _id
    // ─── ROLE-BASED CONSENT ───────────────────────────────────────────
    // Tracks which user role accepted this version. Different roles see
    // different ToS content (e.g. portal residents sign a Portal Terms of
    // Use, firm admins sign the full PracticePro ToS). This field lets us
    // require per-role re-acceptance when the role-specific version bumps.
    // Values: 'founder' | 'admin' | 'lawyer' | 'paralegal' | 'portal_user' | 'unknown'
    roleContext: nullableString,
    roleTermsVersion: nullableString,       // version specific to this role (e.g. 'portal-v1')
    // P11: Idempotency key for dedup on double-submit (double-tap Accept button)
    idempotencyKey: v.optional(v.string()),
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_user", ["userId"])
    .index("by_user_email", ["userEmail"])
    .index("by_custom_id", ["id"])
    .index("by_role_context", ["roleContext"])
    .index("by_idempotency", ["idempotencyKey"]),

  // ─── SUBSCRIPTION REQUESTS (CRO Audit Track A — Revenue Protection) ──────
  // Replaces the broken flow where SubscriptionSettings.processUpgrade
  // immediately flipped firm.subscriptionPlan on "Report Payment Transferred".
  // Now, a pending row is inserted here; only founder admin approval or a
  // verified Paystack webhook flips the actual firm.subscriptionPlan.
  subscriptionRequests: defineTable({
    firmId: nullableString,
    userId: nullableString,
    userEmail: nullableString,
    currentPlan: nullableString,            // e.g. 'Core'
    requestedPlan: nullableString,          // e.g. 'Pro'
    billingInterval: nullableString,        // 'monthly' | 'annual'
    amount: nullableNumber,                 // NGN amount expected (original)
    transactionReference: nullableString,   // PP-{firmId}-{timestamp} — generated client-side, validated server-side
    status: nullableString,                 // 'pending_review' | 'approved' | 'rejected' | 'expired' | 'auto_reverted'
    paymentProofStorageId: nullableString,  // Convex storage ID for uploaded receipt (optional)
    paymentProofNote: nullableString,       // free-text note from user
    requestedAt: nullableString,            // ISO timestamp
    reviewedAt: nullableString,             // ISO timestamp when founder/webhook acted
    reviewedBy: nullableString,             // founder email or 'paystack_webhook'
    autoRevertAt: nullableNumber,           // epoch ms after which pending row auto-reverts (now + 72h)
    // ─── DISCOUNTING SYSTEM (CRO Audit — founder can adjust amount on approval) ──
    // Founder can apply a discount % when approving. The discountedAmount is
    // what the firm actually owes. stored for audit + revenue reporting.
    discountPercent: nullableNumber,        // 0-100, applied by founder at approval
    discountedAmount: nullableNumber,       // amount * (1 - discountPercent/100), stored at approval
    discountReason: nullableString,         // e.g. "Early adopter loyalty discount"
    id: nullableString,                     // Legacy field — frontend copy of _id
    // REVENUE-LEAK FIX: target product for downgrades from Komplete
    // (unified) to a single-product plan. 'property' (Atrium) or 'legal'
    // (Vega). Without this, approval flipped only subscriptionPlan and the
    // firm kept product='unified' = unlimited limits at a single-product price.
    requestedProduct: nullableString,       // 'property' | 'legal' | null (same-product requests)
    // P11: Idempotency key for dedup on double-submit (payment-critical)
    idempotencyKey: v.optional(v.string()),
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_status", ["status"])
    .index("by_reference", ["transactionReference"])
    .index("by_auto_revert", ["autoRevertAt"])
    .index("by_custom_id", ["id"])
    .index("by_idempotency", ["idempotencyKey"]),

  // ─── PAYSTACK EVENT AUDIT TRAIL (R12 — webhook event coverage) ──────────
  // Every webhook event that passes the HMAC-SHA512 signature check is
  // recorded here (deduped by Paystack's event id). Before R12 the handler
  // only acted on charge.success and silently discarded everything else —
  // failed charges and refunds left no trace. charge.failed and
  // refund.processed additionally notify the firm admin; the table gives
  // the founder dashboard a full audit trail for disputes + reconciliation.
  paystackEvents: defineTable({
    eventId: v.string(),                   // Paystack's event id (dedupe key)
    eventType: v.string(),                 // e.g. 'charge.success' | 'charge.failed' | 'refund.processed'
    reference: nullableString,             // tx.reference when present
    amount: nullableNumber,                // NGN (kobo already divided)
    status: nullableString,                // tx.status when present ('success' | 'failed' | 'abandoned'…)
    firmId: nullableString,                // resolved from the reference's subscriptionRequest when possible
    handled: v.optional(v.string()),       // 'charge_success' | 'charge_failed' | 'refund_processed' | 'recorded_only'
    raw: v.optional(v.any()),              // the verified event payload (bounded by Paystack's size)
    receivedAt: v.string(),                // ISO timestamp
  })
    .index("by_eventId", ["eventId"])
    .index("by_eventType", ["eventType"])
    .index("by_reference", ["reference"])
    .index("by_firm", ["firmId"]),

  // ─── ADD-ONS (CRO Audit — upsellable extras: extra WhatsApp, extra seats, etc.) ──
  // Each row represents a single add-on purchase (one firm, one add-on type, one billing cycle).
  // Status flow: 'pending_review' (awaiting founder approval) → 'active' (approved + billing) → 'cancelled' (firm cancelled)
  subscriptionAddons: defineTable({
    firmId: nullableString,
    userId: nullableString,
    userEmail: nullableString,
    addonId: nullableString,                // catalog ID, e.g. 'extra_whatsapp_500', 'extra_seats_5'
    addonName: nullableString,              // human-readable, e.g. 'Extra 500 WhatsApp Messages/mo'
    billingInterval: nullableString,        // 'monthly' | 'annual' | 'one_time'
    amount: nullableNumber,                 // NGN amount (original, before discount)
    discountPercent: nullableNumber,        // founder-applied discount (0-100)
    discountedAmount: nullableNumber,       // amount * (1 - discountPercent/100)
    status: nullableString,                 // 'pending_review' | 'active' | 'cancelled' | 'expired'
    requestedAt: nullableString,            // ISO timestamp
    activatedAt: nullableString,            // ISO timestamp when founder approved
    cancelledAt: nullableString,            // ISO timestamp when firm cancelled
    reviewedBy: nullableString,             // founder email who approved
    quantity: nullableNumber,               // for multi-unit add-ons (e.g. 3 × extra-seats-5)
    notes: nullableString,                  // free-text
    id: nullableString,                     // Legacy field — frontend copy of _id
    // P11: Idempotency key for dedup on double-submit (payment-critical)
    idempotencyKey: v.optional(v.string()),
    // ROUND D (Wave 2, D2) — paid-activation audit trail. Before this, a
    // Paystack-paid add-on and a free approval-request add-on were
    // indistinguishable rows: the paid path wrote the same pending_review
    // row with no payment reference, so nothing (including the founder
    // approval queue) could tell money had changed hands.
    paymentReference: nullableString,       // Paystack reference (ADDON-…), paid path only
    paidAmount: nullableNumber,             // NGN actually charged (verified, kobo-normalized)
    paidAt: nullableString,                 // ISO timestamp from the verified transaction
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_status", ["status"])
    .index("by_addon", ["addonId"])
    .index("by_custom_id", ["id"])
    .index("by_idempotency", ["idempotencyKey"])
    // D2: webhook/client double-settlement dedup looks the reference up
    // directly (the webhook may arrive before OR after the client callback).
    .index("by_payment_reference", ["paymentReference"]),

  // ─── REFUND REQUESTS (P3 — 30-day money-back guarantee backend) ─────────
  // Minimal refund pipeline. Marketing promises a "30-day money-back
  // guarantee on annual plans" (LandingPage badge/FAQ, UsagePolicy §7.1,
  // ResourcesPage, README) — this table makes that promise operational:
  //   1. A firm user (customer) submits a request from Settings → Billing,
  //      OR the founder files one on a customer's behalf (email/WhatsApp
  //      requests that arrive outside the app).
  //   2. The founder approves or denies it (human decision — never auto).
  //   3. The founder executes the money movement MANUALLY in the Paystack
  //      dashboard (the app deliberately does NOT call the Paystack refund
  //      API) and marks the request processed, pasting the refund reference.
  //   4. The paystack webhook's refund.processed event closes the loop:
  //      an approved request is auto-marked processed when Paystack
  //      confirms the money moved (see convex/paystack.ts).
  // Status flow: 'pending' → 'approved' → 'processed'
  //                        ↘ 'denied'
  //              'pending' → 'cancelled' (withdrawn by the requesting firm)
  refundRequests: defineTable({
    firmId: v.string(),                     // firm the refund concerns
    subscriptionRequestId: nullableString,  // paid subscriptionRequests row this refund relates to (when known)
    transactionReference: nullableString,   // Paystack reference of the payment being refunded
    requestedByUserId: nullableString,      // firm user who submitted (null = founder-filed on behalf)
    requestedByEmail: nullableString,       // requester email (display)
    submittedBy: v.string(),                // 'customer' | 'founder'
    plan: nullableString,                   // plan the refund concerns
    billingInterval: nullableString,        // 'annual' | 'monthly'
    amount: nullableNumber,                 // NGN amount requested (defaults to the paid amount)
    reason: v.string(),                     // customer's reason for the refund
    eligibility: nullableString,            // 'guarantee' | 'discretionary' | 'unverified' — computed server-side at submission
    status: v.string(),                     // 'pending' | 'approved' | 'denied' | 'processed' | 'cancelled'
    statusTrail: v.optional(v.array(v.object({
      status: v.string(),                   // status AFTER this entry's action
      at: v.string(),                       // ISO timestamp
      by: v.string(),                       // actor email or 'paystack_webhook'
      note: v.optional(v.string()),         // optional decision/processing note
    }))),
    decidedBy: nullableString,              // founder email who approved/denied
    decidedAt: nullableString,              // ISO timestamp of the decision
    processedBy: nullableString,            // founder email (or 'paystack_webhook') who executed/confirmed the refund
    processedAt: nullableString,            // ISO timestamp the refund was processed
    paystackRefundReference: nullableString,// Paystack refund reference pasted by the founder (manual money movement)
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_status", ["status"])
    .index("by_subscription_request", ["subscriptionRequestId"])
    .index("by_reference", ["transactionReference"]),

  // ── Security Tables ──────────────────────────────────────────────────
  // Rate limiting: tracks request counts per IP + per user for throttling.
  rateLimits: defineTable({
    key: v.string(),           // e.g. "signup:ip:1.2.3.4" or "signup:user:abc"
    count: v.number(),
    windowStart: v.number(),   // timestamp when the current window started
  }).index("by_key", ["key"]),

  // Security events: login failures, unauthorized access, disposable emails,
  // impossible travel, rate limit violations, etc.
  securityEvents: defineTable({
    firmId: nullableString,
    userId: nullableString,
    eventType: v.string(),     // 'login_failed' | 'unauthorized_access' | 'disposable_email' | 'rate_limit_exceeded' | 'impossible_travel' | 'suspended_session'
    email: nullableString,
    ip: nullableString,
    details: nullableString,
    timestamp: v.number(),
  }).index("by_type", ["eventType"])
    .index("by_timestamp", ["timestamp"])
    .index("by_user", ["userId"])
    .index("by_firm", ["firmId"]),

  // R17 — backend error visibility: every captured cron/webhook/action
  // failure. Written ONLY by internal mutations (observability.ts);
  // read by the founder dashboard. 30-day retention via cron.
  error_events: defineTable({
    scope: v.string(),         // 'cron' | 'webhook' | 'action' | 'http' | 'client'
    name: v.string(),          // e.g. 'crons:runSubscriptionDunning'
    message: v.string(),
    stack: nullableString,
    context: nullableString,   // JSON string with extra detail
    severity: v.string(),      // 'error' | 'warning'
    timestamp: v.number(),
    // Client error capture (intelligence round, 2026-12-23) — additive and
    // optional so every pre-existing backend row and reader is untouched.
    // fingerprint — stable client-supplied hash of name+message, the dedupe
    //   key inside reportClientError's 5-minute suppression window.
    // firmId / userId — session-derived attribution (the caller's own firm;
    //   never client-supplied), so the founder can see WHICH workspace an
    //   error storm is coming from without any content exposure.
    fingerprint: v.optional(v.string()),
    firmId: v.optional(v.string()),
    userId: v.optional(v.string()),
  }).index("by_timestamp", ["timestamp"])
    .index("by_scope", ["scope"])
    .index("by_name", ["name"]),

  // Blocked IPs: admin can block IPs that show malicious behavior.
  blockedIps: defineTable({
    ip: v.string(),
    reason: nullableString,
    blockedBy: nullableString,  // founder email
    blockedAt: v.number(),
  }).index("by_ip", ["ip"]),

  // ─── ALOA X — PLATFORM WATCHDOG (2026-11-19) ────────────────────────────
  // "Aloa X is in charge of all the other apps and ensures there are no
  // problems" (owner spec). A 15-min cron sweeps every surface — backend
  // errors, the Legal KB ingestion engine, financial reconciliation,
  // backups, DB capacity, security, messaging dispatch, push reachability —
  // and opens/resolves alerts here. STATE TRANSITIONS push to the founder's
  // phone through the standard notifyFounders chain, so problems find the
  // founder instead of waiting to be discovered.
  //
  // One row per OPEN problem (dedup key = checkKey). When the check turns
  // healthy again the row is patched to status='resolved' — the history
  // stays greppable for postmortems.
  alox_alerts: defineTable({
    checkKey: v.string(),        // 'backend.errors' | 'ingestion.stalled' | ...
    severity: v.string(),        // 'critical' | 'warning'
    surface: v.string(),         // human label: 'Backend', 'Legal KB Engine', ...
    title: v.string(),           // push headline
    detail: v.string(),          // current detail (refreshed every sweep)
    status: v.string(),          // 'open' | 'resolved'
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    lastNotifiedAt: v.number(),  // re-notify cadence gate
    resolvedAt: nullableNumber,
    notifyCount: v.number(),
  }).index("by_checkKey", ["checkKey"])
    .index("by_status", ["status"]),

  // Watchdog heartbeat singleton (one row, patched every sweep) — proves
  // Aloa X itself is alive and shows what the last sweep concluded.
  alox_state: defineTable({
    lastRunAt: v.number(),
    lastRunMs: v.number(),       // sweep duration
    checksRun: v.number(),
    openCount: v.number(),
    lastSummary: v.optional(v.any()), // [{checkKey, status, severity, title}]
    // 2026-11-20 founder-set baseline (sorted lowercase founder emails
    // seen at the last sweep). The watchdog compares the live founder
    // set against it every sweep and fires a ONE-SHOT
    // security.founder_set alert the moment an account is added or
    // removed — replacing the old "expected exactly 1 founder" standing
    // alert (the owner legitimately runs two founder accounts).
    founderBaseline: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  }).index("by_lastRunAt", ["lastRunAt"]),

  // Founder account login events — the audit feed behind the founder login
  // push alerts (verifyLogin → recordFounderLoginEvent). Also the
  // brute-force signal the watchdog sweeps. 90-day retention (purged by
  // the watchdog run itself).
  founder_login_events: defineTable({
    email: v.string(),
    event: v.string(),           // 'success' | 'failed' | 'locked'
    clientHint: nullableString,  // 'founder-apk' | 'web' | ...
    attemptsRemaining: nullableNumber,
    createdAt: v.number(),
    notified: v.boolean(),       // whether a push went out for this event
  }).index("by_email", ["email"])
    .index("by_event_created", ["event", "createdAt"]),

  // Suspended sessions: admin can suspend user sessions.
  suspendedUsers: defineTable({
    userId: v.string(),
    reason: nullableString,
    suspendedBy: nullableString,  // founder email
    suspendedAt: v.number(),
  }).index("by_user", ["userId"]),

  // ─── Push Notification Tokens ──────────────────────────────────────────
  // Each user can have multiple device tokens (phone, tablet, etc.).
  // Used by sendPushNotification to dispatch FCM notifications.
  user_push_tokens: defineTable({
    userId: v.string(),
    firmId: nullableString,
    token: v.string(),              // FCM device token
    deviceType: v.string(),         // 'android' | 'ios' | 'web'
    deviceName: nullableString,     // Optional: "Samsung S23" etc.
    // WHATSAPP-GRADE PUSH (2026-09-14): comma-joined capability flags the
    // CLIENT registers with its token — e.g. "data_only,messaging_style,
    // inline_reply". Because the JS bundle and the native
    // PracticeProMessagingService ship in the SAME APK, the JS capability
    // list is a faithful proxy for the native service's presence. The FCM
    // dispatcher uses it to decide the payload shape: capable Android
    // tokens get data-only messages (service posts a MessagingStyle
    // notification with inline reply); legacy tokens keep notification
    // payloads (system-tray post, no reply action) so stale APKs never
    // lose delivery.
    capabilities: nullableString,
    isActive: v.boolean(),          // Set to false when token is revoked
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_token", ["token"])
    .index("by_firm", ["firmId"])
    .index("by_user_active", ["userId", "isActive"]),

  // ─── In-App Notification Center ─────────────────────────────────────────
  // Persistent notification entries shown in the in-app notification center.
  // Unlike the existing `notifications` table (which is ephemeral bell badges),
  // these persist and can be tapped to trigger actions (e.g., APK download).
  app_notifications: defineTable({
    userId: v.string(),
    firmId: nullableString,
    title: v.string(),
    body: v.string(),
    type: v.string(),               // 'app_update' | 'broadcast' | 'system' | 'security'
    priority: v.string(),           // 'low' | 'normal' | 'high'
    actionType: nullableString,     // 'apk_download' | 'navigate' | 'dismiss' | 'external_url'
    actionUrl: nullableString,      // URL for apk_download or external_url
    actionData: v.optional(v.any()), // Optional data payload for navigate
    isRead: v.boolean(),
    readAt: nullableNumber,
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_read", ["userId", "isRead"])
    .index("by_firm", ["firmId"])
    .index("by_created", ["createdAt"]),

  // ─── Denormalised unread counters (Delivery 3, 2026-12-24) ──────────────
  // getUnreadNotificationCount is subscribed by every signed-in user and used
  // to collect every unread app_notifications row just to return .length.
  // The exact count is maintained per userId on every write path. The key is
  // userId (the same field the legacy query indexed) — NOT firmId — because
  // the unread definition is user-scoped and app_notifications may have a null
  // firmId (system/test notifications). A global state row gates activation so
  // the header never trusts an incomplete counter during backfill.
  app_notification_unread_counters: defineTable({
    userId: v.string(),
    unreadCount: v.number(),          // never negative
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"]),

  app_notification_counter_state: defineTable({
    key: v.string(),                  // "global" singleton
    ready: v.boolean(),               // false until backfill + reconcile pass
    backfillStartedAt: v.optional(v.number()),
    backfillCompletedAt: v.optional(v.number()),
    backfillCursor: v.optional(v.string()),
    reconcileStartedAt: v.optional(v.number()),
    reconcileCompletedAt: v.optional(v.number()),
    reconcileCursor: v.optional(v.string()),
    reconcileDriftTotal: v.optional(v.number()),
    lastReconciledAt: v.optional(v.number()),
    lastDriftCount: v.optional(v.number()),
    activatedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"]),

  // ─── IMPERSONATION TOKENS (B1 SHIP-BLOCKER FIX) ───────────────────────
  // Replaces the unsigned ?impersonate=email URL param that accepted any
  // email with no server verification. Now: founder calls createImpersonationToken
  // (server-verified), gets a short-lived opaque token, appends ?impersonateToken=xxx
  // to the URL. The frontend calls verifyImpersonationToken to exchange it for
  // the target user's email. Token expires after 5 minutes and is single-use.
  impersonation_tokens: defineTable({
    token: v.string(),              // opaque random string (crypto.randomUUID)
    founderEmail: v.string(),       // founder who created the token
    targetEmail: v.string(),        // user to be impersonated
    createdAt: v.number(),
    expiresAt: v.number(),          // createdAt + 5 minutes (300000 ms)
    usedAt: nullableNumber,         // set when consumed (single-use)
  })
    .index("by_token", ["token"])
    .index("by_founder", ["founderEmail"])
    .index("by_target", ["targetEmail"]),

  // ─── RESIDENT WALLET (prepaid balance for auto-deducting charges) ──────
  resident_wallets: defineTable({
    tenantId: v.string(),
    firmId: v.string(),
    propertyId: v.string(),
    balance: v.number(),
    currency: v.string(),
    autoDeductEnabled: v.boolean(),
    status: v.union(
      v.literal("active"),
      v.literal("low_balance"),
      v.literal("frozen"),
    ),
    lowBalanceThreshold: v.optional(v.number()),
    paystackCustomerCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_tenant", ["tenantId"])
    .index("by_firm", ["firmId"])
    .index("by_property", ["propertyId"])
    .index("by_status", ["status"]),

  wallet_transactions: defineTable({
    walletId: v.string(),
    tenantId: v.string(),
    firmId: v.string(),
    type: v.union(
      v.literal("credit"),
      v.literal("debit"),
      v.literal("insufficient_funds"),
      v.literal("reversal"),
    ),
    amount: v.number(),
    previousBalance: v.number(),
    newBalance: v.number(),
    currency: v.string(),
    reason: v.string(),
    reference: v.string(),
    chargeType: v.optional(v.string()),
    chargeId: v.optional(v.string()),
    paystackReference: v.optional(v.string()),
    // ROUND B (H2): ledger idempotency key of the ledger_entries row written
    // atomically with this debit — the reconciliation join key.
    ledgerIdempotencyKey: v.optional(v.string()),
    timestamp: v.number(),
  })
    .index("by_wallet", ["walletId"])
    .index("by_tenant", ["tenantId"])
    .index("by_firm", ["firmId"])
    .index("by_type", ["type"])
    .index("by_timestamp", ["timestamp"])
    // ROUND A (C1): dedup lookup index for Paystack funding credits. The
    // wallet top-up path previously had NO index on paystackReference —
    // fundWallet could not check "was this reference already credited?" and
    // a replayed reference re-credited the wallet on every call. Convex
    // transactions are serializable, so the check-then-insert dedup in
    // fundWallet (guarded by this index) is atomic: concurrent replays of
    // the same reference serialize, the second sees the first's row and
    // no-ops. Documents without paystackReference (auto-deduct rows,
    // manual top-ups) are excluded from the index.
    .index("by_paystack_reference", ["paystackReference"]),

  // ═══════════════════════════════════════════════════════════════════════
  // ESTATE COMMUNITY FEATURES — admin-controllable, resident-facing
  //
  // Three modules, each can be toggled on/off per-firm via
  // firmDetails.settings.communityFeatures.<module> = true/false:
  //   1. Amenity Booking — bookable shared amenities (gym, pool, clubhouse)
  //   2. Estate Bulletin — community announcements (events, meetings)
  //   3. Service Provider Directory — admin-curated vendor list
  //
  // Distinct from portal_notices (operational: rent reminders, SC updates)
  // and maintenance_tickets (work orders). These are SOCIAL/COMMUNITY.
  // ═══════════════════════════════════════════════════════════════════════

  // 1. Amenities — admin-defined bookable resources
  estate_amenities: defineTable({
    firmId: v.string(),
    // ── COMMAND CENTRE PHASE 2 (estate-ops audit §7.4, 2026-12-17): additive
    // optional estate binding — amenities have been firm-scoped since 2026-08;
    // this optional field lets a firm scope an amenity to ONE estate. Absent
    // = firm-wide (legacy semantics, unchanged). Bookings already carry their
    // own propertyId (the resident's), so amenity-level scoping is purely a
    // management/display concern for now.
    propertyId: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    location: v.optional(v.string()),            // e.g. "Clubhouse, 2nd floor"
    // Slot config — admin defines operating hours + slot duration
    slotDurationMinutes: v.number(),             // 30, 60, 90, 120, etc.
    operatingHours: v.optional(v.any()),        // { mon: {open: "06:00", close: "22:00"}, ... }
    maxConcurrentBookings: v.optional(v.number()), // 1 = exclusive (gym session), N = shared (pool)
    // Booking window — how far in advance residents can book (days)
    bookingWindowDays: v.optional(v.number()),  // default 14
    requiresApproval: v.optional(v.boolean()),   // admin approval needed
    isActive: v.boolean(),                       // soft-delete / temporarily disable
    imageUrl: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_active", ["firmId", "isActive"]),

  // 2. Amenity Bookings — resident booking requests
  estate_amenity_bookings: defineTable({
    firmId: v.string(),
    amenityId: v.id("estate_amenities"),
    residentUserId: v.string(),                  // users._id of the resident
    residentName: v.string(),
    propertyId: v.optional(v.string()),          // resident's property
    unitId: v.optional(v.string()),
    // Slot
    bookingDate: v.string(),                     // "2026-08-25" (YYYY-MM-DD)
    slotStart: v.number(),                       // epoch ms
    slotEnd: v.number(),                         // epoch ms
    // Status: pending → approved/rejected → cancelled
    status: v.string(),                          // 'pending' | 'approved' | 'rejected' | 'cancelled'
    residentNotes: v.optional(v.string()),       // "Bringing 2 guests"
    adminNotes: v.optional(v.string()),           // "Approved — please arrive on time"
    reviewedBy: v.optional(v.string()),           // admin userId
    reviewedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_amenity", ["amenityId"])
    .index("by_resident", ["residentUserId"])
    .index("by_date", ["bookingDate"])
    .index("by_firm_status", ["firmId", "status"])
    // COMMAND CENTRE PHASE 2 (audit §8.2): "today's bookings across the
    // firm" was impossible without a filter scan (by_date is firm-less);
    // this compound powers the overview's today/upcoming booking seeks.
    .index("by_firm_date", ["firmId", "bookingDate"]),

  // 3. Estate Bulletin — community announcements (NOT operational notices)
  // Distinct from portal_notices which are firm→tenant operational (rent, SC).
  // Bulletins are community: estate meetings, holiday hours, social events.
  estate_bulletins: defineTable({
    firmId: v.string(),
    authorId: v.string(),                         // admin userId
    authorName: v.optional(v.string()),
    title: v.string(),
    body: v.string(),
    category: v.optional(v.string()),            // 'event' | 'meeting' | 'announcement' | 'holiday' | 'alert'
    // Optional event metadata — if the bulletin is an event with a date/time/location
    eventDate: v.optional(v.number()),            // epoch ms when event starts
    eventLocation: v.optional(v.string()),
    eventEndDate: v.optional(v.number()),         // for multi-day events
    // Visibility — admin can scope to specific properties or estate-wide
    propertyIds: v.optional(v.array(v.string())), // empty/undefined = all properties
    isPinned: v.optional(v.boolean()),            // pinned to top of bulletin
    status: v.string(),                          // 'active' | 'archived'
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_pinned", ["firmId", "isPinned"])
    .index("by_event_date", ["eventDate"]),

  // 4. Service Provider Directory — admin-curated vendor list
  // Residents browse vetted plumbers, electricians, cleaners, etc.
  estate_service_providers: defineTable({
    firmId: v.string(),
    name: v.string(),
    category: v.string(),                         // 'plumber' | 'electrician' | 'cleaner' | 'gardener' | 'security' | 'other'
    specialty: v.optional(v.string()),            // "Solar panel installation"
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    whatsapp: v.optional(v.string()),
    address: v.optional(v.string()),
    // Service area — can be estate-wide or specific buildings
    serviceArea: v.optional(v.string()),          // "All buildings" or "Blocks A-C"
    rating: v.optional(v.number()),               // 1-5, admin-set based on feedback
    isVerified: v.boolean(),                      // admin vetted this provider
    notes: v.optional(v.string()),                // internal admin notes (not shown to residents)
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_active", ["firmId", "isActive"])
    .index("by_firm_category", ["firmId", "category"]),

  // ─── AI OUTPUT AUDIT (Item 3 — trust signals) ──────────────────────────
  // Every FINALIZED ALOA/ARIA response is logged here: which assistant,
  // which model, the confidence assessment, citation coverage, and a
  // bounded preview (400 chars, PII-trimmed). Append-only for clients;
  // 30-day purge candidate (same retention policy as error_events).
  ai_output_logs: defineTable({
    firmId: v.string(),
    userId: v.optional(v.string()),
    assistant: v.string(),                        // 'ARIA' | 'ALOA' | 'ALDIA' | ...
    conversationId: v.optional(v.string()),       // chat conversation id
    messageKind: v.string(),                     // 'chat' | 'research' | 'draft'
    model: v.optional(v.string()),
    confidenceLevel: v.string(),                 // 'high' | 'moderate' | 'low' | 'unassessed'
    confidenceScore: v.optional(v.number()),     // 0..100 heuristic (-1 = unassessed)
    citationCount: v.optional(v.number()),
    unverifiedCitationCount: v.optional(v.number()),
    charCount: v.optional(v.number()),
    preview: v.optional(v.string()),              // first 400 chars, whitespace-collapsed
    loggedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_logged", ["firmId", "loggedAt"]),

  // ─── V3: DURABLE MATTER STAGE HISTORY (V-MATTER-12, 2026-11-11) ────────
  // Every stage transition is APPENDED here (createItem seeds the initial
  // entry; updateItem and the dedicated lifecycle mutations append on real
  // changes). Previously a single overwritten `stageLastUpdated` timestamp
  // destroyed the record of every earlier stage — the board view, stale-
  // matter reports and the timeline all pretended one timestamp was history.
  matterStageHistory: defineTable({
    firmId: nullableString,
    matterId: nullableString,          // the matter's custom id (app convention)
    matterTitle: nullableString,
    fromStage: nullableString,         // null on the creation entry
    toStage: nullableString,
    changedAt: nullableString,         // ISO timestamp
    changedById: nullableString,
    changedByName: nullableString,
    source: nullableString,            // 'created' | 'update' | 'close' | 'restore' | …
    id: nullableString,                // Legacy field — frontend copy of _id
    createdAt: nullableString,
    updatedAt: nullableString,
  }).index("by_firm", ["firmId"]).index("by_matter", ["matterId", "changedAt"]),

  // ─── WORKFLOW INTELLIGENCE: LIFECYCLE EVENT LEDGER (2026-12-17) ────────
  // The single execution history for the orchestration layer. Every
  // lifecycle event (matter created/stage change/closed/reopened/archived/
  // restored, task completed, lead converted, tenancy allocated/ended/
  // renewed, invoice issued) is APPENDED here once, in the same transaction
  // as the mutation that caused it, and fans out from
  // convex/workflowEvents.ts dispatchWorkflowEvent to the existing
  // consumers (Automation Studio rules, stage-entry orchestration). This
  // table is the orchestration AUDIT trail — it never drives state on its
  // own (the source tables remain the only sources of truth) and it is
  // deduplicated by `dedupKey` so a retried mutation cannot double-record.
  workflow_events: defineTable({
    firmId: v.string(),
    type: v.string(),                    // WORKFLOW_EVENT_TYPES member
    entityType: v.string(),              // 'matter' | 'task' | 'lead' | 'event' | 'invoice' | 'tenancy' | 'document'
    entityId: v.string(),                // canonical custom id (or Convex _id fallback)
    title: v.optional(v.string()),       // human-readable subject (matter title, task title, …)
    detail: v.optional(v.string()),      // e.g. "Intake → Trial", "moved to Done"
    // Compact machine context for downstream consumers (rule merge vars,
    // ALOA workflow-history tool). Never a full document copy.
    meta: v.optional(v.any()),
    actorId: v.optional(v.string()),
    actorName: v.optional(v.string()),
    dedupKey: v.string(),                // firm|type|entityId|detail-day (see buildWorkflowEventDedupKey)
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_created", ["firmId", "createdAt"])
    .index("by_firm_entity", ["firmId", "entityType", "entityId"])
    .index("by_firm_dedup", ["firmId", "dedupKey"]),

  // ─── V3: CONFLICT-OF-INTEREST SCREENING (V-MATTER-6, 2026-11-11) ───────
  // Every conflict screen run before matter creation is recorded with its
  // inputs, the potential matches shown to the user, and the outcome. A
  // match is NEVER an automatic declaration — a human records either a
  // reviewed false positive or a confirmed conflict. Outcomes:
  //   'clear'                    — no potential matches found
  //   'reviewed-false-positive'  — matches shown, human reviewed, proceeded
  //   'confirmed-conflict'       — human confirmed a genuine conflict
  conflict_checks: defineTable({
    firmId: v.string(),
    matterId: v.optional(v.string()),          // set once the matter exists
    checkedById: v.string(),
    checkedByName: v.optional(v.string()),
    clientName: v.optional(v.string()),
    opposingParties: v.optional(v.array(v.string())),
    counsel: v.optional(v.array(v.string())),
    matchCount: v.optional(v.number()),
    matches: v.optional(v.any()),              // frozen snapshot of what was shown
    outcome: v.string(),                       // 'clear' | 'reviewed-false-positive' | 'confirmed-conflict'
    note: v.optional(v.string()),              // reviewer's reasoning
    reviewedById: v.optional(v.string()),
    reviewedByName: v.optional(v.string()),
    reviewedAt: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index("by_firm", ["firmId", "createdAt"]).index("by_matter", ["matterId"]),

  // ─────────────────────────────────────────────────────────────────────────────
  // LEGAL KNOWLEDGE BASE & RETRIEVAL ENGINE (owner spec, 2026-11-16) — the
  // autonomous acquisition layer: scrape queue → raw artifacts → judgments /
  // instruments → hierarchical chunks → hybrid search + query cache, with a
  // full system_audit_logs trail. See convex/legal/schema.ts for the contract.
  // ─────────────────────────────────────────────────────────────────────────────
  legal_scrape_queue: legalScrapeQueue,
  legal_raw_artifacts: legalRawArtifacts,
  legal_judgments: legalJudgments,
  legal_instruments: legalInstruments,
  legal_chunks: legalChunks,
  legal_query_cache: legalQueryCache,
  // ── Lagos Civil Procedure Source Registry & Monitoring (ALOA X) ──────────
  lagos_legal_sources: defineTable({
    sourceId: v.string(),
    instrumentTitle: v.string(),
    instrumentType: v.string(),
    issuingAuthority: v.string(),
    hierarchyLevel: v.number(),
    jurisdiction: v.string(),
    applicableCourt: v.string(),
    instrumentNumber: v.optional(v.string()),
    publicationDate: v.optional(v.string()),
    commencementDate: v.optional(v.string()),
    effectiveFrom: v.optional(v.string()),
    effectiveTo: v.optional(v.string()),
    repealStatus: v.string(),
    repealDate: v.optional(v.string()),
    supersessionDate: v.optional(v.string()),
    transitionalProvisions: v.optional(v.string()),
    officialSourceUrl: v.string(),
    originalDocumentRef: v.optional(v.string()),
    retrievalDate: v.string(),
    fileHash: v.string(),
    verificationStatus: v.string(),
    approvalStatus: v.string(),
    reviewer: v.optional(v.string()),
    version: v.number(),
    relatedInstruments: v.array(v.string()),
    supersededSourceId: v.optional(v.string()),
    authenticityNotes: v.optional(v.string()),
    domainFolderKey: v.string(),
    bindingInstrument: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_sourceId", ["sourceId"])
    .index("by_approvalStatus", ["approvalStatus"])
    .index("by_domainFolderKey", ["domainFolderKey"]),
  lagos_source_monitor_runs: defineTable({
    runType: v.string(),
    runKey: v.string(),
    checkedCount: v.number(),
    changedCount: v.number(),
    unavailableCount: v.number(),
    reviewItemsCreated: v.number(),
    status: v.string(),
    summary: v.string(),
    findings: v.array(
      v.object({
        sourceId: v.string(),
        outcome: v.string(),
        detail: v.string(),
      }),
    ),
    startedAt: v.number(),
    completedAt: v.number(),
  })
    .index("by_runKey", ["runKey"])
    .index("by_startedAt", ["startedAt"]),
  // ── Matter Facts Ledger (P4 — structured provenance, verification & chronology) ──
  matter_facts: defineTable({
    firmId: v.string(),
    matterId: v.string(),
    category: v.string(),
    statement: v.string(),
    structuredValue: v.optional(
      v.object({
        amountNaira: v.optional(v.number()),
        dateISO: v.optional(v.string()),
        dateEndISO: v.optional(v.string()),
        datePrecision: v.optional(v.string()),
        location: v.optional(v.string()),
        legalRelationship: v.optional(v.string()),
      }),
    ),
    entityName: v.optional(v.string()),
    entityRole: v.optional(v.string()),
    resolvedContactId: v.optional(v.string()),
    eventDateISO: v.optional(v.string()),
    eventDateEndISO: v.optional(v.string()),
    datePrecision: v.string(),
    sourceType: v.string(),
    sourceRef: v.string(),
    sourceDocumentId: v.optional(v.string()),
    sourceDocumentVersion: v.optional(v.number()),
    sourcePage: v.optional(v.number()),
    sourceParagraph: v.optional(v.string()),
    sourceExcerpt: v.optional(v.string()),
    sourceConversationId: v.optional(v.string()),
    sourceTranscript: v.optional(v.string()),
    suppliedBy: v.optional(v.string()),
    capturedAt: v.string(),
    extractionMethod: v.string(),
    status: v.string(),
    evidentialStatus: v.string(),
    confidence: v.string(),
    disputed: v.boolean(),
    supersedesFactId: v.optional(v.string()),
    supersededByFactId: v.optional(v.string()),
    correctionReason: v.optional(v.string()),
    contradictsFactIds: v.array(v.string()),
    provenanceLinks: v.array(
      v.object({
        sourceType: v.string(),
        sourceRef: v.string(),
        sourceDocumentId: v.optional(v.string()),
        sourcePage: v.optional(v.number()),
        sourceParagraph: v.optional(v.string()),
        sourceExcerpt: v.optional(v.string()),
        capturedAt: v.string(),
      }),
    ),
    dedupeKey: v.string(),
    reviewerId: v.optional(v.string()),
    reviewerName: v.optional(v.string()),
    reviewedAt: v.optional(v.string()),
    notes: v.optional(v.string()),
    createdBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_matter", ["matterId"])
    .index("by_matter_status", ["matterId", "status"])
    .index("by_matter_category", ["matterId", "category"])
    .index("by_matter_dedupe", ["matterId", "dedupeKey"])
    .index("by_firm_matter", ["firmId", "matterId"]),
  matter_fact_audit: defineTable({
    firmId: v.string(),
    matterId: v.string(),
    factId: v.string(),
    action: v.string(),
    fromStatus: v.optional(v.string()),
    toStatus: v.optional(v.string()),
    actorId: v.string(),
    actorName: v.string(),
    detail: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_fact", ["factId"])
    .index("by_matter", ["matterId"])
    .index("by_firm", ["firmId"]),
  // ─────────────────────────────────────────────────────────────────────────────
  // DATA PORTABILITY IMPORT OPERATIONS (2026-12-23)
  // One import = one operation row; every applied row is journalled with
  // its before/after state so a failed or rejected import can be rolled back
  // without blind overwrites. No exported personal information is copied
  // into the audit log itself.
  // ─────────────────────────────────────────────────────────────────────────────
  import_operations: defineTable({
    importId: v.string(),
    firmId: v.string(),
    userId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    source: v.string(),               // 'xlsx' | 'csv'
    status: v.string(),               // running | completed | failed | rolled_back
    plannedRows: v.number(),
    createdRows: v.optional(v.number()),
    updatedRows: v.optional(v.number()),
    skippedRows: v.optional(v.number()),
    failedRows: v.optional(v.number()),
    error: v.optional(v.string()),
    startedAt: v.string(),
    completedAt: v.optional(v.string()),
    rolledBackAt: v.optional(v.string()),
    sampleProvenance: v.optional(v.string()),
  })
    .index("by_import", ["importId"])
    .index("by_firm", ["firmId"])
    .index("by_firm_status", ["firmId", "status"]),

  import_records: defineTable({
    importId: v.string(),
    firmId: v.string(),
    entity: v.string(),
    rowKey: v.string(),
    action: v.string(),                // create | update
    recordId: v.optional(v.string()),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    batch: v.number(),
    error: v.optional(v.string()),
    at: v.string(),
  })
    .index("by_import", ["importId"])
    .index("by_import_row", ["importId", "rowKey"])
    .index("by_import_batch", ["importId", "batch"])
    .index("by_firm_import", ["firmId", "importId"]),

  system_audit_logs: systemAuditLogs,
  legal_seed_sources: legalSeedSources,
  legal_engine_state: legalEngineState,

  // ─────────────────────────────────────────────────────────────────────────────
  // VOICE CAPTURE ENGINE (owner spec, 2026-11-18) — the dependable 3-step
  // pipeline behind Quick Capture Mode and the Hybrid Legal Pad:
  //   1. on-device recording (segmented WAV, queued in IndexedDB, uploaded
  //      when connectivity returns — a courtroom/basement recording is never
  //      lost),
  //   2. backend transcription (dedicated Whisper service with a Gemini
  //      fallback — never browser speech recognition),
  //   3. smart polishing (Smart Clean vs Verbatim) + post-capture triage.
  //
  // Two-tier storage for evidentiary integrity: the original timestamped
  // audio (per-segment storageIds below) is preserved ALONGSIDE the
  // word-for-word verbatim transcript; the Smart Clean pass never
  // overwrites it. See convex/voiceCapture.ts for the service contract.
  // ─────────────────────────────────────────────────────────────────────────────
  voiceCaptures: defineTable({
    // Idempotency key generated on-device (uuid). Offline replays and retry
    // storms dedupe on this — a reconnect can never double-book a capture.
    clientLocalId: nullableString,
    firmId: nullableString,
    userId: nullableString, // users table id of the recording lawyer
    // 'quick' = walkie-talkie launcher capture; 'legalpad' = consultation /
    // evidence session (typed shorthand + continuous background recording).
    kind: nullableString,
    // 'smart-clean' (default) | 'verbatim' — chosen at capture time.
    outputMode: nullableString,
    // 'recording' | 'transcribing' | 'ready' | 'failed'
    status: nullableString,
    // Tier 1 (source of truth): word-for-word transcript, never edited.
    verbatimText: nullableString,
    // Tier 2: polished version — filler removal, self-correction
    // resolution, punctuation. Regenerable at any time from verbatimText.
    smartCleanText: nullableString,
    polishedAt: nullableNumber,
    polishModel: nullableString,
    // Which backend produced the verbatim text: 'openai-whisper' | 'gemini'.
    provider: nullableString,
    language: nullableString,
    durationMs: nullableNumber,
    // Epoch ms when the session started on-device.
    startedAt: nullableNumber,
    // Original timestamped audio — per-segment 16 kHz mono WAV artifacts in
    // Convex file storage with their wall-clock offsets from session start.
    segments: v.optional(
      v.array(
        v.object({
          storageId: v.string(),
          mimeType: v.string(),
          startMs: v.number(),
          endMs: v.number(),
          bytes: v.number(),
        })
      )
    ),
    // Verbatim text per segment (kept parallel to `segments` ordering by
    // explicit index so out-of-order offline replays still assemble right).
    segmentTexts: v.optional(
      v.array(
        v.object({
          index: v.number(),
          text: v.string(),
          provider: v.string(),
          at: v.number(),
        })
      )
    ),
    segmentCount: v.optional(v.number()),
    // ── MULTI-SPEAKER DIARIZATION (owner spec 2026-11-20): "conversation
    // mode" recordings — client consultations, witness conferences,
    // settlement meetings, court hearings. `multiSpeaker` is set at capture
    // time (the Vox Conversation toggle); `segmentTurns` holds the RAW
    // per-segment speaker turns from the diarizing transcriber (parallel to
    // segmentTexts by index: [{index, turns:[{speaker, text}]}]);
    // `speakerTurns` holds the FINAL reconciled result of the finalize-time
    // role-inference pass: {speakers:[{id, role, name, confidence}],
    // turns:[{speakerId, text}]} — text always from our own segment turns,
    // never the model's paraphrase.
    multiSpeaker: v.optional(v.boolean()),
    segmentTurns: v.optional(v.any()),
    speakerTurns: v.optional(v.any()),
    // Post-capture triage (quick captures): the single best next action.
    triageIntent: nullableString, // 'case_note' | 'schedule' | 'question' | 'share'
    triageMeta: v.optional(v.any()),
    // Linked destinations after the user acts on the triage card.
    matterId: nullableString,
    notePageId: nullableString,
    eventId: nullableString,
    // Hybrid Legal Pad: the lawyer's typed shorthand + the merged summary.
    shorthandText: nullableString,
    mergedSummary: nullableString,
    mergedAt: nullableNumber,
    error: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
    // ── DELETE TOMBSTONE (owner spec 2026-11-20: "deleting a note removes it
    // cleanly … so it never reappears"). A tombstoned row is hidden from
    // every read path and refuses in-flight uploads; it is physically swept
    // ~7 days after deletion (see deleteCapture).
    deleted: v.optional(v.boolean()),
    deletedAt: v.optional(v.number()),
  })
    .index("by_client_local_id", ["clientLocalId"])
    .index("by_firm_user", ["firmId", "userId"])
    .index("by_firm_created", ["firmId", "createdAt"]),

  // ─── VOICE INTELLIGENCE (owner spec, 2026-11-19: Wispr-Flow-grade) ──────
  // voiceDictionary — the per-user Personal Vocabulary silently learned from
  // Quick Capture draft edits ("Chinedoo" → "Chinedu") plus manual entries.
  // Terms are injected into transcription/polish/analysis prompts as
  // SPELLING HINTS so recognized names, firms and terms stabilize.
  voiceDictionary: defineTable({
    firmId: nullableString,
    userId: nullableString,
    term: v.string(),
    // "auto" = silently learned from an edit; "manual" = added by the user.
    source: nullableString,
    // Denormalised hit counter — bumped when the term is seen in edits.
    hits: v.optional(v.number()),
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm_user", ["firmId", "userId"])
    .index("by_firm_term", ["firmId", "userId", "term"]),

  // voiceSnippets — Spoken Snippets: reusable text blocks triggered by short
  // spoken commands ("insert chambers signature"). Firm-wide defaults are
  // seeded on first read; user snippets are private to their userId.
  voiceSnippets: defineTable({
    firmId: nullableString,
    // null userId = firm-wide default snippet.
    userId: nullableString,
    trigger: v.string(), // spoken trigger, e.g. "insert chambers signature"
    content: v.string(), // the text block expanded into the note
    isDefault: v.optional(v.boolean()),
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm_user", ["firmId", "userId"]),

  // ─── VOX SESSION CAPTURE (owner spec 2026-11-22: dual-mode Vox) ───────────
  // The Plaud-style Session Capture Mode (Mode B) lives in its own clean
  // tables, separate from the walkie-talkie voiceCaptures rows (Mode A,
  // quick dictation — untouched, zero regression). One voxSessions row per
  // recorded/uploaded session; speaker-attributed turns in
  // voxTranscriptSegments; the structured synthesis outputs in voxOutputs;
  // and cross-session search chunks in voxChunks (the Ask Aloa Vox index).
  // House hygiene applies everywhere: session-bearer auth, firm+user
  // scoping, delete tombstones, and audio retention windows.
  voxSessions: defineTable({
    // Idempotency key generated on-device (uuid) — offline replays of the
    // same session's segments can never double-book the row.
    clientLocalId: nullableString,
    firmId: nullableString,
    userId: nullableString,
    // Optional link to the Matter / Client File this session belongs to.
    matterId: nullableString,
    title: nullableString,
    // 'intake' | 'interview' | 'debrief' | 'court_note' | 'meeting'
    sessionType: nullableString,
    // 'mic' | 'system_audio' | 'upload'
    captureSource: nullableString,
    durationSeconds: nullableNumber,
    // Original timestamped audio — per-segment 16 kHz mono WAV artifacts in
    // Convex file storage with their wall-clock offsets from session start.
    segments: v.optional(
      v.array(
        v.object({
          storageId: v.string(),
          mimeType: v.string(),
          startMs: v.number(),
          endMs: v.number(),
          bytes: v.number(),
        })
      )
    ),
    segmentCount: v.optional(v.number()),
    // RAW per-segment diarized turns from the transcriber, parallel to
    // `segments` by index: [{index, startMs, endMs, turns:[{speaker, text}]}].
    // finalizeSession flattens + reconciles these into the final
    // speaker-attributed voxTranscriptSegments rows.
    segmentTurns: v.optional(v.any()),
    // Configurable retention window for the archived AUDIO (null = keep).
    // The daily sweep purges stored audio past this age while the
    // transcript + outputs remain (the written record is not deleted).
    retentionDays: v.optional(v.number()),
    audioPurgedAt: v.optional(v.number()),
    // 'recording' | 'transcribing' | 'synthesizing' | 'ready' | 'failed'
    status: nullableString,
    provider: nullableString,
    error: nullableString,
    // Epoch ms when the session started on-device.
    startedAt: nullableNumber,
    // Why the synthesis outputs are missing on an otherwise ready session
    // (no AI key / unparseable result) — the transcript stays usable.
    synthesisError: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
    deleted: v.optional(v.boolean()),
    deletedAt: v.optional(v.number()),
  })
    .index("by_client_local_id", ["clientLocalId"])
    .index("by_firm_user_created", ["firmId", "userId", "createdAt"])
    .index("by_firm_matter_created", ["firmId", "matterId", "createdAt"]),

  // voxTranscriptSegments — the speaker-attributed transcript, one row per
  // diarized speaker turn (or per segment for solo sessions). Speaker
  // labels are user-editable after capture; the text itself is never
  // edited (verbatim discipline).
  voxTranscriptSegments: defineTable({
    firmId: nullableString,
    userId: nullableString,
    sessionId: v.id("voxSessions"),
    segmentIndex: v.number(),
    // Display label, default "Speaker 1", "Speaker 2"… — user-editable.
    speakerLabel: v.string(),
    // 'counsel' | 'client' | 'witness' | 'other'
    speakerRole: v.string(),
    startMs: v.number(),
    endMs: v.number(),
    text: v.string(),
    confidence: v.optional(v.number()),
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_session", ["sessionId", "segmentIndex"])
    .index("by_firm_user", ["firmId", "userId"]),

  // voxOutputs — the one-click legal synthesis for a session: the file
  // note, the action & deadline checklist, and the visual issue & fact
  // map. Regenerated wholesale by finalizeSession; customDrafts append.
  voxOutputs: defineTable({
    firmId: nullableString,
    userId: nullableString,
    sessionId: v.id("voxSessions"),
    fileNoteMarkdown: nullableString,
    actionItems: v.optional(
      v.array(
        v.object({
          id: v.string(),
          task: v.string(),
          owner: v.string(),
          dueDateText: v.string(),
          completed: v.boolean(),
        })
      )
    ),
    // Structured tree: [{ category: 'key_facts'|'admissions_contradictions'|
    // 'open_questions'|'next_steps', nodes: string[] }]
    issueMap: v.optional(
      v.array(v.object({ category: v.string(), nodes: v.array(v.string()) }))
    ),
    customDrafts: v.optional(
      v.array(
        v.object({
          // 'client_recap' | 'internal_memo' | 'instruction_confirmation'
          type: v.string(),
          content: v.string(),
          createdAt: v.number(),
        })
      )
    ),
    generatedAt: nullableNumber,
    model: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_session", ["sessionId"]),

  // voxChunks — the cross-session search index powering "Ask Aloa Vox":
  // chunked transcript turns and file notes with their session + timestamp
  // so every answer can cite Session Title + [MM:SS]. Strictly scoped by
  // firmId+userId (filter fields on the search index — never leaks across
  // workspaces).
  voxChunks: defineTable({
    firmId: nullableString,
    userId: nullableString,
    matterId: nullableString,
    sessionId: v.id("voxSessions"),
    // 'transcript' | 'file_note'
    kind: v.string(),
    // Offset of this chunk's first word from session start (citation tag).
    timestampMs: v.number(),
    text: v.string(),
    createdAt: nullableString,
  })
    .index("by_firm_user", ["firmId", "userId"])
    .index("by_session", ["sessionId"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["firmId", "userId"],
    }),

  // authorityLibrary — the firm's VERIFIED legal authorities (owner spec
  // 2026-11-19, §6.2 "No fabricated citations"): written addresses and
  // briefs may cite ONLY entries from this table. Ships EMPTY; the firm
  // populates it via the editor's "Add authority" action or the CSV import
  // (convex/authorityLibrary.ts importAuthoritiesCsv).
  authorityLibrary: defineTable({
    firmId: nullableString,
    // The citation as it should print, e.g. "[2023] NWLR (Pt 1291) 1".
    citation: v.string(),
    court: nullableString,
    year: nullableString,
    // The proposition the authority supports (for the verify pill).
    proposition: nullableString,
    // Counsel has verified this authority against the report.
    verified: v.optional(v.boolean()),
    // Who added it and when (audit).
    addedBy: nullableString,
    createdAt: nullableString,
    updatedAt: nullableString,
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_citation", ["firmId", "citation"]),

  // ═══════════════════════════════════════════════════════════════════════
  // AGENT & KNOWLEDGE SYSTEM — 5-layer model
  //   Layer 1  Agent Directory        → agentDirectory + agentFolderAssignments
  //   Layer 2  Knowledge & Folders    → knowledgeFolders + knowledgeItems
  //   Layer 3  Execution Engine       → agentExecutions
  //   Layer 4  Quality & Verification → agentEvaluations
  //   Layer 5  Continuous Improvement → improvementProposals (+ user_feedback above)
  //
  // TENANT ISOLATION (non-negotiable): every row carries firmId. Rows with
  // firmId === "system" are global seed rows (default taxonomy, agent
  // registry) — readable by all firms, writable only by founder/admin.
  // Every query/mutation derives firmId from the verified session and NEVER
  // from caller-supplied args.
  //
  // Pure logic (authority ranking, folder inheritance, QC profiles, pipeline)
  // lives in src/agent-system/*.ts so it is unit-testable without Convex.
  // ═══════════════════════════════════════════════════════════════════════

  // ─── Layer 1: Agent Directory ──────────────────────────────────────────
  // One row per agent that ACTUALLY exists in the codebase (audited, not
  // speculative). Seeded from src/agent-system/registry.ts by
  // agentDirectory.seedAgentDirectory. instructionSource points at the real
  // file so the directory cannot drift from the implementation silently.
  agentDirectory: defineTable({
    firmId: v.string(),                       // "system" for registry rows
    agentKey: v.string(),                     // stable slug, e.g. "aloa"
    name: v.string(),
    product: v.string(),                      // "vega" | "atrium" | "komplete" | "all"
    purpose: v.string(),
    instructionSource: v.string(),            // repo path of the system instruction
    executionMode: v.string(),                // "client_sdk" | "convex_action"
    model: v.string(),                        // model in use at audit time
    tools: v.optional(v.array(v.string())),
    outputType: v.optional(v.string()),
    status: v.string(),                       // "active" | "disabled"
    auditWeaknesses: v.optional(v.array(v.string())),
    recommendation: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_agentKey", ["agentKey"])
    .index("by_firm", ["firmId"]),

  // Agent ↔ Folder assignment. An agent only sees knowledge from folders it
  // is assigned to (least-privilege context), filtered further by the
  // folder's product/jurisdiction/authority-floor metadata.
  agentFolderAssignments: defineTable({
    firmId: v.string(),
    agentKey: v.string(),
    folderId: v.id("knowledgeFolders"),
    role: v.optional(v.string()),             // "instructions" | "knowledge" | "templates" | "procedures" | "approved" | "evaluation"
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_agent", ["firmId", "agentKey"])
    .index("by_folder", ["folderId"]),

  // ─── Layer 2: Knowledge & Folder System ─────────────────────────────────
  // Folder class A–F per the redevelopment brief. Folders carry metadata
  // (product, jurisdiction, authorityFloor, inheritanceMode); children
  // inherit parent metadata unless they override it. In "strict" mode a
  // child may only TIGHTEN the authority floor (raise the minimum rank),
  // never loosen it. Resolution logic: src/agent-system/folders.ts
  knowledgeFolders: defineTable({
    firmId: v.string(),
    key: v.string(),                          // stable slug within the firm
    name: v.string(),
    folderClass: v.string(),                  // "A_agent_instructions" | "B_knowledge_reference" | "C_templates_examples" | "D_procedures_workflows" | "E_approved_institutional" | "F_evaluation_testing"
    parentId: v.optional(v.id("knowledgeFolders")),
    product: v.string(),                      // "vega" | "atrium" | "komplete" | "all"
    jurisdiction: v.string(),                 // "NG" (federal) | state code e.g. "NG-LA" | "all"
    authorityFloor: v.optional(v.number()),   // minimum acceptable authority rank (1 strongest … 8 unverified)
    inheritanceMode: v.optional(v.string()),  // "strict" | "open" (default strict)
    description: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_key", ["firmId", "key"])
    .index("by_firm_class", ["firmId", "folderClass"]),

  // Knowledge items are REFERENCE DATA. Their content is never treated as
  // instructions (see src/agent-system/knowledgeContext.ts, which wraps and
  // sanitises item text before it reaches a model). Versioning: approving a
  // change creates a NEW row with version+1 and supersedesItemId pointing at
  // the previous row; the previous row is kept (status "archived") so
  // rollback is a pointer flip, never data loss.
  knowledgeItems: defineTable({
    firmId: v.string(),
    folderId: v.optional(v.id("knowledgeFolders")),
    title: v.string(),
    topicKey: v.optional(v.string()),         // normalised subject key used for conflict detection
    summary: v.optional(v.string()),
    content: v.string(),
    authorityRank: v.number(),                // 1 primary legislation … 8 unverified
    authorityLabel: v.string(),
    citation: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    jurisdiction: v.string(),                 // "NG" | state code | "all"
    product: v.string(),
    status: v.string(),                       // "draft" | "approved" | "archived"
    version: v.number(),
    supersedesItemId: v.optional(v.id("knowledgeItems")),
    verifiedAt: v.optional(v.number()),
    verifiedBy: v.optional(v.string()),
    conflictWithItemId: v.optional(v.id("knowledgeItems")),
    conflictNote: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sourceType: v.optional(v.string()),       // "upload" | "manual" | "statute" | "precedent" | "template"
    storageId: v.optional(v.id("_storage")),
    createdBy: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_folder", ["folderId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm_topic", ["firmId", "topicKey"]),

  // ─── Layer 3: Execution Engine ──────────────────────────────────────────
  // One row per pipeline run (drafting pipeline, analysis, chat task). Each
  // stage records status + timing so failures are attributable.
  agentExecutions: defineTable({
    firmId: v.string(),
    agentKey: v.string(),
    userId: v.optional(v.string()),
    executionType: v.string(),                // "drafting_pipeline" | "analysis" | "chat_task"
    status: v.string(),                       // "running" | "completed" | "failed"
    documentCategory: v.optional(v.string()),
    model: v.optional(v.string()),
    input: v.optional(v.any()),
    stages: v.optional(v.array(v.any())),     // [{ stage, status, startedAt, finishedAt, detail }]
    output: v.optional(v.any()),
    knowledgeItemIds: v.optional(v.array(v.id("knowledgeItems"))),
    // Skill-driven architecture (Phase 3): which skill keys + versions were
    // ACTIVE for this run — [{ skillKey, version }] from matchSkills. Additive;
    // chat turns record the same on the aloaMessages row's metadata.
    skillVersions: v.optional(v.any()),
    // D2 (context visibility, 2026-12-30): what ACTUALLY happened to the
    // drafting context — { matterFacts: 'loaded:N' | 'none' | 'unavailable',
    // skills: 'loaded:key@vN' | 'none' | 'procedures_missing' | 'selection_failed' }.
    // A contextualised draft can never be claimed silently.
    contextProvenance: v.optional(v.any()),
    evaluationId: v.optional(v.id("agentEvaluations")),
    errorMessage: v.optional(v.string()),
    matterId: v.optional(v.id("matters")),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_agent", ["firmId", "agentKey"])
    .index("by_firm_status", ["firmId", "status"]),

  // ─── Layer 4: Quality & Verification ────────────────────────────────────
  // One row per quality review of an output against a QC profile.
  agentEvaluations: defineTable({
    firmId: v.string(),
    executionId: v.optional(v.id("agentExecutions")),
    agentKey: v.string(),
    documentCategory: v.string(),
    profileVersion: v.string(),
    score: v.number(),                        // 0..100
    passed: v.boolean(),
    findings: v.array(v.any()),               // [{ checkId, label, severity, status, message }]
    reviewer: v.string(),                     // "deterministic" | "llm" | userId
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_execution", ["executionId"])
    .index("by_firm_agent", ["firmId", "agentKey"]),

  // ─── Layer 5: Continuous Improvement ────────────────────────────────────
  // Approval workflow: proposed → under_review → approved | rejected;
  // approved → superseded (when a newer proposal replaces it). Approval of a
  // knowledge-targeted proposal creates a new knowledge item version and
  // records a regression result (re-evaluation of linked executions).
  improvementProposals: defineTable({
    firmId: v.string(),
    agentKey: v.optional(v.string()),
    title: v.string(),
    problem: v.string(),
    proposal: v.string(),
    evidence: v.optional(v.any()),            // { feedbackIds, evaluationIds, executionIds }
    status: v.string(),                       // "proposed" | "under_review" | "approved" | "rejected" | "superseded"
    targetItemId: v.optional(v.id("knowledgeItems")),
    appliedItemVersion: v.optional(v.number()),
    supersedesProposalId: v.optional(v.id("improvementProposals")),
    createdBy: v.string(),
    reviewedBy: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    reviewNote: v.optional(v.string()),
    regressionResult: v.optional(v.any()),    // { ran: boolean, before, after, regressions: [] }
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_status", ["firmId", "status"]),

  // ─── Layer 6: Skill Directory (skill-driven architecture Phase 2) ───────
  // A skill is a registered, versioned capability record that REFERENCES
  // existing assets — folder KEYS (never content copies), tool names, QC
  // profile keys. Seeded from src/agent-system/skillCatalogue.ts by
  // convex/skillDirectory.seedSkillDirectory (idempotent, admin-only), the
  // same pattern as agentDirectory. "system" rows are the registry; firm rows
  // are per-firm status overrides (active/disabled) exactly like the agent
  // directory. Lifecycle status (experimental/tested/approved/deprecated)
  // lives on the system row; the production gate (only tested/approved reach
  // chat) is enforced in src/agent-system/skillCatalogue.ts.
  skills: defineTable({
    firmId: v.string(),                      // "system" for registry rows
    skillKey: v.string(),                    // stable slug, e.g. "court_rules_compliance"
    name: v.string(),
    description: v.string(),                 // one line, used in the chat catalogue block
    domain: v.string(),                      // research|drafting|litigation|practice_mgmt|finance|institutional|property
    jurisdiction: v.string(),                // "NG" | state code | "all"
    product: v.string(),                     // "vega" | "atrium" | "komplete" | "all"
    activation: v.any(),                      // { triggers: string[], taskTypes: string[], requiredContext?: string[] }
    procedure: v.string(),                   // the SKILL.md procedure text (A-class instruction content)
    referenceFolderKeys: v.optional(v.array(v.string())), // folder KEYS (B) — resolved to ids at selection time
    templateFolderKeys: v.optional(v.array(v.string())),   // folder KEYS (C)
    tools: v.optional(v.array(v.string())),   // existing chat tool/engine keys (ASSISTANT_ENGINE_ACCESS still guards)
    outputContract: v.any(),                 // { shape, qualityProfile, limitations[], humanReviewRequired }
    requires: v.optional(v.array(v.string())),      // other skillKeys that must co-activate
    conflictsWith: v.optional(v.array(v.string())),  // other skillKeys never co-activated
    status: v.string(),                      // lifecycle: experimental | tested | approved | deprecated
    visibility: v.optional(v.union(v.literal("user"), v.literal("internal"))), // absent = user; internal = back-end only (Admin activation, never in user catalogues)
    version: v.number(),
    changelog: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_skillKey", ["skillKey"])
    .index("by_firm", ["firmId"])
    .index("by_firm_status", ["firmId", "status"]),

// PHASE 0 REVERT: schemaValidation must stay false until all inserts are
// audited. Enabling it broke signup because many existing mutations insert
// data that doesn't conform to the strict schema validators (missing
// createdAt/updatedAt, wrong timestamp types, extra fields not in schema).
// To enable safely: run a full audit pass fixing every insert, THEN flip.

  // ─── ROUND 55 (owner spec Chunk 5.2): SECURE FILE LINKS — the authorized
  // download proxy for document files. The client asks for a link to a
  // DOCUMENT (authed, firm-verified, per-file ownership enforced — closing
  // the deferred gap noted on getFileUrl); the server hands back
  // /api/file/<one-time-token> on the APP origin, so the user-facing
  // download never exposes the raw Convex deployment/storage origin, and
  // the served filename is the clean document name. Only the SHA-256 HASH
  // of each token is stored — a leaked row is not a usable capability.
  // Tokens are single-use and expire in 5 minutes.
  secure_file_links: defineTable({
    tokenHash: v.string(),
    storageId: v.string(),
    firmId: v.string(),
    documentId: v.optional(v.string()),
    fileName: v.optional(v.string()),
    contentType: v.optional(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_expiresAt", ["expiresAt"]),

  tax_profiles: defineTable({
    firmId: v.string(),
    tin: v.optional(v.string()),
    entityType: v.optional(v.string()),
    annualTurnoverKobo: v.optional(v.number()),
    fixedAssetsIndicator: v.optional(v.string()),
    vatRegistrationStatus: v.optional(v.string()),
    taxAuthority: v.optional(v.string()),
    stateOfTaxRegistration: v.optional(v.string()),
    propertyRole: v.optional(v.string()),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_firm", ["firmId"]),

  tax_rules: defineTable({
    firmId: v.string(),
    ruleKey: v.string(),
    label: v.string(),
    rateBasisPoints: v.optional(v.number()),
    thresholdKobo: v.optional(v.number()),
    sourceName: v.string(),
    sourceReference: v.string(),
    effectiveFrom: v.string(),
    effectiveTo: v.optional(v.string()),
    verificationStatus: v.string(),
    verifiedBy: v.optional(v.string()),
    verifiedAt: v.optional(v.number()),
    createdAt: v.number(),
    createdBy: v.string(),
    updatedAt: v.number(),
    updatedBy: v.string(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_key", ["firmId", "ruleKey"]),

  tax_entries: defineTable({
    firmId: v.string(),
    product: v.string(),
    kind: v.string(),
    amountKobo: v.number(),
    taxBaseKobo: v.optional(v.number()),
    transactionDate: v.optional(v.string()),
    taxAmountKobo: v.optional(v.number()),
    treatment: v.string(),
    propertyRole: v.optional(v.string()),
    sourceType: v.optional(v.string()),
    sourceRecordId: v.optional(v.string()),
    externalReference: v.optional(v.string()),
    evidenceReferences: v.array(v.object({
      sourceType: v.union(v.literal("invoice"), v.literal("receipt"), v.literal("payment"), v.literal("ledger_entry"), v.literal("service_charge"), v.literal("trust_transaction"), v.literal("expense"), v.literal("credit_note"), v.literal("property"), v.literal("manual")),
      sourceRecordId: v.optional(v.string()),
      reference: v.optional(v.string()),
      description: v.optional(v.string()),
    })),
    tinPresent: v.optional(v.boolean()),
    creditDocumentationPresent: v.optional(v.boolean()),
    mixedLinesSeparated: v.optional(v.boolean()),
    trustNature: v.optional(v.string()),
    boundaryOrClassificationNeedsReview: v.optional(v.boolean()),
    ruleId: v.optional(v.id("tax_rules")),
    reviewFlags: v.array(v.object({ code: v.string(), message: v.string() })),
    status: v.string(),
    createdAt: v.number(),
    createdBy: v.string(),
    reversalOfId: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_product", ["firmId", "product"])
    .index("by_firm_source", ["firmId", "sourceRecordId"]),

  tax_disposals: defineTable({
    firmId: v.string(),
    product: v.literal("property"),
    propertyRole: v.string(),
    sourceRecordId: v.string(),
    externalReference: v.string(),
    proceedsKobo: v.number(),
    acquisitionCostKobo: v.number(),
    improvementCostsKobo: v.number(),
    disposalCostsKobo: v.number(),
    gainKobo: v.number(),
    reviewRequired: v.literal(true),
    description: v.string(),
    createdAt: v.number(),
    createdBy: v.string(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_source", ["firmId", "sourceRecordId"])
    .index("by_firm_reference", ["firmId", "externalReference"]),

  tax_audit_log: defineTable({
    firmId: v.string(),
    action: v.string(),
    recordType: v.string(),
    recordId: v.string(),
    actorId: v.string(),
    actorEmail: v.optional(v.string()),
    reason: v.string(),
    beforeState: v.optional(v.any()),
    afterState: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_record", ["firmId", "recordId"]),

  // ─── WHT Credit Note Ledger (2026-12-17, Master Blueprint CHUNK 3) ───────
  // Corporate clients deduct withholding tax at source (5% with TIN / 10%
  // without on legal professional fees; 10% on corporate rent). The
  // deducted WHT is a receivable credit the firm reconciles against its
  // own tax liabilities — one row per credit note, additive ledger,
  // one-way status transitions (recorded → reconciled | disputed).
  wht_credit_notes: defineTable({
    firmId: v.string(),
    invoiceId: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    amountKobo: v.number(),
    creditNoteNumber: v.string(),
    taxAuthority: v.string(), // 'FIRS' | 'State IRS'
    product: v.string(), // 'legal' | 'property'
    status: v.string(), // 'recorded' | 'reconciled' | 'disputed'
    period: v.optional(v.string()), // ISO YYYY-MM
    note: v.optional(v.string()),
    reconciledAt: v.optional(v.number()),
    reconciledBy: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_client", ["firmId", "clientId"])
    .index("by_firm_invoice", ["firmId", "invoiceId"]),

  // ─── FIRS ATRS 2026 Fiscalization (2026-12-17, Master Blueprint CHUNK 5) ─
  // Firm signing configuration (vat_number, business_place,
  // business_device). The OAuth client_secret NEVER lives here — it is a
  // Convex env var read only by the node action (atrsNode.ts).
  atrs_settings: defineTable({
    firmId: v.string(),
    environment: v.string(), // 'production' | 'sandbox'
    vatNumber: v.string(),
    businessPlace: v.string(),
    businessDevice: v.string(),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_firm", ["firmId"]),

  // One row per fiscalization attempt family: queued → submitting →
  // fiscalized (IRN + QR payload) | failed after 3 attempts. The queue is
  // the offline-tolerance mechanism — transactions are never lost while
  // ATRS or the network is down (statutory penalty exposure otherwise).
  atrs_bills: defineTable({
    firmId: v.string(),
    appContext: v.string(), // 'vega_legal_fee_note' | 'atrium_rent_demand' | 'atrium_service_charge_receipt'
    sourceId: v.string(),
    sourceNumber: v.string(),
    buyerName: v.string(),
    buyerTin: v.optional(v.string()),
    lines: v.array(v.object({
      id: v.string(),
      description: v.string(),
      subtotalKobo: v.number(),
      vatKobo: v.number(),
    })),
    totalSubtotalKobo: v.number(),
    totalVatKobo: v.number(),
    issuedAt: v.string(),
    status: v.string(), // 'queued' | 'submitting' | 'fiscalized' | 'failed'
    attempts: v.number(),
    irn: v.optional(v.string()),
    qrPayload: v.optional(v.string()),
    responseJson: v.optional(v.string()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.string(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_source", ["firmId", "sourceId"])
    .index("by_firm_status", ["firmId", "status"]),

  // ─── Tax Compliance Obligations (2026-12-17, owner brief §6) ──────────────
  // The GUIDED layer of Tax & Compliance: one row per obligation the firm is
  // actively working (VAT on legal fees, WHT on rent, PAYE, Land Use
  // Charge…), each created from a PracticePro starter TEMPLATE the firm
  // opts into. Templates deliberately carry NO statutory rates, thresholds
  // or deadlines — the obligation starts as 'template_unverified' and only
  // a firm Admin's explicit confirmation flips it to 'firm_confirmed'.
  // Status transitions and checklist ticks land in tax_audit_log, so the
  // workflow keeps the same immutable-audit philosophy as the evidence
  // ledger it sits beside.
  tax_obligations: defineTable({
    firmId: v.string(),
    product: v.union(v.literal("legal"), v.literal("property")),
    templateKey: v.optional(v.string()),
    title: v.string(),
    category: v.string(),           // 'vat' | 'wht' | 'paye' | 'cit' | 'land_use_charge' | 'levy' | 'remittance' | 'filing' | 'custom'
    description: v.optional(v.string()),
    periodLabel: v.optional(v.string()),   // e.g. "FY 2026" / "Q1 2026" / "January 2026"
    periodStart: v.optional(v.string()),
    periodEnd: v.optional(v.string()),
    dueDate: v.optional(v.string()),       // ISO yyyy-mm-dd — always firm-entered, never seeded
    responsiblePerson: v.optional(v.string()),
    status: v.string(),                    // not_started | in_progress | awaiting_information | ready_for_review | completed
    verificationBasis: v.string(),         // 'template_unverified' | 'firm_confirmed'
    checklist: v.optional(v.array(v.object({
      id: v.string(),
      label: v.string(),
      done: v.boolean(),
      doneAt: v.optional(v.number()),
      doneBy: v.optional(v.string()),
    }))),
    notes: v.optional(v.string()),
    completedAt: v.optional(v.number()),
    createdBy: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_product", ["firmId", "product"]),

  reminderLogs: defineTable({
    firmId: v.string(),
    dedupKey: v.string(),
    entityType: v.union(v.literal("matter"), v.literal("event")),
    entityId: v.string(),
    targetDateISO: v.string(),
    offsetDays: v.number(),
    recipientType: v.union(v.literal("lawyer"), v.literal("client")),
    recipientId: v.string(),
    channel: v.union(v.literal("in_app"), v.literal("email"), v.literal("whatsapp")),
    status: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")),
    errorReason: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
    sentAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_dedup_key", ["dedupKey"])
    .index("by_firm", ["firmId"]),

  // ─── legacy_migration_refs — the migration reference ledger ────────────────
  // The auditable old→new record map for the legacy Convex import
  // (scripts/migrate-legacy-convex.ts). ONE row per legacy record touched by
  // an approved migration batch: where it came from (source deployment +
  // table + legacy _id + per-record checksum), where it went (target table +
  // new _id), which cohort approved it, what transformation version touched
  // it, and its current migration status. This ledger is what makes an
  // approved import IDEMPOTENT (a rerun looks up the ledger first and never
  // re-inserts a record that already migrated) and what makes it REVERSIBLE
  // (the ledger is the authoritative list of what an import created).
  // Ops-only: written exclusively by the migrations:* internal functions
  // (convex/migrations.ts) invoked with the deploy key; never from a client.
  legacy_migration_refs: defineTable({
    // The approved batch this row belongs to (e.g. "batch-1"); all rows of a
    // cohort share it — rollback and idempotency are batch-scoped.
    migrationId: v.string(),
    // Where the record came from: the legacy deployment identity (pinned:
    // gregarious-malamute-537), its table and legacy _id.
    sourceDeployment: v.string(),
    sourceTable: v.string(),
    sourceId: v.string(),
    // Per-record provenance: sha256 of the canonical JSON of the legacy
    // record as read from the approved export.
    recordChecksum: v.string(),
    // Where the record went: the current table and the NEW _id minted by the
    // target (absent while status is 'rejected' — nothing was created).
    targetTable: v.string(),
    targetId: v.optional(v.string()),
    // Cohort identity carried from the approval manifest.
    cohort: v.string(),
    // imported        → pass 1 created the target row (refs still legacy)
    // refs_resolved   → pass 2 remapped + validated every reference
    // rejected        → NOT imported; outcome carries the reason
    // rolled_back     → created by this batch, then compensated (deleted)
    status: v.union(
      v.literal("imported"),
      v.literal("refs_resolved"),
      v.literal("rejected"),
      v.literal("rolled_back"),
    ),
    // Which version of the per-table transformation produced this row.
    transformVersion: v.number(),
    // Human-readable outcome detail (rejection reasons, remap notes).
    outcome: v.optional(v.string()),
    // Provenance of the legacy record's system metadata (pass 1 strips
    // _creationTime from the inserted doc; it survives here).
    sourceCreationTime: v.optional(v.number()),
    // The firmId the record belonged to in the legacy data (tenant-isolation
    // evidence: pass 2 verifies every remapped reference stays in-firm).
    sourceFirmId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_source", ["sourceDeployment", "sourceTable", "sourceId"])
    .index("by_migration", ["migrationId", "status"])
    .index("by_target", ["targetTable", "targetId"]),
  // ════════════════════════════════════════════════════════════════════════
  // ATRIUM SHORTLET (Stage 1 foundation — branch feature/atrium-shortlet-stage1)
  // ADR-0008 + docs/shortlet/README.md. ALL ADDITIVE; no existing table changes
  // beyond optional `shortletReservationId` reference fields on tasks,
  // maintenance_tickets, invoices and receipts.
  //
  // NIGHT INVENTORY RULES:
  //   • shortlet_availability_nights is the authoritative availability record.
  //   • Convex has NO unique indexes: uniqueness of a night is enforced with a
  //     per-listing shortlet_inventory_anchors row. Every hold/reserve/release/
  //     expire mutation reads AND patches the anchor inside the same
  //     transaction; Convex OCC serialises the conflicting writers, the loser
  //     retries and then sees the winner's rows → structured conflict error.
  //     The (listingId, nightDate) index is a LOOKUP index, not a constraint.
  //   • Money is integer KOBO. Nights are local dates "YYYY-MM-DD"
  //     (property timezone, default Africa/Lagos). A stay occupies check-in
  //     night through the night BEFORE checkout.
  // ════════════════════════════════════════════════════════════════════════

  shortlet_listings: defineTable({
    firmId: v.string(),
    propertyId: v.optional(v.string()),
    unitRef: v.optional(v.string()),
    title: v.string(),
    slug: v.string(),
    description: v.optional(v.string()),
    accommodationType: v.optional(v.string()),
    maxGuests: v.optional(v.number()),
    bedrooms: v.optional(v.number()),
    bathrooms: v.optional(v.number()),
    amenities: v.optional(v.array(v.string())),
    locationNote: v.optional(v.string()),
    directions: v.optional(v.string()),
    photos: v.optional(v.array(v.object({
      storageId: v.optional(v.string()),
      url: v.optional(v.string()),
      caption: v.optional(v.string()),
      order: v.optional(v.number()),
    }))),
    checkInTime: v.optional(v.string()),
    checkOutTime: v.optional(v.string()),
    houseRules: v.optional(v.array(v.string())),
    baseNightlyKobo: v.optional(v.number()),
    weekendNightlyKobo: v.optional(v.number()),
    cleaningFeeKobo: v.optional(v.number()),
    extraGuestFeeKobo: v.optional(v.number()),
    extraGuestThreshold: v.optional(v.number()),
    refundableDepositKobo: v.optional(v.number()),
    minStayNights: v.optional(v.number()),
    maxStayNights: v.optional(v.number()),
    status: v.string(), // draft | published | blocked | suspended
    ownerId: v.optional(v.string()),
    timezone: v.optional(v.string()),
    wifiNote: v.optional(v.string()),
    accessNote: v.optional(v.string()),
    emergencyContact: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.optional(v.string()),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_slug", ["firmId", "slug"])
    .index("by_property", ["propertyId"])
    .index("by_firm_status", ["firmId", "status"]),

  shortlet_pricing_rules: defineTable({
    firmId: v.string(),
    listingId: v.id("shortlet_listings"),
    label: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    nightlyKobo: v.optional(v.number()),
    weekendNightlyKobo: v.optional(v.number()),
    weeklyDiscountPct: v.optional(v.number()),
    minStayNights: v.optional(v.number()),
    maxStayNights: v.optional(v.number()),
    extraGuestFeeKobo: v.optional(v.number()),
    cleaningFeeKobo: v.optional(v.number()),
    closedToArrival: v.optional(v.boolean()),
    closedToDeparture: v.optional(v.boolean()),
    priority: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_listing", ["listingId"])
    .index("by_firm", ["firmId"]),

  shortlet_availability_nights: defineTable({
    firmId: v.string(),
    listingId: v.id("shortlet_listings"),
    nightDate: v.string(),
    state: v.string(), // held | reserved | confirmed | blocked | maintenance
    holdId: v.optional(v.string()),
    reservationId: v.optional(v.string()),
    blockedReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_listing_night", ["listingId", "nightDate"])
    .index("by_reservation", ["reservationId"])
    .index("by_hold", ["holdId"])
    .index("by_firm_state", ["firmId", "state"]),

  shortlet_inventory_anchors: defineTable({
    firmId: v.string(),
    listingId: v.id("shortlet_listings"),
    version: v.number(),
    updatedAt: v.number(),
  })
    .index("by_listing", ["listingId"]),

  shortlet_holds: defineTable({
    firmId: v.string(),
    listingId: v.id("shortlet_listings"),
    checkIn: v.string(),
    checkOut: v.string(),
    status: v.string(), // active | converted | expired | released
    expiresAt: v.number(),
    quote: v.optional(v.any()),
    guestEmail: v.optional(v.string()),
    source: v.optional(v.string()), // hosted | widget | staff | api
    idempotencyKey: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_listing", ["listingId"])
    .index("by_status_expiry", ["status", "expiresAt"])
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_firm", ["firmId"]),

  shortlet_reservations: defineTable({
    firmId: v.string(),
    listingId: v.id("shortlet_listings"),
    guestId: v.optional(v.string()),
    status: v.string(), // enquiry|held|reserved|confirmed|checked_in|checked_out|closed|cancelled|no_show|expired
    checkIn: v.string(),
    checkOut: v.string(),
    nights: v.number(),
    adults: v.optional(v.number()),
    children: v.optional(v.number()),
    source: v.optional(v.string()),
    externalRef: v.optional(v.string()),
    quoteSnapshot: v.optional(v.any()),
    accommodationKobo: v.optional(v.number()),
    extrasKobo: v.optional(v.number()),
    cleaningKobo: v.optional(v.number()),
    depositKobo: v.optional(v.number()),
    totalKobo: v.optional(v.number()),
    paymentState: v.optional(v.string()), // unpaid|partial|paid|refund_pending|refunded|failed|chargeback
    holdId: v.optional(v.string()),
    cancellationPolicySnapshot: v.optional(v.any()),
    notes: v.optional(v.string()),
    confirmedBy: v.optional(v.string()),
    confirmationMethod: v.optional(v.string()), // provider_verified | operator_manual
    cancelledReason: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    createdBy: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_listing", ["listingId"])
    .index("by_guest", ["guestId"])
    .index("by_firm_checkin", ["firmId", "checkIn"])
    .index("by_firm_checkout", ["firmId", "checkOut"])
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_hold", ["holdId"]),

  shortlet_guests: defineTable({
    firmId: v.string(),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    consentAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_email", ["firmId", "email"])
    .index("by_firm_phone", ["firmId", "phone"]),

  shortlet_portal_tokens: defineTable({
    firmId: v.string(),
    reservationId: v.id("shortlet_reservations"),
    tokenHash: v.string(),
    tokenPrefix: v.optional(v.string()),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastSeenAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_reservation", ["reservationId"])
    .index("by_expiry", ["expiresAt"]),

  shortlet_payments: defineTable({
    firmId: v.string(),
    reservationId: v.id("shortlet_reservations"),
    purpose: v.string(), // accommodation | deposit | extra | refund
    quoteAmountKobo: v.optional(v.number()),
    amountKobo: v.number(),
    currency: v.optional(v.string()),
    provider: v.optional(v.string()), // paystack | manual
    providerReference: v.optional(v.string()),
    status: v.string(), // unpaid|partial|paid|refund_pending|refunded|failed|chargeback
    verificationMethod: v.optional(v.string()), // provider_verified | operator_manual | provider_refund
    amountReceivedKobo: v.optional(v.number()),
    outstandingKobo: v.optional(v.number()),
    paidAt: v.optional(v.number()),
    refundedAt: v.optional(v.number()),
    refundReference: v.optional(v.string()),
    recordedBy: v.optional(v.string()),
    evidenceNote: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_reservation", ["reservationId"])
    .index("by_firm", ["firmId"])
    .index("by_provider_reference", ["providerReference"])
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_firm_status", ["firmId", "status"]),

  shortlet_service_items: defineTable({
    firmId: v.string(),
    listingId: v.optional(v.id("shortlet_listings")),
    name: v.string(),
    description: v.optional(v.string()),
    priceKobo: v.number(),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_listing", ["listingId"]),

  shortlet_service_requests: defineTable({
    firmId: v.string(),
    reservationId: v.id("shortlet_reservations"),
    serviceItemId: v.id("shortlet_service_items"),
    serviceName: v.optional(v.string()),
    requestedAt: v.number(),
    requestedBy: v.optional(v.string()),
    requestedPriceKobo: v.optional(v.number()),
    approvedPriceKobo: v.optional(v.number()),
    status: v.string(), // requested | approved | rejected | fulfilled | charged | cancelled
    approvedBy: v.optional(v.string()),
    fulfilledAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_reservation", ["reservationId"])
    .index("by_firm_status", ["firmId", "status"]),

  shortlet_owner_contracts: defineTable({
    firmId: v.string(),
    ownerContactId: v.optional(v.string()),
    ownerName: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    managementFeePct: v.number(),
    expenseRules: v.optional(v.string()),
    settlementFrequency: v.optional(v.string()),
    effectiveFrom: v.string(),
    effectiveTo: v.optional(v.string()),
    status: v.string(), // active | superseded | ended
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_owner", ["ownerContactId"])
    .index("by_property", ["propertyId"]),

  shortlet_owner_statements: defineTable({
    firmId: v.string(),
    ownerContactId: v.optional(v.string()),
    ownerName: v.optional(v.string()),
    periodStart: v.string(),
    periodEnd: v.string(),
    lines: v.optional(v.array(v.object({
      kind: v.string(), // reservation | refund | expense | fee | correction
      reservationId: v.optional(v.string()),
      label: v.string(),
      amountKobo: v.number(),
    }))),
    grossAccommodationKobo: v.number(),
    refundsKobo: v.number(),
    expensesKobo: v.number(),
    managementFeeKobo: v.number(),
    netPayableKobo: v.number(),
    depositsHeldKobo: v.number(),
    status: v.string(), // draft | issued | paid
    paidRef: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    corrections: v.optional(v.array(v.object({
      at: v.string(),
      by: v.string(),
      note: v.string(),
      adjustmentKobo: v.number(),
    }))),
    issuedAt: v.optional(v.number()),
    issuedBy: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_firm", ["firmId"])
    .index("by_owner", ["ownerContactId"])
    .index("by_firm_period", ["firmId", "periodStart"])
    .index("by_status", ["firmId", "status"]),

  shortlet_embed_configs: defineTable({
    firmId: v.string(),
    // kind: 'widget' (iframe snippet) | 'hosted' (the operator's booking page).
    // Hosted pages are addressed by slug; widgets by the embed token.
    kind: v.optional(v.union(v.literal("widget"), v.literal("hosted"))),
    slug: v.optional(v.string()),
    name: v.optional(v.string()),
    listingIds: v.array(v.id("shortlet_listings")),
    allowedOrigins: v.array(v.string()),
    tokenHash: v.string(),
    tokenPrefix: v.string(),
    brandAccent: v.optional(v.string()),
    status: v.string(), // active | revoked
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_firm", ["firmId"])
    .index("by_slug", ["slug"]),

  shortlet_events: defineTable({
    firmId: v.string(),
    reservationId: v.optional(v.string()),
    eventType: v.string(),
    actor: v.optional(v.string()),
    payload: v.optional(v.any()),
    idempotencyKey: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_reservation", ["reservationId"])
    .index("by_firm_type", ["firmId", "eventType"])
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_created", ["createdAt"]),

  shortlet_id_documents: defineTable({
    firmId: v.string(),
    guestId: v.id("shortlet_guests"),
    reservationId: v.optional(v.string()),
    documentType: v.optional(v.string()),
    storageRef: v.optional(v.string()),
    verifiedBy: v.optional(v.string()),
    uploadedAt: v.optional(v.number()),
    deleteAt: v.optional(v.number()),
    legalHoldReason: v.optional(v.string()),
    // FEATURE DISABLED until gate G5 (NDPA 2023 counsel review). Nothing in the
    // product writes to this table while the flag is off.
    createdAt: v.number(),
  })
    .index("by_guest", ["guestId"])
    .index("by_delete_at", ["deleteAt"]),

  // ─── GOVERNED NIGERIAN LOCATION DIRECTORY (rebuild 2-a) ─────────────────
  // Owner brief: one governed directory of Nigerian localities. The FCT is a
  // TERRITORY, not a state — its 6 units are Area Councils, never LGAs (FCT
  // + the 36 states carry the 768 constitutional LGAs; Lagos keeps its 20
  // LGAs and 37 LCDAs strictly separate). Firm users may SUGGEST entries;
  // every suggestion lands pending + unverified. ALOA-X research prepares
  // evidence only — it can never approve, publish, merge, edit or
  // reclassify a directory entry; every one of those actions requires a
  // Founder and is server-side gated + audit-logged
  // (convex/locations.ts + location_review_log below).
  location_directory: defineTable({
    country: v.optional(v.string()),          // e.g. "Nigeria"
    stateKey: v.string(),                     // canonical state/territory key (e.g. "Lagos", "FCT")
    stateName: v.string(),                    // display name (e.g. "Lagos State", "Federal Capital Territory")
    areaName: v.optional(v.string()),         // parent LGA / Area Council canonical name
    areaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council"))),
    areaPcode: v.optional(v.string()),        // parent admin-area pcode (e.g. "NGA.025.005")
    name: v.string(),                         // canonical display name (set/corrected at approval)
    normalizedName: v.string(),               // lowercased/trimmed lookup key
    aliases: v.optional(v.array(v.string())), // accepted alternative spellings
    locationType: v.optional(v.string()),     // e.g. "town" | "estate" | "district" | "street"
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("merged"),
      v.literal("deprecated"),
    ),
    source: v.union(
      v.literal("user_submission"),
      v.literal("founder_research"),
      v.literal("alox_research"),
      v.literal("import"),
    ),
    sourceConfidence: v.union(
      v.literal("verified"),
      v.literal("corroborated"),
      v.literal("unverified"),
    ),
    originalText: v.optional(v.string()),     // submitter raw text preserved verbatim
    suggestedByFirmId: v.optional(v.id("firms")),
    suggestedByUserId: v.optional(v.id("users")),
    mergedIntoId: v.optional(v.id("location_directory")),
    version: v.number(),                      // writers default this to 1 on insert; bumped on founder edits
    reviewNote: v.optional(v.string()),
    landmark: v.optional(v.string()),
    note: v.optional(v.string()),
    createdAtMs: v.number(),
    updatedAtMs: v.number(),
    reviewedAtMs: v.optional(v.number()),
    reviewedBy: v.optional(v.id("users")),
  })
    .index("by_status", ["status"])
    .index("by_firm", ["suggestedByFirmId"])
    .index("by_state_status", ["stateKey", "status"])
    .index("by_name", ["normalizedName"]),

  // Append-only founder review trail — every approve/reject/clarify/merge/
  // reclassify decision writes one row here (server-side gated in
  // convex/locations.ts). Evidence blobs carried by ALOA-X research may be
  // attached for the audit, but research NEVER writes status itself.
  location_review_log: defineTable({
    submissionId: v.id("location_directory"),
    action: v.string(),                       // e.g. "approve" | "reject" | "clarify" | "merge" | "reclassify" | "research"
    reviewerId: v.optional(v.id("users")),
    previousStatus: v.optional(v.string()),
    newStatus: v.optional(v.string()),
    reason: v.optional(v.string()),
    note: v.optional(v.string()),
    evidence: v.optional(v.any()),
    createdAtMs: v.number(),
  })
    .index("by_submission", ["submissionId"])
    .index("by_created", ["createdAtMs"]),

  // ALOA-X research output: evidence reports prepared FOR a Founder review.
  // Written only by the storeResearch internalMutation (see
  // convex/locations.ts) — nothing else in this table is touched, and no
  // status ever changes as a side effect of research.
  location_research: defineTable({
    submissionId: v.id("location_directory"),
    confidence: v.optional(v.string()),
    report: v.any(),                          // structured evidence report (JSON)
    createdBy: v.optional(v.id("users")),
    createdAtMs: v.number(),
  })
    .index("by_submission", ["submissionId"]),

  // ─── QA TEST HARNESS (Atrium E2E programme, owner master brief §6) ──────
  // Structured test-run + interaction-event ledger. Written ONLY by
  // convex/qaTestHarness.ts routes, which are fail-closed on the
  // x-qa-seed-key header (QA_SEED_KEY exists on the staging deployment
  // ONLY — never on production). Runs hold run-level metadata; events hold
  // per-interaction records with pre-redacted input summaries (brief
  // §6.3: never persist passwords, bearer tokens, cookies, OTPs or real
  // resident KYC). Fixture aliases only — no real person names.
  qa_test_runs: defineTable({
    runId: v.string(),
    product: v.string(),
    environment: v.string(),
    commitSha: v.optional(v.string()),
    appVersion: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    status: v.union(
      v.literal("running"),
      v.literal("passed"),
      v.literal("failed"),
      v.literal("aborted"),
    ),
    totals: v.optional(v.any()),
    personas: v.optional(v.array(v.string())),
    fixtureAliases: v.optional(v.any()),
    reportRef: v.optional(v.string()),
    summary: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_run", ["runId"]),

  qa_interaction_events: defineTable({
    runId: v.string(),
    testCaseId: v.string(),
    eventId: v.string(),
    seq: v.number(),
    actorAlias: v.optional(v.string()),
    actorRole: v.optional(v.string()),
    actorLens: v.optional(v.string()),
    portalType: v.optional(v.string()),
    page: v.optional(v.string()),
    control: v.optional(v.string()),
    label: v.optional(v.string()),
    eventType: v.string(),
    inputSummary: v.optional(v.string()),
    backendFunction: v.optional(v.string()),
    correlationId: v.optional(v.string()),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    durationMs: v.optional(v.number()),
    expectedState: v.optional(v.string()),
    actualState: v.optional(v.string()),
    result: v.union(
      v.literal("pass"),
      v.literal("fail"),
      v.literal("blocked"),
      v.literal("needs_product_decision"),
      v.literal("not_implemented"),
      v.literal("info"),
    ),
    errorClass: v.optional(v.string()),
    artifacts: v.optional(v.array(v.string())),
    disposition: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_run_case", ["runId", "testCaseId"])
    .index("by_event", ["eventId"]),

  // ─── DEMO ENVIRONMENT INFRASTRUCTURE (WP10–WP14, Master Remediation
  //     Programme, 2026-12-25) ─────────────────────────────────────────────
  // WP14B — the safe demonstration OTP sink. When a CSO OTP is requested for
  // a DEMO-SCOPED contact (the demo organisations' synthetic .pp-suite.test
  // identities), the generated code is ALSO written here so an authorised
  // test interface can read it — the demo environment has no real mailbox.
  // Expiry, single-use consumption and per-contact rate limiting all stay
  // governed by the canonical requestCsoOtp machinery; this table never
  // receives REAL customer OTPs (scoped strictly to demo-organisation
  // contacts), is readable ONLY through founder-gated queries and the
  // key-gated QA harness, and rows expire hard.
  demo_otp_handoffs: defineTable({
    firmId: v.string(),
    email: v.string(),
    code: v.string(),
    purpose: v.string(),
    issuedAt: v.number(),
    expiresAt: v.number(),
    consumedAt: v.optional(v.number()),
  })
    .index("by_email", ["email"]),

  // ═══════════════════════════════════════════════════════════════════════
  // ATRIUM FINANCIALS PROGRAMME (2026-12-26) — THE DOUBLE-ENTRY FOUNDATION
  // ═══════════════════════════════════════════════════════════════════════
  // Master-spec Phase One. The existing money tables (ledger_entries,
  // invoices, trust_transactions, wallet_transactions…) remain the
  // OPERATIONAL subledgers and the source of truth for their workflows —
  // the general ledger below is the accounting representation they post
  // into, so reports (trial balance, P&L, SOFP, cash-flow) come from ONE
  // balanced, period-aware, auditable accounting core rather than from
  // ad-hoc client-side sums. Posting is IDEMPOTENT per source record
  // (by_source index) and bridges never run the other way: the GL never
  // rewrites a subledger row.
  //
  // Money storage: TRUE INTEGER KOBO in these tables (the tax tables
  // convention — moneyUtils' Round F note: new accounting code stores
  // kobo; naira@2dp conversion happens once at the presentation edge).
  //
  // Lifecycle: journal entries are NEVER deleted or edited. Corrections
  // are controlled REVERSALS (a mirrored entry in the current open
  // period, linked by reversalOf). Periods are locked by closePeriod and
  // only reopened through financialApprovals (maker-checker).

  // ─── Chart of accounts (firm-scoped, configurable, system-seeded) ──────
  chart_of_accounts: defineTable({
    firmId: v.string(),
    code: v.string(),                    // '1000', '2300' … unique per firm
    name: v.string(),
    // 'asset' | 'liability' | 'equity' | 'income' | 'expense'
    accountClass: v.string(),
    // 'debit' | 'credit' — the natural balance side of the account
    normalBalance: v.string(),
    // TRUE when the account holds money belonging to THIRD PARTIES
    // (client/estate/owner funds) rather than the management company's
    // own income or expense — master spec Phase Two: client money must be
    // distinguishable at the ACCOUNT level, not inferred from context.
    clientMoney: nullableBoolean,
    system: nullableBoolean,     // seeded defaults are system:true
    active: nullableBoolean,     // absent = active; retired accounts stay referable
    description: nullableString,
    cashFlowSection: nullableString, // 'operating' | 'investing' | 'financing' | 'cash'
    createdAt: nullableNumber,
    updatedAt: nullableNumber,
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_code", ["firmId", "code"]),

  // ─── Journal entries (the balanced posting header) ──────────────────────
  journal_entries: defineTable({
    firmId: v.string(),
    journalNumber: v.string(),           // JE-0001 … from financial_counters scope 'journals'
    date: v.string(),                    // ISO posting date (yyyy-mm-dd)
    fiscalYear: v.string(),              // 'FY2026' (resolved from firm FY start month)
    period: v.string(),                  // '2026-01' calendar period key
    memo: nullableString,
    // 'manual' | 'opening' | 'invoice_issuance' | 'invoice_payment' |
    // 'ledger_entry' | 'proof_settlement' | 'credit_note' | 'reversal' |
    // 'adjustment' | 'bank_adjustment'
    source: v.string(),
    sourceTable: nullableString, // e.g. 'invoices'
    sourceId: nullableString,    // the subledger record that produced this entry
    status: nullableString,      // 'posted' (absent = posted) — reversals are new entries
    reversalOf: nullableString,  // journal id this entry reverses
    reversedBy: nullableString,  // journal id that reversed THIS entry
    postedByEmail: nullableString,
    postedByUserId: nullableString,
    approvalId: nullableString,  // financial_approvals row when gated
    auditId: nullableString,
    createdAt: nullableNumber,
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_date", ["firmId", "date"])
    .index("by_firm_period", ["firmId", "period"])
    .index("by_source", ["firmId", "sourceTable", "sourceId"])
    .index("by_reversal_of", ["reversalOf"]),

  // ─── Journal lines (exactly one of debitKobo/creditKobo > 0 per line) ───
  journal_lines: defineTable({
    firmId: v.string(),
    entryId: v.string(),                 // journal_entries row id
    accountId: v.string(),               // chart_of_accounts row id
    accountCode: v.string(),             // snapshot — fast reporting without a join
    accountName: nullableString,
    debitKobo: v.number(),               // ≥ 0
    creditKobo: v.number(),              // ≥ 0; exactly one side is > 0
    memo: nullableString,
    // ─── Accounting dimensions (master spec §3.3): every line can be
    // traced organisation → estate → property → unit → person → vendor.
    propertyId: nullableString,
    unitId: nullableString,
    ownerId: nullableString,
    tenantId: nullableString,
    vendorId: nullableString,
    category: nullableString,
    fundingSource: nullableString, // 'client_money' | 'management_company'
  })
    .index("by_entry", ["entryId"])
    .index("by_firm_account", ["firmId", "accountId"])
    .index("by_firm", ["firmId"])
    .index("by_firm_property", ["firmId", "propertyId"]),

  // ─── Accounting periods (open / closed + controlled reopen) ─────────────
  accounting_periods: defineTable({
    firmId: v.string(),
    key: v.string(),                     // '2026-01' calendar month key
    fiscalYear: v.string(),              // 'FY2026'
    startDate: v.string(),               // ISO
    endDate: v.string(),                 // ISO (inclusive)
    status: nullableString,      // 'open' (absent = open) | 'closed'
    closedAt: nullableNumber,
    closedByEmail: nullableString,
    reopenApprovalId: nullableString,
    reopenedAt: nullableNumber,
    reopenedByEmail: nullableString,
    reopenReason: nullableString,
  })
    .index("by_firm_key", ["firmId", "key"])
    .index("by_firm", ["firmId"]),

  // ─── Budgets (approved, versioned; organisation/estate/property scope) ──
  budgets: defineTable({
    firmId: v.string(),
    financialYear: v.string(),           // 'FY2026'
    scope: v.string(),                   // 'organisation' | 'estate' | 'property'
    scopeId: nullableString,     // property row id when scoped
    scopeName: nullableString,
    accountCode: nullableString, // GL expense/income account when GL-driven
    category: v.string(),                // budget line label (expense category)
    periodType: nullableString,  // 'annual' (default) | 'monthly'
    period: nullableString,      // '2026-03' when monthly
    amountKobo: v.number(),              // ≥ 0, integer kobo
    status: nullableString,      // 'draft' (absent) | 'approved'
    version: nullableNumber,     // bumped on every edit
    notes: nullableString,
    createdBy: nullableString,
    approvedBy: nullableString,
    approvedAt: nullableNumber,
    createdAt: nullableNumber,
    updatedAt: nullableNumber,
  })
    .index("by_firm_year", ["firmId", "financialYear"])
    .index("by_firm", ["firmId"])
    .index("by_firm_scope", ["firmId", "scope", "scopeId"]),

  // ─── Bank accounts (bookkeeping entities, NOT payment credentials) ──────
  // Store the last-4 of the account number only; full credentials never
  // enter the financial tables (master spec §7.1 / §13).
  bank_accounts: defineTable({
    firmId: v.string(),
    name: v.string(),
    bankName: v.string(),
    accountLast4: nullableString,
    currency: nullableString,    // default 'NGN'
    // 'organisation' (management company's own) | 'client' | 'estate' | 'owner'
    classification: v.string(),
    attributionId: nullableString,   // property row id for estate/owner accounts
    attributionName: nullableString,
    glAccountCode: nullableString,   // chart_of_accounts code this reconciles to
    openingBalanceKobo: nullableNumber,
    active: nullableBoolean,
    createdBy: nullableString,
    createdAt: nullableNumber,
  })
    .index("by_firm", ["firmId"])
    .index("by_firm_gl", ["firmId", "glAccountCode"]),

  // ─── Bank transactions (imported statement lines to be matched) ─────────
  bank_transactions: defineTable({
    firmId: v.string(),
    bankAccountId: v.string(),
    txnDate: v.string(),                 // ISO date on the statement
    description: v.string(),
    reference: nullableString,
    amountKobo: v.number(),              // SIGNED: > 0 money into the account, < 0 out
    direction: v.string(),               // 'money_in' | 'money_out' (derived, kept for filtering)
    source: nullableString,      // 'csv_import' | 'manual'
    importBatchId: nullableString,
    status: nullableString,      // 'unmatched' (absent) | 'matched' | 'adjustment'
    matchType: nullableString,   // 'invoice_payment' | 'ledger_entry' | 'journal' | 'trust_transaction' | 'wallet_transaction' | 'manual'
    matchedTable: nullableString,
    matchedId: nullableString,
    matchedLabel: nullableString,
    matchedBy: nullableString,
    matchedAt: nullableNumber,
    reconcileId: nullableString, // bank_reconciliations row that swept it
    duplicateOfId: nullableString,// exact duplicate detected at import
    note: nullableString,
    createdAt: nullableNumber,
  })
    .index("by_firm_account", ["firmId", "bankAccountId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm", ["firmId"])
    .index("by_reconcile", ["reconcileId"]),

  // ─── Bank reconciliations (completed positions are immutable history) ───
  bank_reconciliations: defineTable({
    firmId: v.string(),
    bankAccountId: v.string(),
    statementEndDate: v.string(),        // ISO — the "as at" date
    statementBalanceKobo: v.number(),
    ledgerBalanceKobo: v.number(),
    outstandingDepositsKobo: v.number(),
    unpresentedPaymentsKobo: v.number(),
    differenceKobo: v.number(),          // MUST be 0 to complete
    status: nullableString,      // 'in_progress' (absent) | 'completed' | 'reopened'
    transactionCount: nullableNumber,
    completedBy: nullableString,
    completedAt: nullableNumber,
    reopenedBy: nullableString,
    reopenedAt: nullableNumber,
    reopenReason: nullableString,
    reopenApprovalId: nullableString,
    auditId: nullableString,
    createdAt: nullableNumber,
  })
    .index("by_firm_account", ["firmId", "bankAccountId"])
    .index("by_firm", ["firmId"]),

  // ─── Invoice credit notes (separate documents, linked to the invoice) ───
  // A credit note REDUCES the invoice's outstanding via invoices.creditedAmount
  // and posts its own GL journal. It never rewrites the invoice's history —
  // the original total stays; the credit is a new, audited document.
  invoice_credit_notes: defineTable({
    firmId: v.string(),
    invoiceId: v.string(),               // invoices custom id or row id
    invoiceNumber: nullableString,
    creditNumber: v.string(),            // CN-0001 … financial_counters scope 'credit_notes'
    amountKobo: v.number(),              // > 0
    taxComponentKobo: nullableNumber, // VAT portion of the credit
    reason: v.string(),                  // REQUIRED
    // 'billing_error' | 'goodwill' | 'service_failure' | 'waiver' | 'write_off' | 'other'
    category: v.string(),
    status: nullableString,      // 'issued' (absent) | 'voided'
    journalEntryId: nullableString,
    issuedBy: nullableString,
    issuedByEmail: nullableString,
    approvalId: nullableString,  // financial_approvals row when gated
    auditId: nullableString,
    createdAt: nullableNumber,
  })
    .index("by_firm", ["firmId"])
    .index("by_invoice", ["firmId", "invoiceId"])
    .index("by_firm_status", ["firmId", "status"]),

  // ─── Financial follow-up states (OPERATIONAL, never accounting) ─────────
  // Promise-to-pay / disputed / snoozed are FOLLOW-UP states only. They
  // never touch amountPaid, creditedAmount, recordStatus or any money
  // figure — master spec §10.3: an unpaid invoice must never become paid
  // because someone snoozed it. One active row per target; history is the
  // set of rows (a resolve keeps the row with status 'resolved').
  invoice_follow_ups: defineTable({
    firmId: v.string(),
    targetType: v.string(),              // 'invoice' | 'service_charge'
    targetId: v.string(),
    targetNumber: nullableString,
    status: v.string(),                  // 'open' | 'promise_to_pay' | 'disputed' | 'snoozed' | 'resolved'
    note: nullableString,
    promisedPayDate: nullableString,   // ISO — resurfaces when passed unpaid
    snoozedUntil: nullableString,      // ISO — resurfaces when reached
    disputeReason: nullableString,
    createdBy: nullableString,
    createdByEmail: nullableString,
    createdAt: nullableNumber,
    updatedAt: nullableNumber,
    resolvedAt: nullableNumber,
    resolvedByEmail: nullableString,
  })
    .index("by_target", ["firmId", "targetType", "targetId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm", ["firmId"]),

  // ─── Maker-checker financial approvals (master spec §7.3) ────────────────
  // The REQUESTER can never approve their own request (enforced in
  // decideApproval). Executed actions stamp executedAt so an approval
  // cannot be replayed.
  financial_approvals: defineTable({
    firmId: v.string(),
    approvalType: v.string(),            // 'credit_note' | 'period_reopen' | 'journal_reversal' | 'bank_reconciliation_reopen' | 'owner_remittance' | 'refund' | 'write_off'
    title: v.string(),
    amountKobo: nullableNumber,
    payload: v.optional(v.any()),        // the arguments the requester wants executed
    requestedBy: nullableString,
    requestedByEmail: nullableString,
    requestReason: v.string(),
    status: nullableString,      // 'pending' (absent) | 'approved' | 'rejected' | 'executed'
    approverEmail: nullableString,
    decisionNote: nullableString,
    decidedAt: nullableNumber,
    executedAt: nullableNumber,
    executedBy: nullableString,
    targetTable: nullableString,
    targetId: nullableString,
    createdAt: nullableNumber,
  })
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm", ["firmId"]),

  // ─── Packet generation jobs (resource-control round, 2026-12-27) ─────────
  // One persistent, idempotent record per packet-generation run. Gives every
  // packet a stable job identity (repeated clicks / retries / refreshes can
  // never create duplicate jobs or duplicate outputs), per-document statuses
  // (a failed document never invalidates completed ones), recovery state
  // after a browser refresh, and honest job-level outcomes
  // (queued | processing | completed | partially_completed | failed |
  // cancelled). Documents are stored as METADATA ONLY (docKey, name, status,
  // error message, draft session key) — never document content, so this
  // table cannot become a second copy of generated files.
  packetJobs: defineTable({
    firmId: v.string(),
    /** Client-generated stable identity (from the packet plan) — the
     *  idempotency key: (firmId, jobId) is unique. */
    jobId: v.string(),
    jobTitle: nullableString,
    status: nullableString,
    /** Per-document rows carry docKey, name, status (queued, processing,
     *  ready, failed, cancelled), error and draftKey — METADATA ONLY. */
    documents: v.optional(v.array(v.any())),
    totalDocs: v.optional(v.number()),
    completedDocs: v.optional(v.number()),
    failedDocs: v.optional(v.number()),
    /** Product surface the packet was created in ('vega' | 'atrium'). */
    product: nullableString,
    createdBy: nullableString,
    createdByEmail: nullableString,
    createdAt: nullableNumber,
    updatedAt: nullableNumber,
    completedAt: nullableNumber,
    cancelledAt: nullableNumber,
  })
    .index("by_firm_job", ["firmId", "jobId"])
    .index("by_firm_status", ["firmId", "status"])
    .index("by_firm", ["firmId"]),
}, { schemaValidation: false });
