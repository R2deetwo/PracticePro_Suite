/**
 * OperationalCommandCentre — the Estate Operations Command Centre shell
 * (Command Centre Phase 2, estate-ops audit §7 "RECOMMENDED IA FIT").
 *
 * The route stays 'operations' with FeatureGuard requiredProduct="property"
 * (standalone Vega never mounts this). The shell keeps the estate picker
 * (now the ONE shared useEstates hook, audit §7.1) and adds a work-area
 * strip over the modules the audit mapped in §7.2:
 *
 *   Overview      → the NEW Operational Overview landing (five buckets +
 *                   Priority Actions, from the ONE new aggregation query).
 *   Maintenance   → the orphaned MaintenanceQueue console REVIVED with a
 *                   per-estate filter (audit §1 #10 / §7.2 A).
 *   Inspections   → OperationsCadenceView, preserved verbatim, mounted as
 *                   the pane with a shell-controlled estate (audit §7.2 B).
 *   Amenities     → the existing EstateCommunityAdminPanel EMBEDDED, not
 *                   rebuilt (audit §7.2 C duplication rule).
 *   Security      → the existing SentryReportsPanel + StaffPassesPanel
 *                   embedded; the gate log keeps its own portal-session
 *                   surface, linked (audit §7.2 D: "embed/link").
 *   Communications→ read-only notices pulse + deep links into the existing
 *                   composer surfaces (audit §7.2 E: no third surface).
 *
 * Panes render inside ONE shell — no duplicated view trees; every pane
 * component owns its own queries, exactly as before. A pane switch unmounts
 * the previous pane, so at most one work-area subscription set is live.
 */
import React, { useState } from 'react';
import { useUI } from '../../../contexts/UIContext';
import { useCoreState } from '../../../contexts/CoreContext';
import { Select } from '../../ui/Select';
import { FilterChipBar } from '../../ui/FilterChipBar';
import { useEstates } from './useEstates';
import { OverviewPane } from './OverviewPane';
import { CommunicationsPane } from './CommunicationsPane';
import { MaintenanceQueue } from '../MaintenanceQueue';
import OperationsCadenceView from '../OperationsCadenceView';
import EstateCommunityAdminPanel from '../../settings/EstateCommunityAdminPanel';
import { SentryReportsPanel } from '../../settings/SentryReportsPanel';
import { StaffPassesPanel } from '../../settings/StaffPassesPanel';

type WorkArea = 'overview' | 'maintenance' | 'inspections' | 'amenities' | 'security' | 'comms';

const WORK_AREAS: { key: WorkArea; label: string }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'maintenance', label: 'Maintenance' },
    { key: 'inspections', label: 'Inspections' },
    { key: 'amenities', label: 'Amenities' },
    { key: 'security', label: 'Security' },
    { key: 'comms', label: 'Communications' },
];

export const OperationalCommandCentre: React.FC = () => {
    const { navigateTo } = useUI();
    const { coreState } = useCoreState();
    const { estates, estateId, setEstateId, activeEstateId } = useEstates();
    const [area, setArea] = useState<WorkArea>('overview');

    // The community features flags feed the embedded admin panel exactly as
    // Settings does (the panel is REUSED, not rebuilt — audit §7.2 C).
    const firm = coreState.firmDetails as any;
    const communityFeatures = firm?.settings?.communityFeatures || {
        amenityBooking: false,
        bulletin: false,
        serviceProviderDirectory: false,
    };

    const scopeLabel = estateId
        ? (estates.find(e => e.id === estateId)?.label ?? 'your estate')
        : (estates.length > 1 ? 'all estates' : (estates[0]?.label ?? 'your estate'));

    /** Route an overview target: real views navigate, work areas switch. */
    const target = (t: string) => {
        if (t === 'messaging' || t === 'tasks' || t === 'securityAccess') {
            navigateTo(t as any);
            return;
        }
        if (t === 'maintenance' || t === 'inspections' || t === 'amenities' || t === 'comms' || t === 'overview') {
            setArea(t as WorkArea);
        }
    };

    return (
        <div className="w-full">
            {/* ── Shell header: title + the ONE estate picker + work areas ── */}
            <header className="sticky top-0 z-30 glass shadow-sm border-b border-slate-200 dark:border-zinc-700 rounded-t-md">
                <div className="py-2.5 px-4 sm:px-6 lg:px-8 flex flex-wrap items-center gap-3 justify-between">
                    <div className="min-w-0">
                        <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight leading-tight">
                            Operations Command Centre
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            Everything that keeps {scopeLabel} running — one place.
                        </p>
                    </div>
                    {estates.length > 1 && (
                        <Select
                            aria-label="Estate"
                            value={estateId}
                            onChange={e => setEstateId(e.target.value)}
                            options={[
                                { value: '', label: 'All estates' },
                                ...estates.map(e => ({ value: e.id, label: e.label })),
                            ]}
                            styleVariant="bare"
                            containerClassName="!w-auto min-w-[180px] max-w-[260px]"
                            selectClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-sm px-3 py-2 text-sm font-semibold text-slate-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary-500"
                        />
                    )}
                </div>
                <div className="px-4 sm:px-6 lg:px-8 pb-2.5">
                    <FilterChipBar<WorkArea>
                        ariaLabel="Work area"
                        value={area}
                        onChange={next => setArea(next)}
                        options={WORK_AREAS}
                    />
                </div>
            </header>

            <div className="px-4 sm:px-6 lg:px-8 py-5 max-w-6xl w-full mx-auto">
                {area === 'overview' && (
                    <OverviewPane
                        estateFilter={estateId}
                        estates={estates}
                        onNavigate={target}
                    />
                )}
                {area === 'maintenance' && (
                    <MaintenanceQueue
                        estateFilter={
                            estateId
                                ? {
                                    id: estateId,
                                    legacyId: estates.find(e => e.id === estateId)?.raw?.id ?? null,
                                    label: estates.find(e => e.id === estateId)?.label,
                                }
                                : null
                        }
                    />
                )}
                {area === 'inspections' && (
                    // The cadence workspace, preserved verbatim — the shell
                    // hands it the estate selection (a per-estate surface).
                    <OperationsCadenceView
                        controlledEstateId={estateId || activeEstateId || undefined}
                        hidePicker={true}
                    />
                )}
                {area === 'amenities' && (
                    <div className="space-y-4">
                        <p className="text-2xs text-slate-500 dark:text-zinc-400">
                            The Estate Community management panel, embedded — amenities, the booking
                            approval queue, bulletins and the provider directory live here exactly as in
                            Settings → Estate Community.
                        </p>
                        <EstateCommunityAdminPanel communityFeatures={communityFeatures} />
                    </div>
                )}
                {area === 'security' && (
                    <div className="space-y-5">
                        <p className="text-2xs text-slate-500 dark:text-zinc-400">
                            The pass surfaces, embedded. The live gate log and CSO console stay in their
                            own authenticated surfaces — open Security &amp; Access for them.
                        </p>
                        <SentryReportsPanel />
                        <StaffPassesPanel />
                    </div>
                )}
                {area === 'comms' && (
                    <CommunicationsPane estateFilter={estateId} estates={estates} />
                )}
            </div>
        </div>
    );
};

export default OperationalCommandCentre;
