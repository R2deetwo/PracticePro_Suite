# PracticePro Suite — Phase 2: Product Simplification Proposal

> **Document:** `04` (Phase 2 — Product Simplification Proposal, per brief Part 10 Phase 2; delivers assessment-02's deliverables 2–5)
> **Evidence base:** `03_product_simplification_phase1_full_product_discovery.md` (§ references below point there)
> **Status: APPROVED IN PART (owner decisions 2026-12-18).** The owner approved D2 (Residents as a lens), D3 (KOMPLETE marketing-only, in-app identity unchanged), D4 items 1/3/4 (item 2 — the quick-notes drawer — stays DEFERRED; voice notes belong to Vox), and D7 (deferred to the Phase-5-style schema round). D1 was DELEGATED to the builder with the direction that Tasks and Calendar stay top-level inside "My Work" — confirmed and implemented in the S3 navigation round. D15 (usage telemetry) was requested by the owner and is implemented (minimal event set, §10). D5/D6/D8/D11/D13/D14 remain open; D9 is answered by doc 05 (C-A truth fixes SHIPPED, C-B enforcement DEFERRED by the builder's decision, C-C blocked on Paystack); D10 and D12 are DONE. Implementation status: S1 (truth-in-marketing), S3 (IA round), the D4 notes items and **S2 (confirmed-defect round)** all shipped 2026-12-18 — the last under the owner's delegation ("please decide for me to achieve my objective for the outstanding things"); S4/S5 await their own go-ahead per §12.
> **Standing rule honoured:** no deletions — every retirement is a UI/route-level change with the data, APIs and deep links intact.

---

## 0. How to read this document

- **[F]** = confirmed technical finding (evidence in doc 03). **[R]** = product recommendation requiring owner approval. **[D]** = owner decision required before the recommendation can proceed.
- Doc 02's ground rules are adopted: usage telemetry did not exist (03 §14), so every "who uses it / how often" judgement below is **architectural inference, labelled as such** — never observed behaviour. **Update (2026-12-18): the owner requested usage telemetry and the D15 minimal event set is now live (module opens for nav items, Settings tabs, Financials tabs, Help sections — name-only payloads, staff-gated, `getModuleUsageSummary` founder aggregate). From the next evidence round onward, real counts replace the inference label where the data has accumulated.** Until then the columns below stay honestly labelled as inference.
- Doc 02's three-category vocabulary is used throughout: **Keep Prominent**, **Consolidate / De-emphasise**, **Investigate for Retirement**.
- Guardrails carried from doc 01 Part 9: no deletions without dependency tracing; nav-hiding must never disable APIs, crons, permissions, or deep links; no data migrations without a documented plan; no branding/theme changes; KOMPLETE internal compatibility preserved.

---

## 1. Proposed VEGA information architecture

**[F] Today:** Home · Matters · Documents · Research · [ALOA-X] · Tasks · Conversations · Calendar · Contacts + Financials · Analytics · Archive · Help · Settings (03 §3.1). Research sits in the main menu although it is a three-tab workspace (AI Notes / Practice Notes / Contract Analyzer) whose own sub-tab self-locks below Growth.

**[R] Proposed primary destinations** (aligned with assessment-02 §6 "A Lawyer's Daily Workspace"):

| Destination | Contents (existing modules, no rebuild) |
|---|---|
| **Matters** | unchanged (core) |
| **Documents** | repository + DraftPro; Research/knowledge becomes reachable from here (below) |
| **Financials** | present hub, re-presented per §5.3 |
| **My Work** | Tasks + Calendar + Vox (existing surfaces; either one grouped entry or their current standalone items — see [D] below) |
| **Contacts** | unchanged label (universal by owner decision) |

**[R] Research & knowledge de-emphasised, not deleted:** remove Research (and ALOA-X) from the primary menu; reach the same workspace through contextual entries that already exist (DraftPro "Send to Research", ALOA research chip, `/analyzer` deep link, Command Palette) plus one secondary-navigation entry ("Knowledge & Research"). This is the assessment-02 direction ("one Research and Knowledge workspace with clear activities inside it; ALOA-X an advanced capability within it") **without** repeating the 2026 retire/reintroduce cycle — the workspace, its three tabs, and all data stay exactly as they are (03 §7.4).

**Why safe [F]:** nav parity is test-pinned so the change is deliberate (03 §15.4); the `/research` route, machine links, notifications, and exports are untouched; only menu placement moves.

**[D1] — DECIDED (owner, 2026-12-18): the exact primary set is delegated to the builder, with Tasks and Calendar staying top-level inside "My Work". Confirmed primary set (shipped in the S3 navigation round): MAIN MENU = Home · Matters · Documents · (Properties) · (Residents) · Conversations · Contacts; MY WORK = Tasks · Calendar; OPERATIONS = (Operations) · Financials · Analytics · Knowledge & Research · (ALOA-X) · Archive · Help · Settings. Research and ALOA-X are demoted from the primary menu — routes, permissions and contextual entries unchanged.**

---

## 2. Proposed ATRIUM information architecture

**[F] Today:** Home · Properties · Tasks · Conversations · Calendar · Contacts + Operations · Financials · Analytics · Archive · Help · Settings (03 §3.1). Residents have no top-level home: they surface through Contacts (as Tenant/Landlord categories) and property/unit records; ResidentProfilePanel is embedded in ContactDetailView (03 §11).

**[R] Proposed primary destinations** (aligned with assessment-02 §6 "A Property Manager's Daily Workspace"):

| Destination | Contents |
|---|---|
| **Properties** | portfolio, units, occupancy, leases (unchanged; brief Phases 3/4/6/7 continue per their own plan) |
| **Money** | the Financials hub, re-presented per §5.3 |
| **Operations** | unchanged command centre (Maintenance, Cadence, Amenities, Security, Communications) |
| **Residents** | **a lens, not a new table**: a property-filtered view of the unified Contacts directory (category ∈ Tenant/Landlord + tenancy join), surfacing ResidentProfilePanel exactly as today. Assessment-02 lists Residents as core for ATRIUM; the data model already treats residents as contacts (03 §11), so a duplicate directory would violate doc 01's "do not create duplicate data models". |

**[R] Tasks/Calendar/Conversations/Contacts** remain cross-product work-management items (assessment-02 explicitly supports this).

**[D2] — APPROVED (owner, 2026-12-18): Residents as a lens, not a standalone table. Shipped as the /residents view over the existing tenancy-ledger roster (ResidentDirectory), property-gated on all nav surfaces.**

**Gatehouse/SentryPass [F]:** positioning is already correct — paid add-on for every plan, Settings placement, least-privilege external terminals (03 §12). **[R]** No nav change; only the marketing-copy fix in §4.

---

## 3. KOMPLETE internal visibility approach

**[F]** 18 exposure points; 4 are true public marketing; the Vega landing "Explore Komplete" button (`VegaFinalCTA.tsx:79 → onSignup('unified')`) is the only remaining public signup path into a unified account; `/komplet` is SEO-indexable; the pre-auth PWA landing defaults to Komplete branding; Signup and the hub footer are already gated (03 §3.3).

**[R] Convert to internal-only — six concrete actions, all reversible, no data impact:**

1. **Vega landing:** remove the Komplete cross-sell block (supersedes the R21 "kept" comment — that decision predates the internal-only direction). Public Vega site sells VEGA only.
2. **Hub landing:** remove the "Ask about Komplete" pathway strip from `HubFinalCTASection`.
3. **Atrium FAQ:** reword line 48 to drop "including Komplete" (it also conflicts with the Sentry-Pass wording rule).
4. **`/komplet`:** de-index (`indexable: false` in `seo.ts`) and keep the honest hub redirect; no Komplete landing page exists or is proposed.
5. **PWA pre-auth:** change the `PwaAuthLanding` default product surface and the install-prompt card so device surfaces before auth reflect the deployed product's brand (Komplete branding remains valid *after* auth for unified tenants).
6. **Public resources pages:** fix `AtriumResourcesPage.tsx:533` (claims Komplete includes Sentry Pass — contradicts the owner rule) and review `LegalResourcesPage.tsx:529`.

**Keep as-is [F/R]:** `KOMPLETE_TIER` in `tiers.ts` (needed by existing unified tenants and SubscriptionSettings — it is not rendered by any public marketing page today [F]); Signup gating; hub footer retirement; `productConfig.ts` metadata; internal broadcast targeting. **[R]** Fix the two `tiers.ts` comment contradictions (§6.4) while touching the file.

**[D3] — CONFIRMED (owner, 2026-12-18): marketing-only; existing unified tenants keep full functionality and the "Komplete ● Unified" in-app identity unchanged. Shipped as the S1 round: Vega cross-sell removed, hub strip removed, FAQ reworded, /komplet de-indexed, PWA pre-auth default neutralised (explicit Komplete shells and cached unified users still resolve Komplete), resources claims corrected.**

---

## 4. Module consolidation plan

### 4.1 Research & knowledge: 14 destinations → one coherent model

**[F]** 14 note/knowledge destinations exist; `notePages` is the universal, load-bearing note row; five legal-knowledge stores with five retrieval paths coexist; global search excludes notes entirely; property notes are write-only orphans (03 §7).

**[R] Target model** (implements doc 01 Part 3's A/B/C/D distinction with existing tables — no schema work):

| Doc-01 class | Home |
|---|---|
| A. Record-specific notes | Matter Notes tab (canonical, already built), **property notes get a reader** (a Notes block on PropertyDetailView reading `notePages` by `propertyId` — the write path already exists), contact notes stay the on-record field until [D] below |
| B. Personal notes | private notebooks inside Practice Notes (scope `private` already modelled) |
| C. Organisational knowledge | Practice Notes firm notebooks + the approved-knowledge layer (`knowledgeItems`, admin) |
| D. AI-assisted research | Research workspace (AI Notes + Studio) and ALOA/ARIA in-workflow — unchanged |

**[R] Consolidation actions (each small, each reversible):**
1. **Retire the legacy NotesView UI** (`/notes` URL-only orphan): keep the route as a redirect to Practice Notes for one release, update the pinned deep-link contract tests, then remove the component (doc 03 lists it as pure duplication).
2. **Complete the in-flight quick-note removal** already marked `DEFERRED(quick-note-removal)` in ALOA (voice notes belong to Vox; the drawer's Archived-Notes duplicates the library).
3. **Add a property-notes reader** (closes the silent-loss gap).
4. **Give notes a global-search category** (extends `convex/search.ts`; server-gated like the property category) — or explicitly decide search stays record-only.
5. **ALOA-X stays de-emphasised** (double gate already correct) **+ route-guard it** (`/indexer` currently has none — one `FeatureGuard`-style check, a hardening fix not a nav change).
6. **Do not merge the five knowledge stores** in this programme. [F] They have genuinely different governance (user PDFs / admin-approved / curated seed / autonomous crawl / verified citations) and the crawl corpus is not yet user-facing. **[R]** Record the five-store map as an accepted ALOA Phase-X concern instead (its brief already tracks it).

**[D4] — DECIDED (owner, 2026-12-18): item 1 APPROVED (shipped: /notes → Practice Notes redirect, legacy chunk out of the runtime); item 2 stays DEFERRED ("voice notes belong to Vox"); item 3 APPROVED (shipped: PropertyNotesBlock, strictly contextual in the Property Summary tab); item 4 APPROVED with record-level permissions and privacy scopes (shipped: server-gated notes search category honouring private-notebook ownership and private-matter visibility).**

### 4.2 Tasks / Operations / Calendar: stop three-ways-of-recording-work

**[F]** The confirmed duplications (03 §10.3): maintenance in three unreconciled homes; CPR deadlines as task+event with no sync; ticket assignment creating unlinked tasks; tasks invisible on month/week grids; cadence→calendar absent; `tasks.propertyId` absent (one legacy path abuses `matterId`).

**[R] Priority-ordered fixes:**
1. **Ticket→task back-link + status handshake** (assigning a ticket already creates a task; add `ticketId` to that task and let completion update the ticket). Small, additive, fixes the worst daily annoyance.
2. **One maintenance ledger**: make `maintenance_tickets` the queue of record; Property Tracking's maintenance entries become **views over tickets** (historical rows preserved; new entries create tickets). **[D5]** Requires a data-migration decision — doc 01 forbids migrations without a documented plan, so this ships only with one (the Phase 5 service-charge schema sign-off pattern is the template).
3. **Deadline single-record**: computed court deadlines write **one** record (either task or event) and the other surface derives it at read time. **[D6]** Bigger behavioural change; recommend phasing after 1–2 with its own verification.
4. **Tasks on the Calendar month/week grids** as small pills (Diary already shows them) — optional, owner preference.
5. **Cadence**: keep the working tick+task bridge; make "Create task" the primary completion affordance for assignable items and tick for observational ones (copy-level change).
6. **Property→task link done properly**: add `tasks.propertyId` (additive column) and retire the `matterId: property.id` abuse in PropertyTrackingView.

### 4.3 Financials presentation

**[F]** The hub is already 10 tabs with product-conditional visibility (03 §8); assessment-02's five-tab default maps cleanly onto existing tabs.

**[R]** Default tab row per product = **Overview · Invoices & Demands (Money owed) · Payments & Receipts (Money received) · Charges & Fees (Charges and demands) · Reports**, with the specialist tabs (Payment Proofs, Reconciliation, Billing Monitor, Trust, Tax) grouped under a compact "More" disclosure that appears only for the products/roles that can use them. Navigation-level only; all routes and deep links unchanged; Komplete admin keeps access to everything.

**[R] Money-surface sprawl:** no consolidation proposed this round beyond the hub presentation — the adjacent surfaces (record-level tabs, guided consoles) are product-conditional and heavily test-covered; revisit after telemetry exists (§7). This is an explicit "leave alone" decision, consistent with doc 02's "not a proposal to remove financial controls".

### 4.4 Other consolidations

- **Settings duplicates** → §5. **Help** → §6. **Role-aware guidance** → §7. **Dead code** → §8.

---

## 5. Notes & Contacts architecture

### 5.1 Notes — covered by §4.1 (the A/B/C/D table is the architecture; nothing new is built).

### 5.2 Contacts: one record, many relationships

**[F]** One unified `contacts` table; `category` is single-select; mature merge tooling; three concrete duplicate risks — the HIGH one: a Komplete firm entering a client as a unit resident auto-creates a second row because resident sync excludes the `Client` category (03 §11).

**[R] Recommendations (no schema migration required for 1–3):**
1. **Fix the HIGH gap**: allow the resident matcher to *detect* an existing Client contact and offer "use this person" (pre-fill + category addition) instead of silently creating a second row. Detection only; no automatic merging (doc 01 Part 4 forbids unrequested auto-merge).
2. **Relationships as data, not categories**: surface existing disambiguating data (tenancies, `property_relationships`, `operationalRole`, portal `userId`, matter links) as **filters and badges** on the Contacts view ("Is client · Is resident · Is owner · Has portal · On estate staff") — the detail page already computes most of this for its tabs.
3. **Detail-page relationship strip**: keep the existing tabs (Matters/Properties/Resident panel) and add a one-line "relationships" summary so a person's roles are readable at a glance.
4. **[D7] Multi-category**: converting `category` to a multi-select is a schema change with filter implications — **DEFERRED BY OWNER (2026-12-18) until the Phase-5-style schema round**, using filters (2) as the interim answer.
5. **Merge-suggestions view** (batch dedup candidates by email/phone similarity): worthwhile, but only after (1) stops creating the worst duplicates.

---

## 6. Feature classification & retirement recommendations (evidence framework applied)

Doc 02 §8's eight questions are answered per module below. **Usage columns are honest: "no telemetry — architectural inference".** Classification uses doc 02 §5 categories.

| Module | User / outcome | Frequency *(inference)* | Duplicate? | Revenue link | Essential? | If removed | Classification |
|---|---|---|---|---|---|---|---|
| Dashboard/Home | everyone / orientation + attention | daily | no | indirect | yes | loses daily anchor | **KEEP PROMINENT** (simplify per doc 02; Atrium truth-layer work already shipped) |
| Matters / Documents+DraftPro | lawyers / cases, drafting | daily | no | **primary VEGA pay reason** (doc 02) | yes | product loses its reason | **KEEP PROMINENT** |
| Financials hub | PM/accounts/lawyers / money | daily | partially (adjacent surfaces) | primary both products | yes | — | **KEEP, simplify presentation** (§4.3) |
| Tasks / Calendar / Conversations | everyone / work + deadlines + comms | daily | overlaps §4.2 | indirect | yes | — | **KEEP PROMINENT** (+ §4.2 fixes) |
| Contacts | everyone / people | daily | no | indirect | yes | — | **KEEP PROMINENT** (+ §5.2) |
| Properties / Units | Atrium / portfolio | daily | no | **primary ATRIUM pay reason** | yes | — | **KEEP PROMINENT** (brief Phases 3/4/6/7 continue) |
| Operations | Atrium / cadence+tickets | daily | overlaps §4.2 | strong ATRIUM | yes | — | **KEEP PROMINENT** (+ §4.2.1/2/5) |
| Residents (lens) | Atrium / residents | daily | no (if lens) | strong ATRIUM | yes | — | **KEEP PROMINENT as lens** [D2] |
| Research workspace (AI Notes + Analyzer) | lawyers / source-grounded Q&A, analysis | weekly | with ALOA research-mode (accepted) | tier value (Growth+) | no (but retention-valuable) | repeats a documented retire/reintroduce cycle | **CONSOLIDATE / CONTEXTUALISE** (§1) — do **not** delete |
| Practice Notes | lawyers / firm knowledge | weekly | with legacy NotesView (retire the orphan) | indirect | no | loses firm-knowledge home | **KEEP as the one notes home** |
| ALOA-X / indexer | power users / PDF structuring | occasional | with knowledge stores (accepted) | Enterprise/Komplete value | no | minor | **ADVANCED, de-emphasised** (already double-gated; add route guard) |
| ALOA/ARIA assistant | everyone / capture + answers | daily | no | tier value (Growth+/Pro Vox) | no | large UX regression | **KEEP** (contextual, per ADR-0007) |
| Analytics | owners/managers / reporting | weekly | partial overlap w/ Financial Reports | tier value (Growth+/Pro) | no | management loses visibility | **KEEP, de-emphasised** (already plan-gated; not for every employee per doc 02) |
| Archive | admins / lifecycle hygiene | occasional | no | no | yes (integrity) | loses audit trail | **KEEP, de-emphasised** (already solo/admin) |
| Trust Accounting | lawyers / client money | occasional | no | trust/compliance essential | yes | compliance breach | **KEEP** (firm-enabled, contextual) |
| Billing Monitor | lawyers Growth+ / retainer automation | weekly | no | Pro feature | no | loses Pro differentiator | **KEEP** |
| Timeline (Case Roadmap) | lawyers / case overview | occasional | partial overlap with matter detail | no | no | low | **INVESTIGATE** — contextualise into Matter detail or retire; [D8] with usage question |
| Compliance (standalone view) | admins / standards | occasional | settings-embedded sibling exists | Enterprise value | legal-specific | loses discoverability | **CONTEXTUALISE** (Firm Details is already its entry) |
| Legacy NotesView | nobody (URL-only) | — | **pure duplicate** | no | no | none | **RETIRE UI, redirect route** (§4.1.1) |
| ALOA quick-notes drawer | ALOA users / ad-hoc notes | occasional | duplicates notes library | no | no | none | **RETIRE** (already `DEFERRED(quick-note-removal)` — complete it) |
| Six dead components (647 LOC) | nobody | — | dead | no | no | none | **RETIRE** (safe, verified, 03 §16) |
| SoftGateModal | nobody | — | dead | **would enforce published pricing** | decision-dependent | none today | **[D9] wire it (capacity enforcement) or retire it** — do not leave half-alive |
| "Mentioned In" backlinks claim | nobody (feature doesn't exist) | — | false doc claim | no | no | honesty restored | **RETIRE the claim** (build the panel separately if wanted [D10]) |

**Explicit "leave alone" list** [F]: the five knowledge stores (§4.1.6), the 43 crons, portals, Gatehouse/SentryPass placement, the money-integrity layer, `workflow_events`, the verification battery. Doc 02's warning is adopted verbatim: nothing in the retirement category is deleted until actual dependencies, data ownership, and reliance by other workflows are checked — and none of it is checkable against usage data because none exists.

---

## 7. Settings restructuring proposal

**[F]** The 9-group architecture is sound and confirmed working (03 §5.1); assessment-02 says "good direction, should not be thrown away" — agreed.

**[R] Changes, in priority order:**
1. **Fix the admin-gated personal prefs** — split `notifications` and `display` so personal blocks (reminder channels, in-app toggles, theme) are visible to every staff member while firm-wide blocks (email engine) stay admin-only. Removes the worst scope conflation in Settings.
2. **One reminder-channels card** (de-duplicate Profile vs NotificationSettings — deep-link to the survivor).
3. **One category manager** — make Categories the standalone panel and remove the duplicated cards inside Templates (and fix the confirmed event-type delete bug in the same change).
4. **One firm-switching home** — "Manage Your Firms" in Data & Export; Firm Settings keeps only a link.
5. **Honest "Communications"** — rename the panel "WhatsApp Business" (it configures WhatsApp only) or add the missing email/SMS surfaces [D11].
6. **Scope chips** — add `personal / firm / portfolio / estate` labels to every settings card (copy-level, mechanical).
7. **Activate or delete the per-user settings-mode hook** — today the documented per-user contract is dead code and the live key is device-global [D12: pick the contract].
8. **Back-restore whitelist** — add `agentSystem/changelog/legalIntel` to `tabMapping`.

**Help Center restructuring [R]** (implements assessment-02 §7 + doc 01 Part 7):
1. **Add a Troubleshooting category** (the weak quadrant): general error triage, permission-denied ("why can't I do X"), billing/recovery escalation — 3–4 new articles, and make the Help landing show all four types explicitly.
2. **Fix the three integrity drifts**: build-or-remove the "Mentioned In" claim [D10]; repoint Letterhead instructions to DraftPro (or add the Settings entry); replace the hard-coded "16 guides" string with a derived count.
3. **Contextual help for the gaps**: client-portal help tab (parity with the resident portal), Operations article cross-link, matter/documents/property detail `HelpLinkRow`s.
4. **Role-aware guidance, lightly**: role badges/filters on articles (Admin, Lawyer, PM, FM, Accounts) rather than separate role-specific libraries; the getting-started checklists are already role-gated.

---

## 8. Role-aware navigation & guidance

**[R] Deliberately modest** — doc 01 Part 11 says choose the simplest option; formal per-role dashboards are a Phase-6+ decision:
1. Nav already condenses correctly by product and plan [F]; add role to the existing gating **only** where scope is personal-vs-firm (Settings fix §7.1) — not a new permission system.
2. Help: role badges (§7-Help.4).
3. Getting-started: keep the role-gated checklist pattern; extend the member welcome path to link the person's most relevant 2–3 destinations by role.
4. **[D13]** Per-role *server-side* authorisation remains the separate work item already flagged in the Atrium brief (current posture is deliberately role-agnostic) — out of scope here unless the owner opts in.

---

## 9. Pricing & entitlement consistency actions (commercial, pre-implementation)

**[F] The gaps (03 §9):** published capacity caps/overage unenforced anywhere; SoftGateModal dead; Vega-Free advertises billing but Financials is locked; two KOMPLETE config contradictions; a second hardcoded Enterprise price; retainer gate drift (server vs client rules disagree).

**[R]/[D] decisions required (owner):**
1. **[D9] Capacity stance** — (a) enforce caps/overage as published (wire SoftGateModal + server checks; revenue-relevant, medium build) or (b) reprice honestly (remove unenforced limits from tier cards). Recommendation: (a) for ATRIUM units (the published ₦/unit ladder is a real revenue mechanism), (b) for VEGA seat/storage copy if (a) is deferred.
2. **Vega Free contradiction** — either unlock read/invoice-only Financials for Core or reword the tier card. Recommendation: reword first (zero risk), unlock later if Free→Growth conversion demands it.
3. **Retainer gate** — align the server rule to the client rule (plan+trial-aware) or vice versa; pick one definition of "premium".
4. **Kill the second Enterprise pricing system** (SubscriptionSettings hardcoded figures) — Enterprise should read "Custom" everywhere or tiers.ts gains the real Enterprise math.
5. **Fix `tiers.ts` comments** (billing-cycle header + add-on line) and the WhatsApp comment drift — copy fixes.
6. **[D14] Paystack activation** remains a separate owner decision (built, dormant; wallets depend on it).

---

## 10. Usage-telemetry instrumentation (prerequisite for the evidence framework)

**[F]** No adoption signal exists; doc 02 §8 requires evidence and forbids manufacturing it.

**[R] Minimal, consent-gated instrumentation** using the plumbing that already exists (no new vendor):
- Emit `module_open` events (view name only) via the existing `analytics:trackEvent` mutation (staff-gated) or activate PostHog once a key is supplied — PostHog is already wired, consent-gated, PII-stripped, autocapture off (03 §14).
- Events limited to: nav item opens, Settings tab opens, Financials tab opens, Help article opens. No content, no IDs beyond the existing salted hash.
- **[D15] — APPROVED AND SHIPPED (owner, 2026-12-18): "can we have usage telemetry?" → the minimal event set above is implemented and live.** `src/utils/usageTelemetry.ts` queues name-only `module_open` events for the four approved surfaces (nav item opens via `navigateTo`, Settings tab opens, Financials tab opens, Help section opens), flushes on an idle timer + page-hide, and sends ONLY for signed-in staff sessions through the existing `analytics:trackEvent` mutation (server re-verifies identity + firm; portal users and visitors never emit; no third-party vendor; no content, no record ids). The founder-side `getModuleUsageSummary` aggregate (per-module / per-day / per-firm counts, bounded read) is the Evidence read path; `module_open` is noise-filtered out of the founder audit feed. Nothing was fabricated in the meantime — every pre-telemetry judgement in this document remains labelled as inference.

---

## 11. Technical safeguards for every approved item

Each implementation must satisfy the existing battery (root+convex tsc, vitest ~6,200 tests, eslint, design-token ratchet, ui-primitives ratchet, writer-allowlist gates, audit-gate) and these trace rules from 03 §15:

| Proposed change | Mandatory checks |
|---|---|
| Nav demotions (Research, ALOA-X) | keep routes + FeatureGuards alive; update navParity/tabMapping pins deliberately; verify `/research#__ctx=`, `/analyzer`, notification `link.view` targets still resolve |
| KOMPLETE marketing removal | grep-driven sweep of the 18 exposure points; SEO de-index; PWA landing default; resources copy |
| Legacy NotesView retirement | one-release redirect; update the pinned deep-link contract tests; confirm silkRuntime chunk contracts |
| Maintenance ledger unification | documented migration plan first [D5]; writer-allowlist gates updated; historical rows preserved |
| Tasks/Calendar pills + deadline single-record | CalendarView contracts; `source:'adjournment_sync'` untouched; regression pins for Diary mode |
| Contacts matcher fix | `contactIntegrity` tests; no auto-merge; portal invite dedup untouched |
| Settings de-duplication | DOM-id parity (the duplicated ids are the tell); deep links to old ids keep working (the shell already guarantees this) |
| Help fixes | `scripts/helpdata-verify.cjs` content checks; derived-count change |

---

## 12. Implementation phasing (if approved)

Sequenced so every phase is independently verifiable and none blocks the running Atrium/Komplete brief (whose Phases 3/4/6/7 continue per their own plan):

| Round | Contents | Size |
|---|---|---|
| **S1 — truth-in-marketing** | KOMPLETE public removal (§3, six actions) + tiers.ts copy fixes + Atrium resources fix | small |
| **S2 — confirmed-defect round** — ✅ SHIPPED 2026-12-18 | event-type delete bug; settings scope-split for personal prefs; per-user mode contract decision; tabMapping whitelist; dead-code removal (6 components); ALOA-X route guard; "16 guides" string | small–medium |
| **S3 — IA round** | Research/ALOA-X nav demotion + secondary entry; Residents lens [D2]; Financials five-tab presentation; legacy NotesView redirect | medium |
| **S4 — consolidation round** | ticket↔task handshake; property-notes reader; contacts matcher fix + relationship filters; help troubleshooting category + contextual links | medium |
| **S5 — structural rounds (each with own sign-off)** | maintenance ledger unification [D5]; deadline single-record [D6]; capacity enforcement [D9]; multi-category contacts [D7]; telemetry [D15] | larger, gated |

S1/S2 carry no product-judgement risk and could proceed immediately on approval; S3+ await the [D] decisions they depend on.

---

## 13. Owner decision register

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | VEGA primary set | exact composition of "My Work" | keep current top-level items; only demote Research now |
| D2 | ATRIUM Residents | lens vs standalone nav item | lens (no duplicate data model) |
| D3 | KOMPLETE internal-only scope | marketing-only vs also in-app identity | marketing-only; in-app identity unchanged |
| D4 | Notes consolidation items 1–4 | approve individually | approve 1,2,3; decide 4 (search) |
| D5 | Maintenance ledger unification | unify on tickets (migration) vs dual-ledger accepted | unify, with documented migration plan |
| D6 | Deadline single-record | unify task/event | yes, phased after D5 |
| D7 | Multi-category contacts | schema change vs filters-only | filters-only now; schema later |
| D8 | Timeline view | contextualise into Matter detail / retire / keep | keep, de-emphasise pending telemetry |
| D9 | Capacity caps | enforce as published / reprice | enforce ATRIUM unit ladder; reword VEGA copy if deferred — **decided 2026-12-18: C-A truth fixes shipped, C-B enforcement deferred (telemetry first), C-C blocked on Paystack — doc 05 §6** |
| D10 | "Mentioned In" backlinks | build the panel / remove the claim | remove the claim now; build later if wanted — **DONE 2026-12-18 (Help article rewritten to what runs)** |
| D11 | Communications settings | rename to WhatsApp / add email+SMS | rename now; add surfaces when Brevo/SMS work lands |
| D12 | Settings-mode persistence | per-user vs device-global | per-user (activate the written contract) — **DONE 2026-12-18 (S2): the live context stores per user; dead hook removed** |
| D13 | Per-role server authz | opt in / keep role-agnostic | keep out of scope (Atrium brief flag stands) |
| D14 | Paystack activation | flip env + checklist | owner-side commercial decision |
| D15 | Usage telemetry consent | minimal events / none | approve the minimal event set |

---

## 14. What this proposal deliberately does NOT do

- Does not delete Research, ALOA-X, Analytics, Archive, or any capability's code or data.
- Does not change branding, themes, or product identity in-app.
- Does not touch the money-integrity layer, portals, Gatehouse placement, the cron fleet, or the verification battery.
- Does not begin any UI redesign — doc 02's rule: decide what the interface ought to contain first; this document is that decision, awaiting approval.

*End of Phase 2 proposal. Implementation begins only after the owner approves (or amends) items herein, phase by phase.*
