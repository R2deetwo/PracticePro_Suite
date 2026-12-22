# Atrium Shortlet — implementation notes (Stage 1)

Branch: `feature/atrium-shortlet-stage1` · Basis: PP-DS-2026-012 v1.0 · ADR: `docs/adr/ADR-0008-shortlet-product-domain.md`

## Layout

| Area | Path |
| --- | --- |
| Plan catalogue + limits (single source) | `convex/shortletTiers.ts` |
| Backend domain | `convex/shortlet/*.ts` |
| Workspace UI | `src/components/shortlet/*` |
| Onboarding | `src/components/shortlet/ShortletOnboarding.tsx` |
| Hosted booking page | `src/components/shortlet/public/ShortletBookingPage.tsx` (route `/s/:slug`) |
| Embed widget surface | `src/components/shortlet/public/ShortletEmbed.tsx` (route `/embed/shortlet/:token`) |
| Guest portal | `src/components/shortlet/public/GuestPortal.tsx` (route `/portal/guest/:token`) |
| Tests | `tests/unit/shortlet_*.test.ts` |
| Load harness (G4, PENDING) | `scripts/load-tests/shortletHoldConcurrency.mjs` |
| Gate register | `docs/shortlet/GATES.md` |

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
