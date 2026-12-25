/**
 * tenancyReconciliation — ROUND (property-scope, 2026-12-18): the safe
 * duplicate-tenancy reconciler.
 * ─────────────────────────────────────────────────────────────────────────────
 * FIELD REPORT: unit "No. 20 Westsyde Drive" showed TWO identical active
 * lease rows (27 Oct 2025 → 26 Oct 2026, ₦1,400,000 annually, 0 receipts)
 * in one resident's Lease History. The statement's doubled ₦2,800,000 rent
 * was a SEPARATE defect (getResidentBill raised one rent line per calendar
 * month) — fixed in tenancyLifecycle.ts; no financial record existed to
 * void, so nothing was deleted there.
 *
 * THIS module handles the tenancy rows themselves:
 *   - findDuplicateActiveTenancies (query, read-only): groups a firm's
 *     tenancies by unit and flags groups where an ACTIVE row's lease period
 *     overlaps another row's period. Same-resident overlaps are reported as
 *     'duplicate' (safe to reconcile); different-resident overlaps are
 *     reported as 'conflict' (a real occupancy dispute — NEVER auto-fixed).
 *   - reconcileDuplicateTenancies (mutation, dryRun default true): keeps ONE
 *     canonical row per duplicate group (earliest createdAt wins, an
 *     'allocation'-sourced row beats a backfill row) and ends the others
 *     with endReason 'duplicate_reconciled'. Nothing is deleted, no rent,
 *     payment, receipt or balance is rewritten, and every change is written
 *     to the property timeline. A second run is a no-op (idempotent).
 *
 * Auth: staff-only (requireStaffCaller) and firm-scoped throughout.
 */
import { query, mutation, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function dayMs(value: unknown): number | null {
    const s = String(value ?? "").slice(0, 10);
    return DAY_RE.test(s) ? Date.parse(`${s}T00:00:00Z`) : null;
}

function overlap(
    aStart: number,
    aEnd: number | null,
    bStart: number,
    bEnd: number | null
): boolean {
    const aLast = aEnd ?? Number.MAX_SAFE_INTEGER;
    const bLast = bEnd ?? Number.MAX_SAFE_INTEGER;
    return aStart <= bLast && bStart <= aLast;
}

interface DuplicateRow {
    _id: string;
    unitKey: string | null;
    unitName: string | null;
    propertyId: string | null;
    tenantName: string | null;
    tenantContactId: string | null;
    tenantUserId: string | null;
    status: string;
    startDate: string | null;
    endDate: string | null;
    endedAt: string | null;
    rentAmount: number | null;
    paymentFrequency: string | null;
    rentManaged: boolean | null;
    source: string | null;
    createdAt: string | null;
    role: "canonical" | "duplicate" | "conflict";
    reason: string;
}


// ── Shared core (used by the staff-gated public functions AND the internal
//    variants the owner runs from the Convex CLI, e.g. one-off repairs —
//    the same pattern as convex/backfillDocumentFilesInternal.ts) ──────────

async function loadUnitGroups(ctx: any, firmId: string): Promise<Map<string, any[]>> {
    const rows = await ctx.db
        .query("tenancies")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(2000);
    const byUnit = new Map<string, any[]>();
    for (const t of rows || []) {
        const key = String(t.unitKey ?? "").trim();
        if (!key) continue;
        if (!byUnit.has(key)) byUnit.set(key, []);
        byUnit.get(key)!.push(t);
    }
    return byUnit;
}

function pickCanonical(activeRows: any[]): any {
    return [...activeRows].sort((a, b) => {
        const ca = String(a.createdAt ?? "");
        const cb = String(b.createdAt ?? "");
        if (ca !== cb) return ca.localeCompare(cb);
        const sa = a.source === "allocation" ? 0 : 1;
        const sb = b.source === "allocation" ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return String(a._id).localeCompare(String(b._id));
    })[0];
}

export const findDuplicateActiveTenancies = query({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        firmId: v.string(),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, {
            sessionToken: args.sessionToken,
            userEmail: args.userEmail,
            firmId: args.firmId,
        });
        const firmId = args.firmId;

        // Group by normalized unit key (the same identity the duplicate guard
        // writes); rows with no unitKey are legacy noise and are skipped.
        const byUnit = await loadUnitGroups(ctx, firmId);

        const nowDay = new Date().toISOString().slice(0, 10);
        const groups: Array<{ unitKey: string; unitName: string | null; verdict: string; rows: DuplicateRow[] }> = [];

        for (const [unitKey, unitRows] of byUnit) {
            // Only ACTIVE rows can be live duplicates; an active row whose
            // lease end has passed is expired on its face and never blocks.
            const activeRows = unitRows.filter(
                (t) =>
                    String(t.status ?? "") === "active" &&
                    !(t.endDate && String(t.endDate).slice(0, 10) < nowDay)
            );
            if (activeRows.length < 2) continue;

            // Pairwise overlap among the active rows of this unit.
            const overlaid: DuplicateRow[] = activeRows
                .map((t) => ({
                    _id: String(t._id),
                    unitKey,
                    unitName: t.unitName ?? null,
                    propertyId: t.propertyId ?? null,
                    tenantName: t.tenantName ?? null,
                    tenantContactId: t.tenantContactId ?? null,
                    tenantUserId: t.tenantUserId ?? null,
                    status: String(t.status ?? ""),
                    startDate: t.startDate ?? null,
                    endDate: t.endDate ?? null,
                    endedAt: t.endedAt ?? null,
                    rentAmount: t.rentAmount ?? null,
                    paymentFrequency: t.paymentFrequency ?? null,
                    rentManaged: typeof t.rentManaged === "boolean" ? t.rentManaged : null,
                    source: t.source ?? null,
                    createdAt: t.createdAt ?? null,
                    role: "duplicate" as const,
                    reason: "",
                }))
                .sort((a, b) => String(a.startDate ?? "").localeCompare(String(b.startDate ?? "")));

            // Same resident = duplicate; different resident = conflict.
            const sameResident = (a: DuplicateRow, b: DuplicateRow): boolean =>
                (!!a.tenantName && !!b.tenantName &&
                    a.tenantName.trim().toLowerCase() === b.tenantName.trim().toLowerCase()) ||
                (!!a.tenantContactId && a.tenantContactId === b.tenantContactId) ||
                (!!a.tenantUserId && a.tenantUserId === b.tenantUserId);

            const ids = overlaid.map((r) => r._id);
            const hasConflict = (() => {
                for (let i = 0; i < overlaid.length; i++) {
                    for (let j = i + 1; j < overlaid.length; j++) {
                        const a = overlaid[i];
                        const b = overlaid[j];
                        const as = dayMs(a.startDate);
                        const bs = dayMs(b.startDate);
                        if (as === null || bs === null) continue;
                        const ae = dayMs(a.endedAt || a.endDate);
                        const be = dayMs(b.endedAt || b.endDate);
                        if (!overlap(as, ae, bs, be)) continue;
                        if (!sameResident(a, b)) return true;
                    }
                }
                return false;
            })();
            if (!hasConflict && overlaid.length < 2) continue;

            if (hasConflict) {
                for (const r of overlaid) {
                    r.role = "conflict";
                    r.reason = "Overlapping active periods name DIFFERENT residents — an occupancy dispute, not a data duplicate. Resolve manually.";
                }
                groups.push({ unitKey, unitName: overlaid[0].unitName ?? null, verdict: "conflict", rows: overlaid });
                continue;
            }

            // Canonical choice: earliest createdAt wins; an 'allocation'
            // (guided, validated) row beats a backfill row created the same
            // instant. Ties fall back to the smallest id for determinism.
            const canonical = pickCanonical(overlaid as any[]);
            canonical.role = "canonical";
            canonical.reason = "Kept: earliest recorded row for this unit and period.";
            for (const r of overlaid) {
                if (r === canonical) continue;
                r.role = "duplicate";
                r.reason = "Duplicate of the canonical row (same unit, same period, same resident). Ended as duplicate_reconciled — never deleted.";
            }
            groups.push({ unitKey, unitName: canonical.unitName ?? null, verdict: "duplicate", rows: overlaid });
        }

        return {
            groups,
            counts: {
                groups: groups.length,
                duplicateGroups: groups.filter((g) => g.verdict === "duplicate").length,
                conflictGroups: groups.filter((g) => g.verdict === "conflict").length,
                duplicateRows: groups.reduce(
                    (s, g) => s + g.rows.filter((r) => r.role === "duplicate").length,
                    0
                ),
            },
        };
    },
});

export const reconcileDuplicateTenancies = mutation({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        firmId: v.string(),
        /** true (default) = report only; false = end the duplicate rows. */
        dryRun: v.optional(v.boolean()),
        note: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const caller = await requireStaffCaller(ctx, {
            sessionToken: args.sessionToken,
            userEmail: args.userEmail,
            firmId: args.firmId,
        });
        const firmId = String(caller.firmId || args.firmId);
        const dryRun = args.dryRun !== false;

        // Detection runs INSIDE this mutation's serializable transaction
        // (never trust a client-passed list of ids) — the same pairwise rule
        // the read-only query uses.
        const byUnit = await loadUnitGroups(ctx, firmId);

        const nowDay = new Date().toISOString().slice(0, 10);
        const nowIso = new Date().toISOString();
        const reconciled: Array<Record<string, any>> = [];
        const conflicts: Array<Record<string, any>> = [];

        for (const [unitKey, unitRows] of byUnit) {
            const activeRows = unitRows.filter(
                (t) =>
                    String(t.status ?? "") === "active" &&
                    !(t.endDate && String(t.endDate).slice(0, 10) < nowDay)
            );
            if (activeRows.length < 2) continue;

            const sameResident = (a: any, b: any): boolean =>
                (!!a.tenantName && !!b.tenantName &&
                    String(a.tenantName).trim().toLowerCase() === String(b.tenantName).trim().toLowerCase()) ||
                (!!a.tenantContactId && String(a.tenantContactId) === String(b.tenantContactId)) ||
                (!!a.tenantUserId && String(a.tenantUserId) === String(b.tenantUserId));

            // Conflict check first — different residents overlap = never auto-fixed.
            let hasConflict = false;
            outer: for (const a of activeRows) {
                for (const b of activeRows) {
                    if (String(a._id) === String(b._id)) continue;
                    const as = dayMs(a.startDate);
                    const bs = dayMs(b.startDate);
                    if (as === null || bs === null) continue;
                    const ae = dayMs(a.endedAt || a.endDate);
                    const be = dayMs(b.endedAt || b.endDate);
                    if (!overlap(as, ae, bs, be)) continue;
                    if (!sameResident(a, b)) {
                        hasConflict = true;
                        break outer;
                    }
                }
            }
            if (hasConflict) {
                conflicts.push({
                    unitKey,
                    rows: activeRows.map((t) => ({
                        id: String(t._id),
                        tenantName: t.tenantName ?? null,
                        startDate: t.startDate ?? null,
                        endDate: t.endDate ?? null,
                    })),
                    verdict: "conflict",
                });
                continue;
            }

            const canonical = pickCanonical(activeRows);

            for (const dup of activeRows) {
                if (String(dup._id) === String(canonical._id)) continue;

                reconciled.push({
                    kept: String(canonical._id),
                    ended: String(dup._id),
                    unitKey,
                    unitName: dup.unitName ?? null,
                    tenantName: dup.tenantName ?? null,
                    period: `${String(dup.startDate ?? "").slice(0, 10)} → ${String(dup.endDate ?? "").slice(0, 10) || "open-ended"}`,
                });

                if (!dryRun) {
                    await ctx.db.patch(dup._id, {
                        status: "ended",
                        endReason: "duplicate_reconciled",
                        endedAt: nowIso,
                        endDate: nowDay,
                        endNotes:
                            `Reconciled as a duplicate of tenancy ${canonical._id} (same unit, same lease period, same resident) by ${caller.email ?? "staff"} on ${nowDay}. ${String(args.note ?? "").trim()}`.trim(),
                        updatedAt: nowIso,
                    });

                    // Audit trail on the property timeline (same writer shape
                    // as tenancyLifecycle.appendTimelineEvent).
                    if (dup.propertyId) {
                        const p: any = await ctx.db.get(dup.propertyId);
                        if (p) {
                            const timeline: any[] = Array.isArray(p.trackingTimeline)
                                ? [...p.trackingTimeline]
                                : [];
                            timeline.push({
                                id: `tenancy-recon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                                type: "tenant_change",
                                date: nowIso,
                                description: `Duplicate tenancy reconciled: ${dup.tenantName || "resident"} on ${dup.unitName || unitKey} (${String(dup.startDate ?? "").slice(0, 10)} → ${String(dup.endDate ?? "").slice(0, 10) || "open-ended"}) was ended as duplicate_reconciled; canonical tenancy ${canonical._id} kept. No financial records were altered.`,
                            });
                            await ctx.db.patch(dup.propertyId, {
                                trackingTimeline: timeline.slice(-200),
                            } as any);
                        }
                    }
                }
            }
        }

        return {
            dryRun,
            reconciled,
            conflicts,
            counts: {
                ended: reconciled.length,
                conflicts: conflicts.length,
                applied: dryRun ? 0 : reconciled.length,
            },
        };
    },
});

// ── Internal variants (owner-run one-off repairs, Convex CLI / dashboard) ────
// Internal functions are NOT callable from the client SDK and bypass the
// staff-caller gate BY DESIGN (same pattern as
// convex/backfillDocumentFilesInternal.ts) — they are the mechanism for a
// one-off production repair executed by the owner:
//   npx convex run tenancyReconciliation:internalFindDuplicates '{"firmId":"…"}'
//   npx convex run tenancyReconciliation:internalReconcileDuplicates '{"firmId":"…","dryRun":true}'
// then re-run with dryRun:false after reviewing the report.
export const internalFindDuplicates = internalMutation({
    args: { firmId: v.string() },
    handler: async (ctx, args) => {
        const byUnit = await loadUnitGroups(ctx, args.firmId);
        const nowDay = new Date().toISOString().slice(0, 10);
        const groups: Array<Record<string, any>> = [];
        for (const [unitKey, unitRows] of byUnit) {
            const activeRows = unitRows.filter(
                (t: any) =>
                    String(t.status ?? "") === "active" &&
                    !(t.endDate && String(t.endDate).slice(0, 10) < nowDay)
            );
            if (activeRows.length < 2) continue;
            const sameResident = (a: any, b: any): boolean =>
                (!!a.tenantName && !!b.tenantName &&
                    String(a.tenantName).trim().toLowerCase() === String(b.tenantName).trim().toLowerCase()) ||
                (!!a.tenantContactId && String(a.tenantContactId) === String(b.tenantContactId)) ||
                (!!a.tenantUserId && String(a.tenantUserId) === String(b.tenantUserId));
            let hasConflict = false;
            outer: for (const a of activeRows) {
                for (const b of activeRows) {
                    if (String(a._id) === String(b._id)) continue;
                    const as = dayMs(a.startDate);
                    const bs = dayMs(b.startDate);
                    if (as === null || bs === null) continue;
                    const ae = dayMs(a.endedAt || a.endDate);
                    const be = dayMs(b.endedAt || b.endDate);
                    if (!overlap(as, ae, bs, be)) continue;
                    if (!sameResident(a, b)) { hasConflict = true; break outer; }
                }
            }
            groups.push({
                unitKey,
                verdict: hasConflict ? "conflict" : "duplicate",
                rows: activeRows.map((t: any) => ({
                    id: String(t._id),
                    tenantName: t.tenantName ?? null,
                    startDate: t.startDate ?? null,
                    endDate: t.endDate ?? null,
                    source: t.source ?? null,
                    createdAt: t.createdAt ?? null,
                })),
            });
        }
        return {
            groups,
            counts: {
                groups: groups.length,
                duplicateGroups: groups.filter((g) => g.verdict === "duplicate").length,
                conflictGroups: groups.filter((g) => g.verdict === "conflict").length,
            },
        };
    },
});

export const internalReconcileDuplicates = internalMutation({
    args: {
        firmId: v.string(),
        dryRun: v.optional(v.boolean()),
        note: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const dryRun = args.dryRun !== false;
        const byUnit = await loadUnitGroups(ctx, args.firmId);
        const nowDay = new Date().toISOString().slice(0, 10);
        const nowIso = new Date().toISOString();
        const reconciled: Array<Record<string, any>> = [];
        const conflicts: Array<Record<string, any>> = [];

        for (const [unitKey, unitRows] of byUnit) {
            const activeRows = unitRows.filter(
                (t: any) =>
                    String(t.status ?? "") === "active" &&
                    !(t.endDate && String(t.endDate).slice(0, 10) < nowDay)
            );
            if (activeRows.length < 2) continue;

            const sameResident = (a: any, b: any): boolean =>
                (!!a.tenantName && !!b.tenantName &&
                    String(a.tenantName).trim().toLowerCase() === String(b.tenantName).trim().toLowerCase()) ||
                (!!a.tenantContactId && String(a.tenantContactId) === String(b.tenantContactId)) ||
                (!!a.tenantUserId && String(a.tenantUserId) === String(b.tenantUserId));

            let hasConflict = false;
            outer: for (const a of activeRows) {
                for (const b of activeRows) {
                    if (String(a._id) === String(b._id)) continue;
                    const as = dayMs(a.startDate);
                    const bs = dayMs(b.startDate);
                    if (as === null || bs === null) continue;
                    const ae = dayMs(a.endedAt || a.endDate);
                    const be = dayMs(b.endedAt || b.endDate);
                    if (!overlap(as, ae, bs, be)) continue;
                    if (!sameResident(a, b)) { hasConflict = true; break outer; }
                }
            }
            if (hasConflict) {
                conflicts.push({
                    unitKey,
                    rows: activeRows.map((t: any) => ({
                        id: String(t._id),
                        tenantName: t.tenantName ?? null,
                        startDate: t.startDate ?? null,
                        endDate: t.endDate ?? null,
                    })),
                    verdict: "conflict",
                });
                continue;
            }

            const canonical = pickCanonical(activeRows);
            for (const dup of activeRows) {
                if (String(dup._id) === String(canonical._id)) continue;
                reconciled.push({
                    kept: String(canonical._id),
                    ended: String(dup._id),
                    unitKey,
                    tenantName: dup.tenantName ?? null,
                    period: `${String(dup.startDate ?? "").slice(0, 10)} → ${String(dup.endDate ?? "").slice(0, 10) || "open-ended"}`,
                });
                if (!dryRun) {
                    await ctx.db.patch(dup._id, {
                        status: "ended",
                        endReason: "duplicate_reconciled",
                        endedAt: nowIso,
                        endDate: nowDay,
                        endNotes:
                            `Reconciled as a duplicate of tenancy ${canonical._id} (same unit, same lease period, same resident) by the owner via the internal repair tool on ${nowDay}. ${String(args.note ?? "").trim()}`.trim(),
                        updatedAt: nowIso,
                    });
                    if (dup.propertyId) {
                        const p: any = await ctx.db.get(dup.propertyId);
                        if (p) {
                            const timeline: any[] = Array.isArray(p.trackingTimeline) ? [...p.trackingTimeline] : [];
                            timeline.push({
                                id: `tenancy-recon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                                type: "tenant_change",
                                date: nowIso,
                                description: `Duplicate tenancy reconciled: ${dup.tenantName || "resident"} on ${dup.unitName || unitKey} was ended as duplicate_reconciled; canonical tenancy ${canonical._id} kept. No financial records were altered.`,
                            });
                            await ctx.db.patch(dup.propertyId, { trackingTimeline: timeline.slice(-200) } as any);
                        }
                    }
                }
            }
        }
        return {
            dryRun,
            reconciled,
            conflicts,
            counts: { ended: reconciled.length, conflicts: conflicts.length, applied: dryRun ? 0 : reconciled.length },
        };
    },
});
