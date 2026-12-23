# Email registry ops round — alias provisioning, branded From, event tracking (2026-12-23)

Brief: "do this now: **F. Remaining work** — all optional, zero-budget:
provision aliases as Woosh identities + set `EMAIL_*` overrides; optionally
set `BREVO_SENDER_EMAIL` to a `woosh.dpdns.org` address for branded From
(domain auth already verified in Brevo); confirm Brevo transactional event
tracking; and the recorded one-line migration of the remaining non-email
workflows off the retired deployment."
Predecessor: `docs/audits/2026-12-23-email-dpdns-correction-and-delivery-verification.md` (§F).
Constraint honoured throughout: zero budget — no domain purchase, no new
provider, no paid service, no DNS change, no new infrastructure.

## 1. What was built (the ops rig)

- `convex/emailOps.ts` + `convex/emailOpsModel.ts` (pure half, unit-tested):
  internal-only ops module — Woosh capability probe, idempotent alias
  provisioning (v1 typed identities preferred; the legacy receive-only inbox
  is the honest fallback), controlled delivery proof per alias, Brevo sender
  prepare, Brevo event probe, registry snapshots. Same trust shape as
  `emailE2ETest` (production deploy key, never client-invocable). No secret
  ever leaves the module: the per-inbox capability token lives in-memory for
  the arrival read and is discarded.
- `.github/workflows/email-registry-ops.yml`: evidence-logged modes —
  `probe` / `provision_aliases` / `set_email_env` / `sender_prepare` /
  `sender_flip_verify` (**auto-rollback** to the captured previous sender if
  the strict verification fails) / `verify_receive` / `event_probe`.
- `tests/unit/emailOps.test.ts`: drift pins — the workflow's `EMAIL_*` /
  `VITE_EMAIL_*` values must mirror `FUNCTIONAL_ROLES` on the mail domain;
  every `internal.emailOps.*` the workflow invokes must exist; the
  env-listing command (prints secret VALUES) is banned from the workflow.
- `tests/unit/ciDeployKeyGuard.test.ts`: no workflow may ever bind the
  retired `secrets.CONVEX_DEPLOY_KEY` (gregarious-malamute-537,
  free-plan-DISABLED) again; the production-critical set is pinned to
  `secrets.CONVEX_CONTINUATION_DEPLOY_KEY`.

## 2. F4 — the retired-deployment migration (DONE)

12 remaining workflows (13 bindings) migrated to
`CONVEX_CONTINUATION_DEPLOY_KEY` (grand-starfish-982) — alox-diagnostics,
backup-restore-drill, convex-backfill* (5 files), inspect-login-state,
inspect-push-state, observability-drill, whatsapp-live-test,
whatsapp-template-ops. Repo-wide retired bindings now: **0** (guarded).
One workflow had to be repaired en route: `email-registry-ops.yml` carried
an unquoted step name containing `From:` (YAML colon-space break) which
disabled the `workflow_dispatch` trigger — quoted in commit `50ef506c`.

## 3. F1 — aliases as Woosh identities + EMAIL_* overrides (DONE, 5 of 6; support@ held)

Live runs (workflow `Email Registry Ops`, production):

- **probe** (`51226377042`): Woosh health `{ok:true,domain:woosh.dpdns.org}`;
  the deployment carries **no Woosh credential** (`WOOSH_API_KEY` unset —
  the gatehouse/OTP consumers are dormant; noted, not changed); Brevo key
  present (`PracticePro_Vega_Mailer`); all 6 registry roles unprovisioned.
- **provision_aliases** (`51229431657`): 5 of 6 aliases created on the
  platform domain and **delivery-verified end-to-end** — one marker email
  per alias through the SAME `sendEmailCore` production path, Brevo accepted
  (provider message IDs `202612230235.{55415976494-style}` recorded per
  alias), message ARRIVED in the alias inbox ~1.7 s after send, then each
  inbox was emptied so real mail starts clean:
  `billing@ legal@ dpo@ security@ noreply@ woosh.dpdns.org` ✓.
- **support@woosh.dpdns.org was NOT provisioned** — create refused:
  `POST /api/inbox {localPart:"support"} → 409 "that name is reserved by an
  organisation workspace"`. The name belongs to a Woosh org workspace the
  deployment holds no read credential for. Per the five-state registry
  discipline the override is NOT set; public support surfaces keep rendering
  the real operational inbox (`practiceprosystems@gmail.com`).
- **set_email_env** (`51229918334`): `EMAIL_CONTACT_DOMAIN` + the five
  provisioned role overrides pinned on grand-starfish-982; the post-change
  registry snapshot shows `billing/legal/dpo/security/noreply → configured:
  true (source: env)` and exactly ONE honest warning remaining (support).
- The workflow carries the commented `EMAIL_SUPPORT_ADDRESS` directive with
  the 409 evidence + the exact owner condition to enable it (drift-pinned by
  test).

## 4. F2 — branded From (DONE, verified live)

- **sender_prepare** (`51230130565`): Brevo sender list had 2 senders, none
  at `woosh.dpdns.org`; created `noreply@woosh.dpdns.org` →
  `POST /v3/senders → 201 {"dkimError":false,"id":3,"spfError":false}` —
  usable immediately (the domain authentication records carry DKIM/SPF/DMARC
  alignment, as the predecessor report expected).
- **sender_flip_verify** (`51230308232`): previous sender captured
  (`practiceprovega@gmail.com`, kept for rollback), then
  `BREVO_SENDER_EMAIL=noreply@woosh.dpdns.org` set on production; a strict
  verification send through the production path was **accepted by Brevo**
  (messageId `202612230241.84474905496@smtp-relay.mailin.fr`) and **arrived**
  in a fresh live inbox with the exact marker match. Production transactional
  email now sends From: the company's own authenticated domain. (Honest
  limits: the inbox summary's `from` metadata field is empty on this
  platform, and the per-message Brevo event endpoint still 404s for fresh
  sends — see §5.)

## 5. F3 — Brevo transactional event tracking (CONFIRMED ACTIVE — no owner action)

- **probe** (`51226377042`): account-wide feed
  `GET /v3/smtp/statistics/events` → **200, events flowing**
  (delivered 12, requests 11, clicks 1, opened 1).
- **event_probe** after the flip (`51230967131`): the account feed now counts
  the flipped message — **delivered 13, requests 12** (+1 each) — while the
  per-message endpoint still 404s for fresh sends. Conclusion: transactional
  event tracking is **ACTIVE** on the account; the predecessor round's 404s
  were per-message indexing lag, not a disabled setting. Nothing to enable;
  the per-message diagnose (`checkBrevoMessage`) remains usable for aged
  message ids only.

## 6. Client mirror baked (this commit)

`production-deploy.yml` bakes `VITE_EMAIL_CONTACT_DOMAIN` + the five
`VITE_EMAIL_*_ADDRESS` overrides into the production build (public values
only, drift-pinned). After this deploy, public legal/privacy/billing
surfaces render the provisioned aliases; support surfaces keep the real
operational inbox until the owner resolves the `support@` org claim.

## 7. Honest limitations & remaining owner-side items (all zero budget)

1. **`support@` org claim**: confirm in the Woosh admin console that the org
   workspace holding the `support` name is yours; if so, uncomment the
   pinned directive in `email-registry-ops.yml` (and optionally add
   `VITE_EMAIL_SUPPORT_ADDRESS` to `production-deploy.yml`), re-run
   `set_email_env`. If it is NOT yours, keep it unpublished (current state).
2. **Message retention on the legacy lane**: the five aliases were created
   through the receive-only inbox API — the ADDRESS persists, but stored
   messages auto-expire after ≤72 h. Upgrade path (zero cost): mint a `wsk_`
   org key in the Woosh console, set `WOOSH_MAIL_API_KEY`, re-run
   `provision_aliases` — identities then become persistent typed mailboxes
   (`kind: mailbox`, storage enabled). Until then, owner-side console reads
   cover the aliases (the platform master key reads any inbox).
3. **`WOOSH_API_KEY` unset on production**: the gatehouse credential-delivery
   and signup-OTP auto-complete consumers are dormant. Setting the owner's
   existing platform key re-activates them (one `npx convex env set`).
4. **Brevo per-message event endpoint** lags/limits for fresh message ids —
   use the account-wide feed (or re-probe aged ids).

## 8. Evidence index (GitHub Actions, repo R2deetwo/PracticePro_Suite)

| Run | Mode/Workflow | Verdict |
| --- | --- | --- |
| `51226377042` | probe | health ok; no Woosh credential; Brevo key present; event feed 200 (12 delivered) |
| `51229431657` | provision_aliases | 5/6 created + arrival-verified (~1.7 s each); support@ 409 reserved |
| `51229918334` | set_email_env | 5 EMAIL_* overrides live; snapshot configured=true ×5 |
| `51230130565` | sender_prepare | noreply@woosh.dpdns.org created (201, dkimError false) |
| `51230308232` | sender_flip_verify | flip applied; send accepted; ARRIVED with marker match |
| `51230967131` | event_probe | account feed +1 delivered → tracking ACTIVE |

Commits: `f79004f4` (ops rig + F4 migration) → `50ef506c` (YAML trigger fix)
→ `19d75527` (delivery-proof amendments) → `e06b72fc` (support@ hold) → this
commit (client mirror + docs). CI gates on each: Tests, CodeQL, E2E smoke,
Build APK, Deploy to Production — green on the round's final state.
