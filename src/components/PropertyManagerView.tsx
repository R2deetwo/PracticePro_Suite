
import React, { useMemo, useState, useRef } from 'react';
import { Contact, Property, SubscriptionPlan } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useUI } from '../contexts/UIContext';
import { useHighlight } from '../hooks/useHighlight';
import { useCoreState } from '../contexts/CoreContext';
import { useDataActions } from '../contexts/DataContext';
import { OfficeBuildingIcon, LockClosedIcon, SearchIcon, PlusIcon, CheckCircleIcon, TrashIcon, XIcon } from '../constants';
// ROUND E (Wave E4): list controls (§5) — sort + pagination through the
// shared pure brain + ui/ primitives (the ratchet-safe controls).
import { Select, Button, Input, Pagination, Menu, MenuItem, MenuLabel, MenuSeparator } from './ui';
import { applyListControls, sortRows, SortDirection } from '../utils/listControls';
import { ArrowDownUp } from 'lucide-react';
import { useFeatures } from '../hooks/useFeatures';
import StatCard from './StatCard';
import NairaSymbol from './NairaSymbol';
import { formatNaira, formatLargeNumber, normalizeAddress } from '../utils/formatting';
import { unitCountBase, unitCountLabel } from '../utils/propertyUnitCount';
import EmptyState from './EmptyState';
import ErrorBoundary from './ErrorBoundary';
// SIMPLIFY FIX: dead generateRentReviewNoticePdf import removed — nothing ever
// called it, and the form field feeding it (nextRentReview) was retired.
import { MailIcon } from '../constants';

import { Skeleton } from './ui/Skeleton';
// CHUNK 5: the three inline pane controls (collapse / reset / focus-preview)
// are grouped into the header's ⋮ overflow menu via the same split-controls
// API the Documents header consumes — the inline SplitCollapseControls block
// is retired from the Properties header for one streamlined pattern.
import { useSplitControls } from './layout/SplitMasterDetail';
interface PropertyManagerViewProps {
    contacts: Contact[];
    onViewDetails: (id: string) => void;
    openModal: (type: any, id?: any, context?: any) => void;
    isCompact?: boolean;
    /** EXPIRED-pill deep link (2026-12-15, owner brief): jumps the user to
     *  this property's Units tab with the expired-lease filter applied and
     *  the first expired unit highlighted (with a "more below" cue when
     *  more expired units exist further down the list). */
    onJumpToExpiredUnits: (id: string) => void;
}

// ─── Filter Presets (aligned with Matters module UI) ──────────────────────────
type PropPreset = 'all' | 'occupied' | 'vacant' | 'expiring';

const PROP_PRESETS: { id: PropPreset; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'occupied', label: 'Occupied' },
    { id: 'vacant', label: 'Vacant' },
    { id: 'expiring', label: 'Expiring' },
];

// ─── E4 Sort options (§5): the roster columns a manager actually orders by ───
const PROPERTY_SORTERS: Record<string, (row: { property: Property; ownerName: string; unitCount: number }) => unknown> = {
    address: (r) => r.property.address,
    owner: (r) => r.ownerName,
    status: (r) => r.property.status,
    units: (r) => r.unitCount,
    leaseEnd: (r) => (r.property.rentalDetails as any)?.leaseEnd ?? null,
    value: (r) => Number(r.property.value) || 0,
};
const PROPERTY_SORT_OPTIONS = [
    { value: 'address', label: 'Sort: Address' },
    { value: 'owner', label: 'Sort: Owner' },
    { value: 'status', label: 'Sort: Status' },
    { value: 'units', label: 'Sort: Units' },
    { value: 'leaseEnd', label: 'Sort: Lease end' },
    { value: 'value', label: 'Sort: Portfolio value' },
];

// Helper to compute days remaining on a lease
const getDaysUntilLeaseEnd = (leaseEnd?: string): number | null => {
    if (!leaseEnd) return null;
    const diff = Math.ceil((new Date(leaseEnd).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    return diff;
};

const PropertyListItem: React.FC<{
    property: Property,
    ownerName: string,
    unitCount?: number,
    onClick: () => void,
    onDelete: (e: React.MouseEvent) => void,
    isSelected?: boolean,
    onToggleSelect?: (e: React.MouseEvent) => void,
    dataItemId?: string,
    onJumpToExpired?: () => void,
}> = ({ property, ownerName, unitCount, onClick, onDelete, isSelected, onToggleSelect, dataItemId, onJumpToExpired }) => {
    const isOccupied = property.status === 'Occupied';
    const isListed = property.status === 'Listed';
    const rent = property.rentalDetails?.rentAmount;
    const daysLeft = getDaysUntilLeaseEnd(property.rentalDetails?.leaseEnd);

    // Compute rent range from embedded units array (multi-unit properties)
    const embeddedUnits: any[] = (property as any).units || [];
    const unitRents = embeddedUnits
        .map((u: any) => u.rentalDetails?.rentAmount || u.rentAmount || 0)
        .filter((r: number) => r > 0);
    const allRents = unitRents.length > 0 ? unitRents : (rent && rent > 0 ? [rent] : []);
    const minRent = allRents.length > 0 ? Math.min(...allRents) : 0;
    const maxRent = allRents.length > 0 ? Math.max(...allRents) : 0;
    const showRange = allRents.length > 1 && minRent !== maxRent;
    // Stitch round (2026-12-26): the amber "lease-urgent" accent encodes the
    // ≤30-day window (the mock's ⚠ 5d chip register) — the 90-day horizon
    // stays on the Expiring preset/KPIs, which are list logic, not visuals.
    const leaseUrgent = daysLeft !== null && daysLeft <= 30 && daysLeft > 0;
    const leaseExpired = daysLeft !== null && daysLeft <= 0;

    return (
        <div
            data-item-id={dataItemId}
            onClick={onClick}
            /* Stitch property card: selected = surface-2 + line; a lease
               warning/expiry keeps the warning border so urgency reads at a
               glance (the Expired chip still jumps to the Units filter). */
            className={`group relative w-full cursor-pointer overflow-hidden rounded-mw-lg border p-3 transition-colors duration-state-change ${
                isSelected
                    ? 'border-mw-line bg-mw-surface-2'
                    : leaseExpired || leaseUrgent
                        ? 'border-mw-warning/60 hover:bg-mw-surface-2'
                        : 'border-mw-line/60 hover:bg-mw-surface-2'
            }`}
        >
            <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start mb-1">
                        <div className="flex-1 min-w-0 pr-2">
                            <h3 className="truncate font-mw-body text-title-md text-mw-fg leading-tight">{property.address}</h3>
                            <div className="flex items-center gap-2 mt-0.5">
                                {/* R41 — the unit count is always shown ("8 Units" /
                                    "1 Unit"): the owner's direction was that the
                                    list says how many units each property has. */}
                                {(() => {
                                    const label = unitCount != null ? unitCountLabel(unitCount) : null;
                                    return label ? (
                                        <span className="whitespace-nowrap rounded-sm bg-mw-surface-3 px-2 py-1 font-mw-body text-label-sm uppercase tracking-wide text-mw-fg-muted tabular-nums">{label}</span>
                                    ) : null;
                                })()}
                                <span className="max-w-[140px] truncate font-mw-body text-body-sm text-mw-fg-muted">{ownerName}</span>
                                {allRents.length > 0 ? (
                                    <span className="whitespace-nowrap font-mw-body text-body-sm text-mw-success-text tabular-nums">
                                        {showRange
                                            ? <>₦{minRent.toLocaleString('en-NG')} – ₦{maxRent.toLocaleString('en-NG')}<span className="text-mw-fg-muted">/yr</span></>
                                            : <>₦{minRent.toLocaleString('en-NG')}<span className="text-mw-fg-muted">/yr</span></>
                                        }
                                    </span>
                                ) : !isOccupied && (
                                    <span className="font-mw-body text-body-sm italic text-mw-fg-muted">Vacant</span>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                            {leaseUrgent && (
                                <span className="inline-flex items-center gap-0.5 rounded-sm bg-mw-warning-container px-1.5 py-0.5 font-mw-body text-label-sm text-mw-on-warning-container tabular-nums">
                                    ⚠ {daysLeft}d
                                </span>
                            )}
                            {leaseExpired && isOccupied && (
                                // R28 — the striped EXPIRED chip: distinct at-a-glance
                                // grammar (hatched rose) vs the solid reds of overdue
                                // rent / service charge, matching the Units-tab badge.
                                //
                                // INTERACTIVE (2026-12-15, owner brief): tapping the
                                // chip jumps to this property's Units tab, applies the
                                // expired-lease filter, and highlights the first expired
                                // unit (with a "more below" cue in the console).
                                // stopPropagation — the card itself navigates to Summary.
                                <Button
                                    variant="bare"
                                    onClick={(e) => { e.stopPropagation(); onJumpToExpired?.(); }}
                                    className="prop-expired-chip prop-expired-chip--interactive"
                                    title="Tenancy has expired — tap to see expired leases in the Units tab"
                                    aria-label={`Tenancy has expired — jump to expired units for ${property.address}`}
                                >
                                    Expired
                                </Button>
                            )}
                            <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-mw-body text-label-sm uppercase tracking-wide ${
                                isOccupied
                                    ? 'bg-mw-success-container text-mw-on-success-container'
                                    : isListed
                                    ? 'bg-mw-surface-3 text-mw-accent-text'
                                    : 'bg-mw-surface-3 text-mw-fg-muted'
                            }`}>
                                {property.status}
                            </span>
                            {/* TOUCH-VISIBILITY FIX (revised 2026-12-15, owner
                                brief): the delete action now hides at rest and
                                reveals on the card's hover / keyboard focus —
                                with the `[@media(hover:none)]` escape hatch so
                                touch WebViews and phones (no hover) always see
                                it. Keeps the original touch lesson while
                                decluttering the resting card. */}
                            <Button
                                variant="ghost"
                                size="sm"
                                iconOnly
                                icon={TrashIcon}
                                onClick={onDelete}
                                title="Delete property"
                                aria-label="Delete property"
                                className="h-7 w-7 rounded-mw text-mw-fg-muted hover:bg-mw-surface-3 hover:text-mw-danger-text opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100"
                            />
                        </div>
                    </div>
                </div>
            </div>
            {/* Row 2 — the meta chips: units count · annual rent (emerald) ·
                owner · ⚠ lease-urgent · striped EXPIRED (pinned, jumps to
                the Units tab's expired filter). */}
            <div className="flex items-center flex-wrap gap-1.5 mt-1.5">
                {/* R41 — the unit count is always shown ("8 Units" /
                    "1 Unit"): the owner's direction was that the
                    list says how many units each property has. */}
                {(() => {
                    const label = unitCount != null ? unitCountLabel(unitCount) : null;
                    return label ? (
                        <span className="px-1.5 py-0.5 text-2xs font-bold uppercase rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">{label}</span>
                    ) : null;
                })()}
                {allRents.length > 0 ? (
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        {showRange
                            ? <>₦{minRent.toLocaleString('en-NG')} – ₦{maxRent.toLocaleString('en-NG')}<span className="font-normal text-slate-400">/yr</span></>
                            : <>₦{minRent.toLocaleString('en-NG')}<span className="font-normal text-slate-400">/yr</span></>
                        }
                    </span>
                ) : !isOccupied && (
                    <span className="text-2xs font-medium text-slate-400 dark:text-zinc-500 italic">Vacant</span>
                )}
                <span className="text-2xs text-slate-500 dark:text-zinc-400 font-medium truncate max-w-[140px]">{ownerName}</span>
                {leaseUrgent && (
                    <span className="text-3xs font-black px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800">
                        ⚠ {daysLeft}d
                    </span>
                )}
                {leaseExpired && isOccupied && (
                    // R28 — the striped EXPIRED chip: distinct at-a-glance
                    // grammar (hatched rose) vs the solid reds of overdue
                    // rent / service charge, matching the Units-tab badge.
                    //
                    // INTERACTIVE (2026-12-15, owner brief): tapping the
                    // chip jumps to this property's Units tab, applies the
                    // expired-lease filter, and highlights the first expired
                    // unit (with a "more below" cue in the console).
                    // stopPropagation — the card itself navigates to Summary.
                    <Button
                        variant="bare"
                        onClick={(e) => { e.stopPropagation(); onJumpToExpired?.(); }}
                        className="prop-expired-chip prop-expired-chip--interactive"
                        title="Tenancy has expired — tap to see expired leases in the Units tab"
                        aria-label={`Tenancy has expired — jump to expired units for ${property.address}`}
                    >
                        Expired
                    </Button>
                )}
            </div>
        </div>
    );
}

const PropertyManagerView: React.FC<PropertyManagerViewProps> = ({ contacts, onViewDetails, openModal, isCompact, onJumpToExpiredUnits }) => {
    const { currentPlan, canUsePropertyManager, isPropertyFirm } = useFeatures();
    const { navigateTo, openModal: openConfirmationModal, closeModal, addToast } = useUI();
    const dataHandlers = useDataActions();
    const { onUpdateContactProperties } = dataHandlers;
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [preset, setPreset] = useState<PropPreset>('all');
    // E4 list controls (§5): sort + pagination state. Page resets whenever
    // the search/preset narrows so the user never lands on a now-empty page.
    const [sortKey, setSortKey] = useState<string>('address');
    const [sortDir, setSortDir] = useState<SortDirection>('asc');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    // ⋮ overflow menu (Documents-header pattern): houses the workspace-pane
    // controls (Focus preview / Collapse pane / Reset layout).
    const [moreMenuOpen, setMoreMenuOpen] = useState(false);
    const moreAnchorRef = useRef<HTMLDivElement>(null);
    const splitControls = useSplitControls();

    const resetPage = () => setPage(1);

    // NOTE: useCoreState must be called BEFORE any conditional return
    // (Rules of Hooks). Previously this was AFTER the feature-gate early
    // return, causing a "Rendered fewer hooks than expected" crash when
    // canUsePropertyManager toggled (e.g., on plan change).
    const { coreState, isDataLoaded } = useCoreState();

    // BRIEF #1a: Interactive Target Highlighting — highlights the "New Property"
    // button when the user clicks "Add your first property" in the checklist.
    const propertiesContainerRef = React.useRef<HTMLDivElement>(null);
    useHighlight(propertiesContainerRef, 'properties', 'ring');

    // CRITICAL FIX: All useMemo hooks must also be called BEFORE any
    // conditional return (Rules of Hooks). Previously these were AFTER
    // the early returns, causing a crash when isDataLoaded toggled from
    // false to true (React registered fewer hooks on the first render
    // when the skeleton was shown, then more hooks when data loaded).
    // Moving them here ensures the hook count is always consistent.
    const allProperties = useMemo(() => {
        const rawProps: { property: Property, ownerName: string, ownerId: string }[] = [];
        
        // 1. Standalone Properties (New Schema)
        (coreState.properties || []).forEach(p => {
            const owner = (contacts || []).find(c => c.id === p.contactId);
            rawProps.push({ 
                property: p, 
                ownerName: owner ? owner.name : 'Unknown Owner', 
                ownerId: p.contactId || '' 
            });
        });

        // 2. Legacy Contact Properties (avoid duplicates)
        const existingIds = new Set((coreState.properties || []).map(p => p.id));
        (contacts || []).forEach(c => {
            if (c.properties && Array.isArray(c.properties)) {
                c.properties.forEach(p => {
                    if (p && p.id && p.address && !existingIds.has(p.id)) {
                        rawProps.push({ property: p, ownerName: c.name, ownerId: c.id });
                    }
                });
            }
        });

        // ATR-09 (audit fix): group by OWNER + normalised address — the old
        // address-only key made different owners' units at a shared address
        // one group, so owners could see (and group-delete) each other's
        // units. The owner is part of the key; the unit count is still the
        // property's own inventory (R41).
        const grouped: { property: Property, ownerName: string, ownerId: string, unitCount: number }[] = [];
        const ownerAddressMap = new Map<string, number>();

        rawProps.forEach(item => {
            const addr = normalizeAddress(item.property.address || 'Unknown Address');
            const ownerKey = `${item.ownerId || 'unlinked'}::${addr}`;
            // R41 — the count is the property's OWN inventory first
            // (numberOfUnits field, else the embedded units array), not
            // just how many rows share an address: a multi-unit estate is
            // ONE row with embedded units, which the old ++ logic counted
            // as 1 — so Parkview's "8 Units" chip never rendered.
            const base = unitCountBase(item.property);
            if (ownerAddressMap.has(ownerKey)) {
                const index = ownerAddressMap.get(ownerKey)!;
                grouped[index].unitCount += base;
            } else {
                ownerAddressMap.set(ownerKey, grouped.length);
                grouped.push({ ...item, unitCount: base });
            }
        });

        return grouped;
    }, [contacts, coreState.properties]); // This dependency ensures list rebuilds on any contact or property update

    const filteredProperties = useMemo(() => {
        // First apply preset filter
        const now = new Date();
        let presetFiltered = allProperties;
        if (preset === 'occupied') {
            presetFiltered = allProperties.filter(p => p.property.status === 'Occupied');
        } else if (preset === 'vacant') {
            presetFiltered = allProperties.filter(p => p.property.status === 'Vacant' || p.property.status === 'Listed');
        } else if (preset === 'expiring') {
            presetFiltered = allProperties.filter(p => {
                if (!p.property.rentalDetails?.leaseEnd) return false;
                const end = new Date(p.property.rentalDetails.leaseEnd);
                const diff = Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
                return diff > 0 && diff <= 90;
            });
        }
        // Then apply search
        const lower = searchTerm.toLowerCase();
        const searched = lower
            ? presetFiltered.filter(p =>
                p.property.address.toLowerCase().includes(lower) ||
                p.ownerName.toLowerCase().includes(lower)
            )
            : presetFiltered;
        // E4: stable sort (nulls last) — see src/utils/listControls.ts.
        return sortRows(searched, PROPERTY_SORTERS[sortKey] ?? PROPERTY_SORTERS.address, sortDir);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allProperties, searchTerm, preset, sortKey, sortDir]);

    // E4: pagination slice of the sorted+filtered roster (page clamps
    // automatically when the roster shrinks — see applyListControls).
    const paged = useMemo(
        () => applyListControls(filteredProperties, { page, pageSize }),
        [filteredProperties, page, pageSize]
    );

    // Feature Gating
    // Property firms (Atrium/Unified): any paid plan gets access.
    // Legal-only firms (Vega): still require Ultimate+.
    if (!canUsePropertyManager) {
        return (
            <div className="h-full flex flex-col items-center justify-center p-8 bg-slate-50 dark:bg-zinc-900 text-center">
                <div className="w-20 h-20 bg-slate-200 dark:bg-zinc-800 rounded-full flex items-center justify-center mb-6">
                    <LockClosedIcon className="w-10 h-10 text-slate-400" />
                </div>
                <h2 className="text-2xl font-bold text-slate-800 dark:text-white mb-3">Property Management Locked</h2>
                <p className="text-slate-500 dark:text-zinc-400 max-w-md mb-8">
                    {isPropertyFirm
                        ? 'Select a plan to unlock the complete Property Management suite, including lease tracking, automated notices, and portfolio analytics.'
                        : 'Upgrade to the Pro plan to unlock Property Management. Or switch to Atrium OS for a dedicated property management experience.'}
                </p>
                <button
                    onClick={() => navigateTo('settings', null, { settingsTargetId: 'subscription-management' })}
                    className="px-6 py-3 bg-primary-600 text-white rounded-lg font-bold shadow-lg hover:bg-primary-700 transition-colors"
                >
                    {isPropertyFirm ? 'Select a Plan' : 'View Upgrade Options'}
                </button>
            </div>
        );
    }

    // Loading skeleton while data is being fetched
    if (!isDataLoaded) {
        return (
            <div className="h-full overflow-y-auto custom-scrollbar bg-slate-50 dark:bg-zinc-900 pb-nav">
                <header className="sticky top-0 z-30 glass flex-shrink-0 py-4 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 flex justify-between items-center mb-6">
                    <Skeleton variant="text" className="h-8 w-32" />
                    <Skeleton className="h-9 w-20" />
                </header>
                <div className="px-4 sm:px-6 lg:px-8">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6 mb-8">
                        {[1, 2, 3, 4].map(i => (
                            <div key={i} className="bg-white dark:bg-zinc-800 rounded-lg p-4 border border-slate-200 dark:border-zinc-700">
                                <Skeleton variant="text" className="h-3 w-20 mb-3" />
                                <Skeleton variant="text" className="h-6 w-28 mb-2" />
                                <Skeleton variant="text" className="h-3 w-12" />
                            </div>
                        ))}
                    </div>
                    <div className="space-y-2">
                        {[1, 2, 3, 4].map(i => (
                            <div key={i} className="bg-white dark:bg-zinc-800 rounded-lg p-4 border border-slate-200 dark:border-zinc-700 flex items-center gap-4">
                                <Skeleton variant="text" className="w-10 h-10" />
                                <div className="flex-1 space-y-2">
                                    <Skeleton variant="text" className="h-4 w-40" />
                                    <Skeleton variant="text" className="h-3 w-24" />
                                </div>
                                <Skeleton variant="text" className="h-3 w-16" />
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        );
    }

    // ATR-09 (audit fix): delete all units at an address FROM THIS OWNER
    // ONLY — the old address-only match reached across owners at a shared
    // address (a building with units owned by different clients), deleting
    // other owners' units with this one. Ownership is resolved through the
    // same link the list uses: property.contactId, plus the owner's legacy
    // embedded properties array.
    const deletePropertyGroup = async (ownerId: string, propertyAddress: string): Promise<number> => {
        const normalizedAddr = normalizeAddress(propertyAddress);
        const owner = (contacts || []).find(c => c.id === ownerId);
        const legacyIds = new Set((owner?.properties || []).map(p => p.id));
        const allUnits = (coreState.properties || []).filter(p =>
            normalizeAddress(p.address || '') === normalizedAddr &&
            ((ownerId ? p.contactId === ownerId : true) || legacyIds.has(p.id))
        );
        const unitIds = Array.from(new Set(allUnits.map(u => u.id).filter(Boolean)));

        // Delete from Convex (ignore "already deleted" — cascade returns success)
        await Promise.allSettled(
            unitIds.map(id => dataHandlers.handleDeleteProperty(id, propertyAddress))
        );

        // Strip legacy contact properties for this address (owner already
        // resolved above for the ATR-09 ownership scoping).
        if (owner && owner.properties && owner.properties.length > 0) {
            const remaining = owner.properties.filter(p =>
                normalizeAddress(p.address || '') !== normalizedAddr
            );
            if (remaining.length !== owner.properties.length) {
                onUpdateContactProperties(ownerId, remaining);
            }
        }

        return unitIds.length;
    };

    const handleDeleteProperty = (e: React.MouseEvent, propertyId: string, ownerId: string, propertyAddress: string) => {
        e.stopPropagation();
        const normalizedAddr = normalizeAddress(propertyAddress);
        // ATR-09 (audit fix): count and delete THIS OWNER's units only —
        // mirror of deletePropertyGroup's ownership scoping.
        const owner = (contacts || []).find(c => c.id === ownerId);
        const legacyIds = new Set((owner?.properties || []).map(p => p.id));
        const allUnits = (coreState.properties || []).filter(p =>
            normalizeAddress(p.address || '') === normalizedAddr &&
            ((ownerId ? p.contactId === ownerId : true) || legacyIds.has(p.id))
        );
        const unitCount = allUnits.length;

        openConfirmationModal('deleteConfirmation', propertyId, {
            title: 'Delete Property?',
            message: unitCount > 1
                ? `This will permanently delete all ${unitCount} unit records for this property from your portfolio.`
                : 'This will permanently delete this property from your portfolio.',
            onConfirm: async () => {
                await deletePropertyGroup(ownerId, propertyAddress);
                setSelectedIds(prev => {
                    const next = new Set(prev);
                    allUnits.forEach(u => next.delete(u.id));
                    next.delete(propertyId);
                    return next;
                });
                // SINGLE SUMMARY TOAST — one message for the entire property
                addToast(`"${propertyAddress}" and its ${unitCount > 1 ? unitCount + ' units' : 'unit'} were removed.`, { type: 'success', duration: 4000 });
                closeModal();
                // REDIRECT to /properties so the detail panel unmounts
                navigateTo('properties');
            },
            confirmText: 'Delete',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700'
        });
    };

    const handleBulkDelete = () => {
        if (selectedIds.size === 0) return;
        // Resolve selected IDs to full property entries (grouped by address to avoid double-deleting)
        const toDelete = Array.from(selectedIds).reduce<{ ownerId: string; address: string }[]>((acc, id) => {
            const entry = allProperties.find(p => p.property.id === id);
            if (!entry) return acc;
            const addr = normalizeAddress(entry.property.address || '');
            if (!acc.some(a => a.address === addr)) {
                acc.push({ ownerId: entry.ownerId, address: entry.property.address });
            }
            return acc;
        }, []);

        openConfirmationModal('deleteConfirmation', null, {
            title: `Delete ${toDelete.length} ${toDelete.length === 1 ? 'Property' : 'Properties'}?`,
            message: `This will permanently remove ${toDelete.length === 1 ? 'this property' : 'these properties'} and all their unit records. This cannot be undone.`,
            onConfirm: async () => {
                await Promise.allSettled(
                    toDelete.map(({ ownerId, address }) => deletePropertyGroup(ownerId, address))
                );
                setSelectedIds(new Set());
                addToast(`${toDelete.length === 1 ? 'Property' : `${toDelete.length} properties`} deleted.`, { type: 'success' });
                closeModal();
            },
            confirmText: 'Delete',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700'
        });
    };

    // KPI Calcs
    const totalValue = allProperties.reduce((sum, p) => sum + (p.property.value || 0), 0);
    const activeLeases = allProperties.filter(p => p.property.category === 'Tenanted Property' && p.property.status === 'Occupied').length;
    const forSaleCount = allProperties.filter(p => p.property.status === 'Listed').length;
    const expiringSoon = allProperties.filter(p => {
        if (!p.property.rentalDetails?.leaseEnd) return false;
        const end = new Date(p.property.rentalDetails.leaseEnd);
        const now = new Date();
        const diff = Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        return diff > 0 && diff <= 90;
    }).length;


    if (isCompact) {
        return (
            <ErrorBoundary>
            <div className="flex flex-col h-full bg-mw-surface-1">
                {/* Stitch sidebar header: Properties · ⋮ pane options · New ·
                   filter/sort · search · select-page. Same state and handlers. */}
                <div className="flex-shrink-0 space-y-3 border-b border-mw-line bg-mw-surface-1 px-4 pb-3 pt-4 sticky top-0 z-10">
                    <div className="flex items-center justify-between gap-2">
                        <h2 className="font-mw-headline text-headline-lg text-mw-fg">Properties</h2>
                        {/* CHUNK 5: the pane controls (focus preview / collapse /
                            reset) live in a compact ⋮ overflow menu — the same
                            streamlined header pattern as Documents — instead of
                            three separate icon buttons. Each rendered MenuItem
                            carries an onClick (menuActionWiring contract); the
                            block is guarded on the split context being present. */}
                        <div className="flex items-center gap-2 flex-shrink-0">
                            <div ref={moreAnchorRef}>
                                <Button
                                    variant="bare"
                                    iconOnly
                                    onClick={() => setMoreMenuOpen(o => !o)}
                                    aria-haspopup="menu"
                                    aria-expanded={moreMenuOpen}
                                    aria-label="More properties controls"
                                    title="Layout & preview options"
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-mw-line bg-mw-surface-3 text-mw-fg-muted transition-colors hover:bg-mw-surface-4 hover:text-mw-fg"
                                >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
                                    </svg>
                                </Button>
                                <Menu
                                    anchorRef={moreAnchorRef}
                                    open={moreMenuOpen}
                                    onClose={() => setMoreMenuOpen(false)}
                                    align="end"
                                    minWidth={210}
                                    ariaLabel="Properties layout and preview options"
                                >
                                    <MenuLabel>Workspace Pane</MenuLabel>
                                    {splitControls && (
                                        <>
                                            <MenuItem
                                                onClick={() => { splitControls.onToggleFocusPreview(); setMoreMenuOpen(false); }}
                                            >
                                                {splitControls.focusPreview ? 'Exit focus preview' : 'Focus preview'}
                                            </MenuItem>
                                            <MenuItem
                                                onClick={() => { splitControls.onToggleRail(); setMoreMenuOpen(false); }}
                                            >
                                                {splitControls.rail ? 'Expand list pane' : 'Collapse pane'}
                                            </MenuItem>
                                            <MenuItem
                                                onClick={() => { splitControls.onResetLayout(); setMoreMenuOpen(false); }}
                                            >
                                                Reset layout
                                            </MenuItem>
                                        </>
                                    )}
                                </Menu>
                            </div>
                            <Button
                                variant="primary"
                                icon={PlusIcon}
                                onClick={() => openModal('newProperty')}
                                aria-label="New property"
                                className="h-8 shrink-0 rounded-full border border-mw-line bg-mw-accent px-3 font-semibold text-mw-on-accent shadow-none hover:bg-mw-accent-hover"
                            >
                                New
                            </Button>
                        </div>
                    </div>
                    {/* Filter Preset — consolidated dropdown (was a row of pills) */}
                    <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                            <Select
                                aria-label="Filter properties"
                                value={preset}
                                onChange={(e) => { setPreset(e.target.value as PropPreset); resetPage(); }}
                                options={PROP_PRESETS.map(p => ({ value: p.id, label: p.label }))}
                                styleVariant="bare"
                                containerClassName="mb-0"
                                selectClassName="h-8 w-full cursor-pointer rounded-full border border-mw-line bg-mw-surface-2 px-3 font-mw-body text-body-sm text-mw-fg focus:border-mw-accent focus:outline-none focus:ring-0"
                            />
                        </div>
                        {/* E4 (§5): sort key + direction — ui/ primitives, ratchet-safe. */}
                        <div className="w-36 flex-shrink-0">
                            <Select
                                aria-label="Sort properties"
                                value={sortKey}
                                onChange={(e) => { setSortKey(e.target.value); resetPage(); }}
                                options={PROPERTY_SORT_OPTIONS}
                                styleVariant="bare"
                                containerClassName="mb-0"
                                selectClassName="h-8 w-full cursor-pointer rounded-full border border-mw-line bg-mw-surface-2 px-3 font-mw-body text-body-sm text-mw-fg focus:border-mw-accent focus:outline-none focus:ring-0"
                            />
                        </div>
                        <Button
                            size="sm"
                            variant="bare"
                            icon={ArrowDownUp}
                            iconOnly
                            aria-label={sortDir === 'asc' ? 'Sort ascending' : 'Sort descending'}
                            title={sortDir === 'asc' ? 'Ascending' : 'Descending'}
                            onClick={() => { setSortDir(d => (d === 'asc' ? 'desc' : 'asc')); resetPage(); }}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-mw-line bg-mw-surface-2 text-mw-fg-muted hover:bg-mw-surface-3 hover:text-mw-fg"
                        />
                    </div>
                    <div className="relative">
                        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mw-fg-muted" />
                        <Input
                            autoComplete="off"
                            data-lpignore="true"
                            type="search"
                            placeholder="Search properties..."
                            aria-label="Search properties"
                            value={searchTerm}
                            onChange={e => { setSearchTerm(e.target.value); resetPage(); }}
                            styleVariant="bare"
                            containerClassName="mb-0"
                            inputClassName="h-8 w-full rounded-full border border-mw-line bg-mw-surface-2 pl-9 pr-3 font-mw-body text-body-sm text-mw-fg placeholder:text-mw-fg-muted transition-all focus:border-mw-accent focus:outline-none focus:ring-0"
                        />
                    </div>
                </div>
                <div className="flex-grow flex flex-col overflow-hidden">
                    {/* Bulk Actions Bar (Compact) — E4: select-all + counts follow
                        the PAGINATED view (you act on what you can see), while the
                        per-row checkboxes remain the selection source of truth. */}
                    {selectedIds.size > 0 && (
                        <div className="bg-primary-600 px-4 py-2 flex items-center justify-between animate-in slide-in-from-top-2 duration-300 relative z-20">
                            <span className="text-2xs font-black text-white uppercase tracking-widest">
                                {selectedIds.size} Selected
                            </span>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => openModal('bulkEditProperty', null, { propertyIds: Array.from(selectedIds) })}
                                    className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-all"
                                    title="Bulk Edit"
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                                </button>
                                <button
                                    onClick={handleBulkDelete}
                                    className="p-1.5 bg-rose-500/20 hover:bg-rose-500 text-white rounded-lg transition-all"
                                    title="Bulk Delete"
                                >
                                    <TrashIcon className="w-3.5 h-3.5" />
                                </button>
                                <button
                                    onClick={() => setSelectedIds(new Set())}
                                    className="p-1.5 text-primary-100 hover:text-white"
                                >
                                    <XIcon className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Compact List Header with Select All — unified styling
                        with the Matters list (w-5 h-5 checkbox, same font weights). */}
                    <div className="flex items-center justify-between border-b border-mw-line bg-mw-surface-1 px-4 py-2">
                        <div
                            onClick={() => {
                                const visibleIds = paged.pageRows.map(p => p.property.id);
                                const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
                                if (allVisibleSelected) {
                                    setSelectedIds(prev => {
                                        const next = new Set(prev);
                                        visibleIds.forEach(id => next.delete(id));
                                        return next;
                                    });
                                } else {
                                    setSelectedIds(prev => new Set([...prev, ...visibleIds]));
                                }
                            }}
                            className="flex items-center gap-2 cursor-pointer group"
                        >
                            <div className={`w-5 h-5 rounded border-2 transition-all flex items-center justify-center ${(() => {
                                const visibleIds = paged.pageRows.map(p => p.property.id);
                                const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
                                const someVisibleSelected = visibleIds.some(id => selectedIds.has(id));
                                return allVisibleSelected
                                    ? 'bg-primary-600 border-primary-600'
                                    : 'border-slate-300 dark:border-zinc-700 group-hover:border-primary-400';
                            })()}`}>
                                {(() => {
                                    const visibleIds = paged.pageRows.map(p => p.property.id);
                                    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
                                    const someVisibleSelected = visibleIds.some(id => selectedIds.has(id)) && !allVisibleSelected;
                                    return (
                                        <>
                                            {allVisibleSelected && <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M5 13l4 4L19 7" /></svg>}
                                            {someVisibleSelected && <div className="w-2.5 h-0.5 bg-primary-600 rounded"></div>}
                                        </>
                                    );
                                })()}
                            </div>
                            <span className="font-mw-body text-label-sm uppercase tracking-widest text-mw-fg-muted transition-colors group-hover:text-mw-accent-text">Select page</span>
                        </div>
                        <span className="font-mw-body text-label-sm uppercase tracking-widest text-mw-fg-muted tabular-nums">
                            {filteredProperties.length} Total{paged.pageCount > 1 ? ` · Page ${paged.page}/${paged.pageCount}` : ''}
                        </span>
                    </div>

                    <div className="flex flex-grow flex-col gap-2 overflow-y-auto custom-scrollbar p-2 pb-16 md:pb-2">
                        {paged.pageRows.length > 0 ? (
                            paged.pageRows.map((item, idx) => (
                                <PropertyListItem
                                    key={item.property.id}
                                    dataItemId={idx === 0 ? 'checklist-cta-hasTenantOnProperty' : undefined}
                                    property={item.property}
                                    ownerName={item.ownerName}
                                    unitCount={item.unitCount}
                                    isSelected={selectedIds.has(item.property.id)}
                                    onToggleSelect={(e) => {
                                        e.stopPropagation();
                                        setSelectedIds(prev => {
                                            const next = new Set(prev);
                                            if (next.has(item.property.id)) next.delete(item.property.id);
                                            else next.add(item.property.id);
                                            return next;
                                        });
                                    }}
                                    onClick={() => onViewDetails(item.property.id)}
                                    onDelete={(e) => handleDeleteProperty(e, item.property.id, item.ownerId, item.property.address)}
                                    onJumpToExpired={() => onJumpToExpiredUnits(item.property.id)}
                                />
                            ))
                        ) : (
                            <EmptyState
                                title={searchTerm || preset !== 'all' ? 'No Properties Found' : 'No Properties Yet'}
                                description={searchTerm || preset !== 'all'
                                    ? 'No properties match your current filters. Try clearing the search or filters.'
                                    : 'Add your first property to start tracking tenants, rent and service charges.'}
                                icon={<OfficeBuildingIcon className="text-slate-300 dark:text-zinc-600" />}
                                actionLabel={searchTerm || preset !== 'all' ? undefined : 'New Property'}
                                onAction={searchTerm || preset !== 'all' ? undefined : () => openModal('newProperty')}
                            />
                        )}
                        {/* E4 (§5): shared pagination footer (ui primitive). */}
                        <Pagination
                            page={paged.page}
                            pageCount={paged.pageCount}
                            total={paged.total}
                            from={paged.from}
                            to={paged.to}
                            pageSize={pageSize}
                            onPageChange={setPage}
                            onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
                            className="mt-2"
                        />
                    </div>
                </div>
            </div>
            </ErrorBoundary>
        )
    }

    // SIMPLIFY FIX: the non-compact full-page branch (~170 lines) was dead
    // code — this component is only ever mounted with isCompact={true}
    // (App.tsx properties SplitMasterDetail sidebar). Deleted along with
    // its KPI cards, bulk bar and empty state, which could never render.
    return null;
};

export default PropertyManagerView;
