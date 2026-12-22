/**
 * capacityGate.test.ts — C-B: the SoftGate revival (owner go 2026-12-18).
 *
 * Doc 05 §4 binding rules, now enforced:
 *   - the gate is on CREATION ONLY (existing records are never touched),
 *   - the 80% soft prompt comes BEFORE the wall (client, once per session),
 *   - the ATRIUM unit ladder: included 20/60/250 → overage TRACKED, unbilled
 *     → hard block at forcedUpgradeCap 35/120/500 (commercial reset 2026-12-22),
 *   - VEGA seats 1/5/∞ and active matters 10-on-Core,
 *   - ATRIUM tenants 30/90/∞,
 *   - trial awareness via the effective plan; trial expiry starts a 7-day
 *     grace window that SPEAKS (banner + gate copy) instead of the old
 *     silent revert; `trialExpiredAt` is a real schema field.
 *
 * Server behaviour is exercised through convex/capacity.ts's exported
 * assertCreationAllowed with a fixture ctx (the roundBMoneyTruth pattern of
 * invoking handler bodies against a fake db); the client brain is tested
 * pure; source-contract pins lock the wiring into createItem,
 * addUnitToProperty, the four UI surfaces and the grace banner.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertCreationAllowed,
  countUnitsAcrossProperties,
  unitLadderFor,
  CAPACITY_LIMIT,
  TRIAL_GRACE_DAYS,
} from '../../convex/capacity';
import {
  seatCapacity,
  matterCapacity,
  unitCapacity,
  tenantCapacity,
  resolveCapacityLimits,
  upgradeTargetFor,
  parseCapacityCode,
  countFirmUnitsClient,
  trialGraceState,
  shouldShowSoftPrompt,
  resetSoftPromptsForTests,
  effectiveClientPlan,
  type FirmPlanShape,
} from '../../src/utils/capacityGate';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

// ─── Fixture ctx (the roundBMoneyTruth handler-invocation pattern) ──────
interface Row { [k: string]: any }

function makeCtx(tables: Record<string, Row[]>) {
  const patches: Array<{ id: string; patch: Row }> = [];
  const match = (row: Row, conditions: Array<[string, any]>) =>
    conditions.every(([field, val]) => String(row[field]) === String(val));
  const ctx = {
    patches,
    db: {
      get: async (id: string) =>
        Object.values(tables).flat().find((r) => r._id === id) ?? null,
      patch: async (id: string, patch: Row) => {
        const row = Object.values(tables).flat().find((r) => r._id === id);
        if (row) Object.assign(row, patch);
        patches.push({ id, patch });
      },
      query: (table: string) => ({
        withIndex: (_idx: string, fn: (q: any) => any) => {
          const conditions: Array<[string, any]> = [];
          const builder = {
            eq: (field: string, val: any) => {
              conditions.push([field, val]);
              return builder;
            },
          };
          fn(builder);
          return {
            take: async (n: number) =>
              (tables[table] || []).filter((r) => match(r, conditions)).slice(0, n),
          };
        },
      }),
    },
  };
  return ctx;
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

function coreFirm(extra: Row = {}): Row {
  return { _id: 'firm1', subscriptionPlan: 'Core', product: 'legal', ...extra };
}
function staffUser(i: number, firmId = 'firm1'): Row {
  return { _id: `u${i}`, firmId, role: 'Admin', name: `Staff ${i}` };
}
function activeMatter(i: number, firmId = 'firm1'): Row {
  return { _id: `m${i}`, firmId, status: 'Active', title: `M${i}` };
}
function tenantContact(i: number, firmId = 'firm1'): Row {
  return { _id: `c${i}`, firmId, category: 'Tenant', name: `T${i}` };
}
function standaloneUnitRow(i: number, firmId = 'firm1'): Row {
  return { _id: `p${i}`, firmId, address: `${i} Road` };
}
function embeddedUnitRow(i: number, unitCount: number, firmId = 'firm1'): Row {
  return {
    _id: `p${i}`,
    firmId,
    address: `${i} Road`,
    units: Array.from({ length: unitCount }, (_, k) => ({ id: `u${k}` })),
  };
}

const expectCapacity = (fn: () => Promise<unknown>, code: string) =>
  expect(fn()).rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[${code}\\]`));

beforeEach(() => resetSoftPromptsForTests());

// ═══ Server: the wall ═══════════════════════════════════════════════════

describe('C-B server gate — seats (1 / 5 / unlimited)', () => {
  it('blocks the 2nd staff seat on Core; portal roles never consume seats', async () => {
    const ctx = makeCtx({
      firms: [coreFirm()],
      users: [staffUser(1), { _id: 'portal1', firmId: 'firm1', role: 'Client' }],
      matters: [], contacts: [], properties: [],
    });
    await expectCapacity(
      () => assertCreationAllowed(ctx, 'firm1', 'users', {}),
      'SEATS'
    );
  });

  it('a firm trialing Growth gets 5 seats (trial-aware); the 6th is the wall', async () => {
    const ctx = makeCtx({
      firms: [coreFirm({ trialPlan: 'Growth', trialEndsAt: NOW + 10 * DAY })],
      users: Array.from({ length: 5 }, (_, i) => staffUser(i)),
      matters: [], contacts: [], properties: [],
    });
    // 5 staff on a Growth trial → creating a 6th throws
    await expectCapacity(
      () => assertCreationAllowed(ctx, 'firm1', 'users', {}),
      'SEATS'
    );
    // but the 5th creation (count 4) passes
    const ctx2 = makeCtx({
      firms: [coreFirm({ trialPlan: 'Growth', trialEndsAt: NOW + 10 * DAY })],
      users: Array.from({ length: 4 }, (_, i) => staffUser(i)),
      matters: [], contacts: [], properties: [],
    });
    await expect(assertCreationAllowed(ctx2, 'firm1', 'users', {})).resolves.toBeUndefined();
  });

  it('Pro (null cap) is never gated', async () => {
    const ctx = makeCtx({
      firms: [coreFirm({ subscriptionPlan: 'Pro' })],
      users: Array.from({ length: 9 }, (_, i) => staffUser(i)),
      matters: [], contacts: [], properties: [],
    });
    await expect(assertCreationAllowed(ctx, 'firm1', 'users', {})).resolves.toBeUndefined();
  });
});

describe('C-B server gate — active matters (10 on Core)', () => {
  it('blocks the 11th active matter on Core', async () => {
    const ctx = makeCtx({
      firms: [coreFirm()],
      users: [staffUser(1)],
      matters: Array.from({ length: 10 }, (_, i) => activeMatter(i)),
      contacts: [], properties: [],
    });
    await expectCapacity(
      () => assertCreationAllowed(ctx, 'firm1', 'matters', {}),
      'MATTERS'
    );
  });

  it('closed matters do not count; Growth is unlimited', async () => {
    const ctx = makeCtx({
      firms: [coreFirm()],
      users: [staffUser(1)],
      matters: [
        ...Array.from({ length: 10 }, (_, i) => activeMatter(i)),
        { _id: 'closed1', firmId: 'firm1', status: 'Closed' },
        { _id: 'arch1', firmId: 'firm1', status: 'Archived' },
      ],
      contacts: [], properties: [],
    });
    // 10 active → the wall
    await expectCapacity(() => assertCreationAllowed(ctx, 'firm1', 'matters', {}), 'MATTERS');
    const ctx2 = makeCtx({
      firms: [coreFirm({ subscriptionPlan: 'Growth' })],
      users: [staffUser(1)],
      matters: Array.from({ length: 30 }, (_, i) => activeMatter(i)),
      contacts: [], properties: [],
    });
    await expect(assertCreationAllowed(ctx2, 'firm1', 'matters', {})).resolves.toBeUndefined();
  });
});

describe('C-B server gate — the ATRIUM unit ladder (commercial reset 2026-12-22)', () => {
  it('blocks at the forcedUpgradeCap (35 on Core) — overage zone is allowed but tracked', async () => {
    const properties = Array.from({ length: 35 }, (_, i) => standaloneUnitRow(i));
    const ctx = makeCtx({ firms: [coreFirm({ product: 'property' })], users: [], matters: [], contacts: [], properties });
    await expectCapacity(
      () => assertCreationAllowed(ctx, 'firm1', 'properties', {}),
      'UNITS'
    );

    // 12 units → creation allowed; counter recomputed to projected overage (13 - 20 = 0 → no patch)
    const ctx2 = makeCtx({
      firms: [coreFirm({ product: 'property' })],
      users: [], matters: [], contacts: [],
      properties: Array.from({ length: 12 }, (_, i) => standaloneUnitRow(i)),
    });
    await expect(assertCreationAllowed(ctx2, 'firm1', 'properties', {})).resolves.toBeUndefined();
    // Within the 20-unit allowance: no overage counter churn at all.
    expect(ctx2.patches).toEqual([]);

    // 28 units → creation allowed; counter recomputed to projected overage (29 - 20 = 9)
    const ctx3 = makeCtx({
      firms: [coreFirm({ product: 'property' })],
      users: [], matters: [], contacts: [],
      properties: Array.from({ length: 28 }, (_, i) => standaloneUnitRow(i)),
    });
    await expect(assertCreationAllowed(ctx3, 'firm1', 'properties', {})).resolves.toBeUndefined();
    expect(ctx3.patches).toEqual([{ id: 'firm1', patch: { overageUnits: 9 } }]);
  });

  it('the unit-walk rule matches the tenancy backfill: standalone rows = 1, embedded = length', () => {
    expect(countUnitsAcrossProperties([
      standaloneUnitRow(1),
      embeddedUnitRow(2, 4),
      { _id: 'p3', firmId: 'firm1', units: [] },
    ])).toBe(6); // 1 + 4 + 1 (empty array row is still a unit)
    expect(unitLadderFor(coreFirm({ product: 'property' }))).toEqual({ included: 20, forcedCap: 35 });
    expect(unitLadderFor(coreFirm({ product: 'property', subscriptionPlan: 'Growth' })))
      .toEqual({ included: 60, forcedCap: 120 });
    expect(unitLadderFor(coreFirm({ product: 'property', subscriptionPlan: 'Pro' })))
      .toEqual({ included: 250, forcedCap: 500 });
    expect(unitLadderFor(coreFirm({ product: 'property', subscriptionPlan: 'Enterprise' })))
      .toEqual({ included: null, forcedCap: null });
  });

  it('an entitled unified firm (Komplete plan) is never gated', async () => {
    const ctx = makeCtx({
      firms: [coreFirm({ product: 'unified', subscriptionPlan: 'Komplete' })],
      users: [], matters: [], contacts: [],
      properties: Array.from({ length: 500 }, (_, i) => standaloneUnitRow(i)),
    });
    await expect(assertCreationAllowed(ctx, 'firm1', 'properties', {})).resolves.toBeUndefined();
  });
});

describe('C-B server gate — tenants (30 on Core) + isolation of the dimension', () => {
  it('blocks the 31st tenant contact on Core; non-tenant contacts are never gated', async () => {
    const tenants = Array.from({ length: 30 }, (_, i) => tenantContact(i));
    const ctx = makeCtx({
      firms: [coreFirm({ product: 'property' })],
      users: [], matters: [],
      contacts: [...tenants, { _id: 'v1', firmId: 'firm1', category: 'Vendor' }],
      properties: [],
    });
    await expectCapacity(
      () => assertCreationAllowed(ctx, 'firm1', 'contacts', { category: 'Tenant' }),
      'TENANTS'
    );
    // a Vendor creation passes the same firm
    await expect(assertCreationAllowed(ctx, 'firm1', 'contacts', { category: 'Vendor' }))
      .resolves.toBeUndefined();
  });
});

describe('C-B server gate — the trial grace window speaks', () => {
  it('within 7 days of trialExpiredAt the error names the grace + days left', async () => {
    const ctx = makeCtx({
      firms: [coreFirm({ trialExpiredAt: NOW - 2 * DAY })],
      users: [staffUser(1)],
      matters: [], contacts: [], properties: [],
    });
    await expect(assertCreationAllowed(ctx, 'firm1', 'users', {})).rejects.toThrow(
      /grace window to choose a plan/
    );
    await expect(assertCreationAllowed(ctx, 'firm1', 'users', {})).rejects.toThrow(/5 days left/);
  });

  it('after the grace window the suffix disappears (published caps still apply)', async () => {
    const ctx = makeCtx({
      firms: [coreFirm({ trialExpiredAt: NOW - (TRIAL_GRACE_DAYS + 1) * DAY })],
      users: [staffUser(1)],
      matters: [], contacts: [], properties: [],
    });
    await expect(assertCreationAllowed(ctx, 'firm1', 'users', {})).rejects.not.toThrow(/grace window/);
  });
});

// ═══ Client brain ═══════════════════════════════════════════════════════

describe('C-B client brain — statuses and the 80% rule', () => {
  const firm: FirmPlanShape = { subscriptionPlan: 'Core', product: 'legal' };

  it('seats: 1/1 on Core is blocked; nothing at 1/5 on Growth; 80% is soft', () => {
    expect(seatCapacity(firm, 1).status).toBe('blocked');
    expect(seatCapacity({ ...firm, subscriptionPlan: 'Growth' }, 2).status).toBe('ok');
    expect(seatCapacity({ ...firm, subscriptionPlan: 'Growth' }, 4).status).toBe('soft');
    expect(seatCapacity({ ...firm, subscriptionPlan: 'Growth' }, 5).status).toBe('blocked');
    expect(seatCapacity({ ...firm, subscriptionPlan: 'Pro' }, 50).status).toBe('ok');
  });

  it('matters: 8 of 10 on Core is the soft prompt; 10 is the wall', () => {
    expect(matterCapacity(firm, 8).status).toBe('soft');
    expect(matterCapacity(firm, 10).status).toBe('blocked');
    expect(matterCapacity(firm, 10).trigger).toContain('10-active-matter limit');
  });

  it('units: 80% of the included ladder is soft; beyond it is overage (allowed, tracked); the cap blocks', () => {
    const pf: FirmPlanShape = { subscriptionPlan: 'Core', product: 'property' };
    expect(unitCapacity(pf, 14).status).toBe('ok');     // 15 of 20 = 75%
    expect(unitCapacity(pf, 15).status).toBe('soft');   // 16 of 20 = 80% — the prompt before the wall
    expect(unitCapacity(pf, 20).status).toBe('overage'); // 21st = overage zone
    expect(unitCapacity(pf, 34).status).toBe('overage'); // 35th allowed (at cap boundary: 34 current)
    expect(unitCapacity(pf, 35).status).toBe('blocked'); // cap reached
    expect(unitCapacity(pf, 20).trigger).toContain('tracked');
  });

  it('tenants: 24 of 30 is soft; 30 blocks; Growth (cap 90) blocks at 91 but not at 60', () => {
    const pf: FirmPlanShape = { subscriptionPlan: 'Core', product: 'property' };
    expect(tenantCapacity(pf, 24).status).toBe('soft');
    expect(tenantCapacity(pf, 30).status).toBe('blocked');
    expect(tenantCapacity({ ...pf, subscriptionPlan: 'Growth' }, 60).status).toBe('ok');
    expect(tenantCapacity({ ...pf, subscriptionPlan: 'Growth' }, 90).status).toBe('blocked');
  });
});

describe('C-B client brain — plan resolution mirrors the server (K-3)', () => {
  it('trial awareness: a trialing Komplete firm is unlimited; an expired one is on Core', () => {
    const trialing: FirmPlanShape = { subscriptionPlan: 'Core', trialPlan: 'Komplete', trialEndsAt: NOW + DAY, product: 'unified' };
    expect(effectiveClientPlan(trialing)).toBe('Komplete');
    expect(resolveCapacityLimits(trialing).maxUnits).toBeNull();
    const expired: FirmPlanShape = { subscriptionPlan: 'Core', trialPlan: 'Komplete', trialEndsAt: NOW - DAY, product: 'unified' };
    expect(resolveCapacityLimits(expired).maxUnits).toBe(20);
  });

  it('unified WITHOUT a Komplete plan gets plan-depth on both dimension sets (K-3)', () => {
    const limits = resolveCapacityLimits({ subscriptionPlan: 'Core', product: 'unified' });
    expect(limits.maxUsers).toBe(1);        // VEGA Core seats
    expect(limits.maxUnits).toBe(20);       // ATRIUM Core units
    expect(limits.maxActiveMatters).toBe(10);
  });

  it('a property-only firm is never matter-gated', () => {
    expect(resolveCapacityLimits({ subscriptionPlan: 'Core', product: 'property' }).maxActiveMatters).toBeNull();
  });
});

describe('C-B client brain — upgrade targets use real tier prices', () => {
  it('legal Core → Growth with the published ₦45,000/₦432,000 pair and seat copy', () => {
    const t = upgradeTargetFor({ subscriptionPlan: 'Core', product: 'legal' }, 'SEATS');
    expect(t?.plan).toBe('Growth');
    expect(t?.monthlyPrice).toBe(45000);
    expect(t?.annualPrice).toBe(432000);
    expect(t?.featureUnlocked).toContain('5 seats');
  });

  it('property Core → Growth unlocks 60 included units with the overage note', () => {
    const t = upgradeTargetFor({ subscriptionPlan: 'Core', product: 'property' }, 'UNITS');
    expect(t?.plan).toBe('Growth');
    expect(t?.featureUnlocked).toContain('60 included units');
    expect(t?.annualPrice).toBe(780000); // commercial reset 2026-12-22
  });

  it('unified without Komplete targets the Komplete tier (annual-only, no fabricated monthly)', () => {
    const t = upgradeTargetFor({ subscriptionPlan: 'Core', product: 'unified' }, 'SEATS');
    expect(t?.plan).toBe('Komplete');
    expect(t?.annualOnly).toBe(true);
    expect(t?.monthlyPrice).toBe(t?.annualPrice);
  });

  it('an entitled unified firm has no higher target', () => {
    expect(upgradeTargetFor({ subscriptionPlan: 'Komplete', product: 'unified' }, 'SEATS')).toBeNull();
  });
});

describe('C-B client brain — grace, codes, counts, session-once prompts', () => {
  it('trialGraceState: active within 7 days with days left; inert before/after', () => {
    expect(trialGraceState({ trialExpiredAt: NOW - 2 * DAY })).toEqual({ active: true, daysLeft: 5 });
    expect(trialGraceState({ trialExpiredAt: NOW - (TRIAL_GRACE_DAYS + 1) * DAY }).active).toBe(false);
    expect(trialGraceState({}).active).toBe(false);
    expect(trialGraceState({ trialExpiredAt: NOW + DAY }).active).toBe(false);
  });

  it('parseCapacityCode reads the server marker; nothing else matches', () => {
    expect(parseCapacityCode('CAPACITY_LIMIT[SEATS] You\'ve reached…')).toBe('SEATS');
    expect(parseCapacityCode('CAPACITY_LIMIT[TENANTS] x')).toBe('TENANTS');
    expect(parseCapacityCode('Unauthorized')).toBeNull();
  });

  it('countFirmUnitsClient mirrors the server unit-walk', () => {
    expect(countFirmUnitsClient([standaloneUnitRow(1), embeddedUnitRow(2, 3)])).toBe(4);
    expect(countFirmUnitsClient(null)).toBe(0);
  });

  it('soft prompts fire ONCE per session per dimension', () => {
    expect(shouldShowSoftPrompt('UNITS')).toBe(true);
    expect(shouldShowSoftPrompt('UNITS')).toBe(false);
    expect(shouldShowSoftPrompt('SEATS')).toBe(true);
    expect(shouldShowSoftPrompt('SEATS')).toBe(false);
  });
});

// ═══ Source-contract wiring pins ════════════════════════════════════════

describe('C-B wiring — the server choke points', () => {
  const myFunctions = read('convex/myFunctions.ts');

  it('createItem runs the capacity gate AFTER idempotency (replays never re-enter)', () => {
    expect(myFunctions).toContain('await assertCreationAllowed(ctx, effectiveFirmId, table, sanitizedData);');
    expect(myFunctions.indexOf('C-B CAPACITY GATE')).toBeGreaterThan(myFunctions.indexOf('findDocByClientId'));
    expect(myFunctions.indexOf('C-B CAPACITY GATE')).toBeLessThan(myFunctions.indexOf('V2 INVOICE MONEY FENCE'));
  });

  it('addUnitToProperty gates embedded unit creation too', () => {
    expect(myFunctions).toContain('await assertCreationAllowed(ctx, firmId, "properties", {});');
  });

  it('trialExpiredAt is a real schema field; the cron writes it without `as any`', () => {
    const schema = read('convex/schema.ts');
    expect(schema).toContain('trialExpiredAt: nullableNumber');
    expect(schema).toContain('overageUnits: nullableNumber');
    expect(myFunctions).toContain('trialExpiredAt: now, // C-B: real schema field now');
  });

  it('a confirmed founder payment ends the grace window', () => {
    const founder = read('convex/founderMetrics.ts');
    expect(founder).toContain('trialExpiredAt: null,');
  });
});

describe('C-B wiring — the four UI surfaces + the grace banner', () => {
  it('FirmSettings: seats soft prompt + SoftGateModal at the wall', () => {
    const src = read('src/components/settings/FirmSettings.tsx');
    expect(src).toContain("seatCapacity(firmDetails as any, staffUsers.length)");
    expect(src).toContain("shouldShowSoftPrompt('SEATS')");
    expect(src).toContain('<SoftGateModal');
    // the old dead-end navigation is replaced by the upgrade moment
    expect(src).toContain('Limit Reached (Upgrade)');
  });

  it('MatterForm: 80% note + CAPACITY_LIMIT catch opens the gate modal', () => {
    const src = read('src/components/forms/MatterForm.tsx');
    expect(src).toContain("parseCapacityCode(err?.message) === 'MATTERS'");
    expect(src).toContain("matterCapacity(capacityAppState.firmDetails as any, activeMatterCount)");
    expect(src).toContain("approaching your plan's limit");
    expect(src).toContain('<SoftGateModal');
  });

  it('UnitsConsole: pre-checked ladder (blocked aborts, overage prompts once)', () => {
    const src = read('src/components/details/units/UnitsConsole.tsx');
    expect(src).toContain("unitCapacity(unitsAppState.firmDetails as any, countFirmUnitsClient(unitsAppState.properties))");
    expect(src).toContain("unitGate.status === 'blocked'");
    expect(src).toContain("shouldShowSoftPrompt('UNITS')");
    expect(src).toContain('<SoftGateModal');
  });

  it('PropertyForm: the mass-creation path is pre-checked before any row is written', () => {
    const src = read('src/components/forms/PropertyForm.tsx');
    expect(src).toContain('C-B CAPACITY PRE-CHECK');
    expect(src).toContain('countFirmUnitsClient(propertiesNow)');
    expect(src).toContain('projectedTotal > ladderView.cap');
    expect(src).toContain('<SoftGateModal');
  });

  it('TrialNudgeBanner: the expired trial is a grace conversation, not silence', () => {
    const src = read('src/components/TrialNudgeBanner.tsx');
    expect(src).toContain('Your trial ended — your data is safe');
    expect(src).toContain('trialGraceState');
    expect(src).toContain('Choose a Plan');
    // the old silent-null comment is gone
    expect(src).not.toContain('expired — handled by cron');
  });

  it('SoftGateModal keeps its accessibility + overlay-behavior pins', () => {
    const src = read('src/components/modals/SoftGateModal.tsx');
    expect(src).toContain('useOverlayBehavior');
    expect(src).toContain('aria-modal="true"');
  });
});
