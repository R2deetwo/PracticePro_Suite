/**
 * UnitsToolbar — the Atrium adapter over the shared UnifiedFilterToolbar
 * (Stitch "Unified List Toolbar", master-detail standardisation §4.3).
 * ──────────────────────────────────────────────────────────────────────────
 * ONE compact row:
 *   [ Search units (/) ] [ Group: None ] │ All (n) · • Action (n) · Arrears (n) · • Expiring (n)
 *                                                              [ + Add Unit ] [ ••• ]
 *
 * Every count is LIVE — the same `counts` record the rows filter with, built
 * by the console from the health engine (counts === filtered rows). The four
 * primary chips are FOCUS filters (click = that one filter; click again =
 * clear to All) and compose with search and grouping; the ⋮ overflow keeps
 * the complete secondary filter vocabulary (toggle semantics), the clear-all
 * row, the legacy Cards/Table presentation switch and the keyboard help.
 *
 * No business logic lives here beyond label mapping: the chip keys are the
 * engine's categories (`action` = health.level, `arrears` = a RECORDED
 * overdue demand, `expiring` = lease past 75% of term). Missing billing
 * information never counts as arrears — that is the engine's rule.
 */
import React, { useRef, useState } from 'react';
import { Button, Menu, MenuItem, MenuLabel, MenuSeparator, UnifiedFilterToolbar, type FilterChipItem } from '../../ui';
import { Plus, MoreHorizontal, SlidersHorizontal, CheckCircle2, Keyboard as KeyboardIcon, Table, LayoutGrid } from 'lucide-react';
import type { UnitGroupKey, AttentionCategory } from './useUnitHealth';

export type UnitsViewMode = 'console' | 'cards';
// PHASE 2 (2026-12-18, brief §8): the attention categories joined the filter
// vocabulary — the same keys the queue chips set (severity-ordered upstream).
export type UnitFilter = 'occupied' | 'vacant' | 'maintenance' | 'listed' | 'action' | 'watch' | AttentionCategory;

/** The four primary chips (Stitch). Keys are the engine's own vocabulary. */
const PRIMARY_CHIPS: { key: UnitFilter; label: string; tone?: FilterChipItem<UnitFilter>['tone'] }[] = [
    { key: 'action', label: 'Action', tone: 'danger' },
    { key: 'arrears', label: 'Arrears' },
    { key: 'expiring', label: 'Expiring', tone: 'warning' },
];

/** Overflow filter rows: label + the count that used to ride the chip. */
const OVERFLOW_FILTERS: { key: UnitFilter; label: string; description: string }[] = [
    { key: 'occupied', label: 'Occupied', description: 'Tenants in place' },
    { key: 'vacant', label: 'Vacant', description: 'No tenant — ready to list' },
    { key: 'maintenance', label: 'Maintenance', description: 'Under work' },
    { key: 'listed', label: 'Listed', description: 'On the market' },
    { key: 'expired', label: 'Expired leases', description: 'Tenancy end date passed' },
    { key: 'action', label: 'Needs action', description: 'Health rubric: action' },
    { key: 'watch', label: 'Watch', description: 'Health rubric: watch' },
];

/** The attention work-queue categories (brief §8) — also toggleable from
 *  here, with live counts. */
const QUEUE_FILTERS: { key: UnitFilter; label: string; description: string }[] = [
    { key: 'eviction', label: 'In eviction', description: 'Statutory notices in flight' },
    { key: 'arrears', label: 'Confirmed arrears', description: 'Recorded demands past due' },
    { key: 'tickets', label: 'Maintenance open', description: 'Open tickets (incl. stale)' },
    { key: 'expiring', label: 'Expiring soon', description: 'Lease past 75% of term' },
    { key: 'unrecorded', label: 'Tenancy records missing', description: 'Occupied, no ledger row' },
    { key: 'incomplete', label: 'Incomplete records', description: 'Tier-1/tier-2 missing' },
];

const GROUP_OPTIONS: { value: UnitGroupKey; label: string }[] = [
    { value: 'none', label: 'Group: None' },
    { value: 'block', label: 'Group: Block' },
    { value: 'floor', label: 'Group: Floor' },
    { value: 'type', label: 'Group: Type' },
    { value: 'occupancy', label: 'Group: Occupancy' },
    { value: 'health', label: 'Group: Health' },
];

interface UnitsToolbarProps {
    counts: Record<'all' | UnitFilter, number>;
    activeFilters: UnitFilter[];
    /** Primary chips: focus ONE filter (click again = All). */
    onFocusFilter: (f: UnitFilter) => void;
    /** Overflow rows: toggle a filter within the active set. */
    onToggleFilter: (f: UnitFilter) => void;
    onClearFilters: () => void;
    search: string;
    onSearchChange: (q: string) => void;
    searchInputRef?: React.RefObject<HTMLInputElement | null>;
    groupBy: UnitGroupKey;
    onGroupChange: (g: UnitGroupKey) => void;
    view: UnitsViewMode;
    onViewChange: (v: UnitsViewMode) => void;
    onAddUnit: () => void;
    /** Open the existing Keyboard Shortcuts help (the footer hint's successor). */
    onOpenHelp: () => void;
}

const UnitsToolbar: React.FC<UnitsToolbarProps> = ({
    counts, activeFilters, onFocusFilter, onToggleFilter, onClearFilters,
    search, onSearchChange, searchInputRef,
    groupBy, onGroupChange,
    view, onViewChange, onAddUnit, onOpenHelp,
}) => {
    const menuRef = useRef<HTMLDivElement>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const filterCount = activeFilters.length;
    const nothingActive = activeFilters.length === 0;

    type ChipKey = 'all' | UnitFilter;
    const chips: FilterChipItem<ChipKey>[] = [
        { key: 'all', label: 'All', count: counts.all, selected: nothingActive },
        ...PRIMARY_CHIPS.map((chip) => ({
            key: chip.key,
            label: chip.label,
            count: counts[chip.key],
            selected: activeFilters.length === 1 && activeFilters[0] === chip.key,
            tone: chip.tone,
        })),
    ];

    return (
        <UnifiedFilterToolbar
            search={{
                value: search,
                onChange: onSearchChange,
                placeholder: 'Search units (/',
                ariaLabel: 'Search units',
                inputRef: searchInputRef,
            }}
            group={{
                value: groupBy,
                onChange: (next) => onGroupChange(next as UnitGroupKey),
                ariaLabel: 'Group units by',
                options: GROUP_OPTIONS,
            }}
            chips={chips}
            onChip={(key) => (key === 'all' ? onClearFilters() : onFocusFilter(key))}
            chipsAriaLabel="Filter units by attention state"
            primaryAction={
                /* + Add Unit — the one prominent primary action (owner brief). */
                <Button
                    size="sm"
                    variant="primary"
                    icon={Plus}
                    onClick={onAddUnit}
                    className="h-8 flex-shrink-0 rounded-mw px-3 font-semibold shadow-none hover:bg-mw-accent-hover"
                >
                    Add Unit
                </Button>
            }
            overflow={
                /* ⋮ overflow — every secondary filter, the clear-all row, the
                   legacy Cards/Table switch and the keyboard help. */
                <div ref={menuRef} className="relative flex-shrink-0">
                    <Button
                        size="sm"
                        variant="outline"
                        iconOnly
                        icon={MoreHorizontal}
                        onClick={() => setMenuOpen(v => !v)}
                        aria-label={`Filters and options${filterCount ? ` (${filterCount} active)` : ''}`}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        className="relative h-8 w-8 rounded-mw border-mw-line bg-mw-surface-3 text-mw-fg-muted hover:bg-mw-surface-4 hover:text-mw-fg"
                    >
                        {/* Active-filter badge — the pill row's counts, distilled
                            to one quiet dot the user can act on. */}
                        {filterCount > 0 && (
                            <span
                                aria-hidden="true"
                                className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-mw-accent text-2xs font-black text-mw-on-accent flex items-center justify-center"
                            >
                                {filterCount}
                            </span>
                        )}
                    </Button>
                    <Menu
                        anchorRef={menuRef}
                        open={menuOpen}
                        onClose={() => setMenuOpen(false)}
                        align="end"
                        minWidth={230}
                        maxWidth={280}
                        ariaLabel="Units filters and options"
                    >
                        <MenuLabel>Filter units</MenuLabel>
                        {OVERFLOW_FILTERS.map(f => {
                            const active = activeFilters.includes(f.key);
                            return (
                                <MenuItem
                                    key={f.key}
                                    icon={<SlidersHorizontal className="w-4 h-4" aria-hidden="true" />}
                                    description={`${f.description} · ${counts[f.key]}`}
                                    active={active}
                                    onClick={() => onToggleFilter(f.key)}
                                >
                                    {f.label}
                                </MenuItem>
                            );
                        })}
                        {/* PHASE 2 (brief §8): the attention work queue also lives
                            here — same keys the severity-ordered chips apply. */}
                        <MenuLabel>Attention queues</MenuLabel>
                        {QUEUE_FILTERS.map(f => {
                            const active = activeFilters.includes(f.key);
                            return (
                                <MenuItem
                                    key={f.key}
                                    icon={<SlidersHorizontal className="w-4 h-4" aria-hidden="true" />}
                                    description={`${f.description} · ${counts[f.key]}`}
                                    active={active}
                                    onClick={() => onToggleFilter(f.key)}
                                >
                                    {f.label}
                                </MenuItem>
                            );
                        })}
                        <MenuSeparator />
                        <MenuItem
                            icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
                            disabled={filterCount === 0}
                            onClick={() => { onClearFilters(); setMenuOpen(false); }}
                        >
                            Clear all filters
                        </MenuItem>
                        <MenuSeparator />
                        <MenuLabel>Presentation</MenuLabel>
                        <MenuItem
                            icon={<Table className="w-4 h-4" aria-hidden="true" />}
                            active={view === 'console'}
                            description="The health-dot table — the default workspace"
                            onClick={() => { onViewChange('console'); setMenuOpen(false); }}
                        >
                            Table view
                        </MenuItem>
                        <MenuItem
                            icon={<LayoutGrid className="w-4 h-4" aria-hidden="true" />}
                            active={view === 'cards'}
                            description="The calm secondary card canvas"
                            onClick={() => { onViewChange('cards'); setMenuOpen(false); }}
                        >
                            Cards view
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem
                            icon={<KeyboardIcon className="w-4 h-4" aria-hidden="true" />}
                            description="↑↓ move · Enter expand · Esc clear · / search"
                            onClick={() => { onOpenHelp(); setMenuOpen(false); }}
                        >
                            Keyboard shortcuts
                        </MenuItem>
                    </Menu>
                </div>
            }
        />
    );
};

export default UnitsToolbar;
