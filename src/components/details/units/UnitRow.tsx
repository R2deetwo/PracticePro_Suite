/**
 * UnitRow — the Units health table's ROW CONTENT (Stitch `table-interactive`).
 * ──────────────────────────────────────────────────────────────────────────
 * Master-detail standardisation (Phase 4.4–4.8): the row is no longer a
 * hand-rolled CSS grid. Its cells (`unitRowCells`) and its ⋯ action menu
 * (`UnitRowActionsMenu`) are rendered by the shared HealthDataTable, which
 * owns the table geometry, the health dot, hover/expanded states and the
 * inline expansion. Everything below is STILL the same domain logic the
 * grid row carried:
 *
 *   • Columns: unit (+floor/type/tickets subline) · occupancy chip (click =
 *     the existing quick status dropdown) with the TENANCY badge stacked
 *     beneath (two separate dimensions, two separate badges) · resident ·
 *     lease (Ends <date> · <term %>, overstayed in red, "Not recorded" in
 *     amber) · arrears tokens (+ unverified/advance/no-record cues, tickets
 *     as an operational issue) · ⋯ menu with every quick action.
 *   • Health presentation tone (`unitRowTone`) is DERIVED from the engine's
 *     level — action → danger, watch → warning, ok → success, none →
 *     neutral. A unit with missing information never earns a green dot:
 *     the engine already keeps "none" for occupancy-only rows and "watch"
 *     for incomplete records.
 */
import React, { useState, useRef, useEffect } from 'react';
import { Button, Menu, MenuItem as UIMenuItem, MenuSeparator } from '../../ui';
import { Receipt, Megaphone, MessageSquare, EditIcon, Share2, MoreHorizontal, Wrench, Scale, Trash2, ChevronDown } from './rowIcons';
import { arrearsTokens } from './useUnitHealth';
import { STATUS_CLASS, TENANCY_LABEL, TENANCY_CLASS, TENANCY_HINT } from './statusClasses';
import type { HealthTone } from '../../ui/HealthDataTable';
import type { UnitEntry, UnitsActions } from './types';

const STATUSES = ['Occupied', 'Vacant', 'Maintenance', 'Listed'] as const;

/** Dismiss the open dropdown when clicking anywhere else. */
const useDismiss = (open: boolean, onClose: () => void) => {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const onDoc = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) onClose();
        };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open, onClose]);
    return ref;
};

/** Health level → table dot tone. Derived, never guessed from missing data. */
export const unitRowTone = (level: UnitEntry['health']['level']): HealthTone => {
    switch (level) {
        case 'action': return 'danger';
        case 'watch': return 'warning';
        case 'ok': return 'success';
        default: return 'neutral';
    }
};

/** Accessible explanation of the dot (the engine's reasons, or its quiet vocabulary). */
export const unitHealthLabel = (health: UnitEntry['health']): string => {
    if (health.level === 'none') return 'No tenancy health — occupancy only';
    if (health.reasons.length > 0) return health.reasons.join('; ');
    if (health.level === 'ok') return 'Healthy: No outstanding issues';
    return health.level === 'action' ? 'Action required' : 'Watch — incomplete information';
};

/** Compact lease cell: "Ends 31 Dec 26 · 99%" (Stitch) — overstayed rows keep
 *  the red "+Nd" cue; the term percentage is the engine's termProgress. */
export const UnitLeaseCell: React.FC<{ entry: UnitEntry }> = ({ entry }) => {
    const { unit, display: d, health } = entry;
    const occupied = String(unit.status || 'Vacant') === 'Occupied';
    if (health.daysOverstayed > 0 || (occupied && d.leaseEnd && new Date(d.leaseEnd).getTime() < Date.now())) {
        return (
            <span className="font-mw-body text-body-md tabular-nums text-mw-danger-text">
                Ended {new Date(d.leaseEnd!).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })} <span className="whitespace-nowrap">+{health.daysOverstayed}d</span>
            </span>
        );
    }
    if (d.leaseEnd) {
        const pct = health.termProgress !== null ? Math.round(health.termProgress * 100) : null;
        const nearEnd = pct !== null && pct >= 75;
        return (
            <span className="font-mw-body text-body-md tabular-nums text-mw-fg">
                Ends {new Date(d.leaseEnd).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}
                {pct !== null && (
                    <span className={`ml-1 text-label-md tabular-nums ${nearEnd ? 'text-mw-warning-text' : 'text-mw-fg-muted'}`}>• {pct}%</span>
                )}
            </span>
        );
    }
    if (occupied) return <span className="font-mw-body text-body-md font-semibold text-mw-warning-text">Not recorded</span>;
    return <span className="text-mw-fg-subtle">—</span>;
};

/** Arrears & Issues cell — confirmed overdue tokens, maintenance tickets as an
 *  operational issue, then the distinct non-debt cues. Red stays reserved for a
 *  RECORDED demand past due: unverified / no-record are amber, advance is a
 *  quiet green note. */
export const UnitIssuesCell: React.FC<{ entry: UnitEntry }> = ({ entry }) => {
    const { health, tickets } = entry;
    const tokens = arrearsTokens(health.streams);
    const openTickets = tickets.filter((t: any) => t.status === 'open' || t.status === 'in_progress').length;
    if (tokens.length > 0 || openTickets > 0) {
        return (
            <span className="flex flex-wrap items-center gap-1">
                {tokens.map((t, i) => (
                    <span
                        key={i}
                        className={`whitespace-nowrap rounded-sm px-2 py-0.5 font-mw-body text-label-sm ${
                            t.tone === 'overdue'
                                ? 'bg-mw-danger-container text-mw-on-danger-container'
                                : 'bg-mw-warning-container text-mw-on-warning-container'
                        }`}
                    >
                        {t.label}
                    </span>
                ))}
                {openTickets > 0 && (
                    <span className="whitespace-nowrap rounded-sm bg-mw-surface-3 px-2 py-0.5 font-mw-body text-label-sm text-mw-fg-muted">
                        {openTickets} ticket{openTickets > 1 ? 's' : ''}
                    </span>
                )}
            </span>
        );
    }
    if (health.dimensions.financial === 'unverified') {
        return <span className="font-mw-body text-body-sm italic text-mw-warning-text" title="No billing stream configured — the money story cannot be verified from records">unverified</span>;
    }
    if (health.dimensions.financial === 'advance') {
        return <span className="font-mw-body text-body-sm italic text-mw-success-text" title="Paid ahead of the current cycle">advance</span>;
    }
    if (health.level === 'watch' && health.reasons.some(r => r.includes('needs info'))) {
        return <span className="font-mw-body text-body-sm italic text-mw-warning-text">needs info</span>;
    }
    if (health.streams.sc.unrecordedCount > 0 || health.streams.mv.unrecordedCount > 0) {
        return <span className="font-mw-body text-body-sm italic text-mw-warning-text" title="Some billing periods have no demand record — not counted as overdue">no record</span>;
    }
    if (health.streams.sc.state === 'clear' || health.streams.rent.state === 'clear') {
        return <span className="font-mw-body text-body-sm text-mw-success-text">Up to date</span>;
    }
    return <span className="text-mw-fg-subtle">—</span>;
};

/** Occupancy chip + quick status dropdown (existing interaction) with the
 *  TENANCY badge stacked beneath — `data-row-action` isolates the control from
 *  the row's click-to-expand. */
const UnitStatusCell: React.FC<{ entry: UnitEntry; actions: UnitsActions }> = ({ entry, actions }) => {
    const { unit, display: d, health } = entry;
    const [statusOpen, setStatusOpen] = useState(false);
    const statusRef = useDismiss(statusOpen, () => setStatusOpen(false));
    const uStatus = String(unit.status || 'Vacant');
    // Phase 2 (brief §7): the tenancy dimension gets its OWN badge, separate
    // from occupancy — occupied + expired lease renders "OCCUPIED" + "Lease
    // expired", never "VACANT".
    const tenancy = health.dimensions.tenancy;
    return (
        <div data-row-action className="flex flex-col items-start gap-1" onClick={(e) => e.stopPropagation()}>
            {/* Native badge button: the Stitch occupancy pill is px-2 py-0.5
                (18px tall) — ui/Button's size padding would push the row to
                79px against the reference's 65px. Same aria listbox contract. */}
            <div ref={statusRef}>
                <button
                    type="button"
                    onClick={() => setStatusOpen(v => !v)}
                    title="Click to change status"
                    aria-haspopup="listbox"
                    aria-expanded={statusOpen}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 font-mw-body text-label-sm uppercase tracking-wide transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-mw-accent ${STATUS_CLASS[uStatus] || STATUS_CLASS['Vacant']}`}
                >
                    <span className="hidden sm:inline">{uStatus}</span>
                    <span className="sm:hidden">{uStatus.slice(0, 3)}</span>
                    <ChevronDown className="h-3 w-3 opacity-60" />
                </button>
                <Menu
                    anchorRef={statusRef}
                    open={statusOpen}
                    onClose={() => setStatusOpen(false)}
                    align="start"
                    minWidth={176}
                    maxWidth={220}
                    ariaLabel="Unit status"
                >
                    {STATUSES.map(s => (
                        <UIMenuItem
                            key={s}
                            active={uStatus === s}
                            onClick={() => { actions.onSetStatus(unit, s, d); setStatusOpen(false); }}
                        >
                            {s}
                        </UIMenuItem>
                    ))}
                </Menu>
            </div>
            {health.level !== 'none' && (
                <span
                    title={`Tenancy: ${TENANCY_HINT[tenancy]}`}
                    aria-label={`Tenancy: ${TENANCY_HINT[tenancy]}`}
                    className={`whitespace-nowrap rounded-full px-2 py-0.5 font-mw-body text-label-sm uppercase tracking-wide border cursor-help ${TENANCY_CLASS[tenancy]}`}
                >
                    {TENANCY_LABEL[tenancy]}
                </span>
            )}
        </div>
    );
};

/** The table's cell dictionary for one unit (keys = HealthDataTable columns). */
export const unitRowCells = (entry: UnitEntry, actions: UnitsActions): Record<string, React.ReactNode> => {
    const { unit, display: d } = entry;
    const ticketsOpen = entry.tickets.filter((t: any) => t.status === 'open' || t.status === 'in_progress').length;
    return {
        unit: (
            <div className="min-w-0">
                <p className="truncate font-mw-body text-title-md text-mw-fg leading-tight">{d.name}</p>
                <p className="truncate font-mw-body text-body-sm text-mw-fg-muted leading-tight">
                    {[d.floor ? `Floor ${d.floor}` : '', (unit as any).propertyType || (unit as any).unitType || '', ticketsOpen > 0 ? `${ticketsOpen} ticket${ticketsOpen > 1 ? 's' : ''}` : '']
                        .filter(Boolean).join(' · ') || '\u00A0'}
                </p>
            </div>
        ),
        status: <UnitStatusCell entry={entry} actions={actions} />,
        resident: d.tenantName ? (
            <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-mw-surface-4">
                    <span className="font-mw-body text-label-sm text-mw-fg">{d.tenantName.charAt(0).toUpperCase()}</span>
                </span>
                <span className="truncate font-mw-body text-body-md text-mw-fg">{d.tenantName}</span>
            </div>
        ) : (
            <span className="font-mw-body text-body-md text-mw-fg-subtle">—</span>
        ),
        lease: <UnitLeaseCell entry={entry} />,
        issues: <UnitIssuesCell entry={entry} />,
    };
};

interface UnitRowActionsMenuProps {
    entry: UnitEntry;
    actions: UnitsActions;
}

/** ⋯ menu — every quick action from the card, each calling its REAL handler
 *  (collect rent, demand notice, message, edit, share link, maintenance,
 *  legal file, remove/archive). Shared ui/Menu primitive (portal + collision
 *  clamp). The trigger is visible on keyboard focus and on touch devices, not
 *  only on mouse hover; its cell is a `data-row-action` island so opening the
 *  menu never toggles the parent row's expansion. */
export const UnitRowActionsMenu: React.FC<UnitRowActionsMenuProps> = ({ entry, actions }) => {
    const { unit, display: d } = entry;
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useDismiss(menuOpen, () => setMenuOpen(false));
    const uStatus = String(unit.status || 'Vacant');
    const occupied = uStatus === 'Occupied';
    return (
        <div ref={menuRef} data-row-role="actions" onClick={(e) => e.stopPropagation()}>
            <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon={MoreHorizontal}
                onClick={() => setMenuOpen(v => !v)}
                aria-label={`Actions for ${d.name}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="h-7 w-7 rounded-mw text-mw-fg-muted hover:bg-mw-surface-3 hover:text-mw-fg focus:opacity-100 [@media(hover:none)]:opacity-100"
            />
            <Menu
                anchorRef={menuRef}
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                align="end"
                minWidth={200}
                maxWidth={260}
                ariaLabel={`Actions for ${d.name}`}
            >
                {occupied && actions.rentCollecting && (
                    <UIMenuItem icon={<Receipt />} onClick={() => { setMenuOpen(false); actions.onCollectRent(unit, d); }}>Receipt</UIMenuItem>
                )}
                {occupied && actions.rentCollecting && (
                    <UIMenuItem icon={<Megaphone />} onClick={() => { setMenuOpen(false); actions.onDraftAction('Rent Demand Notice', 'Demand', unit); }}>Demand Notice</UIMenuItem>
                )}
                <UIMenuItem icon={<MessageSquare />} onClick={() => { setMenuOpen(false); actions.onCompose(unit, d); }}>Message</UIMenuItem>
                <UIMenuItem icon={<EditIcon />} onClick={() => { setMenuOpen(false); actions.onEditUnit(unit); }}>Edit</UIMenuItem>
                {(uStatus === 'Vacant' || uStatus === 'Listed') && (
                    <UIMenuItem icon={<Share2 />} onClick={() => { setMenuOpen(false); actions.onShareLink(unit, d); }}>Share link</UIMenuItem>
                )}
                <UIMenuItem icon={<Wrench />} onClick={() => { setMenuOpen(false); actions.onSetStatus(unit, 'Maintenance', d); }}>Maintenance</UIMenuItem>
                <UIMenuItem icon={<Scale />} onClick={() => { setMenuOpen(false); actions.onInitializeMatter(unit); }}>Legal file</UIMenuItem>
                <MenuSeparator />
                <UIMenuItem icon={<Trash2 />} danger onClick={() => { setMenuOpen(false); actions.onRemoveUnit(unit, d); }}>Remove</UIMenuItem>
            </Menu>
        </div>
    );
};

export default UnitRowActionsMenu;
