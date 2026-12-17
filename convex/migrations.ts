
import { internalMutation } from "./_generated/server";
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
      const isFounderFirm = founderEmail.endsWith("@practicepro.ng")
        || founderEmail === "practiceprosystems@gmail.com"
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
