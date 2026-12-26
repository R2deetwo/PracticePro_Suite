/**
 * BulkUnitGenerator — the mixed-estate bulk creation panel (§3).
 * ─────────────────────────────────────────────────────────────────────────
 * Four modes: block-based ("Block A, Flats 1–12"), standalone ("Houses
 * 1–6"), mixed (blocks AND standalone houses in ONE operation), and manual
 * free-typed labels for irregular configurations.
 *
 * Nothing is written until the manager confirms the PREVIEW: every
 * generated row is checked against the estate's existing units with the
 * SAME composite-identity rule individual creation uses
 * (unitTypology.unitIdentityKey — see utils/bulkUnits.planBulkUnits), so
 * duplicates and invalid ranges are visible BEFORE the commit. The commit
 * itself re-runs the server-side guard per row (addUnitToProperty), so the
 * preview can never drift from what the server accepts.
 */
import React, { useMemo, useState } from 'react';
import { Button, Card, Input, Select } from '../../ui';
import { Layers, Plus, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { planBulkUnits, type BulkMode, type BulkPreviewRow } from '../../../utils/bulkUnits';
import { ACCOMMODATION_GROUPS, type IdentityBearingUnit } from '../../../utils/unitTypology';

interface BulkUnitGeneratorProps {
    propertyId: string;
    propertyAddress: string;
    /** Every existing unit of the estate (embedded + sibling rows). */
    existingUnits: IdentityBearingUnit[];
    /** Commit one unit — the SAME addUnit path individual creation uses. */
    onCommitRow: (row: { unitLabel: string; block: string; accommodationType: string }) => Promise<void>;
    onDone: (created: number, first?: { unitLabel: string; block: string; accommodationType: string }) => void;
    onCancel: () => void;
}

const ACCOM_OPTIONS = ACCOMMODATION_GROUPS.flatMap((g) => g.types.map((t) => ({ value: t, label: t })));

const emptyRange = { block: '', from: 1, to: 6, prefix: 'Flat', accommodationType: 'Flat' };

const BulkUnitGenerator: React.FC<BulkUnitGeneratorProps> = ({
    propertyId, propertyAddress, existingUnits, onCommitRow, onDone, onCancel,
}) => {
    const [mode, setMode] = useState<BulkMode>('block');
    const [blockRange, setBlockRange] = useState({ ...emptyRange, prefix: 'Flat', accommodationType: 'Flat' });
    const [secondRange, setSecondRange] = useState<typeof emptyRange | null>(null);
    const [standalone, setStandalone] = useState({ block: '', from: 1, to: 6, prefix: 'House', accommodationType: 'House' });
    const [manualText, setManualText] = useState('');
    const [manualType, setManualType] = useState('Flat');
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState('');

    const plan = useMemo(() => {
        const manual = manualText
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .map((l) => {
                // "Block B, Flat 4" / "Block B — Flat 4" → block + label; bare label otherwise.
                const m = l.match(/^block\s+[a-z0-9]+\s*[,;:\-–—]\s*(.+)$/i);
                return m ? { block: m[0].split(/[,;:\-–—]/)[0].trim(), unitLabel: m[1].trim(), accommodationType: manualType } : { block: '', unitLabel: l, accommodationType: manualType };
            });
        return planBulkUnits(
            {
                propertyId,
                mode,
                blockRanges: mode === 'block' ? [blockRange] : mode === 'mixed' ? [blockRange, ...(secondRange ? [secondRange] : [])] : undefined,
                standalone: mode === 'standalone' || mode === 'mixed' ? standalone : undefined,
                manual: mode === 'manual' ? manual : undefined,
            },
            existingUnits,
        );
    }, [propertyId, mode, blockRange, secondRange, standalone, manualText, manualType, existingUnits]);

    const rowTone = (r: BulkPreviewRow) =>
        r.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';

    const commit = async () => {
        const ok = plan.rows.filter((r) => r.ok);
        if (ok.length === 0) return;
        setBusy(true);
        let created = 0;
        let first: { unitLabel: string; block: string; accommodationType: string } | undefined;
        for (const r of ok) {
            try {
                await onCommitRow({ unitLabel: r.unitLabel, block: r.block, accommodationType: r.accommodationType });
                if (!first) first = { unitLabel: r.unitLabel, block: r.block, accommodationType: r.accommodationType };
                created += 1;
                setProgress(`${created}/${ok.length} created…`);
            } catch {
                // The server guard rejected one row (stale duplicate) — stop and
                // report honestly; already-created rows stay.
                setBusy(false);
                setProgress('');
                onDone(created, first);
                return;
            }
        }
        setBusy(false);
        setProgress('');
        onDone(created, first);
    };

    return (
        <Card padding="md" className="border-primary-200 dark:border-primary-700">
            <div className="flex items-center justify-between gap-2 mb-3">
                <h4 className="text-sm font-bold text-slate-800 dark:text-white flex items-center gap-2">
                    <Layers className="w-4 h-4 text-primary-500" /> Bulk unit generation — {propertyAddress.split(',')[0] || 'estate'}
                </h4>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                <Select
                    label="Generation mode"
                    value={mode}
                    onChange={(e) => setMode(e.target.value as BulkMode)}
                    selectClassName="text-sm"
                >
                    <option value="block">Block-based — one block, numbered units</option>
                    <option value="standalone">Standalone — houses / bungalows</option>
                    <option value="mixed">Mixed — blocks AND standalone dwellings</option>
                    <option value="manual">Manual — type the labels</option>
                </Select>
                {mode !== 'manual' && (
                    <Select
                        label="Accommodation type"
                        options={ACCOM_OPTIONS}
                        value={mode === 'standalone' ? standalone.accommodationType : blockRange.accommodationType}
                        onChange={(e) => {
                            const t = e.target.value;
                            if (mode === 'standalone') setStandalone((s) => ({ ...s, accommodationType: t, prefix: t === 'Bungalow' ? 'Bungalow' : 'House' }));
                            else setBlockRange((r) => ({ ...r, accommodationType: t, prefix: t }));
                        }}
                        selectClassName="text-sm"
                    />
                )}
            </div>

            {(mode === 'block' || mode === 'mixed') && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-3">
                    <Input label="Block/Wing" value={blockRange.block} onChange={(e) => setBlockRange((r) => ({ ...r, block: e.target.value }))} placeholder="Block A" containerClassName="mb-0 sm:col-span-2" inputClassName="text-sm" />
                    <Input label="Label prefix" value={blockRange.prefix} onChange={(e) => setBlockRange((r) => ({ ...r, prefix: e.target.value }))} placeholder="Flat" containerClassName="mb-0" inputClassName="text-sm" />
                    <Input label="From #" type="number" min={1} value={blockRange.from} onChange={(e) => setBlockRange((r) => ({ ...r, from: Number(e.target.value) || 1 }))} containerClassName="mb-0" inputClassName="text-sm" />
                    <Input label="To #" type="number" min={1} value={blockRange.to} onChange={(e) => setBlockRange((r) => ({ ...r, to: Number(e.target.value) || 1 }))} containerClassName="mb-0" inputClassName="text-sm" />
                </div>
            )}
            {mode === 'mixed' && (
                <div className="mb-3">
                    {!secondRange ? (
                        <Button size="sm" variant="outline" icon={Plus} onClick={() => setSecondRange({ ...emptyRange })}>Add another block</Button>
                    ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                            <Input label="Second block" value={secondRange.block} onChange={(e) => setSecondRange((r) => (r ? { ...r, block: e.target.value } : r))} placeholder="Block B" containerClassName="mb-0 sm:col-span-2" inputClassName="text-sm" />
                            <Input label="Label prefix" value={secondRange.prefix} onChange={(e) => setSecondRange((r) => (r ? { ...r, prefix: e.target.value } : r))} containerClassName="mb-0" inputClassName="text-sm" />
                            <Input label="From #" type="number" value={secondRange.from} onChange={(e) => setSecondRange((r) => (r ? { ...r, from: Number(e.target.value) || 1 } : r))} containerClassName="mb-0" inputClassName="text-sm" />
                            <Input label="To #" type="number" value={secondRange.to} onChange={(e) => setSecondRange((r) => (r ? { ...r, to: Number(e.target.value) || 1 } : r))} containerClassName="mb-0" inputClassName="text-sm" />
                        </div>
                    )}
                </div>
            )}
            {(mode === 'standalone' || mode === 'mixed') && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                    <Input label="Standalone prefix" value={standalone.prefix} onChange={(e) => setStandalone((s) => ({ ...s, prefix: e.target.value }))} placeholder="House" containerClassName="mb-0" inputClassName="text-sm" />
                    <Input label="From #" type="number" min={1} value={standalone.from} onChange={(e) => setStandalone((s) => ({ ...s, from: Number(e.target.value) || 1 }))} containerClassName="mb-0" inputClassName="text-sm" />
                    <Input label="To #" type="number" min={1} value={standalone.to} onChange={(e) => setStandalone((s) => ({ ...s, to: Number(e.target.value) || 1 }))} containerClassName="mb-0" inputClassName="text-sm" />
                    <div className="flex items-end pb-1">
                        <p className="text-2xs text-slate-400 dark:text-zinc-500">No Block/Wing — standalone dwellings identify by house/plot label.</p>
                    </div>
                </div>
            )}
            {mode === 'manual' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                    <div className="sm:col-span-2">
                        <Input
                            label="Labels (one per line)"
                            value={manualText}
                            onChange={(e) => setManualText(e.target.value)}
                            placeholder={'Penthouse 12\nBungalow 12B\nPlot 7 Villa\nBlock B, Flat 4'}
                            inputClassName="text-sm"
                        />
                    </div>
                    <Select label="Type for these rows" options={ACCOM_OPTIONS} value={manualType} onChange={(e) => setManualType(e.target.value)} selectClassName="text-sm" />
                </div>
            )}

            {/* PREVIEW — nothing commits before the manager sees exactly what
                will be created, including duplicates against existing units. */}
            {plan.rows.length > 0 && (
                <div className="rounded-2xl border border-slate-200 dark:border-zinc-700 overflow-hidden mb-3">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50/80 dark:bg-zinc-800/80 border-b border-slate-200 dark:border-zinc-700">
                        <p className="text-2xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">
                            Preview — {plan.newCount} new · {plan.conflictCount > 0 ? `${plan.conflictCount} conflicting · ` : ''}{plan.invalidCount > 0 ? `${plan.invalidCount} invalid · ` : ''}{plan.rows.length} total
                        </p>
                        {plan.newCount > 0 && plan.conflictCount === 0 && plan.invalidCount === 0 && (
                            <span className="flex items-center gap-1 text-2xs font-bold text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="w-3.5 h-3.5" /> all clear</span>
                        )}
                        {(plan.conflictCount > 0 || plan.invalidCount > 0) && (
                            <span className="flex items-center gap-1 text-2xs font-bold text-amber-600 dark:text-amber-400"><AlertTriangle className="w-3.5 h-3.5" /> fix or adjust before creating</span>
                        )}
                    </div>
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800">
                        {plan.rows.map((r) => (
                            <div key={r.key} className="flex items-center gap-2 px-3 py-1.5">
                                <span className={`text-2xs font-black ${r.ok ? 'text-emerald-500' : 'text-rose-500'}`}>{r.ok ? '+' : '×'}</span>
                                <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200 min-w-0 truncate">
                                    {r.block ? `${r.block} · ` : ''}{r.unitLabel}
                                </span>
                                <span className="text-2xs text-slate-400 dark:text-zinc-500 ml-auto flex-shrink-0">{r.accommodationType}</span>
                                {!r.ok && <span className={`text-2xs font-bold ${rowTone(r)} flex-shrink-0 max-w-[45%] truncate`} title={r.reason}>{r.reason}</span>}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="flex items-center gap-3">
                <Button
                    variant="primary"
                    size="sm"
                    loading={busy}
                    disabled={plan.newCount === 0}
                    onClick={commit}
                >
                    {busy ? progress || 'Creating…' : `Create ${plan.newCount} unit${plan.newCount === 1 ? '' : 's'}`}
                </Button>
                <Button variant="secondary" size="sm" onClick={onCancel} disabled={busy}>Cancel</Button>
                <p className="text-2xs text-slate-400 dark:text-zinc-500">
                    Conflicting rows are never written — only the green rows commit, through the same validation as single creation.
                </p>
            </div>
        </Card>
    );
};

export default BulkUnitGenerator;
