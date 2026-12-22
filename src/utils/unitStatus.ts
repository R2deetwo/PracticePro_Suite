/**
 * unitStatus — the canonical UNIT lifecycle model (R4.1, 2026-12-23).
 *
 * The previous audit found unit rows carrying the dynamic strings
 * 'Deleted' and 'Muted' while the static `PropertyStatus` union (which is
 * the PROPERTY-level status) did not include them — every consumer had to
 * cast `(u as any).status` and the archived/muted/inactive/deleted
 * concepts could drift apart.
 *
 * The canonical model keeps four distinct concepts:
 *   • operational status — Active | Occupied | Vacant | Listed | Maintenance | Sold
 *     (the same vocabulary as PropertyStatus; units mirror their property)
 *   • muted  — hidden from daily operations (private owner use), still
 *     editable and restorable (unit record carries `mutedAt`)
 *   • archived (soft-deleted) — removed from operations, ledger entries,
 *     receipts and legal history PRESERVED (unit record carries `deletedAt`)
 *   • inactive — a muted/archived row as seen by operational views
 *
 * The soft-delete/mute markers ride the unit row as `deletedAt` / `mutedAt`
 * timestamps. The legacy `status: 'Deleted' | 'Muted'` string is still
 * recognised for reading — existing rows are never rewritten by this
 * change — but every WRITE path must use the helpers below, and every
 * read path funnels through `resolveUnitLifecycle` so all views share one
 * definition.
 */

export const UNIT_OPERATIONAL_STATUSES = [
  'Active',
  'Occupied',
  'Vacant',
  'Listed',
  'Maintenance',
  'Sold',
] as const;

export type UnitOperationalStatus = (typeof UNIT_OPERATIONAL_STATUSES)[number];

/** Legacy dynamic strings found on unit rows (read-compat only). */
export const LEGACY_UNIT_STATUS = {
  DELETED: 'Deleted',
  MUTED: 'Muted',
} as const;

export interface UnitLifecycleInput {
  status?: string | null;
  deletedAt?: string | number | null;
  mutedAt?: string | number | null;
  isArchived?: boolean | null;
  isMuted?: boolean | null;
}

export interface UnitLifecycle {
  /** archived = soft-deleted: hidden from operations, never destroyed. */
  archived: boolean;
  /** muted = hidden from daily operations, still active for the owner. */
  muted: boolean;
  /** The row's operational status (canonical vocabulary when known). */
  operationalStatus: UnitOperationalStatus | null;
}

/** Truth source for the two lifecycle flags across BOTH shapes. */
export function resolveUnitLifecycle(unit: UnitLifecycleInput | null | undefined): UnitLifecycle {
  if (!unit) return { archived: false, muted: false, operationalStatus: null };
  const status = String(unit.status ?? '');
  const archived =
    unit.isArchived === true ||
    status === LEGACY_UNIT_STATUS.DELETED ||
    (unit.deletedAt != null && unit.deletedAt !== ('' as unknown));
  const muted =
    unit.isMuted === true ||
    status === LEGACY_UNIT_STATUS.MUTED ||
    (unit.mutedAt != null && unit.mutedAt !== ('' as unknown));
  const candidate = UNIT_OPERATIONAL_STATUSES.find(s => s === status);
  return {
    archived,
    muted,
    // A legacy 'Deleted'/'Muted' status string is NOT an operational
    // status — it maps to the lifecycle flags only.
    operationalStatus: (candidate as UnitOperationalStatus) ?? null,
  };
}

/** Hide from the workspace display layer (archived OR muted). */
export function isUnitHiddenFromOperations(unit: UnitLifecycleInput | null | undefined): boolean {
  const lifecycle = resolveUnitLifecycle(unit);
  return lifecycle.archived || lifecycle.muted;
}

/** Archived rows only — the "archived units, restore available" list. */
export function isUnitArchived(unit: UnitLifecycleInput | null | undefined): boolean {
  return resolveUnitLifecycle(unit).archived;
}

/** The marker a soft-delete write must set (additive; rows are never erased). */
export function unitArchivedPatch(now: number = Date.now()): { deletedAt: number; status: typeof LEGACY_UNIT_STATUS.DELETED } {
  // `status: 'Deleted'` is written for backward compatibility with the
  // views that filter on the legacy string; `deletedAt` is the canonical
  // timestamp going forward.
  return { deletedAt: now, status: LEGACY_UNIT_STATUS.DELETED };
}

/** The marker a mute/unmute write must set. */
export function unitMutedPatch(muted: boolean, now: number = Date.now()): { mutedAt?: number; status?: string } {
  if (!muted) return { mutedAt: undefined, status: 'Active' };
  return { mutedAt: now, status: LEGACY_UNIT_STATUS.MUTED };
}
