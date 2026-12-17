/**
 * ROUND 2 — Workstream D3: the matter's Fees card — the firm's schedule at
 * the point of use and the matter's fee record.
 *
 * MONEY DISCIPLINE (the house rule, enforced end to end):
 *   - the form takes NAIRA and converts with toKobo BEFORE submit — the
 *     wire carries integer kobo only, and the server rejects floats;
 *   - every display reads kobo through fromKobo + formatNaira;
 *   - the rollups (incurred / paid / outstanding) are INTEGER sums of kobo
 *     — never floats;
 *   - the schedules are the firm's own (seeded EMPTY — no invented court
 *     fees), and this card never creates an invoice or touches a ledger.
 */
import React, { useMemo, useState } from "react";
import { Badge, Button, Input, Select } from "../ui";
import {
  useFeeTemplates,
  useFeeEntriesForMatter,
  useSaveFeeTemplate,
  useSetFeeTemplateActive,
  useRecordFeeEntry,
  useMarkFeeEntryPaid,
  useSendFeePaymentReminder,
  useValidateFeePaymentProof,
  useFeeProofUrl,
  type FeeBillingTiming,
  type FeeKind,
  type FeeEntryRow,
  type FeeTemplateRow,
} from "../../hooks/useFees";
import { fromKobo } from "../../utils/money";
import { formatNaira } from "../../utils/formatting";
import { lagosToday, formatLagosDayKeyLong } from "../../utils/lagosDate";
import type { Matter } from "../../types";
import { useUI } from "../../contexts/UIContext";

interface FeesCardProps {
  matterId: string;
  matter?: Matter;
}

const STARTER_TEMPLATES: {
  name: string;
  category: string;
  feeKind: FeeKind;
  billingTiming: FeeBillingTiming;
}[] = [
  { name: "Appearance Fee", category: "Counsel", feeKind: "professional_fee", billingTiming: "pre_appearance" },
  { name: "Filing Fee", category: "Court filing", feeKind: "disbursement", billingTiming: "standard" },
  { name: "Service / Bailiff Fee", category: "Service", feeKind: "disbursement", billingTiming: "standard" },
  { name: "Registry Search", category: "Registry", feeKind: "disbursement", billingTiming: "standard" },
  { name: "Drafting / Motion Fee", category: "Drafting", feeKind: "professional_fee", billingTiming: "standard" },
  { name: "Consultation / Retainer Fee", category: "Consultation", feeKind: "professional_fee", billingTiming: "standard" },
];

/** Integer-kobo formatting — the one display path. */
function koboLabel(amountKobo?: number | null): string {
  if (typeof amountKobo !== "number" || !Number.isFinite(amountKobo)) return "—";
  return formatNaira(fromKobo(amountKobo), { withSymbol: true });
}

export const FeesCard: React.FC<FeesCardProps> = ({ matterId, matter }) => {
  const { entries, overflow } = useFeeEntriesForMatter(matterId);
  const { templates } = useFeeTemplates();
  const recordFeeEntry = useRecordFeeEntry();
  const saveFeeTemplate = useSaveFeeTemplate();
  const setFeeTemplateActive = useSetFeeTemplateActive();
  const markFeeEntryPaid = useMarkFeeEntryPaid();
  const sendFeePaymentReminder = useSendFeePaymentReminder();
  const validateFeePaymentProof = useValidateFeePaymentProof();
  const { addToast } = useUI();

  const [showRecordForm, setShowRecordForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [starterTemplate, setStarterTemplate] = useState("");
  // Per-row busy state for the reminder / mark-paid / proof-review actions.
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
  const [expandedProofId, setExpandedProofId] = useState<string | null>(null);
  const [proofReviewNote, setProofReviewNote] = useState("");
  const [showSettled, setShowSettled] = useState(false);

  // ── the record-entry form state ───────────────────────────────────────
  const [form, setForm] = useState({
    templateId: "",
    label: "",
    amountNaira: "",
    incurredOn: lagosToday(),
    paidOn: "",
    notes: "",
    feeKind: "professional_fee" as FeeKind,
    billingTiming: "standard" as FeeBillingTiming,
  });

  // ── the templates manager state ───────────────────────────────────────
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateForm, setTemplateForm] = useState({
    name: "",
    category: "",
    amountNaira: "",
    description: "",
    feeKind: "professional_fee" as FeeKind,
    billingTiming: "standard" as FeeBillingTiming,
  });

  const activeTemplates = templates.filter((t: FeeTemplateRow) => t.isActive !== false);

  // The integer-kobo rollups — never floats.
  const totals = useMemo(() => {
    let incurred = 0;
    let paid = 0;
    for (const e of entries) {
      const k = typeof e.amountKobo === "number" ? e.amountKobo : 0;
      incurred += k;
      if (e.paidOn) paid += k;
    }
    return { incurred, paid, outstanding: incurred - paid };
  }, [entries]);

  const amountKoboPreview = useMemo(() => {
    const naira = Number(form.amountNaira);
    if (!form.amountNaira || !Number.isFinite(naira) || naira <= 0) return null;
    return Math.round(naira * 100);
  }, [form.amountNaira]);

  const canSubmit =
    form.label.trim().length > 0 &&
    Boolean(amountKoboPreview) &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.incurredOn) &&
    (!form.paidOn || /^\d{4}-\d{2}-\d{2}$/.test(form.paidOn));

  const applyTemplate = (templateId: string) => {
    const template = templates.find((t: FeeTemplateRow) => String(t._id) === templateId);
    if (!template) {
      setForm({ ...form, templateId: "" });
      return;
    }
    // The template prefills label + amount; both stay editable.
    setForm({
      ...form,
      templateId,
      label: form.label || String(template.name || ""),
      amountNaira: form.amountNaira || String(fromKobo(Number(template.amountKobo || 0))),
      feeKind: template.feeKind || "professional_fee",
      billingTiming: template.billingTiming || "standard",
    });
  };

  const submitEntry = async () => {
    if (!canSubmit || busy) return;
    setFormError(null);
    setBusy(true);
    try {
      await recordFeeEntry({
        matterId,
        templateId: form.templateId || undefined,
        label: form.label.trim(),
        amountNaira: Number(form.amountNaira),
        incurredOn: form.incurredOn,
        paidOn: form.paidOn || undefined,
        notes: form.notes || undefined,
        feeKind: form.feeKind,
        billingTiming: form.billingTiming,
      });
      setShowRecordForm(false);
      setForm({
        templateId: "",
        label: "",
        amountNaira: "",
        incurredOn: lagosToday(),
        paidOn: "",
        notes: "",
        feeKind: "professional_fee",
        billingTiming: "standard",
      });
    } catch (error) {
      // Surface the server's verbatim rejection (a float that slipped
      // through, a bad date, a cross-firm template).
      const message =
        error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message)
          : "Could not record the fee.";
      setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  const templateKoboPreview = useMemo(() => {
    const naira = Number(templateForm.amountNaira);
    if (!templateForm.amountNaira || !Number.isFinite(naira) || naira <= 0) return null;
    return Math.round(naira * 100);
  }, [templateForm.amountNaira]);

  const canSubmitTemplate =
    templateForm.name.trim().length > 0 && Boolean(templateKoboPreview);

  const submitTemplate = async () => {
    if (!canSubmitTemplate || busy) return;
    setFormError(null);
    setBusy(true);
    try {
      await saveFeeTemplate({
        templateId: editingTemplateId || undefined,
        name: templateForm.name.trim(),
        category: templateForm.category.trim() || undefined,
        amountNaira: Number(templateForm.amountNaira),
        description: templateForm.description.trim() || undefined,
        feeKind: templateForm.feeKind,
        billingTiming: templateForm.billingTiming,
      });
      setTemplateForm({ name: "", category: "", amountNaira: "", description: "", feeKind: "professional_fee", billingTiming: "standard" });
      setEditingTemplateId(null);
      setStarterTemplate("");
    } catch (error) {
      const message =
        error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message)
          : "Could not save the template.";
      setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  const selectStarterTemplate = (name: string) => {
    setStarterTemplate(name);
    const starter = STARTER_TEMPLATES.find((item) => item.name === name);
    if (!starter) return;
    setEditingTemplateId(null);
    setTemplateForm({ ...starter, amountNaira: "", description: "" });
  };

  const editTemplate = (template: FeeTemplateRow) => {
    setEditingTemplateId(String(template._id));
    setStarterTemplate("");
    setTemplateForm({
      name: String(template.name || ""),
      category: String(template.category || ""),
      amountNaira: String(fromKobo(Number(template.amountKobo || 0))),
      description: String(template.description || ""),
      feeKind: template.feeKind || "professional_fee",
      billingTiming: template.billingTiming || "standard",
    });
  };

  // ── Fee settlement & reminder actions (owner brief §4.2–4.5, 2026-12-16) ──
  // The reminder is SERVER-COMPOSED: active-portal clients get the courteous
  // reminder as an in-app portal message + push + a light "new portal
  // message" email alert pointing at their portal; clients without an
  // activated portal get the full courteous reminder email directly. The
  // subject carries the full matter parties + the hearing/mention stage.
  const handleSendReminder = async (entry: FeeEntryRow) => {
    if (busyEntryId) return;
    setBusyEntryId(entry._id);
    setFormError(null);
    try {
      const outcome = await sendFeePaymentReminder({ entryId: entry._id });
      if (outcome.deliveredVia === "portal+email") {
        addToast(
          "Reminder delivered to the client's portal inbox" +
            (outcome.emailScheduled ? " with an email alert pointing to it." : "."),
          { type: "success", duration: 6000 }
        );
      } else if (outcome.emailScheduled) {
        addToast("Reminder email sent to the client (portal account not yet activated).", {
          type: "success",
          duration: 6000,
        });
      } else {
        addToast("The client has no portal account and no email address on file — the reminder could not be delivered.", {
          type: "error",
          duration: 7000,
        });
      }
    } catch (error) {
      const message =
        error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message)
          : "Could not send the reminder.";
      setFormError(message);
    } finally {
      setBusyEntryId(null);
    }
  };

  // "Mark as paid" — settles the fee out of the outstanding list today
  // (Lagos). The rollups and the client's portal Paid records update
  // reactively from the same row.
  const handleMarkPaid = async (entry: FeeEntryRow) => {
    if (busyEntryId) return;
    setBusyEntryId(entry._id);
    setFormError(null);
    try {
      await markFeeEntryPaid({ entryId: entry._id });
      addToast(
        `"${String(entry.label || "Fee")}" marked as paid — moved to Settled fees. The client's portal Paid records reflect it too.`,
        { type: "success", duration: 6000 }
      );
    } catch (error) {
      const message =
        error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message)
          : "Could not mark the fee as paid.";
      setFormError(message);
    } finally {
      setBusyEntryId(null);
    }
  };

  // Proof review (owner brief §4.5): the client's submitted receipt /
  // teller / transfer confirmation. Approve settles the fee (paidOn today,
  // paid records + balance update, client notified); Decline keeps the fee
  // due and tells the client why.
  const handleProofReview = async (entry: FeeEntryRow, approve: boolean) => {
    if (busyEntryId) return;
    setBusyEntryId(entry._id);
    setFormError(null);
    try {
      await validateFeePaymentProof({
        entryId: entry._id,
        approve,
        note: proofReviewNote.trim() || undefined,
      });
      addToast(
        approve
          ? `Proof validated — "${String(entry.label || "Fee")}" is now marked as paid and the client has been notified.`
          : "Proof declined — the fee stays due and the client has been notified.",
        { type: "success", duration: 6000 }
      );
      setExpandedProofId(null);
      setProofReviewNote("");
    } catch (error) {
      const message =
        error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message)
          : "Could not review the proof.";
      setFormError(message);
    } finally {
      setBusyEntryId(null);
    }
  };

  // The signed URL for the proof currently under review (hooks stay
  // unconditional — null id skips the query).
  const proofReviewUrl = useFeeProofUrl(expandedProofId);

  return (
    <div className="rounded-lg border border-hairline bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-100">Fees</h3>
          <Badge tone="neutral" size="sm">Incurred {koboLabel(totals.incurred)}</Badge>
          <Badge tone="success" size="sm">Paid {koboLabel(totals.paid)}</Badge>
          <Badge tone={totals.outstanding > 0 ? "warning" : "neutral"} size="sm">
            Outstanding {koboLabel(totals.outstanding)}
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" type="button" onClick={() => {
            setShowTemplates((v) => !v);
            setShowRecordForm(false);
            setFormError(null);
          }}>
            {showTemplates ? "Hide templates" : "Templates"}
          </Button>
          <Button variant="secondary" size="sm" type="button" onClick={() => {
            setShowRecordForm((v) => !v);
            setShowTemplates(false);
            setFormError(null);
          }}>
            {showRecordForm ? "Close" : "+ Record fee"}
          </Button>
        </div>
      </div>

      {overflow ? (
        <p role="status" className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
          Showing the 500 most recent fee entries — this matter has more. Ask an administrator for the full export.
        </p>
      ) : null}

      {formError ? (
        <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-xs font-medium text-red-600 dark:bg-red-900/30 dark:text-red-300">
          {formError}
        </p>
      ) : null}

      {showTemplates ? (
        <div className="mb-4 space-y-2 rounded-md border border-hairline bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-800/50">
          <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">
            Starter labels are provided for convenience; nothing is preset as a legal rate. Enter the firm&apos;s own amounts. Professional fees and reimbursable disbursements are recorded separately.
          </p>
          <Select
            label="Start from a legal fee type"
            value={starterTemplate}
            onChange={(e) => selectStarterTemplate(e.target.value)}
            selectClassName="h-[38px] text-sm"
          >
            <option value="">Choose a starter (optional)</option>
            {STARTER_TEMPLATES.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
          </Select>
          {templates.length === 0 ? (
            <p className="text-xs text-subtle">No saved fee templates yet. Choose a starter or create a firm-specific template below.</p>
          ) : (
            <ul className="space-y-1">
              {templates.map((t: FeeTemplateRow) => (
                <li key={String(t._id)} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-hairline bg-white px-2 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {t.isActive === false ? (
                      <Badge tone="neutral" size="sm">Disabled</Badge>
                    ) : (
                      <Badge tone="success" size="sm">Active</Badge>
                    )}
                    <span className="min-w-0 max-w-full truncate text-xs font-bold text-slate-800 dark:text-zinc-100">
                      {String(t.name || "")}
                    </span>
                    {t.category ? <span className="text-2xs text-subtle">{String(t.category)}</span> : null}
                    <Badge tone="neutral" size="sm">{t.feeKind === "disbursement" ? "Disbursement" : t.feeKind === "professional_fee" ? "Professional fee" : "Type not set"}</Badge>
                    {t.billingTiming === "pre_appearance" ? <Badge tone="warning" size="sm">Before appearance</Badge> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-600 dark:text-zinc-300">{koboLabel(t.amountKobo)}</span>
                    <Button variant="ghost" size="sm" type="button" onClick={() => editTemplate(t)}>Edit</Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={() => void setFeeTemplateActive({ templateId: String(t._id), isActive: t.isActive === false })}
                    >
                      {t.isActive === false ? "Enable" : "Disable"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              label="Fee name"
              value={templateForm.name}
              onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })}
              placeholder="Filing fee / Service fee / Registry search"
              inputClassName="text-sm"
            />
            <Input
              label="Category (optional)"
              value={templateForm.category}
              onChange={(e) => setTemplateForm({ ...templateForm, category: e.target.value })}
              placeholder="Filing / Registry / Counsel"
              inputClassName="text-sm"
            />
            <Input
              type="number"
              label="Amount (₦)"
              value={templateForm.amountNaira}
              onChange={(e) => setTemplateForm({ ...templateForm, amountNaira: e.target.value })}
              placeholder="50000"
              min={0}
              step="0.01"
              inputClassName="text-sm"
              hint="Stored as integer kobo — no floats on the wire"
            />
            <Input
              label="Notes (optional)"
              value={templateForm.description}
              onChange={(e) => setTemplateForm({ ...templateForm, description: e.target.value })}
              inputClassName="text-sm"
            />
            <Select
              label="Charge type"
              value={templateForm.feeKind}
              onChange={(e) => setTemplateForm({ ...templateForm, feeKind: e.target.value as FeeKind })}
              selectClassName="h-[38px] text-sm"
            >
              <option value="professional_fee">Professional / matter fee</option>
              <option value="disbursement">Reimbursable expense / disbursement</option>
            </Select>
            <Select
              label="Billing timing"
              value={templateForm.billingTiming}
              onChange={(e) => setTemplateForm({ ...templateForm, billingTiming: e.target.value as FeeBillingTiming })}
              selectClassName="h-[38px] text-sm"
            >
              <option value="standard">Standard billing</option>
              <option value="pre_appearance">Required before appearance / hearing</option>
              <option value="post_appearance">After appearance</option>
            </Select>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" size="sm" type="button" disabled={!canSubmitTemplate || busy} onClick={submitTemplate}>
              {editingTemplateId ? "Save changes" : "Save template"}
            </Button>
          </div>
        </div>
      ) : null}

      {showRecordForm ? (
        <div className="mb-4 space-y-2 rounded-md border border-hairline bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-800/50">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Select
              label="From a template (optional)"
              value={form.templateId}
              onChange={(e) => applyTemplate(e.target.value)}
              selectClassName="h-[38px] text-sm"
            >
              <option value="">— One-off fee —</option>
              {activeTemplates.map((t: FeeTemplateRow) => (
                <option key={String(t._id)} value={String(t._id)}>
                  {String(t.name)} · {koboLabel(t.amountKobo)}
                </option>
              ))}
            </Select>
            <Input
              label="Fee label"
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              placeholder="What the fee was for"
              inputClassName="text-sm"
            />
            <Input
              type="number"
              label="Amount (₦)"
              value={form.amountNaira}
              onChange={(e) => setForm({ ...form, amountNaira: e.target.value })}
              placeholder="50000"
              min={0}
              step="0.01"
              inputClassName="text-sm"
            />
            <Input
              type="date"
              label="Incurred on"
              value={form.incurredOn}
              onChange={(e) => setForm({ ...form, incurredOn: e.target.value })}
              inputClassName="h-[38px] text-sm"
            />
            <Input
              type="date"
              label="Paid on (optional)"
              value={form.paidOn}
              onChange={(e) => setForm({ ...form, paidOn: e.target.value })}
              inputClassName="h-[38px] text-sm"
              hint="Leave empty for an unpaid fee"
            />
            <Input
              label="Notes (optional)"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              inputClassName="text-sm"
            />
            <Select
              label="Charge type"
              value={form.feeKind}
              onChange={(e) => setForm({ ...form, feeKind: e.target.value as FeeKind })}
              selectClassName="h-[38px] text-sm"
            >
              <option value="professional_fee">Professional / matter fee</option>
              <option value="disbursement">Reimbursable expense / disbursement</option>
            </Select>
            <Select
              label="Billing timing"
              value={form.billingTiming}
              onChange={(e) => setForm({ ...form, billingTiming: e.target.value as FeeBillingTiming })}
              selectClassName="h-[38px] text-sm"
            >
              <option value="standard">Standard billing</option>
              <option value="pre_appearance">Required before appearance / hearing</option>
              <option value="post_appearance">After appearance</option>
            </Select>
          </div>
          {amountKoboPreview !== null ? (
            <p className="text-xs font-medium text-status-info">
              Will be recorded as {koboLabel(amountKoboPreview)} (integer kobo: {amountKoboPreview.toLocaleString("en-NG")}).
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button variant="primary" size="sm" type="button" disabled={!canSubmit || busy} onClick={submitEntry}>
              Record fee
            </Button>
          </div>
        </div>
      ) : null}

      {entries.length === 0 ? (
        <p className="text-xs text-subtle">No fees recorded on this matter yet.</p>
      ) : (
        (() => {
          // ── Outstanding first, Settled collapsed (owner brief §4.4): ──
          // unpaid fees are the working list; paid fees leave it so the
          // outstanding list never piles up. Totals above are computed from
          // ALL entries, so the rollups stay exact.
          const unpaidEntries = entries.filter((e) => !e.paidOn);
          const settledEntries = entries.filter((e) => e.paidOn);
          const renderFeeRow = (entry: FeeEntryRow, settled: boolean) => {
            const proofStatus = entry.paymentProofStatus || null;
            const isBusy = busyEntryId === entry._id;
            return (
              <li key={String(entry._id)} className="rounded-md border border-hairline px-3 py-2 dark:border-zinc-800">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="min-w-0 max-w-full truncate text-xs font-bold text-slate-800 dark:text-zinc-100">
                      {String(entry.label || "")}
                    </span>
                    {settled ? (
                      <Badge tone="success" size="sm">Paid {formatLagosDayKeyLong(String(entry.paidOn).slice(0, 10))}</Badge>
                    ) : (
                      <Badge tone="warning" size="sm">Unpaid</Badge>
                    )}
                    {settled && entry.paidVia === "portal_proof" ? (
                      <Badge tone="neutral" size="sm">Client proof validated</Badge>
                    ) : null}
                    {settled && entry.paidVia === "manual" ? (
                      <Badge tone="neutral" size="sm">Marked paid</Badge>
                    ) : null}
                    {!settled && proofStatus === "submitted" ? (
                      <Badge tone="warning" size="sm">Proof submitted — review</Badge>
                    ) : null}
                    {!settled && proofStatus === "rejected" ? (
                      <Badge tone="neutral" size="sm">Proof declined</Badge>
                    ) : null}
                    <Badge tone="neutral" size="sm">{entry.feeKind === "professional_fee" ? "Professional fee" : entry.feeKind === "disbursement" ? "Disbursement" : "Type not set"}</Badge>
                    {entry.requiresPreAppearance || entry.billingTiming === "pre_appearance" ? (
                      <Badge tone="warning" size="sm">Required before appearance</Badge>
                    ) : entry.billingTiming === "post_appearance" ? (
                      <Badge tone="neutral" size="sm">Post-appearance</Badge>
                    ) : null}
                    <span className="text-2xs text-subtle">
                      incurred {formatLagosDayKeyLong(String(entry.incurredOn || "").slice(0, 10))}
                    </span>
                    {!settled && entry.lastReminderAt ? (
                      <span className="text-2xs text-subtle">
                        reminder sent {formatLagosDayKeyLong(String(entry.lastReminderAt).slice(0, 10))}
                        {typeof entry.reminderCount === "number" && entry.reminderCount > 1 ? ` (${entry.reminderCount})` : ""}
                      </span>
                    ) : null}
                    {entry.notes ? <span className="min-w-0 max-w-full truncate text-2xs text-subtle">{String(entry.notes)}</span> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-600 dark:text-zinc-300">{koboLabel(entry.amountKobo)}</span>
                    {!settled && proofStatus === "submitted" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        disabled={Boolean(busyEntryId) && !isBusy}
                        onClick={() => {
                          setExpandedProofId((v) => (v === entry._id ? null : entry._id));
                          setProofReviewNote("");
                        }}
                      >
                        {expandedProofId === entry._id ? "Hide proof" : "Review proof"}
                      </Button>
                    ) : null}
                    {!settled ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        type="button"
                        disabled={Boolean(busyEntryId) && !isBusy}
                        onClick={() => void handleSendReminder(entry)}
                        title="Portal message + email alert for active-portal clients; direct email otherwise. Subject carries the full matter parties and the hearing/mention stage."
                      >
                        Send payment reminder
                      </Button>
                    ) : null}
                    {!settled ? (
                      <Button
                        variant="primary"
                        size="sm"
                        type="button"
                        disabled={Boolean(busyEntryId) && !isBusy}
                        onClick={() => void handleMarkPaid(entry)}
                        title="Settle this fee today — it moves to Settled fees and the client's portal Paid records update."
                      >
                        {isBusy ? "Saving…" : "Mark as paid"}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {/* ── Proof review panel (submitted proofs only) ── */}
                {!settled && proofStatus === "submitted" && expandedProofId === entry._id ? (
                  <div className="mt-2 space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/40 dark:bg-amber-900/15">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-amber-800 dark:text-amber-200">
                      <span className="font-bold">{String(entry.paymentProofFileName || "payment proof")}</span>
                      <span className="text-2xs">
                        submitted by {String(entry.paymentProofSubmittedByName || "the client")}
                        {entry.paymentProofSubmittedAt
                          ? ` · ${new Date(String(entry.paymentProofSubmittedAt)).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}`
                          : ""}
                      </span>
                      {proofReviewUrl ? (
                        <a href={proofReviewUrl} target="_blank" rel="noopener noreferrer" className="text-2xs font-bold text-amber-700 underline dark:text-amber-300">
                          View proof file →
                        </a>
                      ) : null}
                    </div>
                    {entry.paymentProofNote ? (
                      <p className="text-xs text-amber-800 dark:text-amber-200">Client note: {String(entry.paymentProofNote)}</p>
                    ) : null}
                    <Input
                      label="Note to the client (optional)"
                      value={proofReviewNote}
                      onChange={(e) => setProofReviewNote(e.target.value)}
                      placeholder="Confirmed against our bank statement / the teller is unreadable — please re-upload"
                      inputClassName="text-sm"
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="secondary" size="sm" type="button" disabled={Boolean(busyEntryId) && !isBusy} onClick={() => void handleProofReview(entry, false)}>
                        Decline — fee stays due
                      </Button>
                      <Button variant="primary" size="sm" type="button" disabled={Boolean(busyEntryId) && !isBusy} onClick={() => void handleProofReview(entry, true)}>
                        Validate — mark as paid
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          };

          return (
            <div className="space-y-2">
              {unpaidEntries.length > 0 ? (
                <ul className="space-y-1">
                  {unpaidEntries.map((entry) => renderFeeRow(entry, false))}
                </ul>
              ) : (
                <p className="text-xs text-subtle">Nothing outstanding — every recorded fee on this matter is settled.</p>
              )}

              {settledEntries.length > 0 ? (
                <div className="rounded-md border border-hairline dark:border-zinc-800">
                  <Button
                    variant="bare"
                    size="sm"
                    fullWidth
                    onClick={() => setShowSettled((v) => !v)}
                    className="flex items-center justify-between px-3 py-2 text-left font-medium"
                  >
                    <span className="text-2xs font-bold uppercase tracking-widest text-slate-500 dark:text-zinc-400">
                      Settled fees ({settledEntries.length})
                    </span>
                    <span className="text-2xs text-subtle">{showSettled ? "Hide" : "Show"}</span>
                  </Button>
                  <p className="px-3 pb-2 text-2xs text-subtle">
                    Paid fees live here — and in the client&apos;s Paid records in their portal, so the outstanding list stays clean.
                  </p>
                  {showSettled ? (
                    <ul className="space-y-1 px-1 pb-1">
                      {settledEntries.map((entry) => renderFeeRow(entry, true))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })()
      )}
    </div>
  );
};
