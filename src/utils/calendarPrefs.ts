/**
 * calendarPrefs — ROUND 37 (owner spec 2026-11-30).
 *
 * The Calendar "Day starts at" preference: the week/day time-grid opens at
 * the user's chosen hour instead of midnight, so morning fixtures are
 * visible without scrolling through the empty 12–5 AM band. Default 06:00
 * (a Nigerian litigation morning starts at 9:00; the 6 AM default leaves
 * prep time visible above the first fixture).
 *
 * Storage: localStorage (per-device, like the other lightweight display
 * prefs). Cross-component sync via a window CustomEvent — the Calendar
 * surface and the Settings surface can both edit it and every CalendarView
 * instance reacts without a provider.
 */

const STORAGE_KEY = 'practicepro_calendar_day_start_hour';

/** The event fired by setCalendarDayStartHour (detail: { hour }). */
export const DAY_START_HOUR_EVENT = 'practicepro:calendar-day-start-hour-changed';

export const DEFAULT_DAY_START_HOUR = 6;

const clampHour = (value: number): number => {
  if (!Number.isFinite(value)) return DEFAULT_DAY_START_HOUR;
  return Math.min(23, Math.max(0, Math.round(value)));
};

/** The user's day-start hour (0–23). Out-of-range/corrupt values fall back
 *  to the 06:00 default; localStorage failures (private mode) do too. */
export function getCalendarDayStartHour(): number {
  if (typeof window === 'undefined') return DEFAULT_DAY_START_HOUR;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw == null) return DEFAULT_DAY_START_HOUR;
    return clampHour(Number(raw));
  } catch {
    return DEFAULT_DAY_START_HOUR;
  }
}

/** Persist the hour (returns the clamped value actually stored) and notify
 *  every listener (CalendarView scrolls, Settings re-renders its control). */
export function setCalendarDayStartHour(hour: number): number {
  const safe = clampHour(hour);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(safe));
    } catch {
      /* private mode — the in-memory choice still applies this session */
    }
    window.dispatchEvent(new CustomEvent(DAY_START_HOUR_EVENT, { detail: { hour: safe } }));
  }
  return safe;
}

/** "6" → "6 AM" · "0" → "12 AM" · "14" → "2 PM" — the picker labels. */
export function dayStartHourLabel(hour: number): string {
  const safe = clampHour(hour);
  const h12 = safe % 12 === 0 ? 12 : safe % 12;
  return `${h12}${safe < 12 ? ' AM' : ' PM'}`;
}

/** The pickable hours: midnight through 11 AM plus noon — the sensible
 *  working-day start range (the grid itself still renders all 24 hours;
 *  scrolling up to overnight slots stays possible at any setting). */
export const DAY_START_HOUR_OPTIONS: number[] = Array.from({ length: 13 }, (_, i) => i);
