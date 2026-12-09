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
import { Badge, Button, Input, Select, Textarea } from "../ui";
import {
  useFeeTemplates,
  useFeeEntriesForMatter,
  useSaveFeeTemplate,
  useSetFeeTemplateActive,
  useRecordFeeEntry,
  type FeeTemplateRow,
} from "../../hooks/useFees";
import { fromKobo } from "../../utils/money";
import { formatNaira } from "../../utils/formatting";
import { lagosToday, formatLagosDayKeyLong } from "../../utils/lagosDate";

interface FeesCardProps {
  matterId: string;
}

/** Integer-kobo formatting — the one display path. */
function koboLabel(amountKobo?: number | null): string {
  if (typeof amountKobo !== "number" || !Number.isFinite(amountKobo)) return "—";
  return formatNaira(fromKobo(amountKobo), { withSymbol: true });
}

export const FeesCard: React.FC<FeesCardProps> = ({ matterId }) => {
  const { entries, overflow } = useFeeEntriesForMatter(matterId);
  const { templates } = useFeeTemplates();
  const recordFeeEntry = useRecordFeeEntry();
  const saveFeeTemplate = useSaveFeeTemplate();
  const setFeeTemplateActive = useSetFeeTemplateActive();

  const [showRecordForm, setShowRecordForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // ── the record-entry form state ───────────────────────────────────────
  const [form, setForm] = useState({
    templateId: "",
    label: "",
    amountNaira: "",
    incurredOn: lagosToday(),
    paidOn: "",
    notes: "",
  });

  // ── the templates manager state ───────────────────────────────────────
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateForm, setTemplateForm] = useState({
    name: "",
    category: "",
    amountNaira: "",
    description: "",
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
      });
      setShowRecordForm(false);
      setForm({
        templateId: "",
        label: "",
        amountNaira: "",
        incurredOn: lagosToday(),
        paidOn: "",
        notes: "",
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
        name: templateForm.name.trim(),
        category: templateForm.category.trim() || undefined,
        amountNaira: Number(templateForm.amountNaira),
        description: templateForm.description.trim() || undefined,
      });
      setTemplateForm({ name: "", category: "", amountNaira: "", description: "" });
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
          <Button variant="ghost" size="sm" type="button" onClick={() => setShowTemplates((v) => !v)}>
            {showTemplates ? "Hide templates" : "Templates"}
          </Button>
          <Button variant="secondary" size="sm" type="button" onClick={() => setShowRecordForm((v) => !v)}>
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
            The firm's fee schedule — authored here, reusable on every matter. Amounts are the firm's own figures; nothing is preset.
          </p>
          {templates.length === 0 ? (
            <p className="text-xs text-subtle">No fee templates yet — add the fees this firm charges most.</p>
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
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-600 dark:text-zinc-300">{koboLabel(t.amountKobo)}</span>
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
          </div>
          <div className="flex justify-end">
            <Button variant="primary" size="sm" type="button" disabled={!canSubmitTemplate || busy} onClick={submitTemplate}>
              Save template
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
                <span className="text-2xs text-subtle">
                  incurred {formatLagosDayKeyLong(String(entry.incurredOn || "").slice(0, 10))}
                </span>
                {entry.notes ? <span className="min-w-0 max-w-full truncate text-2xs text-subtle">{String(entry.notes)}</span> : null}
              </div>
              <span className="text-xs font-bold text-slate-600 dark:text-zinc-300">{koboLabel(entry.amountKobo)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
