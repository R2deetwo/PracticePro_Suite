# Atrium E2E Programme — Implementation & Status (2026-12-24)

**Deliverable for:** `ATRIUM_E2E_MASTER_TEST_BRIEF.md` (owner master brief) + `VEGA_E2E_DRAFT_NOT_RUN.md` (Vega draft, explicitly not executed).
**Repo snapshot:** branch `main`, implemented on top of the procedural-bundle commit (`5cb2f26f`).
**Honest status line: IMPLEMENTED + EXECUTED + PUSHED + PRODUCTION-DEPLOYED + CI-DISPATCHED. Suites A–J ran FOR REAL against the sanctioned isolated staging deployment (`dev:sincere-avocet-927`) in four rounds (r4→r7) AND, on 2026-12-24, in GitHub Actions itself (`atrium-20261224-ci2`: **70 executed / 70 passed / 0 failed / 5 explicitly-gated fixmes (75 total)** — identical to the sandbox r7 result from a second independent execution environment, with the fail-closed guard proven by dispatch #1's refusal). Three owner-register product defects (D7 cross-firm assignment, D9 resolution-note enforcement, F3/D8 unit-level estate-directory residency) are FIXED at the product layer with regression coverage, plus the C11 fail-closed hydration gate, a broken storage-download route, and D10 (signup rate-limit check vacuous in action context — surfaced by the CI round, fixed with regression coverage). The `git push origin main` blocker is CLEARED: commit `27661a71` is pushed and the `production-deploy.yml` pipeline ran GREEN on it — Convex backend (`grand-starfish-982`), Vercel frontend (version.json reports `27661a71`) and the Cloudflare mirror all verified live at the actual SHA, so the safe fixes reach production VIA THE NORMAL PIPELINE. The five Atrium CI secrets are SET at repository level and the dispatch-only workflow is now self-contained (runner-built staging frontend). Vega was NOT executed (draft preserved NOT-RUN; its npm script refuses by design). Full evidence: `2026-12-24-atrium-e2e-execution-report.md`, `2026-12-24-atrium-defect-register.md`, `2026-12-24-atrium-staging-readiness.md`.**

---

## 1. What was built

### 1.1 Fail-closed Atrium Playwright configuration
- `playwright.atrium.config.ts` — dedicated config; **throws before any browser launches** unless `ATRIUM_E2E_ENV=staging`, an approved `ATRIUM_E2E_BASE_URL` (https, not a production origin, not the public Vega URL, allowlist-honouring) and the staging seed anchors are present.
- `tests/e2e/atrium/lib/guards.ts` — the pure guard logic (denylist `FORBIDDEN_ORIGINS`, allowlist, https, seed-endpoint forbidden-host check). Unit-tested in `tests/unit/atriumE2eGuards.test.ts` (runs in this repo's vitest suite — real, executed evidence).
- The same guard is invoked **inside the seed helper** (`global-setup.ts` → `QaClient`) — brief §3.1 requires the check in the configuration AND the seed/reset helper.
- Two projects: `atrium-staging` (mutating) and `atrium-readonly` (read-only smoke, same approved origin only).

### 1.2 QA evidence ledger (brief §6) — `convex/qaTestHarness.ts`
- New schema tables `qa_test_runs` + `qa_interaction_events` (run records per brief §6.1; interaction events per §6.2 with actor/lens/page/control/eventType/result/disposition).
- HTTP surface (registered in `convex/http.ts`): `POST /qa/seed`, `POST /qa/runs`, `POST /qa/events`, `POST /qa/runs/:runId/finalize`, `GET /qa/run/:runId`, `POST /qa/reset` + OPTIONS preflights per the repo's house pattern.
- **Safety contract:** every route refuses unless header `x-qa-seed-key` equals the `QA_SEED_KEY` Convex setting; `QA_SEED_KEY` must exist ONLY on the staging deployment (unset ⇒ refuse everything); `QA_HARNESS_DISABLED=true` kills the harness entirely. Never set `QA_SEED_KEY` on production.

### 1.3 Deterministic, idempotent seed (brief §3.3, §5)
Full fixture estate, keyed by `runId` (re-running the same runId reuses records; nothing duplicates):
- Firm A + Firm B (`ARTIUM_E2E_FIRM_A_<runId>` / `ARTIUM_E2E_FIRM_B_<runId>`, product `atrium`, Enterprise plan, community features on, VMS capability on for Firm A).
- Estates A1 (2 units, SentryPass ENABLED), A2 (1 unit, SentryPass DISABLED at property level, management-only tenancy), B1 (Firm B, 1 unit).
- Residents R1/R2 (different units in A1), R3 (A2), R4 (B1) — real `Tenant` accounts with hashed synthetic passwords (`.atrium-e2e.test` emails, `+23480100000N` reserved test phones).
- Staff: Admin (fixture owner) + PM/FM/CSO operators — **real staff roles with `operationalRole` lenses**, exactly per brief §3.4 (no fictitious enum values).
- Operational contacts for PM/FM/CSO/Maintenance Lead (published) and Gatehouse (UNpublished) with `operationalEstateId` + `showInResidentDirectory`.
- Vendor contact (company) + service-provider directory rows (2 active, different categories; 1 inactive).
- Service charges in UNPAID / PARTIALLY_PAID / PAID_FULLY; maintenance tickets in all five lifecycle states; notices (normal/urgent+pinned/expiring/estate-scoped-A2); amenities (approval-required / auto-approved / inactive); bulletins; portal settings; Sentry estate settings (walk-in allowed vs disabled).
- Reset = quarantine, never deletion: `/qa/reset` voids the run's ledger rows and receipts with a `qa-reset:<runId>` reason (brief §5.5).

### 1.4 Suites A–J (brief §4) — `tests/e2e/atrium/`
| Suite | File | Executable now | Explicit markers |
|---|---|---|---|
| A global interaction | `A-global-interaction.spec.ts` | workspace/no-Vega-screens, login negatives, session revocation (backend-verified), console-error sweep, mobile overflow | — |
| B provisioning | `B-provisioning.spec.ts` | resident invite → password setup → real portal login; verify/revoke/malformed tokens; invalid portalType rejected; unauthenticated invite refused | staff-invite flow `NEEDS_PRODUCT_DECISION` (not found in code audit) |
| C PM lens | `C-pm-lens.spec.ts` | lens self-service + read-back via `getEstateOpsOverview`; invalid lens cleared; cadence tick/untick reload-safe (real UI accessible names); notice estate-scope (backend); resident cannot publish notices; cross-firm estate read denied | management-only rent UI `PENDING SELECTOR`; PM/FM/CSO RBAC `NEEDS_PRODUCT_DECISION` |
| D FM lens + maintenance | `D-fm-lens.spec.ts` | FM lens; cadence tick; queue reflects all five seeded states; **cross-firm ticket mutation denied at backend**; full status lifecycle with resolution; staff reply delivered to the resident conversation | resolve-without-note asserted-intended (KNOWN-DEFECT, §2.2); inspections `NOT_IMPLEMENTED`; vendor handoff `NEEDS_PRODUCT_DECISION` |
| E CSO lens + SentryPass | `E-cso-lens.spec.ts` | CSO lens; **full gatehouse journey** (provision → PIN login → resident code → verify → check-in → check-out); wrong-estate hard reject; revoked-code reject; PIN rotation (old fails, new works); cross-firm gate-log denial | disabled-estate mint asserted fail-closed (defect-candidate); walk-in + staff passes `PENDING ARG CONFIRMATION` |
| F resident core | `F-resident-core.spec.ts` | portal login → own data; directory public-field projection (unpublished gatehouse absent; no notes/KYC leakage); notices priority/pin; ledger service-charge states; **ledger clamp = no cross-resident leak**; staff-session-on-portal-endpoint rejection | unit-level directory residency asserted-intended (KNOWN-DEFECT, §2.2) |
| G vendor | `G-vendor.spec.ts` | provider publish → resident-visible → deactivation → gone; **vendor email cannot sign in** (login probe through real `verifyLogin`); resident cannot forge providers | vendor portal `NOT_IMPLEMENTED / OWNER_DECISION` (full scope proposal in brief §4.G) |
| H cross-role | `H-cross-role.spec.ts` | H1 resident↔staff loop with REAL portal UI verification (R1 sees reply; R2 sees nothing); H2 real storage upload → proof → approval → ledger; idempotent replay; H3 amenity pending→approved + capacity conflict; H4 bulletin scope; H9 lens continuity (FM tick visible in PM's state) | — |
| I security/negative | `I-security-negative.spec.ts` | unauthenticated rejection; invalid bearer + email-override ignored; portal↔staff boundary both directions; submitter-identity cancel guard; community admin gate; cross-firm queue denial | MIME/size contract + rate-limit burn `PENDING` (documented) |
| J inventory | `J-interaction-inventory.spec.ts` + `readonly/atrium-public-smoke.spec.ts` | crawls staff views + portal tabs, records EVERY visible control with disposition into `qa_interaction_events`, flags contentless tabs `NOT_APPLICABLE_TO_ATRIUM` | full no-op-button audit completes on first staging run |

### 1.5 Evidence flow (brief §6)
`npm run test:e2e:atrium` → global setup seeds + registers the run → every suite writes interaction events (pre-redacted inputs; no passwords/tokens/cookies/OTPs ever persisted) → `npm run test:e2e:atrium:finalize` reads the Playwright JSON report and finalizes `qa_test_runs` with totals + summary → `npm run test:e2e:atrium:export` writes owner-facing JSON+CSV of the ledger → Playwright HTML report + traces/videos in `playwright-report/atrium` (30-day artifact retention in CI).

### 1.6 Woosh discipline (brief §2.5, §6.4)
No Woosh API was called, no mailbox created, and nothing claims Woosh ingestion. The QA ledger lives in the product's own Convex deployment (`qa_*` tables). Woosh remains the gatehouse-credential inbox capability it actually is; gatehouse Woosh delivery status is asserted only where the product already records it.

---

## 2. Defects and owner decisions the programme surfaces (evidence-first, not hidden)

> 2026-12-24 EXECUTION UPDATE: items 1–3 below are now **FIXED** (product layer, regression-covered — see `2026-12-24-atrium-defect-register.md` for the full register including the C11 hydration gate, the storage-download fix and the r4→r7 failure triage). Items in §4 of that register remain the owner-gated set.

1. **KNOWN-DEFECT (D9):** `updateMaintenanceTicketStatus` accepts `status="resolved"` with no resolution note. Test asserts the intended validation → will fail on first staging run until the guard is added. → **FIXED** (`assertResolutionNotePresent` server-side on both ticket paths).
2. **KNOWN-DEFECT (F3/D7):** the resident directory's residency check is property-level only (`portals.ts:8357`) — a unit-level resident of the SAME estate is denied their estate directory. → **FIXED** (three-representation residency check, property-scoped, ended tenancies denied).
3. **KNOWN-DEFECT-CANDIDATE (D7):** `assignedTo` on maintenance tickets is not validated against the ticket's firm. → **FIXED** (`assertValidAssignee` on all three assignment paths, record-firm scope, portal-account rejection, security-event logging).
4. **NEEDS_PRODUCT_DECISION:** staff invitation flow — **RESOLVED 2026-12-24**: the flow exists (admin invite code → colleague signup → emailed code → verify → joinFirm as `Pending`); B3b now executes the whole chain for real. Vendor portal scope, PM/FM/CSO server-side RBAC, upload MIME/size server-side enforcement, and server-side rate-limit hardening scope remain the owner-gated set (I12's lockout contract is EXECUTED; I10's missing server-side upload enforcement is the owner decision).
5. Every `test.fixme` in the suite carries its reason string — nothing is silently skipped. Final count: **5 gated cases** (C-NEEDS-DECISION, D12, D13, G-REPORT, I10), each with its consequence recorded in the execution report §4.

## 3. Vega draft — addressed per its own terms
- Draft preserved verbatim at `docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md`.
- Scaffold: `tests/e2e/vega-draft/vega-draft.spec.ts` — every case `test.fixme`; discovered by NO config (default config `testIgnore`, Atrium config testDir, draft config throws at load unless `VEGA_E2E_ENV=staging` AND `VEGA_E2E_DRAFT_APPROVAL=owner-approved`).
- `npm run test:e2e:vega:draft` refuses by design (exit 3 with the pointer to the doc). No CI workflow references Vega execution. **No Vega test was run in producing this work.**

## 4. What is verified vs what is pending

| Verified here (executed) | Pending staging execution |
|---|---|
| Guard unit tests (vitest) incl. production-origin refusal | ~~All A–J suites against a real Atrium staging deployment~~ **DONE — r7: 70/75 executed green, 0 failed, 5 gated** |
| TypeScript: root + convex `tsc --noEmit` 0 errors | ~~J-suite full inventory crawl results~~ **DONE — path-route crawl, 4 views inventoried** |
| Fail-closed demo: `playwright test --config=playwright.atrium.config.ts --list` throws without env | ~~First-staging-run defect confirmations (§2)~~ **DONE — D7/D9/F3 confirmed then FIXED and re-verified** |
| eslint on all new files | ~~CI dispatch (requires the five staging secrets)~~ **DONE 2026-12-24 — secrets verified absent → set at repository level; workflow made self-contained (runner-built staging frontend); dispatch #1 refused fail-closed (evidence), dispatch #2 ran A–J green 70/0/5; push blocker cleared, production-deploy.yml green at `27661a71`** |
| Harness contract: key-gated routes, idempotent seed keys, quarantine-only reset | |
| **NEW 2026-12-24:** four real staging rounds (r4→r7); production backend deploy of the fixes; production `/qa/*` refusal probe | |
| **NEW 2026-12-24 (completion round):** merge-tree full vitest (8384 pass, T8 caught-and-fixed); push `cf17eb73..27661a71`; `production-deploy.yml` green at the actual SHA (backend+frontend+mirror, live-verified); CI dispatch executed — ci2 `70/0/5` identical to r7; D10 surfaced by CI and fixed with regressions | |

## 5. How to run (staging only)

```bash
export ATRIUM_E2E_ENV=staging
export ATRIUM_E2E_BASE_URL=<approved staging origin>
export ATRIUM_E2E_CONVEX_URL=<staging convex deployment>   # hosts the QA harness
export ATRIUM_E2E_QA_KEY=<QA_SEED_KEY set on that staging deployment>
export ATRIUM_E2E_TEST_PASSWORD=<synthetic credential>
export ATRIUM_E2E_FIRM_A_ID=firm-a
export ATRIUM_E2E_FIRM_B_ID=firm-b
npm ci && npx playwright install --with-deps chromium
npm run deploy:staging          # ship convex/qaTestHarness.ts + schema to STAGING only
npm run test:e2e:atrium
npm run test:e2e:atrium:finalize
npm run test:e2e:atrium:export
npm run test:e2e:atrium:report
```
Or dispatch `.github/workflows/atrium-e2e.yml` with the repository secrets configured.
