/**
 * nights.ts — pure night/date helpers for the Shortlet reservation engine.
 *
 * CONVENTION (ADR-0008 D4): accommodation nights are LOCAL date strings
 * ("YYYY-MM-DD") in the property's timezone (default Africa/Lagos). No epoch
 * conversion happens in inventory — that is the class of bug that shifts a
 * guest's arrival or departure date. A stay occupies check-in night through
 * the night BEFORE checkout; checkout day is not an occupied night.
 *
 * All functions are pure and exported for unit tests.
 */

export type NightState =
  | "available"
  | "held"
  | "reserved"
  | "confirmed"
  | "blocked"
  | "maintenance";

export const OCCUPYING_STATES: NightState[] = ["held", "reserved", "confirmed", "blocked", "maintenance"];

/** Weekend nights for the Nigerian market: Friday and Saturday nights. */
export const WEEKEND_NIGHT_DAYS = [5, 6]; // 0=Sun … 6=Sat

function parseDate(date: string): { y: number; m: number; d: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`INVALID_DATE: expected YYYY-MM-DD, got "${date}"`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) throw new Error(`INVALID_DATE: "${date}"`);
  return { y, m: mo, d };
}

function toDate({ y, m, d }: { y: number; m: number; d: number }): Date {
  // UTC arithmetic on date-only values avoids DST/timezone drift entirely.
  return new Date(Date.UTC(y, m - 1, d));
}

export function isValidDate(date: string): boolean {
  try {
    parseDate(date);
    const { y, m, d } = parseDate(date);
    const t = toDate({ y, m, d });
    return t.getUTCMonth() + 1 === m && t.getUTCDate() === d;
  } catch {
    return false;
  }
}

export function addDays(date: string, days: number): string {
  const { y, m, d } = parseDate(date);
  const t = toDate({ y, m, d });
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

export function diffNights(checkIn: string, checkOut: string): number {
  const a = parseDate(checkIn);
  const b = parseDate(checkOut);
  const ms = toDate(b).getTime() - toDate(a).getTime();
  const nights = Math.round(ms / 86400000);
  return nights;
}

/**
 * The nights a stay OCCUPIES: check-in → night before checkout.
 * Throws when the range is empty or inverted.
 */
export function enumerateNights(checkIn: string, checkOut: string): string[] {
  if (!isValidDate(checkIn) || !isValidDate(checkOut)) {
    throw new Error(`INVALID_DATE_RANGE: ${checkIn} → ${checkOut}`);
  }
  const nights = diffNights(checkIn, checkOut);
  if (nights <= 0) {
    throw new Error(`INVALID_STAY: checkout must be after check-in (${checkIn} → ${checkOut})`);
  }
  const out: string[] = [];
  let cursor = checkIn;
  for (let i = 0; i < nights; i++) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

export function isWeekendNight(nightDate: string): boolean {
  const { y, m, d } = parseDate(nightDate);
  const day = toDate({ y, m, d }).getUTCDay();
  return WEEKEND_NIGHT_DAYS.includes(day);
}

/** True when `night` is inside [start, end] inclusive (both optional). */
export function inRange(night: string, start?: string | null, end?: string | null): boolean {
  if (start && night < start) return false;
  if (end && night > end) return false;
  return true;
}

/** Today's local date for a property timezone (default Africa/Lagos, UTC+1). */
export function todayFor(timezone?: string | null, now: number = Date.now()): string {
  const offsetMinutes = tzOffsetMinutes(timezone || "Africa/Lagos");
  return new Date(now + offsetMinutes * 60000).toISOString().slice(0, 10);
}

/**
 * Fixed-offset support for the timezones the product actually operates in.
 * Africa/Lagos is UTC+1 with no DST; anything else falls back to UTC and MUST
 * be configured explicitly by the operator (documented property-timezone policy).
 */
function tzOffsetMinutes(tz: string): number {
  if (tz === "Africa/Lagos") return 60;
  return 0;
}
