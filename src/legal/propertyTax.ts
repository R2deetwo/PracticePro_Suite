/**
 * src/legal/propertyTax.ts — PracticePro Atrium property & tenancy tax OS
 * (Master Blueprint CHUNK 4, 2026-12-17).
 *
 * Deterministic, kobo-integer engines for the Atrium (property management)
 * surface. Courtroom/legal-practice logic NEVER leaks here and property
 * logic never leaks into Vega's taxEngine.ts — context isolation is the
 * point of the split (ALOA reads taxEngine.ts; ARIA reads this file).
 *
 * Encoded framework (owner-grounded brief, 2026-12):
 *   - Corporate tenants deduct 10% withholding tax (WHT) on rent at
 *     source — WHT Regulations 2024 (rent paid by companies). The landlord
 *     receives net rent (90%) and a WHT credit note (10%) they reclaim
 *     against PIT/CIT.
 *   - Service charge: 7.5% VAT applies ONLY to lines flagged isVATable
 *     (facility management, security, administration). Pure reimbursable
 *     utility pass-throughs itemised with receipts (DISCO/ESCO bills,
 *     water) are excluded from VAT — Nigeria Tax Act 2025.
 *   - Tenancy stamp duty tiers by lease duration (Stamp Duties Act,
 *     First Schedule — tenancy/lease agreements): <7 years, 7–21 years,
 *     >21 years. The tier STRUCTURE is statutory; the ad-valorem RATE is
 *     configured per the firm's tax_rules registry (never invented here —
 *     house rule: statutory figures only from encoded frameworks).
 *   - Land Use Charge schedules are LGA-specific: the engine builds the
 *     onboarding schedule from CONFIGURED charges, it does not guess them.
 */

import { applyExactRateKobo } from './moneyMath';

export type RentPayerType = 'corporate' | 'individual' | 'unknown';

/** WHT on corporate rent — 10% (1000 basis points). */
export const RENT_WHT_CORPORATE_BPS = 1000;
/** VAT on VATable service-charge lines — 7.5%. */
export const SERVICE_CHARGE_VAT_BPS = 750;

export const PROPERTY_TAX_SOURCES = {
  rentWht: {
    sourceName: 'Withholding Tax Regulations 2024',
    sourceReference: 'Rent paid by corporate tenants: 10% deducted at source (5% for non-corporate tenants per brief: individuals without TIN handled case-by-case)',
  },
  serviceChargeVat: {
    sourceName: 'Nigeria Tax Act 2025',
    sourceReference: '7.5% VAT on taxable service-charge lines; utility pass-throughs itemised with receipts excluded',
  },
  stampDuty: {
    sourceName: 'Stamp Duties Act (First Schedule)',
    sourceReference: 'Tenancy/lease agreement stamp duty tiers by term: <7 years, 7–21 years, >21 years (rate configured in tax_rules)',
  },
  landUseCharge: {
    sourceName: 'Land Use Charge Law (state-specific)',
    sourceReference: 'Annual LUC assessment per property — configured per LGA schedule, never estimated',
  },
} as const;

export interface RentTaxSplitResult {
  rentKobo: number;
  payerType: RentPayerType;
  whtApplies: boolean;
  whtRateBps: number;
  netRentToLandlordKobo: number;
  whtDeductedKobo: number;
  /** Remittance schedule entries the manager/tenant must file. */
  remittanceSchedule: Array<{
    label: string;
    dueWithinDays: number;
    amountKobo: number;
    authority: 'FIRS' | 'State IRS';
  }>;
  reviewFlags: string[];
  sources: typeof PROPERTY_TAX_SOURCES;
}

/**
 * Split a rent demand into Net Rent to the landlord and the WHT the
 * corporate tenant must deduct at source (90/10). Individuals do not
 * deduct WHT on rent unless the firm has configured a rule for it —
 * `unknown` payer types never default to a deduction.
 */
export function calculateRentTaxSplit(input: {
  rentKobo: number;
  payerType: RentPayerType;
  /** Optional landlord-side note for the schedule (e.g. tenancy ref). */
  tenancyReference?: string;
}): RentTaxSplitResult {
  if (!Number.isSafeInteger(input.rentKobo) || input.rentKobo < 0) {
    throw new Error('Rent must be a non-negative safe integer number of kobo.');
  }
  if (input.payerType === 'corporate') {
    const whtDeductedKobo = applyExactRateKobo(input.rentKobo, RENT_WHT_CORPORATE_BPS);
    const netRentToLandlordKobo = input.rentKobo - whtDeductedKobo;
    return {
      rentKobo: input.rentKobo,
      payerType: input.payerType,
      whtApplies: true,
      whtRateBps: RENT_WHT_CORPORATE_BPS,
      netRentToLandlordKobo,
      whtDeductedKobo,
      remittanceSchedule: [
        {
          label: `Deduct WHT at source${input.tenancyReference ? ` — ${input.tenancyReference}` : ''}`,
          dueWithinDays: 0,
          amountKobo: whtDeductedKobo,
          authority: 'FIRS',
        },
        {
          label: 'Remit deducted rent WHT and issue WHT credit note to landlord',
          dueWithinDays: 21,
          amountKobo: whtDeductedKobo,
          authority: 'FIRS',
        },
      ],
      reviewFlags: [],
      sources: PROPERTY_TAX_SOURCES,
    };
  }
  return {
    rentKobo: input.rentKobo,
    payerType: input.payerType,
    whtApplies: false,
    whtRateBps: 0,
    netRentToLandlordKobo: input.rentKobo,
    whtDeductedKobo: 0,
    remittanceSchedule: [],
    reviewFlags: input.payerType === 'unknown'
      ? ['Tenant type unknown — confirm corporate vs individual before computing any WHT deduction.']
      : ['Individual tenants do not deduct rent WHT by default; no split applied.'],
    sources: PROPERTY_TAX_SOURCES,
  };
}

export interface ServiceChargeLineInput {
  id: string;
  description: string;
  amountKobo: number;
  /** Only lines explicitly flagged VATable attract 7.5% VAT. */
  isVATable: boolean;
  /** Pure utility pass-throughs need the underlying receipt on file. */
  receiptAttached?: boolean;
}

export interface ServiceChargeVatResult {
  lines: Array<ServiceChargeLineInput & { vatKobo: number; excludedReason?: string }>;
  vatableBaseKobo: number;
  vatKobo: number;
  passThroughKobo: number;
  totalPayableKobo: number;
  reviewFlags: string[];
  sources: typeof PROPERTY_TAX_SOURCES;
}

/**
 * Service-charge VAT splitter: VAT applies exclusively to lines marked
 * isVATable === true (facility management, security, admin). A line
 * marked NOT VATable without an attached receipt is flagged — the
 * pass-through exemption requires itemisation with receipts.
 */
export function calculateServiceChargeVat(lines: ServiceChargeLineInput[]): ServiceChargeVatResult {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('At least one service-charge line is required.');
  }
  const reviewFlags: string[] = [];
  let vatableBaseKobo = 0;
  let vatKobo = 0;
  let passThroughKobo = 0;

  const out = lines.map((line) => {
    if (!Number.isSafeInteger(line.amountKobo) || line.amountKobo < 0) {
      throw new Error(`Service-charge line "${line.description || line.id}" must be a non-negative safe integer number of kobo.`);
    }
    if (line.isVATable) {
      const lineVat = applyExactRateKobo(line.amountKobo, SERVICE_CHARGE_VAT_BPS);
      vatableBaseKobo += line.amountKobo;
      vatKobo += lineVat;
      return { ...line, vatKobo: lineVat };
    }
    if (line.receiptAttached !== true) {
      reviewFlags.push(
        `Line "${line.description}" is excluded from VAT as a pass-through but no receipt is attached — attach the utility receipt or mark the line VATable.`,
      );
    }
    passThroughKobo += line.amountKobo;
    return {
      ...line,
      vatKobo: 0,
      excludedReason: line.receiptAttached === true
        ? 'Utility pass-through itemised with receipt — outside VAT'
        : 'Pass-through pending receipt',
    };
  });

  return {
    lines: out,
    vatableBaseKobo,
    vatKobo,
    passThroughKobo,
    totalPayableKobo: vatableBaseKobo + vatKobo + passThroughKobo,
    reviewFlags,
    sources: PROPERTY_TAX_SOURCES,
  };
}

export type LeaseTermTier = 'under_7_years' | '7_to_21_years' | 'over_21_years';

export interface StampDutyTier {
  tier: LeaseTermTier;
  label: string;
}

/**
 * Statutory tier STRUCTURE for tenancy/lease stamp duty (tier boundaries
 * are from the encoded framework; the RATE is configured, never guessed).
 */
export function stampDutyTierForLease(termYears: number): StampDutyTier {
  if (!Number.isFinite(termYears) || termYears <= 0) {
    throw new Error('Lease term must be a positive number of years.');
  }
  if (termYears < 7) return { tier: 'under_7_years', label: 'Term under 7 years' };
  if (termYears <= 21) return { tier: '7_to_21_years', label: 'Term of 7 to 21 years' };
  return { tier: 'over_21_years', label: 'Term over 21 years' };
}

export interface StampDutyComputation {
  tier: LeaseTermTier;
  label: string;
  termYears: number;
  dutyBaseKobo: number;
  rateBps: number | null;
  dutyKobo: number | null;
  needsVerification: boolean;
  note: string;
  source: typeof PROPERTY_TAX_SOURCES.stampDuty;
}

/**
 * Compute tenancy stamp duty for a lease. The rate comes from the
 * caller's configured tax_rules (rateBps per tier). When no verified rate
 * is configured the tier is still produced, the duty is null and the
 * result is flagged needsVerification — the UI then asks the founder to
 * confirm the schedule instead of printing an invented figure.
 */
export function computeTenancyStampDuty(input: {
  termYears: number;
  totalRentKobo: number;
  /** Configured rate for the resolved tier (basis points), if any. */
  configuredRateBps?: { under_7_years?: number; '7_to_21_years'?: number; over_21_years?: number };
  verified?: boolean;
}): StampDutyComputation {
  const tier = stampDutyTierForLease(input.termYears);
  if (!Number.isSafeInteger(input.totalRentKobo) || input.totalRentKobo < 0) {
    throw new Error('Total rent must be a non-negative safe integer number of kobo.');
  }
  const rateBps = input.configuredRateBps?.[tier.tier];
  const verified = input.verified === true && typeof rateBps === 'number';
  return {
    tier: tier.tier,
    label: tier.label,
    termYears: input.termYears,
    dutyBaseKobo: input.totalRentKobo,
    rateBps: verified ? (rateBps as number) : null,
    dutyKobo: verified ? applyExactRateKobo(input.totalRentKobo, rateBps as number) : null,
    needsVerification: !verified,
    note: verified
      ? 'Rate applied from the firm-verified tax rule.'
      : 'Tier resolved; configure a verified rate for this tier in Tax rules before issuing the demand notice.',
    source: PROPERTY_TAX_SOURCES.stampDuty,
  };
}

export interface LandUseChargeScheduleItem {
  propertyId: string;
  propertyName: string;
  /** Configured annual LUC for this property (kobo), from the LGA schedule. */
  annualChargeKobo: number | null;
  billingPeriod: string;
  needsVerification: boolean;
}

/**
 * Land Use Charge onboarding schedule: built strictly from configured
 * per-property assessments. A property without a configured LUC entry is
 * listed as needsVerification — Atrium never estimates statutory levies.
 */
export function buildLandUseChargeSchedule(input: Array<{
  propertyId: string;
  propertyName: string;
  annualChargeKobo?: number;
  billingPeriod?: string;
}>): { items: LandUseChargeScheduleItem[]; source: typeof PROPERTY_TAX_SOURCES.landUseCharge } {
  const items = input.map((p) => {
    const has = typeof p.annualChargeKobo === 'number'
      && Number.isSafeInteger(p.annualChargeKobo)
      && p.annualChargeKobo >= 0;
    return {
      propertyId: p.propertyId,
      propertyName: p.propertyName,
      annualChargeKobo: has ? (p.annualChargeKobo as number) : null,
      billingPeriod: p.billingPeriod || 'Annual',
      needsVerification: !has,
    };
  });
  return { items, source: PROPERTY_TAX_SOURCES.landUseCharge };
}
