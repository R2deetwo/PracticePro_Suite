/**
 * useOfflineQueue — the durable offline mutation queue.
 *
 * BUILT ON, NOT REPLACED: this is the same registry-driven queue the app has
 * used since Task 62 (single-flight replay lock, merge-back, R16 fresh-bearer
 * injection, trust-ledger idempotency keys). The Offline-First round upgraded
 * its FOUNDATION and its FAILURE BEHAVIOUR:
 *
 *   1. DURABLE STORAGE — items persist to IndexedDB (`practicepro_local`,
 *      localDatabase.ts) with a localStorage mirror. localStorage alone is a
 *      ~5MB store that silently swallows writes when full; a queued trust
 *      transaction must survive storage pressure and app restarts. If
 *      IndexedDB is unavailable the localStorage path still works.
 *   2. OPERATION STATES — saved locally → waiting → synchronizing →
 *      synchronized / failed (retry scheduled) / failed (needs sign-in) /
 *      dead-letter (needs attention) / conflict (needs review). Nothing is
 *      ever silently dropped: the old "validation error → drop with toast"
 *      path now parks the item in the dead-letter review instead.
 *   3. BACKOFF — replay failures schedule exponential retries (30s → 10m
 *      ceiling); 8 attempts dead-letter an item for explicit user action.
 *   4. EXPIRED SESSIONS — an unauthenticated replay error parks the item
 *      (requiresAuth) instead of burning attempts; signing in again resumes
 *      the replay. It is never dropped and never dead-lettered for auth.
 *   5. CONFLICTS — a queued updateItem replays only if the server row has
 *      not been written since the local edit was made. A concurrent server
 *      write parks BOTH versions (localBefore + localEdit + serverAfter) in
 *      the conflict store for a human decision — a newer server record is
 *      never silently overwritten by an older local copy.
 *   6. CREDENTIAL HYGIENE — queue args pass through sanitizeQueueArgs at
 *      QUEUE time; no bearer/session credential ever rests on disk. Replay
 *      injects the CURRENT bearer at send time (R16, unchanged).
 *   7. CROSS-TAB SAFETY — replay takes a Web Locks lock when available so
 *      two tabs can never double-execute the same queue (the in-tab
 *      single-flight lock is unchanged).
 *
 * Registered mutations (extend the registry below to add more):
 *   - createItem            (api.myFunctions.createItem)
 *   - updateItem            (api.myFunctions.updateItem)
 *   - deleteItem            (api.myFunctions.deleteItem)
 *   - addLedgerEntry        (api.sentry.addLedgerEntry)            — Atrium ledger
 *   - markChargeAsPaid      (api.sentry.markChargeAsPaid)          — service charge mark-paid
 *   - recordTrustTransaction (api.trustAccount.recordTrustTransaction) — trust deposit/withdrawal
 *   - createTask            (api.myFunctions.createTask)           — task creation
 *   - updateTask            (api.myFunctions.updateTask)           — task edits
 *   - updateTaskStatus      (api.myFunctions.updateTaskStatus)     — task status changes
 *   - createMaintenanceTicket (api.portals.createMaintenanceTicket) — tenant maintenance ticket
 *   - cancelMaintenanceTicket (api.portals.cancelMaintenanceTicket) — tenant ticket cancellation
 *   - collectRentPayment    (api.sentry.collectRentPayment)        — atomic rent collection
 *   - settleUnitPeriods     (api.sentry.settleUnitPeriods)         — historical period settlement
 *
 * USAGE — new API (any registered mutation):
 *   const { queueMutation, isOnline } = useOfflineQueue();
 *
 *   const handleCollect = async () => {
 *     if (!isOnline) {
 *       queueMutation({
 *         mutationName: 'addLedgerEntry',
 *         args: { firmId, propertyId, amount, type: 'rent', ... },
 *         label: 'Rent collection — 12 Marina Rd',
 *       });
 *       addToast('Saved offline. Will sync when you reconnect.', { type: 'info' });
 *       return;
 *     }
 *     await addLedgerEntry({ ... });
 *   };
 *
 * USAGE — legacy API (still supported, maps to createItem; used by MatterForm.tsx):
 *   queueMutation({
 *     table: 'matters',
 *     data: matterData,
 *     itemName: 'Matter',
 *     userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
 *   });
 *
 * Queue replay triggers: the 'online' event (2s grace for the Convex
 * WebSocket), a 30-second tick, window re-visibility, sign-in recovery, and
 * the status pill's "Sync now".
 */

import { useEffect, useRef, useCallback } from 'react';
import { useMutation, useConvex } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { useUI } from '../contexts/UIContext';
import { isManualSync } from '../services/offline/syncPreferences';
import { startProgressTask } from '../utils/setupProgress';
import { useAuth } from "../contexts/AuthContext";
import {
    getAllQueueItems,
    putQueueItem,
    putQueueItems,
    deleteQueueItem,
    deleteQueueItems,
    putConflict,
    getAllConflicts,
    deleteConflict,
    localDatabaseBackend,
    type QueueRecord,
    type ConflictRecord,
} from '../services/offline/localDatabase';
import {
    listPendingUploads, shouldDeferForPendingParent,
    uploadStagedDocumentOnce, resumeInterruptedUploads,
} from '../services/offline/offlineDocuments';
import { getOfflineDocument as _getStagedDocument } from '../services/offline/localDatabase';
import {
    sanitizeQueueArgs,
    classifyReplayError,
    nextBackoffMs,
    shouldDeadLetter,
    isReplayableStatus,
    isConcurrentServerWrite,
    toEpochMs,
    dependencyVerdict,
    orderReplayable,
    type QueueStatus,
} from '../services/offline/syncPolicy';

const QUEUE_KEY = 'practicepro_offline_queue';

// PASS 2 §5 (top-bar sync pill): the queue's "last synced" timestamp —
// written when a replay flushes items successfully AND when the app
// (re)connects with an empty queue (everything is live-synced through
// Convex at that point). Read by the top-bar status pill's popover.
const LAST_SYNCED_KEY = 'practicepro_last_synced_at';

/** Milliseconds since epoch of the last confirmed sync, or null. */
export function getLastSyncedAt(): number | null {
    try {
        const raw = localStorage.getItem(LAST_SYNCED_KEY);
        if (!raw) return null;
        const n = parseInt(raw, 10);
        return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
        return null;
    }
}

/** Record "everything is synced" — call after a successful flush or on
 *  (re)connect with an empty queue. */
export function markSyncedAt(now = Date.now()): void {
    try {
        localStorage.setItem(LAST_SYNCED_KEY, String(now));
    } catch {
        // storage unavailable — the pill simply falls back to no timestamp
    }
}

// ─── Queue storage: mirror + durable ───────────────────────────────────────

// All mutations this hook knows how to replay.
// Add new entries here when extending offline coverage to new flows.
/**
 * IDEMPOTENCY-SAFE MUTATIONS (Part D4): server functions that dedupe on
 * `idempotencyKey` (recordTrustTransaction: a trust ledger row;
 * collectRentPayment: the M6 atomic rent collection). Replay carries a stable
 * key for these so a mid-replay reload or a reconnect can never double-book.
 * Add a name here ONLY when the server function rejects a repeated key by
 * returning the original transaction (never when it would silently double-apply).
 */
const IDEMPOTENCY_SAFE_MUTATIONS = new Set<string>([
    'recordTrustTransaction',
    'collectRentPayment',
    // Vega court process (2027-01-02): the server dedupes creates on idempotencyKey
    'recordApplication',
    'recordCourtOrder',
    'recordFeeEntry',
]);

/**
 * REVISION-CHECKED MUTATIONS (Part E2): server functions that refuse to
 * overwrite a newer row when the caller states `expectedUpdatedAt`. Replay
 * passes the queue row's `baseUpdatedAt` for these; add a name ONLY when the
 * server function runs the equivalent check (see convex/taskRevision.ts).
 */
const REVISION_CHECKED_MUTATIONS = new Set<string>(['updateItem', 'updateTask', 'updateTaskStatus']);

const MUTATION_NAMES = [
    'createItem',
    'updateItem',
    'deleteItem',
    'addLedgerEntry',
    'markChargeAsPaid',
    'recordTrustTransaction',
    // ROUND B (M6): atomic rent collection — receipt number + property
    // history + rent/mgmt-fee ledger entries in ONE server transaction,
    // deduped by idempotencyKey (a reconnect replay can never double-book).
    'collectRentPayment',
    // Tier-2 mutations:
    'createTask',           // useTasks.ts — task creation in the field
    'updateTask',           // useTasks.ts — task edits
    'updateTaskStatus',     // useTasks.ts — status changes (mobile field use)
    'createMaintenanceTicket',  // portals.ts — tenant submitting a maintenance ticket
    'cancelMaintenanceTicket',   // portals.ts — tenant cancelling their own ticket
    'settleUnitPeriods',         // sentry.ts — OnboardUnitLedgerModal historical period settlement
    // Vega court process (Offline-First Stages 3–6, 2027-01-02): every create
    // below dedupes on idempotencyKey server-side; every status update carries
    // a fromStatus stale-state guard — a replay can never double-record or
    // overwrite a concurrent transition.
    'recordApplication',         // applications.ts — court application recorded in the field
    'updateApplicationStatus',   // applications.ts — status transitions
    'recordCourtOrder',          // courtOrders.ts — court order (composed deadline)
    'updateOrderStatus',         // courtOrders.ts — order status transitions
    'recordFeeEntry',            // fees.ts — fee recorded in the field
    'markFeeEntryPaid',          // fees.ts — settlement (refuses an already-paid entry)
    // Vega matter lifecycle (2027-01-02): state-machine guarded server-side (the
    // transition graph, already-closed/active returns, already-archived refusal).
    'closeMatter',               // matterLifecycle.ts
    'reopenMatter',              // matterLifecycle.ts
    'archiveMatter',            // matterLifecycle.ts
    'restoreMatter',            // matterLifecycle.ts
] as const;
type MutationName = (typeof MUTATION_NAMES)[number];

/** The full queue row (durable superset of the legacy localStorage item). */
export interface QueuedMutation extends QueueRecord {}

// Polymorphic input — new shape OR legacy shape (auto-detected at queue time).
type QueueInput =
    | {
        mutationName: MutationName;
        args: Record<string, any>;
        label: string;
        /** Conflict-detection metadata (queued updates of consequential rows). */
        baseUpdatedAt?: number;
        localBefore?: unknown;
        /** Replay waits for this queue item to be done first (Part D2). */
        dependsOn?: string;
        /** Stable idempotency key for consequential operations (Part D4). */
        idempotencyKey?: string;
      }
    | { table: string; data: any; itemName: string; userEmail?: string; sessionToken?: string | null };

function makeId(): string {
    return `offline_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ─── Legacy localStorage queue (fallback + migration source) ───────────────

function readLegacyQueue(): QueuedMutation[] {
    try {
        const stored = localStorage.getItem(QUEUE_KEY);
        if (!stored) return [];
        const parsed = JSON.parse(stored);
        if (!Array.isArray(parsed)) return [];
        // Migrate legacy entries (table/data/itemName shape) to the new shape
        // so old queued items still replay after the upgrade. The NEW
        // op-state fields (status/attempts/requiresAuth/…) ride through
        // untouched — the durable queue must never lose them in a mirror.
        return parsed.map((item: any): QueuedMutation => {
            if (item.mutationName) {
                return {
                    id: item.id,
                    timestamp: item.timestamp,
                    mutationName: item.mutationName,
                    args: item.args ?? {},
                    label: item.label ?? item.mutationName,
                    status: item.status ?? 'pending',
                    attempts: item.attempts ?? 0,
                    nextAttemptAt: item.nextAttemptAt,
                    lastError: item.lastError,
                    requiresAuth: item.requiresAuth === true ? true : undefined,
                    baseUpdatedAt: item.baseUpdatedAt,
                    localBefore: item.localBefore,
                    doneAt: item.doneAt,
                };
            }
            // Legacy shape: { table, data, itemName, userEmail }
            return {
                id: item.id,
                timestamp: item.timestamp,
                mutationName: 'createItem',
                args: {
                    table: item.table,
                    data: item.data,
                    userEmail: item.userEmail,
                },
                label: item.itemName || item.table || 'Item',
                status: 'pending',
                attempts: 0,
            };
        });
    } catch {
        return [];
    }
}

function writeLegacyQueue(queue: QueuedMutation[]) {
    try {
        if (queue.length === 0) {
            localStorage.removeItem(QUEUE_KEY);
        } else {
            localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
        }
    } catch {
        // localStorage might be full or unavailable — the IDB copy above is
        // the durable source; this mirror is best-effort.
    }
}

// ─── Module-level queue state (shared by every hook instance) ──────────────

/**
 * In-memory mirror of the queue, shared module-wide. Loaded from IndexedDB
 * (with legacy adoption) on first use; every read that must be synchronous
 * (status pill polls) reads this. `null` = not yet hydrated.
 */
let queueMirror: QueuedMutation[] | null = null;
let hydratePromise: Promise<void> | null = null;

/**
 * Conflict resolver — registered by DataProvider (always mounted) so the
 * replay loop can read the CURRENT server-known row for conflict detection
 * without importing the data layer (no circular dependency).
 */
type ConflictResolver = (table: string, id: string) => { updatedAt?: number; _updatedAt?: number } | null;
let conflictResolver: ConflictResolver | null = null;
export function registerConflictResolver(fn: ConflictResolver | null): void {
    conflictResolver = fn;
}

/**
 * Own-replay windows (conflict self-recognition): rows we successfully
 * replayed in THIS session, so a second queued edit of the same row does not
 * self-conflict against our own just-landed server write. Keyed
 * `${table}:${id}` → most recent replay time. Capped to bound memory.
 */
const ownReplayWindows = new Map<string, number>();
function noteOwnReplay(table: string, id: string): void {
    if (ownReplayWindows.size > 200) {
        // trim the oldest entries (insertion-ordered Map)
        const excess = ownReplayWindows.size - 150;
        let dropped = 0;
        for (const key of ownReplayWindows.keys()) {
            if (dropped++ >= excess) break;
            ownReplayWindows.delete(key);
        }
    }
    ownReplayWindows.set(`${table}:${id}`, Date.now());
}

function readQueue(): QueuedMutation[] {
    // Synchronous view: the hydrated mirror, or the legacy store before
    // hydration completes (first milliseconds after a cold boot).
    if (queueMirror) return queueMirror;
    return readLegacyQueue();
}

/**
 * Hydrate the durable queue: IndexedDB is the master; legacy localStorage
 * items not yet in IDB are adopted (they were queued before this upgrade or
 * while IDB was unavailable). Runs once per session.
 */
async function hydrateQueue(): Promise<void> {
    if (localDatabaseBackend() !== 'indexeddb') {
        queueMirror = readLegacyQueue();
        return;
    }
    let idbItems: QueuedMutation[] = [];
    try {
        idbItems = (await getAllQueueItems()) as QueuedMutation[];
    } catch {
        idbItems = [];
    }
    const legacy = readLegacyQueue();
    const byId = new Map<string, QueuedMutation>();
    for (const item of idbItems) byId.set(item.id, item);
    for (const item of legacy) {
        if (!byId.has(item.id)) byId.set(item.id, item); // adopt legacy-only items
    }
    // Purge long-done rows (synchronized items kept briefly for dedup).
    const now = Date.now();
    const merged = [...byId.values()].filter((i) => !(i.status === 'done' && i.doneAt && now - i.doneAt > 3600_000));
    queueMirror = merged;
    // Persist the merged view durably + refresh the legacy mirror.
    try {
        await putQueueItems(merged.filter((i) => i.status !== 'done'));
        const idbIds = new Set(idbItems.map((i) => i.id));
        const adopted = merged.filter((i) => !idbIds.has(i.id) && i.status !== 'done');
        for (const item of adopted) await putQueueItem(item);
    } catch { /* IDB write failed — mirror still serves this session */ }
    writeLegacyQueue(merged.filter((i) => i.status !== 'done'));
}

function ensureQueueLoaded(): Promise<void> {
    if (!hydratePromise) {
        hydratePromise = hydrateQueue().catch(() => { /* mirror falls back to legacy */ });
    }
    return hydratePromise;
}

/**
 * Persist a new queue view: in-memory mirror (sync readers) + IndexedDB
 * (durable, upsert-only so a concurrent tab's rows are never resurrected or
 * erased by this write) + legacy localStorage mirror.
 */
async function persistQueue(queue: QueuedMutation[]): Promise<void> {
    queueMirror = queue;
    if (localDatabaseBackend() === 'indexeddb') {
        try {
            await putQueueItems(queue.filter((i) => i.status !== 'done'));
        } catch { /* legacy mirror below still holds this session's view */ }
    }
    writeLegacyQueue(queue.filter((i) => i.status !== 'done'));
}

/** Explicit single-item removal (delete in BOTH stores — no resurrection). */
async function removeQueueItem(id: string): Promise<void> {
    if (queueMirror) queueMirror = queueMirror.filter((i) => i.id !== id);
    if (localDatabaseBackend() === 'indexeddb') {
        try { await deleteQueueItem(id); } catch { /* best effort */ }
    }
    // Remove from the legacy mirror too (filter the stored array).
    try {
        const legacy = readLegacyQueue().filter((i) => i.id !== id);
        writeLegacyQueue(legacy);
    } catch { /* best effort */ }
}

/** Current number of locally-queued mutations (cheap synchronous read). */
export function getOfflineQueueLength(): number {
    return readQueue().filter((i) => i.status !== 'done').length;
}

/** Synchronous snapshot of the still-pending queue (the durable mirror) — for
 *  dependency lookup at queue time (Part D2). Callers must not mutate it. */
export function getPendingQueueSnapshot(): QueuedMutation[] {
    return readQueue().filter((i) => i.status !== 'done');
}

export interface QueueStats {
    /** saved locally / waiting / retrying — the normal pipeline. */
    pending: number;
    /** blocked on an expired session until the user signs in again. */
    requiresAuth: number;
    /** dead-letter review (permanent or exhausted retries). */
    dead: number;
    /** concurrent server writes awaiting a human decision. */
    conflicts: number;
}

/** Aggregate op-state counts for the status pill (synchronous read). */
export function getQueueStats(): QueueStats {
    const items = readQueue().filter((i) => i.status !== 'done');
    const stats: QueueStats = { pending: 0, requiresAuth: 0, dead: 0, conflicts: 0 };
    for (const item of items) {
        if (item.status === 'dead') stats.dead++;
        else if (item.status === 'conflict') stats.conflicts++;
        else if (item.requiresAuth) stats.requiresAuth++;
        else stats.pending++;
    }
    return stats;
}

/** Dead-letter + conflict rows for review UIs (async — reads the mirror). */
export async function getReviewItems(): Promise<{ dead: QueuedMutation[]; conflicts: ConflictRecord[] }> {
    await ensureQueueLoaded();
    const items = readQueue().filter((i) => i.status === 'dead');
    let conflicts: ConflictRecord[] = [];
    try {
        conflicts = localDatabaseBackend() === 'indexeddb' ? await getAllConflicts() : [];
    } catch { conflicts = []; }
    return { dead: items, conflicts };
}

/** User decision on a dead-lettered item: retry it now. */
export async function retryDeadItem(id: string): Promise<void> {
    await ensureQueueLoaded();
    const queue = readQueue();
    const item = queue.find((i) => i.id === id && i.status === 'dead');
    if (!item) return;
    await persistQueue(queue.map((i) => (i.id === id
        ? { ...i, status: 'pending' as QueueStatus, attempts: 0, nextAttemptAt: undefined, lastError: undefined, requiresAuth: false }
        : i)));
}

/** User decision on a dead-lettered item: discard it (explicit, never silent). */
export async function discardQueueItem(id: string): Promise<void> {
    await ensureQueueLoaded();
    const queue = readQueue();
    if (queue.some((i) => i.id === id)) {
        await persistQueue(queue.filter((i) => i.id !== id));
    }
    await removeQueueItem(id);
}

/** Conflict decision: apply MY version (replay the local edit on top). */
export async function resolveConflictApplyMine(conflictId: string): Promise<void> {
    await ensureQueueLoaded();
    const conflicts = localDatabaseBackend() === 'indexeddb' ? await getAllConflicts().catch(() => []) : [];
    const conflict = conflicts.find((c) => c.id === conflictId);
    if (!conflict) return;
    const queue = readQueue();
    const item = queue.find((i) => i.id === conflict.queueItemId);
    if (item) {
        // Fresh edit time + the server row's updatedAt as the new conflict
        // base: my edit now replays ON TOP of their version (which remains
        // preserved inside the conflict record we are about to delete).
        await persistQueue(queue.map((i) => (i.id === conflict.queueItemId
            ? { ...i, status: 'pending' as QueueStatus, timestamp: Date.now(), baseUpdatedAt: toEpochMs((conflict.serverAfter as any)?.updatedAt), requiresAuth: false }
            : i)));
    }
    if (localDatabaseBackend() === 'indexeddb') {
        try { await deleteConflict(conflictId); } catch { /* best effort */ }
    }
}

/** Conflict decision: keep THEIR version (discard my offline edit). */
export async function resolveConflictKeepTheirs(conflictId: string): Promise<void> {
    await ensureQueueLoaded();
    const conflicts = localDatabaseBackend() === 'indexeddb' ? await getAllConflicts().catch(() => []) : [];
    const conflict = conflicts.find((c) => c.id === conflictId);
    if (conflict) {
        const queue = readQueue();
        if (queue.some((i) => i.id === conflict.queueItemId)) {
            await persistQueue(queue.filter((i) => i.id !== conflict.queueItemId));
        }
        await removeQueueItem(conflict.queueItemId);
        if (localDatabaseBackend() === 'indexeddb') {
            try { await deleteConflict(conflictId); } catch { /* best effort */ }
        }
    }
}

// Classify errors: network errors keep retrying; validation/logic errors
// will never succeed so they dead-letter for review; auth errors park the
// item until sign-in. (The classifier lives in syncPolicy — pure + tested.)

// TASK 62: module-level single-flight lock. Multiple instances of this hook
// are mounted at once (DataProvider is always mounted + screen-level
// adopters), and each used to run its own replay loop — two concurrent
// replays read the same queue and DOUBLE-EXECUTED every queued mutation.
// In a trust-accounting app that is a data-integrity bug, not a nuisance.
let globalReplayLock = false;
// Reachability back-off: at most one deferred replay while the backend is unreachable.
let unreachableRetryTimer: ReturnType<typeof setTimeout> | null = null;

// Cross-tab lock (Web Locks API when available): two TABS replaying the
// same durable queue would double-execute consequential mutations. The
// lock is best-effort — browsers without navigator.locks fall back to the
// per-tab single-flight lock only (same behaviour as before this round).
async function runWithCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
    const locks = (typeof navigator !== 'undefined' ? (navigator as any).locks : null) as LockManager | null;
    if (locks?.request) {
        return locks.request('practicepro_offline_queue_replay', fn);
    }
    return fn();
}

export function useOfflineQueue() {
    const { isOnline, addToast } = useUI();
    const convex = useConvex();
    // R16 strict identity: queued mutations may replay long after they were
    // created — the queued args can hold a stale (or missing) session token.
    // At replay time we overwrite it with the CURRENT bearer so identity is
    // always freshly verified.
    const { bearerToken, currentUser } = useAuth();

    // Mutation registry — one useMutation per registered name.
    // These are stable refs from Convex (memoized), so the `mutations` object
    // identity changes per render but the underlying function refs do not.
    const createItemMutation = useMutation(api.myFunctions.createItem);
    const updateItemMutation = useMutation(api.myFunctions.updateItem);
    const deleteItemMutation = useMutation(api.myFunctions.deleteItem);
    const addLedgerEntryMutation = useMutation(api.sentry.addLedgerEntry);
    const markChargeAsPaidMutation = useMutation(api.sentry.markChargeAsPaid);
    const recordTrustTransactionMutation = useMutation(api.trustAccount.recordTrustTransaction);
    // ROUND B (M6):
    const collectRentPaymentMutation = useMutation(api.sentry.collectRentPayment);
    // Tier-2 mutations:
    const createTaskMutation = useMutation(api.myFunctions.createTask);
    const updateTaskMutation = useMutation(api.myFunctions.updateTask);
    const updateTaskStatusMutation = useMutation(api.myFunctions.updateTaskStatus);
    const createMaintenanceTicketMutation = useMutation(api.portals.createMaintenanceTicket);
    const cancelMaintenanceTicketMutation = useMutation(api.portals.cancelMaintenanceTicket);
    const settleUnitPeriodsMutation = useMutation(api.sentry.settleUnitPeriods);
    // STAGED DOCUMENT UPLOADS (Part F): the storage URL is minted at upload
    // time with the CURRENT session — never persisted with the staged row.
    const generateUploadUrlMutation = useMutation(api.myFunctions.generateUploadUrl);
    const recordApplicationMutation = useMutation(api.applications.recordApplication);
    const updateApplicationStatusMutation = useMutation(api.applications.updateApplicationStatus);
    const recordCourtOrderMutation = useMutation(api.courtOrders.recordCourtOrder);
    const updateOrderStatusMutation = useMutation(api.courtOrders.updateOrderStatus);
    const recordFeeEntryMutation = useMutation(api.fees.recordFeeEntry);
    const markFeeEntryPaidMutation = useMutation(api.fees.markFeeEntryPaid);
    const closeMatterMutation = useMutation(api.matterLifecycle.closeMatter);
    const reopenMatterMutation = useMutation(api.matterLifecycle.reopenMatter);
    const archiveMatterMutation = useMutation(api.matterLifecycle.archiveMatter);
    const restoreMatterMutation = useMutation(api.matterLifecycle.restoreMatter);

    // Build the dispatch map. Wrapped in a ref so the replay closure stays stable.
    const mutationsRef = useRef<Record<MutationName, (args: any) => Promise<any>>>({
        createItem: createItemMutation,
        updateItem: updateItemMutation,
        deleteItem: deleteItemMutation,
        addLedgerEntry: addLedgerEntryMutation,
        markChargeAsPaid: markChargeAsPaidMutation,
        recordTrustTransaction: recordTrustTransactionMutation,
        collectRentPayment: collectRentPaymentMutation,
        createTask: createTaskMutation,
        updateTask: updateTaskMutation,
        updateTaskStatus: updateTaskStatusMutation,
        createMaintenanceTicket: createMaintenanceTicketMutation,
        cancelMaintenanceTicket: cancelMaintenanceTicketMutation,
        settleUnitPeriods: settleUnitPeriodsMutation,
        recordApplication: recordApplicationMutation,
        updateApplicationStatus: updateApplicationStatusMutation,
        recordCourtOrder: recordCourtOrderMutation,
        updateOrderStatus: updateOrderStatusMutation,
        recordFeeEntry: recordFeeEntryMutation,
        markFeeEntryPaid: markFeeEntryPaidMutation,
        closeMatter: closeMatterMutation,
        reopenMatter: reopenMatterMutation,
        archiveMatter: archiveMatterMutation,
        restoreMatter: restoreMatterMutation,
    });
    // Keep the ref current whenever any mutation ref changes (defensive — Convex
    // mutations are stable, but this is cheap insurance).
    mutationsRef.current = {
        createItem: createItemMutation,
        updateItem: updateItemMutation,
        deleteItem: deleteItemMutation,
        addLedgerEntry: addLedgerEntryMutation,
        markChargeAsPaid: markChargeAsPaidMutation,
        recordTrustTransaction: recordTrustTransactionMutation,
        collectRentPayment: collectRentPaymentMutation,
        createTask: createTaskMutation,
        updateTask: updateTaskMutation,
        updateTaskStatus: updateTaskStatusMutation,
        createMaintenanceTicket: createMaintenanceTicketMutation,
        cancelMaintenanceTicket: cancelMaintenanceTicketMutation,
        settleUnitPeriods: settleUnitPeriodsMutation,
        recordApplication: recordApplicationMutation,
        updateApplicationStatus: updateApplicationStatusMutation,
        recordCourtOrder: recordCourtOrderMutation,
        updateOrderStatus: updateOrderStatusMutation,
        recordFeeEntry: recordFeeEntryMutation,
        markFeeEntryPaid: markFeeEntryPaidMutation,
        closeMatter: closeMatterMutation,
        reopenMatter: reopenMatterMutation,
        archiveMatter: archiveMatterMutation,
        restoreMatter: restoreMatterMutation,
    };

    const isReplaying = useRef(false);
    // Restart recovery for staged uploads runs ONCE per instance: rows left
    // `uploading` by a closed process are reset to `staged` for the next pass.
    const stagedResumeDoneRef = useRef(false);

    // Ensure the durable queue is hydrated on first mount of any instance.
    useEffect(() => { void ensureQueueLoaded(); }, []);

    // Sign-in recovery: items parked with requiresAuth resume when a bearer
    // appears (expired-session handling — the change is never dropped).
    const prevBearerRef = useRef<string | null | undefined>(bearerToken);
    useEffect(() => {
        const hadNone = !prevBearerRef.current;
        prevBearerRef.current = bearerToken;
        if (hadNone && bearerToken && isOnline) {
            const timer = setTimeout(() => void replayQueue(), 1500);
            return () => clearTimeout(timer);
        }
    }, [bearerToken, isOnline]); // replayQueue identity is stable enough; the timer guards loops

    // Polymorphic queueMutation — accepts new shape OR legacy shape.
    const queueMutation = useCallback((mutation: QueueInput) => {
        const queue = readQueue();
        let item: QueuedMutation;
        if ('mutationName' in mutation) {
            item = {
                id: makeId(),
                timestamp: Date.now(),
                mutationName: mutation.mutationName,
                // SECURITY: sanitize at QUEUE time — no bearer/session
                // credential is ever persisted with the item (replay injects
                // the current bearer).
                args: sanitizeQueueArgs(mutation.args) as Record<string, any>,
                label: mutation.label,
                status: 'pending',
                attempts: 0,
                baseUpdatedAt: mutation.baseUpdatedAt,
                localBefore: mutation.localBefore,
                dependsOn: mutation.dependsOn,
                idempotencyKey: mutation.idempotencyKey,
            };
        } else {
            // Legacy shape — map to createItem. The sessionToken is NOT stored
            // in the queue (stale by replay); replayQueue injects the current
            // bearer at send time.
            item = {
                id: makeId(),
                timestamp: Date.now(),
                mutationName: 'createItem',
                args: sanitizeQueueArgs({
                    table: mutation.table,
                    data: mutation.data,
                    userEmail: mutation.userEmail,
                }) as Record<string, any>,
                label: mutation.itemName,
                status: 'pending',
                attempts: 0,
            };
        }
        queue.push(item);
        void persistQueue(queue);
    }, []);

    // Upload every staged document of this firm whose parent is not still
    // pending in the outbox, one at a time (integrity first; idempotent —
    // a synced or in-flight row is never re-uploaded).
    const flushStagedUploads = useCallback(async () => {
        const firmId = currentUser?.firmId;
        if (!firmId) return;
        const pending = getPendingQueueSnapshot();
        const uploads = await listPendingUploads(firmId);
        let synced = 0;
        for (const up of uploads) {
            const rec = await _getStagedDocument(firmId, up.documentId);
            if (rec && shouldDeferForPendingParent(rec, pending)) continue; // its parent lands in the mutation replay, then a later pass uploads it
            const outcome = await uploadStagedDocumentOnce(firmId, up.documentId, {
                generateUploadUrl: () => generateUploadUrlMutation({ sessionToken: bearerToken ?? undefined, userEmail: currentUser?.email } as any),
                commitRecord: (table, data) => mutationsRef.current.createItem({ table, data, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined }),
            });
            if (outcome.status === 'synced') synced += 1;
        }
        if (synced > 0) addToast(`${synced} offline document${synced > 1 ? 's' : ''} uploaded.`, { type: 'success', duration: 4000 });
    }, [addToast, bearerToken, currentUser, generateUploadUrlMutation]);

    const replayQueue = useCallback(async (opts?: { force?: boolean }) => {
        if (isReplaying.current) return;
        if (globalReplayLock) return; // another instance is mid-replay
        if (typeof navigator === 'undefined' || !navigator.onLine) return;

        const force = opts?.force === true;
        // Manual / Low-Data: automatic flushes (reconnect, 30s tick,
        // visibility) wait for the user's explicit Sync Now (force).
        // Authentication and server-side validation are never disabled.
        if (!force && isManualSync()) return;

        await ensureQueueLoaded();

        // RECONNECT REACHABILITY (Part E1): `navigator.onLine` and the `online`
        // event fire before the Convex WebSocket has re-established — and on
        // "connected but dead" networks they lie. One cheap public query with a
        // hard budget decides whether to spend attempts on queued items at all.
        let reachable = false;
        try {
            reachable = await Promise.race([
                convex.query(api.bundleMeta.getDeployedBundle, {}).then(() => true, () => false),
                new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 6000)),
            ]);
        } catch {
            reachable = false;
        }
        if (!reachable) {
            // One deferred retry at a time; the tick/visibility/online triggers
            // still apply. Nothing here is user-facing (no banner, per I1).
            if (unreachableRetryTimer) clearTimeout(unreachableRetryTimer);
            unreachableRetryTimer = setTimeout(() => { unreachableRetryTimer = null; void replayQueue(); }, 15_000);
            console.warn('[OfflineQueue] backend unreachable — replay deferred 15s (no attempts spent)');
            return;
        }
        if (unreachableRetryTimer) { clearTimeout(unreachableRetryTimer); unreachableRetryTimer = null; }

        const started = runWithCrossTabLock(async () => {
            if (isReplaying.current) return;
            if (globalReplayLock) return;

            const queue = readQueue();
            const replayable = queue.filter((i) => isReplayableStatus(i.status) && !i.requiresAuth);
            if (replayable.length === 0) return;

            isReplaying.current = true;
            globalReplayLock = true;
            // One unified bottom-pill task for the outbox flush (no competing
            // floating indicator; dismissing it never cancels the replay).
            const progress = startProgressTask('outbox-flush', 'Syncing offline changes');
            let processed = 0;
            let successCount = 0;
            let authBlockedCount = 0;
            const remaining: QueuedMutation[] = [];
            const attemptedIds = new Set<string>();
            const patched = new Map<string, QueuedMutation>();
            try {
            // (try/finally: an unexpected exception mid-replay must never wedge
            // the global lock — that would silently stop all future syncs.)

            // DEPENDENCY ORDER (Part D2): FIFO by creation, and an item whose
            // `dependsOn` is still replayable waits for a later pass — it is
            // never attempted before the item it relies on has succeeded, and
            // it never burns an attempt while it waits. A dependency that
            // dead-lettered or conflicted parks the dependent for attention.
            const replayableSorted = orderReplayable(replayable);
            for (const item of replayableSorted) {
                // Backoff gate: tick-triggered replays respect the retry
                // schedule; the user's explicit "Sync now" (force) does not.
                if (!force && item.nextAttemptAt && Date.now() < item.nextAttemptAt) continue;
                if (item.dependsOn) {
                    const dependency = patched.get(item.dependsOn) ?? queue.find((q) => q.id === item.dependsOn) ?? null;
                    const verdict = dependencyVerdict(item.dependsOn, dependency ? (dependency.status as string | undefined) : null);
                    if (verdict === 'park') {
                        patched.set(item.id, { ...item, status: 'failed', lastError: 'A change it depends on needs attention first', nextAttemptAt: undefined });
                        attemptedIds.add(item.id);
                        continue;
                    }
                    if (verdict === 'wait') continue; // a later pass replays it once its dependency is done
                }

                processed += 1;
                progress.update(processed, replayable.length, 'Syncing offline changes');

                const mutationFn = mutationsRef.current[item.mutationName as MutationName];
                if (!mutationFn) {
                    // Unknown mutation name — dead-letter for review instead
                    // of vanishing (shouldn't happen; registry drift only).
                    patched.set(item.id, { ...item, status: 'dead', lastError: `Unknown mutation "${item.mutationName}"` });
                    attemptedIds.add(item.id);
                    continue;
                }

                // CONFLICT GATE (queued updateItem only): if the server-known
                // row was written after our edit was made — and NOT by our own
                // replay of the same row — replaying would silently overwrite
                // a concurrent change. Park BOTH versions for a human
                // decision instead.
                if (item.mutationName === 'updateItem' && conflictResolver) {
                    try {
                        const table = (item.args as any)?.table;
                        const recordId = (item.args as any)?.data?.id;
                        const serverRow = table && recordId ? conflictResolver(table, recordId) : null;
                        const serverUpdatedAtMs = toEpochMs(serverRow?.updatedAt ?? serverRow?._updatedAt);
                        const ownReplayAt = ownReplayWindows.get(`${table}:${recordId}`) ?? null;
                        if (isConcurrentServerWrite(serverUpdatedAtMs, item.timestamp, ownReplayAt)) {
                            const conflict: ConflictRecord = {
                                id: `conflict_${item.id}`,
                                firmId: (item.args as any)?.firmId ?? null,
                                table,
                                recordId,
                                label: item.label,
                                localBefore: item.localBefore ?? null,
                                localEdit: ((item.args as any)?.data ?? {}) as Record<string, unknown>,
                                serverAfter: (serverRow ?? null) as Record<string, unknown> | null,
                                detectedAt: Date.now(),
                                queueItemId: item.id,
                            };
                            if (localDatabaseBackend() === 'indexeddb') {
                                try { await putConflict(conflict); } catch { /* surfaced via queue state anyway */ }
                            }
                            patched.set(item.id, { ...item, status: 'conflict', lastError: 'Concurrent change on the server' });
                            attemptedIds.add(item.id);
                            continue;
                        }
                    } catch { /* resolver failure must never block replay */ }
                }

                attemptedIds.add(item.id);
                patched.set(item.id, { ...item, status: 'syncing' });
                try {
                    // R16: refresh the session token at replay time — the queued
                    // copy may be stale/expired (see useAuth note above).
                    //
                    // V2 (V-FIN-8/13): trust replays carry the queue item's stable
                    // id as the idempotencyKey (when the caller didn't already
                    // provide one). The server returns the ORIGINAL transaction
                    // for a repeated key, so an offline-queue replay — or a
                    // replay after a mid-replay reload — can never double-book
                    // the trust ledger.
                    const replayArgs: Record<string, any> = { ...item.args, sessionToken: bearerToken ?? undefined };
                    // STABLE IDEMPOTENCY (Part D4): the queue item's stable id — or
                    // the caller's key, generated before the first submission —
                    // rides every retry, so the server dedupes a replayed
                    // financial operation and it can never double-book.
                    if (IDEMPOTENCY_SAFE_MUTATIONS.has(item.mutationName) && !replayArgs.idempotencyKey) {
                        replayArgs.idempotencyKey = item.idempotencyKey ?? `offline:${item.id}`;
                    }
                    // SERVER-SIDE REVISION CHECK: the queue stored the row's
                    // updatedAt when the edit was made; the server refuses to
                    // overwrite a newer revision (closes the client-side
                    // conflict-detection race). updateItem always had it; the
                    // two task mutations gained the same contract (Part E2).
                    if (REVISION_CHECKED_MUTATIONS.has(item.mutationName) && typeof item.baseUpdatedAt === 'number') {
                        replayArgs.expectedUpdatedAt = item.baseUpdatedAt;
                    }
                    await mutationFn(replayArgs);
                    successCount++;
                    if (item.mutationName === 'updateItem') {
                        const t = (item.args as any)?.table;
                        const rid = (item.args as any)?.data?.id;
                        if (t && rid) noteOwnReplay(t, rid);
                    }
                    patched.set(item.id, { ...item, status: 'done', doneAt: Date.now(), lastError: undefined, requiresAuth: false });
                } catch (e: any) {
                    const klass = classifyReplayError(e);
                    if (klass === 'network') {
                        // Transient — schedule a backoff retry (or dead-letter
                        // once retries are exhausted).
                        const attempts = (item.attempts ?? 0) + 1;
                        if (shouldDeadLetter(attempts)) {
                            patched.set(item.id, { ...item, status: 'dead', attempts, lastError: String(e?.message || 'Network error'), nextAttemptAt: undefined });
                        } else {
                            patched.set(item.id, { ...item, status: 'failed', attempts, nextAttemptAt: Date.now() + nextBackoffMs(attempts), lastError: String(e?.message || 'Network error'), requiresAuth: false });
                            remaining.push(patched.get(item.id) as QueuedMutation);
                        }
                    } else if (klass === 'unauthenticated') {
                        // Expired session while offline: park the item until
                        // the user signs in again. Never attempts-burned,
                        // never dropped, never dead-lettered.
                        authBlockedCount++;
                        patched.set(item.id, { ...item, status: 'failed', requiresAuth: true, lastError: 'Sign in required' });
                        remaining.push(patched.get(item.id) as QueuedMutation);
                    } else if (klass === 'permanent') {
                        // Permanent — it will NEVER succeed. The old code
                        // dropped it here (the user's change silently
                        // vanished). It now dead-letters for explicit review.
                        patched.set(item.id, { ...item, status: 'dead', lastError: String(e?.message || 'rejected by the server'), nextAttemptAt: undefined });
                    } else {
                        // Unknown classification — treat as retryable (safer
                        // default; the backoff schedule bounds the retries).
                        const attempts = (item.attempts ?? 0) + 1;
                        patched.set(item.id, { ...item, status: 'failed', attempts, nextAttemptAt: Date.now() + nextBackoffMs(attempts), lastError: String(e?.message || 'Unknown error'), requiresAuth: false });
                        remaining.push(patched.get(item.id) as QueuedMutation);
                    }
                }
            }

            // Merge-back (TASK 62, upgraded): the mirror may have gained NEW
            // items while this replay ran (persistQueue appends). Rebuild the
            // queue as: untouched items + patched replayed items + anything
            // appended mid-replay. Nothing silently disappears.
            const midReplayAppends = (queueMirror ?? []).filter((i) => !queue.some((q) => q.id === i.id));
            const nextQueue = queue
                .map((q) => patched.get(q.id) ?? q)
                .concat(midReplayAppends);
            await persistQueue(nextQueue);

            const needsAttention = Array.from(patched.values()).some(
                (item) => item.status === 'failed' || item.status === 'conflict' || item.status === 'dead',
            );
            if (needsAttention) progress.fail('Some offline changes need attention');
            else progress.complete('Offline changes synced');

            // Purge fully-synced rows from the durable + legacy stores after
            // their brief dedup window (doneAt hygiene also runs at hydrate).
            if (nextQueue.some((i) => i.status === 'done' && i.doneAt)) {
                setTimeout(() => {
                    const now = Date.now();
                    const q = readQueue();
                    void persistQueue(q.filter((i) => !(i.status === 'done' && i.doneAt && now - i.doneAt > 3000)));
                    void deleteQueueItems(q.filter((i) => i.status === 'done' && i.doneAt && now - i.doneAt > 3000).map((i) => i.id));
                }, 5000);
            }

            // PASS 2 §5: a successful flush with nothing left retryable means
            // the device is fully synced — stamp it for the top-bar pill.
            if (successCount > 0 && getOfflineQueueLength() === 0) {
                markSyncedAt();
            }

            if (successCount > 0 && authBlockedCount === 0 && getQueueStats().dead === 0) {
                addToast(
                    `Synced ${successCount} item${successCount > 1 ? 's' : ''} from offline queue.`,
                    { type: 'success', duration: 4000 }
                );
            } else if (successCount > 0 && (authBlockedCount > 0 || getQueueStats().dead > 0)) {
                const deadNow = getQueueStats().dead;
                const bits = [`Synced ${successCount} item${successCount > 1 ? 's' : ''}`];
                if (authBlockedCount > 0) bits.push(`${authBlockedCount} waiting for sign-in`);
                if (deadNow > 0) bits.push(`${deadNow} need attention`);
                addToast(`${bits.join('; ')}.`, { type: 'warning', duration: 6000 });
            } else if (authBlockedCount > 0) {
                addToast(`${authBlockedCount} change${authBlockedCount > 1 ? 's' : ''} need${authBlockedCount === 1 ? 's' : ''} you to sign in before syncing.`, { type: 'warning', duration: 6000 });
            }

            } catch (e) {
                progress.fail('Offline sync interrupted');
                throw e;
            } finally {
                isReplaying.current = false;
                globalReplayLock = false;
            }
        });

        try {
            await started;
        } catch {
            // Cross-tab lock failure or unexpected error — the finally block
            // above already released the flags; the next tick retries.
        }

        // STAGED DOCUMENT UPLOADS (Part F): AFTER the mutation replay, so a
        // queued parent create has landed before its document uploads. Runs
        // even when the queue itself was empty (documents can be staged with
        // no queued mutation). Manual / Low-Data modes wait for Sync Now, like
        // the mutation replay. A failure here never breaks the replay.
        if (!force && isManualSync()) return;
        if (!stagedResumeDoneRef.current) {
            stagedResumeDoneRef.current = true;
            try { await resumeInterruptedUploads(currentUser?.firmId ?? ''); } catch { /* best effort — retried next instance */ }
        }
        try {
            await flushStagedUploads();
        } catch (e: any) {
            console.warn('[OfflineQueue] staged upload flush failed (retried next pass):', e?.message || e);
        }
    }, [addToast, bearerToken, flushStagedUploads]);


    // Replay on 'online' event (with 2s grace period for Convex reconnect)
    useEffect(() => {
        if (isOnline) {
            // PASS 2 §5: (re)connecting with an empty queue means every
            // change is already live — that IS a synced state. Stamp it so
            // the pill's "Last synced" is honest from the first connect.
            if (getOfflineQueueLength() === 0) markSyncedAt();
            const timer = setTimeout(() => void replayQueue(), 2000);
            return () => clearTimeout(timer);
        }
    }, [isOnline, replayQueue]);

    // Foreground recovery (Part B4): returning to the app is a natural
    // moment to attempt a flush — mobile users reopen the app in signal.
    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState === 'visible' && isOnline) {
                void replayQueue();
            }
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [isOnline, replayQueue]);

    // Periodic retry every 30 seconds when online
    useEffect(() => {
        if (!isOnline) return;
        const interval = setInterval(() => {
            if (getOfflineQueueLength() > 0) {
                void replayQueue();
            }
        }, 30000);
        return () => clearInterval(interval);
    }, [isOnline, replayQueue]);

    const getQueueLength = useCallback(() => getOfflineQueueLength(), []);

    return {
        queueMutation,
        replayQueue,
        getQueueLength,
        isOnline,
    };
}
