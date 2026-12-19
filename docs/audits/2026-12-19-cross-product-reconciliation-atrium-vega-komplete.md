# Cross-Product Reconciliation — ATRIUM OS ⇄ VEGA ⇄ KOMPLETE

**Date:** 2026-12-19
**Answers:** (1) the ATRIUM OS Comprehensive Programme (owner brief, "audit first — do not begin full implementation"), (2) the VEGA Master Implementation Prompt (Phase 0 = repository verification), (3) the owner's standing directive: **"consider where there is an overlap between the atrium and the vega cause — as we know we have komplete, but I don't want them to be done in total isolation of each other."**

**Evidence standard:** every claim below was verified this session against the working tree at `0f97dba` (latest main) or the cited commit. Distinguish three marks: **DONE** (verified implemented), **PARTIAL** (started, remainder scoped), **OPEN** (not started).

---

## 0. The headline answer: one platform, three tracks, one gate

The repository is already structured so that ATRIUM and VEGA are **two products over one platform** — the isolation problem the owner fears is an execution-discipline problem, not an architecture problem. The proof is in the code:

- **One app registry with explicit product boundaries** — `src/workspace/appRegistry.ts` types every module as `product: 'legal' | 'property' | 'shared'` and mirrors the same gates (features, roles, plan entitlements, ALOA-X opt-in) the Classic Sidebar applies. Any nav work done for one product is automatically visible to, and gated for, the other two.
- **One entitlement origin** — `src/hooks/useFeatures.ts` resolves the product from `firm.product || currentUser?.product || 'unified'`; KOMPLETE tenants are simply `unified` firms. There is no per-product data store to fork.
- **One interaction & stacking system** — `src/overlays/constants.ts` (named z-rungs), `escapeStack.ts`, `useOverlayBehavior`, and now `SubDrawer.tsx` are product-agnostic; this round's unit-drawer work shipped into ATRIUM surfaces **through** those shared primitives.
- **One design-token system** — `src/index.css` + `tailwind.config.ts` carry the semantic scales and all supported themes (Light, Dark, Midnight, OLED Black, Neon Cyber, City lights/emerald, Sunlight, Army dark/light) with the foreground/surface split fixed in the P0 round (`172a1cd`).
- **One UI-primitive law** — `src/components/ui/` + ADR-0004 ratchet (held at **2122** raw elements) applies to every screen in all three products.
- **One Convex backend** — `convex/` holds shared auth, tenancy, receipts (`receipts.issueReceipt`, server-minted + idempotent), automation engine, documents, notifications, agent system, plus writer allowlist guards (`applicationWriters.allowlist.json` etc.) enforced by CI.

**Therefore the execution model is:**

| Track | Owns | Examples |
|---|---|---|
| **Shared platform** (ships once, verified in all three products) | Navigation/registry, workspace shell, design tokens & themes, overlay primitives, ui primitives, Convex auth/permissions, contacts, documents, notifications, billing rails, ALOA/ARIA/SENTRY engines, test gates & ratchets | `appRegistry.ts`, `src/workspace/`, `src/overlays/`, `src/components/ui/`, `src/index.css`, `convex/` |
| **ATRIUM product** (only if the shared layer doesn't already carry it) | Properties/units/tenancies UI, service-charge engine & drawers, operations/estate centre, resident portal, tenancy ledger UX | `PropertyDetailView`, `units/*`, `leaseTimeline.ts`, `atrium/*`, `tenant/TenantPortal` |
| **VEGA product** (same rule) | Matters, DraftPro, research/ALOA surfaces, court/deadline UX, legal billing views | `MatterDetailView`, `documents/tiptap/*`, `research/*`, legal `billing` views |

**The three gates that make "not in isolation" enforceable (add to every phase's definition of done):**

1. **Registry parity test** — every navigation change must keep `appRegistry.ts` as the single source; a change is a registry change, never a sidebar-only patch. (Command palette, launcher, mobile nav and sidebar all read the same metadata.)
2. **Shared-surface regression contract** — the existing suite already runs product-wide (`vitest` 348 files / 6684 tests: zTiers, escapeStack, overlay contracts, matter-visibility allowlist, writer guards, unitDetailDrawerPhase3). Any change to a `shared`-layer file must keep the other products' contract tests green — the commit that touches shared code runs the full suite, not a product slice.
3. **KOMPLETE sweep on every shared change** — verify a `unified` firm still sees both products' entitlements (the public-site rounds already established this discipline: `ca329db`, `91fdb10`).

---

## 1. Phase 0 reconciliation — what is already delivered against the two briefs

### 1.1 ATRIUM OS brief (§§1–24) → verified state

| Brief ask | State | Evidence |
|---|---|---|
| §2 Review previous simplification work; app tray must have REAL categories (Properties / Residents / Money / Operations + admin/support area) | **PARTIAL** — launcher groups exist (`main` / `operations`) and the registry is the one source of truth; the four-category ATRIUM tray as visible navigation groupings is not yet implemented | `src/workspace/appRegistry.ts` (18 apps, product gates); docs/audits/03–05 |
| §4 Complete product/codebase audit | **PARTIAL** — multiple phases of audit docs exist (product simplification 1–3, estate ops command centre, app-page inventory, phase0 UX audit, claims audit) | `docs/audits/*`, `docs/ui-ergonomics/app-page-inventory.md` |
| §5 Connect fragmented workflows (maintenance authoritative record; property activity; tasks/calendar; inspections; documents) | **PARTIAL** — Operations Cadence preserved as the recurring engine; property tracking overlay work landed; the maintenance authoritative-record consolidation is still OPEN (MaintenanceQueue.tsx decision pending) | `atrium/OperationsCadenceView.tsx`, `atrium/MaintenanceQueue.tsx`, `details/PropertyTrackingView.tsx` |
| §6 Property/unit/tenancy experience; tenancy ledger authoritative; no overlapping active tenancies | **LARGELY DONE** — unit ladder + tenancy lifecycle panel + unit detail sections (Phase 3 §9a four named sections pinned by tests); production duplicate-tenancy scan + repair tooling shipped with a workflow_dispatch runner | `details/units/*`, `details/TenancyLifecyclePanel.tsx`, `tests/unit/unitDetailDrawerPhase3.test.ts`, commits `4a3c490`, `8ffaebb` |
| §7 Financial architecture: rent optional (mandates), service-charge bundle + add-ons, money navigation, receipts/void discipline | **PARTIAL→DONE** — rent is no longer compulsory (`82c6b14` property-management scope; mixed per-unit rent management); service-charge plans & optional add-ons schema landed (`aeec33b` Phase 5); SC engine merges stored rows by due date and never inflates; receipts are server-minted, idempotent, never auto-voided (`172a1cd`); Money five-area nav still PARTIAL | `utils/leaseTimeline.ts`, `utils/serviceCharge.ts`, `convex/receipts.ts`, commits `82c6b14`, `aeec33b`, `172a1cd` |
| §8 Resident management + portal | **PARTIAL** — resident roster backfill + attention chips (`cc87f70`); portal payment-proof representation & portal IA restructure still scoped | `atrium/ResidentDirectory.tsx`, `tenant/TenantPortal/*` |
| §9 Operations work centre | **PARTIAL** — Operations Cadence is the preserved recurring engine; the unified Operations landing page is OPEN | `atrium/OperationsCadenceView.tsx`, `atrium/estateOps/` |
| §10 Home dashboard as action centre | **PARTIAL** — dashboard exists with role context; the four-area (Portfolio/Money/Operations/People) decision-centred restructure is OPEN | `Dashboard.tsx` family |
| §11 UX consistency; drawers/modals; themes; contrast | **STRONG** — product-wide overlay interaction audit + Phase 1 shipped (escape stack, nested-drawer rungs, backdrop discipline); P0 contrast token split shipped; today's round unified the last drawer inconsistency found in the field | `d68c317`, `172a1cd`, `docs/ui-ergonomics/2026-12-19-unit-drawer-uniformity-round.md` |
| §12 Roles/permissions/backend authz | **PARTIAL** — writer allowlist guards + matter-visibility allowlist in CI; the systematic server-side authz sweep both briefs demand is the top OPEN risk | `convex/*.allowlist.json`, `checkMatterVisibilityAllowlist.mjs` |
| §13 Analytics minimum set | **OPEN** (reporting surfaces exist; the minimum useful set for release is not yet pinned) | `atrium/FinancialReportsConsole.tsx`, `reports/*` |
| §14–15 Documentation/Help/Resources | **PARTIAL** — resources/white papers exist and were audited for claims (`2026-12-13-claims-audit.md`); the four-collection restructure and Help IA are OPEN | `docs/*`, in-app Resources |
| §16 Legal (NDPA 2023, NDPC GAID 2025, ToS/Privacy/Portal Terms) | **PARTIAL** — documents exist; claims audit corrected overclaims; the qualified legal review gate is explicitly NOT closable by the builder | `docs/audits/2026-12-13-claims-audit.md` |
| §17 Settings simplification | **OPEN** | `settings/*` |
| §19/§23 Release readiness + phases | The phased plan in §23 has been executed partially out-of-order by owner priority (financial integrity + field-defect rounds first); §24's principle is now enforced by contract tests | this document §3 |

### 1.2 VEGA brief (§§1–24) → verified state

| Brief ask | State | Evidence |
|---|---|---|
| §2 Investigate codebase; validate prior audits | **DONE as process** — the workspace round-0 audit + subsequent rounds verified and extended the 03/04 proposals; every round since carries a verification gate | `docs/audits/2026-12-16-workspace-round0-audit.md`, commit history |
| §4 IA & simplification (Home/Matters/Documents/My Work/Contacts/Financials + Knowledge & Research secondary) | **PARTIAL** — Modern Workspace launcher + tab system + registry with product gates shipped; the VEGA nav grouping per §4.1 is not yet finalised | `src/workspace/*`, registry |
| §5 Matter management (intake, workspace, lifecycle, integrity) | **PARTIAL** — MatterDetailView + matter visibility allowlist (server-side scoping) shipped; lifecycle stages/configurable workflows OPEN | `details/MatterDetailView.tsx`, `checkMatterVisibilityAllowlist.mjs` |
| §6 Contacts | **DONE (base)** — unified contacts shared across products (one of the strongest overlap surfaces) | `details/ContactDetailView.tsx`, contacts in Convex |
| §7 Court/litigation/deadlines; human verification of calculated deadlines | **PARTIAL** — procedural compliance report + court orders exist; the calculated-deadline verification state machine is OPEN | `details/ProceduralComplianceReport.tsx`, `details/CourtOrdersCard.tsx` |
| §8 ALOA research & citations | **PARTIAL** — ALOA/ALOA-X + authority library + LawReportsView shipped; citation-provenance UX and the no-fabrication guardrails continue per Phase 4 | `legal/`, `research/LawReportsView.tsx`, `convex/authorityLibrary.ts` |
| §9 DraftPro | **RECENTLY STRENGTHENED** — the corrective Word-ribbon redesign shipped and promoted (`278f88e`) | `documents/tiptap/DraftProEditor.tsx` |
| §10 Tasks/calendar sync | **PARTIAL** — shared tasks/calendar infrastructure; sync model task OPEN (shared with ATRIUM §5C — same platform surface) | `TasksWidget`, calendar views |
| §11 Client portal | **PARTIAL** — portal exists; per-matter server-side permission verification is in the P0 register | `tenant/TenantPortal`, client portal views |
| §12 Financial management (retainers, trust) | **PARTIAL** — TrustAccountTab exists; retainer depletion views + reconciliation OPEN | `details/TrustAccountTab.tsx` |
| §13 Home dashboard | **PARTIAL** — same shared dashboard surface as ATRIUM §10 (overlap surface!) | dashboard family |
| §14 Security boundaries; server-side authz | **PARTIAL, top-priority** — allowlist guards + visibility allowlist are real; the comprehensive per-query authz sweep is the #1 shared P0 | writer guards, §2 of the register below |
| §17–18 Docs & legal | Same state as ATRIUM §14–16 (shared documents) | `docs/` |
| §21 Preserve shared platform | **ENFORCED** — the VEGA brief's rule 20 ("do not modify ATRIUM-specific functionality unless shared-platform change") is exactly the discipline this repo has been running; each round's commit message states product scope + gates | commit history |

---

## 2. The overlap map — where ATRIUM and VEGA work MUST move together

Ranked by how tightly the two briefs' demands interlock. These are the surfaces where doing the work "in isolation" would either duplicate code or break the other product.

### Tier 1 — inseparable (change once, in the shared layer)
| Surface | Why it interlocks | Touches |
|---|---|---|
| **App tray / navigation / workspace shell** | ATRIUM §2–3 (four categories) and VEGA §4 (Home/Matters/Documents/My Work/Contacts/Financials) are the SAME registry problem. A per-product fork here would break KOMPLETE's unified launcher and the deep-link contract. | `appRegistry.ts`, `ModernWorkspaceShell.tsx`, `AppLauncher.tsx`, sidebar, mobile nav, command palette |
| **Design tokens, themes, contrast** | ATRIUM §11 and VEGA both demand contrast verification across themes; the P0 fix (`172a1cd`) proved the failure mode is global (dark text on re-mapped surfaces), not per-product | `src/index.css`, `tailwind.config.ts`, `docs/design/TOKENS.md` |
| **Overlay/interaction primitives** | Both briefs demand consistent drawers/modals; the escape stack + SubDrawer are the standard for every product surface | `src/overlays/*` |
| **Server-side authorization & org isolation** | Both briefs make this P0; one Convex codebase means one sweep covers both | `convex/auth*`, all queries/mutations, writer allowlists |
| **Documents pipeline** | ATRIUM property/unit/tenancy documents and VEGA matter/drafting documents share the document store, preview stack and permission model | `documents/*`, `DocumentContext`, `convex/document*` |
| **Contacts** | Residents (ATRIUM) and clients (VEGA) are the same unified contacts architecture; duplicate-resolution workflows benefit both | contacts contexts + Convex |
| **Notifications & messaging rails** | ATRIUM resident messaging (locked recipients, broadcast via Notice Board) and VEGA client communications share delivery channels (WhatsApp/Email/Portal) and the audit log | `ComposeModal` (atrium/ but multi-product), `communications` Convex, sentry log |
| **Tasks/Calendar model** | ATRIUM §5C and VEGA §10 ask the same question: one authoritative task record, calendar as scheduled occurrence, no competing engines. The Operations Cadence (ATRIUM) and matter deadlines (VEGA) must hook the same task store | task/calendar contexts + Convex |

### Tier 2 — shared rails, product-specific presentation
| Surface | ATRIUM view | VEGA view |
|---|---|---|
| **Money/billing** | Service charges, demands, receipts, arrears (leaseTimeline engine) | Retainers, fees, invoices, trust accounting |
| **Home dashboard** | Portfolio health / Money / Operations / People | Matters needing attention / hearings / deadlines |
| **Reporting** | Occupancy, collections, SC performance | Matter throughput, WIP, billing |
| **Portal** | Resident portal (My Home/My Account/Requests/Messages/Services/Documents) | Client portal (matter updates, document sharing, invoices) |
| **AI assistants** | ARIA | ALOA / ALOA-X (positioning per VEGA §8.5) |

**Rule of thumb for every phase:** if the change is in `src/workspace/`, `src/overlays/`, `src/components/ui/`, `src/index.css`, `src/contexts/` or `convex/` shared modules, it is a SHARED change: run the full suite, sweep KOMPLETE, and note both products in the commit. If it is in a product folder, keep the other product's contract tests green anyway (they run product-wide).

---

## 3. Consolidated risk register (deduped across both briefs)

**P0 — release-blocking (financial integrity, security, data loss)**
1. **Server-side authorization sweep** (ATRIUM §12 + VEGA §14.1, same P0). PARTIAL (allowlist guards exist); need a per-query/mutation authz matrix audit with cross-firm and cross-product access tests. *Owner-visible consequence: any client-guard-only surface is an exposure.*
2. **Financial duplicate/gateway integrity** — receipts authoritative issuance DONE (`172a1cd`); remaining: verify Paystack/Moniepoint/Monnify webhook retry handling and payment-proof reconciliation paths. *Consequence: double receipts or unallocated funds.*
3. **Tenancy integrity** — production duplicate-tenancy scan/repair tooling DONE (`4a3c490`, `8ffaebb`); keep the reconciliation runner gated and audited.

**P1 — core workflow/usability**
4. **App tray categories** (ATRIUM §2/§3 = VEGA §4 = shared Tier 1). Registry exists; implement the category groupings ONCE in the registry + shell, with the owner-approved before/after demo both briefs require.
5. **Maintenance authoritative record** (ATRIUM §5A): decide integrate/replace/retire `MaintenanceQueue.tsx`; work-order lifecycle through the maintenance record; tasks link, not duplicate.
6. **Tasks/calendar sync model** (shared Tier 1; ATRIUM §5C + VEGA §10): authoritative source per event type, propagation rules, reschedule/cancel tests, Diary-vs-grid consistency fix.
7. **Calculated-deadline verification** (VEGA §7): source rule + assumptions + human verification state before a deadline becomes authoritative; never present AI dates as confirmed.
8. **Matter lifecycle & integrity** (VEGA §5): configurable stages per matter type; duplicate/integrity checks.
9. **Citation provenance** (VEGA §8.2): every authority traceable to source; incomplete verification disclosed; keep the deterministic engines authoritative.

**P2 — important improvements**
10. Resident portal IA (ATRIUM §8B) and client portal hardening (VEGA §11) — shared portal shell, product-specific IA.
11. Home dashboard decision-centred restructure (both §10/§13 — one shared dashboard surface, role-aware).
12. Money navigation five areas (ATRIUM §7C) with VEGA financials unchanged above it.
13. Documentation inventory + Resources four collections + Help four categories (ATRIUM §14–15 + VEGA §17 — same docs system).
14. Settings simplification (ATRIUM §17).
15. Analytics minimum release set (ATRIUM §13 + VEGA §13 → one reporting framework, two report sets).

**P3 — after first release**
16. Competitive-benchmark feature adoption (AppFolio/Buildium/Yardi for ATRIUM; Clio/PracticePanther/LEAP/Smokeball for VEGA) — only where it solves Nigerian operating problems.
17. Product quality metrics instrumentation (ATRIUM §20).

---

## 4. Consolidated implementation sequence (interleaved, not isolated)

Each phase states its shared-surface obligations explicitly. "Gates" = tsc 0, eslint 0 + writer guards, ratchets held, full vitest, build, KOMPLETE sweep.

- **Phase S1 — Shared security & integrity sweep** (P0 items 1–3). Authz matrix per Convex function; webhook retry tests; reconciliation runner hardening. *This phase serves both products simultaneously — the strongest proof the tracks are not isolated.*
- **Phase N1 — Navigation once** (P1 item 4): implement the category groupings in `appRegistry.ts` + shell + launcher + mobile + command palette; demo ATRIUM's four categories and VEGA's six destinations from the SAME registry diff; preserve deep links, entitlements, open-tab workspace.
- **Phase A2 — ATRIUM workflows**: maintenance authoritative record (5), inspections follow-ups, property activity/history, Money nav (12).
- **Phase V2 — VEGA workflows**: matter lifecycle + integrity (8), deadline verification (7), tasks/calendar sync model (6 — shared, lands with A2's task work).
- **Phase R1 — Research/DraftPro continuation** (9): citation provenance UX; drafting safeguards audit against §9 checklist.
- **Phase P1 — Portals** (10): shared portal shell changes first, then resident IA, then client-portal permission verification.
- **Phase D1 — Dashboards & reporting** (11, 15): shared dashboard framework; role-aware sections; minimum report sets per product.
- **Phase Doc1 — Documentation & legal** (13 + ATRIUM §16 + VEGA §18): inventory → four collections → legal review packets (NDPA 2023 / NDPC GAID 2025) queued for qualified counsel; nothing published by the builder alone.
- **Phase REL — Release readiness** (ATRIUM §19 + VEGA §22 test matrices): the joint regression strategy below, per-product journey scripts, one release-readiness report per product plus one shared-platform report.

**Joint regression strategy (defined now, used by every phase):** the existing gates (tsc / eslint+writer guards / ratchets / 6684 tests / build) plus: (a) navigation parity tests when the registry changes; (b) per-product journey scripts — ATRIUM: property→unit→charge→receipt→portal; VEGA: client→matter→draft→hearing→invoice; KOMPLETE: unified firm sees both, entitlements intact; (c) cross-theme spot checks on every new surface (Light/Dark/OLED/Army dark+light — the harness discipline used in today's round); (d) mobile/desktop sweep for shared-shell changes.

---

## 5. Immediate next actions (owner-visible queue)

1. **Approve this reconciliation + the three-track operating model** (§0) — it is the governing answer to "not in total isolation".
2. **Green-light Phase S1** (shared authz sweep) — both briefs rank it first; it cannot fragment by definition.
3. **Navigation demo** (Phase N1): a before/after registry diff showing where every existing module lands for ATRIUM (four categories), VEGA (six destinations), and KOMPLETE (both) — the deliverable both briefs require BEFORE tray implementation.
4. **MaintenanceQueue decision memo** (Phase A2 opener): integrate / replace / retire with evidence.
5. Keep shipping field-defect rounds (like today's drawer round) inside the same gates — they are compatible with all tracks and have kept every product usable during the programme.

---

## 6. Deliverables checklist coverage

| Required deliverable (ATRIUM §22 / VEGA §23) | Covered by |
|---|---|
| A/1 Current-state audit with codebase references | §1 (both briefs) — verified this session |
| B/2 Navigation proposal + every module's home | §2 Tier 1 + §4 Phase N1 (demo to follow — implementation is gated on owner approval, exactly as both briefs demand) |
| C/3 Workflow consolidation map + authoritative records | §2 + §4 (tenancy ledger, receipts, task store, maintenance record pending decision) |
| D/3 Prioritized plan + risk register | §3 (P0–P3) + §4 (phases with acceptance criteria) |
| E/5 Resident experience proposal | PARTIAL — portal IA in Phase P1 (prior audits cover the base) |
| F/6 Documentation inventory | §1 rows §14–16 + Phase Doc1 (claims audit already executed) |
| G/7 Release-readiness assessment | §3 P0 list + §4 Phase REL |
| H/8 Phased plan + regression strategy | §4 + the joint regression strategy |
| VEGA Deliverable 1 (findings report) | §1.2 |
| VEGA Deliverable 2 (improvement spec) | §2 + §4 |
| VEGA Deliverable 3 (prioritized plan) | §3 + §4 |
| VEGA Deliverables 4–6 (implementation, docs, final report) | Continuous per-round evidence (commits + round reports like today's) |
