/**
 * planResolution.ts — PHASE 5 pure resolution brain (owner-approved design,
 * 2026-12-18). NO Convex imports, NO side effects: the reset cron (the sole
 * new demand writer) and the tests consult the SAME functions, so a tariff
 * or catalogue change can never mean one thing in the editor and another on
 * a resident's bill.
 *
 * Design contract (docs/audits/ATRIUM_KOMPLETE_… plan, Phase 5):
 *   - itemised components must reconcile to the plan total when every
 *     component carries an amount; descriptive components never fabricate;
 *   - add-ons bill ONLY while the add-on is available AND the unit's
 *     selection is active, honouring effective dating — a later opt-out
 *     (effectiveFrom <= now) suppresses the demand with no backdating;
 *   - the unit-walk rule matches the tenancy backfill and the capacity
 *     gate: a property row with no embedded units IS one unit;
 *   - agreedAmount is the unit-level override (0 is a real value).
 */

export interface PlanComponent {
  label: string;
  amount?: number;
}

export interface ServiceChargePlanLike {
  _id?: string;
  propertyId: string;
  name: string;
  components?: PlanComponent[];
  billingFrequency: 'Monthly' | 'Quarterly' | 'Bi-Annually' | 'Annually';
  amount?: number;
  allocationMethod: 'flat' | 'unit_override';
  effectiveFrom?: number;
  effectiveTo?: number;
  active: boolean;
  version: number;
}

export interface ServiceChargeAddonLike {
  _id?: string;
  propertyId: string;
  name: string;
  amount: number;
  frequency: 'Monthly' | 'Quarterly' | 'Bi-Annually' | 'Annually';
  available: boolean;
  effectiveFrom?: number;
  effectiveTo?: number;
}

export type AddonSelectionStatus = 'pending' | 'active' | 'opted_out' | 'cancelled';

export interface UnitAddonSelectionLike {
  addonId: string;
  unitKey: string;
  unitLabel?: string;
  status: AddonSelectionStatus;
  effectiveFrom: number;
  agreedAmount?: number;
}

export interface AddonDemandSpec {
  unitId: string;
  unitLabel?: string;
  /** Per-unit tenant when the unit record carries one (property fallback). */
  tenantId?: string;
  addonId: string;
  addonName: string;
  amount: number;
  frequency: 'Monthly' | 'Quarterly' | 'Bi-Annually' | 'Annually';
  /** The selection's consent/effective moment — stamped on the demand row. */
  effectiveFrom: number;
}

// ─── Reconciliation ────────────────────────────────────────────────────────

export interface ReconciliationResult {
  ok: boolean;
  /** Sum of itemised components (null when none are itemised). */
  itemisedTotal: number | null;
  declaredTotal: number | null;
  error?: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Itemised components (every component carries an amount) must sum to the
 * declared plan total when one is set. Descriptive components (no amounts)
 * are never reconciled — we do not fabricate figures. A plan without any
 * amount at all is legal (the per-unit fields keep ruling).
 */
export function reconcileComponents(
  components: PlanComponent[] | undefined,
  declaredTotal: number | undefined | null
): ReconciliationResult {
  const comps = Array.isArray(components) ? components : [];
  const itemised = comps.filter((c) => typeof c?.amount === 'number' && Number.isFinite(c.amount as number));
  const declared = typeof declaredTotal === 'number' && Number.isFinite(declaredTotal) ? round2(declaredTotal) : null;

  if (itemised.length === 0) {
    return { ok: true, itemisedTotal: null, declaredTotal: declared };
  }
  const total = round2(itemised.reduce((s, c) => s + (c.amount as number), 0));
  if (declared !== null && Math.abs(total - declared) > 0.005) {
    return {
      ok: false,
      itemisedTotal: total,
      declaredTotal: declared,
      error:
        `Itemised components add up to ₦${total.toLocaleString('en-NG')} but the bundle total says ₦${declared.toLocaleString('en-NG')}. ` +
        `Fix the total or the components — bills must reconcile.`,
    };
  }
  return { ok: true, itemisedTotal: total, declaredTotal: declared };
}

// ─── The standard demand amount (flat vs unit_override) ───────────────────

/**
 * The standard demand amount under an active plan. 'flat' plans supply the
 * amount for every unit; 'unit_override' plans return null — the unit's own
 * resolved amount (the existing resolveServiceCharge semantics) keeps
 * ruling. A plan that is not active, or whose effective window does not
 * cover `nowMs`, returns null (today's behaviour).
 */
export function resolvePlanStandardAmount(
  plan: ServiceChargePlanLike | null | undefined,
  nowMs: number
): number | null {
  if (!plan || !plan.active) return null;
  if (plan.effectiveFrom !== undefined && plan.effectiveFrom > nowMs) return null;
  if (plan.effectiveTo !== undefined && plan.effectiveTo < nowMs) return null;
  if (plan.allocationMethod !== 'flat') return null;
  const amount = typeof plan.amount === 'number' && Number.isFinite(plan.amount) ? plan.amount : null;
  return amount !== null && amount >= 0 ? amount : null;
}

// ─── Add-on demands ───────────────────────────────────────────────────────

/**
 * The latest selection state for a (unitKey, addonId) pair as of `nowMs`:
 * the row with the greatest effectiveFrom that has already taken effect.
 * Effective dating is honoured — a future opt-out does not suppress today.
 */
export function selectionStateAsOf(
  selections: UnitAddonSelectionLike[],
  addonId: string,
  unitKey: string,
  nowMs: number
): UnitAddonSelectionLike | null {
  const effective = selections
    .filter((s) => s.addonId === addonId && s.unitKey === unitKey && s.effectiveFrom <= nowMs)
    .sort((a, b) => b.effectiveFrom - a.effectiveFrom);
  return effective[0] ?? null;
}

/**
 * The unit-walk rule — identical to backfillTenanciesFromUnits and the
 * capacity gate: a property row with no embedded units IS one unit.
 */
export function unitsOfProperty(property: any): Array<{ unitId: string; label?: string; tenantId?: string }> {
  const units: any[] = Array.isArray(property?.units) ? property.units : [];
  if (units.length === 0) {
    return [{
      unitId: String(property?.id ?? property?._id ?? ''),
      tenantId: property?.tenantId || property?.currentTenantId || undefined,
    }];
  }
  return units.map((u: any) => ({
    unitId: String(u?.id || u?._id || ''),
    label: u?.unitName || u?.name || undefined,
    tenantId: u?.tenantId || u?.currentTenantId || property?.tenantId || property?.currentTenantId || undefined,
  })).filter((u) => u.unitId && u.unitId !== 'undefined');
}

/**
 * Which add-on demands exist for a property RIGHT NOW (the reset cron's
 * question). Billed only when: the add-on is available and inside its
 * effective window, the selection's latest effective state is 'active',
 * and the unit exists. agreedAmount (including 0) overrides the catalogue
 * amount. No demand is ever created for a period before the selection's
 * effectiveFrom — no backdating without the audit trail.
 */
export function resolveAddonDemands(args: {
  property: any;
  addons: ServiceChargeAddonLike[];
  selections: UnitAddonSelectionLike[];
  nowMs: number;
}): AddonDemandSpec[] {
  const { property, addons, selections, nowMs } = args;
  const units = unitsOfProperty(property);
  const specs: AddonDemandSpec[] = [];

  for (const addon of addons || []) {
    if (!addon?.available) continue;
    if (addon.effectiveFrom !== undefined && addon.effectiveFrom > nowMs) continue;
    if (addon.effectiveTo !== undefined && addon.effectiveTo < nowMs) continue;

    for (const unit of units) {
      // Selections are keyed by the canonical unit identity — the composite
      // tenancy-ledger key when the property has a stable id, or the bare
      // unit id. Match either shape so the editor and the ledger agree.
      const propKey = String(property?.id || property?._id || '');
      const compositeKey = unit.unitId.startsWith(`${propKey}_`) ? unit.unitId : `${propKey}_${unit.unitId}`;
      const sel = selectionStateAsOf(selections, String(addon._id ?? ''), compositeKey, nowMs)
        ?? selectionStateAsOf(selections, String(addon._id ?? ''), unit.unitId, nowMs);
      if (!sel || sel.status !== 'active') continue;
      // The demand cannot predate the selection itself — no backdating.
      const effectiveFrom = Math.max(sel.effectiveFrom, addon.effectiveFrom ?? 0);
      const amount = typeof sel.agreedAmount === 'number' && Number.isFinite(sel.agreedAmount)
        ? sel.agreedAmount
        : addon.amount;
      specs.push({
        unitId: unit.unitId,
        unitLabel: unit.label ?? sel.unitLabel,
        tenantId: unit.tenantId,
        addonId: String(addon._id ?? ''),
        addonName: addon.name,
        amount,
        frequency: addon.frequency,
        effectiveFrom,
      });
    }
  }
  return specs;
}

/**
 * Idempotency for add-on demand rows (the cron's dedup question): the row
 * is created ONCE per unit+addon — thereafter the reset loop owns its cycle
 * (Monthly add-on rows reset like any Monthly charge; slower cycles ride
 * their own cadence). Existence-based, matching the minimum-vend precedent.
 */
export function addonDemandExists(
  existingCharges: Array<any>,
  unitId: string,
  addonId: string
): boolean {
  return (existingCharges || []).some(
    (c) => c?.addonId === addonId && c?.unitId === unitId
  );
}
