/**
 * legal/courtOrderDeadlines.ts — the deterministic ORDER-compliance
 * deadline engine (Round 1, Workstream C2; docs/audit/court-orders.md).
 *
 * THE HONEST MECHANISM, end to end:
 *   1. A court order's compliance window ("written address within 30 days
 *      of today") is THE COURT'S OWN TERM — the lawyer records it verbatim
 *      from the dictated/typed order (windowDays + counting). The system
 *      NEVER invents, extends or interprets it.
 *   2. The day-math is the VERIFIED calculator the repo already ships —
 *      calculateCourtDeadline from src/utils/courtCalculator.ts
 *      (Interpretation Act + Civil Procedure Rules counting: business days
 *      when the window adds fewer than 6 days, calendar days at 6+, first
 *      day excluded, deadline rolled off weekends and public holidays).
 *      This module never re-implements that arithmetic — it imports it.
 *   3. Months windows ride cprWindows' calendar-month arithmetic
 *      (addCalendarMonths — 3 months from 22 Nov is 22 Feb, with the last
 *      day rolled off weekends/holidays), exported for this reuse.
 *   4. Where the order states NO period, the result is UNKNOWN + verify
 *      note — the UI offers a manual deadline, the model never guesses
 *      (the cprWindows/limitationEngine honesty contract).
 *   5. The server recomputes the deadline with THIS SAME pure function
 *      and rejects a mismatched submission (convex/courtOrders.ts) — the
 *      determinism rule made enforceable: no LLM, no guessed period, no
 *      hand-mangled date math, on either side of the wire.
 *
 * Pure data + pure functions; zero imports besides the verified calculator
 * and the cprWindows month arithmetic. No Convex, no React — fully
 * unit-testable, and the SAME file runs on the client (composer surfaces)
 * and inside the Convex transaction (the recompute-verify).
 */

import { calculateCourtDeadline } from "../utils/courtCalculator";
import { addCalendarMonths } from "./cprWindows";

// ─── The input contract ─────────────────────────────────────────────────────

export interface OrderComplianceInput {
  /** The day the court made the order — YYYY-MM-DD day key. */
  madeOn: string;
  /** The order's own window, verbatim: days when counting is 'days',
   *  MONTHS when counting is 'months' (e.g. 3 for "within 3 months").
   *  Null when the order states no period. */
  windowDays: number | null | undefined;
  /** How the window is counted — 'days' | 'months'. */
  counting?: "days" | "months" | null;
  /** Extra public holidays honored when rolling the last day. */
  customHolidays?: string[];
}

// ─── The result contract ────────────────────────────────────────────────────

export type OrderDeadlineResult =
  /** The order stated a window — this is the deadline it computes to. */
  | {
      status: "computed";
      /** YYYY-MM-DD day key of the compliance deadline. */
      deadlineDayKey: string;
      basis: "days";
      /** True when the counting was business days (windows under 6 added
       *  days — the calculator's own threshold, surfaced, never silent). */
      isBusinessDays: boolean;
      /** Whether the last day was rolled off a weekend/holiday. */
      rolledToWorkingDay: boolean;
    }
  | {
      status: "computed";
      deadlineDayKey: string;
      basis: "months";
      rolledToWorkingDay: boolean;
    }
  /** The order stated no period — nothing is guessed. */
  | {
      status: "unknown";
      verifyNote: string;
    };

/** The verify note for a windowless order — the manual-deadline prompt. */
export const ORDER_WINDOWLESS_VERIFY_NOTE =
  "The order states no compliance window. Set the deadline manually (counsel-verified), or record the window the court dictated verbatim.";

// ─── The engine ────────────────────────────────────────────────────────────

/** Local YYYY-MM-DD day key — timezone-safe (never toISOString, which
 *  shifts the day for any zone behind UTC). */
function localDayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Shape guard for the day key input (the Round 25 real-calendar rule). */
function isRealDayKeyShape(dayKey: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dayKey);
}

/**
 * Compute the compliance deadline of a court order from its own recorded
 * window. Deterministic and pure — the same input ALWAYS produces the same
 * deadline on the client and inside the Convex transaction (both sides
 * import THIS function; a mismatch between them is impossible by
 * construction).
 *
 * Returns { status: 'unknown' } when the order recorded no window — never
 * a guess.
 */
export function computeOrderComplianceDeadline(
  input: OrderComplianceInput
): OrderDeadlineResult {
  const madeOn = String(input.madeOn || "");
  if (!isRealDayKeyShape(madeOn)) {
    throw new Error(
      `The order date must be a YYYY-MM-DD day key (received: "${madeOn}").`
    );
  }

  const windowDays = input.windowDays ?? null;
  const counting = input.counting ?? null;

  // The windowless order — nothing to compute, nothing to invent.
  if (windowDays === null || windowDays === undefined || !counting) {
    return { status: "unknown", verifyNote: ORDER_WINDOWLESS_VERIFY_NOTE };
  }
  if (!Number.isInteger(windowDays) || windowDays < 1) {
    throw new Error(
      `The order's window must be a positive whole number (received: ${windowDays}).`
    );
  }

  // The anchor: the day the court made the order, at local midnight.
  // (A bare YYYY-MM-DD parses to UTC midnight; local getters keep the same
  // calendar day in every zone ahead of or equal to UTC — the same anchor
  // on the client and inside the Convex transaction.)
  const from = new Date(`${madeOn}T00:00:00Z`);

  if (counting === "months") {
    if (windowDays > 120) {
      throw new Error(
        `A months window cannot exceed 120 months (received: ${windowDays}).`
      );
    }
    const due = addCalendarMonths(from, windowDays, input.customHolidays || []);
    return {
      status: "computed",
      deadlineDayKey: localDayKey(due),
      basis: "months",
      // addCalendarMonths already rolls the last day; report it honestly.
      rolledToWorkingDay: true,
    };
  }

  if (windowDays > 3650) {
    throw new Error(
      `A days window cannot exceed 3650 days (received: ${windowDays}).`
    );
  }

  // The verified day-math: business days under 6 added days, calendar days
  // at 6+, first day excluded, deadline rolled off weekends/holidays.
  const { deadline, isBusinessDays, note } = calculateCourtDeadline(
    from,
    windowDays,
    input.customHolidays || []
  );
  return {
    status: "computed",
    deadlineDayKey: localDayKey(deadline),
    basis: "days",
    isBusinessDays,
    rolledToWorkingDay: Boolean(note),
  };
}

/**
 * The server-side recompute-verify contract text — the message the
 * Convex transaction raises when a submitted deadline disagrees with the
 * order's own recorded window. Exported so the client wrapper can surface
 * the same words before the call (fail fast) and the tests can pin them.
 */
export const DEADLINE_MISMATCH_PREFIX =
  "The compliance deadline does not match the order's own recorded window";

/** True when a submitted deadline matches the order's own window. The
 *  pure half of the recompute-verify — the Convex mutation calls this and
 *  refuses the write on a mismatch. */
export function orderDeadlineMatches(input: {
  madeOn: string;
  windowDays: number;
  counting: "days" | "months";
  submittedDeadlineDayKey: string;
  customHolidays?: string[];
}): { ok: true; computed: string } | { ok: false; computed: string } {
  const result = computeOrderComplianceDeadline(input);
  if (result.status !== "computed") {
    // A window was given — this cannot happen; refuse loudly if it ever does.
    throw new Error("A recorded window must compute to a deadline.");
  }
  if (result.deadlineDayKey === String(input.submittedDeadlineDayKey || "")) {
    return { ok: true, computed: result.deadlineDayKey };
  }
  return { ok: false, computed: result.deadlineDayKey };
}
