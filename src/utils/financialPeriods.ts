/**
 * financialPeriods — client-side financial-year / reporting-period helpers.
 * KEPT IN LOCKSTEP with the server contract (convex/generalLedger.ts:
 * fiscalYearForDate). Every money figure in the Atrium Financials UI names
 * the reporting period it covers — this module is how the UI resolves one.
 *
 * Pure and import-free (mirrors the repo convention for money utils).
 */

export interface FiscalWindow {
    fiscalYear: string;   // 'FY2026' — named for the year the reporting year OPENS
    startISO: string;
    endISO: string;
}

/** The financial year containing an ISO date, given the FY start month. */
export function fiscalYearForDate(dateISO: string, fyStartMonth: number | null | undefined): FiscalWindow {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateISO || '').trim());
    if (!m) throw new Error(`Invalid date "${dateISO}" — expected yyyy-mm-dd.`);
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const start = Math.min(12, Math.max(1, Math.round(Number(fyStartMonth) || 1)));
    let fyYear = y;
    if (mo < start) fyYear = y - 1;
    const pad = (n: number) => String(n).padStart(2, '0');
    const startISO = `${fyYear}-${pad(start)}-01`;
    const endYear = start === 1 ? fyYear : fyYear + 1;
    const endMonth = start === 1 ? 12 : start - 1;
    const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
    return { fiscalYear: `FY${fyYear}`, startISO, endISO: `${endYear}-${pad(endMonth)}-${pad(lastDay)}` };
}

/** The most recent N financial years, newest first (labels + windows). */
export function recentFinancialYears(todayISO: string, fyStartMonth: number | null | undefined, count = 3): Array<FiscalWindow & { label: string }> {
    const current = fiscalYearForDate(todayISO, fyStartMonth);
    const out: Array<FiscalWindow & { label: string }> = [];
    for (let i = 0; i < Math.max(1, count); i++) {
        const fyYear = Number(current.fiscalYear.slice(2)) - i;
        const window = fiscalYearForDate(`${fyYear}-${String(fyStartMonth || 1).padStart(2, '0')}-01`, fyStartMonth);
        out.push({ ...window, label: `${window.fiscalYear} (${window.startISO} – ${window.endISO})` });
    }
    return out;
}

export type ReportingGranularity = 'month' | 'quarter' | 'ytd' | 'annual' | 'custom';

export interface ReportingPeriod {
    granularity: ReportingGranularity;
    /** ISO start of the period window (inclusive). */
    startISO: string;
    /** ISO end of the period window (inclusive). */
    endISO: string;
    /** The human label every figure must display next to its numbers. */
    label: string;
}

/** ATRIUM §5.1 — custom date range. Validates and normalises; the label
 *  names the exact window so no figure is ever shown without its context. */
export function resolveCustomPeriod(startISO: string, endISO: string): ReportingPeriod {
    const s = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(startISO || '').trim());
    const e = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(endISO || '').trim());
    if (!s || !e) throw new Error('Custom range needs yyyy-mm-dd start and end dates.');
    const start = `${s[1]}-${s[2]}-${s[3]}`;
    const end = `${e[1]}-${e[2]}-${e[3]}`;
    if (start > end) throw new Error('The custom range start must not be after its end.');
    return { granularity: 'custom', startISO: start, endISO: end, label: `Custom range (${start} – ${end})` };
}

/** Resolve the concrete date window of a granularity choice within a FY. */
export function resolveReportingPeriod(
    granularity: ReportingGranularity,
    fy: FiscalWindow,
    todayISO: string,
    monthKey?: string, // 'YYYY-MM' for month/quarter granularity
): ReportingPeriod {
    const clamp = (iso: string) => (iso > fy.endISO ? fy.endISO : iso);
    switch (granularity) {
        case 'month': {
            const key = monthKey || todayISO.slice(0, 7);
            const [yy, mm] = key.split('-').map(Number);
            const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
            const startISO = `${key}-01`;
            const endISO = clamp(`${key}-${String(lastDay).padStart(2, '0')}`);
            return { granularity, startISO, endISO, label: `Month ${key}` };
        }
        case 'quarter': {
            const key = monthKey || todayISO.slice(0, 7);
            const [yy, mm] = key.split('-').map(Number);
            const qStart = Math.floor((mm - 1) / 3) * 3 + 1;
            const qEnd = qStart + 2;
            const lastDay = new Date(Date.UTC(yy, qEnd, 0)).getUTCDate();
            const startISO = `${yy}-${String(qStart).padStart(2, '0')}-01`;
            const endISO = clamp(`${yy}-${String(qEnd).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`);
            return { granularity, startISO, endISO, label: `Quarter ending ${endISO}` };
        }
        case 'ytd': {
            const startISO = fy.startISO;
            const endISO = todayISO > fy.endISO ? fy.endISO : todayISO;
            return { granularity, startISO, endISO, label: `Year to date (${startISO} – ${endISO})` };
        }
        case 'annual':
        default:
            return { granularity: 'annual', startISO: fy.startISO, endISO: fy.endISO, label: `Financial year ${fy.fiscalYear} (${fy.startISO} – ${fy.endISO})` };
    }
}

/** Months of a FY in chronological order as 'YYYY-MM' keys. */
export function monthsOfFinancialYear(fy: FiscalWindow): string[] {
    const keys: string[] = [];
    const [sy, sm] = fy.startISO.split('-').map(Number);
    const [ey, em] = fy.endISO.split('-').map(Number);
    let y = sy;
    let m = sm;
    // Guard against runaway loops (malformed windows) with a hard cap.
    for (let i = 0; i < 24; i++) {
        keys.push(`${y}-${String(m).padStart(2, '0')}`);
        if (y === ey && m === em) break;
        m += 1;
        if (m > 12) { m = 1; y += 1; }
    }
    return keys;
}
