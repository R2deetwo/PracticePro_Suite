/**
 * rowRevision — the server-side optimistic-concurrency guard for consequential
 * single-row updates (Offline-First Part E2, 2027-01-02).
 *
 * `updateItem` refused to overwrite a newer revision when the caller stated
 * `expectedUpdatedAt`; the dedicated task mutations followed (taskRevision.ts);
 * the tenancy lifecycle mutations (renew / end / transfer) had ONLY status
 * guards — a queued renew replayed after a colleague's concurrent change would
 * silently overwrite their lease terms. Every one of them now runs THIS check.
 *
 * Pure over the row; `kind` only shapes the operator's message.
 */
export function toMs(value: unknown): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    const ms = value === undefined || value === null ? NaN : Date.parse(String(value));
    return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Throws CONFLICT when `expectedUpdatedAt` is a finite number that differs from
 * the row's current `updatedAt`. A missing/non-finite expected revision is an
 * explicit opt-OUT (legacy callers); a row without a parseable revision cannot
 * be compared (legacy rows) and the write proceeds.
 */
export function assertRowRevision(kind: string, row: { updatedAt?: unknown } | null | undefined, expectedUpdatedAt: number | undefined | null): void {
    if (typeof expectedUpdatedAt !== 'number' || !Number.isFinite(expectedUpdatedAt)) return;
    const currentMs = toMs(row?.updatedAt);
    if (!Number.isFinite(currentMs)) return;
    if (currentMs !== expectedUpdatedAt) {
        throw new Error(
            `CONFLICT: this ${kind} changed on the server after your edit (expected revision ${expectedUpdatedAt}, found ${currentMs}). Review both versions before applying.`
        );
    }
}
