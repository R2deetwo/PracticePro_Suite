import { describe, it, expect } from 'vitest';
import {
  normalizeNigerianPhone,
  computeLagosDaysUntil,
  toLagosDateISO,
  buildReminderDedupKey,
  resolveUserNotificationPrefs,
  resolveRepresentedClientContactIds,
  buildLawyerReminderEmailHtml,
  buildClientReminderEmailHtml,
  buildLawyerReminderWhatsAppText,
  buildClientReminderWhatsAppText,
} from '../../convex/reminderUtils';

describe('Nigerian Phone Normalization (normalizeNigerianPhone)', () => {
  it('normalizes local 11-digit 080/081/090/070 numbers to +234...', () => {
    expect(normalizeNigerianPhone('08012345678')).toEqual({
      valid: true,
      normalized: '+2348012345678',
    });
    expect(normalizeNigerianPhone('0903 456 7890')).toEqual({
      valid: true,
      normalized: '+2349034567890',
    });
  });

  it('normalizes 234... and +234... and +2340... typos to +234...', () => {
    expect(normalizeNigerianPhone('2348012345678')).toEqual({
      valid: true,
      normalized: '+2348012345678',
    });
    expect(normalizeNigerianPhone('+234 801-234-5678')).toEqual({
      valid: true,
      normalized: '+2348012345678',
    });
    expect(normalizeNigerianPhone('+23408012345678')).toEqual({
      valid: true,
      normalized: '+2348012345678',
    });
  });

  it('rejects invalid or short numbers with a clear error', () => {
    expect(normalizeNigerianPhone('080123').valid).toBe(false);
    expect(normalizeNigerianPhone('').valid).toBe(false);
    expect(normalizeNigerianPhone('abc').valid).toBe(false);
  });
});

describe('Africa/Lagos (WAT) 7/3/1-Day Reminder Windows', () => {
  // Cron runs at 06:00 UTC = 07:00 AM WAT on 2026-12-03
  const cronRunMs = Date.parse('2026-12-03T06:00:00Z');

  it('computes 1, 3, and 7 days accurately at 7:00 AM WAT for date-only and datetime strings', () => {
    expect(computeLagosDaysUntil('2026-12-04', cronRunMs)).toEqual({
      targetDateISO: '2026-12-04',
      offsetDays: 1,
    });
    expect(computeLagosDaysUntil('2026-12-04T09:00', cronRunMs)).toEqual({
      targetDateISO: '2026-12-04',
      offsetDays: 1,
    });
    expect(computeLagosDaysUntil('2026-12-06', cronRunMs)).toEqual({
      targetDateISO: '2026-12-06',
      offsetDays: 3,
    });
    expect(computeLagosDaysUntil('2026-12-10', cronRunMs)).toEqual({
      targetDateISO: '2026-12-10',
      offsetDays: 7,
    });
  });

  it('respects UTC+1 boundary when UTC is 23:30 (00:30 AM next day in Lagos)', () => {
    const lateUtcMs = Date.parse('2026-12-03T23:30:00Z'); // 2026-12-04 00:30 WAT
    expect(toLagosDateISO(lateUtcMs)).toBe('2026-12-04');
    expect(computeLagosDaysUntil('2026-12-05', lateUtcMs)?.offsetDays).toBe(1);
  });
});

describe('Dual-Audience Recipient Resolution & Confidentiality Guard', () => {
  it('resolves represented clients and strictly excludes opposing parties & opted-out contacts', () => {
    const contacts = new Map<string, any>([
      ['c-client', { _id: 'c-client', name: 'Chinedu Ltd', email: 'chinedu@example.com', phone: '08011112222', contactType: 'Client' }],
      ['c-rep', { _id: 'c-rep', name: 'Adaeze Rep', email: 'ada@example.com', phone: '08022223333', contactType: 'Client' }],
      ['c-opp-party', { _id: 'c-opp-party', name: 'Sino Truck Ltd', email: 'opp@example.com', phone: '08033334444', contactType: 'Client' }],
      ['c-opp-counsel', { _id: 'c-opp-counsel', name: 'Chief Opposing SAN', email: 'san@opp.com', phone: '08044445555', contactType: 'Opposing Counsel' }],
      ['c-opted-out', { _id: 'c-opted-out', name: 'Opted Out Client', email: 'no@example.com', phone: '08055556666', clientRemindersEnabled: false }],
    ]);

    const matter = {
      _id: 'm-1',
      clientId: 'c-client',
      associatedContactIds: ['c-opted-out', 'c-opp-counsel'],
      opposingCounsel: 'Chief Opposing SAN',
      specialtyData: { firmRepresentingRole: 'Claimant' },
      parties: [
        { id: 'p1', name: 'Chinedu Ltd', contactId: 'c-client', role: 'Claimant', isRepresentative: true },
        { id: 'p2', name: 'Adaeze Rep', contactId: 'c-rep', role: 'Claimant', isRepresented: true },
        { id: 'p3', name: 'Sino Truck Ltd', contactId: 'c-opp-party', role: 'Defendant' },
      ],
    };

    const resolved = resolveRepresentedClientContactIds(matter, contacts);
    expect(resolved).toContain('c-client');
    expect(resolved).toContain('c-rep');
    expect(resolved).not.toContain('c-opp-party');
    expect(resolved).not.toContain('c-opp-counsel');
    expect(resolved).not.toContain('c-opted-out');
  });

  it('defaults user notificationPreferences to all channels enabled when unset', () => {
    expect(resolveUserNotificationPrefs({})).toEqual({
      inApp: true,
      email: true,
      whatsapp: true,
    });
    expect(
      resolveUserNotificationPrefs({
        notificationPreferences: { inApp: true, email: false, whatsapp: true },
      })
    ).toEqual({
      inApp: true,
      email: false,
      whatsapp: true,
    });
  });

  it('builds distinct lawyer and client-safe email/WhatsApp payloads without exposing internal links or notes', () => {
    const base = {
      title: 'Court Hearing: Chinedu v. Sino Truck',
      matterTitle: 'Chinedu v. Sino Truck',
      suitNumber: 'LD/1234/2026',
      court: 'High Court of Lagos State',
      courtRoom: 'Court 4',
      dateTimeLabel: 'Friday, 4 December 2026 at 9:00 AM WAT',
      offsetDays: 1,
      entityType: 'matter' as const,
      entityId: 'm-1',
      matterId: 'm-1',
      firmName: 'Giovani Chambers',
      recipientName: 'Chinedu Ltd',
      appUrl: 'https://practice-pro-vega.vercel.app/matters/m-1',
    };

    const lawyerWa = buildLawyerReminderWhatsAppText(base);
    const clientWa = buildClientReminderWhatsAppText(base);
    const lawyerHtml = buildLawyerReminderEmailHtml(base);
    const clientHtml = buildClientReminderEmailHtml(base);

    expect(lawyerWa).toContain('Open in PracticePro');
    expect(lawyerHtml).toContain('View in PracticePro');
    expect(clientWa).not.toContain('Open in PracticePro');
    expect(clientHtml).not.toContain('View in PracticePro');
    expect(clientWa).toContain('Giovani Chambers');
    expect(clientHtml).toContain('LD/1234/2026');
  });
});

describe('Idempotency & Deduplication Keys', () => {
  it('generates deterministic per-channel deduplication keys', () => {
    const k1 = buildReminderDedupKey({
      entityType: 'matter',
      entityId: 'm-1',
      targetDateISO: '2026-12-04',
      offsetDays: 1,
      recipientId: 'u-1',
      channel: 'whatsapp',
    });
    const k2 = buildReminderDedupKey({
      entityType: 'matter',
      entityId: 'm-1',
      targetDateISO: '2026-12-04',
      offsetDays: 1,
      recipientId: 'u-1',
      channel: 'whatsapp',
    });
    const kEmail = buildReminderDedupKey({
      entityType: 'matter',
      entityId: 'm-1',
      targetDateISO: '2026-12-04',
      offsetDays: 1,
      recipientId: 'u-1',
      channel: 'email',
    });

    expect(k1).toBe('matter:m-1:2026-12-04:1:u-1:whatsapp');
    expect(k1).toBe(k2);
    expect(k1).not.toBe(kEmail);
  });
});
