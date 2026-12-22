
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { createUnitResolver, canonicalTenantId } from "./unitLookup";

// ─── PAGE-AUDIT ROUND 6: service-charge tenant backfill ────────────────────
//
// `service_charges.tenantId` was never populated by any writer (upsertService-
// Charge only stored it when a caller passed one — no caller ever did). Two
// load-bearing consumers silently depend on it:
//   • tenant-portal dues (portals.getTenantServiceCharges filters by
//     `sc.tenantId ∈ possibleTenantIds`) — rows without it are invisible;
//   • wallet auto-deduct (wallets.processAutoDeductions) — falls back to
//     `ctx.db.get(sc.unitId)`, which only resolves standalone-property ids,
//     so embedded/composite units are skipped entirely.
//
// This migration backfills `tenantId` on every row where it is empty, using
// the shared unit resolver (convex/unitLookup.ts): tenant email on the
// unit/property → Convex user _id (the id the portal and wallets key on),
// falling back to the raw stored tenant field. STRICTLY ADDITIVE:
//   • rows that already have a tenantId are never touched;
//   • rows whose unit cannot be resolved are left untouched and reported;
//   • safe to re-run any number of times (idempotent).
// The unitId field itself is intentionally NOT rewritten — `by_unit` index
// lookups (upsert dedupe) and the client-side bridge "tracked" check key on
// the existing shapes; consumers resolve all four shapes via unitLookup.

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * Two ungated one-time migration reports removed (this record covers reportUnlinkedServiceCharges, reportNotificationTimestamps): zero product callers; the migrations they reported on are long applied.
 */

/**
 * V1-B (SEC-13): this backfill is now an INTERNAL mutation — a global
 * cross-firm write sweep (every firm's service charges) must never be
 * triggerable by a public internet caller. Internal execution paths:
 * the Convex dashboard function runner (admin), or `npx convex run
 * migrations:backfillServiceChargeTenants` (the CLI authenticates with
 * the deploy key, which authorizes internal functions). Idempotent:
 * rows that already have a tenantId are never touched; safe to re-run.
 */
export const backfillServiceChargeTenants = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("service_charges").collect();
    const resolvers = new Map<string, ReturnType<typeof createUnitResolver>>();
    const getResolver = (firmId: string) => {
      let r = resolvers.get(firmId);
      if (!r) {
        r = createUnitResolver(ctx, firmId);
        resolvers.set(firmId, r);
      }
      return r;
    };

    let alreadyLinked = 0;
    let linked = 0;
    let unresolved = 0;
    const unresolvedDetail: any[] = [];
    const linkedSample: any[] = [];

    for (const sc of rows) {
      if (sc.tenantId) {
        alreadyLinked++;
        continue;
      }
      const resolver = getResolver(sc.firmId);
      const ref = await resolver.resolveUnit(sc.unitId);
      if (!ref) {
        unresolved++;
        unresolvedDetail.push({ id: sc._id, unitId: sc.unitId, firmId: sc.firmId });
        continue;
      }
      const tenant = await resolver.tenantFor(ref);
      const canonical = canonicalTenantId(tenant);
      if (!canonical) {
        // Unit resolved but no tenant info on it — nothing safe to write.
        unresolved++;
        unresolvedDetail.push({ id: sc._id, unitId: sc.unitId, firmId: sc.firmId, reason: "no_tenant_on_unit" });
        continue;
      }
      if (!args.dryRun) {
        await ctx.db.patch(sc._id, { tenantId: canonical });
      }
      linked++;
      if (linkedSample.length < 50) {
        linkedSample.push({ id: sc._id, unitId: sc.unitId, tenantId: canonical, match: ref.match, tenantName: tenant.name });
      }
    }

    return {
      dryRun: args.dryRun === true,
      totalRows: rows.length,
      alreadyLinked,
      linked,
      unresolved,
      unresolvedDetail,
      linkedSample,
    };
  },
});

// ─── NOTIFICATION TIMESTAMP NORMALIZATION (2026-09-08) ─────────────────────
//
// The `notifications` table historically mixed timestamp representations:
// 34 writers emitted ISO strings, one (proactive.ts) wrote a NUMBER hidden
// behind an `as any` cast, and the schema declared all three time fields
// (timestamp / createdAt / updatedAt) as strings. The sibling table
// `app_notifications` has always used epoch-ms numbers, and the unified
// messaging model (src/messaging/model.ts) canonicalized on epoch ms — so
// numbers are now the app-wide convention.
//
// All 35 writers were fixed to emit Date.now() and the schema was flipped
// to nullableNumber. This migration converts the EXISTING rows:
//   • string values → parsed to epoch ms (numeric strings and ISO dates
//     both handled; unparseable values fall back to _creationTime);
//   • missing `timestamp` → filled from the document's _creationTime;
//   • idempotent — rows whose fields are already numbers are never touched.
//
// Run via dashboard or `npx convex run migrations:backfillNotificationTimestamps`
// (dryRun defaults to true; pass {dryRun:false} to write).
//
// V1-B (SEC-13): this backfill is now an INTERNAL mutation — public
// callers can no longer trigger a global notifications rewrite. The
// CLI (`npx convex run`, deploy-key authenticated) and the dashboard
// function runner remain the operational paths. Idempotency unchanged.

function toEpochMsOrNull(value: any, fallback: number | null): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    if (/^\d{10,}$/.test(value.trim())) return parseInt(value.trim(), 10);
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

export const backfillNotificationTimestamps = internalMutation({
  args: { dryRun: v.optional(v.boolean()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("notifications").collect();
    let converted = 0;
    let alreadyNumeric = 0;
    let filledFromCreationTime = 0;
    let skipped = 0;
    let patched = 0;
    const changes: any[] = [];

    for (const n of rows as any[]) {
      if (args.limit && patched >= args.limit) break;
      const creation = typeof n._creationTime === "number" ? n._creationTime : Date.now();
      const patch: any = {};
      const fields = (["timestamp", "createdAt", "updatedAt"] as const);
      let touched = false;

      for (const field of fields) {
        const value = n[field];
        if (typeof value === "number") continue; // already canonical
        if (value == null) {
          // Only `timestamp` is load-bearing for display/sort — fill it;
          // leave absent createdAt/updatedAt absent rather than inventing.
          if (field === "timestamp") {
            patch.timestamp = creation;
            filledFromCreationTime++;
            touched = true;
          }
          continue;
        }
        const ms = toEpochMsOrNull(value, field === "timestamp" ? creation : null);
        if (ms != null) {
          patch[field] = ms;
          touched = true;
          if (typeof value === "string") converted++;
        } else {
          skipped++;
        }
      }

      if (!touched) {
        alreadyNumeric++;
        continue;
      }
      if (args.dryRun !== false) {
        if (changes.length < 50) changes.push({ id: n._id, ...patch });
      } else {
        await ctx.db.patch(n._id, patch);
        patched++;
        if (changes.length < 50) changes.push({ id: n._id, ...patch });
      }
    }

    return {
      dryRun: args.dryRun !== false,
      totalRows: rows.length,
      rowsConverted: converted,
      rowsFilledFromCreationTime: filledFromCreationTime,
      rowsAlreadyNumeric: alreadyNumeric,
      rowsPatched: patched,
      valuesUnparseable: skipped,
      sampleChanges: changes,
    };
  },
});

// ─── V3 (V-MATTER-13/14): MATTER-LINK BACKFILLS (2026-11-11) ────────────────
//
// Documents and invoices historically persisted the matter relationship as
// a `matter: {id, title}` SNAPSHOT only (the main upload form / invoice
// forms) — the declarative `matterId` column stayed empty, so every
// by_matter query missed those rows. New writers set BOTH. These backfills
// close the gap for legacy rows, STRICTLY ADDITIVELY:
//   • rows that already carry a matterId are never touched;
//   • rows whose snapshot cannot be resolved to a live matter are left
//     untouched and reported (never guessed);
//   • the resolved value is the matter's CUSTOM id (the app-forms
//     convention — matching what the forms now write);
//   • the `matter` snapshot itself is NEVER rewritten or removed;
//   • idempotent — safe to re-run any number of times.
//
// Run via dashboard or `npx convex run migrations:backfillDocumentMatterIds`
// (dryRun defaults to TRUE — report only; pass {dryRun:false} to write).
// V1-B (SEC-13) applies: internal-only, like every cross-firm sweep.

async function buildMatterIndexes(ctx: any) {
  const matters = await ctx.db.query("matters").collect();
  const byCustom = new Map<string, any>();
  const byConvex = new Map<string, any>();
  for (const m of matters as any[]) {
    if (m.id) byCustom.set(String(m.id), m);
    byConvex.set(String(m._id), m);
  }
  return { byCustom, byConvex };
}

function snapshotMatterId(row: any): string | null {
  const snap = row?.matter;
  if (snap && typeof snap === "object" && snap.id != null) return String(snap.id);
  if (typeof snap === "string" && snap.trim() !== "") return snap.trim();
  return null;
}

export const backfillDocumentMatterIds = internalMutation({
  args: { dryRun: v.optional(v.boolean()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = (await ctx.db.query("documents").collect()) as any[];
    const { byCustom, byConvex } = await buildMatterIndexes(ctx);

    let alreadyLinked = 0;
    let linked = 0;
    let unresolved = 0;
    let noSnapshot = 0;
    let patched = 0;
    const unresolvedDetail: any[] = [];
    const sample: any[] = [];

    for (const d of rows) {
      if (args.limit && patched >= args.limit) break;
      if (d.matterId && String(d.matterId).trim() !== "") {
        alreadyLinked++;
        continue;
      }
      const snapId = snapshotMatterId(d);
      if (!snapId) {
        noSnapshot++; // an unfiled document — nothing to resolve
        continue;
      }
      const matter = byCustom.get(snapId) || byConvex.get(snapId);
      if (!matter) {
        unresolved++;
        if (unresolvedDetail.length < 50) {
          unresolvedDetail.push({ id: d._id, title: d.title, matterRef: snapId });
        }
        continue;
      }
      const value = String(matter.id || matter._id);
      if (args.dryRun !== false) {
        if (sample.length < 50) sample.push({ id: d._id, title: d.title, matterId: value });
      } else {
        await ctx.db.patch(d._id, { matterId: value });
        patched++;
        if (sample.length < 50) sample.push({ id: d._id, title: d.title, matterId: value });
      }
      linked++;
    }

    return {
      dryRun: args.dryRun !== false,
      totalRows: rows.length,
      alreadyLinked,
      linked,
      unresolved,
      noSnapshot,
      rowsPatched: patched,
      unresolvedDetail,
      sample,
    };
  },
});

export const backfillInvoiceMatterIds = internalMutation({
  args: { dryRun: v.optional(v.boolean()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = (await ctx.db.query("invoices").collect()) as any[];
    const { byCustom, byConvex } = await buildMatterIndexes(ctx);

    let alreadyLinked = 0;
    let linked = 0;
    let unresolved = 0;
    let noSnapshot = 0;
    let patched = 0;
    const unresolvedDetail: any[] = [];
    const sample: any[] = [];

    for (const inv of rows) {
      if (args.limit && patched >= args.limit) break;
      if (inv.matterId && String(inv.matterId).trim() !== "") {
        alreadyLinked++;
        continue;
      }
      const snapId = snapshotMatterId(inv);
      // The generator's "general management" placeholder is not a matter
      // reference — leave those rows untouched.
      if (!snapId || snapId === "general") {
        noSnapshot++;
        continue;
      }
      const matter = byCustom.get(snapId) || byConvex.get(snapId);
      if (!matter) {
        unresolved++;
        if (unresolvedDetail.length < 50) {
          unresolvedDetail.push({ id: inv._id, invoiceNumber: inv.invoiceNumber, matterRef: snapId });
        }
        continue;
      }
      const value = String(matter.id || matter._id);
      if (args.dryRun !== false) {
        if (sample.length < 50) sample.push({ id: inv._id, invoiceNumber: inv.invoiceNumber, matterId: value });
      } else {
        await ctx.db.patch(inv._id, { matterId: value });
        patched++;
        if (sample.length < 50) sample.push({ id: inv._id, invoiceNumber: inv.invoiceNumber, matterId: value });
      }
      linked++;
    }

    return {
      dryRun: args.dryRun !== false,
      totalRows: rows.length,
      alreadyLinked,
      linked,
      unresolved,
      noSnapshot,
      rowsPatched: patched,
      unresolvedDetail,
      sample,
    };
  },
});

// ─── VMS ENTITLEMENT FLAGS BACKFILL (2026-11-27) ──────────────────────────
//
// The VMS restructure moved the access gate to capability flags on the firm
// record (firms.vmsEnabled / firms.vmsRequestStatus — see convex/schema.ts
// and assertVmsEntitlement in convex/visitorManagement.ts). Firms that ALREADY
// hold an active/trial VMS add-on subscription (paying customers) plus the
// platform founder's own firm must be grandfathered to vmsEnabled = true so
// the strict gate never locks out a paying workspace at cutover.
//
// STRICTLY ADDITIVE + IDEMPOTENT:
//   • firms already carrying vmsEnabled === true are never touched;
//   • firms with product 'legal'/'vega' are never touched (VMS not applicable);
//   • safe to re-run any number of times (subsequent runs report 0).
// Internal execution paths: the Convex dashboard function runner (admin) or
// `npx convex run migrations:backfillVmsEntitlementFlags "{\"dryRun\":true}"`
// (the CLI authenticates with the deploy key). Wired into CI dispatch via
// .github/workflows/convex-backfill-vms-entitlement.yml.
export const backfillVmsEntitlementFlags = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("firms").take(2000);

    let alreadyEnabled = 0;
    let skippedLegalOnly = 0;
    let grandfathered = 0;
    const sample: any[] = [];

    for (const firm of rows as any[]) {
      if (firm.vmsEnabled === true) {
        alreadyEnabled++;
        continue;
      }
      const product = String(firm.product || "").toLowerCase();
      if (product === "legal" || product === "vega") {
        skippedLegalOnly++;
        continue; // Vega never holds VMS
      }
      // Grandfather basis: an active/trial VMS add-on subscription (a
      // paying or trialing workspace) OR the platform founder's own firm.
      const vmsAddon = (firm.subscriptionAddons as any)?.vms;
      const hasAddon = vmsAddon && (vmsAddon.status === "active" || vmsAddon.status === "trial");
      const founderEmail = String(firm.email || "").toLowerCase();
      // 2026-12-23: the @practicepro.ng endsWith clause was REMOVED — that
      // domain is REJECTED (non-existent, NXDOMAIN) and must not trigger
      // operational configuration (and could be registered by a third party).
      const isFounderFirm = founderEmail === "practiceprosystems@gmail.com"
        || firm.id === "practicepro"
        || String(firm.name || "").toLowerCase().includes("practicepro");
      if (!hasAddon && !isFounderFirm) continue;

      if (args.dryRun !== false) {
        sample.push({ firmId: firm.id || String(firm._id), name: firm.name, basis: hasAddon ? "addon" : "founder_firm" });
        grandfathered++;
      } else {
        await ctx.db.patch(firm._id, {
          vmsEnabled: true,
          vmsRequestStatus: "approved",
          vmsRequest: {
            ...(firm.vmsRequest || {}),
            estateName: (firm.vmsRequest as any)?.estateName || firm.name || "Grandfathered workspace",
            unitCount: (firm.vmsRequest as any)?.unitCount || "n/a (grandfathered)",
            useCase: "Pre-existing VMS add-on subscription at entitlement cutover (2026-11-27).",
            requestedBy: "migration",
            requestedAt: (firm.vmsRequest as any)?.requestedAt || Date.now(),
            decidedBy: "backfillVmsEntitlementFlags",
            decidedAt: Date.now(),
          },
          updatedAt: new Date().toISOString(),
        });
        grandfathered++;
        if (sample.length < 50) {
          sample.push({ firmId: firm.id || String(firm._id), name: firm.name, basis: hasAddon ? "addon" : "founder_firm" });
        }
      }
    }

    return {
      dryRun: args.dryRun !== false,
      totalFirms: rows.length,
      alreadyEnabled,
      skippedLegalOnly,
      grandfathered,
      sample,
    };
  },
});

// ─── ROUND 48 (owner spec 2026-12-03, CHECK DATES §1): event creator backfill ──
//
// `events.created_by` was never stamped by the generic createItem path —
// every client-created event (Vox quick-capture dictations, EventForm,
// Court Mode NEXT DATE) reached the table with no creator. My-diary
// ownership matching keys on that field, so the viewer's OWN dictated
// entries (e.g. the Dec 1 arraignment / Dec 4 adjourned hearing) appeared
// in Firm Diary but vanished from My Diary — nothing connected them to
// their author.
//
// The truth source for the author of a dictated event is the voiceCaptures
// row that saved it: TriageCard's save path calls linkCapture({ eventId })
// at the moment the event is created, and every capture row is
// ownership-stamped (`userId` = the recording lawyer) and firm-scoped.
// This backfill stamps `created_by` on every events row where it is
// empty, resolving the author from the linked capture (by the event's
// client UUID `id` or its Convex `_id` string — linkCapture callers pass
// both shapes).
//
// STRICTLY ADDITIVE + idempotent:
//   • rows that already have a created_by are never touched;
//   • rows with no linked capture are left untouched and reported;
//   • safe to re-run any number of times.
// Internal execution only (never public-internet callable): the Convex
// dashboard function runner, or `npx convex run
// migrations:backfillEventCreators -- '{"dryRun":false}'`.
export const backfillEventCreators = internalMutation({
  args: { dryRun: v.optional(v.boolean()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // capture eventId → the recording lawyer (first capture wins; a
    // tombstoned capture's link is still a valid authorship record —
    // deleting the AUDIO never un-authors the diary entry it produced).
    const captures = (await ctx.db.query("voiceCaptures").collect()) as any[];
    const authorByEventId = new Map<string, string>();
    for (const capture of captures) {
      const linkedEventId = capture.eventId ? String(capture.eventId) : "";
      if (linkedEventId && capture.userId && !authorByEventId.has(linkedEventId)) {
        authorByEventId.set(linkedEventId, String(capture.userId));
      }
    }

    const events = (await ctx.db.query("events").collect()) as any[];
    let alreadyStamped = 0;
    let stamped = 0;
    let noCaptureLink = 0;
    let patched = 0;
    const sample: any[] = [];

    for (const event of events) {
      if (args.limit && patched >= args.limit) break;
      if (event.created_by && String(event.created_by).trim() !== "") {
        alreadyStamped++;
        continue;
      }
      // The linkCapture callers pass the client UUID (`id`) or the Convex
      // `_id` string — resolve both shapes.
      const author =
        authorByEventId.get(String(event.id || "")) ||
        authorByEventId.get(String(event._id || ""));
      if (!author) {
        noCaptureLink++; // a typed/imported row with no dictation link — nothing to resolve
        continue;
      }
      if (args.dryRun !== false) {
        if (sample.length < 50) sample.push({ eventId: String(event._id), title: event.title, author });
      } else {
        await ctx.db.patch(event._id, { created_by: author });
        patched++;
        if (sample.length < 50) sample.push({ eventId: String(event._id), title: event.title, author });
      }
      stamped++;
    }

    return {
      dryRun: args.dryRun !== false,
      totalEvents: events.length,
      captureLinks: authorByEventId.size,
      alreadyStamped,
      stamped,
      noCaptureLink,
      rowsPatched: patched,
      sample,
    };
  },
});

// ─── LEGACY CONVEX IMPORT — ops functions for the approved migration ─────────
//
// The server-side half of scripts/migrate-legacy-convex.ts's import executor.
// The script plans, gates and drives the two-pass import; these internal
// functions are the ONLY way it touches the target database — one record per
// call, each call writing the record AND its `legacy_migration_refs` ledger
// row in the SAME transaction, so the ledger can never drift from reality.
//
// SECURITY (matches the repo's established ops-mutation contract, SEC-13):
//   • internalMutation/internalQuery — NEVER callable from the public internet
//     or a client session. Reachable only via the Convex dashboard function
//     runner (admin) or `npx convex run migrations:<fn>` with the deploy key.
//   • No credentials ever pass through these functions; the script holds the
//     deploy key in env and the ledger holds no secrets.
//   • System fields are stripped defensively: an inserted doc can never carry
//     a client-chosen `_id`/`_creationTime` (Convex would reject it anyway —
//     this guard makes the rejection explicit and loud).
//
// IDEMPOTENCY: `legacyInsertRecord` is the single transaction that inserts a
// record and books it in the ledger. The script's rerun path looks the ledger
// up FIRST (legacyLedgerLookup) and never calls insert for a source id whose
// row already exists — a repeated approved batch migrates zero duplicates.

const MIGRATION_TABLE_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const SYSTEM_TABLE_PREFIXES = ["_"];
const MIGRATION_SYSTEM_FIELDS = ["_id", "_creationTime"];

function assertMigratableTable(table: string): string {
  if (!table || !MIGRATION_TABLE_NAME_PATTERN.test(table)) {
    throw new Error(`migrations: illegal table name "${table}"`);
  }
  if (SYSTEM_TABLE_PREFIXES.some((p) => table.startsWith(p))) {
    throw new Error(`migrations: system table "${table}" is never a migration target`);
  }
  return table;
}

function assertCleanDoc(table: string, doc: Record<string, unknown>): Record<string, unknown> {
  const carry = Object.keys(doc).filter((k) => MIGRATION_SYSTEM_FIELDS.includes(k));
  if (carry.length) {
    throw new Error(
      `migrations: insert into "${table}" carries system fields (${carry.join(", ")}) — the executor strips them; refusing`,
    );
  }
  return doc;
}

/** Pre-flight probe: the module is deployed and the ledger table is queryable. */
export const legacyImportProbe = internalQuery({
  args: {},
  handler: async (ctx) => {
    const sample = await ctx.db.query("legacy_migration_refs").take(1);
    return { ok: true, ledgerTable: true, ledgerRowsSampled: sample.length };
  },
});

/** Honest count of any table (paginated; no collect() memory blowups). */
export const legacyTableCount = internalQuery({
  args: { table: v.string() },
  handler: async (ctx, args) => {
    const table = assertMigratableTable(args.table);
    let count = 0;
    let cursor: string | null = null;
    for (;;) {
      const page = await ctx.db.query(table as any).paginate({ numItems: 5000, cursor });
      count += page.page.length;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    return { table, count };
  },
});

/** Ledger lookup for idempotency: which of these source ids already migrated? */
export const legacyLedgerLookup = internalQuery({
  args: {
    sourceDeployment: v.string(),
    migrationId: v.string(),
    pairs: v.array(v.object({ sourceTable: v.string(), sourceId: v.string() })),
  },
  handler: async (ctx, args) => {
    const found: {
      sourceTable: string;
      sourceId: string;
      status: string;
      targetTable: string;
      targetId?: string;
      recordChecksum: string;
    }[] = [];
    for (const pair of args.pairs) {
      const row = await ctx.db
        .query("legacy_migration_refs")
        .withIndex("by_source", (q) =>
          q.eq("sourceDeployment", args.sourceDeployment).eq("sourceTable", pair.sourceTable).eq("sourceId", pair.sourceId),
        )
        .first();
      if (row) {
        found.push({
          sourceTable: row.sourceTable,
          sourceId: row.sourceId,
          status: row.status,
          targetTable: row.targetTable,
          targetId: row.targetId,
          recordChecksum: row.recordChecksum,
        });
      }
    }
    return { found };
  },
});

/** Read ledger rows for a migration batch (verification + recovery). */
export const legacyLedgerByMigration = internalQuery({
  args: { migrationId: v.string(), status: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const q = ctx.db
      .query("legacy_migration_refs")
      .withIndex("by_migration", (iq) => iq.eq("migrationId", args.migrationId));
    const rows = (await q.collect()) as any[];
    const filtered = args.status ? rows.filter((r) => r.status === args.status) : rows;
    return { rows: filtered.map((r) => ({ ...r, _id: String(r._id) })) };
  },
});

/**
 * THE INSERT STEP (pass 1): create the target record and book its ledger row
 * in ONE transaction. The ledger row is what makes reruns idempotent and the
 * batch reversible — it is written here, not by the script, so there is no
 * window where a record exists without a ledger row (or vice versa).
 */
export const legacyInsertRecord = internalMutation({
  args: {
    migrationId: v.string(),
    cohort: v.string(),
    sourceDeployment: v.string(),
    sourceTable: v.string(),
    sourceId: v.string(),
    sourceCreationTime: v.optional(v.number()),
    sourceFirmId: v.optional(v.string()),
    recordChecksum: v.string(),
    transformVersion: v.number(),
    targetTable: v.string(),
    doc: v.any(),
  },
  handler: async (ctx, args) => {
    // Idempotency backstop: if the ledger already has this source id, refuse
    // to double-insert (the script checks first; this is the in-transaction
    // fence against a race or a buggy caller).
    const existing = await ctx.db
      .query("legacy_migration_refs")
      .withIndex("by_source", (q) =>
        q.eq("sourceDeployment", args.sourceDeployment).eq("sourceTable", args.sourceTable).eq("sourceId", args.sourceId),
      )
      .first();
    if (existing) {
      return { targetId: existing.targetId, alreadyMigrated: true, status: existing.status };
    }
    const table = assertMigratableTable(args.targetTable);
    const doc = assertCleanDoc(table, args.doc);
    const now = Date.now();
    const targetId = await ctx.db.insert(table as any, doc as any);
    await ctx.db.insert("legacy_migration_refs", {
      migrationId: args.migrationId,
      sourceDeployment: args.sourceDeployment,
      sourceTable: args.sourceTable,
      sourceId: args.sourceId,
      recordChecksum: args.recordChecksum,
      targetTable: table,
      targetId,
      cohort: args.cohort,
      status: "imported",
      transformVersion: args.transformVersion,
      sourceCreationTime: args.sourceCreationTime,
      sourceFirmId: args.sourceFirmId,
      outcome: undefined,
      createdAt: now,
      updatedAt: now,
    } as any);
    return { targetId, alreadyMigrated: false, status: "imported" };
  },
});

/** THE REMAP STEP (pass 2): rewrite references to the new IDs + validate. */
export const legacyResolveRefs = internalMutation({
  args: {
    migrationId: v.string(),
    sourceDeployment: v.string(),
    sourceTable: v.string(),
    sourceId: v.string(),
    patch: v.any(),
    outcome: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("legacy_migration_refs")
      .withIndex("by_source", (q) =>
        q.eq("sourceDeployment", args.sourceDeployment).eq("sourceTable", args.sourceTable).eq("sourceId", args.sourceId),
      )
      .first();
    if (!row) throw new Error(`migrations: no ledger row for ${args.sourceTable}/${args.sourceId} — remap refused`);
    const table = assertMigratableTable(row.targetTable);
    const patch = args.patch ?? {};
    if (Object.keys(patch).length) {
      await ctx.db.patch(row.targetId as any, patch as any);
    }
    await ctx.db.patch(row._id, {
      status: "refs_resolved",
      outcome: args.outcome,
      updatedAt: Date.now(),
    } as any);
    return { targetId: row.targetId, status: "refs_resolved" };
  },
});

/**
 * Rejection / compensation: mark a source id rejected (nothing was or will be
 * created), and — when the record was already inserted before the failure —
 * delete it in the same transaction. The ledger row is the audit.
 */
export const legacyReject = internalMutation({
  args: {
    migrationId: v.string(),
    sourceDeployment: v.string(),
    sourceTable: v.string(),
    sourceId: v.string(),
    targetTable: v.optional(v.string()),
    reason: v.string(),
    deleteTarget: v.boolean(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("legacy_migration_refs")
      .withIndex("by_source", (q) =>
        q.eq("sourceDeployment", args.sourceDeployment).eq("sourceTable", args.sourceTable).eq("sourceId", args.sourceId),
      )
      .first();
    const now = Date.now();
    if (!row) {
      await ctx.db.insert("legacy_migration_refs", {
        migrationId: args.migrationId,
        sourceDeployment: args.sourceDeployment,
        sourceTable: args.sourceTable,
        sourceId: args.sourceId,
        recordChecksum: "(rejected-before-insert)",
        targetTable: args.targetTable ?? "(none)",
        cohort: args.migrationId,
        status: "rejected",
        transformVersion: 0,
        outcome: args.reason,
        createdAt: now,
        updatedAt: now,
      } as any);
      return { deleted: false, created: true };
    }
    let deleted = false;
    if (args.deleteTarget && row.targetId) {
      const table = assertMigratableTable(row.targetTable);
      await ctx.db.delete(row.targetId as any);
      deleted = true;
    }
    await ctx.db.patch(row._id, {
      status: args.deleteTarget && row.targetId ? "rolled_back" : "rejected",
      outcome: args.reason,
      targetId: args.deleteTarget && row.targetId ? undefined : row.targetId,
      updatedAt: now,
    } as any);
    return { deleted, created: false };
  },
});

/** Rollback one batch entry (reverse order): delete the record, mark the ledger. */
export const legacyRollbackEntry = internalMutation({
  args: { sourceDeployment: v.string(), sourceTable: v.string(), sourceId: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("legacy_migration_refs")
      .withIndex("by_source", (q) =>
        q.eq("sourceDeployment", args.sourceDeployment).eq("sourceTable", args.sourceTable).eq("sourceId", args.sourceId),
      )
      .first();
    if (!row) return { deleted: false, found: false };
    let deleted = false;
    if (row.targetId) {
      const table = assertMigratableTable(row.targetTable);
      await ctx.db.delete(row.targetId as any);
      deleted = true;
    }
    await ctx.db.patch(row._id, {
      status: "rolled_back",
      outcome: args.reason,
      targetId: undefined,
      updatedAt: Date.now(),
    } as any);
    return { deleted, found: true };
  },
});

/** Match-key collision probe for the import executor (exact match). */
export const legacyFindByMatchKey = internalQuery({
  args: { table: v.string(), field: v.string(), value: v.string() },
  handler: async (ctx, args) => {
    const table = assertMigratableTable(args.table);
    const rows = (await ctx.db
      .query(table as any)
      .filter((q: any) => q.eq(q.field(args.field), args.value))
      .take(2)) as any[];
    return { found: rows.length > 0, id: rows.length ? String(rows[0]._id) : undefined };
  },
});
