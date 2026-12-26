/**
 * Round 19/23 — the record-outcome composer (full-height view, not a modal):
 * type or dictate the endorsement, detect the next date from the text
 * (debounced 500ms; never overwriting a manual date), factual risk chips,
 * the toggles and the single Save press (useOutcomeSave.ts).
 * ROUND 23: the `Endorsement | Note` split toggle is GONE — the drawer
 * records a clean ENDORSEMENT directly (the jacket), with the endorsement
 * text and the adjourned/next date directly editable.
 * ROUND 25 (ALOA Vox intelligence overhaul, owner bug report 2026-11-28):
 * REVIEW WORKFLOW — Raw Transcript → Cleaned Draft (editable) → Save (the
 * LLM cleanup pass status + the raw transcript render in
 * DictationReviewPanel; "Clean up with AI" re-runs on demand); ACTIONABLE
 * EXTRACTION — one-tap items auto-associated with the active matter
 * (DetectedActionsList + useCourtroomActions), the detected NEXT DATE
 * surfacing through the one-tap banner (ComposerNextDate); DIARY JUMP — a
 * confirmed/picked date reports up via `onNextDateFocused` so the Court
 * Mode diary calendar switches to that month/date and selects it.
 */
import PaneLayout from "../PaneLayout";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, SectionErrorBoundary, Textarea, Input, Select } from "../../ui";
import type { CalendarEvent, Matter } from "../../../types";
import type { StoredCourtDraft } from "./courtDrafts";
import { useOutcomeSave } from "./useOutcomeSave";
import { useCourtroomActions } from "./useCourtroomActions";
import { ComposerNextDate } from "./ComposerNextDate";
import { DictationBar } from "./DictationBar";
import { DictationReviewPanel } from "./DictationReviewPanel";
import { DetectedActionsList } from "./DetectedActionsList";
import { extractCourtroomActions } from "../../../services/voice/courtroomExtraction";
import { classifyCourtIntent } from "../courtModeUtils";
// ROUND 1 — C4: the sitting's structured order capture (type/window/
// verbatim description) — recorded with the sitting, linked by proceedingId.
import { computeOrderComplianceDeadline, ORDER_WINDOWLESS_VERIFY_NOTE } from "../../../legal/courtOrderDeadlines";
import { lagosToday } from "../../../utils/lagosDate";
import { formatLagosDayKeyLong } from "../../../utils/lagosDate";
import { SittingOrderCapture, SittingApplicationCapture } from "./useOutcomeSave";
import type { EndorsementCleanupPhase } from "./useCourtDictation";

export interface DictationBarState {
  phase: "idle" | "requesting" | "recording" | "processing" | "queued" | "triage" | "error";
  elapsedMs: number;
  transcriptSoFar: string;
  error: string | null;
  supported: boolean;
  /** Live analyser energy (0–100) — the capture's real signal for the shared spectrum. */
  energy?: number;
}

interface OutcomeComposerProps {
  matter: Matter;
  events: CalendarEvent[];
  matters: Matter[];
  viewerId: string;
  viewerName: string;
  eventTypeNames: string[];
  userNames: Record<string, string>;
  draft: StoredCourtDraft | null;
  /** Short label of the matter's next hearing day (null when none). */
  nextHearingDayLabel: string | null;
  onTextChange: (text: string) => void;
  onNextDateChange: (nextDate: StoredCourtDraft["nextDate"]) => void;
  /** PHASE C (ALOA audit §10) — the sitting-date field: persists the date
   *  the court actually sat when counsel records after the fact. */
  onSittingDateChange: (iso: string) => void;
  dictation: DictationBarState;
  canUseVox: boolean;
  captureError: string | null;
  onStartDictation: () => void;
  onStopDictation: () => void;
  onDiscardAndLeave: () => void;
  onUnlockVox: () => void;
  /** ROUND 25: the LLM cleanup pass status + on-demand re-run. */
  cleanupPhase: EndorsementCleanupPhase;
  onRunCleanup: () => void;
  /** ROUND 25: reports a confirmed/picked next date so the Court Mode diary
   *  calendar jumps to that month/date and highlights it. */
  onNextDateFocused: (dayKey: string) => void;
  /** ROUND 49 (owner spec, image_cddce7): "Open in Vox with Context" — hand
   *  the draft text + active matter to the Vox tab without re-recording. */
  onOpenInVox: (seedText: string, matterId: string, matterTitle: string) => void;
  /** ALOA OVERHAUL: Court → Ask — ask ALOA about this matter/hearing with the
   *  matter context carried in the typed handoff. */
  onAskAloa?: (seedText: string, matterId: string, matterTitle: string) => void;
  onSaved: () => void;
  headingRef: React.RefObject<HTMLHeadingElement>;
}

export const OutcomeComposer: React.FC<OutcomeComposerProps> = ({
  matter, events, matters, viewerId, viewerName, eventTypeNames, userNames,
  draft, nextHearingDayLabel, onTextChange, onNextDateChange, onSittingDateChange,
  dictation, canUseVox, captureError,
  onStartDictation, onStopDictation, onDiscardAndLeave, onUnlockVox,
  cleanupPhase, onRunCleanup, onNextDateFocused, onOpenInVox, onAskAloa, onSaved, headingRef,
}) => {
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const [addToDiary, setAddToDiary] = useState(true);
  const [setAsMatterNextDate, setSetAsMatterNextDate] = useState(true);
  // PHASE C: the sitting date — initialised from the stored draft, else
  // empty = today (the save moment, unchanged behaviour).
  const [sittingDate, setSittingDate] = useState(draft?.sittingDateISO || "");
  const [extraction, setExtraction] = useState<ReturnType<typeof extractCourtroomActions> | null>(null);
  const { createdActions, createAction } = useCourtroomActions({ matter, viewerId });

  // ROUND 1 — C4: the order made at this sitting — captured alongside the
  // endorsement, recorded after the proceeding lands (proceedingId linkage).
  const [orderEnabled, setOrderEnabled] = useState(false);
  const [orderType, setOrderType] = useState("Order");
  const [orderDescription, setOrderDescription] = useState("");
  const [orderWindow, setOrderWindow] = useState("");
  const [orderCounting, setOrderCounting] = useState<"days" | "months">("days");
  const [orderManualDeadline, setOrderManualDeadline] = useState("");

  const orderCapture: SittingOrderCapture | null = orderEnabled && orderDescription.trim()
    ? {
        orderType: orderType.trim() || undefined,
        description: orderDescription,
        windowDays: orderWindow ? Number(orderWindow) : null,
        counting: orderWindow ? orderCounting : null,
        manualDeadline: orderManualDeadline || undefined,
      }
    : null;
  const orderDeadlinePreview = useMemo(() => {
    const days = Number(orderWindow);
    if (!orderWindow || !Number.isInteger(days) || days < 1) return null;
    try {
      return computeOrderComplianceDeadline({ madeOn: lagosToday(), windowDays: days, counting: orderCounting });
    } catch {
      return { status: "error" as const };
    }
  }, [orderWindow, orderCounting]);
  const clearOrderCapture = () => {
    setOrderEnabled(false);
    setOrderType("Order");
    setOrderDescription("");
    setOrderWindow("");
    setOrderCounting("days");
    setOrderManualDeadline("");
  };

  // ROUND 2 — D2: the application filed/moved at this sitting — captured
  // alongside the endorsement, recorded after the proceeding lands
  // (proceedingId linkage). The description is the lawyer's verbatim text;
  // the return date is the court's own date, recorded as given.
  const [applicationEnabled, setApplicationEnabled] = useState(false);
  const [applicationType, setApplicationType] = useState("Motion on Notice");
  const [applicationDescription, setApplicationDescription] = useState("");
  const [applicationReturnDate, setApplicationReturnDate] = useState("");

  const applicationCapture: SittingApplicationCapture | null = applicationEnabled && applicationDescription.trim()
    ? {
        applicationType: applicationType.trim() || undefined,
        description: applicationDescription,
        returnDate: applicationReturnDate || undefined,
      }
    : null;
  const clearApplicationCapture = () => {
    setApplicationEnabled(false);
    setApplicationType("Motion on Notice");
    setApplicationDescription("");
    setApplicationReturnDate("");
  };

  const text = draft?.text ?? "";
  const nextDate = draft?.nextDate ?? null;

  // ROUND 49 (owner spec, image_cddce7): INTENT DETECTION & ROUTING — the
  // Endorsement | Case Note segmented control. The classifier suggests from
  // the live text (registry searches / follow-ups → Case Note; any outcome
  // language → Endorsement) until the user explicitly picks one; an explicit
  // pick is never overridden. A case note saves as type "user" (the matter's
  // Notes surface) with the extracted action items as separate bullets — it
  // never pollutes the Endorsements tab.
  const [noteType, setNoteType] = useState<"endorsement" | "user">("endorsement");
  const [noteTypeTouched, setNoteTypeTouched] = useState(false);
  const suggestedIntent = useMemo(() => classifyCourtIntent(text), [text]);
  useEffect(() => {
    if (noteTypeTouched) return;
    setNoteType(suggestedIntent === "case_note" ? "user" : "endorsement");
  }, [suggestedIntent, noteTypeTouched]);

  const isMine = (matter.assignedUsers || []).includes(viewerId);
  const responsibleNames = (matter.assignedUsers || []).map((id) => userNames[id] ?? id);
  const captureBusy = dictation.phase === "recording" || dictation.phase === "processing" || dictation.phase === "queued";
  // ROUND 49: the extracted tasks also ride into the case-note jacket as
  // bullet lines (one per line — never a run-on paragraph).
  const actionItemTexts = useMemo(
    () => (extraction?.tasks ?? []).map((task) => task.title).filter(Boolean),
    [extraction],
  );

  const saveState = useOutcomeSave({
    matter,
    events,
    viewerId,
    viewerName,
    eventTypeNames,
    nextDate,
    addToDiary,
    setAsMatterNextDate,
    sittingDateISO: sittingDate,
    actionItems: actionItemTexts,
    // ROUND 1 — C4: the sitting's order rides the save — linked by
    // proceedingId once the proceeding transaction lands.
    order: orderCapture,
    // ROUND 2 — D2: the application filed at the sitting rides the save too.
    application: applicationCapture,
    onTextCleared: () => onTextChange(""),
    onNextDateCleared: () => onNextDateChange(null),
    onOrderCleared: clearOrderCapture,
    onApplicationCleared: clearApplicationCapture,
    onSaved,
  });

  useEffect(() => {
    textAreaRef.current?.focus();
  }, []);
  useEffect(() => {
    const node = textAreaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.max(node.scrollHeight, 132)}px`;
  }, [text]);

  // Detection, debounced 500ms — never touches a manual date. ROUND 25: the
  // same debounce runs the actionable structured extraction (tasks /
  // reminders linked to the active matter); the detected-date scan itself
  // lives in ComposerNextDate (same 500ms cadence).
  useEffect(() => {
    if (!text.trim()) {
      setExtraction(null);
      return;
    }
    const timer = window.setTimeout(() => setExtraction(extractCourtroomActions(text)), 500);
    return () => window.clearTimeout(timer);
  }, [text]);

  return (
    <PaneLayout
      scrollerClassName="space-y-3 px-3 py-3"
      dockClassName="space-y-2"
      dock={
        <>
          <DictationBar
            phase={dictation.phase}
            elapsedMs={dictation.elapsedMs}
            energy={dictation.energy}
            transcriptSoFar={dictation.transcriptSoFar}
            error={dictation.error ?? captureError}
            supported={dictation.supported}
            canUseVox={canUseVox}
            onStart={onStartDictation}
            onStop={onStopDictation}
            onDiscardAndLeave={onDiscardAndLeave}
            onWriteEndorsement={() => textAreaRef.current?.focus()}
            onUnlockVox={onUnlockVox}
          />
          {/* ROUND 49 — the intent segmented control (Endorsement | Case
              Note) + the Vox bridge. Suggested by the classifier; a pick is
              final for this draft. */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1" role="group" aria-label="Record as">
              {(["endorsement", "user"] as const).map((value) => (
                <Button
                  key={value}
                  variant={noteType === value ? "primary" : "secondary"}
                  size="sm"
                  aria-pressed={noteType === value}
                  onClick={() => {
                    setNoteType(value);
                    setNoteTypeTouched(true);
                  }}
                >
                  {value === "endorsement" ? "Endorsement" : "Case Note"}
                </Button>
              ))}
              {suggestedIntent === "case_note" && !noteTypeTouched ? (
                <span className="text-2xs italic text-subtle">Suggested — registry search / follow-up</span>
              ) : null}
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={!canUseVox || !text.trim()}
              onClick={() => onOpenInVox(text, matter.id, matter.title)}
              title="Continue in Vox with this text and the active matter — no re-recording"
            >
              Open in Vox →
            </Button>
            {onAskAloa ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  onAskAloa(
                    `Help me prepare for the next hearing in ${matter.title}. Explain the matter and what needs attention.`,
                    matter.id,
                    matter.title,
                  )
                }
                title="Ask ALOA about this matter and hearing"
              >
                Ask ALOA →
              </Button>
            ) : null}
          </div>
          <Button
            variant="primary"
            size="lg"
            type="button"
            fullWidth
            minTouchTarget
            loading={saveState.isSaving}
            disabled={!text.trim() || captureBusy}
            onClick={() => void saveState.save(noteType, text, captureBusy)}
          >
            {noteType === "user"
              ? addToDiary
                ? "Save Case Notes & Add to Diary"
                : "Save Case Notes"
              : "Save endorsement"}
          </Button>
        </>
      }
    >
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        Record outcome
      </h2>
        <div>
          <p className="break-words text-sm font-bold text-strong">{matter.title}</p>
          {nextHearingDayLabel ? <p className="text-sm text-body">{nextHearingDayLabel}</p> : null}
        </div>
        {!isMine ? (
          <p className="rounded-sm bg-status-info/10 px-3 py-2 text-xs font-medium text-status-info">
            For {responsibleNames.join(", ")} — endorsement to the matter, next date to their diary.
          </p>
        ) : null}

        <SectionErrorBoundary sectionName="Endorsement text">
          <Textarea
            ref={textAreaRef}
            value={text}
            onChange={(event) => onTextChange(event.target.value)}
            rows={6}
            label={noteType === "user" ? "Case note text" : "Endorsement text"}
            placeholder={
              noteType === "user"
                ? "Type or dictate the follow-up / registry search note."
                : "Type or dictate today's outcome."
            }
            containerClassName="mt-1"
            aria-label="Editable endorsement"
          />
          {noteType === "user" ? (
            <p className="mt-1 text-xs text-subtle">
              Saves to the matter's Notes surface — registry searches and follow-ups never land in Endorsements. Action items become bullet lines.
            </p>
          ) : null}
          {text.trim() || nextDate ? <p className="mt-1 text-xs text-subtle">Draft saved on this device</p> : null}
        </SectionErrorBoundary>

        {/* ROUND 25 — the cleanup-pass status, the on-demand re-run and the
            raw transcript kept beside the cleaned, editable draft. */}
        <DictationReviewPanel
          cleanupPhase={cleanupPhase}
          rawTranscript={draft?.rawTranscript}
          onRunCleanup={onRunCleanup}
          canRunCleanup={Boolean(text.trim()) && cleanupPhase !== "cleaning" && !captureBusy}
        />

        {/* ROUND 1 — Workstream B2: the save is ONE server transaction
            (proceeding + note + diary + field + audit, atomic). The old
            partial-failure banner ("Note saved. Diary not updated." with a
            Retry button) is retired — a save either lands whole or fails
            whole, and a failure keeps the draft for the retry press. */}

        {/* PHASE C (ALOA audit §10) — the SITTING DATE field: defaults to
            today; counsel recording yesterday's sitting backdates the
            jacket's Date line so the file reads the true sitting, and the
            endorsement list keeps its chronological order (it sorts by the
            jacket Date line, never the save moment). */}
        <div className="flex items-end gap-2">
          <Input
            type="date"
            label="Sitting date"
            hint={sittingDate ? "The jacket's Date line will read this date." : "Empty = today (the save moment)."}
            value={sittingDate}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(event) => {
              const iso = event.target.value || "";
              setSittingDate(iso);
              onSittingDateChange(iso);
            }}
            aria-label="Sitting date"
            containerClassName="flex-1"
          />
        </div>

        {/* ROUND 25 — the NEXT DATE container: the one-tap detected-date
            banner (Set as next date / Dismiss), risk chips, toggles. */}
        <ComposerNextDate
          matter={matter}
          events={events}
          matters={matters}
          viewerId={viewerId}
          userNames={userNames}
          text={text}
          nextDate={nextDate}
          addToDiary={addToDiary}
          setAsMatterNextDate={setAsMatterNextDate}
          onToggleAddToDiary={() => setAddToDiary((value) => !value)}
          onToggleSetAsMatterNextDate={() => setSetAsMatterNextDate((value) => !value)}
          onNextDateChange={onNextDateChange}
          onNextDateFocused={onNextDateFocused}
        />

        {/* ROUND 25 — ACTIONABLE EXTRACTION: separated, one-tap items
            auto-associated with the active matter. */}
        <DetectedActionsList
          tasks={extraction?.tasks ?? []}
          reminders={extraction?.reminders ?? []}
          createdActions={createdActions}
          onCreate={(action) => void createAction(action)}
        />

        {/* ROUND 1 — C4: THE ORDER THE COURT MADE — the structured capture
            recorded with this sitting. The order text is the lawyer's verbatim
            typing/dictation (never re-worded); a stated window computes its
            deadline with the SAME engine the server verifies with; no stated
            window surfaces the verify note and offers the manual deadline. */}
        <div className="rounded-md border border-hairline bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between gap-2">
            <Button
              variant={orderEnabled ? "primary" : "secondary"}
              size="sm"
              type="button"
              aria-pressed={orderEnabled}
              onClick={() => setOrderEnabled((v) => !v)}
              title="Capture the order the court made at this sitting — its own window and compliance deadline"
            >
              {orderEnabled ? "✓ Order made at this sitting" : "An order was made at this sitting"}
            </Button>
            {orderEnabled ? (
              <Button variant="ghost" size="sm" type="button" onClick={clearOrderCapture}>
                Clear
              </Button>
            ) : null}
          </div>
          {orderEnabled ? (
            <div className="mt-2 space-y-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input
                  label="Order type"
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value)}
                  placeholder="Order / Ruling / Judgment"
                  inputClassName="text-sm"
                />
                <Input
                  type="number"
                  label="The window the court stated"
                  value={orderWindow}
                  onChange={(e) => setOrderWindow(e.target.value)}
                  placeholder="e.g. 30"
                  min={1}
                  inputClassName="text-sm"
                />
                <Select
                  label="Counting"
                  value={orderCounting}
                  onChange={(e) => setOrderCounting(e.target.value as "days" | "months")}
                  selectClassName="h-[38px] text-sm"
                >
                  <option value="days">days</option>
                  <option value="months">months</option>
                </Select>
              </div>
              <Textarea
                label="The order — verbatim"
                value={orderDescription}
                onChange={(e) => setOrderDescription(e.target.value)}
                rows={2}
                placeholder="Type or dictate the order exactly as the court made it — never re-worded."
              />
              {orderDeadlinePreview?.status === "computed" ? (
                <p className="text-xs font-medium text-status-info">
                  Computed deadline: {formatLagosDayKeyLong(orderDeadlinePreview.deadlineDayKey)} — verified by the same calculator on save.
                </p>
              ) : null}
              {orderDeadlinePreview && orderDeadlinePreview.status === "error" ? (
                <p className="text-xs font-medium text-status-danger">That window is not computable — check the number and counting.</p>
              ) : null}
              {orderDeadlinePreview === null && !orderManualDeadline ? (
                <p className="text-xs text-subtle">{ORDER_WINDOWLESS_VERIFY_NOTE}</p>
              ) : null}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  type="date"
                  label="No stated window — set deadline manually"
                  value={orderManualDeadline}
                  onChange={(e) => setOrderManualDeadline(e.target.value)}
                  inputClassName="h-[38px] text-sm"
                  hint="Counsel's own date — no window needed"
                />
                <p className="self-end text-2xs text-subtle">
                  The order is recorded with the sitting and linked to it — the matter's lawyers get the 7 / 2 / 0-day and overdue reminders.
                </p>
              </div>
            </div>
          ) : null}
        </div>

        {/* ROUND 2 — D2: THE APPLICATION FILED AT THIS SITTING — the
            structured capture recorded with the sitting. The application
            text is the lawyer's verbatim typing/dictation (never re-worded);
            the return date is the court's own date, recorded as given —
            never computed, never guessed. */}
        <div className="rounded-md border border-hairline bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between gap-2">
            <Button
              variant={applicationEnabled ? "primary" : "secondary"}
              size="sm"
              type="button"
              aria-pressed={applicationEnabled}
              onClick={() => setApplicationEnabled((v) => !v)}
              title="Capture the application the firm filed or moved at this sitting"
            >
              {applicationEnabled ? "✓ Application filed at this sitting" : "An application was filed at this sitting"}
            </Button>
            {applicationEnabled ? (
              <Button variant="ghost" size="sm" type="button" onClick={clearApplicationCapture}>
                Clear
              </Button>
            ) : null}
          </div>
          {applicationEnabled ? (
            <div className="mt-2 space-y-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  label="Application type"
                  value={applicationType}
                  onChange={(e) => setApplicationType(e.target.value)}
                  placeholder="Motion on Notice / Ex Parte / Summon"
                  inputClassName="text-sm"
                />
                <Input
                  type="date"
                  label="Return date the court gave (optional)"
                  value={applicationReturnDate}
                  onChange={(e) => setApplicationReturnDate(e.target.value)}
                  inputClassName="h-[38px] text-sm"
                  hint="The court's own date — recorded as given"
                />
              </div>
              <Textarea
                label="The application — verbatim"
                value={applicationDescription}
                onChange={(e) => setApplicationDescription(e.target.value)}
                rows={2}
                placeholder="Type or dictate the application exactly as filed — what was moved and on what grounds."
              />
              <p className="text-2xs text-subtle">
                The application is recorded with the sitting and linked to it — its status lives on the matter's Applications card.
              </p>
            </div>
          ) : null}
        </div>
    </PaneLayout>
  );
};

export default OutcomeComposer;
