# ADR-0008 — Atrium Shortlet: separately provisioned product domain

**Status:** Accepted (implementation authorised by the Master Product Implementation & Delivery Brief, 2026-12-22)
**Date:** 2026-12-22
**Branch:** `feature/atrium-shortlet-stage1`
**Basis:** Discovery report PP-DS-2026-012 v1.0 (commit `5b9c496`)

## Context

The discovery report (PP-DS-2026-012) recommends **Option B — a separately provisioned
product experience inside the existing codebase**, following the precedent of the Sentry
standalone productisation (S-ARCH-1…S-ARCH-8, `docs/audits/2026-12-20-sentry-standalone-productisation-audit.md`).
The implementation brief authorises staged implementation on a dedicated branch with
production, public launch, live guest payment and pricing activation explicitly NOT authorised.

## Decisions

### D1 — Product vocabulary
`shortlet` is a first-class product value (never an alias of `atrium`/`property`).
It is added to the product unions and normalisation maps in the same places the Sentry
value was added (signup parse, `createFirm` validator, tier/limit maps, product branding,
sessions surface verdict). Public signup for Shortlet stays **disabled** until launch gates pass.

### D2 — Domain separation
All Shortlet business logic lives in `convex/shortlet/*` and `src/components/shortlet/*` /
`src/sites/shortlet/*`. Nothing is added to `convex/myFunctions.ts`. Shared infrastructure
(auth helpers, ledger, receipts, tasks, communications, entitlement resolver) is reused;
the tenancy/amenity/lease semantics are not.

### D3 — Night inventory is the availability truth
`shortlet_availability_nights` holds one row per occupied/held/blocked night
(`(listingId, nightDate)` lookup index). **Convex has no unique indexes**, so uniqueness of
a night is enforced with a per-listing **inventory anchor** (`shortlet_inventory_anchors`):
every hold / reserve / release / expire mutation reads and patches the anchor inside the
same transaction. Convex OCC serialises the conflicting writers; the loser retries and
then sees the winner's night rows and fails with a structured conflict error. The index
alone is explicitly NOT treated as a uniqueness constraint.

### D4 — Dates and money
Accommodation nights are local date strings (`YYYY-MM-DD`, property timezone,
default `Africa/Lagos`); a stay occupies check-in night through the night before checkout.
All money is integer **kobo**. The quote is computed server-side and snapshotted on the
reservation; client totals are never trusted.

### D5 — Payment separation and the approval gate
Reservation state and payment state are independent machines. Payments record purpose
(accommodation / deposit / extra / refund), provider reference and verification method
(`provider_verified` vs `operator_manual`); they are never conflated. A provider-verified
confirm path exists but the Paystack split/subaccount arrangement is NOT approved:
`shortletPayments` is flag-OFF, the provider adapter is an interface with a manual
fallback, and the plan catalogue rejects self-serve card payment for Shortlet
(`resolveExpectedPlanKobo` returns null while pricing is unapproved).

### D6 — Entitlements, plans and capacity
`convex/shortletTiers.ts` is the single home for Shortlet plan prices/limits
(draft, `published: false`). Entitlement keys `canUseShortlet`,
`canUseShortletOwnerStatements`, `canUseShortletBookingWidget`, `canUseShortletGuestPortal`
resolve from the product + plan; while pricing is unapproved the keys are granted to
Shortlet-product firms for internal dogfood only. Capacity codes `LISTINGS`/`UNITS`
gate creation, mirroring `capacity.ts` rules (creation-time only, nothing retroactive).

### D7 — Guests are not tenants
`shortlet_guests` is a separate, firm-scoped entity. Guest portal access is a
reservation-scoped, hashed, revocable, expiring token; no permanent account is required.
Identity-document collection is schema-ready but **disabled** until the NDPA 2023
position (gate G5) is documented and reviewed.

### D8 — Owner money is reported, not transmitted
Owner contracts (versioned, effective-dated) and owner statements are computed from the
ledger-grade reservation/payment records; deposits are liabilities and never revenue.
Statements are immutable once issued except through an explicit correction line.
No automated payouts in this release.

### D9 — Flags
`shortletProductEnabled`, `shortletBookingPublic`, `shortletPayments`,
`shortletGuestPortal`, `shortletOwnerStatements`, `shortletIntegrations` default OFF
(firm-level `feature_flags` rows + server-side checks). Disabling never destroys data.

## Consequences

- Existing Atrium/Vega/Sentry/Komplete behaviour is untouched; all schema change is additive.
- The 1,000-concurrent-hold gate (G4) requires a representative Convex environment; the
  harness ships in `scripts/load-tests/shortletHoldConcurrency.mjs` and its result is
  recorded honestly as PENDING until run (see `docs/shortlet/GATES.md`).
- Future stages (iCal, API/webhooks, custom domains) keep the module boundaries prepared
  but unbuilt, per the brief's deferred list.
