# Woosh Workspaces ↔ PracticePro email integration contract

> **REJECTED — NON-EXISTENT DOMAIN (2026-12-23):** `practicepro.ng` is NOT a PracticePro domain (NXDOMAIN, verified 2026-12-22; owner direction 2026-12-23). NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION. References below are historical context for the correction only — they never represent operational configuration, an outstanding action, or a launch requirement. The operational domain is the owner's existing `woosh.dpdns.org` infrastructure.

Status: **outbound contract v1 IMPLEMENTED on the PracticePro side (2026-12-24)** —
`convex/wooshMailAdapter.ts` v1.0.0 implements the published Workspaces v1
outbound surface (send, outbound-record retrieval, Idempotency-Key replay,
sender-ownership resolution, classified failures, HMAC webhook verification).
PracticePro keeps DELIVERING via Brevo by default (`EMAIL_PROVIDER=brevo`) —
switching to the Woosh lane is a one-env owner decision
(`EMAIL_PROVIDER=woosh`), never a code change. See the 2026-12-22 update
section below for the contract of record.

## 2026-12-22 UPDATE — Woosh Workspaces API v1 (the outbound contract exists)

The Woosh platform now publishes a versioned, org-scoped API ("Woosh
Workspaces API v1") that provides every outbound item this document
requested. Contract of record: `https://woosh.dpdns.org/openapi-workspaces-v1.json`
(OpenAPI 3.1; auth `X-API-Key: wsk_<keyId>_<secret>`, scopes
read|send|write|admin|*). The eight requested items map to:

| Requested item | v1 provision |
| --- | --- |
| Send endpoint | `POST /api/v1/send` (from = owned identity on a verified/platform domain; spoofing rejected; `Idempotency-Key` header replays the first result) |
| Delivery status | `GET /api/v1/outbound` / `GET /api/v1/outbound/{id}` → status `queued\|sent\|failed\|bounced\|rejected` + `providerMessageId` |
| Bounce & failure events | `GET /api/v1/deliveries` event feed (direction inbound\|outbound\|webhook) + signed webhooks |
| Inbound email processing | identities (`mailbox`/`shared_inbox`/`alias`/`forward`/`system`/`catch-all`) + `GET /api/v1/messages` + signed webhooks |
| Domain & sender verification | `POST /api/v1/domains` → `_woosh-verification` TXT → `POST /api/v1/domains/{id}/verify` (DoH checks TXT/SPF/MX/DMARC) |
| Usage information | `GET /api/v1/usage` (daily UTC counters vs plan limits) |
| Credential revocation | `POST/DELETE /api/v1/credentials` (org keys), SMTP submission credentials, instant revocation |
| Webhook signing scheme | `X-Woosh-Signature: t=<ms>,v1=HMAC-SHA256("<t>.<body>", secret)`, reject >5 min old, 3 attempts then dead-letter + replay |

Per-domain outbound provider model: `outboundProvider` ∈ `none|cf|brevo|resend`
(`PATCH /api/v1/domains/{id}` + `outboundConfig.apiKey`, stored server-side,
never returned). The shared platform domain `woosh.dpdns.org` sends via
Cloudflare (`cf`) and is read-only for organisations — its provider switch
is a platform-owner action.

**PracticePro decision (2026-12-22):** the provider seam stays `brevo`.
Routing PracticePro email THROUGH Woosh would add one indirection with no
capability gain; the adapter (`convex/wooshMailAdapter.ts`) therefore
remains the honest boundary — `EMAIL_PROVIDER=woosh` stays available if
the owner ever wants centralised sending/auditing inside Woosh (requires a
`wsk_` org key + configured provider on the chosen domain).

## What exists today (live, in production use)

Woosh is PracticePro's own **receive-only disposable-inbox service** at
`woosh.dpdns.org`, consumed by `convex/woosh.ts` — **contract v1
(receive-only)**, recorded here as the version of record:

| Endpoint | Purpose |
| --- | --- |
| `POST /api/inbox` `{localPart?, ttl}` | Create inbox → `{address, token, ttlMinutes}` (ttl: 60/720/1440/4320 min) |
| `GET /api/inbox/:address?wait_for=&since=` | List/long-poll messages (wait_for ≤ 25 s) → `{messages: [...]}` |
| `GET /api/message/:id` | Full message → `{codes[], links[], bodyText…}` (server-extracted OTPs) |
| `DELETE /api/inbox/:address` | Empty inbox (used on credential rotation/revoke) |
| `GET /api/health` | Liveness → `{domain}` |

Auth: scoped `X-API-Key` header (`WOOSH_API_KEY`); a scoped key owns the
inboxes it created. `WOOSH_BASE_URL` overrides the base for test rigs.

Consumers: signup-OTP auto-complete, gatehouse credential delivery proof
(`convex/wooshGatehouse.ts` — `gate-<estate-slug>-<rand6>@<woosh-domain>`
identities, rotation + revocation), VMS persona seeding, E2E email tests.

## What PracticePro needs from Woosh for outbound (contract request v1)

The outbound adapter boundary is built (`convex/wooshMailAdapter.ts`,
config: `WOOSH_MAIL_BASE_URL`, `WOOSH_MAIL_ORG_ID`, `WOOSH_MAIL_API_KEY`,
`WOOSH_MAIL_API_VERSION`, `WOOSH_MAIL_WEBHOOK_SECRET`, `WOOSH_MAIL_TIMEOUT_MS`,
provider seam `EMAIL_PROVIDER=brevo|woosh`). To land the integration, Woosh
must publish:

1. **Send endpoint** — versioned path, payload schema (from/to-name/subject/
   html/attachments), sender-identity rules, per-request idempotency key
   semantics, and rate limits.
2. **Delivery status** — accepted / delivered / deferred / bounced /
   complained, by provider message id, plus a pull endpoint or webhook stream.
3. **Bounce & failure events** — synchronous response errors vs asynchronous
   events, with stable event types PracticePro can persist to
   `email_deliveries`.
4. **Inbound email processing** — routing real inbound mail to functional
   identities (support@/billing@/dpo@…) into PracticePro (webhook push or
   poll), with attachment handling rules.
5. **Domain & sender verification** — the process to verify
   `practicepro.ng` (SPF/DKIM/DMARC handoff) and approve sender identities
   (`noreply@`, `billing@`, …) so PracticePro can retire the Brevo legacy
   bridge.
6. **Usage information** — quota/usage endpoint for the admin connection panel.
7. **Credential revocation** — API-key scoping model and rotation/revocation
   semantics (today's scoped keys own the inboxes they created; a multi-tenant
   Woosh needs per-estate or per-org scoping).
8. **Webhook signing scheme** — exact signature header(s), algorithm, and
   timestamp/replay protection (adapter currently FAILS CLOSED; see
   `verifyWooshWebhook`).

## Integration rules (binding on the PracticePro side)

- Version pin: record the Woosh contract version in `WOOSH_MAIL_API_VERSION`
  when it lands; this doc gets a "contract v2 (outbound)" section at that point.
- No direct database coupling — HTTP contract only.
- Product workflows keep calling `internal.communications.sendEmailCore`;
  the provider switch is `EMAIL_PROVIDER=woosh` + configured adapter.
- Honest states only: until every item above exists, the adapter reports
  `WOOSH_OUTBOUND_CONTRACT_UNAVAILABLE` / `not_configured` — never a
  fabricated send.
