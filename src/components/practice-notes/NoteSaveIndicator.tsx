import React from 'react';
import { ExclamationTriangleIcon } from '../../constants';
import { Button } from '../ui';
import { NoteSaveStatus } from './useNoteAutosave';

/**
 * NoteSaveIndicator — the honest save-status pill for the Practice Notes
 * workspace (§6.1: the interface must never display "Saved" before the
 * data has actually been persisted successfully).
 */

interface NoteSaveIndicatorProps {
    status: NoteSaveStatus;
    error: string | null;
    onRetry: () => void;
    className?: string;
}

export const NoteSaveIndicator: React.FC<NoteSaveIndicatorProps> = ({ status, error, onRetry, className = '' }) => {
    if (status === 'saving') {
        return (
            <span className={`inline-flex items-center gap-1.5 text-2xs font-semibold text-slate-500 dark:text-zinc-400 ${className}`} role="status" aria-live="polite">
                <span className="w-3 h-3 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
                Saving…
            </span>
        );
    }
    if (status === 'dirty') {
        return (
            <span className={`inline-flex items-center gap-1.5 text-2xs font-semibold text-amber-600 dark:text-amber-400 ${className}`} role="status" aria-live="polite">
                <span className="w-2 h-2 bg-amber-400 rounded-full" />
                Unsaved changes
            </span>
        );
    }
    if (status === 'error') {
        return (
            <span className={`inline-flex items-center gap-1.5 text-2xs font-semibold text-red-600 dark:text-red-400 ${className}`} role="alert">
                <ExclamationTriangleIcon className="w-3 h-3" />
                <span className="max-w-[220px] truncate" title={error || 'Save failed'}>
                    {error ? `Save failed — ${error}` : 'Save failed'}
                </span>
                <Button
                    variant="bare"
                    onClick={onRetry}
                    className="!px-1.5 !py-0.5 !text-2xs rounded bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 font-bold hover:bg-red-200 dark:hover:bg-red-900/60"
                >
                    Retry
                </Button>
            </span>
        );
    }
    return (
        <span className={`inline-flex items-center gap-1.5 text-2xs font-semibold text-emerald-600 dark:text-emerald-400 ${className}`} role="status" aria-live="polite">
            <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            Saved
        </span>
    );
};

export default NoteSaveIndicator;
