/**
 * proceduralBundles — PERSISTENT PROCEDURAL BUNDLE WORKFLOW (PracticePro
 * VEGA, owner brief 2026-12-24 Part A).
 *
 * The missing persistence + workflow layer AROUND the existing deterministic
 * planner (src/legal/proceduralBundle.ts — untouched except the additive
 * PLANNER_VERSION tag) and its bundle QC (src/agent-system/bundleReview.ts):
 *
 *   - A bundle is a first-class, resumable Convex record scoped to a firm
 *     AND its matter. EVERY read/write re-resolves the caller from the
 *     bearer session (requireFirmUser — no legacy email path), re-checks
 *     matter ownership + private-matter visibility, and re-checks the
 *     bundle row's firmId — a caller can never retrieve, modify or approve
 *     another firm's bundle by supplying its id (the id alone proves
 *     nothing).
 *   - Every document has its own persistent lifecycle (the canonical states
 *     + the transition table live in src/legal/bundleWorkflow.ts, unit-
 *     tested; this module is the thin, trusted wiring).
 *   - Lawyer decisions (approve / exclude / request revision / reopen /
 *     reinstate) are PERSISTED backend operations with actor identity,
 *     timestamp, revision history and an audit_logs trail — never UI state.
 *   - Bundle completion is a persistent snapshot computed from the planner's
 *     own bundleCompleteness() semantics; a bundle is never complete while
 *     a required document is outstanding (excluded-required stays
 *     outstanding — neverDropRequired).
 *   - Bundle QC (reviewProceduralBundle) is stored with a version; lawyer
 *     decisions that change documents bump the version and mark the stored
 *     result stale until the next refresh re-runs it — stale approvals or
 *     validations are never presented as current.
 *   - Production order vs filing/service order are persisted as separate
 *     positions and never conflated.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import {
  planProceduralBundle,
  validateBundlePlan,
  PLANNER_VERSION,
  type ProceduralBundlePlan,
} from "../src/legal/proceduralBundle.ts";
import {
  decideTransition,
  computeCompletion,
  deriveBundleStatus,
  toPlannerProgress,
  nextGeneratable,
  qcIsStale,
  initialDocumentState,
  type BundleDocumentAction,
  type BundleDocumentState,
} from "../src/legal/bundleWorkflow.ts";
import { reviewProceduralBundle, extractDocumentFacts } from "../src/agent-system/bundleReview.ts";
import { detectCourtId } from "../src/agent-system/bundleProduction.ts";
import { requireFirmUser } from "./authHelpers";
import { loadVisibility } from "./matterVisibility";

// ─── Shared helpers ──────────────────────────────────────────────────────────

const BUNDLE_LIMIT = 100;

/** The actor identity every decision is attributed to. */
interface ActingUser {
  name: string;
  id: string;
  role?: string;
}

/** The caller-shape matterVisibility.loadVisibility expects (alias set). */
function visibilityCaller(auth: { userId: string; user: any }) {
  return { _id: auth.userId as any, id: (auth.user as any)?.id ?? null, email: auth.user?.email ?? null };
}

function actorOf(auth: { userId: string; user: any }): ActingUser {
  return {
    name: String(auth.user?.name || auth.user?.email || "firm user"),
    id: String(auth.userId),
    role: auth.user?.role ? String(auth.user.role) : undefined,
  };
}

/** Best-effort audit trail (the repo's audit_logs table — never blocks the operation). */
async function auditBundle(ctx: any, firmId: string, actor: ActingUser, action: string, resourceId: string, metadata: Record<string, unknown>) {
  try {
    await ctx.db.insert("audit_logs", {
      firmId,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role || undefined,
      action,
      resource: "procedural_bundle",
      resourceId,
      metadata,
      timestamp: Date.now(),
    });
  } catch {
    // audit is best-effort by house convention (see wooshGatehouse.ts)
  }
}

/**
 * Resolve a matter by either id convention (frontend legacy `id` mirror or
 * the Convex _id) WITHIN the caller's firm. Returns null when no row
 * resolves — the caller learns nothing about other firms' rows.
 */
async function resolveMatterInFirm(ctx: any, firmId: string, matterId: string) {
  const raw = String(matterId || "").trim();
  if (!raw) return null;
  let matter: any = null;
  try {
    matter = await ctx.db.get(raw);
  } catch {
    matter = null;
  }
  if (!matter || (matter as any).firmId !== firmId) {
    // Legacy `id` mirror lookup (matters carry a custom UUID copy).
    matter = await ctx.db
      .query("matters")
      .withIndex("by_custom_id", (q: any) => q.eq("id", raw))
      .first();
    if (!matter || (matter as any).firmId !== firmId) return null;
  }
  return matter;
}

/** Fail-closed bundle ownership check: the row must exist AND belong to the caller's firm. */
async function requireBundleInFirm(ctx: any, firmId: string, bundleId: string) {
  let bundle: any = null;
  try {
    bundle = await ctx.db.get(bundleId);
  } catch {
    bundle = null;
  }
  if (!bundle) throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
  if (String(bundle.firmId) !== String(firmId)) {
    // Cross-firm access attempt — record and refuse without leaking existence.
    throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
  }
  return bundle;
}

async function requireDocumentOfBundle(ctx: any, bundle: any, docKey: string) {
  const doc = await ctx.db
    .query("procedural_bundle_documents")
    .withIndex("by_bundle_key", (q: any) => q.eq("bundleId", bundle._id).eq("docKey", String(docKey)))
    .first();
  if (!doc) throw new Error(`No document "${docKey}" in this bundle.`);
  if (String((doc as any).firmId) !== String(bundle.firmId)) {
    throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
  }
  return doc as any;
}

/**
 * Resolve a linked generated document FAIL-CLOSED within the caller's firm.
 * Accepts either the Convex `_id` or the legacy client UUID (`documents.id`)
 * — the DraftPro save path historically carried the client UUID. A document
 * from another firm, or an id that resolves to nothing, returns null: the
 * bundle never reads or links content it does not own.
 */
async function resolveLinkedDocument(ctx: any, firmId: string, documentId: string | null | undefined) {
  const raw = String(documentId || "").trim();
  if (!raw) return null;
  let doc: any = null;
  try {
    doc = await ctx.db.get(raw);
  } catch {
    doc = null;
  }
  if (!doc) {
    // Legacy/client-UUID convention: resolve through the firm-scoped index.
    try {
      doc = await ctx.db
        .query("documents")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .filter((q: any) => q.eq(q.field("id"), raw))
        .first();
    } catch {
      doc = null;
    }
  }
  if (!doc) return null;
  if (String((doc as any).firmId ?? "") !== String(firmId)) return null;
  return doc;
}

/** All document rows of a bundle, mapped to the pure workflow state shape. */
async function loadBundleDocuments(ctx: any, bundle: any): Promise<BundleDocumentState[]> {
  const rows = await ctx.db
    .query("procedural_bundle_documents")
    .withIndex("by_bundle", (q: any) => q.eq("bundleId", bundle._id))
    .collect();
  return rows.map((r: any) => ({
    docKey: r.docKey,
    documentType: r.documentType ?? null,
    status: r.status,
    generationStatus: r.generationStatus,
    version: r.version ?? 0,
    requirement: r.requirement,
    dependsOn: Array.isArray(r.dependsOn) ? r.dependsOn : [],
    documentId: r.documentId ?? null,
    draftKey: r.draftKey ?? null,
    approvedBy: r.approvedBy ?? null,
    approvedById: r.approvedById ?? null,
    approvedAt: r.approvedAt ?? null,
    excludedBy: r.excludedBy ?? null,
    excludedById: r.excludedById ?? null,
    excludedAt: r.excludedAt ?? null,
    exclusionReason: r.exclusionReason ?? null,
    overrideJustification: r.overrideJustification ?? null,
    revisionNote: r.revisionNote ?? null,
    revisionHistory: Array.isArray(r.revisionHistory) ? r.revisionHistory : [],
    qcVersionAtReview: r.qcVersionAtReview ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

/** Recompute + persist the completion snapshot and the DERIVED bundle status. */
async function recalcBundle(ctx: any, bundle: any, docs: BundleDocumentState[], now: number) {
  const plan = bundle.plan as ProceduralBundlePlan | undefined;
  const snapshot = computeCompletion(
    plan
      ? { requiredKeys: plan.requiredKeys, conditionalKeys: plan.conditionalKeys, optionalKeys: plan.optionalKeys }
      : { requiredKeys: [], conditionalKeys: [], optionalKeys: [] },
    docs,
    now,
  );
  const status = deriveBundleStatus(snapshot);
  await ctx.db.patch(bundle._id, {
    completion: snapshot,
    status,
    completedAt: status === "completed" ? (bundle.completedAt ?? now) : null,
    updatedAt: now,
  });
  return { snapshot, status };
}

// ─── 1. Create (the planner stays the brain; this is the persistence shell) ──

export const createBundle = mutation({
  args: {
    userEmail: v.optional(v.string()), // ignored — bearer session is the only proof
    sessionToken: v.string(),
    matterId: v.string(),
    legalObjective: v.string(),
    courtId: v.optional(v.string()),
    judicialDivision: v.optional(v.string()),
    title: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const actor = actorOf(auth);
    const now = Date.now();

    const matter = await resolveMatterInFirm(ctx, auth.firmId, args.matterId);
    if (!matter) throw new Error("Matter not found in your firm — the bundle was not created.");
    if (String(matter.status) === "Archived") {
      throw new Error("This matter is archived — bundles are created on active matters.");
    }

    // Private-matter visibility (ROUND 1 A1 rule): a private matter is
    // visible only to its assigned users.
    const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
    if (!scope.canSee(matter as any)) {
      throw new Error("You do not have access to this matter.");
    }

    const objective = String(args.legalObjective || "").trim();
    if (objective.length < 8) {
      throw new Error("State the legal objective — the planner plans a proceeding, not a fragment.");
    }

    // Court resolution: explicit arg wins; else the matter's own court
    // field, else detection from the objective. The planner never guesses a
    // court — with none resolvable the creation is REFUSED.
    const courtId =
      String(args.courtId || "").trim() ||
      detectCourtId(`${matter.court || ""} ${objective}`) ||
      "";
    if (!courtId) {
      throw new Error(
        "No court could be resolved for this bundle. State the court (e.g. 'Lagos High Court') on the matter or in the objective — the planner never borrows one court's rules for another.",
      );
    }

    const plan = planProceduralBundle({
      legalObjective: objective,
      courtId,
      judicialDivision: args.judicialDivision ?? (matter.judicialDivision ? String(matter.judicialDivision) : undefined),
      firmId: auth.firmId,
      matterId: String(matter._id),
      requestedBy: actor.name,
    });
    const structural = validateBundlePlan(plan);
    if (structural.length) {
      throw new Error(`The planner produced an invalid plan — refusing to persist it: ${structural.join("; ")}`);
    }

    const bundleId = await ctx.db.insert("procedural_bundles", {
      firmId: auth.firmId,
      matterId: String(matter._id),
      matterRef: matter.id ? String(matter.id) : undefined,
      title: String(args.title || plan.legalObjective).slice(0, 200),
      description: undefined,
      legalObjective: objective,
      proceedingType: plan.proceedingType,
      courtId: plan.courtId,
      courtLabel: plan.courtLabel,
      judicialDivision: plan.judicialDivision ?? undefined,
      ruleset: plan.ruleset,
      plan,
      plannerVersion: PLANNER_VERSION,
      status: "active",
      qcVersion: 0,
      qcStale: false,
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: now,
      updatedAt: now,
    });

    // Persisted document rows: production position = topological order,
    // filing position = the plan's filingSequence — two different concepts,
    // never conflated.
    const productionOrder = topological(plan);
    const filingPos = new Map(plan.filingSequence.map((k, i) => [k, i + 1]));
    for (const spec of plan.documents) {
      const initial = initialDocumentState({ spec, now });
      await ctx.db.insert("procedural_bundle_documents", {
        bundleId,
        firmId: auth.firmId,
        matterId: String(matter._id),
        docKey: spec.key,
        documentType: spec.documentType,
        title: spec.title,
        productionPosition: productionOrder.indexOf(spec.key) + 1,
        filingPosition: filingPos.get(spec.key) ?? undefined,
        requirement: spec.requirement,
        basis: spec.basis,
        condition: spec.condition ?? null,
        dependsOn: [...spec.dependsOn],
        status: initial.status,
        generationStatus: initial.generationStatus,
        version: initial.version,
        documentId: null,
        draftKey: null,
        approvedBy: null,
        approvedById: null,
        approvedAt: null,
        excludedBy: null,
        excludedById: null,
        excludedAt: null,
        exclusionReason: null,
        overrideJustification: null,
        revisionNote: null,
        revisionHistory: [],
        qcVersionAtReview: null,
        createdAt: now,
        updatedAt: now,
      });
    }

    const docs = await loadBundleDocuments(ctx, { _id: bundleId, plan, firmId: auth.firmId, completedAt: null });
    const { snapshot } = await recalcBundle(ctx, { _id: bundleId, plan, completedAt: null }, docs, now);
    await auditBundle(ctx, auth.firmId, actor, "procedural_bundle.created", String(bundleId), {
      matterId: String(matter._id),
      proceedingType: plan.proceedingType,
      courtId: plan.courtId,
      documents: plan.documents.length,
      required: plan.requiredKeys.length,
      conditional: plan.conditionalKeys.length,
      certification: plan.proceduralCertification,
    });
    return { bundleId: String(bundleId), completion: snapshot, plan };
  },
});

/** Stable topological order over the plan documents (planner-identical rule). */
function topological(plan: ProceduralBundlePlan): string[] {
  const specByKey = new Map(plan.documents.map((d) => [d.key, d]));
  const depth = (key: string, seen = new Set<string>()): number => {
    if (seen.has(key)) return 0;
    seen.add(key);
    const spec = specByKey.get(key);
    if (!spec || !spec.dependsOn.length) return 0;
    return 1 + Math.max(0, ...spec.dependsOn.map((k) => depth(k, seen)));
  };
  return plan.documents
    .map((d, i) => ({ key: d.key, d: depth(d.key), i }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.key);
}

// ─── 2. Reads (firm-scoped, visibility-scoped) ──────────────────────────────

const BUNDLE_PROJECTION = (b: any) => ({
  bundleId: String(b._id),
  matterId: b.matterId,
  matterRef: b.matterRef ?? null,
  title: b.title ?? null,
  legalObjective: b.legalObjective,
  proceedingType: b.proceedingType,
  courtId: b.courtId,
  courtLabel: b.courtLabel ?? null,
  judicialDivision: b.judicialDivision ?? null,
  ruleset: b.ruleset ?? null,
  plannerVersion: b.plannerVersion ?? null,
  status: b.status,
  completion: b.completion ?? null,
  qc: b.qc ?? null,
  qcVersion: b.qcVersion ?? 0,
  qcStale: b.qcStale ?? false,
  createdByName: b.createdByName ?? null,
  createdAt: b.createdAt,
  updatedAt: b.updatedAt,
  completedAt: b.completedAt ?? null,
});

const DOC_PROJECTION = (d: any) => ({
  docKey: d.docKey,
  documentType: d.documentType ?? null,
  title: d.title ?? null,
  productionPosition: d.productionPosition ?? null,
  filingPosition: d.filingPosition ?? null,
  requirement: d.requirement,
  condition: d.condition ?? null,
  dependsOn: Array.isArray(d.dependsOn) ? d.dependsOn : [],
  status: d.status,
  generationStatus: d.generationStatus,
  version: d.version ?? 0,
  documentId: d.documentId ?? null,
  draftKey: d.draftKey ?? null,
  approvedBy: d.approvedBy ?? null,
  approvedAt: d.approvedAt ?? null,
  excludedBy: d.excludedBy ?? null,
  excludedAt: d.excludedAt ?? null,
  exclusionReason: d.exclusionReason ?? null,
  overrideJustification: d.overrideJustification ?? null,
  revisionHistory: Array.isArray(d.revisionHistory) ? d.revisionHistory : [],
});

export const getBundle = query({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    bundleId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const bundle = await requireBundleInFirm(ctx, auth.firmId, args.bundleId);

    // The owning matter must STILL be visible to this caller (private
    // matters keep their rule after the bundle exists).
    const matter = await ctx.db.get(bundle.matterId);
    if (!matter || String((matter as any).firmId) !== auth.firmId) {
      throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
    }
    const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
    if (!scope.canSee(matter as any)) {
      throw new Error("You do not have access to this matter.");
    }

    const rows = await ctx.db
      .query("procedural_bundle_documents")
      .withIndex("by_bundle", (q: any) => q.eq("bundleId", bundle._id))
      .collect();
    const ordered = (rows as any[])
      .slice()
      .sort((a: any, b: any) => (a.productionPosition ?? 999) - (b.productionPosition ?? 999));
    const docs = await loadBundleDocuments(ctx, bundle);
    const plan = bundle.plan as ProceduralBundlePlan | undefined;
    return {
      bundle: BUNDLE_PROJECTION(bundle),
      documents: ordered.map(DOC_PROJECTION),
      nextGeneratable: plan ? nextGeneratable(docs, plan.documents) : [],
      qcStaleNow: qcIsStale({ qcVersion: bundle.qcVersion ?? 0, qcStale: bundle.qcStale ?? false }, docs),
    };
  },
});

export const listBundlesForMatter = query({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    matterId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const matter = await resolveMatterInFirm(ctx, auth.firmId, args.matterId);
    if (!matter) return { bundles: [] }; // nothing about other firms' rows is revealed
    const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
    if (!scope.canSee(matter as any)) throw new Error("You do not have access to this matter.");

    const rows = await ctx.db
      .query("procedural_bundles")
      .withIndex("by_matter", (q: any) => q.eq("firmId", auth.firmId).eq("matterId", String(matter._id)))
      .collect();
    const ordered = (rows as any[])
      .sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .slice(0, Math.min(Math.max(args.limit ?? 25, 1), BUNDLE_LIMIT));
    return { bundles: ordered.map(BUNDLE_PROJECTION) };
  },
});

export const listBundlesForFirm = query({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
    const index = args.status
      ? ctx.db.query("procedural_bundles").withIndex("by_status", (q: any) => q.eq("firmId", auth.firmId).eq("status", args.status!))
      : ctx.db.query("procedural_bundles").withIndex("by_firm", (q: any) => q.eq("firmId", auth.firmId));
    const rows = await index.collect();
    const visible = (rows as any[])
      .filter((b: any) => !scope.hiddenMatterIds.has(String(b.matterId)) && !(b.matterRef && scope.hiddenMatterIds.has(String(b.matterRef))))
      .sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .slice(0, Math.min(Math.max(args.limit ?? 50, 1), BUNDLE_LIMIT));
    return { bundles: visible.map(BUNDLE_PROJECTION) };
  },
});

// ─── 3. Generation pipeline hooks (system actions from the DraftPro path) ────

export const recordDocumentGeneration = mutation({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    bundleId: v.string(),
    docKey: v.string(),
    phase: v.union(v.literal("started"), v.literal("succeeded"), v.literal("failed")),
    documentId: v.optional(v.string()),
    draftKey: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const actor = actorOf(auth);
    const now = Date.now();
    const bundle = await requireBundleInFirm(ctx, auth.firmId, args.bundleId);
    // The system hooks are bundle WRITES too: the owning matter must still be
    // visible to the caller (private matters keep their rule after creation).
    const matter = await ctx.db.get(bundle.matterId);
    if (!matter || String((matter as any).firmId) !== auth.firmId) {
      throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
    }
    const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
    if (!scope.canSee(matter as any)) throw new Error("You do not have access to this matter.");
    const rows = await ctx.db
      .query("procedural_bundle_documents")
      .withIndex("by_bundle", (q: any) => q.eq("bundleId", bundle._id))
      .collect();
    const docs = rows.map(mapRowToState);
    const doc = docs.find((d) => d.docKey === args.docKey);
    const row = (rows as any[]).find((r: any) => r.docKey === args.docKey);
    if (!doc || !row) throw new Error(`No document "${args.docKey}" in this bundle.`);

    const action: BundleDocumentAction =
      args.phase === "started" ? "generation_started" : args.phase === "succeeded" ? "generation_succeeded" : "generation_failed";
    const decision = decideTransition(doc, action, { ...actor, kind: "system" }, now, { reason: args.note });
    if (!decision.allowed) throw new Error(decision.reason);

    const patch: Record<string, unknown> = {
      status: decision.nextStatus,
      generationStatus: decision.nextGenerationStatus ?? doc.generationStatus,
      updatedAt: now,
    };
    if (args.phase === "succeeded") {
      patch.version = (doc.version ?? 0) + 1;
      if (args.documentId) {
        // Fail closed: a document id from another firm is never linked.
        const linked = await resolveLinkedDocument(ctx, auth.firmId, args.documentId);
        if (!linked) throw new Error("The generated document could not be resolved within your firm — the bundle link was refused.");
        patch.documentId = String(linked._id);
      }
      if (args.draftKey) patch.draftKey = args.draftKey;
      if (decision.history) patch.revisionHistory = [...doc.revisionHistory, { at: now, by: actor.name, byId: actor.id, ...decision.history }];
    }
    await ctx.db.patch(row._id, patch);
    // Produced/regenerated content invalidates the stored QC result.
    if (decision.invalidatesQc) {
      await ctx.db.patch(bundle._id, { qcStale: true, updatedAt: now });
    }
    await recalcBundle(ctx, bundle, docs.map((d) => (d.docKey === doc.docKey ? { ...d, ...patchState(d, patch) } : d)), now);
    return { ok: true, status: decision.nextStatus };
  },
});

function mapRowToState(r: any): BundleDocumentState {
  return {
    docKey: r.docKey,
    documentType: r.documentType ?? null,
    status: r.status,
    generationStatus: r.generationStatus,
    version: r.version ?? 0,
    requirement: r.requirement,
    dependsOn: Array.isArray(r.dependsOn) ? r.dependsOn : [],
    documentId: r.documentId ?? null,
    draftKey: r.draftKey ?? null,
    approvedBy: r.approvedBy ?? null,
    approvedById: r.approvedById ?? null,
    approvedAt: r.approvedAt ?? null,
    excludedBy: r.excludedBy ?? null,
    excludedById: r.excludedById ?? null,
    excludedAt: r.excludedAt ?? null,
    exclusionReason: r.exclusionReason ?? null,
    overrideJustification: r.overrideJustification ?? null,
    revisionNote: r.revisionNote ?? null,
    revisionHistory: Array.isArray(r.revisionHistory) ? r.revisionHistory : [],
    qcVersionAtReview: r.qcVersionAtReview ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function patchState(d: BundleDocumentState, patch: Record<string, unknown>): BundleDocumentState {
  return { ...d, ...(patch as Partial<BundleDocumentState>) } as BundleDocumentState;
}

// ─── 4. Lawyer decisions ────────────────────────────────────────────────────

interface LawyerActionArgs {
  userEmail?: string;
  sessionToken: string;
  bundleId: string;
  docKey: string;
}

/** Shared lawyer-decision tail: transition → persist → recalc → audit → next-generatable. */
async function applyLawyerAction(
  ctx: any,
  args: LawyerActionArgs,
  action: BundleDocumentAction,
  input: { reason?: string | null; overrideJustification?: string | null },
  auditAction: string,
) {
  const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
  const actor = actorOf(auth);
  const now = Date.now();
  const bundle = await requireBundleInFirm(ctx, auth.firmId, args.bundleId);

  const matter = await ctx.db.get(bundle.matterId);
  if (!matter || String((matter as any).firmId) !== auth.firmId) {
    throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
  }
  const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
  if (!scope.canSee(matter as any)) throw new Error("You do not have access to this matter.");

  const rows = await ctx.db
    .query("procedural_bundle_documents")
    .withIndex("by_bundle", (q: any) => q.eq("bundleId", bundle._id))
    .collect();
  const docs: BundleDocumentState[] = rows.map(mapRowToState);
  const doc = docs.find((d) => d.docKey === args.docKey);
  const row = (rows as any[]).find((r: any) => r.docKey === args.docKey);
  if (!doc || !row) throw new Error(`No document "${args.docKey}" in this bundle.`);

  const decision = decideTransition(doc, action, { ...actor, kind: "lawyer" }, now, { ...input, all: docs });
  if (!decision.allowed) throw new Error(decision.reason);

  const patch: Record<string, unknown> = { status: decision.nextStatus, updatedAt: now };
  if (decision.approval) {
    patch.approvedBy = decision.approval.approvedBy;
    patch.approvedById = decision.approval.approvedById ?? null;
    patch.approvedAt = decision.approval.approvedAt;
  }
  if (decision.clearsApproval) {
    // Revision/exclusion void approval — the bookkeeping must not survive on
    // a document that is no longer approved.
    patch.approvedBy = null;
    patch.approvedById = null;
    patch.approvedAt = null;
  }
  if (decision.exclusion) {
    patch.excludedBy = decision.exclusion.excludedBy;
    patch.excludedById = decision.exclusion.excludedById ?? null;
    patch.excludedAt = decision.exclusion.excludedAt;
    patch.exclusionReason = decision.exclusion.reason;
    if (decision.exclusion.override) {
      // The override justification is the reason of record for a REQUIRED
      // exclusion — persist it verbatim, not the shorter free-text reason.
      patch.overrideJustification = String(input.overrideJustification || "").trim() || decision.exclusion.reason;
    }
  }
  if (action === "request_revision") patch.revisionNote = String(input.reason || "").trim();
  if (action === "reopen") {
    patch.approvedBy = null;
    patch.approvedById = null;
    patch.approvedAt = null;
  }
  if (decision.invalidatesQc) {
    await ctx.db.patch(bundle._id, { qcStale: true, updatedAt: now });
  }
  if (decision.history) {
    patch.revisionHistory = [...doc.revisionHistory, { at: now, by: actor.name, byId: actor.id, ...decision.history }];
  }
  await ctx.db.patch(row._id, patch);

  const updatedDocs = docs.map((d: BundleDocumentState) => (d.docKey === doc.docKey ? patchState(d, patch) : d));
  const { snapshot, status } = await recalcBundle(ctx, { ...bundle, qcStale: decision.invalidatesQc ? true : bundle.qcStale }, updatedDocs, now);
  const plan = bundle.plan as ProceduralBundlePlan | undefined;
  await auditBundle(ctx, auth.firmId, actor, auditAction, String(bundle._id), {
    matterId: bundle.matterId,
    docKey: doc.docKey,
    from: doc.status,
    to: decision.nextStatus,
    reason: String(input.reason || input.overrideJustification || "") || undefined,
    override: decision.exclusion?.override,
    bundleStatus: status,
  });
  return {
    ok: true,
    status: decision.nextStatus,
    bundleStatus: status,
    completion: snapshot,
    nextGeneratable: plan ? nextGeneratable(updatedDocs, plan.documents) : [],
  };
}

export const approveDocument = mutation({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    bundleId: v.string(),
    docKey: v.string(),
  },
  handler: (ctx, args) => applyLawyerAction(ctx, args as LawyerActionArgs, "approve", {}, "procedural_bundle.document_approved"),
});

export const excludeDocument = mutation({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    bundleId: v.string(),
    docKey: v.string(),
    reason: v.optional(v.string()),
    /** Required documents only: the substantive lawyer override justification. */
    overrideJustification: v.optional(v.string()),
  },
  handler: (ctx, args) =>
    applyLawyerAction(ctx, args as LawyerActionArgs, "exclude", { reason: args.reason, overrideJustification: args.overrideJustification }, "procedural_bundle.document_excluded"),
});

export const requestRevision = mutation({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    bundleId: v.string(),
    docKey: v.string(),
    note: v.string(),
  },
  handler: (ctx, args) => applyLawyerAction(ctx, args as LawyerActionArgs, "request_revision", { reason: args.note }, "procedural_bundle.revision_requested"),
});

export const reopenDocument = mutation({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    bundleId: v.string(),
    docKey: v.string(),
    reason: v.optional(v.string()),
  },
  handler: (ctx, args) => applyLawyerAction(ctx, args as LawyerActionArgs, "reopen", { reason: args.reason }, "procedural_bundle.document_reopened"),
});

// ─── 5. Refresh: review promotion, QC re-run, completion snapshot ────────────

export const refreshBundle = mutation({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    bundleId: v.string(),
    chronology: v.optional(v.array(v.object({ date: v.string(), event: v.string() }))),
    scheduledExhibits: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const actor = actorOf(auth);
    const now = Date.now();
    const bundle = await requireBundleInFirm(ctx, auth.firmId, args.bundleId);
    const matter = await ctx.db.get(bundle.matterId);
    if (!matter || String((matter as any).firmId) !== auth.firmId) {
      throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
    }
    const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
    if (!scope.canSee(matter as any)) throw new Error("You do not have access to this matter.");

    const plan = bundle.plan as ProceduralBundlePlan | undefined;
    if (!plan) throw new Error("This bundle carries no plan snapshot — it cannot be refreshed.");

    const rows = await ctx.db
      .query("procedural_bundle_documents")
      .withIndex("by_bundle", (q: any) => q.eq("bundleId", bundle._id))
      .collect();
    let docs = rows.map(mapRowToState);

    // ── Review promotion: generated docs whose dependencies are satisfied
    // become awaiting_review (system determination — bundleWorkflow's gate).
    for (const row of rows) {
      const doc = docs.find((d) => d.docKey === row.docKey)!;
      if (doc.status !== "generated") continue;
      const decision = decideTransition(doc, "review_opened", { name: "system", id: null, kind: "system" }, now, { all: docs });
      if (decision.allowed) {
        await ctx.db.patch(row._id, { status: decision.nextStatus, updatedAt: now });
        doc.status = decision.nextStatus;
      }
    }

    // ── QC re-run when stale (or first run): fresh facts from the CURRENT
    // linked documents, never cached scores.
    const bundleHeader = { qcVersion: bundle.qcVersion ?? 0, qcStale: bundle.qcStale ?? false };
    let qcResult: unknown = bundle.qc ?? null;
    // A bundle with no stored QC result has never been reviewed: the first
    // refresh runs the review even when no decision has staled it yet
    // (otherwise "Refresh & re-run review" would silently do nothing).
    const stale = qcIsStale(bundleHeader, docs) || !bundle.qc;
    if (stale) {
      const facts = [];
      for (const doc of docs) {
        if (!doc.documentId) continue;
        try {
          // Fail-closed resolution: a cross-firm or unresolvable document id
          // contributes no facts (the QC never reads content it does not own).
          const generated: any = await resolveLinkedDocument(ctx, auth.firmId, doc.documentId);
          if (generated && typeof generated.content === "string" && generated.content) {
            facts.push(extractDocumentFacts(doc.docKey, doc.documentType ?? undefined, generated.content));
          }
        } catch {
          // unresolvable link — the doc simply contributes no facts this run
        }
      }
      const review = reviewProceduralBundle({
        plan,
        progress: toPlannerProgress(docs),
        facts,
        chronology: args.chronology,
        scheduledExhibits: args.scheduledExhibits,
      });
      qcResult = review;
      const nextVersion = (bundle.qcVersion ?? 0) + 1;
      await ctx.db.patch(bundle._id, {
        qc: review,
        qcVersion: nextVersion,
        qcStale: false,
        lastReviewedAt: now,
        lastReviewedBy: actor.name,
        updatedAt: now,
      });
      for (const row of rows) {
        await ctx.db.patch(row._id, { qcVersionAtReview: nextVersion, updatedAt: now });
        const d = docs.find((x) => x.docKey === row.docKey)!;
        d.qcVersionAtReview = nextVersion;
      }
    }

    const { snapshot, status } = await recalcBundle(ctx, { ...bundle, qcStale: false }, docs, now);
    await auditBundle(ctx, auth.firmId, actor, "procedural_bundle.refreshed", String(bundle._id), {
      matterId: bundle.matterId,
      qcReRun: stale,
      bundleStatus: status,
      complete: snapshot.complete,
      outstandingMandatory: snapshot.counts.outstandingMandatory,
    });
    return {
      ok: true,
      bundleStatus: status,
      completion: snapshot,
      qc: qcResult,
      qcReRun: stale,
      nextGeneratable: nextGeneratable(docs, plan.documents),
    };
  },
});

// ─── 6. DraftPro save-path linkage ──────────────────────────────────────────
// When the lawyer saves a generated draft from the DraftPro editor, the
// documents row is created by the EXISTING generic writer
// (useMatters.handleAddDocumentAndAnalyze). If the editor was opened from a
// bundle draft session, it carries the bundle draft key — this mutation
// resolves that key to the bundle document row WITHIN the caller's firm and
// links the produced documents record, so the bundle's QC extracts its
// facts from the real, current document content. Never a copy of the
// document: the row points at the existing documents table.

export const linkGeneratedDocument = mutation({
  args: {
    userEmail: v.optional(v.string()),
    sessionToken: v.string(),
    draftKey: v.string(),
    documentId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const now = Date.now();
    const rows = await ctx.db
      .query("procedural_bundle_documents")
      .withIndex("by_firm", (q: any) => q.eq("firmId", auth.firmId))
      .collect();
    const row = (rows as any[]).find((r: any) => r.draftKey === String(args.draftKey));
    if (!row) return { linked: false }; // not a bundle draft — the ordinary path proceeds untouched
    const bundle = await requireBundleInFirm(ctx, auth.firmId, String(row.bundleId));

    // Private-matter visibility — the save path is a bundle write too.
    const matter = await ctx.db.get(bundle.matterId);
    if (!matter || String((matter as any).firmId) !== auth.firmId) {
      throw new Error("Bundle not found. It may have been deleted, or the id is wrong.");
    }
    const scope = await loadVisibility(ctx, visibilityCaller(auth), auth.firmId);
    if (!scope.canSee(matter as any)) throw new Error("You do not have access to this matter.");

    // Fail closed: never link a document the caller's firm does not own.
    const generated = await resolveLinkedDocument(ctx, auth.firmId, args.documentId);
    if (!generated) {
      throw new Error("The saved document could not be resolved within your firm — the bundle link was refused.");
    }

    // A decided document is immutable: a new save must not silently replace
    // the content an approval or exclusion was recorded against. The lawyer
    // reopens (approved) or reinstates (excluded) first.
    if (row.status === "approved" || row.status === "excluded") {
      return {
        linked: false,
        status: row.status,
        note: "decision preserved — reopen or reinstate the document before linking a new version",
      };
    }

    const hadContent = !!row.documentId;
    const newContent = !hadContent || String(row.documentId) !== String(generated._id);
    const patch: Record<string, unknown> = {
      documentId: String(generated._id),
      updatedAt: now,
    };
    let versionBumped = false;
    if (row.status === "pending_generation" || row.status === "generating" || row.status === "needs_revision") {
      // Produced directly in the editor (or regenerated after a revision
      // request): the same state generation_succeeded produces — a produced
      // document is never approved by having been generated.
      patch.status = "generated";
      patch.generationStatus = "generated";
      patch.version = (row.version ?? 0) + 1;
      versionBumped = true;
    } else if (hadContent && newContent) {
      // A re-save of an undecided document replaces its linked content:
      // record a new version and stale the stored QC result.
      patch.version = (row.version ?? 0) + 1;
      versionBumped = true;
    }
    await ctx.db.patch(row._id, patch);
    if (versionBumped) {
      await ctx.db.patch(bundle._id, { qcStale: true, updatedAt: now });
    }
    const docs = await loadBundleDocuments(ctx, bundle);
    await recalcBundle(ctx, bundle, docs, now);
    return { linked: true, status: patch.status ?? row.status, version: patch.version ?? row.version ?? 0 };
  },
});
