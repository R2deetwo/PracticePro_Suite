# Slice 2 — Staff Operations Console (non-payment, feature-flagged)

Branch: `feature/atrium-shortlet-stage1` · Date: 2026-12-22 · Basis: Stage 0–1
delivery + executed G4 (see `STAGE1-DELIVERY.md`, `GATES.md`). Deployment for
all live verification: self-hosted local backend `atrium-shortlet-dev`
(127.0.0.1:3210) — production `grand-starfish-982`, legacy
`gregarious-malamute-537` and disabled staging `shiny-echidna-432` untouched.

## What this slice adds

A staff operations console for Shortlet workspaces, gated by the firm flag
`shortletStaffConsole` (feature_flags row, ABSENT = OFF, fail-closed). It is a
NON-PAYMENT slice: no charge initiation, no provider verification, no Paystack
surface, nothing that moves money. Settlement truth is read-only. The public
booking flag and the payments domain remain exactly as before (flag OFF; gate
G3 NOT MET).

New module `convex/shortletConsole.ts`:

| Function | Kind | Guard |
| --- | --- | --- |
| `getConsoleAccess` | query | staff (reports own firm's flag state; no leak) |
| `getTodayBoard` | query | staff + flag — arrivals/departures/in-house with guest names, attributed queue counts |
| `getReservationDetail` | query | staff + flag — reservation + guest + nights + payments + audit timeline (foreign IDs read as `null`) |
| `listTurnoverTasks` | query | staff + flag — housekeeping queue joined with reservation + listing |
| `listMaintenanceTickets` | query | staff + flag — maintenance queue (`maintenance_tickets.by_firm_status`) |
| `unblockNights` | mutation | staff + flag + (maintenance OR manage_listings) — clears `blocked`/`maintenance` rows back to available; live holds/reservations are untouchable (`NIGHT_OCCUPIED`); anchored |
| `resolveMaintenanceTicket` | mutation | staff + flag + maintenance — resolution note required, transition-guarded |
| `setConsoleFlag` | mutation | staff; Founder/Admin/property_manager only — audited |

UI (`src/components/shortlet/ShortletWorkspace.tsx`): Overview today-board with
check-in / check-out actions (console gate card with admin enable button when
the flag is off), Bookings detail panel (guest / stay / settlement / nights /
audit timeline), Operations queues (turnover Complete, ticket Resolve, release
blocked nights). All primitives-only (ADR-0004 ratchet held at 2118).

## Defects found and fixed in this slice (each with a regression test)

| ID | Defect | Fix |
| --- | --- | --- |
| D1 | **Cross-firm portal revoke** — `shortletPortal.revokePortalToken` did NOT verify the reservation belonged to the caller's firm; any Shortlet staff member could revoke another firm's guest portal tokens given a reservationId (IDs are public) | Ownership check added, same convention/message as `issuePortalToken`; regression test + live probe L2 |
| D2 | **Turnover board misattribution** — `shortletOps.getTurnoverBoard.openTasks` showed the firm-wide pending count on EVERY listing card | Tasks attributed per listing via `task.shortletReservationId → reservation.listingId`; regression test |
| D3 | **Guest ID leaked as a name** — `shortletReports.getShortletOverview` returned `guestName: String(r.guestId)` (internal ID mislabeled as a name) | Real guest name resolved from `shortlet_guests` (name → email → null); regression test |
| D4 | **Stranded blocked nights** — `blockNights` had no inverse; blocked/maintenance nights could never return to availability, permanently removing inventory | `shortletConsole.unblockNights` clears blocked/maintenance rows only (never held/reserved/confirmed), anchored + audited; regression test + live probes L3 |

## Tenant-isolation register (`tests/unit/shortletTenantIsolation.test.ts`)

Every staff-facing query and mutation across ALL Shortlet modules is called
with firm B's session and firm A's resource IDs and must reject / return
firm-A-free results / leave firm A's rows untouched:

- `shortletListings`: getListing, getListings, updateListing, setListingStatus, blockNights (+ createListing firm-scoped writes)
- `shortletHolds`: createHold (G4 regression kept), releaseHold
- `shortletReservations`: getReservations, reserveFromHold, createManualReservation, confirmReservation, cancelReservation, checkIn, checkOut, closeReservation
- `shortletAvailability`: getAvailability, getFirmCalendar
- `shortletOps`: getTurnoverBoard, completeTurnover, setStaffRole
- `shortletReports`: getShortletOverview, getPeriodReport
- `shortletPayments`: getReservationPayments, recordManualPayment, recordManualRefund
- `shortletPortal`: issuePortalToken, revokePortalToken (D1 regression)
- `shortletGuests`: upsertGuest (firm-scoped writes), getGuests
- `shortletServices`: upsertServiceItem (item + listing forms), getServiceItems, requestService, decideServiceRequest, getServiceRequests
- `shortletStatements`: createOwnerContract (firm-scoped writes), getOwnerContracts, generateOwnerStatement, issueOwnerStatement, addStatementCorrection, markStatementPaid, getOwnerStatements
- `shortletConsole`: all 8 functions — flag fail-closed, cross-firm not-found, capability matrix (housekeeping / reservation_manager cannot unblock, resolve or toggle; reads allowed with the flag), flag toggles stay caller-firm scoped
- Non-Shortlet workspaces rejected at the guard (`SHORTLET_WORKSPACE_REQUIRED`)

16 tests, all green as part of the full suite.

## Verification evidence

| Gate | Command | Result |
| --- | --- | --- |
| Convex push (dev) | `npx convex dev --once` via `CONVEX_SELF_HOSTED_URL`/`CONVEX_SELF_HOSTED_ADMIN_KEY` | PASS — functions ready on `atrium-shortlet-dev`; one real fix during push (the `tasks` index is named `by_status`, not `by_firm_status`) |
| Type-check | `npx tsc --noEmit` | PASS — 0 errors (after fixing 10 strict-mode findings in the new test) |
| Unit suite | `npx vitest run tests/unit` | PASS — 394 files / 7,593 tests (was 7,570; +16 isolation + console tests) |
| UI ratchet | `node scripts/check-ui-primitives.mjs` | PASS — 2118 == baseline (zero raw-element growth) |
| Lint (new/changed) | `npx eslint convex/shortletConsole.ts convex/shortletOps.ts convex/shortletPortal.ts convex/shortletReports.ts src/components/shortlet/ShortletWorkspace.tsx tests/unit/shortletTenantIsolation.test.ts` | PASS — 0 problems |
| Live console probes | `scripts/slice2/slice2_live_probes.mjs` (repo-external harness, deployed functions only) | **13/13 PASS** — `evidence/slice2-live-probes-13of13.log` |
| G4 integrity re-run | `scripts/g4/g4_integrity_probes.mjs` | **8/8 PASS** post-slice — `evidence/integrity-probes-8of8-postslice2.log` |

Live probe highlights: `myFunctions:ping` ok on the same deployment; console
reads fail closed without the flag; with firm B's flag ON, firm A's reservation
still reads as not-found; firm B cannot revoke (D1) or unblock (D4) firm A's
resources; owner paths work; A/B listing sets disjoint; firm-scoped writes land
in the caller firm only.

## Guardrails honoured

- No merge to `main`; production/legacy/staging deployments untouched; no cloud
  login used (self-hosted dev only).
- Public booking flag + payments domain remain OFF; no Paystack surface, no
  approved payment flow anywhere in the console.
- `.env.local` (gitignored) was restored to the production wiring
  (`https://grand-starfish-982.convex.cloud`) after the dev push rewrote it —
  this matters because the test suite's convexEnv guard fails on non-production
  URLs; the restored value is required for a green suite.
- Generated Convex agent files (`CLAUDE.md`, the `AGENTS.md` append block) were
  removed/reverted before committing.

## Known caveats (recorded honestly)

- The console flag ships OFF for every workspace; operators opt in per firm.
- `getTodayBoard` uses the Lagos fixed offset (+1) like the rest of the product
  (documented property-timezone policy).
- Cloud-cron verification of `shortletExpireHolds` (G4 caveat) remains pending
  the same one-click device authorisation recorded in STAGE1-DELIVERY.md; the
  slice does not change cron behaviour.
