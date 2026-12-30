/**
 * packetJobEngine — the controlled client engine for packet generation
 * (resource-control round, 2026-12-27).
 *
 * ONE engine for the whole app, not one pool per card:
 *   • GLOBAL 2-WORKER LIMIT — p-limit(2) at module scope. Two cards, a retry
 *     and a "Draft all" can never stack more than two concurrent drafting
 *     pipelines, no matter how many packets are on screen.
 *   • IN-FLIGHT DEDUPE — one promise per draft session key, so repeated
 *     clicks / double renders share work instead of duplicating it.
 *   • HARD TIMEOUT — every pipeline call is raced against a 180s budget
 *     (the same budget the editor path uses). A hung action can no longer
 *     pin a document row at "Drafting…" forever.
 *   • CANCELLATION — a job id can be cancelled; queued work stops at the
 *     next boundary, in-flight work finishes or fails honestly, completed
 *     outputs are preserved.
 *   • JOB LEDGER (Convex packetJobs) — get-or-create is idempotent on
 *     (firmId, jobId); outcomes are recorded fire-and-forget so ledger
 *     failures can never break drafting. The ledger never carries document
 *     content — metadata only.
 */

import pLimit from 'p-limit';

/** The app-wide drafting concurrency budget. TWO workers, everywhere. */
export const PACKET_CONCURRENCY = 2;
/** Hard per-document generation budget (matches the editor's 180s race). */
export const PACKET_DOC_TIMEOUT_MS = 180_000;

const limit = pLimit(PACKET_CONCURRENCY);

/** Tracks how many pipeline calls are queued/running right now (telemetry
 *  + tests). Never grows unboundedly: it is a counter, not a list. */
let outstanding = 0;
export function outstandingPacketWork(): number {
    return outstanding;
}

/** In-flight dedupe: draft session key → shared promise. */
const inFlight = new Map<string, Promise<unknown>>();

export interface PacketDraftOutcome {
    status: 'ready' | 'error' | 'blocked' | 'opened';
    hadContent?: boolean;
    error?: string;
}

export class PacketJobCancelledError extends Error {
    constructor(message = 'Packet generation was cancelled.') {
        super(message);
        this.name = 'PacketJobCancelledError';
    }
}

// ─── Cancellation registry ───────────────────────────────────────────────────

const cancelledJobs = new Set<string>();
/** Bound on the cancellation registry (bounded-registry round, 2026-12-27).
 *  Entries are removed by an explicit retry re-arm (restorePacketJob); this
 *  cap guarantees the Set cannot grow without limit even when jobs are
 *  cancelled and never retried. FIFO — the OLDEST cancel marks go first. */
const MAX_CANCELLED_REGISTRY = 200;

export function cancelPacketJobLocal(jobId: string): void {
    cancelledJobs.add(jobId);
    if (cancelledJobs.size > MAX_CANCELLED_REGISTRY) {
        // Set iteration is insertion-ordered: the first entries are the oldest.
        for (const key of cancelledJobs) {
            if (cancelledJobs.size <= MAX_CANCELLED_REGISTRY) break;
            cancelledJobs.delete(key);
        }
    }
}

export function isPacketJobCancelled(jobId?: string | null): boolean {
    return !!jobId && cancelledJobs.has(jobId);
}

export function restorePacketJob(jobId: string): void {
    cancelledJobs.delete(jobId);
}

// ─── The one drafting entry point ────────────────────────────────────────────

/**
 * Run one packet-document draft under the global engine.
 *  - `jobId` ties the run to a packet job (cancellation scope).
 *  - `draftKey` is the dedupe key (one shared promise per document).
 *  - `work` is the actual generation+persist callable (AloaChat supplies it).
 * Repeated calls with the same draftKey while a run is live share that run.
 */
export function runPacketDocDraft<T>(
    jobId: string | null,
    draftKey: string,
    work: () => Promise<T>,
): Promise<T> {
    const existing = inFlight.get(draftKey);
    if (existing) return existing as Promise<T>;
    if (isPacketJobCancelled(jobId)) return Promise.reject(new PacketJobCancelledError());

    let runRef: Promise<T> | null = null;
    runRef = (async (): Promise<T> => {
        outstanding += 1;
        try {
            return await limit(async () => {
                if (isPacketJobCancelled(jobId)) throw new PacketJobCancelledError();
                let timer: ReturnType<typeof setTimeout> | null = null;
                try {
                    const timeout = new Promise<never>((_, reject) => {
                        timer = setTimeout(
                            () => reject(new Error('Drafting timed out after 180s — the document can be retried without affecting the others.')),
                            PACKET_DOC_TIMEOUT_MS,
                        );
                    });
                    return await Promise.race([work(), timeout]);
                } finally {
                    if (timer) clearTimeout(timer);
                }
            });
        } finally {
            outstanding -= 1;
            // Delete only when the settled promise is still the registered one
            // (a retry may have replaced it).
            if (runRef && inFlight.get(draftKey) === runRef) inFlight.delete(draftKey);
        }
    })();
    inFlight.set(draftKey, runRef);
    return runRef;
}

/** Test/ops visibility: how many documents are queued+running. */
export function activePacketDraftKeys(): number {
    return inFlight.size;
}

// ─── Convex job ledger bridge (fire-and-forget, never breaks drafting) ──────

export interface PacketJobLedger {
    getOrCreate: (args: { jobId: string; jobTitle?: string; product?: string; documents: Array<{ docKey?: string; name: string }> }) => Promise<any>;
    recordDoc: (args: {
        jobId: string; docKey: string;
        status: 'ready' | 'failed' | 'processing' | 'queued' | 'cancelled' | 'needs_review' | 'blocked';
        error?: string; draftKey?: string;
        /** PHASE D: the quality outcome, so the findings reach the lawyer. */
        quality?: { score?: number; summary?: string; findings?: Array<{ severity: string; message: string }> };
    }) => Promise<any>;
    cancel: (jobId: string) => Promise<any>;
    get: (jobId: string) => Promise<any>;
}

interface LedgerDeps {
    getOrCreatePacketJob: (args: any) => Promise<any>;
    recordPacketDocOutcome: (args: any) => Promise<any>;
    cancelPacketJob: (args: any) => Promise<any>;
    getPacketJob: (args: any) => Promise<any>;
    sessionToken?: string | null;
}

export function createPacketJobLedger(deps: LedgerDeps): PacketJobLedger {
    const token = { sessionToken: deps.sessionToken ?? undefined };
    return {
        async getOrCreate(args) {
            try {
                return await deps.getOrCreatePacketJob({ ...args, ...token });
            } catch (err) {
                console.warn('[packetJobEngine] job ledger get-or-create failed (non-fatal):', (err as Error)?.message);
                return null;
            }
        },
        async recordDoc(args) {
            try {
                return await deps.recordPacketDocOutcome({ ...args, ...token });
            } catch (err) {
                console.warn('[packetJobEngine] job ledger record failed (non-fatal):', (err as Error)?.message);
                return null;
            }
        },
        async cancel(jobId) {
            try {
                return await deps.cancelPacketJob({ jobId, ...token });
            } catch (err) {
                console.warn('[packetJobEngine] job ledger cancel failed (non-fatal):', (err as Error)?.message);
                return null;
            }
        },
        async get(jobId) {
            try {
                return await deps.getPacketJob({ jobId, ...token });
            } catch (err) {
                console.warn('[packetJobEngine] job ledger read failed (non-fatal):', (err as Error)?.message);
                return null;
            }
        },
    };
}

/** Derive a stable server-side job id from a packet's client identity. */
export function packetJobServerId(packet: { jobId?: string; jobTitle?: string; createdAt?: string }): string {
    const rawJobId = (packet.jobId || '').trim();
    const raw = rawJobId || (packet.jobTitle || '').trim() || 'packet';
    const sanitised = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    return sanitised || 'packet';
}

/** Per-document stable key inside a packet job (mirrors the draft key's
 *  identity so ledger rows and draft sessions correspond 1:1). */
export function packetDocLedgerKey(packet: any, docIndex: number): string {
    const doc = packet?.documents?.[docIndex];
    const name = String(doc?.name || `doc-${docIndex}`)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
    return name || `doc-${docIndex}`;
}
