# PracticePro Workflow Intelligence & Orchestration — Consolidated Final Report

**Branch:** `feat/workflow-intelligence` (4 rounds, 4 commits, +3,172/−167 lines across 31 files)
**Date:** 2026-12-17 · **Execution:** single continuous pass — audit → architecture → 4 implementation rounds, gates after every round
**Verification:** `tsc` 0 errors · vitest **6,080 passed + 1 skipped** (324 files; baseline 5,996 → **+84 new tests**) · `npm run lint` full gate chain green (incl. ui-primitives ratchet **2145→2145**, design tokens, partiesWriters/applicationWriters/courtOrderWriters/feeWriters sole-writer guards) · production `npm run build` green

---

## 1. Executive findings & gap matrix

The audit (five deep passes A–E) found **four workflow systems that share almost nothing**, one honest-but-incomplete rule action, several never-wired lifecycle transitions, three conflicting "stalled matter" definitions, and a set of dead schema fields. Classification key: **1** operational · **2** implemented-but-incomplete · **3** implemented-but-disconnected · **4** UI-only · **5** backend-only · **6** duplicated · **7** missing.

| # | Capability | Evidence (file — function/table) | Class | Disposition this pass |
|---|---|---|---|---|
| 1 | Matter lifecycle (close/reopen/archive/restore) | `convex/matterLifecycle.ts` — `closeMatter`/`reopenMatter`/`archiveMatter`/`restoreMatter`; `matterStageHistory` (schema.ts:4256) | 1 | Preserved; **now emits workflow events** (R1) |
| 2 | Status transition enforcement | `matterLifecycle.ts` — `MATTER_TRANSITIONS`/`validateMatterStatusTransition` | 1 | Preserved as-is |
| 3 | Stage-transition enforcement | `myFunctions.updateItem` — only `validateMatterStage` shape check; firm vocabulary never consulted server-side | 2 | Stage-entry orchestration now consumes the firm's own workflow (R1); full stage-graph enforcement intentionally **not** imposed (firms may legitimately skip) |
| 4 | Firm workflow authoring | `workflows` table (schema.ts:607), `WorkflowForm.tsx`, `WorkflowBuilderView.tsx`, `practiceProfileLibrary.ts` | **4 (UI-only)** | **Closed** — `convex/matterOrchestration.ts` consumes it server-side (R1) |
| 5 | Atrium automation engine (rent/service-charge/lease ladders) | `convex/automationEngine.ts` — `runAutomationEngine` cron 06:30, `automation_workflows` table, `automation_dispatch_log` ledger | 1 | Preserved untouched (single-orchestration-point directive) |
| 6 | Automation Studio rule engine | `convex/automationRules.ts` — `dispatchRulesForEvent`, `runRuleEngineSweep` cron 06:45, `automationRules` table | 1, incomplete | **Extended**: +7 lifecycle triggers (R2); `generate_document` completed (R2); error reporting upgraded (R2) |
| 7 | `generate_document` action | `automationRules.ts` — `outcomes.push("skipped_unsupported")`; UI `AutomationSettings.tsx:234` | **2 (configured, never executed)** | **Closed** — `convex/automationDocuments.ts` runs the existing DraftPro blueprint engine, review-gated (R2) |
| 8 | Estate cadence | `estateOperations.ts`/`estate_cadence_*` tables | 1 | Preserved untouched |
| 9 | Lead → matter conversion | `useMatters.handleActivateLead` created contact+matter then **deleted the lead**; `leads.convertedMatterId` zero writers; `leads_pipeline.convertedTenantId` zero writers | **7 (missing first-class path)** | **Closed** — `convex/leadConversion.ts` atomic conversion (R1); Atrium leasing funnel left as-is |
| 10 | Matter → Tasks at stage entry | Board drag opens StageChecklistForm (manual); `suggestions[stage].checklistTemplateIds` had **no writer** | 2/3 | Kickoff + stage-entry generation from the firm blueprint (R1); ledger-gated |
| 11 | Matter → Calendar | `proceedings.recordProceeding` syncs events (operational) but **bypassed** the `event_created` hook | 3 | **Fixed** — proceedings emit through the backbone (R1) |
| 12 | Matter → Billing milestones | `fee_entries.billingTiming` pre/post-appearance never acted on; nothing stage-driven | 3 | `invoice_issued` event emitted from `createItem('invoices')` (R2); rules can now react; **no autonomous billing decisions** (deterministic boundary) |
| 13 | Task completion → anything | `updateTaskStatus`/`updateTask`/`updateItem('tasks')` fired nothing | 7 | **Closed** — `task_completed` event on all three paths via shared `emitTaskCompletedIfClosed` (R1) |
| 14 | Tenancy transitions → anything | `tenancyLifecycle.allocateTenant/renewTenancy/endTenancy` wrote only the property timeline | 3 | **Closed** — `tenancy_allocated/renewed/ended` events (R1) |
| 15 | Deadline scanners (court/event/order/review) | `proactive.sendCourtReminders/sendEventReminders/sendOrderDeadlineReminders/sendReviewReminders` crons 06:00–06:20, `reminderLogs` dedup | 1 | Preserved untouched |
| 16 | Stalled-matter detection | `proactive.detectAnomalies` (30d, docs+notes only) vs `getBriefingData` (**14d**) vs `CaseManagementReports` (30d richer) vs `FocusMatterWidget` (21d) | **6 (three definitions)** | **Unified** — `STALLED_MATTER_DAYS=30` one definition server-side (R3); client widgets pinned by parity test |
| 17 | Lease-expiry scanning | `proactive.scanPropertyPortfolio` (60/30/expired) **and** `myFunctions.scanLeaseExpiries` (90/60/30+expired) — two ladders | **6** | **Unified** — `LEASE_EXPIRY_WINDOW_DAYS` one ladder, channels stay distinct (R3) |
| 18 | Task-overdue notifications | `scanDeadlines` (6h) + `scanTaskHalfwayReminders` (30min) — independent dedup, double bell | **6** | **Unified** — shared `taskOverdueNotificationLink` check-before-insert (R3) |
| 19 | Deadline notification recipients | `scanDeadlines` notified ghost `task.assignedTo` (no writers); tasks cap `take(100)` | 2 | **Fixed** — real `assignedUsers`/creator/owner fan-out; cap 500 (R2) |
| 20 | Morning briefing | `proactive.generateMorningBriefing` (AI) — insight leg worked; **chat copy orphaned** (userId `proactive_engine` could never pass the ownership gate in `getAloaConversations`) | 3 | **Fixed** — orphaned write removed; insight leg is the surface (R3) |
| 21 | Insight snooze | AloaChat "Remind me later" = fake (dismiss + toast, never re-armed) | 2 | **Closed** — real `snoozedUntil` re-arm (R3) |
| 22 | Property insight navigation | `entityType:'property'` insights had `navTarget=null` | 2 | **Fixed** — property → propertyDetail (R3) |
| 23 | Workflow execution history | Nothing bound rule firings + lifecycle transitions in one place | 7 | **Closed** — `workflow_events` ledger + `WorkflowTimeline` in Automation Studio (R1/R3) |
| 24 | Per-matter watch/monitor | NOT FOUND anywhere | 7 | Intentionally **not built** (§2) |
| 25 | Portal task surfacing | `tasks.isSharedWithPortal` written (`TaskForm`, `useTasks`) but no portal reader (`completePortalTask` deliberately deleted earlier) | 3 | Share-field drift fixed (`isSharedWithClient`→`isSharedWithPortal`, R2); portal reader intentionally **not rebuilt** (§2) |
| 26 | Dead data paths | `matters.trustBalance` (no writer), `properties.automationSettings.autoRentDemand` (no writer, honest note kept), `suggestions[stage].checklistTemplateIds` (no writer) | 6 | Documented; stage-template binding consumption made real via orchestration (R1) |
| 27 | AI agents (12 registered) | `agentDirectory`/`agentExecution` + `src/agent-system` 4-layer system | 1 | Preserved; two boundary gaps closed (R4) |
| 28 | Per-firm agent switch | `agentDirectory.setAgentStatusForFirm` was **advisory** — `runDraftingPipeline` never checked status | 2 | **Fixed** — enforced in `loadPipelineInputs` (R4) |
| 29 | AI matter-status actions | `quickActionPolicy` let the model flip matter status directly (legal-file decision) | 2 | **Fixed** — matters confirm-first (R4) |
| 30 | Knowledge system → chat | `knowledgeSystem.getAgentKnowledge` consumed only by the server pipeline; ALOA/ARIA chat never read it | 3 | **Closed** — `knowledgeContext` injected into chat system instructions (R4) |
| 31 | Workflow context for agents | Agents saw dashboard snapshots but no lifecycle story | 3 | **Closed** — `get_workflow_history` read-only tool (R4) |
| 32 | Rule-engine failure visibility | Sweep/action failures console.warn-only ("error (see console)" with nothing to see) | 2 | **Fixed** — `logError` → `error_events` → ALOA X watchdog (R2) |
| 33 | Dead-but-armed writers/drift | `DataProvider.handleAddWorkflowSubCategory` array-vs-Record; `isSharedWithClient` on tasks | 6 | **Fixed** (R2) |
| 34 | `property_*` trigger enum | `src/types.ts:633` kept 4 dead literals | 6 | Quarantined as legacy; 8 new executable triggers added (R2) |

## 2. Existing architecture inventory — what was intentionally NOT rebuilt

**Preserved untouched (operational, single source of truth):** the Atrium automation engine (`automationEngine.ts` + `automation_workflows` + 06:30 cron); the five-minute `scheduled_messages` dispatcher (`portals.processScheduledMessages` — atomic claim, stale reclaim, dispatch-time opt-out); provider cores (`communications.sendEmailCore` Brevo / `sendWhatsAppCore` Meta→Chakra with template retry, quota, 24h window); the proactive reminder family (court/event/order/review crons + `reminderLogs` dedup + `legalCourtReminderLogic` day-math); the matter status machine + `matterStageHistory`; contact identity (`contactIntegrity.mergeContacts`); the payment-proof suppression hooks; estate cadence; the agent-system 4-layer stack (folders A–F, authority ranks, QC profiles, drafting pipeline); the ALOA X watchdog; all notification channels.

**Deliberately not rebuilt (with reasons):**
- **No second scheduler.** The event backbone uses the existing patterns: same-transaction plain helpers (like every existing hook) and `ctx.scheduler.runAfter(0, …)` (the sanctioned fire-and-forget used 30+ times). The `scheduled_messages` dispatcher remains the only message queue.
- **No generic workflow-graph abstraction.** Stage transitions stay free-form (firms legitimately skip); orchestration only ever executes what the firm itself authored in `workflows`.
- **No second agent framework.** `generate_document` reuses the exact server blueprint machinery (`convex/agentExecution.ts` path) via a shared import — one engine, one prompt contract, one validator.
- **No per-matter watch/monitor** (audit gap #24): the review-reminder + stalled-detector pair covers the need; a watch feature is a product decision requiring its own UI pass.
- **No portal task reader** (audit gap #25): `completePortalTask` was deliberately deleted as a zero-caller orphan; re-exposing internal tasks to clients needs an owner product call.
- **No autonomous billing** (audit gap #12): `invoice_issued` is an event; money math stays exclusively in the `invoiceFinancials`/`retainerBilling` contracts with lawyer approval (V-FIN-3 preserved).
- **SMS channel** stays honest-stubbed (no provider credentials); the failure is visible (ledger + error event) rather than silent.

## 3. Current vs target workflow & cross-module integration map

```
                       ┌────────────────────────────────────────────────────────┐
                       │  convex/workflowEvents.ts — the event backbone         │
                       │  WORKFLOW_EVENT_TYPES (15) → workflow_events ledger    │
                       │  dispatchWorkflowEvent: record → rules → orchestration │
                       └────▲──────────────▲──────────────▲──────────────▲──────┘
   EMISSION SITES (all      │              │              │              │
   same-transaction,        │              │              │              │
   non-blocking)            │              │              │              │
   myFunctions.createItem ──┘ (matter/lead/event/document/invoice)
   myFunctions.updateItem ──── (matter_stage_change, task_completed)
   myFunctions.updateTaskStatus/updateTask ── (task_completed)
   matterLifecycle.close/reopen/archive/restore ── (4 status events)
   proceedings.recordProceeding ── (event_created — bypass fixed)
   tenancyLifecycle.allocate/renew/end ── (3 tenancy events)
   portals.sendPortalMessage ── (document_uploaded client_portal)
   leadConversion.convertLeadToMatter ── (lead_converted + matter_created)
                       │
        ┌──────────────┼──────────────────────────┐
        ▼              ▼                          ▼
  automationRules   matterOrchestration      workflow_events (ledger)
  (16 triggers)     (blueprint task gen)     → WorkflowTimeline UI
  → create_task     kickoff + stage entry    → get_workflow_history (ALOA/ARIA)
  → send_email/wh   from firm workflows      → future analytics
  → generate_doc    (workflows table now
    (automationDocuments,  server-consumed)
     review-gated)
```

**Before → after per seam:** Lead→Matter: deleted-row copy work → atomic conversion with audit chain. Stage→Tasks: manual prompt-only → firm-blueprint generation. Stage→Rules: 1 trigger → 3 (stage/closed/reopened) + completed/converted/issued/tenancy. Task completion: silent → event + trigger. Tenancy: silent → events + triggers. Proceedings calendar: hook bypass → wired. Billing: silent → `invoice_issued` event. Proactive: 3 stall definitions/2 lease ladders/double-bell → one of each.

## 4. Automation capability matrix

| Trigger (16 executable) | Fires from | Actions working end-to-end |
|---|---|---|
| matter_created | createItem, leadConversion | create_task ✓ · send_email ✓ · send_whatsapp ✓ · generate_document ✓ (NEW) · **+ blueprint starter tasks** (NEW) |
| matter_stage_change | updateItem | all four ✓ · **+ stage-entry checklist/tasks** (NEW) |
| matter_closed / matter_reopened | matterLifecycle | all four ✓ (NEW) |
| task_overdue | sweep 06:45 | all four ✓ (pre-existing) |
| task_completed | 3 completion paths | all four ✓ (NEW) |
| lead_created | createItem | all four ✓ (pre-existing) |
| lead_converted | leadConversion | all four ✓ (NEW) |
| event_created | createItem, **proceedings (NEW)**, portals | all four ✓ |
| document_uploaded | createItem, portals | all four ✓ (pre-existing) |
| invoice_overdue | sweep 06:45 | all four ✓ (pre-existing) |
| invoice_issued | createItem('invoices') | all four ✓ (NEW) |
| client_onboarding_incomplete | sweep 06:45 | all four ✓ (pre-existing) |
| tenancy_allocated / renewed / ended | tenancyLifecycle | all four ✓ (NEW) |
| ~~generate_document~~ | — | was `skipped_unsupported` → **real**: DraftPro blueprint draft + review gate + team notification (NEW) |

**Idempotency matrix (every new path):** rules — `automation_dispatch_log` `rule:<id>`/`once` (unchanged) · orchestration — same ledger `orchestration`/`stage:<name>`/`once` + `tasks.by_idempotencyKey` · event ledger — `workflow_events.by_firm_dedup` day-keyed · document generation — `once:doc` ledger row · notification dedup — shared `taskOverdueNotificationLink` link equality check.

## 5. Security, tenancy, idempotency & reliability safeguards

**Preserved:** bearer-session-only auth on every new surface (`requireFirmUser`/`requireStaffCaller` + `assertSameFirm` — `getWorkflowEvents`, `dismissInsight`, portal paths untouched); Convex data contracts (all schema changes additive: new `workflow_events` table, optional `snoozedUntil`); financial integrity (zero money math touched; `invoice_issued` carries a snapshot, no writer); audit trails (firmActivity unchanged, `workflow_events` adds orchestration provenance, generation ledger rows carry rule/document ids); product boundaries (Atrium engine untouched; Komplete shares via existing tables).

**Added:** firm isolation on the new ledger query (staff-gated, index-scoped); the AI approval boundary (matter status = legal decision → human Confirm; archive via audited mutation); enforced per-firm agent switches; error_events capture on every previously console-only failure; self-loop guards (automation-created tasks emit no `task_completed`); bounded reads everywhere (500-cap tasks scan, 200-limit lead/contact lookups, 200-event ledger reads); generation output is a review-gated DRAFT (`isSharedWithClient:false`, `requiresReview`) — the model fills prose slots but never sends, files, or shares anything.

## 6. Implementation rounds & exact files

**Round 1 — connect existing modules (`68683d81`)**
New: `convex/workflowEvents.ts`, `convex/matterOrchestration.ts`, `convex/leadConversion.ts`, `tests/unit/workflowEvents.test.ts`, `tests/unit/matterOrchestration.test.ts`, `tests/unit/leadConversion.test.ts`. Modified: `convex/schema.ts` (`workflow_events`, `snoozedUntil`), `convex/myFunctions.ts`, `convex/matterLifecycle.ts`, `convex/proceedings.ts`, `convex/tenancyLifecycle.ts`, `convex/portals.ts`, `convex/_generated/api.d.ts`, `src/hooks/useMatters.ts`, `tests/unit/automationRules.test.ts`.

**Round 2 — triggers & actions (`56d4569c`)**
New: `convex/automationDocuments.ts`. Modified: `convex/automationRules.ts` (+7 triggers, generate_document scheduling, logError), `convex/proactive.ts` (fan-out, cap), `convex/myFunctions.ts` (invoice_issued), `src/types.ts`, `src/components/settings/AutomationSettings.tsx`, `src/contexts/DataProvider.tsx`, `src/hooks/useTasks.ts`, `convex/partiesWriters.allowlist.json`, `tests/unit/automationRules.test.ts`.

**Round 3 — unification & history (`16212b27`)**
New: `tests/unit/stalledMatterParity.test.ts`. Modified: `convex/proactive.ts` (STALLED_MATTER_DAYS, LEASE_EXPIRY_WINDOW_DAYS, taskOverdueNotificationLink, snooze, orphan removal), `convex/myFunctions.ts` (shared dedup, lease ladder), `convex/matterLifecycle.ts` (stageDurationStats), `src/components/aloa/AloaChat.tsx` (real snooze, property nav), `src/components/settings/AutomationSettings.tsx` (WorkflowTimeline).

**Round 4 — ALOA/ARIA & approvals (`f7977e40`)**
New: `tests/unit/workflowApprovalBoundary.test.ts`. Modified: `src/utils/quickActionPolicy.ts`, `src/utils/intentGate.ts` (read-only tool excluded), `src/services/geminiService.ts` (tool + knowledgeContext), `src/components/aloa/AloaChat.tsx` (handler, knowledge fetch, audited archive), `convex/agentExecution.ts` (status enforcement), `tests/unit/roundGWave2.test.ts`, `tests/unit/partiesMigration.test.ts` (register counts), `convex/partiesWriters.allowlist.json`.

## 7. Verification results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` (repo) | **0 errors** (every round) |
| `npx vitest run` | **6,080 passed · 1 skipped** · 324 files (baseline 5,996+1 → **+84 tests**, 6 new suites) |
| `npm run lint` | **exit 0** — all 7 writer guards green, partiesWriters now 16 files registered |
| ui-primitives ratchet | **2145 → 2145** (new picker built on `ui/Select`) |
| design-token gate | green |
| `npm run build` | **green** (vite production build) |

**Known limitations (honest):** stage-graph ordering is still not server-enforced (firms may skip stages by design); blueprint stage-generation reads only the `default` workflow of the matter's type (sub-category-scoped blueprints are consumed only when the stored shape carries per-stage buckets); `generate_document` supports registry-backed types (retainer/engagement letter, official letter, demand letter — NDA is an honest `skipped_unsupported_template`); the AI/deterministic boundary means the briefing and prose fills remain AI *text* only — every deadline, transition and financial figure is deterministic code; physical-device verification of the new Studio timeline remains with the owner's device pass (same caveat as the DraftPro report).
