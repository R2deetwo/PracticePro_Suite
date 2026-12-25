/**
 * ─── Legal Court-Date WhatsApp Reminder Logic (ROUND 49) ───────────────────
 *
 * Pure helpers for the legal-matter court date reminder pipeline (the
 * property-side architecture — automationEngine + scheduled_messages +
 * automation_logs — applied to MATTERS, per the reserved Vega roadmap slot
 * in automationEngine.ts). Imported by convex/proactive.ts
 * (sendCourtReminders) and pinned directly by unit tests — no gateway
 * calls, no Convex imports, fully deterministic.
 *
 * Owner spec (2026-12-03) guarantees encoded here:
 *  • 7 / 3 / 1-day milestones before a matter's nextAdjournedDate (or a
 *    matter-linked COURT HEARING calendar event).
 *  • Deduplication keys include matterId + hearingDate + offsetDays +
 *    recipient — a matter edit / re-save NEVER double-sends (the date is
 *    IN the key, so a moved hearing gets fresh reminders, a re-saved same
 *    hearing is suppressed).
 *  • STRICT CLIENT-ONLY recipient safeguards: automated client reminders
 *    target ONLY the firm's represented client (matter.clientId — the
 *    linked client contact with a valid WhatsApp number). Opposing
 *    parties / opposing counsel are never resolvable through this path —
 *    they are not the matter's client contact by construction.
 *  • Client-facing text is client-safe: matter title/suit number, court +
 *    courtroom, date. No internal strategy, no chamber notes.
 */

import { normaliseNgPhone } from "./ngPhone";

/** Reminder offsets shipped today (days before the hearing). */
export const COURT_REMINDER_OFFSETS: readonly number[] = [7, 3, 1];

/** Matter fields the logic needs — plain shape, server-test friendly. */
export interface CourtReminderMatterLike {
  _id: unknown;
  title?: string | null;
  suitNumber?: string | null;
  court?: string | null;
  courtRoom?: string | null;
  nextAdjournedDate?: string | null;
  clientId?: string | null;
  assignedUsers?: string[];
}

/** Contact fields the logic needs. */
export interface CourtReminderContactLike {
  _id: unknown;
  name?: string | null;
  phone?: string | null;
  isArchived?: boolean;
}

export type ClientRecipientDecision =
  | { ok: true; phone: string; name: string; recipientKey: string }
  | { ok: false; reason: string };

/**
 * Resolve the firm's represented client as an automated-reminder recipient.
 * NEVER consults matter.parties / opposingCounsel — the ONLY candidate is
 * matter.clientId's own contact record, so an opposing party can never be
 * selected. Requirements: contact exists, is not soft-archived, and has a
 * VALID Nigerian WhatsApp number (normalised to E.164 digits). Opt-outs are
 * honoured separately at enqueue AND dispatch time (message_opt_outs).
 */
export function resolveClientRecipient(
  matter: CourtReminderMatterLike,
  contact: CourtReminderContactLike | null | undefined
): ClientRecipientDecision {
  if (!matter.clientId) return { ok: false, reason: "no_client_on_matter" };
  if (!contact) return { ok: false, reason: "client_contact_not_found" };
  if (contact.isArchived) return { ok: false, reason: "client_contact_archived" };
  const raw = (contact.phone || "").toString().trim();
  if (!raw) return { ok: false, reason: "client_has_no_phone" };
  const phone = normaliseNgPhone(raw);
  if (!phone) return { ok: false, reason: "client_phone_invalid" };
  return {
    ok: true,
    phone,
    name: (contact.name || "").toString().trim() || "Client",
    recipientKey: `client:${phone}`,
  };
}

/** Legacy dedup marker (pre-Round-49 scheduler) — still honoured on reads. */
export function legacyCourtReminderDedupKey(matterId: string, offsetDays: number): string {
  return `matter:${matterId}:milestone:${offsetDays}`;
}

/**
 * ROUND 49 dedup key: matterId + hearing date + offset + recipient. The
 * hearing date inside the key means a matter edit that MOVES the date
 * legitimately re-arms reminders, while a re-save of the same hearing for
 * the same recipient is suppressed.
 */
export function courtReminderDedupKey(args: {
  matterId: string;
  hearingDayKey: string;
  offsetDays: number;
  recipientKey: string;
}): string {
  return `matter:${args.matterId}:hearing:${args.hearingDayKey}:offset:${args.offsetDays}:to:${args.recipientKey}`;
}

/** Local YYYY-MM-DD day key from a stored ISO date string (no UTC drift). */
export function hearingDayKey(nextAdjournedDate: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((nextAdjournedDate || "").trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

/** "Friday, 4 December 2026" — the full hearing date label. */
export function hearingDateLabel(nextAdjournedDate: string | null | undefined): string {
  const key = hearingDayKey(nextAdjournedDate);
  if (!key) return "";
  const [y, mo, d] = key.split("-").map(Number);
  const date = new Date(y, mo - 1, d);
  if (Number.isNaN(date.getTime())) return "";
  const wd = date.toLocaleDateString("en-NG", { weekday: "long" });
  const rest = date.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
  return `${wd}, ${rest}`;
}

/**
 * CLIENT-SAFE court reminder text (WhatsApp). Professional, minimal, and
 * carrying nothing but what the client may see: matter title, suit number,
 * court + courtroom, hearing date, and the firm's chambers line. Internal
 * notes never enter this template by construction.
 */
export function buildClientCourtReminderMessage(args: {
  matter: Pick<CourtReminderMatterLike, "title" | "suitNumber" | "court" | "courtRoom">;
  clientName: string;
  daysLabel: string;
  dateLabel: string;
  firmName: string;
}): string {
  const { matter, clientName, daysLabel, dateLabel, firmName } = args;
  const lines: string[] = [];
  lines.push(`COURT DATE REMINDER — ${daysLabel} away`);
  lines.push("");
  lines.push(`Dear ${clientName},`);
  lines.push("");
  const suit = (matter.suitNumber || "").toString().trim();
  lines.push(`Matter: ${matter.title || "your matter"}${suit ? ` (Suit No. ${suit})` : ""}`);
  const court = (matter.court || "").toString().trim();
  const room = (matter.courtRoom || "").toString().trim();
  if (court) lines.push(`Court: ${court}${room ? `, ${room}` : ""}`);
  lines.push(`Hearing date: ${dateLabel}`);
  lines.push("");
  lines.push("Please keep the date free and arrive early. Contact our chambers if anything changes.");
  lines.push(`— ${firmName}`);
  return lines.join("\n");
}

/**
 * INTERNAL reminder text for the responsible lawyer / assigned team —
 * carries the same hearing facts (this is the format the pre-Round-49
 * scheduler already sent, preserved for continuity).
 */
export function buildLawyerCourtReminderMessage(args: {
  matter: Pick<CourtReminderMatterLike, "title" | "court" | "courtRoom">;
  daysLabel: string;
  dateLabel: string;
}): string {
  const { matter, daysLabel, dateLabel } = args;
  const courtInfo = matter.court ? ` at ${matter.court}` : "";
  const courtRoomInfo = matter.courtRoom ? ` (${matter.courtRoom})` : "";
  return (
    `⚖️ COURT REMINDER: ${matter.title}\n\n` +
    `Your next hearing is in ${daysLabel}${courtInfo}${courtRoomInfo}.\n` +
    `Date: ${dateLabel}\n\n` +
    `This is an automated reminder from PracticePro.`
  );
}

// ─── ROUND 53 (owner spec 2026-12-06): scheduled-EVENT reminder logic ────────
//
// The lawyer calendar leg of the 7/3/1-day promise: every non-hearing
// calendar event with assigned users (filing deadlines, depositions,
// client meetings) fires the same milestone cadence the court flow uses.
// Same dedup discipline: event + date + offset + recipient in the key, so
// a moved event re-arms its reminders and a re-saved one does not.
// Pure helpers only — pinned by tests/unit/reminderChannels.test.ts and
// imported by convex/proactive.ts (sendEventReminders).

/** Reminder offsets for calendar events — the same 7/3/1-day cadence. */
export const EVENT_REMINDER_OFFSETS: readonly number[] = [7, 3, 1];

/** Dedup key for one event-reminder send: event + date + offset + recipient. */
export function eventReminderDedupKey(args: {
  eventId: string;
  dayKey: string;
  offsetDays: number;
  recipientKey: string;
}): string {
  return `event:${args.eventId}:date:${args.dayKey}:offset:${args.offsetDays}:to:${args.recipientKey}`;
}

/** Free-form WhatsApp text for an upcoming calendar-event reminder. */
export function buildEventReminderMessage(args: {
  eventTitle: string;
  eventType?: string;
  daysLabel: string;
  dateLabel: string;
}): string {
  const { eventTitle, eventType, daysLabel, dateLabel } = args;
  const kind = (eventType || "").toString().trim();
  return (
    `📅 EVENT REMINDER: ${eventTitle}${kind ? ` (${kind})` : ""}\n\n` +
    `This event is ${daysLabel} away, on ${dateLabel || "the scheduled date"}.\n\n` +
    `This is an automated reminder from PracticePro.`
  );
}

// ─── ROUND 1 — C3 (owner spec): order-compliance deadline reminders ─────────
//
// The third sibling scan (after the Round 49 hearing leg and the Round 53
// event leg), with a deliberately DIFFERENT cadence: 7 / 2 / 0 days
// BEFORE the compliance deadline, plus an OVERDUE pass AFTER it lapses —
// an order past its deadline with no compliance recorded is a louder
// alarm than an approaching one (a missed compliance deadline is the
// same malpractice-level risk a missed hearing is, and the court's own
// order gave the date). Recipients: the matter's assigned lawyers (the
// internal leg — the order's specifics may ride); the client-safe leg
// follows in C4 with the Round 49 client-safe text discipline.
// Pure helpers only — pinned by tests and imported by convex/proactive.ts
// (sendOrderDeadlineReminders).

/** Reminder offsets BEFORE an order's compliance deadline. */
export const ORDER_DEADLINE_OFFSETS: readonly number[] = [7, 2, 0];

/** The overdue sentinel — the pass AFTER the deadline lapsed unmet. */
export const ORDER_OVERDUE_OFFSET: "overdue" = "overdue";

/**
 * C3 dedup key: order + deadline day key + offset + recipient. The
 * deadline day INSIDE the key means a corrected deadline legitimately
 * re-arms its reminders, while a re-scan of the same deadline is
 * suppressed (the Round 49 discipline, carried over).
 */
export function orderDeadlineDedupKey(args: {
  orderId: string;
  deadlineDayKey: string;
  offset: number | "overdue";
  recipientKey: string;
}): string {
  return `order:${args.orderId}:deadline:${args.deadlineDayKey}:offset:${args.offset}:to:${args.recipientKey}`;
}

/**
 * Whole days between today and a compliance deadline — both inputs are
 * bare YYYY-MM-DD day keys (orders store day keys, not instants), so the
 * arithmetic is pure Date.UTC math with ZERO timezone drift. Positive =
 * days until the deadline; 0 = the deadline is TODAY; negative = the
 * deadline has lapsed by that many days.
 */
export function orderDaysUntilDeadline(
  deadlineDayKey: string,
  todayDayKey: string
): number {
  const parse = (key: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((key || "").trim());
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  const deadline = parse(deadlineDayKey);
  const today = parse(todayDayKey);
  if (deadline === null || today === null) return Number.NaN;
  return Math.round((deadline - today) / 86_400_000);
}

/** Which milestone (if any) fires today for an order's deadline —
 *  7/2/0 days before it lapses, or the overdue pass after it has. */
export function orderDeadlineMilestoneFor(
  daysUntil: number
): { offset: number | "overdue"; label: string } | null {
  if (daysUntil === 7) return { offset: 7, label: "7 days" };
  if (daysUntil === 2) return { offset: 2, label: "2 days" };
  if (daysUntil === 0) return { offset: 0, label: "today" };
  if (daysUntil < 0) return { offset: ORDER_OVERDUE_OFFSET, label: "overdue" };
  return null;
}

/** A bounded preview of the order's own text (the verbatim order, never
 *  re-worded — just clipped for the reminder). */
export function orderPreviewOf(description: string | null | undefined): string {
  const text = (description || "").toString().trim();
  if (!text) return "";
  const firstLine = text.split("\n")[0] || text;
  const clipped = firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine;
  return clipped;
}

/** INTERNAL WhatsApp text for an approaching order deadline (the assigned
 *  lawyers — may carry the order's own verbatim text; never advice). */
export function buildOrderDeadlineReminderMessage(args: {
  matterTitle: string;
  orderType?: string | null;
  madeOnLabel: string;
  deadlineLabel: string;
  daysLabel: string;
  orderPreview?: string;
}): string {
  const kind = (args.orderType || "Order").toString().trim();
  const lines: string[] = [];
  lines.push(`📋 ORDER DEADLINE — ${args.daysLabel}`);
  lines.push("");
  lines.push(`Matter: ${args.matterTitle}`);
  lines.push(`Order made: ${args.madeOnLabel} (${kind})`);
  lines.push(`Compliance deadline: ${args.deadlineLabel}`);
  if (args.orderPreview) {
    lines.push("");
    lines.push(`The order: "${args.orderPreview}"`);
  }
  lines.push("");
  lines.push("This is an automated reminder from PracticePro.");
  return lines.join("\n");
}

/** INTERNAL WhatsApp text for the overdue pass — the deadline lapsed with
 *  the order still active (compliance not recorded). The firm must mark
 *  the order complied or address the lapse; the reminder never advises
 *  what to do (the determinism rule). */
export function buildOrderOverdueReminderMessage(args: {
  matterTitle: string;
  orderType?: string | null;
  deadlineLabel: string;
  overdueDaysLabel: string;
  orderPreview?: string;
}): string {
  const kind = (args.orderType || "Order").toString().trim();
  const lines: string[] = [];
  lines.push(`⚠️ ORDER DEADLINE OVERDUE — ${args.overdueDaysLabel} ago`);
  lines.push("");
  lines.push(`Matter: ${args.matterTitle}`);
  lines.push(`Order (${kind}) compliance deadline was: ${args.deadlineLabel}`);
  lines.push("Compliance is not yet recorded on this order.");
  if (args.orderPreview) {
    lines.push("");
    lines.push(`The order: "${args.orderPreview}"`);
  }
  lines.push("");
  lines.push("Record compliance or review the order's status.");
  lines.push("This is an automated reminder from PracticePro.");
  return lines.join("\n");
}

// ─── UI polish round (owner spec): FILE-REVIEW reminder notifications ───────
//
// The review reminders (matters.reviewReminder — the bell presets) were
// visible ONLY on the matter's list chip and the dashboard Review tab; an
// overdue or imminent file review never reached the notification centre.
// These pure helpers drive the fourth sibling scan
// (proactive.sendReviewReminders — IN-APP ONLY, no WhatsApp leg): a
// reminder fires 3 / 2 / 1 days BEFORE its date, on the day itself, and on
// EVERY day it stays overdue uncompleted — an overdue review is the louder
// alarm (the same asymmetry the order-deadline scan uses).

/** Reminder offsets BEFORE a file review comes due. */
export const REVIEW_REMINDER_OFFSETS: readonly number[] = [3, 2, 1, 0];

/** Which milestone (if any) fires today for a review reminder. */
export function reviewReminderMilestoneFor(
  daysUntil: number
): { kind: "pre" | "due" | "overdue"; offset: number | "overdue"; label: string } | null {
  if (daysUntil === 3) return { kind: "pre", offset: 3, label: "in 3 days" };
  if (daysUntil === 2) return { kind: "pre", offset: 2, label: "in 2 days" };
  if (daysUntil === 1) return { kind: "pre", offset: 1, label: "tomorrow" };
  if (daysUntil === 0) return { kind: "due", offset: 0, label: "today" };
  if (daysUntil < 0) {
    const ago = Math.abs(daysUntil);
    return { kind: "overdue", offset: "overdue", label: `${ago === 1 ? "1 day" : `${ago} days`} ago` };
  }
  return null;
}

/** A stored remindAt instant → its Lagos-local YYYY-MM-DD day key (the
 *  same +01:00 wall-clock anchor every other scan uses; no UTC drift). */
export function lagosDayKeyOfIso(iso: string | null | undefined): string {
  const value = String(iso || "").trim();
  if (!value) return "";
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + 60 * 60_000).toISOString().slice(0, 10);
}

/** The review-notification title line (internal — the matter's own title). */
export function buildReviewReminderTitle(args: {
  matterTitle: string;
  kind: "pre" | "due" | "overdue";
  label: string;
}): string {
  if (args.kind === "overdue") return `File review overdue: ${args.matterTitle}`;
  if (args.kind === "due") return `File review due today: ${args.matterTitle}`;
  return `File review ${args.label}: ${args.matterTitle}`;
}

/** The review-notification body line. */
export function buildReviewReminderMessage(args: {
  matterTitle: string;
  dateLabel: string;
  kind: "pre" | "due" | "overdue";
  label: string;
}): string {
  if (args.kind === "overdue") {
    return `The file review set for ${args.dateLabel} is ${args.label} and has not been marked reviewed. Open the matter and mark it reviewed when done.`;
  }
  if (args.kind === "due") {
    return `The file review on ${args.matterTitle} comes up today (${args.dateLabel}). Open the matter and mark it reviewed when done.`;
  }
  return `The file review on ${args.matterTitle} comes up ${args.label}, on ${args.dateLabel}.`;
}
