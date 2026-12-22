# Woosh Workspaces — Brevo production email provider migration (audit + procedure)

> **REJECTED — NON-EXISTENT DOMAIN (2026-12-23):** `practicepro.ng` is NOT a PracticePro domain (NXDOMAIN, verified 2026-12-22; owner direction 2026-12-23). NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION. References below are historical context for the correction only — they never represent operational configuration, an outstanding action, or a launch requirement. The operational domain is the owner's existing `woosh.dpdns.org` infrastructure.

Date: 2026-12-22 · Brief: "WOOSH WORKSPACES — BREVO PRODUCTION EMAIL PROVIDER MIGRATION"
Scope: the live Woosh Workspaces platform (`woosh.dpdns.org`), its DNS, and the PracticePro-side email architecture.

## 1. What `cf` actually is (Phase One answer)

`cf` is the **Woosh Workspaces platform's own outbound provider id for
Cloudflare** — one of three built-in per-domain outbound providers the
platform implements:

```
outboundProvider ∈ "none" | "cf" | "brevo" | "resend"
```

Verified against the platform's published OpenAPI 3.1 contract
(`https://woosh.dpdns.org/openapi-workspaces-v1.json`, `Domain` schema and
`PATCH /api/v1/domains/{id}`), the console app (`/console`, rendered by
`/console-app.js` — the domain editor offers exactly `none / cloudflare /
brevo / resend`), and `llms.txt`:

- `POST /api/v1/send {"from":"support@woosh.dpdns.org",…}` — *"from-address
  spoofing is rejected; **the platform domain sends via Cloudflare**"*.
- Console Send tab: *"The platform domain sends via Cloudflare; customer
  domains need an outbound provider configured on the domain."*

So: **`cf` is the platform's Cloudflare send path (Cloudflare's outbound
email machinery on the platform domain), NOT Cloudflare Email Routing's
inbound forwarding, and NOT an SMTP adapter.** It is the active outbound
provider for the shared platform domain `woosh.dpdns.org` today.

What `cf` is NOT (explicitly checked):
- Not Cloudflare Email Routing inbound — inbound reception is a separate
  axis (`inboundMode ∈ none|platform|external`), preserved untouched.
- Not a custom SMTP implementation — SMTP submission credentials exist in
  the platform but are "managed + revocable here; actual submission needs
  an external relay".

## 2. Live topology (verified 2026-12-22 via DNS + live API surfaces)

| Piece | State | Evidence |
| --- | --- | --- |
| MX records | `route1/2/3.mx.cloudflare.net` (priorities 53/32/69) | `dig MX woosh.dpdns.org` |
| Cloudflare DKIM | `cf2024-1._domainkey` TXT present | `dig TXT cf2024-1._domainkey.woosh.dpdns.org` |
| Cloudflare SPF | `v=spf1 include:_spf.mx.cloudflare.net ~all` | `dig TXT woosh.dpdns.org` |
| Brevo domain ownership code | `brevo-code:204be9ec7f5336c3bde5b0f5a97eb4c2` TXT present | `dig TXT woosh.dpdns.org` |
| Brevo DKIM 1 | `brevo1._domainkey` CNAME → `b1.woosh-dpdns-org.dkim.brevo.com` + `brevo17.dkim.brevo.com`, RSA key published | `dig TXT brevo1._domainkey.woosh.dpdns.org` |
| Brevo DKIM 2 | `brevo2._domainkey` CNAME → `b2.woosh-dpdns-org.dkim.brevo.com` + `brevo18.dkim.brevo.com`, RSA key published | `dig TXT brevo2._domainkey.woosh.dpdns.org` |
| DMARC | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` (monitoring policy retained) | `dig TXT _dmarc.woosh.dpdns.org` |
| Platform liveness | `GET /api/health` → `{"ok":true,"domain":"woosh.dpdns.org",…}` | live probe |
| Branded tracking subdomain | intentionally not configured | owner brief |

The four Brevo authentication records match what the owner reported
(domain authenticated, DKIM 1 + 2 verified, DMARC verified).

## 3. The switch mechanism (exact)

The platform already implements the Brevo adapter — **no code needs to be
written in the Woosh Worker**. The provider switch is configuration on the
domain row:

```
PATCH /api/v1/domains/{id}
{
  "outboundProvider": "brevo",
  "outboundConfig": { "apiKey": "<BREVO_API_KEY>" }   // stored server-side, never returned
}
```

- `outboundConfig.apiKey` is stored server-side and never returned by the
  API (matches the brief's secret rules: never frontend, never Git, never
  logs, never an API response).
- The platform records every outbound send in `Outbound`:
  `{status: queued|sent|failed|bounced|rejected, provider,
  providerMessageId, error, fromAddress, toAddress, createdAt}` — provider
  message IDs and delivery outcomes are native (brief §3 safeguards).
- `POST /api/v1/send` supports an `Idempotency-Key` header ("replays the
  original result instead of re-sending") — duplicate-send protection is
  native.
- Recovery: switching `outboundProvider` back to `"cf"` restores the
  previous behaviour (the cf path is not removed — it stays a selectable
  provider on the domain), so the migration is reversible by configuration.

**Access constraint (verified):** the platform domain is `shared: true`
("read-only for organisations" — `Domain` schema). The org console renders
shared domains WITHOUT the provider editor (`console-app.js`:
`d.shared ? '' : <Verify/Detail buttons>`), and the admin console
(`/admin-app.js`) exposes only `/api/admin/{overview,orgs,plans,audit}` —
no domain-provider surface. Therefore the platform-domain switch is a
**platform-owner action** (master key or platform-admin session), not
something an org key — or this session — can perform.

## 4. SPF / DKIM / DMARC verdict (Phase Five — investigation result)

**No SPF modification is necessary or recommended.** Evidence:

1. **Brevo's official domain authentication** ("Authenticate your domain
   with Brevo (Brevo code, DKIM, DMARC)", help.brevo.com article
   12163873383186) requires exactly three record types: the Brevo code
   (TXT), DKIM (1 TXT or 2 CNAME selectors), and DMARC (TXT). It does not
   ask for an SPF include on the customer domain. All three are already
   published and verified for `woosh.dpdns.org`.
2. **Which domain SPF evaluates:** receiving servers evaluate SPF against
   the SMTP envelope MAIL FROM (Return-Path), never the visible From:
   domain. Brevo keeps the envelope address on a Brevo-operated bounce
   domain ("at Brevo, as at most ESPs, that envelope address stays on a
   domain operated by the platform" — dmarc.com's Brevo alignment guide).
   SPF therefore passes on Brevo's own infrastructure, and **SPF alignment
   with `woosh.dpdns.org` is not expected** for Brevo-sent mail.
3. **DMARC alignment is carried by DKIM alone** — Brevo signs outbound
   mail with the `brevo1`/`brevo2` selectors published for
   `woosh-dpdns-org`, so the DKIM `d=` domain is `woosh.dpdns.org`, which
   aligns (relaxed) with the From: domain. DMARC requires only ONE aligned
   mechanism; DKIM carries it. Adding a Brevo SPF include would be
   superfluous ("a superfluous `include` merely burns through SPF's budget
   of ten DNS lookups without bringing anything in return").
4. **Preservation:** the current SPF record
   (`v=spf1 include:_spf.mx.cloudflare.net ~all`) is exactly what keeps
   Cloudflare Email Routing authorised — Phase Seven's non-negotiable.
   It must stay untouched.

Verification caveat (honest): DNS visibility is not signing proof. DKIM
signing, DMARC alignment and Return-Path can only be confirmed from the
headers of an actually delivered message — that belongs to the live
delivery test (§6), and its checklist is below.

## 5. Delivery logging & monitoring (Phase Eight — platform-native)

No new monitoring subsystem is introduced (brief constraint). The platform
already provides:

- Per-send record: `Outbound` (provider, providerMessageId, error,
  status) — retrievable via `GET /api/v1/outbound/{id}`.
- Event feed: `GET /api/v1/deliveries` (direction inbound|outbound|webhook).
- Push: org webhooks with `X-Woosh-Signature: t=<ms>,v1=HMAC-SHA256("<t>.<body>", secret)`
  (reject >5 min), 3 delivery attempts then dead-letter + replay endpoint +
  per-endpoint delivery log. Outbound provider events (bounce/blocked)
  surface through the platform's own provider handling; a Brevo-side
  transactional webhook would be a platform-internal choice inside the
  Worker and is NOT required for this migration.
- On the PracticePro side, the central registry work (same date) records
  every Brevo send in `email_deliveries` with provider message id + error
  classification, and surfaces recent failures in the founder panel.

## 6. Live production delivery test plan (Phase Six — execution needs the owner's two inputs)

1. **API connectivity** — after the switch, `POST /api/v1/send` from an
   owned identity (or the console Send tab) must return
   `{"outbound":{"status":"sent",…}}` with a `providerMessageId` and no
   credential material anywhere in the response/logs.
2. **Actual delivery + header evidence** — send to an authorised external
   mailbox; verify in the received headers: `DKIM-Signature` d=woosh.dpdns.org
   (selector brevo1 or brevo2), `Authentication-Results` SPF/DKIM/DMARC,
   Return-Path on the Brevo bounce domain, Received chain via Brevo.
3. **Application workflow** — the console's built-in
   "Run delivery self-test (send to myself)" exercises the outbound
   provider AND the inbound path in one step; the result lands in Messages.
   Also send one real transactional workflow (e.g. a signup-OTP test via
   the receive-only API).
4. **Failure handling** — invalid recipient (rejected, recorded in
   Outbound as failed/rejected with `error`), missing/invalid API key
   (provider error recorded; cf fallback is MANUAL — re-select `cf` on the
   domain — no automatic fallback by design), missing configuration
   (`outboundProvider: brevo` without a stored key fails loudly, never
   fabricates success).

## 7. What this session implemented (PracticePro side, deployed to production)

The 2026-12-22 central email architecture work — the central registry,
sender identity, provider seam, bounded retries, idempotency keys,
`email_deliveries` delivery records, founder-panel registry snapshot,
and the repo-wide hardcoded-address guard — was completed and deployed to
production through the established pipeline. Completion work done this
session: the two claimed-but-missing test files were written
(`emailRegistry.test.ts`, `hardcodedEmailGuard.test.ts`), stale assertions
fixed, the last independent hardcodes moved onto the registry
(`productConfig.ts`, `Settings.tsx`, `BroadcastConsole.tsx`), a real union
type error fixed in the provider seam, and the dependency-security gate
unblocked (`mammoth` ReDoS non-breaking bump to 1.12.3; `@capacitor/cli`
reclassified to devDependencies where build tooling belongs).

**Production-reality correction (important):** `practicepro.ng` is
UNREGISTERED (NXDOMAIN, verified 2026-12-22). The registry's unconfigured
domain-defaults (`support@practicepro.ng` …) are therefore UNDELIVERABLE,
and the 2026-11-24 owner direction bans fictitious addresses on contact
surfaces. The registry now applies the same honest-bridge rule the sender
already used: `renderableAddress()` (server) and the client mirror's
display fallback resolve an unprovisioned role to the REAL operational
mailbox (`practiceprosystems@gmail.com` / `practiceproindex@gmail.com`),
flagged in the founder panel — domain-defaults stay only in diagnostics,
never on a public surface. Public-surface rendering is unchanged from the
pre-registry status quo (real inboxes), now registry-driven and guarded by
tests; when the owner provisions real aliases, setting the `EMAIL_*` /
`VITE_EMAIL_*` overrides moves every surface off the bridge with no code
change.

## 8. Owner actions required to complete the provider switch (the two inputs)

1. **Generate the Brevo API key** for Woosh Workspaces (Brevo → SMTP & API
   → API keys; transactional permission; the sending domain is already
   authenticated, so any `*@woosh.dpdns.org` sender is valid).
2. **Apply the switch on the platform domain** with platform-owner access
   (master key or platform-admin session), either:
   - API: `PATCH /api/v1/domains/{id}` with the body in §3 (`{id}` = the
     domain row id for `woosh.dpdns.org` from `GET /api/v1/domains`); or
   - Worker admin internals / source config if the platform's admin
     surface exposes the platform-domain provider in the owner's build
     (the Worker source lives on the owner's separate GitHub account —
     no access from this session, a standing blocker since 2026-12-03).

Then run the §6 test plan (the console self-test covers Test 3's loop in
one click) and record the header evidence in the delivery register.
Rollback at any point: re-select `cf` on the same domain row.
