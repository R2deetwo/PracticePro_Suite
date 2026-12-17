import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../contexts/AuthContext';
import { useUI } from '../contexts/UIContext';
import { Badge, Button, Card, Input, Select, Textarea, ToggleSwitch } from './ui';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/Table';
import { buildCsv, downloadCsv } from '../utils/csvExport';
import { downloadTaxPackXlsx } from '../utils/taxPackExport';
import { useGuidedMode, ModeToggle } from './guided/useGuidedMode';
import { GuidedTaxReview } from './guided/GuidedTaxReview';
import {
  TAX_OBLIGATION_TEMPLATES,
  TAX_TEMPLATE_DISCLAIMER,
  templatesForProduct,
  type TaxObligationProduct,
} from '../utils/taxObligationTemplates';

type ProductScope = 'legal' | 'property' | 'combined';
type TaxRecord = Record<string, any>;

const ENTITY_OPTIONS = [
  { value: 'incorporated_company', label: 'Incorporated company' },
  { value: 'partnership', label: 'Partnership' },
  { value: 'sole_practitioner', label: 'Sole practitioner' },
  { value: 'individual_landlord', label: 'Individual landlord' },
];
const TAX_KIND_OPTIONS = [
  { value: 'gross_inflow', label: 'Gross inflow' },
  { value: 'pass_through', label: 'Pass-through / client funds' },
  { value: 'taxable_fee', label: 'Fee requiring tax calculation' },
  { value: 'output_vat', label: 'Output VAT record' },
  { value: 'input_vat_credit', label: 'Input VAT credit' },
  { value: 'wht_credit', label: 'WHT credit receivable' },
  { value: 'wht_payable', label: 'WHT payable' },
  { value: 'deductible_expense', label: 'Expense for review' },
  { value: 'property_disposal', label: 'Property disposal worksheet item' },
  { value: 'tax_payment', label: 'Tax payment / remittance' },
];
const TREATMENT_OPTIONS = [
  { value: 'unknown', label: 'Unknown — needs review' },
  { value: 'taxable', label: 'Taxable (verified classification)' },
  { value: 'exempt', label: 'Exempt (verified classification)' },
  { value: 'zero_rated', label: 'Zero-rated (verified classification)' },
  { value: 'pass_through', label: 'Pass-through funds' },
  { value: 'mixed', label: 'Mixed lines' },
];
const SOURCE_OPTIONS = [
  { value: 'invoice', label: 'Invoice' },
  { value: 'receipt', label: 'Receipt / invoice' },
  { value: 'payment', label: 'Payment proof' },
  { value: 'ledger_entry', label: 'Property ledger entry' },
  { value: 'service_charge', label: 'Service charge' },
  { value: 'trust_transaction', label: 'Trust transaction' },
  { value: 'expense', label: 'Expense' },
  { value: 'credit_note', label: 'Credit note / audit reference' },
  { value: 'property', label: 'Property' },
  { value: 'manual', label: 'Manual supporting reference' },
];

function parseNairaToKobo(value: string): number | undefined {
  const clean = value.replace(/,/g, '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return undefined;
  const [whole, fraction = ''] = clean.split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : undefined;
}

function basisPointsToText(value?: number): string {
  if (value === undefined) return 'Not configured';
  return `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}%`;
}

function koboText(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return 'Not calculated';
  return `₦${(value / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function koboInput(value?: number): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return '';
  return `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`;
}

function protectCsvFormula(value: unknown): unknown {
  return typeof value === 'string' && /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
}

// ─── Plain-language labels (owner brief §5.2: replace internal jargon) ─────
const SOURCE_TYPE_LABELS: Record<string, string> = {
  invoice: 'Client invoices',
  expense: 'Expenses',
  payment: 'Payment proofs (uploads)',
  ledger_entry: 'Property ledger — rent, deposits & fees',
  trust_transaction: 'Trust account transactions',
};
const SOURCE_STATUS_LABELS: Record<string, string> = {
  unknown: 'Status not recorded',
  recorded: 'Recorded',
  pending: 'Pending',
  cleared: 'Cleared',
  defaulted: 'Defaulted',
};

// ─── Guided-workflow statuses (owner brief §6.3) ─────────────────────────
const OBLIGATION_STATUSES = [
  { value: 'not_started', label: 'Not started' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'awaiting_information', label: 'Awaiting information' },
  { value: 'ready_for_review', label: 'Ready for review' },
  { value: 'completed', label: 'Completed' },
] as const;
const OBLIGATION_STATUS_TONE: Record<string, 'neutral' | 'info' | 'warning' | 'success' | 'danger'> = {
  not_started: 'neutral',
  in_progress: 'info',
  awaiting_information: 'warning',
  ready_for_review: 'info',
  completed: 'success',
};
const OBLIGATION_STATUS_LABEL: Record<string, string> = Object.fromEntries(
  OBLIGATION_STATUSES.map((s) => [s.value, s.label]),
);

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Derived display state for one obligation — Overdue is computed from the
 * firm-entered due date only (never a seeded statutory deadline). */
function obligationDisplay(ob: TaxRecord) {
  const done = (ob.checklist ?? []).filter((s: TaxRecord) => s.done).length;
  const total = (ob.checklist ?? []).length;
  const isOverdue = ob.status !== 'completed' && typeof ob.dueDate === 'string' && ob.dueDate < todayIso();
  return {
    done,
    total,
    isOverdue,
    label: isOverdue ? 'Overdue' : OBLIGATION_STATUS_LABEL[ob.status] ?? ob.status,
    tone: isOverdue ? 'danger' : OBLIGATION_STATUS_TONE[ob.status] ?? 'neutral',
  } as const;
}

function flattenEntry(entry: TaxRecord): Record<string, unknown> {
  const assessment = entry.assessment ?? {};
  return {
    createdAt: new Date(entry.createdAt).toISOString(),
    product: entry.product,
    category: entry.kind,
    description: entry.description,
    amountKobo: entry.amountKobo,
    taxBaseKobo: entry.taxBaseKobo ?? '',
    calculatedTaxKobo: assessment.taxAmountKobo ?? entry.taxAmountKobo ?? '',
    treatment: entry.treatment,
    propertyRole: entry.propertyRole ?? '',
    sourceType: entry.sourceType ?? '',
    sourceRecordId: entry.sourceRecordId ?? '',
    externalReference: entry.externalReference ?? '',
    transactionDate: entry.transactionDate ?? '',
    status: assessment.status ?? entry.status,
    reviewFlags: (assessment.reviewFlags ?? []).map((flag: TaxRecord) => `${flag.code}: ${flag.message}`).join(' | '),
  };
}

export interface TaxComplianceConsoleProps {
  firmId: string;
  productScope: ProductScope;
}

export const TaxComplianceConsole: React.FC<TaxComplianceConsoleProps> = ({ firmId, productScope }) => {
  const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
  const { navigateTo, addToast } = useUI();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const initializedProfile = useRef(false);
  // 2026-12-17 (owner direction — dual-mode UX): every workflow surface
  // offers "Guide me" (step-by-step walkthrough) vs "Quick tools"
  // (everything visible at once). The choice persists per user.
  const [taxMode, setTaxMode] = useGuidedMode('tax', currentUser?.id);
  const workspace = useQuery(
    api.taxCompliance.getTaxWorkspace,
    firmId ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip',
  ) as TaxRecord | undefined;
  const saveProfile = useMutation(api.taxCompliance.saveTaxProfile);
  const saveRule = useMutation(api.taxCompliance.saveTaxRule);
  const recordEntry = useMutation(api.taxCompliance.recordTaxEntry);
  const recordDisposal = useMutation(api.taxCompliance.recordPropertyDisposalWorksheet);
  // 2026-12-17 (owner brief §6): guided compliance-workflow mutations.
  const activateObligation = useMutation(api.taxCompliance.activateTaxObligationTemplate);
  const updateObligation = useMutation(api.taxCompliance.updateTaxObligation);

  // ── Guided-workflow UI state ──
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [expandedObligation, setExpandedObligation] = useState<string | null>(null);
  const [newObligation, setNewObligation] = useState({
    templateKey: '',
    product: productScope === 'property' ? 'property' : 'legal',
    title: '',
    category: 'vat',
    periodLabel: '',
    dueDate: '',
    responsiblePerson: '',
  });
  // ── Grouped source records UI state (owner brief §5.2) ──
  const [sourceSearch, setSourceSearch] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const [profile, setProfile] = useState({
    tin: '',
    entityType: '',
    annualTurnover: '',
    fixedAssetsIndicator: 'unknown',
    vatRegistrationStatus: 'unknown',
    taxAuthority: 'UNSPECIFIED',
    stateOfTaxRegistration: '',
    propertyRole: 'unknown',
  });
  const [ruleForm, setRuleForm] = useState({
    ruleKey: '',
    label: '',
    rate: '',
    threshold: '',
    sourceName: '',
    sourceReference: '',
    effectiveFrom: '',
    effectiveTo: '',
    markVerified: false,
  });
  const [entryForm, setEntryForm] = useState({
    product: productScope === 'property' ? 'property' : 'legal',
    kind: 'gross_inflow',
    amount: '',
    taxBase: '',
    treatment: 'unknown',
    propertyRole: 'unknown',
    sourceType: 'invoice',
    sourceRecordId: '',
    externalReference: '',
    tinPresent: 'unknown',
    creditDocumentationPresent: 'unknown',
    mixedLinesSeparated: 'no',
    trustNature: 'unknown',
    boundaryOrClassificationNeedsReview: false,
    ruleId: '',
    description: '',
    transactionDate: new Date().toISOString().slice(0, 10),
  });
  const [disposalForm, setDisposalForm] = useState({
    propertyRole: 'owner',
    sourceRecordId: '',
    externalReference: '',
    proceeds: '',
    acquisitionCost: '',
    improvementCosts: '',
    disposalCosts: '',
    description: '',
  });

  useEffect(() => {
    if (!workspace || initializedProfile.current || !workspace.profile) return;
    const saved = workspace.profile;
    setProfile({
      tin: saved.tin ?? '',
      entityType: saved.entityType ?? '',
      annualTurnover: typeof saved.annualTurnoverKobo === 'number' ? (saved.annualTurnoverKobo / 100).toFixed(2) : '',
      fixedAssetsIndicator: saved.fixedAssetsIndicator ?? 'unknown',
      vatRegistrationStatus: saved.vatRegistrationStatus ?? 'unknown',
      taxAuthority: saved.taxAuthority ?? 'UNSPECIFIED',
      stateOfTaxRegistration: saved.stateOfTaxRegistration ?? '',
      propertyRole: saved.propertyRole ?? 'unknown',
    });
    initializedProfile.current = true;
  }, [workspace]);

  const scopedEntries = useMemo(() => {
    const entries = (workspace?.entries ?? []) as TaxRecord[];
    return productScope === 'combined' ? entries : entries.filter((entry) => entry.product === productScope);
  }, [workspace?.entries, productScope]);
  const scopedCandidates = useMemo(() => {
    const candidates = (workspace?.sourceCandidates ?? []) as TaxRecord[];
    return productScope === 'combined' ? candidates : candidates.filter((source) => source.product === productScope);
  }, [workspace?.sourceCandidates, productScope]);

  // ── Grouped source records (owner brief §5.2): property → charge type →
  // rows for property-ledger entries; plain groups per source type for the
  // rest. Replaces the flat 500-row scroll ("Initial Caution Deposit — Unit
  // 1…", "…Unit 2", …) with collapsible, searchable, summarised groups.
  const groupedCandidates = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    const matches = (s: TaxRecord) =>
      !q ||
      String(s.description ?? '').toLowerCase().includes(q) ||
      String(s.sourceRecordId ?? '').toLowerCase().includes(q) ||
      String(s.externalReference ?? '').toLowerCase().includes(q) ||
      String(s.propertyName ?? '').toLowerCase().includes(q) ||
      String(s.unitId ?? '').toLowerCase().includes(q) ||
      String(s.chargeType ?? '').toLowerCase().includes(q);

    interface Group {
      key: string;
      label: string;
      sublabel?: string;
      rows: TaxRecord[];
      totalKobo: number | null;
    }
    const sumKobo = (rows: TaxRecord[]): number | null =>
      rows.reduce<number | null>((sum, r) => {
        if (sum === null || typeof r.amountKobo !== 'number') return null;
        return sum + r.amountKobo;
      }, 0);

    const groups: Group[] = [];

    // Property ledger entries → group by property, sub-group by charge type.
    const ledgerRows = scopedCandidates.filter((s) => s.sourceType === 'ledger_entry' && matches(s));
    const byProperty = new Map<string, TaxRecord[]>();
    for (const row of ledgerRows) {
      const key = row.propertyId ? String(row.propertyId) : '_unassigned';
      const list = byProperty.get(key) ?? [];
      list.push(row);
      byProperty.set(key, list);
    }
    for (const [propKey, rows] of byProperty) {
      const label = propKey === '_unassigned'
        ? 'Property not specified on the record'
        : (rows[0]?.propertyName ?? 'Property');
      const byCharge = new Map<string, TaxRecord[]>();
      for (const row of rows) {
        const ck = String(row.chargeType ?? 'other');
        const list = byCharge.get(ck) ?? [];
        list.push(row);
        byCharge.set(ck, list);
      }
      const chargeGroups: Group[] = Array.from(byCharge.entries()).map(([ck, cRows]) => ({
        key: `ledger:${propKey}:${ck}`,
        label: ck === 'other' ? 'Other charges' : `${ck.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} charges`,
        sublabel: `${cRows.length} record${cRows.length === 1 ? '' : 's'} · ${koboText(sumKobo(cRows))}`,
        rows: cRows,
        totalKobo: sumKobo(cRows),
      }));
      groups.push({
        key: `ledger:${propKey}`,
        label,
        sublabel: `${rows.length} ledger record${rows.length === 1 ? '' : 's'} · ${koboText(sumKobo(rows))}`,
        rows,
        totalKobo: sumKobo(rows),
      });
      // nested charge groups ride along under the property group
      (groups[groups.length - 1] as any).children = chargeGroups;
    }

    // Every other source type → one group per type.
    const otherRows = scopedCandidates.filter((s) => s.sourceType !== 'ledger_entry' && matches(s));
    const byType = new Map<string, TaxRecord[]>();
    for (const row of otherRows) {
      const list = byType.get(String(row.sourceType)) ?? [];
      list.push(row);
      byType.set(String(row.sourceType), list);
    }
    for (const [t, rows] of byType) {
      groups.push({
        key: `type:${t}`,
        label: SOURCE_TYPE_LABELS[t] ?? `${t.replace(/_/g, ' ')} records`,
        sublabel: `${rows.length} record${rows.length === 1 ? '' : 's'} · ${koboText(sumKobo(rows))}`,
        rows,
        totalKobo: sumKobo(rows),
      });
    }
    return groups;
  }, [scopedCandidates, sourceSearch]);

  const scopedObligations = useMemo(() => {
    const obligations = (workspace?.obligations ?? []) as TaxRecord[];
    return productScope === 'combined' ? obligations : obligations.filter((o) => o.product === productScope);
  }, [workspace?.obligations, productScope]);
  const obligationAudit = useMemo(() => {
    const audit = (workspace?.audit ?? []) as TaxRecord[];
    return (recordId: string) => audit.filter((a) => a.recordType === 'tax_obligation' && String(a.recordId) === String(recordId));
  }, [workspace?.audit]);
  const linkedSourceIds = new Set(scopedEntries.map((entry) => `${entry.sourceType}:${entry.sourceRecordId}`));
  const reviewCount = scopedEntries.filter((entry) => entry.assessment?.status === 'needs_verification').length;
  const recordedTaxKobo = scopedEntries.reduce<number | null>((sum, entry) => {
    if (sum === null) return null;
    if (entry.assessment?.status !== 'ready') return sum;
    const amount = entry.assessment?.taxAmountKobo ?? entry.taxAmountKobo;
    if (!Number.isSafeInteger(amount)) return sum;
    const total = sum + amount;
    return Number.isSafeInteger(total) ? total : null;
  }, 0);

  const runMutation = async (operation: () => Promise<unknown>, successMessage: string) => {
    setSaving(true);
    setError('');
    try {
      await operation();
      addToast(successMessage, { type: 'success' });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'The tax record could not be saved.';
      setError(message);
      addToast(message, { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const saveProfileForm = async (event: React.FormEvent) => {
    event.preventDefault();
    const turnover = profile.annualTurnover ? parseNairaToKobo(profile.annualTurnover) : undefined;
    if (profile.annualTurnover && turnover === undefined) {
      setError('Annual turnover must be an exact naira amount with up to two decimal places.');
      return;
    }
    await runMutation(() => saveProfile({
      firmId,
      sessionToken: bearerToken ?? undefined,
      userEmail: currentUser?.email,
      tin: profile.tin.trim(),
      ...(profile.entityType ? { entityType: profile.entityType as any } : {}),
      ...(turnover !== undefined ? { annualTurnoverKobo: turnover } : {}),
      fixedAssetsIndicator: profile.fixedAssetsIndicator as any,
      vatRegistrationStatus: profile.vatRegistrationStatus as any,
      taxAuthority: profile.taxAuthority as any,
      ...(profile.stateOfTaxRegistration.trim() ? { stateOfTaxRegistration: profile.stateOfTaxRegistration.trim() } : {}),
      propertyRole: profile.propertyRole as any,
    }), 'Tax profile saved. Incomplete information remains flagged for review.');
  };

  const saveRuleForm = async (event: React.FormEvent) => {
    event.preventDefault();
    const rateText = ruleForm.rate.trim();
    const rateParts = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(rateText);
    const rateBasisPoints = rateParts ? Number(rateParts[1]) * 100 + Number((rateParts[2] ?? '').padEnd(2, '0')) : undefined;
    const thresholdKobo = ruleForm.threshold ? parseNairaToKobo(ruleForm.threshold) : undefined;
    if (rateBasisPoints === undefined || (ruleForm.threshold && thresholdKobo === undefined)) {
      setError('Enter an explicit rate (percent, up to 2 decimals) and a valid optional naira threshold.');
      return;
    }
    await runMutation(() => saveRule({
      firmId,
      sessionToken: bearerToken ?? undefined,
      userEmail: currentUser?.email,
      ruleKey: ruleForm.ruleKey || ruleForm.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
      label: ruleForm.label,
      rateBasisPoints,
      ...(thresholdKobo !== undefined ? { thresholdKobo } : {}),
      sourceName: ruleForm.sourceName,
      sourceReference: ruleForm.sourceReference,
      effectiveFrom: ruleForm.effectiveFrom,
      ...(ruleForm.effectiveTo ? { effectiveTo: ruleForm.effectiveTo } : {}),
      markVerified: ruleForm.markVerified,
    }), ruleForm.markVerified ? 'Tax rule saved and recorded as reviewed.' : 'Tax rule saved; calculations remain blocked pending review.');
  };

  const saveEntryForm = async (event: React.FormEvent) => {
    event.preventDefault();
    const amountKobo = parseNairaToKobo(entryForm.amount);
    const taxBaseKobo = entryForm.taxBase ? parseNairaToKobo(entryForm.taxBase) : undefined;
    if (amountKobo === undefined || (entryForm.taxBase && taxBaseKobo === undefined)) {
      setError('Amounts must be exact naira values with up to two decimal places.');
      return;
    }
    await runMutation(() => recordEntry({
      firmId,
      sessionToken: bearerToken ?? undefined,
      userEmail: currentUser?.email,
      product: entryForm.product as 'legal' | 'property',
      kind: entryForm.kind as any,
      amountKobo,
      ...(taxBaseKobo !== undefined ? { taxBaseKobo } : {}),
      transactionDate: entryForm.transactionDate,
      treatment: entryForm.treatment as any,
      ...(entryForm.product === 'property' ? { propertyRole: entryForm.propertyRole as any } : {}),
      sourceType: entryForm.sourceType as any,
      ...(entryForm.sourceRecordId.trim() ? { sourceRecordId: entryForm.sourceRecordId.trim() } : {}),
      ...(entryForm.externalReference.trim() ? { externalReference: entryForm.externalReference.trim() } : {}),
      evidenceReferences: [],
      ...(entryForm.tinPresent !== 'unknown' ? { tinPresent: entryForm.tinPresent === 'yes' } : {}),
      ...(entryForm.creditDocumentationPresent !== 'unknown' ? { creditDocumentationPresent: entryForm.creditDocumentationPresent === 'yes' } : {}),
      mixedLinesSeparated: entryForm.mixedLinesSeparated === 'yes',
      trustNature: entryForm.trustNature as any,
      boundaryOrClassificationNeedsReview: entryForm.boundaryOrClassificationNeedsReview,
      ...(entryForm.ruleId ? { ruleId: entryForm.ruleId } : {}),
      description: entryForm.description,
    }), 'Tax ledger entry recorded. Review flags are retained with the entry.');
  };

  const selectSourceCandidate = (source: TaxRecord) => {
    setEntryForm((current) => ({
      ...current,
      product: source.product,
      kind: source.kind,
      amount: koboInput(source.amountKobo),
      transactionDate: source.transactionDate ?? current.transactionDate,
      treatment: source.kind === 'pass_through' ? 'pass_through' : 'unknown',
      propertyRole: 'unknown',
      sourceType: source.sourceType,
      sourceRecordId: source.sourceRecordId,
      externalReference: source.externalReference ?? '',
      trustNature: source.sourceType === 'trust_transaction' && source.kind === 'pass_through' ? 'client_funds' : 'unknown',
      boundaryOrClassificationNeedsReview: source.productNeedsReview === true,
      description: source.description,
      ruleId: '',
    }));
    setError('');
  };

  // ── Guided compliance-workflow handlers (owner brief §6) ────────────────
  const applyTemplate = (templateKey: string) => {
    const tpl = TAX_OBLIGATION_TEMPLATES.find((t) => t.key === templateKey);
    if (!tpl) return;
    setNewObligation({
      templateKey: tpl.key,
      product: tpl.product,
      title: tpl.title,
      category: tpl.category,
      periodLabel: '',
      dueDate: '',
      responsiblePerson: '',
    });
  };

  const activateWorkflow = async (event: React.FormEvent) => {
    event.preventDefault();
    const tpl = TAX_OBLIGATION_TEMPLATES.find((t) => t.key === newObligation.templateKey);
    const checklist = tpl?.checklist ?? ['Review the obligation and gather supporting records'];
    await runMutation(() => activateObligation({
      firmId,
      sessionToken: bearerToken ?? undefined,
      userEmail: currentUser?.email,
      product: newObligation.product as 'legal' | 'property',
      templateKey: newObligation.templateKey || undefined,
      title: newObligation.title,
      category: newObligation.category,
      periodLabel: newObligation.periodLabel || undefined,
      dueDate: newObligation.dueDate || undefined,
      responsiblePerson: newObligation.responsiblePerson || undefined,
      checklistLabels: checklist,
    }), 'Compliance workflow added. It starts unverified — confirm applicability before relying on it.');
    setNewObligation((cur) => ({ ...cur, title: '', periodLabel: '', dueDate: '', responsiblePerson: '' }));
  };

  type ObligationChanges = Partial<Omit<Parameters<typeof updateObligation>[0], 'firmId' | 'obligationId' | 'sessionToken' | 'userEmail'>>;
  const patchObligation = async (obligationId: string, changes: ObligationChanges, successMessage?: string) => {
    await runMutation(
      () => updateObligation({ ...changes, firmId, sessionToken: bearerToken ?? undefined, userEmail: currentUser?.email, obligationId }),
      successMessage ?? 'Workflow updated.',
    );
  };

  // ── Source-record row (owner brief §5.2): plain financial language —
  // "Cleared · ₦1,200,000 · Unit 3" instead of "ledger_entry · cleared ·
  // ID j57…". Rendered inside the grouped view.
  const renderSourceRow = (source: TaxRecord) => {
    const linked = linkedSourceIds.has(`${source.sourceType}:${source.sourceRecordId}`);
    return (
      <div key={`${source.sourceType}-${source.sourceRecordId}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-900">
        <div className="min-w-[220px] flex-1">
          <p className="text-sm font-semibold">{source.description}</p>
          <p className="text-xs text-slate-500">
            {SOURCE_TYPE_LABELS[String(source.sourceType)] ?? String(source.sourceType)} · {source.product === 'legal' ? 'Vega' : 'Atrium'} · {SOURCE_STATUS_LABELS[String(source.status)] ?? String(source.status)}
            {source.unitId ? ` · unit ${String(source.unitId).slice(-8)}` : ''}
          </p>
          <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{source.evidenceStatus}{source.productNeedsReview ? ' Product attribution is missing; confirm before recording.' : ''}</p>
          <p className="text-xs text-slate-600 dark:text-zinc-300">Amount {koboText(source.amountKobo)}{source.recordedVatKobo !== undefined ? ` · recorded VAT ${koboText(source.recordedVatKobo)}` : ''}{source.recordedWhtKobo !== undefined ? ` · recorded WHT ${koboText(source.recordedWhtKobo)}` : ''}</p>
          {source.amountKobo === undefined && <p className="text-xs text-rose-700">Amount unavailable or has more than two decimal places; correct the source before recording.</p>}
          {linked && <p className="text-xs text-emerald-700">A tax entry already links this source; another category may still be recorded if appropriate.</p>}
        </div>
        <Button variant="secondary" size="sm" onClick={() => selectSourceCandidate(source)} disabled={source.amountKobo === undefined}>Review / populate</Button>
      </div>
    );
  };

  const saveDisposalForm = async (event: React.FormEvent) => {
    event.preventDefault();
    const externalReference = disposalForm.externalReference.trim();
    if (!externalReference) {
      setError('Enter a unique disposal or supporting-document reference.');
      return;
    }
    const amounts = {
      proceedsKobo: parseNairaToKobo(disposalForm.proceeds),
      acquisitionCostKobo: parseNairaToKobo(disposalForm.acquisitionCost),
      improvementCostsKobo: parseNairaToKobo(disposalForm.improvementCosts),
      disposalCostsKobo: parseNairaToKobo(disposalForm.disposalCosts),
    };
    const { proceedsKobo, acquisitionCostKobo, improvementCostsKobo, disposalCostsKobo } = amounts;
    if (proceedsKobo === undefined || acquisitionCostKobo === undefined ||
      improvementCostsKobo === undefined || disposalCostsKobo === undefined) {
      setError('Enter all disposal amounts as exact naira values with up to two decimal places.');
      return;
    }
    await runMutation(() => recordDisposal({
      firmId,
      sessionToken: bearerToken ?? undefined,
      userEmail: currentUser?.email,
      propertyRole: disposalForm.propertyRole as any,
      sourceRecordId: disposalForm.sourceRecordId.trim(),
      externalReference,
      proceedsKobo,
      acquisitionCostKobo,
      improvementCostsKobo,
      disposalCostsKobo,
      description: disposalForm.description,
    }), 'Property disposal worksheet recorded. Relief and exemption eligibility still requires review.');
  };

  const exportRows = scopedEntries.map(flattenEntry);
  const exportHeaders = ['createdAt', 'transactionDate', 'product', 'category', 'description', 'amountKobo', 'taxBaseKobo', 'calculatedTaxKobo', 'treatment', 'propertyRole', 'sourceType', 'sourceRecordId', 'externalReference', 'status', 'reviewFlags'];
  const exportPack = async () => {
    setError('');
    try {
      await downloadTaxPackXlsx('practicepro-tax-compliance-pack.xlsx', [
      {
        name: 'Tax Entries',
        headers: exportHeaders,
        rows: exportRows,
      },
      {
        name: 'Rules',
        headers: ['ruleKey', 'label', 'rateBasisPoints', 'thresholdKobo', 'sourceName', 'sourceReference', 'effectiveFrom', 'effectiveTo', 'verificationStatus', 'verifiedBy'],
        rows: (workspace?.rules ?? []).map((rule: TaxRecord) => ({
          ruleKey: rule.key,
          label: rule.label ?? rule.key,
          rateBasisPoints: rule.rateBasisPoints ?? '',
          thresholdKobo: rule.thresholdKobo ?? '',
          sourceName: rule.sourceName,
          sourceReference: rule.sourceReference,
          effectiveFrom: rule.effectiveFrom,
          effectiveTo: rule.effectiveTo ?? '',
          verificationStatus: rule.verificationStatus,
          verifiedBy: rule.verifiedBy ?? '',
        })),
      },
      {
        name: 'Profile',
        headers: ['tin', 'entityType', 'annualTurnoverKobo', 'fixedAssetsIndicator', 'vatRegistrationStatus', 'taxAuthority', 'stateOfTaxRegistration', 'propertyRole'],
        rows: workspace?.profile ? [{
          tin: workspace.profile.tin ?? '',
          entityType: workspace.profile.entityType ?? '',
          annualTurnoverKobo: workspace.profile.annualTurnoverKobo ?? '',
          fixedAssetsIndicator: workspace.profile.fixedAssetsIndicator ?? '',
          vatRegistrationStatus: workspace.profile.vatRegistrationStatus ?? '',
          taxAuthority: workspace.profile.taxAuthority ?? '',
          stateOfTaxRegistration: workspace.profile.stateOfTaxRegistration ?? '',
          propertyRole: workspace.profile.propertyRole ?? '',
        }] : [],
      },
      {
        name: 'Disposals',
        headers: ['createdAt', 'description', 'propertyRole', 'sourceRecordId', 'externalReference', 'proceedsKobo', 'acquisitionCostKobo', 'improvementCostsKobo', 'disposalCostsKobo', 'gainKobo', 'reviewRequired'],
        rows: (workspace?.disposals ?? []).map((item: TaxRecord) => ({
          createdAt: new Date(item.createdAt).toISOString(),
          description: item.description,
          propertyRole: item.propertyRole,
          sourceRecordId: item.sourceRecordId,
          externalReference: item.externalReference ?? '',
          proceedsKobo: item.proceedsKobo,
          acquisitionCostKobo: item.acquisitionCostKobo,
          improvementCostsKobo: item.improvementCostsKobo,
          disposalCostsKobo: item.disposalCostsKobo,
          gainKobo: item.gainKobo,
          reviewRequired: item.reviewRequired ? 'Yes — review reliefs/exemptions' : 'No',
        })),
      },
      {
        name: 'Audit',
        headers: ['createdAt', 'action', 'recordType', 'recordId', 'actorId', 'reason'],
        rows: (workspace?.audit ?? []).map((item: TaxRecord) => ({
          createdAt: new Date(item.createdAt).toISOString(),
          action: item.action,
          recordType: item.recordType,
          recordId: item.recordId,
          actorId: item.actorId,
          reason: item.reason,
        })),
      },
      ]);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'The tax pack could not be exported.';
      setError(message);
      addToast(message, { type: 'error' });
    }
  };

  if (workspace === undefined) return <p className="p-6 text-sm text-slate-500">Loading Tax &amp; Compliance…</p>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold text-slate-900 dark:text-white">Tax &amp; Compliance</h3>
          <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-zinc-400">
            Deterministic calculations use only your explicitly configured, reviewed rules. Missing evidence, mixed treatment and statutory boundary cases stay flagged; no statutory defaults are supplied.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ModeToggle
            mode={taxMode}
            onChange={setTaxMode}
            guidedLabel="Guide me"
            expressLabel="Quick tools"
          />
          {taxMode === 'express' && (
            <>
              <Button variant="secondary" size="sm" onClick={() => downloadCsv(
                'practicepro-tax-ledger.csv',
                buildCsv(exportRows.map((row) => Object.fromEntries(
                  Object.entries(row).map(([key, value]) => [key, protectCsvFormula(value)]),
                )), exportHeaders),
              )}>Export CSV</Button>
              <Button variant="secondary" size="sm" onClick={() => void exportPack()}>Export XLSX pack</Button>
              <Button variant="secondary" size="sm" onClick={() => window.print()}>Print tax summary</Button>
            </>
          )}
        </div>
      </div>

      {taxMode === 'guided' ? (
        <GuidedTaxReview
          firmId={firmId}
          productScope={productScope}
          onExit={() => setTaxMode('express')}
        />
      ) : (
        <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-xs uppercase tracking-wide text-slate-500">Entries in scope</p><p className="mt-1 text-2xl font-bold">{scopedEntries.length}</p></Card>
        <Card className="p-4"><p className="text-xs uppercase tracking-wide text-slate-500">Needs verification</p><p className="mt-1 text-2xl font-bold text-amber-700">{reviewCount}</p></Card>
        <Card className="p-4"><p className="text-xs uppercase tracking-wide text-slate-500">Calculation on review-free entries</p><p className="mt-1 text-2xl font-bold">{koboText(recordedTaxKobo)}</p></Card>
      </div>

      <Card className="border-amber-300 bg-amber-50/70 p-4 text-sm text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
        <strong>Not a statutory return or tax opinion.</strong> The 2025 Acts' rates, thresholds, classifications, reliefs and effective dates are not preloaded. A computed amount is only an arithmetic result from a rule your firm entered and marked reviewed; it does not resolve legal applicability.
      </Card>

      {error && <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}

      {/* ── Guided compliance workflows (owner brief §6, 2026-12-17) ──
          Step-by-step obligation tracking: activate a starter checklist,
          work it through statuses, tick evidence steps, set due dates and
          the responsible person. Every transition is audited; templates
          never seed rates or statutory deadlines. */}
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-base font-bold">Guided compliance workflows</h4>
            <p className="mt-1 max-w-2xl text-xs text-slate-500">
              Work each obligation step by step: gather the records, note what you are waiting for, mark it ready for review, then complete it. Overdue is derived from the due date your firm enters — never from an assumed statutory deadline.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setShowTemplatePicker((v) => !v)}>
            {showTemplatePicker ? 'Close starter checklist picker' : 'Add a compliance workflow'}
          </Button>
        </div>

        {showTemplatePicker && (
          <div className="mt-4 space-y-4">
            <p className="text-xs text-slate-500">{TAX_TEMPLATE_DISCLAIMER}</p>
            {(productScope === 'combined'
              ? (['legal', 'property'] as TaxObligationProduct[])
              : [productScope as TaxObligationProduct]
            ).map((product) => (
              <div key={product}>
                <p className="mb-2 text-2xs font-bold uppercase tracking-wider text-slate-400">
                  {product === 'legal' ? 'Legal practice (Vega)' : 'Property (Atrium)'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {templatesForProduct(product).map((tpl) => (
                    <Button
                      key={tpl.key}
                      variant={newObligation.templateKey === tpl.key ? 'secondary' : 'ghost'}
                      size="sm"
                      onClick={() => applyTemplate(tpl.key)}
                      title={tpl.description}
                    >
                      {tpl.title}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
            <form onSubmit={activateWorkflow} className="grid gap-3 rounded-lg border border-slate-200 p-3 dark:border-zinc-700 sm:grid-cols-2">
              <Input label="Workflow title" value={newObligation.title} onChange={(e) => setNewObligation({ ...newObligation, title: e.target.value })} required placeholder="e.g. VAT on legal fees — FY 2026" />
              <Input label="Period (e.g. FY 2026, Q1 2026)" value={newObligation.periodLabel} onChange={(e) => setNewObligation({ ...newObligation, periodLabel: e.target.value })} placeholder="Your chosen period" />
              <Input label="Due date (your firm's own deadline)" type="date" value={newObligation.dueDate} onChange={(e) => setNewObligation({ ...newObligation, dueDate: e.target.value })} />
              <Input label="Responsible person" value={newObligation.responsiblePerson} onChange={(e) => setNewObligation({ ...newObligation, responsiblePerson: e.target.value })} placeholder="Who owns this workflow" />
              <div className="sm:col-span-2 flex items-center justify-between gap-3">
                <p className="text-2xs text-slate-500">
                  {newObligation.templateKey
                    ? `Starter checklist loaded (${TAX_OBLIGATION_TEMPLATES.find((t) => t.key === newObligation.templateKey)?.checklist.length ?? 0} steps) — you can add more steps later.`
                    : 'Pick a starter checklist above, or add the workflow with a single review step.'}
                </p>
                <Button type="submit" disabled={saving || !newObligation.title.trim()}>Add workflow</Button>
              </div>
            </form>
          </div>
        )}

        <div className="mt-4 space-y-2">
          {scopedObligations.length === 0 && (
            <p className="rounded-lg border border-dashed p-4 text-sm text-slate-500">
              No compliance workflows yet. Add one above — VAT, withholding tax, PAYE, filing readiness, Land Use Charge and more.
            </p>
          )}
          {scopedObligations.map((ob) => {
            const disp = obligationDisplay(ob);
            const expanded = expandedObligation === String(ob.id ?? ob._id);
            const audit = obligationAudit(String(ob.id ?? ob._id));
            return (
              <div key={String(ob.id ?? ob._id)} className="rounded-lg border border-slate-200 dark:border-zinc-700">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start text-left" onClick={() => setExpandedObligation(expanded ? null : String(ob.id ?? ob._id))}>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {ob.title}
                        {ob.periodLabel ? <span className="ml-2 text-xs font-normal text-slate-500">{ob.periodLabel}</span> : null}
                      </span>
                      <span className="mt-0.5 block text-xs font-normal text-slate-500">
                        {ob.product === 'legal' ? 'Vega' : 'Atrium'} · {disp.done}/{disp.total} steps done
                        {ob.dueDate ? ` · due ${ob.dueDate}` : ''}
                        {ob.responsiblePerson ? ` · ${ob.responsiblePerson}` : ''}
                      </span>
                    </span>
                  </Button>
                  <div className="flex items-center gap-2">
                    <Badge tone={disp.tone}>{disp.label}</Badge>
                    {ob.verificationBasis !== 'firm_confirmed' && <Badge tone="warning">Unverified template</Badge>}
                  </div>
                </div>
                {expanded && (
                  <div className="space-y-4 border-t border-slate-200 p-3 dark:border-zinc-700">
                    {/* Step checklist */}
                    <div className="space-y-2">
                      {(ob.checklist ?? []).map((step: TaxRecord) => (
                        <div key={String(step.id)} className="flex items-center justify-between gap-3">
                          <span className={`text-sm ${step.done ? 'text-slate-400 line-through dark:text-zinc-500' : 'text-slate-700 dark:text-zinc-200'}`}>
                            {step.label}
                            {step.done && step.doneAt ? <span className="ml-2 text-2xs text-slate-400">{new Date(step.doneAt).toLocaleDateString()} by {step.doneBy ? 'staff' : ''}</span> : null}
                          </span>
                          <ToggleSwitch
                            label={`Mark "${step.label}" ${step.done ? 'not done' : 'done'}`}
                            checked={!!step.done}
                            disabled={saving}
                            onChange={(next) => void patchObligation(String(ob.id ?? ob._id), { checklistToggle: { stepId: String(step.id), done: next } }, next ? 'Step marked done.' : 'Step reopened.')}
                          />
                        </div>
                      ))}
                    </div>
                    {/* Status + fields */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Select
                        label="Status"
                        value={String(ob.status ?? 'not_started')}
                        disabled={saving}
                        onChange={(e) => void patchObligation(String(ob.id ?? ob._id), { status: e.target.value }, 'Status updated.')}
                        options={OBLIGATION_STATUSES.map((s) => ({ value: s.value, label: s.label }))}
                      />
                      <Input
                        label="Due date"
                        type="date"
                        defaultValue={typeof ob.dueDate === 'string' ? ob.dueDate : ''}
                        disabled={saving}
                        onBlur={(e) => { const v = e.target.value; if (v !== (ob.dueDate ?? '')) void patchObligation(String(ob.id ?? ob._id), { dueDate: v }, 'Due date updated.'); }}
                      />
                      <Input
                        label="Responsible person"
                        defaultValue={String(ob.responsiblePerson ?? '')}
                        disabled={saving}
                        onBlur={(e) => { const v = e.target.value; if (v !== (ob.responsiblePerson ?? '')) void patchObligation(String(ob.id ?? ob._id), { responsiblePerson: v }, 'Responsible person updated.'); }}
                      />
                      <Input
                        label="Period"
                        defaultValue={String(ob.periodLabel ?? '')}
                        disabled={saving}
                        onBlur={(e) => { const v = e.target.value; if (v !== (ob.periodLabel ?? '')) void patchObligation(String(ob.id ?? ob._id), { periodLabel: v }, 'Period updated.'); }}
                      />
                    </div>
                    <Textarea
                      label="Notes and internal comments"
                      defaultValue={String(ob.notes ?? '')}
                      disabled={saving}
                      onBlur={(e) => { const v = e.target.value; if (v !== (ob.notes ?? '')) void patchObligation(String(ob.id ?? ob._id), { notes: v }, 'Notes saved.'); }}
                      placeholder="What is outstanding, who you are waiting on, adviser questions…"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {ob.verificationBasis === 'firm_confirmed' ? (
                        <p className="text-2xs text-emerald-700 dark:text-emerald-400">Applicability confirmed by the firm.</p>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={saving}
                          onClick={() => void patchObligation(String(ob.id ?? ob._id), { confirmApplicability: true }, 'Applicability confirmed — recorded in the audit log.')}
                        >
                          We have confirmed this obligation applies to the firm
                        </Button>
                      )}
                      {typeof ob.completedAt === 'number' && (
                        <p className="text-2xs text-slate-500">Completed {new Date(ob.completedAt).toLocaleDateString()}</p>
                      )}
                    </div>
                    {/* Audit history */}
                    {audit.length > 0 && (
                      <div>
                        <p className="mb-1 text-2xs font-bold uppercase tracking-wider text-slate-400">Audit history</p>
                        <ul className="space-y-1">
                          {audit.slice(0, 8).map((a) => (
                            <li key={String(a._id)} className="text-2xs text-slate-500">
                              {new Date(a.createdAt).toLocaleString()} — {a.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card className="p-4">
          <h4 className="mb-1 text-base font-bold">Tax Profile</h4>
          <p className="mb-4 text-xs text-slate-500">Firm Admin only. Unknown values remain review flags; a saved profile is not a legal determination.</p>
          <form onSubmit={saveProfileForm} className="grid gap-3 sm:grid-cols-2">
            <Input label="Tax ID (TIN)" value={profile.tin} onChange={(e) => setProfile({ ...profile, tin: e.target.value })} placeholder="Enter TIN if known" />
            <Select label="Entity type" value={profile.entityType} onChange={(e) => setProfile({ ...profile, entityType: e.target.value })} placeholder="Select entity type" options={ENTITY_OPTIONS} />
            <Input label="Annual turnover (₦)" value={profile.annualTurnover} onChange={(e) => setProfile({ ...profile, annualTurnover: e.target.value })} inputMode="decimal" placeholder="Exact amount; not a legal threshold" />
            <Select label="Fixed-asset indicator" value={profile.fixedAssetsIndicator} onChange={(e) => setProfile({ ...profile, fixedAssetsIndicator: e.target.value })} options={[{ value: 'unknown', label: 'Unknown — review' }, { value: 'yes', label: 'Assets present' }, { value: 'no', label: 'No assets reported' }]} />
            <Select label="VAT registration" value={profile.vatRegistrationStatus} onChange={(e) => setProfile({ ...profile, vatRegistrationStatus: e.target.value })} options={[{ value: 'unknown', label: 'Unknown — review' }, { value: 'registered', label: 'Registered' }, { value: 'not_registered', label: 'Not registered' }]} />
            <Select label="Tax authority" value={profile.taxAuthority} onChange={(e) => setProfile({ ...profile, taxAuthority: e.target.value })} options={[{ value: 'UNSPECIFIED', label: 'Unspecified — review' }, { value: 'NRS', label: 'NRS' }, { value: 'STATE_IRS', label: 'State IRS' }, { value: 'BOTH', label: 'Both / allocation needs review' }]} />
            <Input label="State (where relevant)" value={profile.stateOfTaxRegistration} onChange={(e) => setProfile({ ...profile, stateOfTaxRegistration: e.target.value })} placeholder="Select or enter state for verification" />
            <Select label="Atrium portfolio role" value={profile.propertyRole} onChange={(e) => setProfile({ ...profile, propertyRole: e.target.value })} options={[{ value: 'unknown', label: 'Unknown — review' }, { value: 'manager', label: 'Property manager / managing agent' }, { value: 'owner', label: 'Property owner / landlord' }, { value: 'hybrid', label: 'Hybrid: owner and manager' }, { value: 'not_applicable', label: 'Not applicable' }]} />
            <div className="sm:col-span-2"><Button type="submit" disabled={saving}>Save profile</Button></div>
          </form>
        </Card>

        <Card className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h4 className="text-base font-bold">Existing Financial Source Records</h4>
              <p className="mt-1 text-xs text-slate-500">Your invoices, expenses, payment proofs, property ledger and trust transactions — grouped by property and record type so nothing is a wall of repeated rows. Amounts are converted to kobo when exact to two decimals; no tax treatment or liability is inferred.</p>
            </div>
            <span className="text-xs text-slate-500">Latest 500 records per source type</span>
          </div>

          {/* 2026-12-17 (owner brief §5.2): search + collapsible groups with
              per-group counts and totals replace the flat per-record scroll.
              Property ledger entries nest property → charge type → records;
              every other source type is one labelled group. */}
          <div className="mt-3">
            <Input
              label="Search source records"
              value={sourceSearch}
              onChange={(e) => setSourceSearch(e.target.value)}
              placeholder="Search by description, property, unit, charge type or reference…"
            />
          </div>

          <div className="mt-3 space-y-2">
            {groupedCandidates.length === 0 && (
              <p className="py-4 text-sm text-slate-500">
                {scopedCandidates.length === 0 ? 'No recent source records in this scope.' : 'No records match that search.'}
              </p>
            )}
            {groupedCandidates.map((group) => {
              const collapsed = collapsedGroups.has(group.key);
              const toggleGroup = () => setCollapsedGroups((prev) => {
                const next = new Set(prev);
                if (next.has(group.key)) next.delete(group.key);
                else next.add(group.key);
                return next;
              });
              const children = (group as any).children as typeof groupedCandidates | undefined;
              return (
                <div key={group.key} className="rounded-lg border border-slate-200 dark:border-zinc-700">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start text-left" onClick={toggleGroup}>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{group.label}</span>
                        <span className="block text-xs font-normal text-slate-500">{group.sublabel}</span>
                      </span>
                    </Button>
                    <span className="text-xs text-slate-400">{collapsed ? 'Expand' : 'Collapse'}</span>
                  </div>
                  {!collapsed && (
                    <div className="space-y-2 border-t border-slate-200 p-3 dark:border-zinc-700">
                      {children && children.length > 0 && (
                        <div className="space-y-2">
                          {children.map((child) => {
                            const childCollapsed = collapsedGroups.has(child.key);
                            const toggleChild = () => setCollapsedGroups((prev) => {
                              const next = new Set(prev);
                              if (next.has(child.key)) next.delete(child.key);
                              else next.add(child.key);
                              return next;
                            });
                            return (
                              <div key={child.key} className="rounded-md bg-slate-50 p-2 dark:bg-zinc-900/60">
                                <div className="flex items-center justify-between gap-2">
                                  <Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start text-left" onClick={toggleChild}>
                                    <span className="min-w-0">
                                      <span className="block truncate text-sm font-semibold">{child.label}</span>
                                      <span className="block text-xs font-normal text-slate-500">{child.sublabel}</span>
                                    </span>
                                  </Button>
                                  <span className="text-2xs text-slate-400">{childCollapsed ? '+' : '−'}</span>
                                </div>
                                {!childCollapsed && (
                                  <div className="mt-2 space-y-2">
                                    {child.rows.map((source) => renderSourceRow(source))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {(!children || children.length === 0) && group.rows.map((source) => renderSourceRow(source))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {productScope !== 'legal' && (
          <Card className="p-4">
            <h4 className="mb-1 text-base font-bold">Property Disposal / CGT Worksheet</h4>
            <p className="mb-4 text-xs text-slate-500">The system computes proceeds less entered costs in integer kobo only. Relief, exemption, valuation basis and statutory applicability are never assumed and remain flagged for review.</p>
            <form onSubmit={saveDisposalForm} className="grid gap-3 md:grid-cols-3">
              <Select label="Property tax role" value={disposalForm.propertyRole} onChange={(e) => setDisposalForm({ ...disposalForm, propertyRole: e.target.value })} options={[{ value: 'owner', label: 'Owner / landlord' }, { value: 'hybrid', label: 'Hybrid portfolio' }, { value: 'manager', label: 'Managing agent' }, { value: 'unknown', label: 'Unknown — review' }]} />
              <Input label="Property record ID" value={disposalForm.sourceRecordId} onChange={(e) => setDisposalForm({ ...disposalForm, sourceRecordId: e.target.value })} placeholder="Existing property ID, required" required />
              <Input label="Unique disposal / document reference" value={disposalForm.externalReference} onChange={(e) => setDisposalForm({ ...disposalForm, externalReference: e.target.value })} required />
              <Input label="Proceeds (₦)" value={disposalForm.proceeds} onChange={(e) => setDisposalForm({ ...disposalForm, proceeds: e.target.value })} inputMode="decimal" required />
              <Input label="Acquisition cost (₦)" value={disposalForm.acquisitionCost} onChange={(e) => setDisposalForm({ ...disposalForm, acquisitionCost: e.target.value })} inputMode="decimal" required />
              <Input label="Improvement costs (₦)" value={disposalForm.improvementCosts} onChange={(e) => setDisposalForm({ ...disposalForm, improvementCosts: e.target.value })} inputMode="decimal" required />
              <Input label="Disposal costs (₦)" value={disposalForm.disposalCosts} onChange={(e) => setDisposalForm({ ...disposalForm, disposalCosts: e.target.value })} inputMode="decimal" required />
              <Input label="Description / evidence note" value={disposalForm.description} onChange={(e) => setDisposalForm({ ...disposalForm, description: e.target.value })} required />
              <div className="self-end"><Button type="submit" disabled={saving}>Save worksheet</Button></div>
            </form>
            <div className="mt-4 space-y-3">
              {(workspace.disposals ?? []).map((item: TaxRecord) => (
                <div key={item._id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-zinc-700">
                  <div className="flex flex-wrap justify-between gap-2"><strong>{item.description}</strong><Badge tone="warning">Rule Check — review reliefs / exemptions</Badge></div>
                  <p className="mt-2">Proceeds {koboText(item.proceedsKobo)} − acquisition {koboText(item.acquisitionCostKobo)} − improvements {koboText(item.improvementCostsKobo)} − disposal {koboText(item.disposalCostsKobo)} = {koboText(item.gainKobo)}</p>
                  <p className="mt-1 text-xs text-slate-500">Property record: {item.sourceRecordId}{item.externalReference ? ` · evidence: ${item.externalReference}` : ''} · role: {item.propertyRole}</p>
                  <Button variant="ghost" size="sm" onClick={() => navigateTo('propertyDetail', item.sourceRecordId)}>Open property</Button>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card className="p-4">
          <h4 className="mb-1 text-base font-bold">Versioned Rule Parameters</h4>
          <p className="mb-4 text-xs text-slate-500">No rates are seeded. Save a source and effective date; only a reviewed, explicit rate can produce an arithmetic result.</p>
          <form onSubmit={saveRuleForm} className="grid gap-3 sm:grid-cols-2">
            <Input label="Rule key" value={ruleForm.ruleKey} onChange={(e) => setRuleForm({ ...ruleForm, ruleKey: e.target.value })} placeholder="e.g. output_vat_service" />
            <Input label="Rule label" value={ruleForm.label} onChange={(e) => setRuleForm({ ...ruleForm, label: e.target.value })} required />
            <Input label="Rate (%)" value={ruleForm.rate} onChange={(e) => setRuleForm({ ...ruleForm, rate: e.target.value })} placeholder="Explicit percentage; up to 2 decimals" inputMode="decimal" required />
            <Input label="Threshold (₦, optional)" value={ruleForm.threshold} onChange={(e) => setRuleForm({ ...ruleForm, threshold: e.target.value })} placeholder="Thresholds must be sourced" inputMode="decimal" />
            <Input label="Source / instrument" value={ruleForm.sourceName} onChange={(e) => setRuleForm({ ...ruleForm, sourceName: e.target.value })} required />
            <Input label="Source reference or URL" value={ruleForm.sourceReference} onChange={(e) => setRuleForm({ ...ruleForm, sourceReference: e.target.value })} required />
            <Input label="Effective from" type="date" value={ruleForm.effectiveFrom} onChange={(e) => setRuleForm({ ...ruleForm, effectiveFrom: e.target.value })} required />
            <Input label="Effective to (optional)" type="date" value={ruleForm.effectiveTo} onChange={(e) => setRuleForm({ ...ruleForm, effectiveTo: e.target.value })} />
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={ruleForm.markVerified} onChange={(e) => setRuleForm({ ...ruleForm, markVerified: e.target.checked })} /> I reviewed this source, rate and effective date</label>
            <div className="sm:col-span-2"><Button type="submit" disabled={saving}>Save rule</Button></div>
          </form>
          <div className="mt-4 space-y-2">
            {(workspace.rules ?? []).map((rule: TaxRecord) => (
              <div key={rule.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-zinc-700">
                <span className="font-semibold">{rule.label ?? rule.key} · {basisPointsToText(rule.rateBasisPoints)}</span>
                <Badge tone={rule.verificationStatus === 'verified' ? 'success' : 'warning'}>{rule.verificationStatus === 'verified' ? 'Reviewed' : 'Needs verification'}</Badge>
                <span className="w-full break-all text-xs text-slate-500">{rule.sourceName} · {rule.sourceReference} · effective {rule.effectiveFrom}{rule.effectiveTo ? ` to ${rule.effectiveTo}` : ''}</span>
              </div>
            ))}
          </div>
        </Card>
      </section>

      <Card className="p-4">
        <h4 className="mb-1 text-base font-bold">Record Tax Evidence</h4>
        <p className="mb-4 text-xs text-slate-500">One immutable record per source/category. Corrections require a new, documented entry; trust/pass-through funds are not automatically treated as earned revenue.</p>
        <form onSubmit={saveEntryForm} className="grid gap-3 md:grid-cols-3">
          <Select label="Product scope" value={entryForm.product} onChange={(e) => setEntryForm({ ...entryForm, product: e.target.value })} options={productScope === 'combined' ? [{ value: 'legal', label: 'Vega — legal practice' }, { value: 'property', label: 'Atrium — property' }] : [{ value: productScope, label: productScope === 'legal' ? 'Vega — legal practice' : 'Atrium — property' }]} />
          <Select label="Entry category" value={entryForm.kind} onChange={(e) => setEntryForm({ ...entryForm, kind: e.target.value })} options={TAX_KIND_OPTIONS} />
          <Select label="Transaction treatment" value={entryForm.treatment} onChange={(e) => setEntryForm({ ...entryForm, treatment: e.target.value })} options={TREATMENT_OPTIONS} />
          <Input label="Amount (₦)" value={entryForm.amount} onChange={(e) => setEntryForm({ ...entryForm, amount: e.target.value })} inputMode="decimal" required />
          <Input label="Transaction date" type="date" value={entryForm.transactionDate} onChange={(e) => setEntryForm({ ...entryForm, transactionDate: e.target.value })} required />
          <Input label="Tax base (₦, if rule applies)" value={entryForm.taxBase} onChange={(e) => setEntryForm({ ...entryForm, taxBase: e.target.value })} inputMode="decimal" />
          <Select label="Rule" value={entryForm.ruleId} onChange={(e) => setEntryForm({ ...entryForm, ruleId: e.target.value })} options={[{ value: '', label: 'No rule selected' }, ...(workspace.rules ?? []).map((rule: TaxRecord) => ({ value: rule.id, label: `${rule.label ?? rule.key} (${basisPointsToText(rule.rateBasisPoints)}, ${rule.verificationStatus})` }))]} />
          <Select label="Source record type" value={entryForm.sourceType} onChange={(e) => setEntryForm({ ...entryForm, sourceType: e.target.value })} options={SOURCE_OPTIONS} />
          <Input label="Source record ID (same firm)" value={entryForm.sourceRecordId} onChange={(e) => setEntryForm({ ...entryForm, sourceRecordId: e.target.value })} placeholder="Internal ID when available" />
          <Input label="Receipt / payment reference" value={entryForm.externalReference} onChange={(e) => setEntryForm({ ...entryForm, externalReference: e.target.value })} placeholder="Paystack or external reference" />
          <Input label="Description / audit reason" value={entryForm.description} onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })} required />
          {entryForm.product === 'property' && <Select label="Property tax role" value={entryForm.propertyRole} onChange={(e) => setEntryForm({ ...entryForm, propertyRole: e.target.value })} options={[{ value: 'unknown', label: 'Unknown — review' }, { value: 'manager', label: 'Manager / agent' }, { value: 'owner', label: 'Owner / landlord' }, { value: 'hybrid', label: 'Hybrid portfolio' }]} />}
          <Select label="Counterparty TIN confirmed" value={entryForm.tinPresent} onChange={(e) => setEntryForm({ ...entryForm, tinPresent: e.target.value })} options={[{ value: 'unknown', label: 'Unknown' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
          {(entryForm.kind === 'wht_credit' || entryForm.kind === 'input_vat_credit') && <Select label={entryForm.kind === 'wht_credit' ? 'WHT credit documentation' : 'Input VAT invoice / tax evidence'} value={entryForm.creditDocumentationPresent} onChange={(e) => setEntryForm({ ...entryForm, creditDocumentationPresent: e.target.value })} options={[{ value: 'unknown', label: 'Unknown' }, { value: 'yes', label: 'Provided' }, { value: 'no', label: 'Missing' }]} />}
          {entryForm.treatment === 'mixed' && <Select label="Mixed lines itemized separately" value={entryForm.mixedLinesSeparated} onChange={(e) => setEntryForm({ ...entryForm, mixedLinesSeparated: e.target.value })} options={[{ value: 'no', label: 'No — needs review' }, { value: 'yes', label: 'Yes — separate lines recorded' }]} />}
          {entryForm.kind === 'gross_inflow' && <Select label="Trust / revenue nature" value={entryForm.trustNature} onChange={(e) => setEntryForm({ ...entryForm, trustNature: e.target.value })} options={[{ value: 'unknown', label: 'Unknown — review' }, { value: 'client_funds', label: 'Client funds / escrow' }, { value: 'earned_firm_revenue', label: 'Earned firm revenue' }, { value: 'not_applicable', label: 'Not applicable' }]} />}
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={entryForm.boundaryOrClassificationNeedsReview} onChange={(e) => setEntryForm({ ...entryForm, boundaryOrClassificationNeedsReview: e.target.checked })} /> Boundary / classification / relief needs review</label>
          <div className="md:col-span-3"><Button type="submit" disabled={saving}>Record evidence</Button></div>
        </form>
      </Card>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2"><h4 className="text-base font-bold">Source-linked tax ledger</h4><span className="text-xs text-slate-500">Up to 2,000 most recent entries</span></div>
        {scopedEntries.map((entry: TaxRecord) => {
          const flat = flattenEntry(entry);
          const assessment = entry.assessment ?? {};
          const openSource = () => {
            if (entry.sourceType === 'invoice' || entry.sourceType === 'receipt') navigateTo('invoiceDetail', entry.sourceRecordId);
            else if (entry.sourceType === 'property') navigateTo('propertyDetail', entry.sourceRecordId);
            else navigateTo('billing', null, { billingTab: entry.sourceType === 'service_charge' ? 'revenue' : entry.sourceType === 'trust_transaction' ? 'trust' : 'payments' });
          };
          return (
            <Card key={entry._id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{entry.description}</p>
                  <p className="text-xs text-slate-500">{entry.product === 'legal' ? 'Vega' : 'Atrium'} · {entry.kind} · {new Date(entry.createdAt).toLocaleString()}</p>
                </div>
                <Badge tone={assessment.status === 'ready' ? 'success' : 'warning'}>{assessment.status === 'ready' ? 'Ready' : 'Needs Verification / Rule Check'}</Badge>
              </div>
              <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                <p>Amount: <strong>{koboText(entry.amountKobo)}</strong></p>
                <p>Tax base: <strong>{koboText(entry.taxBaseKobo)}</strong></p>
                <p>Calculated tax: <strong>{koboText(assessment.taxAmountKobo ?? entry.taxAmountKobo)}</strong></p>
                <p>Classification: <strong>{entry.treatment}</strong></p>
                <p>Source: <strong>{entry.sourceType ?? 'not specified'} · {entry.sourceRecordId ?? entry.externalReference ?? 'missing'}</strong></p>
                {entry.externalReference && <p>External receipt/payment ref: <strong>{entry.externalReference}</strong></p>}
              </div>
              {entry.sourceRecordId && <Button variant="ghost" size="sm" onClick={openSource}>Open source record</Button>}
              {(assessment.reviewFlags ?? []).length > 0 && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-amber-800 dark:text-amber-300">
                  {assessment.reviewFlags.map((flag: TaxRecord) => <li key={flag.code}>{flag.message}</li>)}
                </ul>
              )}
              {entry.evidenceReferences?.map((evidence: TaxRecord, index: number) => (
                <p key={index} className="mt-2 text-xs text-slate-500">{evidence.sourceType}: {evidence.reference ?? evidence.sourceRecordId ?? evidence.description ?? 'supporting evidence'}</p>
              ))}
              <span className="sr-only">{String(flat.reviewFlags ?? '')}</span>
            </Card>
          );
        })}
        {scopedEntries.length === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-slate-500">No tax entries recorded for this scope. Existing invoices and property receipts are not automatically classified as taxable.</p>}
      </section>

      <div className="hidden print:block">
        <h1>PracticePro — Tax &amp; Compliance summary</h1>
        <p>Exported {new Date().toISOString()} · Scope: {productScope} · All monetary source values are integer kobo.</p>
        <p>Review flags: {reviewCount} · No statutory liability is inferred from unreviewed rules.</p>
        <Table density="compact"><TableHeader><TableRow>{exportHeaders.map((header) => <TableHead key={header}>{header}</TableHead>)}</TableRow></TableHeader><TableBody>
          {exportRows.map((row, index) => <TableRow key={index}>{exportHeaders.map((header) => <TableCell key={header}>{String(row[header] ?? '')}</TableCell>)}</TableRow>)}
        </TableBody></Table>
        <h2>Property disposal worksheets — all require review</h2>
        <Table density="compact"><TableHeader><TableRow><TableHead>Description</TableHead><TableHead>Property</TableHead><TableHead>Proceeds (kobo)</TableHead><TableHead>Acquisition (kobo)</TableHead><TableHead>Improvements (kobo)</TableHead><TableHead>Disposal (kobo)</TableHead><TableHead>Gain / loss (kobo)</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>
          {(workspace.disposals ?? []).map((item: TaxRecord) => <TableRow key={item._id}><TableCell>{item.description}</TableCell><TableCell>{item.sourceRecordId}</TableCell><TableCell>{item.proceedsKobo}</TableCell><TableCell>{item.acquisitionCostKobo}</TableCell><TableCell>{item.improvementCostsKobo}</TableCell><TableCell>{item.disposalCostsKobo}</TableCell><TableCell>{item.gainKobo}</TableCell><TableCell>Needs review</TableCell></TableRow>)}
        </TableBody></Table>
      </div>
        </>
      )}
    </div>
  );
};

export default TaxComplianceConsole;
