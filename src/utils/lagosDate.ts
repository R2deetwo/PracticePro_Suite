/**
 * ROUND 54 (owner spec 2026-12-07, unified dates chunk) — the firm's single
 * timezone anchor: Africa/Lagos (WAT, UTC+01:00, fixed — no DST since 1979).
 *
 * WHY THIS EXISTS: every legacy date path keyed days off the DEVICE's local
 * timezone (or the UTC projection of `toISOString()`), so one stored event
 * could render on different days on different devices, and timed writes
 * composed as device-local instants drifted by the viewer's offset. Every
 * surface audited in this round (Court Mode NEXT DATE + its inline editor,
 * CHECK DATES, Endorsements' Next Adjourned Date, the matter form/detail,
 * Events & Tasks, the main calendar, the dashboard mini calendar, My Diary
 * and Firm Diary) now keys and composes through this module: one instant →
 * one Lagos day, zero drift, on every device.
 *
 * SCOPE DISCIPLINE (what is anchored and what is NOT):
 *   ANCHORED  — day keys derived from STORED date strings (bare day keys
 *              pass through; ISO instants resolve to their Lagos day), and
 *              every WRITE that composes a timed instant (wall-clock +01:00).
 *   NOT TOUCHED — pure calendar math over locally-constructed Dates (grid
 *              cells, recurrence stepping, parsed day keys): a Date built as
 *              local midnight ENCODES a calendar day; its local parts are
 *              that day in every timezone, so they are already drift-free.
 *
 * Pure module: no imports, no React, unit-tested in
 * tests/unit/lagosDate.test.ts.
 */

/** Africa/Lagos = UTC+01:00, fixed (no daylight saving). */
export const LAGOS_UTC_OFFSET_MINUTES = 60;
const OFFSET_MS = LAGOS_UTC_OFFSET_MINUTES * 60_000;

/** The wall-clock parts of an instant AS SEEN IN LAGOS. */
function lagosParts(date: Date) {
  const shifted = new Date(date.getTime() + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
  };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** True for 'YYYY-MM-DDTHH:mm…' values with NO timezone designator (no
 *  'Z', no +01:00) — the legacy fixtures' zone-less form. These carry a
 *  wall-clock with no zone to shift, so they read literally: the day and
 *  the clock exactly as written (the same read the old label logic gave
 *  them), never re-anchored through the device's timezone. */
const isZonelessIso = (text: string): boolean =>
  text.includes("T") && !/(?:Z|[+-]\d{2}:?\d{2})\s*$/i.test(text);

/**
 * The Lagos wall-clock day key ('YYYY-MM-DD') of a STORED date value.
 * '' when the value is missing or unparseable — never garbage (the ROUND 25
 * discipline: a malformed date must never reach a formatter as a value).
 * A bare 'YYYY-MM-DD' is already a day key and passes through unchanged.
 */
export function lagosDayKeyOf(value?: string | Date | null): string {
  if (value == null) return "";
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return "";
    const dayOnly = text.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    if (dayOnly && !text.includes("T")) return dayOnly;
    // Zone-less ISO: the day is literally the leading date — no zone, no shift.
    if (isZonelessIso(text)) return dayOnly || "";
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return "";
    const p = lagosParts(date);
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const p = lagosParts(value);
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  }
  return "";
}

/** Today in Lagos, as a day key — the single definition of "now" for every
 *  court/diary surface (diary windows, overdue chips, reminder scans). */
export function lagosToday(): string {
  return lagosDayKeyOf(new Date());
}

/**
 * The Lagos wall-clock time of day ('HH:mm') of a stored date string, or
 * null when the value carries no time part / is unparseable. This is the
 * time the hearing was COMPOSED for (a 09:00 Lagos sitting reads 09:00 on
 * every device — the stored instant's UTC hour is never shown as-is).
 */
export function lagosTimeOf(value?: string | null): string | null {
  if (!value || typeof value !== "string" || !value.includes("T")) return null;
  // Zone-less ISO: the clock is literally the written HH:mm — no zone, no shift.
  if (isZonelessIso(value)) {
    const m = /T(\d{2}):(\d{2})/.exec(value);
    return m ? `${m[1]}:${m[2]}` : null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const p = lagosParts(date);
  return `${pad2(p.hours)}:${pad2(p.minutes)}`;
}

/**
 * THE canonical composer for every court-date write in the app: a Lagos
 * wall-clock moment becomes ONE UTC ISO string — the same instant for every
 * device, zero timezone drift. No time (or an invalid one) → the diary's
 * untimed convention: the bare 'YYYY-MM-DD' day key, exactly as the legacy
 * untimed rows are stored.
 */
export function composeLagosEventDate(dayKey: string, timeHHmm?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey || "");
  // Real-calendar check (a "2026-13-45" fails even though the shape passes)
  // — an invalid key returns the input untouched for the caller to guard.
  const valid =
    !!m &&
    (() => {
      const probe = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return (
        !Number.isNaN(probe.getTime()) &&
        probe.getFullYear() === Number(m[1]) &&
        probe.getMonth() === Number(m[2]) - 1 &&
        probe.getDate() === Number(m[3])
      );
    })();
  if (!valid) return dayKey || "";
  const time = timeHHmm && /^\d{2}:\d{2}$/.test(timeHHmm) ? timeHHmm : null;
  if (!time) return dayKey;
  return new Date(`${dayKey}T${time}:00+01:00`).toISOString();
}

/** Lagos day + time of a stored value, in one read — used by the diary,
 *  the inline editor and the canonical sync writer. */
export function lagosDayAndTimeOf(
  value?: string | null,
): { dayKey: string; timeHHmm: string | null } {
  return { dayKey: lagosDayKeyOf(value), timeHHmm: lagosTimeOf(value) };
}

// ─── Presentation (Lagos-anchored display — the reader never sees the
//     device's own timezone on a stored court date) ──────────────────────────

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** 'DD/MM/YYYY' (the Nigerian convention) from a day key. '' when invalid. */
export function formatLagosDayKeyShort(dayKey?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** 'weekday, D Month YYYY' from a day key ('Sunday, 7 December 2026'). */
export function formatLagosDayKeyLong(dayKey?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey || "");
  if (!m) return "";
  const [, year, month, day] = m;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (Number.isNaN(date.getTime())) return "";
  return `${WEEKDAYS_LONG[date.getDay()]}, ${Number(day)} ${MONTHS_SHORT[Number(month) - 1]} ${Number(year)}`;
}

/** '09:00 AM'-style 12-hour label from 'HH:mm' (Lagos wall clock). */
export function formatLagosTime12(timeHHmm?: string | null): string {
  const m = /^(\d{2}):(\d{2})$/.exec(timeHHmm || "");
  if (!m) return "";
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours === 0 && minutes === 0) return "";
  const meridiem = hours >= 12 ? "pm" : "am";
  const hours12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hours12}:${pad2(minutes)} ${meridiem}`;
}
