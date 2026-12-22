# Atrium Shortlet — implementation notes (Stage 1)

Branch: `feature/atrium-shortlet-stage1` · Basis: PP-DS-2026-012 v1.0 · ADR: `docs/adr/ADR-0008-shortlet-product-domain.md`

## Layout

| Area | Path |
| --- | --- |
| Plan catalogue + limits (single source) | `convex/shortletTiers.ts` |
| Pure domain helpers | `convex/shortlet/{nights,pricing,guards}.ts` |
| Backend functions (repo convention: top-level prefixed modules) | `convex/shortlet{Listings,Holds,Availability,Reservations,Guests,Portal,PublicBooking,Payments,Services,Ops,Statements,Reports,Events,Console}.ts` |
| Workspace UI | `src/components/shortlet/ShortletWorkspace.tsx` (view `shortlet`, route `/shortlet`) |
| Onboarding | `src/components/shortlet/ShortletOnboarding.tsx` |
| Public surfaces | `src/components/shortlet/public/PublicShortletSurfaces.tsx` — `/s/:slug`, `/embed/shortlet/:token`, `/portal/guest/:token` |
| PWA identity | `public/brand/shortlet/*` + `INSTALL_COPY.shortlet` + `capacitor.shortlet.config.ts` |
| Tests | `tests/unit/shortlet*.test.ts` (pricing, tiers, entitlements, guards contracts, reservation flow, tenant isolation) |
| Load harness (G4, EXECUTED 2026-12-22 — PASS) | `scripts/load-tests/shortletHoldConcurrency.mjs` (repo-external harness copies under `scripts/g4`) |
| Slice 2 record | `docs/shortlet/STAFF-CONSOLE-SLICE.md` |
| Slice 2 release record (integration + production deployment) | `docs/shortlet/RELEASE-SLICE2.md` |
| Next slice (proposed) | `docs/shortlet/SLICE3-BRIEF.md` |
| Gate register | `docs/shortlet/GATES.md` |

## Implementation status (Stage 1 + Stage 2/2A/3/4 backend, flags OFF)

- Product vocabulary, provisioning (`createFirm product:'shortlet'`), entitlements keys, plan
  catalogue (DRAFT, fail-closed), capacity codes, hold-expiry cron, workspace UI, onboarding.
- Reservation engine: listings, pricing rules + quotes (kobo), night inventory with the
  per-listing OCC anchor, holds (15-min, idempotent), reserve/confirm (dual-track),
  cancel (policy + release rules), check-in/out/close, manual bookings.
- Payments: manual operator-confirmation path (labelled `operator_manual`), provider
  adapter interface (NotImplemented until gate G3), reservation payment state derived
  server-side; `shortletPayments` disabled by default.
- Guest portal: hashed reservation-scoped tokens, flag-gated, access-reveal audit.
- Services catalogue + approval→charge flow; owner contracts/statements (immutable,
  correction lines); server-derived reporting.
- Slice 2 (2026-12-22): staff operations console — `shortletConsole` module behind the
  firm flag `shortletStaffConsole` (fail-closed): today board, reservation detail,
  turnover/maintenance queues, unblockNights (D4 fix), resolveMaintenanceTicket,
  setConsoleFlag; four defects fixed (D1 cross-firm portal revoke, D2 turnover board
  attribution, D3 guestId-as-name leak, D4 stranded blocked nights) — see
  `STAFF-CONSOLE-SLICE.md`.
- NOT built (brief §32): channel management, dynamic pricing, payouts, API/webhooks,
  custom domains, corporate accounts, guest native apps.

## How the double-booking guard works

Convex has NO unique indexes. `shortlet_availability_nights(listingId, nightDate)` is a
LOOKUP index. The hard guarantee comes from `shortlet_inventory_anchors`: every
hold/reserve/release/expire mutation READS + PATCHES the anchor inside the same
transaction; Convex OCC serialises the conflicting writers, the loser retries and then
observes the winner's rows → structured `NIGHT_UNAVAILABLE`. Proven at handler level in
`tests/unit/shortletReservationFlow.test.ts`; the representative 1,000-attempt G4 load
was EXECUTED 2026-12-22 on the dedicated dev deployment — PASS (two defects found and
fixed; see `STAGE1-DELIVERY.md` § "Schema applied to development + G4 executed").

## Night inventory mechanics (the core)

- `shortlet_availability_nights`: one row per held/reserved/confirmed/blocked/maintenance night.
- `shortlet_inventory_anchors`: one row per listing; **every** hold/reserve/release/expire
  mutation reads + patches it in the same transaction. Convex OCC serialises conflicting
  writers; the loser retries and then observes the winner's rows → structured conflict.
  There are **no unique indexes in Convex**; the `(listingId, nightDate)` index is a lookup.
- Holds: 15-minute default (env `SHORTLET_HOLD_MINUTES`), expiry cron every minute
  (`shortletExpireHolds`), idempotent by client key, never touches confirmed inventory.
- Stay rule: nights check-in → night before checkout (local dates, property timezone).

## Honest status of the business gates (do not edit without evidence)

See `docs/shortlet/GATES.md`.

## What is intentionally NOT built (brief §32)

Two-way channel management, dynamic pricing, owner payouts, public API/webhooks platform,
custom domains, corporate accounts, native guest apps, a separate codebase, a second ledger,
any Atrium Estate redesign/repricing.
