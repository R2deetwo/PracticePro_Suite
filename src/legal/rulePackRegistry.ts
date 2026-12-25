/**
 * legal/rulePackRegistry.ts — the versioned rule packs (Round 2, D5).
 *
 * THE PROBLEM IT ENDS (D0 audit, R1-R5): the legal data registries — the
 * CPR response windows (cprWindows.ts), the statutory limitation periods
 * (limitationEngine.ts), the per-matter-type procedural guidance
 * (proceduralRules.ts) — carry citations + verifyBy on every entry (the
 * anti-fabrication contract) but NOTHING versions the registry itself.
 * When counsel updates a window or a period, the change is untracked:
 * no effective date, no way to reproduce a computation made under the
 * old rules, no monotonic discipline.
 *
 * THE MECHANISM:
 *   - every pack declares { packId, version, effectiveFrom, verifyBy,
 *     sources[], description } and carries a DEEP-FROZEN SNAPSHOT of the
 *     registry data at declaration time — a version IS a snapshot, so a
 *     later edit of the live registry never rewrites history;
 *   - `registerRulePack` enforces MONOTONICITY: a version ≤ the pack's
 *     existing maximum is refused — versions only move forward;
 *   - `getRulePack(packId, version?)` — latest by default, pinned where a
 *     computation must be reproducible; unknown pack/version → null (never
 *     a guess);
 *   - `listRulePacks()` — the register.
 *
 * CONSUMERS ARE UNCHANGED BY DEFAULT: the registry modules keep exporting
 * their live data exactly as before; the pack layer wraps them. A consumer
 * opts into pinned reads only where reproducibility matters.
 *
 * Pure data + pure functions; no React, no LLM, no Convex imports.
 */

export interface RulePackMeta {
  /** The pack's stable id ('cpr-windows', 'limitation-periods',
   *  'procedural-rules'). */
  packId: string;
  /** Monotonic — 1, 2, 3…; a version never repeats and never regresses. */
  version: number;
  /** The day the pack's contents took effect (YYYY-MM-DD, real calendar
   *  date — the day the entries were verified/changed, not today). */
  effectiveFrom: string;
  /** Who verified the contents — 'counsel' (the anti-fabrication
   *  contract's answer). */
  verifyBy: string;
  /** The governing citations/sources the pack's entries carry. */
  sources: string[];
  /** What this version changed (human-readable; version 1 = the initial
   *  verified register). */
  description: string;
}

export interface RulePack<T = unknown> {
  meta: RulePackMeta;
  /** The deep-frozen snapshot of the registry data at declaration time. */
  data: T;
}

/** Real calendar day-key check (the round-trip discipline — Date.UTC would
 *  silently roll 2026-13-40 into February). */
function isRealDayKey(dayKey: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dayKey || "").trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Deep-freeze — the pack (and everything inside it) is immutable. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/** The snapshot: a structured clone, frozen in place. A version never
 *  aliases the live registry (an edit to the live data is a NEW version,
 *  declared with its own snapshot). */
function snapshotOf<T>(data: T): T {
  return deepFreeze(structuredClone(data));
}

// ─── The register ───────────────────────────────────────────────────────────

/** packId → sorted (ascending) list of registered packs. */
const REGISTER = new Map<string, RulePack[]>();

/**
 * Declare a pack version. Refuses:
 *   - a version ≤ the pack's existing maximum (versions only move forward);
 *   - a repeat of an existing version number;
 *   - a malformed meta (no packId, version < 1, a non-real effectiveFrom,
 *     no verifyBy, no sources).
 * The data arrives as a plain structure and is deep-frozen as a snapshot.
 */
export function registerRulePack<T>(
  declaration: { meta: RulePackMeta; data: T }
): RulePack<T> {
  const { meta, data } = declaration;
  if (!meta || typeof meta.packId !== "string" || !meta.packId.trim()) {
    throw new Error("A rule pack needs a packId.");
  }
  if (!Number.isInteger(meta.version) || meta.version < 1) {
    throw new Error(`Rule pack "${meta.packId}": the version must be a whole number ≥ 1.`);
  }
  if (!isRealDayKey(meta.effectiveFrom)) {
    throw new Error(`Rule pack "${meta.packId}" v${meta.version}: effectiveFrom must be a real calendar date (YYYY-MM-DD).`);
  }
  if (typeof meta.verifyBy !== "string" || !meta.verifyBy.trim()) {
    throw new Error(`Rule pack "${meta.packId}" v${meta.version}: verifyBy is required — unverified legal data is never registered (the anti-fabrication contract).`);
  }
  if (!Array.isArray(meta.sources) || meta.sources.length === 0) {
    throw new Error(`Rule pack "${meta.packId}" v${meta.version}: at least one source/citation is required.`);
  }

  const existing = REGISTER.get(meta.packId) ?? [];
  const maxVersion = existing.length > 0 ? existing[existing.length - 1].meta.version : 0;
  if (meta.version <= maxVersion) {
    throw new Error(
      `Rule pack "${meta.packId}": version ${meta.version} does not advance the register (current maximum ${maxVersion}) — versions only move forward.`
    );
  }

  const pack: RulePack<T> = {
    meta: deepFreeze({ ...meta, sources: [...meta.sources] }),
    data: snapshotOf(data),
  };
  REGISTER.set(meta.packId, [...existing, pack]);
  return pack;
}

/** Latest by default, pinned where reproducibility matters; unknown
 *  pack/version → null (never a guess). */
export function getRulePack<T = unknown>(packId: string, version?: number): RulePack<T> | null {
  const packs = REGISTER.get(packId);
  if (!packs || packs.length === 0) return null;
  if (version === undefined) {
    return packs[packs.length - 1] as RulePack<T>;
  }
  const found = packs.find((p) => p.meta.version === version);
  return (found as RulePack<T>) ?? null;
}

/** The register: every pack's ids + declared versions (ascending). */
export function listRulePacks(): Array<{ packId: string; versions: number[]; latest: number }> {
  const rows: Array<{ packId: string; versions: number[]; latest: number }> = [];
  for (const [packId, packs] of REGISTER.entries()) {
    rows.push({
      packId,
      versions: packs.map((p) => p.meta.version),
      latest: packs[packs.length - 1].meta.version,
    });
  }
  return rows.sort((a, b) => a.packId.localeCompare(b.packId));
}

/** Test/audit instrument: the register is empty again (used by the battery
 *  to pin monotonicity without cross-test contamination). */
export function resetRulePackRegisterForTests(): void {
  REGISTER.clear();
}
