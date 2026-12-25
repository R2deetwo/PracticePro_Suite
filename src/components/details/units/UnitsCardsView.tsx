/**
 * UnitsCardsView — the calm spatial alternative (§3.6).
 * Cards remain for managers who prefer spatial scanning (typically small
 * portfolios), dieted to FIVE signals: name + subline, occupancy chip,
 * health dot + primary-issue label, resident, ONE key line (the single most
 * important fact) and — when Action — one primary button whose verb matches
 * the displayed issue (Phase 2, brief §7: "The action button must correspond
 * to the displayed issue"). Occupied units carry a separate tenancy badge.
 * Clicking a card opens the same detail content in a right drawer. No
 * washes, no badge stacks, no inline forms in the card.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Z_CLASS } from '../../../overlays/constants';
import { useOverlayBehavior } from '../../../overlays/primitives/useOverlayBehavior';
import { ChevronLeftIcon, ChevronRightIcon } from '../../../constants';
// ADR-0004: new controls ride the ui/ primitives — the switcher is no
// exception (raw form-element growth is gated by the ratchet).
import { Button, Card, Select } from '../../ui';
import UnitHealthBadge from './UnitHealthBadge';
import UnitDetailBand from './UnitDetailBand';
import { STATUS_CLASS, TENANCY_LABEL, TENANCY_CLASS, TENANCY_HINT } from './statusClasses';
import { ClipboardCheck, Wrench } from './rowIcons';
import type { UnitEntry, UnitsActions } from './types';
import type { TenancyStatusEntry, TenancyPanelUnit } from '../TenancyLifecyclePanel';
import type { Property } from '../../../types';

interface UnitsCardsViewProps {
    entries: UnitEntry[];
    actions: UnitsActions;
    property: Property;
    tenancyUnits: TenancyPanelUnit[];
    tenancyStatus: Record<string, TenancyStatusEntry> | undefined;
    contacts: any[];
    firmId: string;
    expandedId: string | null;
    onOpen: (entry: UnitEntry) => void;
    onClose: () => void;
    /** Owner brief §3 (2026-12-19): true while the unit-scoped New Message
     *  composer is open over this drawer — the header unit switcher locks so
     *  a draft message can never silently change its target resident
     *  mid-compose. The locked recipient is resolved from THIS unit's
     *  tenancy record; switching units under an open draft would re-target
     *  it. (The veil already blocks pointer contact; this locks keyboard and
     *  assistive-tech paths too.) */
    composeDrawerOpen?: boolean;
}

/** The single most important fact about a unit, one line — Phase 2: driven
 *  by the engine's primary issue (label + severity tone), so the card, the
 *  badge and the action button all tell ONE story. */
const keyLine = (entry: UnitEntry): { text: string; cls: string } => {
    const { health, display: d } = entry;
    const uStatus = String(entry.unit.status || 'Vacant');
    if (health.level === 'none') {
        if (uStatus === 'Vacant') return { text: 'Vacant — share the application link', cls: 'text-slate-400 dark:text-zinc-500' };
        if (uStatus === 'Maintenance') return { text: 'Under maintenance', cls: 'text-amber-600 dark:text-amber-400' };
    }
    if (health.primary) {
        return {
            text: health.primary.label,
            cls: health.level === 'action'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400',
        };
    }
    return { text: 'Everything on track', cls: 'text-emerald-600/80 dark:text-emerald-400/80' };
};

/** The fix — one primary button whose verb MATCHES the displayed issue.
 *  Phase 2 (brief §7): never "Record tenancy" as the universal action — the
 *  engine's primary category picks both the verb and the handler. */
const PrimaryFix: React.FC<{ entry: UnitEntry; actions: UnitsActions; onOpen: (entry: UnitEntry) => void }> = ({ entry, actions, onOpen }) => {
    const { health, display: d, unit } = entry;
    const p = health.primary;
    if (health.level !== 'action' || !p) return null;
    switch (p.category) {
        case 'arrears':
            if (d.tenantName && actions.rentCollecting) {
                return <Button size="sm" variant="primary" fullWidth onClick={(e) => { e.stopPropagation(); actions.onCollectRent(unit, d); }}>Collect rent</Button>;
            }
            return <Button size="sm" variant="primary" fullWidth onClick={(e) => { e.stopPropagation(); onOpen(entry); }}>View arrears</Button>;
        case 'tickets':
            return <Button size="sm" variant="primary" icon={Wrench} fullWidth onClick={(e) => { e.stopPropagation(); actions.onOpenTickets(unit); }}>Open maintenance request</Button>;
        case 'expired':
        case 'expiring':
            return <Button size="sm" variant="primary" fullWidth onClick={(e) => { e.stopPropagation(); onOpen(entry); }}>Review tenancy</Button>;
        case 'records':
            return <Button size="sm" variant="primary" fullWidth onClick={(e) => { e.stopPropagation(); actions.onEditUnit(unit); }}>Complete unit record</Button>;
        case 'unrecorded':
            return <Button size="sm" variant="primary" icon={ClipboardCheck} fullWidth onClick={(e) => { e.stopPropagation(); actions.onEditUnit(unit); }}>Record tenancy</Button>;
        case 'eviction':
            return <Button size="sm" variant="primary" fullWidth onClick={(e) => { e.stopPropagation(); actions.onInitializeMatter(unit); }}>Review legal file</Button>;
        case 'due':
            if (d.tenantName && actions.rentCollecting) {
                return <Button size="sm" variant="primary" fullWidth onClick={(e) => { e.stopPropagation(); actions.onCollectRent(unit, d); }}>Record payment</Button>;
            }
            return null;
        default:
            return null;
    }
};

const UnitsCardsView: React.FC<UnitsCardsViewProps> = ({
    entries, actions, property, tenancyUnits, tenancyStatus, contacts, firmId, expandedId, onOpen, onClose, composeDrawerOpen = false,
}) => {
    const drawerEntry = entries.find(e => String(e.unit.id) === String(expandedId));
    // ── Unit switcher (owner brief §3, 2026-12-19) ──────────────────────────
    // Property managers skim across units during service-charge and fee
    // reconciliations without returning to the property list. Prev/Next wrap;
    // the dropdown jumps directly. LOCKED while the unit-scoped New Message
    // composer is open: a draft targets THIS unit's tenancy-resolved
    // resident — switching mid-compose would silently re-target it.
    const switcherIdx = entries.findIndex(e => String(e.unit.id) === String(expandedId));
    const switcherReady = entries.length > 1 && switcherIdx >= 0;
    const switchLocked = composeDrawerOpen;
    const switchLockHint = 'Unit switching is locked while the message draft is open — finish or close the message first.';
    const stepUnit = (delta: number) => {
        if (!switcherReady || switchLocked) return;
        const next = entries[(switcherIdx + delta + entries.length) % entries.length];
        onOpen(next);
    };
    // OVERLAY-AUDIT D9/D10 (2026-12-19): the unit drawer previously had no
    // focus trap, no body scroll lock and no Escape of its own — Tab escaped
    // into the dimmed page, the page scrolled behind the drawer on touch,
    // and Escape bubbled to whatever else was listening. The drawer panel is
    // now under the shared overlay-behaviour contract (trap + lock + stacked
    // Escape: a nested compose drawer closing never closes this drawer).
    const drawerPanelRef = React.useRef<HTMLDivElement>(null);
    useOverlayBehavior({ isOpen: !!drawerEntry, onClose, panelRef: drawerPanelRef });
    // CHUNK P (owner spec 2026-12-08): Edit inside the UNIT DETAIL drawer must
    // open ON TOP — the PropertyForm modal (z 3000) used to render BEHIND this
    // drawer (z 4501) and looked like nothing happened. Dismissing the drawer
    // first, then opening the modal on the next tick, respects the z-ladder
    // and gives the edit view clean focus with an obvious dismiss path.
    const actionsWithDrawerAwareEdit: UnitsActions = {
        ...actions,
        onEditUnit: (unit) => {
            if (drawerEntry) onClose();
            setTimeout(() => actions.onEditUnit(unit), 140);
        },
        // CHUNK 3 (interaction audit 2026-12-19): messaging opened from this
        // drawer is unit-scoped — the composer renders as a nested DRAWER on
        // the nestedDrawer rung (4701 > 4501), above this panel, so no
        // close-then-reopen timer is needed and the drawer context survives.
        // The fromDrawer flag switches the composer's presentation at the
        // PropertyDetailView mount.
        onCompose: (unit, d) => actions.onCompose(unit, d, { fromDrawer: true }),
    };
    // Unit switch (owner brief §3): the newly selected unit opens from the
    // TOP — switching mid-scroll would drop the manager into the middle of
    // an unrelated unit's sections. Also remounts the detail band per unit
    // (key below), so a Quick Payment tray or partial-amount draft never
    // survives a switch showing the previous unit's period.
    React.useEffect(() => {
        if (drawerPanelRef.current) drawerPanelRef.current.scrollTop = 0;
    }, [expandedId]);
    return (
        <>
            {/* CHUNK P: auto-fill minmax keeps every card ≥180px wide — unit
                identifiers never collapse into "Uni…" or a single letter on
                narrow panes; cards wrap to a new row instead of squeezing. */}
            <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(180px,1fr))]">
                {entries.map(entry => {
                    const { unit, display: d, health } = entry;
                    const uStatus = String(unit.status || 'Vacant');
                    const line = keyLine(entry);
                    const tenancy = health.dimensions.tenancy;
                    return (
                        <Card
                            key={unit.id}
                            padding="md"
                            className={`cursor-pointer transition-all hover:shadow-md hover:border-primary-300 dark:hover:border-primary-700 ${
                                health.level === 'action' ? 'border-rose-200 dark:border-rose-900/50' : ''
                            }`}
                            onClick={() => onOpen(entry)}
                        >
                            <div className="flex items-start justify-between gap-2 mb-1.5">
                                <div className="min-w-0 flex-1">
                                    {/* CHUNK P: the unit identifier wraps instead of
                                        truncating — "Unit 12 · 3-Bedroom Flat" always reads. */}
                                    <p className="font-bold text-slate-900 dark:text-white text-sm break-words leading-snug">{d.name}</p>
                                    <p className="text-2xs text-slate-400 dark:text-zinc-500 truncate">
                                        {[d.floor ? `Floor ${d.floor}` : '', (unit as any).propertyType || ''].filter(Boolean).join(' · ') || 'Unit'}
                                    </p>
                                </div>
                                <span className={`px-2 py-0.5 rounded-md text-2xs font-bold uppercase tracking-wide border flex-shrink-0 whitespace-nowrap ${STATUS_CLASS[uStatus] || STATUS_CLASS['Vacant']}`}>
                                    {uStatus}
                                </span>
                            </div>
                            {/* Phase 2 (brief §7): the TENANCY badge sits on its own
                                line beside the health badge — occupancy (above) and
                                tenancy never merge into one dot. */}
                            <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                                <UnitHealthBadge health={health} />
                                <div className="flex items-center gap-2 min-w-0">
                                    {health.level !== 'none' && (
                                        <span
                                            title={`Tenancy: ${TENANCY_HINT[tenancy]}`}
                                            aria-label={`Tenancy: ${TENANCY_HINT[tenancy]}`}
                                            className={`px-2 py-0.5 rounded-md text-2xs font-bold uppercase tracking-wide border cursor-help flex-shrink-0 whitespace-nowrap ${TENANCY_CLASS[tenancy]}`}
                                        >
                                            {TENANCY_LABEL[tenancy]}
                                        </span>
                                    )}
                                    {d.tenantName && <span className="text-xs text-slate-500 dark:text-zinc-400 truncate">{d.tenantName}</span>}
                                </div>
                            </div>
                            <p className={`text-xs font-semibold mb-2 ${line.cls}`}>{line.text}</p>
                            <PrimaryFix entry={entry} actions={actionsWithDrawerAwareEdit} onOpen={onOpen} />
                        </Card>
                    );
                })}
            </div>

            {/* Right drawer — the detail band in a drawer shell (§3.6) */}
            {drawerEntry && createPortal(
                <div className={`fixed inset-0 ${Z_CLASS.drawer}`} role="dialog" aria-modal="true" aria-label={`${drawerEntry.display.name} details`}>
                    <div className="absolute inset-0 bg-black/30 dark:bg-black/50" onClick={onClose} />
                    <div ref={drawerPanelRef} className="absolute right-0 top-0 bottom-0 w-full sm:max-w-xl bg-slate-50 dark:bg-zinc-900 shadow-2xl overflow-y-auto animate-fade-in">
                        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3 bg-white/95 dark:bg-zinc-800/95 backdrop-blur border-b border-slate-200 dark:border-zinc-700">
                            <div className="min-w-0 flex-1">
                                <p className="text-3xs font-bold text-primary-500 uppercase tracking-widest">
                                    Unit Detail
                                    {switcherReady && (
                                        <span className="text-slate-400 dark:text-zinc-500"> · {switcherIdx + 1} of {entries.length}</span>
                                    )}
                                </p>
                                {/* Owner brief §3: compact unit switcher — Prev/Next wrap across
                                    the property's units, the dropdown jumps directly. LOCKED while
                                    the New Message draft is open (see composeDrawerOpen). */}
                                <div className="flex items-center gap-1 mt-1">
                                    <Button
                                        variant="bare"
                                        size="sm"
                                        iconOnly
                                        icon={ChevronLeftIcon}
                                        aria-label="Previous unit"
                                        disabled={!switcherReady || switchLocked}
                                        title={!switcherReady ? 'Only one unit in view' : switchLocked ? switchLockHint : `Previous unit (${entries[(switcherIdx - 1 + entries.length) % entries.length]?.display.name || ''})`}
                                        onClick={() => stepUnit(-1)}
                                        className="rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-500 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0 transition-colors"
                                    />
                                    <Select
                                        aria-label="Switch unit"
                                        value={String(expandedId ?? '')}
                                        disabled={!switcherReady || switchLocked}
                                        title={switchLocked ? switchLockHint : 'Jump to another unit'}
                                        onChange={(e) => {
                                            const target = entries.find(en => String(en.unit.id) === e.target.value);
                                            if (target) onOpen(target);
                                        }}
                                        styleVariant="bare"
                                        containerClassName="!w-auto min-w-0 flex-1 sm:flex-none"
                                        selectClassName="h-7 w-full sm:w-auto max-w-full sm:max-w-[14rem] truncate rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-bold text-slate-900 dark:text-white px-2 disabled:opacity-40 disabled:cursor-not-allowed outline-none focus:ring-2 focus:ring-primary-500/30"
                                    >
                                        {entries.map(en => (
                                            <option key={String(en.unit.id)} value={String(en.unit.id)}>{en.display.name}</option>
                                        ))}
                                    </Select>
                                    <Button
                                        variant="bare"
                                        size="sm"
                                        iconOnly
                                        icon={ChevronRightIcon}
                                        aria-label="Next unit"
                                        disabled={!switcherReady || switchLocked}
                                        title={!switcherReady ? 'Only one unit in view' : switchLocked ? switchLockHint : `Next unit (${entries[(switcherIdx + 1) % entries.length]?.display.name || ''})`}
                                        onClick={() => stepUnit(1)}
                                        className="rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-500 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0 transition-colors"
                                    />
                                    {switchLocked && (
                                        <span className="text-3xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wide ml-0.5" title={switchLockHint}>Locked</span>
                                    )}
                                </div>
                            </div>
                            <Button size="sm" variant="secondary" onClick={onClose} aria-label="Close drawer">Close</Button>
                        </div>
                        <div className="p-3">
                            <UnitDetailBand
                                key={String(drawerEntry.unit.id)}
                                entry={drawerEntry}
                                actions={actionsWithDrawerAwareEdit}
                                property={property}
                                tenancyUnits={tenancyUnits}
                                tenancyStatus={tenancyStatus}
                                contacts={contacts}
                                firmId={firmId}
                                nestedInDrawer={true}
                            />
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
};

export default UnitsCardsView;
