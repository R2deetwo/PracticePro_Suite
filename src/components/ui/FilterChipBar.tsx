import React from 'react';

/**
 * FilterChipBar — the standardized filter-chip row for settings management
 * lists (settings redesign brief §4.4: "FilterChipBar (exists —
 * standardize)"). Extracted verbatim from PortalAccessSettings' invitation
 * filter tabs: pill chips with live counts, horizontally scrollable on
 * narrow screens, active chip carries the skin-scoped primary accent.
 */
export interface FilterChipOption<T extends string = string> {
    key: T;
    label: string;
    /** Optional live count rendered inside the chip. */
    count?: number;
}

export const FilterChipBar = <T extends string = string>({
    options,
    value,
    onChange,
    ariaLabel,
    className = '',
}: {
    options: FilterChipOption<T>[];
    value: T;
    onChange: (next: T) => void;
    ariaLabel?: string;
    className?: string;
}) => (
    <div
        role="tablist"
        aria-label={ariaLabel}
        className={`flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none ${className}`}
    >
        {options.map((chip) => {
            const active = chip.key === value;
            return (
                <button
                    key={chip.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onChange(chip.key)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap min-h-[32px] ${
                        active
                            ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-800/50'
                            : 'bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 border border-transparent hover:bg-slate-200 dark:hover:bg-zinc-600'
                    }`}
                >
                    {chip.label}
                    {!!chip.count && (
                        <span
                            className={`ml-0.5 px-1.5 py-0.5 rounded-full text-3xs ${
                                active
                                    ? 'bg-primary-100 dark:bg-primary-800/40 text-primary-600 dark:text-primary-300'
                                    : 'bg-slate-200 dark:bg-zinc-600 text-slate-500 dark:text-zinc-400'
                            }`}
                        >
                            {chip.count}
                        </span>
                    )}
                </button>
            );
        })}
    </div>
);
