/**
 * Pure utilities for the Calendar & Court Hearing Reminder Pipeline.
 *
 * Kept dependency-free from Convex runtime so every function can be
 * unit-tested directly under Vitest and shared cleanly with the frontend
 * (e.g., Nigerian E.164 phone normalization in ProfileSettings).
 */

export type ReminderChannel = "in_app" | "email" | "whatsapp";
export type ReminderEntityType = "matter" | "event";

export interface ChannelPreferences {
  inApp: boolean;
  email: boolean;
  whatsapp: boolean;
}

export const DEFAULT_CHANNEL_PREFERENCES: ChannelPreferences = {
  inApp: true,
  email: true,
  whatsapp: true,
};

export const REMINDER_OFFSETS_DAYS = [7, 3, 1] as const;
const WAT_OFFSET_MS = 60 * 60 * 1000; // Africa/Lagos is permanently UTC+1 (no DST)
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Normalize a Nigerian (or international E.164) phone number to `+234...` format.
 *
 * Accepts:
 *  - `08012345678` (11-digit local Nigerian) -> `+2348012345678`
 *  - `8012345678` (10-digit local without leading 0) -> `+2348012345678`
 *  - `2348012345678` -> `+2348012345678`
 *  - `+2348012345678` -> `+2348012345678`
 *  - `+234 0801 234 5678` (common typo with 0 after +234) -> `+2348012345678`
 *  - International `+44...`, `+1...` (10–15 digits) -> `+...`
 */
export function normalizeNigerianPhone(raw: string): {
  valid: boolean;
  normalized: string | null;
  error?: string;
} {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { valid: false, normalized: null, error: "Phone number is empty." };
  }

  const hasPlus = trimmed.startsWith("+");
  const digitsOnly = trimmed.replace(/\D/g, "");
  if (!digitsOnly) {
    return { valid: false, normalized: null, error: "Enter digits for your WhatsApp number." };
  }

  // Handle "+234080..." or "234080..." typo (leading 0 right after 234)
  if (digitsOnly.startsWith("2340") && digitsOnly.length === 14) {
    const fixed = `234${digitsOnly.slice(4)}`;
    return { valid: true, normalized: `+${fixed}` };
  }

  // Standard 234 Nigerian E.164: 234 + 10 digits = 13 digits
  if (digitsOnly.startsWith("234")) {
    if (digitsOnly.length === 13) {
      return { valid: true, normalized: `+${digitsOnly}` };
    }
    return {
      valid: false,
      normalized: null,
      error: "Nigerian numbers must have 10 digits after +234 (e.g. +2348012345678).",
    };
  }

  // Local Nigerian 11-digit starting with 0 (e.g. 08012345678, 070..., 090..., 091...)
  if (!hasPlus && digitsOnly.startsWith("0")) {
    if (digitsOnly.length === 11) {
      return { valid: true, normalized: `+234${digitsOnly.slice(1)}` };
    }
    return {
      valid: false,
      normalized: null,
      error: "Local Nigerian numbers must be 11 digits (e.g. 08012345678).",
    };
  }

  // Local Nigerian 10-digit without leading 0 (e.g. 8012345678)
  if (!hasPlus && digitsOnly.length === 10 && /^[789]/.test(digitsOnly)) {
    return { valid: true, normalized: `+234${digitsOnly}` };
  }

  // Other international E.164 numbers (10-15 digits)
  if (hasPlus && digitsOnly.length >= 10 && digitsOnly.length <= 15) {
    return { valid: true, normalized: `+${digitsOnly}` };
  }

  return {
    valid: false,
    normalized: null,
    error: "Enter a valid Nigerian number (080... or +234...) or international E.164 number.",
  };
}

/**
 * Convert an epoch-ms timestamp or ISO date/datetime string to its `YYYY-MM-DD`
 * calendar date in `Africa/Lagos` (WAT, UTC+1).
 */
export function toLagosDateISO(input: string | number | undefined | null): string | null {
  if (input === undefined || input === null || input === "") return null;

  if (typeof input === "number") {
    if (Number.isNaN(input)) return null;
    const wat = new Date(input + WAT_OFFSET_MS);
    return wat.toISOString().slice(0, 10);
  }

  const s = String(input).trim();
  if (!s) return null;

  // Date-only "YYYY-MM-DD": already a Lagos calendar date
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return s;
  }

  // Naive datetime-local "YYYY-MM-DDTHH:mm(:ss)?" without timezone suffix:
  // entered in the user's local Lagos wall clock, so the date prefix IS Lagos date
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(s)) {
    return s.slice(0, 10);
  }

  // Full ISO string with Z or +/-HH:MM offset
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return null;
  const wat = new Date(ms + WAT_OFFSET_MS);
  return wat.toISOString().slice(0, 10);
}

/**
 * Compute calendar days from "today in Africa/Lagos" to `targetDateInput`.
 * Returns null if `targetDateInput` cannot be parsed.
 */
export function computeLagosDaysUntil(
  targetDateInput: string | number | undefined | null,
  nowMs: number
): { targetDateISO: string; offsetDays: number } | null {
  const targetDateISO = toLagosDateISO(targetDateInput);
  const todayISO = toLagosDateISO(nowMs);
  if (!targetDateISO || !todayISO) return null;

  const [tY, tM, tD] = targetDateISO.split("-").map(Number);
  const [nY, nM, nD] = todayISO.split("-").map(Number);
  if (!tY || !tM || !tD || !nY || !nM || !nD) return null;

  const targetMidnightUTC = Date.UTC(tY, tM - 1, tD);
  const todayMidnightUTC = Date.UTC(nY, nM - 1, nD);
  const offsetDays = Math.round((targetMidnightUTC - todayMidnightUTC) / ONE_DAY_MS);

  return { targetDateISO, offsetDays };
}

/**
 * Format a date/datetime input for display in `Africa/Lagos` (WAT).
 */
export function formatLagosDateTime(input: string | number | undefined | null): {
  dateLabel: string;
  timeLabel: string | null;
  fullLabel: string;
} {
  if (!input) {
    return { dateLabel: "TBD", timeLabel: null, fullLabel: "TBD" };
  }

  const s = typeof input === "string" ? input.trim() : "";
  const isDateOnly = typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

  let ms: number;
  if (typeof input === "number") {
    ms = input;
  } else if (isDateOnly) {
    ms = Date.parse(`${s}T09:00:00+01:00`);
  } else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(s)) {
    ms = Date.parse(`${s.replace(" ", "T")}+01:00`);
  } else {
    ms = Date.parse(s);
  }

  if (Number.isNaN(ms)) {
    return { dateLabel: String(input), timeLabel: null, fullLabel: String(input) };
  }

  const dateLabel = new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(ms));

  if (isDateOnly) {
    return { dateLabel, timeLabel: null, fullLabel: dateLabel };
  }

  const timeLabel =
    new Intl.DateTimeFormat("en-NG", {
      timeZone: "Africa/Lagos",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(ms)) + " WAT";

  return {
    dateLabel,
    timeLabel,
    fullLabel: `${dateLabel} at ${timeLabel}`,
  };
}

/**
 * Deterministic idempotency key for reminderLogs.
 */
export function buildReminderDedupKey(params: {
  entityType: ReminderEntityType;
  entityId: string;
  targetDateISO: string;
  offsetDays: number;
  recipientId: string;
  channel: ReminderChannel;
}): string {
  return `${params.entityType}:${params.entityId}:${params.targetDateISO}:${params.offsetDays}:${params.recipientId}:${params.channel}`;
}

/**
 * Resolve a user's channel preferences with safe defaults ({ inApp: true, email: true, whatsapp: true }).
 */
export function resolveUserNotificationPrefs(user: any): ChannelPreferences {
  const prefs = user?.notificationPreferences;
  if (!prefs || typeof prefs !== "object") {
    return { ...DEFAULT_CHANNEL_PREFERENCES };
  }
  return {
    inApp: prefs.inApp !== false,
    email: prefs.email !== false,
    whatsapp: prefs.whatsapp !== false,
  };
}

const OPPOSING_CONTACT_TYPES = new Set([
  "opposing counsel",
  "opposing party",
  "judge",
  "magistrate",
  "arbitrator",
  "court official",
  "opposing",
]);

/**
 * Resolve ONLY the firm's represented client contact IDs for a matter,
 * strictly excluding opposing parties, opposing counsel, judges, and
 * any contact/matter with reminders opted out.
 */
export function resolveRepresentedClientContactIds(
  matter: any,
  contactsById: Map<string, any>
): string[] {
  if (!matter) return [];
  // Matter-level opt-out check
  if (matter.clientRemindersEnabled === false) return [];

  const firmRepresentingRole = String(
    matter?.specialtyData?.firmRepresentingRole || ""
  )
    .trim()
    .toLowerCase();

  const opposingNames = new Set<string>();
  if (matter.opposingCounsel && typeof matter.opposingCounsel === "string") {
    opposingNames.add(matter.opposingCounsel.trim().toLowerCase());
  }

  const opposingContactIds = new Set<string>();
  const representedIds = new Set<string>();

  const parties: any[] = Array.isArray(matter.parties) ? matter.parties : [];
  for (const party of parties) {
    if (!party) continue;
    const partyRole = String(party.role || "").trim().toLowerCase();
    const partyName = String(party.name || "").trim().toLowerCase();

    const isOpposingSide =
      (firmRepresentingRole && partyRole && partyRole !== firmRepresentingRole) ||
      party.isOpposing === true;

    if (isOpposingSide) {
      if (party.contactId) opposingContactIds.add(String(party.contactId));
      if (partyName) opposingNames.add(partyName);
      continue;
    }

    const isFirmRep =
      party.isRepresentative === true ||
      (firmRepresentingRole && partyRole === firmRepresentingRole && party.isRepresented !== false);

    if (isFirmRep && party.contactId) {
      representedIds.add(String(party.contactId));
    }
  }

  // Primary clientId on the matter
  if (matter.clientId) {
    representedIds.add(String(matter.clientId));
  }

  // Associated contacts (only if not opposing)
  if (Array.isArray(matter.associatedContactIds)) {
    for (const cid of matter.associatedContactIds) {
      if (cid) representedIds.add(String(cid));
    }
  }

  // Filter out opposing, archived, merged, or opted-out contacts
  const validClientIds: string[] = [];
  for (const cid of representedIds) {
    if (opposingContactIds.has(cid)) continue;
    const contact = contactsById.get(cid);
    if (!contact) continue;
    if (contact.isArchived || contact.mergedIntoId) continue;
    if (contact.clientRemindersEnabled === false) continue;

    const cType = String(contact.contactType || "").trim().toLowerCase();
    if (OPPOSING_CONTACT_TYPES.has(cType)) continue;

    const cName = String(contact.name || "").trim().toLowerCase();
    if (cName && opposingNames.has(cName)) continue;

    validClientIds.push(cid);
  }

  return validClientIds;
}

export function formatOffsetLabel(offsetDays: number): string {
  if (offsetDays === 1) return "tomorrow (1 day away)";
  return `in ${offsetDays} days`;
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface ReminderPayloadDetails {
  title: string;
  matterTitle?: string;
  suitNumber?: string;
  court?: string;
  courtRoom?: string;
  dateTimeLabel: string;
  offsetDays: number;
  entityType: ReminderEntityType;
  entityId: string;
  matterId?: string;
  firmName: string;
  recipientName: string;
  appUrl?: string;
}

export function buildLawyerReminderWhatsAppText(d: ReminderPayloadDetails): string {
  const when = d.offsetDays === 1 ? "TOMORROW" : `IN ${d.offsetDays} DAYS`;
  const lines = [
    `⚖️ *${d.entityType === "matter" ? "COURT HEARING" : "CALENDAR"} REMINDER (${when})*`,
    ``,
    `*Event:* ${d.title}`,
  ];
  if (d.matterTitle && d.matterTitle !== d.title) lines.push(`*Matter:* ${d.matterTitle}`);
  if (d.suitNumber) lines.push(`*Suit No.:* ${d.suitNumber}`);
  if (d.court) lines.push(`*Court / Venue:* ${d.court}${d.courtRoom ? ` (${d.courtRoom})` : ""}`);
  lines.push(`*Date & Time:* ${d.dateTimeLabel}`);
  if (d.appUrl) lines.push(``, `Open in PracticePro: ${d.appUrl}`);
  return lines.join("\n");
}

export function buildClientReminderWhatsAppText(d: ReminderPayloadDetails): string {
  const when = formatOffsetLabel(d.offsetDays);
  const lines = [
    `Hello ${d.recipientName},`,
    ``,
    `This is a reminder from *${d.firmName}* regarding your upcoming ${d.entityType === "matter" ? "court hearing" : "appointment"} ${when}:`,
    ``,
    `*Matter / Event:* ${d.matterTitle || d.title}`,
  ];
  if (d.suitNumber) lines.push(`*Suit No.:* ${d.suitNumber}`);
  if (d.court) lines.push(`*Court / Location:* ${d.court}${d.courtRoom ? ` (${d.courtRoom})` : ""}`);
  lines.push(`*Date & Time:* ${d.dateTimeLabel}`);
  lines.push(``, `Please reach out to our chambers if you have any questions ahead of the date.`);
  return lines.join("\n");
}

export function buildLawyerReminderEmailHtml(d: ReminderPayloadDetails): string {
  const when = d.offsetDays === 1 ? "Tomorrow (1 day)" : `In ${d.offsetDays} days`;
  const courtLine = d.court
    ? `${escapeHtml(d.court)}${d.courtRoom ? ` (${escapeHtml(d.courtRoom)})` : ""}`
    : "Not specified";
  return `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
  <p style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#059669;margin:0 0 8px;">${escapeHtml(d.firmName)} &bull; ${escapeHtml(when)}</p>
  <h2 style="font-size:20px;margin:0 0 16px;color:#0f172a;">${escapeHtml(d.title)}</h2>
  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
    ${d.matterTitle ? `<tr><td style="padding:8px 0;color:#64748b;width:130px;">Matter</td><td style="padding:8px 0;font-weight:600;">${escapeHtml(d.matterTitle)}</td></tr>` : ""}
    ${d.suitNumber ? `<tr><td style="padding:8px 0;color:#64748b;">Suit No.</td><td style="padding:8px 0;font-weight:600;">${escapeHtml(d.suitNumber)}</td></tr>` : ""}
    <tr><td style="padding:8px 0;color:#64748b;">Court / Venue</td><td style="padding:8px 0;font-weight:600;">${courtLine}</td></tr>
    <tr><td style="padding:8px 0;color:#64748b;">Date &amp; Time</td><td style="padding:8px 0;font-weight:600;">${escapeHtml(d.dateTimeLabel)}</td></tr>
  </table>
  ${d.appUrl ? `<a href="${escapeHtml(d.appUrl)}" style="display:inline-block;padding:10px 18px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">View in PracticePro</a>` : ""}
</div>`.trim();
}

export function buildClientReminderEmailHtml(d: ReminderPayloadDetails): string {
  const when = formatOffsetLabel(d.offsetDays);
  const courtLine = d.court
    ? `${escapeHtml(d.court)}${d.courtRoom ? ` (${escapeHtml(d.courtRoom)})` : ""}`
    : null;
  return `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
  <p style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#059669;margin:0 0 8px;">${escapeHtml(d.firmName)}</p>
  <h2 style="font-size:18px;margin:0 0 12px;color:#0f172a;">Upcoming ${d.entityType === "matter" ? "Hearing" : "Appointment"} Reminder</h2>
  <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 16px;">Hello ${escapeHtml(d.recipientName)},<br/>This is a courtesy reminder that your upcoming ${d.entityType === "matter" ? "hearing" : "scheduled event"} is ${escapeHtml(when)}.</p>
  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;background:#f8fafc;border-radius:8px;padding:12px;">
    <tr><td style="padding:8px 12px;color:#64748b;width:130px;">Matter / Event</td><td style="padding:8px 12px;font-weight:600;">${escapeHtml(d.matterTitle || d.title)}</td></tr>
    ${d.suitNumber ? `<tr><td style="padding:8px 12px;color:#64748b;">Suit No.</td><td style="padding:8px 12px;font-weight:600;">${escapeHtml(d.suitNumber)}</td></tr>` : ""}
    ${courtLine ? `<tr><td style="padding:8px 12px;color:#64748b;">Court / Location</td><td style="padding:8px 12px;font-weight:600;">${courtLine}</td></tr>` : ""}
    <tr><td style="padding:8px 12px;color:#64748b;">Date &amp; Time</td><td style="padding:8px 12px;font-weight:600;">${escapeHtml(d.dateTimeLabel)}</td></tr>
  </table>
  <p style="font-size:13px;color:#64748b;margin:0;">If you have any questions or need copies of any documents ahead of this date, please reply to our chambers.</p>
</div>`.trim();
}
