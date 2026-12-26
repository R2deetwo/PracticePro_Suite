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
   *(Superseded by §9: the org key is now live in production — the upgrade
   run executes on the v1 lane but is held by the legacy-inbox name claims
   themselves; two zero-cost unlocks recorded there.)*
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

### §8b — org-key round (later, same day)

| Run | Mode | Verdict |
| --- | --- | --- |
| `51250551040` (#8) | set_woosh_mail_env | WOOSH_MAIL_API_KEY / ORG_ID / API_VERSION=1.0.0 pinned on grand-starfish-982; snapshot `orgKeySet:true` `orgIdSet:true` |
| `51250768684` (#9) | provision_aliases | v1 org lane live; all 6 creates **404** (explicit `domain` bug) → `f0a7d37a` fix |
| `51251129459` (#10) | probe | domains 200 (platform row owned by platform-owner org); org already holds 3 v1 mailboxes (sentry/atrium/vega, created 2026-12-22) |
| `51253749892` (#11) | provision_aliases | all 6 creates now **409** (domain fix deployed); status only — bodies not yet captured |
| `51257238842` (#13) | provision_aliases | 409 bodies: 5× "claimed as a personal/testing inbox on the platform domain" (the §3 legacy inboxes), support@ "address already exists" (org workspace) |
| `51257687246` (#14) | probe | post-rotation verification: whoami_org_key 200 (keyId `cd102e671eaf3329a3c1`), identities count 3, usage 200 |

Commits: `f79004f4` (ops rig + F4 migration) → `50ef506c` (YAML trigger fix)
→ `19d75527` (delivery-proof amendments) → `e06b72fc` (support@ hold) → this
commit (client mirror + docs) → **§9 org-key round**: `efccb38c` →
`f0a7d37a` → `50a225b1` → `1de6d9af` → `24e70a56`. CI gates on each: Tests,
CodeQL, E2E smoke, Build APK, Deploy to Production — green on the round's
final state.

## 9. wsk_ org key validated — rotation, adapter connection, upgrade-path execution

Trigger: the owner supplied a third credential candidate, format-exact per
the Workspaces v1 spec (`wsk_<20-hex keyId>_<43-char urlsafe secret>`).
Read-only probe (`GET /api/v1/whoami`): **HTTP 200** — org `PracticePro
Systems` (slug `practicepro-systems`, status active, plan `scale`), key
label `email-registry-ops`, scopes `["admin"]`, keyId
`30f79917bb93d4d25021`. Notable: the platform checks scopes literally —
`admin` does NOT imply `read`; all four read endpoints returned 403
`missing scope: read` under this key.

### 9.1 Rotation (standing policy: a chat-pasted key that turns out valid must be rotated)

- Minting a replacement via `POST /api/v1/credentials` revealed the
  platform trust model: **only the owner can mint `*` or `admin` scoped
  keys** (403). The replacement was minted as
  scopes `["read", "send", "write"]` — provisioning needs read+write, send
  covers the future outbound lane — label `email-registry-ops-r2`, keyId
  `cd102e671eaf3329a3c1`.
- The new key was staged as the repo secret `WOOSH_MAIL_API_KEY` (sealed-
  box PUT against the repo's actions public key) and existed only in
  process memory until then — never printed, never on disk. Two earlier
  mint attempts were orphaned by staging-layer failures (a mis-named
  response field, then a b64-decode miss) — the script now pre-flights the
  sealed box BEFORE minting; the orphans were revoked alongside the old key
  (third bullet below).
- Revocations via the old key's admin scope (`DELETE
  /api/v1/credentials/{keyId}`), all HTTP 200 "stops working immediately":
  orphans `35a73a1d600050d8ed01`, `72fc05bab7fc9d942633`, then the old
  chat-pasted key `30f79917bb93d4d25021` (self-revocation accepted).
  Verification flip: old key `whoami` → **401**. The org's only live key is
  now the r2 key, held solely by production Convex env + the encrypted repo
  secret.

### 9.2 Adapter connection (the recorded upgrade-path step 1 — DONE)

- `.github/workflows/email-registry-ops.yml` gained a `set_woosh_mail_env`
  mode (`efccb38c`): pins `WOOSH_MAIL_API_KEY` (repo secret, Actions-masked),
  `WOOSH_MAIL_ORG_ID` (non-secret, from whoami) and `WOOSH_MAIL_API_VERSION`
  = 1.0.0 (the contract-version pin rule in
  `docs/WOOSH_INTEGRATION_CONTRACT.md`) into production Convex env.
- Run #8: all three set; post-change snapshot `orgKeySet: true`,
  `orgIdSet: true`, `legacyKeySet: false` — the org lane is now the only
  active Woosh channel on grand-starfish-982.
- probe runs (#10, #14) confirm the full v1 surface readable with the new
  key: whoami 200, domains 200, identities 200 (3 org mailboxes:
  `sentry@/atrium@/vega@woosh.dpdns.org`, created 2026-12-22), usage 200.

### 9.3 Upgrade-path execution (the recorded step 2 — executed, held at the last layer)

Three production `provision_aliases` runs took the v1 org lane
(`v1Lane: "org"`, `path: "v1-org-key"`) and fenced the failure down layer by
layer:

1. **Run #9 — 404 on every create.** The POST body carried an explicit
   `domain: woosh.dpdns.org`; the platform resolves that as an org-scoped
   domain lookup, and the org owns no domain row (probe: the platform row's
   `org_id` ≠ this org's id). Fix `f0a7d37a`: omit the field — the v1 spec
   marks `domain` "optional; platform domain by default", and the org's
   three existing mailboxes prove creation on the platform default works.
2. **Run #11 — 409 on every create** (domain fix deployed; the status-only
   notes could not say WHY). Run #13 after `24e70a56` captured the refusal
   bodies — the decisive evidence:
   - `support@`: `"address already exists — pick a different local part
     (you can check existing addresses on the Identities tab)"` — the org
     workspace claim recorded in §3, unchanged.
   - `billing@ legal@ dpo@ security@ noreply@` (all five): `"address is
     already claimed as a personal/testing inbox on the platform domain —
     choose another"` — **the §3 legacy receive-only inboxes themselves
     block their own upgrade**. The honest fallback of the earlier round is
     now the only obstacle between the aliases and persistent typed
     mailboxes.
3. **No provisioning code, credential or scope defect remains** — the
   platform's name layer is the sole hold.

### 9.4 The two zero-cost unlocks (owner-side, then one re-run finishes it)

1. **Immediate**: delete the five legacy inboxes (`billing/legal/dpo/
   security/noreply@woosh.dpdns.org`) in the Woosh owner console (or with
   the master key) to release the claims, then re-run `provision_aliases` —
   the five upgrade to persistent typed mailboxes (`kind: mailbox`, storage
   enabled) on the first pass. They currently carry no mail (emptied after
   the §3 delivery proofs).
2. **Passive**: the claims expire with the inboxes' TTL (~72 h from
   creation ≈ 02:37 UTC 2026-12-26) — after that, the same re-run upgrades
   all five.

`support@` remains gated on the master key / console org-claim resolution
(§7.1), unchanged. All credentials stay out of logs, reports and source;
this document records keyIds only, which authenticate nothing.
## 10. GO-ahead re-run — claims still stand; legacy fallback rate-limited; auto-finish scheduled (2026-12-23)

Trigger: owner GO on the §9.4 unlock 1 (delete the five legacy inboxes,
then re-run `provision_aliases`).

- **provision_aliases** (`51259437539`, #15, head `4460917d`): all five v1
  creates again **409** "address is already claimed as a personal/testing
  inbox on the platform domain" — fresh, dated evidence that the console
  deletion had **not landed yet** at 05:48 UTC. support@ unchanged:
  409 "address already exists" → read with the org key 401 →
  `claimed-elsewhere`. Rig verdict: `allProvisioned: false`,
  `path: "v1-org-key"`, `v1Lane: "org"` (expected hold, no defect).
- **New discovery — legacy fallback lane rate-limited**: the rig's honest
  fallback (anonymous `POST /api/inbox`) hit `429 "too many inboxes created
  from this network - try again in an hour"` on dpo/security/noreply
  (billing/legal/support classified `claimed-elsewhere` before the limiter
  closed). The limiter binds the GitHub-hosted runner egress network, not
  the org lane: v1 creates under `WOOSH_MAIL_API_KEY` are unaffected, and
  once the claims release, the v1 lane succeeds without touching the
  fallback at all. Recorded so a future mixed-state run (claims partially
  released within the same hour) is understood, not misread as a defect.
- In-run baseline re-verified, zero drift: whoami 200 (r2 key
  `cd102e671eaf3329a3c1`), identities 3 (`sentry@/atrium@/vega@`,
  created 2026-12-22), domains 200 (platform row owned by the
  platform-owner org), `orgKeySet/orgIdSet true`, `legacyKeySet false`,
  Brevo transactional event feed ACTIVE (`eventCount: 25`).
- Deletion reachability (recorded once, from the live specs): the claim
  release is reachable **only owner-side** — `POST /api/inbox/{address}/
  deactivate` welds the name permanently ("the address can never be
  claimed or re-created") and is auth-gated to inbox token / owning scoped
  key / master key anyway; `DELETE /api/inbox/{address}` empties messages
  only; the v1 identity surface cannot see platform personal/testing
  inboxes. This session holds no credential for any of those lanes by
  design (master key and inbox tokens never enter chat/logs/repo; the r2
  key lives only in Convex production env + the encrypted repo secret).
- Completion wiring (zero cost, idempotent, no credential change):
  1. **Near-term auto-check** — scheduled agent job 2026-12-23 14:00 UTC:
     probe first (skip if the five already appear as org mailboxes), else
     dispatch `provision_aliases` and record the verdict here.
  2. **Post-TTL finisher** — scheduled agent job 2026-12-26 03:40 UTC
     (claims TTL ≈ 02:37 UTC): same skip-if-done / dispatch / record logic.
  3. **Instant path unchanged**: owner deletes the five in the Woosh
     console (master key or platform-admin session) → say the word →
     immediate dispatch; every later scheduled job then lands as a
     skip-if-done no-op.
- No env, DNS, zone or credential change in this round. Evidence: run id +
  keyIds + addresses only.

### §10 addendum — GO re-run #2 (11:48 UTC) and production push of the record

- **provision_aliases** (`51324481277`, #16): all six names still
  `claimed-elsewhere`; the five v1 creates returned the identical 409
  "address is already claimed as a personal/testing inbox on the platform
  domain" — claims re-confirmed standing at 11:48 UTC. No 429s this hour
  (the anonymous-fallback limiter had cleared; classification came via
  exists → key-read 401). Baseline unchanged (whoami 200, r2 key
  `cd102e671eaf3329a3c1`, `orgKeySet/orgIdSet true`, `legacyKeySet false`).
- Standing conclusion unchanged: the claim release is owner-side only
  (Woosh console with master key / platform-admin session) or passive at
  the claims' TTL ≈ 02:37 UTC 2026-12-26. Both scheduled finishers remain
  armed (same-day check 14:00 UTC, post-TTL 2026-12-26 03:40 UTC); each is
  skip-if-done, idempotent, and appends its verdict here.
- This commit is the production push of the round's record; the standard
  pipeline (Tests, CodeQL, E2E smoke, Build APK, Deploy to Production)
  gates it as on every ops commit.

### §10 addendum — early auto-check (00:30 UTC 2026-12-24): claims still standing, no retry

- Early scheduled auto-check: probe first (`51473655815`, #17, 00:30 UTC, success) showed
  **0 of 5** functional aliases present as org identities (identity inventory still exactly
  3: `sentry@/atrium@/vega@`), so `provision_aliases` was dispatched (`51473915209`, #18,
  00:32 UTC, failure as expected). Verdict: **provisioned 0/5** — all six names remain
  `claimed-elsewhere`; the five v1 creates returned the identical 409 "address is already
  claimed as a personal/testing inbox on the platform domain" (support@: 409 "address
  already exists"). The owner console deletion has **not landed yet**; no retry, per the
  standing rule.
- Baseline fresh-verified, zero drift: domain verified (platform row), org key active
  (org `1a8196b23217b644eb26cc80626a07c6`), legacy key not-set, Brevo event feed active
  (`eventCount: 25`). Rig: `allProvisioned: false`, `persistentEverywhere: false`,
  `path: "v1-org-key"`, `v1Lane: "org"` (expected hold, no defect).
- Release remains owner-side only (Woosh console with master key / platform-admin session)
  or passive at the claims TTL ≈ 02:37 UTC 2026-12-26; the post-TTL finisher (2026-12-26
  03:40 UTC) stays the armed path, skip-if-done. No env, DNS, zone or credential change.

### §10 addendum — post-TTL finisher (03:40 UTC 2026-12-26): claims did NOT expire, provisioned 0/5

- Scheduled post-TTL finisher fired on time (job 584468, 03:40 UTC). Probe first
  (`51891855339`, #22, 03:41 UTC, success): identity inventory still exactly 3
  (`sentry@`/`atrium@`/`vega@`) → **0 of 5** functional aliases present as org
  identities, so the upgrade had NOT already happened; `provision_aliases` was
  dispatched (`51892101422`, #23, 03:44 UTC, failure as expected).
- Verdict: **provisioned 0/5** — all five v1 identity creates (billing@, legal@, dpo@,
  security@, noreply@) returned the identical 409 "address is already claimed as a
  personal/testing inbox on the platform domain"; support@ returned 409 "address
  already exists" as before. The legacy-inbox fallback now classifies every name as
  `claimed-elsewhere` ("exists elsewhere; read with this key failed (401)").
  Rig: `allProvisioned: false`, `persistentEverywhere: false`.
- **The claims did not expire at the expected TTL ≈ 02:37 UTC** — still standing
  ~67 minutes after the window, byte-identical 409 text. No retry, per the standing
  rule (the refusal is deterministic; a re-run would only re-confirm it).
- Baseline fresh-verified in the same probe, zero drift: domain verified (platform
  row), org key active (org `1a8196b23217b644eb26cc80626a07c6`, keyId
  `cd102e671eaf3329a3c1`), `orgKeySet/orgIdSet true`, `legacyKeySet false`, Brevo
  event feed active (`eventCount: 25`), Woosh health ok.
- Conclusion unchanged: claim release is owner-side only (Woosh console with master
  key / platform-admin session). The TTL-based expiry assumption from the earlier
  round is now falsified by observation — the five claims have no self-expiry, or
  their TTL runs longer than documented. No env, DNS, zone or credential change in
  this round. Evidence: run ids + keyIds + addresses only.
