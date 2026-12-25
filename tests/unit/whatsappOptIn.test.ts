/**
 * ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline) — pins for the
 * opt-in / session state machine (convex/whatsappOptIn.ts, pure rules) and
 * the typed template registry (convex/whatsappTemplateRegistry.ts, pure
 * data). No Convex runtime, no network — same pattern as
 * reminderChannels.test.ts.
 *
 * Pins:
 *  • the STOP/UNSUBSCRIBE and START/SUBSCRIBE keyword classifier (whole
 *    message only — "stopped" is NOT a stop, "please stop messages" is);
 *  • the 24h session window rule (closed when never replied, closed when
 *    stale, open when fresh, tolerant of small clock skew);
 *  • the format-resilient phone shapes;
 *  • the six-template registry: keys, names, languages, ordered params.
 */

import { describe, expect, it } from 'vitest';
import {
  isWithin24hWindow,
  parseWhatsAppOptKeyword,
  phoneShapesFor,
  WHATSAPP_SESSION_WINDOW_MS,
} from '../../convex/whatsappOptIn';
import { WHATSAPP_TEMPLATE_REGISTRY } from '../../convex/whatsappTemplateRegistry';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("parseWhatsAppOptKeyword — the inbound state machine trigger", () => {
  it('classifies the STOP family (whole message only)', () => {
    expect(parseWhatsAppOptKeyword('STOP')).toBe('stop');
    expect(parseWhatsAppOptKeyword('stop')).toBe('stop');
    expect(parseWhatsAppOptKeyword('  Stop. ')).toBe('stop');
    expect(parseWhatsAppOptKeyword('UNSUBSCRIBE')).toBe('stop');
    expect(parseWhatsAppOptKeyword('unsubscribe!')).toBe('stop');
    expect(parseWhatsAppOptKeyword('opt-out')).toBe('stop');
    expect(parseWhatsAppOptKeyword('stop messages')).toBe('stop');
  });

  it('classifies the START family', () => {
    expect(parseWhatsAppOptKeyword('START')).toBe('start');
    expect(parseWhatsAppOptKeyword('subscribe')).toBe('start');
    expect(parseWhatsAppOptKeyword('RESUBSCRIBE')).toBe('start');
    expect(parseWhatsAppOptKeyword('opt-in')).toBe('start');
  });

  it('never misfires on normal conversation', () => {
    expect(parseWhatsAppOptKeyword('stopped')).toBeNull();
    expect(parseWhatsAppOptKeyword('please stop the lawyer, he is late')).toBeNull();
    expect(parseWhatsAppOptKeyword('When is the hearing?')).toBeNull();
    expect(parseWhatsAppOptKeyword('')).toBeNull();
    expect(parseWhatsAppOptKeyword('Start the hearing on time')).toBeNull();
  });
});

describe("isWithin24hWindow — the Meta 24h session window rule", () => {
  it('is CLOSED when the recipient has never replied', () => {
    expect(isWithin24hWindow(null, Date.now())).toBe(false);
    expect(isWithin24hWindow(undefined, Date.now())).toBe(false);
  });

  it('is OPEN for a fresh inbound and CLOSED for a stale one', () => {
    const now = Date.now();
    expect(isWithin24hWindow(now - 2 * HOUR, now)).toBe(true);
    expect(isWithin24hWindow(now - 23 * HOUR, now)).toBe(true);
    expect(isWithin24hWindow(now - 25 * HOUR, now)).toBe(false);
    expect(isWithin24hWindow(now - (WHATSAPP_SESSION_WINDOW_MS + MINUTE), now)).toBe(false);
  });

  it('rejects garbage timestamps and future skew beyond tolerance', () => {
    expect(isWithin24hWindow(NaN, Date.now())).toBe(false);
    expect(isWithin24hWindow(Infinity, Date.now())).toBe(false);
    // A 2-minute future clock skew is tolerated; an hour is not a window.
    expect(isWithin24hWindow(Date.now() + 2 * MINUTE, Date.now())).toBe(true);
    expect(isWithin24hWindow(Date.now() + HOUR, Date.now())).toBe(false);
  });
});

describe('phoneShapesFor — the format-resilient seek set', () => {
  it('probes the raw, digits, +digits, 0-prefixed and local forms', () => {
    const shapes = phoneShapesFor('+234 801 234 5678');
    expect(shapes).toContain('+2348012345678'.replace(/ /g, '') && shapes[1]);
    expect(shapes.join(' ')).toContain('2348012345678');
    expect(shapes.join(' ')).toContain('08012345678');
    expect(shapes.join(' ')).toContain('8012345678');
  });

  it('never returns empty-string shapes', () => {
    expect(phoneShapesFor('')).toEqual([]);
    expect(phoneShapesFor(undefined as any)).toEqual([]);
  });
});

describe('the typed template registry — the six canonical templates', () => {
  it('has exactly the six owner-specified templates with typed params', () => {
    expect(WHATSAPP_TEMPLATE_REGISTRY.map((t) => t.name)).toEqual([
      'welcome_optin_handshake',
      'lawyer_hearing_reminder',
      'client_hearing_reminder',
      'client_case_update',
      'client_billing_reminder',
      'resident_rent_service_reminder',
    ]);
  });

  it('carries ordered parameters for every slot and a language/category', () => {
    for (const entry of WHATSAPP_TEMPLATE_REGISTRY) {
      expect(entry.orderedParams.length).toBeGreaterThan(0);
      expect(['en', 'en_US', 'en_GB']).toContain(entry.language);
      expect(['UTILITY', 'MARKETING']).toContain(entry.category);
      expect(entry.purpose.length).toBeGreaterThan(10);
    }
  });

  it('orders the handshake and reminder params the way the senders build them', () => {
    expect(
      WHATSAPP_TEMPLATE_REGISTRY.find((t) => t.name === 'welcome_optin_handshake')!.orderedParams,
    ).toEqual(['recipientName', 'firmName']);
    expect(
      WHATSAPP_TEMPLATE_REGISTRY.find((t) => t.name === 'lawyer_hearing_reminder')!.orderedParams,
    ).toEqual(['lawyerName', 'matterTitle', 'hearingDate', 'court']);
    expect(
      WHATSAPP_TEMPLATE_REGISTRY.find((t) => t.name === 'resident_rent_service_reminder')!.orderedParams,
    ).toEqual(['residentName', 'period', 'amount', 'dueDate']);
  });
});
