/**
 * src/legal/taxEngine.ts — PracticePro Vega legal-practice tax matrix
 * (Master Blueprint CHUNK 3, 2026-12-17).
 *
 * Deterministic, kobo-integer engine that classifies legal-fee invoice
 * lines and computes VAT + WHT for a fee note. This is the ENGINE layer:
 * rates are encoded constants carrying their statutory source references,
 * never silent magic numbers, and every computed figure is an exact
 * half-up BigInt result (house rule: money is kobo integers, floats never).
 *
 * Encoded framework (owner-grounded brief, FIRS/NBA tax pack 2026-12):
 *   - Professional fees (appearance fees, brief fees, retainers) attract
 *     7.5% VAT — Nigeria Tax Act 2025 (law firms are explicitly OUTSIDE
 *     the small-business VAT exemption).
 *   - Professional fees attract 5% WHT when the paying client presents a
 *     valid TIN, and 10% when it does not — WHT Regulations 2024
 *     (deduction-at-source on professional/service fees).
 *   - Reimbursable out-of-pocket disbursements (court filing fees,
 *     official stamp duties, sheriffs/bailiff fees) itemised WITH
 *     receipts are tax-exempt pass-throughs: VAT and WHT apply to
 *     PROFESSIONAL_FEE lines only.
 *
 * NOT in scope here (property/tenancy tax lives in propertyTax.ts):
 * corporate rent WHT, service-charge VAT splits, tenancy stamp duty.
 */

import { applyExactRateKobo } from './moneyMath';

export type LegalInvoiceLineKind = 'PROFESSIONAL_FEE' | 'REIMBURSABLE_DISBURSEMENT';

/** VAT on professional fees — 7.5% (750 basis points). */
export const LEGAL_VAT_RATE_BPS = 750;
/** WHT on professional fees with a valid client TIN — 5%. */
export const LEGAL_WHT_RATE_BPS = 500;
/** WHT on professional fees when the client has no valid TIN — 10%. */
export const LEGAL_WHT_NO_TIN_RATE_BPS = 1000;

export const LEGAL_TAX_SOURCES = {
  vat: {
    sourceName: 'Nigeria Tax Act 2025',
    sourceReference: 'VAT standard rate 7.5% on services (law firms excluded from small-business exemption)',
  },
  wht: {
    sourceName: 'Withholding Tax Regulations 2024',
    sourceReference: 'Professional/consultancy fees deducted at source: 5% with valid TIN; 10% without TIN',
  },
  disbursement: {
    sourceName: 'Nigeria Tax Act 2025',
    sourceReference: 'Reimbursable out-of-pocket disbursements itemised with receipts are not taxable supplies',
  },
} as const;

export interface LegalInvoiceLineInput {
  /** Stable id from the invoice line (or a caller-generated key). */
  id: string;
  description: string;
  amountKobo: number;
  /** Caller-known classification (e.g. persisted line type); optional. */
  kind?: LegalInvoiceLineKind;
  /** For disbursement-type lines: is a supporting receipt attached? */
  receiptAttached?: boolean;
}

export interface LegalInvoiceLineAssessment {
  id: string;
  description: string;
  amountKobo: number;
  kind: LegalInvoiceLineKind;
  /** True when the line looks like a disbursement but no receipt is attached. */
  needsReceipt: boolean;
  vatKobo: number;
  whtKobo: number;
}

export interface LegalInvoiceTaxResult {
  lines: LegalInvoiceLineAssessment[];
  professionalFeesKobo: number;
  reimbursableDisbursementsKobo: number;
  /** Disbursements missing receipts — excluded from tax, flagged for review. */
  unreceiptedDisbursementsKobo: number;
  vatKobo: number;
  whtRateBps: number;
  whtKobo: number;
  /** Invoice total as rendered to the client (fees + disbursements + VAT). */
  invoiceTotalKobo: number;
  /** What the client actually pays when WHT is deducted at source. */
  clientPayableKobo: number;
  /** What the firm expects to receive (client payment + WHT credit due). */
  firmExpectedKobo: number;
  reviewFlags: string[];
  sources: typeof LEGAL_TAX_SOURCES;
}

const moneyIsKobo = (value: number): value is number =>
  Number.isSafeInteger(value) && value >= 0;

/** Keywords that mark a line as a reimbursable out-of-pocket disbursement. */
const DISBURSEMENT_MARKERS = [
  'court filing fee', 'filing fee', 'filling fee', 'registry fee',
  'stamp duty', 'stamp duties', 'ad valorem',
  'sheriff', 'bailiff', 'process fee', 'service fee',
  'court fee', 'commissioner for oaths', 'oath fee',
  'certified true copy', 'certification fee', 'search fee',
  'courier', 'dispatch',
] as const;

/** Keywords that mark a line as a professional service fee. */
const PROFESSIONAL_MARKERS = [
  'professional fee', 'brief fee', 'appearance fee', 'retainer',
  'consultancy', 'consulting', 'legal fee', 'drafting', 'opinion',
  'solicitor', 'counsel fee', 'representation', 'preparation of',
  'perusal', 'settlement', 'negotiation', 'review of',
] as const;

const containsMarker = (text: string, markers: readonly string[]): boolean => {
  const t = text.toLowerCase();
  return markers.some((m) => t.includes(m));
};

/**
 * Classify one invoice line. Explicit `kind` wins; otherwise the
 * description is matched against the disbursement/professional marker
 * vocabularies; anything unresolved defaults to a professional fee
 * (never silently exempt revenue).
 */
export function classifyLegalInvoiceLine(line: LegalInvoiceLineInput): LegalInvoiceLineAssessment {
  if (!line.id || typeof line.id !== 'string') {
    throw new Error('Invoice line id is required.');
  }
  if (!moneyIsKobo(line.amountKobo)) {
    throw new Error(`Line "${line.description || line.id}" amount must be a non-negative safe integer number of kobo.`);
  }

  let kind: LegalInvoiceLineKind;
  let needsReceipt = false;
  if (line.kind) {
    kind = line.kind;
    if (kind === 'REIMBURSABLE_DISBURSEMENT' && line.receiptAttached !== true) {
      needsReceipt = true;
    }
  } else if (containsMarker(line.description, DISBURSEMENT_MARKERS)) {
    kind = 'REIMBURSABLE_DISBURSEMENT';
    if (line.receiptAttached !== true) needsReceipt = true;
  } else {
    kind = 'PROFESSIONAL_FEE';
  }

  const taxable = kind === 'PROFESSIONAL_FEE';
  const vatKobo = taxable ? applyExactRateKobo(line.amountKobo, LEGAL_VAT_RATE_BPS) : 0;
  const whtKobo = taxable ? applyExactRateKobo(line.amountKobo, LEGAL_WHT_RATE_BPS) : 0;

  return {
    id: line.id,
    description: line.description,
    amountKobo: line.amountKobo,
    kind,
    needsReceipt,
    vatKobo,
    whtKobo,
  };
}

export interface CalculateLegalInvoiceTaxInput {
  lines: LegalInvoiceLineInput[];
  /** Does the paying client hold a valid TIN (verified by the firm)? */
  clientHasValidTin: boolean;
}

/**
 * Compute the full legal-fee tax matrix for one fee note: classify every
 * line, apply 7.5% VAT and 5%/10% WHT to PROFESSIONAL_FEE lines only,
 * keep unreceipted disbursements out of the tax base but surface them for
 * review, and reconcile what the client pays vs what the firm expects.
 */
export function calculateLegalInvoiceTax(input: CalculateLegalInvoiceTaxInput): LegalInvoiceTaxResult {
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error('At least one invoice line is required.');
  }
  if (typeof input.clientHasValidTin !== 'boolean') {
    throw new Error('clientHasValidTin must be a boolean (verified against the client record).');
  }

  const lines = input.lines.map(classifyLegalInvoiceLine);

  let professionalFeesKobo = 0;
  let reimbursableDisbursementsKobo = 0;
  let unreceiptedDisbursementsKobo = 0;
  let vatKobo = 0;
  let whtKobo = 0;
  const reviewFlags: string[] = [];

  for (const line of lines) {
    if (line.kind === 'PROFESSIONAL_FEE') {
      professionalFeesKobo += line.amountKobo;
      vatKobo += line.vatKobo;
      whtKobo += line.whtKobo;
    } else if (line.needsReceipt) {
      unreceiptedDisbursementsKobo += line.amountKobo;
      reviewFlags.push(
        `Line "${line.description}" is a reimbursable disbursement without a receipt — it stays out of VAT/WHT but attach the receipt before relying on the exemption (${LEGAL_TAX_SOURCES.disbursement.sourceReference}).`,
      );
    } else {
      reimbursableDisbursementsKobo += line.amountKobo;
    }
  }

  const whtRateBps = input.clientHasValidTin ? LEGAL_WHT_RATE_BPS : LEGAL_WHT_NO_TIN_RATE_BPS;
  if (!input.clientHasValidTin) {
    // Re-rate WHT at the no-TIN rate on professional fees.
    whtKobo = applyExactRateKobo(professionalFeesKobo, LEGAL_WHT_NO_TIN_RATE_BPS);
    reviewFlags.push(
      'Client has no valid TIN — WHT applies at the higher 10% rate; collect/verify the TIN to reduce future deductions.',
    );
  }

  const invoiceTotalKobo = professionalFeesKobo + reimbursableDisbursementsKobo + unreceiptedDisbursementsKobo + vatKobo;
  const clientPayableKobo = invoiceTotalKobo - whtKobo;
  const firmExpectedKobo = invoiceTotalKobo;

  return {
    lines,
    professionalFeesKobo,
    reimbursableDisbursementsKobo,
    unreceiptedDisbursementsKobo,
    vatKobo,
    whtRateBps,
    whtKobo,
    invoiceTotalKobo,
    clientPayableKobo,
    firmExpectedKobo,
    reviewFlags,
    sources: LEGAL_TAX_SOURCES,
  };
}
