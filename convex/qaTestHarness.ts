// QA TEST HARNESS — PracticePro Atrium E2E programme (owner master brief §3, §6).
//
// PURPOSE
//   Deterministic, idempotent staging fixtures + the structured QA run /
//   interaction-event ledger (`qa_test_runs`, `qa_interaction_events`) that
//   the Atrium Playwright suite writes its evidence into.
//
// SAFETY CONTRACT (fail closed, owner brief §3.1 + §5)
//   • Every route is gated on the `x-qa-seed-key` header exactly matching the
//     `QA_SEED_KEY` Convex setting. That setting must exist ONLY on the
//     staging deployment — never on production. An unset key refuses every
//     request.
//   • `QA_HARNESS_DISABLED=true` disables the harness entirely.
//   • Idempotency: every fixture is keyed by runId-derived deterministic
//     names/emails/idempotency keys — re-running the same runId reuses
//     records instead of duplicating them (brief §5.2).
//   • Financial rows are created through real product semantics where the
//     test needs product-created state; seeded ledger rows carry a
//     `paymentRef` prefix `qa-<runId>-` so `/qa/reset` can quarantine them
//     (void, never delete — brief §5.5).
//   • Synthetic data only: `.atrium-e2e.test` emails, +234 0100 00 00 NN
//     test phone range, no real persons.

import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery, httpAction } from "./_generated/server";
import { internal } from "./_generated/api";

// ─── Key gate ───────────────────────────────────────────────────────────────

const QA_KEY_HEADER = "x-qa-seed-key";

function qaKeyOk(request: Request): boolean {
  if (process.env.QA_HARNESS_DISABLED === "true") return false;
  const expected = process.env.QA_SEED_KEY || "";
  if (!expected) return false; // unset on this deployment → refuse everything
  const provided = request.headers.get(QA_KEY_HEADER) || "";
  return provided.length > 0 && provided === expected;
}

function qaJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function qaReject(): Response {
  return qaJson(
    {
      error:
        "qa harness refused: missing or invalid x-qa-seed-key. QA_SEED_KEY must be set (staging only) and supplied in the header.",
    },
    403,
  );
}

// ─── Run / event ledger (brief §6.1, §6.2) ─────────────────────────────────

export const ensureRunRecord = internalMutation({
  args: {
    runId: v.string(),
    product: v.string(),
    environment: v.string(),
    commitSha: v.optional(v.string()),
    appVersion: v.optional(v.string()),
    personas: v.optional(v.array(v.string())),
    fixtureAliases: v.optional(v.any()),
    reportRef: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("qa_test_runs")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        personas: args.personas ?? existing.personas,
        fixtureAliases: args.fixtureAliases ?? existing.fixtureAliases,
        reportRef: args.reportRef ?? existing.reportRef,
        updatedAt: now,
      });
      return String(existing._id);
    }
    const id = await ctx.db.insert("qa_test_runs", {
      runId: args.runId,
      product: args.product,
      environment: args.environment,
      commitSha: args.commitSha,
      appVersion: args.appVersion,
      startedAt: now,
      status: "running",
      personas: args.personas,
      fixtureAliases: args.fixtureAliases,
      reportRef: args.reportRef,
      updatedAt: now,
    });
    return String(id);
  },
});

const qaEventFields = {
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
};

export const appendQaEvents = internalMutation({
  args: { events: v.array(v.object(qaEventFields)) },
  handler: async (ctx, args) => {
    let written = 0;
    let skipped = 0;
    for (const e of args.events) {
      const dupe = await ctx.db
        .query("qa_interaction_events")
        .withIndex("by_event", (q) => q.eq("eventId", e.eventId))
        .first();
      if (dupe) {
        skipped += 1;
        continue;
      }
      await ctx.db.insert("qa_interaction_events", { ...e, createdAt: Date.now() });
      written += 1;
    }
    return { written, skipped };
  },
});

export const finalizeRunRecord = internalMutation({
  args: {
    runId: v.string(),
    status: v.union(v.literal("passed"), v.literal("failed"), v.literal("aborted")),
    totals: v.optional(v.any()),
    summary: v.optional(v.string()),
    reportRef: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("qa_test_runs")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .first();
    if (!existing) throw new Error(`unknown runId ${args.runId}`);
    await ctx.db.patch(existing._id, {
      status: args.status,
      totals: args.totals ?? existing.totals,
      summary: args.summary ?? existing.summary,
      reportRef: args.reportRef ?? existing.reportRef,
      finishedAt: Date.now(),
      updatedAt: Date.now(),
    });
    return String(existing._id);
  },
});

export const readQaRun = internalQuery({
  args: { runId: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db
      .query("qa_test_runs")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .first();
    if (!run) return null;
    const events = await ctx.db
      .query("qa_interaction_events")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    events.sort((a, b) => a.seq - b.seq);
    return { run, events };
  },
});

/**
 * B-suite support (staging QA only, harness-key gated upstream): the staff
 * signup flow emails its 6-digit verification code — an E2E cannot receive
 * email, so the B-suite completes the REAL signup → verify → join-firm chain
 * by reading the code from the QA-created user's own row. STRICTLY scoped to
 * synthetic `.atrium-e2e.test` identities (never a real signup), and it only
 * reads — never mutates.
 */
export const qaSignupVerificationCode = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const email = String(args.email || "").toLowerCase().trim();
    if (!email.endsWith(`.${TEST_EMAIL_DOMAIN}`) && !email.endsWith(`@${TEST_EMAIL_DOMAIN}`)) {
      throw new Error("qaSignupVerificationCode refuses non-QA identities (only *.atrium-e2e.test emails are readable).");
    }
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
      .first();
    if (!user) return null;
    return {
      isVerified: !!(user as any).isVerified,
      hasPendingCode: !!(user as any).verificationCode,
      verificationCode: String((user as any).verificationCode || ""),
      joinedFirmIds: ((user as any).joinedFirmIds || []).map(String),
      firmId: String((user as any).firmId || ""),
      role: String((user as any).role || ""),
    };
  },
});

/** Quarantine (never delete) the run's financial rows — brief §5.5. */
export const quarantineRunFinancialRows = internalMutation({
  args: { runId: v.string() },
  handler: async (ctx, args) => {
    const prefix = `qa-${args.runId}-`;
    let voidedLedger = 0;
    // Staging-scale scan, guarded by the runId paymentRef prefix. Quarantine
    // is void-with-reason, never a delete (owner brief §5.5).
    const rows: any[] = await ctx.db.query("ledger_entries").collect();
    for (const row of rows) {
      if (String(row.paymentRef || "").startsWith(prefix) && !row.recordStatus) {
        await ctx.db.patch(row._id, {
          recordStatus: "voided",
          voidedAt: Date.now(),
          voidReason: `qa-reset:${args.runId}`,
        });
        voidedLedger += 1;
      }
    }
    let voidedReceipts = 0;
    const receipts: any[] = await ctx.db.query("receipts").collect();
    for (const row of receipts) {
      if (String(row.clientRequestId || "").startsWith(prefix) && row.status === "ISSUED") {
        await ctx.db.patch(row._id, {
          status: "VOID",
          voidReason: `qa-reset:${args.runId}`,
          voidedAt: Date.now(),
        });
        voidedReceipts += 1;
      }
    }
    return { voidedLedger, voidedReceipts };
  },
});

// ─── Seeding ────────────────────────────────────────────────────────────────

const TEST_EMAIL_DOMAIN = "atrium-e2e.test";
const TEST_PHONE_BASE = "+23401000000"; // safe test range, never a real line

function emailFor(runId: string, persona: string, firmKey: string): string {
  return `qa.${persona}.${firmKey}.${runId}@${TEST_EMAIL_DOMAIN}`;
}

export const seedAtriumFixtures = internalAction({
  args: { runId: v.string(), testPassword: v.string() },
  handler: async (ctx, args): Promise<any> => {
    // One PBKDF2 derivation for all synthetic accounts of this run.
    const passwordHash: string = await ctx.runAction(internal.authUtils.hashPassword, {
      password: args.testPassword,
    });
    const result: any = await ctx.runMutation(internal.qaTestHarness.seedAll, {
      runId: args.runId,
      passwordHash,
      now: Date.now(),
    });
    return result;
  },
});

export const seedAll = internalMutation({
  args: {
    runId: v.string(),
    passwordHash: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args): Promise<any> => {
    const { runId, passwordHash, now } = args;
    const r = runId; // short alias used in deterministic names
    const dayMs = 24 * 60 * 60 * 1000;
    // Several core tables (firms/users/contacts/tenancies) stamp ISO strings.
    const iso = (t: number): string => new Date(t).toISOString();

    const findFirmByName = async (name: string): Promise<any> =>
      await ctx.db.query("firms").filter((q) => q.eq(q.field("name"), name)).first();

    async function ensureFirm(name: string): Promise<string> {
      const existing = await findFirmByName(name);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("firms", {
          name,
          product: "atrium",
          subscriptionPlan: "Enterprise",
          vmsEnabled: true,
          subscriptionAddons: {
            vms: { status: "active", periodEndsAt: now + 365 * dayMs },
          },
          settings: {
            communityFeatures: {
              amenityBooking: true,
              bulletin: true,
              serviceProviderDirectory: true,
            },
          },
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    const findUserByEmail = async (email: string): Promise<any> =>
      await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).first();

    async function ensureUser(opts: {
      email: string;
      name: string;
      role: string;
      firmId: string;
      operationalRole?: string;
    }): Promise<string> {
      // Login identity contract (findUserMatchesForAuth): accounts are
      // resolved by users.tokenIdentifier (the LOWERCASED email), never by
      // the email column — every product signup writer stores it that way.
      // Without it the seeded accounts exist but verifyLogin says "Account
      // not found" (first-staging-run fix, 2026-12-24).
      const tokenIdentifier = opts.email.toLowerCase().trim();
      const existing = await findUserByEmail(opts.email);
      if (existing) {
        await ctx.db.patch(existing._id, {
          firmId: opts.firmId,
          role: opts.role,
          operationalRole: opts.operationalRole,
          password: passwordHash,
          tokenIdentifier,
          product: "atrium",
          isVerified: true,
          deactivatedAt: undefined,
          // Idempotent reseed must also clear any lockout state a previous
          // run's bounded rate-limit burn (I12) left on the account —
          // otherwise a rerun inside the 15-minute lockout window fails at
          // login for reasons unrelated to the code under test.
          lockedUntil: undefined,
          failedLoginAttempts: 0,
          updatedAt: now,
        } as any);
        return String(existing._id);
      }
      return String(
        await ctx.db.insert("users", {
          email: opts.email,
          tokenIdentifier,
          name: opts.name,
          role: opts.role,
          firmId: opts.firmId,
          operationalRole: opts.operationalRole,
          password: passwordHash,
          product: "atrium",
          onboardingCompleted: true,
          isVerified: true,
          createdAt: iso(now),
          updatedAt: iso(now),
        } as any),
      );
    }

    const findPropertyByName = async (firmId: string, name: string): Promise<any> =>
      await ctx.db
        .query("properties")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .filter((q) => q.eq(q.field("name"), name))
        .first();

    async function ensureProperty(opts: {
      firmId: string;
      name: string;
      address: string;
      numberOfUnits: number;
      units: any[];
      vmsEnabled: boolean;
      currentTenantId?: string;
      tenantEmail?: string;
      rentCollectionMode?: string;
    }): Promise<string> {
      const existing = await findPropertyByName(opts.firmId, opts.name);
      if (existing) {
        await ctx.db.patch(existing._id, {
          units: opts.units,
          automationSettings: { vmsEnabled: opts.vmsEnabled },
          currentTenantId: opts.currentTenantId,
          rentalDetails: { tenantEmail: opts.tenantEmail },
          ...(opts.rentCollectionMode ? { rentCollectionMode: opts.rentCollectionMode } : {}),
          updatedAt: now,
        });
        return String(existing._id);
      }
      return String(
        await ctx.db.insert("properties", {
          firmId: opts.firmId,
          name: opts.name,
          address: opts.address,
          category: "residential",
          propertyType: "estate",
          status: "active",
          numberOfUnits: opts.numberOfUnits,
          units: opts.units,
          automationSettings: { vmsEnabled: opts.vmsEnabled },
          currentTenantId: opts.currentTenantId,
          rentalDetails: { tenantEmail: opts.tenantEmail },
          ...(opts.rentCollectionMode ? { rentCollectionMode: opts.rentCollectionMode } : {}),
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    const findContactByName = async (firmId: string, name: string): Promise<any> =>
      await ctx.db
        .query("contacts")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .filter((q) => q.eq(q.field("name"), name))
        .first();

    async function ensureOperationalContact(opts: {
      firmId: string;
      name: string;
      role: 'pm' | 'fm' | 'cso' | 'gatehouse' | 'maintenance';
      estateId: string;
      showInResidentDirectory: boolean;
      dutyHours: string;
      phone: string;
    }): Promise<string> {
      const existing = await findContactByName(opts.firmId, opts.name);
      if (existing) {
        await ctx.db.patch(existing._id, {
          operationalRole: opts.role,
          operationalEstateId: opts.estateId,
          showInResidentDirectory: opts.showInResidentDirectory,
          dutyHours: opts.dutyHours,
          updatedAt: iso(now),
        } as any);
        return String(existing._id);
      }
      return String(
        await ctx.db.insert("contacts", {
          firmId: opts.firmId,
          name: opts.name,
          category: "Operational Contact",
          phone: opts.phone,
          whatsappNumber: opts.phone,
          email: null,
          operationalRole: opts.role,
          operationalEstateId: opts.estateId,
          showInResidentDirectory: opts.showInResidentDirectory,
          dutyHours: opts.dutyHours,
          isArchived: false,
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    async function ensureVendorContact(opts: {
      firmId: string;
      name: string;
      category: string;
      email: string;
      phone: string;
    }): Promise<string> {
      const existing = await findContactByName(opts.firmId, opts.name);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("contacts", {
          firmId: opts.firmId,
          name: opts.name,
          category: "Vendor",
          // Vendor trade/category specifics live in the role-aware KYC blob
          // (contacts schema: role-aware extras, never a blanket field).
          kycDetails: { tradeCategory: opts.category, entityType: "company" },
          email: opts.email,
          phone: opts.phone,
          whatsappNumber: opts.phone,
          isArchived: false,
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    const findTenancyByKey = async (key: string): Promise<any> =>
      await ctx.db
        .query("tenancies")
        .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key))
        .first();

    async function ensureTenancy(opts: {
      firmId: string;
      propertyId: string;
      unitKey: string;
      unitName: string;
      tenantUserId: string;
      tenantEmail: string;
      tenantName: string;
      rentAmount: number;
      rentManaged: boolean;
    }): Promise<string> {
      const key = `qa-${r}-${opts.unitKey}-tenancy`;
      const existing = await findTenancyByKey(key);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("tenancies", {
          firmId: opts.firmId,
          propertyId: opts.propertyId,
          unitId: opts.unitKey,
          unitKey: opts.unitKey,
          unitName: opts.unitName,
          tenantUserId: opts.tenantUserId,
          tenantEmail: opts.tenantEmail,
          tenantName: opts.tenantName,
          status: "active",
          startDate: new Date(now - 90 * dayMs).toISOString().slice(0, 10),
          rentAmount: opts.rentAmount,
          paymentFrequency: "monthly",
          rentManaged: opts.rentManaged,
          idempotencyKey: key,
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    const findCharge = async (firmId: string, unitId: string, category: string): Promise<any> =>
      await ctx.db
        .query("service_charges")
        .filter((q) =>
          q.and(
            q.eq(q.field("firmId"), firmId),
            q.eq(q.field("unitId"), unitId),
            q.eq(q.field("category"), category),
          ),
        )
        .first();

    async function ensureServiceCharge(opts: {
      firmId: string;
      unitId: string;
      tenantId: string;
      category: string;
      amount: number;
      status: "PAID_FULLY" | "PARTIALLY_PAID" | "UNPAID";
    }): Promise<string> {
      const existing = await findCharge(opts.firmId, opts.unitId, opts.category);
      if (existing) {
        await ctx.db.patch(existing._id, {
          serviceChargeStatus: opts.status,
          amount: opts.amount,
        } as any);
        return String(existing._id);
      }
      return String(
        await ctx.db.insert("service_charges", {
          firmId: opts.firmId,
          unitId: opts.unitId,
          tenantId: opts.tenantId,
          category: opts.category,
          amount: opts.amount,
          cycle: "Monthly",
          nextDueDate: now + 30 * dayMs,
          isDefaulter: opts.status === "UNPAID",
          serviceChargeStatus: opts.status,
        }),
      );
    }

    const findTicket = async (firmId: string, subject: string): Promise<any> =>
      await ctx.db
        .query("maintenance_tickets")
        .filter((q) => q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("subject"), subject)))
        .first();

    async function ensureTicket(opts: {
      firmId: string;
      propertyId: string;
      unitKey: string;
      tenantUserId: string;
      tenantName: string;
      subject: string;
      status: "open" | "in_progress" | "resolved" | "closed" | "cancelled";
      priority?: "low" | "medium" | "high" | "urgent";
      resolution?: string;
    }): Promise<string> {
      const existing = await findTicket(opts.firmId, opts.subject);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("maintenance_tickets", {
          firmId: opts.firmId,
          propertyId: opts.propertyId,
          unitId: opts.unitKey,
          tenantId: opts.tenantUserId,
          tenantName: opts.tenantName,
          subject: opts.subject,
          description: `QA fixture ticket (${r}). Synthetic — no real defect.`,
          category: "plumbing" as const,
          status: opts.status,
          priority: opts.priority ?? "medium",
          resolution: opts.resolution,
          createdAt: now - 7 * dayMs,
          updatedAt: now,
        }),
      );
    }

    const findNotice = async (firmId: string, title: string): Promise<any> =>
      await ctx.db
        .query("portal_notices")
        .filter((q) => q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("title"), title)))
        .first();

    async function ensureNotice(opts: {
      firmId: string;
      authorId: string;
      title: string;
      body: string;
      priority: "normal" | "important" | "urgent";
      isPinned?: boolean;
      propertyId?: string;
      expiresAt?: number;
    }): Promise<string> {
      const existing = await findNotice(opts.firmId, opts.title);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("portal_notices", {
          firmId: opts.firmId,
          authorId: opts.authorId,
          authorName: "QA Fixture Admin",
          title: opts.title,
          body: opts.body,
          priority: opts.priority,
          status: "active",
          isPinned: opts.isPinned,
          propertyId: opts.propertyId,
          expiresAt: opts.expiresAt,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }

    const findAmenity = async (firmId: string, name: string): Promise<any> =>
      await ctx.db
        .query("estate_amenities")
        .filter((q) => q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("name"), name)))
        .first();

    async function ensureAmenity(opts: {
      firmId: string;
      propertyId: string;
      name: string;
      requiresApproval: boolean;
      isActive: boolean;
    }): Promise<string> {
      const existing = await findAmenity(opts.firmId, opts.name);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("estate_amenities", {
          firmId: opts.firmId,
          propertyId: opts.propertyId,
          name: opts.name,
          description: `QA amenity (${r})`,
          slotDurationMinutes: 60,
          maxConcurrentBookings: 1,
          bookingWindowDays: 30,
          requiresApproval: opts.requiresApproval,
          isActive: opts.isActive,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }

    const findProvider = async (firmId: string, name: string): Promise<any> =>
      await ctx.db
        .query("estate_service_providers")
        .filter((q) => q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("name"), name)))
        .first();

    async function ensureProvider(opts: {
      firmId: string;
      name: string;
      category: string;
      phone: string;
      isActive: boolean;
    }): Promise<string> {
      const existing = await findProvider(opts.firmId, opts.name);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("estate_service_providers", {
          firmId: opts.firmId,
          name: opts.name,
          category: opts.category,
          phone: opts.phone,
          whatsapp: opts.phone,
          isVerified: true,
          isActive: opts.isActive,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }

    const findPortalSettings = async (firmId: string): Promise<any> =>
      await ctx.db
        .query("portal_settings")
        .filter((q) => q.eq(q.field("firmId"), firmId))
        .first();

    async function ensurePortalSettings(
      firmId: string,
      vmsOperational: boolean,
    ): Promise<string> {
      const existing = await findPortalSettings(firmId);
      if (existing) {
        await ctx.db.patch(existing._id, {
          tenantMessagingEnabled: true,
          paymentProofUploadEnabled: true,
          vmsEnabled: vmsOperational,
          updatedAt: now,
        });
        return String(existing._id);
      }
      return String(
        await ctx.db.insert("portal_settings", {
          firmId,
          tenantMessagingEnabled: true,
          clientMessagingEnabled: false,
          paymentProofUploadEnabled: true,
          vmsEnabled: vmsOperational,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }

    const findSentrySettings = async (firmId: string, propertyId: string): Promise<any> =>
      await ctx.db
        .query("sentry_estate_settings")
        .filter((q) =>
          q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("propertyId"), propertyId)),
        )
        .first();

    async function ensureSentrySettings(
      firmId: string,
      propertyId: string,
      estateName: string,
      walkInPolicy: "allowed" | "disabled",
    ): Promise<string> {
      const existing = await findSentrySettings(firmId, propertyId);
      if (existing) return String(existing._id);
      return String(
        await ctx.db.insert("sentry_estate_settings", {
          firmId,
          propertyId,
          estateName,
          walkInPolicy,
          logRetentionDays: 90,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }

    // ── Firms (brief §3.3 naming) ────────────────────────────────────────
    const firmAId = await ensureFirm(`ARTIUM_E2E_FIRM_A_${r}`);
    const firmBId = await ensureFirm(`ARTIUM_E2E_FIRM_B_${r}`);

    // ── Staff accounts (roles are the real enum; PM/FM/CSO are lenses) ───
    const adminAId = await ensureUser({
      email: emailFor(r, "admin", "a"),
      name: `QA Admin A (${r})`,
      role: "Admin",
      firmId: firmAId,
    });
    const pmAId = await ensureUser({
      email: emailFor(r, "pm", "a"),
      name: `QA PM A (${r})`,
      role: "Admin",
      firmId: firmAId,
      operationalRole: "pm",
    });
    const fmAId = await ensureUser({
      email: emailFor(r, "fm", "a"),
      name: `QA FM A (${r})`,
      role: "Admin",
      firmId: firmAId,
      operationalRole: "fm",
    });
    const csoAId = await ensureUser({
      email: emailFor(r, "cso", "a"),
      name: `QA CSO A (${r})`,
      role: "Admin",
      firmId: firmAId,
      operationalRole: "cso",
    });
    const adminBId = await ensureUser({
      email: emailFor(r, "admin", "b"),
      name: `QA Admin B (${r})`,
      role: "Admin",
      firmId: firmBId,
    });

    // ── Residents (Tenant role; F1 exercises the real invite path) ──────
    const r1Id = await ensureUser({
      email: emailFor(r, "r1", "a"),
      name: `QA Resident 1 (${r})`,
      role: "Tenant",
      firmId: firmAId,
    });
    const r2Id = await ensureUser({
      email: emailFor(r, "r2", "a"),
      name: `QA Resident 2 (${r})`,
      role: "Tenant",
      firmId: firmAId,
    });
    const r3Id = await ensureUser({
      email: emailFor(r, "r3", "a"),
      name: `QA Resident A2 (${r})`,
      role: "Tenant",
      firmId: firmAId,
    });
    const r4Id = await ensureUser({
      email: emailFor(r, "r4", "b"),
      name: `QA Resident B1 (${r})`,
      role: "Tenant",
      firmId: firmBId,
    });

    // ── Estates + units (units carry residency the way getTenantInfo resolves it) ──
    const estateA1Id = await ensureProperty({
      firmId: firmAId,
      name: `QA Estate A1 ${r}`,
      address: `1 QA Close, Lagos (A1 ${r})`,
      numberOfUnits: 2,
      vmsEnabled: true, // SentryPass-ENABLED test estate
      currentTenantId: r1Id, // property-level residency for the directory guard
      tenantEmail: emailFor(r, "r1", "a"),
      units: [
        {
          id: `a1-u1-${r}`,
          name: "Unit 1",
          currentTenantId: r1Id,
          tenantEmail: emailFor(r, "r1", "a"),
          tenantName: `QA Resident 1 (${r})`,
          status: "occupied",
        },
        {
          id: `a1-u2-${r}`,
          name: "Unit 2",
          currentTenantId: r2Id,
          tenantEmail: emailFor(r, "r2", "a"),
          tenantName: `QA Resident 2 (${r})`,
          status: "occupied",
        },
      ],
    });
    const estateA2Id = await ensureProperty({
      firmId: firmAId,
      name: `QA Estate A2 ${r}`,
      address: `2 QA Close, Lagos (A2 ${r})`,
      numberOfUnits: 1,
      vmsEnabled: false, // SentryPass-DISABLED test estate
      currentTenantId: r3Id,
      tenantEmail: emailFor(r, "r3", "a"),
      // Management-only estate: the portal hides Pay Rent entirely
      // (tenantInfo.primaryRentCollectionMode — C11).
      rentCollectionMode: "Management Only (No Rent)",
      units: [
        {
          id: `a2-u1-${r}`,
          name: "Unit 1",
          currentTenantId: r3Id,
          tenantEmail: emailFor(r, "r3", "a"),
          tenantName: `QA Resident A2 (${r})`,
          status: "occupied",
        },
      ],
    });
    const estateB1Id = await ensureProperty({
      firmId: firmBId,
      name: `QA Estate B1 ${r}`,
      address: `9 QA Close, Abuja (B1 ${r})`,
      numberOfUnits: 1,
      vmsEnabled: false,
      currentTenantId: r4Id,
      tenantEmail: emailFor(r, "r4", "b"),
      units: [
        {
          id: `b1-u1-${r}`,
          name: "Unit 1",
          currentTenantId: r4Id,
          tenantEmail: emailFor(r, "r4", "b"),
          tenantName: `QA Resident B1 (${r})`,
          status: "occupied",
        },
      ],
    });

    // ── Tenancies (A2 is management-only: rentManaged=false) ────────────
    const tenancyR1 = await ensureTenancy({
      firmId: firmAId,
      propertyId: estateA1Id,
      unitKey: `a1-u1-${r}`,
      unitName: "Unit 1",
      tenantUserId: r1Id,
      tenantEmail: emailFor(r, "r1", "a"),
      tenantName: `QA Resident 1 (${r})`,
      rentAmount: 250000,
      rentManaged: true,
    });
    const tenancyR2 = await ensureTenancy({
      firmId: firmAId,
      propertyId: estateA1Id,
      unitKey: `a1-u2-${r}`,
      unitName: "Unit 2",
      tenantUserId: r2Id,
      tenantEmail: emailFor(r, "r2", "a"),
      tenantName: `QA Resident 2 (${r})`,
      rentAmount: 250000,
      rentManaged: true,
    });
    await ensureTenancy({
      firmId: firmAId,
      propertyId: estateA2Id,
      unitKey: `a2-u1-${r}`,
      unitName: "Unit 1",
      tenantUserId: r3Id,
      tenantEmail: emailFor(r, "r3", "a"),
      tenantName: `QA Resident A2 (${r})`,
      rentAmount: 180000,
      rentManaged: false,
    });
    await ensureTenancy({
      firmId: firmBId,
      propertyId: estateB1Id,
      unitKey: `b1-u1-${r}`,
      unitName: "Unit 1",
      tenantUserId: r4Id,
      tenantEmail: emailFor(r, "r4", "b"),
      tenantName: `QA Resident B1 (${r})`,
      rentAmount: 300000,
      rentManaged: true,
    });

    // ── ENDED (expired) residency: R3 once held a tenancy on estate A1 that
    // has ENDED. The estate-directory residency guard must treat an ended
    // tenancy as NO residency (F-suite expired-residency denial).
    const endedA1TenancyKey = `qa-${r}-a1-u1-r3-ended-tenancy`;
    const existingEndedA1 = await ctx.db
      .query("tenancies")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", endedA1TenancyKey))
      .first();
    if (!existingEndedA1) {
      await ctx.db.insert("tenancies", {
        firmId: firmAId,
        propertyId: estateA1Id,
        unitId: `a1-u1-${r}`,
        unitKey: `a1-u1-${r}`,
        unitName: "Unit 1",
        tenantUserId: r3Id,
        tenantEmail: emailFor(r, "r3", "a"),
        tenantName: `QA Resident A2 (${r})`,
        status: "ended",
        startDate: new Date(now - 200 * dayMs).toISOString().slice(0, 10),
        endDate: new Date(now - 20 * dayMs).toISOString().slice(0, 10),
        rentAmount: 250000,
        paymentFrequency: "monthly",
        rentManaged: true,
        endReason: "move_out",
        endedAt: new Date(now - 20 * dayMs).toISOString().slice(0, 10),
        idempotencyKey: endedA1TenancyKey,
        createdAt: iso(now - 200 * dayMs),
        updatedAt: iso(now - 20 * dayMs),
      });
    }

    // ── Service-charge states (brought-forward/paid/part-paid/outstanding) ──
    const scR1Outstanding = await ensureServiceCharge({
      firmId: firmAId, unitId: `a1-u1-${r}`, tenantId: r1Id,
      category: "Service Charge", amount: 15000, status: "UNPAID",
    });
    const scR1PartPaid = await ensureServiceCharge({
      firmId: firmAId, unitId: `a1-u1-${r}`, tenantId: r1Id,
      category: "Security Levy", amount: 8000, status: "PARTIALLY_PAID",
    });
    const scR1Paid = await ensureServiceCharge({
      firmId: firmAId, unitId: `a1-u1-${r}`, tenantId: r1Id,
      category: "Waste Management", amount: 5000, status: "PAID_FULLY",
    });
    await ensureServiceCharge({
      firmId: firmAId, unitId: `a1-u2-${r}`, tenantId: r2Id,
      category: "Service Charge", amount: 15000, status: "UNPAID",
    });

    // ── Maintenance ticket state fixtures (all five lifecycle states) ───
    const tickets = {
      open: await ensureTicket({
        firmId: firmAId, propertyId: estateA1Id, unitKey: `a1-u1-${r}`,
        tenantUserId: r1Id, tenantName: `QA Resident 1 (${r})`,
        subject: `QA-TKT-OPEN ${r}`, status: "open", priority: "medium",
      }),
      inProgress: await ensureTicket({
        firmId: firmAId, propertyId: estateA1Id, unitKey: `a1-u2-${r}`,
        tenantUserId: r2Id, tenantName: `QA Resident 2 (${r})`,
        subject: `QA-TKT-INPROGRESS ${r}`, status: "in_progress", priority: "high",
      }),
      resolved: await ensureTicket({
        firmId: firmAId, propertyId: estateA1Id, unitKey: `a1-u1-${r}`,
        tenantUserId: r1Id, tenantName: `QA Resident 1 (${r})`,
        subject: `QA-TKT-RESOLVED ${r}`, status: "resolved", priority: "low",
        resolution: `QA fixture resolution (${r}).`,
      }),
      closed: await ensureTicket({
        firmId: firmAId, propertyId: estateA1Id, unitKey: `a1-u1-${r}`,
        tenantUserId: r1Id, tenantName: `QA Resident 1 (${r})`,
        subject: `QA-TKT-CLOSED ${r}`, status: "closed", priority: "low",
        resolution: `QA fixture resolution (${r}).`,
      }),
      cancelled: await ensureTicket({
        firmId: firmAId, propertyId: estateA1Id, unitKey: `a1-u1-${r}`,
        tenantUserId: r1Id, tenantName: `QA Resident 1 (${r})`,
        subject: `QA-TKT-CANCELLED ${r}`, status: "cancelled", priority: "low",
      }),
    };

    // ── Notices: priorities, pin, expiry, estate scope ──────────────────
    const notices = {
      normalA1: await ensureNotice({
        firmId: firmAId, authorId: adminAId,
        title: `QA Notice Normal A1 ${r}`,
        body: "QA fixture notice — normal priority, scoped to estate A1.",
        priority: "normal", propertyId: estateA1Id,
      }),
      urgentPinnedA1: await ensureNotice({
        firmId: firmAId, authorId: adminAId,
        title: `QA Notice Urgent Pinned A1 ${r}`,
        body: "QA fixture notice — urgent, pinned, scoped to estate A1.",
        priority: "urgent", isPinned: true, propertyId: estateA1Id,
      }),
      expiringA1: await ensureNotice({
        firmId: firmAId, authorId: adminAId,
        title: `QA Notice Expiring A1 ${r}`,
        body: "QA fixture notice — expires soon.",
        priority: "important", propertyId: estateA1Id,
        expiresAt: now + 2 * dayMs,
      }),
      scopedA2: await ensureNotice({
        firmId: firmAId, authorId: adminAId,
        title: `QA Notice A2-only ${r}`,
        body: "QA fixture notice — estate A2 residents only; A1 must not see it.",
        priority: "normal", propertyId: estateA2Id,
      }),
    };

    // ── Amenity fixtures (approval-required / auto / inactive) ──────────
    const amenities = {
      approval: await ensureAmenity({
        firmId: firmAId, propertyId: estateA1Id,
        name: `QA Amenity Approval-Required ${r}`,
        requiresApproval: true, isActive: true,
      }),
      auto: await ensureAmenity({
        firmId: firmAId, propertyId: estateA1Id,
        name: `QA Amenity Auto-Approved ${r}`,
        requiresApproval: false, isActive: true,
      }),
      inactive: await ensureAmenity({
        firmId: firmAId, propertyId: estateA1Id,
        name: `QA Amenity Inactive ${r}`,
        requiresApproval: false, isActive: false,
      }),
    };

    // ── Vendor contact + service-provider directory ─────────────────────
    const vendorContactId = await ensureVendorContact({
      firmId: firmAId,
      name: `QA Vendor Plumbing Co ${r}`,
      category: "Plumbing",
      email: emailFor(r, "vendor", "a"),
      phone: `${TEST_PHONE_BASE}11`,
    });
    const providers = {
      activePlumbing: await ensureProvider({
        firmId: firmAId, name: `QA Provider Plumbing ${r}`,
        category: "Plumbing", phone: `${TEST_PHONE_BASE}21`, isActive: true,
      }),
      activeElectrical: await ensureProvider({
        firmId: firmAId, name: `QA Provider Electrical ${r}`,
        category: "Electrical", phone: `${TEST_PHONE_BASE}22`, isActive: true,
      }),
      inactive: await ensureProvider({
        firmId: firmAId, name: `QA Provider Inactive ${r}`,
        category: "Cleaning", phone: `${TEST_PHONE_BASE}23`, isActive: false,
      }),
    };

    // ── Operational contacts for the resident directory ─────────────────
    const contacts = {
      pmPublished: await ensureOperationalContact({
        firmId: firmAId, name: `QA PM Contact ${r}`, role: "pm",
        estateId: estateA1Id, showInResidentDirectory: true,
        dutyHours: "Mon–Fri 08:00–17:00", phone: `${TEST_PHONE_BASE}31`,
      }),
      fmPublished: await ensureOperationalContact({
        firmId: firmAId, name: `QA FM Contact ${r}`, role: "fm",
        estateId: estateA1Id, showInResidentDirectory: true,
        dutyHours: "Mon–Sat 08:00–18:00", phone: `${TEST_PHONE_BASE}32`,
      }),
      csoPublished: await ensureOperationalContact({
        firmId: firmAId, name: `QA CSO Contact ${r}`, role: "cso",
        estateId: estateA1Id, showInResidentDirectory: true,
        dutyHours: "24/7", phone: `${TEST_PHONE_BASE}33`,
      }),
      gatehouseUnpublished: await ensureOperationalContact({
        firmId: firmAId, name: `QA Gatehouse Contact ${r}`, role: "gatehouse",
        estateId: estateA1Id, showInResidentDirectory: false, // must NOT appear
        dutyHours: "24/7", phone: `${TEST_PHONE_BASE}34`,
      }),
      maintenanceLead: await ensureOperationalContact({
        firmId: firmAId, name: `QA Maintenance Lead ${r}`, role: "maintenance",
        estateId: estateA1Id, showInResidentDirectory: true,
        dutyHours: "Mon–Fri 09:00–16:00", phone: `${TEST_PHONE_BASE}35`,
      }),
    };

    // ── Portal settings + Sentry estate settings ────────────────────────
    const portalSettingsAId = await ensurePortalSettings(firmAId, true);
    const portalSettingsBId = await ensurePortalSettings(firmBId, false);
    await ensureSentrySettings(firmAId, estateA1Id, `QA Estate A1 ${r}`, "allowed");
    await ensureSentrySettings(firmAId, estateA2Id, `QA Estate A2 ${r}`, "disabled");

    return {
      runId: r,
      firmAId,
      firmBId,
      staff: {
        adminA: { userId: adminAId, email: emailFor(r, "admin", "a") },
        pmA: { userId: pmAId, email: emailFor(r, "pm", "a"), lens: "pm" },
        fmA: { userId: fmAId, email: emailFor(r, "fm", "a"), lens: "fm" },
        csoA: { userId: csoAId, email: emailFor(r, "cso", "a"), lens: "cso" },
        adminB: { userId: adminBId, email: emailFor(r, "admin", "b") },
      },
      residents: {
        r1: { userId: r1Id, email: emailFor(r, "r1", "a"), tenancyId: tenancyR1, unitKey: `a1-u1-${r}` },
        r2: { userId: r2Id, email: emailFor(r, "r2", "a"), tenancyId: tenancyR2, unitKey: `a1-u2-${r}` },
        r3: { userId: r3Id, email: emailFor(r, "r3", "a"), unitKey: `a2-u1-${r}` },
        r4: { userId: r4Id, email: emailFor(r, "r4", "b"), unitKey: `b1-u1-${r}` },
      },
      estates: {
        a1: { propertyId: estateA1Id, name: `QA Estate A1 ${r}`, sentry: "enabled" },
        a2: { propertyId: estateA2Id, name: `QA Estate A2 ${r}`, sentry: "disabled" },
        b1: { propertyId: estateB1Id, name: `QA Estate B1 ${r}`, sentry: "disabled" },
      },
      charges: {
        r1Outstanding: scR1Outstanding,
        r1PartPaid: scR1PartPaid,
        r1Paid: scR1Paid,
      },
      tickets,
      notices,
      amenities,
      providers,
      vendorContactId,
      contacts,
      portalSettingsAId,
      portalSettingsBId,
      seededAt: now,
      notes:
        "All emails are synthetic .atrium-e2e.test identities; phone numbers use the +23401000000N reserved test range. Re-running the same runId reuses every record (idempotent).",
    };
  },
});

// ─── HTTP surface (staging-only, key-gated) ────────────────────────────────

export const qaOptionsHandler = httpAction(async () => new Response(null, { status: 204 }));

export const qaSeedHandler = httpAction(async (ctx, request) => {
  if (!qaKeyOk(request)) return qaReject();
  let body: any;
  try {
    body = await request.json();
  } catch {
    return qaJson({ error: "invalid JSON body" }, 400);
  }
  const runId = String(body?.runId || "");
  const testPassword = String(body?.testPassword || "");
  if (!runId || !/^[a-z0-9][a-z0-9-]{2,40}$/i.test(runId)) {
    return qaJson({ error: "runId is required (3-41 chars, alphanumeric/dash)" }, 400);
  }
  if (testPassword.length < 8) {
    return qaJson({ error: "testPassword must be at least 8 characters (staging synthetic credential)" }, 400);
  }
  const result = await ctx.runAction(internal.qaTestHarness.seedAtriumFixtures, {
    runId,
    testPassword,
  });
  await ctx.runMutation(internal.qaTestHarness.ensureRunRecord, {
    runId,
    product: "atrium",
    environment: "staging",
    personas: ["admin", "pm-lens", "fm-lens", "cso-lens", "resident", "vendor-contact"],
    fixtureAliases: {
      firmA: `ARTIUM_E2E_FIRM_A_${runId}`,
      firmB: `ARTIUM_E2E_FIRM_B_${runId}`,
    },
  });
  return qaJson({ ok: true, fixtures: result });
});

export const qaRunHandler = httpAction(async (ctx, request) => {
  if (!qaKeyOk(request)) return qaReject();
  const body: any = await request.json().catch(() => ({}));
  const runId = String(body?.runId || "");
  if (!runId) return qaJson({ error: "runId required" }, 400);
  const id = await ctx.runMutation(internal.qaTestHarness.ensureRunRecord, {
    runId,
    product: String(body?.product || "atrium"),
    environment: String(body?.environment || "staging"),
    commitSha: body?.commitSha ? String(body.commitSha) : undefined,
    appVersion: body?.appVersion ? String(body.appVersion) : undefined,
    personas: Array.isArray(body?.personas) ? body.personas.map(String) : undefined,
    reportRef: body?.reportRef ? String(body.reportRef) : undefined,
  });
  return qaJson({ ok: true, id });
});

export const qaEventsHandler = httpAction(async (ctx, request) => {
  if (!qaKeyOk(request)) return qaReject();
  const body: any = await request.json().catch(() => ({}));
  const events = Array.isArray(body?.events) ? body.events : [];
  if (!events.length) return qaJson({ error: "events array required" }, 400);
  const result = await ctx.runMutation(internal.qaTestHarness.appendQaEvents, { events });
  return qaJson({ ok: true, ...result });
});

export const qaFinalizeHandler = httpAction(async (ctx, request) => {
  if (!qaKeyOk(request)) return qaReject();
  const body: any = await request.json().catch(() => ({}));
  // Convex httpRouter has no :param path segments — the runId is carried in
  // the JSON body (the historical /qa/runs/:runId/finalize shape never
  // matched any route and was dead).
  const runId = String(body?.runId || "");
  if (!runId) return qaJson({ error: "runId required (in body)" }, 400);
  const id = await ctx.runMutation(internal.qaTestHarness.finalizeRunRecord, {
    runId,
    status: body?.status === "passed" ? "passed" : body?.status === "aborted" ? "aborted" : "failed",
    totals: body?.totals,
    summary: body?.summary ? String(body.summary) : undefined,
    reportRef: body?.reportRef ? String(body.reportRef) : undefined,
  });
  return qaJson({ ok: true, id });
});

export const qaGetRunHandler = httpAction(async (ctx, request) => {
  if (!qaKeyOk(request)) return qaReject();
  // Convex httpRouter routes are EXACT or PREFIX only — there are no :param
  // path segments. The runId rides in the query string.
  const runId = String(new URL(request.url).searchParams.get("runId") || "");
  if (!runId) return qaJson({ error: "runId required (query parameter)" }, 400);
  const result = await ctx.runQuery(internal.qaTestHarness.readQaRun, { runId });
  if (!result) return qaJson({ error: `unknown runId ${runId}` }, 404);
  return qaJson(result);
});

/** B-suite signup-verification code read (staging QA only, key-gated,
 * synthetic-domain scoped — see qaSignupVerificationCode). */
export const qaSignupCodeHandler = httpAction(async (ctx, request) => {
  if (!qaKeyOk(request)) return qaReject();
  const email = String(new URL(request.url).searchParams.get("email") || "");
  if (!email) return qaJson({ error: "email required (query parameter)" }, 400);
  const result = await ctx.runQuery(internal.qaTestHarness.qaSignupVerificationCode, { email });
  if (!result) return qaJson({ error: `no QA user ${email}` }, 404);
  return qaJson(result);
});

export const qaResetHandler = httpAction(async (ctx, request) => {
  if (!qaKeyOk(request)) return qaReject();
  const body: any = await request.json().catch(() => ({}));
  const runId = String(body?.runId || "");
  if (!runId) return qaJson({ error: "runId required" }, 400);
  const result = await ctx.runMutation(internal.qaTestHarness.quarantineRunFinancialRows, { runId });
  return qaJson({ ok: true, ...result });
});
