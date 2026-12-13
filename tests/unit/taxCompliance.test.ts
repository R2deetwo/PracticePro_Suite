import { describe, expect, it } from 'vitest';
import {
  assessTaxEntry,
  calculatePropertyDisposalGainKobo,
  calculateTaxKobo,
  type TaxEntryInput,
  type TaxProfile,
  type TaxRule,
} from '../../convex/taxComplianceEngine';

const profile: TaxProfile = {
  tin: 'TIN-1',
  entityType: 'incorporated_company',
  taxAuthority: 'NRS',
  vatRegistrationStatus: 'unknown',
  fixedAssetsIndicator: 'unknown',
};

const rule: TaxRule = {
  id: 'rule-1',
  key: 'example',
  rateBasisPoints: 750,
  sourceName: 'User-supplied source pending verification',
  sourceReference: 'https://example.test/rule',
  effectiveFrom: '2025-01-01',
  verificationStatus: 'verified',
  verifiedBy: 'Reviewer',
  verifiedAt: 1,
};

const entry: TaxEntryInput = {
  id: 'entry-1',
  product: 'legal',
  kind: 'taxable_fee',
  amountKobo: 10_000,
  taxBaseKobo: 10_000,
  treatment: 'taxable',
  sourceType: 'invoice',
  sourceRecordId: 'invoice-1',
  tinPresent: true,
  mixedLinesSeparated: true,
  ruleId: 'rule-1',
  createdAt: 1,
  transactionDate: '2026-01-01',
};

describe('tax compliance deterministic engine', () => {
  it('calculates only from an explicitly verified configured rule using integer kobo', () => {
    expect(calculateTaxKobo(10_000, 750)).toBe(750);
    expect(assessTaxEntry(entry, profile, rule)).toMatchObject({
      taxAmountKobo: 750,
      status: 'needs_verification',
    });
  });

  it('does not calculate from a missing or unverified rule', () => {
    const assessment = assessTaxEntry(entry, profile, { ...rule, verificationStatus: 'needs_verification' });
    expect(assessment.taxAmountKobo).toBeNull();
    expect(assessment.reviewFlags.map((flag) => flag.code)).toContain('rule_unverified');
  });

  it('surfaces incomplete tax evidence, mixed-line treatment and undocumented WHT credits', () => {
    const assessment = assessTaxEntry({
      ...entry,
      kind: 'wht_credit',
      treatment: 'mixed',
      mixedLinesSeparated: false,
      sourceRecordId: undefined,
      creditDocumentationPresent: false,
      ruleId: undefined,
    }, { ...profile, tin: '' }, undefined);
    const codes = assessment.reviewFlags.map((flag) => flag.code);
    expect(codes).toContain('missing_tin');
    expect(codes).toContain('mixed_lines');
    expect(codes).toContain('missing_wht_credit_document');
    expect(codes).toContain('missing_source_record');
    expect(assessment.taxAmountKobo).toBeNull();
  });

  it('requires an effective rule version and never calculates tax on mixed lines or client funds', () => {
    const beforeEffectiveDate = assessTaxEntry({ ...entry, transactionDate: '2024-12-31' }, profile, rule);
    expect(beforeEffectiveDate.taxAmountKobo).toBeNull();
    expect(beforeEffectiveDate.reviewFlags.map((flag) => flag.code)).toContain('rule_not_effective');

    const mixed = assessTaxEntry({ ...entry, treatment: 'mixed', mixedLinesSeparated: true }, profile, rule);
    expect(mixed.taxAmountKobo).toBeNull();
    expect(mixed.reviewFlags.map((flag) => flag.code)).toContain('mixed_lines');

    const clientFunds = assessTaxEntry({
      ...entry,
      kind: 'gross_inflow',
      trustNature: 'client_funds',
    }, profile, rule);
    expect(clientFunds.taxAmountKobo).toBeNull();
    expect(clientFunds.reviewFlags.map((flag) => flag.code)).toContain('client_funds_not_revenue');
  });

  it('requires explicit role for property entries and never assumes a disposal relief', () => {
    const assessment = assessTaxEntry({
      ...entry,
      product: 'property',
      kind: 'property_disposal',
      propertyRole: 'unknown',
      ruleId: undefined,
    }, profile, undefined);
    expect(assessment.reviewFlags.map((flag) => flag.code)).toContain('property_role_unknown');
    expect(calculatePropertyDisposalGainKobo({
      proceedsKobo: 1_000,
      acquisitionCostKobo: 500,
      improvementCostsKobo: 100,
      disposalCostsKobo: 50,
    })).toEqual({ gainKobo: 350, reviewRequired: true });
  });

  it('rejects fractional, negative and unsafe monetary/rate inputs', () => {
    expect(() => calculateTaxKobo(1.5, 100)).toThrow(/integer number of kobo/);
    expect(() => calculateTaxKobo(1_000, -1)).toThrow(/basis points/);
    expect(() => calculateTaxKobo(Number.MAX_SAFE_INTEGER, 10_001)).toThrow(/safe integer range/);
    expect(() => calculatePropertyDisposalGainKobo({
      proceedsKobo: Number.MAX_SAFE_INTEGER,
      acquisitionCostKobo: 0,
      improvementCostsKobo: 0,
      disposalCostsKobo: Number.MAX_SAFE_INTEGER,
    })).not.toThrow();
    expect(() => calculatePropertyDisposalGainKobo({
      proceedsKobo: Number.MAX_SAFE_INTEGER,
      acquisitionCostKobo: 1,
      improvementCostsKobo: Number.MAX_SAFE_INTEGER,
      disposalCostsKobo: Number.MAX_SAFE_INTEGER,
    })).toThrow(/safe integer range/);
  });
});
