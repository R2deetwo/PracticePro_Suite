/**
 * taskRevision — the server-side revision check for task writes (Offline-First
 * Part E2, 2027-01-02).
 *
 * `updateItem` already refuses to overwrite a newer server revision when the
 * caller states the revision it edited against (`expectedUpdatedAt`); the two
 * dedicated task mutations had no such guard, so a queued task status/edit
 * made offline could silently clobber a concurrent change made by a
 * colleague. Both run the shared `assertRowRevision` (rowRevision.ts) before
 * patching; the task-facing names are kept so the pins and the server message
 * stay stable. Pure over the task row: unit-tested with real timestamps.
 */
import { assertRowRevision, toMs } from './rowRevision';

export { toMs };

export function assertTaskRevision(task: { updatedAt?: unknown } | null | undefined, expectedUpdatedAt: number | undefined | null): void {
    assertRowRevision('task', task, expectedUpdatedAt);
}
