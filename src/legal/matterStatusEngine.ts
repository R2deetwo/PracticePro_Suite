/**
 * legal/matterStatusEngine.ts — the deterministic matter-posture engine
 * (Round 2, Workstream D, D1).
 *
 * THE PROBLEM IT ENDS (D0 audit, docs/audit/round2-workstream-d.md S5):
 * five surfaces (dashboard widgets, MatterDetailView, the ALOA briefing
 * drawer, the portal projection) each re-derive "what is happening on this
 * matter" from the same four machine-readable facts — the lifecycle status,
 * the next adjourned date (B's sole-writer field), the active court-order
 * compliance deadlines (C's engine), and the review reminder (Task 80) —
 * with their own ad-hoc comparisons. One engine, one shape, reader
 * coherence by construction.
 *
 * THE HONEST MECHANISM:
 *   - The engine READS stored facts and derives a posture. It never writes,
 *     never guesses, never composes text. An unknown or malformed fact is
 *     SKIPPED (deterministic fall-through), not repaired.
 *   - Day math runs on `yyyy-mm-dd` day keys with the SAME pure
 *     Date.UTC arithmetic as orderDaysUntilDeadline
 *     (convex/legalCourtReminderLogic.ts) — the two can never disagree.
 *   - Fact dates arrive as day keys or ISO strings; the first ten
 *     characters are trusted (the day key prefix) — anything that does not
 *     parse is ignored, never invented.
 *   - A HEARING DATE IN THE PAST is ignored (stale diary data — B's
 *     recordProceeding clears the field on conclude; posture never invents
 *     a "missed hearing" the facts do not carry).
 *
 * THE PRECEDENCE LADDER (the D1 spec, pinned by tests):
 *   "lapsed before scheduled; court compliance before internal review;
 *    the firm's lifecycle statement first."
 *
 *    1 archived            — the firm archived the file
 *    2 closed              — the firm closed the file
 *    3 order_overdue       — a court-order compliance deadline has lapsed
 *                            (C's malpractice-level alarm, the loudest leg)
 *    4 order_compliance_due— the compliance deadline is TODAY
 *    5 review_overdue      — the internal file review has lapsed (Task 80 red)
 *    6 hearing_today       — in court today
 *    7 review_due          — the review is due today
 *    8 hearing_imminent    — hearing within 7 days (the reminder outer tier)
 *    9 review_imminent     — review within 3 days (Task 80 amber)
 *   10 hearing_upcoming    — a future court date
 *   11 on_appeal           — the matter has gone on appeal (Round 57 marker)
 *   12 active_quiet        — nothing pending
 *
 * Pure data + pure functions; no React, no LLM, no Convex imports.
 */

/** The machine-readable facts the engine reads (all optional — the engine
 *  derives from whatever is present; absent facts never invent postures). */
export interface MatterPostureFacts {
  /** The lifecycle status ('Active' | 'Closed' | 'Archived'; anything else
   *  — or unknown-case drift — normalizes to Active, matching
   *  matterLifecycle.normalizeMatterStatus's canonical vocabulary). */
  status?: string | null;
  /** The next hearing date (B's sole-writer field; day key or ISO). */
  nextAdjournedDate?: string | null;
  /** Round 57's "gone on appeal" marker. */
  onAppeal?: boolean | null;
  /** ACTIVE court orders' computed compliance deadlines (C2 engine output,
   *  day keys). Orders without a computed deadline are skipped by the
   *  caller — an unknown deadline cannot drive a deterministic posture. */
  activeOrderDeadlines?: string[];
  /** Task 80's review reminder. */
  reviewReminder?: {
    remindAt: string;
    dismissed?: boolean;
    completedAt?: string;
  } | null;
}

export type MatterPostureKind =
  | 'archived'
  | 'closed'
  | 'order_overdue'
  | 'order_compliance_due'
  | 'review_overdue'
  | 'hearing_today'
  | 'review_due'
  | 'hearing_imminent'
  | 'review_imminent'
  | 'hearing_upcoming'
  | 'on_appeal'
  | 'active_quiet';

export type MatterPosture =
  | { kind: 'archived' }
  | { kind: 'closed' }
  | { kind: 'order_overdue'; deadlineDayKey: string; daysOverdue: number }
  | { kind: 'order_compliance_due'; deadlineDayKey: string }
  | { kind: 'review_overdue'; dueDayKey: string; daysOverdue: number }
  | { kind: 'hearing_today'; hearingDayKey: string }
  | { kind: 'review_due'; dueDayKey: string }
  | { kind: 'hearing_imminent'; hearingDayKey: string; daysUntil: number }
  | { kind: 'review_imminent'; dueDayKey: string; daysUntil: number }
  | { kind: 'hearing_upcoming'; hearingDayKey: string; daysUntil: number }
  | { kind: 'on_appeal' }
  | { kind: 'active_quiet' };

/** Hearing-imminent window: the reminder family's outer 7-day tier. */
export const HEARING_IMMINENT_DAYS = 7;
/** Review-imminent window: Task 80's amber ≤3-day banner band. */
export const REVIEW_IMMINENT_DAYS = 3;

/** Severity rank (lower = more urgent) — the ladder, as data. Sorting lists
 *  by this rank is the ONE sanctioned ordering of postures. */
export const POSTURE_SEVERITY: Record<MatterPostureKind, number> = {
  archived: 0,
  closed: 1,
  order_overdue: 2,
  order_compliance_due: 3,
  review_overdue: 4,
  hearing_today: 5,
  review_due: 6,
  hearing_imminent: 7,
  review_imminent: 8,
  hearing_upcoming: 9,
  on_appeal: 10,
  active_quiet: 11,
};

/** Parse a day key into UTC millis, or null. Out-of-range calendar dates
 *  (2026-13-40, 2026-02-30) are REJECTED — Date.UTC would silently roll
 *  them into the next month, and the engine never invents a date the
 *  facts do not carry. */
function parseDayKeyStrict(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((key || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt.getTime();
}

/** Pure day-key math — the SAME regex + Date.UTC arithmetic as
 *  orderDaysUntilDeadline (convex/legalCourtReminderLogic.ts), hardened
 *  with the round-trip calendar check above. */
export function postureDayDiff(dayKey: string, todayDayKey: string): number {
  const a = parseDayKeyStrict(dayKey);
  const b = parseDayKeyStrict(todayDayKey);
  if (a === null || b === null) return Number.NaN;
  return Math.round((a - b) / 86_400_000);
}

/** Trust the first ten characters of any date-ish string as its day key;
 *  malformed or impossible dates → null (the caller skips, never invents). */
export function postureDayKeyOf(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const candidate = value.trim().slice(0, 10);
  return parseDayKeyStrict(candidate) === null ? null : candidate;
}

export type OrderDeadlineState =
  | { state: 'overdue'; daysOverdue: number }
  | { state: 'due' }
  | { state: 'imminent'; daysUntil: number }
  | { state: 'none' };

/** One order deadline against today: lapsed / due today / within 7 days /
 *  nothing. Negative diff = lapsed; 0 = due today. */
export function deriveOrderDeadlineState(
  deadlineDayKey: string | null,
  todayDayKey: string
): OrderDeadlineState {
  if (!deadlineDayKey) return { state: 'none' };
  const diff = postureDayDiff(deadlineDayKey, todayDayKey);
  if (Number.isNaN(diff)) return { state: 'none' };
  if (diff < 0) return { state: 'overdue', daysOverdue: -diff };
  if (diff === 0) return { state: 'due' };
  if (diff <= HEARING_IMMINENT_DAYS) return { state: 'imminent', daysUntil: diff };
  return { state: 'none' };
}

export type ReviewState =
  | { state: 'overdue'; daysOverdue: number }
  | { state: 'due' }
  | { state: 'imminent'; daysUntil: number }
  | { state: 'none' };

/** Task 80's review ladder as a pure helper: a dismissed or completed
 *  reminder is DONE (the completion discipline) and reads `none`; a past
 *  due date is overdue; today is due; ≤3 days out is imminent. */
export function deriveReviewState(
  review: MatterPostureFacts['reviewReminder'],
  todayDayKey: string
): ReviewState {
  if (!review || review.dismissed || review.completedAt) return { state: 'none' };
  const dueKey = postureDayKeyOf(review.remindAt);
  if (!dueKey) return { state: 'none' };
  const diff = postureDayDiff(dueKey, todayDayKey);
  if (Number.isNaN(diff)) return { state: 'none' };
  if (diff < 0) return { state: 'overdue', daysOverdue: -diff };
  if (diff === 0) return { state: 'due' };
  if (diff <= REVIEW_IMMINENT_DAYS) return { state: 'imminent', daysUntil: diff };
  return { state: 'none' };
}

export type HearingState =
  | { state: 'today' }
  | { state: 'imminent'; daysUntil: number }
  | { state: 'upcoming'; daysUntil: number }
  | { state: 'none' };

/** The hearing leg: a PAST hearing date is stale diary data (B clears the
 *  field on conclude) and is deliberately ignored — posture never invents
 *  a "missed hearing" the facts do not carry. */
export function deriveHearingState(
  nextAdjournedDate: string | null | undefined,
  todayDayKey: string
): HearingState {
  const hearingKey = postureDayKeyOf(nextAdjournedDate);
  if (!hearingKey) return { state: 'none' };
  const diff = postureDayDiff(hearingKey, todayDayKey);
  if (Number.isNaN(diff) || diff < 0) return { state: 'none' };
  if (diff === 0) return { state: 'today' };
  if (diff <= HEARING_IMMINENT_DAYS) return { state: 'imminent', daysUntil: diff };
  return { state: 'upcoming', daysUntil: diff };
}

/** The ONE deterministic derivation. Every surface renders the matter's
 *  posture from this function's output — never from its own comparison. */
export function deriveMatterPosture(
  facts: MatterPostureFacts,
  todayDayKey: string
): MatterPosture {
  // 1-2. The firm's lifecycle statement rules everything.
  const status = (facts.status || '').trim().toLowerCase();
  if (status === 'archived') return { kind: 'archived' };
  if (status === 'closed') return { kind: 'closed' };

  // 3-4. The court-order compliance legs (C's malpractice-level alarm).
  //      Multiple lapsed orders: the EARLIEST deadline is the posture —
      //      the most urgent obligation leads.
  const orderDeadlines = (facts.activeOrderDeadlines || [])
    .map((d) => postureDayKeyOf(d))
    .filter((d): d is string => Boolean(d));
  const overdueOrders = orderDeadlines
    .map((d) => ({ key: d, diff: postureDayDiff(d, todayDayKey) }))
    .filter((o) => !Number.isNaN(o.diff) && o.diff < 0)
    .sort((a, b) => a.diff - b.diff);
  if (overdueOrders.length > 0) {
    const earliest = overdueOrders[0];
    return {
      kind: 'order_overdue',
      deadlineDayKey: earliest.key,
      daysOverdue: -earliest.diff,
    };
  }
  const dueOrder = orderDeadlines.find(
    (d) => postureDayDiff(d, todayDayKey) === 0
  );
  if (dueOrder) return { kind: 'order_compliance_due', deadlineDayKey: dueOrder };

  // 5. The internal review's lapsed leg (Task 80 red).
  const review = deriveReviewState(facts.reviewReminder, todayDayKey);
  if (review.state === 'overdue') {
    const dueKey = postureDayKeyOf(facts.reviewReminder!.remindAt)!;
    return { kind: 'review_overdue', dueDayKey: dueKey, daysOverdue: review.daysOverdue };
  }

  // 6. In court today (the court appointment is now).
  const hearing = deriveHearingState(facts.nextAdjournedDate, todayDayKey);
  if (hearing.state === 'today') {
    return {
      kind: 'hearing_today',
      hearingDayKey: postureDayKeyOf(facts.nextAdjournedDate)!,
    };
  }

  // 7. The review is due today.
  if (review.state === 'due') {
    return { kind: 'review_due', dueDayKey: postureDayKeyOf(facts.reviewReminder!.remindAt)! };
  }

  // 8. Hearing within 7 days.
  if (hearing.state === 'imminent') {
    return {
      kind: 'hearing_imminent',
      hearingDayKey: postureDayKeyOf(facts.nextAdjournedDate)!,
      daysUntil: hearing.daysUntil,
    };
  }

  // 9. Review within 3 days.
  if (review.state === 'imminent') {
    return {
      kind: 'review_imminent',
      dueDayKey: postureDayKeyOf(facts.reviewReminder!.remindAt)!,
      daysUntil: review.daysUntil,
    };
  }

  // 10. A future court date.
  if (hearing.state === 'upcoming') {
    return {
      kind: 'hearing_upcoming',
      hearingDayKey: postureDayKeyOf(facts.nextAdjournedDate)!,
      daysUntil: hearing.daysUntil,
    };
  }

  // 11-12. The appeal marker, then quiet.
  if (facts.onAppeal) return { kind: 'on_appeal' };
  return { kind: 'active_quiet' };
}

/** The canonical tone for a posture — the ONE colour rule every surface
 *  shares (red = lapsed, amber = actionable-now, slate = awareness). */
export function postureTone(
  posture: MatterPosture
): 'red' | 'amber' | 'slate' {
  switch (posture.kind) {
    case 'order_overdue':
    case 'review_overdue':
      return 'red';
    case 'order_compliance_due':
    case 'hearing_today':
    case 'review_due':
    case 'hearing_imminent':
    case 'review_imminent':
      return 'amber';
    default:
      return 'slate';
  }
}

/** The canonical short label for a posture — surfaces render this string
 *  (reader coherence: the same fact reads the same everywhere). */
export function postureLabel(posture: MatterPosture): string {
  switch (posture.kind) {
    case 'archived':
      return 'Archived';
    case 'closed':
      return 'Closed';
    case 'order_overdue':
      return `Order overdue · ${posture.daysOverdue}d past`;
    case 'order_compliance_due':
      return 'Order due today';
    case 'review_overdue':
      return `Review overdue · ${posture.daysOverdue}d past`;
    case 'hearing_today':
      return 'In court today';
    case 'review_due':
      return 'Review due today';
    case 'hearing_imminent':
      return `Hearing in ${posture.daysUntil}d`;
    case 'review_imminent':
      return `Review in ${posture.daysUntil}d`;
    case 'hearing_upcoming':
      return `Hearing in ${posture.daysUntil}d`;
    case 'on_appeal':
      return 'On appeal';
    case 'active_quiet':
      return 'Active';
  }
}
