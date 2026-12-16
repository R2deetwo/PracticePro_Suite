/**
 * ROUND 2 — Workstream D2: the matter's Applications card — the structured
 * record of what the firm files, with its append-only status chain
 * (the C4 Court Orders card's sibling, the same disciplines):
 *
 *   - the list reads through the sanctioned family (useApplications) — the
 *     server-ordered, visibility-filtered rows + their event chains;
 *   - the standalone record form births 'pending' applications (the
 *     description is the lawyer's VERBATIM text; the return date is the
 *     court's own date, recorded as given — never computed, never guessed);
 *   - the transitions (decided / withdrawn / reinstated) always demand the
 *     MANDATORY reason and pass the stale-state guard (fromStatus);
 *   - the non-silent overflow notice when the server caps the read at 500;
 *   - every control on the ui primitives (ADR-0004).
 *
 * 2026-12-12 — the four-chunk Applications & Orders brief:
 *   - PARTY tracking: the form records WHO filed the application — ours, or
 *     the OPPOSING party's (the ones that require a response); the row
 *     carries the chip;
 *   - the DOCUMENT: the filed process itself can be attached on the record
 *     (PDF/DOCX/TXT/images) — it uploads to the matter's Documents linked
 *     back to this record, and ALDIA reads it in the background (the
 *     filed-process posture: classification, key dates, response timing);
 *   - the ALDIA assessment renders per row when the analysis lands — what
 *     the document is, the dates it states, and the response steps it
 *     calls for (deadlines flagged, never invented);
 *   - DRAFTPRO: one press launches a response draft pre-populated with the
 *     matter context, the record verbatim and the analyzed response
 *     obligations (buildResponseDraft — the headings aligned with the
 *     record's own vocabulary).
 */
import React, { useMemo, useRef, useState } from "react";
import { Badge, Button, Input, Select, Textarea } from "../ui";
import { useApplications, useRecordApplication, useUpdateApplicationStatus } from "../../hooks/useApplications";
import { useProcessFiling, findProcessDocument, responseStepsOf, buildResponseDraft } from "../../hooks/useProcessFiling";
import { lagosToday, formatLagosDayKeyLong } from "../../utils/lagosDate";
import { useDocumentState } from "../../contexts/DocumentContext";
import { useUI } from "../../contexts/UIContext";
import type { Document, Matter } from "../../types";

interface ApplicationsCardProps {
  matterId: string;
  /** 2026-12-12: the matter record — the DraftPro prefill's context. */
  matter?: Matter;
  documents?: Document[];
}

/** Status badge tone + label (the D2 vocabulary). */
function statusBadgeOf(status?: string | null): { tone: "success" | "warning" | "neutral"; label: string } {
  if (status === "decided") return { tone: "success", label: "Decided" };
  if (status === "withdrawn") return { tone: "neutral", label: "Withdrawn" };
  return { tone: "warning", label: "Pending" };
}

const APPLICATION_TYPE_PRESETS = [
  "Motion on Notice",
  "Ex Parte",
  "Originating Motion",
  "Summon",
  "Bail Application",
  "Garnishee Application",
];

/** The party chip: who filed it (the four-chunk vocabulary). */
function partyChipOf(party?: string | null): { tone: "neutral" | "warning"; label: string } | null {
  if (party === "ours") return { tone: "neutral", label: "Ours" };
  if (party === "opposing") return { tone: "warning", label: "Opposing party" };
  return null;
}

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

export const ApplicationsCard: React.FC<ApplicationsCardProps> = ({ matterId, matter, documents }) => {
  const { applications, events, overflow } = useApplications(matterId);
  const recordApplication = useRecordApplication();
  const updateStatus = useUpdateApplicationStatus();
  const { archiveProcessDocument } = useProcessFiling();
  const { documentState } = useDocumentState();
  const { openModal, navigateTo } = useUI();
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [expandedApplicationId, setExpandedApplicationId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [transitionFor, setTransitionFor] = useState<{ applicationId: string; toStatus: "decided" | "withdrawn" | "pending" } | null>(null);
  const [transitionDate, setTransitionDate] = useState("");
  const [transitionOutcome, setTransitionOutcome] = useState("");
  const [transitionReason, setTransitionReason] = useState("");
  // The document attached to the record about to be filed (the four-chunk
  // brief) — uploaded the moment the application row lands.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);

  // ── the standalone record form state ──────────────────────────────────
  const [form, setForm] = useState({
    applicationType: "Motion on Notice",
    party: "ours" as "ours" | "opposing",
    description: "",
    filedOn: lagosToday(),
    returnDate: "",
  });

  const canSubmit =
    form.description.trim().length > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.filedOn) &&
    (!form.returnDate || /^\d{4}-\d{2}-\d{2}$/.test(form.returnDate));

  const submitApplication = async () => {
    if (!canSubmit || busy) return;
    setBusy(true);
    try {
      const result = await recordApplication({
        matterId,
        applicationType: form.applicationType.trim() || undefined,
        description: form.description,
        filedOn: form.filedOn,
        returnDate: form.returnDate || undefined,
        party: form.party,
        source: "matter_detail",
      });
      // The filed document: uploads the moment the row lands, linked back
      // by metadata; ALDIA reads it in the background. A failed upload
      // never un-records the application (the record is the substance).
      const applicationId = String((result as { applicationId?: unknown } | undefined)?.applicationId || "");
      if (attachedFile && matter && applicationId) {
        void archiveProcessDocument({
          matter,
          file: attachedFile,
          meta: { linkedKind: "application", linkedRecordId: applicationId, instrument: form.applicationType.trim() || "Application", party: form.party },
        });
      }
      setAttachedFile(null);
      setShowRecordForm(false);
      setForm({
        applicationType: "Motion on Notice",
        party: "ours",
        description: "",
        filedOn: lagosToday(),
        returnDate: "",
      });
    } catch {
      // The server's verbatim rejection; nothing landed (atomic refusal).
    } finally {
      setBusy(false);
    }
  };

  const submitTransition = async (application: { _id: string; status?: string | null }) => {
    if (!transitionFor || !transitionReason.trim() || busy) return;
    setBusy(true);
    try {
      await updateStatus({
        matterId,
        applicationId: application._id,
        fromStatus: String(application.status || "pending"),
        toStatus: transitionFor.toStatus,
        reason: transitionReason,
        decidedOn: transitionFor.toStatus === "decided" ? transitionDate || undefined : undefined,
        outcome: transitionFor.toStatus === "decided" ? transitionOutcome || undefined : undefined,
      });
      setTransitionFor(null);
      setTransitionDate("");
      setTransitionOutcome("");
      setTransitionReason("");
    } catch {
      // surfaced; the stale-state guard means the row was already moved.
    } finally {
      setBusy(false);
    }
  };

  /** Launch the DraftPro response draft — pre-populated with the matter
   *  context, the record verbatim and the analyzed response obligations. */
  const draftResponse = (application: {
    _id: string;
    applicationType?: string | null;
    party?: string | null;
    description?: string | null;
    filedOn?: string | null;
    returnDate?: string | null;
  }) => {
    if (!matter) return;
    const linked = findProcessDocument(documentState.documents, "application", String(application._id));
    const { draftTitle, draftContent } = buildResponseDraft({
      matter,
      instrument: application.applicationType || "Application",
      filedOn: String(application.filedOn || "").slice(0, 10) || lagosToday(),
      party: application.party,
      description: application.description,
      returnDate: application.returnDate ? String(application.returnDate).slice(0, 10) : null,
      responseSteps: responseStepsOf(linked),
    });
    openModal("newDraft", null, { matterId, draftTitle, draftContent });
  };

  const eventsByApplication = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const event of events) {
      const key = String(event.applicationId || "");
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const pendingCount = applications.filter((a) => (a.status || "pending") === "pending").length;
  const opposingCount = applications.filter((a) => a.party === "opposing").length;
  const matterIds = new Set([matterId, String((matter as (Matter & { _id?: string }) | undefined)?._id || "")].filter(Boolean));
  const originatingProcesses = Array.from(
    new Map([...(documents || []), ...documentState.documents].map((document) => [document.id, document])).values()
  ).filter((document) => {
    if (!document.isOriginatingProcess) return false;
    const linkedMatterId = document.matterId || document.matter?.id;
    return Boolean(linkedMatterId && matterIds.has(String(linkedMatterId)));
  });

  return (
    <div className="rounded-lg border border-hairline bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      {originatingProcesses.length > 0 ? (
        <section className="mb-4 rounded-lg border border-primary-200 bg-primary-50/70 p-3 dark:border-primary-900/50 dark:bg-primary-950/20" aria-labelledby="originating-process-heading">
          <h4 id="originating-process-heading" className="mb-2 text-xs font-black uppercase tracking-wider text-primary-800 dark:text-primary-300">Originating Process</h4>
          <ul className="space-y-1">
            {originatingProcesses.map((document) => (
              <li key={document.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-sm font-semibold text-primary-800 hover:bg-primary-100 dark:text-primary-200 dark:hover:bg-primary-900/40"
                  onClick={() => navigateTo("documentDetail", document.id, { document })}
                  aria-label={`Open originating process: ${document.title}`}
                >
                  <span className="min-w-0 truncate">{document.title}</span>
                  <span className="flex-shrink-0 text-xs">Open document →</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-100">Applications</h3>
          <Badge tone="neutral" size="sm">{applications.length} filed</Badge>
          {pendingCount > 0 ? (
            <Badge tone="warning" size="sm">{pendingCount} pending</Badge>
          ) : null}
          {opposingCount > 0 ? (
            <Badge tone="warning" size="sm">{opposingCount} by the opposing party</Badge>
          ) : null}
        </div>
        <Button variant="secondary" size="sm" type="button" onClick={() => setShowRecordForm((v) => !v)}>
          {showRecordForm ? "Close" : "+ Record application"}
        </Button>
      </div>

      {overflow ? (
        <p role="status" className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
          Showing the 500 most recent applications — this matter has more. Ask an administrator for the full export.
        </p>
      ) : null}

      {showRecordForm ? (
        <div className="mb-4 space-y-2 rounded-md border border-hairline bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-800/50">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Select
              label="Filed by"
              value={form.party}
              onChange={(e) => setForm({ ...form, party: e.target.value as "ours" | "opposing" })}
              selectClassName="h-[38px] text-sm"
              hint="The opposing party's applications are the ones that require a response"
            >
              <option value="ours">Ours — on our client's behalf</option>
              <option value="opposing">The opposing party</option>
            </Select>
            <Select
              label="Application type"
              value={form.applicationType}
              onChange={(e) => setForm({ ...form, applicationType: e.target.value })}
              selectClassName="h-[38px] text-sm"
            >
              {Array.from(new Set([...APPLICATION_TYPE_PRESETS, form.applicationType])).map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </Select>
            <Input
              type="date"
              label="Filed on"
              value={form.filedOn}
              onChange={(e) => setForm({ ...form, filedOn: e.target.value })}
              inputClassName="h-[38px] text-sm"
            />
            <Input
              type="date"
              label="Return date (optional)"
              value={form.returnDate}
              onChange={(e) => setForm({ ...form, returnDate: e.target.value })}
              inputClassName="h-[38px] text-sm"
              hint="The court's own date — recorded as given"
            />
          </div>
          <Textarea
            label="The application — verbatim"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            rows={3}
            placeholder="Type or dictate the application exactly as filed — what was moved and on what grounds."
          />
          {/* The filed document — uploaded to the matter's Documents the
              moment the record lands; ALDIA reads it in the background. */}
          <Input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.heic,.heif"
            containerClassName="hidden"
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setAttachedFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
            aria-label="Attach the filed application document"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs text-subtle dark:text-zinc-400">
              {attachedFile
                ? `${attachedFile.name} · ${(attachedFile.size / 1024).toFixed(0)} KB — uploads with the record; ALDIA reads it`
                : "Attach the application document (optional) — ALDIA classifies it and assesses the response timing"}
            </span>
            <div className="flex flex-none items-center gap-1">
              {attachedFile ? (
                <Button variant="ghost" size="sm" type="button" onClick={() => setAttachedFile(null)} className="text-rose-600">
                  Remove
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" type="button" onClick={() => fileInputRef.current?.click()}>
                Attach document
              </Button>
            </div>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" size="sm" type="button" disabled={!canSubmit || busy} onClick={submitApplication}>
              Record application
            </Button>
          </div>
        </div>
      ) : null}

      {applications.length === 0 ? (
        <p className="text-xs text-subtle dark:text-zinc-400">No applications recorded on this matter yet.</p>
      ) : (
        <ul className="space-y-2">
          {applications.map((application) => {
            const badge = statusBadgeOf(application.status);
            const partyChip = partyChipOf(application.party);
            const chain = eventsByApplication.get(String(application._id)) ?? [];
            const expanded = expandedApplicationId === String(application._id);
            const isActive = (application.status || "pending") === "pending";
            const linked = findProcessDocument(documentState.documents, "application", String(application._id));
            const analysis = (linked as { aldiaReport?: { processAnalysis?: any } } | undefined)?.aldiaReport?.processAnalysis;
            const analysisState = (linked as { analysisState?: string } | undefined)?.analysisState;
            const steps = responseStepsOf(linked);
            const keyDates = (analysis?.keyDates ?? {}) as Record<string, string | null | undefined>;
            return (
              <li key={String(application._id)} className="rounded-md border border-hairline p-3 dark:border-zinc-800">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge tone={badge.tone} size="sm">{badge.label}</Badge>
                    {partyChip ? (
                      <Badge tone={partyChip.tone} size="sm">{partyChip.label}</Badge>
                    ) : null}
                    <span className="min-w-0 max-w-full truncate text-sm font-bold text-slate-800 dark:text-zinc-100">
                      {application.applicationType || "Application"}
                    </span>
                    <span className="text-2xs text-subtle dark:text-zinc-400">filed {formatLagosDayKeyLong(String(application.filedOn || "").slice(0, 10))}</span>
                    {application.returnDate ? (
                      <span className="text-2xs text-subtle dark:text-zinc-400">· return {formatLagosDayKeyLong(String(application.returnDate).slice(0, 10))}</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1">
                    {matter ? (
                      <Button variant="ghost" size="sm" type="button" onClick={() => draftResponse(application)}>
                        Draft response
                      </Button>
                    ) : null}
                    {isActive ? (
                      <>
                        <Button variant="ghost" size="sm" type="button" onClick={() => { setTransitionFor({ applicationId: String(application._id), toStatus: "decided" }); setTransitionDate(String(application.filedOn || "")); }}>Decide</Button>
                        <Button variant="ghost" size="sm" type="button" onClick={() => setTransitionFor({ applicationId: String(application._id), toStatus: "withdrawn" })}>Withdraw</Button>
                      </>
                    ) : (
                      <Button variant="ghost" size="sm" type="button" onClick={() => setTransitionFor({ applicationId: String(application._id), toStatus: "pending" })}>Reopen</Button>
                    )}
                    <Button variant="ghost" size="sm" type="button" onClick={() => setExpandedApplicationId(expanded ? null : String(application._id))}>
                      {expanded ? "Hide history" : "History"}
                    </Button>
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-xs text-slate-600 dark:text-zinc-300">{application.description}</p>
                {application.status === "decided" && application.outcome ? (
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-md bg-slate-50 p-2 text-xs text-slate-600 dark:bg-zinc-800/50 dark:text-zinc-300">
                    <span className="font-bold">Ruling: </span>{application.outcome}
                    {application.decidedOn ? <span className="text-subtle dark:text-zinc-400"> · {formatLagosDayKeyLong(String(application.decidedOn).slice(0, 10))}</span> : null}
                  </p>
                ) : null}

                {/* The attached document + ALDIA's read of it — the
                    filed-process analysis: classification, the dates the
                    document states, and the response steps it calls for. */}
                {linked ? (
                  <div className="mt-2 rounded-md border border-hairline bg-slate-50 p-2 dark:border-zinc-800 dark:bg-zinc-800/50">
                    <p className="flex flex-wrap items-center gap-1.5 text-2xs text-subtle dark:text-zinc-400">
                      <span className="font-bold uppercase tracking-widest">Document</span>
                      <span className="min-w-0 truncate">{linked.title}</span>
                      {analysisState === "pending" ? <span>· ALDIA reading…</span> : null}
                      {analysisState === "failed" ? <span>· ALDIA could not read it — retry from the document</span> : null}
                      {analysisState === "complete" && analysis?.detectedProcessType ? (
                        <span>· ALDIA read it as a {PROCESS_CLASS_LABELS[String(analysis.detectedProcessType)] || "process"}</span>
                      ) : null}
                    </p>
                    {analysisState === "complete" && analysis ? (
                      <div className="mt-1.5 space-y-1">
                        {(keyDates.returnDate || keyDates.hearingDate || keyDates.serviceDate || keyDates.filingDate) ? (
                          <p className="text-2xs text-slate-500 dark:text-zinc-400">
                            Dates the document states:
                            {keyDates.filingDate ? ` filed ${String(keyDates.filingDate).slice(0, 10)};` : ""}
                            {keyDates.returnDate ? ` return ${String(keyDates.returnDate).slice(0, 10)};` : ""}
                            {keyDates.hearingDate ? ` hearing ${String(keyDates.hearingDate).slice(0, 10)};` : ""}
                            {keyDates.serviceDate ? ` served ${String(keyDates.serviceDate).slice(0, 10)};` : ""}
                          </p>
                        ) : null}
                        {steps.length > 0 ? (
                          <div className="text-2xs text-slate-500 dark:text-zinc-400">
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
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {transitionFor && transitionFor.applicationId === String(application._id) ? (
                  <div className="mt-2 space-y-2 rounded-md border border-hairline bg-slate-50 p-2 dark:border-zinc-800 dark:bg-zinc-800/50">
                    {transitionFor.toStatus === "decided" ? (
                      <>
                        <Input
                          type="date"
                          label="Decided on"
                          value={transitionDate}
                          onChange={(e) => setTransitionDate(e.target.value)}
                          inputClassName="h-[38px] text-sm"
                        />
                        <Textarea
                          label="The ruling — verbatim (optional)"
                          value={transitionOutcome}
                          onChange={(e) => setTransitionOutcome(e.target.value)}
                          rows={2}
                          placeholder="What the court ruled — recorded exactly as delivered."
                        />
                      </>
                    ) : null}
                    <Textarea
                      label="Reason (required)"
                      value={transitionReason}
                      onChange={(e) => setTransitionReason(e.target.value)}
                      rows={2}
                      placeholder="An application's status never changes silently."
                    />
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" type="button" onClick={() => setTransitionFor(null)}>Cancel</Button>
                      <Button
                        variant="primary"
                        size="sm"
                        type="button"
                        disabled={!transitionReason.trim() || busy}
                        onClick={() => submitTransition(application)}
                      >
                        Confirm
                      </Button>
                    </div>
                  </div>
                ) : null}

                {expanded ? (
                  <ol className="mt-2 space-y-1 border-t border-hairline pt-2 dark:border-zinc-800">
                    {chain.map((event) => (
                      <li key={String(event._id)} className="text-2xs text-subtle dark:text-zinc-400">
                        {event.fromStatus ? `${event.fromStatus} → ${event.toStatus}` : `recorded (${event.toStatus})`}
                        {" — "}{event.reason}
                        {event.decidedOn ? ` · decided ${formatLagosDayKeyLong(String(event.decidedOn).slice(0, 10))}` : ""}
                        {event.actorName ? ` · ${event.actorName}` : ""}
                        {" · "}
                        {String(event.createdAt || "").slice(0, 10)}
                      </li>
                    ))}
                  </ol>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
