import React from 'react';
import { Button } from '../ui';

/**
 * SettingsModeToggle — the Simple / Advanced pill (owner spec 2026-13-12):
 * "a clear Simple/Advanced mode toggle in Settings, defaulting to Simple so
 * everyday users/admins aren't overwhelmed by dense or granular technical
 * options… Advanced reveals full granular settings."
 *
 * Rendered once in the Settings header (visible at every tab), a compact
 * segmented pill: two labelled segments, the active one carries the
 * skin-scoped primary accent; keyboard/AT users get a real radiogroup.
 * The Vega/Komplete skin reads blue, Atrium emerald (the primary-* scale)
 * — no product-specific colors here. Built on the ui/Button primitive
 * (ADR-0004, variant='bare' — the ratchet stays green).
 */
export const SettingsModeToggle: React.FC<{
    isAdvanced: boolean;
    onChange: (advanced: boolean) => void;
}> = ({ isAdvanced, onChange }) => (
    <div
        role="radiogroup"
        aria-label="Settings mode"
        className="inline-flex items-center rounded-full border border-slate-200 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800/80 p-0.5 select-none"
    >
        {([
            { id: 'simple', label: 'Simple', advanced: false },
            { id: 'advanced', label: 'Advanced', advanced: true },
        ] as const).map((seg) => {
            const active = seg.advanced === isAdvanced;
            return (
                <Button
                    key={seg.id}
                    variant="bare"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onChange(seg.advanced)}
                    title={
                        seg.advanced
                            ? 'Show the full granular settings surface (API providers, indexes, technical options).'
                            : 'Everyday controls only — granular technical options are hidden. Switch to Advanced to reveal them.'
                    }
                    className={`
                        px-3 sm:px-3.5 py-1.5 rounded-full text-xs font-bold transition-all duration-150 whitespace-nowrap
                        ${active
                            ? 'bg-white dark:bg-zinc-900 shadow-sm text-primary-700 dark:text-primary-300'
                            : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'}
                    `}
                >
                    {seg.label}
                </Button>
            );
        })}
    </div>
);

export default SettingsModeToggle;
