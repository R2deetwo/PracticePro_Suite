/**
 * ROUND 22 — inline edits inside Court Mode, with the institutional audit
 * trail. Two actions, both behind ONE visible Save press (no silent writes):
 *
 *   saveEndorsement — edits the saved endorsement (the LAST ENDORSEMENT note)
 *     via updateItem('notePages'), then writes a firmActivity row naming
 *     the editor, the matter and the moment. When the edited jacket's
 *     "Next Adjourned Date:" line changed, the re-fix goes through the
 *     proceedings transaction (ROUND 1 — Workstream B2).
 *   saveNextDate — edits the upcoming matter date. A real diary event is
 *     moved via updateItem('events') (its original duration preserved);
 *     the matter's next date itself — a synthesized hearing's date, or the
 *     field-follow when the moved hearing was the matter's next date — is
 *     written ONLY by the server transaction now (recordProceeding, kind
 *     'refix', source 'inline_edit'): the proceedings row, the mechanical
 *     case note, the linked diary row, the field and the audit trail land
 *     atomically. Since ROUND 25, an EMPTY date on a synthesized hearing
 *     RESETS the matter's next date ("Needs a new date"); a real diary
 *     event always keeps a date (cancel instead).
 *
 * Errors: updateItem / the transaction surface the server's verbatim
 * rejection and roll back; the actions return false so the editor STAYS
 * OPEN (nothing is silently discarded). Success toasts name the audit trail.
 */
import { useCallback, useState } from "react";
import type { CalendarEvent, Matter, NotePage } from "../../../types";
import { useDataActions } from "../../../contexts/DataContext";
import { useUI } from "../../../contexts/UIContext";
import { useEndorsementNotify } from "../../../hooks/useEndorsementNotify";
import { useRecordProceeding } from "../../../hooks/useRecordProceeding";
import { endorsementBodyOf, isRecurringInstanceId, SYNTHESIZED_HEARING_ID_PREFIX } from "../courtModeUtils";
import { dayKeyOf } from "./format";
// ROUND 54 (owner spec 2026-12-07, unified dates): the Lagos composer + the
// endorsement date-line parser. ROUND 1 (workstream B2): the canonical
// court-date writer is the server transaction (convex/proceedings.ts).
import { composeLagosEventDate, lagosToday } from "../../../utils/lagosDate";
import { parseNextAdjournedDayKey } from "../../../utils/courtDateSync";
import { buildRefixArgs } from "../../../utils/proceedingRefix";

/** The exact event object to patch, matched the way updateItem does (id/_id —
 * Convex rows carry _id at runtime even though the client type omits it). */
const findEvent = (events: CalendarEvent[], eventId: string): CalendarEvent | null =>
  (events || []).find(
    (candidate) =>
      candidate.id === eventId || (candidate as { _id?: string })._id === eventId,
  ) || null;

export function useCourtInlineEdit() {
  const { updateItem, logActivity } = useDataActions();
  const { addToast } = useUI();
  const notifyEndorsement = useEndorsementNotify();
  const recordProceeding = useRecordProceeding();
  const [isSaving, setIsSaving] = useState(false);

  const saveEndorsement = useCallback(
    async (matter: Matter, note: NotePage, content: string): Promise<boolean> => {
      const trimmed = content.trim();
      if (!trimmed || isSaving) return false;
      if (trimmed === (note.content || "").trim()) {
        addToast("No changes to save.", { type: "info" });
        return false;
      }
      setIsSaving(true);
      try {
        await updateItem(
          "notePages",
          { id: note.id, content: trimmed, updatedAt: new Date().toISOString() },
          // ROUND 23 (owner vocabulary): "Endorsement" — never "Court
          // endorsement"; there is no need to say "court" to a lawyer.
          "Endorsement",
        );
        // The institutional audit trail — a firmActivity row names the
        // editor, the matter and the moment (visible firm-wide).
        logActivity("Edited an endorsement", "Matter", matter.id, matter.title, matter.id);
        // ROUND 23 (owner spec §4): the matter's attached users are notified
        // of the edit — best-effort, never blocks the save.
        notifyEndorsement({
          matterId: matter.id,
          noteId: note.id,
          action: "edited",
          snippet: endorsementBodyOf(trimmed),
        });
        addToast("Endorsement updated — logged to the firm activity trail.", { type: "success" });
        // ROUND 54 (owner spec 2026-12-07, unified dates) → ROUND 1 (B2): the
        // endorsement's "Next Adjourned Date:" line is a FIRST-CLASS write —
        // editing it re-fixes the matter's next date through the ONE server
        // transaction (proceedings row + mechanical case note + linked diary
        // row + field + audit, atomic). Best-effort: the note itself is
        // already saved; a transaction failure is surfaced, never fatal.
        try {
          const endorsedDay = parseNextAdjournedDayKey(trimmed);
          const currentField = (matter.nextAdjournedDate || "").slice(0, 10);
          if (endorsedDay && endorsedDay !== currentField) {
            await recordProceeding(
              buildRefixArgs(
                { matter, newDayKey: endorsedDay, source: "inline_edit" },
                lagosToday(),
              ),
            );
            addToast(
              `Endorsement next date (${endorsedDay}) synced to the matter and the diary.`,
              { type: "success" },
            );
          }
        } catch {
          addToast("The endorsement saved, but its next date could not be synced to the diary.", {
            type: "warning",
          });
        }
        return true;
      } catch {
        // updateItem surfaced the server's verbatim rejection and rolled
        // back — keep the editor open with the lawyer's text intact.
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [updateItem, logActivity, notifyEndorsement, addToast, recordProceeding, isSaving],
  );

  const saveNextDate = useCallback(
    async (args: {
      matter: Matter;
      hearing: { id: string; date: string };
      dateISO: string;
      timeHHmm: string | null;
      events: CalendarEvent[];
    }): Promise<boolean> => {
      const { matter, hearing, dateISO, timeHHmm, events } = args;
      if (isSaving) return false;
      // ROUND 23 (parity): a recurrence EXPANSION INSTANCE is a virtual
      // occurrence, not a stored row — patching it would move the whole
      // series' anchor. The recurring series is edited on the calendar.
      if (isRecurringInstanceId(hearing.id)) {
        addToast("That is a recurring diary item — edit the series on the calendar.", { type: "info" });
        return false;
      }
      // ROUND 25 (owner bug report 2026-11-28): the clean RESET — a
      // synthesized (matter-level) date saves EMPTY, clearing the matter's
      // next-adjourned date so it drops back to "Needs a new date". A real
      // diary event still requires a date (it is a scheduled sitting, not a
      // flag — moving it to "" would corrupt the diary).
      const isSynthesized = hearing.id.startsWith(SYNTHESIZED_HEARING_ID_PREFIX);
      if (!dateISO && !isSynthesized) return false;
      setIsSaving(true);
      try {
        if (isSynthesized) {
          // No STORED diary event — the date lived only on the matter field.
          // ROUND 1 (B2): the canonical writer is the server transaction
          // (refix): the field moves AND the linked diary row is created /
          // moved / ghost-cancelled in step, atomically, with the proceedings
          // row + mechanical case note + audit trail.
          const result = await recordProceeding(
            buildRefixArgs(
              { matter, newDayKey: dateISO, timeHHmm, source: "inline_edit" },
              lagosToday(),
            ),
          );
          addToast(
            dateISO
              ? `Next date updated — logged to the firm activity trail.${
                  result?.eventCreated ? " (Added to the diary.)" : result?.eventMoved ? " (Diary date moved.)" : ""
                }`
              : "Next date cleared — the matter needs a new date.",
            { type: "success" },
          );
          return true;
        } else {
          if (!dateISO) return false; // unreachable — guarded above
          const event = findEvent(events, hearing.id);
          if (!event) {
            addToast("That diary item is no longer available. Please reopen the matter.", { type: "error" });
            return false;
          }
          const date = composeLagosEventDate(dateISO, timeHHmm);
          const patch: Record<string, unknown> = {
            id: event.id,
            date,
            updatedAt: new Date().toISOString(),
          };
          if (event.endDate) {
            const durationMs =
              new Date(event.endDate).getTime() - new Date(event.date).getTime();
            if (Number.isFinite(durationMs) && durationMs > 0) {
              patch.endDate = new Date(new Date(date).getTime() + durationMs).toISOString();
            }
          }
          await updateItem("events", patch, "Court date");
          // Keep the matter's next-adjourned flag in step when it pointed at
          // the hearing that just moved (never left stale by a silent write) —
          // through the transaction, which LINKS the just-moved row (never a
          // duplicate) and writes the proceedings + audit trail.
          if (matter.nextAdjournedDate && dayKeyOf(matter.nextAdjournedDate) === dayKeyOf(hearing.date)) {
            try {
              await recordProceeding(
                buildRefixArgs(
                  { matter, newDayKey: dateISO, timeHHmm, source: "inline_edit" },
                  lagosToday(),
                ),
              );
            } catch {
              addToast("The diary date moved; the matter's next date could not be updated.", {
                type: "warning",
              });
            }
          }
        }
        addToast("Next date updated — logged to the firm activity trail.", { type: "success" });
        return true;
      } catch {
        // updateItem / the transaction surfaced the server's verbatim
        // rejection and rolled back.
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [updateItem, addToast, recordProceeding, isSaving],
  );

  return { isSaving, saveEndorsement, saveNextDate };
}
