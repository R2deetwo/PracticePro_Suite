/**
 * ROUND 54 (owner spec 2026-12-07, unified dates chunk) — the court-date
 * helpers. ROUND 1 (Workstream B, 2026-12-09): the WRITE half of this module
 * (`syncMatterNextDate` — the client-side canonical writer that kept the
 * matter field and the linked diary row in step) is RETIRED: its full
 * semantics (duplicate-day link, move-in-place with time/duration
 * preserved, canonical row creation, ghost-cancel on clear) moved INTO the
 * server transaction — convex/proceedings.ts `recordProceeding`, the
 * nextAdjournedDate sole writer — and every audited surface now calls the
 * transaction through src/hooks/useRecordProceeding.ts. What remains here
 * are the PURE read-side helpers every surface still uses: the court-type
 * classifier, the active-court-event pool, the on-day duplicate probe and
 * the endorsement jacket date-line parser.
 */
import type { CalendarEvent, Matter } from "../types";
import { lagosDayKeyOf } from "./lagosDate";

/** Provenance stamp the retired client writer set on its canonical event
 * rows — still honoured by the server transaction's ghost-cancel guard
 * (a cleared date cancels ONLY sync-created rows: this source or
 * 'record_proceeding'). */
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

