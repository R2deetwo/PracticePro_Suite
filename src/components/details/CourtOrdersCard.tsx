/**
 * ROUND 1 — Workstream C4: the Court Orders card — the matter-detail
 * surface of the order lifecycle (docs/audit/court-orders.md).
 * 2026-12-12 — the four-chunk Applications & Orders brief: the card lives
 * on the view's dedicated Applications & Orders tab, a recorded order can
 * carry its UPLOADED document (linked back from the matter's Documents),
 * ALDIA reads it (the filed-process posture — classification, key dates,
 * response/compliance timing), and one press launches a DraftPro response
 * draft pre-populated with the matter context and the order verbatim.
 *
 * Read:   the visibility-filtered orders + their append-only event chains
 *         (useCourtOrders — the sanctioned reader);
 * Record: the standalone order capture (an order recorded apart from a
 *         sitting — madeOn free, window verbatim with the live engine
 *         preview, or a counsel-set manual deadline, or none);
 * Act:    the ONLY status transitions (complied / vacated / reactivated),
 *         each with the MANDATORY reason, through the sanctioned hooks.
 *
 * DETERMINISM on this surface: the order text is the lawyer's verbatim
 * dictation/typing (never re-worded, never composed here); the deadline a
 * verbatim window computes to is PREVIEWED by the SAME pure engine the
 * server's recompute-verify runs (computeOrderComplianceDeadline) — the
 * submit either matches it or the server refuses; a windowless order
 * surfaces the verify note and offers the manual deadline instead of a
 * guess (the cprWindows/limitationEngine honesty contract).
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Input, Select, Textarea } from "../ui";
import { useCourtOrders, useRecordCourtOrder, useUpdateCourtOrderStatus } from "../../hooks/useCourtOrders";
import { useCourtOrderExtraction } from "../../hooks/useCourtOrderExtraction";
import { useProcessFiling, findProcessDocument, responseStepsOf, buildResponseDraft, type ProcessFilingExtraction } from "../../hooks/useProcessFiling";
import { extractionProvenanceLabel, RECORD_TEXT_LIMIT } from "../../utils/courtOrderExtractionClient";
import { CameraCaptureStrip } from "./CameraCaptureStrip";
import { useAuth } from "../../contexts/AuthContext";
import { lagosToday } from "../../utils/lagosDate";
import { formatLagosDayKeyLong } from "../../utils/lagosDate";
import { computeOrderComplianceDeadline, ORDER_WINDOWLESS_VERIFY_NOTE } from "../../legal/courtOrderDeadlines";
import { orderDaysUntilDeadline } from "../../../convex/legalCourtReminderLogic";
import { useDocumentState } from "../../contexts/DocumentContext";
import { useUI } from "../../contexts/UIContext";
import type { Matter } from "../../types";

interface CourtOrdersCardProps {
  matterId: string;
  /** 2026-12-12: the matter record — the DraftPro prefill's context. */
  matter?: Matter;
}

/** Status badge tone + label (the C1 vocabulary). */
function statusBadgeOf(status?: string | null): { tone: "success" | "warning" | "neutral"; label: string } {
  if (status === "complied") return { tone: "success", label: "Complied" };
  if (status === "vacated") return { tone: "neutral", label: "Vacated" };
  return { tone: "warning", label: "Active" };
}

/** The deadline chip: due label + days-until/overdue, never a guess. */
function deadlineChipOf(deadline?: string | null): { label: string; tone: "info" | "danger" | "neutral" } | null {
  if (!deadline) return null;
  const days = orderDaysUntilDeadline(String(deadline).slice(0, 10), lagosToday());
  if (Number.isNaN(days)) return null;
  const dateLabel = formatLagosDayKeyLong(String(deadline).slice(0, 10));
  if (days < 0) {
    const ago = days === -1 ? "1 day" : `${Math.abs(days)} days`;
    return { label: `Due ${dateLabel} — overdue by ${ago}`, tone: "danger" };
  }
  if (days === 0) return { label: `Due today (${dateLabel})`, tone: "danger" };
  if (days === 1) return { label: `Due tomorrow (${dateLabel})`, tone: "info" };
  return { label: `Due ${dateLabel} — ${days} days`, tone: "info" };
}

const ORDER_TYPE_PRESETS = ["Order", "Ruling", "Judgment", "Direction", "Decree"];

/** ALDIA's classification, rendered in the record's own vocabulary. */
const PROCESS_CLASS_LABELS: Record<string, string> = {
  application: "application",
  writ_of_summons: "originating process (writ)",
  originating_summons: "originating summons",
  matrimonial_petition: "matrimonial petition",
  charge_sheet: "charge sheet",
  notice_of_appeal: "notice of appeal",
  order: "order",
  ruling: "ruling",
  judgment: "judgment",
  other: "other process",
};

export const CourtOrdersCard: React.FC<CourtOrdersCardProps> = ({ matterId, matter }) => {
  const { orders, events, overflow } = useCourtOrders(matterId);
  const recordOrder = useRecordCourtOrder();
  const updateStatus = useUpdateCourtOrderStatus();
  const { archiveProcessDocument } = useProcessFiling();
  const { documentState } = useDocumentState();
  const { openModal } = useUI();
  const { currentUser } = useAuth();
  // VEGA Chunk 1 (the §7 plan): the attached order document can be read by
  // AI extraction — verbatim text + the fields the document states — and
  // counsel explicitly Accepts / Edits the result BEFORE anything saves.
  // The hook writes nothing; the reviewed draft below prefills this form
  // and travels the sanctioned record path.
  const extraction = useCourtOrderExtraction();
  const [appliedExtraction, setAppliedExtraction] = useState<ProcessFilingExtraction | null>(null);
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [transitionFor, setTransitionFor] = useState<{ orderId: string; toStatus: "complied" | "vacated" | "active" } | null>(null);
  const [transitionDate, setTransitionDate] = useState("");
  const [transitionReason, setTransitionReason] = useState("");
  // The document attached to the record about to be filed (the four-chunk
  // brief) — uploaded the moment the order row lands.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  // VEGA Chunk 2 (the §7 plan): the camera capture strip — snapped pages
  // compose into ONE multi-page PDF and attach exactly like any upload,
  // feeding the SAME extraction pipeline; the page previews ride along so
  // the review panel can show counsel the actual captured pages.
  const [captureOpen, setCaptureOpen] = useState(false);
  const [capturedPreviews, setCapturedPreviews] = useState<string[]>([]);

  // The review panel's left pane: a local object-URL preview for image
  // scans (no server round-trip; revoked on change/unmount).
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (attachedFile && /^image\/(png|jpeg|webp)$/.test(attachedFile.type)) {
      const url = URL.createObjectURL(attachedFile);
      setFilePreviewUrl(url);
      return () => URL.revokeObjectURL(url);
    }
    setFilePreviewUrl(null);
  }, [attachedFile]);

  const clearExtraction = () => {
    extraction.reset();
    setAppliedExtraction(null);
  };

  /** The AI consent gate (same gate as every other AI surface) — then the
   *  extraction runs on the attached file. A failure never blocks manual
   *  typing/pasting: the form stays editable throughout (§7 item 4).
   *  Chunk 2: the camera strip hands its composed PDF straight here so the
   *  capture → extraction → review journey is one continuous flow. */
  const runExtractionWithConsent = (file?: File | null) => {
    const target = file ?? attachedFile;
    if (!target || extraction.isBusy) return;
    const hasConsent = localStorage.getItem("practicepro_ai_consent") === "true";
    if (!hasConsent) {
      openModal("aiConsent", null, { onConsent: () => void extraction.run(target) });
      return;
    }
    void extraction.run(target);
  };

  /** Accept (§7 item 3): the reviewed draft prefills THIS form; the
   *  extraction's provenance rides the archived document's metadata so the
   *  record's own audit trail shows the text was extracted and
   *  human-reviewed — OCR is never treated as a certified copy. */
  const applyExtraction = () => {
    if (!extraction.outcome || extraction.phase !== "review") return;
    setAppliedExtraction({
      provider: extraction.outcome.result.provider,
      model: extraction.outcome.result.model,
      mode: extraction.outcome.result.mode,
      reviewedAt: new Date().toISOString(),
      reviewedBy: currentUser?.name || currentUser?.email || "",
      editedAfterExtraction: extraction.draft.text !== extraction.outcome.result.verbatimText,
    });
    setForm({
      ...form,
      description: extraction.draft.text,
      orderType: extraction.draft.orderType || form.orderType,
      madeOn: extraction.draft.madeOn || form.madeOn,
      windowDays: extraction.draft.windowDays || form.windowDays,
      counting: extraction.draft.counting,
      manualDeadline: extraction.draft.windowDays ? "" : form.manualDeadline,
    });
    extraction.markApplied();
  };

  // ── the standalone record form state ──────────────────────────────────
  const [form, setForm] = useState({
    orderType: "Order",
    description: "",
    madeOn: lagosToday(),
    windowDays: "",
    counting: "days" as "days" | "months",
    manualDeadline: "",
  });

  // The live verbatim-window preview — the SAME engine the server verifies with.
  const windowPreview = useMemo(() => {
    const days = Number(form.windowDays);
    if (!form.windowDays || !Number.isInteger(days) || days < 1 || !form.counting) return null;
    try {
      return computeOrderComplianceDeadline({ madeOn: form.madeOn, windowDays: days, counting: form.counting });
    } catch {
      return { status: "error" as const };
    }
  }, [form.windowDays, form.counting, form.madeOn]);

  const canSubmit =
    form.description.trim().length > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.madeOn) &&
    (!form.windowDays || (windowPreview && windowPreview.status === "computed")) &&
    (!form.manualDeadline || /^\d{4}-\d{2}-\d{2}$/.test(form.manualDeadline));

  const submitOrder = async () => {
    if (!canSubmit || busy) return;
    setBusy(true);
    try {
      const windowDays = form.windowDays ? Number(form.windowDays) : null;
      const result = await recordOrder({
        matterId,
        orderType: form.orderType.trim() || undefined,
        description: form.description,
        madeOn: form.madeOn,
        windowDays: windowDays && windowDays > 0 ? windowDays : null,
        counting: windowDays && windowDays > 0 ? form.counting : null,
        manualDeadline: form.manualDeadline || undefined,
        source: "matter_detail",
      });
      // The order document: uploads the moment the row lands, linked back
      // by metadata; ALDIA reads it in the background. A failed upload
      // never un-records the order (the record is the substance).
      const orderId = String((result as { orderId?: unknown } | undefined)?.orderId || "");
      if (attachedFile && matter && orderId) {
        void archiveProcessDocument({
          matter,
          file: attachedFile,
          meta: {
            linkedKind: "order",
            linkedRecordId: orderId,
            instrument: form.orderType.trim() || "Order",
            // Chunk 1: when the record's text came from a reviewed
            // extraction, the document carries that provenance — the
            // honest audit trail (reviewedAt is the explicit Accept).
            ...(appliedExtraction ? { extraction: appliedExtraction } : {}),
          },
        });
      }
      setAttachedFile(null);
      setCapturedPreviews([]);
      clearExtraction();
      setShowRecordForm(false);
      setForm({
        orderType: "Order",
        description: "",
        madeOn: lagosToday(),
        windowDays: "",
        counting: "days",
        manualDeadline: "",
      });
    } catch {
      // The hook surfaces the toast; nothing landed (atomic server refusal).
    } finally {
      setBusy(false);
    }
  };

  const submitTransition = async (order: { _id: string; status?: string | null }) => {
    if (!transitionFor || !transitionReason.trim() || busy) return;
    setBusy(true);
    try {
      await updateStatus({
        matterId,
        orderId: order._id,
        fromStatus: String(order.status || "active"),
        toStatus: transitionFor.toStatus,
        reason: transitionReason,
        compliedOn: transitionFor.toStatus === "complied" ? transitionDate : undefined,
      });
      setTransitionFor(null);
      setTransitionDate("");
      setTransitionReason("");
    } catch {
      // surfaced; the stale-state guard means the row was already moved.
    } finally {
      setBusy(false);
    }
  };

  const eventsByOrder = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const event of events) {
      const key = String(event.orderId || "");
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const activeCount = orders.filter((o) => (o.status || "active") === "active").length;
  const overdueCount = orders.filter((o) => {
    if ((o.status || "active") !== "active") return false;
    const days = orderDaysUntilDeadline(String(o.complianceDeadline || "").slice(0, 10), lagosToday());
    return !Number.isNaN(days) && days < 0;
  }).length;

  /** Launch the DraftPro response draft — pre-populated with the matter
   *  context, the order verbatim and the analyzed response obligations. */
  const draftResponse = (order: {
    _id: string;
    orderType?: string | null;
    description?: string | null;
    madeOn?: string | null;
  }) => {
    if (!matter) return;
    const linked = findProcessDocument(documentState.documents, "order", String(order._id));
    const { draftTitle, draftContent } = buildResponseDraft({
      matter,
      instrument: order.orderType || "Order",
      filedOn: String(order.madeOn || "").slice(0, 10) || lagosToday(),
      party: null,
      description: order.description,
      returnDate: null,
      responseSteps: responseStepsOf(linked),
    });
    openModal("newDraft", null, { matterId, draftTitle, draftContent });
  };

  return (
    <div className="rounded-lg border border-hairline bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h3 className="text-sm font-bold text-strong dark:text-zinc-100">Court Orders</h3>
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {activeCount > 0 ? <Badge tone="warning" size="sm">{activeCount} active</Badge> : null}
          {overdueCount > 0 ? <Badge tone="danger" size="sm">{overdueCount} overdue</Badge> : null}
          <Button variant="secondary" size="sm" type="button" onClick={() => setShowRecordForm((v) => !v)}>
            {showRecordForm ? "Close" : "Record order"}
          </Button>
        </div>
      </div>

      {/* The A3 discipline: truncation is never silent. */}
      {overflow ? (
        <p className="mb-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
          This matter carries more than 500 court orders — showing the 500 most recent. Archive concluded matters to see older rows.
        </p>
      ) : null}

      {orders.length === 0 && !showRecordForm ? (
        <p className="text-xs text-subtle dark:text-zinc-400">
          No court orders recorded yet. Record the order the court made — its own compliance window and deadline — and the matter's lawyers get the 7 / 2 / 0-day and overdue reminders.
        </p>
      ) : null}

      {/* ── the standalone record form ── */}
      {showRecordForm ? (
        <div className="mb-3 space-y-2 rounded border border-hairline p-3 dark:border-zinc-700">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              label="Order type"
              value={form.orderType}
              onChange={(e) => setForm({ ...form, orderType: e.target.value })}
              list="court-order-type-presets"
              placeholder="Order / Ruling / Judgment"
              inputClassName="text-sm"
            />
            <datalist id="court-order-type-presets">
              {ORDER_TYPE_PRESETS.map((preset) => (
                <option key={preset} value={preset} />
              ))}
            </datalist>
            <Input
              type="date"
              label="Order made on"
              value={form.madeOn}
              onChange={(e) => setForm({ ...form, madeOn: e.target.value })}
              inputClassName="text-sm"
            />
          </div>
          <Textarea
            label="The order — verbatim"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            rows={3}
            placeholder="Type or paste the order exactly as the court made it — never re-worded."
          />
          {/* The order document — uploaded to the matter's Documents the
              moment the record lands; ALDIA reads it in the background. */}
          <Input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.heic,.heif"
            containerClassName="hidden"
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setAttachedFile(e.target.files?.[0] ?? null);
              setCapturedPreviews([]);
              clearExtraction();
              e.target.value = "";
            }}
            aria-label="Attach the order document"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs text-subtle dark:text-zinc-400">
              {attachedFile
                ? `${attachedFile.name} · ${(attachedFile.size / 1024).toFixed(0)} KB — uploads with the record; ALDIA reads it`
                : "Attach the order/ruling document (optional) — ALDIA classifies it and assesses the response timing"}
            </span>
            <div className="flex flex-none items-center gap-1">
              {attachedFile ? (
                <>
                  <Button
                    variant="ghost" size="sm" type="button"
                    disabled={extraction.isBusy}
                    onClick={() => runExtractionWithConsent()}
                    title="Reads the order from the document — you review and edit the result before anything saves"
                  >
                    {extraction.phase === "applied" || extraction.phase === "review" ? "Re-run extraction" : "Extract with AI"}
                  </Button>
                  <Button variant="ghost" size="sm" type="button" onClick={() => { setAttachedFile(null); setCapturedPreviews([]); clearExtraction(); }} className="text-rose-600">
                    Remove
                  </Button>
                </>
              ) : null}
              <Button
                variant="ghost" size="sm" type="button"
                onClick={() => setCaptureOpen((v) => !v)}
                title="Snap the order's pages with the camera — they compose into one document for AI extraction"
              >
                Snap pages
              </Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => fileInputRef.current?.click()}>
                Attach document
              </Button>
            </div>
          </div>

          {/* ── Chunk 2: the multi-page camera capture strip — snapped pages
              compose into one PDF, attach like any upload, and feed the
              SAME extraction pipeline (text-layer probe → vision OCR),
              with the honest file-picker fallback when the camera is
              denied or unavailable (§7). */}
          {captureOpen ? (
            <CameraCaptureStrip
              onComposed={(file, previews) => {
                setCaptureOpen(false);
                setCapturedPreviews(previews);
                setAttachedFile(file);
                clearExtraction();
                runExtractionWithConsent(file);
              }}
              onFallbackToFilePicker={() => {
                setCaptureOpen(false);
                fileInputRef.current?.click();
              }}
              onCancel={() => setCaptureOpen(false)}
            />
          ) : null}

          {/* ── Chunk 1: the extraction status + the review panel ── */}
          {extraction.phase === "preparing" || extraction.phase === "extracting" ? (
            <p className="flex items-center gap-2 text-xs font-medium text-status-info" role="status">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              {extraction.phase === "preparing"
                ? "Preparing the document — probing the text layer…"
                : "Reading the order verbatim (scans ride vision OCR)…"}
            </p>
          ) : null}
          {extraction.phase === "error" && extraction.error ? (
            <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
              {extraction.error}
            </p>
          ) : null}

          {extraction.phase === "review" && extraction.outcome ? (
            <div className="space-y-2 rounded border border-hairline p-2.5 dark:border-zinc-700">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <p className="text-xs font-bold text-strong dark:text-zinc-100">Review the extraction — edit before you accept</p>
                <span className="text-2xs text-subtle dark:text-zinc-400">{extractionProvenanceLabel(extraction.outcome.result)}</span>
              </div>
              <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                Extracted text is a working copy — it must be checked against the enrolled order before filing or reliance.
                AI extraction is never a certified copy.
              </p>
              {extraction.outcome.result.notes ? (
                <p className="text-2xs italic text-amber-700 dark:text-amber-400">The extraction flagged: {extraction.outcome.result.notes}</p>
              ) : null}
              {extraction.outcome.downgradedToVision ? (
                <p className="text-2xs text-subtle dark:text-zinc-400">No text layer found — the scan itself was read with vision OCR.</p>
              ) : null}
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                <div className="min-w-0">
                  <p className="mb-1 text-2xs font-bold uppercase tracking-widest text-subtle dark:text-zinc-400">Source — the original</p>
                  {capturedPreviews.length > 0 ? (
                    <div className="max-h-64 overflow-x-auto rounded border border-hairline bg-slate-50 p-1.5 dark:border-zinc-700 dark:bg-zinc-800/50">
                      <div className="flex gap-1.5">
                        {capturedPreviews.map((url, i) => (
                          <figure key={`capture-page-${i}`} className="flex-none">
                            <img src={url} alt={`Captured page ${i + 1}`} className="max-h-52 rounded border border-hairline object-contain dark:border-zinc-700" />
                            <figcaption className="text-center text-2xs text-subtle dark:text-zinc-400">p.{i + 1}</figcaption>
                          </figure>
                        ))}
                      </div>
                    </div>
                  ) : filePreviewUrl ? (
                    <img src={filePreviewUrl} alt="The attached scan" className="max-h-64 w-full rounded border border-hairline object-contain dark:border-zinc-700" />
                  ) : extraction.outcome.rawTextLayer ? (
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-hairline bg-slate-50 p-2 text-2xs leading-relaxed text-body dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-300">{extraction.outcome.rawTextLayer}</pre>
                  ) : (
                    <p className="rounded border border-hairline bg-slate-50 p-2 text-2xs text-subtle dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-400">
                      {attachedFile ? `${attachedFile.name} — ${extraction.outcome.route === "file" ? "a scanned document; compare every line against the original" : "check every line against the original document"}` : "The attached document"}
                    </p>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="mb-1 text-2xs font-bold uppercase tracking-widest text-subtle dark:text-zinc-400">Extracted — editable</p>
                  <Textarea
                    label="The order — extracted, verbatim (edit anything wrong)"
                    value={extraction.draft.text}
                    onChange={(e) => extraction.setDraft({ ...extraction.draft, text: e.target.value })}
                    rows={8}
                  />
                  <p className={`mt-0.5 text-2xs ${extraction.draft.text.length >= RECORD_TEXT_LIMIT ? "font-semibold text-status-danger" : "text-subtle dark:text-zinc-400"}`}>
                    {extraction.draft.text.length.toLocaleString()} / {RECORD_TEXT_LIMIT.toLocaleString()} characters
                  </p>
                </div>
              </div>
              {extraction.outcome.result.fields.directives.length > 0 ? (
                <div className="text-2xs text-subtle dark:text-zinc-400">
                  <p className="font-bold uppercase tracking-widest">Directives the document states (verify each)</p>
                  <ul className="mt-0.5 space-y-0.5">
                    {extraction.outcome.result.fields.directives.slice(0, 8).map((d, i) => (
                      <li key={`${i}-${d.slice(0, 12)}`} className="flex items-baseline gap-1"><span>• {d}</span></li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Input
                  label="Order type (from the document)"
                  value={extraction.draft.orderType}
                  onChange={(e) => extraction.setDraft({ ...extraction.draft, orderType: e.target.value })}
                  placeholder="Order / Ruling"
                  inputClassName="text-sm"
                />
                <Input
                  type="date"
                  label="Made on (from the document)"
                  value={extraction.draft.madeOn}
                  onChange={(e) => extraction.setDraft({ ...extraction.draft, madeOn: e.target.value })}
                  inputClassName="text-sm"
                />
                <Input
                  type="number"
                  label="Window (if the order grants one)"
                  value={extraction.draft.windowDays}
                  onChange={(e) => extraction.setDraft({ ...extraction.draft, windowDays: e.target.value })}
                  placeholder="—"
                  min={1}
                  inputClassName="text-sm"
                />
                <Select
                  label="Counting"
                  value={extraction.draft.counting}
                  onChange={(e) => extraction.setDraft({ ...extraction.draft, counting: e.target.value as "days" | "months" })}
                  selectClassName="h-[38px] text-sm"
                >
                  <option value="days">days</option>
                  <option value="months">months</option>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button variant="primary" size="sm" type="button" onClick={applyExtraction}>
                  Use extracted text
                </Button>
                <Button variant="secondary" size="sm" type="button" onClick={() => { extraction.discard(); setAppliedExtraction(null); }}>
                  Discard extraction
                </Button>
                <span className="text-2xs text-subtle dark:text-zinc-400">Nothing saves until you press Save order below.</span>
              </div>
            </div>
          ) : null}

          {extraction.phase === "applied" && extraction.outcome ? (
            <p className="rounded border border-hairline bg-slate-50 px-3 py-2 text-2xs text-subtle dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-400">
              Extracted text applied to the form — {extractionProvenanceLabel(extraction.outcome.result)}.
              {appliedExtraction?.editedAfterExtraction ? " You edited it after extraction." : ""} Keep checking it against the enrolled order — extraction is never a certified copy.
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Input
              type="number"
              label="Window (the court's own term)"
              value={form.windowDays}
              onChange={(e) => setForm({ ...form, windowDays: e.target.value })}
              placeholder="30"
              min={1}
              inputClassName="text-sm"
            />
            <Select
              label="Counting"
              value={form.counting}
              onChange={(e) => setForm({ ...form, counting: e.target.value as "days" | "months" })}
              selectClassName="h-[38px] text-sm"
            >
              <option value="days">days</option>
              <option value="months">months</option>
            </Select>
            <Input
              type="date"
              label="Or set deadline manually"
              value={form.manualDeadline}
              onChange={(e) => setForm({ ...form, manualDeadline: e.target.value })}
              inputClassName="text-sm"
              hint="Counsel's own date — no window needed"
            />
            <div className="flex items-end">
              <Button variant="primary" size="sm" type="button" disabled={!canSubmit || busy} onClick={() => void submitOrder()}>
                Save order
              </Button>
            </div>
          </div>
          {windowPreview?.status === "computed" ? (
            <p className="text-xs font-medium text-status-info">
              Computed deadline: {formatLagosDayKeyLong(windowPreview.deadlineDayKey)} — verified by the same calculator on save.
            </p>
          ) : null}
          {windowPreview && "status" in windowPreview && windowPreview.status === "error" ? (
            <p className="text-xs font-medium text-status-danger">That window is not computable — check the number and counting.</p>
          ) : null}
          {windowPreview === null && !form.manualDeadline && form.description.trim() ? (
            <p className="text-xs text-subtle dark:text-zinc-400">{ORDER_WINDOWLESS_VERIFY_NOTE}</p>
          ) : null}
        </div>
      ) : null}

      {/* ── the orders list ── */}
      <ol className="space-y-2">
        {orders.map((order) => {
          const badge = statusBadgeOf(order.status);
          const chip = deadlineChipOf(order.complianceDeadline);
          const chain = eventsByOrder.get(String(order._id)) ?? [];
          const expanded = expandedOrderId === String(order._id);
          const transitioning = transitionFor?.orderId === String(order._id);
          return (
            <li key={String(order._id)} className="rounded border border-hairline p-2.5 dark:border-zinc-700">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <Badge tone={badge.tone} size="sm">{badge.label}</Badge>
                <span className="text-xs font-bold text-strong dark:text-zinc-100">{order.orderType || "Order"}</span>
                <span className="text-2xs text-subtle dark:text-zinc-400">
                  made {formatLagosDayKeyLong(String(order.madeOn || "").slice(0, 10))}
                </span>
                {order.recordedByName ? <span className="text-2xs text-subtle dark:text-zinc-400">— {order.recordedByName}</span> : null}
              </div>
              <p className={`mt-1 break-words text-xs text-body dark:text-zinc-300 ${expanded ? "" : "line-clamp-2"}`}>
                {order.description}
              </p>
              {chip ? (
                <p className={`mt-1 text-xs font-semibold ${chip.tone === "danger" ? "text-status-danger" : "text-status-info"}`}>
                  {chip.label}
                </p>
              ) : (
                <p className="mt-1 text-xs text-subtle dark:text-zinc-400">No compliance deadline tracked</p>
              )}

              {/* The attached document + ALDIA's read of it — the
                  filed-process analysis: classification, the dates the
                  document states, and the response/compliance steps it
                  calls for. */}
              {(() => {
                const linked = findProcessDocument(documentState.documents, "order", String(order._id));
                if (!linked) return null;
                const analysis = (linked as { aldiaReport?: { processAnalysis?: any } } | undefined)?.aldiaReport?.processAnalysis;
                const analysisState = (linked as { analysisState?: string } | undefined)?.analysisState;
                const steps = responseStepsOf(linked);
                const keyDates = (analysis?.keyDates ?? {}) as Record<string, string | null | undefined>;
                return (
                  <div className="mt-2 rounded-md border border-hairline bg-slate-50 p-2 dark:border-zinc-700 dark:bg-zinc-800/50">
                    <p className="flex flex-wrap items-center gap-1.5 text-2xs text-subtle dark:text-zinc-400">
                      <span className="font-bold uppercase tracking-widest">Document</span>
                      <span className="min-w-0 truncate">{linked.title}</span>
                      {analysisState === "pending" ? <span>· ALDIA reading…</span> : null}
                      {analysisState === "failed" ? <span>· ALDIA could not read it — retry from the document</span> : null}
                      {analysisState === "complete" && analysis?.detectedProcessType ? (
                        <span>· ALDIA read it as a {PROCESS_CLASS_LABELS[String(analysis.detectedProcessType)] || "process"}</span>
                      ) : null}
                    </p>
                    {analysisState === "complete" && steps.length > 0 ? (
                      <div className="mt-1.5 text-2xs text-slate-500 dark:text-zinc-400">
                        <p className="font-bold uppercase tracking-widest">Response assessment</p>
                        <ul className="mt-0.5 space-y-0.5">
                          {steps.slice(0, 5).map((s: { action: string; deadline?: string | null }, i: number) => (
                            <li key={`${s.action}-${i}`} className="flex flex-wrap items-baseline gap-1">
                              <span>• {s.action}</span>
                              {s.deadline ? <span className="font-semibold text-amber-700 dark:text-amber-400">— flagged deadline {String(s.deadline).slice(0, 10)}</span> : null}
                            </li>
                          ))}
                        </ul>
                        <p className="mt-1 italic">Verify against the current rules — the document's own dates, never computed.</p>
                      </div>
                    ) : null}
                    {analysisState === "complete" && (keyDates.filingDate || keyDates.hearingDate || keyDates.returnDate) ? (
                      <p className="mt-1 text-2xs text-slate-500 dark:text-zinc-400">
                        Dates the document states:
                        {keyDates.filingDate ? ` filed ${String(keyDates.filingDate).slice(0, 10)};` : ""}
                        {keyDates.returnDate ? ` return ${String(keyDates.returnDate).slice(0, 10)};` : ""}
                        {keyDates.hearingDate ? ` hearing ${String(keyDates.hearingDate).slice(0, 10)};` : ""}
                      </p>
                    ) : null}
                  </div>
                );
              })()}

              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {matter ? (
                  <Button variant="ghost" size="sm" type="button" onClick={() => draftResponse(order)}>
                    Draft response
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" type="button" onClick={() => setExpandedOrderId(expanded ? null : String(order._id))}>
                  {expanded ? "Hide history" : `History (${chain.length})`}
                </Button>
                {(order.status || "active") === "active" ? (
                  <>
                    <Button
                      variant="ghost" size="sm" type="button"
                      onClick={() => {
                        setTransitionFor({ orderId: String(order._id), toStatus: "complied" });
                        setTransitionDate(lagosToday());
                      }}
                    >
                      Mark complied
                    </Button>
                    <Button
                      variant="ghost" size="sm" type="button"
                      onClick={() => setTransitionFor({ orderId: String(order._id), toStatus: "vacated" })}
                    >
                      Vacate
                    </Button>
                  </>
                ) : (order.status === "complied" || order.status === "vacated") ? (
                  <Button
                    variant="ghost" size="sm" type="button"
                    onClick={() => setTransitionFor({ orderId: String(order._id), toStatus: "active" })}
                  >
                    {order.status === "complied" ? "Wrongly marked — reactivate" : "Reactivate"}
                  </Button>
                ) : null}
              </div>

              {expanded ? (
                <ol className="mt-2 space-y-1 border-t border-hairline pt-2 dark:border-zinc-700">
                  {chain.map((event) => (
                    <li key={String(event._id)} className="text-2xs text-subtle dark:text-zinc-400">
                      <span className="font-semibold">
                        {event.fromStatus ? `${event.fromStatus} → ${event.toStatus}` : `born ${event.toStatus}`}
                      </span>
                      {" "}· {event.reason}
                      {event.actorName ? ` — ${event.actorName}` : ""}
                      {event.compliedOn ? ` (complied ${formatLagosDayKeyLong(String(event.compliedOn).slice(0, 10))})` : ""}
                    </li>
                  ))}
                </ol>
              ) : null}

              {transitioning && transitionFor ? (
                <div className="mt-2 space-y-2 rounded border border-hairline p-2 dark:border-zinc-700">
                  {transitionFor.toStatus === "complied" ? (
                    <Input
                      type="date"
                      label="Complied on"
                      value={transitionDate}
                      onChange={(e) => setTransitionDate(e.target.value)}
                      inputClassName="text-sm"
                    />
                  ) : null}
                  <Input
                    label={`Reason (required — the status never changes silently)`}
                    value={transitionReason}
                    onChange={(e) => setTransitionReason(e.target.value)}
                    placeholder={
                      transitionFor.toStatus === "complied"
                        ? "e.g. Written address filed and served on…"
                        : transitionFor.toStatus === "vacated"
                          ? "e.g. Set aside on review on…"
                          : "e.g. Wrongly marked complied — the filing was a draft"
                    }
                    inputClassName="text-sm"
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary" size="sm" type="button"
                      disabled={!transitionReason.trim() || busy}
                      onClick={() => void submitTransition(order)}
                    >
                      {transitionFor.toStatus === "complied" ? "Record compliance" : transitionFor.toStatus === "vacated" ? "Vacate order" : "Reactivate order"}
                    </Button>
                    <Button
                      variant="secondary" size="sm" type="button"
                      onClick={() => {
                        setTransitionFor(null);
                        setTransitionReason("");
                        setTransitionDate("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

export default CourtOrdersCard;
