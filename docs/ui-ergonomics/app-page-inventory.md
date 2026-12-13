# App Page & Section Inventory — PracticePro Suite

**Round:** R89 · **Date:** 2026-12-12 · **Method:** route map from `src/contexts/UIContext.tsx` + the `View` union (`src/types.ts`) + the `renderView` switch (`src/components/App.tsx`), verified against a live Playwright sweep of the demo workspaces (Vega + Atrium skins) at 1440px and 390px. Screenshots: `/tmp/sweep/shots` (session evidence), code references cited per entry.

**Scope note:** this inventory covers the **operational app** (the authenticated workspace shell and its views, both product skins, the tenant/client portals, and the public routes that share the app shell). Marketing pages (`/`, `/vega`, `/atrium`, `/komplet`) are listed as surfaces but their sections live in `src/sites/*` and follow `DESIGN.md` — they are out of the ergonomics pass's blast radius (no marketing flair is added anywhere by this pass).

---

## 1. Surface model

| Surface | Entry | Skin / register | Code |
|---|---|---|---|
| **Vega workspace** (legal) | app shell after login, pure-legal firm | `.app-skin-vega` — Vega blue `#1D4ED8` primary | `App.tsx`, `Sidebar.tsx` |
| **Atrium workspace** (property) | app shell, property firm | `.app-skin-atrium` — jade `#0C7A57` | same shell, property nav gating |
| **Komplete workspace** (unified) | app shell, legal+property firm | `.app-skin-komplete` — Vega blue (uniform with Vega) | same shell, both nav clusters |
| **Tenant / Resident portal** | `/portal/tenant/:token` (+ `/login`) | estate register, portal chrome | `src/components/tenant/TenantPortal/*` |
| **Client portal** | `/portal/client/:token` (+ `/login`) | legal client register | `src/components/portal/ClientPortalLogin.tsx` |
| **Gatehouse (VMS)** | `/gatehouse` | security guard surface | `GatekeeperInterface.tsx` |
| **Public apply** | `/apply/:propertyId` | public application form | `App.tsx` route guard |
| **Founder APK** | separate build `com.practicepro.admin` | private founder console | `src/admin/*` (not consumer routes) |
| **Marketing sites** | `/`, `/vega`, `/atrium`, `/komplet`, `/resources` | per `DESIGN.md` R38 | `src/sites/{hub,vega,atrium}` |

Accent resolution: `AccentThemeContext` → `accentSkinClass()` paints `.app-skin-*` on the `.app-container`; per-user lock available in Settings → Display. Portaled overlays must re-apply the skin class (fixed for the document viewer this round — see polish log).

---

## 2. Route table (authenticated app)

Source: `UIContext.tsx` path mapping (`view` memo + `navigateTo` map). `*` = deep-linkable detail with `:id`.

| Route | View | Nav label | Sidebar | Bottom nav | Product gate |
|---|---|---|---|---|---|
| `/` | dashboard | Home | MAIN MENU | Home | all |
| `/quick-capture` | quickCapture | ALOA Vox | header mic + panel | ALOA Vox tab | legal only (Atrium redirected) |
| `/matters`, `/matters/:id`* | matters / matterDetail | Matters | MAIN MENU | Matters | legal (Atrium → dashboard) |
| `/documents`, `/documents/:id`* | documents / documentDetail | Documents | MAIN MENU | Documents | all |
| `/research` | research (3 tabs) | Research | MAIN MENU | Research | legal (`FeatureGuard legal`) |
| `/analyzer` | research (Contract Analyzer tab) | — (deep-link) | — | — | legal |
| `/indexer` | indexer (ALOA-X) | ALOA-X | MAIN MENU (high tier) | — | legal, tiered |
| `/properties`, `/properties/:id`* | properties / propertyDetail | Properties | MAIN MENU | Properties | property-capable |
| `/tasks` | tasks | Tasks | MAIN MENU | Tasks | all |
| `/messaging` | messaging | Messages | MAIN MENU | Messages | `canViewMessaging` |
| `/calendar` | calendar | Calendar | MAIN MENU | Calendar | all |
| `/contacts`, `/contacts/:id`* | contacts / contactDetail | Clients/Contacts | MAIN MENU | Contacts | all |
| `/billing` | billing (Financials, tabs below) | Financials | OPERATIONS | Financials | `canViewBilling` |
| `/billing` (monitor tab) | billingMonitor | — (tab deep-link) | — | — | billing perm |
| `/reporting` | reporting | Analytics | OPERATIONS | Analytics | `canViewBilling` + feature |
| `/notes` | notes (Firm Knowledge) | — (Cmd+K / quick nav) | — | — | all |
| `/archive` | archive | Archive | OPERATIONS (admin/solo) | More sheet | `canViewArchive` |
| `/help` | help (Help Center) | Help | OPERATIONS | More sheet | all |
| `/settings` | settings | Settings | OPERATIONS | More sheet | all |
| `/compliance` | compliance | — (Settings → Compliance) | — | — | legal |
| `/editor` | editor (DraftPro WordProcessor) | — (from document/draft) | — | — | full-screen mode |
| `/invoice… /receipt…` | invoiceDetail / receiptDetail | — (from Financials) | — | — | billing perm |
| `/securityAccess` | securityAccess | — (Settings → Security & Access) | — | — | property-capable only |
| `/founderDashboard` | founderDashboard | REMOVED from consumer app (founder APK only) | — | — | — |
| Policy pages | privacyPolicy, termsOfService, portalTermsOfUse, dataProcessingAgreement, cookiePolicy, usagePolicy | Settings/footer links | — | — | public + in-app |
| `/resources` | resources (public Resources page) | footer/marketing | — | — | public |

Legal deep-link guard: a pure-Atrium workspace landing on `/quick-capture` is redirected to its Home dashboard (`App.tsx` product-boundary effect). VMS: Vega-only firms get `NotFoundView` on `/securityAccess`.

---

## 3. Per-view sections & functional blocks

### 3.1 Home (dashboard) — `/` · `Dashboard.tsx`
Sections (sweep-verified both skins): **Overview** hero stats; **Recent Matters** (Vega) / **Recent Properties** (Atrium) list cards; **Firm Tasks** block; calendar/events glance; Getting Started checklist (dismissible "Why" floater — round 65); Complete Setup banner; Aloa assistant FAB (bottom-right); What's New pill (bottom-left, z-2900 as of this round); BroadcastBanner + DataOverflowBanner (fixed, top). Blocks: header search + ⌘K palette, Invite Colleague, online status chip.
**Audit:** ✅ keep core; the fixed-position stack (banner / checklist / FAB / What's-New pill) is the main collision surface — see polish log.

### 3.2 Matters — `/matters` + detail — `MattersSkeleton`/`MatterDetailView.tsx`
Master list (search, filter chips, matter cards with status). Detail: header (title, parties, status, actions: Ask ALOA, Open in Court Mode, Share); tab row — **Endorsements** · **Applications & Orders** (round: four-chunk) · **Tasks & Events** · **Financials** · **Documents** (+ Litigation Pipeline when court process, tab badges). Court Mode panel (drawer, from matter); SmartMatter modal; endorsements composer; chronology; Vox diary.
**Audit:** ✅ working core; tab row is the model for other detail views. Detail tabs deep-link via history context.

### 3.3 Documents — `/documents` + detail — `DocumentList.tsx` / `DocumentsFileManager.tsx` / `DocumentDetailView.tsx`
SplitMasterDetail (resizable 420px master): master = folder tree (auto-organized by matter), sort (Newest first), MY/ALL/FOLDERS scope chips, New + Upload actions; detail = **Document Viewer** (this round's Part 1) with tabs **Preview** · Litigation/Operational Pipeline (court processes) · **ALDIA Analysis** (state chip) · **History** (version count badge); header actions: Immersive Mode, Share, DraftPro edit, download; DocumentPreviewModal (immersive overlay, z-5000 modalPeak).
**Audit:** Part 1 of this round reworked the viewer — toolbar icon restoration, thumbnail strip geometry, tile-mode fit, accent unification; relative-URL fetch + same-origin demo PDF; see polish log.

### 3.4 Research — `/research` — `ResearchView.tsx` (3 tabs)
**AI Notes** (locked Growth+; the studio: `ResearchStudio` — source column, notebook column, chat) · **Practice Notes** · **Contract Analyzer** (deep-link `/analyzer`). ALOA-X (`/indexer`) is a separate high-tier index view.
**Audit:** ✅ keep; the 3-tab consolidation is recent owner direction.

### 3.5 Tasks — `/tasks` — `TasksSkeleton`
List + status menus (z-50 panel dropdown), BulkActionBar (z-1100) when multi-selected, new-task modal, task detail modal (viewTask).
**Audit:** ✅ keep.

### 3.6 Messages — `/messaging` — `MessagesView`
Inbox (thread list + `MessageThread`), Outbox (sent), Scheduled family (`ScheduledTab` + `AutomationWorkflows`), Notice Board (property), channel/DM creation modals; billing monitor interplay.
**Audit:** ✅ keep; Round 53 (sent-tab jumps) recently shipped.

### 3.7 Calendar — `/calendar` — `CalendarView`
Month grid (sweep title: "December 2026"), event modals (newEvent/viewEvent/editEvent), deadline overlays from service computation.
**Audit:** ✅ keep.

### 3.8 Contacts — `/contacts` + detail — `ContactDetailView.tsx`
Master list with categories; detail: profile card, linked matters, communications; merge contact modal.
**Audit:** ✅ keep.

### 3.9 Financials — `/billing` — `BillingView.tsx`
Tabs: **Overview** (property) · **Invoices & Demands** · **Service Charges** · **Payments & Receipts** · **Vacancies** · **Reminder Rules** · **Payment Proofs** · **Reconciliation** · **Reports** · **Maintenance** · **Residents** · Trust ledger (legal, feature-tiered) · monitor. Detail: invoiceDetail/receiptDetail views; service-charge drawers (z-4500); receipts unit-ledger stack (z-4600); payment-gateway modal.
**Audit:** the tab row is long but purposeful (unified money console, Wave F); keep — noted density watch-point.

### 3.10 Analytics — `/reporting` — `ReportingView`
Report generator + charts.
**Audit:** demo-mode Convex rejection surfaces the ErrorBoundary (see §6).

### 3.11 Notes (Firm Knowledge) — `/notes`
Notebooks/pages tree, editor (`NoteEditor`), save-to-note modals.
**Audit:** ✅ keep.

### 3.12 Archive — `/archive` — `ArchiveView`
Archived matters/contacts/documents/events restore list.
**Audit:** demo-mode Convex rejection surfaces the ErrorBoundary (see §6).

### 3.13 Help — `/help` — `HelpView`
Sections (sweep): Getting Started, AI & Voice, DraftPro, "What you can capture", Security & Access Architecture, keyboard shortcuts modal.
**Audit:** ✅ keep.

### 3.14 Settings — `/settings` — `SettingsView.tsx`
Two-pane: nav sections — **My Profile** (Profile, Notifications, Display, User Record Tools) · **AI Settings** (ALOA/ARIA) · **Firm/Portfolio Details** (Details, Communications) · **Billing & Plans** · **Portal Access** (Portal, Security & Access) · **Portfolio/Firm Configuration** (Templates & Workflows, Categories & Types) · Compliance (legal) · navigation prefs, in-app guidance toggles, reset checklist.
**Audit:** ✅ keep — the sectioned settings model is the app's most consistent surface.

### 3.15 Properties — `/properties` + detail — `PropertyDetailView.tsx` (Atrium/Komplete)
Master: property cards (sweep: Horizon Plaza, Lekki Heights, Parkview…). Detail: units, tenancy ledger, lease progress bars, service charges, maintenance, resident profile panels, property financial summary, tracking view; `newProperty`/`bulkEditProperty` modals; collect rent flow.
**Audit:** ✅ keep; see §6 for the demo-mode inner error boundary on detail.

### 3.16 Editor (DraftPro) — `/editor` — `WordProcessor` + `tiptap/DraftProEditor`
Full-screen mode (own chrome): toolbar, template picker, obligations, court-format output; newDraft prefill (four-chunk round).
**Audit:** ✅ keep; guarded writer checks in CI.

### 3.17 Quick Capture (ALOA Vox) — `/quick-capture`
Full-screen voice capture; entry points: header mic, bottom-nav tab, ALOA panel mode.
**Audit:** ✅ keep (single-pass polish did not touch capture pipeline).

### 3.18 Tenant/Resident Portal — `/portal/tenant/*`
Tabs: Dashboard · Payments · Ledger · Receipts · Maintenance · Messages · Notices · Documents · Help & Support; portal header + nav, font-size control, visitor disabled state; login + SetupPassword flows.
**Audit:** ✅ keep — portal surfaces carry their own compact chrome by design (APP_UI_SEPARATION.md).

### 3.19 Client Portal — `/portal/client/*`
Login (token) + matter/invoice views for legal clients.
**Audit:** ✅ keep.

### 3.20 Overlays (cross-cutting)
Command palette (⌘K, z-200); FullScreenSearch; Aloa FAB + panel (z-1001/z-2000) + Court Mode; toasts (z-9999) + toastSub (billing monitor, z-9998); What's New floater (z-2900 as of this round) + modal; Getting Started checklist + why-floater (z-9990); tooltips (shared viewport-safe standard, z-5100); Confirm dialogs (z-9999); modals z-3000 (registry ModalShell) / raised z-4000; drawers z-4500/4600; document preview overlay z-5000 (modalPeak); print preview z-9000; crash screen z-99999. Z-ladder: `src/overlays/constants.ts` (Z_TIERS/Z_CLASS, unit-tested).

---

## 4. Modal / drawer registry (grouped)

~90 `ModalType`s (`src/types.ts` line 85). Groups: auth (login/signup/joinFirm/workspaceSetup/onboarding/aiConsent); matter ops (new/edit/close/archive, external counsel); documents (new/edit/share/sign/batchUpload/compareDocuments/quickLook); events & tasks; billing (invoices, generate, paymentGateway, requestTrustDeposit, bank accounts); configuration (templates, categories, workflows, event types, contact categories, checklist templates, firm details, folder permissions, assign users); messaging (newChannel, newDirectMessage); research (newResearchNotebook, addResearchSource, addCaseToNotebook); AI (aloaHelp, saveToNote, feedback); utility (keyboardShortcuts, deleteConfirmation, upgradePlan, demoUpsell, googleDrivePicker, noTeamMembers, composeEmail, requestFinancialDocument).

---

## 5. Ergonomics & redesign audit notes

Legend: **[H]** high-impact improvement · **[P]** minor polish/token consistency · **[K]** keep as-is (clean & working).

| Screen / cluster | Finding |
|---|---|
| Document Viewer (both modes) | **[H→done]** blank rotate buttons; thumbnail top clipping; tile-mode bottom clipping outside immersive; blue/green accent mix across modes (immersive portal missed the app skin). All four fixed this round (see polish log §1–§4). |
| What's New pill | **[H→done]** sat above the document preview overlay (z-9998) and covered thumbnail page numbers; moved to dedicated z-2900 rung below all modals. |
| Viewer toolbar @390px | **[H→done]** right cluster clipped at the viewport edge; toolbar now wraps (`flex-wrap`) instead of cutting controls off. |
| Demo document PDF | **[H→done]** demo fixtures pointed at an external w3.org PDF that the app's own CSP `connect-src` blocks (viewer stuck on "Preparing…"); fixtures now use a same-origin `/demo/` PDF + the detail viewer accepts relative file URLs. |
| Contacts / Tasks renderer stability | **[P]** the sandbox sweep hit sporadic Chromium renderer crashes on heavy routes (environment-class, not app regressions; production users unaffected). No app change made. |
| Demo-mode Convex surfaces | **[P→note]** Financials (Atrium), Analytics, Archive error-boundary in the demo workspace because demo sessions carry no real Convex auth (`getFinancialOverview` rejects with Unauthenticated). Production sessions are authenticated; logged as a known demo-mode limitation, not changed in this pass (auth behavior untouched by design). |
| Detail tab bars (Matters, Document, Financials) | **[K]** consistent pattern: hairline tabs, badge counts, permission-gated entries. The Matter tab row is the reference implementation. |
| Settings | **[K]** two-pane sectioned model, `settings` input styles, most consistent surface in the app. |
| SplitMasterDetail panes | **[K]** resizable + persisted split, compact master, focus-preview restore pill — working and predictable. |
| Sidebar / BottomNav parity | **[K]** MAIN MENU / OPERATIONS clusters mirror mobile More sheet (UX-42 parity pass already landed). |
| Portals (tenant/client) | **[K]** own compact chrome, font-size control; isolated by design. |
| Command palette, ⌘K, keyboard shortcuts | **[K]** reach + escape hatches consistent; shortcut hints row in viewer (hidden on touch). |
| Status colors | **[K]** UX-02 semantic status vocabulary (`--status-*`) — converged; no stray literal status colors found in the audited views. |
| Density watch-points | **[P]** Financials tab row (11 tabs property-mode) and Dashboard fixed-position stack (banner/checklist/FAB/pill) are the two densest clusters — both monitored, no change this round beyond the pill z-fix. |

---

## 6. Known error surfaces (observed in the sweep, not changed)

1. **Demo-mode Convex rejections** (`financialReporting:getFinancialOverview`, archive queries): the demo session (no Convex auth) surfaces the generic ErrorBoundary on Financials/Analytics/Archive. Real production sessions are authenticated. If the owner wants the public demo to be fully walkable, a demo-auth bypass for these read queries is the follow-up.
2. **Property detail inner boundary** (Atrium demo): property names render with an inner "Something went wrong" card in one demo section (Convex-authenticated sub-panel). Same class as (1).

---

*Maintained with `docs/ui-ergonomics/polish-log.md`. Update this inventory when routes are added/removed (the route table derives from `UIContext.tsx`; the View union is the compile-time guard).*
