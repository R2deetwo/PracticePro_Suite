/**
 * ROUND 1 — Workstream A1: server-enforced matter visibility.
 * ─────────────────────────────────────────────────────────────────────────
 * The single rule, generalised from getMatterDetails (myFunctions.ts:978):
 * a matter with `isPrivate` truthy is visible only to callers whose
 * id/email alias appears in the matter's `assignedUsers`; every other
 * matter (`isPrivate` undefined/null) is visible to all firm staff.
 *
 * Usage pattern for every firm-scoped read path (A2):
 *
 *   const caller = await requireStaffCaller(ctx, { sessionToken, userEmail, firmId });
 *   const scope  = await loadVisibility(ctx, caller, firmId);
 *   const matters = rows.filter(m => scope.canSee(m));            // matters
 *   const tasks   = filterByMatter(rows, scope, r => r.matterId);  // linked rows
 *   const contacts = filterByMatterRefs(rows, scope, r => [...(r.matterIds||[]), r.matterId]); // array refs
 *
 * The guard call ALWAYS resolves identity from the verified bearer
 * sessionToken (R16 identity rule) — never caller-supplied identity.
 *
 * `loadVisibility` seeks the firm's private matters through the
 * `by_firm_private ["firmId","isPrivate"]` index — never a full scan.
 * Rows without a matterId (unlinked rows) are left untouched by
 * `filterByMatter` per spec.
 */

import type { Doc } from "./_generated/dataModel";

/** The session caller's identity aliases (mirrors getMatterDetails). */
export type Caller = Pick<Doc<"users">, "_id"> & {
  id?: string | null;
  email?: string | null;
};

/** Anything carrying the privacy fields of a matter row. */
export type MatterPrivacy = {
  _id: Doc<"matters">["_id"];
  id?: string | null; // legacy custom UUID copy
  isPrivate?: boolean | null;
  assignedUsers?: (string | null)[] | null;
};

export interface VisibilityScope {
  /** Caller id/email aliases, stringified (empty dropped). */
  readonly callerIds: ReadonlySet<string>;
  /**
   * True when nothing is hidden for this caller (no private matters
   * outside their assignments) — the filter fast path.
   */
  readonly seesAll: boolean;
  /**
   * BOTH id conventions of every private matter this caller cannot see:
   * `_id` and the legacy custom `id` — matter-linked rows reference
   * either convention, so both must block.
   */
  readonly hiddenMatterIds: ReadonlySet<string>;
  /** The per-row matter rule (getMatterDetails semantics). */
  canSee(matter: MatterPrivacy): boolean;
}

/** Caller alias set — identical construction to getMatterDetails. */
export function callerIdAliases(caller: Caller): Set<string> {
  return new Set(
    [String(caller._id), String((caller as any).id || ""), String(caller.email || "")].filter(Boolean)
  );
}

/**
 * Load the caller's visibility scope for a firm.
 * Seeks private matters via `by_firm_private` — no full scans.
 */
export async function loadVisibility(
  ctx: { db: any },
  caller: Caller,
  firmId: string
): Promise<VisibilityScope> {
  return buildScope(ctx, callerIdAliases(caller), firmId);
}

/**
 * Same scope computation, for callers already reduced to alias strings.
 * Internal Convex helpers (voice/vox context builders) receive the
 * session caller's aliases through args because they cannot re-resolve
 * the caller themselves. An EMPTY alias set is fail-closed: every
 * private matter is hidden — a helper invoked without caller
 * information must not leak private rows.
 */
export async function loadVisibilityForAliases(
  ctx: { db: any },
  callerIds: Iterable<string>,
  firmId: string
): Promise<VisibilityScope> {
  const set = new Set(
    [...callerIds].map((a) => String(a || "")).filter(Boolean)
  );
  return buildScope(ctx, set, firmId);
}

async function buildScope(
  ctx: { db: any },
  callerIds: ReadonlySet<string>,
  firmId: string
): Promise<VisibilityScope> {
  const fid = String(firmId);

  // Index seek: only the firm's PRIVATE matters (docs missing the field are
  // excluded by optional-boolean index semantics — they are public).
  let privateRows: any[] = [];
  try {
    privateRows = await ctx.db
      .query("matters")
      .withIndex("by_firm_private", (q: any) => q.eq("firmId", fid).eq("isPrivate", true))
      .collect();
  } catch {
    // Index not yet deployed (staging race) — fall back to the firm scan
    // and filter in memory. Correctness over speed during deploy windows.
    privateRows = (await ctx.db
      .query("matters")
      .withIndex("by_firm", (q: any) => q.eq("firmId", fid))
      .collect()).filter((m: any) => m.isPrivate === true);
  }

  const hiddenMatterIds = new Set<string>();
  for (const m of privateRows) {
    const assigned: string[] = m.assignedUsers || [];
    const isAssigned = assigned.some((a: any) => callerIds.has(String(a)));
    if (!isAssigned) {
      hiddenMatterIds.add(String(m._id));
      if (m.id) hiddenMatterIds.add(String(m.id));
    }
  }

  const seesAll = hiddenMatterIds.size === 0;

  return {
    callerIds,
    seesAll,
    hiddenMatterIds,
    canSee(matter: MatterPrivacy): boolean {
      if (!matter.isPrivate) return true; // undefined/null = visible to all
      const assigned: string[] = (matter as any).assignedUsers || [];
      return assigned.some((a: any) => callerIds.has(String(a)));
    },
  };
}

/**
 * Filter matter-LINKED rows (documents/tasks/events/… ) to rows the
 * caller may see: a row is dropped only when its matter reference names a
 * hidden private matter. Rows with no matterId stay visible (unlinked
 * rows are untouched per spec).
 */
export function filterByMatter<T>(
  rows: readonly T[],
  scope: VisibilityScope,
  matterIdOf: (row: T) => string | null | undefined
): T[] {
  if (scope.seesAll) return rows as T[];
  return rows.filter((row) => {
    const mid = matterIdOf(row);
    if (mid == null || String(mid) === "") return true;
    return !scope.hiddenMatterIds.has(String(mid));
  });
}

/**
 * Filter rows whose matter link is an ARRAY of references
 * (contacts.matterIds + the legacy singular matterId): drop the row only
 * when it references at least one matter AND every referenced matter is
 * hidden. A contact shared with any visible matter stays; a contact whose
 * only links are hidden private matters is dropped.
 */
export function filterByMatterRefs<T>(
  rows: readonly T[],
  scope: VisibilityScope,
  matterIdsOf: (row: T) => (string | null | undefined)[] | null | undefined
): T[] {
  if (scope.seesAll) return rows as T[];
  return rows.filter((row) => {
    const refs = matterIdsOf(row) || [];
    // Drop null/undefined refs BEFORE stringification — String(null)
    // is "null", which would masquerade as a real reference.
    const ids = refs
      .filter((r) => r != null)
      .map(String)
      .filter((r) => r !== "");
    if (ids.length === 0) return true; // unlinked rows untouched per spec
    return ids.some((id) => !scope.hiddenMatterIds.has(id));
  });
}
