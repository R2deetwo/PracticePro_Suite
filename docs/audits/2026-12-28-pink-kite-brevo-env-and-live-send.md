# 2026-12-28 — Pink-kite Brevo env + live send round (Path B step 1)

> Owner message 2026-12-28: pink-kite prod deploy key provided (org invite
> accepted — the "fictitious dbs" resolved), NEW Brevo account completed
> (IP allowlist disabled for Convex egress; `woosh.dpdns.org` DNS-authenticated
> — Brevo code + DKIM×2 + DMARC verified; sender `noreply@woosh.dpdns.org`
> authorized; RESTRICTED key `breVosend` minted with "Transactional email:
> All", the 2026-12-27 key revoked). Owner asked: (1) exact Brevo env var
> names + references, (2) the names to set in Convex Production, (3) a live
> send test expecting `201` from `POST /v3/smtp/email` with zero `401` /
> sender errors. This round answers all three and completes the pink-kite
> env set. Old deployment `grand-starfish-982` left byte-untouched per the
> Path B freeze.

## 1. THE ANSWER — exact Brevo env var names expected by the Convex backend

| Env var | Role | Referenced at |
|---|---|---|
| `PracticePro_Vega_Mailer` | **PRIMARY Brevo API key** (checked first) | `convex/communications.ts:382` (`sendEmailCore`), `convex/emailOps.ts:80` (`brevoKey()`), `convex/emailE2ETest.ts:148,211,489`, `convex/debug_env.ts:44-45`, `emailOps:opsStatus` `keyVarName` |
| `BREVO_API_KEY` | fallback key (backwards compat) | same lines as above |
| `BREVO_SENDER_EMAIL` | FROM identity — must be a Brevo-VERIFIED sender | `convex/emailRegistry.ts:175` (`senderIdentity()`); unset ⇒ flagged legacy Gmail bridge |
| `EMAIL_PROVIDER` | provider seam — `brevo` (default) \| `woosh` | `convex/emailRegistry.ts:234` (`emailProvider()`), consumed at `communications.ts:306` |
| `EMAIL_CONTACT_DOMAIN` | domain for functional aliases | `convex/emailRegistry.ts:105` (`contactDomain()`); client mirror `VITE_EMAIL_CONTACT_DOMAIN` baked at build (`src/config/functionalContacts.ts:90`) |
| `EMAIL_SUPPORT_ADDRESS` / `EMAIL_BILLING_ADDRESS` / `EMAIL_LEGAL_ADDRESS` / `EMAIL_DPO_ADDRESS` / `EMAIL_SECURITY_ADDRESS` / `EMAIL_NOREPLY_ADDRESS` | per-role alias overrides (configured=true only when set) | `convex/emailRegistry.ts:81-88` (`FUNCTIONAL_ROLES`), resolved via `functionalAddress()` |
| `EMAIL_OWNER_NOTIFY_ADDRESS` | internal ops recipient (founder signup notify etc.) | `convex/emailRegistry.ts:183-186` |

Adjacent but NOT Brevo: `WOOSH_API_KEY` (legacy gatehouse/OTP lane),
`WOOSH_MAIL_API_KEY` + `WOOSH_MAIL_ORG_ID` (Workspaces v1 outbound adapter —
only consulted when `EMAIL_PROVIDER=woosh`). Brevo's REST call itself is
`https://api.brevo.com/v3/smtp/email` with header `api-key` — no SMTP
password vars exist in this codebase.

**Owner action answered:** the secret goes into `PracticePro_Vega_Mailer`
(primary name — the founder panel and every test read it first). It is now
set programmatically (below), so no dashboard paste is needed.

## 2. Pink-kite env audit + completion (deployment `curious-warthog-757`, project `convex-pink-kite`, org `practicepro-systems-nigeria-limited`, region eu-west-1)

Probed with the owner-provided prod deploy key (`prod:curious-warthog-757|…`,
custody store `/home/z/my-project/config/convex-deploy-keys.env`, never
echoed). Tools: `scripts/sync_convex_env.py` (compare/fill, secrets never
printed), `scripts/probe_convex_env_var.py`, `scripts/probe_firebase_fields*.py`,
`scripts/fix_firebase_json.py`.

- Found 24/26 vars already present (the owner's earlier paste), all 20
  shared non-secret + most secret values byte-identical to
  `grand-starfish-982`. `EMAIL_PROVIDER` unset on both ⇒ brevo default (correct).
- Missing: `CHAKRA_ACCESS_TOKEN1`, `CHAKRA_ACCESS_TOKEN2` (spares; code reads
  only `CHAKRA_ACCESS_TOKEN`) → **filled byte-for-byte** from the continuation
  deployment. Env NAME parity now 26/26.
- `PracticePro_Vega_Mailer` still held the REVOKED 2026-12-27 key (`…-9jHv…`)
  → **replaced with the `breVosend` key** (masked verify: `…gfHG`; CLI:
  "Successfully set PracticePro_Vega_Mailer (on prod deployment
  curious-warthog-757)"). Custody store `config/brevo-new.env` rotated.
- `SITE_URL` deliberately differs: pink-kite `https://practice-pro-suite.vercel.app`
  vs grand-starfish `https://practice-pro-vega.vercel.app` — **kept as the
  owner set it**; confirm the post-cutover Vercel home before the Paystack
  callback env matters (open item §5.6).
- `BREVO_SENDER_EMAIL=noreply@woosh.dpdns.org` and the five `EMAIL_*` role
  overrides carried over byte-identical — the branded-From + registry
  configuration from the 2026-12-23 ops round reproduces exactly.

### FIREBASE_SERVICE_ACCOUNT_JSON — real bug found and fixed on pink-kite

Both deployments store the service-account JSON wrapped in LITERAL single
quotes (`'{…}'` on grand-starfish; `''{…}'` on pink-kite — a hand-paste
artifact). `convex/pushNotificationsNode.ts:276` does a strict
`JSON.parse(serviceAccountJson)` → every FCM dispatch fails
`INVALID_SERVICE_ACCOUNT`. **Push notifications have been silently failing
honestly on BOTH deployments.** Same service account on both
(`project_id=practicepro-42178`, `private_key_id=61c6006e…`).

- pink-kite: **FIXED** — quotes stripped, JSON validated (project_id /
  client_email / private_key + PEM markers present), re-set via env, verified
  through `convex env get` (clean JSON, parses).
- grand-starfish-982: **NOT TOUCHED** (Path B freeze). One-line fix available
  (`scripts/fix_firebase_json.py` with the continuation key) whenever the
  owner unfreezes it — flagged, owner decision.

## 3. Functions deployed to pink-kite prod

`npx convex deploy` with the prod key at repo HEAD `314b3ff` (clean tree;
node_modules restored first via `npm ci --ignore-scripts`, 692 packages).
Result: **schema + all functions live** on
`https://curious-warthog-757.eu-west-1.convex.cloud` (table indexes printed;
✔ Deployed). Notes:

- `convex.json`'s `project` field (old `convex-pink-jacket-30ba5`) is ignored
  under deploy-key auth — the key alone targets the pink-kite project.
  No repo edit needed.
- Crons are now registered on pink-kite; on the (near-empty) DB they are
  no-ops or honest "not configured" records. No traffic leaves the live app:
  the production frontend still points at `grand-starfish-982`.

## 4. LIVE TESTS — owner ask #3 (all green, zero 401 / sender errors)

1. **Direct Brevo API** (`scripts/brevo_smoke.py`, new key):
   - `GET /v3/senders` → HTTP **403** — expected: a RESTRICTED
     "Transactional email: All" key has no senders-management scope. Not an error.
   - `POST /v3/smtp/email` (from `noreply@woosh.dpdns.org` to the owner's
     provisioned Woosh inbox) → HTTP **201**, messageId
     `<202612271809.23884732718@smtp-relay.mailin.fr>`, marker
     `PP-BREVO-SMOKE-1798394996907`.
2. **Convex-path registry snapshot** (`emailOps:opsStatus` on pink-kite):
   `brevo.apiKeySet=true` via `PracticePro_Vega_Mailer`; `sender =
   noreply@woosh.dpdns.org, legacy=false, source=env`; `provider=brevo`;
   billing/legal/dpo/security/noreply roles configured from env; support
   honestly unprovisioned (pre-existing warning).
3. **Convex-path REAL signup-verification send** —
   `npx convex run myFunctions:sendVerificationEmail
   '{"email":"noreply@woosh.dpdns.org","code":"482913","purpose":"signup"}'`
   → `email_deliveries` row: `status="sent"`, `provider=brevo`,
   messageId `<202612271812.40715662898@smtp-relay.mailin.fr>`, subject
   "PracticePro — Your Verification Code". This is the exact function the
   signup flow schedules (`myFunctions.ts:2255,2533,2588`).
4. **Independent concurrent evidence** — while the probes ran, a real signup
   test on pink-kite (`y38ngtv53a@woosh.dpdns.org`, "Teeters Peters") produced
   three more `sent` rows: "PracticePro Vega — Your Verification Code",
   "Welcome to PracticePro Vega!", and the founder notify "New Vega Signup:
   Teeters Peters". The signup email pipeline is END-TO-END SENDING on the
   cutover target with the new account.
5. Brevo per-message events (`GET /v3/smtp/email/<messageId>`, via
   `checkBrevoMessage` and direct) → persistent **404** on BOTH messages
   (10+ min) — on the NEW account transactional event tracking appears not
   yet enabled (the same dashboard toggle the owner confirmed on the OLD
   account on 2026-12-23). Sends are unaffected (201 + `sent` records prove
   acceptance). Open item §5.1.

## 5. Open items (for the next rounds)

1. **Enable Brevo transactional event tracking** on the NEW account
   (dashboard) → then `emailE2ETest:checkBrevoMessage` verdicts
   (SENT/DELIVERED/…) work again; today they honestly report NO-EVENTS-YET.
2. **Live backend key decision** — `grand-starfish-982` still carries the OLD
   Brevo account's key (`xkeysib-8b51…4Ksz…`). If that key was revoked in
   this rotation, LIVE signup emails are failing until either the new key is
   pasted into `PracticePro_Vega_Mailer` there (one dashboard paste) or the
   cutover completes. Path B freeze respected; owner decides.
3. **grand-starfish-982 FCM quote bug** — same literal-quote defect fixed on
   pink-kite; live push is failing `INVALID_SERVICE_ACCOUNT` until fixed.
   Frozen per Path B; owner decision.
4. `support@woosh.dpdns.org` remains unprovisioned (409 "reserved by an
   organisation workspace" — owner console confirmation pending from the
   2026-12-23 round). Honest registry warning continues.
5. **Data migration design** — pink-kite is NOT empty: it already holds at
   least one firm (a 17:42 UTC test send rode a real firmId) and the 18:12
   test signup user. The migration step must be import-into-nonempty or
   clean-first, decided BEFORE the snapshot import.
6. **Cutover checklist inputs** — confirm the post-cutover Vercel project
   (`practice-pro-suite` vs `practice-pro-vega`) so `SITE_URL` (Paystack
   callbacks) and the build-time `VITE_CONVEX_URL` agree; repo pins
   `convex@1.51.2` (lockfile) — the earlier ≥1.52.0 component requirement
   item stays open for the cutover round.
7. **Repos consolidation** (owner instruction: two GitHub repos → one source
   of truth) — not started this round.

## Custody

Both secrets stay in the off-repo custody stores
(`/home/z/my-project/config/convex-deploy-keys.env`,
`config/brevo-new.env`, 0600). No secret value appears in this record, the
worklog, or any command output (masked probes throughout).
