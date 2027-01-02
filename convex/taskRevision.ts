/**
 * taskRevision — the server-side revision check for task writes (Offline-First
 * Part E2, 2027-01-02).
 *
 * `updateItem` already refuses to overwrite a newer server revision when the
 * caller states the revision it edited against (`expectedUpdatedAt`); the two
 * dedicated task mutations had no such guard, so a queued task status/edit
 * made offline could silently clobber a concurrent change made by a
 * colleague. Both now run THIS check before patching. Pure over the task row:
 * unit-tested with real timestamps; the message is the operator's cue to
 * review both versions.
 */

export function toMs(value: unknown): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    const ms = value === undefined || value === null ? NaN : Date.parse(String(value));
    return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Throws CONFLICT when `expectedUpdatedAt` is a finite number that differs
 * from the row's current `updatedAt`. A missing/unknown expected revision is
 * an explicit opt-OUT (legacy callers) — never a silent pass for a caller
 * that DID state one.
 */
export function assertTaskRevision(task: { updatedAt?: unknown } | null | undefined, expectedUpdatedAt: number | undefined | null): void {
    if (typeof expectedUpdatedAt !== 'number' || !Number.isFinite(expectedUpdatedAt)) return;
    const currentMs = toMs(task?.updatedAt);
    if (!Number.isFinite(currentMs)) return; // a row without a revision cannot be compared — the write proceeds (legacy rows)
    if (currentMs !== expectedUpdatedAt) {
        throw new Error(
            `CONFLICT: this task changed on the server after your edit (expected revision ${expectedUpdatedAt}, found ${currentMs}). Review both versions before applying.`
        );
    }
}
