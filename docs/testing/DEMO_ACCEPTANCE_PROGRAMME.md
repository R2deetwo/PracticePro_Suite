# Demo Acceptance Programme — Operating Guide
**PracticePro Systems Ltd. · 2026-12-25 (Master Remediation Programme, Phases 4 + 7)**

This document is the operating manual for the PERMANENT demo + acceptance
infrastructure delivered this round. It exists so that no future audit or
release is ever blocked on missing demonstration accounts again (the
owner's directive: "Do not allow this deficiency to recur").

## 1. The three surfaces

| Surface | What it is | Where |
|---|---|---|
| **Provisioning system** | Idempotent provisioning/repair of the three demo organisations + the Atrium add-on fixture, all identities, sample data, gatehouse shift + station PINs | `convex/demoProvisioning.ts` · owner entry: `.github/workflows/demo-provision.yml` (workflow_dispatch, confirm=PROVISION) or Founder App → Demo Environments |
| **Founder control room** | Live register (no plaintext secrets), provision/repair button, per-identity password resets, per-station PIN resets, CSO OTP test inbox — one-time secrets render once | Founder App → Demo Environments panel (`src/components/founder/DemoEnvironmentsPanel.tsx`) |
| **Acceptance suites** | Fail-closed Playwright suites running against the DEPLOYED app with demo credentials | `playwright.demo.config.ts` + `tests/e2e/demo/` · owner entry: `.github/workflows/demo-acceptance.yml` |

## 2. Standing up the environment (one time, then repeatable)

1. Deploy the remediation (the pipeline gates + deploys on push to `main`).
2. Actions → **Demo Environment Provisioning** → Run → type `PROVISION`.
   Idempotent: re-runs repair; never duplicates; never rotates existing
   credentials; emits NO secrets (public repo — logs are public).
3. Founder App → **Demo Environments** → Provision/Repair: any NEWLY created
   identities' one-time passwords appear in the amber panel — copy them into
   your password manager now. (Existing logins are never rotated.)
4. Store the credentials you will test with as repository **secrets**:
   `DEMO_ACCEPTANCE_BASE_URL`, `DEMO_ATRIUM_OWNER_EMAIL/_PASSWORD`,
   `DEMO_VEGA_PARALEGAL_EMAIL/_PASSWORD`, `DEMO_SENTRY_CSO_EMAIL`.
5. Actions → **Demo Acceptance Suite** → Run. Evidence lands in the run
   artifacts (JSON + HTML report + traces on failure).

## 3. The demo organisations and what each proves

- **`[DEMO] Grandview Gardens Estate`** (Atrium, Enterprise): Estate Owner,
  PM/FM/CSO lenses, TEN residents covering the audit's required profiles —
  fully paid · partially paid · overdue · no issues · active maintenance ·
  resolved complaint · service-charge-only (management-only block: rent
  workflows hidden) · notice recipient · new lease · long tenure. Proves
  money consistency (charges mirror tenancy states), role restrictions, and
  the rent/service-charge distinction.
- **`DEMO · Adewale & Ogunleye LP`** (Vega, Growth): Managing Partner,
  Associate, Paralegal; litigation + tenancy matters; court date; invoice.
  The RESTRICTED private matter (`isPrivate` + `assignedUsers`) is visible
  to the partner + associate ONLY — the paralegal denial is enforced by the
  same `matterVisibility` machinery that serves customer firms, pinned by
  `tests/unit/privateMatterVisibility.test.ts`.
- **`DEMO · Iron Gate Estate Security`** (Sentry standalone, Core): Org
  Admin, CSO (OTP login), Gatehouse shift identity (quick-login link).
  Canonical S-DEC-4 30-day trial — the SAME entitlement blob a real signup
  writes; no second trial mechanism exists. Main Gate (DEMO) station PIN
  (sha256 salted; rotated instantly via the founder app).
- **`[DEMO] Harbour Point Court (Sentry add-on)`** (Atrium + VMS add-on,
  active): proves the add-on path as a SEPARATE scenario from standalone.

## 4. The demo OTP test inbox (WP14B)

The CSO OTP for demo contacts rides the CANONICAL `requestCsoOtp` machinery
(hashing, 10-minute TTL, single-use verification, 3/hour rate limit) and is
ALSO mirrored into `demo_otp_handoffs` when — and only when — the contact
belongs to a demo organisation. Read it from the founder panel. Real
customer OTPs never enter the sink; the sink can never mint or reset a
session (it is a read-only mirror, not an alternate door).

## 5. Rules the infrastructure enforces (do not weaken)

- Provisioning NEVER seeds into a customer organisation (demo markers +
  stable demo names only) and NEVER mass-converts existing rows.
- Plaintext credentials/OTP codes exist exactly once: in a founder-gated
  response. Not in source, not in logs, not in artifacts, not in the repo.
- Reset entry points REFUSE non-demo targets (`.pp-suite.test` scoping).
- The acceptance config fails closed without the sanctioned environment.
- A blocked test is recorded as blocked — never converted to passed.

## 6. Evidence ledger contract

Every test row (harness-recorded) carries: test ID · product · role ·
workflow · expected · actual · pass/fail/blocked · evidence reference ·
commit/deployed SHA. Schemas: `qa_test_runs` + `qa_interaction_events`
(Atrium staging suite), `demo-acceptance` run artifacts (demo suite).
