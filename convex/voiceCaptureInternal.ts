/**
 * voiceCaptureInternal.ts — internal DB hands for the Voice Capture actions.
 *
 * Why a separate file: Convex actions have no `ctx.db` (they reach the
 * database only through runQuery/runMutation), and an action that calls
 * `internal.<its own module>` creates a circular type reference that
 * silently degrades ApiFromModules inference for the WHOLE app (observed:
 * legal/search.ts types collapsing to {}). The two-file split — the same
 * pattern as backfillDocumentFiles + backfillDocumentFilesInternal — keeps
 * the type graph acyclic: voiceCapture.ts depends on this module, never the
 * reverse.
 *
 * Every function here re-checks firm ownership server-side — internal
 * visibility is not an authorization boundary on its own.
 */

import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { loadVisibilityForAliases, filterByMatter, filterByMatterRefs } from "./matterVisibility";

/** Firm-scap cap for list queries (mirrors the FIRM_SCAN_CAP in voiceCapture). */
const SCAN_CAP = 300;

export const upsertCaptureRow = internalMutation({
  args: {
    clientLocalId: v.string(),
    firmId: v.string(),
    userId: v.string(),
    kind: v.string(),
    outputMode: v.string(),
    startedAt: v.optional(v.number()),
    segmentCount: v.optional(v.number()),
    // Conversation-mode capture (multi-speaker diarization, 2026-11-20).
    multiSpeaker: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const now = new Date().toISOString();
    const existing = await ctx.db
      .query("voiceCaptures")
      .withIndex("by_client_local_id", (q) => q.eq("clientLocalId", args.clientLocalId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        updatedAt: now,
        // The flag rides the first upload of a session; later replays of
        // the same capture keep the original mode unless one arrives with
        // an explicit flag (an "Add More" round recorded in a different
        // mode keeps the capture's original mode — diarization is a
        // whole-capture property).
        ...(args.multiSpeaker !== undefined && existing.multiSpeaker === undefined
          ? { multiSpeaker: args.multiSpeaker }
          : {}),
      });
      return existing._id;
    }
    return await ctx.db.insert("voiceCaptures", {
      clientLocalId: args.clientLocalId,
      firmId: args.firmId,
      userId: args.userId,
      kind: args.kind,
      outputMode: args.outputMode,
      status: "recording",
      startedAt: args.startedAt ?? Date.now(),
      segmentCount: args.segmentCount ?? undefined,
      multiSpeaker: args.multiSpeaker ?? undefined,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const appendSegmentToRow = internalMutation({
  args: {
    captureId: v.id("voiceCaptures"),
    firmId: v.string(),
    segment: v.object({
      storageId: v.string(),
      mimeType: v.string(),
      startMs: v.number(),
      endMs: v.number(),
      bytes: v.number(),
    }),
    segmentText: v.object({
      index: v.number(),
      text: v.string(),
      provider: v.string(),
      at: v.number(),
    }),
    // Conversation-mode diarized turns for this segment (2026-11-20):
    // [{speaker: "1", text: "..."}] — parallel to segmentText by index.
    turns: v.optional(v.array(v.object({ speaker: v.string(), text: v.string() }))),
  },
  handler: async (ctx, args) => {
    const row: any = await ctx.db.get(args.captureId);
    if (!row) throw new Error("Capture row vanished mid-upload.");
    if (row.firmId !== args.firmId) throw new Error("Not authorized.");
    const segs = Array.isArray(row.segments) ? row.segments : [];
    const texts = Array.isArray(row.segmentTexts) ? row.segmentTexts : [];
    // Idempotency: a replayed segment index is silently skipped.
    if (texts.some((t: any) => t.index === args.segmentText.index)) {
      return { skipped: true, segmentTexts: texts };
    }
    segs.push(args.segment);
    texts.push(args.segmentText);
    const turnPatch: any = {};
    if (args.turns && args.turns.length > 0) {
      const segTurns = Array.isArray(row.segmentTurns) ? row.segmentTurns : [];
      segTurns.push({ index: args.segmentText.index, turns: args.turns });
      turnPatch.segmentTurns = segTurns;
    }
    await ctx.db.patch(args.captureId, {
      segments: segs,
      segmentTexts: texts,
      durationMs: Math.max(row.durationMs || 0, args.segment.endMs),
      status: "transcribing",
      updatedAt: new Date().toISOString(),
      ...turnPatch,
    });
    return { skipped: false, segmentTexts: texts };
  },
});

/**
 * setSegmentText — update ONE segment's transcription in place.
 *
 * WHY THIS EXISTS (ALOA overhaul, P0 data-loss fix): `appendSegmentToRow` is
 * append-only and skips any index it has already seen. The old uploadSegment
 * transcribed FIRST and appended SECOND, so a transcription failure left the
 * row with zero segment texts while the audio sat archived — finalize then
 * reported "No audio segments were uploaded for this capture" and the note
 * was lost. The upload now appends a `pending` segment row BEFORE calling the
 * provider, then fills the text in through this mutation. A failure updates
 * the row to `failed:<reason>` instead of erasing it, so the audio, its
 * offsets and its capture id stay addressable for a retry.
 *
 * Idempotent: an unknown index is a no-op (returns updated:false), never an
 * error — a late provider callback for a segment the user deleted must not
 * resurrect anything.
 */
export const setSegmentText = internalMutation({
  args: {
    captureId: v.id("voiceCaptures"),
    firmId: v.string(),
    index: v.number(),
    text: v.string(),
    provider: v.string(),
    turns: v.optional(v.array(v.object({ speaker: v.string(), text: v.string() }))),
    /** Remove a stale diarization for this index (e.g. a failed retry). */
    clearTurns: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const row: any = await ctx.db.get(args.captureId);
    if (!row) throw new Error("Capture row vanished mid-upload.");
    if (row.firmId !== args.firmId) throw new Error("Not authorized.");
    const texts: any[] = Array.isArray(row.segmentTexts) ? [...row.segmentTexts] : [];
    const idx = texts.findIndex((t: any) => t.index === args.index);
    if (idx === -1) return { updated: false, segmentTexts: texts };

    texts[idx] = {
      index: args.index,
      text: args.text,
      provider: args.provider,
      at: Date.now(),
    };

    const patch: any = {
      segmentTexts: texts,
      updatedAt: new Date().toISOString(),
    };
    // Keep the diarization array parallel to segmentTexts by index.
    if (args.turns && args.turns.length > 0) {
      const segTurns: any[] = Array.isArray(row.segmentTurns) ? [...row.segmentTurns] : [];
      const at = segTurns.findIndex((t: any) => t.index === args.index);
      const entry = { index: args.index, turns: args.turns };
      if (at === -1) segTurns.push(entry);
      else segTurns[at] = entry;
      patch.segmentTurns = segTurns;
    } else if (args.clearTurns) {
      const segTurns: any[] = Array.isArray(row.segmentTurns) ? [...row.segmentTurns] : [];
      patch.segmentTurns = segTurns.filter((t: any) => t.index !== args.index);
    }
    await ctx.db.patch(args.captureId, patch);
    return { updated: true, segmentTexts: texts };
  },
});

/** Read one capture, firm-checked. Returns null when missing/foreign. */
export const getCaptureInternal = internalQuery({
  args: { clientLocalId: v.string(), firmId: v.string() },
  handler: async (ctx, args) => {
    const row: any = await ctx.db
      .query("voiceCaptures")
      .withIndex("by_client_local_id", (q) => q.eq("clientLocalId", args.clientLocalId))
      .first();
    if (!row || row.firmId !== args.firmId) return null;
    return row;
  },
});

/**
 * The firm's plan fields for the Vox entitlement gate (owner spec
 * 2026-11-20). Actions have no ctx.db, so the firm record reaches them
 * through this projection — subscriptionPlan + trial window, exactly what
 * effectiveFirmPlan (tierLimits) needs. Never returns more than the plan
 * fields.
 */
export const getFirmPlanInternal = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    try {
      const firm: any = await ctx.db.get(args.firmId as any);
      if (!firm) return null;
      return {
        subscriptionPlan: (firm.subscriptionPlan as string) || null,
        trialPlan: (firm.trialPlan as string) || null,
        trialEndsAt: typeof firm.trialEndsAt === "number" ? firm.trialEndsAt : null,
      };
    } catch {
      return null;
    }
  },
});

/** Patch one capture, firm re-checked inside the transaction. */
export const patchCaptureInternal = internalMutation({
  args: { clientLocalId: v.string(), firmId: v.string(), patch: v.any() },
  handler: async (ctx, args) => {
    const row: any = await ctx.db
      .query("voiceCaptures")
      .withIndex("by_client_local_id", (q) => q.eq("clientLocalId", args.clientLocalId))
      .first();
    if (!row) throw new Error("Capture not found.");
    if (row.firmId !== args.firmId) throw new Error("Not authorized.");
    await ctx.db.patch(row._id, {
      ...args.patch,
      updatedAt: new Date().toISOString(),
    });
    return row._id;
  },
});

/** Delete a capture row and its archived audio, firm re-checked. */
export const deleteCaptureInternal = internalMutation({
  args: { clientLocalId: v.string(), firmId: v.string() },
  handler: async (ctx, args) => {
    const row: any = await ctx.db
      .query("voiceCaptures")
      .withIndex("by_client_local_id", (q) => q.eq("clientLocalId", args.clientLocalId))
      .first();
    if (!row) throw new Error("Capture not found.");
    if (row.firmId !== args.firmId) throw new Error("Not authorized.");
    const segs: any[] = Array.isArray(row.segments) ? row.segments : [];
    for (const s of segs) {
      try {
        await ctx.storage.delete(s.storageId as any);
      } catch { /* already gone */ }
    }
    await ctx.db.delete(row._id);
    return true;
  },
});

/** Slim firm matter list for triage matching / quick ask.
 *
 * INTELLIGENCE UPGRADE (owner spec, 2026-11-18): the LLM matters
 * directory now carries clientName (joined via contacts) and parties so
 * the model can SEMANTICALLY match informal references ("the Chukwu
 * file", "the Lekki land case") against party names and subjects — not
 * just title/suit-number containment. ACTIVE matters sort first so the
 * prompt's cap keeps the ones a lawyer is most likely working on. */
export const listFirmMattersInternal = internalQuery({
  // ROUND 1-A2 (private-matter visibility): the session caller's
  // id/email aliases flow through args (internal helpers cannot re-resolve
  // the caller). FAIL-CLOSED — no aliases means every private matter is
  // hidden; a caller passing its own aliases sees the private matters
  // they are assigned to.
  args: { firmId: v.string(), callerAliases: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const scope = await loadVisibilityForAliases(ctx, args.callerAliases || [], args.firmId);
    const rows: any[] = (await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .collect()).filter((m: any) => scope.canSee(m));
    // Client-name join for semantic matching.
    const contacts: any[] = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .collect();
    const clientNameById = new Map<string, string>();
    for (const c of contacts) {
      if (c && c.name) clientNameById.set(String(c.id ?? c._id), String(c.name));
    }
    const projected = rows.map((m) => {
      const parties = Array.isArray(m.parties)
        ? m.parties
            .map((p: any) =>
              typeof p === "string"
                ? p
                : p && typeof p === "object"
                  ? String(p.name || p.party || "").trim()
                  : ""
            )
            .filter(Boolean)
            .slice(0, 8)
        : [];
      return {
        id: String(m.id ?? m._id),
        title: m.title,
        suitNumber: m.suitNumber,
        clientId: m.clientId,
        clientName: m.clientId ? clientNameById.get(String(m.clientId)) || null : null,
        status: m.status,
        court: m.court,
        parties,
        // DIARIZATION ROLE CONTEXT (owner spec 2026-11-20): the speaker
        // role-inference pass matches voices against the matched matter's
        // people — opposing counsel and the presiding judge ride along
        // (client name is already projected above).
        opposingCounsel: m.opposingCounsel ? String(m.opposingCounsel) : null,
        presidingJudge: m.presidingJudge ? String(m.presidingJudge) : null,
      };
    });
    // Active matters first, then the rest (both groups keep insertion
    // order) — the prompt cap then keeps the ones being actively worked.
    const rank = (m: { status?: string | null }) =>
      String(m.status || "").toLowerCase() === "active" ? 0 : 1;
    return projected
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, SCAN_CAP);
  },
});

/** Slim firm contact list for client-name matching. */
export const listFirmContactsInternal = internalQuery({
  // ROUND 1-A2: contacts whose ONLY matter links are hidden private
  // matters drop (fail-closed without callerAliases).
  args: { firmId: v.string(), callerAliases: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const scope = await loadVisibilityForAliases(ctx, args.callerAliases || [], args.firmId);
    const rows: any[] = filterByMatterRefs(
      await ctx.db
        .query("contacts")
        .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
        .collect(),
      scope,
      (c: any) => [...(Array.isArray(c.matterIds) ? c.matterIds : []), c.matterId]
    );
    return rows.slice(0, SCAN_CAP).map((c) => ({
      id: String(c.id ?? c._id),
      name: c.name,
    }));
  },
});

/** Firm note pages (title + head of content) for quick ask grounding. */
export const listFirmNotePagesInternal = internalQuery({
  // ROUND 1-A2: notes of hidden private matters drop (fail-closed).
  args: { firmId: v.string(), callerAliases: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const scope = await loadVisibilityForAliases(ctx, args.callerAliases || [], args.firmId);
    const rows: any[] = filterByMatter(
      await ctx.db
        .query("notePages")
        .filter((q) => q.eq(q.field("firmId"), args.firmId))
        .collect(),
      scope,
      (n: any) => n.matterId
    );
    return rows.slice(0, SCAN_CAP).map((n) => ({
      id: String(n.id ?? n._id),
      title: n.title,
      contentHead: (n.content || "").slice(0, 500),
    }));
  },
});

/** Firm calendar events for quick ask schedule questions. */
export const listFirmEventsInternal = internalQuery({
  // ROUND 1-A2: events of hidden private matters drop (fail-closed).
  args: { firmId: v.string(), callerAliases: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const scope = await loadVisibilityForAliases(ctx, args.callerAliases || [], args.firmId);
    const rows: any[] = filterByMatter(
      await ctx.db
        .query("events")
        .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
        .collect(),
      scope,
      (e: any) => e.matterId
    );
    return rows.slice(0, SCAN_CAP).map((e) => ({
      id: String(e.id ?? e._id),
      title: e.title,
      type: e.type,
      date: e.date,
      matterTitle: e.matterTitle,
    }));
  },
});

// ─── WORKSPACE DIRECTORIES (owner spec, 2026-11-19: expanded actions) ─────
// The analysis pass now sees PROPERTIES and OPEN TASKS alongside matters
// and contacts, so dictated estate/tenant notes and "mark that reminder
// done" updates match real records instead of being forced into a matter.

/** Properties with their embedded units flattened for prompt rendering:
 * one row per property with a units directory line per unit. */
export const listFirmPropertiesInternal = internalQuery({
  // ROUND 1-A2: properties linked to hidden private matters drop (fail-closed).
  args: { firmId: v.string(), callerAliases: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const scope = await loadVisibilityForAliases(ctx, args.callerAliases || [], args.firmId);
    const rows: any[] = filterByMatter(
      await ctx.db
        .query("properties")
        .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
        .collect(),
      scope,
      (p: any) => p.matterId
    );
    return rows.slice(0, 80).map((p) => {
      const units: any[] = Array.isArray(p.units) ? p.units : [];
      return {
        id: String(p.id ?? p._id),
        address: p.address,
        category: p.category,
        propertyType: p.propertyType,
        status: p.status,
        units: units
          .slice(0, 40)
          .map((u) => ({
            id: String(u?.id ?? u?._id ?? ""),
            label: String(u?.label || u?.name || u?.unitName || ""),
            tenantName: u?.tenantName ? String(u.tenantName) : undefined,
          }))
          .filter((u) => u.label || u.tenantName),
      };
    });
  },
});

/** OPEN TASKS & REMINDERS — the union of the tasks table (not completed)
 * and Active calendar events, newest first, capped. Each row carries the
 * table kind so a status update lands on the right collection. */
export const listFirmOpenTasksInternal = internalQuery({
  // ROUND 1-A2: tasks of hidden private matters drop (fail-closed);
  // the events half of the union is filtered the same way.
  args: { firmId: v.string(), callerAliases: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const scope = await loadVisibilityForAliases(ctx, args.callerAliases || [], args.firmId);
    const taskRows: any[] = filterByMatter(
      await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
        .collect(),
      scope,
      (t: any) => t.matterId
    );
    const eventRows: any[] = filterByMatter(
      await ctx.db
        .query("events")
        .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
        .collect(),
      scope,
      (e: any) => e.matterId
    );
    const tasks = taskRows
      .filter((t) => {
        const s = String(t.status || "").toLowerCase();
        return s !== "completed" && s !== "done" && s !== "cancelled";
      })
      .slice(0, 60)
      .map((t) => ({
        kind: "task" as const,
        id: String(t.id ?? t._id),
        title: t.title,
        status: t.status,
        dueDate: t.dueDate,
        matterId: t.matterId,
        updatedAt: t.updatedAt || t.createdAt || "",
      }));
    const today = new Date().toISOString().slice(0, 10);
    const reminders = eventRows
      .filter((e) => String(e.status || "Active").toLowerCase() === "active" && String(e.date || "") >= today)
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
      .slice(0, 40)
      .map((e) => ({
        kind: "event" as const,
        id: String(e.id ?? e._id),
        title: e.title,
        status: e.status,
        dueDate: e.date,
        matterId: e.matterId,
        matterTitle: e.matterTitle,
        updatedAt: e.updatedAt || e.createdAt || "",
      }));
    return [...tasks, ...reminders].slice(0, 80);
  },
});

/** Personal dictionary terms for prompt injection (voiceTools owns the
 * writes; this read keeps the finalize action off another module's api). */
export const listFirmUserDictionaryInternal = internalQuery({
  args: { firmId: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    const rows: any[] = await ctx.db
      .query("voiceDictionary")
      .withIndex("by_firm_user", (q) =>
        q.eq("firmId", args.firmId).eq("userId", args.userId)
      )
      .collect();
    return rows
      .sort((a, b) => (b.hits || 0) - (a.hits || 0))
      .slice(0, 60)
      .map((r) => ({ term: String(r.term || "") }))
      .filter((r) => r.term);
  },
});

/** Active snippets (firm defaults + the user's own) for prompt expansion. */
export const listFirmUserSnippetsInternal = internalQuery({
  args: { firmId: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    const read = async (userId: string | null) => {
      const rows: any[] = await ctx.db
        .query("voiceSnippets")
        .withIndex("by_firm_user", (q) =>
          q.eq("firmId", args.firmId).eq("userId", userId as any)
        )
        .collect();
      return rows;
    };
    const [defaults, own] = await Promise.all([read(null), read(args.userId)]);
    return [...defaults, ...own]
      .slice(0, 24)
      .map((r) => ({ trigger: String(r.trigger || ""), content: String(r.content || "") }))
      .filter((r) => r.trigger && r.content);
  },
});

// ─── QUICK ASK ACTIONS (write path, owner spec 2026-11-18 §5) ─────────────
//
// Quick Ask is no longer read-only: the LLM may return tool-style actions
// (create a diary entry / save a case note). These internal mutations are
// the server-side executors — firm-scoped, ownership-stamped (created_by /
// authorId) so the one-tap UNDO can verify the caller really created the
// item, and recent (createdAt) so undo has a bounded window.

/** The general notes notebook's stable id (mirrors client MATTERS_NOTEBOOK_ID
 *  usage: matter-linked notes live in 'notebook_matters'; standalone notes
 *  go to the caller's preferred notebook, falling back to the matters one). */
const DEFAULT_NOTEBOOK_ID = "notebook_matters";

/** Create a calendar event on behalf of Quick Ask ("add a check on the
 *  Chukwu matter for tomorrow at 10 AM"). Ownership-stamped for undo. */
export const createDiaryEventInternal = internalMutation({
  args: {
    firmId: v.string(),
    userId: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    type: v.optional(v.string()),
    /** Full ISO datetime (YYYY-MM-DDTHH:MM:SS.mmmZ). */
    dateISO: v.string(),
    /** Duration in ms (default 1 hour). */
    durationMs: v.optional(v.number()),
    matterId: v.optional(v.string()),
    matterTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = new Date().toISOString();
    const start = new Date(args.dateISO);
    if (isNaN(start.getTime())) throw new Error("Invalid event date.");
    const end = new Date(start.getTime() + (args.durationMs ?? 60 * 60 * 1000));
    const inserted = await ctx.db.insert("events", {
      firmId: args.firmId,
      title: args.title,
      description: args.description ?? null,
      type: args.type ?? "Meeting",
      date: start.toISOString(),
      endDate: end.toISOString(),
      matterId: args.matterId ?? null,
      matterTitle: args.matterTitle ?? null,
      status: "Active",
      // Ownership stamp: the Quick Ask undo path verifies this.
      created_by: args.userId,
      createdAt: now,
      updatedAt: now,
    });
    // NOTE: unlike `matters`, the events table has no legacy `id` column —
    // the Convex document id IS the id (projections use `_id`).
    return { eventId: String(inserted), title: args.title, dateISO: start.toISOString() };
  },
});

/** Save a case note (optionally linked to a matter) on behalf of Quick Ask. */
export const createCaseNoteInternal = internalMutation({
  args: {
    firmId: v.string(),
    userId: v.string(),
    title: v.string(),
    content: v.string(),
    matterId: v.optional(v.string()),
    notebookId: v.optional(v.string()),
    rawTranscript: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = new Date().toISOString();
    const inserted = await ctx.db.insert("notePages", {
      firmId: args.firmId,
      title: args.title,
      content: args.content,
      notebookId: args.notebookId || DEFAULT_NOTEBOOK_ID,
      matterId: args.matterId ?? null,
      type: "user",
      authorId: args.userId,
      createdAt: now,
      updatedAt: now,
    });
    // NOTE: the notePages table has no legacy `id` column either — the
    // Convex document id is the id.
    return { notePageId: String(inserted), title: args.title };
  },
});

/** One-tap UNDO for a Quick Ask action: delete the created item. Guarded by
 *  firm scope + ownership (created_by / authorId) + a 15-minute recency
 *  window — you can only undo YOUR OWN fresh Quick Ask items, never a
 *  colleague's edit or an old record. */
export const undoQuickAskItemInternal = internalMutation({
  args: {
    firmId: v.string(),
    userId: v.string(),
    kind: v.string(), // "event" | "note"
    itemId: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.kind !== "event" && args.kind !== "note") {
      throw new Error("Unknown Quick Ask item kind.");
    }
    const row: any = await ctx.db.get(args.itemId as any);
    if (!row) throw new Error("That item no longer exists — it may already be undone.");
    if (row.firmId !== args.firmId) throw new Error("Not authorized.");
    const ownerField = args.kind === "event" ? row.created_by : row.authorId;
    if (String(ownerField ?? "") !== String(args.userId)) {
      throw new Error("Only the creator can undo this item.");
    }
    const createdMs = row.createdAt ? Date.parse(row.createdAt) : 0;
    if (!createdMs || Date.now() - createdMs > 15 * 60 * 1000) {
      throw new Error("The undo window (15 minutes) for this item has passed — delete it from the calendar or notes instead.");
    }
    await ctx.db.delete(row._id);
    return { undone: true };
  },
});
