/**
 * ROUND 54 (owner spec 2026-12-07, unified dates) — pins for THE canonical
 * court-date writer (src/utils/courtDateSync.ts). Pure module with injected
 * write actions — no React, no Convex.
 *
 * Pins the owner's unification contract on every audited write surface
 * (Court Mode NEXT DATE, the Endorsement editor's date line, the matter form,
 * EventForm, the Vox triage card, the team tab's one-click event):
 *   • a court event already on the new date → the FIELD moves, no second row;
 *   • the field-pointed upcoming hearing → MOVED in place (time preserved);
 *   • nothing on that date → ONE canonical linked row is created
 *     (source: 'adjournment_sync'), visible to the calendar + diaries +
 *     reminders, suppressing the pseudo-hearing synthesis;
 *   • clearing the date cancels ONLY a sync-created future row — a real
 *     sitting is never touched;
 *   • the endorsement "Next Adjourned Date:" jacket line parses (DD/MM/YYYY
 *     and YYYY-MM-DD, calendar-validated).
 */

import { describe, expect, it, vi } from 'vitest';
import type { CalendarEvent, Matter } from '../../src/types';
import {
  ADJOURNMENT_SYNC_SOURCE,
  activeCourtEventsForMatter,
  findActiveCourtEventOnDay,
  isCourtTypeLike,
  parseNextAdjournedDayKey,
  syncMatterNextDate,
} from '../../src/utils/courtDateSync';

const NOW = '2026-12-07T10:00:00.000Z';

const matter = (overrides: Partial<Matter> = {}): Matter => ({
  id: 'm1',
  firmId: 'f1',
  title: 'Femi Owolabi & Rashid — Criminal Arraignment',
  type: 'Criminal Defense' as any,
  status: 'Active' as any,
  court: 'Lagos High Court',
  judicialDivision: 'Criminal Division',
  assignedUsers: ['u1'],
  nextAdjournedDate: '2026-12-20',
  ...overrides,
} as Matter);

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

const mkActions = () => {
  const calls: { table: string; item: any }[] = [];
  const updateItem = vi.fn(async (table: string, item: any) => {
    calls.push({ table, item });
  });
  const addItem = vi.fn(async (table: string, data: any) => {
    calls.push({ table, item: data });
    return { id: 'new-row' };
  });
  return { updateItem, addItem, calls };
};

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

describe('courtDateSync — syncMatterNextDate', () => {
  it('a court event already on the new date → the FIELD moves only (never a second row)', async () => {
    const { updateItem, addItem, calls } = mkActions();
    const events = [courtEvent({ date: '2027-01-15' })];
    const outcome = await syncMatterNextDate({
      matter: matter(),
      events,
      newDayKey: '2027-01-15',
      updateItem,
      addItem,
      nowISO: NOW,
    });
    expect(outcome).toBe('field_set');
    expect(updateItem).toHaveBeenCalledTimes(1);
    expect(calls[0].table).toBe('matters');
    expect(calls[0].item.nextAdjournedDate).toBe('2027-01-15');
    expect(addItem).not.toHaveBeenCalled();
  });

  it('the field-pointed upcoming hearing → MOVED in place, time and duration preserved', async () => {
    const { updateItem, addItem, calls } = mkActions();
    // The hearing the field points at: 20 Dec, 09:00 Lagos, 1h duration.
    const events = [
      courtEvent({ date: '2026-12-20T08:00:00.000Z', endDate: '2026-12-20T09:00:00.000Z' }),
    ];
    const outcome = await syncMatterNextDate({
      matter: matter(),
      events,
      newDayKey: '2027-01-05',
      timeHHmm: '10:30',
      updateItem,
      addItem,
      nowISO: NOW,
    });
    expect(outcome).toBe('event_moved');
    // Event moved in place (same row id)…
    expect(calls[0].table).toBe('events');
    expect(calls[0].item.id).toBe('e1');
    // …to 10:30 Lagos on the new day (09:30 UTC), duration preserved.
    expect(calls[0].item.date).toBe('2027-01-05T09:30:00.000Z');
    expect(calls[0].item.endDate).toBe('2027-01-05T10:30:00.000Z');
    // …and the field follows.
    expect(calls[1]).toEqual({ table: 'matters', item: { id: 'm1', nextAdjournedDate: '2027-01-05' } });
    expect(addItem).not.toHaveBeenCalled();
  });

  it('nothing on the new date → ONE canonical linked row is created, then the field moves', async () => {
    const { updateItem, addItem, calls } = mkActions();
    const outcome = await syncMatterNextDate({
      matter: matter(),
      events: [],
      newDayKey: '2027-01-05',
      timeHHmm: '10:30',
      updateItem,
      addItem,
      nowISO: NOW,
    });
    expect(outcome).toBe('event_created');
    expect(addItem).toHaveBeenCalledTimes(1);
    const created = calls[0].item;
    expect(calls[0].table).toBe('events');
    expect(created.matterId).toBe('m1');
    expect(created.type).toBe('Court Hearing');
    expect(created.source).toBe(ADJOURNMENT_SYNC_SOURCE);
    expect(created.date).toBe('2027-01-05T09:30:00.000Z');
    expect(created.court).toBe('Lagos High Court');
    expect(created.status).toBe('Active');
    expect(updateItem).toHaveBeenCalledWith('matters', { id: 'm1', nextAdjournedDate: '2027-01-05' }, 'Matter next date');
  });

  it('clearing the date cancels ONLY a sync-created FUTURE row — a real sitting stays', async () => {
    const { updateItem, addItem, calls } = mkActions();
    const events = [
      // A sync-created row still pointing at the (future) field date.
      courtEvent({ id: 'sync-row', source: ADJOURNMENT_SYNC_SOURCE, date: '2026-12-20' }),
      // A REAL sitting the lawyer scheduled — must never be touched.
      courtEvent({ id: 'real-row', date: '2026-12-20' }),
    ];
    const outcome = await syncMatterNextDate({
      matter: matter(),
      events,
      newDayKey: '',
      updateItem,
      addItem,
      nowISO: NOW,
    });
    expect(outcome).toBe('field_cleared');
    expect(updateItem).toHaveBeenCalledWith('matters', { id: 'm1', nextAdjournedDate: '' }, 'Matter next date');
    const cancel = calls.find((c) => c.table === 'events');
    expect(cancel?.item.id).toBe('sync-row');
    expect(cancel?.item.status).toBe('Cancelled');
  });

  it('clearing with a PAST field date leaves history alone', async () => {
    const { updateItem, calls } = mkActions();
    const events = [courtEvent({ source: ADJOURNMENT_SYNC_SOURCE, date: '2026-11-01' })];
    const outcome = await syncMatterNextDate({
      matter: matter({ nextAdjournedDate: '2026-11-01' }),
      events,
      newDayKey: '',
      updateItem,
      nowISO: NOW,
    });
    expect(outcome).toBe('field_cleared');
    // Only the field write — the past sitting is history.
    expect(calls.filter((c) => c.table === 'events')).toHaveLength(0);
  });
});
