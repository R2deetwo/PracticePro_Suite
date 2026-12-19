# Remediation Report — Duplicate Receipts, Payment Idempotency and Notification Reliability

**Status:** PROPOSED — no financial correction has been executed. Per the P0
brief (§9), destructive corrections require authorised review; every original
record and audit artifact below is preserved as evidence.
**Date:** 2026-12-19 · **Products:** VEGA, ATRIUM, KOMPLETE · **Severity:** P0

---

## 1. The incident

A resident — **Peter Furlong** — holds two separate Minimum Vend receipts for
January 2026:

| Artifact | Receipt number | Amount | Period | Origin |
|---|---|---|---|---|
| First issuance | `RC-520152-4` | ₦40,000 | January 2026 (MV, period index 4) | Quick Payment Drawer auto-issue (`ServiceChargeBars.tsx`, pre-fix) |
| Second issuance | `RC-537025-4` | ₦40,000 | January 2026 (MV, period index 4) | Second click of the same payment-status control |

Both numbers were minted client-side as `RC-${Date.now().toString().slice(-6)}-${period.index}`
— two clicks produced two epoch-based numbers for ONE underlying payment. The
Notifications drawer showed duplicated entries referencing the same receipt
because (a) each issuance delivered its own portal message and (b)
`sendPortalMessage` notified **every firm admin unconditionally** — with a
doubled sender prefix — for staff-originated messages.

**Root cause chain (confirmed in code):**
1. `handleStatusChange()` marked the payment, then called `autoIssueReceipt()`
   without any in-flight lock.
2. The only duplicate guard — `!updated.receiptNumber` — read a stale React
   snapshot that never received the persisted number.
3. `autoIssueReceipt()` minted the number from the wall clock, delivered the
   portal message FIRST, and persisted afterwards — so a repeat click always
   minted a fresh, distinct number and delivered a second receipt.
4. Each delivery fanned out one `notifications` row per admin + FCM + a
   `portal_messages` row + an `automation_logs` row, all without dedup.

The systemic fix shipped in the same round (see `convex/receipts.ts`,
`src/utils/receiptIdentity.ts`, `tests/unit/receipts/receiptIdentity.test.ts`):
one authoritative backend issuance with server-side numbering, a stable
idempotency key per payment operation, an active-receipt guard, an
accounting-grade lifecycle (ISSUED / VOID / SUPERSEDED / REVERSED),
in-transaction portal delivery, and notification fan-out with clean copy.

---

## 2. Suspected duplicate records (requires data verification in production)

The table below is the *expected* evidence shape. Run the read-only audit
query to fill in the live record IDs — it executes **no corrections**:

```
# From an authenticated founder/admin session (Convex dashboard or app call):
receipts.auditDuplicateReceiptIssues({ firmId, sessionToken })
```

It returns three lists (see `convex/receipts.ts` for exact shapes):

1. **`duplicateDeliveries`** — portal messages mentioning MULTIPLE distinct
   `RC-` numbers, or the same number delivered more than once. The Peter
   Furlong pair should appear here: one message citing `RC-520152-4` and one
   citing `RC-537025-4`, both in the resident's conversation, both January
   2026 MV, both ₦40,000.
2. **`deliveredButNotPersisted`** — `RC-` numbers delivered to the portal but
   stamped on no period row (the "portal delivered, persistence lost" family:
   tab closed mid-flight, logAutomation rejection on the 2026-09-12 pattern).
3. **`stampedButNeverDelivered`** — period rows stamped with a number that has
   no portal delivery (persistence without delivery — the resident never
   received the document).

Recommended capture before any correction: export the affected `properties`
row (`rentalDetails.mvPeriods`), the `portal_messages` rows for the
conversation, the `automation_logs` rows of type `payment_receipt` for the
window 2025-12-15 → 2026-01-31, and the `notifications` rows whose message
quotes either receipt number.

---

## 3. Recommended corrections (each requires an authorised decision)

**R1 — Peter Furlong's duplicate pair.** Keep the EARLIER receipt
(`RC-520152-4`, presumed first issuance) as the live document. Void the LATER
one. Because `RC-537025-4` predates the `receipts` table, there is no row to
transition — the correction is:
- Stamp `voided` evidence via a `financial_audit_log` row
  (`tableName: 'receipts'`, `recordId: <propertyId>:mvPeriods:4`,
  `action: 'void'`, `reason: "Duplicate issuance of one payment; superseded by RC-520152-4"`).
- Post ONE portal message in the resident's thread: the superseded number,
  the live number, and an explicit "no double charge exists" statement.
- Verify the period row (`rentalDetails.mvPeriods[4].receiptNumber`) carries
  `RC-520152-4` (the second issuance OVERWROTE the first stamp — the stamp is
  single-valued per row).
- Confirm the resident's ledger/balance shows exactly ₦40,000 settled for
  January 2026 — voiding a receipt must NOT be read as a refund (brief §6).

**R2 — duplicate portal messages.** Do NOT bulk-delete. Where two messages
carry the same receipt number (retry duplicates), soft-delete the LATER
duplicate via `softDeletePortalMessage` with a recorded reason, after the
authorised reviewer confirms both texts are identical in meaning. Where two
messages carry DIFFERENT numbers for the same payment (the R1 family), keep
both (they are the evidence) and post the corrective notice.

**R3 — duplicate notifications.** No destructive action needed: read
notifications are pruned by the existing `pruneReadNotifications` cron, and
the admin self-notification bug that multiplied them is fixed at source
(`sendPortalMessage` now gates `notifyFirmAdmins` to resident-origin
messages). Verify no unread duplicate remains unreadable/un-actionable.

**R4 — delivered-but-not-persisted numbers.** For each finding: decide (a)
reissue a NEW server-numbered receipt for the same payment via
`receipts.issueReceipt` (the backend will mint a fresh `RC-0000NN-M` — do NOT
reuse the orphan number), or (b) record the delivery as evidence-only when
the payment itself is not verifiable. Never re-stamp the orphan number.

**R5 — stamped-but-never-delivered numbers.** Re-deliver by generating the
PDF/print copy from the stamped data, or void with a reason if the payment
evidence contradicts the stamp.

---

## 4. What must NOT be done

- No automatic deletion/voiding of records merely because they share a unit,
  charge type and billing period — advance receipts legitimately stamp ONE
  number across N period rows, and partial/top-up payments legitimately
  produce additional documents.
- No rewriting of `portal_messages` bodies (the audit trail must stay intact);
  corrections are communicated by NEW messages.
- No balance/ledger edit without a paired `financial_audit_log` row — the
  table is fenced (append-only) for exactly this reason.
- No assumption that the two Peter Furlong receipts imply two payments:
  the code path proves one payment can mint two numbers; reconcile against
  the actual payment evidence before any financial statement change.

---

## 5. Regression coverage shipped with the fix

`tests/unit/receipts/receiptIdentity.test.ts` (35 pins) locks: stable
idempotency keys (double-click, retry, advance range, manual vs auto), the
duplicate decision matrix (return-existing / refuse / authorised supersede /
linked additional), the ISSUED→VOID lifecycle guard, server numbering format,
the brief §8 copy (portal sentence + "Receipt issued" notification with no
sender prefix), and source invariants (no component mints numbers; both paths
call `receipts.issueReceipt`; the drawer locks controls in flight;
ReceiptModal opens in view mode for issued periods; the backend checks
idempotency, refuses duplicates with `DUPLICATE_RECEIPT`, stamps periods,
delivers and audits in one transaction; staff-origin portal sends no longer
self-notify).
