/**
 * ThreadNoticeBar — PHASE 1: the ALOA thread notice chip.
 *
 * One muted, single-line, dismissible bar. Two cases:
 *   • the open thread is bound to a matter this caller cannot see — it says so
 *     instead of quietly grounding the answer in a record the caller may not
 *     be allowed to read;
 *   • a matter deep-link offered a thread switch that had to be deferred (a
 *     turn was streaming, or the composer held unsent text) — the user chooses,
 *     nothing is yanked away.
 *
 * Empty state renders NOTHING (no reserved space, no flash).
 */
import React from 'react';
import { Button } from '../ui';
import { XMarkIcon } from '../../constants';

export interface ThreadNoticeBarProps {
    /** Stored title of a bound thread whose matter is not in the visible set. */
    unavailableMatterTitle: string | null;
    /** A deferred switch the user may accept. */
    pendingSwitchId: string | null;
    onSwitch: () => void;
    onDismiss: () => void;
}

export const ThreadNoticeBar: React.FC<ThreadNoticeBarProps> = ({
    unavailableMatterTitle,
    pendingSwitchId,
    onSwitch,
    onDismiss,
}) => {
    if (!unavailableMatterTitle && !pendingSwitchId) return null;
    return (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-surface-2 border-b border-hairline text-muted">
            <span className="text-2xs truncate flex-1">
                {pendingSwitchId
                    ? 'This matter has an existing thread — switch to it?'
                    : `Matter unavailable to you${unavailableMatterTitle ? ` (${unavailableMatterTitle})` : ''}`}
            </span>
            {pendingSwitchId ? (
                <Button size="sm" variant="ghost" minTouchTarget onClick={onSwitch}>
                    Switch
                </Button>
            ) : null}
            <Button size="sm" variant="ghost" iconOnly icon={XMarkIcon} aria-label="Dismiss" onClick={onDismiss} />
        </div>
    );
};
