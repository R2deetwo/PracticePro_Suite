/**
 * UnifiedFilterToolbar — the Modern Workspace's shared single-row filter
 * toolbar (Stitch "Unified List Toolbar").
 *
 *   [ search ⌘/  ][ group ▾ ] │ [chip][chip][chip] …        [primary] [⋮]
 *
 * The toolbar is PRODUCT-AGNOSTIC (Phase 3.5): it owns layout, the 32px
 * control height, the rounded-mw search/select and the rounded-full chips
 * with dynamic counts and active/inactive states. It knows NOTHING about
 * units, residents or matters — every label, count and filter key arrives
 * through props, and the host decides what a chip key means. Two
 * configurations can therefore share this component without copying
 * business logic: Atrium Units (All · Action · Arrears · Expiring) and Vega
 * Matters (All · Urgent / Court Soon · Unbilled · Awaiting Client).
 *
 * Composition contract: left = search + optional group select + chips
 * (behind a hairline divider); right = the caller's primary action slot
 * and an optional overflow slot (typically a ui/Menu trigger). All controls
 * ride the ui Input / Select primitives (bare style + the MW class string)
 * so the ADR-0004 raw-element ratchet never grows; chips are native
 * aria-pressed buttons inside this primitive (the ui/ layer is the one home
 * allowed to hold raw elements).
 */
import React from 'react';
import { Search } from 'lucide-react';
// Direct file imports — a barrel cycle (barrel -> this file -> barrel)
// makes fork module-init order fragile in vitest workers.
import { Input } from './Input';
import { Select } from './Select';

export type FilterChipTone = 'none' | 'danger' | 'warning' | 'success';

export interface FilterChipItem<T extends string = string> {
  key: T;
  /** Label without the count — the toolbar appends ` (n)` in tabular numerals. */
  label: string;
  count: number;
  selected: boolean;
  /** Optional leading status dot inside the chip (Action = danger, Expiring = warning). */
  tone?: FilterChipTone;
}

export interface ToolbarSearchConfig {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export interface ToolbarGroupConfig<T extends string = string> {
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  options: { value: T; label: string }[];
}

export interface UnifiedFilterToolbarProps<T extends string = string> {
  search: ToolbarSearchConfig;
  group?: ToolbarGroupConfig;
  chips: FilterChipItem<T>[];
  onChip: (key: T) => void;
  chipsAriaLabel: string;
  /** Right-aligned primary contextual action (e.g. `+ Add Unit`). */
  primaryAction?: React.ReactNode;
  /** Right-aligned overflow/options slot (e.g. a `•••` menu trigger). */
  overflow?: React.ReactNode;
  className?: string;
}

const TONE_DOT: Record<Exclude<FilterChipTone, 'none'>, string> = {
  danger: 'bg-mw-danger',
  warning: 'bg-mw-warning',
  success: 'bg-mw-success',
};

export const UnifiedFilterToolbar = <T extends string = string>({
  search,
  group,
  chips,
  onChip,
  chipsAriaLabel,
  primaryAction,
  overflow,
  className = '',
}: UnifiedFilterToolbarProps<T>) => (
  <div className={`flex flex-wrap items-center justify-between gap-2 ${className}`}>
    {/* Left: search · group · filter chips */}
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="relative flex w-44 items-center">
        <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-mw-fg-muted" aria-hidden="true" />
        <Input
          ref={search.inputRef as any}
          type="search"
          value={search.value}
          onChange={(e) => search.onChange(e.target.value)}
          placeholder={search.placeholder ?? 'Search…'}
          aria-label={search.ariaLabel}
          styleVariant="bare"
          containerClassName="mb-0"
          inputClassName="h-8 w-full rounded-mw border border-mw-line bg-mw-surface-2 pl-8 pr-2 font-mw-body text-body-sm text-mw-fg placeholder:text-mw-fg-muted focus:border-mw-accent focus:outline-none focus:ring-0"
        />
      </div>

      {group && (
        <div className="w-36 flex-shrink-0">
          <Select
            value={group.value}
            onChange={(e) => group.onChange(e.target.value as T)}
            aria-label={group.ariaLabel}
            options={group.options}
            styleVariant="bare"
            containerClassName="mb-0"
            selectClassName="h-8 rounded-mw border border-mw-line bg-mw-surface-2 px-2 font-mw-body text-body-sm text-mw-fg focus:border-mw-accent focus:outline-none focus:ring-0"
          />
        </div>
      )}

      {chips.length > 0 && (
        <div
          role="group"
          aria-label={chipsAriaLabel}
          className="flex flex-wrap items-center gap-2 border-l border-mw-line pl-2"
        >
          {chips.map((chip) => {
            const selected = chip.selected;
            return (
              <button
                key={chip.key}
                type="button"
                aria-pressed={selected}
                onClick={() => onChip(chip.key)}
                className={`inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-full px-3 transition-colors duration-state-change focus:outline-none focus-visible:ring-2 focus-visible:ring-mw-accent ${
                  selected
                    ? 'border border-mw-accent bg-mw-accent-container text-mw-on-accent-container'
                    : 'border border-mw-line bg-mw-surface-3 text-mw-fg-muted hover:bg-mw-surface-4 hover:text-mw-fg'
                }`}
              >
                {chip.tone && chip.tone !== 'none' && (
                  <span className={`h-2 w-2 shrink-0 rounded-full ${TONE_DOT[chip.tone]}`} aria-hidden="true" />
                )}
                <span className="font-mw-body text-label-md tabular-nums">
                  {chip.label} ({chip.count})
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>

    {/* Right: primary action · overflow */}
    {(primaryAction || overflow) && (
      <div className="flex shrink-0 items-center gap-2">
        {primaryAction}
        {overflow}
      </div>
    )}
  </div>
);

export default UnifiedFilterToolbar;
