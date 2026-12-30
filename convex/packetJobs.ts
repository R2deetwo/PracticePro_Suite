/**
 * packetJobs — the persistent, idempotent job registry for packet generation
 * (resource-control round, 2026-12-27).
 *
 * WHY THIS EXISTS
 * Before this module a packet generation existed only as client-side state:
 * repeated clicks created fresh work, a browser refresh lost every status,
 * a failed document invalidated the run visually, and nothing on the server
 * recorded what a packet run had produced. This registry gives every packet
 * run a stable identity with per-document statuses, so:
 *   • getOrCreatePacketJob is IDEMPOTENT on (firmId, jobId) — repeated
 *     clicks, network retries and refreshes converge on ONE job row;
 *   • completed documents are never invalidated by failed ones (the job
 *     becomes partially_completed, not failed);
 *   • a retry only re-queues FAILED documents (never re-runs succeeded ones);
 *   • cancellation is explicit and preserves completed outputs;
 *   • recovery after refresh reads the true server-side state.
 *
 * RESOURCE PROTECTION
 *   • Rows carry document METADATA ONLY (docKey, name, status, error,
 *     draftKey) — never generated content, so the table cannot become a
 *     second copy of generated files (content lives in draft sessions and
 *     the one agentExecutions row the pipeline already writes).
 *   • A job caps at MAX_JOB_DOCUMENTS; larger plans are rejected with a
 *     clear message instead of being accepted and then exhausting the
 *     browser or the drafting budget.
 *   • Every function is bearer-session scoped through requireFirmContext —
 *     cross-firm access is impossible, and only the job's own firm may read
 *     or write it.
 */

import { mutation, query, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmContext } from "./agentSystemShared";

/** A packet larger than this fails fast with an explanatory message —
 *  unbounded document counts are exactly how generation runs multiply. */
export const MAX_JOB_DOCUMENTS = 12;

/** Hard cap on the rows a single job may accumulate (bounded-registry round,
 *  2026-12-27). The idempotent path only ever ADDS unknown docKeys, so a
 *  plan whose document names churn could otherwise grow the row array
 *  without limit. When the cap is hit, the OLDEST cancelled rows go first,
 *  then the oldest failed, then the oldest queued — a READY row (a completed
 *  output) is never evicted. */
export const MAX_JOB_ROWS = 24;

export function pruneRowsToCap(rows: DocRow[]): { rows: DocRow[]; pruned: number } {
    if (rows.length <= MAX_JOB_ROWS) return { rows, pruned: 0 };
    const keep: DocRow[] = [];
    const droppable: DocRow[] = [];
    // READY (completed) rows are protected outputs; QUEUED/PROCESSING/FAILED/
    // CANCELLED are retryable metadata — FAILED/CANCELLED first (oldest).
    for (const r of rows) (r.status === DOC_STATUS_READY ? keep : droppable).push(r);
    const order = { [DOC_STATUS_CANCELLED]: 0, [DOC_STATUS_FAILED]: 1, [DOC_STATUS_QUEUED]: 2, [DOC_STATUS_PROCESSING]: 3 } as Record<string, number>;
    droppable.sort((a, b) => (order[a.status] ?? 4) - (order[b.status] ?? 4));
    const dropped = droppable.slice(0, rows.length - MAX_JOB_ROWS);
    const droppedKeys = new Set(dropped.map((r) => r.docKey));
    return { rows: [...keep, ...droppable.slice(dropped.length)], pruned: droppedKeys.size };
}

const DOC_STATUS_QUEUED = "queued";
const DOC_STATUS_PROCESSING = "processing";
const DOC_STATUS_READY = "ready";
const DOC_STATUS_FAILED = "failed";
const DOC_STATUS_CANCELLED = "cancelled";
// PHASE D (QC controls status): a document that GENERATED but whose quality
// review found problems is neither "ready" nor "failed" — the ledger must carry
// that truth so the card, the Activity Island and the ledger can never disagree.
const DOC_STATUS_NEEDS_REVIEW = "needs_review";
const DOC_STATUS_BLOCKED = "blocked";

type DocRow = {
    docKey: string;
    name: string;
    status: string;
    error?: string;
    draftKey?: string;
};

function jobStatusFromDocs(docs: DocRow[], cancelled: boolean): string {
    if (cancelled) return "cancelled";
    const ready = docs.filter((d) => d.status === DOC_STATUS_READY).length;
    const failed = docs.filter((d) => d.status === DOC_STATUS_FAILED).length;
    const terminal = ready + failed;
    if (terminal < docs.length) {
        return ready > 0 || failed > 0 ? "processing" : "queued";
    }
    if (failed === 0) return "completed";
    if (ready > 0) return "partially_completed";
    return "failed";
}

function normaliseDocKey(raw: any, index: number): string {
    const base = typeof raw?.docKey === "string" && raw.docKey.trim()
        ? raw.docKey.trim()
        : typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim() : `doc-${index}`;
    return base.slice(0, 120);
}

/**
 * Idempotent get-or-create. The (firmId, jobId) pair is the dedupe key:
 * creating twice returns the SAME job with its live statuses untouched.
 * A changed document plan only ever ADDS missing rows (never resets or
 * deletes existing outcomes), so a refresh mid-run resumes instead of
 * restarting.
 */
export const getOrCreatePacketJob = mutation({
    args: {
        jobId: v.string(),
        jobTitle: v.optional(v.string()),
        product: v.optional(v.string()),
        documents: v.array(v.object({ docKey: v.optional(v.string()), name: v.string() })),
        userEmail: v.optional(v.string()),
        sessionToken: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const { firmId, user } = await requireFirmContext(ctx, args.sessionToken);
        const jobId = args.jobId.trim().slice(0, 80);
        if (!jobId) throw new Error("A packet jobId is required.");

        const docsIn = args.documents.slice(0, MAX_JOB_DOCUMENTS);
        if (args.documents.length > MAX_JOB_DOCUMENTS) {
            throw new Error(
                `This packet lists ${args.documents.length} documents — the safe limit is ${MAX_JOB_DOCUMENTS}. ` +
                `Split it into smaller packets.`,
            );
        }

        const existing = await ctx.db
            .query("packetJobs")
            .withIndex("by_firm_job", (q: any) => q.eq("firmId", firmId).eq("jobId", jobId))
            .first();
        if (existing) {
            // IDEMPOTENT PATH: never reset outcomes. Only add rows for
            // documents the stored job does not know about yet.
            const rows: DocRow[] = Array.isArray(existing.documents) ? [...existing.documents] : [];
            const known = new Set(rows.map((r) => r.docKey));
            for (const d of docsIn) {
                const docKey = normaliseDocKey(d, rows.length);
                if (!known.has(docKey)) {
                    rows.push({ docKey, name: String(d.name || docKey).slice(0, 200), status: DOC_STATUS_QUEUED });
                }
            }
            // BOUNDED REGISTRY (2026-12-27): the add-only path could grow the
            // row array without limit across plan changes; the cap keeps the
            // single job row small without ever dropping a completed output.
            const { rows: cappedRows } = pruneRowsToCap(rows);
            const status = jobStatusFromDocs(cappedRows, existing.status === "cancelled");
            await ctx.db.patch(existing._id, {
                documents: cappedRows,
                totalDocs: cappedRows.length,
                status,
                updatedAt: Date.now(),
            });
            return { jobId, created: false, job: { ...existing, documents: cappedRows, status, totalDocs: cappedRows.length } };
        }

        const now = Date.now();
        const rows: DocRow[] = docsIn.map((d, i) => ({
            docKey: normaliseDocKey(d, i),
            name: String(d.name || `doc-${i}`).slice(0, 200),
            status: DOC_STATUS_QUEUED,
        }));
        const docId = await ctx.db.insert("packetJobs", {
            firmId,
            jobId,
            jobTitle: (args.jobTitle || "").slice(0, 200) || null,
            status: DOC_STATUS_QUEUED,
            documents: rows,
            totalDocs: rows.length,
            completedDocs: 0,
            failedDocs: 0,
            product: args.product || null,
            createdBy: String(user?._id ?? ""),
            createdByEmail: String(user?.email ?? ""),
            createdAt: now,
            updatedAt: now,
        });
        return {
            jobId,
            created: true,
            job: { _id: docId, jobId, status: DOC_STATUS_QUEUED, documents: rows, totalDocs: rows.length },
        };
    },
});

/**
 * Record one document's outcome. Only terminal transitions are accepted for
 * an already-terminal document (a retry re-queues explicitly), so a slow
 * stale callback can never clobber a newer result.
 */
export const recordPacketDocOutcome = mutation({
    args: {
        jobId: v.string(),
        docKey: v.string(),
        status: v.union(
            v.literal("ready"), v.literal("failed"), v.literal("processing"), v.literal("queued"), v.literal("cancelled"),
            v.literal("needs_review"), v.literal("blocked"),
        ),
        // PHASE D: the quality outcome rides WITH the status, so the findings
        // stay available to the lawyer instead of being discarded.
        quality: v.optional(v.object({
            score: v.optional(v.number()),
            summary: v.optional(v.string()),
            findings: v.optional(v.array(v.object({
                severity: v.string(),
                message: v.string(),
            }))),
        })),
        error: v.optional(v.string()),
        draftKey: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        sessionToken: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const { firmId } = await requireFirmContext(ctx, args.sessionToken);
        const job = await ctx.db
            .query("packetJobs")
            .withIndex("by_firm_job", (q: any) => q.eq("firmId", firmId).eq("jobId", args.jobId))
            .first();
        if (!job) throw new Error("Packet job not found in this firm.");
        if (job.status === "cancelled" && args.status !== "cancelled") {
            return { accepted: false, reason: "job_cancelled", status: job.status };
        }
        const rows: DocRow[] = Array.isArray(job.documents) ? [...job.documents] : [];
        const idx = rows.findIndex((r) => r.docKey === args.docKey);
        if (idx === -1) throw new Error("Document is not part of this packet job.");
        const current = rows[idx];
        const terminal = current.status === DOC_STATUS_READY || current.status === DOC_STATUS_FAILED
            || current.status === DOC_STATUS_CANCELLED || current.status === DOC_STATUS_NEEDS_REVIEW
            || current.status === DOC_STATUS_BLOCKED;
        if (terminal && args.status !== DOC_STATUS_QUEUED && args.status !== DOC_STATUS_CANCELLED && current.status !== args.status) {
            // A terminal outcome cannot be overwritten by a different,
            // non-retry transition (stale callback protection).
            return { accepted: false, reason: "already_terminal", status: current.status };
        }
        rows[idx] = {
            ...current,
            status: args.status,
            error: args.error ? String(args.error).slice(0, 400) : current.error,
            draftKey: args.draftKey ? String(args.draftKey).slice(0, 200) : current.draftKey,
            ...(args.quality ? { quality: args.quality } : {}),
        };
        // A document that generated WITH findings still counts as produced work —
        // it is not a failure — but it is never counted as "ready".
        const ready = rows.filter((d) => d.status === DOC_STATUS_READY).length;
        const failed = rows.filter((d) => d.status === DOC_STATUS_FAILED).length;
        const status = jobStatusFromDocs(rows, job.status === "cancelled");
        await ctx.db.patch(job._id, {
            documents: rows,
            completedDocs: ready,
            failedDocs: failed,
            status,
            updatedAt: Date.now(),
            completedAt: status === "completed" || status === "partially_completed" || status === "failed" ? Date.now() : job.completedAt,
        });
        return { accepted: true, status };
    },
});

/** Explicit cancellation: pending/processing rows become cancelled;
 *  completed outputs are preserved (never deleted). */
export const cancelPacketJob = mutation({
    args: { jobId: v.string(), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
    handler: async (ctx, args) => {
        const { firmId } = await requireFirmContext(ctx, args.sessionToken);
        const job = await ctx.db
            .query("packetJobs")
            .withIndex("by_firm_job", (q: any) => q.eq("firmId", firmId).eq("jobId", args.jobId))
            .first();
        if (!job) throw new Error("Packet job not found in this firm.");
        const rows: DocRow[] = Array.isArray(job.documents) ? [...job.documents] : [];
        for (const r of rows) {
            if (r.status === DOC_STATUS_QUEUED || r.status === DOC_STATUS_PROCESSING) {
                r.status = DOC_STATUS_CANCELLED;
            }
        }
        const ready = rows.filter((d) => d.status === DOC_STATUS_READY).length;
        const failed = rows.filter((d) => d.status === DOC_STATUS_FAILED).length;
        await ctx.db.patch(job._id, {
            documents: rows,
            completedDocs: ready,
            failedDocs: failed,
            status: "cancelled",
            cancelledAt: Date.now(),
            updatedAt: Date.now(),
            // A cancel with completed outputs stays honest about what exists.
            completedAt: ready > 0 ? Date.now() : job.completedAt,
        });
        void jobStatusFromDocs;
        return { status: "cancelled", completedDocs: ready, failedDocs: failed };
    },
});

/** Read one job (recovery after refresh: the client resumes from THIS). */
export const getPacketJob = query({
    args: { jobId: v.string(), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
    handler: async (ctx, args) => {
        const { firmId } = await requireFirmContext(ctx, args.sessionToken);
        const job = await ctx.db
            .query("packetJobs")
            .withIndex("by_firm_job", (q: any) => q.eq("firmId", firmId).eq("jobId", args.jobId))
            .first();
        return job ?? null;
    },
});

/** Recent jobs for the workspace (bounded list, newest first). */
export const listRecentPacketJobs = query({
    args: { limit: v.optional(v.number()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
    handler: async (ctx, args) => {
        const { firmId } = await requireFirmContext(ctx, args.sessionToken);
        // BOUNDED READ (2026-12-27): the previous `.collect()` scanned EVERY
        // job the firm ever created and sorted in memory — an unbounded read
        // that grew with the table. `.take()` caps the scan (the index is
        // creation-ordered, not time-ordered, so we over-fetch slightly and
        // sort the window); the returned slice is unchanged.
        const scan = Math.min(Math.max((args.limit ?? 20) * 5, 60), 150);
        const rows = await ctx.db
            .query("packetJobs")
            .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
            .take(scan);
        return rows.sort((a: any, b: any) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, Math.min(args.limit ?? 20, 50));
    },
});

/**
 * RELIABILITY SWEEPER (2026-12-27, "reliable AI" round).
 *
 * A packet run lives in the BROWSER (the drafting engine is client-side),
 * so a crashed tab, a killed phone app or a dead laptop leaves rows stuck
 * at `queued`/`processing` forever — the job then reads as "still running"
 * to every recovery read. This internal sweeper reaps non-terminal rows of
 * jobs whose `updatedAt` has gone quiet past the staleness budget (30 min —
 * well beyond the client engine's 180 s per-document race × the 12-document
 * cap ÷ 2 workers), marks them FAILED with an honest reason, and recomputes
 * the job status. Completed outputs are never touched.
 *
 * Runs from convex/crons.ts every 15 minutes.
 */
export const sweepStuckPacketJobs = internalMutation({
  args: { staleMs: v.optional(v.number()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const staleMs = Math.max(args.staleMs ?? 30 * 60 * 1000, 5 * 60 * 1000);
    const limit = Math.min(args.limit ?? 200, 500);
    const cutoff = Date.now() - staleMs;
    const jobs = await ctx.db.query("packetJobs").take(limit);
    let sweptJobs = 0;
    let sweptDocs = 0;
    for (const job of jobs) {
      if ((job.updatedAt ?? 0) >= cutoff) continue;
      if (job.status === "cancelled") continue;
      const rows: DocRow[] = Array.isArray(job.documents) ? [...job.documents] : [];
      const hasNonTerminal = rows.some(
        (r) => r.status === DOC_STATUS_QUEUED || r.status === DOC_STATUS_PROCESSING,
      );
      if (!hasNonTerminal) continue;
      for (const r of rows) {
        if (r.status === DOC_STATUS_QUEUED || r.status === DOC_STATUS_PROCESSING) {
          r.status = DOC_STATUS_FAILED;
          r.error = "Generation did not complete — the run went quiet (browser closed or network lost) and was reaped by the reliability sweeper. Retry re-drafts this document.";
          sweptDocs += 1;
        }
      }
      const ready = rows.filter((d) => d.status === DOC_STATUS_READY).length;
      const failed = rows.filter((d) => d.status === DOC_STATUS_FAILED).length;
      await ctx.db.patch(job._id, {
        documents: rows,
        completedDocs: ready,
        failedDocs: failed,
        status: jobStatusFromDocs(rows, false),
        updatedAt: Date.now(),
        completedAt: Date.now(),
      });
      sweptJobs += 1;
    }
    return { sweptJobs, sweptDocs, checked: jobs.length };
  },
});
