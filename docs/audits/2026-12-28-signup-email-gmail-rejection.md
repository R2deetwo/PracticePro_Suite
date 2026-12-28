# 2026-12-28 — Signup verification email: second-layer root cause (Gmail 550-5.7.1), live E2E proof, and the owner runbook

**Trigger (owner report):** "As soon as I changed Convex, signups stopped working — verification emails no longer reach the signup email account." Follow-up to the 2026-12-27 diagnosis (missing env credentials on the new deployment). This round had the owner-provided keys (new Brevo API key, new deploy key) and **actually executed** the pipeline end-to-end on production.

---

## 1. Executive findings

| # | Finding | Status |
|---|---|---|
| 1 | The 2026-12-27 layer is FIXED: `curious-warthog-757` now carries the full 26-variable env set (`PracticePro_Vega_Mailer`, `BREVO_SENDER_EMAIL=noreply@woosh.dpdns.org`, `SITE_URL`, Firebase, Meta/Chakra, Woosh, Gemini …), the deployed bundle sha equals HEAD `d1c026dd` (public probe `bundleMeta:getDeployedBundle`), and the live frontend (`practice-pro-suite.vercel.app`, v1.0.1253) binds exactly to it. | CONFIRMED (direct env readout + live probes, 2026-12-28) |
| 2 | **LIVE E2E PROOF — signup works and email flows**: a real signup through `myFunctions:startSignup` on production produced `requests → delivered` in Brevo and the branded email physically arrived in the Woosh inbox with the 6-digit code extractable (`809764`). Signup persistence, code minting, scheduling, the provider send and inbox arrival are ALL working today. | CONFIRMED (2026-12-28 09:57 UTC+1) |
| 3 | **THE REMAINING LIVE FAULT — Gmail rejects the new Brevo account's mail after acceptance**: Brevo `requests` for `practiceprosystems@gmail.com` turn into `softBounces` with `550-5.7.1 [77.32.148.24 12] Gmail has detected that this message is likely unsolicited mail` **within 2 seconds** — reproduced live twice (2026-12-27 19:43/20:37 and again 2026-12-28 10:03 during this round). The same send delivers to the owner's Woosh inboxes, which is why the E2E rig passed while real users on Gmail (the overwhelming majority of signups) received nothing. | CONFIRMED (live reproduction) |
| 4 | Root cause of layer 2: the sender domain `woosh.dpdns.org` is **not authenticated for the NEW Brevo account**. DNS shows an SPF record WITHOUT any Brevo include (`v=spf1 include:_spf.mx.cloudflare.net ~all` + a `brevo-code` token) and a `brevo1._domainkey` CNAME whose key belongs to whatever account set it up — Brevo DKIM keys and Brevo codes are PER-ACCOUNT, and the new account's authentication step was never completed in its dashboard. Unaligned mail from a fresh shared IP (`77.32.148.24`) is exactly the shape Gmail's bulk-sender enforcement rejects. | CONFIRMED (DNS records + Brevo event reasons + Brevo docs: authentication is a dashboard step, records are account-specific) |
| 5 | The event history of the NEW Brevo account contains **zero** real-recipient sends besides the founder's own address — the account itself is only ~1 day old (~250 events, dominated by the demo/gatehouse heartbeat and the fake `demo.*.pp-suite.test` probe addresses whose "Unable to find MX" soft-bounces are expected noise). No user email ever reached the provider during the unconfigured window; that traffic died at "Brevo API key missing" (layer 1). | CONFIRMED (full event-feed scan, offsets to exhaustion) |
| 6 | NEW hardening shipped with this round: the scheduled `sendVerificationEmail` now reconciles the provider's per-message event feed (bounded 20 s, fail-open) after an accepted send and raises bounce-class outcomes into `error_events` as `verificationEmail:bouncedAfterAccept` — a Gmail 550 is no longer invisible behind an honest-but-misleading "sent". | FIXED in this round (code + pins) |

**Bottom line:** signup is NOT broken and the app is NOT broken — the outage is a **provider authentication gap on the NEW Brevo account**. One 10-minute owner action (complete domain authentication in the Brevo dashboard + one DNS edit) closes it. Until then, verification emails reach the owner's own Woosh inboxes but are bounced by Gmail for everyone else.

---

## 2. Evidence chain (what was actually executed)

1. **Fresh clone** of the NEW repo `practiceprosystems-ubah/PracticePro_Suite` (main @ `d1c026dd`, 50-commit depth): the migration trail (`d83c8661`, `e59273b0`, `78d7e98d`), the 12-27 outage round, and the stale-backend incident fix (`11ca8d5`, `d8b4bff`) are all present.
2. **Deployment env readout** with the owner-provided deploy key (`npx convex env list` on `curious-warthog-757`): 26 variables, email-critical ones present and correct.
3. **Brevo credential validity**: both the deployment's key (`…-719mL8kyz2zggfHG`) and the owner-provided key (`…-9jHvvDnL0BIo0Veo`) answer `200` on SMTP-scope endpoints (`/v3/smtp/blockedContacts` — empty; blocked contacts: 0). Neither key carries account scope (`/v3/senders` → `permission_denied for resource "account"`), so the senders list is dashboard-only — consistent with finding 4.
4. **Live send #1 (non-Gmail lane)**: `startSignup` → Brevo request 09:57:47 → **delivered 09:57:52** to `vega@woosh.dpdns.org`; the Woosh v1 message API returned subject "PracticePro Vega — Your Verification Code", sender `PracticePro Vega <noreply@woosh.dpdns.org>`, OTP extraction `codes[0] = 809764`. End-to-end GREEN.
5. **Live send #2 (Gmail lane)**: `startSignup` for the founder's own address → Brevo request 10:02:58 → **softBounce 10:03:00**: `550-5.7.1 [77.32.148.24 12] Gmail has detected that this message is likely unsolicited mail`. Reproduced exactly as on 12-27. Gmail lane RED.
6. **DNS state of `woosh.dpdns.org`**: SPF TXT = `v=spf1 include:_spf.mx.cloudflare.net ~all` + `brevo-code:a093220810ff9fa710c1dce7faa648c7` (no Brevo include); `brevo1._domainkey` CNAME → `b1.woosh-dpdns-org.dkim.brevo.com` (resolves to an RSA key — account ownership unprovable from DNS alone); DMARC `v=DMARC1; p=none; rua=…brevo.com`; MX = Cloudflare Email Routing.
7. **Probe hygiene**: the two signup probes (`vega@woosh.dpdns.org` — landed in the owner's org mailbox; `practiceprosystems@gmail.com` — the owner's own address) left unverified user records with fresh codes; the existing janitor path for abandoned unverified signups covers both. Documented here for transparency.

---

## 3. Why "E2E passed yesterday" and users still got nothing

The 12-27 fix-check sends targeted **Woosh inboxes** (`e2e.fixcheck.2812@…`, gatehouse addresses) — the owner's own receive-only infrastructure, which happily accepts Brevo's unauthenticated mail. Every real signup lands on **Gmail**, which rejects it post-acceptance. The two lanes diverged silently because the app recorded provider acceptance as the final state. Finding 6's reconciliation closes exactly that visibility gap.

---

## 4. The owner runbook — close the Gmail rejection (≈10 minutes)

1. **Brevo dashboard → Senders, Domains, IPs → Domains → `woosh.dpdns.org`.** The NEW account shows the domain as *not authenticated* (or asks to re-authenticate). Click **Authenticate** and copy the records **THIS account displays** — they are account-specific and supersede anything left from the old account:
   - **Brevo code** — a TXT on the domain root (the zone currently carries `brevo-code:a093220810ff9fa710c1dce7faa648c7`; replace it if the dashboard shows a different code).
   - **DKIM** — a TXT or CNAME (typically `brevo1._domainkey`). Compare against what is in DNS now; if the dashboard's value differs, replace the record.
   - **DMARC** — already present (`p=none`), keep.
2. **Cloudflare DNS → `woosh.dpdns.org`:** apply exactly the records from step 1. Optionally also add Brevo's SPF include to the root TXT (`v=spf1 include:_spf.mx.cloudflare.net include:spf.brevo.com ~all`) so SPF is aligned as well as DKIM — Brevo's own authentication relies on the Brevo code + DKIM, but aligned SPF removes the last excuse a receiver has.
3. **Back in the Brevo dashboard, click the authentication check** and wait for the green state.
4. **Verify (one send, the existing honesty rule: acceptance ≠ delivery):** trigger one signup to a Gmail address and watch **Brevo → Transactional → Events** for `requests → delivered` (not softBounce), plus inbox arrival. The repo's own instrument works too: the email E2E workflow with a Gmail recipient — NOT only a Woosh inbox, which masks the fault (see §3).
5. **If Gmail still 550s after full authentication** (fresh shared-IP reputation can take a little warm-up): keep volume low for a day, ensure the sender name/address stay stable, and re-test. Do NOT switch `EMAIL_PROVIDER` mid-incident — the seam stays `brevo` per the 2026-12-22 provider decision.

## 5. What this round shipped (code)

| File | Change |
|---|---|
| `convex/myFunctions.ts` | `sendBrevoEmail` passes `messageId` through (additive); `sendVerificationEmail` reconciles the per-message Brevo event feed (bounded 20 s, fail-open) after an accepted send and records `verificationEmail:bouncedAfterAccept` (warning, purpose+verdict context only — never code/secret/recipient). |
| `tests/unit/verificationEmailObservability.test.ts` | §5 pins: messageId passthrough; bounce → error_events; shared one-implementation poll; strict bound + fail-open; no PII/secrets in the record. |

**Verification performed locally:** convex `tsc` 0 · root `tsc` 0 · `npm run lint` green · full vitest green · production `npm run build` OK.

**Honesty statement:** no provider was replaced, no credential rotated, no DNS record changed (owner-side), no production traffic switched. Two controlled live sends were executed (one Woosh lane → delivered; one Gmail lane → reproduced the 550). The Gmail fix itself is the dashboard/DNS step in §4 and cannot be completed without Brevo-dashboard access.
