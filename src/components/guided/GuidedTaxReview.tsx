import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { Badge, Button, Card, Input, Select, ToggleSwitch, MoneyInput } from '../ui';
import { GuidedWalkthrough, type GuidedStep } from './GuidedWalkthrough';
import {
  calculateLegalInvoiceTax,
  LEGAL_TAX_SOURCES,
  type LegalInvoiceLineInput,
} from '../../legal/taxEngine';
import {
  calculateServiceChargeVat,
  computeTenancyStampDuty,
  PROPERTY_TAX_SOURCES,
} from '../../legal/propertyTax';
import {
  TAX_TEMPLATE_DISCLAIMER,
  templatesForProduct,
  type TaxObligationProduct,
  type TaxObligationTemplate,
} from '../../utils/taxObligationTemplates';
import { Calculator, FilePlus2, Scale } from 'lucide-react';

/**
 * GuidedTaxReview — the "walk me through it" face of Tax & Compliance
 * (owner direction 2026-12-17: "deep integration in terms of using the
 * app as far as taxes are concerned" + the dual-mode walkthrough brief).
 *
 * Four live-state steps:
 *   1 Confirm what applies  → activate a starter CHECKLIST (never rates).
 *   2 Try the tax engine    → a what-if calculator running the REAL
 *                             deterministic engines (taxEngine /
 *                             propertyTax) client-side: every figure is
 *                             the exact engine output with its statutory
 *                             source, nothing is invented, nothing files.
 *   3 Record client WHT     → the first UI for the wht_credit_notes
 *                             ledger: what the client deducted at source
 *                             (5%/10% per the engine) becomes a credit
 *                             the firm reconciles.
 *   4 Reconcile the credits → recorded vs reconciled vs disputed, from
 *                             the ledger summary.
 *
 * Honesty rules honoured here: the calculator is labelled a what-if and
 * never writes; the WHT form records real ledger rows (audited,
 * one-way); the obligations engine keeps its template_unverified
 * confirmation gate — activation creates a checklist, not a filing.
 */

type ProductScope = 'legal' | 'property' | 'combined';
type TaxRecord = Record<string, any>;

/** Naira text → kobo integer (BigInt, exact 2dp). undefined when malformed. */
function parseNairaToKobo(value: string): number | undefined {
  const clean = value.replace(/,/g, '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return undefined;
  const [whole, fraction = ''] = clean.split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : undefined;
}

const naira = (kobo: number | null | undefined): string =>
  typeof kobo === 'number' && Number.isSafeInteger(kobo)
    ? `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '—';

export interface GuidedTaxReviewProps {
  firmId: string;
  productScope: ProductScope;
  onExit: () => void;
}

interface WhatIfLine {
  id: string;
  description: string;
  amountText: string;
  isDisbursement: boolean;
  receiptAttached: boolean;
}

let whatIfSeq = 0;
const newLine = (): WhatIfLine => ({
  id: `wl-${++whatIfSeq}`,
  description: '',
  amountText: '',
  isDisbursement: false,
  receiptAttached: false,
});

export const GuidedTaxReview: React.FC<GuidedTaxReviewProps> = ({ firmId, productScope, onExit }) => {
  const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
  const sessionArgs = firmId
    ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined }
    : 'skip';
  const isAdmin = String(currentUser?.role ?? '') === 'Admin';

  // ── Live reads (the same server truth the express console shows). ──────
  const workspace: any = useQuery(api.taxCompliance.getTaxWorkspace, sessionArgs);
  const creditNotes: any[] = useQuery(api.whtLedger.listCreditNotes, sessionArgs) ?? [];
  const whtSummary: any = useQuery(api.whtLedger.reconciliationSummary, sessionArgs);

  // ── Mutations. ─────────────────────────────────────────────────────────
  const activateObligation = useMutation(api.taxCompliance.activateTaxObligationTemplate);
  const recordWhtCredit = useMutation(api.whtLedger.recordCreditNote);

  // Step 1 local state: template activation.
  const [activatingKey, setActivatingKey] = useState<string | null>(null);
  const [activateError, setActivateError] = useState<string | null>(null);

  // Step 2 local state: the what-if fee.
  const [whatIfLines, setWhatIfLines] = useState<WhatIfLine[]>([newLine()]);
  const [clientHasTin, setClientHasTin] = useState(true);
  const [scLine, setScLine] = useState({ description: 'Facility management', amountText: '', isVATable: true, receiptAttached: false });
  const [leaseTermYears, setLeaseTermYears] = useState('5');
  const [leaseRentText, setLeaseRentText] = useState('');

  // Step 3 local state: record a WHT credit note.
  const [whtForm, setWhtForm] = useState({
    invoiceId: '',
    clientId: '',
    clientName: '',
    amountText: '',
    creditNoteNumber: '',
    taxAuthority: 'FIRS' as 'FIRS' | 'State IRS',
    product: (productScope === 'property' ? 'property' : 'legal') as 'legal' | 'property',
    period: '',
    note: '',
  });
  const [whtError, setWhtError] = useState<string | null>(null);
  const [whtBusy, setWhtBusy] = useState(false);

  const obligations: TaxRecord[] = workspace?.obligations ?? [];
  const templates = useMemo(
    () => templatesForProduct((productScope === 'property' ? 'property' : 'legal') as TaxObligationProduct),
    [productScope],
  );

  // ── Step 2: run the REAL engines on the what-if input. ─────────────────
  const legalResult = useMemo(() => {
    if (productScope === 'property') return null;
    const parsed: LegalInvoiceLineInput[] = [];
    for (const l of whatIfLines) {
      const amount = parseNairaToKobo(l.amountText);
      if (amount === undefined) continue;
      parsed.push({
        id: l.id,
        description: l.description.trim() || 'Fee item',
        amountKobo: amount,
        kind: l.isDisbursement ? 'REIMBURSABLE_DISBURSEMENT' : 'PROFESSIONAL_FEE',
        receiptAttached: l.receiptAttached,
      });
    }
    if (parsed.length === 0) return null;
    try {
      return calculateLegalInvoiceTax({ lines: parsed, clientHasValidTin: clientHasTin });
    } catch {
      return null;
    }
  }, [whatIfLines, clientHasTin, productScope]);

  const scResult = useMemo(() => {
    if (productScope === 'legal') return null;
    const amount = parseNairaToKobo(scLine.amountText);
    if (amount === undefined) return null;
    try {
      return calculateServiceChargeVat([
        {
          id: 'sc-what-if',
          description: scLine.description.trim() || 'Service-charge line',
          amountKobo: amount,
          isVATable: scLine.isVATable,
          receiptAttached: scLine.receiptAttached,
        },
      ]);
    } catch {
      return null;
    }
  }, [scLine, productScope]);

  const stampResult = useMemo(() => {
    if (productScope === 'legal') return null;
    const years = Number(leaseTermYears);
    const rent = parseNairaToKobo(leaseRentText);
    if (!Number.isFinite(years) || years <= 0 || rent === undefined) return null;
    return computeTenancyStampDuty({ termYears: years, totalRentKobo: rent });
  }, [leaseTermYears, leaseRentText, productScope]);

  // ── Step statuses (derived from live server truth only). ───────────────
  const step1Status = !workspace
    ? 'current'
    : obligations.length > 0
      ? 'done'
      : 'attention';
  const step3Status = !workspace
    ? 'upcoming'
    : creditNotes.length > 0
      ? 'done'
      : 'attention';
  const step4Status = !whtSummary
    ? 'upcoming'
    : whtSummary.totalRecordedKobo > 0
      ? 'attention'
      : 'done';

  const submitActivate = async (template: TaxObligationTemplate) => {
    setActivatingKey(template.key);
    setActivateError(null);
    try {
      await activateObligation({
        firmId,
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        product: template.product,
        templateKey: template.key,
        title: template.title,
        category: template.category,
        description: template.description,
        checklistLabels: template.checklist,
      });
    } catch (e: any) {
      setActivateError(String(e?.message ?? 'Activation was refused by the server.'));
    } finally {
      setActivatingKey(null);
    }
  };

  const submitWht = async () => {
    setWhtError(null);
    const amount = parseNairaToKobo(whtForm.amountText);
    if (!bearerToken) {
      setWhtError('Your session is not carrying a verified token — reload the page and sign in again.');
      return;
    }
    if (amount === undefined || amount <= 0) {
      setWhtError('Enter the deducted WHT as a positive amount (e.g. 200000.00).');
      return;
    }
    setWhtBusy(true);
    try {
      await recordWhtCredit({
        firmId,
        sessionToken: bearerToken,
        invoiceId: whtForm.invoiceId.trim(),
        clientId: whtForm.clientId.trim(),
        clientName: whtForm.clientName.trim() || whtForm.clientId.trim(),
        amountKobo: amount,
        creditNoteNumber: whtForm.creditNoteNumber.trim(),
        taxAuthority: whtForm.taxAuthority,
        product: whtForm.product,
        ...(whtForm.period.trim() ? { period: whtForm.period.trim() } : {}),
        ...(whtForm.note.trim() ? { note: whtForm.note.trim() } : {}),
      });
      setWhtForm({
        invoiceId: '',
        clientId: '',
        clientName: '',
        amountText: '',
        creditNoteNumber: '',
        taxAuthority: 'FIRS',
        product: (productScope === 'property' ? 'property' : 'legal') as 'legal' | 'property',
        period: '',
        note: '',
      });
    } catch (e: any) {
      setWhtError(String(e?.message ?? 'The server refused the credit-note record.'));
    } finally {
      setWhtBusy(false);
    }
  };

  // ── Step bodies. ───────────────────────────────────────────────────────

  const obligationsBody = (
    <div className="space-y-3">
      {!isAdmin && (
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          Only a firm Admin can activate compliance workflows. Ask your Admin to pick the ones that apply — they
          appear as checklists, not filings.
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {templates.map((t) => {
          const alreadyActive = obligations.some((o) => o.templateKey === t.key);
          return (
            <div key={t.key} className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 flex flex-col gap-2">
              <div>
                <p className="text-sm font-semibold text-slate-800 dark:text-white">{t.title}</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">{t.description}</p>
                <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-1">{t.checklist.length} checklist steps · checklist only, no rates seeded</p>
              </div>
              <Button
                variant={alreadyActive ? 'ghost' : 'secondary'}
                size="sm"
                disabled={!isAdmin || alreadyActive}
                loading={activatingKey === t.key}
                onClick={() => void submitActivate(t)}
                title={alreadyActive ? 'Already activated for this firm' : !isAdmin ? 'Admin only' : 'Create the checklist workflow'}
              >
                <FilePlus2 className="w-3.5 h-3.5" /> {alreadyActive ? 'Activated' : 'Activate checklist'}
              </Button>
            </div>
          );
        })}
      </div>
      <p className="text-2xs text-slate-400 dark:text-zinc-500">{TAX_TEMPLATE_DISCLAIMER}</p>
      {activateError && <p className="text-xs text-red-600 dark:text-red-400">{activateError}</p>}
    </div>
  );

  const engineBody = (
    <div className="space-y-4">
      {productScope !== 'property' && (
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 space-y-3">
          <p className="text-sm font-semibold text-slate-800 dark:text-white flex items-center gap-1.5">
            <Calculator className="w-4 h-4" /> Legal fee note — what will the client actually pay?
          </p>
          <p className="text-2xs text-slate-400 dark:text-zinc-500">
            What-if calculator — runs the exact same engine the app uses for fee notes. Nothing is filed or saved.
          </p>
          {whatIfLines.map((l, idx) => (
            <div key={l.id} className="grid gap-2 sm:grid-cols-12 items-end">
              <div className="sm:col-span-5">
                <Input
                  label={`Line ${idx + 1} description`}
                  value={l.description}
                  onChange={(e: any) => setWhatIfLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, description: String(e.target.value) } : x)))}
                  placeholder="e.g. Brief fee — commercial litigation"
                />
              </div>
              <div className="sm:col-span-3">
                <MoneyInput
                  label="Amount (₦)"
                  value={l.amountText}
                  onChange={(v, text) => setWhatIfLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, amountText: text } : x)))}
                  currency=""
                  placeholder="2000000.00"
                />
              </div>
              <div className="sm:col-span-2">
                <Select
                  label="Line type"
                  value={l.isDisbursement ? 'disb' : 'fee'}
                  onChange={(e: any) => setWhatIfLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, isDisbursement: String(e.target.value) === 'disb' } : x)))}
                  options={[
                    { value: 'fee', label: 'Professional fee' },
                    { value: 'disb', label: 'Disbursement' },
                  ]}
                />
              </div>
              <div className="sm:col-span-2">
                <ToggleSwitch
                  checked={l.receiptAttached}
                  onChange={(v: boolean) => setWhatIfLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, receiptAttached: v } : x)))}
                  label="Receipt on file"
                />
              </div>
            </div>
          ))}
          <div className="flex items-center gap-3 flex-wrap">
            <Button variant="secondary" size="sm" onClick={() => setWhatIfLines((ls) => [...ls, newLine()])}>
              Add a line
            </Button>
            <ToggleSwitch
              checked={clientHasTin}
              onChange={(v: boolean) => setClientHasTin(v)}
              label="Client has a valid TIN"
            />
          </div>
          {legalResult && (
            <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-3 space-y-1.5">
              <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 text-sm">
                <p className="text-slate-600 dark:text-zinc-300">Professional fees <span className="font-semibold text-slate-900 dark:text-white">{naira(legalResult.professionalFeesKobo)}</span></p>
                <p className="text-slate-600 dark:text-zinc-300">Reimbursable (receipted) <span className="font-semibold text-slate-900 dark:text-white">{naira(legalResult.reimbursableDisbursementsKobo)}</span></p>
                <p className="text-slate-600 dark:text-zinc-300">VAT at 7.5% <span className="font-semibold text-slate-900 dark:text-white">{naira(legalResult.vatKobo)}</span></p>
                <p className="text-slate-600 dark:text-zinc-300">WHT at {legalResult.whtRateBps / 100}% <span className="font-semibold text-slate-900 dark:text-white">{naira(legalResult.whtKobo)}</span></p>
                <p className="text-slate-600 dark:text-zinc-300">Invoice total <span className="font-semibold text-slate-900 dark:text-white">{naira(legalResult.invoiceTotalKobo)}</span></p>
                <p className="text-slate-600 dark:text-zinc-300">Client pays (after WHT at source) <span className="font-semibold text-slate-900 dark:text-white">{naira(legalResult.clientPayableKobo)}</span></p>
              </div>
              {legalResult.reviewFlags.length > 0 && (
                <div className="pt-1 space-y-1">
                  {legalResult.reviewFlags.map((f: string, i: number) => (
                    <p key={i} className="text-xs text-amber-700 dark:text-amber-400">⚑ {f}</p>
                  ))}
                </div>
              )}
              <div className="pt-1 border-t border-slate-100 dark:border-zinc-700/60 space-y-0.5">
                <p className="text-2xs text-slate-400 dark:text-zinc-500">VAT — {legalResult.sources.vat.sourceName}: {legalResult.sources.vat.sourceReference}</p>
                <p className="text-2xs text-slate-400 dark:text-zinc-500">WHT — {legalResult.sources.wht.sourceName}: {legalResult.sources.wht.sourceReference}</p>
                <p className="text-2xs text-slate-400 dark:text-zinc-500">Disbursements — {legalResult.sources.disbursement.sourceReference}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {productScope !== 'legal' && (
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 space-y-3">
          <p className="text-sm font-semibold text-slate-800 dark:text-white flex items-center gap-1.5">
            <Calculator className="w-4 h-4" /> Service charge &amp; rent — what VAT and WHT apply?
          </p>
          <div className="grid gap-2 sm:grid-cols-12 items-end">
            <div className="sm:col-span-4">
              <Input
                label="Charge line description"
                value={scLine.description}
                onChange={(e: any) => setScLine((s) => ({ ...s, description: String(e.target.value) }))}
                placeholder="e.g. Facility management"
              />
            </div>
            <div className="sm:col-span-3">
              <MoneyInput
                label="Amount (₦)"
                value={scLine.amountText}
                onChange={(v, text) => setScLine((s) => ({ ...s, amountText: text }))}
                currency=""
                placeholder="1000000.00"
              />
            </div>
            <div className="sm:col-span-3">
              <Select
                label="VAT treatment"
                value={scLine.isVATable ? 'vat' : 'pass'}
                onChange={(e: any) => setScLine((s) => ({ ...s, isVATable: String(e.target.value) === 'vat' }))}
                options={[
                  { value: 'vat', label: 'VATable service' },
                  { value: 'pass', label: 'Utility pass-through' },
                ]}
              />
            </div>
            <div className="sm:col-span-2">
              <ToggleSwitch
                checked={scLine.receiptAttached}
                onChange={(v: boolean) => setScLine((s) => ({ ...s, receiptAttached: v }))}
                label="Receipt on file"
              />
            </div>
          </div>
          {scResult && (
            <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-3 space-y-1">
              <p className="text-sm text-slate-600 dark:text-zinc-300">
                {scResult.lines[0].description}: {scLine.isVATable ? 'VAT' : 'no VAT'}{' '}
                <span className="font-semibold text-slate-900 dark:text-white">{naira(scResult.lines[0].vatKobo)}</span>
                {scResult.lines[0].excludedReason ? ` — ${scResult.lines[0].excludedReason}` : ''}
              </p>
              {scResult.reviewFlags.map((f: string, i: number) => (
                <p key={i} className="text-xs text-amber-700 dark:text-amber-400">⚑ {f}</p>
              ))}
              <p className="text-2xs text-slate-400 dark:text-zinc-500">
                VAT — {PROPERTY_TAX_SOURCES.serviceChargeVat.sourceName}: {PROPERTY_TAX_SOURCES.serviceChargeVat.sourceReference}
              </p>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-12 items-end pt-1">
            <div className="sm:col-span-3">
              <Input
                label="Lease term (years)"
                value={leaseTermYears}
                onChange={(e: any) => setLeaseTermYears(String(e.target.value))}
                placeholder="5"
              />
            </div>
            <div className="sm:col-span-4">
              <MoneyInput
                label="Total rent over the term (₦)"
                value={leaseRentText}
                onChange={(v, text) => setLeaseRentText(text)}
                currency=""
                placeholder="12000000.00"
              />
            </div>
            <div className="sm:col-span-5">
              {stampResult && (
                <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-2.5">
                  <p className="text-sm text-slate-600 dark:text-zinc-300">
                    Stamp duty tier: <span className="font-semibold text-slate-900 dark:text-white">{stampResult.label}</span>
                    {stampResult.dutyKobo !== null ? ` — duty ${naira(stampResult.dutyKobo)} (${stampResult.note})` : ` — ${stampResult.note}`}
                  </p>
                  <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">
                    {PROPERTY_TAX_SOURCES.stampDuty.sourceName}: {PROPERTY_TAX_SOURCES.stampDuty.sourceReference}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const whtBody = (
    <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 space-y-3">
      <p className="text-sm font-semibold text-slate-800 dark:text-white flex items-center gap-1.5">
        <Scale className="w-4 h-4" /> Record a WHT credit note your client deducted
      </p>
      <p className="text-xs text-slate-500 dark:text-zinc-400">
        Corporate clients deduct withholding tax when they pay professional fees (5% with a valid TIN, 10% without)
        and rent (10%). The deducted amount is not lost — record the credit note here and reconcile it against the
        firm&apos;s own tax liabilities.
      </p>
      <div className="grid gap-2 sm:grid-cols-12 items-end">
        <div className="sm:col-span-4">
          <Input label="Invoice / fee note id" value={whtForm.invoiceId} onChange={(e: any) => setWhtForm((f) => ({ ...f, invoiceId: String(e.target.value) }))} placeholder="FN-2026-010" />
        </div>
        <div className="sm:col-span-4">
          <Input label="Client id" value={whtForm.clientId} onChange={(e: any) => setWhtForm((f) => ({ ...f, clientId: String(e.target.value) }))} placeholder="client-acme" />
        </div>
        <div className="sm:col-span-4">
          <Input label="Client name" value={whtForm.clientName} onChange={(e: any) => setWhtForm((f) => ({ ...f, clientName: String(e.target.value) }))} placeholder="Acme Ltd" />
        </div>
        <div className="sm:col-span-3">
          <MoneyInput label="WHT deducted (₦)" value={whtForm.amountText} onChange={(v, text) => setWhtForm((f) => ({ ...f, amountText: text }))} currency="" placeholder="200000.00" />
        </div>
        <div className="sm:col-span-3">
          <Input label="Credit note number" value={whtForm.creditNoteNumber} onChange={(e: any) => setWhtForm((f) => ({ ...f, creditNoteNumber: String(e.target.value) }))} placeholder="WHT-CN-0001" />
        </div>
        <div className="sm:col-span-3">
          <Select
            label="Tax authority"
            value={whtForm.taxAuthority}
            onChange={(e: any) => setWhtForm((f) => ({ ...f, taxAuthority: String(e.target.value) as 'FIRS' | 'State IRS' }))}
            options={[{ value: 'FIRS', label: 'FIRS' }, { value: 'State IRS', label: 'State IRS' }]}
          />
        </div>
        <div className="sm:col-span-2">
          <Input label="Period (YYYY-MM)" value={whtForm.period} onChange={(e: any) => setWhtForm((f) => ({ ...f, period: String(e.target.value) }))} placeholder="2026-12" />
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <Button variant="primary" size="sm" loading={whtBusy} onClick={() => void submitWht()}>
          Record credit note
        </Button>
        <span className="text-xs text-slate-400 dark:text-zinc-500">
          {creditNotes.length > 0 ? `${creditNotes.length} credit note${creditNotes.length === 1 ? '' : 's'} on the ledger.` : 'Nothing recorded yet — your first note lands here.'}
        </span>
      </div>
      {whtError && <p className="text-xs text-red-600 dark:text-red-400">{whtError}</p>}
    </div>
  );

  const reconcileBody = (
    <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 space-y-2">
      {!whtSummary ? (
        <p className="text-xs text-slate-500 dark:text-zinc-400">Loading the WHT reconciliation summary…</p>
      ) : (
        <>
          <div className="grid gap-x-6 gap-y-1 sm:grid-cols-3 text-sm">
            <p className="text-slate-600 dark:text-zinc-300">Recorded (to reconcile) <span className="font-semibold text-slate-900 dark:text-white">{naira(whtSummary.totalRecordedKobo)}</span></p>
            <p className="text-slate-600 dark:text-zinc-300">Reconciled <span className="font-semibold text-emerald-700 dark:text-emerald-400">{naira(whtSummary.totalReconciledKobo)}</span></p>
            <p className="text-slate-600 dark:text-zinc-300">Disputed <span className="font-semibold text-amber-700 dark:text-amber-400">{naira(whtSummary.totalDisputedKobo)}</span></p>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {whtSummary.totalRecordedKobo > 0
              ? 'You have recorded credit notes not yet reconciled — mark each one reconciled from the WHT ledger once you have matched it against the firm\'s own VAT/WHT remittance.'
              : 'Nothing waiting to reconcile. New credit notes will appear here as recorded until you reconcile them.'}
          </p>
          <p className="text-2xs text-slate-400 dark:text-zinc-500">
            The WHT ledger lives beside the firm&apos;s tax records: recorded → reconciled is one-way and audited; disputed notes keep their reason.
          </p>
        </>
      )}
    </div>
  );

  const steps: GuidedStep[] = [
    {
      id: 'confirm-applicability',
      title: 'Confirm which tax workflows apply to your firm',
      plain: 'Pick the starter checklists that match how your firm bills and collects. Activating one creates a step-by-step checklist for your team — it never seeds rates or deadlines.',
      status: step1Status,
      body: obligationsBody,
    },
    {
      id: 'try-engine',
      title: 'See exactly what a fee or rent demand attracts',
      plain: 'Type any fee, service charge or rent figure and the app shows the VAT and WHT it attracts, what the client pays, and the statutory source for every rate.',
      detail: 'This is a what-if preview — the same deterministic engine the app uses, nothing is saved or filed.',
      status: step1Status === 'done' ? 'current' : 'upcoming',
      body: engineBody,
    },
    {
      id: 'record-wht',
      title: 'Record the WHT your clients deducted at source',
      plain: 'When a corporate client pays, they withhold tax before remitting. Record each credit note so the firm can reclaim it against its own tax liabilities.',
      status: step3Status,
      body: whtBody,
    },
    {
      id: 'reconcile-wht',
      title: 'Reconcile the credits against your liabilities',
      plain: 'Match each recorded credit note to the firm\'s own remittance and mark it reconciled — the outstanding figure is what you still need to claim.',
      status: step4Status,
      body: reconcileBody,
    },
  ];

  return (
    <GuidedWalkthrough
      title="Taxes, step by step"
      intro="Confirm what applies, see what any fee attracts, record the WHT clients deducted, and reconcile it — the app stays honest about what is calculated, what is recorded and what is only a preview."
      steps={steps}
      onExit={onExit}
      exitLabel="Switch to the full console"
    />
  );
};

export default GuidedTaxReview;
