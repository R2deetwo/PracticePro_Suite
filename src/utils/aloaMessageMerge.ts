/**
 * aloaMessageMerge.ts — PHASE R (2026-12-17) conversation reliability.
 *
 * The single merge point between server-authoritative history (the reactive
 * `getAloaMessages` useQuery) and the optimistic in-flight layer (the
 * AloaProvider message list). Replaces the old one-shot `convex.query` +
 * `setMessages(history)` load effect whose async overwrite raced the live
 * stream and silently dropped in-flight responses (Phase 0 audit failure
 * windows F4/F5 — "thinks forever then nothing", "visible only after
 * navigating away and back").
 *
 * Also resolves the persisted turn lifecycle server-side: rows saved with
 * status `streaming`/`queued` but abandoned (page refresh killed the in-page
 * generation queue) are resolved read-time into honest states — a fresh
 * orphan renders as "generating elsewhere / interrupted-pending", a stale
 * orphan (beyond the request-queue deadline) becomes a failed card with the
 * original prompt attached so Retry can resurrect the turn. This is the
 * Phase 0 audit's "sweep that finalises turns stuck beyond a deadline" done
 * as read-time resolution — no cron, self-healing on view.
 *
 * Pure + unit-tested (tests/unit/aloaPhaseRReliability.test.ts).
 */

export type AloaTurnStatus = 'queued' | 'streaming' | 'completed' | 'failed';

/**
 * Orphan-sweep threshold — TIMEOUT COORDINATION (owner brief §6, 2026-12-30).
 *
 * The classifier's routing grants high-complexity tiers up to 150 s of
 * wall-clock work (routingFor().budgetMs), honored by the queue through a
 * per-task deadline override (aiRequestQueue.enqueue opts). The stale sweep
 * must NEVER fire while such a turn is still legitimately running on the
 * generating device: 150 s budget + queue grace (15 s) + network margin →
 * 170 s. (Was 130 s, sized to the old flat 120 s queue deadline — a valid
 * 150 s HIGH_STAKES turn viewed from another device was resolved into a
 * "didn't arrive" failed card while it was still generating.)
 */
export const STALE_TURN_MS = 170_000;

export interface AloaMergeMessage {
    id: string;
    role: 'user' | 'model' | 'tool';
    content?: string;
    isError?: boolean;
    errorDetails?: string;
    retryPrompt?: string;
    status?: AloaTurnStatus | string;
    statusUpdatedAt?: number;
    turnId?: string;
    /** Client-only conversation tag — which conversation this optimistic entry belongs to. */
    __convId?: string | null;
    /** Client-only merge annotations (never persisted). */
    _staleOrphan?: boolean;
    _pendingElsewhere?: boolean;
    [key: string]: any;
}

/** Client-only / merge-internal fields that must never leak into an AI payload or a save. */
const CLIENT_ONLY_KEYS = new Set(['__convId', '_staleOrphan', '_pendingElsewhere']);

/** Strip merge-internal fields — used before building AI payloads or persisting. */
export function stripMergeInternals<T extends Record<string, any>>(msg: T): T {
    const out: any = {};
    for (const k of Object.keys(msg)) {
        if (!CLIENT_ONLY_KEYS.has(k) && !k.startsWith('_')) out[k] = msg[k];
    }
    return out;
}

const LIVE_STATUSES = new Set(['queued', 'streaming']);

interface MergeOptions {
    conversationId: string | null;
    now: number;
    /** Rows older than this with a live status are resolved into failed cards. */
    staleTurnMs?: number;
}

/**
 * Merge server history (asc by createdAt) with the optimistic layer.
 *
 * Rules:
 *  - Optimistic entries tagged for another conversation are excluded, so a
 *    conversation switch can never show the previous conversation's tail
 *    under the new header (audit §3.3).
 *  - An optimistic entry with the same id as a server row wins (it is the
 *    live view of that row — streaming text, trust fields) while keeping
 *    the server row's position.
 *  - Server rows with a live status and NO optimistic counterpart are
 *    orphans (their generating process died with a page refresh): fresh
 *    ones render a pending state, stale ones become honest failed cards
 *    with `retryPrompt` resolved from the preceding user message.
 */
export function mergeAloaHistory(
    serverRows: any[] | undefined | null,
    optimistic: AloaMergeMessage[],
    opts: MergeOptions,
): AloaMergeMessage[] {
    const staleTurnMs = opts.staleTurnMs ?? STALE_TURN_MS;
    const convId = opts.conversationId;
    const now = opts.now;

    // Optimistic layer scoped to the active conversation. Untagged entries
    // (pre-Phase-R session leftovers) keep the legacy behaviour: they belong
    // to whatever conversation is active and self-heal on refresh.
    const liveOptimistic = optimistic.filter(m => !m.__convId || !convId || m.__convId === convId);

    const normalized: AloaMergeMessage[] = (serverRows ?? []).map((r: any) => ({
        ...r,
        id: String(r.id ?? r._id),
        // Rows from before Phase R have no status — treat as completed.
        status: r.status ?? 'completed',
    }));
    // The server read is asc-ordered already; sort defensively so merge
    // output never depends on query-order guarantees.
    normalized.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));

    const byId = new Map<string, number>();
    for (let i = 0; i < normalized.length; i++) byId.set(normalized[i].id, i);

    // 1) Resolve orphaned live rows (no optimistic counterpart in this view).
    for (let i = 0; i < normalized.length; i++) {
        const row = normalized[i];
        if (!LIVE_STATUSES.has(String(row.status))) continue;
        if (byId.has(row.id) && liveOptimistic.some(m => m.id === row.id)) continue; // in-page turn — live view wins below
        const age = now - (row.statusUpdatedAt ?? row.createdAt ?? now);
        if (age > staleTurnMs) {
            const priorUser = [...normalized.slice(0, i)].reverse().find(m => m.role === 'user' && typeof m.content === 'string' && m.content.trim());
            // F2: whatever partial text streamed before the process died is
            // preserved ON the failed card — never silently wiped.
            const partial = typeof row.content === 'string' ? row.content.trim() : '';
            normalized[i] = {
                ...row,
                status: 'failed',
                isError: true,
                content: partial
                    ? `**This response didn't arrive** — the app was closed or refreshed before it completed.\n\n---\n\n${partial}`
                    : "**This response didn't arrive** — the app was closed or refreshed before it completed.\n\nTap **Retry** and I'll answer it again.",
                retryPrompt: priorUser?.content,
                _staleOrphan: true,
            };
        } else {
            normalized[i] = { ...row, _pendingElsewhere: true };
        }
    }

    // 2) Overlay the optimistic layer (same id → optimistic wins, position kept).
    const result = [...normalized];
    for (const opt of liveOptimistic) {
        const idx = byId.get(opt.id);
        if (idx !== undefined && idx < result.length) {
            // The optimistic entry is the live rendering of that row. Preserve
            // the server row's position; drop merge annotations.
            result[idx] = { ...opt };
        } else if (idx === undefined) {
            result.push({ ...opt });
        }
    }
    return result;
}
