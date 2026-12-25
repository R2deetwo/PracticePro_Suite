/**
 * TenantPortal Ledger tab — financial ledger (rent, service charge, electricity, internet).
 *
 * Extracted from TenantPortal.tsx (P5 monolith split, 2026-09-14).
 * Body is verbatim from the original file — zero behavioral change.
 */
import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { useAuth } from '../../../contexts/AuthContext';
import { CheckIcon, ExclamationTriangleIcon } from '../../../constants';
import { Receipt as ReceiptIcon } from 'lucide-react';
import { formatNaira, formatDate } from './shared';

import { Skeleton } from '../../ui/Skeleton';
import { Table, TableHeader, TableBody, TableHead, TableCell } from '../../ui/Table';
export const LedgerTab: React.FC<{ tenantInfo: any; effectiveFirmId?: string }> = ({ tenantInfo, effectiveFirmId }) => {
  const { currentUser, bearerToken } = useAuth();
  const firmId = effectiveFirmId || currentUser?.firmId || '';
  const userId = currentUser?.id || '';
  const resolvedTenantId = tenantInfo?.tenantId || userId;

  // ── Categorized sub-tabs (All / SC / Electricity / Internet / Waste / Rent) ──
  const [ledgerSubTab, setLedgerSubTab] = useState<string>('all');
  const [ledgerSearch, setLedgerSearch] = useState('');

  // Read ?tab= from URL for Quick Service routing (e.g. /portal/ledger?tab=service_charge)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    if (tabParam) {
      setLedgerSubTab(tabParam);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const ledgerEntries = useQuery(
    api.portals.getTenantLedger,
    firmId && resolvedTenantId ? { firmId, tenantId: resolvedTenantId, email: currentUser?.email, sessionToken: bearerToken ?? undefined, } : 'skip'
  );

  // Fetch service charges from Convex to compute current SC/MV.
  // SECURITY: tenant-scoped endpoint (portals.getTenantServiceCharges) —
  // the old firm-wide sentry.getServiceChargesByFirm leaked every other
  // tenant's charges into the tenant portal before client-side filtering.
  const serviceCharges = useQuery(
    api.portals.getTenantServiceCharges,
    firmId && resolvedTenantId ? { firmId, tenantId: resolvedTenantId, email: currentUser?.email, sessionToken: bearerToken ?? undefined, } : 'skip'
  );

  const isLoading = ledgerEntries === undefined || serviceCharges === undefined;

  // ROUND 6: the server endpoint (portals.getTenantServiceCharges) already
  // scopes rows via possibleTenantIds {userId, email, Convex user _id, raw
  // tenant ids}. The old client re-filter `sc.tenantId === resolvedTenantId`
  // was stricter than the server and HID legitimately-matched rows whenever
  // the backfilled tenantId (Convex user _id) differed from the portal's
  // resolvedTenantId (raw contact id) — exactly the rows the round-6
  // migration backfills. Server result is authoritative; use it directly.
  const tenantServiceCharges = useMemo(() => serviceCharges || [], [serviceCharges]);

  // Summary calculations
  // PHASE 5d: add-on rows (addonId present) are NOT the core Service Charge —
  // they are labelled and listed separately below, never merged into the
  // core total (and deposits/one-off fees were never in this table anyway).
  const currentMonthSC = useMemo(() => {
    return tenantServiceCharges
      .filter((sc: any) => !sc.isMinimumVend && !sc.addonId)
      .reduce((sum: number, sc: any) => sum + (sc.outstandingBalance ?? sc.amount), 0);
  }, [tenantServiceCharges]);

  const addonCharges = useMemo(
    () => tenantServiceCharges.filter((sc: any) => sc.addonId),
    [tenantServiceCharges]
  );
  const currentMonthAddons = useMemo(() => {
    return addonCharges.reduce((sum: number, sc: any) => sum + (sc.outstandingBalance ?? sc.amount), 0);
  }, [addonCharges]);

  const currentMonthMV = useMemo(() => {
    return tenantServiceCharges
      .filter((sc: any) => sc.isMinimumVend)
      .reduce((sum: number, sc: any) => sum + (sc.outstandingBalance ?? sc.amount), 0);
  }, [tenantServiceCharges]);

  const outstandingBalance = useMemo(() => {
    if (!ledgerEntries) return 0;
    return ledgerEntries
      .filter((e: any) => e.status === 'pending' || e.status === 'defaulted')
      .reduce((sum: number, e: any) => sum + e.amount, 0);
  }, [ledgerEntries]);

  const scPaid = tenantServiceCharges.filter((sc: any) => !sc.isMinimumVend && sc.serviceChargeStatus === 'PAID_FULLY').length > 0;
  const mvStatus = tenantServiceCharges.filter((sc: any) => sc.isMinimumVend).length > 0
    ? (tenantServiceCharges.filter((sc: any) => sc.isMinimumVend && sc.serviceChargeStatus === 'PAID_FULLY').length > 0 ? 'paid' : 'pending')
    : null;

  if (isLoading) {
    return (
      <div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-white dark:bg-zinc-800 rounded-lg p-4 border border-slate-200 dark:border-zinc-700">
              <Skeleton variant="text" className="h-3 w-24 mb-2" />
              <Skeleton variant="text" className="h-7 w-32 mb-1" />
              <Skeleton variant="text" className="h-4 w-16" />
            </div>
          ))}
        </div>
        <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-6">
          <Skeleton variant="text" className="h-4 w-full mb-3" />
          <Skeleton variant="text" className="h-4 w-3/4 mb-3" />
          <Skeleton variant="text" className="h-4 w-1/2" />
        </div>
      </div>
    );
  }

  const hasLedgerData = ledgerEntries && ledgerEntries.length > 0;
  const hasServiceCharges = tenantServiceCharges.length > 0;

  return (
    <div>
      <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1">Payment Ledger</h3>
      <p className="text-sm text-slate-500 dark:text-zinc-400 mb-4">
        View your rent, Service Charge (SC), and Minimum Vend (MV) obligations and payment status.
      </p>

      {/* Estate Compliance Notice */}
      <div className="bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-800/50 rounded-lg p-3 mb-4 flex items-start gap-2">
        <svg className="w-4 h-4 text-blue-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
        </svg>
        <p className="text-xs text-blue-700 dark:text-blue-300 leading-relaxed">
          <strong>Estate Compliance Notice:</strong> Payment status and timeliness records are synchronized with estate management logs. Frequent late payments may result in administrative late charges or temporary service suspension per estate regulations.
        </p>
      </div>

      {/* Categorized Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        {[
          { key: 'all', label: 'All Charges' },
          { key: 'service_charge', label: 'Service Charge' },
          { key: 'electricity', label: 'Electricity' },
          { key: 'utilities', label: 'Utilities' },
          { key: 'internet', label: 'Internet' },
          { key: 'waste', label: 'Waste Mgmt' },
          { key: 'rent', label: 'Rent' },
        ].map(tab => (
          <button
            key={tab.key}
            onClick={() => setLedgerSubTab(tab.key)}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
              ledgerSubTab === tab.key
                ? 'bg-emerald-600 text-white'
                : 'bg-white dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 border border-slate-200 dark:border-zinc-700 hover:border-emerald-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Search box */}
      {hasLedgerData && ledgerEntries.length > 5 && (
        <div className="mb-4">
          <input
            type="text"
            value={ledgerSearch}
            onChange={e => setLedgerSearch(e.target.value)}
            placeholder="Search by type, amount, or date…"
            className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg outline-none focus:border-emerald-400 dark:text-zinc-200"
          />
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white dark:bg-zinc-800 rounded-lg p-4 border border-slate-200 dark:border-zinc-700">
          <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500 mb-1">Current Month SC</p>
          <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {formatNaira(currentMonthSC)}
          </p>
          {hasServiceCharges && !currentMonthSC ? (
            <span className="inline-flex items-center gap-1 mt-1 text-2xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-2 py-0.5 rounded-full">
              <CheckIcon className="w-3 h-3" /> Paid
            </span>
          ) : currentMonthSC > 0 ? (
            <span className="inline-flex items-center gap-1 mt-1 text-2xs font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-2 py-0.5 rounded-full">
              <ExclamationTriangleIcon className="w-3 h-3" /> Due
            </span>
          ) : null}
        </div>
        <div className="bg-white dark:bg-zinc-800 rounded-lg p-4 border border-slate-200 dark:border-zinc-700">
          <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500 mb-1">Current Month MV</p>
          <p className="text-2xl font-bold text-amber-600 dark:text-amber-400">
            {currentMonthMV > 0 ? formatNaira(currentMonthMV) : '—'}
          </p>
          {mvStatus === 'paid' ? (
            <span className="inline-flex items-center gap-1 mt-1 text-2xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-2 py-0.5 rounded-full">
              <CheckIcon className="w-3 h-3" /> Paid
            </span>
          ) : mvStatus === 'pending' ? (
            <span className="inline-flex items-center gap-1 mt-1 text-2xs font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-2 py-0.5 rounded-full">
              <ExclamationTriangleIcon className="w-3 h-3" /> Pending
            </span>
          ) : null}
        </div>
        <div className="bg-white dark:bg-zinc-800 rounded-lg p-4 border border-slate-200 dark:border-zinc-700">
          <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500 mb-1">Outstanding Balance</p>
          <p className={`text-2xl font-bold ${outstandingBalance > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
            {outstandingBalance > 0 ? formatNaira(outstandingBalance) : formatNaira(0)}
          </p>
          {outstandingBalance > 0 && (
            <p className="text-2xs text-slate-400 mt-1">
              {ledgerEntries?.filter((e: any) => e.status === 'pending' || e.status === 'defaulted').length || 0} unpaid {ledgerEntries?.filter((e: any) => e.status === 'pending' || e.status === 'defaulted').length === 1 ? 'entry' : 'entries'}
            </p>
          )}
          {outstandingBalance === 0 && hasLedgerData && (
            <span className="inline-flex items-center gap-1 mt-1 text-2xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-2 py-0.5 rounded-full">
              <CheckIcon className="w-3 h-3" /> All Clear
            </span>
          )}
        </div>
      </div>

      {/* Service Charges Section — filtered by selected sub-tab */}
      {hasServiceCharges && (() => {
        // ATRIUM §3.4: utility demands (utilityKind stamp) are a SEPARATE
        // category from the standard bundle and from add-ons — the resident
        // always sees what the charge is (Electricity / Water / other) with
        // its consumption breakdown attached.
        const utilityRows = tenantServiceCharges.filter((sc: any) => !!sc.utilityKind);
        const filteredCharges = ledgerSubTab === 'all'
          ? tenantServiceCharges
          : ledgerSubTab === 'service_charge'
          ? tenantServiceCharges.filter((sc: any) => !sc.isMinimumVend && !sc.addonId && !sc.utilityKind)
          : ledgerSubTab === 'electricity'
          ? tenantServiceCharges.filter((sc: any) => sc.isMinimumVend)
          : ledgerSubTab === 'utilities'
          ? utilityRows
          : ledgerSubTab === 'rent'
          ? [] // Rent entries come from ledger_entries, not service_charges
          : []; // internet, waste — filtered from ledger entries below

        if (filteredCharges.length === 0 && ledgerSubTab !== 'all' && ledgerSubTab !== 'rent') return null;

        // PHASE 5d — the bundle breakdown: when the core demand was stamped
        // with the plan's components snapshot, show it (one core line + its
        // breakdown; add-ons stay separate rows; nothing is merged).
        const coreRowWithComponents = filteredCharges.find((sc: any) => !sc.isMinimumVend && !sc.addonId && Array.isArray(sc.componentsSnapshot) && sc.componentsSnapshot.length > 0);
        const addonsInFilter = filteredCharges.filter((sc: any) => sc.addonId);

        return (
        <div className="mb-6">
          <h4 className="text-sm font-bold text-slate-800 dark:text-zinc-200 mb-3">
            {ledgerSubTab === 'all' ? 'Service Charges' : ledgerSubTab === 'service_charge' ? 'Service Charges' : ledgerSubTab === 'electricity' ? 'Electricity / Minimum Vend' : 'Charges'}
          </h4>
          <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 overflow-hidden">
            <div className="overflow-x-auto">
              <Table density="compact">
                <TableHeader>
                  <tr>
                    <TableHead>Category</TableHead>
                    <TableHead align="right">Amount</TableHead>
                    <TableHead align="right">Outstanding</TableHead>
                    <TableHead align="center">Cycle</TableHead>
                    <TableHead align="center">Status</TableHead>
                  </tr>
                </TableHeader>
                <TableBody>
                  {filteredCharges.map((sc: any) => {
                    const isMV = sc.isMinimumVend;
                    const isAddon = !!sc.addonId; // PHASE 5d: separately-identifiable add-on demand
                    // ATRIUM §3.4: a separately-billed utility demand (tariff +
                    // reading provenance stamped server-side) — labelled with
                    // its kind and billing period, never merged into the
                    // standard bundle.
                    const isUtility = !!sc.utilityKind;
                    const utilityKindLabel = String(sc.utilityKind || '').charAt(0).toUpperCase() + String(sc.utilityKind || '').slice(1);
                    const statusLabel = sc.serviceChargeStatus === 'PAID_FULLY'
                      ? 'Paid' : sc.serviceChargeStatus === 'PARTIALLY_PAID'
                      ? 'Partial' : 'Unpaid';
                    return (
                      <tr key={sc._id}>
                        <TableCell className="font-medium text-slate-800 dark:text-zinc-200">
                          {isUtility
                            ? `${utilityKindLabel}${sc.billingPeriod ? ` — ${sc.billingPeriod}` : ''}`
                            : isAddon
                            ? (sc.addonName || 'Add-on')
                            : isMV ? (sc.category === 'Other' ? 'Minimum Vend' : sc.category) : sc.category}
                          {isUtility && <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-violet-50 dark:bg-violet-900/20 text-violet-600 dark:text-violet-400 text-3xs font-bold uppercase tracking-wide">Utility</span>}
                          {isAddon && <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-sky-50 dark:bg-sky-900/20 text-sky-600 dark:text-sky-400 text-3xs font-bold uppercase tracking-wide">Add-on</span>}
                          {isMV && <span className="ml-1 text-3xs text-emerald-500 font-bold">(MV)</span>}
                        </TableCell>
                        <TableCell align="right" className="text-slate-600 dark:text-zinc-300">{formatNaira(sc.amount)}</TableCell>
                        <TableCell align="right" className="text-slate-600 dark:text-zinc-300">
                          {formatNaira(sc.outstandingBalance ?? sc.amount)}
                        </TableCell>
                        <TableCell align="center" className="text-slate-500 dark:text-zinc-400 text-xs">{sc.cycle}</TableCell>
                        <TableCell align="center">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold ${
                            sc.serviceChargeStatus === 'PAID_FULLY'
                              ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400'
                              : sc.serviceChargeStatus === 'PARTIALLY_PAID'
                              ? 'bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400'
                              : 'bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400'
                          }`}>
                            {sc.serviceChargeStatus === 'PAID_FULLY'
                              ? <CheckIcon className="w-3 h-3" />
                              : <ExclamationTriangleIcon className="w-3 h-3" />}
                            {statusLabel}
                          </span>
                        </TableCell>
                      </tr>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {/* PHASE 5d — bundle breakdown + separately-stated add-on total.
                The core Service Charge stays ONE line; its itemised components
                (when the demand was stamped with the plan snapshot) render as
                an informational breakdown; add-ons are stated separately and
                never merged into the recurring total. Deposits and one-off
                fees are not part of this table at all. */}
            {coreRowWithComponents && (
              <div className="px-3 py-2 border-t border-slate-100 dark:border-zinc-700 text-3xs text-slate-500 dark:text-zinc-400" role="note">
                <span className="font-bold uppercase tracking-widest">Bundle breakdown: </span>
                {(coreRowWithComponents.componentsSnapshot ?? []).map((c: any, i: number) => (
                  <span key={i}>
                    {i > 0 ? ' · ' : ''}
                    {c.label}{typeof c.amount === 'number' ? ` ₦${formatNaira(c.amount)}` : ''}
                  </span>
                ))}
              </div>
            )}
            {addonsInFilter.length > 0 && (
              <div className="px-3 py-2 border-t border-slate-100 dark:border-zinc-700 text-3xs text-slate-500 dark:text-zinc-400" role="note">
                <span className="font-bold uppercase tracking-widest">Optional add-ons: </span>
                {addonsInFilter.length} selected — ₦{formatNaira(currentMonthAddons)} outstanding, billed separately from the core service charge.
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {/* Ledger Table — filtered by sub-tab (rent entries) */}
      {hasLedgerData ? (
        <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 overflow-hidden">
          <div className="overflow-x-auto">
            <Table density="compact">
              <TableHeader>
                <tr>
                  <TableHead>Period</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead align="right">Amount</TableHead>
                  <TableHead align="center">Status</TableHead>
                  <TableHead>Ref</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {ledgerEntries.map((entry: any) => (
                  <tr key={entry._id}>
                    <TableCell className="font-medium text-slate-800 dark:text-zinc-200">
                      {entry.period || formatDate(entry.timestamp)}
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-zinc-300 capitalize">
                      {entry.type?.replace('_', ' ')}
                    </TableCell>
                    <TableCell align="right" className="text-slate-600 dark:text-zinc-300">
                      {formatNaira(entry.amount)}
                    </TableCell>
                    <TableCell align="center">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold ${
                        entry.status === 'cleared'
                          ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400'
                          : entry.status === 'defaulted'
                          ? 'bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400'
                          : 'bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400'
                      }`}>
                        {entry.status === 'cleared'
                          ? <CheckIcon className="w-3 h-3" />
                          : <ExclamationTriangleIcon className="w-3 h-3" />}
                        {entry.status === 'cleared' ? 'Paid' : entry.status === 'defaulted' ? 'Defaulted' : 'Pending'}
                      </span>
                    </TableCell>
                    <TableCell className="text-slate-400 dark:text-zinc-500 text-xs font-mono">
                      {entry.txHash || '—'}
                    </TableCell>
                  </tr>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-8 text-center">
          <div className="w-12 h-12 mx-auto rounded-lg bg-slate-100 dark:bg-zinc-700 flex items-center justify-center mb-3">
            <ReceiptIcon className="w-6 h-6 text-slate-400 dark:text-zinc-500" />
          </div>
          <p className="text-sm font-semibold text-slate-700 dark:text-zinc-300 mb-1">No payment records found</p>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Your property manager will add ledger entries as payments become due.
          </p>
        </div>
      )}
    </div>
  );
};

// ─── Receipts Tab ────────────────────────────────────────────────────────────
