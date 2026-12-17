# Tax and financial code audit

**Audit date:** 2026-12-12  
**Scope:** Vega, Atrium and Komplete source, Convex schema, financial UI, AI helpers and user-facing tax material. This is a code-behaviour audit, not a legal opinion or a verification of the Nigeria Tax Act, 2025 or Nigeria Tax Administration Act, 2025.

The inventory below records the state found at initial inspection; the implementation status and remaining limits are recorded after the audit findings.

## Findings

There is **no unified Tax & Compliance ledger or tax-profile workflow** in the inspected application. Operations exposes a unified Financials page, but tax-related behavior is split among invoice calculation, firm settings, a report disclaimer, an expense-form AI call and Atrium financial reporting. Convex has no dedicated tax profile, tax credit/payable, tax evidence or tax filing ledger table. Existing generic invoice/expense fields are not a tax audit trail.

| Area / files | Observed behavior | Assessment and risk |
|---|---|---|
| `src/agents/NigerianTaxComplianceAgent.ts` | Sends an expense description to Gemini and asks it to decide deductibility using a stated WENR test. On failure it returns `isDeductible: false`. | Generative legal/tax conclusion; not deterministic, not evidence-based and not a tax ledger action. Failure is shaped as a negative deductibility result rather than an explicit review state. |
| `src/components/forms/ExpenseForm.tsx`; `convex/schema.ts` (`expenses.taxDeductibility`); `src/types.ts` (`Expense`) | A “Check Tax Status” button calls the agent; its result is saved as an expense annotation. | This is the only located caller of the tax-compliance agent. It is not a tax ledger or statutory calculation, has no TIN/receipt/classification evidence checks, and can present an AI guess as “Likely Deductible” or “Likely Non-Deductible.” |
| `convex/invoiceFinancials.ts`; `src/utils/invoiceFinancials.ts`; `convex/invoiceFence.ts`; `src/hooks/useFinance.ts` | Shared invoice totals are recomputed server-side and mirrored client-side; calculations use kobo internally. The fence infers legacy tax applicability from a positive client-supplied tax amount and falls back to firm/default rates. | Useful deterministic invoice arithmetic, but not a tax engine. A single invoice-level taxable flag/rate applies to the whole subtotal, so mixed taxable/exempt lines cannot be represented. Legacy rows may not distinguish an explicit classification from inferred intent. |
| `convex/invoiceFinancials.ts` and `src/utils/invoiceFinancials.ts` | Hard-code VAT default `7.5%` and WHT default `10%`; the module comments cite the VAT Act/Finance Act 2020 and CITA s.80. Missing rates are normalized to those defaults. | These are unversioned code defaults, not an approved effective-dated rule set. Their legal applicability under the requested 2025 Acts was not verified in this code audit. The fallback can silently calculate where the rate or transaction classification needs review. |
| `src/components/forms/InvoiceForm.tsx`, `InvoiceGeneratorForm.tsx`, `src/components/forms/FirmDetailsForm.tsx`, `src/types.ts` (`TaxSettings`) | Invoice forms apply invoice-level VAT/WHT flags. Firm details initializes VAT to 7.5% and persists a fraction (`rate / 100`); normalization accepts both fractions and percentages. | No tax ID, entity classification, tax-authority selection, turnover/fixed-asset profile, effective date, legal source or approval state. No line-level tax treatment or tax computation provenance. |
| `src/services/finance/invoiceService.ts` | Contains a separate plain `subtotal * rate / 100` calculation helper. | Parallel calculation path; it does not itself document a statutory source or use the shared integer-kobo contract. Its call sites require confirmation before it can safely be retired. |
| `convex/schema.ts` (`invoices`, `expenses`, `firms`) | Stores invoice VAT/WHT figures/flags, arbitrary `firms.taxSettings`, and arbitrary expense `taxDeductibility`. | No WHT credit receivable, credit-note evidence, outward WHT payable/remittance, input VAT evidence, deductible/disallowed tax decision, tax return period, filing status, or append-only tax audit rows. |
| `src/components/BillingView.tsx`; `src/components/Sidebar.tsx`; `src/components/reports/FinancialReports.tsx`; `src/components/atrium/FinancialReportsConsole.tsx` | Financials is under Operations and already contains legal/property/combined scopes, trust, property ledgers, reporting and exports. The older `FinancialReports` includes `TaxDisclaimer`; Atrium has a server-backed financial-report console. | Existing financial reports are not tax packs. Their existing revenue, rent and service-charge reporting should not be reinterpreted as taxable income without role, ownership, classification and evidence. |
| `src/utils/ariaFinancials.ts`; `src/components/aloa/AloaChat.tsx` | ARIA can request authenticated financial overview/report/resident-bill data; it receives server results and a “do not recompute” grounding instruction. | Read-only reporting bridge, not a tax checker, computation engine or tax-ledger workflow. No corresponding tax-compliance preflight was found for ALOA. |
| `src/components/resources/LegalResourcesPage.tsx`; `src/components/resources/AtriumResourcesPage.tsx`; `src/components/reports/TaxDisclaimer.tsx` | Vega help says VAT is “currently 7.5% ... by default.” Atrium resource text asserts 7.5%, residential-rent exemption and treatment of commercial rent/service-charge components. Disclaimer says estimates are guidance only. | Public/help copy presents legal propositions and a rate without a code-backed, versioned 2025-Act source. In particular, property type, supplier/landlord status, service composition and transition rules need verification; do not turn these prose claims into automatic classification. |
| `src/agents/ScaleOfChargesAgent.ts` | Gemini agent analyzes legal remuneration/land-document scale applicability. | Not a tax agent and not wired to tax ledgers. Its tax references are incidental prompt text; retain outside a tax consolidation unless separately audited. |

## Existing capabilities that should be reused, not overstated

- Server-side invoice total fencing and client/server parity tests are present (`convex/invoiceFence.ts`, `convex/invoiceFinancials.ts`, `tests/unit/roundV2FinancialTruth.test.ts`).
- Invoice payment and general financial lifecycle/audit infrastructure exists (`convex/financialIntegrity.ts`, `financial_audit_log` in `convex/schema.ts`); it is not a tax-specific evidence or tax-decision trail.
- Atrium has rent/service-charge ledgers, reconciliation, financial reports and payment references. These support source-record links, but are not themselves a tax ledger.
- Trust-account and invoice source records exist. They do not prove tax recognition or that a transfer from trust has been earned and posted as firm revenue.

## Safe implementation boundary

Use the 2025 Acts as the requested legal context, but do not encode a rate, threshold, exemption, WHT category, CGT relief, filing deadline or transitional rule without an authoritative, reviewed and versioned source. Until one is supplied and approved, calculations that depend on those values must return an explicit `Needs Verification / Rule Check` state. Preserve source transactions; distinguish known recorded amounts from estimated statutory liability; do not classify missing or mixed evidence by inference. ALOA/ARIA may identify completeness gaps only and must not determine tax treatment or compute amounts.

## Implementation in the current working diff

- Added `convex/taxComplianceEngine.ts`, `convex/taxCompliance.ts`, and `tax_profiles`, `tax_rules`, `tax_entries`, `tax_disposals`, and `tax_audit_log` tables. New calculations use integer kobo and configured basis points; rules are effective-dated versions and are never seeded with statutory values. Admin-only handlers protect TIN/profile, rule changes and tax entries. Staff AI preflight returns only completeness counts and flags, never tax amounts.
- Added `src/components/TaxComplianceConsole.tsx` as the Admin-only Tax & Compliance tab in Operations → Financials. It captures the entity/tax profile, sourced rules, tax evidence, separate Vega/Atrium product and property roles, disposal worksheets, review flags, source record IDs/references, and CSV/XLSX/print tax packs.
- Existing invoice, expense, payment-proof, property-ledger and trust records are exposed as bounded source candidates for explicit manual classification. They are not automatically copied into the tax ledger or classified as taxable. WHT credits, input VAT credits and credit-note support remain evidence-linked manual records.
- Removed the Gemini expense-deductibility agent and its “likely deductible/non-deductible” UI result. Expense entry now directs users to manual review. Removed the VAT default control from Firm Details, changed missing invoice-rate fallbacks to no assumed rate, disabled new invoice VAT/WHT toggles when no firm rate is configured, and made retainer tax calculation fail explicitly without a configured rate. Invoice totals now use basis-point integer-kobo arithmetic.
- Replaced the unversioned VAT/rent/service-charge assertions in the Vega and Atrium resource text with classification/review guidance.

## Remaining limitations — not production-ready as a complete tax system

- The new tax rules engine and tax ledger are not yet the authoritative rule source for existing invoice/retainer creation. Legacy `firms.taxSettings` rates remain readable and may still be applied to invoices; they have no rule-version link or line-level classification. Existing invoice tax figures are surfaced as source evidence, not automatically reassessed or migrated.
- Source import is a bounded latest-500-per-source review queue, not full-period reconciliation. Service-charge obligations, every payment/reference, all credit notes, and all historical records are not automatically ingested; users must create source-linked tax entries. Large firm histories need pagination before claiming a complete tax pack.
- The disposal worksheet computes a recorded gain/loss, but reliefs, exemptions and eligibility are deliberately not resolved. Profile threshold indicators, State IRS allocation, accounting periods, filing/remittance workflows and accountant-ready complete reconciliation remain unimplemented.
- ALOA/ARIA can return a deterministic completeness preflight only. No assistant can determine treatment, compute tax, approve credits or execute a financial action.
- The rule “reviewed” marker is the firm Admin's attestation; it is not legal advice or independent statutory-source verification. The system is not a tax return, filing, or confirmation of liability.

Therefore this diff establishes a guarded foundation and audit surface, but the checklist item for complete source-to-tax reconciliation, full historical coverage, and zero-regression production readiness remains open. Do not deploy it as a complete compliance product until those limits are resolved and the required checks pass.

## Verification run

- Root TypeScript (`tsc --noEmit`) and Convex TypeScript (`tsc -p convex --noEmit`): pass.
- Focused tax/export/invoice regression tests: 43 passed.
- Full Vitest suite: 5,182 passed, 19 failed, 1 skipped across 268 test files. Failures are in source-contract/guard suites outside the tax-focused tests, including two suites that cannot read the Android messaging service source path; they remain unresolved.
- `npm run lint`: ESLint reported 0 errors and 79 warnings, then the proceedings-writer gate failed on a stale/incomplete source allowlist. The full lint command is therefore not green.
- `npm run build`: pass. Build-generated `public/version.json` and sitemap timestamp changes were restored; no deployment was run.
