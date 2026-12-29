/**
 * Round 1 — Workstream B2: the composer's save is ONE transaction now.
 *
 * ROUND 19's three-step client sequence (1) note, then (2) the diary event,
 * then (3) the matter's next-adjourned-date patch — with the partial-failure
 * retry machinery — is superseded by the server transaction
 * (convex/proceedings.ts recordProceeding): the proceeding row, the
 * endorsement note, the diary row, the field write and the audit trail land
 * ATOMICALLY. The call either lands whole or fails whole (the server's
 * verbatim rejection is surfaced and the draft stays untouched); the
 * partial-failure state can no longer occur and its retry banner is retired.
 */
import { useState } from "react";
import type { CalendarEvent, Matter } from "../../../types";
import { useDataActions } from "../../../contexts/DataContext";
import { useUI } from "../../../contexts/UIContext";
import { useEndorsementNotify } from "../../../hooks/useEndorsementNotify";
import { useRecordProceeding } from "../../../hooks/useRecordProceeding";
// ROUND 1 — C4: the composer records TODAY's sitting — the lagos wall-clock
// day key mirrors the server's lagosTodayDayKey.
import { lagosToday } from "../../../utils/lagosDate";
// ROUND 1 — C4: the sitting's order rides the record — recordCourtOrder,
// linked to the landed proceeding row.
import { useRecordCourtOrder } from "../../../hooks/useCourtOrders";
// ROUND 2 — D2: the application the firm filed at/for this sitting rides the
// record too — recordApplication, linked to the landed proceeding row.
import { useRecordApplication } from "../../../hooks/useApplications";
import { useFeatureResult } from "../useFeatureResult";
import { buildOutcomePlan, diaryDayLabel, endorsementBodyOf, OutcomeDraft } from "../courtModeUtils";

export interface SavedNotePlan {
  note: { matterId: string; title: string; content: string; type: "endorsement" | "user" };
  event: Record<string, unknown> | null;
  matterPatch: { nextAdjournedDate: string } | null;
}

/** ROUND 1 — C4: the order the court made at THIS sitting, captured in the
 *  composer and recorded right after the proceeding lands (proceedingId
 *  linkage). The order text is the lawyer's verbatim typing/dictation; the
 *  deadline is computed by the same engine the server verifies with. */
export interface SittingOrderCapture {
  orderType?: string;
  description: string;
  windowDays?: number | null;
  counting?: "days" | "months" | null;
  manualDeadline?: string;
}

/** ROUND 2 — D2: the application the firm filed (or moved) at THIS sitting,
 *  captured in the composer and recorded right after the proceeding lands
 *  (proceedingId linkage). The description is the lawyer's verbatim
 *  typing/dictation; the return date is the court's own date, recorded as
 *  given — never computed, never guessed. */
export interface SittingApplicationCapture {
  applicationType?: string;
  description: string;
  returnDate?: string;
}

export interface UseOutcomeSaveArgs {
  matter: Matter;
  events: CalendarEvent[];
  viewerId: string;
  viewerName: string;
  eventTypeNames: string[];
  nextDate: OutcomeDraft["nextDate"];
  addToDiary: boolean;
  setAsMatterNextDate: boolean;
  /** PHASE C: the sitting date ("" = today, the save moment). */
  sittingDateISO?: string;
  /** ROUND 49: extracted action items — bullet lines in the case-note jacket. */
  actionItems?: string[];
  /** ROUND 1 — C4: the order made at this sitting (recorded after the
   *  proceeding lands, linked by proceedingId). */
  order?: SittingOrderCapture | null;
  /** ROUND 2 — D2: the application filed/moved at this sitting (recorded
   *  after the proceeding lands, linked by proceedingId). */
  application?: SittingApplicationCapture | null;
  onTextCleared: () => void;
  onNextDateCleared: () => void;
  onOrderCleared?: () => void;
  onApplicationCleared?: () => void;
  onSaved: () => void;
}

const serverMessage = (error: unknown): string | null => {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return null;
};

/** Add whole days to a Lagos day key ('YYYY-MM-DD') — the same arithmetic the
 *  order writer uses, so a computed deadline never disagrees with the order. */
function addDaysKey(dayKey: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ""));
  if (!m || !Number.isFinite(days)) return "";
  const next = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

export function useOutcomeSave(args: UseOutcomeSaveArgs) {
  const { matter, events, viewerId, viewerName, eventTypeNames, nextDate, addToDiary, setAsMatterNextDate, actionItems } = args;
  // PHASE C: read via args (kept out of the destructure so the diff stays
  // minimal — buildPlan reads args.sittingDateISO directly).
  const { addToast } = useUI();
  const notifyEndorsement = useEndorsementNotify();
  const recordProceeding = useRecordProceeding();
  const recordCourtOrder = useRecordCourtOrder();
  // PHASE 3 producer (court): a recorded outcome puts a next-actions strip on
  // the matter. The hook swallows its own failure — the sitting already stands.
  const { record: recordFeatureResult } = useFeatureResult();
  const recordApplication = useRecordApplication();
  const [isSaving, setIsSaving] = useState(false);

  const buildPlan = (draft: OutcomeDraft): SavedNotePlan =>
    buildOutcomePlan(draft, { matter, events, viewerId, viewerName, eventTypeNames, nowISO: new Date().toISOString(), sittingDateISO: args.sittingDateISO || undefined, actionItems });

  const save = async (noteType: "endorsement" | "user", text: string, captureBusy: boolean) => {
    if (!text.trim() || captureBusy || isSaving) return;
    const plan = buildPlan({ matterId: matter.id, noteType, text, nextDate, addToDiary, setAsMatterNextDate });
    setIsSaving(true);
    try {
      // ONE server transaction: proceeding + endorsement note + diary row +
      // the field write + the audit row — atomic, all-or-nothing.
      const result = await recordProceeding({
        matterId: matter.id,
        kind: "sitting",
        // PHASE C: a backdated sitting must be recorded AS that date — the
        // proceeding row and its audit trail used to say "today" while the
        // jacket was backdated.
        sittingDate: args.sittingDateISO || undefined,
        endorsementText: plan.note.content,
        noteType: plan.note.type,
        nextAdjournedDate: nextDate?.dateISO || "",
        nextAdjournedTime: nextDate?.timeHHmm || undefined,
        purpose: nextDate?.purpose || undefined,
        // the toggles preserve ROUND 21/54 semantics exactly:
        //   setAsMatterNextDate + a picked date → the field moves;
        //   no date picked → the note records, the field is NEVER cleared
        //   (a purpose-only draft is not a conclusion).
        updateMatterNextDate: setAsMatterNextDate && Boolean(nextDate?.dateISO),
        addToDiary,
        eventType: plan.event ? (plan.event.type as string) : undefined,
        eventTitle: plan.event ? (plan.event.title as string) : undefined,
        source: "court_mode",
        idempotencyKey: crypto.randomUUID(),
      });

      // PHASE 3 producer (court): the outcome is recorded, so the matter gains
      // "draft the next steps / open the matter" — and a reminder action ONLY
      // when the order's own inputs give a real computed deadline. The hook
      // swallows its own failure; the sitting already stands.
      if (result?.proceedingId) {
        const order = args.order as any;
        const madeOn = args.sittingDateISO || lagosToday();
        const deadline = order?.manualDeadline
          || (order?.windowDays ? addDaysKey(madeOn, Number(order.windowDays)) : '');
        void recordFeatureResult({
          matterId: matter.id,
          source: 'court',
          artifactType: 'proceeding',
          artifactId: String(result.proceedingId),
          // A reminder is offered ONLY when the order's own inputs give a real
          // computed deadline — never an invented one.
          facts: { orderDeadlines: deadline && order ? [deadline] : [] },
        });
      }

      // ROUND 23 (owner spec §4): the matter's attached users are notified
      // that an endorsement was recorded — best-effort, never blocks.
      notifyEndorsement({
        matterId: matter.id,
        action: "created",
        snippet: endorsementBodyOf(plan.note.content),
      });

      // ROUND 1 — C4: the order made at this sitting, recorded right after
      // the proceeding landed and LINKED to its row. The proceeding and the
      // order are each atomic; if the order is refused (a deadline mismatch
      // the recompute-verify caught, say), the SITTING stands and the order
      // is honestly reported as not recorded — recoverable from the
      // matter's Court Orders card (the proceedingId linkage is optional).
      // The sitting's text/next-date still clear below (the sitting IS
      // saved) so a second Save cannot duplicate the note/proceeding —
      // the old early `return` kept the whole draft and invited one.
      let orderRecorded = false;
      if (args.order && result?.proceedingId) {
        try {
          await recordCourtOrder({
            matterId: matter.id,
            proceedingId: String(result.proceedingId),
            orderType: args.order.orderType,
            description: args.order.description,
            // A backdated sitting's order is made on that sitting's date.
            madeOn: args.sittingDateISO || lagosToday(),
            windowDays: args.order.windowDays ?? null,
            counting: args.order.counting ?? null,
            manualDeadline: args.order.manualDeadline,
            source: "court_mode",
            note: "Order made at the sitting",
          });
          orderRecorded = true;
        } catch (orderError) {
          addToast(
            `The sitting recorded, but the order did not — ${
              serverMessage(orderError) || "check the order's window and deadline"
            } You can record it from the matter's Court Orders card.`,
            { type: "error" }
          );
          // The sitting stands; the order capture stays for a retry from the card.
        }
      }

      // ROUND 2 — D2: the application filed/moved at this sitting, recorded
      // right after the proceeding landed and LINKED to its row. The
      // proceeding and the application are each atomic; if the application
      // is refused (a bad return date, say), the SITTING stands and the
      // application is honestly reported as not recorded — recoverable from
      // the matter's Applications card (the proceedingId linkage is
      // optional). The text still clears — the sitting is saved.
      let applicationRecorded = false;
      if (args.application && result?.proceedingId) {
        try {
          await recordApplication({
            matterId: matter.id,
            proceedingId: String(result.proceedingId),
            applicationType: args.application.applicationType,
            description: args.application.description,
            // A backdated sitting's application was filed/moved on that date.
            filedOn: args.sittingDateISO || lagosToday(),
            returnDate: args.application.returnDate || "",
            source: "court_mode",
            note: "Application recorded at the sitting",
          });
          applicationRecorded = true;
        } catch (applicationError) {
          addToast(
            `The sitting recorded, but the application did not — ${
              serverMessage(applicationError) || "check the return date"
            } You can record it from the matter's Applications card.`,
            { type: "error" }
          );
          // The sitting stands; the application capture stays for a retry.
        }
      }

      const diarySuffix =
        result?.eventCreated && result?.eventId
          ? ` · added to diary for ${diaryDayLabel(nextDate?.dateISO || "")}`
          : result?.eventMoved
            ? ` · diary date moved to ${diaryDayLabel(nextDate?.dateISO || "")}`
            : "";
      addToast(
        `${noteType === "endorsement" ? "Endorsement" : "Case notes"} saved${
          orderRecorded ? " · order recorded" : ""
        }${applicationRecorded ? " · application recorded" : ""}${diarySuffix}`,
        { type: "success" },
      );
      // The sitting is saved — clear the text and next date ALWAYS (a failed
      // order/application keeps its own capture for a card retry, never a
      // duplicate sitting).
      args.onTextCleared();
      args.onNextDateCleared();
      if (orderRecorded) args.onOrderCleared?.();
      if (applicationRecorded) args.onApplicationCleared?.();
      args.onSaved();
    } catch (error) {
      // The server's verbatim rejection — nothing landed (atomic rollback);
      // the draft stays untouched for the next Save press.
      addToast(serverMessage(error) || "Could not save this note. Please try again.", { type: "error" });
    } finally {
      setIsSaving(false);
    }
  };

  return { isSaving, save };
}
