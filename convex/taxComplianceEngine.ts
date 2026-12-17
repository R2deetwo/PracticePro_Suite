export type TaxProduct = 'legal' | 'property';
export type TaxEntityType = 'incorporated_company' | 'partnership' | 'sole_practitioner' | 'individual_landlord';
export type TaxAuthority = 'NRS' | 'STATE_IRS' | 'BOTH' | 'UNSPECIFIED';
export type PropertyTaxRole = 'manager' | 'owner' | 'hybrid' | 'not_applicable' | 'unknown';
export type TaxTreatment = 'taxable' | 'exempt' | 'zero_rated' | 'pass_through' | 'mixed' | 'unknown';
export type TaxEntryKind =
  | 'gross_inflow'
  | 'pass_through'
  | 'taxable_fee'
  | 'output_vat'
  | 'input_vat_credit'
  | 'wht_credit'
  | 'wht_payable'
  | 'deductible_expense'
  | 'property_disposal'
  | 'tax_payment';
export type TaxSourceType =
  | 'invoice'
  | 'receipt'
  | 'payment'
  | 'ledger_entry'
  | 'service_charge'
  | 'trust_transaction'
  | 'expense'
  | 'credit_note'
  | 'property'
  | 'manual';

export interface TaxProfile {
  tin?: string;
  entityType?: TaxEntityType;
  annualTurnoverKobo?: number;
  fixedAssetsIndicator?: 'yes' | 'no' | 'unknown';
  vatRegistrationStatus?: 'registered' | 'not_registered' | 'unknown';
  taxAuthority?: TaxAuthority;
  stateOfTaxRegistration?: string;
  propertyRole?: PropertyTaxRole;
}

export interface TaxRule {
  id: string;
  key: string;
  rateBasisPoints?: number;
  thresholdKobo?: number;
  sourceName: string;
  sourceReference: string;
  effectiveFrom: string;
  effectiveTo?: string;
  verificationStatus: 'needs_verification' | 'verified';
  verifiedBy?: string;
  verifiedAt?: number;
}

export interface TaxEvidenceReference {
  sourceType: TaxSourceType;
  sourceRecordId?: string;
  reference?: string;
  description?: string;
}

export interface TaxEntryInput {
  id: string;
  product: TaxProduct;
  kind: TaxEntryKind;
  amountKobo: number;
  taxBaseKobo?: number;
  treatment: TaxTreatment;
  propertyRole?: PropertyTaxRole;
  sourceType?: TaxSourceType;
  sourceRecordId?: string;
  externalReference?: string;
  evidenceReferences?: TaxEvidenceReference[];
  tinPresent?: boolean;
  creditDocumentationPresent?: boolean;
  mixedLinesSeparated?: boolean;
  trustNature?: 'client_funds' | 'earned_firm_revenue' | 'not_applicable' | 'unknown';
  boundaryOrClassificationNeedsReview?: boolean;
  ruleId?: string;
  createdAt: number;
  transactionDate?: string;
}

export interface TaxReviewFlag {
  code: string;
  message: string;
}

export interface TaxEntryAssessment {
  entryId: string;
  amountKobo: number;
  taxAmountKobo: number | null;
  reviewFlags: TaxReviewFlag[];
  status: 'ready' | 'needs_verification';
}

const moneyIsKobo = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Exact half-up calculation; basis points are configured, never defaulted to a statutory rate. */
export function calculateTaxKobo(baseKobo: number, rateBasisPoints: number): number {
  if (!moneyIsKobo(baseKobo)) throw new Error('Tax base must be a non-negative safe integer number of kobo.');
  if (!Number.isSafeInteger(rateBasisPoints) || rateBasisPoints < 0) {
    throw new Error('Tax rate must be configured as non-negative integer basis points.');
  }
  const roundedKobo = (BigInt(baseKobo) * BigInt(rateBasisPoints) + 5_000n) / 10_000n;
  if (roundedKobo > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Calculated tax exceeds the safe integer range.');
  }
  return Number(roundedKobo);
}

export function assessTaxEntry(
  entry: TaxEntryInput,
  profile: TaxProfile | null | undefined,
  rule: TaxRule | null | undefined,
): TaxEntryAssessment {
  if (!moneyIsKobo(entry.amountKobo)) {
    throw new Error('Tax entry amount must be a non-negative safe integer number of kobo.');
  }
  const flags: TaxReviewFlag[] = [];
  const addFlag = (code: string, message: string) => {
    if (!flags.some((flag) => flag.code === code)) flags.push({ code, message });
  };

  if (!profile?.tin?.trim() || entry.tinPresent === false) addFlag('missing_tin', 'Tax identification number is missing or not confirmed.');
  if (!profile?.entityType) addFlag('missing_entity_type', 'Entity type needs verification.');
  if (!moneyIsKobo(profile?.annualTurnoverKobo)) addFlag('turnover_unknown', 'Annual turnover is not recorded as integer kobo.');
  if (!profile?.fixedAssetsIndicator || profile.fixedAssetsIndicator === 'unknown') addFlag('fixed_assets_unknown', 'Fixed-asset indicator needs verification.');
  if (!profile?.vatRegistrationStatus || profile.vatRegistrationStatus === 'unknown') addFlag('vat_registration_unknown', 'VAT registration status needs verification.');
  if (!profile?.taxAuthority || profile.taxAuthority === 'UNSPECIFIED') {
    addFlag('tax_authority_unspecified', 'NRS versus State IRS responsibility needs verification.');
  }
  if (entry.treatment === 'unknown') addFlag('unknown_tax_treatment', 'Transaction tax treatment has not been classified.');
  if (entry.treatment === 'mixed') {
    addFlag('mixed_lines', entry.mixedLinesSeparated === true
      ? 'Mixed treatment is not calculated from an aggregate base; record each taxable, exempt or zero-rated line separately.'
      : 'Mixed taxable/exempt lines must be separated before calculating tax.');
  }
  if (entry.boundaryOrClassificationNeedsReview) {
    addFlag('rule_check', 'Statutory boundary, classification, relief or carve-out needs review.');
  }
  if (entry.kind === 'wht_credit' && entry.creditDocumentationPresent !== true) {
    addFlag('missing_wht_credit_document', 'WHT credit needs supporting credit documentation.');
  }
  if (entry.kind === 'input_vat_credit' && entry.creditDocumentationPresent !== true) {
    addFlag('missing_input_vat_document', 'Input VAT credit needs a supporting purchase invoice and tax evidence.');
  }
  if (!entry.sourceRecordId && !entry.externalReference && !entry.evidenceReferences?.length) {
    addFlag('missing_source_record', 'Link the originating invoice, receipt, payment or other source record.');
  }
  if (entry.product === 'property' && (!entry.propertyRole || entry.propertyRole === 'unknown')) {
    addFlag('property_role_unknown', 'Identify owner, managing-agent or hybrid role before classification.');
  }
  if (entry.product === 'legal' && entry.propertyRole && entry.propertyRole !== 'not_applicable') {
    addFlag('product_role_mismatch', 'Property role supplied for a legal-practice entry; verify product attribution.');
  }
  if (entry.kind === 'pass_through' && entry.treatment !== 'pass_through') {
    addFlag('pass_through_classification_mismatch', 'Pass-through entry must be explicitly classified as pass-through.');
  }
  if (entry.kind === 'gross_inflow' && (!entry.trustNature || entry.trustNature === 'unknown')) {
    addFlag('revenue_recognition_unknown', 'Confirm whether the inflow is client money, earned revenue or not applicable.');
  }
  if (entry.kind === 'gross_inflow' && entry.trustNature === 'client_funds') {
    addFlag('client_funds_not_revenue', 'Client trust, escrow and pass-through funds are not calculated as firm or manager taxable revenue.');
  }

  let taxAmountKobo: number | null = null;
  if (entry.ruleId) {
    if (!rule || rule.id !== entry.ruleId) {
      addFlag('rule_missing', 'The selected tax rule is unavailable; no tax amount was calculated.');
    } else if (rule.verificationStatus !== 'verified' || rule.rateBasisPoints === undefined) {
      addFlag('rule_unverified', 'The selected rate is unverified or incomplete; no tax amount was calculated.');
    } else if (!['taxable_fee', 'output_vat', 'wht_payable', 'input_vat_credit'].includes(entry.kind)) {
      addFlag('rule_not_applicable', 'A rate cannot be applied to this evidence category; record the appropriate taxable fee or credit line.');
    } else if (entry.kind === 'pass_through' || entry.trustNature === 'client_funds' || entry.treatment === 'pass_through') {
      addFlag('pass_through_not_taxed', 'Pass-through client funds are excluded from tax calculations.');
    } else if (entry.treatment !== 'taxable' && entry.treatment !== 'zero_rated') {
      addFlag('tax_treatment_not_calculable', 'A reviewed taxable or zero-rated classification is required before applying a rule.');
    } else if (!entry.transactionDate) {
      addFlag('transaction_date_missing', 'Transaction date is required to select the effective version of the tax rule.');
    } else if (entry.transactionDate < rule.effectiveFrom || (rule.effectiveTo && entry.transactionDate > rule.effectiveTo)) {
      addFlag('rule_not_effective', 'The selected rule version is not effective on the transaction date; no tax amount was calculated.');
    } else if (!moneyIsKobo(entry.taxBaseKobo)) {
      addFlag('tax_base_missing', 'A valid tax base in integer kobo is required.');
    } else {
      taxAmountKobo = calculateTaxKobo(entry.taxBaseKobo, rule.rateBasisPoints);
      if (moneyIsKobo(rule.thresholdKobo) && entry.taxBaseKobo >= rule.thresholdKobo) {
        addFlag('threshold_boundary', 'Configured threshold reached or exceeded; statutory cliff, carve-out and classification need review.');
      }
    }
  } else if (entry.kind === 'taxable_fee' || entry.kind === 'output_vat' || entry.kind === 'wht_payable' || entry.kind === 'input_vat_credit') {
    addFlag('rule_not_selected', 'No reviewed, effective tax rule is selected; no tax amount was calculated.');
  }

  return {
    entryId: entry.id,
    amountKobo: entry.amountKobo,
    taxAmountKobo,
    reviewFlags: flags,
    status: flags.length === 0 ? 'ready' : 'needs_verification',
  };
}

export function calculatePropertyDisposalGainKobo(input: {
  proceedsKobo: number;
  acquisitionCostKobo: number;
  improvementCostsKobo: number;
  disposalCostsKobo: number;
}): { gainKobo: number; reviewRequired: true } {
  for (const [label, value] of Object.entries(input)) {
    if (!moneyIsKobo(value)) throw new Error(`${label} must be a non-negative safe integer number of kobo.`);
  }
  const gain = BigInt(input.proceedsKobo)
    - BigInt(input.acquisitionCostKobo)
    - BigInt(input.improvementCostsKobo)
    - BigInt(input.disposalCostsKobo);
  if (gain > BigInt(Number.MAX_SAFE_INTEGER) || gain < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Calculated disposal gain exceeds the safe integer range.');
  }
  return { gainKobo: Number(gain), reviewRequired: true };
}
