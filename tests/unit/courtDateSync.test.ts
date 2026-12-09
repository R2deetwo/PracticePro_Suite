/**
 * ROUND 54 (owner spec 2026-12-07, unified dates) → ROUND 1 (Workstream B,
 * 2026-12-09): pins for the PURE read-side helpers of
 * src/utils/courtDateSync.ts. The WRITE half (syncMatterNextDate) is retired
 * — its full semantics (field moves / duplicate link / move-in-place with
 * time preserved / canonical row creation / ghost-cancel of sync-created
 * rows only) now live in the SERVER transaction, convex/proceedings.ts
 * recordProceeding, pinned by tests/unit/proceedings.test.ts ("the Round 54
 * semantics absorbed server-side"). Pure module — no React, no Convex.
 */

import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../../src/types';
import {
  activeCourtEventsForMatter,
  findActiveCourtEventOnDay,
  isCourtTypeLike,
  parseNextAdjournedDayKey,
} from '../../src/utils/courtDateSync';


const courtEvent = (overrides: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'e1',
  firmId: 'f1',
  title: 'Femi Owolabi & Rashid — Arraignment',
  type: 'Court Hearing',
  date: '2026-12-20',
  status: 'Active' as any,
  matterId: 'm1',
  ...overrides,
} as CalendarEvent);


describe('courtDateSync — guards and parsing', () => {
  it('classifies court-ish event types', () => {
    expect(isCourtTypeLike('Court Hearing')).toBe(true);
    expect(isCourtTypeLike('Mention')).toBe(true);
    expect(isCourtTypeLike('Trial')).toBe(true);
    expect(isCourtTypeLike('Adjourned Hearing')).toBe(true);
    expect(isCourtTypeLike('Consultation')).toBe(false);
    expect(isCourtTypeLike(null)).toBe(false);
  });

  it('activeCourtEventsForMatter excludes other matters and cancelled rows', () => {
    const events = [
      courtEvent(),
      courtEvent({ id: 'e2', status: 'Cancelled' as any }),
      courtEvent({ id: 'e3', matterId: 'm2' }),
      courtEvent({ id: 'e4', type: 'Deadline' }),
    ];
    expect(activeCourtEventsForMatter(events, 'm1').map((e) => e.id)).toEqual(['e1']);
  });

  it('findActiveCourtEventOnDay matches the LAGOS day of the stored instant', () => {
    // 2026-12-20T23:30Z is 21 Dec in Lagos — the guard must see 2026-12-21.
    const events = [courtEvent({ date: '2026-12-20T23:30:00.000Z', endDate: '2026-12-20T23:30:00.000Z' })];
    expect(findActiveCourtEventOnDay(events, 'm1', '2026-12-21')?.id).toBe('e1');
    expect(findActiveCourtEventOnDay(events, 'm1', '2026-12-20')).toBeUndefined();
  });

  it('parses the endorsement jacket Next Adjourned Date line (DD/MM/YYYY + ISO)', () => {
    const jacket = [
      'Date: 03/12/2026',
      '',
      'Endorsement:',
      'Bail granted in the sum of ₦500,000.',
      '',
      'Next Adjourned Date: 20/12/2026 — For Hearing',
    ].join('\n');
    expect(parseNextAdjournedDayKey(jacket)).toBe('2026-12-20');
    expect(parseNextAdjournedDayKey('Next Adjourned Date: 2026-12-20 — For Hearing')).toBe('2026-12-20');
  });

  it('rejects a rolled-over date and a missing line', () => {
    expect(parseNextAdjournedDayKey('Next Adjourned Date: 45/13/2026 — For Hearing')).toBeNull();
    expect(parseNextAdjournedDayKey('No date line here')).toBeNull();
    expect(parseNextAdjournedDayKey('')).toBeNull();
  });
});

