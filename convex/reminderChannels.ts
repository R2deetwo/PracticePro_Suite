/**
 * Per-user REMINDER DELIVERY CHANNELS — pure helpers + write hygiene.
 * ═══════════════════════════════════════════════════════════════════════
 *
 * ROUND 53 (owner spec 2026-12-06): every user (lawyer, admin, paralegal)
 * carries three delivery preferences — inApp / email / whatsapp — that ALL
 * DEFAULT TO TRUE when the key (or the whole object) is absent. An unset
 * preference must never silently disable a court-date reminder: the
 * default-true (opt-out) model is a malpractice-safety choice, mirroring
 * the Court Date Reminders tier rationale in proactive.ts.
 *
 * Companion user fields (schema round 53):
 *   users.whatsappNumber — "+234…" E.164 DISPLAY form (normalised on write
 *                          by normalizeUserProfilePhoneFields below);
 *   users.phone          — same normalisation, general-purpose fallback;
 *   users.notificationPreferences — { inApp?, email?, whatsapp? } booleans.
 *
 * Consumers:
 *   • myFunctions.updateItem (users table) — write hygiene on the way in;
 *   • portals.processScheduledMessages — the WhatsApp dispatcher resolves
 *     each assignee's whatsappNumber and honours notificationPreferences
 *     .whatsapp at DELIVERY time (a preference change between enqueue and
 *     dispatch is respected — no queued row overrides a user's opt-out);
 *   • proactive.sendCourtReminders / sendEventReminders — enqueue-time
 *     gating for the in-app notification leg;
 *   • communications.sendTestWhatsApp — the Settings "Send Test WhatsApp"
 *     button sends to the caller's own number;
 *   • src/components/settings/* — the client-side twin logic (toggles
 *     render absent keys as ON).
 *
 * Pure module only (no Convex imports) — unit-tested in
 * tests/unit/reminderChannels.test.ts and importable from both server
 * actions and the client bundle.
 */
import { normaliseNgPhone } from "./ngPhone";

export interface ReminderChannelPrefs {
  inApp?: boolean;
  email?: boolean;
  whatsapp?: boolean;
}

/** Reduce any client-supplied bag to the three known boolean keys.
 *  Unknown keys are dropped; a value with no recognised key returns an
 *  empty object (== all-default-true), never garbage. */
export function sanitizeNotificationPreferences(raw: unknown): ReminderChannelPrefs {
  if (!raw || typeof raw !== "object") return {};
  const out: ReminderChannelPrefs = {};
  const src = raw as Record<string, unknown>;
  for (const key of ["inApp", "email", "whatsapp"] as const) {
    const val = src[key];
    if (typeof val === "boolean") out[key] = val;
  }
  return out;
}

/** WhatsApp reminders on? Absent prefs/key = TRUE (default-true model). */
export function userWhatsAppOptIn(user: unknown): boolean {
  const prefs = (user as { notificationPreferences?: ReminderChannelPrefs | null } | null)
    ?.notificationPreferences;
  if (!prefs || typeof prefs !== "object") return true;
  return prefs.whatsapp !== false;
}

/** In-app reminder notifications on? Same default-true model. */
export function userInAppRemindersOn(user: unknown): boolean {
  const prefs = (user as { notificationPreferences?: ReminderChannelPrefs | null } | null)
    ?.notificationPreferences;
  if (!prefs || typeof prefs !== "object") return true;
  return prefs.inApp !== false;
}

/** Email reminders on? Same default-true model. */
export function userEmailRemindersOn(user: unknown): boolean {
  const prefs = (user as { notificationPreferences?: ReminderChannelPrefs | null } | null)
    ?.notificationPreferences;
  if (!prefs || typeof prefs !== "object") return true;
  return prefs.email !== false;
}

/** The WhatsApp destination for this user: E.164 DIGITS (no "+") — the
 *  exact form normalisePhoneForMeta / the Meta Cloud API want. Prefers the
 *  purpose-specific whatsappNumber, falls back to phone. Null when the
 *  user has no usable number. */
export function userWhatsAppNumber(user: unknown): string | null {
  const u = user as { whatsappNumber?: string | null; phone?: string | null } | null;
  const raw = u?.whatsappNumber || u?.phone;
  if (!raw) return null;
  return normaliseNgPhone(String(raw)) || null;
}

/**
 * Normalise the user-patch contact fields on their way into the users
 * table: whatsappNumber / phone → "+<E.164 digits>" display form. Empty /
 * null clears the field. A non-empty value that cannot be a phone THROWS —
 * a silently stored wrong number would send court reminders into the void.
 * Accepts every real Nigerian shape ("080…", "234…", "+234…", the
 * double-prefix mistakes) — all are auto-corrected, per ngPhone's rules.
 */
export function normalizeUserProfilePhoneFields(data: Record<string, any>): void {
  for (const key of ["whatsappNumber", "phone"] as const) {
    if (data[key] === undefined) continue;
    const raw = data[key];
    if (raw === null || String(raw).trim() === "") {
      data[key] = null;
      continue;
    }
    const e164 = normaliseNgPhone(String(raw));
    if (!e164) {
      const label = key === "phone" ? "phone number" : "WhatsApp number";
      throw new Error(
        `Invalid ${label} "${String(raw)}" — enter it in international format (e.g. +234 801 234 5678). Nigerian local formats (080…, 234…) are auto-corrected on save.`
      );
    }
    data[key] = `+${e164}`;
  }
}
