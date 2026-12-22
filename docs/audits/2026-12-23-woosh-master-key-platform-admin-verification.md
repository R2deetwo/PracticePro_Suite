# Woosh Workspaces — platform master key, platform-admin bootstrap and Brevo activation readiness (verification record)

Date: 2026-12-23 · Method: live production surfaces only (headers, published API
contracts, console/admin app assets, credential-free and wrong-key probes, DNS).
No secret was read, printed, stored or transmitted at any point.

## 1. What hosts `https://woosh.dpdns.org` (verified live)

- Served by a **Cloudflare Worker bound to the custom domain**:
  `server: cloudflare`, `cf-ray: …-HKG`, proxied anycast IPs
  (`104.21.24.137`, `172.67.218.246`, `2606:4700:3037::…`), zone NS
  `melany/cory.ns.cloudflare.com`.
- **One Worker serves both surfaces** on the same host (llms.txt: Workspaces
  v1 runs "on the same host" as the legacy API): the legacy **"Woosh Email
  Testing API 1.9.0"** (`/openapi.json`, 16 paths) and **"Woosh Workspaces
  API v1"** (`/openapi-workspaces-v1.json`, 34 paths, org-scoped `wsk_` keys).
- Per previous engineering work the Worker is `woosh-temp-mail` (the worker
  name is not exposed in external headers — Cloudflare custom domains hide
  it; owner-side confirmation: dash.cloudflare.com → Workers & Pages →
  woosh-temp-mail → Settings → Domains & Routes shows `woosh.dpdns.org`).
- Liveness: `GET /api/health` → `{"ok":true,"domain":"woosh.dpdns.org",…}`.

## 2. Is the production `API_KEY` secret configured? (no exposure)

- The master key is a **Worker secret**: legacy OpenAPI 1.9.0 documents
  `masterKeyAuth` as *"The site owner's master key (Worker secret) —
  required for key management endpoints"*, delivered via the `X-API-Key`
  header. This matches the prior engineering identification of the secret
  name `API_KEY`.
- Live behaviour is **consistent with a configured secret**: the Worker
  fails loudly and distinguishes lanes —
  - `GET /api/keys` with **no** credential → `403 "key management requires the master key"`;
  - `GET /api/keys` with a deliberately wrong key → `401 "invalid API key"`
    (the comparison branch is live);
  - `/api/admin/*` with no or wrong key → `401 "platform admin access
    required (master key or platform admin session)"` (auth gate runs first,
    before any state disclosure).
- Honest limit: external probes **cannot cryptographically prove** a secret
  is present (an unset secret bound in code fails the same 401 path).
  Owner-side conclusive check without exposing anything:
  dash.cloudflare.com → Workers & Pages → woosh-temp-mail → Settings →
  **Variables and Secrets** → `API_KEY` listed (value permanently hidden),
  or `npx wrangler secret list` (names only).

## 3. Is the rotated key still the active credential?

- The key's **value is unavailable to this session** (secrets are never
  stored or transmitted here; the Worker source and Cloudflare account are
  owner-side — standing blocker since 2026-12-03). Therefore the only valid
  test is one authenticated call by the owner with the retained value:
  `curl -s -o /dev/null -w '%{http_code}' https://woosh.dpdns.org/api/admin/overview
  -H "X-API-Key: <retained>"` → **200 = active**, **401 = stale → rotate**
  (procedure in §5). The platform fails loudly (401), so there is no
  silent-degradation risk.

## 4. Has `POST /api/admin/bootstrap` ever completed? / does an initial platform admin exist?

- Both questions are **externally indeterminable by design**: bootstrap and
  admin reads are auth-gated first (identical 401 with no key and with a
  wrong key), so no state leaks to unauthenticated callers.
- With a valid master key the answer is one safe call away:
  `POST /api/admin/bootstrap` on an already-bootstrapped platform returns a
  conflict (no reset, no overwrite — the endpoint is idempotent by design
  and the admin console explicitly says accounts are "bootstrap[ped] with
  the master key first"), or inspect `GET /api/admin/audit` for the
  bootstrap/actor events. A 409/already-bootstrapped response implies an
  initial platform administrator exists.
- The admin console (`/admin-app.js`) confirms the model: unlock with the
  master key (`x-api-key`) **or** sign in as an account flagged
  `isPlatformAdmin`; bootstrap elevates an existing signed-up account
  (`/api/auth/register` → `POST /api/admin/bootstrap` with the master key).

## 5. Exact `API_KEY` rotation procedure (only if §3 fails or the retained value is lost)

1. **Generate** (owner machine, never in the repo):
   `python3 -c "import secrets; print('wk_' + secrets.token_urlsafe(32))"`
   (`wk_` prefix matches the admin gate's documented master-key format).
2. **Retain first**: store immediately in the owner's password manager.
   Cloudflare shows the secret value only at write time; the value must
   never enter Git, frontend code, logs or chat.
3. **Deploy**: from the Worker repo directory:
   `npx wrangler secret put API_KEY` → paste the new value when prompted.
   `wrangler secret put` updates the secret on the **already-deployed**
   Worker directly — no code change and no bundle redeploy is required, and
   a later `wrangler deploy` preserves existing secrets.
4. **Verify** (no exposure): `GET /api/admin/overview` with the new key →
   200; `GET /api/keys` with the new key → 200 (lists key IDs/labels only).
5. **Invalidation**: the previous value stops working the moment the new
   secret is applied (single active master key). Scoped keys (`wk_…` legacy,
   `wsk_…` v1 org) are stored hashed server-side and are unaffected.
6. Platform data, orgs, administrators: untouched by a secret rotation.

## 6. Platform-admin bootstrap procedure (only if §4 shows it was never completed)

1. Sign up the owner's admin account: `/console` → Create account, or
   `POST /api/auth/register {"email":"<owner>","password":"…","name":"…"}`
   (skip if the account already exists — do not create duplicates).
2. Elevate it with the master key via the documented `X-API-Key` mechanism:
   `POST /api/admin/bootstrap` with header `X-API-Key: <master key>` and the
   admin account's email in the JSON body (the platform fails loudly: a
   schema mismatch returns 400 naming the required fields — read the error
   and adjust; a wrong field never mutates anything).
3. Verify: `GET /api/admin/overview` with the master key → 200; then sign
   in at `/admin` with the account — the console must not show "this
   account is not a platform admin".
4. **Do not** reset or touch any existing account/org; if bootstrap returns
   already-bootstrapped, stop — an admin already exists and no change is
   needed.

## 7. Shared-domain Brevo outbound activation + delivery self-test (after admin access)

1. Owner generates the Brevo API key (Brevo → SMTP & API → API keys,
   transactional permission). The key goes **only** into the platform PATCH
   — never into chat, Git or logs.
2. As platform owner (master key on the v1 lane):
   `GET /api/v1/domains` → note the row `id` for `woosh.dpdns.org`
   (`shared: true`, outbound currently `cf`), then
   `PATCH /api/v1/domains/{id}` with
   `{"outboundProvider":"brevo","outboundConfig":{"apiKey":"<BREVO_API_KEY>"}}`.
   The stored key is never returned by any response.
3. Self-test: console Send tab or
   `POST /api/v1/send {"from":"support@woosh.dpdns.org",…}` with an
   `Idempotency-Key` header → expect `{"outbound":{"status":"sent",…}}` with
   a `providerMessageId` and no credential material anywhere in the
   response. The console "Run delivery self-test (send to myself)" also
   exercises the inbound path in one step.
4. Header evidence (authorised external mailbox): `DKIM-Signature` d=
   `woosh.dpdns.org` selector `brevo1`/`brevo2`; `Authentication-Results`
   SPF/DKIM/DMARC; Return-Path on the Brevo bounce domain; Received chain
   via Brevo. Failure modes are loud and recorded in `Outbound`
   (failed/rejected + `error`); rollback = re-select `cf` on the same row.
5. No SPF change: DKIM alone carries DMARC alignment for Brevo mail
   (envelope stays on Brevo's bounce domain); the Cloudflare SPF include
   must stay exactly as it is.

## 8. Cloudflare Email Routing preservation (re-verified 2026-12-23)

| Record | Live value | State |
| --- | --- | --- |
| MX | `route1/2/3.mx.cloudflare.net` (53/32/69) | untouched |
| SPF | `v=spf1 include:_spf.mx.cloudflare.net ~all` | untouched, single record |
| Cloudflare DKIM | `cf2024-1._domainkey` TXT present | untouched |
| Brevo code | `brevo-code:204be9ec7f5336c3bde5b0f5a97eb4c2` TXT | present |
| Brevo DKIM 1/2 | `brevo1/brevo2._domainkey` CNAMEs live | present |
| DMARC | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` | monitoring mode retained |

Inbound reception (`inboundMode`) is a separate axis and remains untouched;
nothing in this task modified the zone, the Worker code, or any account.
