# Email architecture audit — central registry, provider consolidation, Woosh readiness

> **REJECTED — NON-EXISTENT DOMAIN (2026-12-23):** `practicepro.ng` is NOT a PracticePro domain (NXDOMAIN, verified 2026-12-22; owner direction 2026-12-23). NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION. References below are historical context for the correction only — they never represent operational configuration, an outstanding action, or a launch requirement. The operational domain is the owner's existing `woosh.dpdns.org` infrastructure.

Date: 2026-12-22 · Scope: `R2deetwo/PracticePro_Suite` (full sweep: src/, convex/, android/, *.html, docs, tests, workflows)
Brief: owner directive "central email architecture and Woosh integration" (same date).

## 1. What already works (DO NOT replace)

| Piece | Location | Status |
| --- | --- | --- |
| **Brevo outbound adapter** (the real transactional sender) | `convex/communications.ts` `sendEmailCore` (internal action) behind public gate `sendEmail` (session auth + firm binding + 30/min rate limit) | Sound: honest failure on missing key, replyTo single-object shape fix, attachment guards, `logError` trails, Brevo `messageId` surfaced. Migrated from Resend April 2026. |
| **Env keys** | `PracticePro_Vega_Mailer` (primary) → `BREVO_API_KEY` (fallback); `BREVO_SENDER_EMAIL` sender | Documented in RUNBOOK §env. Admin Settings shows connection state (founder-only `debug_env:getEnvStatus` since SEC-16 removed the public probe). |
| **Branded template shell + unsubscribe** | `convex/emailBranding.ts` (automated footer, tokenized `/unsubscribe` route in `convex/http.ts`), `src/utils/emailTemplate.ts` + `src/utils/emailDelivery.ts` (client envelope, portal CTAs) | Sound. No contact addresses hardcoded in these. |
| **Woosh receive-only client** | `convex/woosh.ts` — disposable-inbox API `woosh.dpdns.org` (`POST /api/inbox`, `GET /api/inbox/:address`, `GET /api/message/:id`, `DELETE /api/inbox/:address`, `GET /api/health`; `X-API-Key` scoped key; `WOOSH_BASE_URL`/`WOOSH_API_KEY` env) | Sound; documented contract v1 (receive-only). Used for signup-OTP auto-complete and gatehouse credential delivery proofs. |
| **Gatehouse identities** | `convex/wooshGatehouse.ts` — `gate-<estate-slug>-<rand6>@woosh.dpdns.org` per station; provision → Brevo dispatch → long-poll verify → `wooshDeliveryStatus`; rotation (fresh PIN + cleared inbox) and revoke (station + inbox) | Sound; entitlement-gated (`assertVmsEntitlement`), firm-bound, audit-logged. NOTE: brief quoted `gatehouse.<estate>.<random>@…`; the ACTUAL live pattern is `gate-<slug>-<rand6>@…` — preserved as-is. |
| **Sentry external sync** | `convex/http.ts` `POST /sentry/sync` — fail-closed HMAC (`X-Sentry-Sync-Signature-256`), per-estate 256-bit secrets (global secret now LEGACY fallback), `X-Sentry-Sync-Timestamp` ±5 min replay window, outbound estate webhooks signed | Already hardened (2026-12-20 access-independence audit). No change needed; see §7. |
| **WhatsApp (not email)** | Meta Cloud API via `whatsappProvider.ts` / Chakra legacy | Out of scope; untouched. |
| **E2E delivery rig** | `convex/emailE2ETest.ts` (admin-only, hits Brevo directly) | Diagnostic tool; intentionally direct. |

## 2. Violations found and fixed this round

### 2.1 Personal Gmail addresses used as company contacts

Two personal inboxes are published as the company's entire contact surface:

- `practiceprosystems@gmail.com` — "general contact" (~30 surfaces)
- `practiceproindex@gmail.com` — "data-protection alias" (~12 surfaces)

**Server-side (sending/identities):**

| Location | Use | Treatment |
| --- | --- | --- |
| `convex/communications.ts:343` | Brevo sender fallback | → `emailRegistry.senderIdentity()` (env `BREVO_SENDER_EMAIL` first; legacy address retained ONLY as the flagged legacy bridge inside the registry) |
| `convex/myFunctions.ts:8387` | Second, independent Brevo sender constant | → same registry (the duplicate integration's sender is now registry-driven) |
| `convex/myFunctions.ts:8445` (branded footer of EVERY verification/OTP/billing email) | public contact mailto | → registry `support` |
| `convex/myFunctions.ts:8858` (NDPA §40 breach notice) | public DPO contact | → registry `dpo` |
| `convex/myFunctions.ts:9922, :12453` (founder signup alert, VMS access request) | internal owner-notification recipient | → registry `ownerNotify` (env `EMAIL_OWNER_NOTIFY_ADDRESS`; legacy default kept — operational recipient, not a public contact) |
| `convex/legal/worker.ts:66` | crawler User-Agent contact (public HTTP surface) | → registry `legal` |

**Client/public/legal surfaces** (all now read `src/config/functionalContacts.ts`):

- Marketing shells: `HubShell.tsx`, `AtriumShell.tsx`, `VegaShell.tsx`, `sites/sentry/index.tsx` ("Email Us" footers → support)
- `ContactSalesDrawer.tsx`, `Signup.tsx`, `FeedbackForm.tsx` (error fallbacks → support)
- `SetupPassword.tsx` (portal legal footer → support)
- Billing: `SubscriptionSettings.tsx` (×3), `PaymentGatewayModal.tsx`, `LegalIntelligenceHub.tsx` (→ billing)
- Admin: `BroadcastConsole.tsx` holiday template (→ support); `Settings.tsx` legacy-sender row now reads the registry constant
- Legal corpus: `TermsOfService.tsx` (general → support, data protection → dpo, AI-history deletion → dpo, unauthorised-access → security), `PrivacyPolicy.tsx` (×5 → dpo), `DataProcessingAgreement.tsx`, `CookiePolicy.tsx`, `UsagePolicy.tsx` (support / dpo / security / violation reports), `PortalTermsOfUse.tsx`, `VegaPricing.tsx` FAQ (×2)
- Static landing HTML JSON-LD (`index/vega/atrium/visitormanagement.html` schema.org `contactPoint`): the email field is REMOVED entirely — `practicepro.ng` is NXDOMAIN (pinned by `tests/unit/whatsappShareAudit.test.ts`: no og/twitter/JSON-LD reference to the dead domain) and the personal inboxes must never re-enter a public surface. The live registry contact is carried by the app surfaces at runtime; the JSON-LD contact point stays email-free until a live domain alias is provisioned (owner decision §8.1).
- `productConfig.ts` `COMPANY.email` → registry support address

**Deliberately preserved (NOT violations):**

- `PLATFORM_FOUNDER_EMAILS` / founder-role checks (`founder@practicepro.ng`, `admin@practicepro.ng`, `practiceprosystems@gmail.com`) in `convex/{migrations,sentryPlanBilling,feedback,visitorManagement,myFunctions}.ts`, `App.tsx`, `TermsAcceptance.tsx` — **authorization identity lists**, not contact publication. Changing auth lists without owner direction is risk with no benefit.
- `FOUNDER_NOTIFICATION_EMAILS` env (already configurable extra recipients).
- Legitimate user/contact email fields everywhere (tenant emails, client emails, staff emails).
- `SECURITY.md` publishing `dpo@practicepro.ng` — **2026-12-23 CORRECTION: that address was NEVER functional (domain REJECTED, NXDOMAIN); SECURITY.md now publishes the real operational inbox `practiceproindex@gmail.com`** (see §6 correction).

### 2.2 Duplicate / inconsistent sender identities

- `myFunctions.ts` comment historically named `practiceprovega@gmail.com` as sender (renamed later; a stale assertion in `websiteRepositioning.test.ts` already guards against its return). Comment corrected; address stays retired.
- Two independent Brevo call paths existed: `sendEmailCore` (gated, honest, logged) and a private `sendBrevoEmail` helper in `myFunctions.ts` with ~10 call sites (OTP, receipts, invoices, breach notices, founder alerts). The private helper **now delegates to `sendEmailCore`** — one provider call path, one retry policy, one delivery log. `emailE2ETest.ts` remains direct by design (it tests the provider itself).

## 3. The central registry (new)

- **Server**: `convex/emailRegistry.ts` (pure, no `_generated` imports — unit-testable). Six functional roles + the internal owner-notify identity:

| Role | Default address | Env override | Configured when |
| --- | --- | --- | --- |
| support | `support@<domain>` | `EMAIL_SUPPORT_ADDRESS` | override set |
| billing | `billing@<domain>` | `EMAIL_BILLING_ADDRESS` | override set |
| legal | `legal@<domain>` | `EMAIL_LEGAL_ADDRESS` | override set |
| dpo | `dpo@<domain>` | `EMAIL_DPO_ADDRESS` | override set |
| security | `security@<domain>` | `EMAIL_SECURITY_ADDRESS` | override set |
| noreply | `noreply@<domain>` | `EMAIL_NOREPLY_ADDRESS` | override set |
| ownerNotify (internal) | legacy founder inbox | `EMAIL_OWNER_NOTIFY_ADDRESS` | override set |

  `<domain>` = `EMAIL_CONTACT_DOMAIN` (**2026-12-23 CORRECTION: default is the owner's existing `woosh.dpdns.org` infrastructure**; the original 2026-12-22 text said `practicepro.ng` — REJECTED, NON-EXISTENT DOMAIN, NXDOMAIN — that claim was wrong: the domain never existed, founder@/admin@ never existed on it, and SECURITY.md's `dpo@` published a dead address until the 2026-12-23 correction). Sender identity = `BREVO_SENDER_EMAIL` (verified with Brevo) with the legacy Gmail as the flagged, single-homed legacy bridge. `replyToForRole()` returns an address **only when that identity is explicitly configured** — an unprovisioned alias is never silently used as a reply-to.
- **Client**: `src/config/functionalContacts.ts` mirrors the same table (Vite `VITE_EMAIL_*_ADDRESS` / `VITE_EMAIL_CONTACT_DOMAIN` overrides). A drift test pins the two tables to identical role/local/label sets.
- **Admin surface**: `debug_env:getEnvStatus` (founder-only) extended with the registry snapshot (per-role address + configured flag + warnings) and recent delivery failures from the new `email_deliveries` table; the founder Settings → Environment panel renders it. No secrets exposed.
- **Guard test**: `tests/unit/hardcodedEmailGuard.test.ts` scans `src/`, `convex/`, `*.html` and fails if a personal literal appears outside the documented allowlist (registry definitions + preserved founder-identity files) — the "search again after implementation" requirement, automated in CI.

## 4. Delivery record, retries, idempotency (new)

- `email_deliveries` table (additive schema): provider, to, subject, status, messageId, error, attempts, timestamps, optional idempotency key; indexed by key and time.
- `sendEmailCore` gains: bounded retry (3 attempts, backoff, only on network errors / 429 / 5xx — never on 4xx rejections), optional `idempotencyKey` dedupe (replay returns the first result instead of double-sending), and a delivery row per send (success + failure) so failures are visible, never silent.
- Email failures keep returning `{ success:false, error }` — callers already treat email as best-effort/secondary (receipts, reminders), so no account/billing/legal flow breaks on provider outage.

## 5. Woosh as central email infrastructure (adapter boundary, v0)

`convex/wooshMailAdapter.ts` implements the **versioned outbound adapter boundary**: config model (base URL, organisation/workspace id, server credential, sender identities from the registry, webhook verification secret, timeout/retry), capability negotiation, and an honest `WOOSH_OUTBOUND_CONTRACT_UNAVAILABLE` result — **no endpoints fabricated**. The provider seam lives in the registry (`EMAIL_PROVIDER=brevo|woosh`); product workflows call `sendEmailCore` regardless. `docs/WOOSH_INTEGRATION_CONTRACT.md` records the live receive-only contract (v1) and the exact outbound items PracticePro needs from Woosh (send, delivery status, bounces, inbound, domain/sender verification, usage, revocation, webhook signing scheme). Nothing claims integration is complete until that contract lands.

## 6. Legal/privacy wording changes (and what was deliberately NOT changed)

- Contact blocks route through the registry; **"Data Protection Officer (DPO)" labels are softened to "Data protection enquiries"** where the only support for the claim was the mailbox itself (brief §6: an email address does not establish formal DPO appointment).
- Substantive legal provisions (NDPA §40 breach-notice text, processor/controller allocations, retention rules) are UNCHANGED — flagged separately in §8.
- No compliance representations added; no DPO identity invented.

## 7. Sentry / gatehouse security review (findings)

1. Per-estate inbound secrets + timestamp window + fail-closed 503 (no estate header + no global secret) — solid; unchanged.
2. Gatehouse Woosh inboxes: unguessable random tail (`randomHex(3)` = 6 hex chars ≈ 16.7M space) on slugged estate names; inbox cleared on revoke/rotation; TTL auto-expiry — adequate for 72-hour credential windows; unchanged.
3. Domain literal `@woosh.dpdns.org` was repeated in 4 places → single `wooshMailDomain()` helper in `convex/woosh.ts` (drift-proofing only; live pattern preserved).
4. Station rows are firm-bound on every mutation (read/rotate/revoke) and provisioning is capacity-choke-pointed — no tenant-isolation gaps found in the email identity path.
5. Owner decision item: the `X-API-Key` is deployment-global (it owns every inbox it created). Fine today; when Woosh grows multi-tenant, prefer per-estate scoped keys (contract item in §5 doc).

## 8. Remaining owner decisions / external dependencies

1. **Provision the functional aliases** on the owner's EXISTING `woosh.dpdns.org` infrastructure (**2026-12-23: provisioning on `practicepro.ng` is REMOVED as an option — REJECTED, NON-EXISTENT DOMAIN. NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION.**) (or map them now via env, e.g. `EMAIL_SUPPORT_ADDRESS=practiceprosystems@gmail.com`, `EMAIL_DPO_ADDRESS=practiceproindex@gmail.com` — the registry accepts either without code change). Until then the UI shows the domain-default addresses with configuration warnings in the founder Settings panel.
2. **Verify a domain sender in Brevo** and set `BREVO_SENDER_EMAIL` on every deployment to retire the legacy Gmail bridge (admin panel flags it until then).
3. **DPO appointment**: confirm whether a DPO is formally appointed (USAGE policy previously claimed appointment). The legal corpus now says "data protection enquiries" — restore the officer claim only with evidence.
4. **`security@woosh.dpdns.org`** needs provisioning if it is to appear in SECURITY.md alongside the current privacy channel (**2026-12-23: the original `security@practicepro.ng` item is void — REJECTED, NON-EXISTENT DOMAIN**; SECURITY.md now carries the real operational contact).
5. **Woosh outbound contract** (§5 doc) — PracticePro-side work is complete pending that spec.

## 9. Test coverage added/updated

- `tests/unit/emailRegistry.test.ts` — role resolution, env overrides, legacy bridge, replyTo suppression when unconfigured, provider seam, retry policy boundaries, server↔client registry drift.
- `tests/unit/hardcodedEmailGuard.test.ts` — repo-wide literal guard with allowlist.
- `tests/preview/paymentGatewayModalRender.test.tsx`, `tests/unit/websiteRepositioning.test.ts` — assertions moved to the registry-backed addresses (and now assert the personal addresses are GONE from those surfaces).
- `tests/unit/loginSpeedWelcomeEmail.test.ts` — the welcome-email harness routes `sendBrevoEmail`'s delegation through the REAL `sendEmailCore` handler (the central call path), so the assertions observe exactly what the central adapter sends.

## 10. Day 2 completion note (2026-12-22, controlled staging round)

The Day 1 work was recovered in the working tree UNCOMMITTED (the session that
produced it ended before a commit landed; the two commit hashes quoted in the
Day 1 report — `2abac6c5` rent corrections, `3b8c4fa1` email architecture —
do not exist in any ref, local or remote). This round:

1. Recovered and committed the email-architecture work verbatim, then rebased
   it onto the 36 commits main had advanced (clean auto-merge; the four
   overlapping files verified semantically).
2. Completed the described-but-lost portion: `productConfig.ts` COMPANY
   contact, `BroadcastConsole.tsx` holiday template, `Settings.tsx`
   legacy-bridge row (reads the flagged constant), `siteConfig.ts` + DPA
   comments de-literalised, and the four static HTML JSON-LD contact points
   (`support@practicepro.ng`).
3. Wrote the two test files §9 claims (they were part of the lost portion) and
   repaired the three stale test files.
4. Type-fixed the provider-seam union (`WooshSendResult` discrimination) and
   the `VegaPricing.tsx` import depth — both surfaced by the repo's own gates.
5. The ATRIUM rent corrections quoted in the Day 1 report were NEVER a lost
   commit: their substance is `82c6b14a` (2026-12-18), already on origin/main —
   rent-period windows (`rentPeriodWindows`), duplicate-lease reconciler,
   overlapping-tenancy guard, service-charge-only scope. No duplicate was
   created.
