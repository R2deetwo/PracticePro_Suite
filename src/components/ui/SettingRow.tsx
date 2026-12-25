import React from 'react';

/**
 * SettingRow — the workhorse row of the redesigned Settings surfaces
 * (settings redesign brief §4.4 + Unified Builder Pass Chunk 5).
 *
 *   label + one-line description on the left, control on the right;
 *   ≥44px touch target on mobile; label stacks ABOVE the control
 *   below the sm breakpoint; consecutive rows separate via hairline
 *   dividers (divide-y on the parent) — matching the Stitch reference
 *   (py-3.5 rows, hairline `divide-y`, no card-in-card nesting).
 *
 * Pure presentational: the control arrives as children (ToggleSwitch,
 * Select, a Button — anything). Skin-safe by construction: no accent
 * colors here, only the neutral slate/zinc scale.
 */
export const SettingRow: React.FC<{
    /** Row label (bold, one line). */
    label: string;
    /** Optional one-line helper text under the label. */
    description?: string;
    /** Forwarded to the inner <label> so controls can claim it. */
    htmlFor?: string;
    /** The control (toggle / select / button). Stacks below the label on mobile. */
    children?: React.ReactNode;
    className?: string;
}> = ({ label, description, htmlFor, children, className = '' }) => (
    <div
        className={`flex min-h-[44px] flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:py-3.5 ${className}`}
    >
        <div className="min-w-0 flex-1">
            <label htmlFor={htmlFor} className="block text-sm font-bold leading-snug text-slate-800 dark:text-zinc-200">
                {label}
            </label>
            {description && (
                <p className="mt-0.5 text-xs leading-snug text-slate-500 dark:text-zinc-400">{description}</p>
            )}
        </div>
        {children != null && (
            <div className="flex w-full shrink-0 sm:w-auto sm:justify-end">{children}</div>
        )}
    </div>
);
