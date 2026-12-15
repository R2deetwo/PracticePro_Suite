import React from 'react';

/**
 * ToggleSwitch — the standardized settings toggle (Unified Builder Pass
 * Chunk 5: "standardize toggle switches"). Replaces the dozens of
 * hand-rolled inline `role="switch"` <button> strings that each carried
 * their own color/size classes.
 *
 *   • skin-scoped accent: primary-600 when ON (never hardcoded emerald or
 *     blue — the Vega/Komplete blue and Atrium emerald both flow through
 *     the primary-* token);
 *   • ≥44px hit area via an invisible padded hit zone (the 24×44px track
 *     itself is smaller, but the tap target is not);
 *   • real ARIA switch semantics (role="switch" + aria-checked) and a
 *     disabled state.
 */
export const ToggleSwitch: React.FC<{
    checked: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
    label?: string;
    className?: string;
}> = ({ checked, onChange, disabled, label, className = '' }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`group relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50 disabled:pointer-events-none ${className}`}
    >
        <span
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                checked ? 'bg-primary-600' : 'bg-slate-300 dark:bg-zinc-600'
            }`}
        >
            <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform dark:bg-zinc-900 ${
                    checked ? 'translate-x-6' : 'translate-x-1'
                }`}
            />
        </span>
    </button>
);
