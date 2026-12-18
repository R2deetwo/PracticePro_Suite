# PracticePro Suite — Phase 1: Full Product Discovery

> **Document:** `03` (Phase 1 — Full Product Discovery, per `01_practicepro_suite_product_simplification_brief.md` Part 10 and `02_practicepro_suite_product_strategy_commercial_viability_assessment.md` §9)
> **Companion:** `04_product_simplification_phase2_simplification_proposal.md` (Phase 2 — the proposal / approval gate)
> **Scope:** Entire repository at commit `45f82907` (v1.0.1081, build-1522), audited 2026-12-18
> **Stance:** Discovery only. **No code was changed, deleted, hidden, or renamed during this exercise.** Every finding below is a confirmed technical observation unless explicitly marked *[inference]*.

---

## 0. Method and honesty rules

- Eight areas were inspected by parallel deep-reads of the source (components, contexts, Convex schema/functions, cron registry, workflow files, tests, docs, git history), then spot-verified by direct file reads.
- **Citation convention:** `file:line` references are included for every load-bearing claim.
- **Usage evidence:** there is **no feature-usage telemetry** in this product (§15). Wherever this document says "who uses it / how often", the answer is architectural inference only, never observed behaviour. Nothing here manufactures usage statistics.
- Claims that a candidate exploration agent reported but that failed direct verification were **rejected** and do not appear (two suspected syntax defects in `AgentSettings.tsx` / `EstateCommunitySettings.tsx` proved to be transcription artifacts; the actual code is correct).

---

## 1. Executive summary

The application is not short of functionality — it is short of *boundaries*. Confirmed counts:

| Inventory item | Count | Where |
|---|---|---|
| Distinct URL routes (public + portal + workspace) | **52** | §5 |
| `View` union members driving the view-state router | 39 | `src/types.ts:84` |
| Primary nav surfaces (desktop, mobile, launcher, palette) | 4 | §4 |
| Settings nav groups (base + conditional) | **9 + 1** | §6 |
| Settings top-level tab ids / reachable panels | **18 / 27** (≈45+ config cards) | §6 |
| Help Center articles | **27** (Vega 21 · Atrium 19 · Komplete 27) | §7 |
| Distinct user-facing destinations that create/store notes or knowledge | **14** | §8 |
| Financials hub tabs / Financials-area destinations / total money surfaces | **10 / 13 / ≈31** | §9 |
| Convex scheduled jobs (26 daily + 2 monthly + 2 weekly + 13 interval) | **43** | §16 |
| Verified dead components | **6** (647 LOC) | §17 |
| Public KOMPLETE exposure points | **18** (4 are true public marketing) | §3.3 |

**Headline findings**

1. **The product wall is client-side.** Product separation (VEGA vs ATRIUM) is enforced by nav conditionals and `FeatureGuard` redirects; `getFirmData` delivers the whole firm dataset — matters *and* properties — to any staff member's browser regardless of `firm.product`. Only three narrow server gates exist (search property category, VMS, estate community) (`convex/search.ts:41–44`, `convex/visitorManagement.ts:168–216`, `convex/estateCommunity.ts:53–63`).
2. **KOMPLETE is still publicly marketed** in four places, including the only remaining public signup path into a unified account (§3.3).
3. **Research/Notes consolidation is half-done and working** — one Research workspace with three tabs already exists (Nov 2026 owner directive), but 14 note/knowledge destinations, five overlapping legal-knowledge stores, and a URL-orphaned legacy Notes view remain (§8).
4. **The same operational work is recorded in up to three places**: maintenance lives in `maintenance_tickets`, `properties.maintenanceHistory`, and tasks with no reconciliation; computed court deadlines write both a task and a calendar event with no sync (§11).
5. **Published pricing is not enforced.** Per-unit overage rates, unit/tenant/seat/matter/storage caps exist in `tiers.ts` and `convex/tierLimits.ts` and are referenced nowhere else; the modal built for capacity gating was never wired (§10).
6. **Settings is architecturally sound** (9 groups, Simple/Advanced) but carries duplicates, one real defect (event-type deletion calls the contact-category handler), and a per-user persistence contract that is not what runs (§6).
7. **Help Center is strong on getting-started, weak on troubleshooting**, has three confirmed integrity drifts, and its audit reference count (16) is stale against 27 actual articles (§7).
8. **No honest adoption signal exists** — PostHog is fully wired but keyless, and its `trackEvent()` export has zero callers. Decisions in Phase 2 are made on architecture, not usage (§15).

---

## 2. Product identity & registry

**Confirmed.** There is no single product registry; identity is resolved at runtime by `ProductContext` (`src/contexts/ProductContext.tsx`) from Convex records, with parallel registries for branding, entitlements, and the workspace launcher:

| Mechanism | File | Role |
|---|---|---|
| Runtime identity resolver | `src/contexts/ProductContext.tsx:84–171` | Resolution chain: demo flag (demo account only) → `firmDetails.product` → `currentUser.product` → hydration default `'unified'`. Aliases: `sentry→atrium`, `property→atrium`, `legal→vega`, `komplete→unified` (`:165–171`). A safety net force-flips stale products to `unified` when plans or data imply it (`:105–153`). |
| Where product is stored | `convex/schema.ts:61,184` | `firms.product`, `users.product` — nullable strings, **no enum guard**. |
| Entitlement engine (client) | `src/utils/entitlements.ts:137–265` | PRODUCT decides surfaces; PLAN decides depth. Trial-aware. |
| Entitlement engine (server) | `convex/tierLimits.ts:46–293` | Mirrors the client model; Komplete plan = unlimited depth. |
| Branding/launchers | `src/config/productConfig.ts:34–62`, `src/constants/products.ts:36–104`, `src/workspace/appRegistry.ts:53–259` | Marketing metadata, brand colours, and the 16-app workspace launcher tagged `legal|property|shared`. |

- Product is chosen at signup (`Signup.tsx` chooser = legal/property only; server maps `komplete→unified`, `convex/myFunctions.ts:2044–2050`); `createFirm` validator accepts `legal|property|unified|vega|atrium` but not the literal `komplete` (`myFunctions.ts:3762`) — a consistent but fragile dual vocabulary.
- Product can be changed post-hoc: founder "Fix Product Mode" and Komplete→single-product downgrade (`SubscriptionSettings.tsx:691–813`).
- Assistant naming: ALOA (Vega/Komplete) vs ARIA (pure Atrium) (`ProductContext.tsx:193–198`); terminology swaps ("Property/Properties"), per-product favicon/title/manifest, accent skins `.app-skin-{komplete|vega|atrium}` (`src/utils/accentTheme.ts:74–90`).

---

## 3. Navigation map (confirmed, three products × four surfaces)

### 3.1 What each product sees (desktop Sidebar, `src/components/Sidebar.tsx`)

| Product | Main menu | Operations cluster |
|---|---|---|
| **VEGA** | Home · Matters · Documents · Research · [ALOA-X if Enterprise/Komplete plan **and** device opt-in flag] · Tasks · Conversations · Calendar · Contacts | Financials (solo/admin; **locked** below Pro for Vega-only firms) · Analytics (locked below Growth) · Archive (solo/admin) · Help · Settings |
| **ATRIUM** | Home · Properties · Tasks · Conversations · Calendar · Contacts — **no Matters/Documents/Research/ALOA-X** (`Sidebar.tsx:443–475`) | **Operations** (`Sidebar.tsx:524–529`) · Financials (all staff; never locked) · Analytics · Archive · Help · Settings |
| **KOMPLETE** | Superset: Home · Matters · Documents · Research · [ALOA-X] · Properties · Tasks · Conversations · Calendar · Contacts | **Operations** · Financials (never locked) · Analytics · Archive · Help · Settings |

- Mobile BottomNav: Vega `Dashboard·Matters·Documents·Tasks(+ALOA Vox)`; Atrium `Dashboard·Properties·Financials·Tasks` (no Vox tab, `BottomNav.tsx:215`); Komplete `Dashboard·Matters·Properties·Tasks` (`BottomNav.tsx:248–251`).
- Modern Workspace launcher mirrors the same gates (`appRegistry.ts:228–259`); Command Palette mirrors nav gating (`CommandPalette.tsx:105–135`).
- Nav parity across these four surfaces is **test-pinned** (`tests/unit/navParity.test.ts`, `tabMapping.test.ts`) — any restructure trips the battery by design.

### 3.2 Shown regardless of product
Home, Tasks, Conversations, Calendar, Contacts, Help, Settings.

### 3.3 KOMPLETE public exposure — complete list (18 locations)

| # | Location | Content | Public? |
|---|---|---|---|
| 1 | `src/sites/hub/sections/HubFinalCTASection.tsx:140–143` | "Ask about Komplete — Vega and Atrium on one workspace" | **YES** |
| 2 | `src/sites/vega/sections/VegaFinalCTA.tsx:73–83` | "Discover Komplete…" + button **"Explore Komplete" → `onSignup('unified')`** — the only remaining public path *into* a Komplete signup | **YES** (kept deliberately in review round R21, `:12` — predates the internal-only direction) |
| 3 | `src/sites/atrium/sections/AtriumFAQ.tsx:48` | "…₦7,500/month as an add-on — available to every plan, including Komplete" | **YES** (also contradicts the Sentry-Pass-never-bundled wording rule) |
| 4 | `src/utils/seo.ts:57–64` | `/komplet` route, "Komplete — Custom Business Systems", `indexable: true` | **YES** (SEO-indexable vanity URL that shows hub copy) |
| 5–9 | `src/constants/tiers.ts:21–31,361–408` (KOMPLETE_TIER + UNIFIED_TIERS); `productConfig.ts:53–61`; `PwaAuthLanding.tsx:67–75` (Komplete is the **default** pre-auth surface); `pwaInstall.ts:115–119` + `public/brand/komplete/*`; browser-chrome branding | Pricing SSOT + brand assets | In-app / device surfaces (pre-auth PWA landing is publicly visible) |
| 10 | `src/components/modals/UpgradeModal.tsx:27–40` | "Upgrade to Komplete" variant | Dormant — no caller passes Komplete |
| 11 | `SubscriptionSettings.tsx:959–1004` | Komplete single-card plan view + downgrade paths | In-app, unified firms only |
| 12 | `OnboardingWizard.tsx:870–932` | Komplete card renders only if account already unified | In-app |
| 13 | `Signup.tsx:474–518` | **Already gated** — chooser offers legal/property only | ✅ |
| 14 | `src/sites/hub/index.tsx:66–68` | Hub footer Komplete entry already retired | ✅ |
| 15 | `App.tsx:2328–2336` | `/komplet` → hub (no Komplete landing page exists) | Public but honest |
| 16–17 | `HelpView.tsx:137,355,1523`; resources pages `LegalResourcesPage.tsx:529`, `AtriumResourcesPage.tsx:533,612` | Product-scope docs; ⚠️ Atrium resources page claims Komplete includes "Sentry Pass… All add-ons included" — contradicts `tiers.ts:26–29` owner rule | Public resources pages |
| 18 | `src/admin/views/BroadcastConsole.tsx:53` | "Komplete Only (Unified)" targeting | Founder APK only |

### 3.4 Boundary-enforcement gaps (confirmed)

1. **No route guard** on `/indexer` (ALOA-X), `/reporting`, `/timeline`, `/billingMonitor`, `/notes`, `/archive`, `/editor`, `/billing` — nav/plan locks are UI-level; the URLs render for any authenticated staff member who deep-links (`App.tsx:783–813`).
2. **Data reads are not product-filtered server-side** (`getFirmData`, `myFunctions.ts:472–502`).
3. **Hydration default is `'unified'`** (`ProductContext.tsx:88`) — every user briefly resolves as Komplete until firm data lands.
4. Portal boundaries are solid (role allowlists, hard redirects, zeroed permissions, `App.tsx:2023–2074`; `usePermissions.ts:41–43`).

---

## 4. Complete route inventory (52 URLs)

Routing is a **view-state machine** — there are no `<Route>` elements; `UIContext` derives the view from `location.pathname` (`src/contexts/UIContext.tsx:722–868`). Full table (component files verified; product visibility from guards/config):

**Public marketing/auth:** `/` (hub, logged out) · `/vega` · `/atrium` · `/komplet` → hub · `/privacy-policy` · `/terms-of-service` · `/portal-terms-of-use` · `/data-processing-agreement` · `/cookie-policy` · `/usage-policy` · `/resources` · `/vega/resources` · `/atrium/resources` · `/setup-password` · `/reset-password` (15)

**Portals (role-bound):** `/portal/tenant(/login,/:token)` · `/portal/client(/login,/:token)` + client matter detail at `/matters/:id` (client-role allowlist) (5)

**Public operations:** `/apply/:propertyId` · `/gatehouse` · `/sentry` (3)

**Workspace (staff):** `/` Dashboard · `/quick-capture` ALOA Vox (legal only) · `/matters/:id` (legal, FeatureGuard) · `/contacts/:id` (all) · `/documents/:id` (legal, FeatureGuard) · `/tasks` · `/calendar` · `/billing` + `/invoiceDetail/:id` + `/receiptDetail/:id` · `/reporting` · `/settings` · `/messaging` · `/notes` (**URL-only; zero nav callers**) · `/help/:section` · `/archive` · `/editor` DraftPro · `/analyzer` (legal) · `/research` (legal) · `/timeline` · `/properties/:id` (property, FeatureGuard) · `/indexer` ALOA-X · `/billingMonitor` · `/securityAccess` (property/komplete) · `/operations` (property, FeatureGuard) · `/compliance` (legal) · `/atriumEngine` → legacy alias to billing · NotFound (27)

Notes: `founderDashboard` exists in the `View` union but has **no case** in the consumer app (founder APK is a separate SPA, `src/admin/`); `/signup` and `/login` are not routes (auth is modal-only).

---

## 5. Settings inventory

### 5.1 Architecture (confirmed)

Nine grouped navigation rows under three sections (Account / Practice→"Workspace" on property / System), built in `SettingsView.tsx:252–328`; a **conditional 10th group** (Legal Intelligence) exists only for VEGA + Enterprise (`:330–336`). The shell comment documents the redesign from 18 flat sections; every legacy tab id still deep-links (`SettingsView.tsx:215–220`).

**Simple vs Advanced:** a single sticky `SettingsModeToggle` (`SettingsModeToggle.tsx`) filters nav children with `tier === 'advanced'`, except the currently-active tab (deep links never orphaned) (`SettingsView.tsx:338–345`); panel-internal advanced blocks are wired via `panelManifest.ts` (`PANEL_ADVANCED_MAP` + honesty rule). Hidden in Simple: AI Settings, Agents & Knowledge, Data & Security, Legal Intelligence groups; recovery, communications, securityAccess, categories children.

**Persistence — refuted contract:** the live store is a **device-global** localStorage key (`SettingsModeContext.tsx:6`). A documented per-user hook (`src/hooks/useSettingsMode.ts`, "settings mode is a personal preference") has **zero importers — dead code**. Settings mode is shared by all accounts on a device.

### 5.2 Panels (18 tab ids → 27 reachable panels)

| Tab | File | Scope | Product | Mode |
|---|---|---|---|---|
| profile | `ProfileSettings.tsx` | personal | both | Both |
| firm (Details) | `FirmSettings.tsx` (7 cards incl. legal-only Trust Accounting `:520`, legal-only Team Compliance `:486`, property-only Estate Community `:579`, user management + InviteForm) | firm/portfolio | both | Simple |
| subscription | `SubscriptionSettings.tsx` (2,252 ln; plan showcase, add-ons, refund requests, hardcoded second Enterprise price — §10) | firm | all | Simple |
| security | `SecuritySettings.tsx` (2FA, audit logs Enterprise-gated, session lock, biometrics) | personal + firm | both | **Advanced** |
| templates | `TemplatesSettings.tsx` + `PracticeProfileSetup` + **embeds AutomationSettings** | firm | both | Simple |
| agents (AI Settings) | `AgentSettings.tsx` (personal key, firm keys admin, brain index) | personal + firm | both | **Advanced** |
| agentSystem | `AgentSystemPanel.tsx` (5-layer agent/knowledge/QC system) | firm | both | **Advanced**, admin |
| help | inline `HelpOnboardingPanel` | personal/firm | both | Simple |
| data | `DataManagementSettings.tsx` (firm switching/leave/delete, archives, exports, Danger Zone) | personal + firm | both | Both |
| changelog | `ChangelogSettings.tsx` (+ founder 5-tap diagnostics) | personal | both | Simple |
| legalIntel | `LegalIntelligenceHub.tsx` (statute licences, ALOA-X opt-in toggle) | firm | **VEGA Enterprise** | **Advanced** |
| recovery | `AccountRecoverySettings.tsx` | firm (admin tool) | both | **Advanced** |
| communications | `IntegrationSettings.tsx` — **WhatsApp Business API only** | firm | both | **Advanced** |
| notifications | `NotificationSettings.tsx` (1,153 ln; 7 blocks, personal + firm-wide email engine) | mixed | both | Both |
| portal | `PortalAccessSettings.tsx` (1,377 ln; invites, messaging toggles, request types, VMS card) | firm | all | Simple |
| securityAccess | `SecurityAccessView.tsx` (SentryPass console, 4 disclosure groups) | estate | **Atrium/Komplete** | **Advanced** |
| categories | `CategoriesSettings.tsx` (event/contact/document category managers) | firm | both | **Advanced** |
| display | `DisplaySettings.tsx` (theme, accent, font, startup view, calendar start) | personal/device | both | Simple |

Plus panels embedded from outside settings/ (`SecurityAccessView`, estate panels re-embedded in Estate Ops Command Centre `OperationalCommandCentre.tsx:157–167`, `ServiceRequestTypesConfig`, `InviteForm`), the **Founder APK** settings (separate SPA: 7 tabs + platform payout account), and `ComplianceView` (full-page, reached from Firm Details).

### 5.3 Duplicates & overlaps (confirmed)

1. **Reminder Delivery Channels exists twice** — `ProfileSettings.tsx:272–330` and `NotificationSettings.tsx` `ReminderChannelsCard` — both writing `currentUser.notificationPreferences`.
2. **Category managers exist twice** — `TemplatesSettings.tsx:245–292` and `CategoriesSettings.tsx:83–135` (identical DOM ids).
3. **Firm switching in two places** — FirmSettings "Switching" vs DataManagementSettings "Manage Your Firms"; destructive delete lives in the least destructive-sounding panel.
4. **Estate panels embedded in two shells** (Settings + Operational Command Centre) — same components, two entry points.
5. **VMS enablement in three layers** — operational toggle (PortalAccess), paid entitlement (Subscription), gate (SecurityAccessView) with overlapping messaging.
6. **Two Simple/Advanced stores** (one live device-global, one dead per-user).
7. **Nav keywords over-promise**: "Communications" search keywords include email/sms/brevo, but the panel configures WhatsApp only — no email/SMS config surface exists (NOT FOUND).

### 5.4 Scope clarity

Scope *is* communicated in pockets (personal vs firm copy in NotificationSettings/AgentSettings/FirmSettings `:476–484`); **scope chips do not exist**. Two real gaps:

- **`notifications` and `display` nav children are gated behind `canManageConfig` (solo/Admin)** although both contain per-user preferences — a Lawyer/Associate cannot reach their own notification/theme prefs (`SettingsView.tsx:258–259`; `usePermissions.ts:97–100`). Workaround only via Profile's reminder card.
- Templates/Categories panels never state they are firm-wide standards (rationale only in code comments).

### 5.5 Confirmed defect (verified by direct read)

**Event-type deletion calls the contact-category handler.** Both category managers wire event-type delete to `onDeleteContactCategory` — `TemplatesSettings.tsx:259` and `CategoriesSettings.tsx:90` (the latter annotated *"// Assuming a generic delete handler"*) — and `SettingsView.tsx:666` defines that handler as `deleteItem('contactCategories', id, 'Category')`. Deleting an event type from Settings mutates the wrong table (or silently fails). Both copies, same bug.

Also noted: `tabMapping` (SettingsView.tsx:91–126) has no entries for `agentSystem`, `changelog`, `legalIntel`, so back-navigation restore whitelisting excludes them *[inference from code path]*.

---

## 6. Help Center inventory

**Confirmed.** One in-app implementation, all content inline in `src/components/HelpView.tsx` (1,754 lines): **27 articles**, product-gated (`legalOnly`/`propertyOnly`) → Komplete sees 27, Vega 21, Atrium 19. Deep-linkable at `/help/:section`; search is product-filtered before matching (`:149–164`); no-results escalates into ALOA/ARIA chat (`:73–87`).

Categories: Getting Started (1) · Core Workflows (11) · AI & Voice (6) · Notifications & Reminders (2) · Account, Settings & Troubleshooting (7).

**Audit trail:** the December 13 claims audit (`docs/audits/2026-12-13-claims-audit.md` §4) verified guides against features and found no stale copy — but its "**16 guides**" figure was already stale on the day (git: 19–20 entries on Dec 13; 27 since Dec 15), and the Settings copy still renders "16 guides" (`SettingsView.tsx` HelpOnboardingPanel). The owner assessment's "16" inherits that staleness.

**Contextual help map (confirmed):**
- **Has it:** auto product-aware spotlight tour (Vega 7 / Atrium 7 / Komplete 6 steps); role-gated 7-item Getting Started checklists per product with why-floaters; Settings `HelpLinkRow` deep links (portals ×3, security-architecture, revenue-engine); Quick Capture voice tips; Units console first-run card; **GuidedReconciliation** and **GuidedTaxReview** dual-mode walkthroughs; ProTips ×4; resident portal Help & Support tab; ALOA help modal + search escalation; standardized `EmptyState` in ~30+ views.
- **Does not:** CalendarView (no empty state/help), **Client portal (no help tab — resident portal has one)**, Matter detail (empty state only), Documents, Property detail, Billing/BillingMonitor; OperationsCadence has role hints but **no link to its own help article**; help is one-way (screens → Help), never screen-aware.

**Coverage vs the four assistance types:** Getting started **strong**; How-to **strong**; Understanding-the-system **strong**; **Troubleshooting moderate** (strong pockets: APK installs, 2FA lockout, comms delivery; weak: no general troubleshooting index, no permission-denied guide, no data/portal recovery guide).

**Role-awareness:** product-aware strong everywhere; role-aware thin (role-gated getting-started, admin-guide/security-2fa for admins, one role-structured cadence article; no Paralegal/External-Counsel/accounts/gatehouse-targeted guides; Help does not filter by role).

**Integrity drifts (confirmed):**
1. **HIGH — the "Mentioned In" backlinks panel does not exist.** Article `notes-backlinks` (`HelpView.tsx:472–500`) claims a "Mentioned In" panel on Matter/Contact/Property/Document detail pages; `findBacklinks()` (`src/utils/linkParser.ts:242`) has **zero callers** (verified) and no detail view renders such a panel. `[[…]]` autocomplete in editors is real; the claimed read-side is not. `src/components/LinkAutocomplete.tsx` is dead code.
2. **MEDIUM — Letterhead path drift.** `admin-guide` says Settings → Firm Details → Letterhead; the designer is reachable only from the DraftPro editor toolbar; FirmSettings has no letterhead entry.
3. **LOW — stale "16 guides" copy** in Settings.

Spot-checked-intact (no drift): litigation pipeline tab, units `/` search + EXPIRED chip, ops role pills, 90-day gate-log purge, per-estate licensing, invite role names, engine modes, APK "failed to extract" fix, Woosh test inboxes, trust tab, intake wizard, What's New surfaces.

---

## 7. Research, notes & knowledge capabilities (14 destinations)

### 7.1 Capability inventory (confirmed)

| Capability | Entry | Backing tables | Gating | Products |
|---|---|---|---|---|
| **Research Centre** (one view, 3 tabs: AI Notes / Practice Notes / Contract Analyzer) | `/research` + `/analyzer` deep link | `researchNotebooks/Sources/Messages/AnalysisResults` (schema:1439–1485) | Legal-only (FeatureGuard); AI Notes tab Growth+; Research itself **unlocked for all legal firms since 2026-11-22** | Vega, Komplete |
| **AI Notes** (notebook+sources+chat+Studio) | Research tab 1 | research quartet | Growth+ tab lock | Vega, Komplete |
| **Practice Notes** (firm knowledge workspace: Notebook→Section→Page) | Research tab 2 | `noteNotebooks/noteSections/notePages` (schema:1191–1284) | none (all legal firms) | Vega, Komplete |
| **Legacy NotesView** | `/notes` URL only — **zero nav callers** | same note tables | n/a | orphan |
| **Matter Notes tab** (canonical matter notes, "Endorsements") | Matter detail | `notePages` (matterId) | matter visibility | Vega, Komplete |
| **Save-to-Note** (global; destination picker matter/property/notebook) | ALOA chat, DraftPro, modals | `notePages` (contextType) | n/a | all |
| **Property notes** | Save-to-Note only | `notePages` (propertyId) | — | **write-only orphan: no reader surface exists** (no notes tab in PropertyDetailView) |
| **ALOA quick notes** | ALOA drawer | `notePages` | — | in-flight removal marked `DEFERRED(quick-note-removal)` (`AloaChat.tsx:4235–4332`) |
| **ALOA Vox / Quick Capture** | mic, FAB, nav tab, `/quick-capture` | `voiceCaptures` → triage writes `notePages` | Vox Pro+, legal-only | Vega, Komplete |
| **ALOA-X / ARIA-X indexer** | `/indexer` | localStorage `aloax_doc_*` + `aloa_documents` mirror | **double gate**: Komplete/Enterprise plan + per-device opt-in `aloax_sidebar_enabled` (Settings → Legal Intelligence); **no route guard** | Vega, Atrium (branded ARIA-X) |
| **Knowledge Base & Agents** | Settings → AI Settings (admin) | `knowledgeFolders/knowledgeItems` + agent tables (schema:4723–4888) | admin | all |
| **Legal Knowledge Engine** (Rules & Forms corpus) | Settings → Legal Intelligence (VEGA Enterprise) + founder ingestion engine | `institutions/instruments/court_forms/statutes/...` (schema:1804–1990) + crawl corpus (`convex/legal/schema.ts`) | founder/admin writes | Vega, Komplete |
| **Firm memory RAG ("Brain")** | invisible; auto-index 24h | `memories` (vectors of documents+notePages) | firm Gemini key | all |
| **Authority library / templates / ALDIA** | DraftPro / Settings / document detail | `authorityLibrary`, `documentTemplates`, ALDIA fields on `documents` | various | Vega, Komplete |

### 7.2 Data-layer truth

One universal note row (`notePages`) carries record-scoped (matter/property) AND free-standing notes — **the load-bearing wall**: 5 writer paths (matter notes, Save-to-Note, Vox triage ×4 sites, ALOA quick notes/court endorsements, server writers `proceedings.ts:292` + `matterLifecycle.ts:276`), ~10 readers (matter detail, client portal `type:'system'` filter — **a dead filter, no writer exists**, Court Mode diary, ALOA RAG, case reports, CSV export), vector-indexed into `memories`, exported by data portability.

**Five overlapping legal-knowledge stores** with five retrieval paths: approved firm knowledge (`knowledgeItems`), curated rules & forms (`instruments/court_forms`), autonomously crawled corpus (`legalChunks` — not yet wired into any user-facing assistant), module statutes (`statutes`), verified citations (`authorityLibrary`). `AGENT_KNOWLEDGE_SYSTEM.md:1.1` itself lists the pre-existing overlaps.

**Global search excludes notes and research entirely** (`convex/search.ts`: matters/contacts/documents/tasks/properties only). No dashboard widget, notification, or portal references notes/research.

### 7.3 Dependency map (what retirement would touch)

- Research view: nav parity tests (`navParity.test.ts:71–79`), `/analyzer` deep-link contract, Help articles ×2, DraftPro "Send to Research" (`ResearchView.tsx:137–239`), ALOA per-message research chip, data-portability CSVs.
- `notePages`: everything above plus court mode, client portal reads, brain indexing.
- ALOA-X: consumed by ALOA prompt injection (`AloaChat.tsx:110,2339`); founder watchdog (`convex/alox.ts`) shares the name but is unrelated.
- Research↔Notes are **bidirectionally embedded**: ResearchView embeds PracticeNotesWorkspace and legacy NotesView; `/research#__ctx=` machine links are generated by DraftPro and ALOA (`src/utils/tabNavigation.ts`).

### 7.4 Retirement history (the "retired and reintroduced" cycle, confirmed via git + docs)

The cycle was about **nav presence and plan-locking, never data deletion** — no note/research table was ever dropped:
- 2026-06-10: Research sidebar plan-locked from birth (`8fb80c52`).
- 2026-09-01: mobile eviction — "Documents (core) replaces plan-gated Research in primary bar" (`c27ea462`).
- 2026-11-21/22: owner consolidation — Contract Analyzer subsumed, one Research page, Research **unlocked** so Practice Notes/Analyzer stop being gated away from Core firms (`03fdcc62` + worklog).
- 2026-11-24: ADR-0007 — Research declared "a destination, not an assistant" (`dae43cb7`).
- 2026-12-16: Practice Notes workspace rebuild (Notebook→Section→Page); legacy NotesView demoted to URL-only with contract tests retained (`79e46364`).
- In flight now: ALOA quick-note surfaces marked `DEFERRED(quick-note-removal)`.

---

## 8. Financials & the money surface

### 8.1 The hub (confirmed, one view `billing`, `BillingView.tsx`)

Ten tabs (`FinancialsTab` union, `:385`), with a Legal/Properties/Combined scope toggle at top (`:381–383`); four non-money tabs were deliberately removed on 2026-12-17 (`:57–67`) — the hub was already slimmed:

| Tab | Component | Product | Gate |
|---|---|---|---|
| Overview | `atrium/FinancialOverview.tsx` | Property | — |
| Invoices & Demands | inline `InvoicesContent` | all | — |
| Charges & Fees | `atrium/ServiceChargeMonitor.tsx` | Property | — |
| Payments & Receipts | `atrium/LedgerManager.tsx` | Property | — |
| Payment Proofs | `atrium/PaymentProofsScreen.tsx` | Property | — |
| Reconciliation | `atrium/ReconciliationConsole.tsx` (+ guided mode) | Property | — |
| Reports | `atrium/FinancialReportsConsole.tsx` | Property | — |
| Billing Monitor | `BillingMonitorView.tsx` | Legal | `canUseRetainerAutoBilling` (Growth+) |
| Trust Account | `details/TrustAccountTab.tsx` | Legal | firm setting `trustAccountingEnabled` |
| Tax & Compliance | `TaxComplianceConsole.tsx` | shared | Admin role |

Default landing: property firms → Overview; unified/legal → Invoices (`:407`). Tab counts: Vega Core 1–2 · Vega Growth+ up to 4 · Atrium 7–8 · **Komplete admin all 10**.

### 8.2 Adjacent money surfaces (the real sprawl)

Financials-area destinations = 10 tabs + 2 detail views + 1 standalone `/billingMonitor` = **13**. Total money-touch surfaces for a Komplete admin ≈ **31**: hub (10) + details (2) + standalone (1) + Analytics money tabs (3) + Settings money sections (2) + record-level tabs (Matter→Billing, Property→Financials, Property→Notices) (3) + money modals (8: PaymentGateway, CollectRent, InvoiceForm, InvoiceGeneratorForm, ExpenseForm, UpgradeModal, VoxUpsell, dead SoftGateModal) + portal money surfaces (2). The prior assessment's "long list of tabs" is **partially outdated** — the in-hub list is 10 and was cut on Dec 17; the sprawl now lives in the adjacent surfaces.

### 8.3 Money integrity (confirmed, strong)

Server-side fences: `convex/invoiceFence.ts` (server recomputes every invoice total), `invoiceNumbering.ts` (atomic per-firm), `moneyUtils.ts` (kobo-safe), `financialIntegrity.ts` (void/audit), `reconciliationWorkflow.ts`, `trustAccount.ts`, `chargeTypes.ts`. Payments: `convex/payments.ts` provider abstraction (ManualPaymentProvider live default; **Paystack dormant** — built, code-reviewed, awaiting `PAYSTACK_ENABLED` flip; signature-verified webhooks in `convex/paystack.ts` + `convex/http.ts:69–95`). Subscription lifecycle: trials (30-day), `expireTrials` daily cron, 72h auto-revert on upgrade requests, dunning state machine → soft-downgrade after 14-day grace, refunds center, resident wallets (designed for Paystack activation).

---

## 9. Pricing & entitlement mapping

### 9.1 Plans (`src/constants/tiers.ts`, SSOT; mirror `convex/tierLimits.ts`)

| Product | Plan | Monthly ₦ | Annual ₦ |
|---|---|---|---|
| VEGA | Free | 0 | 0 |
| VEGA | Growth | 45,000 | 432,000 |
| VEGA | Pro (recommended) | 80,000 | 768,000 |
| VEGA | Enterprise | — | Custom |
| ATRIUM | Starter | 49,000 | 490,000 (10 units / 15 tenants) |
| ATRIUM | Growth | 96,500 | 965,000 (25 units / 40 tenants) |
| ATRIUM | Pro (recommended) | 210,000 | 2,100,000 (100 units) |
| ATRIUM | Enterprise | — | Custom |
| KOMPLETE | single tier | **null — annual only** | 2,500,000, unlimited seats |

### 9.2 The owner-flagged KOMPLETE inconsistency — confirmed, and it is twofold

1. **Billing cycle:** the file header (`tiers.ts:13`) says "KOMPLETE — Single tier, all features. Monthly or Annual." while lines 21/30/370 say "ANNUAL ONLY, no monthly", `KOMPLETE_MONTHLY = null`, and "Komplete is NEVER billed monthly". The render logic handles null correctly; **the header is the stale line**.
2. **Add-ons:** line 26 says "All add-ons included EXCEPT Sentry Pass (VMS)" (owner rule 2026-11-22) while line 362 says "Unlimited seats, all add-ons included." — the second comment contradicts the owner rule.

### 9.3 Additional pricing drift (confirmed)

- `SubscriptionSettings.tsx:103–113` hardcodes `ENTERPRISE_BASE_PRICE = { monthly: 120000, annual: 96000 }` + per-modality add-ons — a **second Enterprise pricing system** diverging from tiers.ts "Custom".
- Stale comment in the same file (~line 78) claims Atrium tiers have `monthlyPrice: null` — false since the monthly-billing audit.
- `tiers.ts:238` audit comment claims Starter WhatsApp "100→250" while every tier actually sets `whatsappLimit: null` (unlimited, fair-use sentinel).

### 9.4 Gating: what is actually enforced

**Server-enforced:** WhatsApp monthly quota (`myFunctions.ts:9319–9359` + reset cron), Vox (`convex/tierLimits.ts:92–96`), add-on purchase price validation (`convex/addonCatalog.ts` — server catalog beats spoofable client amounts), subscription lifecycle (requests, activation, dunning, trials), invoice money fence.

**UI-only (deep-linkable):** Financials nav lock (Vega-only below Pro), Analytics/BI/Report-Generator locks, portal visibility, tab visibility.

**Published but unenforced (the big gap):**
1. **Per-unit overage and capacity caps are dead config.** `overageRate/overageStartUnit/forcedUpgradeCap` (tiers.ts:266–331) and `maxUnits/maxActiveTenants/maxUsers/maxActiveMatters/maxCaseFileStorageGb` are referenced **nowhere else** in the codebase (grep-verified). No mutation blocks the 26th unit/tenant or 2nd seat on Free; no code computes an overage invoice despite ₦2,700/₦2,100/₦1,600 per-unit rates being published pricing.
2. **`SoftGateModal` is dead code** — built for exactly this (CRO Track C6: 11th matter on Core → upgrade prompt) and never imported.
3. **Vega Free contradiction:** the Core feature list sells "Legal billing & ledger record-keeping" while the Financials hub is **locked** for Vega-only firms below Pro (`Sidebar.tsx:534`, `appRegistry.ts:243–244`).
4. **Retainer premium-gate drift:** server treats *any* unified-product firm as retainer-eligible regardless of plan and trial (`convex/retainerBilling.ts:153–156`); client requires Growth+ trial-aware (`entitlements.ts:217`) — two rules disagree by design intent.

---

## 10. Tasks / Calendar / Operations interlink map

### 10.1 Capability table (confirmed)

| Surface | Tables | Notes |
|---|---|---|
| Tasks | `tasks` (schema:502–530) | Single list (board retired). Assignee types team/client/tenant. **No `propertyId` column.** `isSharedWithPortal` is written but **no portal surface lists or completes tasks** (NOT FOUND in `convex/portals.ts`). |
| Calendar | `events` (schema:740–774), `eventTypes` | Month/week/diary; events carry matter/court/recurrence/reminders + `source:'adjournment_sync'`. **Virtual rent-due events** computed client-side (`calendarUtils.computeAtriumVirtualEvents`). **Tasks appear only in Diary mode** — month/week grids render events only (`CalendarView.tsx:300–314,479–488`). Diary classifies tasks by title keyword matching. |
| Operations | shell + six work areas | Overview (one aggregation `getEstateOpsOverview`), Maintenance (`maintenance_tickets`), Inspections = **the PM/FM/CSO cadence** (`estate_operations_settings` + templates + dispatches), Amenities (estate community), Security (Sentry reports/staff passes), Communications (notices pulse). |
| Property Tracking (parallel surface) | inline on `properties` rows (`trackingTimeline/maintenanceHistory/rentPaymentHistory`, schema:1518–1520) | "Convert to Task" **abuses `matterId` to store a property id** (`PropertyTrackingView.tsx:195–228`). |

### 10.2 Every cross-link found

- Cadence item → Task: **YES** — one-click task born in the same transaction as the dispatch; task completion satisfies the period (read-time join, `estateOperations.ts:439–503`; `myFunctions.ts:5815–5836`).
- Cadence item → Calendar: **NO**. Event → Task: **NO**. Inspection finding → maintenance ticket: **NO**.
- Task dueDate → Calendar: **PARTIAL** (Diary mode only).
- CPR statutory deadline → **BOTH** a High-priority task AND a "Filing Deadline" event (`DocumentDetailView.tsx:391–428`), no sync between them.
- Maintenance ticket assignment → auto-creates a task with **no ticketId back-link**; completing the task leaves the ticket open (`convex/portals.ts:710–729`).
- Matter → tasks & events (TasksAndEventsTab); portal requests → tickets; rent due → calendar (read-only virtual events); Operations Overview → Tasks navigation; DailyFocus → overdue tasks + next-7-day events.

### 10.3 Where the same work is recorded more than once (the owner's "three competing ways" concern)

1. **Maintenance has three record homes**: resident-portal tickets (Operations → Maintenance), property `maintenanceHistory` (Tracking tab, its own workflow + vendor fields), and tasks. The ledgers don't reconcile in either direction. **Clearest violation in the codebase.**
2. **CPR deadline = one fact, two records** (task + event), duplicated on the Diary day, no sync.
3. **Ticket assignment silently duplicates the work** into an unlinked task.
4. Cadence has two completion semantics (tick vs linked task) — bridged at read time, but the UI still shows both affordances per item.
5. Court dates can originate from four creators (manual modal, matter button, adjournment sync, deadline computation) — mitigated by unified-dates work but coexisting in one table.

---

## 11. Contacts & people model

**Confirmed.** One unified `contacts` table for all people/companies across both products (schema:392–500; "clients and residents are contacts in this model", `:434–437`). `contactType` Individual/Company; **`category` is single-select** (one FK to per-firm categories). Role-adjacent data lives on the same row (`matterIds`, `userId` portal link, `properties[]`, KYC, estate `operationalRole` pm/fm/cso/gatehouse/maintenance, WhatsApp opt-ins, Sentry external ids, merge tombstone fields).

**Detail page** (`ContactDetailView.tsx`): Overview (identity + KYC + free-text notes + derived ActivityTimeline), Matters, Properties, Relationship Map (contacts→matters only), Messages; hosts **ResidentProfilePanel** for resident contacts (tenancies, SC balances, tickets, comms, wallet). Actions: Message (channel resolution), Invite to Portal, **Merge Contact**, Archive/Delete.

**Duplicate handling (mature):** `convex/contactIntegrity.ts` (email = authoritative block, phone = warning via trailing-10-digit match, name = verify-only); atomic `mergeContacts` re-pointing matters/properties/tenancies/relationships with portal-identity preservation; live block-on-email in ContactForm; portal-invite dedup (email → digits-phone → unique name).

**Duplicate risks (concrete):**
1. **HIGH — resident who is also a client.** `residentContactSync.ts:25–27` deliberately **excludes `Client`** from resident matching ("avoids matching legal clients") — in a Komplete firm, entering a person who is already a Client as a unit's resident **auto-creates a second contact row** (category Tenant) with a second portal identity possible (`PropertyForm.tsx:1121–1150`).
2. **MEDIUM — single-select category**: landlord-who-is-also-vendor must squeeze into one category or be entered twice; disambiguating data (tenancies, relationships, operationalRole) is scattered across 4+ tables and not surfaced as filters.
3. **MEDIUM — identity keys differ per path**: ContactForm dedups email-first; resident sync matches **phone-first**; portal invites email-first. A phone-only resident later invited by email can duplicate before any warning.
4. Filters are category-chips + text only — **no filter by "has matters / is resident / has portal / operational role"**; no merge-suggestions batch view (NOT FOUND).

---

## 12. Portals & Gatehouse/SentryPass

**Portals (confirmed):** Resident portal (12 tabs: Home, Directory, Notices, Visitors, Ledger, Receipts, Maintenance, Messages, Payments, Documents, Community, Help), Client portal (Overview, Matters, Documents, Messages, Requests, Financials), Sentry portal + Gatehouse terminal + public application form. Portal users are `users` rows linked via `contacts.userId`; invites via magic tokens. Notable absence: no task list/completion UI in either portal (`isSharedWithPortal` write-only).

**Gatehouse/SentryPass (confirmed, positioning is already correct):** a **paid add-on for every plan** (owner rule 2026-11-22, `myFunctions.ts:11510–11517`; 30-day one-time trial), founder-granted capability flag + per-property toggle. Workspace placement is **Settings → Security & Access** (not the sidebar; Vega gets a hard Forbidden screen); Operations → Security embeds read-only awareness panels. Components: resident-dispatched visitor passes (PIN + passRef, WhatsApp delivery, revoke), gatehouse verification terminal (least-privilege station sessions, offline cache), standalone Sentry portal (shift identities / quick-login / CSO OTP), reports + staff attendance + external PMS sync webhooks. Standalone-product mode exists (`VITE_SENTRY_STANDALONE`). Marketing: dedicated Atrium landing band; `/sentry` linked only from the Atrium landing. **Verdict: optional specialist surface, correctly out of primary nav.**

---

## 13. Shared vs product-specific components & theming

- **No `src/pages/`** — view components live in `src/components/` root; shared primitives in `src/components/ui/` (one barrel, ratchet-gated by `check-ui-primitives.mjs`); product-specific folders: `atrium/`, `atrium/estateOps/`, `details/units/`, `research/`, `practice-notes/`, `notes/` (legacy), `aloa/` (+ `court/`), `documents/draftpro/`, `tenant/TenantPortal/`, `portal/`, `sentry/`, `client/`, `sheets/`.
- Two `MiniCalendar` implementations (dashboard + court mode); shared `StatCard`, `Tooltip`, `EmptyState`, modal registry (`src/overlays/registry/modalRegistry.tsx`).
- **Theming, four layers:** semantic tokens in `src/index.css` (`:root`, ~219–410); 9 user themes (`html.theme-*`, per-user persisted); product accent skins `.app-skin-*` (Vega & Komplete share the blue register by owner direction); landing-page scopes `.theme-vega`/`.theme-atrium`; plus TS class-string tokens (`src/utils/designTokens.ts`).
- **Verification battery (existing):** `npm run lint` chains eslint + ui-primitives ratchet + 6 writer-allowlist gates; CI adds design-token ratchet (`check-design-tokens.mjs` vs `.token-baseline.json`) and `audit-gate.mjs`; `npm test` = vitest (~6,200 tests, 330 files); production build stamps `public/version.json`.

---

## 14. Usage telemetry — explicit statement

**No feature-usage telemetry exists.** Verified:

- `posthog-js` is a dependency and fully wrapped (`src/utils/analytics.ts`) with consent gating, PII-stripped salted IDs, `autocapture:false` — but it is **keyless** (`VITE_POSTHOG_KEY` empty in `.env.example`; header comment says "it currently is not"), and its `trackEvent()` export has **zero callers** (the only textual occurrence is its own docstring).
- `convex/analytics_events` receives exactly two live product events: anonymous public `page_view` (20-route allowlist, `App.tsx:1214–1237`) and `User Logout` (`AuthContext.tsx:1026–1032`).
- A fossil noise filter in `founderMetrics.ts:362–370` references event names (`sidebar_toggle`, `modal_open`, `research_*`…) that exist nowhere in `src/` — residue of a removed client telemetry layer.
- What exists instead: **audit/action ledgers** (`workflow_events` — execution history of lifecycle transitions, "connective tissue, NOT a second engine"; `audit_logs` for estate/VMS ops), **record-derived aggregates** (nightly `usage_snapshots` + `firm_health_scores` from record counts and logins; presence heartbeats; founder AI-usage aggregates from chat rows), and **per-device UX signals that never transmit** (Vox localStorage stamps).
- Sentry error tracking is **OFF** (no DSN configured on production; backend errors land in the `error_events` table only). No amplitude/mixpanel/segment/gtag/plausible (NOT FOUND). No i18n framework. PWA is manifest-only.

**Consequence for Phase 2:** every "who uses it / how often" judgement in the companion proposal is architectural inference, and the evidence framework in doc 02 §8 can only be satisfied by (a) stating this honestly or (b) adding consent-gated instrumentation first.

---

## 15. Technical risks for any simplification (hidden-but-alive hazards)

1. **Hiding nav does not hide routes.** The pathname router keeps every URL alive; workspace tab persistence can restore hidden tabs. Deep-link producers that must keep resolving: **notification tap-through references 14 distinct views** (`link.view` values across `convex/`), hard-coded email URLs (reset-password, portal logins, recovery codes), `/research#__ctx=` machine links from DraftPro/ALOA, `/analyzer` legacy deep links, welcome-email `/help/:section` links, client-portal allowlisted `/matters/:id`.
2. **43 scheduled jobs + ~20 inline `runAfter` schedules** keep writing to tables of any hidden module (26 daily, 2 monthly, 2 weekly, 13 interval — full enumeration in `convex/crons.ts`; includes automation engine, retainer outbox, ALOA-X watchdog, Legal-KB worker, dunning, gate-log purge).
3. **Writer-allowlist gates** pin which modules may write matters/proceedings/court orders/applications/fees/parties — structural changes must update the allowlists deliberately.
4. **Nav parity is test-pinned** (`navParity`, `tabMapping`, `appRegistry` tests) — nav changes trip the battery by design (a guardrail, not an obstacle).
5. **version.json ↔ APK loop**: any shipped rebuild bumps the manifest and prompts all users/APKs.
6. **Research↔Notes bidirectional embedding** (ResearchView embeds PracticeNotesWorkspace and legacy NotesView; useResearch consumed by the global DataProvider) — consolidation direction matters; notes are imported *by* research.
7. Server-side firm scoping (`resolveCaller`/`assertSameFirm`/`requireStaffCaller`), entitlement SSOT, portal role allowlists, and the ProductContext "safety net" must be preserved verbatim.

---

## 16. Dead code (verified clear cases only)

Six orphan components, 647 LOC, each verified by repo-wide basename search (imports, tests, scripts, HTML entries): `components/animations/PageWrapper.tsx` (146) · `components/auth/AuthLayout.tsx` (37) · `components/details/EnterpriseWidgets.tsx` (235) · `components/documents/tiptap/extensions/LegalContext.tsx` (67) · `components/modals/GoogleDrivePickerModal.tsx` (62 — the registry renders an inline placeholder instead) · `components/research/StrategyStudioPanel.tsx` (100). Beyond these six, no clear-case orphans; the codebase is densely imported and dead-code hygiene is actively maintained.

Additional dead/unused surfaces noted elsewhere in this document: `hooks/useSettingsMode.ts` (per-user settings-mode contract), `SoftGateModal` (never imported), `findBacklinks` (never called), `documents.comments` field (no UI), `LinkAutocomplete.tsx` (no importers), `tasks.isSharedWithPortal` (write-only), `researchNotebooks.matterId` (schema-supported, never written), client-portal `type:'system'` note filter (no writer).

---

## 17. Cross-check against the owner assessments (docs 01/02)

| Assessment claim | Phase 1 verdict |
|---|---|
| "Settings already reorganised into nine grouped areas with Simple/Advanced" | **Confirmed** — 9 groups (+1 conditional), mechanics as described; per-user persistence claim in code comments **refuted** (device-global). |
| "December 13 audit reports 16 Help Center guides" | **Stale** — audit says 16; git shows 19–20 on that date; 27 today; Settings copy still says 16. |
| "Financials: long list of tabs… accounting software requiring training" | **Partially outdated** — hub already cut to 10 tabs (4 removed Dec 17); the breadth now lives in ~31 adjacent money surfaces. |
| "Komplete pricing comments inconsistent" | **Confirmed, twofold** — billing-cycle header contradiction AND add-on comment contradiction (§9.2). |
| "Research Centre retired and reintroduced previously" | **Confirmed** — the cycle was nav-presence/plan-lock only; no data was ever deleted; current consolidation (one workspace, three tabs) matches the brief's preferred direction and should not be undone. |
| "Help Center: 16 guides reviewed, no stale copy" | **No stale copy confirmed** for article bodies (three drifts found are in claims about features, counts, and one path); the *count* itself is stale. |
| "Gatehouse/SentryPass separate product/add-on positioning" | **Already correct** in-product (add-on for every plan, Settings placement, least-privilege terminals); marketing copy contradiction remains on the public Atrium resources page. |

---

*End of Phase 1 discovery. Phase 2 (the simplification proposal and approval gate) follows as document `04`. No code changes were made in this phase.*
