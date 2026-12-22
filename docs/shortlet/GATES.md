# Gate register — Atrium Shortlet (maintained honestly)

| Gate | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| G1 — Market demand | ≥10 structured interviews (5–30 units, Lagos/Abuja); ≥4 unprompted ≥₦100k/mo | **NOT MET — pending** | No interviews conducted by engineering. Kill-criteria threshold (3 of 10) is deliberately stricter than the affirmative gate (4 of 10); both recorded per brief §30. |
| G2 — Design partners | 3 written design-partner commitments | **NOT MET — pending** | None. |
| G3 — Payment model | Written Paystack confirmation (split/subaccount) + legal/accounting review (merchant of record, fee bearer, refunds, tax, deposits, owner settlement) | **NOT MET — pending** | `shortletPayments` flag OFF; provider adapter is an interface; manual operator confirmation is the only enabled path and is labelled `operator_manual`. |
| G4 — Reservation integrity | 1,000 concurrent hold attempts across 20 units, zero double bookings | **PENDING — harness built, not executed** | `scripts/load-tests/shortletHoldConcurrency.mjs` requires a representative Convex deployment URL + published public functions; it has NOT been executed from this branch. Unit-level concurrency tests exist (`tests/unit/shortletReservationFlow.test.ts`) but they do NOT substitute for G4. |
| G5 — Privacy | NDPA 2023 position documented + counsel review | **NOT MET — pending** | ID-document tables exist but collection is disabled; portal tokens hashed/revocable; no identity data collected. |
| G6 — Unit economics | ≥65% gross margin at 30 customers across three price points | **NOT MET — pending** | Model only; no cost actuals. |

Rule: engineering proceeds on safe internal work; public booking, live payment, ID
collection and general availability stay disabled until the relevant gate has real evidence.
