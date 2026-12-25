/**
 * residentAttention.test.ts — the Residents "who needs me next?" brain
 * (owner request 2026-12-18: "some visual cues that will let the user know
 * what action to take… intelligent enough for someone to easily breeze
 * through and address residents on the fly").
 *
 * Pinned semantics (pure module — no React, no Convex):
 *
 * RA(a) FLAGS: each attention flag names ONE action a manager takes —
 *   balance due → collect; defaulter charge → follow up; open ticket →
 *   dispatch/chase (with the AGE of the oldest); expired lease → renew or
 *   vacate; ending soon → start renewal; missing lease dates → review
 *   tenancy; no portal account → invite.
 *
 * RA(b) LEASE WINDOWS ARE ACTIVE-TENANCY FACTS: a past resident's stale
 *   end date is history, not an action — no lease flags fire.
 *
 * RA(c) SCORE IS DETERMINISTIC AND EXPLAINABLE: expired lease > defaulter
 *   > balance due > aged ticket > any open ticket > ending soon > missing
 *   dates > no portal. The roster's "Needs attention" sort is act-first.
 *
 * RA(d) CHIPS: display order and tone are pinned (danger = act now,
 *   warning = act soon, neutral = invite).
 */
import { describe, it, expect } from 'vitest';
import {
  attentionFlags,
  attentionScore,
  attentionChips,
  hasAttention,
  LEASE_ENDING_SOON_DAYS,
  AGED_TICKET_DAYS,
} from '../../src/utils/residentAttention';

const NOW = Date.parse('2026-12-18T00:00:00.000Z');
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString().slice(0, 10);

const clean = {
  active: true,
  outstanding: null,
  openMaintenance: { count: 0, oldestDays: null },
  currentTenancy: { startDate: day(-200), endDate: day(200), rentAmount: 500000 },
  hasPortalAccount: true,
};

describe('RA(a) — flags name one action each', () => {
  it('a clean active resident fires nothing', () => {
    const f = attentionFlags(clean as any, NOW);
    expect(hasAttention(f)).toBe(false);
    expect(attentionChips(clean as any, NOW)).toEqual([]);
  });

  it('balance due + defaulter charge → collect / follow up', () => {
    const r = { ...clean, outstanding: { amount: 45000, charges: 3, unpaid: 1, partial: 1, paid: 1, defaulters: 1 } };
    const f = attentionFlags(r as any, NOW);
    expect(f.balanceDue).toBe(true);
    expect(f.balanceAmount).toBe(45000);
    expect(f.defaulters).toBe(true);
    const chips = attentionChips(r as any, NOW);
    expect(chips.some((c) => c.key === 'balanceDue' && c.tone === 'danger' && c.label.includes('defaulter'))).toBe(true);
  });

  it('open tickets report the count and the AGE of the oldest; aged = danger', () => {
    const fresh = { ...clean, openMaintenance: { count: 2, oldestDays: 3 } };
    const aged = { ...clean, openMaintenance: { count: 2, oldestDays: AGED_TICKET_DAYS + 5 } };
    const freshChips = attentionChips(fresh as any, NOW);
    const agedChips = attentionChips(aged as any, NOW);
    expect(freshChips.find((c) => c.key === 'openTickets')?.tone).toBe('warning');
    expect(freshChips.find((c) => c.key === 'openTickets')?.label).toBe('2 open tickets');
    expect(agedChips.find((c) => c.key === 'openTickets')?.tone).toBe('danger');
    expect(agedChips.find((c) => c.key === 'openTickets')?.label).toContain(`oldest ${AGED_TICKET_DAYS + 5}d`);
  });

  it('expired lease → renew or vacate NOW', () => {
    const r = { ...clean, currentTenancy: { startDate: day(-400), endDate: day(-3) } };
    const f = attentionFlags(r as any, NOW);
    expect(f.leaseExpired).toBe(true);
    expect(f.leaseEndingSoon).toBe(false);
    const chip = attentionChips(r as any, NOW).find((c) => c.key === 'leaseExpired');
    expect(chip?.tone).toBe('danger');
  });

  it(`lease ending within ${LEASE_ENDING_SOON_DAYS}d → start renewal`, () => {
    const r = { ...clean, currentTenancy: { startDate: day(-340), endDate: day(30) } };
    const f = attentionFlags(r as any, NOW);
    expect(f.leaseEndingSoon).toBe(true);
    expect(f.leaseExpired).toBe(false);
    expect(attentionChips(r as any, NOW).find((c) => c.key === 'leaseEndingSoon')?.tone).toBe('warning');
  });

  it('active lease with NO dates → review tenancy (the backfilled-rows state)', () => {
    const r = { ...clean, currentTenancy: { startDate: null, endDate: null } };
    const f = attentionFlags(r as any, NOW);
    expect(f.leaseDatesMissing).toBe(true);
    expect(attentionChips(r as any, NOW).find((c) => c.key === 'leaseDatesMissing')?.label)
      .toBe('Lease dates missing — review tenancy');
  });

  it('no portal account on an active tenancy → invite', () => {
    const r = { ...clean, hasPortalAccount: false };
    const chip = attentionChips(r as any, NOW).find((c) => c.key === 'noPortalAccount');
    expect(chip?.tone).toBe('neutral');
  });
});

describe('RA(b) — lease windows are active-tenancy facts', () => {
  it("a past resident's stale end date is history, not an action", () => {
    const r = {
      ...clean,
      active: false,
      currentTenancy: { startDate: day(-400), endDate: day(-30) },
      hasPortalAccount: false,
    };
    const f = attentionFlags(r as any, NOW);
    expect(f.leaseExpired).toBe(false);
    expect(f.leaseEndingSoon).toBe(false);
    expect(f.leaseDatesMissing).toBe(false);
    expect(f.noPortalAccount).toBe(false); // inviting a past resident is not an action
  });
});

describe('RA(c) — the score is act-first and deterministic', () => {
  it('expired lease outranks balance due; balance due outranks a fresh open ticket', () => {
    const expired = { ...clean, currentTenancy: { startDate: day(-400), endDate: day(-1) } };
    const balance = { ...clean, outstanding: { amount: 50000, charges: 1, unpaid: 1, partial: 0, paid: 0, defaulters: 0 } };
    const freshTicket = { ...clean, openMaintenance: { count: 1, oldestDays: 2 } };
    expect(attentionScore(expired as any, NOW)).toBeGreaterThan(attentionScore(balance as any, NOW));
    expect(attentionScore(balance as any, NOW)).toBeGreaterThan(attentionScore(freshTicket as any, NOW));
  });

  it('an aged ticket outranks a fresh one with the same shape', () => {
    const fresh = { ...clean, openMaintenance: { count: 1, oldestDays: 1 } };
    const aged = { ...clean, openMaintenance: { count: 1, oldestDays: AGED_TICKET_DAYS + 20 } };
    expect(attentionScore(aged as any, NOW)).toBeGreaterThan(attentionScore(fresh as any, NOW));
  });

  it('hasAttention mirrors the chip list (filter and chips can never disagree)', () => {
    const r = {
      ...clean,
      outstanding: { amount: 1000, charges: 1, unpaid: 1, partial: 0, paid: 0, defaulters: 0 },
      openMaintenance: { count: 1, oldestDays: 40 },
    };
    expect(hasAttention(attentionFlags(r as any, NOW))).toBe(true);
    expect(attentionChips(r as any, NOW).length).toBeGreaterThanOrEqual(2);
  });
});

describe('RA(d) — chip display order', () => {
  it('expired lease sorts before balance due, before tickets, before invites', () => {
    const r = {
      ...clean,
      outstanding: { amount: 1000, charges: 1, unpaid: 1, partial: 0, paid: 0, defaulters: 0 },
      openMaintenance: { count: 1, oldestDays: 40 },
      currentTenancy: { startDate: day(-400), endDate: day(-1) },
      hasPortalAccount: false,
    };
    const keys = attentionChips(r as any, NOW).map((c) => c.key);
    expect(keys).toEqual(['leaseExpired', 'balanceDue', 'openTickets', 'noPortalAccount']);
  });
});
