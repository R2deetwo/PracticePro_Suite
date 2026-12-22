# Stage 0–1 delivery — Atrium Shortlet (implementation)

Branch: `feature/atrium-shortlet-stage1` (pushed to origin)
Basis: Master Product Implementation & Delivery Brief (2026-12-22) against discovery
report PP-DS-2026-012 v1.0 at repo commit `5b9c496`.
Architecture Decision Record: `docs/adr/ADR-0008-shortlet-product-domain.md`.

## Commits

| Commit | Content |
| --- | --- |
| `5522314` | Stage 1 backend foundation — product vocabulary, plan catalogue (draft, fail-closed), listings, pricing engine, night-inventory + holds, reservation state machine, payments domain, portal tokens, public booking, services, ops, statements, reports |
| `c18dfeb` | Stage 1 shell + UI — workspace views, onboarding, hosted page / widget / guest-portal surfaces, PWA identity, embed snippet; Capacitor variant |
| `bfcd21e` | ADR-0004 adoption — all Shortlet UI migrated to ui/ primitives; ratchet held |

## Verification evidence (all run on this branch)

| Gate | Command | Result |
| --- | --- | --- |
| Type-check | `npx tsc --noEmit` | PASS (0 errors; baseline was also clean) |
| Unit suite | `npx vitest run tests/unit` | PASS — 393 files / 7,570 tests (incl. 34 new Shortlet tests) |
| UI ratchet | `node scripts/check-ui-primitives.mjs` | PASS — 2118 == baseline (zero raw-element growth) |
| Convex fallbacks | `node scripts/checkConvexFallbacks.mjs` | PASS |
| Production build | `npx vite build` | PASS |
| Lint (new code) | `npx eslint convex/shortlet* src/components/shortlet` | PASS (0 problems) |

New tests: `tests/unit/shortlet{Pricing,Tiers,Entitlements,Guards,ReservationFlow}.test.ts`
— the behavioural suite executes the REAL Convex handlers against the fixture harness
(Round A/B pattern) and proves: hold→reserve→confirm→check-in→check-out→close;
overlapping holds cannot both succeed; expiry releases only its own nights; manual vs
provider confirmation are separated (audit note / provider payment required); cancellation
policy refund math + night-release rules; manual/external bookings block nights; owner
statement math (deposits excluded from the fee base); firm scoping (cross-firm access
rejected); public functions never accept a caller-supplied firmId (source contracts).

## Honest gate register (see `docs/shortlet/GATES.md`)

| Gate | Status |
| --- | --- |
| G1 demand / G2 design partners | NOT MET — business activity, not engineering |
| G3 payment model | NOT MET — `shortletPayments` OFF; manual-only path, labelled `operator_manual`; provider adapter throws PAYMENT_GATE_NOT_SATISFIED |
| G4 reservation integrity | **PENDING — harness built, NOT executed** (`scripts/load-tests/shortletHoldConcurrency.mjs`). The handler-level tests above do NOT substitute for the 1,000-attempt representative load test. |
| G5 privacy | NOT MET — ID-doc tables exist, collection disabled; portal tokens hashed/revocable |
| G6 unit economics | NOT MET — model only |

## What shipped (per brief)

Stage 0: preflight evidence above + ADR-0008 + `docs/shortlet/{README,GATES}.md`.
Stage 1: `shortlet` product value end-to-end (signup parse → createFirm → entitlements →
capacity → branding), draft plan catalogue (`SHORTLET_PRICING_APPROVED` gate), shortlet
onboarding (brief §7 field list, no tenancy data), listings + pricing rules + quote
snapshots, night inventory (local-date nights, kobo money), holds (15-min, idempotent,
expiry cron `shortletExpireHolds` every minute), manual/external bookings, operator
workspace (overview/listings/bookings/calendar/operations/reports/settings), capacity
codes `SHORTLET_LISTINGS`, PWA identity (`/brand/shortlet`, `INSTALL_COPY.shortlet`,
`capacitor.shortlet.config.ts` + sync-script entry).
Stage 2 (public surfaces built, flag-gated): hosted page `/s/:slug`, widget
`/embed/shortlet/:token` (iframe; same engine; origin allowlist; embed tokens hashed),
public endpoints (`getPublicListing/getPublicAvailability/publicQuote/publicHold/
publicReserve/getPublicReservationStatus/getEmbedConfigs`), rate limits via the platform
`rateLimits` table, reservation state machine with guards + audit events.
Stage 2A: payment domain (purposes, dual-track confirmation, `settleProviderPaymentInternal`
amount-truth hook for the future webhook), refunds/deposit rules; provider integration
explicitly NOT invented.
Stage 3: guests (separate entity), guest portal (hashed tokens, expiry, revoke, reveal
audit), service catalogue → approve → charge, ID-doc tables DISABLED pending G5.
Stage 4: turnover tasks on checkout (existing `tasks` rows + `shortletReservationId`),
housekeeping completion → maintenance ticket routing, staff role matrix
(`shortletRole`, server-enforced), owner contracts → statements → issue/correct/mark-paid,
server-derived occupancy/ADR/RevPAU/source/cancellation reporting.

## Deliberately NOT built (brief §32)

Two-way channel management, dynamic pricing, automated payouts, public API/webhooks,
custom domains, corporate accounts, native guest apps, a separate codebase, a second
ledger, any Atrium Estate redesign/repricing.

## Next steps for the builder

1. Run `npx convex dev` against the DEV deployment to apply the additive schema, set
   `SHORTLET_BOOKING_PUBLIC`-style firm flags only in test, and execute the G4 harness:
   `CONVEX_URL=… SESSION_TOKEN=… node scripts/load-tests/shortletHoldConcurrency.mjs`.
   Record raw output in `docs/shortlet/GATES.md` before changing G4's status.
2. Business gates G1/G2/G5/G6 run in parallel (owner/counsel), per the brief.
3. Stage 2/3 frontend polish (photos upload, SEO metadata, widget fallback UX) follows
   the same acceptance criteria; nothing public ships until the gates pass.
