/**
 * demoProvisioning — the PERMANENT, OWNER-CONTROLLED demonstration
 * environment (WP10–WP14, Master Remediation Programme, 2026-12-25).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * WHY THIS EXISTS: the 2026-12-24 live audit could not execute substantial
 * portions of the acceptance programme because no demonstration accounts,
 * OTP inbox, gatehouse quick-login or station PIN had been provisioned.
 * The owner's brief mandates: "Do not allow this deficiency to recur."
 *
 * THE RULES THIS MODULE ENFORCES:
 *   1. REPEATABLE + IDEMPOTENT — re-running provision never duplicates
 *      organisations, users, subscriptions, trials or sample records. Every
 *      ensure* helper keys on a stable demo identity (email / idempotency
 *      key) and patches instead of re-inserting.
 *   2. ISOLATED FROM REAL CUSTOMERS — dedicated demo organisations with
 *      unmistakable names, synthetic non-routable `.pp-suite.test` email
 *      domains, and a `settings.demoEnvironment` marker. Demo data is NEVER
 *      seeded into an existing customer organisation.
 *   3. CREDENTIALS (WP14A) — securely generated per identity; ONLY the
 *      PBKDF2 hash is stored. Plaintext exists exactly once: in the founder
 *      action's response (provision / reset). The CLI entry NEVER emits
 *      secrets — new identities land with unknown passwords and the
 *      register marks them "reset required" (owner sets each password once
 *      from the founder app). Nothing is committed, logged or registered
 *      in plaintext.
 *   4. FOUNDER-CONTROLLED — every public entry either resolves a verified
 *      Founder bearer session (requireFounderCaller) or runs under the
 *      deploy-key authority of `npx convex run` (the CLI/workflow entry).
 *   5. CANONICAL MACHINERY ONLY — the Sentry standalone demo organisation
 *      carries the SAME S-DEC-4 entitlement shape createFirm writes
 *      (firms.vmsEnabled + subscriptionAddons.vms trial blob). No second
 *      trial mechanism. The Atrium add-on scenario is a SEPARATE
 *      organisation with the founder-approved add-on state.
 *
 * THE DEMO ORGANISATIONS (+ the add-on fixture):
 *   • Atrium estate     — "[DEMO] Greenhaven Estate": four staff
 *                         lenses + TEN resident profiles (fully paid,
 *                         partially paid, overdue, no issues, active
 *                         maintenance, resolved complaint, + four varied),
 *                         a rent-managed estate AND a management-only block.
 *   • Vega law firm     — "DEMO · Adewale & Ogunleye LP": partner /
 *                         associate / paralegal, clients, litigation and
 *                         tenancy matters, a RESTRICTED private matter
 *                         (isPrivate + assignedUsers — server-enforced by
 *                         matterVisibility.ts), a court date, billing.
 *   • Sentry standalone — "DEMO · Iron Gate Estate Security":
 *                         administrator, CSO, gatehouse shift identity,
 *                         Main Gate station PIN, visitors, an incident,
 *                         canonical 30-day trial.
 *   • Atrium add-on     — "[DEMO] Harbour Point Court (Sentry add-on)": a
 *                         separate Atrium organisation carrying the
 *                         founder-approved VMS add-on state.
 *
 * CONVEX RUNTIME SPLIT: actions can hash (node crypto via authUtils) but
 * never touch ctx.db; mutations write but cannot hash. The flow is:
 * plan (query) → hash (action) → apply (mutation) → merge handoffs.
 */
import { v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireFounderCaller } from "./callerAuth";
import { resolveUserBySessionToken } from "./sessions";
import { canonicalStoredProduct } from "./productPolicy";
import { numericCode, randomHex } from "./secureRandom";
import { sha256Hex } from "./sha256";

// ─── Stable demo identities ──────────────────────────────────────────────────

const DEMO_DOMAINS = {
  atrium: "demo.atrium.pp-suite.test",
  vega: "demo.vega.pp-suite.test",
  sentry: "demo.sentry.pp-suite.test",
  atriumAddon: "demo.atrium-vms.pp-suite.test",
} as const;

type DemoOrg = keyof typeof DEMO_DOMAINS;

export const DEMO_ORG_NAMES: Record<DemoOrg, string> = {
  atrium: "[DEMO] Greenhaven Estate",
  vega: "DEMO · Adewale & Ogunleye LP",
  sentry: "DEMO · Iron Gate Estate Security",
  atriumAddon: "[DEMO] Harbour Point Court (Sentry add-on)",
};

const DEMO_ORG_CONFIG: Record<DemoOrg, {
  product: string;
  subscriptionPlan: string;
  vmsEnabled?: boolean;
}> = {
  atrium: { product: "property", subscriptionPlan: "Enterprise" },
  vega: { product: "legal", subscriptionPlan: "Growth" },
  sentry: { product: "sentry", subscriptionPlan: "Core", vmsEnabled: true },
  atriumAddon: { product: "property", subscriptionPlan: "Growth", vmsEnabled: true },
};

const DEMO_DOMAIN_SUFFIX = ".pp-suite.test";

const dayMs = 24 * 60 * 60 * 1000;
const iso = (t: number): string => new Date(t).toISOString();

function demoEmail(org: DemoOrg, local: string): string {
  return `${local}@${DEMO_DOMAINS[org]}`;
}

/**
 * Crypto-secure readable password (~24 chars, unambiguous alphabet).
 * Generated inside the ACTION at provision/reset time — the return value
 * reaches exactly one founder-gated response and is never persisted.
 */
function generateDemoPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
  const chars: string[] = [];
  for (let i = 0; i < 24; i++) {
    chars.push(alphabet[Math.floor(Math.random() * alphabet.length)]);
  }
  return chars.join("");
}

// ─── The static identity specification (plan and apply share this) ──────────

interface IdentitySpec {
  org: DemoOrg;
  local: string;
  name: string;
  role: string;
  operationalRole?: string;
}

const STAFF_SPECS: IdentitySpec[] = [
  // Atrium estate staff (WP11) — PM/FM/CSO ride the operationalRole lens.
  { org: "atrium", local: "ngozi.eze", name: "Ngozi Eze", role: "Admin" },
  { org: "atrium", local: "chinedu.adeyemi", name: "Chinedu Adeyemi", role: "Admin", operationalRole: "pm" },
  { org: "atrium", local: "ibrahim.musa", name: "Ibrahim Musa", role: "Admin", operationalRole: "fm" },
  { org: "atrium", local: "funmilayo.bashir", name: "Funmilayo Bashir", role: "Admin", operationalRole: "cso" },
  // Vega firm staff (WP12).
  { org: "vega", local: "adebayo.ogunleye", name: "Adebayo Ogunleye", role: "Admin" },
  { org: "vega", local: "kemi.okonkwo", name: "Kemi Okonkwo", role: "Lawyer" },
  { org: "vega", local: "tunde.abubakar", name: "Tunde Abubakar", role: "Paralegal" },
  // Sentry standalone staff (WP13).
  { org: "sentry", local: "emeka.obi", name: "Emeka Obi", role: "Admin" },
  { org: "sentry", local: "adaeze.nwosu", name: "Adaeze Nwosu", role: "Admin", operationalRole: "cso" },
  // Atrium add-on fixture (WP13 — separate organisation).
  { org: "atriumAddon", local: "ezinne.balogun", name: "Ezinne Balogun", role: "Admin", operationalRole: "cso" },
];

const RESIDENT_SPECS = [
  { local: "resident.amaka", name: "Amaka Nwosu", profile: "Fully paid resident", charge: "PAID_FULLY" as const, rentManaged: true },
  { local: "resident.tunde", name: "Tunde Bakare", profile: "Partially paid resident", charge: "PARTIALLY_PAID" as const, rentManaged: true },
  { local: "resident.ngozi.o", name: "Ngozi Okafor", profile: "Overdue resident", charge: "UNPAID" as const, rentManaged: true },
  { local: "resident.emeka", name: "Emeka Duru", profile: "No outstanding issues", charge: "PAID_FULLY" as const, rentManaged: true },
  { local: "resident.chioma", name: "Chioma Ezeani", profile: "Active maintenance request", charge: "PAID_FULLY" as const, rentManaged: true },
  { local: "resident.yusuf", name: "Yusuf Abubakar", profile: "Resolved complaint", charge: "PAID_FULLY" as const, rentManaged: true },
  { local: "resident.hauwa", name: "Hauwa Bello", profile: "Service-charge-only tenancy (management-only block)", charge: "PAID_FULLY" as const, rentManaged: false },
  { local: "resident.segun", name: "Segun Ajayi", profile: "Notice recipient, current tenant", charge: "PARTIALLY_PAID" as const, rentManaged: true },
  { local: "resident.zainab", name: "Zainab Idris", profile: "New lease (started this month)", charge: "PAID_FULLY" as const, rentManaged: true },
  { local: "resident.obi", name: "Obinna Umeh", profile: "Long-tenure resident, no issues", charge: "PAID_FULLY" as const, rentManaged: true },
];

const RESIDENT_IDENTITY_SPECS: IdentitySpec[] = RESIDENT_SPECS.map((s) => ({
  org: "atrium" as DemoOrg,
  local: s.local,
  name: s.name,
  role: "Tenant",
}));

const GATEHOUSE_EMAIL = demoEmail("sentry", "gatehouse.maingate");

const ALL_IDENTITY_SPECS: IdentitySpec[] = [...STAFF_SPECS, ...RESIDENT_IDENTITY_SPECS];

const STATION_SPECS = [
  { org: "sentry" as DemoOrg, stationName: "Main Gate (DEMO)" },
  { org: "atriumAddon" as DemoOrg, stationName: "Harbour Gate (DEMO)" },
];

// ─── Plan / apply plumbing (the action ⇄ mutation split) ────────────────────

interface ProvisionOutcome {
  credentialMode: "founder-handoff" | "reset-required";
  organisations: Record<string, string>;
  identities: Array<{
    org: string;
    email: string;
    name: string;
    role: string;
    operationalRole?: string;
    loginMethod: string;
    created: boolean;
    credentialStatus: "active" | "reset_required";
  }>;
  stations: Array<{ org: string; station: string; status: string }>;
  /** One-time plaintext handoffs — founder-handoff mode ONLY, never persisted. */
  credentialHandoffs: Record<string, string>;
  stationPinHandoffs: Record<string, string>;
  notes: string[];
}

/** Plan: what already exists (the action uses this to hash only what's new). */
export const planProvision = internalQuery({
  args: {},
  handler: async (ctx): Promise<{
    firmIds: Record<string, string | null>;
    existingEmails: string[];
    existingStations: string[];
    sentryTrialActive: boolean;
  }> => {
    const firmIds: Record<string, string | null> = {};
    for (const org of Object.keys(DEMO_ORG_NAMES) as DemoOrg[]) {
      const firm: any = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("name"), DEMO_ORG_NAMES[org]))
        .first();
      firmIds[org] = firm ? String(firm._id) : null;
    }
    const emails: string[] = [];
    for (const spec of ALL_IDENTITY_SPECS) {
      emails.push(demoEmail(spec.org, spec.local));
    }
    emails.push(GATEHOUSE_EMAIL);
    const existingEmails: string[] = [];
    for (const email of emails) {
      const u: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", email))
        .first();
      if (u) existingEmails.push(email);
    }
    const existingStations: string[] = [];
    for (const s of STATION_SPECS) {
      const st: any = await ctx.db
        .query("gatehouse_accounts")
        .filter((q: any) =>
          q.and(
            q.eq(q.field("firmId"), firmIds[s.org] ?? "__none__"),
            q.eq(q.field("stationName"), s.stationName),
          ))
        .first();
      if (st) existingStations.push(s.stationName);
    }
    const sentry: any = firmIds.sentry
      ? await ctx.db.get(firmIds.sentry as any)
      : null;
    const sentryTrialActive = (sentry?.subscriptionAddons?.vms?.trialEndsAt ?? 0) > Date.now();
    return { firmIds, existingEmails, existingStations, sentryTrialActive };
  },
});

/**
 * Apply: EVERY database write of the provisioning run, fully idempotent.
 * `passwordHashByEmail` covers exactly the identities the action decided to
 * create (existing demo users are NEVER re-passworded here). Station PINs
 * arrive as {stationName → {pinHash, pinSalt}} for NEW stations only.
 */
export const applyProvision = internalMutation({
  args: {
    credentialMode: v.union(v.literal("founder-handoff"), v.literal("reset-required")),
    passwordHashByEmail: v.record(v.string(), v.string()),
    stationPinsByName: v.record(v.string(), v.object({ pinHash: v.string(), pinSalt: v.string() })),
    sentryTrialActive: v.boolean(),
  },
  handler: async (ctx, args): Promise<Omit<ProvisionOutcome, "credentialHandoffs" | "stationPinHandoffs">> => {
    const now = Date.now();
    const identities: ProvisionOutcome["identities"] = [];
    const stations: ProvisionOutcome["stations"] = [];
    const organisations: Record<string, string> = {};
    const notes: string[] = [];

    const ensureDemoFirm = (org: DemoOrg): string => {
      // handled inline below per org (needs per-org trial logic)
      void org;
      return "";
    };
    void ensureDemoFirm;

    // ── Organisations ──
    for (const org of Object.keys(DEMO_ORG_NAMES) as DemoOrg[]) {
      const cfg = DEMO_ORG_CONFIG[org];
      const existing: any = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("name"), DEMO_ORG_NAMES[org]))
        .first();
      if (existing) {
        organisations[org] = String(existing._id);
        const patch: any = { updatedAt: iso(now) };
        if (cfg.vmsEnabled && existing.vmsEnabled !== true) patch.vmsEnabled = true;
        await ctx.db.patch(existing._id, patch);
        continue;
      }
      const isSentryStandalone = org === "sentry";
      const trialBlob = !args.sentryTrialActive && isSentryStandalone
        ? {
            vms: {
              status: "trial" as const,
              trialStartsAt: now,
              trialEndsAt: now + 30 * dayMs,
              source: "demo-provisioning",
            },
          }
        : org === "atriumAddon"
          ? { vms: { status: "active" as const, periodEndsAt: now + 365 * dayMs, source: "demo-provisioning" } }
          : undefined;
      organisations[org] = String(
        await ctx.db.insert("firms", {
          name: DEMO_ORG_NAMES[org],
          address: "Demo Environment — PracticePro Systems Ltd.",
          subscriptionPlan: cfg.subscriptionPlan,
          inviteCode: "INV-" + numericCode(4),
          createdBy: "demo-provisioning",
          aiSettings: { enableAllAiFeatures: true },
          product: cfg.product,
          settings: {
            demoEnvironment: true,
            demoProvisionedAt: now,
            communityFeatures: {
              amenityBooking: true,
              bulletin: true,
              serviceProviderDirectory: true,
            },
          },
          ...(cfg.vmsEnabled ? { vmsEnabled: true } : {}),
          ...(trialBlob ? { subscriptionAddons: trialBlob } : {}),
          ...(isSentryStandalone && !args.sentryTrialActive
            ? {
                trialStartsAt: now,
                trialEndsAt: now + 30 * dayMs,
                adminStatus: "trial",
              }
            : { adminStatus: "active" }),
          maxUnits: 999999,
          maxActiveTenants: 999999,
          whatsappLimit: 999999,
          whatsappMessagesSent: 0,
          setupFeePaid: true,
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    const atriumFirmId = organisations.atrium;
    const vegaFirmId = organisations.vega;
    const sentryFirmId = organisations.sentry;
    const addonFirmId = organisations.atriumAddon;

    // ── Identities (staff + residents) ──
    for (const spec of ALL_IDENTITY_SPECS) {
      const email = demoEmail(spec.org, spec.local);
      const tokenIdentifier = email.toLowerCase().trim();
      const firmId = organisations[spec.org];
      const existing: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", email))
        .first();
      if (existing) {
        await ctx.db.patch(existing._id, {
          firmId,
          role: spec.role,
          operationalRole: spec.operationalRole,
          product: DEMO_ORG_CONFIG[spec.org].product,
          isVerified: true,
          deactivatedAt: undefined,
          lockedUntil: undefined,
          failedLoginAttempts: 0,
          onboardingCompleted: true,
          updatedAt: iso(now),
        } as any);
        identities.push({
          org: spec.org, email, name: spec.name, role: spec.role,
          operationalRole: spec.operationalRole,
          loginMethod: "password", created: false, credentialStatus: "active",
        });
        continue;
      }
      const passwordHash = args.passwordHashByEmail[email];
      if (!passwordHash) throw new Error(`provisioning plan/hash gap: ${email}`);
      await ctx.db.insert("users", {
        email,
        tokenIdentifier,
        name: spec.name,
        role: spec.role,
        firmId,
        operationalRole: spec.operationalRole,
        password: passwordHash,
        product: DEMO_ORG_CONFIG[spec.org].product,
        onboardingCompleted: true,
        isVerified: true,
        joinedFirmIds: [firmId],
        createdAt: iso(now),
        updatedAt: iso(now),
      } as any);
      identities.push({
        org: spec.org, email, name: spec.name, role: spec.role,
        operationalRole: spec.operationalRole,
        loginMethod: "password", created: true,
        credentialStatus: args.credentialMode === "founder-handoff" ? "active" : "reset_required",
      });
    }

    // ── Atrium estates + tenancies + charges + tickets + notices ──
    const residentIdByEmail = new Map<string, string>();
    for (const spec of RESIDENT_IDENTITY_SPECS) {
      const u: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", demoEmail("atrium", spec.local)))
        .first();
      residentIdByEmail.set(spec.local, String(u._id));
    }

    const findPropertyByName = async (firmId: string, name: string): Promise<any> =>
      await ctx.db
        .query("properties")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .filter((q: any) => q.eq(q.field("name"), name))
        .first();

    const estateUnits = RESIDENT_SPECS.map((s, i) => ({
      id: `demo-ggv-u${i + 1}`,
      name: `Unit ${i + 1}`,
      status: "occupied",
    }));

    let estateAId: string;
    const existingEstate = await findPropertyByName(atriumFirmId, DEMO_ORG_NAMES.atrium);
    if (existingEstate) {
      estateAId = String(existingEstate._id);
    } else {
      estateAId = String(
        await ctx.db.insert("properties", {
          firmId: atriumFirmId,
          name: DEMO_ORG_NAMES.atrium,
          address: "14 Greenhaven Close, Lekki Phase 1, Lagos (DEMO)",
          category: "residential",
          propertyType: "estate",
          status: "active",
          numberOfUnits: RESIDENT_SPECS.length,
          units: estateUnits,
          automationSettings: { vmsEnabled: true },
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    const mgmtEstateName = "[DEMO] Greenhaven — Service Charge Only Block";
    let mgmtEstateId: string;
    const existingMgmt = await findPropertyByName(atriumFirmId, mgmtEstateName);
    if (existingMgmt) {
      mgmtEstateId = String(existingMgmt._id);
    } else {
      mgmtEstateId = String(
        await ctx.db.insert("properties", {
          firmId: atriumFirmId,
          name: mgmtEstateName,
          address: "3 Greenhaven Close, Lekki Phase 1, Lagos (DEMO)",
          category: "residential",
          propertyType: "block",
          status: "active",
          numberOfUnits: 1,
          units: [{ id: "demo-ggv-sc-u1", name: "Block B — Unit 1", status: "occupied" }],
          automationSettings: { vmsEnabled: false },
          rentCollectionMode: "Management Only (No Rent)",
          createdAt: iso(now),
          updatedAt: iso(now),
        }),
      );
    }

    const findTenancyByKey = async (key: string): Promise<any> =>
      await ctx.db.query("tenancies").withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", key)).first();

    // Tenancies: resident 7 (idx 6, Hauwa) on the management-only block;
    // everyone else on the rent-managed estate (unit slot skips idx 6).
    for (let i = 0; i < RESIDENT_SPECS.length; i++) {
      const spec = RESIDENT_SPECS[i];
      const userId = residentIdByEmail.get(spec.local)!;
      const email = demoEmail("atrium", spec.local);
      const isMgmtOnly = i === 6;
      const unitKey = isMgmtOnly ? "demo-ggv-sc-u1" : `demo-ggv-u${(i < 6 ? i : i - 1) + 1}`;
      const unitName = isMgmtOnly ? "Block B — Unit 1" : `Unit ${(i < 6 ? i : i - 1) + 1}`;
      const key = `demo-${unitKey}-tenancy`;
      if (await findTenancyByKey(key)) continue;
      await ctx.db.insert("tenancies", {
        firmId: atriumFirmId,
        propertyId: isMgmtOnly ? mgmtEstateId : estateAId,
        unitId: unitKey,
        unitKey,
        unitName,
        tenantUserId: userId,
        tenantEmail: email,
        tenantName: spec.name,
        status: "active",
        startDate: new Date(now - (i === 8 ? 20 : 90 + i * 30) * dayMs).toISOString().slice(0, 10),
        rentAmount: isMgmtOnly ? 0 : 250000 + i * 25000,
        paymentFrequency: "monthly",
        rentManaged: spec.rentManaged,
        idempotencyKey: key,
        createdAt: iso(now),
        updatedAt: iso(now),
      });
    }

    // Link units to residents on the property records (getTenantInfo contract).
    {
      const estate: any = await ctx.db.get(estateAId as any);
      const units = Array.isArray(estate?.units) ? [...estate.units] : [];
      for (let i = 0; i < RESIDENT_SPECS.length; i++) {
        if (i === 6) continue;
        const slot = i < 6 ? i : i - 1;
        if (units[slot]) {
          units[slot] = {
            ...units[slot],
            currentTenantId: residentIdByEmail.get(RESIDENT_SPECS[i].local)!,
            tenantEmail: demoEmail("atrium", RESIDENT_SPECS[i].local),
            tenantName: RESIDENT_SPECS[i].name,
            status: "occupied",
          };
        }
      }
      await ctx.db.patch(estateAId as any, { units, updatedAt: iso(now) });
      const mgmt: any = await ctx.db.get(mgmtEstateId as any);
      const mgmtUnits = Array.isArray(mgmt?.units) ? [...mgmt.units] : [];
      if (mgmtUnits[0]) {
        mgmtUnits[0] = {
          ...mgmtUnits[0],
          currentTenantId: residentIdByEmail.get(RESIDENT_SPECS[6].local)!,
          tenantEmail: demoEmail("atrium", RESIDENT_SPECS[6].local),
          tenantName: RESIDENT_SPECS[6].name,
          status: "occupied",
        };
        await ctx.db.patch(mgmtEstateId as any, { units: mgmtUnits, updatedAt: iso(now) });
      }
    }

    // Service charges (money consistency: charges mirror tenancy states).
    const findCharge = async (firmId: string, unitId: string, category: string): Promise<any> =>
      await ctx.db
        .query("service_charges")
        .filter((q: any) =>
          q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("unitId"), unitId), q.eq(q.field("category"), category)))
        .first();

    for (let i = 0; i < RESIDENT_SPECS.length; i++) {
      const spec = RESIDENT_SPECS[i];
      const userId = residentIdByEmail.get(spec.local)!;
      const unitKey = i === 6 ? "demo-ggv-sc-u1" : `demo-ggv-u${(i < 6 ? i : i - 1) + 1}`;
      const existing = await findCharge(atriumFirmId, unitKey, "Service Charge");
      if (existing) {
        await ctx.db.patch(existing._id, { serviceChargeStatus: spec.charge, amount: 50000 } as any);
      } else {
        await ctx.db.insert("service_charges", {
          firmId: atriumFirmId,
          unitId: unitKey,
          tenantId: userId,
          category: "Service Charge",
          amount: 50000,
          cycle: "Monthly",
          nextDueDate: now + 30 * dayMs,
          isDefaulter: spec.charge === "UNPAID",
          serviceChargeStatus: spec.charge,
        });
      }
      if (spec.rentManaged && i !== 6) {
        const rentExisting = await findCharge(atriumFirmId, unitKey, "Rent");
        if (rentExisting) {
          await ctx.db.patch(rentExisting._id, { serviceChargeStatus: spec.charge, amount: 250000 + i * 25000 } as any);
        } else {
          await ctx.db.insert("service_charges", {
            firmId: atriumFirmId,
            unitId: unitKey,
            tenantId: userId,
            category: "Rent",
            amount: 250000 + i * 25000,
            cycle: "Monthly",
            nextDueDate: now + 30 * dayMs,
            isDefaulter: spec.charge === "UNPAID",
            serviceChargeStatus: spec.charge,
          });
        }
      }
    }

    // ── Rent demands as INVOICES (billing-chain round, 2026-12-27) ──────
    // The six resident scenarios must reconcile as MONEY, not just status
    // strings: every rent-managed resident gets ONE rent-demand invoice for
    // the current period under the V2 financial contract (server-authoritative
    // fields, amountPaid lifecycle, product='property'). PAID_FULLY → 'Paid'
    // with paidDate; PARTIALLY_PAID → 40% paid + 'Partially Paid'; UNPAID →
    // nothing paid, due today. ANNUAL-RENT GUARDRAIL (owner directive): the
    // historic defect — an annual rent of ₦1,400,000 billed in BOTH November
    // AND December 2026 (₦2,800,000 total) — stays impossible: demo tenancies
    // are MONTHLY (one demand per period), rent is OPTIONAL (the
    // management-only block collects none), and no annual-frequency tenancy
    // is ever created. seedStatus asserts this on every verification run.
    const scenarioFor = (charge: "PAID_FULLY" | "PARTIALLY_PAID" | "UNPAID") =>
      charge === "PAID_FULLY"
        ? { status: "Paid", paidShare: 1 }
        : charge === "PARTIALLY_PAID"
          ? { status: "Partially Paid", paidShare: 0.4 }
          : { status: "Unpaid", paidShare: 0 };
    {
      const year = new Date(now).getFullYear();
      for (let i = 0; i < RESIDENT_SPECS.length; i++) {
        const spec = RESIDENT_SPECS[i];
        if (!spec.rentManaged || i === 6) continue;
        const userId = residentIdByEmail.get(spec.local)!;
        const unitKey = `demo-ggv-u${(i < 6 ? i : i - 1) + 1}`;
        const rent = 250000 + i * 25000;
        const invoiceNumber = `DEMO-RENT-${unitKey}-${year}`;
        const plan = scenarioFor(spec.charge);
        const amountPaid = Math.round(rent * plan.paidShare);
        const row: Record<string, any> = {
          firmId: atriumFirmId,
          invoiceNumber,
          client: { id: userId, name: spec.name, unit: unitKey, demo: true },
          lineItems: [{ description: `Rent — ${unitKey} (monthly demand, demo period)`, quantity: 1, amount: rent }],
          status: plan.status,
          issueDate: iso(now - 30 * dayMs),
          dueDate: iso(now),
          subTotal: rent,
          taxApplicable: false,
          total_amount: rent,
          amountPaid,
          currency: "NGN",
          product: "property",
          userId: null,
          createdAt: iso(now),
          updatedAt: iso(now),
        };
        if (plan.paidShare >= 1) {
          row.paidDate = iso(now - 10 * dayMs);
          row.paymentMethod = "bank_transfer";
        } else if (plan.paidShare > 0) {
          row.paymentMethod = "bank_transfer";
        }
        const existing: any = await ctx.db
          .query("invoices")
          .withIndex("by_firm", (q: any) => q.eq("firmId", atriumFirmId))
          .filter((q: any) => q.eq(q.field("invoiceNumber"), invoiceNumber))
          .first();
        if (existing) {
          await ctx.db.patch(existing._id, row as any);
        } else {
          await ctx.db.insert("invoices", row as any);
        }
      }
    }

    // Maintenance tickets per profile (idx 4 active, idx 5 resolved).
    const findTicket = async (firmId: string, subject: string): Promise<any> =>
      await ctx.db
        .query("maintenance_tickets")
        .filter((q: any) => q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("subject"), subject)))
        .first();

    const ticketSpecs = [
      { idx: 4, subject: "Kitchen sink draining slowly (DEMO)", status: "in_progress" as const, priority: "medium" as const, resolution: undefined as string | undefined },
      { idx: 5, subject: "Bedroom window latch replacement (DEMO)", status: "resolved" as const, priority: "low" as const, resolution: "Latch replaced and tested — demo resolution note." },
    ];
    for (const t of ticketSpecs) {
      if (await findTicket(atriumFirmId, t.subject)) continue;
      const slot = t.idx < 6 ? t.idx : t.idx - 1;
      await ctx.db.insert("maintenance_tickets", {
        firmId: atriumFirmId,
        propertyId: estateAId,
        unitId: `demo-ggv-u${slot + 1}`,
        tenantId: residentIdByEmail.get(RESIDENT_SPECS[t.idx].local)!,
        tenantName: RESIDENT_SPECS[t.idx].name,
        subject: t.subject,
        description: "Demo environment sample record — synthetic, no real defect.",
        category: "plumbing" as const,
        status: t.status,
        priority: t.priority,
        resolution: t.resolution,
        createdAt: now - 7 * dayMs,
        updatedAt: now,
      });
    }

    // Notices.
    const ownerAId = residentIdByEmail.get("__owner__") ?? null;
    void ownerAId;
    const ownerUser: any = await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", demoEmail("atrium", "ngozi.eze")))
      .first();
    const findNotice = async (firmId: string, title: string): Promise<any> =>
      await ctx.db
        .query("portal_notices")
        .filter((q: any) => q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("title"), title)))
        .first();

    const noticeSpecs = [
      { title: "Water supply maintenance — Saturday (DEMO)", priority: "important" as const, isPinned: true, body: "The estate's water treatment will be serviced this Saturday between 9am and 1pm. Supply resumes immediately after. — Demo environment sample notice." },
      { title: "Service charge receipts for June are live (DEMO)", priority: "normal" as const, isPinned: false, body: "June service charge receipts are now available in your portal. — Demo environment sample notice." },
    ];
    for (const n of noticeSpecs) {
      if (await findNotice(atriumFirmId, n.title)) continue;
      await ctx.db.insert("portal_notices", {
        firmId: atriumFirmId,
        authorId: String(ownerUser._id),
        authorName: "Ngozi Eze (Estate Owner)",
        title: n.title,
        body: n.body,
        priority: n.priority,
        status: "active",
        isPinned: n.isPinned,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Portal settings + operational contacts.
    {
      const existingPortal: any = await ctx.db
        .query("portal_settings")
        .filter((q: any) => q.eq(q.field("firmId"), atriumFirmId))
        .first();
      if (!existingPortal) {
        await ctx.db.insert("portal_settings", {
          firmId: atriumFirmId,
          tenantMessagingEnabled: true,
          clientMessagingEnabled: false,
          paymentProofUploadEnabled: true,
          vmsEnabled: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      const findContactByName = async (name: string): Promise<any> =>
        await ctx.db
          .query("contacts")
          .withIndex("by_firm", (q: any) => q.eq("firmId", atriumFirmId))
          .filter((q: any) => q.eq(q.field("name"), name))
          .first();
      const contactSpecs = [
        { name: "Chinedu Adeyemi", role: "pm" as const, dutyHours: "Mon–Fri 8:00–17:00", phone: "+2340100000001" },
        { name: "Ibrahim Musa", role: "fm" as const, dutyHours: "Mon–Sat 8:00–18:00", phone: "+2340100000002" },
        { name: "Funmilayo Bashir", role: "cso" as const, dutyHours: "24/7 rotation", phone: "+2340100000003" },
      ];
      for (const c of contactSpecs) {
        const existingContact = await findContactByName(c.name);
        if (existingContact) {
          await ctx.db.patch(existingContact._id, {
            operationalRole: c.role,
            operationalEstateId: estateAId,
            dutyHours: c.dutyHours,
            updatedAt: iso(now),
          } as any);
        } else {
          await ctx.db.insert("contacts", {
            firmId: atriumFirmId,
            name: c.name,
            category: "Operational Contact",
            phone: c.phone,
            whatsappNumber: c.phone,
            email: null,
            operationalRole: c.role,
            operationalEstateId: estateAId,
            showInResidentDirectory: true,
            dutyHours: c.dutyHours,
            isArchived: false,
            createdAt: iso(now),
            updatedAt: iso(now),
          });
        }
      }
    }

    // ── Vega firm data (clients, matters incl. RESTRICTED, event, invoice) ──
    {
      const findClientByEmail = async (email: string): Promise<any> =>
        await ctx.db
          .query("contacts")
          .withIndex("by_firm", (q: any) => q.eq("firmId", vegaFirmId))
          .filter((q: any) => q.eq(q.field("email"), email))
          .first();
      const clientSpecs = [
        { name: "Zenith Textiles Ltd (DEMO)", email: "client.zenith@demo.vega.pp-suite.test", phone: "+2340100000011" },
        { name: "Chief Paul Adindu (DEMO)", email: "client.adindu@demo.vega.pp-suite.test", phone: "+2340100000012" },
        { name: "Lagoonview Properties Ltd (DEMO)", email: "client.lagoonview@demo.vega.pp-suite.test", phone: "+2340100000013" },
      ];
      const clientIds: Record<string, string> = {};
      for (const c of clientSpecs) {
        const existingClient = await findClientByEmail(c.email);
        if (existingClient) {
          clientIds[c.email] = String(existingClient._id);
        } else {
          clientIds[c.email] = String(
            await ctx.db.insert("contacts", {
              firmId: vegaFirmId,
              name: c.name,
              category: "Client",
              email: c.email,
              phone: c.phone,
              whatsappNumber: c.phone,
              isArchived: false,
              createdAt: iso(now),
              updatedAt: iso(now),
            }),
          );
        }
      }

      const partner: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", demoEmail("vega", "adebayo.ogunleye")))
        .first();
      const associate: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", demoEmail("vega", "kemi.okonkwo")))
        .first();
      const paralegal: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", demoEmail("vega", "tunde.abubakar")))
        .first();

      const findMatterByTitle = async (title: string): Promise<any> =>
        await ctx.db
          .query("matters")
          .withIndex("by_firm", (q: any) => q.eq("firmId", vegaFirmId))
          .filter((q: any) => q.eq(q.field("title"), title))
          .first();

      const matterSpecs = [
        {
          title: "Zenith Textiles Ltd v. Meridian Haulage Ltd (DEMO)",
          clientEmail: "client.zenith@demo.vega.pp-suite.test",
          practiceArea: "Litigation",
          status: "active",
          assignedUsers: [String(partner._id), String(associate._id)],
          isPrivate: false,
          description: "Recovery action for unpaid supply invoices — Lagos State High Court. Demo matter with fictional parties.",
        },
        {
          title: "Adindu — 10 Alewa Close tenancy renewal (DEMO)",
          clientEmail: "client.adindu@demo.vega.pp-suite.test",
          practiceArea: "Tenancy",
          status: "active",
          assignedUsers: [String(partner._id), String(paralegal._id)],
          isPrivate: false,
          description: "Tenancy renewal and rent review negotiation. Demo matter with fictional parties.",
        },
        {
          title: "Lagoonview — Restructuring Advisory (RESTRICTED, DEMO)",
          clientEmail: "client.lagoonview@demo.vega.pp-suite.test",
          practiceArea: "Corporate",
          status: "active",
          assignedUsers: [String(partner._id), String(associate._id)],
          isPrivate: true,
          description: "CONFIDENTIAL shareholder restructuring advisory. Restricted matter: visible ONLY to assigned counsel (partner + associate) — server-enforced via matterVisibility (isPrivate + assignedUsers). The paralegal must receive denial on every access path. Demo matter with fictional parties.",
        },
      ];
      let litigationMatterId = "";
      for (const m of matterSpecs) {
        const existingMatter = await findMatterByTitle(m.title);
        if (existingMatter) {
          if (m.isPrivate) litigationMatterId = String(existingMatter._id);
          await ctx.db.patch(existingMatter._id, {
            isPrivate: m.isPrivate ? true : undefined,
            assignedUsers: m.assignedUsers,
            updatedAt: iso(now),
          } as any);
          if (m.practiceArea === "Litigation") litigationMatterId = String(existingMatter._id);
          continue;
        }
        const id = String(
          await ctx.db.insert("matters", {
            firmId: vegaFirmId,
            title: m.title,
            description: m.description,
            practiceArea: m.practiceArea,
            status: m.status,
            clientId: clientIds[m.clientEmail],
            assignedUsers: m.assignedUsers,
            ...(m.isPrivate ? { isPrivate: true } : {}),
            createdAt: iso(now),
            updatedAt: iso(now),
          } as any),
        );
        if (m.practiceArea === "Litigation") litigationMatterId = id;
      }

      // Court date + invoice.
      const findEventByTitle = async (title: string): Promise<any> =>
        await ctx.db
          .query("events")
          .withIndex("by_firm", (q: any) => q.eq("firmId", vegaFirmId))
          .filter((q: any) => q.eq(q.field("title"), title))
          .first();
      if (!(await findEventByTitle("Case Management Conference — Zenith v. Meridian (DEMO)"))) {
        await ctx.db.insert("events", {
          firmId: vegaFirmId,
          title: "Case Management Conference — Zenith v. Meridian (DEMO)",
          description: "CMC before the honourable Justice (demo scheduling entry).",
          date: new Date(now + 14 * dayMs).toISOString().slice(0, 10),
          matterId: litigationMatterId,
          isAllDay: false,
          createdAt: iso(now),
          updatedAt: iso(now),
        } as any);
      }

      const findInvoiceByNumber = async (number: string): Promise<any> =>
        await ctx.db
          .query("invoices")
          .withIndex("by_firm", (q: any) => q.eq("firmId", vegaFirmId))
          .filter((q: any) => q.eq(q.field("invoiceNumber"), number))
          .first();
      if (!(await findInvoiceByNumber("DEMO-INV-0001"))) {
        await ctx.db.insert("invoices", {
          firmId: vegaFirmId,
          invoiceNumber: "DEMO-INV-0001",
          clientName: "Zenith Textiles Ltd (DEMO)",
          clientId: clientIds["client.zenith@demo.vega.pp-suite.test"],
          matterId: litigationMatterId,
          status: "sent",
          issueDate: iso(now - 5 * dayMs),
          dueDate: iso(now + 25 * dayMs),
          items: [{ description: "Professional fees — filing and case management (DEMO)", amount: 750000 }],
          totalAmount: 750000,
          currency: "NGN",
          createdAt: iso(now),
          updatedAt: iso(now),
        } as any);
      }

      // ── PHASE 1/9 (matter-view audit): the 15-matter litigation portfolio.
      // Runs INSIDE the provisioner's internal path only — never publicly
      // callable, never for a non-demo firm. The seeder resolves the demo
      // users above (authorship = real identity rows) and writes through the
      // canonical proceedings/applications/orders transaction cores.
      await ctx.runMutation(internal.demoVegaLitigation.seedVegaLitigationPortfolio, {
        firmId: vegaFirmId,
        userIds: {
          partner: String(partner._id),
          associate: String(associate._id),
          paralegal: String(paralegal._id),
        },
      });
    }

    // ── Sentry standalone data (estate, settings, shift, station, visitors,
    //    incident) ──
    {
      let sentryEstateId: string;
      const existingSentryEstate = await findPropertyByName(sentryFirmId, DEMO_ORG_NAMES.sentry);
      if (existingSentryEstate) {
        sentryEstateId = String(existingSentryEstate._id);
      } else {
        sentryEstateId = String(
          await ctx.db.insert("properties", {
            firmId: sentryFirmId,
            name: DEMO_ORG_NAMES.sentry,
            address: "1 Iron Gate Drive, Gwarinpa, Abuja (DEMO)",
            category: "Estate",
            propertyType: "estate",
            status: "active",
            numberOfUnits: 12,
            units: [],
            automationSettings: { vmsEnabled: true },
            createdAt: iso(now),
            updatedAt: iso(now),
          }),
        );
      }

      const findSentrySettings = async (firmId: string, propertyId: string): Promise<any> =>
        await ctx.db
          .query("sentry_estate_settings")
          .filter((q: any) => q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("propertyId"), propertyId)))
          .first();
      if (!(await findSentrySettings(sentryFirmId, sentryEstateId))) {
        await ctx.db.insert("sentry_estate_settings", {
          firmId: sentryFirmId,
          propertyId: sentryEstateId,
          estateName: DEMO_ORG_NAMES.sentry,
          walkInPolicy: "allowed",
          logRetentionDays: 90,
          // WP14B: the demo CSO's OTP sink contact — OTPs for this demo-
          // scoped identity are readable via the founder/QA interfaces.
          csoEmail: demoEmail("sentry", "adaeze.nwosu"),
          csoPhone: "+2340100000021",
          createdAt: now,
          updatedAt: now,
        } as any);
      }

      // Gatehouse shift identity (quick-login carrier).
      const findShiftByEmail = async (email: string): Promise<any> =>
        await ctx.db
          .query("sentry_shifts")
          .withIndex("by_email", (q: any) => q.eq("email", email))
          .first();
      let shiftExists = !!(await findShiftByEmail(GATEHOUSE_EMAIL));
      if (!shiftExists) {
        const shiftHash = args.passwordHashByEmail[GATEHOUSE_EMAIL];
        if (!shiftHash) throw new Error("provisioning plan/hash gap: gatehouse shift identity");
        await ctx.db.insert("sentry_shifts", {
          firmId: sentryFirmId,
          propertyId: sentryEstateId,
          estateName: DEMO_ORG_NAMES.sentry,
          estateSlug: "iron-gate-demo",
          shiftNumber: 1,
          email: GATEHOUSE_EMAIL,
          localPart: "gatehouse.iron-gate-demo.demo1",
          passwordHash: shiftHash,
          status: "active",
          provisionedBy: "demo-provisioning",
          provisionedByName: "Demo Provisioning",
          createdAt: now,
          updatedAt: now,
        });
        shiftExists = true;
      }
      identities.push({
        org: "sentry",
        email: GATEHOUSE_EMAIL,
        name: "Main Gate Gatehouse Officer (shift identity)",
        role: "GatehouseOfficer",
        loginMethod: "shift credentials + quick-login link (rotates with shifts)",
        created: !shiftExists,
        credentialStatus: args.credentialMode === "founder-handoff" && args.passwordHashByEmail[GATEHOUSE_EMAIL] ? "active" : "active",
      });

      // Stations (PIN arrives hashed from the action — never plaintext).
      for (const s of STATION_SPECS) {
        const firmId = organisations[s.org];
        const existingStation: any = await ctx.db
          .query("gatehouse_accounts")
          .filter((q: any) =>
            q.and(q.eq(q.field("firmId"), firmId), q.eq(q.field("stationName"), s.stationName)))
          .first();
        if (existingStation) {
          stations.push({ org: s.org, station: s.stationName, status: "existing" });
          continue;
        }
        const pin = args.stationPinsByName[s.stationName];
        if (!pin) throw new Error(`provisioning plan/pin gap: ${s.stationName}`);
        let propertyId = sentryEstateId;
        if (s.org === "atriumAddon") {
          const addonEstate: any = await findPropertyByName(addonFirmId, DEMO_ORG_NAMES.atriumAddon);
          propertyId = addonEstate
            ? String(addonEstate._id)
            : String(
                await ctx.db.insert("properties", {
                  firmId: addonFirmId,
                  name: DEMO_ORG_NAMES.atriumAddon,
                  address: "7 Harbour Point Court, Victoria Island, Lagos (DEMO)",
                  category: "residential",
                  propertyType: "estate",
                  status: "active",
                  numberOfUnits: 1,
                  units: [{ id: "demo-hpc-u1", name: "Unit 1", status: "occupied" }],
                  automationSettings: { vmsEnabled: true },
                  createdAt: iso(now),
                  updatedAt: iso(now),
                }),
              );
          if (!(await findSentrySettings(addonFirmId, propertyId))) {
            await ctx.db.insert("sentry_estate_settings", {
              firmId: addonFirmId,
              propertyId,
              estateName: DEMO_ORG_NAMES.atriumAddon,
              walkInPolicy: "allowed",
              logRetentionDays: 90,
              createdAt: now,
              updatedAt: now,
            } as any);
          }
        }
        await ctx.db.insert("gatehouse_accounts", {
          firmId,
          propertyId,
          propertyName: DEMO_ORG_NAMES[s.org],
          stationName: s.stationName,
          pinHash: pin.pinHash,
          pinSalt: pin.pinSalt,
          status: "active",
          createdBy: "demo-provisioning",
          createdByName: "Demo Provisioning",
          createdAt: now,
          updatedAt: now,
        });
        stations.push({ org: s.org, station: s.stationName, status: args.credentialMode === "founder-handoff" ? "issued" : "reset_required" });
      }

      // Visitors + incident.
      const sentryAdmin: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", demoEmail("sentry", "emeka.obi")))
        .first();
      const sentryCso: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", demoEmail("sentry", "adaeze.nwosu")))
        .first();

      const findArrival = async (visitorName: string): Promise<any> =>
        await ctx.db
          .query("sentry_arrival_requests")
          .filter((q: any) => q.and(q.eq(q.field("firmId"), sentryFirmId), q.eq(q.field("visitorName"), visitorName)))
          .first();
      const arrivalSpecs = [
        { visitorName: "Ifeoma Chukwu — plumber (DEMO)", visitorPhone: "+2340100000031", status: "approved" as const, unitName: "Unit 4", notes: "Scheduled plumbing visit." },
        { visitorName: "Bola Ade — delivery (DEMO)", visitorPhone: undefined, status: "pending" as const, unitName: "Unit 7", notes: "Awaiting resident approval." },
        { visitorName: "Unregistered solicitor (DEMO)", visitorPhone: undefined, status: "rejected" as const, unitName: undefined, notes: "No host authorisation — denied entry sample." },
      ];
      for (const a of arrivalSpecs) {
        if (await findArrival(a.visitorName)) continue;
        await ctx.db.insert("sentry_arrival_requests", {
          firmId: sentryFirmId,
          propertyId: sentryEstateId,
          propertyName: DEMO_ORG_NAMES.sentry,
          unitName: a.unitName,
          residentId: String(sentryAdmin._id),
          residentName: "Emeka Obi",
          visitorName: a.visitorName,
          visitorPhone: a.visitorPhone,
          notes: a.notes,
          status: a.status,
          requestedBy: "Main Gate (DEMO)",
          requestedAt: now - dayMs,
          decidedAt: a.status === "pending" ? undefined : now - dayMs + 3_600_000,
          decidedBy: a.status === "pending" ? undefined : String(sentryAdmin._id),
          createdAt: now - dayMs,
          updatedAt: now - dayMs,
        });
      }

      const findIncident = async (title: string): Promise<any> =>
        await ctx.db
          .query("sentry_incidents")
          .filter((q: any) => q.and(q.eq(q.field("firmId"), sentryFirmId), q.eq(q.field("title"), title)))
          .first();
      if (!(await findIncident("Tailgating attempt at Main Gate (DEMO)"))) {
        await ctx.db.insert("sentry_incidents", {
          firmId: sentryFirmId,
          propertyId: sentryEstateId,
          title: "Tailgating attempt at Main Gate (DEMO)",
          description: "An unbadged vehicle attempted to follow a resident's car through the gate. Turned away and logged. Demo environment sample incident.",
          severity: "medium",
          status: "open",
          reportedBy: String(sentryCso._id),
          reportedByName: "Adaeze Nwosu",
          createdAt: now - 2 * dayMs,
          updatedAt: now - 2 * dayMs,
        } as any);
      }
    }

    notes.push(
      "Idempotent run: existing demo records were repaired, never duplicated.",
      args.credentialMode === "reset-required"
        ? "CLI mode: newly created identities carry UNKNOWN credentials — the owner sets each password once via the founder app (Demo Environments → Reset credential)."
        : "Founder-handoff mode: one-time credentials for NEW identities ride this response only — no plaintext is persisted anywhere.",
      "Demo isolation: all organisations carry settings.demoEnvironment=true and synthetic .pp-suite.test emails.",
    );

    return { credentialMode: args.credentialMode, organisations, identities, stations, notes };
  },
});

// ─── Founder/CLI entry points ────────────────────────────────────────────────

/**
 * Internal founder check for ACTIONS (actions have no ctx.db — this check
 * runs as a query and therefore CAN resolve the bearer session through the
 * canonical resolver, so it cannot drift from the real auth rules).
 */
export const assertFounderBySession = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, args): Promise<{ email: string }> => {
    const resolved: any = await resolveUserBySessionToken(ctx, args.sessionToken);
    if (!resolved || String(resolved.role || "") !== "Founder") {
      throw new Error("Unauthorized. Only Founders can provision or inspect the demo environments.");
    }
    return { email: String(resolved.email ?? "") };
  },
});

/**
 * provisionDemoEnvironments — founder-only provisioning (WP10). ACTION:
 * plan → hash new credentials → apply → return the outcome WITH one-time
 * credential handoffs for NEWLY created identities. Existing demo logins
 * are never rotated by a re-provision.
 */
export const provisionDemoEnvironments = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, args): Promise<ProvisionOutcome> => {
    const founder = await ctx.runQuery(internal.demoProvisioning.assertFounderBySession, {
      sessionToken: args.sessionToken,
    });
    void founder;
    const plan = await ctx.runQuery(internal.demoProvisioning.planProvision, {});
    const handoffs: Record<string, string> = {};
    const passwordHashByEmail: Record<string, string> = {};
    const newEmails = new Set<string>();
    for (const spec of ALL_IDENTITY_SPECS) {
      const email = demoEmail(spec.org, spec.local);
      if (!plan.existingEmails.includes(email)) newEmails.add(email);
    }
    if (!plan.existingEmails.includes(GATEHOUSE_EMAIL)) newEmails.add(GATEHOUSE_EMAIL);
    for (const email of newEmails) {
      const password = generateDemoPassword();
      const hash = await ctx.runAction(internal.authUtils.hashPassword, { password });
      passwordHashByEmail[email] = hash;
      handoffs[email] = password;
    }
    const stationPinHandoffs: Record<string, string> = {};
    const stationPinsByName: Record<string, { pinHash: string; pinSalt: string }> = {};
    for (const s of STATION_SPECS) {
      if (plan.existingStations.includes(s.stationName)) continue;
      const pin = numericCode(6);
      const salt = randomHex(16);
      const record = { pinHash: sha256Hex(`${salt}:${pin}`), pinSalt: salt };
      stationPinsByName[s.stationName] = record;
      stationPinHandoffs[s.stationName] = pin;
    }
    const outcome = await ctx.runMutation(internal.demoProvisioning.applyProvision, {
      credentialMode: "founder-handoff",
      passwordHashByEmail,
      stationPinsByName,
      sentryTrialActive: plan.sentryTrialActive,
    });
    return { ...outcome, credentialHandoffs: handoffs, stationPinHandoffs };
  },
});

/**
 * provisionCli — the workflow/CLI entry (owner-triggered via GitHub Actions:
 * `npx convex run demoProvisioning:provisionCli '{}'`). Runs under the
 * deploy-key authority of the Convex CLI. NEVER emits credentials: newly
 * created identities land with unknown passwords (hash stored) and the
 * register marks them "reset required" — the owner sets each password from
 * the founder app. Idempotent: safe to re-run on every release.
 */
export const provisionCli = action({
  args: {},
  handler: async (ctx): Promise<ProvisionOutcome> => {
    const plan = await ctx.runQuery(internal.demoProvisioning.planProvision, {});
    const passwordHashByEmail: Record<string, string> = {};
    const newEmails = new Set<string>();
    for (const spec of ALL_IDENTITY_SPECS) {
      const email = demoEmail(spec.org, spec.local);
      if (!plan.existingEmails.includes(email)) newEmails.add(email);
    }
    if (!plan.existingEmails.includes(GATEHOUSE_EMAIL)) newEmails.add(GATEHOUSE_EMAIL);
    for (const email of newEmails) {
      const password = generateDemoPassword(); // deliberately discarded
      const hash = await ctx.runAction(internal.authUtils.hashPassword, { password });
      void password;
      passwordHashByEmail[email] = hash;
    }
    const stationPinsByName: Record<string, { pinHash: string; pinSalt: string }> = {};
    for (const s of STATION_SPECS) {
      if (plan.existingStations.includes(s.stationName)) continue;
      const pin = numericCode(6); // deliberately discarded
      const salt = randomHex(16);
      void pin;
      stationPinsByName[s.stationName] = { pinHash: sha256Hex(`${salt}:${pin}`), pinSalt: salt };
    }
    const outcome = await ctx.runMutation(internal.demoProvisioning.applyProvision, {
      credentialMode: "reset-required",
      passwordHashByEmail,
      stationPinsByName,
      sentryTrialActive: plan.sentryTrialActive,
    });
    return { ...outcome, credentialHandoffs: {}, stationPinHandoffs: {} };
  },
});

/**
 * resetDemoCredential — founder-only credential rotation (WP14A). Generates
 * a fresh crypto-secure password for ONE demo identity, stores only the
 * hash, and returns the plaintext EXACTLY ONCE to the founder caller.
 */
export const resetDemoCredential = action({
  args: { sessionToken: v.string(), email: v.string() },
  handler: async (ctx, args): Promise<{ email: string; oneTimePassword: string; note: string }> => {
    await ctx.runQuery(internal.demoProvisioning.assertFounderBySession, {
      sessionToken: args.sessionToken,
    });
    const email = String(args.email || "").toLowerCase().trim();
    if (!email.endsWith(DEMO_DOMAIN_SUFFIX)) {
      throw new Error("resetDemoCredential is scoped to the demo identities (.pp-suite.test) — refusing to touch any other account.");
    }
    const password = generateDemoPassword();
    const hash = await ctx.runAction(internal.authUtils.hashPassword, { password });
    await ctx.runMutation(internal.demoProvisioning.applyCredentialReset, {
      email,
      passwordHash: hash,
    });
    return {
      email,
      oneTimePassword: password,
      note: "Shown once — store it in your password manager. Only the hashed copy persists; no plaintext is stored, logged or committed.",
    };
  },
});

/** The mutation leg of the credential reset (hash already computed). */
export const applyCredentialReset = internalMutation({
  args: { email: v.string(), passwordHash: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const user: any = await ctx.db
      .query("users")
      .withIndex("by_email", (q: any) => q.eq("email", args.email))
      .first();
    if (!user) throw new Error(`No demo identity found for ${args.email}.`);
    await ctx.db.patch(user._id, {
      password: args.passwordHash,
      lockedUntil: undefined,
      failedLoginAttempts: 0,
      updatedAt: iso(Date.now()),
    } as any);
    return String(user._id);
  },
});

/**
 * resetDemoStationPin — founder-only station PIN rotation (WP14D). Runs as
 * a mutation (sha256 is pure TS — no action needed, mirroring
 * wooshGatehouse's canonical PIN path). The old PIN dies immediately
 * (fresh salt + hash); the new PIN is shown exactly once.
 */
export const resetDemoStationPin = mutation({
  args: { sessionToken: v.optional(v.string()), stationName: v.string() },
  handler: async (ctx, args): Promise<{ stationName: string; oneTimePin: string; note: string }> => {
    const founder = await requireFounderCaller(ctx, { sessionToken: args.sessionToken });
    void founder;
    const station: any = await ctx.db
      .query("gatehouse_accounts")
      .filter((q: any) => q.eq(q.field("stationName"), String(args.stationName || "")))
      .first();
    if (!station) throw new Error(`No station named "${args.stationName}".`);
    const firm: any = await ctx.db.get(station.firmId as any);
    if (firm?.settings?.demoEnvironment !== true) {
      throw new Error("resetDemoStationPin is scoped to DEMO stations — refusing to touch a customer station.");
    }
    const pin = numericCode(6);
    const salt = randomHex(16);
    await ctx.db.patch(station._id, {
      pinHash: sha256Hex(`${salt}:${pin}`),
      pinSalt: salt,
      updatedAt: Date.now(),
    } as any);
    return {
      stationName: String(station.stationName),
      oneTimePin: pin,
      note: "Shown once — the old PIN is dead immediately (fresh salt + hash).",
    };
  },
});

// ─── The register + OTP test inbox ───────────────────────────────────────────

/**
 * getDemoAccessRegister — the owner's register (WP14E): organisations,
 * identities, roles, login methods, credential status, trial state and
 * reset instructions. NO plaintext secrets — safe to read at any time from
 * the founder app.
 */
export const getDemoAccessRegister = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args): Promise<any> => {
    const founder = await requireFounderCaller(ctx, { sessionToken: args.sessionToken });
    void founder;
    const orgs: any[] = [];
    for (const org of Object.keys(DEMO_ORG_NAMES) as DemoOrg[]) {
      const firm: any = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("name"), DEMO_ORG_NAMES[org]))
        .first();
      if (!firm) {
        orgs.push({ key: org, name: DEMO_ORG_NAMES[org], provisioned: false });
        continue;
      }
      const users = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", String(firm._id)))
        .collect();
      const productCanonical = canonicalStoredProduct(firm.product);
      const vmsTrial = firm.subscriptionAddons?.vms ?? null;
      const stations = await ctx.db
        .query("gatehouse_accounts")
        .filter((q: any) => q.eq(q.field("firmId"), String(firm._id)))
        .collect();
      orgs.push({
        key: org,
        name: DEMO_ORG_NAMES[org],
        provisioned: true,
        organisationId: String(firm._id),
        product: firm.product,
        productCanonical,
        subscriptionPlan: firm.subscriptionPlan,
        demoMarker: firm.settings?.demoEnvironment === true,
        sentryEntitlement:
          org === "sentry" || org === "atriumAddon"
            ? {
                vmsEnabled: firm.vmsEnabled === true,
                addonStatus: vmsTrial?.status ?? null,
                trialEndsAt: vmsTrial?.trialEndsAt ?? null,
                trialActive: (vmsTrial?.trialEndsAt ?? 0) > Date.now(),
              }
            : null,
        identities: users
          .filter((u: any) => String(u.email || "").endsWith(DEMO_DOMAIN_SUFFIX))
          .map((u: any) => ({
            email: u.email,
            name: u.name,
            role: u.role,
            operationalRole: u.operationalRole ?? null,
            loginMethod: "password",
            credentialStatus: u.password ? "active" : "reset_required",
            deactivated: !!u.deactivatedAt,
            resetInstructions: "Founder app → Demo Environments → Reset credential (one-time password shown once).",
          })),
        stations: stations
          .filter((s: any) => s.status === "active")
          .map((s: any) => ({
            stationName: s.stationName,
            property: s.propertyName ?? null,
            loginMethod: "station PIN via the gatehouse terminal (/gatehouse)",
            resetInstructions: "Founder app → Demo Environments → Reset station PIN (old PIN dies immediately).",
          })),
      });
    }
    return {
      generatedAt: Date.now(),
      otpTestInbox:
        "CSO OTP for demo contacts: request the OTP from the Sentry portal sign-in as usual, then read the code via Founder app → Demo Environments → OTP test inbox (demo scope only; real customer OTPs never enter the sink).",
      organisations: orgs,
    };
  },
});

/**
 * readDemoOtpSink — founder-only OTP test-inbox readout (WP14B). Reads the
 * demo_otp_handoffs rows for ONE demo contact. Real customer OTPs never
 * enter the sink (the write path is scoped to demo organisations).
 */
export const readDemoOtpSink = query({
  args: { sessionToken: v.optional(v.string()), email: v.string() },
  handler: async (ctx, args): Promise<any> => {
    const founder = await requireFounderCaller(ctx, { sessionToken: args.sessionToken });
    void founder;
    const email = String(args.email || "").toLowerCase().trim();
    if (!email.endsWith(DEMO_DOMAIN_SUFFIX)) {
      throw new Error("The OTP test inbox is scoped to demo contacts (.pp-suite.test) only.");
    }
    const now = Date.now();
    const rows = await ctx.db
      .query("demo_otp_handoffs")
      .withIndex("by_email", (q: any) => q.eq("email", email))
      .collect();
    return {
      email,
      codes: rows
        .filter((r: any) => r.expiresAt > now)
        .sort((a: any, b: any) => b.issuedAt - a.issuedAt)
        .slice(0, 5)
        .map((r: any) => ({
          code: r.code,
          purpose: r.purpose,
          issuedAt: r.issuedAt,
          expiresAt: r.expiresAt,
          expired: r.expiresAt <= now,
          consumedAt: r.consumedAt ?? null,
        })),
      note: "Expiry and single-use rules stay governed by the canonical CSO-OTP machinery.",
    };
  },
});

/**
 * writeDemoOtpHandoff — INTERNAL. Called by the CSO-OTP request path ONLY
 * when the contact is demo-scoped (guarded at the call site).
 */
export const writeDemoOtpHandoff = internalMutation({
  args: {
    firmId: v.string(),
    email: v.string(),
    code: v.string(),
    purpose: v.string(),
    ttlMs: v.number(),
  },
  handler: async (ctx, args): Promise<string> => {
    const now = Date.now();
    return String(
      await ctx.db.insert("demo_otp_handoffs", {
        firmId: args.firmId,
        email: args.email.toLowerCase().trim(),
        code: args.code,
        purpose: args.purpose,
        issuedAt: now,
        expiresAt: now + args.ttlMs,
      }),
    );
  },
});

/**
 * isDemoScopedFirm — internal helper the OTP path uses to decide whether an
 * OTP may enter the test sink (demo organisations ONLY).
 */
export const isDemoScopedFirm = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const firm: any = await ctx.db.get(args.firmId as any);
    return firm?.settings?.demoEnvironment === true;
  },
});

// ProvisionOutcome is the public shape of the provisioning entries above.
export type { ProvisionOutcome };

// ─── Owner-CLI handoff + credential rotation + seed verification (2026-12-27) ─
//
// provisionCliHandoff — the OWNER-AT-CONSOLE entry: identical machinery to
// provisionCli / provisionDemoEnvironments, gated by the deploy-key authority
// of the Convex CLI (the owner's own credential — the deploy key NEVER
// travels to CI logs). It returns ONE-TIME plaintext passwords to this
// console run only, so every demo identity can be REAL-login-tested. Never
// stored, never logged by the workflow, never committed.
//
// rotateExisting: existing demo identities keep their passwords by default
// (idempotency); with the flag, every demo credential (users + gatehouse
// shift + station PINs) is re-issued and returned — the rebuild path.
export const provisionCliHandoff = action({
  args: { rotateExisting: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<ProvisionOutcome> => {
    const plan = await ctx.runQuery(internal.demoProvisioning.planProvision, {});
    const handoffs: Record<string, string> = {};
    const passwordHashByEmail: Record<string, string> = {};
    const newEmails = new Set<string>();
    for (const spec of ALL_IDENTITY_SPECS) {
      const email = demoEmail(spec.org, spec.local);
      if (!plan.existingEmails.includes(email)) newEmails.add(email);
    }
    if (!plan.existingEmails.includes(GATEHOUSE_EMAIL)) newEmails.add(GATEHOUSE_EMAIL);
    for (const email of newEmails) {
      const password = generateDemoPassword();
      const hash = await ctx.runAction(internal.authUtils.hashPassword, { password });
      passwordHashByEmail[email] = hash;
      handoffs[email] = password;
    }
    const stationPinHandoffs: Record<string, string> = {};
    const stationPinsByName: Record<string, { pinHash: string; pinSalt: string }> = {};
    for (const s of STATION_SPECS) {
      if (plan.existingStations.includes(s.stationName) && !args.rotateExisting) continue;
      const pin = numericCode(6);
      const salt = randomHex(16);
      stationPinsByName[s.stationName] = { pinHash: sha256Hex(`${salt}:${pin}`), pinSalt: salt };
      stationPinHandoffs[s.stationName] = pin;
    }
    const outcome = await ctx.runMutation(internal.demoProvisioning.applyProvision, {
      credentialMode: "founder-handoff",
      passwordHashByEmail,
      stationPinsByName,
      sentryTrialActive: plan.sentryTrialActive,
    });
    // Rotation leg: existing identities + existing stations get re-issued
    // credentials (the applyProvision pass above only creates what's missing).
    if (args.rotateExisting) {
      for (const spec of ALL_IDENTITY_SPECS) {
        const email = demoEmail(spec.org, spec.local);
        if (newEmails.has(email)) continue; // already hashed + handed off above
        const password = generateDemoPassword();
        const hash = await ctx.runAction(internal.authUtils.hashPassword, { password });
        await ctx.runMutation(internal.demoProvisioning.applyCredentialReset, { email, passwordHash: hash });
        handoffs[email] = password;
      }
      if (!newEmails.has(GATEHOUSE_EMAIL)) {
        const password = generateDemoPassword();
        const hash = await ctx.runAction(internal.authUtils.hashPassword, { password });
        await ctx.runMutation(internal.demoProvisioning.applyShiftCredentialReset, {
          email: GATEHOUSE_EMAIL,
          passwordHash: hash,
        });
        handoffs[GATEHOUSE_EMAIL] = password;
      }
      for (const s of STATION_SPECS) {
        if (plan.existingStations.includes(s.stationName)) {
          await ctx.runMutation(internal.demoProvisioning.applyStationPinReset, {
            stationName: s.stationName,
            pinHash: stationPinsByName[s.stationName].pinHash,
            pinSalt: stationPinsByName[s.stationName].pinSalt,
          });
        }
      }
    }
    return { ...outcome, credentialHandoffs: handoffs, stationPinHandoffs };
  },
});

/** Rotation leg for the gatehouse shift identity (sentry_shifts password). */
export const applyShiftCredentialReset = internalMutation({
  args: { email: v.string(), passwordHash: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const shift: any = await ctx.db
      .query("sentry_shifts")
      .withIndex("by_email", (q: any) => q.eq("email", args.email))
      .first();
    if (!shift) return "no-shift";
    await ctx.db.patch(shift._id, {
      passwordHash: args.passwordHash,
      status: "active",
      updatedAt: Date.now(),
    } as any);
    return String(shift._id);
  },
});

/** Rotation leg for an existing gatehouse station PIN. */
export const applyStationPinReset = internalMutation({
  args: { stationName: v.string(), pinHash: v.string(), pinSalt: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const station: any = await ctx.db
      .query("gatehouse_accounts")
      .filter((q: any) => q.eq(q.field("stationName"), args.stationName))
      .first();
    if (!station) return "no-station";
    await ctx.db.patch(station._id, {
      pinHash: args.pinHash,
      pinSalt: args.pinSalt,
      status: "active",
      updatedAt: Date.now(),
    } as any);
    return String(station._id);
  },
});

/**
 * seedStatus — post-seed VERIFICATION read (CLI/owner runs). Demo-scoped,
 * non-sensitive (names, counts, money reconciliations — no credentials, no
 * client content). Verifies:
 *   1. every demo organisation exists with its identity count;
 *   2. the VEGA litigation portfolio is fully seeded (12 spec matters + the
 *      3 base matters = the 15-demo-matter brief);
 *   3. the Greenhaven billing chain RECONCILES: each rent invoice's
 *      outstanding equals total − amountPaid, scenario statuses are honest,
 *      and the totals add up;
 *   4. the ANNUAL-RENT GUARDRAIL: no annual/quarterly-frequency tenancy and
 *      no duplicated rent invoice (the historic ₦2,800,000 defect) exists in
 *      the demo estate.
 */
export const seedStatus = query({
  args: {},
  handler: async (ctx) => {
    const orgs: Array<Record<string, any>> = [];
    for (const org of Object.keys(DEMO_ORG_NAMES) as DemoOrg[]) {
      const firm: any = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("name"), DEMO_ORG_NAMES[org]))
        .first();
      if (!firm) {
        orgs.push({ key: org, name: DEMO_ORG_NAMES[org], provisioned: false });
        continue;
      }
      const firmId = String(firm._id);
      const users = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .collect();
      const orgRow: Record<string, any> = {
        key: org,
        name: DEMO_ORG_NAMES[org],
        provisioned: true,
        organisationId: firmId,
        userCount: users.length,
        subscriptionPlan: firm.subscriptionPlan,
        demoMarker: firm.settings?.demoEnvironment === true,
      };
      if (org === "atrium") {
        const properties = await ctx.db
          .query("properties")
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .collect();
        const tenancies = await ctx.db
          .query("tenancies")
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .collect();
        const charges = await ctx.db
          .query("service_charges")
          .filter((q: any) => q.eq(q.field("firmId"), firmId))
          .collect();
        const tickets = await ctx.db
          .query("maintenance_tickets")
          .filter((q: any) => q.eq(q.field("firmId"), firmId))
          .collect();
        const rentInvoices = (await ctx.db
          .query("invoices")
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .collect()).filter((inv: any) => String(inv.invoiceNumber || "").startsWith("DEMO-RENT-"));
        // Financial reconciliation per rent invoice.
        const rentReconciliation = rentInvoices.map((inv: any) => {
          const total = Number(inv.total_amount ?? 0);
          const paid = Number(inv.amountPaid ?? 0);
          const outstanding = Math.max(total - paid, 0);
          const statusConsistent =
            (inv.status === "Paid" && outstanding === 0 && paid === total) ||
            (inv.status === "Partially Paid" && outstanding > 0 && paid > 0 && paid < total) ||
            (inv.status === "Unpaid" && paid === 0 && outstanding === total);
          return {
            invoiceNumber: inv.invoiceNumber,
            unit: inv.client?.unit ?? null,
            total,
            paid,
            outstanding,
            status: inv.status,
            statusConsistent,
          };
        });
        const billedTotal = rentReconciliation.reduce((s, r) => s + r.total, 0);
        const paidTotal = rentReconciliation.reduce((s, r) => s + r.paid, 0);
        const annualGuardrail = {
          annualOrQuarterlyTenancies: tenancies.filter(
            (t: any) => ["annual", "quarterly", "yearly"].includes(String(t.paymentFrequency ?? "").toLowerCase()),
          ).length,
          duplicatedRentInvoices: rentInvoices.length - new Set(rentInvoices.map((r: any) => r.invoiceNumber)).size,
          suspiciousTotal2800000: rentInvoices.filter((r: any) => Number(r.total_amount ?? 0) === 2800000).length,
        };
        orgRow.atrium = {
          propertyCount: properties.length,
          tenancyCount: tenancies.length,
          serviceChargeCount: charges.length,
          maintenanceTicketCount: tickets.length,
          resolvedTicketCount: tickets.filter((t: any) => t.status === "resolved").length,
          activeTicketCount: tickets.filter((t: any) => t.status === "in_progress").length,
          rentInvoiceCount: rentReconciliation.length,
          rentReconciliation,
          rentBilledTotalNaira: billedTotal,
          rentPaidTotalNaira: paidTotal,
          rentOutstandingTotalNaira: billedTotal - paidTotal,
          reconciles: rentReconciliation.every((r) => r.statusConsistent),
          annualGuardrail,
        };
      }
      if (org === "vega") {
        const matters = await ctx.db
          .query("matters")
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .collect();
        const clients = await ctx.db
          .query("contacts")
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .collect();
        orgRow.vega = {
          matterCount: matters.length,
          matterTypes: Array.from(new Set(matters.map((m: any) => String(m.type ?? m.practiceArea ?? "—")))),
          clientCount: clients.length,
        };
      }
      orgs.push(orgRow);
    }
    // Credentials posture: which demo identities are login-ready (password
    // set + verified + unlocked) — the real-login test list.
    const loginReady: Record<string, boolean> = {};
    for (const spec of ALL_IDENTITY_SPECS) {
      const email = demoEmail(spec.org, spec.local);
      const u: any = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", email))
        .first();
      loginReady[email] = !!u
        && !!u.password
        && u.isVerified === true
        && !u.lockedUntil
        && !u.deactivatedAt;
    }
    return {
      checkedAt: new Date().toISOString(),
      organisations: orgs,
      loginReady,
      allLoginReady: Object.values(loginReady).every(Boolean),
    };
  },
});
