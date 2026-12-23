# Email configuration correction and zero-budget delivery verification (2026-12-23)

Brief: "PRACTICEPRO — EMAIL CONFIGURATION CORRECTION AND ZERO-BUDGET DELIVERY
COMPLETION" · Mode: inspect → correct → test → verify, one pass.
Constraint honoured throughout: zero budget — no domain purchase, no new
provider, no paid DNS/mail service, no new infrastructure.

## Ruling of record

**`practicepro.ng` is REJECTED — NON-EXISTENT DOMAIN (NXDOMAIN, verified
2026-12-22 and re-verified 2026-12-23). NOT A PRACTICEPRO REQUIREMENT. DO NOT
PROVISION.** It was removed as a default, a contact surface, an
authorisation identity, a test fixture, an active register item and a
guard-exempt literal. The operational domain is the owner's existing
`dpdns.org` infrastructure: **`woosh.dpdns.org`** (apex `dpdns.org` carries
NO MX/TXT — it cannot receive mail; the owner's delegated subdomain does).

## A. Configuration (what changed)

- `convex/emailRegistry.ts` + `src/config/functionalContacts.ts`:
  `DEFAULT_CONTACT_DOMAIN` = **`woosh.dpdns.org`** (server + client mirror,
  drift-pinned). Domain defaults are UNPROVISIONED aliases — never rendered
  publicly (`renderableAddress`/display fallback render the REAL operational
  inboxes), never used as reply-to (`replyToForRole`), flagged in the
  founder panel. Configured `EMAIL_*`/`VITE_EMAIL_*` overrides win.
- Existing identities preserved: the operational inboxes
  (`practiceprosystems@gmail.com`, `practiceproindex@gmail.com`) remain the
  renderable fallback and the owner-notify default; production's Brevo
  sender identity is env-configured (see §C).
- Founder-AUTH lists: `founder@/admin@practicepro.ng` entries and every
  `endsWith('@practicepro.ng')` role check REMOVED
  (`feedback.ts`, `myFunctions.ts`, `sentryPlanBilling.ts`, `migrations.ts`,
  `visitorManagement.ts`, `App.tsx`, `TermsAcceptance.tsx`) — an allowlist
  entry keyed to an unregistered domain is a latent identity-takeover
  vector (a third party could register it and mint a founder identity).
  The real operational inbox is the founder identity; no administrator was
  reset.
- Demo fixtures migrated off the dead domain: `demo@demo.invalid`,
  `*.fixture.example` across `src/` (27 files), `tests/` (24 files), active
  `scripts/` (QA tooling that impersonates the demo session).
- `SECURITY.md`: publishes the real operational data-protection inbox
  (`practiceproindex@gmail.com`) with the rejected-domain ruling; backend
  name corrected to `grand-starfish-982`.
- Public contact surfaces: legal/privacy/usage/cookie/DPA components all
  resolve through the registry (`dpoAddress()`/`supportAddress()`), so they
  render the real operational inbox — no fictitious address anywhere.
- Dead display URLs (`practicepro.ng/vega|atrium|portal/...`,
  `app.practicepro.ng` fallback, `frameUrl` mockups) moved to the live
  deploy origin; `emailBranding.CONVEX_HTTP_BASE` fallback →
  `grand-starfish-982` (retired `gregarious-malamute-537`).
- Founder/admin panel (`src/admin/views/Settings.tsx`): new **Email
  Delivery (central registry)** card — outbound provider, sender identity
  (+ legacy-bridge state), inbound receiving status, last outbound result
  (provider ACCEPTANCE, explicitly never claimed as final inbox delivery),
  last delivery failure, unprovisioned aliases. Backed by new
  `debug_env:lastEmailDeliveryOutcome` (founder-only). No nonexistent-domain
  warnings (the registry warnings describe the actual domain default).
- Repo-wide guard (`tests/unit/hardcodedEmailGuard.test.ts`, extended):
  `practicepro.ng` may appear ONLY in rejection-marking comments (with the
  marker in the line or within two lines), negative assertions, or the
  guard constants; the canonical master register is pinned to carry the
  explicit rejection ruling; SECURITY.md pinned to publish the real inbox.
- Registers/docs: master register outstanding item "Register
  `practicepro.ng` / provision domain aliases" REMOVED and marked
  REJECTED; rejection banners added to the 2026-12-22 email audits, active
  worklogs, brand docs, WOOSH_INTEGRATION_CONTRACT, VMS_GATEHOUSE_SOPS
  (whose live founder contact + gatehouse URLs were corrected to the real
  operational inbox + deploy origin); glossary DPO contact corrected.

Commit: `7f5e3e60` (+ CI-key fix `3880009d`).

## B. Receiving (preserved, verified live — nothing changed)

- DNS untouched and re-verified: MX `route1/2/3.mx.cloudflare.net`, SPF
  `v=spf1 include:_spf.mx.cloudflare.net ~all`, Cloudflare DKIM
  `cf2024-1._domainkey`, DMARC `p=none` — identical to before this task.
- Woosh platform healthy: `GET https://woosh.dpdns.org/api/health` →
  `{"ok":true,"domain":"woosh.dpdns.org"}`.
- Live receive-path probe (free anonymous lane, no credentials): created
  `pp-vega-e2e-20261223-52bbdc82@woosh.dpdns.org` (TTL 24h, 201) and
  long-polled it (200, `waitedMs:3021`, empty read) — the inbound API
  pipeline works end-to-end.
- The gatehouse receive-only integration, inbound API keys and inbox
  integrations were not modified.

## C. Sending (provider, controlled live test, full evidence)

- **Provider**: Brevo, direct transactional API — `sendEmailCore` →
  `https://api.brevo.com/v3/smtp/email` (EMAIL_PROVIDER seam default
  `brevo`; the Woosh outbound adapter remains the honest, reserved
  boundary). This matches the existing architecture decision (no switch to
  Woosh: the direct Brevo path is working, free-tier and already
  provisioned).
- **Production sender identity** (observed on the delivered message):
  `practiceprovega@10992790.brevosend.com` — a Brevo-verified sender from
  env (`BREVO_SENDER_EMAIL` set), displayed name = the sending firm. The
  legacy personal-Gmail bridge is therefore already retired in production
  sending; it remains only as the flagged display fallback for
  unprovisioned roles.
- **Controlled test** (sanctioned rig: `email-e2e-test.yml` workflow →
  `internal.emailE2ETest.sendLiveTestEmail` → the SAME `sendEmailCore`
  production path, to the owner's own receive-only Woosh inbox):
  1. Submission: `"success": true` (run 51204176745).
  2. Provider acceptance: Brevo message ID
     `<202612230004.55415976494@smtp-relay.mailin.fr>` recorded; the send
     is persisted in `email_deliveries` (provider, to, subject, status,
     messageId).
  3. **Actual delivery: PROVEN** — the message arrived in the test inbox
     ~2s after send (`receivedAt 1797984285514`) with the exact marker
     `PP-E2E-1797984283894`, stamp, firm and path in the body HTML.
  4. **Authentication evidence** (honest): the Woosh receive API exposes
     content metadata, not raw headers, so header-level SPF/DKIM/DMARC
     strings are not retrievable from this test rig. What the envelope
     proves: the From: domain is Brevo's own verified sending domain
     (`10992790.brevosend.com`), so SPF (Brevo envelope), DKIM (Brevo
     signing) and DMARC (aligned on Brevo's sending domain) all evaluate
     on Brevo's infrastructure — consistent with instant, unblocked
     delivery. A header-evidence round on a From: address at
     `woosh.dpdns.org` (domain authentication already verified in Brevo
     for that domain) is a one-env-var change
     (`BREVO_SENDER_EMAIL`) away, zero cost.
  5. **Failure/bounce visibility**: recorded in `email_deliveries`
     (`status: sent|failed` + provider error) and surfaced in the founder
     panel (new last-outcome card + recent-failures query). Brevo-side
     observation (honest): the event feed returned 404/not-yet-indexed for
     this message ID on both polls (t+1min, t+15min) — a Brevo event-store
     lag/limitation, NOT a delivery failure (delivery is proven by
     arrival). Bounce/block/spam events, once indexed, flow through the
     same `checkBrevoMessage` diagnose facility.
- **CI correction found by the test round**: `email-e2e-test.yml` and
  `round54-live-test.yml` still bound `secrets.CONVEX_DEPLOY_KEY` to the
  RETIRED, free-plan-DISABLED `gregarious-malamute-537` deployment (every
  run failed "You have exceeded the free plan limits", run 51203812588 /
  request `a2e8fc6242bebd06`). Both now target
  `secrets.CONVEX_CONTINUATION_DEPLOY_KEY` (`grand-starfish-982`), the
  same trust shape as the other production workflows. Zero new
  infrastructure — this is the existing key, re-pointed.

## D. Tests (exact commands, actual results)

| Gate | Command | Result |
| --- | --- | --- |
| Email registry + rejected-domain guard | `npx vitest run tests/unit/emailRegistry.test.ts tests/unit/hardcodedEmailGuard.test.ts` | **46/46 pass** |
| Migrated suites (fixtures, auth lists, surfaces) | `npx vitest run tests/unit/{vmsAccessRequests,roundDWave2,roundDWave3,roundDAdminSurfaces,roundV1ASecurity,roundV1BSecurity,roundV7WorkflowAcceptance,founderBoot,founderAuditTrail,callerAuth,accentTheme,sentryPhase3Billing,sentryPhase3Entitlement,routeSeo,websiteRepositioning,whatsappShareAudit,courtOrdersSurfaces,emailActions,emailDelivery}.test.ts tests/preview/paymentGatewayModalRender.test.tsx` | **561/561 pass** |
| Backend types | `npx tsc -p convex/tsconfig.json --noEmit` | **0 errors** |
| App types | `npx tsc --noEmit` (6 GB heap) | **0 errors** |
| Lint + structural gates | `npm run lint` | **green** (ratchet held 2118/2118, all writer guards green) |
| Production build | `npm run build` | **green** (built + cache-bust + version.json healthy) |
| CI on the deployed commit | GitHub Actions `Tests #921`, `CodeQL`, `E2E smoke`, `Build Admin APK` on `7f5e3e60` | **all success** |
| Production deploy | `Deploy to Production` on `7f5e3e60` | **success** — Vercel `version.json`: `sha 7f5e3e60…`, `status: healthy`, `backend: grand-starfish-982`; Convex `myFunctions:ping` → `{"ok":true}` |

## E. Documentation

- Master register (`docs/audits/2026-12-22-master-delivery-register.md`)
  row 2 updated: the domain-registration outstanding item removed, marked
  REJECTED, replaced by the honest zero-budget path (provision aliases on
  the EXISTING `woosh.dpdns.org` infrastructure + set `EMAIL_*` overrides).
- Rejection banners + inline corrections across the 2026-12-22 audits,
  active worklogs, brand docs, SOPS, glossary, SECURITY.md, contract doc.
- Guarded: the register cannot regain an unmarked `practicepro.ng` item
  (guard test), and no operational surface, test or active script can
  reintroduce the domain (line-level guard).

## F. Remaining work (genuine technical items only — NO domain recommendations)

1. **Optional alias provisioning (zero budget, owner action in their own
   dashboard)**: create the functional aliases as Woosh platform identities
   on `woosh.dpdns.org` (e.g. `support@`, `security@`) and set the matching
   `EMAIL_*` / `VITE_EMAIL_*` env overrides. Until then public surfaces
   correctly render the real operational inboxes and the panel flags the
   unprovisioned aliases.
2. **Optional branded From (zero budget, one env var)**: set
   `BREVO_SENDER_EMAIL` to an address at the Brevo-authenticated
   `woosh.dpdns.org` domain to send From: the company domain (DKIM/DMARC
   alignment carried by the already-verified domain records). Current
   sending works from Brevo's verified sending domain.
3. **Brevo event feed**: transactional events for the test message were
   not yet indexed (404) on both polls. If bounce/spam visibility inside
   Brevo matters, confirm transactional event tracking is enabled on the
   Brevo account (dashboard setting — no cost). App-side failure
   visibility is already live via `email_deliveries` + the founder panel.
4. **Repo hygiene (recorded, non-email)**: the remaining workflows that
   still reference `secrets.CONVEX_DEPLOY_KEY` (backfills, drills,
   diagnostics) target the retired deployment the same way; migrating them
   is the same one-line pattern as this round. Also recorded in the master
   register row 1: Vercel `VITE_CONVEX_URL` dashboard confirmation and the
   Cloudflare mirror token rotation remain owner-side.
