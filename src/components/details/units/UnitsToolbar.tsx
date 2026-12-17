/**
 * UnitsToolbar — search, group-by, view toggle, Add Unit + the ⋮ overflow
 * (UNITS_TAB_DECLUTTER, 2026-12-15 owner brief).
 * ─────────────────────────────────────────────────────────────────────────
 * DECLUTTER: the old always-on filter-chip row ("All 10 · Occupied 10 ·
 * Vacant 0 · Maintenance 0 · Listed 0 · ● Action 10 · ◐ Watch 0") and the
 * stray help button are RETIRED from the header. The header now carries
 * exactly what the owner asked to keep — the search box (with the `/`
 * shortcut), Group, Console/Cards, and a prominent `+ Add Unit` — and every
 * secondary filter moved into a neat three-dots (⋮) overflow menu riding
 * the shared ui/Menu primitive (portal + collision clamp). The menu shows
 * live counts and check state per filter, plus a Clear-all row; the ⋮
 * trigger carries a small count badge while filters are active so the
 * state stays discoverable without the pill row.
 */
import React, { useRef, useState } from 'react';
import { Button, Input, Select, Menu, MenuItem, MenuLabel, MenuSeparator } from '../../ui';
import { Plus, MoreHorizontal, Search, SlidersHorizontal, CheckCircle2 } from 'lucide-react';
import type { UnitGroupKey, AttentionCategory } from './useUnitHealth';

export type UnitsViewMode = 'console' | 'cards';
// PHASE 2 (2026-12-18, brief §8): the attention categories joined the filter
// vocabulary — the same keys the queue chips set (severity-ordered upstream).
export type UnitFilter = 'occupied' | 'vacant' | 'maintenance' | 'listed' | 'action' | 'watch' | AttentionCategory;

interface UnitsToolbarProps {
    counts: Record<'all' | UnitFilter, number>;
    activeFilters: UnitFilter[];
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
}

/** Overflow filter rows: label + the count that used to ride the chip. */
const OVERFLOW_FILTERS: { key: UnitFilter; label: string; description: string }[] = [
    { key: 'occupied', label: 'Occupied', description: 'Tenants in place' },
    { key: 'vacant', label: 'Vacant', description: 'No tenant — ready to list' },
    { key: 'maintenance', label: 'Maintenance', description: 'Under work' },
    { key: 'listed', label: 'Listed', description: 'On the market' },
    { key: 'expired', label: 'Expired leases', description: 'Tenancy end date passed' },
    { key: 'action', label: '● Needs action', description: 'Health rubric: action' },
    { key: 'watch', label: '◐ Watch', description: 'Health rubric: watch' },
];

/** The attention work-queue categories (brief §8) — the same keys the queue
 *  chips apply; also filterable from here, with live counts. */
const QUEUE_FILTERS: { key: UnitFilter; label: string; description: string }[] = [
    { key: 'eviction', label: 'In eviction', description: 'Statutory notices in flight' },
    { key: 'arrears', label: 'Confirmed arrears', description: 'Billing cycles overdue' },
    { key: 'tickets', label: 'Maintenance open', description: 'Open tickets (incl. stale)' },
    { key: 'expiring', label: 'Expiring soon', description: 'Lease past 75% of term' },
    { key: 'unrecorded', label: 'Tenancy records missing', description: 'Occupied, no ledger row' },
    { key: 'incomplete', label: 'Incomplete records', description: 'Tier-1/tier-2 missing' },
];

const UnitsToolbar: React.FC<UnitsToolbarProps> = ({
    counts, activeFilters, onToggleFilter, onClearFilters,
    search, onSearchChange, searchInputRef,
    groupBy, onGroupChange,
    view, onViewChange, onAddUnit,
}) => {
    const menuRef = useRef<HTMLDivElement>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const filterCount = activeFilters.length;

    return (
        <div className="flex items-center gap-2 flex-wrap">
            {/* Search — `/` focuses (and selects) this input */}
            <div className="flex-1 min-w-[180px] sm:max-w-xs">
                <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 pointer-events-none" aria-hidden="true" />
                    <Input
                        ref={searchInputRef as any}
                        value={search}
                        onChange={(e) => onSearchChange(e.target.value)}
                        placeholder="Search units — press /"
                        aria-label="Search units"
                        inputClassName="text-xs py-1.5 pl-8"
                        containerClassName="mb-0"
                    />
                </div>
            </div>

            {/* Group-by — a quiet secondary control */}
            <div className="w-36 flex-shrink-0">
                <Select
                    value={groupBy}
                    onChange={(e) => onGroupChange(e.target.value as UnitGroupKey)}
                    aria-label="Group units by"
                    selectClassName="text-xs py-1.5"
                    containerClassName="mb-0"
                >
                    <option value="none">Group: None</option>
                    <option value="floor">Group: Floor</option>
                    <option value="type">Group: Type</option>
                    <option value="occupancy">Group: Occupancy</option>
                    <option value="health">Group: Health</option>
                </Select>
            </div>

            {/* Console / Cards segmented toggle */}
            <div className="flex items-center rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 overflow-hidden flex-shrink-0" role="group" aria-label="Units view">
                {(['console', 'cards'] as UnitsViewMode[]).map(v => (
                    <Button
                        key={v}
                        size="sm"
                        variant="bare"
                        aria-pressed={view === v}
                        onClick={() => onViewChange(v)}
                        className={`rounded-none px-3 text-2xs font-bold uppercase tracking-wide ${
                            view === v
                                ? 'bg-primary-600 text-white'
                                : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-700'
                        }`}
                    >
                        {v === 'console' ? 'Console' : 'Cards'}
                    </Button>
                ))}
            </div>

            <div className="flex-1" aria-hidden="true" />

            {/* + Add Unit — the one prominent primary action (owner brief) */}
            <Button size="sm" variant="primary" icon={Plus} onClick={onAddUnit} className="flex-shrink-0">
                Add Unit
            </Button>

            {/* ⋮ overflow — every secondary filter, out of the resting header */}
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
                    className="relative"
                >
                    {/* Active-filter badge — the pill row's counts, distilled
                        to one quiet dot the user can act on. */}
                    {filterCount > 0 && (
                        <span
                            aria-hidden="true"
                            className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-primary-600 text-white text-2xs font-black flex items-center justify-center"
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
                </Menu>
            </div>
        </div>
    );
};

export default UnitsToolbar;
