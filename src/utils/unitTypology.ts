/**
 * unitTypology — the mixed-estate typology layer (Atrium remediation, §2).
 * ─────────────────────────────────────────────────────────────────────────
 * The portfolio mixes STANDALONE dwellings (house, bungalow, detached
 * duplex, semi-detached) with MULTI-UNIT structures (block of flats,
 * apartment building, terrace row) inside the SAME estate. This module is
 * the one vocabulary for that distinction — pure, dependency-free, and
 * mirrored server-side in convex/unitTypology.ts (the two copies are pinned
 * to the same truth by tests/unit/atriumUnitsTypology.test.ts, the same
 * convention as tenancyLifecycle's rentDecision).
 *
 * Data model: unit objects (embedded `properties.units[]` entries AND
 * property-as-unit rows) carry two OPTIONAL fields:
 *   accommodationType — 'House' | 'Bungalow' | … (see lists below)
 *   block             — the Block/Wing label, e.g. 'Block A' (empty for
 *                       standalone dwellings, where it is legitimately NOT
 *                       part of the unit's identity).
 * Both are additive and absent on legacy rows — absence never implies a
 * classification (§8: no invented classifications for legacy records).
 *
 * Identity: a unit label ("Flat 4") is NOT globally unique — Palm Grove
 * Court / Block A / Flat 4 and Palm Grove Court / Block B / Flat 4 must
 * coexist. The duplicate-prevention key is therefore the composite
 *   propertyId :: normalized block :: normalized label
 * and ONLY that composite may reject a creation.
 */

// ── Accommodation vocabulary ───────────────────────────────────────────────

export type AccommodationType =
    | 'House'
    | 'Bungalow'
    | 'Detached Duplex'
    | 'Semi-Detached'
    | 'Detached House'
    | 'Terrace House'
    | 'Flat'
    | 'Apartment'
    | 'Penthouse'
    | 'Maisonette'
    | 'Duplex (Block Unit)'
    | 'Boys Quarters (BQ)'
    | 'Shop'
    | 'Office';

/** Standalone dwellings — first-class single-occupancy accommodation types
 *  (§2.3). Block/Wing is optional-and-usually-absent for these; the house
 *  identifies itself by its own house/plot/street label. */
export const STANDALONE_TYPES: readonly string[] = [
    'House', 'Detached House', 'Bungalow', 'Detached Duplex', 'Semi-Detached',
];

/** Multi-unit structure members — units that belong to a block/terrace and
 *  normally carry a Block/Wing identifier (§2.4). */
export const MULTI_UNIT_TYPES: readonly string[] = [
    'Flat', 'Apartment', 'Penthouse', 'Maisonette', 'Duplex (Block Unit)', 'Terrace House',
];

/** Separately lettable sub-units — only created when the manager explicitly
 *  configures one (§2.3): a Boys' Quarters behind an otherwise
 *  single-occupancy house. */
export const SUB_UNIT_TYPES: readonly string[] = ['Boys Quarters (BQ)'];

export const COMMERCIAL_TYPES: readonly string[] = ['Shop', 'Office'];

/** The creation-modal groups, in display order. */
export const ACCOMMODATION_GROUPS: { group: string; types: readonly string[] }[] = [
    { group: 'Standalone dwellings', types: STANDALONE_TYPES },
    { group: 'Flats & apartments (multi-unit structures)', types: MULTI_UNIT_TYPES },
    { group: 'Sub-units (explicitly configured)', types: SUB_UNIT_TYPES },
    { group: 'Commercial', types: COMMERCIAL_TYPES },
];

export function isStandaloneType(t: unknown): boolean {
    return STANDALONE_TYPES.includes(String(t ?? '').trim());
}

/** Flat-like labels still group as flats even when accommodationType is
 *  unset on a legacy row — but ONLY from explicit wording, never from a
 *  missing Block field (§2.6: empty Block ≠ standalone house). */
function labelSaysFlatLike(label: unknown): boolean {
    return /\b(flat|apartment|penthouse|maisonette|duplex|terrace)\b/i.test(String(label ?? ''));
}

export function labelSaysStandalone(label: unknown): boolean {
    return /\b(house|bungalow|semi[- ]?detached|detached duplex|villa)\b/i.test(String(label ?? ''));
}

// ── Unit-shape accessors (embedded entry OR property-as-unit row) ──────────

export interface TypologyFields {
    accommodationType?: string;
    block?: string;
    unitName?: string;
    name?: string;
    propertyType?: string;
}

export function accommodationTypeOf(unit: TypologyFields): string {
    return String((unit as any)?.accommodationType ?? '').trim();
}

export function blockOf(unit: TypologyFields): string {
    const b = String((unit as any)?.block ?? '').trim();
    return b;
}

// ── Composite identity + duplicate prevention (§2.5) ───────────────────────

/** Normalize one identity component: casefold, collapse whitespace, drop
 *  separator punctuation that carries no identity ("Flat 4." == "flat-4"). */
export function normalizeIdentityComponent(s: unknown): string {
    return String(s ?? '')
        .toLowerCase()
        .replace(/[.,'"’]+/g, ' ')
        .replace(/[\s_-]+/g, ' ')
        .trim();
}

/**
 * The composite unit identity key. Two units collide ONLY when property,
 * block and label all match — "House 4" (no block) and "Block A / Flat 4"
 * never collide, while "Block A / Flat 4" and "Block A / Flat 4" always do.
 */
export function unitIdentityKey(input: {
    propertyId: string;
    block?: string | null;
    unitLabel: string;
}): string {
    return [
        normalizeIdentityComponent(input.propertyId),
        normalizeIdentityComponent(input.block ?? ''),
        normalizeIdentityComponent(input.unitLabel),
    ].join('::');
}

export interface IdentityBearingUnit {
    id?: string;
    unitName?: string;
    name?: string;
    block?: string;
    accommodationType?: string;
}

export function identityOfUnit(propertyId: string, unit: IdentityBearingUnit): string {
    const label = String(unit?.unitName ?? unit?.name ?? '').trim();
    return unitIdentityKey({ propertyId, block: blockOf(unit), unitLabel: label });
}

/**
 * Duplicate scan against a list of existing units. Returns the conflicting
 * unit (if any). `excludeId` supports the edit case (a unit never conflicts
 * with itself).
 */
export function findDuplicateUnit(
    propertyId: string,
    candidate: { block?: string | null; unitLabel: string },
    existing: IdentityBearingUnit[],
    excludeId?: string
): IdentityBearingUnit | null {
    const key = unitIdentityKey({ propertyId, block: candidate.block, unitLabel: candidate.unitLabel });
    if (!normalizeIdentityComponent(candidate.unitLabel)) return null; // empty label handled by required-field validation
    for (const u of existing) {
        if (excludeId && String(u?.id ?? '') === String(excludeId)) continue;
        if (!String(u?.unitName ?? u?.name ?? '').trim()) continue;
        if (identityOfUnit(propertyId, u) === key) return u;
    }
    return null;
}

// ── Group: Block behaviour (§2.6) ──────────────────────────────────────────

/** The one label standalone dwellings group under — never "Unknown Block"
 *  or "Unassigned". */
export const STANDALONE_GROUP_LABEL = 'Standalone Houses & Bungalows';
export const FLATS_NO_BLOCK_GROUP_LABEL = 'Flats & Apartments — Block not set';
export const COMMERCIAL_GROUP_LABEL = 'Commercial Units';
export const OTHER_GROUP_LABEL = 'Other Units';

/**
 * The Group: Block header for one unit. Rules (§2.6):
 *   1. explicit block/wing → the block header ("Block A");
 *   2. standalone accommodation type → 'Standalone Houses & Bungalows';
 *   3. flat-like type OR flat-like label → 'Flats & Apartments — Block not
 *      set' (an honest header for an incomplete legacy record — it is NOT
 *      auto-classified as a standalone house merely because Block is empty);
 *   4. commercial type → 'Commercial Units';
 *   5. anything else → 'Other Units'.
 */
export function blockGroupLabel(unit: TypologyFields): string {
    const block = blockOf(unit);
    if (block) return block;
    const type = accommodationTypeOf(unit);
    const label = String(unit?.unitName ?? unit?.name ?? '');
    if (isStandaloneType(type)) return STANDALONE_GROUP_LABEL;
    if (type && SUB_UNIT_TYPES.includes(type)) return STANDALONE_GROUP_LABEL;
    if (type && MULTI_UNIT_TYPES.includes(type)) return FLATS_NO_BLOCK_GROUP_LABEL;
    if (type && COMMERCIAL_TYPES.includes(type)) return COMMERCIAL_GROUP_LABEL;
    // No accommodationType on a legacy record — infer ONLY from explicit
    // wording in the label (never from the absence of a Block value).
    if (labelSaysStandalone(label)) return STANDALONE_GROUP_LABEL;
    if (labelSaysFlatLike(label)) return FLATS_NO_BLOCK_GROUP_LABEL;
    if (String(unit?.propertyType ?? '') === 'Commercial') return COMMERCIAL_GROUP_LABEL;
    return OTHER_GROUP_LABEL;
}

/** Sensible header order: blocks first (natural/numeric), then the named
 *  non-block groups in their fixed order. */
const NON_BLOCK_GROUP_ORDER: string[] = [
    STANDALONE_GROUP_LABEL,
    FLATS_NO_BLOCK_GROUP_LABEL,
    COMMERCIAL_GROUP_LABEL,
    OTHER_GROUP_LABEL,
];

export function compareBlockGroupLabels(a: string, b: string): number {
    const aIsBlock = /block|wing/i.test(a);
    const bIsBlock = /block|wing/i.test(b);
    if (aIsBlock !== bIsBlock) return aIsBlock ? -1 : 1;
    return a.localeCompare(b, undefined, { numeric: true });
}

export function sortBlockGroupLabels(labels: string[]): string[] {
    return [...labels].sort(compareBlockGroupLabels);
}
