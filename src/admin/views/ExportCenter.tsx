/**
 * ExportCenter — CSV export of firm list, MRR breakdown, churn list.
 */

import React, { useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useFounderAuth, useFounderToast } from '../FounderContexts';

const CARD = 'bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 shadow-sm overflow-hidden';

export function downloadCSV(filename: string, rows: any[]) {
    if (!rows.length) return;
    // ADM-05 (audit fix): the header row is the UNION of every row's keys
    // (first-seen order) — the old first-row-only header produced ragged CSV
    // whenever rows had different shapes. Falsy-but-meaningful values (0,
    // false, empty string) are preserved; only null/undefined become ''.
    const headerSet = new Set<string>();
    rows.forEach(r => Object.keys(r ?? {}).forEach(k => headerSet.add(k)));
    const headers = Array.from(headerSet);
    const csv = [
        headers.join(','),
        ...rows.map(r => headers.map(h => csvCell(r?.[h])).join(','))
    ].join('\n');
    const blob = new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

/**
 * ADM-05: one CSV cell, escaped honestly:
 *  - null/undefined → '' (a MISSING value is not the same as the NUMBER 0
 *    or the BOOLEAN false — the old `r[h] || ''` erased them);
 *  - always quoted, `"` doubled;
 *  - OWASP CSV-injection guard: a leading = + - @ tab or CR (spreadsheet
 *    formula prefixes) is neutered with a leading apostrophe so a crafted
 *    firm/user name cannot become a formula in Excel/Sheets.
 */
export function csvCell(value: unknown): string {
    if (value === null || value === undefined) return '""';
    let s = String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
}

type ExportType = 'firms' | 'mrr' | 'churn';

const EXPORT_OPTIONS: { type: ExportType; label: string; description: string }[] = [
    { type: 'firms', label: 'Firm List', description: 'All firms with plan, users, matters, billing' },
    { type: 'mrr', label: 'MRR Breakdown', description: 'Monthly recurring revenue by firm' },
    { type: 'churn', label: 'Churn List', description: 'Firms ranked by inactivity (days since active)' },
];

export const ExportCenter: React.FC = () => {
    const { currentUser, bearerToken } = useFounderAuth();
    const { addToast } = useFounderToast();
    const tokenIdentifier = currentUser?.email || '';
    const [exportType, setExportType] = useState<ExportType | null>(null);
    const [exporting, setExporting] = useState<ExportType | null>(null);

    // ADM-05 (audit fix): the export is a server-side MUTATION now — the
    // append-only founder audit row is written by the same round-trip that
    // returns the rows, so every personal-data export leaves a witness.
    const runExport = useMutation(api.founderMetrics.exportFounderData);

    const handleExport = async (type: ExportType) => {
        if (exporting) return;
        setExporting(type);
        try {
            const rows = await runExport({
                tokenIdentifier,
                sessionToken: bearerToken ?? undefined,
                exportType: type,
            }) as any[];
            if (!rows?.length) {
                addToast('Nothing to export yet — no rows matched this report.', { type: 'info' });
                return;
            }
            downloadCSV(`practicepro-${type}-${new Date().toISOString().split('T')[0]}.csv`, rows);
            addToast(`Exported ${rows.length} rows.`, { type: 'success' });
        } catch (e: any) {
            addToast(`Export failed: ${e?.message || 'please try again'}`, { type: 'error' });
        } finally {
            setExporting(null);
            setExportType(null);
        }
    };

    return (
        <div className="h-full overflow-y-auto custom-scrollbar bg-slate-50 dark:bg-zinc-900 pb-20">
            <div className="sticky top-0 z-30 glass flex-shrink-0 py-4 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 mb-6" style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
                <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Export</h2>
                <p className="text-2xs sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">Download CSV reports</p>
            </div>

            <div className="px-4 sm:px-6 lg:px-8 space-y-3">
                {EXPORT_OPTIONS.map(opt => (
                    <button
                        key={opt.type}
                        onClick={() => handleExport(opt.type)}
                        disabled={exporting !== null}
                        className={`${CARD} w-full text-left hover:border-primary-400 transition-colors disabled:opacity-50`}
                    >
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-lg bg-primary-100 dark:bg-primary-900/20 flex items-center justify-center flex-shrink-0">
                                <svg className="w-5 h-5 text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                                </svg>
                            </div>
                            <div className="min-w-0">
                                <p className="text-sm font-bold text-slate-900 dark:text-white">{opt.label}</p>
                                <p className="text-xs text-slate-500 truncate">{opt.description}</p>
                            </div>
                            {exporting === opt.type && (
                                <div className="ml-auto flex-shrink-0">
                                    <div className="w-5 h-5 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" />
                                </div>
                            )}
                        </div>
                    </button>
                ))}
            </div>
        </div>
    );
};
