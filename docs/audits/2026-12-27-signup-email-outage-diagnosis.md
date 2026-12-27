# 2026-12-27 — Signup verification-email outage: diagnosis, repair, and migration runbook

**Trigger (owner report):** registration on the live Vega app used to deliver verification emails; now the email never arrives. Brief: diagnose first, fix second, migrate third; never claim success without verification.

**Scope discipline:** no provider was replaced, no credential rotated, no production traffic switched, no data deleted. The code repair in the companion PR changes only observability + the signup resend affordance. Every production-affecting action is listed under "Requires owner approval".

---

## 1. Executive findings

| # | Finding | Status |
|---|---|---|
| 1 | Live app `https://practice-pro-suite.vercel.app/vega` serves commit `cfef515d` (branch `main` of the NEW repo `practiceprosystems-ubah/PracticePro_Suite`, built 2026-12-27 07:21:15Z, version 1.0.1243, healthy). | CONFIRMED (live `version.json` + fetched git object) |
| 2 | The live frontend is bound to `https://curious-warthog-757.eu-west-1.convex.cloud` — the production deployment of the **new marketplace Convex project `convex-pink-kite` (ID 3729213)**, provisioned 2026-12-27. | CONFIRMED (live `version.json` `backendUrl`; repo commit e59273b0 states the binding explicitly) |
| 3 | The old production backend `grand-starfish-982.convex.cloud` is **alive (HTTP 200)** and still holds the production data and the working email configuration. The old frontend `practice-pro-vega.vercel.app` is **DEPLOYMENT_DISABLED ("Payment required")** — Vercel suspended the old project, which is why a new Vercel project + marketplace integration appeared. | CONFIRMED (direct probes 2026-12-27) |
| 4 | The deployed commit `cfef515d` did not exist on the OLD repo (`R2deetwo/PracticePro_Suite`); the new repo is the live source of truth. Email-path code is byte-identical between the two repos — the outage is **infrastructure/config, not code drift**. | CONFIRMED (`git cat-file`, `git diff origin/main newrepo/main`) |
| 5 | **Root cause of the missing email:** the new deployment carries no email credentials. `sendEmailCore` requires `PracticePro_Vega_Mailer` or `BREVO_API_KEY` (convex/communications.ts); a deployment provisioned fresh through the Vercel Marketplace starts with zero Convex environment variables, and no committed workflow or script ever sets the Brevo variables on `convex-pink-kite`. On such a deployment every verification email fails honestly ("Brevo API key missing on deployment") and is recorded in the NEW deployment's `email_deliveries` — while signup itself succeeds (user + code persisted on the fresh database). | CONFIRMED by mechanism + provisioning history (direct env readout BLOCKED — needs owner dashboard/deploy key) |
| 6 | **Compounding defect (code):** the scheduled `sendVerificationEmail` action **discarded** the provider result — a send failure surfaced only inside the `email_deliveries` row, so the deployment looked healthy end-to-end and the founder panel's error log showed nothing. | FIXED in the companion PR (result consumed → `verificationEmail:sendFailed` in `error_events`) |
| 7 | **Compounding UX defect (code):** the signup verify screen had **no "Resend code" affordance** — a user whose email failed was stuck (only "Back to Signup"). | FIXED in the companion PR (honest copy + Resend wired to the existing `resendConfirmation` backend contract, rate limits preserved) |
| 8 | Brevo transactional-log findings: **BLOCKED** — no Brevo API key or dashboard access was provided to this investigation; nothing was queried or sent on the Brevo account. Historical audits (2026-12-22/23) prove the provider config worked on `grand-starfish-982`; they are treated as historical evidence only. | BLOCKED (access) |
| 9 | Controlled delivery test (§9 of the brief): **REQUIRES OWNER APPROVAL + a configured deployment + an owner-authorized recipient.** The existing instrument is the `Email E2E Test` workflow (targets `grand-starfish-982`, uses the owner's Woosh test inboxes and polls Brevo's event feed). No test email was sent from this investigation. | REQUIRES OWNER APPROVAL |
| 10 | New Convex backend status: provisioned and serving; schema/functions deployed through the marketplace build command (`npx convex deploy`); **fresh database** (demo-seeding workflow `pink-kite-seed.yml` exists, gated behind `SEED` confirmation). Production data (real firms, users, properties, matters) still lives only on `grand-starfish-982`. No data migration has been performed. | CONFIRMED |
| 11 | Pre-existing `main` breakage found while verifying: `tests/unit/aiReliability.test.ts` failed `tsc` on the new repo's `main` (a DraftPro letterhead type change missed the test fixture). Repaired as a separate commit in the PR so CI can run green. | FIXED |

**Bottom line:** the app was silently moved onto an empty, unconfigured backend during the Vercel suspension incident. The email system is fine — its credentials never made it to the new deployment, and the code that would have shouted about it was swallowing the result. Restore configuration (or restore the old binding), then migrate deliberately.

---

## 2. Evidence chain (what was actually checked)

1. **Live deployment identity** — `https://practice-pro-suite.vercel.app/version.json`: sha `cfef515da0a7721b72062eac91e73c480c320307`, branch `main`, built 2026-12-27T07:21:15Z, `backendUrl https://curious-warthog-757.eu-west-1.convex.cloud`, `backendConfigured: true`.
2. **Commit provenance** — `cfef515d` absent from `R2deetwo/PracticePro_Suite` `main` (`f4f6afdc`); present as HEAD of `practiceprosystems-ubah/PracticePro_Suite` `main` (pushed 07:20:58Z). The two repos share history; the new repo is ahead by the DraftPro/AI round (`58608937`) and version bumps.
3. **Migration trail in git** —
   `d83c8661` "migrate deployment to Vercel Marketplace + Convex 1.52.0" (buildCommand → `npx convex deploy --cmd 'npm run build'`; CONVEX_DEPLOY_KEY authoritative; VITE_CONVEX_URL auto-injected);
   `e59273b0` "accept region-qualified Convex deployment hosts" (states: *marketplace project convex-pink-kite 3729213 provisioned in aws-eu-west-1 → serves https://curious-warthog-757.eu-west-1.convex.cloud*);
   `78d7e98d` deploy-key guard allow-list for `pink-kite-seed.yml` ("the NEW demo-data deployment").
4. **Liveness probes** — `grand-starfish-982.convex.cloud` → 200; `curious-warthog-757.eu-west-1.convex.cloud` → 200; `practice-pro-vega.vercel.app` → `DEPLOYMENT_DISABLED / Payment required`.
5. **Signup flow trace** — `src/contexts/AuthContext.tsx` (`signup` → `api.myFunctions.startSignup` action; `resendConfirmation` exists) → `convex/myFunctions.ts` `startSignupLogic` (rate limit 5/min/email, disposable-domain block, product canonicalization, user create/patch with `verificationCode` + `verificationCodeIssuedAt` + counter reset, then `ctx.scheduler.runAfter(0, …sendVerificationEmail)` fire-and-forget) → `sendVerificationEmail` internalAction (branded HTML → `sendBrevoEmail`) → `convex/communications.ts` `sendEmailCore` (provider seam `EMAIL_PROVIDER`, Brevo key resolution `PracticePro_Vega_Mailer || BREVO_API_KEY`, bounded retry 429/5xx only, honest `email_deliveries` record for success AND failure).
6. **Where it breaks on the new deployment** — `sendEmailCore` line "Brevo API key missing on deployment" path: `logError` + `recordFailure(…, 0)` + `{ success: false }`. The result then reached **nothing** — `sendVerificationEmail` ignored it (now fixed), and the signup response had already returned success before the scheduled action ran.
7. **Env-var inventory (code-truth)** — the deployment needs, at minimum for email: `PracticePro_Vega_Mailer` (or `BREVO_API_KEY`), `BREVO_SENDER_EMAIL` (else the flagged legacy gmail bridge is used as FROM), `EMAIL_PROVIDER` (unset = brevo), plus the functional-identity overrides (`EMAIL_*_ADDRESS`, `EMAIL_CONTACT_DOMAIN`) and the rest of the platform set (Firebase, Paystack, WhatsApp/Meta/Chakra, Gemini, Woosh, Founder notify) — see §5.
8. **No committed mechanism sets email env on pink-kite** — searched all `.github/workflows` and `scripts/`: `convex env set` appears only for staging (`GEMINI_DEMO_KEY`, `SITE_URL`) and the OLD production deployment (`email-registry-ops.yml` — Woosh mail keys, contact domain/addresses).

---

## 3. Why signup "works" while email dies (and data went missing)

`startSignup` returns `{ success: true }` as soon as the user record + code are persisted — before the scheduled email runs. On the new deployment that persistence lands in a **fresh database**:

- A brand-new signup creates a brand-new user in the fresh DB; the verification email fails (no credentials); the user sees "Check your email" and never receives it.
- **Every existing account is invisible** on the new deployment — logins that worked for months will now fail ("no account"), because the real user table is on `grand-starfish-982`.
- Any data created through the live app since the switch exists ONLY in the fresh deployment's database.

This is exactly the class of failure the brief anticipated ("Provisioning the new Convex project does not prove that the existing application has been migrated"), reached through the Vercel-suspension shortcut.

---

## 4. The code repair (companion PR — no behavioural regression)

| File | Change |
|---|---|
| `convex/myFunctions.ts` | `sendVerificationEmail` consumes the send result: failure → `logError(scope "auth", name "verificationEmail:sendFailed", severity warning, context { purpose } only — never the code, never secrets)`. Success unchanged. Scheduling catch additionally records `verificationEmail:scheduleFailed`; still fail-open (signup must never fail because scheduling failed; code stays persisted; resend available). |
| `src/components/auth/Signup.tsx` | Verify screen copy no longer claims "We've sent…" — it states a code was **issued** and points to Resend. New **Resend code** affordance (ui/ `Button` primitive, ADR-0004) wired to the existing `resendConfirmation` contract; outcome surfaced honestly including the rate-limit message. |
| `tests/unit/verificationEmailObservability.test.ts` | NEW — 11 pins: result consumed; failures logged with purpose-only context; scheduling catch fail-open; code-persistence contract intact; honest copy + resend wiring; `sendEmailCore`'s missing-key honest failure verbatim; delivery-record schema unchanged. |
| `tests/unit/aiReliability.test.ts` | Pre-existing `tsc` breakage on `main` repaired (letterhead fixture now type-complete; whitespace-only address preserves the "empty block" assertion semantics). |

**Verification performed locally:** root `tsc` 0 · `tsc -p convex/tsconfig.json` 0 · `npm run lint` green (all gates incl. UI-primitives ratchet) · design-token + dark-contrast gates green · full vitest **9,363 passed / 3 skipped** · production `npm run build` OK.

**Not claimed:** no live email delivery was verified (see §6 runbook for the owner-run verification).

---

## 5. External-services inventory (§10)

Legend for "if disconnected": what breaks today. Recommendation: keep / repair / replace / retire.

| Service | Evidence in repo | Current production connection | Credentials/validity | Actively used | Recommendation | If disconnected |
|---|---|---|---|---|---|---|
| **GitHub — R2deetwo/PracticePro_Suite** | CI, guards, PRs (#54 = APK PL1, do NOT merge for this task) | Old repo; last push 2026-12-27 06:11Z; production-deploy.yml still pins grand-starfish-982 | Token embedded in CI secrets (never printed here) | Yes (history, CI, guards) | **Keep** — canonical archive + CI home until the two repos are consolidated | History/CI/guard suite lost |
| **GitHub — practiceprosystems-ubah/PracticePro_Suite** | New repo; live build source | **Source of truth for the live deployment** | Same trust shape | Yes | **Keep — consolidate to ONE repo after cutover** (two repos = split brain; pick one and redirect the other) | Live deploys stop |
| **Vercel — practice-pro-vega** | Old project | `DEPLOYMENT_DISABLED` — "Payment required" (billing suspension) | n/a | No (dead) | **Repair or retire** — if Vercel billing is settled it can serve again; otherwise retire after cutover | Nothing (already disabled) |
| **Vercel — practice-pro-suite** | Marketplace integration, `vercel.json` buildCommand `npx convex deploy` | **Live frontend** (cfef515d → curious-warthog-757) | Integration-managed CONVEX_DEPLOY_KEY (short-lived tokens, ≥1.52.0 satisfied) | Yes | **Keep** | Frontend down |
| **Convex — grand-starfish-982** | production-deploy.yml pins it as "owner-approved production"; holds ALL production data + working email env | Backend with the real database | Email creds known-good historically (2026-12-22/23 audits) | Data live; app traffic NO (frontend disabled) | **Keep intact — the migration source of truth.** Do not delete, do not rotate without approval | ALL production data lost |
| **Convex — convex-pink-kite (curious-warthog-757.eu-west-1)** | d83c8661/e59273b0/78d7e98d; pink-kite-seed.yml (demo-data) | **Currently bound to the live frontend** — empty DB, no email env | None set (root cause) | Receives live app traffic | **Repair (set env + migrate data) before it deserves production traffic — or re-point the frontend to grand-starfish-982 until migration completes** | Live app loses its (empty) backend |
| **Convex — gregarious-malamute-537** | deploy-key guard ("retired, free-plan-DISABLED") | None | n/a | No | **Retire** (documented) | Nothing |
| **Brevo** | `sendEmailCore` adapter; key env `PracticePro_Vega_Mailer`/`BREVO_API_KEY`; sender `BREVO_SENDER_EMAIL` (legacy gmail bridge otherwise); audits 2026-12-22/23 | Worked on grand-starfish-982; absent on pink-kite | Validity on the account unverified in this round (BLOCKED) | Yes — all transactional email | **Keep + repair config on the new deployment; verify sender/domain in the Brevo dashboard during the controlled test** | All signup/recovery/notification email stops |
| **Woosh** | `woosh.dpdns.org` receive-only test inboxes + email E2E rig; `wooshMailAdapter` outbound (EMAIL_PROVIDER=woosh seam; WOOSH_MAIL_* env); WOOSH_API_KEY | Receive-only testing live; outbound adapter implemented 2026-12-24 | Receive key referenced in workflows | Testing (E2E), outbound optional | **Keep** — the delivery-proof instrument for §9 | E2E delivery verification lost |
| **Cloudflare / DNS — woosh.dpdns.org** | emailRegistry DEFAULT_CONTACT_DOMAIN; functional aliases | Delegated zone with working mail infra (owner direction 2026-12-23) | Owner-managed | Yes | **Keep** (SPF/DKIM/DMARC for the Brevo sender to be confirmed during the Brevo log step) | Domain-default aliases resolve nowhere |
| **Cloudflare/DNS — practicepro.ng** | REJECTED — NON-EXISTENT (NXDOMAIN, verified 2026-12-22; guarded by hardcodedEmailGuard.test) | none | n/a | No | **Retire — banned; must never return** | Nothing |
| **Google / Firebase** | `FIREBASE_SERVICE_ACCOUNT_JSON` (FCM push; legacy FCM_SERVER_KEY dead since Google shut the legacy API — intentionally not reported usable); firebase-admin dep | Push notifications via service account | Shape-validated by `getEnvStatus` | Yes | **Keep**; migrate the service-account env to the new deployment with the rest | Push notifications stop |
| **Paystack** | `PAYSTACK_*` env + `PAYSTACK_ENABLED` | Payments in-app | Validity not probed (BLOCKED — secrets) | Yes | **Keep**; carry env to the new deployment; re-verify webhooks after cutover | Checkout/subscription billing stops |
| **Meta WhatsApp (incl. Chakra BSP)** | `META_WA_*` + `CHAKRA_*` env; sendWhatsAppCore; webhook secret | WhatsApp channel | Not probed (BLOCKED) | Yes (paused-email fallback lanes reference it) | **Keep**; carry env; re-verify webhook after cutover | WhatsApp notifications/fallbacks stop |
| **Sentry** | `@sentry/react`, `vite.sentry.config.ts` (new on the new repo), `SENTRY_BACKEND_DSN` | Error monitoring | DSN env | Yes | **Keep**; confirm the release pipeline still uploads after the Vercel project switch | Error visibility drops |
| **Analytics** | `posthog-js` dep; `analytics_events` Convex table; founder Security Center consumers | Product analytics (in-DB) + PostHog client | PostHog key not probed | Yes | **Keep**; carry env; note the in-DB events table must ride the data migration | Product telemetry split across databases |
| **Telegram backup** | TELEGRAM_BOT_TOKEN / TELEGRAM_BACKUP_CHAT_ID | Backup notifications | Not probed | Ops | Keep; carry env | Backup alerts stop |
| **GitHub backup** | GITHUB_BACKUP_OWNER/REPO/TOKEN env | DB backup archive | Owner-minted token | Ops | Keep; confirm the backup job points at the deployment being kept | Backups stop silently |

**Cross-cutting rule the inventory enforces:** moving to `convex-pink-kite` means re-creating the **entire Convex env-var set** on it (the table above is the checklist source: every `process.env.*` name referenced under `convex/`), plus the data migration, plus webhook/DNS re-verification. Nothing here recommends abandoning a working service because a new backend exists.

---

## 6. Runbook — the two acceptable recovery paths (owner decision required)

### Path A — fastest safe restoration (recommended first): re-point the live frontend to the healthy production backend
1. In Vercel (`practice-pro-suite`) set `VITE_CONVEX_URL=https://grand-starfish-982.convex.cloud` (project env override) **or** temporarily disconnect the Convex Marketplace integration so the build stops auto-binding to pink-kite.
2. Redeploy; confirm the built bundle + `version.json` pin grand-starfish-982.
3. Signup/login/email immediately behave as before (old backend already holds data + email creds).
4. Risk: lowest. The migration to pink-kite then proceeds deliberately, with the marketplace integration re-enabled only after §7 below completes.

### Path B — complete the pink-kite migration BEFORE it takes traffic
1. **Set the full env-var set on `convex-pink-kite`** (Convex dashboard → Settings → Environment Variables, or a deploy key + `npx convex env set`). Minimum for this incident: `PracticePro_Vega_Mailer`, `BREVO_SENDER_EMAIL`, then the inventory checklist from §5 (Firebase, Paystack, Meta/Chakra, Woosh, Gemini, founder notify, APP_URL/SITE_URL, sentry DSN).
2. **Data migration** (repeatable plan; do not improvise):
   - Freeze writes on grand-starfish-982 (or migrate in a low-traffic window), record per-table counts via a count script (users, firms, properties/units/tenancies, matters/documents, ledger/financial records, conversations, analytics);
   - Export → transform IDs only if referenced → import through existing supported functions where possible (the demo provisioner pattern shows the idempotent path); financial/audit tables require row-level integrity checks (checksums/counts + spot checks) and duplicate detection on natural keys (email, tokenIdentifier, receipt numbers);
   - Keep grand-starfish-982 intact and re-runnable until sign-off; define the rollback (re-point frontend back to grand-starfish-982).
3. **Controlled verification** (§9): run the existing `Email E2E Test` workflow against the target deployment with an owner-authorized Woosh inbox (it polls Brevo's event feed for delivered/bounced and verifies inbox arrival) — one run, no repeated test accounts.
4. **Cutover**: enable the marketplace integration binding only after 2–3 pass; keep grand-starfish-982 for a defined soak period.

### Either path — after service is restored
- Consolidate the two GitHub repos into one source of truth (the split created the "deployed commit not on origin/main" condition).
- Settle the Vercel billing question on `practice-pro-vega` (repair or formally retire).
- Decide the fate of PR #54 (APK PL1) separately — it is NOT part of this work.

---

## 7. Requires owner approval / blocked items

1. **REQUIRES OWNER APPROVAL** — switching the live frontend binding (Path A) or completing migration + cutover (Path B). Both affect production traffic.
2. **REQUIRES OWNER APPROVAL** — adding Convex environment variables on `convex-pink-kite` (owner-only dashboard/deploy-key action). Never commit secrets to GitHub.
3. **BLOCKED (access)** — Brevo transactional event log inspection (needs the Brevo API key/dashboard). The moment a key is available: filter events for the affected recipient + sender `practiceprosystems@gmail.com`/verified domain sender; distinguish accepted → delivered → bounced.
4. **BLOCKED (access)** — reading `email_deliveries` on `curious-warthog-757` (founder-gated queries + no deploy key). After owner login, the Founder App → Settings → Environment panel (`getEnvStatus`, `recentEmailDeliveryFailures`, `lastEmailDeliveryOutcome`) shows the exact recorded failures on the new deployment — expect rows with "Brevo API key missing on deployment".
5. **REQUIRES OWNER APPROVAL** — any controlled signup test with a real recipient (one run, authorized address, per §9).
6. **REQUIRES OWNER APPROVAL** — credential rotation of any kind (none performed).
7. **NOT DONE (deliberate)** — data migration, demo seeding run, provider replacement, schema simplification, old-deployment deletion, PR #54 handling.

---

## 8. What "fixed" means in this round (honesty statement)

- **FIXED (code, verified by tests/build):** send-result propagation, scheduling-failure records, honest verify-screen copy, resend affordance, the pre-existing tsc breakage. All verifiable in CI once the PR runs.
- **CONFIRMED (evidence, no fix applied yet):** the deployment binding, the fresh/unconfigured backend, the old backend's intact state, the Vercel suspension.
- **NOT VERIFIED:** any email actually arriving anywhere, any Brevo event, any account verification succeeding on the new deployment. These require owner-authorized access and are listed, not asserted.
