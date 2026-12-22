# Slice 2 release record — integration and production deployment (2026-12-22)

Branch basis: `feature/atrium-shortlet-stage1` (5522314..5f7ec38) integrated into
`main`. Deployment targets (per `docs/ops/ENVIRONMENTS.md` and the production-first
policy): frontend Vercel `practice-pro-vega.vercel.app`; backend Convex
`grand-starfish-982` (code-only pushes; data untouched). The free-plan-disabled
legacy deployment (`gregarious-malamute-537`), the data-plane-disabled staging
(`shiny-echidna-432`) and the local dev backend (`atrium-shortlet-dev`) were NOT
deployment targets.

## Integration

| Step | Result |
| --- | --- |
| Merge commit | `aa688b8` — `merge(shortlet): integrate Slice 2 — staff operations console into main` (fast-forward content onto concurrent main `21abb99`; no history rewrite, no force) |
| Conflicts | Exactly 2, both EOF-append class, resolved keeping BOTH sides: `convex/schema.ts` (main's `email_deliveries` + `legacy_migration_refs`; branch's 16 `shortlet_*` tables + optional `shortletRole`/`shortletReservationId` reference fields — zero existing column made required) and `worklog.md` (both entries kept) |
| Concurrent work preserved | Email architecture (5e51265), legacy migration executor (57959c3), commercial reset (865f588), Westsyde rent pin (15009e7), dep-sec fixes (a0fcf2f) — all untouched in the merge |
| Local gates on the merge | Convex tsc 0 · root tsc 0 · full vitest 407 files / 7,762 tests green · UI-primitives ratchet 2118 == baseline · identity audit PASS |
| CI catch (real defect, fixed) | The `Tests` workflow's design-token gate FAILED on `aa688b8`: 97 `gray-*` occurrences in the three Shortlet UI files (the Tailwind key is deleted — those classes rendered NO CSS) and +6 arbitrary `text-[Npx]`. Fixed on main as `b779ca8` (light-context → `slate-*`, dark variants → `zinc-*`, `text-[10px]`→`text-2xs`, `text-[11px]`→`text-xs`); gate now gray=0, textPx=72 (baseline), suite green. The fix was produced concurrently by a parallel session; a byte-equivalent local duplicate was skipped during rebase — no double commit, no overwrite. |

Integrated tip deployed to production: **`b779ca8`**.

## Backend deployment (Convex `grand-starfish-982` — code only, zero data change)

- 12:39:17Z — pushed from the merged tree via the custody deploy key
  (`npx convex dev --once`; the deployment name was asserted from the key BEFORE
  the push and re-verified in the push output). Push output: ALL `shortlet_*`
  tables/indexes ADDITIVE (`[+]`), **zero deletions**, `shortletExpireHolds` cron
  included; functions ready in 33.76s. `convex/_generated/api.d.ts` regen noise
  restored to the committed version afterwards (precedent §6.1).
- The authoritative pipeline's own backend step was SKIPPED LOUDLY in run
  51060714153 (`CONVEX_CONTINUATION_DEPLOY_KEY` GitHub secret still absent —
  owner one-time action). This did NOT leave the backend behind: the convex/ tree
  is byte-identical between `aa688b8` and `b779ca8` (the two later commits touch
  only workflows/docs and frontend class names), so the custody push already made
  the integrated backend live. The secret remains a standing follow-up so future
  backend changes deploy through the pipeline itself.

## Production verification (labelled honestly per surface)

**Production frontend** (`https://practice-pro-vega.vercel.app`, sha `b779ca83`):

- Pipeline verify step (run 51060714153): `version.json` → status=healthy,
  sha=b779ca83, backend=grand-starfish-982 — asserted live.
- Independent re-probe (12:52Z): `version.json` → `sha b779ca83…`, `backend
  grand-starfish-982`, `status healthy`, builtAt 12:49:26Z, apkVersion 1.0.1148.
- Landing AI smoke (pipeline): `source=ai` — the live AI answered through the
  production backend (existing Atrium functionality intact).

**Production backend** (`https://grand-starfish-982.convex.cloud`):

- `myFunctions:ping` → `{"ok":true}` (pipeline probe + independent re-probe
  12:53:48Z).
- Shortlet function-set live and guarded (independent probes, 12:54Z):
  - `shortletConsole:getConsoleAccess` unauthenticated → structured
    `Unauthenticated: a verified session is required` (console deployed,
    fail-closed at the firm/staff guard — flag state untouched: OFF).
  - `shortletPublicBooking:getPublicListing` (absent slug) → structured
    `PAGE_NOT_FOUND` (public booking surface deployed but inert; NO payment flow
    exposed).
  - `shortletReservations:getReservations` unauthenticated → firm-guard
    rejection (reservation/guest data protected).
  - `shortletPayments:getReservationPayments` (bogus id) → validator rejection
    naming `shortlet_payments` (payments domain deployed, no charge path).
- Cross-firm isolation on production: verified as the fail-closed property above
  (no unauthenticated reach into any shortlet module). The 16-test cross-firm
  register and the 13/13 + 8/8 live probes are unit/dev-surface evidence — NOT
  claimed as production data-plane evidence: no test firms or records were
  created in production (no junk data in the live system).

## Feature flags after release

| Flag | State | Enforcement |
| --- | --- | --- |
| `shortletStaffConsole` | OFF for every firm (no rows) | fail-closed; Founder/Admin per-firm opt-in via audited toggle |
| Public booking | OFF | `PAGE_NOT_FOUND` probe live-verified |
| Payments | OFF | provider adapter interface only; `operator_manual` label unchanged |

Gates unchanged: G4 PASS (executed); G1, G2, G3, G5, G6 remain NOT MET (business
evidence, not engineering) and continue to block any flag ACTIVATION — deployment
of flag-OFF code is the "safe internal work" the register's own rule permits.

## Observed follow-ups (recorded, not silently ignored)

1. `CONVEX_CONTINUATION_DEPLOY_KEY` GitHub secret absent — pipeline backend step
   skips loudly per design; owner one-time action to restore the single-path
   backend deploy.
2. Cloudflare mirror job in run 51060714153 concluded failure ("API token not
   usable") — best-effort redundancy per the pipeline doc; production truth was
   verified independently of it. The audit doc says the mirror should SKIP
   loudly rather than fail the job — reconcile the exit-code semantics with the
   doc (mirror only; production unaffected).
3. Cloud-cron verification of `shortletExpireHolds` on cloud still pending the
   recorded ~2-minute owner device-auth step (non-blocking while booking is OFF).

## Independent re-verification (2026-12-22 19:26–19:30Z, separate session)

Re-run of every production probe from a clean clone of `main` @ `8c3982e` (records
not trusted; evidence reproduced):

- **Frontend** `https://practice-pro-vega.vercel.app/version.json` → sha
  `c4db00f480…` (main tip minus the trailing version-bump-only commit), branch
  `main`, backend `grand-starfish-982`, status `healthy`, built
  2026-12-22T16:45:49Z.
- **Backend** `myFunctions:ping` → `{"ok":true}` (19:26:08Z).
- **Console** `shortletConsole:getConsoleAccess` unauthenticated → structured
  `Unauthenticated` at `requireFirmUser`/`requireShortletStaff` — fail-closed.
- **Public booking** `shortletPublicBooking:getPublicListing` (absent slug) →
  `PAGE_NOT_FOUND` — inert, no payment flow exposed.
- **Reservations** `shortletReservations:getReservations` unauthenticated →
  firm-guard rejection — reservation/guest data protected.
- **Payments** `shortletPayments:getReservationPayments` (bogus id) →
  `ArgumentValidationError` on `v.id("shortlet_reservations")` — payments domain
  deployed, no charge path reachable.
- **CI on `c4db00f4`** (main): Deploy to Production **#276 SUCCESS**, Tests
  **#915 SUCCESS**, E2E smoke **#475 SUCCESS**, CodeQL **#480 SUCCESS**, Deploy to
  Staging **#708 SUCCESS**. Build Android APK **#1614 FAILED** — root cause
  extracted from the job log: Maven Central returned **HTTP 429 (Too Many
  Requests)** downloading `error_prone_annotations-2.15.0.jar` (and a second
  artifact) during `generateReleaseLint*Model` — transient runner-side rate
  limiting, NOT a code regression (runs #1608–#1613 all succeeded after the
  Shortlet merge; the same jar resolves on retry). APK packaging lane only; web
  production targets unaffected.

Conclusion: Slice 2 remains production-deployed, fail-closed and verified.
Follow-ups 1–3 above remain open and unchanged by this re-verification.
