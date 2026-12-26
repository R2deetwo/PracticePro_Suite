# Engineering Backlog Recovery — Unfinished-Work Register & Recovery Roadmap

**Date:** 2026-12-20 · **Repo state:** `main` @ `098a65a2` (clean, in sync with `origin/main`) · **Method:** read-only audit of git history, worklogs, audit/evidence docs, deferral registers, tests and gates. No production change, no dependency change, no destructive repair.

**Headline:** every workstream has either a working implementation or an explicit approval gate. There is no evidence of abandoned work that was silently dropped; the risk is *unrecorded* completion (device acceptance, production reconciliation, one missing round report) rather than lost code.

---

## 1. Consolidated unfinished-work register

Status legend: **C** COMPLETE · **PC** PARTIALLY COMPLETE · **AFA** AWAITING FOUNDER APPROVAL · **BL** BLOCKED · **NS** NOT STARTED · **NV** NEEDS VERIFICATION.

| # | Workstream | Original objective | Last activity | Completed work | Outstanding work | Blocker | Pri | Recommended action | Evidence | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| A-S1 | Skills upgrade Phases 0–3 | Golden fixtures + probe (P0), matching engine (P1), eval harness (P2), trigger upgrades + document_qa evals (P3) | `ce95803b` (2026-12-20) | `tests/agent-system/fixtures/skillActivation.golden.json`, `scripts/skill-probe.ts`, `inferTaskTypesFromText`, `skillEval.ts`, ARIA boundary; probe **31 pass / 23 fail** | The 23 fails are the fixtures whose skills are not built yet (Phase 4) + G11 (DEF-001) | Phase 4 skills not authored | P1 | Build Phase 4 skills, then re-run probe | `ce95803b`, `d0a4d75a`, `5f96d756`, `e1d2e462` | PC |
| A-S2 | Skills Phase 4 — six catalogue skills | written_address, motions_and_applications, contract_review, judgment_enforcement, legal_research, portfolio_intelligence | none | — | All six skills absent from `src/agent-system/skillCatalogue.ts` | Authoring not started; DEF-002 constrains QC profiles | P1 | Author the six skills against the six real QC profiles only | `docs/skills-upgrade/DEFERRED.md` DEF-002 | NS |
| A-S3 | Skills Phase 5 — tenancy tool | `get_tenancy_notice_period` chat tool on the tenancy engine | none | — | Tool + skill-text rewrite; DEF-003 (no ARIA-only gate), DEF-004 (Lagos-only statutes, HIGH legal risk) | Founder/legal decision on statute corpus + gate pattern | P1 | Decide DEF-003 gate pattern and DEF-004 corpus scope; then build | `DEFERRED.md` DEF-003/004; `src/utils/tenancyNoticePeriods.ts` | NS |
| A-S4 | DEF-001 document_qa promotion | Ship document_qa evals; promotion to `tested` is the founder's call | `ce95803b` | Evals shipped (`SKILL_EVAL_SPECS`, `eval:skills` 8/8 green) | Status still `experimental`; fixture G11 still fails by design | Founder decision | P1 | Founder decides promotion after reviewing eval results | `DEFERRED.md` DEF-001 | AFA |
| A-S5 | DEF-002 QC mapping | No per-AST-type QC profiles beyond the six real ones | none | Six profiles exist | Phase 4 skills must reference only real profiles (constrained, no code yet) | — | P2 | Enforce the constraint while authoring Phase 4 | `src/agent-system/qcProfiles.ts` | BL |
| B-S1 | Sentry Phase 0 — audit | Discovery audit + S-DEC register | `7cadea33` | Audit, §7–§16, S-DEC-1..9 | — | — | — | — | `docs/audits/2026-12-20-sentry-standalone-productisation-audit.md` | C |
| B-S2 | Sentry Phase 1 — standalone architecture | `sentry` vocabulary, signup/onboarding, admin extraction, brand record | `3e1a70bd`, evidence `ec796238` | All four S-DEC-1 items; 26 test pins | — | — | — | `docs/audits/2026-12-20-sentry-phase1-evidence.md` | C |
| B-S3 | Sentry Phase 2 — functional completion | Host directory, admin authorisation + walk-in, gates-as-objects, component tests | `51629aff` | `convex/sentryDirectory.ts`, `issueVisitorPass`, `recordWalkInVisitor`, SENTRY_LIMITS + capacity codes, 125 tests | — | — | — | `docs/audits/2026-12-20-sentry-phase2-evidence.md` | C |
| B-S4 | Sentry Phase 3 — subscription & entitlements | S-ARCH-2/3/4/6 + trial lifecycle + up/downgrade/cancel + usage visibility; bypass must fail | **approved 2026-12-20**; no commit | — | Plan catalogue, precedence in `assertVmsEntitlementCore`, amount-vs-plan validation, trial lifecycle, usage visibility | None — approved | **P0** | Execute Phase 3; STOP with evidence | audit §14-PH3, §12 | NS (authorised) |
| B-S5 | Sentry Phase 4 — commercial site & onboarding | `/visitormanagement` redesign, pricing from catalogue, QR + no-self-service copy fixes, paywall copy (S-DEC-9) | none | — | Landing redesign; `src/sites/sentry/index.tsx:275` QR claim; `SentryLanding.tsx:231` + `ContactSalesDrawer.tsx:60` self-service copy; `SubscriptionSettings.tsx:1454/1487/1504`; false-positive pin `tests/unit/auditRemediation.test.ts` | Gated on Phase 3 (pricing catalogue) | P1 | After Phase 3 evidence: fix claims + redesign, publish only verified capabilities | audit §14-PH4 | BL |
| B-S6 | Sentry Phase 5 — final readiness | Isolation/webhook/gating/offline/lifecycle batteries, device checks, Atrium regression gate, S-DEC-6 webhook fallback, S-DEC-7 NDPA, S-DEC-5 annual figures | none | — | All of the above; `convex/sentryExternalSync.ts:309` global secret fallback still live | Gated on Phase 4 | P2 | Final phase after Phase 4 evidence | audit §14-PH5 | BL |
| C-I1 | Overlay/modal audit P0–P2 + Atrium chunks 3–4 | Overlay inventory + D1–D20 defects; recipient controls; payment inspection | `d68c3179` (2026-12-19) | `escapeStack.ts`, `useOverlayBehavior.ts`, re-tiered overlays, locked recipient compose, service-charge tray | — | — | — | `tests/unit/overlayInteractionAudit.test.ts`, `escapeStack.test.ts`, `zTiers.test.ts` | C |
| C-I2 | Interaction Phase 3 polish | DockedModal shell, record identity, unsaved-form guards, BannerLayer | `f7293e15` | 22 test pins (`phase3InteractionPolish.test.ts`) | — | — | — | worklog 2026-12 entry | C |
| C-I3 | Sub-drawer unification | One SubDrawer primitive for Quick Payment + compose | `eceab391` | `src/overlays/primitives/SubDrawer.tsx` | — | — | — | `tests/unit/unitSubDrawerRound.test.ts` | C |
| C-I4 | Court-order extraction / camera capture | VEGA extraction pipeline; camera capture strip | `4a2ecc4c`, `2a33aa5d` | 33 + 31 tests | — | — | — | `convex/courtOrderExtraction.ts`, `courtOrderCapture.ts` | C |
| C-I5 | Device acceptance (desktop/tablet/Android-PWA) | Manual acceptance of the above | none | — | No manual pass recorded; zero tablet mentions; e2e has no drawer/modal coverage | Owner-side device access | P1 | Owner device pass; add a Playwright drawer/modal spec | `2026-12-16-workspace-round0-audit.md:114,124` | NS |
| C-I6 | Overlay round report | D1–D20 register committed as a round report | none | Contract pins only | D16/D17/D19 untraceable; no STOP-gate doc for that round | Documentation debt | P2 | Recover the register into `docs/audits/` | `overlayInteractionAudit.test.ts:5` | NV |
| D-R1 | Resident identity duplication | Union-merge roster, remove duplicate banner, attention chips, one-click import | `a67ff021`, `82c6b14a`, `cc87f70f` | `getResidentDirectory`, `ResidentProfilePanel`, `residentAttention.ts`, `backfillTenanciesFromUnits` | — | — | — | `tests/unit/residentAttention.test.ts`, `roundEBackfill.test.ts` | C |
| D-R2 | Rent optional / annual rent frequency | `rentManaged` flag, period windows, no-overlap guard; fixes ₦1.4M/yr charged monthly → ₦2.8M | `82c6b14a` | `src/utils/rentManagement.ts`, `tenancies.rentManaged`, `rentPeriodWindowsFor`, `assertNoOverlappingTenancy` | Commit says "NOT promoted — owner authorization required"; no live confirmation of schema + defect closure | Production verification | P1 | Verify `rentManaged` schema live and the statement defect closed on real data | `tests/unit/rentManagementScope.test.ts` (+30) | NV |
| D-R3 | Duplicate tenancy records | Dry-run reconciliation + workflow runner | `4a3c490e`, `8ffaebb4` | `convex/tenancyReconciliation.ts` (dry-run, idempotent, never rewrites money), `convex-tenancy-reconcile.yml` | No record the discover/dry-run/apply was ever run in production | Authorisation + production access | P1 | Run `dryRun:true` first, present results, then request apply approval | `.github/workflows/convex-tenancy-reconcile.yml` | PC |
| D-R4 | Service-charge records/plans | Plans, addons, selections, resolution | `aeec33b6`, `287d8b68` | `service_charge_plans`/`_addons`/`unit_addon_selections`, `planResolution.ts`, 32 tests | — | — | — | promoted `df15ac7d` | C |
| D-R5 | Atrium worklog coverage | Record the Atrium rounds | `82c6b14a`, `4a3c490e`, `8ffaebb4`, `eceab391` | Code + tests | No worklog/docs entries for four commits | Documentation debt | P2 | Add the missing entries | root `worklog.md` gap | PC |
| E-D1 | DraftPro Word ribbon | Word-style ribbon model + UI | `278f88ea`, promoted `bc0fc99f` | `ribbonModel.ts`, `DraftProRibbon.tsx`, 24/24 tests | — | — | — | `tests/unit/draftpro/ribbonWordModel.test.ts` | C |
| E-D2 | DraftPro in-tab + actionable Compare | In-tab launch, Classic fallback, dirty protection, Compare actions | `51629aff` | `workspaceTabHost.ts`, `SplitViewPane`, `useWorkspaceTabs` guards, `DraftProLaunchNotice`, 7 + preview tests | No automated dirty-close assertion; no real-browser tab test; ALOA FAB overlap only source-pinned; no Android/PWA check | Test coverage only | P1 | Add e2e + dirty-close tests; owner device pass | `tests/unit/draftProInTab.test.ts` | PC |
| F-F1 | Receipt issuance + idempotency | Server-minted receipts, idempotency key, lifecycle | `172a1cd1` | `convex/receipts.ts`, `receiptIdentity.ts`, one-transaction issue, `DUPLICATE_RECEIPT` | — | — | — | `receiptIdentity.test.ts` (35), `receiptDelivery.test.ts` (12) | C |
| F-F2 | Duplicate payment-event prevention | Paystack webhook dedupe | `172a1cd1` (R12) | `recordPaystackEvent` idempotent on `eventId`, 200 `duplicate` | — | — | — | `convex/paystack.ts`, `convex/http.ts` | C |
| F-F3 | Payment retry / correction trails | Idempotent settlement, wallet, retainer; append-only audit log | `6fd21550` et al | `financial_audit_log` fenced; wallet/ledger keys; retainer outbox | — | — | — | `convex/wallets.ts`, `retainerBilling.ts` | C |
| F-F4 | Receipt duplication remediation R1–R5 | Correct live duplicate receipts/messages | `172a1cd1` (code fix live) | Detection/audit tooling | **PROPOSED — no financial correction executed**; R1/R2/R4/R5 need authorised review + live `auditDuplicateReceiptIssues` capture | Founder/finance approval | **P0** | Run read-only audit, present R1–R5 with real IDs, get per-item decision | `docs/financial/RECEIPT_DUPLICATION_REMEDIATION.md` | AFA |
| F-F5 | Duplicate-tenancy production repair | Apply reconciliations | `4a3c490e` | Dry-run tooling | Apply never run | Approval | P1 | Same as D-R3 | — | PC |
| G-G1 | Dependabot alerts (10 standing) | Close 1 critical / 1 high / 7 moderate / 1 low | PR #47 open since 2026-12-10 | 6 branches; lockfile already resolves 4 (fast-xml-parser, grpc-js, websocket-driver, capacitor-ios) | Critical/high alert identities unverified; vite 8 major open | Compatibility | P1 | Identify the critical alert in the GitHub UI first; merge only patch-level PRs | package.json, `git branch -r` | PC |
| G-G2 | Vite 5 → 8 (PR #47) | Major dependency upgrade | branch `2c30f78b` | PR open | **Needs compatibility work**: `@vitejs/plugin-react` peer range excludes vite 8; `manualChunks` incl. `vite/preload-helper`; Rolldown chunking; two config files | Compatibility validation | P1 | Spike on a branch: build + full vitest + chunk budget; only then decide | `vite.config.ts`, `vite.admin.config.ts` | BL |
| G-G3 | Patch dependency branches | zod 4.6.7, grpc-js 1.14.7, fast-xml-parser 5.12.1, websocket-driver 0.8.3, capacitor-ios 8.6.3 | existing | Already lockfile-resolved → no action | — | — | P3 | No action; verify with `npm ls` in the dependency round | lockfile | C |

---

## 2. Completed-versus-outstanding phase matrix

| Workstream | P0 | P1 | P2 | P3 | P4 | P5 | Notes |
|---|---|---|---|---|---|---|---|
| Skills / ALOA / ARIA | ✅ `e1d2e462` | ✅ `5f96d756` | ✅ `d0a4d75a` | ✅ `ce95803b` | ⬜ six skills | ⬜ tenancy tool (DEF-003/004) | Probe 31/54; G11 awaits founder |
| Sentry standalone | ✅ `7cadea33` | ✅ `3e1a70bd` | ✅ `51629aff` | 🟡 **approved, not started** | ⬜ gated on P3 | ⬜ gated on P4 | Atrium add-on preserved |
| Interaction/modal audit | ✅ `d68c3179` | ✅ `d68c3179` | ✅ `d68c3179` | ✅ `f7293e15` | ⬜ device acceptance | — | No round report (debt) |
| Atrium residents/property | ✅ `a67ff021` | ✅ `82c6b14a`* | ✅ `aeec33b6` | ✅ `287d8b68` | 🟡 duplicate-tenancy repair | — | *promotion/live state needs verification |
| DraftPro | ✅ `278f88ea` | ✅ `51629aff` | ⬜ acceptance tests | — | — | — | Ribbon complete; do not restart |
| Financial integrity | ✅ `172a1cd1` | ✅ `6fd21550` | ⬜ remediation R1–R5 | — | — | — | Code fixes live; corrections not executed |
| Dependencies/security | ⬜ critical alert triage | ⬜ vite 8 spike | — | — | — | — | Do not auto-merge majors |

---

## 3. Awaiting founder approval (explicit list)

1. **DEF-001 — document_qa promotion to `tested`.** Evals shipped and green; promotion is the founder's call. (Decision, no code needed.)
2. **Receipt duplication remediation R1, R2, R4, R5** (`RECEIPT_DUPLICATION_REMEDIATION.md` — status PROPOSED). Needs a read-only production audit and a per-item decision. R3 requires no action.
3. **Duplicate-tenancy production repair** — dry-run is safe and unrun; *apply* needs authorisation.
4. **Vite 8 merge (PR #47)** — recommend refusing until a compatibility spike passes build + full vitest + chunk budget.
5. **Skills Phase 4 / Phase 5 authorisation** — no STOP-gate document records approval for these two phases; confirm the programme authorisation (or gate it).
6. **DEF-004 statute corpus (Phase 5, HIGH)** — expanding beyond the single encoded Lagos statute is a legal-reviewer + founder decision, never a builder guess.
7. **Sentry Phase 4** — future gate, unlocks only after Phase 3 evidence.

## 4. Prioritised recovery roadmap

| Pri | Phase | Content | Gate at end |
|---|---|---|---|
| P0 | **R1 Sentry Phase 3** (approved) | S-ARCH-2 catalogue (no publication), S-ARCH-3 precedence (plan > add-on > trial > founder), S-ARCH-4 completion, S-ARCH-6 amount-vs-plan validation + plan allow-list, trial lifecycle, up/downgrade/cancel, usage visibility; direct-API bypass tests | STOP + evidence |
| P0 | **R2 Financial corrections** (after approval) | Read-only `auditDuplicateReceiptIssues` capture → R1–R5 execution with audit trail | per-item founder decision |
| P1 | **R3 Skills Phase 4** (on confirmation) | Six catalogue skills against real QC profiles; probe re-run; then Phase 5 tenancy tool after DEF-003/004 decisions | evidence + probe output |
| P1 | **R4 DraftPro + interaction acceptance** | Playwright tab-strip/dirty-close/ALOA-FAB specs; owner device pass (desktop/tablet/Android-PWA) | acceptance record |
| P1 | **R5 Atrium production verification** | Confirm `rentManaged` schema live; verify the ₦2.8M statement defect closed; run tenancy dry-run and present | evidence |
| P2 | **R6 Dependency round** | Identify critical alert; patch-level PRs; vite 8 spike on a branch | build + vitest green |
| P2 | **R7 Documentation recovery** | Overlay D1–D20 round report; missing Atrium worklog entries; skills Phase 4/5 gate record | docs committed |
| P2 | **R8 Sentry Phase 4 → Phase 5** | Claims/copy fixes + landing redesign → final isolation/webhook/NDPA battery and S-DEC-6 retirement | STOP each |

## 5. Safe to resume immediately (no approval gate)

- **Sentry Phase 3** — approved by the founder in this conversation; no outstanding gate.
- **DraftPro acceptance tests** — test-only work (Playwright tab-strip spec, dirty-close unit test, ALOA FAB non-overlap).
- **Overlay round-report recovery** and **missing Atrium worklog entries** — documentation only.
- **Read-only production verification** (rent schema, receipt audit query, tenancy dry-run) — provided production access is granted; dry-run is non-destructive by design.
- **Dependency patch verification** (`npm ls` for the five already-resolved branches) — no merge needed.

## 6. Requiring clarification or approval

- Skills Phase 4/5 authorisation (no recorded gate).
- Receipt remediation R1/R2/R4/R5 per-item decisions.
- Tenancy duplicate *apply* authorisation (dry-run first).
- Vite 8 merge decision after the spike.
- DEF-004 statute corpus scope (legal reviewer + founder).
- Overlay round D16/D17/D19 status — the round report was never committed, so their open/closed state cannot be established from the repo.
- Identity of the "critical" Dependabot alert (GitHub UI only; not in the repo).

## 7. Recommended execution sequence (dependencies)

1. **R1 Sentry Phase 3** → unlocks **R8 Phase 4** (pricing catalogue drives the landing) → **Phase 5** (retire the live global webhook fallback at `convex/sentryExternalSync.ts:309`, NDPA decision, isolation battery, final evidence).
2. **R2 financial corrections** is independent of R1 but must precede any pricing/claims publication (money correctness before commerce).
3. **R3 Skills Phase 4** is independent; Phase 5 tenancy tool depends on DEF-003/DEF-004 decisions.
4. **R4 acceptance** and **R5 Atrium verification** are independent and can run in parallel with R1.
5. **R6 dependency spike** is independent but must not land before a green build; **R7 documentation** is independent and cheap.

## 8. Evidence report

- **Verified by running (this audit):** `git status` clean and in sync; `origin/main` = `098a65a2` containing `51629aff`; `tests/unit/draftpro/ribbonWordModel.test.ts` 24/24; `tests/unit/draftProInTab.test.ts` 7/7; `npm run test:agent-system` 109 pass / 0 fail; `npm run check:agent-system` 75 passed / 0 failed; skills probe **31 pass / 23 fail** (fails = unbuilt Phase 4 skills + G11/DEF-001); `eval:skills` 8/8 green (DEF-004 reported).
- **Verified by earlier rounds (gates recorded in evidence docs):** vitest 364 files / 7,006 passed; tsc app + convex 0; eslint 0; design tokens green; ui-primitives ratchet 2121/2121; writer allowlists green; `npm run build` success.
- **Not verified (recorded as NV):** production deploy state of `51629aff`; Atrium `rentManaged` schema live and the ₦2.8M statement defect closed on real data; receipt R1–R5 live IDs; the critical Dependabot alert identity; any device acceptance (desktop/tablet/Android-PWA).
- **Not done by design:** no production mutation, no dependency merge, no destructive repair, no scope change to any acceptance criterion.

**STOP — register complete. Execution begins with R1 (Sentry Phase 3, approved) and only the already-authorised items above; each phase reports evidence before the next starts.**

---

## Reconciliation note (2026-12-26 — appended by the authoritative delivery register; historical text above is unchanged)

Every row of this audit has since been resolved or superseded by later, evidenced rounds. Current status lives in `2026-12-26-authoritative-delivery-register.md`; the row-level mapping:

- **A-S2 / A-S3 / A-S4 / A-S5 (skills Phases 4–5, DEF-001..005)** — resolved: the six Phase-4 skills exist (`ai/skills/`), the tenancy tool is ARIA-only with the not-encoded refusal shape, DEF-001's promotion was founder-authorised (`tested`), and all register rows are Closed in `docs/skills-upgrade/DEFERRED.md`. The live catalogue carries 16 skills, all `tested`.
- **B-S4 / B-S5 / B-S6 (Sentry Phases 3–5)** — resolved and production-verified (`ed85e86b`): catalogue published, Paystack-verified billing, webhook fallback retired, erasure/export shipped; live probes recorded in `2026-12-20-sentry-phase4-5-evidence.md` §5.
- **C-I5 (device acceptance)** — partially addressed: Playwright viewport harnesses now cover overlays (390/1280), the island/dark/FAB matrices, and Atrium E2E; a real physical-device pass remains an owner-side item.
- **C-I6 (overlay D1–D20 round report)** — still outstanding (documentation debt; §C.1 of the 2026-12-26 register).
- **D-R2 (rent schema live verification)** — production-verified via the 12-22 register row 3 live discovery.
- **D-R3 / F-F5 (duplicate-tenancy apply)** — moot: the live production dry-run returned 0 duplicate groups / 0 conflicts; nothing to apply.
- **E-D2 (DraftPro tab/dirty/Compare acceptance tests)** — delivered 2026-12-26 (Wave 2: `adbc869`, `f6c54dd`, `b43e8e2` — save-integrity triad + browser journeys).
- **F-F4 (receipt remediation R1/R2/R4/R5)** — still an owner decision (AT-13 in the 2026-12-26 register).
- **G-G1 (Dependabot)** — resolved: 0 open alerts verified via API 2026-12-26; audit gate OPS-06 in CI with an empty allowlist.
- **G-G2 (Vite 5→8 spike)** — superseded: Vite 8.4.4 shipped in the Vite 8 security upgrade round (base `7dc7fe8f`); all gates green since.
- **G-G3 (patch branches)** — resolved as recorded; the five stale Dependabot branches remain only as branch cleanup.
