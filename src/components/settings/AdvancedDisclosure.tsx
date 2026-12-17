import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useSettingsMode } from '../../contexts/SettingsModeContext';

/**
 * AdvancedDisclosure — the honest Simple/Advanced in-page pattern
 * (settings redesign brief §4.2, Unified Builder Pass Chunk 4):
 *
 *   • ADVANCED mode → children render inline, unchanged (no wrapper);
 *   • SIMPLE mode   → advanced blocks group behind ONE collapsible
 *     "Advanced options" disclosure row (a single bordered row with a
 *     chevron), collapsed by default — instead of content being
 *     scattered-hidden or, worse, identical in both modes.
 *
 * Panels with no advanced content render nothing mode-related at all —
 * see panelManifest.ts (empty array ⇒ no disclosure, no footer hint).
 */
export const AdvancedDisclosure: React.FC<{
    label?: string;
    children: React.ReactNode;
    className?: string;
}> = ({ label = 'Advanced options', children, className = '' }) => {
    const { isAdvanced } = useSettingsMode();
    const [open, setOpen] = useState(false);
    // Stable id so the header button's aria-controls points at the body it
    // reveals (Pass 2 §2: the accordion must be properly wired, not just
    // visually toggling).
    const bodyId = React.useId();

    if (isAdvanced) return <>{children}</>;

    return (
        <div className={`overflow-hidden rounded-md border border-slate-200 dark:border-zinc-700 ${className}`}>
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                aria-controls={bodyId}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 min-h-[44px] dark:hover:bg-zinc-800/50"
            >
                <span className="text-sm font-bold text-slate-700 dark:text-zinc-300">{label}</span>
                <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 dark:text-zinc-500 ${
                        open ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                />
            </button>
            {open && (
                <div id={bodyId} className="space-y-4 border-t border-slate-100 px-4 pb-4 pt-4 dark:border-zinc-800">{children}</div>
            )}
        </div>
    );
};
