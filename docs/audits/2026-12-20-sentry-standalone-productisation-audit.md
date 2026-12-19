# Sentry — Standalone Productisation: Phase 0 Discovery & Audit

**Date:** 2026-12-20 · **Status:** Phase 0 deliverable — READ-ONLY. No production code, schema, copy or billing behaviour was changed in this phase. Per the programme brief (§14): **STOP — this audit awaits founder review and approval before Phase 1 begins.**

**Scope:** the productisation brief supplied by the owner ("SENTRY — standalone productisation, commercial model, functionality, subscription & website implementation"). Every claim below is grounded in code at a specific file:line, verified 2026-12-20 against main `5f96d756` (+ this round's skills commit `6caf6fc0`, which does not touch the Sentry layer). Method: three parallel deep passes (frontend surface, Convex backend + security, commercial layer) plus re-verification of the previous independence round's claims.

---

## 1. What Sentry is today (architecture and naming)

**The product lives in these layers** (verified; the naming traps are recorded because they bite every future round):

| Layer | Files |
|---|---|
| Public landing | `src/sites/sentry/index.tsx` (route `/visitormanagement` via `App.tsx:2394-2404`), `src/sites/sentry/SentryLanding.tsx`, static shell `visitormanagement.html` (`vercel.json:16-17`) |
| Operations portal | `src/components/sentry/SentryPortal.tsx` (`/sentry`, 3-door auth), `SentryVerifier.tsx`, `SentryGateLog.tsx`, `SentryCsoConsole.tsx` |
| Gate terminal | `src/components/portal/GatekeeperInterface.tsx` (`/gatehouse` incl. the offline cache) |
| Estate admin (in-workspace) | `src/components/SecurityAccessView.tsx`, `src/components/sentry/SentryCsoPanel.tsx` (726 lines), `SentryReportsPanel.tsx`, `GatehouseAccountsPanel.tsx`, `StaffPassesPanel.tsx` |
| Resident/host pass UI | `src/components/portal/VisitorPortal.tsx` (inside the Atrium tenant portal) |
| Convex engine | `convex/visitorManagement.ts` (2,2xx lines: tokens, verify, check-in/out, reports, staff passes, entitlement core), `sentryPortal.ts` + `sentryPortalCore.ts` (portal auth/rotation), `sentryOnboarding.ts` (estates + roster), `sentryExternalSync.ts` + `sentrySyncSecurity.ts` + `sentryWebhook.ts` (webhooks), `gatehouseAccounts.ts` (stations), `sentryRequests.ts` (retired, only a cron remains) |
| Commercial | `convex/addonCatalog.ts` (`vms` row), `convex/myFunctions.ts` (trial, paid activation, access requests), `convex/visitorManagement.ts:115-277` (3-layer entitlement gate), `src/constants/tiers.ts` + `convex/tierLimits.ts` (main-product plans) |

**Naming traps (do not touch by mistake):** `convex/sentry.ts` is the OLD Atrium service-charge/rent/WhatsApp-inbox engine — not the Sentry product. `src/utils/sentry.ts` is Sentry.io crash reporting (DSN unconfigured). The product's engine is the file set above.

**One engine, one capability flag — the standalone foundation already exists.** A previous owner-approved round (2026-12-20, "Sentry Access product independence") landed: `createSentryEstate` (estate creation with no rent/lease/service-charge fields, `convex/sentryOnboarding.ts:387-471`), CSV/quick-add roster (`importRows` writes tenancies with null rent fields, `source:'sentry_onboarding'`), the self-serve ₦7,500 `vms` add-on with 30-day trial and Paystack settlement, the 3-layer entitlement gate, reusable passes, per-estate webhook secrets, and the H-1..H-8/S-1/S-2 security fixes. All re-verified against code this round; `docs/SENTRY_ACCESS.md` and the prior audit match the code on every point checked (nothing drifted).

---

## 2. Capability matrix (the brief's §2 classification)

Classification key (the brief's own scale): **1** implemented & production-verified · **2** implemented, not production-verified · **3** partial · **4** UI present but not functionally connected · **5** planned/absent · **6** dependent on another product/integration.

| # | Capability | Class | Evidence and notes |
|---|---|---|---|
| 1 | Estate (facility) creation | **2** | `createSentryEstate` (`sentryOnboarding.ts:387-471`): entitlement-gated, firm-bound, double-submit returns the same estate; writes a minimal `properties` row + `sentry_estate_settings`. No rent/lease fields. "Production-verified" withheld only because a real customer has not completed it self-serve end-to-end yet. Race caveat: `sentry_estate_settings.by_property` is not a unique index (`schema.ts:3698`) — simultaneous double-submit can create two rows. |
| 2 | Estate settings (CSO portal, rotation, retention, webhooks) | **1** | `sentry_estate_settings` (`schema.ts:3649-3702`); CSO panel + `saveSentryEstateSettings` (audit-logged; SSRF-guarded at save `sentryPortal.ts:1477-1483` and dispatch `sentryExternalSync.ts:291-302`). |
| 3 | Gates / access points | **3** | Gatehouse stations exist (`gatehouseAccounts.ts`: provision, PIN hashing, lock-flip, session resolve) but there is **no explicit "gate/access point" entity** — a station is bound to one property terminal; the pricing language of "gates/access points included per plan" has no backing object yet. |
| 4 | Security personnel provisioning | **2** | Shift credentials with rotation (`sentryPortal.ts:690-1033`), quick-login links, CSO OTP, non-enumerating self-service (`:512-545`), station accounts + PIN (`gatehouseAccounts.ts:68-139`), admin email dispatch (H-6 firm-bound `:1156-1169`). **No named "security personnel" records** — identities are ephemeral shift rows + Woosh receive-only inboxes; a plan limit on "security personnel accounts" has nothing to count yet. |
| 5 | Residents / hosts / authorised persons | **3** | CSV/quick-add roster creates `tenancies` rows (null rent fields) and resident portal accounts ride the **Atrium tenant portal** (`portals.ts`); pass minting requires a signed-in user (`visitorManagement.ts:416-449`). No standalone host directory that works without the tenant-portal context (`TenantPortal/index.tsx:226-228`). |
| 6 | Visitor authorisation & registration | **1** | Resident-authored passes only since the gate "raise a request" desk was removed (`GatekeeperInterface.tsx:29-31`); validity windows, business/visit types, duplicate-pass guard, rate limits (`visitorManagement.ts:383-692`). |
| 7 | Pass generation & delivery | **1** | 6-digit code + 12-char crypto passRef (~59.5 bits, `:537-546`); WhatsApp delivery (`portal_api` scheduled, `:651-667`) or `client_share`; delivery-status badges. QR deliberately removed (leaked codes to an external renderer — `docs/SENTRY_ACCESS.md:72-74`). |
| 8 | Gatekeeper verification | **1** | Two terminals (`/gatehouse` PIN+ID auto-verify; `/sentry` verifier) hitting the same state machine (`verifyToken :838-1023`: grace, already_inside, used, not_yet_valid, expired), 30/min throttles, invalid-attempt recording + CSO alerts (H-3). |
| 9 | Entry / exit records | **1** | `checkInVisitor`/`checkOutVisitor` (`:1027-1356`): idempotent re-scan, shift attribution stamped server-side, arrival WhatsApp (gated), outbound webhook dispatch, reusable-pass re-open (`:1312-1322`). Denial recorder with firm-attributed security events. |
| 10 | Gate log & history | **1** | `getGatehouseLogs` (minimal projections, legacy masking), searchable expected visitors (`searchExpectedVisitors :1759-1834`), retention purge per estate (30–180d, default 90, `estateOperations.purgeExpiredGateLogsInternal` + daily cron). |
| 11 | Reports & audit | **1** | Daily/on-site/historical/security reports, every pull audit-logged (`reportAudit :1843-1862`), H-3 firm-scoped sweeps (`:2013-2024`). |
| 12 | Offline gate operations | **3** | Real but narrow: a 100-pass **read** cache in `/gatehouse` localStorage only (`GatekeeperInterface.tsx:78-79`, max 100, newest-first); honors expiry while offline; fails safe (miss → "cannot verify while offline"); **no offline check-in/out, no denial recording, no sync-back queue anywhere server-side** (grep-verified: zero Convex sync-back paths). The newer `/sentry` verifier has **no offline mode at all**. The landing copy describes exactly this honestly (`SentryLanding.tsx:101-108`). |
| 13 | Notifications | **1** | WhatsApp (Meta Cloud API or legacy Chakra, firm-bound credentials) + Brevo email + Woosh inboxes; arrival alerts gated by `portal_settings.vmsResidentNotifications`; rate-limited alert legs. **No SMS provider exists** — relevant to the brief's "SMS bundles" pricing idea. |
| 14 | Subscription & entitlement (Sentry) | **3** | 3-layer gate (`assertVmsEntitlementCore :115-277`: product scope → `vmsEnabled` capability → add-on blob with trial auto-expiry and paid 7-day-grace expiry), enforced on ~16 functions. But it is **add-on-shaped, not plan-shaped**: no plan catalogue, no per-plan limits (the published "up to 50 units" is enforced nowhere — grep-verified), no precedence model, founder-activated rows bypass expiry by design (`sentryAccessSelfServe.test.ts:281-288` pins it). |
| 15 | Payments | **2** | Self-serve Paystack inline for add-ons (client + webhook paths both verify amount ≥ price — `expectedAddonAmount`), webhook HMAC-SHA512 verified, event-id idempotent. Plan checkout (Atrium/Vega) still lacks server-side amount-vs-plan validation (`activateFirmSubscription` trusts the request string — `myFunctions.ts:10450-10519`). |
| 16 | Landing page & conversion | **3** | Real page with verified sections, but **all CTAs open an enquiry drawer**; no self-serve entry; pricing shown only as the Atrium add-on; two user-visible claim defects (§5). |
| 17 | Standalone identity (product/brand) | **4/5** | `'sentry'` normalises to `atrium` (`entitlements.ts:56`); signup vocabulary has no sentry value; signup creates a product-`atrium` workspace; portal chrome carries the Atrium mark (`SentryPortal.tsx:463`); no `docs/brand/sentry.md`, no favicon/OG assets (chrome passthrough `useSiteChrome.ts:42-48`). |
| 18 | Tenant isolation & security | **1** (with 3 residual gaps) | H-1..H-8, S-1, S-2 all **VERIFIED** in code this round (§7). Residuals: legacy global webhook secret still authenticates two paths; H-6/S-2 lack dedicated regression pins; `sentry_sync_events` unbounded. |
| 19 | Data protection (NDPA 2023) | **3** | Retention-only deletion (estate-configured purge); minimal PII projections on verify/log reads; **no per-subject erasure or export endpoint** (disclosed in the docs' honesty ledger, still absent). |
| 20 | Cross-product reuse | **6** | Estate Ops Command Centre reads Sentry data (Atrium→Sentry direction only); Komplete excludes Sentry from its features (`tiers.ts:391-393`). |

---

## 3. The Atrium dependency map (the brief's eight questions)

| Atrium dependency | Does standalone Sentry still depend on it? | Detail |
|---|---|---|
| Organisation creation | **Yes — identity-level, not functional** | Signup has no `sentry` product (`signupProduct` vocabulary: legal/property/unified); a standalone customer creates a product-`atrium` workspace and walks the Atrium funnel. Every Sentry *function* runs without any Atrium flow (`sentryStandalone.test.ts:50-71` import-graph landmark: sentry modules import no Atrium financial/legal modules). |
| Property/facility creation | **No (functional) / Yes (surface)** | `createSentryEstate` is Sentry-owned and needs no Atrium property record; but the creator card renders inside `SentryCsoPanel` in the Atrium workspace shell (`SecurityAccessView` is product-gated; Vega sees Forbidden `SecurityAccessView.tsx:52-72`). |
| Resident and host records | **Yes** | Roster import writes tenancies, but resident *accounts and pass minting* ride the Atrium tenant portal (`VisitorPortal` needs `primaryPropertyId/unitId/residentName` from that context). No standalone host/resident surface exists. |
| Security personnel provisioning | **Partial** | Provisioning itself is Sentry-owned (stations, shifts, CSO OTP); assignment of a CSO and per-property toggles happen in Atrium settings surfaces (`PortalAccessSettings.tsx:1044-1145`, `PropertyForm.tsx:223-226`). |
| Workspace membership and permissions | **Yes** | `SentryCsoPanel` keys off `currentUser.firmId`; the admin half renders only in an Atrium-shaped workspace; the founder paywall/request flow (`VmsAccessGate`) is workspace-level. |
| Billing and subscription status | **Yes — by design gap, not by coupling** | The `vms` add-on is purchasable from any eligible workspace; but the *purchase surfaces* live in Atrium SubscriptionSettings and the landing page says self-serve doesn't exist. No standalone Sentry plan exists to buy. |
| Visitor authorisation | **Yes** | Only residents (via tenant portal) authorise visitors; the admin-authorisation path and walk-in gate process of the brief (§7C) are absent. |
| Reports and audit records | **No** | All reports are firm-scoped, Sentry-owned, audit-logged. |

**Bottom line:** the *engine* is standalone-clean; the *identity, surfaces and commercial path* are not. The remaining work is product identity, admin/resident surfaces, and a plan-shaped commercial layer — not data-model surgery.

---

## 4. SentryPass (₦7,500 add-on) inspection — the brief's §9 questions answered

- **What it provides:** the full Sentry Access capability on a workspace — same engine, same functions, same gate (`sentryAccessSelfServe.test.ts:370-376` pins that even `createSentryEstate` runs behind the same entitlement).
- **Priced per:** workspace (firm), monthly, `amount: 7500` (`addonCatalog.ts:96-107`); `legal/vega` excluded by owner rule; `popular: true`. In-app paywall also displays an annual framing ₦90,000/yr ("₦7,500/mo equivalent · up to 50 units", `SecurityAccessView.tsx:334-335`, `SubscriptionSettings.tsx:1477-1489`).
- **Entitlements activated:** `firms.vmsEnabled = true` + inline `subscriptionAddons.vms` blob (`status active`, `periodEndsAt = now+30d`, payment reference) — `myFunctions.ts:11121-11153`. Trial path (`startVmsAddonTrial :11608-11672`) grants the same capability, 30 days, once per firm.
- **Same Sentry backend?** Yes — byte-identical capability; "standalone Sentry" today would differ only in billing shape.
- **Own billing lifecycle?** Partial: one-shot 30-day period + 7-day grace then lazy auto-expire (`visitorManagement.ts:216-238`); **no automated renewal/dunning for the add-on** (dunning covers main plans only) — after grace the customer must manually repurchase.
- **Duplicate charges?** Not today's default, but the machinery allows them: no repurchase guard (the add-ons accordion renders "Pay Now" regardless of trial/active state — a second purchase creates a second ACTIVE row with a fresh reference and silently consumes remaining trial days), overpayment accepted silently, no refund automation (`refundRequests` is founder-manual).
- **Conflict with a future standalone plan?** **Yes, as currently shaped** — the gate reads only `subscriptionAddons.vms`; a plan downgrade would not revoke the blob; a founder-permanent row outlives every plan change; nothing prevents buying both the plan and the add-on. A precedence model is required before any tier ships (§12, S-ARCH-3).

---

## 5. Landing page and conversion audit (`/visitormanagement`)

**What is real:** dark gatehouse hero + verification exhibit, How-it-works, offline band, audit band, "two ways to run Sentry", 6-item FAQ, final CTA, ContactSalesDrawer, mobile sticky CTA. Honest-exhibit labels and no fake screenshots/badges (test-pinned `auditRemediation.test.ts:350-368`).

**Verified-accurate claims:** "100 visitors cached offline" (true, `/gatehouse` cache), "fails safe until the connection returns; a check-in or exit stamp always needs the connection" (matches code exactly), "6-digit access codes", "denied entries are recorded", "residents know on arrival", credential rotation.

**Defects found (user-visible):**

1. **The hero still claims QR passes** — `src/sites/sentry/index.tsx:274-279`: *"Visitor pre-authorisation, 6-digit access codes and QR passes…"* — contradicts the repo's own honesty ledger (QR was removed deliberately: it leaked codes to an external service) and the removed QR render (`VisitorPortal.tsx:365-370`). The guarding test false-positives: `auditRemediation.test.ts:352` pins `toContain('qr pass')` against `SentryLanding.tsx`, whose only "QR" occurrence is a *comment* ("NO QR passes exist", line 15) — the pin checks the wrong file's user-visible copy and currently passes against the false claim in `index.tsx`.
2. **"No self-service subscription yet" is stale** — `SentryLanding.tsx:232-233` and `ContactSalesDrawer.tsx:60` say the enquiry path is the only route, while the self-serve Paystack path (₦7,500 + 30-day trial) is shipped, tested (`sentryAccessSelfServe.test.ts`) and reachable in-app (`SubscriptionSettings.tsx:1519-1526`).
3. **No standalone price or self-serve entry anywhere public** — every CTA is an enquiry drawer; a standalone buyer cannot learn the price without contacting anyone. (The brief's §10E conversion requirement — trial/pricing/subscribe without an enquiry — is unmet.)
4. The paywall inside the product still tells a **third commercial story**: "Approval Required… activated after founder review, ₦90,000/year" (`SecurityAccessView.tsx:313-341`). Three stories (founder-review paywall, contact-the-founder toast at `SubscriptionSettings.tsx:1536,1571`, and self-serve catalogue) coexist on one product.

**Brand assets:** no Sentry brand record (`docs/brand/sentry.md` missing; `docs/brand-architecture.md` never mentions Sentry), no favicon/OG assets — the page chrome runs in passthrough. Any redesign (brief §10A's distinct identity) must first create the brand record and assets or keep passthrough consciously.

---

## 6. Offline functionality — verified scope (the brief's §7F)

- **What is cached:** the last 100 successfully *online*-verified passes (`GatekeeperInterface.tsx:385-403`, `MAX_CACHE_SIZE = 100`, key `practicepro_sentrypass_cache`, localStorage — not a service worker).
- **What offline verification means:** read-only lookup of that cache; a cached entry is honored **only while its own `expiresAt` is in the future** (the expiry hole was fixed and is pinned); a cache miss fails safe; entry/exit stamps and denials are **impossible offline**.
- **Revocation while offline:** a revoked pass stays "verifiable" from the cache until connectivity returns — the cache carries no revocation feed. (Honest copy says the offline result is "locally verifiable information", but the landing does not spell out the revocation caveat; recommend adding it in the copy round.)
- **Sync-back:** none exists — no table, no queue, no cron (server-side grep: zero matches). Previously disclosed; still true.
- **The `/sentry` portal verifier has no offline mode** — the offline story exists on one of the two gate terminals only.

**Verdict:** the claim "100-pass offline read cache, fails safe" is accurate and may stay; the brief's full offline aspirations (sync-back, conflict resolution, offline-authorised passes) remain **not implemented** and must not be advertised (§7F of the brief agrees).

---

## 7. Security and tenant isolation — status and residuals

**Verified this round (code + test pins):** H-1 property↔firm binding on `generateVisitorToken` (`visitorManagement.ts:434-449` + unit binding `:509-533`); H-2 admin sync door binding (`sentryExternalSync.ts:230-255`); H-3 firm-attributed gate events + scoped report sweeps; H-4 per-estate inbound secrets + `X-Sentry-Estate` + ±5-min replay window + dedupe ledger + 30/min limit (`:404-548`); H-5 firm-scoped roster contact matching; H-6 credential-send firm binding (`sentryPortal.ts:1156-1169`); H-7 CSO alerts estate-scoped; H-8 founder entitlement anchored on email/id only (`visitorManagement.ts:149-160`); S-1 SSRF guard at save AND dispatch; S-2 outbound signing order estate → global → unsigned-flagged.

**Residual gaps (ranked):**

1. **Legacy global webhook secret still live in two paths** — `sentryExternalSync.ts:435-448`: an estate named but unprovisioned, or a request with *no* estate header, still authenticates against the deployment-wide `SENTRY_SYNC_WEBHOOK_SECRET`; the legacy path has **no replay window**. One leaked global secret authorises status flips on any estate. (Matches the brief's "globally scoped webhook secrets" concern; per-estate secrets are the fix already shipped for the main path.)
2. **Plan-payment activation is client-trusted** — `activateFirmSubscription` never validates the paid amount against the target plan's price, and any plan string passes request validation (`myFunctions.ts:10349-10356`). The exact bug class already fixed for add-ons (`expectedAddonAmount`). **Must be fixed before a 4-tier Sentry plan exists**, or tier activation is spoofable/underchargeable.
3. **No unique index** on `sentry_estate_settings.propertyId` — simultaneous double-submit race (§2 row 1).
4. **Unbounded tables** — `sentry_sync_events` (no retention, no firmId) and `securityEvents` grow without purge.
5. **H-6 and S-2 have no dedicated regression pins** (every other H/S finding has one).
6. Paystack webhook secret is deployment-wide by provider design (HMAC-SHA512 with `PAYSTACK_SECRET_KEY`); replay defense is event-id dedupe only — no timestamp window (provider limitation; note, not a defect).

**NDPA 2023 posture:** retention purge is the only deletion path; no per-subject erasure/export endpoints; visitor PII minimised on read surfaces; audit coverage strong (estate create, roster, settings, secret rotate/reveal without material, reports, purge, webhooks). The brief's NDPA review requirement: **no compliance claim is made on the site today** — keep it that way until the erasure/export question is decided (§12, S-DEC-7).

---

## 8. Test and build baseline (this round)

- Full vitest: **6,870 passed / 1 skipped** (358 files) — includes the Sentry floors: `roundSentry` (pass lifecycle), `sentryPortal` (3-door auth/rotation), `sentryAccessSelfServe`, `sentryStandalone`, `sentryAccessSecurity` (25 tests incl. a real signed-webhook run), `sentryExternalSync`, `sentryOnboarding`, `gatehouseAccounts`, `staffPasses`, `vmsEntitlement`, `vmsAccessRequests`.
- `tsc --noEmit` (root) 0 · `tsc -p convex --noEmit` 0 · eslint 0 · design-token gate green · UI-primitives ratchet 2121 · production build clean (last promote round).
- Gap: **zero component-level (rendering) tests** for any Sentry UI; all pins are handler/source-contract tests. A landing redesign currently has no regression net beyond `toContain` string pins (which already missed the QR claim).

---

## 9. Feature-to-plan matrix (proposed tiers vs implemented reality)

The four proposed tiers (brief §5): Starter ₦19,500 · Growth ₦39,500 · Pro ₦79,500 · Enterprise custom. The matrix maps each tier's *expected capability* onto the implementation classes of §2. **No price may be published until its row is class 1/2 and enforced server-side** (brief §17; the repo's own rule: publish only what is enforced — `capacity.ts:7`).

| Capability (brief §5B) | Starter | Growth | Pro | Enterprise | Current state |
|---|---|---|---|---|---|
| One facility / multiple facilities | 1 | 2 | 2 | 2 | Estate creation works; **no facility-count limit exists** |
| Gates/access points included | 2 | 3 | 3 | 3 | Stations exist; **no "gate" entity, no gate-count limit** |
| Visitor registration/authorisation | 1 | 1 | 1 | 1 | Resident-authored; admin-authored + walk-in flow missing |
| Pass generation & verification | 1 | 1 | 1 | 1 | Production-verified |
| Entry/exit records & searchable history | 1 | 1 | 1 | 1 | Production-verified |
| Resident/host directory | 3 | 3 | 3 | 3 | Roster + tenant-portal context; standalone host surface missing |
| Admin & gatekeeper roles | 3 | 3 | 3 | 3 | Founder/firm-admin/CSO/gatehouse exist; no granular role editor |
| Searchable visitor history & reports | 1 | 1 | 1 | 1 | All tiers' worth of reporting already exists — **tiering must *restrict*, not promise** |
| Gate-level activity visibility | 1 | 1 | 1 | 1 | Shift attribution + gate logs exist |
| Offline gate verification | 3 | 3 | 3 | 3 | Read-cache only; must stay honestly scoped in copy |
| Incident/exception workflows | 5 | 5 | 5 | 5 | Denied-entry records exist; no incident workflow |
| Advanced controls / integrations | 5 | 5 | 5 | 6 | Webhooks exist (S-2); "integration options" = webhooks only, nothing more claimable |
| Per-plan capacity limits | 5 | 5 | 5 | 5 | **Nothing enforces facilities/gates/staff/units per plan today** ("up to 50 units" is copy, not code) |
| Trial / billing / upgrade / downgrade | 3 | 3 | 3 | 3 | Add-on lifecycle exists; plan lifecycle must be built (§12) |

**Implication (for the founder's pricing decision):** the current product's real differentiation axis is *capacity and team size, not feature depth* — reporting, verification, records and webhooks already exist for everyone. That is commercially coherent for Starter→Pro (more gates, more staff, more estates, longer retention) and keeps the "do not weaken standard plans artificially" rule easy to honour. Pro-only features would need to be *built* (incident workflows, advanced controls) before they can be advertised.

---

## 10. Missing functionality (what must be built, per the brief's §7)

1. **Standalone identity & onboarding (Phase 1 blocker):** `sentry` product value end-to-end (signup vocabulary, entitlements alias removal, `firms.product` handling), a Sentry-branded signup → organisation → facility journey, a standalone admin surface that does not require the Atrium workspace shell, Sentry brand record + favicon/OG assets.
2. **Host/resident/authorised-person management without the tenant portal** (brief §7B): standalone directory CRUD, import, active/inactive status, search — reusing roster machinery, decoupled from `TenantPortal` context.
3. **Admin-authored visitor authorisation + walk-in gate process** (brief §7C): today only residents authorise; the brief requires an administrator path and a configured walk-in flow.
4. **Gates as first-class objects + per-plan capacity enforcement** (brief §6A): a `gates`/access-point concept (or station-count semantics), `capacity.assertCreationAllowed` extensions for estates/gates/staff/units, and backend enforcement at every creation path.
5. **Plan-shaped entitlement system** (brief §6): plan catalogue (server-authoritative), entitlement resolver with explicit precedence (plan vs add-on vs founder-permanent), capacity limits, trial lifecycle for the standalone product, expiry/renewal via the existing dunning machinery.
6. **Payment integrity before tiers:** server-side amount-vs-plan validation + plan allow-list (`completePaystackPayment`/`activateFirmSubscription`), purchase guards (no double-billing plan+addon, no repurchase while active, defined trial→plan conversion).
7. **NDPA endpoints (decision-dependent):** per-subject erasure/export or a documented legal basis for retention-only deletion (S-DEC-7).
8. **Offline decisions:** keep read-cache-only (honest) or invest in sync-back (materially larger: queue, conflict resolution, revocation feed). Recommendation: keep read-cache for launch; do not advertise more.
9. **Frontend component tests** for the redesigned landing + portal before touching them (the string-pin net is demonstrably insufficient).
10. **Residual security items** (§7 list): legacy secret retirement plan, plan-payment validation, unique index, retention for sync events/security events, H-6/S-2 pins.

---

## 11. Unit economics skeleton (measured vs unknown — no figures invented)

**Revenue per customer:** plan price (proposed ₦19.5k/₦39.5k/₦79.5k monthly) — founder's proposed targets, not yet approved for publication.

**Variable cost drivers (identified; magnitudes UNKNOWN — need measurement before any pricing claim):**

| Driver | Where it accrues | Status |
|---|---|---|
| Hosting/database (Vercel + Convex) | per-usage | Unknown — measure from current production metrics |
| WhatsApp per-message fees (Meta Cloud API) | per delivered pass/notification | Unknown — depends on Meta conversation pricing and current send volumes; the largest per-activity cost candidate |
| Brevo email | per recipient | Unknown |
| Woosh inboxes | per rotation/inbox | Unknown |
| Paystack fees | % per transaction | Known structure (Paystack published rate) — net revenue math needs the rate applied at settlement; do not hardcode until confirmed |
| SMS | — | No SMS provider exists; not a cost today |
| Offline infra | — | Read-cache only; no extra infra cost |
| Support/onboarding | founder time (currently manual "brief setup review") | Unknown — the self-serve path reduces it |

**Model requirement (brief §12):** before publishing prices, instrument (or export) actual per-customer usage of WhatsApp sends + storage rows per estate, apply Paystack's fee, and compute gross contribution per tier. **Everything above the line is currently unmeasured — no sustainability claim can be made yet.** This is a Phase 1 input, not a Phase 0 conclusion.

---

## 12. Proposed data & architecture changes (for approval; additive-first, per repo rules)

- **S-ARCH-1 — Sentry product vocabulary:** add `sentry` to `NormalizedProduct`/signup/`firms.product` handling; remove the `sentry→atrium` alias (`entitlements.ts:56`) once surfaces consume the real value. Additive schema change only if a `sentry`-specific field is needed on `firms` (prefer reusing `product` + the plan layer).
- **S-ARCH-2 — Sentry plan catalogue (server-authoritative):** `SENTRY_TIERS` (Starter/Growth/Pro/Enterprise) with per-tier dimensions: facilities, gates, security-personnel accounts, admin accounts, retention days, reusable-pass policy, feature flags. One home for price+limits (lesson from the three-copy Atrium/Vega split: `tiers.ts` / `tierLimits.ts` / `founderMetrics.ts` price maps).
- **S-ARCH-3 — Entitlement resolver + precedence:** extend `assertVmsEntitlementCore` (the single choke point already routing ~16 functions) with a plan arm and an explicit precedence: standalone plan > ₦7,500 add-on blob > trial > founder-permanent row; expiry rides the same lazy-write machinery. **An Atrium customer must never be charged both** for the same entitlement (brief §9).
- **S-ARCH-4 — Capacity enforcement:** extend `capacity.assertCreationAllowed` with Sentry codes (estates, gates, staff accounts, units-under-management) so every published limit is backend-enforced.
- **S-ARCH-5 — Gates as objects:** decide station-vs-gate modelling (prefer extending `gatehouse_accounts`/`properties` with an explicit access-point table only if a station cannot carry the semantics) — required for per-plan gate limits and the pricing language.
- **S-ARCH-6 — Payment integrity:** amount-vs-plan validation + plan allow-list at activation; purchase guards; trial→plan conversion rule.
- **S-ARCH-7 — Surfaces:** standalone signup + onboarding wizard; Sentry-branded admin (extract `SentryCsoPanel`/`SecurityAccessView` Sentry halves from the Atrium shell); redesigned `/visitormanagement` per brief §10 with verified claims only; pricing/comparison table driven from S-ARCH-2 data (never hardcoded copy).
- **S-ARCH-8 — NDPA:** per-subject erasure/export endpoints OR a documented retention-basis decision (founder/legal call).
- **Not proposed (deliberately):** a second Sentry app, a second auth system, a parallel billing stack, per-visitor charging, offline sync-back (deferred — honesty ledger already discloses), QR passes (removed for cause).

---

## 13. Commercial relationship design (standalone plans vs the ₦7,500 add-on)

1. **Preserve the add-on** exactly as is for existing Atrium customers (brief §17: do not remove or silently change it).
2. **Precedence (S-ARCH-3):** a workspace on a standalone Sentry plan cannot purchase the add-on (purchase guard), and vice versa; the gate resolves plan-first.
3. **No double billing:** the guard is backend-side (catalog-level refusal), not UI hiding.
4. **Migration path:** an Atrium workspace with the add-on may upgrade to a standalone plan; the add-on blob is marked superseded (not deleted), entitlement continuity preserved, historical records untouched (brief: no data loss, no downgrade deletion).
5. **Downgrade safety:** restrictions apply prospectively only; over-limit estates/gates are flagged with a clear explanation and a grace path — never auto-deleted (brief §6C).
6. **Trials:** standalone trial = the existing 30-day machinery, one per organisation, no auto-charge without an express payment arrangement (brief §6D).

---

## 14. Implementation plan (post-approval sequence, mapped to the brief's phases)

- **Phase 1 — Standalone architecture** (brief §14-PH1): S-ARCH-1 vocabulary + standalone signup/onboarding journey + standalone admin surface extraction + brand record/assets. Acceptance: a new customer completes organisation + facility creation without an Atrium workspace or Atrium surfaces. **STOP and report evidence.**
- **Phase 2 — Functional completion** (brief §14-PH2): host directory standalone, admin authorisation + walk-in flow, gates-as-objects, component tests for touched UIs. Acceptance: a new standalone customer completes a real visitor journey (authorise → verify → record) end-to-end. **STOP.**
- **Phase 3 — Subscription & entitlements** (brief §14-PH3): S-ARCH-2/3/4/6 + trial lifecycle + upgrades/downgrades/cancellation + usage visibility. Acceptance: each plan's entitlements enforced backend-side; direct-API bypass attempts fail. **STOP.**
- **Phase 4 — Commercial website & onboarding** (brief §14-PH4): redesign `/visitormanagement` (distinct identity, pricing from the catalogue, comparison table, working trial/subscribe/demo routes), fix the QR + no-self-service claim defects, publish only verified capabilities. Acceptance: a prospect discovers → prices → registers → trial without contacting anyone. **STOP.**
- **Phase 5 — Final integration/security/production readiness** (brief §14-PH5): cross-tenant isolation battery, webhook tests, gating tests, offline tests, upgrade/downgrade/expiry batteries, mobile/desktop checks, full suites + build, Atrium-intact confirmation (Atrium regression battery is the gate). **STOP — final evidence report.**

Each phase ends with actual test commands + outputs, commit hashes and the completed/verified-vs-partial/deferred classification per the brief §16.

---

## 15. Decisions required from the founder before Phase 1 (register)

| ID | Decision | Default if silent |
|---|---|---|
| S-DEC-1 | Approve the Phase 0 findings and the Phase 1 scope above | — (this audit's STOP) |
| S-DEC-2 | Adopt the four-tier pricing (₦19,500/₦39,500/₦79,500/custom) as targets for implementation (publication still gated on enforcement + unit economics) | Build the catalogue with these figures, publish nothing |
| S-DEC-3 | Gates-as-objects: new access-point table vs station-count semantics | Station-count semantics (smaller change) |
| S-DEC-4 | Sentry trial length for the standalone product (existing machinery is 30 days) | 30 days |
| S-DEC-5 | Annual billing: propose figures only after the tier build (no invented discount) | Defer annual until measured |
| S-DEC-6 | Legacy global webhook secret: retire the two fallback paths now (breaking change for unprovisioned-estate callers) or schedule with Phase 5 | Schedule with Phase 5, documented |
| S-DEC-7 | NDPA: build per-subject erasure/export, or document retention-only basis | Decide with legal review before any compliance-adjacent copy |
| S-DEC-8 | Offline: read-cache-only at launch (recommended) vs sync-back investment | Read-cache-only |
| S-DEC-9 | The ₦90,000/yr founder-review paywall copy: retire in favour of self-serve when Phase 4 lands | Retire at Phase 4 |

---

## 16. What this phase did NOT change

No production code, schema, copy, pricing or billing behaviour was touched. The only repo changes in this round are the Skills Upgrade Phase 2 (separate programme: `6caf6fc0`) and this audit document. The Sentry layer is exactly at `5f96d756` state.

**STOP — awaiting founder review.**
