/**
 * PortabilityExportCard — XLSX export, templates, sample data and local backup.
 * ===========================================================================
 * Extends Settings → Data & Export with the workbook surfaces:
 *   • full live export (.xlsx, one sheet per entity + _meta manifest);
 *   • blank import templates per entity;
 *   • clearly fictitious sample workbook + safe purge;
 *   • local backup built ONLY from local data (never a Convex snapshot export).
 *
 * Every export is workspace-scoped by construction: it reads the signed-in
 * workspace's application state. A privacy confirmation (NDPA 2023 / GAID
 * 2025) precedes any personal-information export and is not presented as a
 * lawful basis for processing.
 */
import React, { useMemo, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { useDataState } from '../../../contexts/DataContext';
import { useUI } from '../../../contexts/UIContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useProduct } from '../../../contexts/ProductContext';
import { Button, Select, ToggleSwitch } from '../../ui';
import {
  buildLiveSheets,
  buildTemplateSheets,
  buildBackupSheets,
  buildSampleWorkbook,
  saveWorkbook,
  datedFilename,
  importableEntities,
} from '../../../portability';

const PRIVACY_NOTICE = 'This workbook contains personal information about your clients, staff and contacts. You are responsible for having a lawful basis to export it, for storing it securely and for any onward disclosure. Confirming here does not create that lawful basis.';

const PortabilityExportCard: React.FC = () => {
    const { appState, overflowTables, dataFreshness } = useDataState();
    const { addToast } = useUI();
    const { currentUser, bearerToken } = useAuth();
    const { isProperty, isLegal } = useProduct();
    const recordExportAudit = useMutation(api.portability.recordExportAudit);
    const purgeSampleData = useMutation(api.portability.purgeSampleData);

    const [busy, setBusy] = useState<string | null>(null);
    const [privacyAccepted, setPrivacyAccepted] = useState(false);
    const [templateEntity, setTemplateEntity] = useState('contacts');
    const [purgeConfirm, setPurgeConfirm] = useState(false);

    const product = (appState as any)?.firmDetails?.product as string | undefined;
    const entities = useMemo(
        () => importableEntities().filter((entity) => !entity.product || (entity.product === 'legal' ? isLegal : isProperty)),
        [isLegal, isProperty],
    );
    const templateOptions = entities.map((entity) => ({ value: entity.key, label: entity.label }));
    const rowsInState = useMemo(
        () => entities.reduce((total, entity) => total + (((appState as any)[entity.key] as any[] | undefined)?.length ?? 0), 0),
        [appState, entities],
    );

    const run = async (key: string, task: () => Promise<void>) => {
        setBusy(key);
        try {
            await task();
        } catch (e: any) {
            console.error(`[portability] ${key} failed`, e);
            addToast(e?.message || 'The operation failed. Please try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const handleLiveExport = () => run('export', async () => {
        if (!privacyAccepted) {
            addToast('Confirm the privacy notice before exporting personal information.', { type: 'warning' });
            return;
        }
        const sheets = buildLiveSheets(
            appState as any,
            {
                product,
                firmName: (appState as any)?.firmDetails?.name,
                firmId: currentUser?.firmId ?? undefined,
                exportedBy: currentUser?.email,
                mode: 'live',
            },
            overflowTables,
        );
        const outcome = await saveWorkbook(sheets, datedFilename('practicepro-export'));
        const exportedRows = sheets.slice(1).reduce((total, sheet) => total + sheet.rows.length, 0);
        void recordExportAudit({
            format: 'xlsx',
            mode: 'live',
            entities: sheets.slice(1).map((sheet) => sheet.name),
            rows: exportedRows,
            containsPii: true,
            sessionToken: (bearerToken ?? undefined),
        }).catch(() => { /* the audit is best-effort; the export already succeeded */ });
        addToast(
            outcome === 'native-fallback'
                ? 'Workbook downloaded. This build has no native share sheet, so the browser download was used.'
                : 'Workbook downloaded — one sheet per category plus a _meta manifest.',
            { type: 'success' },
        );
    });

    const handleTemplate = () => run('template', async () => {
        const entity = entities.find((e) => e.key === templateEntity);
        if (!entity) throw new Error('Choose a template first.');
        const sheets = buildTemplateSheets(product, [entity.key]);
        await saveWorkbook(sheets, `practicepro-template-${entity.key}.xlsx`);
        addToast(`Blank ${entity.label} template downloaded.`, { type: 'success' });
    });

    const handleSample = () => run('sample', async () => {
        const sheets = buildSampleWorkbook(product);
        await saveWorkbook(sheets, datedFilename('practicepro-sample'));
        addToast('Fictitious sample workbook downloaded. Import it to create marked sample records.', { type: 'success' });
    });

    const handleBackup = () => run('backup', async () => {
        const lastSync = dataFreshness?.lastCloudSyncAt ?? null;
        const sheets = buildBackupSheets(
            appState as any,
            {
                product,
                firmName: (appState as any)?.firmDetails?.name,
                firmId: currentUser?.firmId ?? undefined,
                exportedBy: currentUser?.email,
                mode: 'backup',
                lastCloudSyncAt: lastSync ? new Date(lastSync).toISOString() : null,
                stale: dataFreshness?.isStale ?? true,
                notice: 'Built from this device\'s local application data. It is not a cloud snapshot export.',
            },
            overflowTables,
        );
        await saveWorkbook(sheets, datedFilename('practicepro-backup'));
        addToast('Local backup downloaded. The _meta sheet records the last cloud sync and any stale data.', { type: 'success' });
    });

    const handlePurge = () => run('purge', async () => {
        const result = await purgeSampleData({ sessionToken: (bearerToken ?? undefined) });
        addToast(`Removed ${result.total} sample record${result.total === 1 ? '' : 's'}.`, { type: 'success' });
        setPurgeConfirm(false);
    });

    return (
        <section className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg shadow-md p-6 space-y-5">
            <div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Excel Portability</h3>
                <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
                    Export the workspace as one multi-sheet .xlsx workbook, download blank import templates, or generate a clearly fictitious sample dataset.
                </p>
            </div>

            {overflowTables.length > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                    This export can omit rows beyond the application row cap: {overflowTables.join(', ')}. The _meta sheet records the coverage.
                </p>
            )}

            <div className="p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/50 rounded-lg">
                <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">{PRIVACY_NOTICE}</p>
                <div className="flex items-start gap-3 mt-2">
                    <ToggleSwitch
                        checked={privacyAccepted}
                        onChange={setPrivacyAccepted}
                        label="I understand my responsibilities for exported personal information"
                    />
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-100 pt-2">
                        I understand my responsibilities for exported personal information
                    </p>
                </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <Button
                    variant="primary"
                    loading={busy === 'export'}
                    disabled={busy !== null || !privacyAccepted}
                    onClick={handleLiveExport}
                >
                    Download full workspace (.xlsx)
                </Button>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                    {entities.length} categories · {rowsInState} rows currently loaded. Includes a Record ID column and a _meta manifest.
                </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-zinc-800">
                <div className="space-y-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Blank templates</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">Download a header-only workbook, fill it, then import it back.</p>
                    <Select
                        label="Template"
                        options={templateOptions}
                        value={templateEntity}
                        onChange={(event) => setTemplateEntity(event.target.value)}
                        styleVariant="settings"
                    />
                    <Button variant="secondary" size="sm" loading={busy === 'template'} disabled={busy !== null} onClick={handleTemplate}>
                        Download blank template
                    </Button>
                </div>

                <div className="space-y-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Sample dataset</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                        Fictitious records with a reserved demo domain. Imported samples are marked and can be purged safely.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" loading={busy === 'sample'} disabled={busy !== null} onClick={handleSample}>
                            Download sample workbook
                        </Button>
                        {purgeConfirm ? (
                            <>
                                <Button variant="danger-soft" size="sm" loading={busy === 'purge'} disabled={busy !== null} onClick={handlePurge}>
                                    Delete marked sample records
                                </Button>
                                <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setPurgeConfirm(false)}>
                                    Cancel
                                </Button>
                            </>
                        ) : (
                            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setPurgeConfirm(true)}>
                                Purge sample records…
                            </Button>
                        )}
                    </div>
                </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Local backup (.xlsx)</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Built from the data already on this device — it never calls a Convex snapshot export. The manifest states the last cloud sync
                    {dataFreshness?.isStale ? ' and flags that the copy may be stale.' : '.'}
                </p>
                <Button variant="outline" loading={busy === 'backup'} disabled={busy !== null} onClick={handleBackup}>
                    Download local backup
                </Button>
            </div>
        </section>
    );
};

export default PortabilityExportCard;
