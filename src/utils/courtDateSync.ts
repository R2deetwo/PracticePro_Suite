/**
 * ROUND 54 (owner spec 2026-12-07, unified dates chunk) — THE single
 * canonical court-date writer. Before this round, a matter's next court
 * date lived in three unlinked places that could drift apart:
 *
 *   1. `matters.nextAdjournedDate` (the field the forms and the reminder
 *      pipeline read),
 *   2. the diary `events` row (the thing the calendar and My/Firm Diary
 *      render), and
 *   3. the endorsement jacket's "Next Adjourned Date:" text line.
 *
 * Each write path touched at most one of them (a Court Mode move updated
 * the event and the field; an endorsement edit updated NEITHER; the matter
 * form's field updated NOTHING but itself), so a date set in one surface
 * went stale in the others and duplicate diary rows were guarded in only
 * one path (Court Mode's outcome plan).
 *
 * THIS module is the one writer every audited surface funnels through
 * (Court Mode's synthesized NEXT DATE save, the Endorsement editor's date
 * line, and the matter form's next-adjourned-date input). One call keeps
 * the field and the canonical event row in step — in place, never
 * duplicated:
 *
 *   - a court event already sits on the new date → the FIELD moves to it
 *     (no second row is ever created);
 *   - the upcoming hearing the field pointed at (same day, future, not
 *     cancelled) → MOVED in place to the new date (time preserved unless
 *     the caller passes one);
 *   - nothing on that date → ONE canonical linked event row is created
 *     (type "Court Hearing", the matter's court/division/team, provenance
 *     `source: 'adjournment_sync'`) so the date is visible on the main
 *     calendar, My/Firm Diary AND the reminder engine — the pseudo-hearing
 *     synthesis in getCourtHearings then stands down (its guard sees the
 *     real row) so nothing renders twice;
 *   - clearing the date cancels ONLY a sync-created row (a real sitting the
 *     lawyer scheduled is never touched) — no stale dates are left behind.
 *
 * Pure orchestration over injected `updateItem`/`addItem` (the DataContext
 * actions): no React, no direct Convex calls, fully unit-testable in
 * tests/unit/courtDateSync.test.ts.
 */
import type { CalendarEvent, Matter } from "../types";
import {
  composeLagosEventDate,
  lagosDayKeyOf,
  lagosTimeOf,
  lagosToday,
} from "./lagosDate";

/** Provenance stamp on the canonical event row created by this module. */
export const ADJOURNMENT_SYNC_SOURCE = "adjournment_sync";

/** Provenance stamp on the canonical row, mirrored onto the client type. */
export type CourtEventSource = typeof ADJOURNMENT_SYNC_SOURCE;

const COURT_TYPE_RE = /court|hearing|mention|trial|arraignment|ruling|adjourn/i;

/** The court-ish event types (matches the reader-side classifier in
 *  courtModeUtils.isCourtEvent). */
export function isCourtTypeLike(type?: string | null): boolean {
  return COURT_TYPE_RE.test(type || "");
}

/** Active, court-type events linked to a matter — the candidate pool for
 *  every guard below (cancelled rows are history, not duplicates). */
export function activeCourtEventsForMatter(
  events: CalendarEvent[],
  matterId: string,
): CalendarEvent[] {
  return (events || []).filter(
    (event) =>
      event.matterId === matterId &&
      event.status !== "Cancelled" &&
      isCourtTypeLike(event.type),
  );
}

/** The active court event for this matter already sitting on `dayKey`, if
 *  any — the duplicate guard every creation path consults. */
export function findActiveCourtEventOnDay(
  events: CalendarEvent[],
  matterId: string,
  dayKey: string,
): CalendarEvent | undefined {
  if (!dayKey) return undefined;
  return activeCourtEventsForMatter(events, matterId).find(
    (event) => lagosDayKeyOf(event.date) === dayKey,
  );
}

/**
 * Parse the "Next Adjourned Date:" jacket line an endorsement carries —
 * `Next Adjourned Date: DD/MM/YYYY — For <Purpose>` (or a YYYY-MM-DD
 * token). Returns the day key, or null when the record carries none. Pure.
 */
export function parseNextAdjournedDayKey(content: string): string | null {
  const match = /(?:^|\n)\s*Next\s+Adjourned\s+Date\s*:[^\S\n]*(\S+)/i.exec(content || "");
  if (!match) return null;
  const token = match[1];
  let dayKey: string | null = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    dayKey = token;
  } else {
    const dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(token.replace(/[,.;]$/, ""));
    if (dm) dayKey = `${dm[3]}-${dm[2]}-${dm[1]}`;
  }
  if (!dayKey) return null;
  // Real-calendar-date check (a "2026-13-45" fails even though a naive
  // regex would pass it) — the ROUND 25 discipline.
  const [y, m, d] = dayKey.split("-").map(Number);
  const probe = new Date(y, m - 1, d);
  if (
    Number.isNaN(probe.getTime()) ||
    probe.getFullYear() !== y ||
    probe.getMonth() !== m - 1 ||
    probe.getDate() !== d
  ) {
    return null;
  }
  return dayKey;
}

export interface CourtDateSyncArgs {
  matter: Matter;
  /** The firm's events (executionState.events) — the guard pool. */
  events: CalendarEvent[];
  /** The new next date as a day key; '' CLEARS the matter's field. */
  newDayKey: string;
  /** Optional Lagos wall-clock time for the moved/created row. */
  timeHHmm?: string | null;
  updateItem: (
    // Loose on purpose: the DataContext actions are typed `keyof AppState`
    // with a required itemName — this module only ever calls them with
    // 'matters' | 'events' and a label.
    table: any,
    item: any,
    itemName?: any,
  ) => Promise<unknown>;
  addItem?: (
    table: any,
    data: any,
    itemName?: any,
  ) => Promise<unknown>;
  /** For tests / deterministic callers. */
  nowISO?: string;
  /** Title for a created canonical row — defaults to the matter-anchored
   *  "… — Next Hearing" convention. */
  createdTitle?: string;
}

export type CourtDateSyncOutcome =
  | "noop"
  | "field_cleared"
  | "field_set"
  | "event_moved"
  | "event_created";

/**
 * Move a matter's next court date to `newDayKey`, keeping the field and the
 * canonical diary row in lock-step. See the module header for the exact
 * semantics. NEVER throws on the optional event write — the field write is
 * the source of truth and its failure propagates to the caller.
 */
export async function syncMatterNextDate(args: CourtDateSyncArgs): Promise<CourtDateSyncOutcome> {
  const { matter, events, timeHHmm = null, updateItem, addItem, nowISO } = args;
  const now = nowISO ?? new Date().toISOString();
  const oldFieldKey = lagosDayKeyOf(matter.nextAdjournedDate);
  const newKey = lagosDayKeyOf(args.newDayKey);
  const isNewShape = /^\d{4}-\d{2}-\d{2}$/.test(newKey);

  // ── CLEAR ───────────────────────────────────────────────────────────────
  if (!args.newDayKey || !isNewShape) {
    await updateItem("matters", { id: matter.id, nextAdjournedDate: "" }, "Matter next date");
    // Cancel ONLY the sync-created canonical row (a real sitting the
    // lawyer scheduled is never touched) when it points at the cleared
    // date and is still in the future — no stale diary ghost.
    const today = lagosToday();
    const ghost = activeCourtEventsForMatter(events, matter.id).find(
      (event) =>
        (event as { source?: string | null }).source === ADJOURNMENT_SYNC_SOURCE &&
        lagosDayKeyOf(event.date) === oldFieldKey &&
        lagosDayKeyOf(event.date) >= today,
    );
    if (ghost) {
      try {
        await updateItem(
          "events",
          { id: ghost.id, status: "Cancelled", updatedAt: now },
          "Court date",
        );
      } catch {
        // The field is cleared — the row is cancelled best-effort.
      }
    }
    return "field_cleared";
  }

  // ── SET ──────────────────────────────────────────────────────────────────
  // 1. A court event already sits on the new date → the field moves to it.
  //    NEVER a second row for the same sitting.
  const onNewDay = findActiveCourtEventOnDay(events, matter.id, newKey);
  if (onNewDay) {
    await updateItem("matters", { id: matter.id, nextAdjournedDate: newKey }, "Matter next date");
    return "field_set";
  }

  // 2. The upcoming hearing the field pointed at (same day, future) →
  //    MOVED in place (time preserved unless the caller passes one).
  const today = lagosToday();
  const moveCandidate = activeCourtEventsForMatter(events, matter.id).find(
    (event) =>
      oldFieldKey &&
      lagosDayKeyOf(event.date) === oldFieldKey &&
      lagosDayKeyOf(event.date) >= today,
  );
  if (moveCandidate) {
    const movedTime = timeHHmm ?? lagosTimeOf(moveCandidate.date);
    const date = composeLagosEventDate(newKey, movedTime);
    const patch: Record<string, unknown> = { id: moveCandidate.id, date, updatedAt: now };
    if (moveCandidate.endDate) {
      const durationMs =
        new Date(moveCandidate.endDate).getTime() - new Date(moveCandidate.date).getTime();
      if (Number.isFinite(durationMs) && durationMs > 0) {
        patch.endDate = new Date(new Date(date).getTime() + durationMs).toISOString();
      }
    }
    await updateItem("events", patch, "Court date");
    await updateItem("matters", { id: matter.id, nextAdjournedDate: newKey }, "Matter next date");
    return "event_moved";
  }

  // 3. Nothing on that date → create the ONE canonical linked row (the
  //    main calendar, My/Firm Diary and the reminder pipeline all read it),
  //    then move the field. The pseudo-hearing synthesis stands down.
  if (addItem) {
    const date = composeLagosEventDate(newKey, timeHHmm ?? null);
    const end = timeHHmm
      ? new Date(new Date(date).getTime() + 60 * 60 * 1000).toISOString()
      : undefined;
    await addItem(
      "events",
      {
        title: args.createdTitle ?? `${matter.title} — Next Hearing`,
        description: `Next court date for this matter — kept in step with the matter's next-adjourned date.`,
        matterId: matter.id,
        matterTitle: matter.title,
        type: "Court Hearing",
        date,
        endDate: end,
        status: "Active",
        court: matter.court || undefined,
        judicialDivision: matter.judicialDivision || undefined,
        assignedUsers: matter.assignedUsers || [],
        createdAt: now,
        updatedAt: now,
        source: ADJOURNMENT_SYNC_SOURCE,
        courtModeEligible: true,
      },
      "Court date",
    );
  }
  await updateItem("matters", { id: matter.id, nextAdjournedDate: newKey }, "Matter next date");
  return "event_created";
}
