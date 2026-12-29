/**
 * ThreadNoticeBar — PHASE 1: the ALOA thread notice chip.
 *
 * One muted, single-line, dismissible bar for a deferred thread switch: a
 * matter deep-link offered a thread switch that had to wait (a turn was
 * streaming, or the composer held unsent text) — the user chooses, nothing is
 * yanked away.
 *
 * PHASE 4.2: the "bound to a matter you cannot see" notice moved into the
 * composer context bar, where the matter pill itself lives — one place for
 * everything about which matter a thread is on.
 *
 * Empty state renders NOTHING (no reserved space, no flash).
 */
import React from 'react';
import { Button } from '../ui';
import { XMarkIcon } from '../../constants';

export interface ThreadNoticeBarProps {
    /** A deferred switch the user may accept. */
    pendingSwitchId: string | null;
    onSwitch: () => void;
    onDismiss: () => void;
}

export const ThreadNoticeBar: React.FC<ThreadNoticeBarProps> = ({
    pendingSwitchId,
    onSwitch,
    onDismiss,
}) => {
    if (!pendingSwitchId) return null;
    return (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-surface-2 border-b border-hairline text-muted">
            <span className="text-2xs truncate flex-1">
                This matter has an existing thread — switch to it?
            </span>
            <Button size="sm" variant="ghost" minTouchTarget onClick={onSwitch}>
                Switch
            </Button>
            <Button size="sm" variant="ghost" iconOnly icon={XMarkIcon} aria-label="Dismiss" onClick={onDismiss} />
        </div>
    );
};
