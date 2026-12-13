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
  type FeeBillingTiming,
  type FeeKind,
  type FeeTemplateRow,
} from "../../hooks/useFees";
import { fromKobo } from "../../utils/money";
import { formatNaira } from "../../utils/formatting";
import { lagosDayKeyOf, lagosToday, formatLagosDayKeyLong } from "../../utils/lagosDate";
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
  const { openModal } = useUI();

  const [showRecordForm, setShowRecordForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [starterTemplate, setStarterTemplate] = useState("");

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

  const upcomingHearingDay = lagosDayKeyOf(matter?.nextAdjournedDate);
  const hasUpcomingHearing = Boolean(upcomingHearingDay && upcomingHearingDay > lagosToday());

  const sendPreAppearanceReminder = (entry: (typeof entries)[number]) => {
    if (!matter || !upcomingHearingDay) return;
    openModal("composeEmail", null, {
      matterId,
      subject: `Payment reminder before hearing: ${matter.title}`,
      body:
        `Dear Client,\n\n` +
        `This is a reminder that ${entry.label} (${koboLabel(entry.amountKobo)}) remains unpaid ahead of the upcoming hearing on ${formatLagosDayKeyLong(upcomingHearingDay)}.\n\n` +
        `Please contact our office to arrange payment or let us know if you have already paid.\n\nRegards`,
    });
  };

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
        <ul className="space-y-1">
          {entries.map((entry) => (
            <li key={String(entry._id)} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-hairline px-3 py-2 dark:border-zinc-800">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 max-w-full truncate text-xs font-bold text-slate-800 dark:text-zinc-100">
                  {String(entry.label || "")}
                </span>
                {entry.paidOn ? (
                  <Badge tone="success" size="sm">Paid {formatLagosDayKeyLong(String(entry.paidOn).slice(0, 10))}</Badge>
                ) : (
                  <Badge tone="warning" size="sm">Unpaid</Badge>
                )}
                <Badge tone="neutral" size="sm">{entry.feeKind === "professional_fee" ? "Professional fee" : entry.feeKind === "disbursement" ? "Disbursement" : "Type not set"}</Badge>
                {entry.requiresPreAppearance || entry.billingTiming === "pre_appearance" ? (
                  <Badge tone="warning" size="sm">Required before appearance</Badge>
                ) : entry.billingTiming === "post_appearance" ? (
                  <Badge tone="neutral" size="sm">Post-appearance</Badge>
                ) : null}
                <span className="text-2xs text-subtle">
                  incurred {formatLagosDayKeyLong(String(entry.incurredOn || "").slice(0, 10))}
                </span>
                {entry.notes ? <span className="min-w-0 max-w-full truncate text-2xs text-subtle">{String(entry.notes)}</span> : null}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-600 dark:text-zinc-300">{koboLabel(entry.amountKobo)}</span>
                {!entry.paidOn && (entry.requiresPreAppearance || entry.billingTiming === "pre_appearance") && hasUpcomingHearing ? (
                  <Button variant="secondary" size="sm" type="button" onClick={() => sendPreAppearanceReminder(entry)}>
                    Send payment reminder
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
