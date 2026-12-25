/**
 * Reporting-period helpers for the Accounts KPIs (brief §3.3).
 *
 * THE DEFECT THIS FIXES: legal collections were month-scoped (a payment counts
 * when its paidDate falls in the current month) while property collections
 * counted EVERY cleared ledger entry ever — two different reporting periods
 * added together and presented as one number.
 *
 * THE CONTRACT NOW: both sides use the same period. With no explicit period
 * filter governing the page the default is the CURRENT MONTH, and each side
 * uses its own authoritative receipt date (invoice `paidDate`, ledger
 * `timestamp` — the same field the server's period comparison uses).
 */

/** True when `value` falls within the calendar month of `now` (UTC-safe on the date parts). */
export const isInCurrentMonth = (
    value: string | number | Date | null | undefined,
    now: Date = new Date(),
): boolean => {
    if (value === null || value === undefined || value === '') return false;
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return false;
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
};

/** The label shown beside a month-scoped figure. */
export const CURRENT_MONTH_PERIOD_LABEL = 'Collected this month';
