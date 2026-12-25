/**
 * ImportWizard — parse, dry-run, review, commit, recover.
 * ===========================================================================
 * The import surface is deliberately a review flow, not an "Import" button:
 *   1. parse the file on the client (no server write);
 *   2. validate headers, types, enums, duplicate keys and relationships;
 *   3. show the exact change plan (new / update / unchanged) and every issue;
 *   4. require a privacy confirmation before anything is written;
 *   5. commit bounded batches under one import operation (idempotent,
 *      journalled, recoverable) and offer rollback.
 *
 * Workspace identity is never taken from the workbook: the server derives it
 * from the verified session.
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
  parseImportFile,
  validateImport,
  buildImportPlan,
  importableEntities,
  SAMPLE_PROVENANCE,
  type ParsedImport,
  type WorkbookValidation,
  type ImportPlan,
} from '../../../portability';
import { startProgressTask } from '../../../utils/setupProgress';

type Step = 'pick' | 'review' | 'committing' | 'done' | 'failed';

const PRIVACY_NOTICE = 'Importing this workbook writes personal information into your workspace. You are responsible for having a lawful basis to process it and for keeping it secure. Confirming here does not create that lawful basis.';

const BATCH_SIZE = 25;

function makeImportId(): string {
    try {
        if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
    } catch { /* fall through */ }
    return `imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function pickFile(): Promise<File | null> {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
        input.onchange = () => resolve(input.files?.[0] ?? null);
        (input as any).oncancel = () => resolve(null);
        input.click();
    });
}

const ImportWizard: React.FC = () => {
    const { appState } = useDataState();
    const { addToast } = useUI();
    const { currentUser, bearerToken } = useAuth();
    const { isProperty, isLegal } = useProduct();

    const startImport = useMutation(api.portability.startImport);
    const commitImportBatch = useMutation(api.portability.commitImportBatch);
    const completeImport = useMutation(api.portability.completeImport);
    const failImport = useMutation(api.portability.failImport);
    const rollbackImport = useMutation(api.portability.rollbackImport);

    const [step, setStep] = useState<Step>('pick');
    const [fileName, setFileName] = useState('');
    const [csvEntity, setCsvEntity] = useState('contacts');
    const [parsed, setParsed] = useState<ParsedImport | null>(null);
    const [validation, setValidation] = useState<WorkbookValidation | null>(null);
    const [plan, setPlan] = useState<ImportPlan | null>(null);
    const [privacyAccepted, setPrivacyAccepted] = useState(false);
    const [importId, setImportId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [rollingBack, setRollingBack] = useState(false);
    const [summary, setSummary] = useState<{ created: number; updated: number; skipped: number } | null>(null);

    const product = (appState as any)?.firmDetails?.product as string | undefined;
    const entities = useMemo(
        () => importableEntities().filter((entity) => !entity.product || (entity.product === 'legal' ? isLegal : isProperty)),
        [isLegal, isProperty],
    );
    const csvOptions = entities.map((entity) => ({ value: entity.key, label: entity.label }));

    const reset = () => {
        setStep('pick');
        setFileName('');
        setParsed(null);
        setValidation(null);
        setPlan(null);
        setPrivacyAccepted(false);
        setError(null);
        setSummary(null);
        setImportId(null);
    };

    const handlePick = async () => {
        setError(null);
        try {
            const file = await pickFile();
            if (!file) return;
            const isCsv = file.name.toLowerCase().endsWith('.csv');
            const nextParsed = await parseImportFile(file, isCsv ? csvEntity : undefined);
            const nextValidation = validateImport(nextParsed, { product, existingState: appState as any });
            const nextPlan = nextValidation.ok ? buildImportPlan(nextValidation, appState as any) : null;
            setParsed(nextParsed);
            setFileName(file.name);
            setValidation(nextValidation);
            setPlan(nextPlan);
            setStep('review');
        } catch (e: any) {
            console.error('[portability] import parse failed', e);
            setError(e?.message || 'This file could not be read.');
            setStep('pick');
        }
    };

    const handleCommit = async () => {
        if (!plan || !privacyAccepted || !validation?.ok) return;
        const id = makeImportId();
        setImportId(id);
        setError(null);
        setSummary(null);
        setStep('committing');

        const actionable = plan.entities.flatMap((entity) => entity.rows.filter((row) => row.action !== 'skip'));
        const total = actionable.length;
        const progress = startProgressTask(`import-${id}`, 'Importing records');

        try {
            await startImport({
                importId: id,
                source: parsed?.format ?? 'xlsx',
                plannedRows: total,
                entityCounts: Object.fromEntries(plan.entities.map((entity) => [entity.entity.key, entity.rows.length])),
                sampleProvenance: plan.sample ? SAMPLE_PROVENANCE : undefined,
                sessionToken: (bearerToken ?? undefined),
            });

            let applied = 0;
            let created = 0;
            let updated = 0;
            let skipped = 0;
            for (const entityPlan of plan.entities) {
                const rows = entityPlan.rows.filter((row) => row.action !== 'skip');
                for (let index = 0; index < rows.length; index += BATCH_SIZE) {
                    const batch = rows.slice(index, index + BATCH_SIZE);
                    const result = await commitImportBatch({
                        importId: id,
                        entity: entityPlan.entity.key,
                        rows: batch.map((row) => ({
                            rowKey: row.rowKey,
                            action: row.action,
                            recordId: row.recordId ?? undefined,
                            data: row.data,
                            expectedUpdatedAt: row.expectedUpdatedAt ?? undefined,
                        })),
                        batch: Math.floor(index / BATCH_SIZE),
                        sessionToken: (bearerToken ?? undefined),
                    });
                    created += result.created;
                    updated += result.updated;
                    skipped += result.skipped;
                    applied += batch.length;
                    progress.update(applied, total, `Importing ${entityPlan.entity.label}`);
                }
            }

            await completeImport({ importId: id, sessionToken: (bearerToken ?? undefined) });
            progress.complete('Import complete');
            setSummary({ created, updated, skipped });
            setStep('done');
            addToast(`Imported ${created + updated} record${created + updated === 1 ? '' : 's'} (${skipped} unchanged).`, { type: 'success' });
        } catch (e: any) {
            console.error('[portability] import commit failed', e);
            progress.fail(e?.message || 'Import failed');
            setError(e?.message || 'Import failed.');
            try {
                await failImport({ importId: id, error: String(e?.message || 'Import failed'), sessionToken: (bearerToken ?? undefined) });
            } catch { /* status update is best-effort */ }
            setStep('failed');
        }
    };

    const handleRollback = async () => {
        if (!importId) return;
        setRollingBack(true);
        try {
            const result = await rollbackImport({ importId, sessionToken: (bearerToken ?? undefined) });
            addToast(
                `Rolled back ${result.rolledBack} record${result.rolledBack === 1 ? '' : 's'}; ${result.protected} kept because they changed after the import.`,
                { type: 'info' },
            );
            reset();
        } catch (e: any) {
            console.error('[portability] rollback failed', e);
            addToast(e?.message || 'Rollback failed.', { type: 'error' });
        } finally {
            setRollingBack(false);
        }
    };

    const errors = (validation?.issues ?? []).filter((issue) => issue.level === 'error');
    const warnings = (validation?.issues ?? []).filter((issue) => issue.level === 'warning');
    const shownIssues = [...errors, ...warnings].slice(0, 25);
    const planTotals = plan
        ? plan.entities.reduce(
              (acc, entity) => ({ created: acc.created + entity.created, updated: acc.updated + entity.updated, skipped: acc.skipped + entity.skipped }),
              { created: 0, updated: 0, skipped: 0 },
          )
        : null;

    return (
        <section className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg shadow-md p-6 space-y-5">
            <div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Import from Excel or CSV</h3>
                <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
                    The file is parsed and validated on this device first. Nothing is written until you review the change plan and confirm.
                </p>
            </div>

            {step === 'pick' && (
                <div className="space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <Select
                            label="CSV sheet type"
                            hint="Only needed for a single-sheet .csv file. An .xlsx workbook is matched by its sheet names."
                            options={csvOptions}
                            value={csvEntity}
                            onChange={(event) => setCsvEntity(event.target.value)}
                            styleVariant="settings"
                        />
                        <div className="flex items-end">
                            <Button variant="primary" onClick={handlePick}>
                                Choose .xlsx or .csv file
                            </Button>
                        </div>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                        Accepted: .xlsx workbooks and RFC-4180 .csv files. Legacy .xls, macro-enabled .xlsm and binary .xlsb files are rejected.
                    </p>
                    {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
                </div>
            )}

            {step === 'review' && validation && (
                <div className="space-y-4">
                    <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white break-all">{fileName}</p>
                        {planTotals ? (
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                                Dry run: {planTotals.created} new · {planTotals.updated} updates · {planTotals.skipped} unchanged. Review the issues below before importing.
                            </p>
                        ) : (
                            <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">
                                The workbook has {errors.length} validation error{errors.length === 1 ? '' : 's'} and cannot be imported until they are fixed.
                            </p>
                        )}
                    </div>

                    {shownIssues.length > 0 && (
                        <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-100 dark:divide-zinc-800">
                            {shownIssues.map((issue, index) => (
                                <p key={`${issue.code}-${issue.entity}-${issue.row}-${index}`} className="px-3 py-1.5 text-xs">
                                    <span className={issue.level === 'error' ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-amber-700 dark:text-amber-400 font-semibold'}>
                                        {issue.level === 'error' ? 'Error' : 'Warning'}
                                        {issue.entity ? ` · ${issue.entity}` : ''}
                                        {issue.row ? ` · row ${issue.row}` : ''}
                                        {issue.column ? ` · ${issue.column}` : ''}:
                                    </span>{' '}
                                    <span className="text-slate-600 dark:text-zinc-400">{issue.message}</span>
                                </p>
                            ))}
                        </div>
                    )}

                    <div className="p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/50 rounded-lg">
                        <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">{PRIVACY_NOTICE}</p>
                        <div className="flex items-start gap-3 mt-2">
                            <ToggleSwitch
                                checked={privacyAccepted}
                                onChange={setPrivacyAccepted}
                                label="I confirm the privacy notice for this import"
                            />
                            <p className="text-xs font-semibold text-amber-900 dark:text-amber-100 pt-2">I confirm the privacy notice for this import</p>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="primary"
                            disabled={!plan || !privacyAccepted || !validation.ok}
                            onClick={handleCommit}
                        >
                            Import {planTotals ? planTotals.created + planTotals.updated : 0} records
                        </Button>
                        <Button variant="secondary" onClick={reset}>Choose another file</Button>
                    </div>
                </div>
            )}

            {step === 'committing' && (
                <p className="text-sm text-slate-600 dark:text-zinc-400">
                    Importing in bounded batches. You can keep working; the bottom pill reports progress and the import can be rolled back afterwards.
                </p>
            )}

            {step === 'done' && summary && (
                <div className="space-y-3">
                    <p className="text-sm text-emerald-700 dark:text-emerald-400 font-semibold">
                        Import complete: {summary.created} created · {summary.updated} updated · {summary.skipped} unchanged.
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                        The operation is journalled. If something looks wrong, roll it back — records changed after the import are protected.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" loading={rollingBack} onClick={handleRollback}>Rollback this import</Button>
                        <Button variant="primary" onClick={reset}>Done</Button>
                    </div>
                </div>
            )}

            {step === 'failed' && (
                <div className="space-y-3">
                    <p className="text-sm text-rose-600 dark:text-rose-400">{error || 'The import failed.'}</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                        No half-applied batch is left behind. You can roll back any records that were committed, or start over.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" loading={rollingBack} onClick={handleRollback}>Rollback this import</Button>
                        <Button variant="primary" onClick={reset}>Start over</Button>
                    </div>
                </div>
            )}
        </section>
    );
};

export default ImportWizard;
