/**
 * SyncPreferencesCard — Smart Sync vs Manual / Low-Data, plus the explicit
 * cloud update check.
 * ===========================================================================
 * The preference gates AUTOMATIC synchronisation only. Authentication,
 * server-side validation and essential business safeguards always remain
 * online. In Manual mode the heavy full-data subscription is skipped after
 * the first cloud hydration and replaced by an explicit "Check Cloud for
 * Updates"; queued writes upload only through Sync Now.
 */
import React, { useState } from 'react';
import { useDataState } from '../../../contexts/DataContext';
import { useUI } from '../../../contexts/UIContext';
import { Button } from '../../ui';

const SyncPreferencesCard: React.FC = () => {
    const { syncPreference, setSyncPreference, dataFreshness, checkCloudForUpdates } = useDataState();
    const { addToast } = useUI();
    const [checking, setChecking] = useState(false);

    const preference = syncPreference ?? 'smart';
    const lastSync = dataFreshness?.lastCloudSyncAt ?? null;

    const handleCheck = async () => {
        if (!checkCloudForUpdates) return;
        setChecking(true);
        try {
            await checkCloudForUpdates();
            addToast('Checked the cloud for updates.', { type: 'success' });
        } catch (e: any) {
            console.error('[portability] cloud check failed', e);
            addToast(e?.message || 'Could not check the cloud right now.', { type: 'error' });
        } finally {
            setChecking(false);
        }
    };

    const choose = (next: 'smart' | 'manual') => {
        setSyncPreference?.(next);
        addToast(
            next === 'manual'
                ? 'Manual / Low-Data: changes upload only when you choose Sync Now.'
                : 'Smart Sync: queued changes upload automatically when you reconnect.',
            { type: 'info' },
        );
    };

    return (
        <section className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg shadow-md p-6 space-y-4">
            <div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Synchronisation &amp; Data Use</h3>
                <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
                    Control when this device uploads queued changes and refreshes large datasets. Authentication and server-side validation never turn off.
                </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className={`border rounded-lg p-3 ${preference === 'smart' ? 'border-primary-300 dark:border-primary-700 bg-primary-50/40 dark:bg-primary-900/10' : 'border-slate-200 dark:border-zinc-800'}`}>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Smart Sync (Batched)</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                        Queue writes, group compatible operations, retry with backoff and flush automatically on reconnect.
                    </p>
                    <Button
                        variant={preference === 'smart' ? 'primary' : 'secondary'}
                        size="sm"
                        className="mt-2"
                        onClick={() => choose('smart')}
                    >
                        {preference === 'smart' ? 'Selected' : 'Use Smart Sync'}
                    </Button>
                </div>

                <div className={`border rounded-lg p-3 ${preference === 'manual' ? 'border-primary-300 dark:border-primary-700 bg-primary-50/40 dark:bg-primary-900/10' : 'border-slate-200 dark:border-zinc-800'}`}>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Manual / Low-Data</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                        Keep changes local until you choose Sync Now; large datasets refresh only on request.
                    </p>
                    <Button
                        variant={preference === 'manual' ? 'primary' : 'secondary'}
                        size="sm"
                        className="mt-2"
                        onClick={() => choose('manual')}
                    >
                        {preference === 'manual' ? 'Selected' : 'Use Manual / Low-Data'}
                    </Button>
                </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Cloud data</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                    {dataFreshness?.source === 'local'
                        ? 'Showing the local copy from this device.'
                        : 'Showing cloud-confirmed data.'}
                    {lastSync
                        ? ` Last cloud sync: ${new Date(lastSync).toLocaleString()}.`
                        : ' No cloud sync recorded yet.'}
                    {dataFreshness?.isStale ? ' The copy may be stale.' : ''}
                </p>
                <Button variant="outline" size="sm" loading={checking} onClick={handleCheck}>
                    Check Cloud for Updates
                </Button>
            </div>
        </section>
    );
};

export default SyncPreferencesCard;
