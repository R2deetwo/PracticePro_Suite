/**
 * bulkUnits — the bulk unit generation planner (Atrium remediation §3).
 * ─────────────────────────────────────────────────────────────────────────
 * Pure planner: turns the manager's generation request into a PREVIEW of
 * the exact records to be created, each checked against the estate's
 * existing units with the SAME composite-identity rule individual creation
 * uses (unitTypology.unitIdentityKey — one validation, every entry point).
 *
 * Nothing is written here. The UnitsConsole commits the plan row-by-row
 * through addUnit (→ convex addUnitToProperty), which re-runs the same
 * duplicate guard server-side — the preview can never drift from what the
 * server will actually accept.
 *
 * Modes (§3):
 *   block      — one block: "Block A, Flats 1–12"
 *   standalone — "Houses 1–6" (no block, by design)
 *   mixed      — several blocks AND standalone houses in ONE operation
 *   manual     — free-typed labels for irregular configurations
 */

import {
    findDuplicateUnit,
    type IdentityBearingUnit,
} from './unitTypology';
import type { AccommodationType } from './unitTypology';

export type BulkMode = 'block' | 'standalone' | 'mixed' | 'manual';

export interface BulkRange {
    /** Block/Wing label — empty for standalone rows. */
    block: string;
    from: number;
    to: number;
    /** Label template prefix, e.g. 'Flat' → 'Flat 3', or 'House' → 'House 3'. */
    prefix: string;
    /** Accommodation type stamped on every generated row of this range. */
    accommodationType: string;
}

export interface BulkPlanInput {
    propertyId: string;
    mode: BulkMode;
    /** block mode: one range. mixed mode: several block ranges. */
    blockRanges?: BulkRange[];
    /** standalone + mixed: the houses/bungalows range (no block). */
    standalone?: BulkRange;
    /** manual mode: the manager's own rows. */
    manual?: Array<{ unitLabel: string; block?: string; accommodationType: string }>;
}

export interface BulkPreviewRow {
    unitLabel: string;
    block: string;
    accommodationType: string;
    /** false → a duplicate of an existing unit, or a duplicate within this plan. */
    ok: boolean;
    /** Human reason when ok is false. */
    reason?: string;
    /** Stable preview key. */
    key: string;
}

export interface BulkPlan {
    rows: BulkPreviewRow[];
    newCount: number;
    conflictCount: number;
    invalidCount: number;
}

const expandRange = (r: BulkRange): Array<{ unitLabel: string; block: string; accommodationType: string }> => {
    const out: Array<{ unitLabel: string; block: string; accommodationType: string }> = [];
    const from = Math.max(1, Math.min(r.from, r.to));
    const to = Math.min(200, Math.max(r.from, r.to));
    for (let n = from; n <= to; n++) {
        out.push({ unitLabel: `${r.prefix} ${n}`, block: r.block, accommodationType: r.accommodationType });
    }
    return out;
};

/**
 * Build the creation plan. Ranges that are empty or reversed produce
 * invalid rows (never silently dropped), so the manager sees exactly what
 * will and will not be committed.
 */
export function planBulkUnits(input: BulkPlanInput, existingUnits: IdentityBearingUnit[]): BulkPlan {
    const requested: Array<{ unitLabel: string; block: string; accommodationType: string; valid: boolean; invalidReason?: string }> = [];

    const addRange = (r: BulkRange | undefined, requireBlock: boolean) => {
        if (!r) return;
        const prefix = String(r.prefix ?? '').trim();
        if (!prefix || !Number.isFinite(r.from) || !Number.isFinite(r.to) || Math.max(1, Math.min(r.from, r.to)) > Math.min(200, Math.max(r.from, r.to))) {
            requested.push({
                unitLabel: prefix ? `${prefix} (invalid range ${r.from}–${r.to})` : '(no label prefix)',
                block: String(r.block ?? ''),
                accommodationType: String(r.accommodationType ?? ''),
                valid: false,
                invalidReason: !prefix ? 'A label prefix is required.' : 'The numbering range is invalid.',
            });
            return;
        }
        if (requireBlock && !String(r.block ?? '').trim()) {
            requested.push({
                unitLabel: `${prefix} ${r.from}–${r.to}`,
                block: '',
                accommodationType: String(r.accommodationType ?? ''),
                valid: false,
                invalidReason: 'A block-range needs a Block/Wing label.',
            });
            return;
        }
        for (const row of expandRange(r)) requested.push({ ...row, valid: true });
    };

    if (input.mode === 'block') {
        addRange(input.blockRanges?.[0], true);
    } else if (input.mode === 'standalone') {
        addRange(input.standalone, false);
    } else if (input.mode === 'mixed') {
        for (const r of input.blockRanges ?? []) addRange(r, true);
        addRange(input.standalone, false);
    } else {
        for (const m of input.manual ?? []) {
            const label = String(m.unitLabel ?? '').trim();
            requested.push({
                unitLabel: label || '(blank label)',
                block: String(m.block ?? ''),
                accommodationType: String(m.accommodationType ?? 'Flat'),
                valid: !!label,
                invalidReason: label ? undefined : 'A unit label is required.',
            });
        }
    }

    const rows: BulkPreviewRow[] = [];
    const seen = new Set<string>();
    let newCount = 0;
    let conflictCount = 0;
    let invalidCount = 0;

    for (const r of requested) {
        const key = `${r.block}::${r.unitLabel}`;
        if (!r.valid) {
            rows.push({ unitLabel: r.unitLabel, block: r.block, accommodationType: r.accommodationType, ok: false, reason: r.invalidReason, key: `${key}::${rows.length}` });
            invalidCount += 1;
            continue;
        }
        // Duplicate WITHIN the plan (same composite identity twice).
        if (seen.has(key)) {
            rows.push({ unitLabel: r.unitLabel, block: r.block, accommodationType: r.accommodationType, ok: false, reason: 'Repeated within this generation plan.', key: `${key}::${rows.length}` });
            conflictCount += 1;
            continue;
        }
        seen.add(key);
        // Duplicate against the estate's EXISTING units — the same composite
        // identity rule the server enforces on commit.
        const dup = findDuplicateUnit(input.propertyId, { block: r.block, unitLabel: r.unitLabel }, existingUnits);
        if (dup) {
            rows.push({ unitLabel: r.unitLabel, block: r.block, accommodationType: r.accommodationType, ok: false, reason: `Already exists (${String(dup.unitName ?? dup.name ?? '')}${dup.block ? ` · ${dup.block}` : ''}).`, key: `${key}::${rows.length}` });
            conflictCount += 1;
            continue;
        }
        rows.push({ unitLabel: r.unitLabel, block: r.block, accommodationType: r.accommodationType, ok: true, key });
        newCount += 1;
    }

    return { rows, newCount, conflictCount, invalidCount };
}
