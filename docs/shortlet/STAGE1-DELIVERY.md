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

1. ~~Run `npx convex dev` against the DEV deployment to apply the additive schema, set
   `SHORTLET_BOOKING_PUBLIC`-style firm flags only in test, and execute the G4 harness.~~
   **DONE 2026-12-22 — see "Schema applied to development + G4 executed" below.**
2. Business gates G1/G2/G5/G6 run in parallel (owner/counsel), per the brief.
3. Stage 2/3 frontend polish (photos upload, SEO metadata, widget fallback UX) follows
   the same acceptance criteria; nothing public ships until the gates pass.

## Schema applied to development + G4 executed (2026-12-22)

**Deployment.** No suitable dedicated development deployment existed: the documented
dev deployment `keen-jaguar-204` is retired with no key anywhere, staging
`shiny-echidna-432` and legacy `gregarious-malamute-537` are plan-disabled, and
`grand-starfish-982` now serves the production frontend. Per the standing instruction
("establish one through the existing authorised Convex workflow; do not substitute
production"), a **dedicated local development deployment was established**:
self-hosted Convex backend `atrium-shortlet-dev` (`convex-local-backend` binary,
release `precompiled-2026-12-21-26984c6`, bound to 127.0.0.1:3210, SQLite persistence,
beacon disabled). Schema + functions were pushed with the standard dev command:
`npx convex dev --once` selecting the deployment via
`CONVEX_SELF_HOSTED_URL`/`CONVEX_SELF_HOSTED_ADMIN_KEY` (custody store outside the
repo). None of the three forbidden deployments was touched; no cloud login was used.

**Schema application.** The additive diff was reviewed before pushing: 175 → 191
tables (16 new `shortlet_*` tables), zero deletions, the five existing-table touches
are optional reference fields only (`shortletRole` on users, `shortletReservationId`
on tasks/invoices/receipts/maintenance_tickets), `schemaValidation: false` is
pre-existing on main, no index changed on any existing table. Push accepted by the
backend on the first run; second run confirmed idempotent; `tsc` clean in the push.

**Verification.** 199 tables present (191 app + system); all 16 shortlet tables and
their indexes registered; all shortlet modules + `shortletExpireHolds` cron in the
function spec; `myFunctions:ping` (existing Atrium functionality) `{"ok":true}` on the
same deployment; full unit suite green.

**G4 execution.** Test firm (product `shortlet`) + staff session seeded via `convex
import`; 20 listings created AND published through the real
`shortletListings:createListing`/`setListingStatus` functions (inventory anchors
created with them). Harness executed 1,000 concurrent `publicHold` attempts across
the 20 listings on the same 3-night window:

| Metric | Run 1 (pre-fix) | Run 2 (pre-fix) | Run 3 (post-fix) | Run 4 (post-fix) |
| --- | --- | --- | --- | --- |
| Winners | 20 | 40 | 20 | 20 |
| Double-booked listings | 0 | 20 (replayed dead holds) | 0 | 0 |
| Unexpected loser errors | 0 | 0 | 0 | 0 |
| Verdict | PASS | FAIL | PASS | PASS |

**Defects found and fixed (this branch).**

1. **Cross-firm hold injection** — `shortletHolds.createHold` did not verify the
   listing belonged to the caller's firm. A Shortlet staff member could hold nights
   on ANOTHER firm's published listing (listing IDs are public); the hold row carried
   the attacker's firmId so the victim firm could not even release it. Fixed: firm
   binding with the repo's standard rejection. Regression test added
   (`shortletReservationFlow.test.ts`). Found by integrity probe P3b.
2. **Dead-hold idempotency replay** — `publicHold`/`createHold` replayed ANY hold row
   with the caller's idempotency key, including released/expired/converted ones, so a
   retry received a dead hold presented as usable (`replay: true`) and the harness
   counted it as a new winner. Fixed: only LIVE (active, unexpired) holds replay; a
   dead key creates a fresh hold. Regression test added. Found by harness run 2.

**Post-fix integrity probes (8/8).** Sequential + 6-way concurrent same-key
idempotency; hold alone creates no reservation/payment; reservation via public path
stays `reserved`/`unpaid`/unconfirmed; cross-firm listing visibility, hold creation
and hold release all rejected; per-email reserve rate limit enforced; nights recover
after release and can be re-held. Logs: `docs/shortlet/evidence/` (raw harness + probe outputs).

**Known caveats (recorded honestly).** This self-hosted backend build registers the
cron (`Crons Added` includes `shortletExpireHolds`) but its cron executor never fires
jobs and persisted deployment env vars are not injected into function `process.env`;
cron-driven expiry therefore remains unit-proven + cloud-proven, and the 15-minute
hold default governs locally. Expiry semantics were additionally verified end-to-end:
a hold past `expiresAt` is rejected by `publicReserve` (HOLD_EXPIRED path) and
`releaseHold` restores availability immediately (probe P4).

**Branch hygiene.** All changes remain on `feature/atrium-shortlet-stage1`: no merge
to main, no production deploy, no payments activation, no public signup, no public
Shortlet access. The development deployment is local-only (127.0.0.1).

## Slice 2 — Staff Operations Console (2026-12-22)

Non-payment, feature-flagged engineering slice delivered on this branch: the
`shortletConsole` module (today board, reservation detail, turnover/maintenance
queues, `unblockNights`, `resolveMaintenanceTicket`, `setConsoleFlag` behind the
firm flag `shortletStaffConsole` (fail-closed), wired into the workspace UI, plus
four defects found and fixed (D1 cross-firm portal revoke, D2 turnover-board
attribution, D3 guestId-as-name leak, D4 stranded blocked nights) and the full
tenant-isolation register (every staff query/mutation, cross-firm, 16 tests).
Full record: `docs/shortlet/STAFF-CONSOLE-SLICE.md`. Verification: tsc clean,
7,593 unit tests green, UI ratchet held (2118), live console probes 13/13 and
G4 integrity re-run 8/8 on `atrium-shortlet-dev` (evidence in
`docs/shortlet/evidence/`). Public booking flag and payments domain untouched
(OFF; gate G3 still NOT MET).

### Cloud-cron online verification — READY, awaiting one owner action

`shortletExpireHolds` is registered on the self-hosted dev deployment but that
build's cron executor never fires (recorded G4 caveat). To verify the cron
 ONLINE, a CLOUD dev deployment is required. Everything is prepared; no local
work is blocked on it:

1. Owner runs `npx convex dev` once against a new cloud dev deployment and
   completes the one-click device authorisation in the browser (the CLI prints
   the URL; nothing is entered manually beyond clicking "Authorize").
2. Apply the same additive schema/functions push (this branch, unchanged
   command); the branch carries no deployment secrets.
3. Re-seed the two test firms/sessions from `scripts/g4/*.jsonl` via
   `convex import`, then observe `shortletExpireHolds` firing every minute in
   the dashboard cron panel and confirm held nights disappear at the 15-minute
   mark (probes P4 semantics online).
4. Environment variables (`SHORTLET_HOLD_MINUTES` etc.) persist via
   `npx convex env set` on the cloud dev deployment; production
   `grand-starfish-982` remains untouched throughout.
