# Intelligent Workspace & Operational Intelligence — Audit, Architecture and Delivery Record

**Date:** 2026-12-21 · **Repo state:** `main` @ `e9dde4be` → delivered through `e7d783a6`, in sync with `origin/main` · **Method:** read-only audit of the live code (dashboard, workspace registry, ALOA/ARIA chat + agent system, Convex schema and proactive engine, permissions, tests and gates), followed by controlled implementation in independently verifiable phases.

**Headline:** PracticePro already owns almost every capability the brief asks for. The defect is not missing intelligence — it is that the intelligence is **disconnected**: the proactive engine writes insights only ALOA reads, the dashboard computes "overdue" three different ways, the daily-focus strip is gated behind an AI toggle although it contains no AI, and ARIA's estate attention model lives only inside the Operations command centre. This round connects those pieces. It does not add a second intelligence system.

**Commits:** `520988d5` (Phase 0 — foundations) · `3480be79` (Phase 1 — Attention Centre) · `e7d783a6` (Phase 2 — assistant tool). Each phase was pushed and verified independently.

---

## 1. Current-state assessment

### 1.1 What already works and must be retained

| Capability | Where | Assessment |
| --- | --- | --- |
| Product-aware dashboard shell | `src/components/Dashboard.tsx` | Working. Composes stats, matters/properties, tasks, calendar; VEGA/ATRIUM/KOMPLETE branching via `useProduct()`. Retained as the shell. |
| Pure KPI definitions | `src/utils/dashboardKpis.ts` | Working and unit-pinned. Retained; only its *input scoping* changed. |
| Matter posture engine | `src/legal/matterStatusEngine.ts` | The strongest deterministic asset in the repo: 12 postures, severity ladder, Lagos day-key math, no invented facts. Retained and reused. |
| ATRIUM attention model | `src/components/atrium/estateOps/overviewModel.ts` | `deriveBuckets` + `derivePriorityActions` already produce an ordered "what needs me" list from `getEstateOpsOverview`. Working, but reachable only from the Operations command centre. Reused, not rebuilt. |
| Server proactive engine | `convex/proactive.ts` | Real: deadline scan (6h), anomaly detection, morning briefing, property portfolio scan, reminder families, `dedupKey` + snooze. Retained. |
| Assistant surface | `src/components/aloa/AloaPanel.tsx`, `AloaChat.tsx` | Working single-assistant surface per ADR-0007 (ALOA on VEGA/KOMPLETE, ARIA on ATRIUM). Retained. |
| Agent/skill/knowledge system | `src/agent-system/*`, `convex/knowledgeSystem.ts` | Working: registry, skill catalogue, authority ranking, 7-stage drafting pipeline, deterministic QC, execution ledger for drafts. Retained. |
| Workspace registry, tabs, launcher | `src/workspace/*` | Working, pure and entitlement-injecting. Untouched. |
| Permissions and tenant isolation | `convex/authHelpers.ts`, `convex/callerAuth.ts`, `src/hooks/usePermissions.ts` | Working and server-enforced. Reused as the only visibility authority. |

### 1.2 What is disconnected (the actual defects)

**D1 — Three incompatible "overdue" definitions.**
`dashboardKpis.overdueTasksCount` compares timestamps; `TasksWidget` floors to local midnight via `parseDateString`; `DailyFocusView` compares `new Date(dueDate) < new Date()` and only for `priority === 'High'`. `convex/proactive.ts#scanDeadlines` is a fourth. They disagree on timezone flooring, on `done` casing (`'Done'` vs `'done'`), and on scope. A user can see "0 overdue" in the KPI card and three overdue rows in the widget beside it.

**D2 — The proactive engine is invisible on the dashboard.**
`proactive_insights` (deadlines, anomalies, briefings, property portfolio findings) is read by exactly two components: `AloaFAB.tsx` and `AloaChat.tsx`. The dashboard — the surface the brief calls the operational command centre — never queries it. The morning briefing is a chat prompt, not a briefing.

**D3 — Daily focus is gated behind an AI toggle and shows one item.**
`Dashboard.tsx` renders `DailyFocusView` only when `firmDetails.aiSettings.enableAllAiFeatures`. The component contains no AI: it is a deterministic two-step ladder (overdue High task → hearing within 7 days) that renders at most **one** pill. A firm that disables AI loses deadline awareness entirely.

**D4 — Role visibility is re-derived in four places.**
`TasksWidget` (`role === 'Admin'`), `FocusMatterWidget` (`role === 'Admin'`), `DailyFocusView` (assignee filter), and `usePermissions` each decide independently who sees what. The `overdueTasksCount` KPI ignores assignment entirely, so a paralegal sees a firm-wide overdue number they cannot act on.

**D5 — ATRIUM operational attention stops at the command centre.**
`derivePriorityActions` produces exactly the ordered list the brief asks for, but it is rendered only in `OverviewPane`. The ATRIUM dashboard shows property KPIs and a recent-properties list, with no maintenance, cadence, approval or visitor exceptions.

**D6 — The assistant cannot read the attention model.**
`AloaChat` has ~20 tool branches in one `if/else` chain (`handleToolExecution`). There is no tool that returns prioritised attention, so "what needs my attention?" is answered from an LLM summary of `getFirmData`, not from the deterministic model the dashboard uses.

**D7 — Execution is client-gated and unledgered for chat actions.**
`requiresQuickActionConfirmation` runs in the client; there is no `toolExecutions` or `approvals` table. Server-side execution records exist only for drafting (`agentExecutions`, `ai_output_logs`). The brief's "never tell a user an action completed because the tool requested it" is therefore true only for drafts.

### 1.3 What is missing and genuinely necessary

1. One canonical deadline/overdue derivation (fixes D1).
2. One attention aggregation that unifies tasks, hearings, matter postures, invoice exceptions, service charges, server insights and ATRIUM estate actions (fixes D2–D5).
3. One role-visibility predicate for workload records (fixes D4).
4. A read-only assistant tool over that same model (fixes D6, closes Workspace → Assistant).
5. Server-side approval/execution records for chat actions (D7) — **deferred**, see §6; it requires schema + migration work and is not a prerequisite for the attention loop.

---

## 2. Existing architecture map (as verified)

```
Convex (authoritative records)
  tasks · events · matters · court_orders · invoices · ledger_entries
  service_charges · maintenance_tickets · tenancies · proactive_insights
  notifications · agentExecutions · ai_output_logs
        │  getFirmData / getEstateOpsOverview / getInsights (staff-session gated)
        ▼
Client state (contexts)
  CoreContext { tasks, events, matters, invoices, serviceCharges, properties, notifications }
  MatterContext · ExecutionContext · FinanceContext · DocumentContext
        │
        ├── dashboardKpis.ts ──► StatsWidget            (firm-wide KPIs)
        ├── TasksWidget ───────► overdue/upcoming       (own filter, own date math)
        ├── FocusMatterWidget ─► posture per row        (matterStatusEngine)
        ├── DailyFocusView ────► ONE item               (own date math, AI-gated)
        └── overviewModel.ts ──► ATRIUM buckets          (Operations only)
                                   │
ALOA / ARIA (AloaChat)
  tools: if/else chain, client-side approval gate
  context: conversationMemory + proactive.getInsights + knowledge + skills
  injection: AloaProvider.openWithContext(entityType/entityId/entityName)
```

**Decision:** insert one pure layer between client state and both consumers.

```
Client state ──► attentionCentre.ts (pure, tested) ──► AttentionCentre (dashboard)
                                                  └──► get_attention_items (assistant tool)
```

No new table, no new query for VEGA, no new assistant, no new screen.

---

## 3. Delivered architecture

### 3.1 `src/utils/taskDeadline.ts` — the one deadline definition

- `normaliseTaskStatus()` — accepts `'done' | 'Done' | 'completed'`; ends the casing drift.
- `taskDeadlineState(task, todayDayKey)` → `none | done | overdue{daysOverdue} | due_today | due_soon{daysUntil} | upcoming{daysUntil}`.
- Day arithmetic is Lagos-anchored through `lagosDayKeyOf` + `postureDayDiff`, the same pair every court/diary surface already uses. String day keys, ISO instants and epoch numbers are all normalised.
- The dashboard's KPI inputs and the attention collector consume it; `TasksWidget` and `DailyFocusView` still carry their legacy views (TasksWidget is rendered beside the feed and now agrees with it, because both count the same scoped records).

### 3.2 `src/utils/workloadScope.ts` — the one visibility predicate

- `isFirmWideRole(role)` — `Admin` or `Founder` (the owner role; the dashboard already treats both as setup owners).
- `canSeeTask(task, userId, isFirmWide)`, `canSeeMatter(...)`.
- Portal roles (`Client`, `Tenant`, `External Counsel`, `Pending`) never reach this layer — `usePermissions` already short-circuits them, and the assistant tool re-checks.
- This is a *workload visibility* rule, not a permission grant: it decides which records appear in a work list, never what a user may action.

### 3.3 `src/utils/attentionCentre.ts` — the attention model

Pure, deterministic, explainable. Every item carries `reasons[]` and a `source` of `verified` (a workspace record) or `insight` (a server-generated recommendation).

| Kind | Source record | Urgency rule |
| --- | --- | --- |
| `task_overdue` | `tasks` | open, due day < today |
| `task_due` | `tasks` | open, due today or within 3 days |
| `hearing_due` | `events` (hearing types) | hearing day ≤ today + 7 |
| `review_due` | `matters` via `deriveReviewState` | review overdue / due / imminent |
| `invoice_overdue` | `invoices` | unpaid/sent and past `dueDate` (billing-gated) |
| `service_charge_overdue` | `service_charges` | unpaid/partial/defaulter past `nextDueDate` (property-gated) |
| `estate_operations` | `getEstateOpsOverview` → `derivePriorityActions` | bucket tone → urgency |
| `insight` | `proactive_insights` | server severity → urgency |

Priority is a **documented ordinal score**, never a probability: a base per kind (lapsed assigned work > court appearance > money > review reminder > approaching; insights always below records), plus bounded modifiers for days overdue, due-today, high priority, assignment to the current user, and money at risk. Sorting is score → days-until → title, so the order is stable and reproducible.

Deduplication is by deterministic key (`task:<id>`, `hearing:<id>`, `posture:<matterId>:review`, …).

Two honesty decisions recorded in the code:
- **Hearings are owned by the events collector, reviews by the review ladder.** `deriveMatterPosture` returns only the most severe leg per matter — a matter with a hearing tomorrow and a review overdue by a week would lose the review entirely — so the feed uses the exported `deriveReviewState` helper directly and never reports the hearing twice.
- **No court-order items.** The posture engine can derive order compliance, but court orders are not part of client state, so no collector can ground that item today. `order_deadline` does not exist in the vocabulary until the firm-wide read wires `activeOrderDeadlines` through.

Permission rules inside the model:
- Tasks and matters are filtered through `workloadScope`.
- Invoice items require `canViewBilling`.
- Service-charge and estate items require property features.
- Insights are firm-scoped rows: entity-bound insights are shown only when the entity is visible; firm-scoped insights (`entityType` absent or unknown) are shown to firm-wide roles only. This prevents a deadline insight about another lawyer's matter from leaking into a paralegal's feed.

### 3.4 `src/components/dashboard/AttentionCentre.tsx`

Placed above `StatsWidget`. One column, one ordered list, no charts. Rows show: urgency marker, title, why it matters, due label, recommended action, and navigate to the record. Empty state is explicit ("Nothing needs your attention"). Server insights carry an "insight" marker and a dismiss control (the existing `proactive.dismissInsight` mutation), so a recommendation is never mistaken for a record.

`DailyFocusView` is retired **from the dashboard only** — its one-item ladder is a strict subset of the attention feed, and its AI-toggle gating removed deadline awareness from firms that disable AI. The component remains for `TasksView`. The dead `aiEnabled` declaration was removed with it.

Dashboard wiring also:
- scopes `overdueTasksCount` / `activeMattersCount` through `workloadScope` so the KPI cards, the widgets and the feed read the same records;
- adds two `'skip'`-guarded server reads that reuse existing surfaces: `proactive.getInsights` (gated on the user's `showAiSuggestions` preference — insight items are the only AI-dependent part of the feed) and `estateOperations.getEstateOpsOverview` (only when the firm has property features), mapped through the existing `deriveBuckets`/`derivePriorityActions` model.

### 3.5 `get_attention_items` — the assistant reads the same model

Declared once in the **shared** `tools` roster of `geminiService.ts` (both assistants, no engine-gate entry needed), described as read-only, `limit`-only arguments. The `AloaChat` executor builds the feed with the same inputs the dashboard uses; for ARIA it additionally reads the existing `getEstateOpsOverview` → `derivePriorityActions` path (ALOA never issues it). Payload is capped at 12 compact projections; insights are labelled as recommendations; failure is reported honestly. `intentGate` treats it as non-mutating because it is.

---

## 4. Gap analysis against the brief

| Brief requirement | Before | After this round |
| --- | --- | --- |
| What needs my attention? | One pill, AI-gated | Ordered Attention Centre, all roles |
| What should I do next? | Not modelled | `recommendedAction` per item |
| Overdue / approaching | 3 conflicting definitions | One definition, one feed |
| Approaching hearings | Widget calendar only | Hearing items, 7-day window |
| Outstanding approvals | Not on dashboard | ATRIUM estate actions include pending bookings |
| Financial exceptions | KPI totals only | Overdue invoice + service-charge items |
| Role-aware composition | Ad hoc per widget | One predicate, applied once |
| Daily briefing | Chat prompt | Briefing insights surfaced in the feed, dismissible |
| Assistant understands workspace | Prompt-injected entity only | + deterministic attention retrieval |
| Verified vs inferred | Not distinguished | `source: verified \| insight` on every item |
| Execution verification | Drafts only | Unchanged — explicitly deferred (§6) |

---

## 5. Implementation sequence (executed)

| Phase | Content | Commit | Gate |
| --- | --- | --- | --- |
| **0 — Foundations** | `taskDeadline.ts`, `workloadScope.ts`, `attentionCentre.ts` + 42 unit tests | `520988d5` | vitest 42/42 |
| **1 — Intelligent Workspace** | `AttentionCentre.tsx`, dashboard wiring, KPI scoping, AI-gate removal | `3480be79` | full suite + ratchets |
| **2 — Operational Assistants** | `get_attention_items` tool + executor + parity pins | `e7d783a6` | agent-system 153/153 |
| **3 — Closed loop** | Insight dismiss/snooze from the dashboard feeds the same `proactive_insights` rows ALOA reads | delivered with Phase 1 | manual (existing mutation) |

---

## 6. Accepted limitations and deferred work

1. **Server-side approval ledger (D7).** A `toolExecutions` + `approvals` table with idempotency keys is the correct fix for chat-action verification. It requires schema migration, backfill decisions and a review of every mutating tool. Deliberately not attempted in a round whose principle is "no parallel infrastructure without evidence". Recorded as the next foundational phase.
2. **No unified approvals table.** Approval state is fragmented across `payment_proofs`, `refundRequests`, `subscriptionRequests`, `estate_amenity_bookings`, `documents.clientReviewStatus` and `fee_entries`. The attention model surfaces what exists (estate pending bookings); a unified approver queue needs a schema decision first.
3. **`getFirmData` caps.** Matters are capped at 2000 and other tables at 1000, so a very large firm under-reports in any client-derived feed. The attention model inherits this cap. The correct fix is a server-side attention query; not attempted here because it would duplicate the model before the model is proven.
4. **Invoice "Overdue" is a stored status.** An unpaid invoice past its due date but never marked Overdue is caught by the date comparison, so the feed can disagree with a status-filtered report. This is a pre-existing data-integrity question, not introduced here.
5. **`client_service_requests` carry no due date/SLA and `maintenance_tickets.slaDueAt` is never written** — both are schema gaps upstream of the feed; the estate bucket path surfaces stale tickets (>24h) which covers the operational need without inventing a clock.
6. **`tests/preview/estateOperationsRender.test.tsx` is time-of-run sensitive.** Observed failing once at 00:48 UTC on a clean tree ("2 of 5 done" weekly-cadence assertion) and passing on the identical clean tree at 01:14 and inside the final full run — the cadence period boundary crosses during that window. Pre-existing, not caused by this round; worth a pinned-clock fix in a test round.

---

## 7. Risks and rollback

| Risk | Mitigation |
| --- | --- |
| Behaviour change: `overdueTasksCount` becomes role-scoped | Intended fix for D1/D4. Rollback: pass the unfiltered array again. |
| New Convex subscriptions on the dashboard (insights, estate overview) | Both queries are `'skip'`-guarded and already used elsewhere; Convex dedupes identical subscriptions. Rollback: remove the two `useQuery` calls. |
| Assistant tool returns too much context | Hard cap of 12 items, compact projection, no document bodies. |
| Prompt/identity drift | No new assistant, no new persona, no prompt rewrite; the tool description is the only prompt surface. ADR-0007 untouched. |
| Tenant isolation | No new server read. Insights and estate overview are already `requireStaffCaller` + firm-bound. |

---

## 8. Evidence recorded at delivery

Run on the delivered tree (`e7d783a6` and its phase predecessors, each rebased onto the concurrent DraftPro rounds):

| Gate | Command | Result |
| --- | --- | --- |
| App typecheck | `npx tsc --noEmit` | 0 errors |
| Backend typecheck | `npx tsc --noEmit -p convex` | 0 errors |
| Unit + preview suites | `npx vitest run` | 374 files passed, 1 skipped · 7,201 tests passed, 1 skipped |
| New unit tests | `vitest run tests/unit/{taskDeadline,workloadScope,attentionCentre,attentionAssistantTool}.test.ts` | 50/50 passed |
| Lint (changed files) | `npx eslint src/components/Dashboard.tsx src/components/dashboard/AttentionCentre.tsx src/components/aloa/AloaChat.tsx src/services/geminiService.ts tests/unit/attentionAssistantTool.test.ts` | clean |
| UI primitives ratchet | `node scripts/check-ui-primitives.mjs` | held — 2121/2121 (no raw element added) |
| Design-token gate | `node scripts/check-design-tokens.mjs` | green — gray=0, hard gate passes |
| Sole-writer guard | `node scripts/checkProceedingsWriters.mjs` | green — attention feed registered as a reader |
| Agent system suite | `npm run test:agent-system` | 153/153 passed |
| Agent system check | `npm run check:agent-system` | 76/76 passed |
| Push | `git push origin main` | `520988d5`, `3480be79`, `e7d783a6` all landed on `origin/main` |

**Not done by design:** no schema change, no dependency change, no production deploy (the CI `Tests` workflow gates each push; deploy follows the repo's own promote process), no new prompt-file edits, no weakening or deletion of any existing test.

---

## 9. Addendum — the accordion (owner brief, same day: "the needs attention section should be a accordion otherwise it becomes a little too unwieldy")

The flat feed failed exactly as the owner predicted: a firm working several
lanes scrolls past every row. The section is now an ACCORDION:

- `groupAttentionItems` (pure, in the same model) groups the feed one group
  per kind, in the documented ladder order; each group carries its WORST
  urgency for the header dot and count badge;
- the component renders `ui/CollapsibleAccordion` (type="multiple", the most
  urgent group open by default, every other group one click away);
- each group shows its first 8 rows plus an honest "…and N more" line — no
  fake pagination, no silent truncation;
- the row design (urgency bar, dot, title + due label, detail,
  recommendedAction, sibling Dismiss for insights) is unchanged, and the
  props contract with the dashboard is unchanged;
- **duplicate insight headlines now collapse at the model level** (case and
  whitespace folded, newest wins): the owner's screenshot showed the same
  "Past Event: Appeal — Chinedu & Sons — Hearing" advice three times because
  later scans regenerate rows with new ids; three identical headlines are one
  obligation wearing three ids.

Evidence: `npx vitest run` — 384 files / 7,296 tests (1 skipped by design),
0 failures; `npx tsc --noEmit` 0 errors; eslint clean on changed files;
UI-primitives ratchet held at 2121; design-token gate green (this change also
repairs the one `rounded-xl` the concurrent DraftPro caption panel had added
on main — the ratchet only ever moves down); proceedings sole-writer guard
green (unchanged — the accordion touches no guarded field).

---

## 10. Addendum 2 — "closed ALWAYS on start up" (owner refinement, same day)

The owner re-tested and corrected the first accordion round: the section must
start **closed on every load** — "all we have is the heading then the user can
click on the accordion to expand it". The first round had auto-opened the most
urgent lane, which still spent screen space the owner asked to keep.

Change (component only; model, props contract and row design unchanged):

- the section itself is now the outer accordion (`type="single"`,
  `defaultValue` empty): on startup the ONLY thing rendered is the heading row
  as the trigger — bell icon, "Needs attention", a total count badge, the
  summary line ("N need action · M approaching" / "N upcoming in your scope")
  and the "includes insights" marker; one click expands the grouped feed;
- the bell chip and the badge tone now follow the worst urgency
  (danger/warning/info/neutral) so a collapsed section still communicates
  severity without spending rows;
- inside, the lane accordion keeps its behaviour: most urgent lane open on
  expand, every other lane one click away, honest "…and N more" lines;
- no auto-open, ever — not even for critical items. Urgency is carried by
  colour, badge tone and the summary text, not by screen space.

`tests/preview/attentionCentreRender.test.tsx` pins the brief: with a
single-lane feed the section trigger must render `aria-expanded="false"` on
first paint (only the section trigger can be false — the one inner lane is
open-on-expand), content stays `aria-hidden` until expanded, the collapsed
heading still carries title + count + summary, and an empty workspace keeps
the plain "Nothing needs your attention" card with no accordion at all.

**Delivery note (why the owner saw nothing):** push to `main` auto-deploys
STAGING only; production changes exclusively via the deliberate
`Deploy to Production (promote)` workflow (quality gate on the promoted commit
→ Vercel prod + Convex prod + Cloudflare mirror → live verification). The
`VersionRefreshBanner` toast only fires once a promoted deploy rewrites
`version.json`'s `buildTimestamp` — an un-promoted push cannot produce it. The
earlier work therefore never reached the production surface the owner tests
on; after this refinement landed on `main`, the promote workflow was
dispatched so the owner's next load shows the refresh toast and the collapsed
section.

**Promote outcome (run 50718630824, completed success ~03:14 UTC):** quality
gate green on `55b0f876` (Convex + app typecheck, identity audit, UI-primitives
ratchet, full unit suite); Convex prod deployed; Vercel prod deployed and
verified — `[0s] status=healthy sha=55b0f876 (expecting 55b0f876)`; direct
Convex probe green. Independent re-probe of
`https://practice-pro-vega.vercel.app/version.json` returns
`sha 55b0f876, builtAt 2026-12-21T03:10:09Z, status healthy` — production
serves the closed-on-startup accordion, so the owner's next load raises the
refresh toast and, after refresh, renders the collapsed section.

**Cloudflare mirror — skipped, root-caused (owner action required):** the
mirror job is best-effort by design (Round 20: a broken mirror must not red-X
a promote whose primary is verified). Its token check ran both probes and
both failed — `user/tokens/verify → {"code":1000,"message":"Invalid API
Token"}` and account probe → `{"code":9109,"message":"Invalid access
token"}` — so the deploy steps were skipped with the restore steps written to
the run summary, and the job stayed green. The secret was last updated
2026-09-12 and the mirror's last successful deploy is 2026-09-18
(`04d798b3`); the token has since expired. Only the owner can fix this
(no credential exists in any environment this repo's automation can reach):
rotate `CLOUDFLARE_API_TOKEN` (dash.cloudflare.com → My Profile → API Tokens
→ template "Edit Cloudflare Workers", scoped to `CLOUDFLARE_ACCOUNT_ID`),
update the GitHub secret, re-run the promote — the verify step then enforces
the sha match. Until then the primary (Vercel) is the only live production
surface, which the run summary records.

Evidence: `npx vitest run` — 385 files / 7,298 tests (1 skipped by design),
0 failures (incl. the 3 new render tests and the 8 assistant-tool tests);
`npx tsc --noEmit` 0 errors; eslint clean on changed files; UI-primitives
ratchet held at 2121 (the outer accordion is built from `ui/CollapsibleAccordion`
— no raw element added); design-token gate green; proceedings sole-writer
guard green.
