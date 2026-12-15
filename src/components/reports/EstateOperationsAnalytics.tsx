/**
 * EstateOperationsAnalytics — the estate-operations slice of Property
 * Analytics (owner brief 2026-12-16, Part 4: "evaluate whether Analytics
 * should also be upgraded to surface estate/operational cadence completion,
 * role progress, recurring follow-through").
 *
 * EVALUATION RESULT (implemented, deliberately small):
 * The cadence workspace already tracks per-period ticks
 * (estate_operations_settings.cadenceProgress), the per-estate dispatch
 * queue (estate_cadence_dispatches — tasks linked per
 * (estate, cycle, item, period), joined with task status at read time) and
 * the estate's own custom checklist templates. All three are real
 * operational data that Analytics had no view of, so this section adds
 * exactly two things and nothing more:
 *   1. THE PULSE — three compact KPI tiles summed across estates: checklist
 *      items still open this period, duties currently running via a real
 *      task, and periods already satisfied this period.
 *   2. CADENCE COMPLETION — one row per estate: This week / month /
 *      quarter / year progress against the duty book (built-in checks +
 *      that estate's custom template items), read through the SAME
 *      cadenceRowState clock the workspace uses.
 * Role (PM/FM/CSO) progress rides the same data — the workspace's lens
 * pills already slice the duties by role; a fourth grid of chips per estate
 * would clutter without adding a decision. The design stays inside the
 * tokens: CARD_ELEVATED, BORDER_STANDARD, primary-* with the zinc dark
 * pairs, thin rows, no new buttons.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { CARD_ELEVATED, BORDER_STANDARD } from '../../utils/designTokens';
import {
    CADENCE,
    CYCLE_ORDER,
    cycleItems,
    cycleProgress,
    currentPeriodStarts,
    type CadenceItem,
    type CadenceTemplate,
    type CadenceDispatch,
} from '../../utils/operationsCadence';

const SECTION_TITLE = 'text-sm font-bold text-slate-900 dark:text-white tracking-tight';

const CYCLE_ABBR: Record<string, string> = { weekly: 'Wk', monthly: 'Mo', quarterly: 'Qtr', annual: 'Yr' };

/** Distinct estates (same address-keyed grouping the Operations workspace
 *  uses — one representative per estate, not per unit/property row). */
function distinctEstates(properties: any[]): any[] {
    const byKey = new Map<string, any>();
    for (const p of properties || []) {
        if (!p?._id && !p?.id) continue;
        const key = String(p.address || p.name || p._id || p.id).toLowerCase().trim();
        if (!byKey.has(key)) byKey.set(key, p);
    }
    return [...byKey.values()];
}

export interface EstateOpsStats {
    open: number;
    runningViaTasks: number;
    satisfiedThisPeriod: number;
    loaded: boolean;
}

const EMPTY_STATS: EstateOpsStats = { open: 0, runningViaTasks: 0, satisfiedThisPeriod: 0, loaded: false };

/** One estate row — its own query hooks (Convex queries are
 *  per-component): the estate's tick store + the current-period dispatch
 *  queue, then the SAME cycleProgress clock the workspace page uses. */
const EstateCadenceRow: React.FC<{
    estate: any;
    firmId: string;
    userEmail?: string;
    sessionToken?: string;
    onStats: (propertyId: string, stats: EstateOpsStats) => void;
}> = ({ estate, firmId, userEmail, sessionToken, onStats }) => {
    const propertyId = String(estate._id ?? estate.id);

    const settings = useQuery(
        api.estateOperations.getEstateOperationsSettings,
        firmId && propertyId
            ? { firmId, propertyId, userEmail, sessionToken }
            : 'skip',
    );
    const periodStarts = useMemo(() => currentPeriodStarts(), []);
    const cadenceState = useQuery(
        api.estateOperations.getEstateCadenceState,
        firmId && propertyId
            ? { firmId, propertyId, periodStarts, userEmail, sessionToken }
            : 'skip',
    );

    const templates: CadenceTemplate[] = cadenceState?.templates ?? [];
    const dispatches: CadenceDispatch[] = cadenceState?.dispatches ?? [];
    const savedProgress = settings?.cadenceProgress ?? [];

    const perCycle = useMemo(
        () => CYCLE_ORDER.map(cycle => {
            // The duty book for this cycle = built-in checks + this estate's
            // own template items (same merge the workspace page renders).
            const own: CadenceItem[] = templates
                .filter(t => t.cycle === cycle)
                .map(t => ({ title: t.title, detail: t.detail, domain: t.domain, templateId: t.id }));
            const items = [...cycleItems(cycle, 'all'), ...own];
            return { cycle, ...cycleProgress(cycle, items, savedProgress, undefined, dispatches) };
        }),
        [templates, dispatches, savedProgress],
    );

    const stats: EstateOpsStats = useMemo(() => {
        const loaded = settings !== undefined && cadenceState !== undefined;
        if (!loaded) return EMPTY_STATS;
        const open = perCycle.reduce((s, c) => s + (c.total - c.done), 0);
        const runningViaTasks = dispatches.filter(
            d => d.taskId && d.taskStatus && !['done', 'Done'].includes(String(d.taskStatus)),
        ).length;
        const satisfiedThisPeriod = dispatches.filter(
            d => d.taskStatus && ['done', 'Done'].includes(String(d.taskStatus)),
        ).length;
        return { open, runningViaTasks, satisfiedThisPeriod, loaded: true };
    }, [settings, cadenceState, perCycle, dispatches]);

    React.useEffect(() => {
        onStats(propertyId, stats);
    }, [propertyId, stats, onStats]);

    const label = String(estate.name || estate.address || estate.title || 'Estate');

    return (
        <div className={`flex flex-wrap items-center gap-x-6 gap-y-2 rounded-sm border ${BORDER_STANDARD} bg-white dark:bg-zinc-800/60 px-3 py-2.5`}>
            <p className="min-w-[160px] flex-1 text-sm font-semibold text-slate-800 dark:text-zinc-100 truncate" title={label}>
                {label}
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                {perCycle.map(({ cycle, done, total }) => {
                    const pct = total === 0 ? 0 : Math.round((done / total) * 100);
                    return (
                        <div key={cycle} className="flex items-center gap-2">
                            <span className="text-2xs font-bold uppercase tracking-widest text-slate-500 dark:text-zinc-400 w-9">
                                {CYCLE_ABBR[cycle]}
                            </span>
                            <div
                                className="w-16 h-1 rounded-full bg-slate-100 dark:bg-zinc-700 overflow-hidden"
                                role="progressbar"
                                aria-label={`${label} ${cycle} progress`}
                                aria-valuenow={done}
                                aria-valuemin={0}
                                aria-valuemax={total}
                            >
                                <div
                                    className={`h-full transition-all duration-300 ${total > 0 && done === total ? 'bg-emerald-500' : 'bg-primary-500'}`}
                                    style={{ width: `${pct}%` }}
                                />
                            </div>
                            <span className="text-2xs font-semibold tabular-nums text-slate-500 dark:text-zinc-400">
                                {done}/{total}
                            </span>
                        </div>
                    );
                })}
            </div>
            <span className={`text-2xs font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-sm ${
                stats.loaded && stats.open === 0
                    ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400'
            }`}>
                {!stats.loaded ? '…' : stats.open === 0 ? 'Clear' : `${stats.open} open`}
            </span>
        </div>
    );
};

const EstateOperationsAnalytics: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { coreState } = useCoreState();

    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const estates = useMemo(() => distinctEstates(coreState.properties || []), [coreState.properties]);

    // Firm-wide pulse = sum of the per-estate rows (each row reports upward;
    // estates still loading contribute 0 but keep the loaded-count honest).
    const [statsByEstate, setStatsByEstate] = useState<Record<string, EstateOpsStats>>({});
    const handleStats = useCallback((propertyId: string, stats: EstateOpsStats) => {
        setStatsByEstate(prev => {
            const prevStats = prev[propertyId];
            if (prevStats &&
                prevStats.open === stats.open &&
                prevStats.runningViaTasks === stats.runningViaTasks &&
                prevStats.satisfiedThisPeriod === stats.satisfiedThisPeriod &&
                prevStats.loaded === stats.loaded) return prev;
            return { ...prev, [propertyId]: stats };
        });
    }, []);
    const rows = Object.values(statsByEstate);
    const rowsLoaded = rows.filter(r => r.loaded).length;
    const totalOpen = rows.reduce((s, r) => s + r.open, 0);
    const totalRunning = rows.reduce((s, r) => s + r.runningViaTasks, 0);
    const totalSatisfied = rows.reduce((s, r) => s + r.satisfiedThisPeriod, 0);

    const kpiTile = (title: string, value: string | number, hint: string) => (
        <div className={`rounded-md border ${BORDER_STANDARD} bg-slate-50/60 dark:bg-zinc-800/40 px-4 py-3`}>
            <p className="text-2xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">{title}</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{value}</p>
            <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">{hint}</p>
        </div>
    );

    return (
        <div className="space-y-4">
            {/* ── The pulse ── */}
            <div className={`rounded-md ${CARD_ELEVATED} p-4 sm:p-5`}>
                <h3 className={SECTION_TITLE}>Estate operations pulse</h3>
                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 mb-4">
                    Checklist ticks, duties running via tasks and periods satisfied — across every estate.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {kpiTile(
                        'Open checklist items',
                        rowsLoaded > 0 ? totalOpen : '—',
                        `All estates, current period${estates.length > rowsLoaded ? ` (${estates.length - rowsLoaded} loading)` : ''}`,
                    )}
                    {kpiTile('Running via tasks', totalRunning, 'Duties with a live task this period')}
                    {kpiTile('Satisfied this period', totalSatisfied, 'Periods completed through a task')}
                </div>
            </div>

            {/* ── Cadence completion per estate ── */}
            <div className={`rounded-md ${CARD_ELEVATED} p-4 sm:p-5`}>
                <h3 className={SECTION_TITLE}>Cadence completion</h3>
                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 mb-4">
                    This week, month, quarter and year against the duty book — built-in checks plus each estate's
                    custom checklists. Ticks clear when a period rolls over.
                </p>
                <div className="space-y-2">
                    {estates.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-zinc-400">No estates yet.</p>
                    ) : (
                        estates.slice(0, 8).map((estate: any) => (
                            <EstateCadenceRow
                                key={String(estate._id ?? estate.id)}
                                estate={estate}
                                firmId={firmId}
                                userEmail={userEmail}
                                sessionToken={sessionToken}
                                onStats={handleStats}
                            />
                        ))
                    )}
                    {estates.length > 8 && (
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 pt-1">
                            Showing the first 8 estates — open Estate Operations for the full list.
                        </p>
                    )}
                </div>
            </div>
        </div>
    );
};

export default EstateOperationsAnalytics;
