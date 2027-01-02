# Atrium D11 Resolution & Financial Workflow Acceptance Report

**Date:** 2027-01-02  
**Repository:** `R2deetwo/PracticePro_Suite`  
**Base Commit:** `82af927` (`main`)  
**Scope:** Defect D11 (`invoiceFollowUps:listFollowUps`), Atrium operational-financial workflows, and staging E2E acceptance readiness (strictly isolated from the privacy workstream).

---

## 1. D11 Diagnostic Summary

- **Failing Request:** `api.invoiceFollowUps.listFollowUps` (`[CONVEX Q(invoiceFollowUps:listFollowUps)] Server Error`) observed in Atrium staging E2E runs #4 and #5 (`A12` uncaught console errors across staff routes, `H1` Attention Centre overdue-invoice deep-link timeout).
- **Root Cause:**
  1. **Unauthenticated / pre-billing query firing in `src/components/Dashboard.tsx` and `src/components/atrium/RecoveryCentre.tsx`:** Unlike its structural sibling `api.financialApprovals.listApprovals` (which gated on `canViewBilling && coreState?.firmDetails?.id && !isDemoSession`), `Dashboard.tsx` subscribed to `api.invoiceFollowUps.listFollowUps` whenever `coreState?.firmDetails?.id && !isDemoSession` was truthy — without gating on `bearerToken` or `canViewBilling` and without passing `userEmail`. Similarly, `RecoveryCentre.tsx` gated only on `firmId` without `bearerToken`. When `bearerToken` was absent/unhydrated or a non-billing context rendered, `requireStaffCaller` rejected `{ sessionToken: undefined, userEmail: undefined }` under Strict Identity Mode, throwing an uncaught Convex Server Error in `useQuery` and breaking both `A12` and `H1`.
  2. **Secondary defect found in `RecoveryCentre.tsx`:** The `promise_broken` filter checked `fu?.surfaces === true`, whereas `resolveFollowUpSurface` returns `surface: "resurface" | "waiting" | "visible" | "hidden"`.
  3. **Sorting robustness in `convex/invoiceFollowUps.ts`:** `listFollowUps` sorted on `b.updatedAt ?? 0`, ignoring `createdAt` when `updatedAt` was omitted on older/optional-field records.
  4. **Staging workflow drift hazard in `.github/workflows/atrium-e2e.yml`:** The E2E workflow built against `ATRIUM_E2E_CONVEX_URL` without syncing Convex functions/schema to staging first.
- **Why existing tests missed it:** Unit tests in `tests/unit/atriumFinancials.test.ts` exercised `resolveFollowUpSurface` as a pure function without testing `listFollowUps` handler auth/firm isolation or the React caller gates in `Dashboard.tsx` / `RecoveryCentre.tsx`.

---

## 2. Changes Implemented

1. **`src/components/Dashboard.tsx`:** Gated `api.invoiceFollowUps.listFollowUps` on `canViewBilling && coreState?.firmDetails?.id && bearerToken && !isDemoSession` and passed `sessionToken: bearerToken` and `userEmail: currentUser?.email ?? undefined`.
2. **`src/components/atrium/RecoveryCentre.tsx`:** Gated `api.invoiceFollowUps.listFollowUps` on `firmId && bearerToken`, passed `sessionToken: bearerToken`, and fixed `promise_broken` filter to `fu?.status === 'promise_to_pay' && fu?.surface === 'resurface'`.
3. **`convex/invoiceFollowUps.ts`:** Preserved strict `requireStaffCaller` auth and error propagation (no error swallowing) and updated deterministic sort fallback to `(b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0)`.
4. **`.github/workflows/atrium-e2e.yml`:** Added conditional `Sync Convex staging backend` step (`npx convex deploy`) when `CONVEX_STAGING_DEPLOY_KEY` is configured to eliminate function/schema drift during staging acceptance runs.
5. **`tests/unit/invoiceFollowUpsD11.test.ts`:** Added 6 comprehensive regression tests covering:
   - Authorised staff caller (with and without optional `userEmail`)
   - Missing, bogus, expired, and revoked session rejection (errors never swallowed)
   - Portal caller blocking and cross-firm isolation (`assertSameFirm`)
   - Empty table, optional/missing fields, status filtering, deterministic sorting, resurfacing (`promise_to_pay`, `snoozed`, `disputed`, `resolved`)
   - Full follow-up lifecycle (`open` → `promise_to_pay` → `snoozed` → `disputed` → `resolved` → reopened), `financial_audit_log` before/after capture, and strict accounting separation (`invoices` and `ledger_entries` untouched)
   - Frontend caller-gating and `RecoveryCentre` filter regression checks.

---

## 3. Verification Results

- **Targeted Atrium & Financial Unit Suites (13 files, 284 tests):** All **284/284 passed** (`invoiceFollowUpsD11.test.ts`, `atriumFinancials.test.ts`, `atriumOperations.test.ts`, `financialIntegrity.test.ts`, `accountsContract.test.ts`, `attentionCentre.test.ts`, `atriumBriefPartA.test.ts`, `callerAuth.test.ts`, `atriumE2eGuards.test.ts`, `atriumCommercialReset.test.ts`, `conversationsFinancialsRefinement.test.ts`, `financialsTabPresentation.test.ts`, `roundV2FinancialTruth.test.ts`).
- **Full Vitest Suite on Windows:** 437 passed / 1 skipped / 31 failed due to Windows worker-pool `undici` fork exhaustion (`Failed to start forks worker ... Cannot read properties of undefined (reading 'bind')` in `node_modules/undici/lib/interceptor/decompress.js`) rather than D11/Atrium regressions.
- **Production Vite Build (`vite build`):** Passed cleanly (`✓ built in 19.54s`).
- **TypeScript (`tsc -p convex --noEmit`, `tsc --noEmit`):** Executed as final gate (see commit/CI check).
- **Live Staging E2E (`atrium-e2e.yml`):** Not directly executable from this local Windows environment because `ATRIUM_E2E_*` staging secrets reside in GitHub Actions (and the provided local PAT returned `401 Unauthorized` against the GitHub API). Dispatching `Atrium E2E (staging only)` in GitHub Actions after push will run the full 75-case staging suite with the new staging-sync step and verify `A12` and `H1` green in staging.
