# Woosh Workspaces ↔ PracticePro email integration contract

Status: **boundary prepared, outbound contract pending** — nothing here
claims a completed integration (owner brief §4/§12: "Do not fabricate
successful delivery or production integration").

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
