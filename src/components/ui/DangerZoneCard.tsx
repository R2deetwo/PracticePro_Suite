import React from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * DangerZoneCard — destructive-actions card (settings redesign brief §4.4).
 * Red hairline border + alert icon + the confirmation flow stays with the
 * caller (ConfirmDialog). Used by Data & Export (purge / cleanup / repair),
 * Account Recovery and any panel whose actions can break the workspace.
 */
export const DangerZoneCard: React.FC<{
    title?: string;
    description?: string;
    children: React.ReactNode;
    className?: string;
}> = ({ title = 'Danger Zone', description, children, className = '' }) => (
    <div
        className={`rounded-md border border-red-200 bg-red-50/40 p-4 sm:p-5 dark:border-red-900/50 dark:bg-red-950/20 ${className}`}
    >
        <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-red-800 dark:text-red-300">{title}</h3>
                {description && (
                    <p className="mt-0.5 text-xs leading-snug text-red-700/80 dark:text-red-400/80">{description}</p>
                )}
                <div className="mt-3">{children}</div>
            </div>
        </div>
    </div>
);
