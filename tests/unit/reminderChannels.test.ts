/**
 * ROUND 53 (owner spec 2026-12-06) — per-user reminder delivery channels +
 * scheduled-event reminder logic. Pure-module pins only (same pattern as
 * legalWhatsapp.test.ts — no Convex runtime, no network, no gateway).
 *
 * Pins:
 *  • sanitizeNotificationPreferences — only the three known booleans
 *    survive; a garbage bag reduces to {} (== all-default-true), never
 *    throws, never invents keys.
 *  • DEFAULT-TRUE semantics — absent key / absent whole object reads ON for
 *    in-app / email / WhatsApp (an unset preference must never silently
 *    disable a court-date reminder); explicit false is the ONLY off state.
 *  • userWhatsAppNumber — whatsappNumber preferred, phone fallback,
 *    E.164 DIGITS (no "+") for the Meta API; every real Nigerian shape
 *    (080…, 234…, +234…) normalises; no usable number → null.
 *  • normalizeUserProfilePhoneFields — display form "+<digits>" on write,
 *    empty clears, unusable values REJECT loudly, undefined untouched.
 *  • Scheduled-event reminders (the 7/3/1 lawyer-calendar leg): dedup key
 *    composition (event + date + offset + recipient — a moved event
 *    re-arms, a re-save does not) and the free-form message shape.
 */

import { describe, expect, it } from 'vitest';

import {
  sanitizeNotificationPreferences,
  userWhatsAppOptIn,
  userInAppRemindersOn,
  userEmailRemindersOn,
  userWhatsAppNumber,
  normalizeUserProfilePhoneFields,
} from '../../convex/reminderChannels';
import {
  EVENT_REMINDER_OFFSETS,
  eventReminderDedupKey,
  buildEventReminderMessage,
} from '../../convex/legalCourtReminderLogic';

describe('sanitizeNotificationPreferences — the three-key boolean bag', () => {
  it('keeps the three known booleans and drops everything else', () => {
    expect(sanitizeNotificationPreferences({ inApp: true, email: false, whatsapp: true, megaphone: true, note: 'x' }))
      .toEqual({ inApp: true, email: false, whatsapp: true });
  });

  it('reduces garbage (null / string / array / nested) to {} — never throws', () => {
    expect(sanitizeNotificationPreferences(null)).toEqual({});
    expect(sanitizeNotificationPreferences('whatsapp')).toEqual({});
    expect(sanitizeNotificationPreferences([true])).toEqual({});
    expect(sanitizeNotificationPreferences({ inApp: 'yes' })).toEqual({});
  });

  it('{} is the canonical "all default true" state — no keys means no opinion', () => {
    expect(Object.keys(sanitizeNotificationPreferences({}))).toHaveLength(0);
  });
});

describe('default-TRUE channel semantics (the malpractice-safety model)', () => {
  it('absent whole object = every channel ON', () => {
    const user = { id: 'u1' };
    expect(userWhatsAppOptIn(user)).toBe(true);
    expect(userInAppRemindersOn(user)).toBe(true);
    expect(userEmailRemindersOn(user)).toBe(true);
  });

  it('absent key = ON; explicit false is the only off state', () => {
    expect(userWhatsAppOptIn({ notificationPreferences: {} })).toBe(true);
    expect(userWhatsAppOptIn({ notificationPreferences: { inApp: false } })).toBe(true);
    expect(userWhatsAppOptIn({ notificationPreferences: { whatsapp: false } })).toBe(false);
    expect(userInAppRemindersOn({ notificationPreferences: { inApp: false } })).toBe(false);
    expect(userEmailRemindersOn({ notificationPreferences: { email: false } })).toBe(false);
  });

  it('a null prefs object (legacy rows) reads ON — never blocks a reminder', () => {
    expect(userWhatsAppOptIn({ notificationPreferences: null })).toBe(true);
    expect(userInAppRemindersOn({ notificationPreferences: null })).toBe(true);
    expect(userEmailRemindersOn({ notificationPreferences: null })).toBe(true);
  });
});

describe('userWhatsAppNumber — the Meta-ready destination', () => {
  it('prefers whatsappNumber, falls back to phone', () => {
    expect(userWhatsAppNumber({ whatsappNumber: '+234 801 234 5678', phone: '+234 999 111 2222' })).toBe('2348012345678');
    expect(userWhatsAppNumber({ phone: '+234 801 234 5678' })).toBe('2348012345678');
  });

  it('normalises every real Nigerian shape to E.164 digits', () => {
    expect(userWhatsAppNumber({ whatsappNumber: '08012345678' })).toBe('2348012345678');
    expect(userWhatsAppNumber({ whatsappNumber: '2348012345678' })).toBe('2348012345678');
    expect(userWhatsAppNumber({ whatsappNumber: '+2348012345678' })).toBe('2348012345678');
  });

  it('null when the user has no usable number (never a fabricated destination)', () => {
    expect(userWhatsAppNumber({})).toBeNull();
    expect(userWhatsAppNumber({ whatsappNumber: '', phone: null })).toBeNull();
    expect(userWhatsAppNumber({ whatsappNumber: 'not-a-phone' })).toBeNull();
  });
});

describe('normalizeUserProfilePhoneFields — write hygiene on the users table', () => {
  it('normalises both fields to "+<digits>" display form', () => {
    const data: any = { whatsappNumber: '08012345678', phone: '2348012345678' };
    normalizeUserProfilePhoneFields(data);
    expect(data).toEqual({ whatsappNumber: '+2348012345678', phone: '+2348012345678' });
  });

  it('empty string / null clears the field (an honest clear, not a stale number)', () => {
    const data: any = { whatsappNumber: '   ', phone: null };
    normalizeUserProfilePhoneFields(data);
    expect(data).toEqual({ whatsappNumber: null, phone: null });
  });

  it('REJECTS an unusable value loudly — never stores a wrong number silently', () => {
    const data: any = { whatsappNumber: 'definitely not a phone' };
    expect(() => normalizeUserProfilePhoneFields(data)).toThrow(/Invalid WhatsApp number/);
    const data2: any = { phone: 'xyz' };
    expect(() => normalizeUserProfilePhoneFields(data2)).toThrow(/Invalid phone number/);
  });

  it('leaves absent fields untouched (undefined = not edited)', () => {
    const data: any = { name: 'Ada' };
    normalizeUserProfilePhoneFields(data);
    expect(data).toEqual({ name: 'Ada' });
  });
});

describe('ROUND 53 scheduled-event reminders (the 7/3/1 lawyer-calendar leg)', () => {
  it('uses the same 7/3/1-day cadence as the court flow', () => {
    expect([...EVENT_REMINDER_OFFSETS]).toEqual([7, 3, 1]);
  });

  it('dedup key = event + date + offset + recipient — a moved event re-arms, a re-save does not', () => {
    const base = { eventId: 'ev1', dayKey: '2026-12-09', offsetDays: 3, recipientKey: 'user-42' };
    const k1 = eventReminderDedupKey(base);
    const k2 = eventReminderDedupKey({ ...base }); // identical re-save
    const moved = eventReminderDedupKey({ ...base, dayKey: '2026-12-16' });
    const otherOffset = eventReminderDedupKey({ ...base, offsetDays: 7 });
    const otherRecipient = eventReminderDedupKey({ ...base, recipientKey: 'user-43' });
    expect(k1).toBe(k2);
    expect(new Set([k1, moved, otherOffset, otherRecipient]).size).toBe(4);
    expect(k1).toContain('event:ev1');
    expect(k1).toContain('offset:3');
    expect(k1).toContain('to:user-42');
  });

  it('buildEventReminderMessage carries the title, kind, milestone and date', () => {
    const text = buildEventReminderMessage({
      eventTitle: 'Filing deadline for Suit LD/1234/2026',
      eventType: 'Filing Deadline',
      daysLabel: '3 days',
      dateLabel: '9 December 2026 at 10:00 AM',
    });
    expect(text).toContain('Filing deadline for Suit LD/1234/2026 (Filing Deadline)');
    expect(text).toContain('3 days away, on 9 December 2026 at 10:00 AM');
    expect(text).toContain('This is an automated reminder from PracticePro.');
  });

  it('degrades honestly: no event type, no date label', () => {
    const text = buildEventReminderMessage({
      eventTitle: 'Client meeting',
      daysLabel: '1 day',
      dateLabel: '',
    });
    expect(text).toContain('Client meeting');
    expect(text).not.toContain('(Filing');
    expect(text).toContain('on the scheduled date');
  });
});
