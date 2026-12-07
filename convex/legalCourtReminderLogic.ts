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
