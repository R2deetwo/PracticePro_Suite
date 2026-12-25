/**
 * Round 2 — Workstream D1: the deterministic matter-posture engine
 * (src/legal/matterStatusEngine.ts).
 *
 * The battery pins:
 *   1. the precedence ladder — "lapsed before scheduled; court compliance
 *      before internal review; the firm's lifecycle statement first" —
 *      every band in rank order, including the cross-family collisions
 *      (an overdue order beats a due review; a review due today beats a
 *      hearing this week; in-court-today beats a review due today;
 *      archived/closed silence everything);
 *   2. the day math is the SAME pure Date.UTC arithmetic as
 *      orderDaysUntilDeadline (identical regex, identical results) and the
 *      label/severity helpers expose the ONE canonical rendering;
 *   3. honesty: a PAST hearing date is stale diary data and is ignored
 *      (never a "missed hearing"); malformed dates are skipped, never
 *      repaired; a dismissed/completed review reads none (Task 80's
 *      completion discipline); unknown lifecycle strings normalize to
 *      Active;
 *   4. the earliest lapsed order leads when several have lapsed; a
 *      deadline of today is 'due' not 'overdue';
 *   5. severity rank order = the ladder, so list sorting is one function;
 *   6. the reader-coherence contract: postureLabel / postureTone are the
 *      canonical strings and colours — pinned byte-exact;
 *   7. postureDayKeyOf trusts the day-key prefix of ISO strings.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveMatterPosture,
  deriveReviewState,
  deriveHearingState,
  deriveOrderDeadlineState,
  postureLabel,
  postureTone,
  postureDayDiff,
  postureDayKeyOf,
  POSTURE_SEVERITY,
  HEARING_IMMINENT_DAYS,
  REVIEW_IMMINENT_DAYS,
  MatterPosture,
} from "../../src/legal/matterStatusEngine";

const TODAY = "2026-12-10";

const day = (offset: number): string => {
  const d = new Date(Date.UTC(2026, 11, 10) + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
};

describe("D1: postureDayDiff / postureDayKeyOf — the day math", () => {
  it("computes day diffs with the same Date.UTC arithmetic as orderDaysUntilDeadline", () => {
    expect(postureDayDiff("2026-12-10", TODAY)).toBe(0);
    expect(postureDayDiff("2026-12-13", TODAY)).toBe(3);
    expect(postureDayDiff("2026-12-07", TODAY)).toBe(-3);
    // month + leap-year boundary handled by Date.UTC
    expect(postureDayDiff("2027-01-09", TODAY)).toBe(30);
    expect(postureDayDiff("2024-03-01", "2024-02-27")).toBe(3);
  });

  it("returns NaN for malformed day keys — never a guess", () => {
    expect(postureDayDiff("not-a-date", TODAY)).toBeNaN();
    expect(postureDayDiff("", TODAY)).toBeNaN();
    expect(postureDayDiff("2026-13-40", TODAY)).toBeNaN();
    expect(postureDayDiff("2026-02-30", TODAY)).toBeNaN();
    // Date.UTC would silently roll both into 2027 — the round-trip check refuses them
  });

  it("postureDayKeyOf trusts the day-key prefix of ISO strings", () => {
    expect(postureDayKeyOf("2026-12-10")).toBe("2026-12-10");
    expect(postureDayKeyOf("2026-12-10T09:30:00.000Z")).toBe("2026-12-10");
    expect(postureDayKeyOf("2026-12-10 09:30")).toBe("2026-12-10");
    expect(postureDayKeyOf("junk")).toBeNull();
    expect(postureDayKeyOf(null)).toBeNull();
    expect(postureDayKeyOf(undefined)).toBeNull();
    expect(postureDayKeyOf("2026-1-1")).toBeNull(); // not zero-padded — skip, never repair
  });
});

describe("D1: deriveReviewState — Task 80's review ladder as a pure helper", () => {
  it("reads overdue / due / imminent from the due date", () => {
    expect(deriveReviewState({ remindAt: "2026-12-07" }, TODAY)).toEqual({ state: "overdue", daysOverdue: 3 });
    expect(deriveReviewState({ remindAt: `${TODAY}T09:00:00Z` }, TODAY)).toEqual({ state: "due" });
    expect(deriveReviewState({ remindAt: day(3) }, TODAY)).toEqual({ state: "imminent", daysUntil: 3 });
  });

  it("a dismissed or completed reminder is DONE — reads none (the completion discipline)", () => {
    expect(deriveReviewState({ remindAt: "2026-12-01", dismissed: true }, TODAY)).toEqual({ state: "none" });
    expect(deriveReviewState({ remindAt: "2026-12-01", completedAt: "2026-12-02" }, TODAY)).toEqual({ state: "none" });
    expect(deriveReviewState(null, TODAY)).toEqual({ state: "none" });
  });

  it("a review 4+ days out is quiet (Task 80: distant reviews stay the quiet list chip)", () => {
    expect(deriveReviewState({ remindAt: day(4) }, TODAY)).toEqual({ state: "none" });
    expect(deriveReviewState({ remindAt: day(30) }, TODAY)).toEqual({ state: "none" });
  });

  it("malformed remindAt is skipped, never repaired", () => {
    expect(deriveReviewState({ remindAt: "junk" }, TODAY)).toEqual({ state: "none" });
  });
});

describe("D1: deriveHearingState — the hearing leg", () => {
  it("reads today / imminent / upcoming", () => {
    expect(deriveHearingState(TODAY, TODAY)).toEqual({ state: "today" });
    expect(deriveHearingState(day(7), TODAY)).toEqual({ state: "imminent", daysUntil: 7 });
    expect(deriveHearingState(day(30), TODAY)).toEqual({ state: "upcoming", daysUntil: 30 });
  });

  it("a PAST hearing date is stale diary data — ignored, never a 'missed hearing'", () => {
    expect(deriveHearingState(day(-1), TODAY)).toEqual({ state: "none" });
    expect(deriveHearingState(day(-30), TODAY)).toEqual({ state: "none" });
  });

  it("malformed/absent hearing dates read none", () => {
    expect(deriveHearingState(null, TODAY)).toEqual({ state: "none" });
    expect(deriveHearingState("junk", TODAY)).toEqual({ state: "none" });
  });

  it("the imminent window is the reminder family's outer 7-day tier", () => {
    expect(HEARING_IMMINENT_DAYS).toBe(7);
    expect(deriveHearingState(day(8), TODAY)).toEqual({ state: "upcoming", daysUntil: 8 });
    expect(REVIEW_IMMINENT_DAYS).toBe(3);
  });
});

describe("D1: deriveOrderDeadlineState — the order-compliance legs", () => {
  it("reads overdue / due / imminent", () => {
    expect(deriveOrderDeadlineState("2026-12-07", TODAY)).toEqual({ state: "overdue", daysOverdue: 3 });
    expect(deriveOrderDeadlineState(TODAY, TODAY)).toEqual({ state: "due" });
    expect(deriveOrderDeadlineState(day(7), TODAY)).toEqual({ state: "imminent", daysUntil: 7 });
    expect(deriveOrderDeadlineState(day(8), TODAY)).toEqual({ state: "none" });
    expect(deriveOrderDeadlineState(null, TODAY)).toEqual({ state: "none" });
  });
});

describe("D1: deriveMatterPosture — the precedence ladder", () => {
  it("1-2: the firm's lifecycle statement rules everything", () => {
    expect(deriveMatterPosture({ status: "Archived", activeOrderDeadlines: ["2026-12-01"] }, TODAY)).toEqual({ kind: "archived" });
    expect(deriveMatterPosture({ status: "Closed", reviewReminder: { remindAt: "2026-12-01" } }, TODAY)).toEqual({ kind: "closed" });
  });

  it("unknown/lowercase lifecycle strings normalize to Active (the vocabulary is matterLifecycle's)", () => {
    expect(deriveMatterPosture({ status: "active" }, TODAY)).toEqual({ kind: "active_quiet" });
    expect(deriveMatterPosture({ status: "  ACTIVE  " }, TODAY)).toEqual({ kind: "active_quiet" });
    expect(deriveMatterPosture({ status: "SomethingElse" }, TODAY)).toEqual({ kind: "active_quiet" });
    expect(deriveMatterPosture({}, TODAY)).toEqual({ kind: "active_quiet" });
  });

  it("3: an order_overdue beats a due review, today's hearing, and everything scheduled", () => {
    const posture = deriveMatterPosture(
      {
        activeOrderDeadlines: [day(-2)],
        reviewReminder: { remindAt: TODAY },
        nextAdjournedDate: TODAY,
      },
      TODAY
    );
    expect(posture).toEqual({ kind: "order_overdue", deadlineDayKey: day(-2), daysOverdue: 2 });
  });

  it("3: when several orders have lapsed, the EARLIEST deadline leads", () => {
    const posture = deriveMatterPosture(
      { activeOrderDeadlines: [day(-2), day(-9), day(-1)] },
      TODAY
    );
    expect(posture).toEqual({ kind: "order_overdue", deadlineDayKey: day(-9), daysOverdue: 9 });
  });

  it("4: an order deadline of TODAY is order_compliance_due, not overdue", () => {
    const posture = deriveMatterPosture({ activeOrderDeadlines: [TODAY] }, TODAY);
    expect(posture).toEqual({ kind: "order_compliance_due", deadlineDayKey: TODAY });
  });

  it("4: order_compliance_due beats a review overdue today (court compliance before internal review)", () => {
    const posture = deriveMatterPosture(
      { activeOrderDeadlines: [TODAY], reviewReminder: { remindAt: day(-5) } },
      TODAY
    );
    expect(posture).toEqual({ kind: "order_compliance_due", deadlineDayKey: TODAY });
  });

  it("5: review_overdue beats today's hearing (lapsed before scheduled)", () => {
    const posture = deriveMatterPosture(
      { reviewReminder: { remindAt: day(-1) }, nextAdjournedDate: TODAY },
      TODAY
    );
    expect(posture).toEqual({ kind: "review_overdue", dueDayKey: day(-1), daysOverdue: 1 });
  });

  it("6: hearing_today beats a review due today", () => {
    const posture = deriveMatterPosture(
      { nextAdjournedDate: TODAY, reviewReminder: { remindAt: TODAY } },
      TODAY
    );
    expect(posture).toEqual({ kind: "hearing_today", hearingDayKey: TODAY });
  });

  it("7: review_due beats a hearing this week", () => {
    const posture = deriveMatterPosture(
      { reviewReminder: { remindAt: TODAY }, nextAdjournedDate: day(5) },
      TODAY
    );
    expect(posture).toEqual({ kind: "review_due", dueDayKey: TODAY });
  });

  it("8: hearing_imminent within 7 days", () => {
    const posture = deriveMatterPosture(
      { nextAdjournedDate: day(3), reviewReminder: { remindAt: day(6) } },
      TODAY
    );
    expect(posture).toEqual({ kind: "hearing_imminent", hearingDayKey: day(3), daysUntil: 3 });
  });

  it("9: review_imminent (≤3 days) beats a hearing 7 days out only when nearer — the ladder puts the nearer internal date above the court band's outer edge only after the hearing band is checked first", () => {
    // hearing in 4 days + review in 2 days → hearing band (8) is checked before review band (9)
    expect(
      deriveMatterPosture(
        { nextAdjournedDate: day(4), reviewReminder: { remindAt: day(2) } },
        TODAY
      )
    ).toEqual({ kind: "hearing_imminent", hearingDayKey: day(4), daysUntil: 4 });
    // no hearing + review in 2 days → review_imminent
    expect(
      deriveMatterPosture({ reviewReminder: { remindAt: day(2) } }, TODAY)
    ).toEqual({ kind: "review_imminent", dueDayKey: day(2), daysUntil: 2 });
  });

  it("10: hearing_upcoming beyond 7 days", () => {
    expect(deriveMatterPosture({ nextAdjournedDate: day(12) }, TODAY)).toEqual({
      kind: "hearing_upcoming",
      hearingDayKey: day(12),
      daysUntil: 12,
    });
  });

  it("11: on_appeal when nothing else is pending", () => {
    expect(deriveMatterPosture({ onAppeal: true }, TODAY)).toEqual({ kind: "on_appeal" });
    // a scheduled hearing still outranks the appeal marker
    expect(deriveMatterPosture({ onAppeal: true, nextAdjournedDate: day(9) }, TODAY)).toEqual({
      kind: "hearing_upcoming",
      hearingDayKey: day(9),
      daysUntil: 9,
    });
  });

  it("12: active_quiet when no facts are pending", () => {
    expect(deriveMatterPosture({}, TODAY)).toEqual({ kind: "active_quiet" });
    expect(deriveMatterPosture({ status: "Active" }, TODAY)).toEqual({ kind: "active_quiet" });
  });

  it("honesty: malformed fact dates are skipped, never repaired", () => {
    expect(
      deriveMatterPosture({ activeOrderDeadlines: ["junk"], nextAdjournedDate: "junk", reviewReminder: { remindAt: "junk" } }, TODAY)
    ).toEqual({ kind: "active_quiet" });
  });

  it("an order deadline beyond 7 days is not a posture (awareness lives on the orders surfaces)", () => {
    expect(deriveMatterPosture({ activeOrderDeadlines: [day(20)] }, TODAY)).toEqual({ kind: "active_quiet" });
  });
});

describe("D1: the first consumer — the dashboard widget renders the engine, never its own comparisons", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolvePath(here, "../..");
  const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

  it("FocusMatterWidget imports the engine + the Lagos anchor and renders the canonical label/tone", () => {
    const widget = read("src/components/dashboard/FocusMatterWidget.tsx");
    expect(widget).toContain("from '../../legal/matterStatusEngine'");
    expect(widget).toContain("deriveMatterPosture(");
    expect(widget).toContain("postureLabel(posture)");
    expect(widget).toContain("postureTone(posture)");
    expect(widget).toContain("lagosToday()");
  });

  it("the posture chip carries the containment grammar and hides on quiet", () => {
    const widget = read("src/components/dashboard/FocusMatterWidget.tsx");
    expect(widget).toContain("posture.kind !== 'active_quiet'");
    expect(widget).toContain("block max-w-full truncate");
    // the one tone map — no ad-hoc colour logic in the chip
    expect(widget).toContain("POSTURE_TONE_CLASSES[postureTone(posture)]");
  });

  it("the widget feeds the matter-row facts (status / hearing / review / appeal) — absent facts never invent postures", () => {
    const widget = read("src/components/dashboard/FocusMatterWidget.tsx");
    expect(widget).toContain("status: item.matter.status");
    expect(widget).toContain("nextAdjournedDate: item.matter.nextAdjournedDate");
    expect(widget).toContain("reviewReminder: item.matter.reviewReminder");
    expect(widget).toContain("onAppeal: item.matter.onAppeal");
  });

  it("Task 80's review chip is untouched (its pins still hold)", () => {
    const widget = read("src/components/dashboard/FocusMatterWidget.tsx");
    expect(widget).toContain("'Overdue ' : 'Due '");
    expect(widget).toContain("completedAt: new Date().toISOString()");
  });
});

describe("D1: the canonical rendering — postureLabel / postureTone", () => {
  const postures: MatterPosture[] = [
    { kind: "archived" },
    { kind: "closed" },
    { kind: "order_overdue", deadlineDayKey: day(-3), daysOverdue: 3 },
    { kind: "order_compliance_due", deadlineDayKey: TODAY },
    { kind: "review_overdue", dueDayKey: day(-4), daysOverdue: 4 },
    { kind: "hearing_today", hearingDayKey: TODAY },
    { kind: "review_due", dueDayKey: TODAY },
    { kind: "hearing_imminent", hearingDayKey: day(2), daysUntil: 2 },
    { kind: "review_imminent", dueDayKey: day(3), daysUntil: 3 },
    { kind: "hearing_upcoming", hearingDayKey: day(12), daysUntil: 12 },
    { kind: "on_appeal" },
    { kind: "active_quiet" },
  ];

  it("the labels are byte-exact (reader coherence: the same fact reads the same everywhere)", () => {
    expect(postures.map(postureLabel)).toEqual([
      "Archived",
      "Closed",
      "Order overdue · 3d past",
      "Order due today",
      "Review overdue · 4d past",
      "In court today",
      "Review due today",
      "Hearing in 2d",
      "Review in 3d",
      "Hearing in 12d",
      "On appeal",
      "Active",
    ]);
  });

  it("the tones follow the one colour rule (red = lapsed, amber = actionable-now, slate = awareness)", () => {
    expect(postures.map(postureTone)).toEqual([
      "slate",
      "slate",
      "red",
      "amber",
      "red",
      "amber",
      "amber",
      "amber",
      "amber",
      "slate",
      "slate",
      "slate",
    ]);
  });

  it("the severity rank order is the ladder — sorting by POSTURE_SEVERITY is the one sanctioned ordering", () => {
    const ranks = postures.map((p) => POSTURE_SEVERITY[p.kind]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(POSTURE_SEVERITY.order_overdue).toBeLessThan(POSTURE_SEVERITY.review_overdue);
    expect(POSTURE_SEVERITY.review_overdue).toBeLessThan(POSTURE_SEVERITY.hearing_today);
    expect(POSTURE_SEVERITY.hearing_today).toBeLessThan(POSTURE_SEVERITY.review_due);
    expect(POSTURE_SEVERITY.active_quiet).toBe(11);
  });
});
