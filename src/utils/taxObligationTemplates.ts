/**
 * taxObligationTemplates — starter compliance-workflow templates (owner
 * brief 2026-12-17 §6).
 * ─────────────────────────────────────────────────────────────────────────────
 * DESIGN SAFEGUARDS (§6.4 of the brief — read before editing):
 *   - Templates describe OBLIGATION AREAS and RECORD-GATHERING STEPS only.
 *   - They deliberately carry NO statutory rates, thresholds, exemption
 *     rules or statutory deadlines. Anything numeric lives in the firm's
 *     own reviewed Versioned Rule Parameters; anything date-bound is
 *     entered by the firm when activating the workflow.
 *   - Every activated obligation starts as `template_unverified` and says
 *     so in the UI until a firm Admin explicitly confirms applicability.
 *   - Categories mirror the areas the owner named: Legal (VAT on legal
 *     fees, WHT, PAYE, CIT / annual filing readiness) and Property (WHT on
 *     rent & management fees, VAT where applicable, Land Use Charge and
 *     statutory levies, remittance tracking, filing checklists).
 */

export type TaxObligationProduct = 'legal' | 'property';

export interface TaxObligationTemplate {
  key: string;
  product: TaxObligationProduct;
  category: string;
  title: string;
  description: string;
  checklist: string[];
}

export const TAX_TEMPLATE_DISCLAIMER =
  'PracticePro starter checklist — not legal or tax advice. Confirm the obligation, period and any rates with the firm\u2019s tax adviser; PracticePro never seeds statutory rates or deadlines.';

export const TAX_OBLIGATION_TEMPLATES: TaxObligationTemplate[] = [
  // ── Legal practice (Vega) ──────────────────────────────────────────────
  {
    key: 'legal_vat_fees',
    product: 'legal',
    category: 'vat',
    title: 'VAT on legal fees',
    description: 'Work through the VAT treatment of the firm\u2019s legal fees for a chosen period: which fees are taxable, what was already charged, and what evidence supports the position.',
    checklist: [
      'Confirm the firm\u2019s VAT registration status in the Tax Profile',
      'Identify every fee invoice for the period (Invoices & Demands)',
      'Separate taxable professional fees from pass-through disbursements and client funds',
      'Record output-VAT evidence entries for taxable fees (Record Tax Evidence)',
      'Check the configured VAT rule is reviewed and correctly sourced (Versioned Rule Parameters)',
      'Prepare the remittance figure for the period and attach supporting references',
    ],
  },
  {
    key: 'legal_wht_credits',
    product: 'legal',
    category: 'wht',
    title: 'Withholding Tax deductions & credit notes',
    description: 'Track amounts clients deducted at source from the firm\u2019s fees, gather the credit notes or deduction evidence, and record the WHT credit entries.',
    checklist: [
      'List invoices where the client deducted withholding tax',
      'Collect the client\u2019s credit notes / deduction evidence for each amount',
      'Record a WHT credit entry per source record (Record Tax Evidence)',
      'Reconcile recorded credits against the invoice outstanding balances',
      'Flag any deduction without documentation for follow-up with the client',
    ],
  },
  {
    key: 'legal_paye',
    product: 'legal',
    category: 'paye',
    title: 'PAYE obligations',
    description: 'A periodic walk-through of the firm\u2019s payroll obligations: staff records, the applicable configuration, remittance and evidence.',
    checklist: [
      'Confirm the staff payroll records for the period are complete',
      'Check the firm\u2019s PAYE configuration against its reviewed rules',
      'Compute or verify the PAYE amount for the period',
      'Record the remittance evidence (receipt / payment reference)',
      'Note any staff changes that affect the next period',
    ],
  },
  {
    key: 'legal_cit_filing',
    product: 'legal',
    category: 'cit',
    title: 'Company Income Tax / annual filing readiness',
    description: 'Assemble the annual pack: revenue records, deductible expenses, disposal worksheets and rule reviews — so filing season is a review, not a scramble.',
    checklist: [
      'Gather the year\u2019s revenue records (invoices, receipts, trust transfers earned)',
      'Gather deductible expenses with supporting references',
      'Complete the Property Disposal / CGT worksheets where assets were sold',
      'Review every configured rule\u2019s source and effective dates',
      'Assemble the filing pack (Export XLSX) and note open questions for the adviser',
    ],
  },
  // ── Property (Atrium) ──────────────────────────────────────────────────
  {
    key: 'property_wht_rent',
    product: 'property',
    category: 'wht',
    title: 'Withholding Tax on rent',
    description: 'Track withholding tax deducted from rent payments across the portfolio, gather the deduction evidence per payer, and record the credit entries.',
    checklist: [
      'List the rent payments for the period (Payments & Receipts)',
      'Identify payments where the payer withheld tax',
      'Collect the deduction evidence / credit notes per payer',
      'Record a WHT credit entry per source record (Record Tax Evidence)',
      'Flag undocumented deductions for follow-up',
    ],
  },
  {
    key: 'property_wht_management_fees',
    product: 'property',
    category: 'wht',
    title: 'Withholding Tax on management fees',
    description: 'The same discipline for management-fee income: identify the fee invoices, the withheld amounts and the supporting evidence.',
    checklist: [
      'List management-fee invoices for the period',
      'Identify amounts withheld at source by the landlord or payer',
      'Collect deduction evidence per payer',
      'Record the WHT credit entries with source links',
    ],
  },
  {
    key: 'property_vat',
    product: 'property',
    category: 'vat',
    title: 'VAT on property income (where applicable)',
    description: 'Establish which property income streams are taxable, what the firm already charges, and the evidence trail for the chosen period.',
    checklist: [
      'Confirm the firm\u2019s VAT registration status in the Tax Profile',
      'Classify rent, service charge and fee income streams (taxable / exempt / to-verify)',
      'Record output-VAT evidence entries where VAT was charged',
      'Check the configured VAT rule is reviewed and correctly sourced',
    ],
  },
  {
    key: 'property_land_use_charge',
    product: 'property',
    category: 'land_use_charge',
    title: 'Land Use Charge & statutory property levies',
    description: 'Per-property tracking of assessment notices, payments and evidence for Land Use Charge and other statutory levies.',
    checklist: [
      'List the properties and their states / jurisdictions',
      'Gather this period\u2019s assessment notices per property',
      'Record payments made and their references',
      'Attach the evidence to the affected property records',
      'Note assessment dates so the next cycle is diarised',
    ],
  },
  {
    key: 'property_remittance',
    product: 'property',
    category: 'remittance',
    title: 'Remittance tracking',
    description: 'Aggregate the computed figures for the period and assemble the remittance evidence pack before the firm\u2019s own deadline.',
    checklist: [
      'Aggregate the period\u2019s recorded tax entries per category',
      'Verify each contributing rule is reviewed (not needs-verification)',
      'Assemble the remittance references (receipts / payment proofs)',
      'Export the tax pack for the period (Export XLSX)',
    ],
  },
  {
    key: 'property_filing_checklist',
    product: 'property',
    category: 'filing',
    title: 'Filing checklist',
    description: 'A final pre-filing review: everything the firm needs to file, checked off in one place.',
    checklist: [
      'All source records for the period are classified',
      'All rules used are reviewed and sourced',
      'Remittance evidence is attached',
      'Open questions are listed for the tax adviser',
      'The filing pack is exported and archived',
    ],
  },
];

export function templatesForProduct(product: TaxObligationProduct): TaxObligationTemplate[] {
  return TAX_OBLIGATION_TEMPLATES.filter((t) => t.product === product);
}
