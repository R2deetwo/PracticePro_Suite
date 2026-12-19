# PracticePro Suite — Agent & Knowledge System: Audit and Redevelopment (Phases 0–6)

Status: Phases 0–6 implemented on top of current `origin/main` (commit series in `download/`); Phase 7 (production deployment) **not** executed — it requires explicit authorisation per the brief.
Date: 2026-12-17 · Repo: `R2deetwo/PracticePro_Suite`

> **Audit correction (important).** The first audit pass ran against a local checkout that was 1,849 commits behind `origin/main`. Re-auditing against the current tree changed three facts, and the implementation was adjusted before delivery: (1) the DraftPro AST engine (`src/legal/drafting/blueprint.ts`, `hydrate.ts`, `types.ts` with `DraftBlueprint` / `HydratedDraftContext` / `DocumentAST`, `assemble.ts`, `astToHtml.ts`, `authorityLibrary.ts`) **does exist** — the pipeline now uses it; (2) five dead agents were retired upstream (`DraftingAgent.ts`, `NigerianTaxComplianceAgent.ts`, …) and tax compliance is now a server-side engine (`convex/taxComplianceEngine.ts`); (3) models are centralised (`convex/aiModels.ts`: `QUALITY_MODEL = gemini-2.5-flash`, `BACKGROUND_MODEL = gemini-3.5-flash-lite`; 1.5/2.0-flash are retired).

---

## 1. Phase 0 — Audit of the actual implementation (read-only)

### 1.1 What exists (verified by reading the code)

| Layer in brief | What the repo actually had | Gap |
|---|---|---|
| Agent Directory | None. 11 agent files under `src/agents/` plus the server-side Proactive Engine (`convex/proactive.ts`). No registry, no per-agent config, no status control. | **Missing** |
| Knowledge & Folder System | Prompt assets in `ai/prompts/` (7 markdown files, ICM pattern, loaded by `src/constants/loadPrompts.ts`); `memories` (firm-scoped 768-dim vector store), `statutes` (module-scoped legal corpus with embeddings), `researchSources` (per notebook), `aloa_documents` (ALOA-X library). No folders, no source-authority model, no jurisdiction tagging on items, no conflict detection. | **Missing** |
| Execution Engine | Client-side prompt assembly (`AgencyHub.getSystemInstruction`) calling Gemini directly from the browser with the firm/user key. `convex/ai.ts` has a secure Gemini proxy (`generateContent`). `convex/drafting.ts` holds one hard-coded template (rent demand). No pipeline, no classification, no planning stage. | **Missing** |
| Quality & Verification | Prompt-only quality bar (`DRAFT_QUALITY_BAR`), litigation skeletons (`litigationSkeletons.ts`), RPC summary review (`RpcGuidanceAgent.ts`), inline RPC guardian inside ALDIA. No post-generation checks, no evaluations, no scores. | **Missing** |
| Continuous Improvement | `user_feedback` (firm feedback inbox with replies/status) and `aloaMessages` (chat trace with model/tool calls). No link between feedback, quality and changes; no proposals, versioning or regression testing. | **Partial (reused)** |
| DraftPro integration assumed by brief | **Exists upstream:** `src/legal/drafting/` — `blueprint.ts` (document selection), `hydrate.ts` (matter/firm facts with provenance), `types.ts` (`DraftBlueprint`, `HydratedDraftContext`, `DocumentAST`, `DraftBundle`), `documentTypes.ts` (47 document types), `assemble.ts` (templates → AST, bounded prose slots, fill validation), `astToHtml.ts`, `authorityLibrary.ts` (citation scrubbing). Generation: `streamDraft` free-prose path plus the slot-fill path. | **Present — reused** |

### 1.2 Agent inventory (12 agents, all pointing at real files)

| Agent | Product | Purpose | Folder assignments (before → after) | Instructions (actual source) | Knowledge actually used | Tools | Output | Weaknesses found | Recommendation |
|---|---|---|---|---|---|---|---|---|---|
| `aloa` | Vega | Legal practice assistant / orchestrator | none → A, B, D, E | `src/agents/AgencyHub.ts` + `ai/prompts/01`, `03a` | firm RAG snippets (unlabelled), ALOA-X library, app state | app state, RAG, `start_drafting` | chat + actions | monolithic prompt concatenation (injection surface); snippets carry no authority/jurisdiction/conflict; `05-precision-protocol.md` and `03-identity-guardrail.md` orphaned (live text duplicated in TS) | route knowledge through folders; inject one hydrated context |
| `aria` | Atrium | Property management assistant | none → A, B, C, D | `src/agents/PropertyManagementAgent.ts` + `ai/prompts/02`, `03b` | same as ALOA | app state, RAG, forms | chat + actions | same injection surface; raw JSON property context; no state tenancy-law awareness | assign Atrium folders; sanitised knowledge only |
| `drafting` | Komplete | DraftPro AST engine: blueprint → hydrate → templates → bounded prose slots → validated fills → assembled HTML; plus free-prose `streamDraft` | none → C, D, E | `src/legal/drafting/blueprint.ts` (+ `hydrate.ts`, `assemble.ts`, `types.ts`) | caller-supplied authority library only | Gemini (AI_CONFIG default) | HTML document | no folder knowledge before slot fills; slot-level validation only, no per-category QC; free-prose path bypasses the AST; client-side, no ledger | feed slot fills with folder knowledge; QC the assembled HTML; record executions |
| `tax_compliance` | Vega | Server-side tax workspace/preflight/rules/obligations (rule-based) | none → B, D | `convex/taxComplianceEngine.ts` | rules in code | none (rule-based) | tax workspace | not grounded in an approvable tax knowledge folder; no execution ledger | back with a tax knowledge folder; record outputs |
| `research` | Vega | Notebook source analysis with citations | none → B | `src/agents/ResearchAgent.ts` | notebook sources only | Gemini text/PDF | analysis + citations | sources not authority-ranked or jurisdiction-tagged; citation support unverified | tag sources; surface conflicts |
| `rpc_guidance` | Vega | RPC ethics review of AI summaries | none → B, F | `src/agents/RpcGuidanceAgent.ts` | none | Gemini 2.5-flash JSON | status + commentary | summaries only; duplicated inline in ALDIA; reviews not persisted | make it a quality-layer stage that persists |
| `jurisdiction` | Vega | FHC vs State High Court recommendation | none → B | `src/agents/NigerianLegalJurisdictionAgent.ts` | prompt text only (s. 251 cited from memory) | AI_CONFIG default (gemini-2.5-flash) JSON | analysis | binary outcome; no knowledge grounding | ground in a jurisdiction folder |
| `scale_of_charges` | Vega | Remuneration Order 2023 applicability | none → B | `src/agents/ScaleOfChargesAgent.ts` | prompt text only | Gemini 2.5-flash JSON | analysis | scale bands not retrieved; results not persisted | store the Order as legislation |
| `data_protection` | All | NDPA PII scan + redaction | none → B | `src/agents/DataProtectionAgent.ts` | none | Gemini 2.5-flash JSON | PII analysis | PII logic duplicated (aiUtils, ALDIA); not persisted for accountability | persist as evaluations; one detector |
| `ingestion` | Vega | Matter metadata from uploaded files | none → B | `src/agents/IngestionAgent.ts` | uploaded text | AI_CONFIG default (gemini-2.5-flash) JSON | matter metadata | untrusted text sent without instruction/data separation; no confidence flag | sanitise extracted text |
| `aldia` | Komplete | Document intelligence (analyst + risk + privacy + RPC) | none → B, F | `src/agents/AdvancedLegalDocumentIntelligenceAgent.ts` | document content | AI_CONFIG default (gemini-2.5-flash) JSON | report | no reference-data directive; second inline RPC copy; risk scores without persisted rubric | sanitise, reuse RPC agent, persist |
| `proactive_engine` | All | Deadline scanner, anomaly detector, briefing | none → D | `convex/proactive.ts` | firm data | rules + BACKGROUND_MODEL (gemini-3.5-flash-lite) briefing | insights | not registered; not linked to executions | register as executions |

### 1.3 Architecture as found

```mermaid
flowchart LR
  UI[DraftPro / AloaChat / Research Studio] --> SH[AgencyHub.getSystemInstruction\nidentity + guardrail + RAG + dashboard + protocol]
  SH --> G1[(Gemini REST — browser, firm/user key)]
  A2[Specialist agents\nsrc/agents/*.ts] --> G1
  G1 --> QC[Prompt-only quality bar\nno post-generation checks]
  Mem[(memories — vectors)] --> SH
  Stat[(statutes — legal repo)] -. not wired to agents .-> SH
  Conv[convex/ai.generateContent\nproxy] -. used by some paths .-> G1
  FB[(user_feedback)] -. no link to quality .-> QC
```

Findings that drove the design:
1. **Agents are prompt fragments, not services.** There is no server-side agent runtime; "orchestration" is string concatenation in `AgencyHub.ts`.
2. **Knowledge has no authority, jurisdiction or conflict model.** RAG snippets are injected verbatim.
3. **Reference data and instructions share one channel.** Document JSON, research sources and uploaded text enter the prompt without an instruction/data boundary.
4. **No quality gate after generation.** The quality bar is a prompt; nothing verifies output.
5. **Duplication:** RPC review (RpcGuidanceAgent vs inline in ALDIA); PII stripping (DataProtectionAgent, `aiUtils.stripPII`, ALDIA); precision protocol (`05-precision-protocol.md` vs `aloaPrompts.ts`); identity guardrail (`03-identity-guardrail.md` vs `03a/03b`); `streamDraft` exists in both `aiService.ts` and `geminiService.ts`.
6. **Models are centralised upstream** (`convex/aiModels.ts` + `AI_CONFIG`): quality tier gemini-2.5-flash, background tier gemini-3.5-flash-lite; 1.5/2.0-flash retired. The agent registry records the tier each agent uses.

### 1.4 Entity mapping (brief → existing schema)

| Brief entity | Existing table | Decision |
|---|---|---|
| Agent | none | new `agentDirectory` |
| Folder | none | new `knowledgeFolders` |
| Knowledge Item | `memories`/`statutes` hold content but not folder/authority semantics | new `knowledgeItems` (statutes remain the legal repo; items can cite them) |
| Agent-Folder Assignment | none | new `agentFolderAssignments` |
| Agent Execution | `aloaMessages` (chat only) | new `agentExecutions` (chat trace untouched) |
| Feedback | `user_feedback` | **reused** — optional `agentId`, `executionId`, `evaluationId`, `category` added |
| Improvement Proposal | none | new `improvementProposals` |
| Evaluation | none | new `agentEvaluations` |

---

## 2. Phase 1 — Foundation: agent directory, folder taxonomy, authority model

1. **Objective:** give every real agent an identity record and every piece of knowledge a home with metadata, without inventing agents.
2. **Scope:** schema tables `agentDirectory`, `knowledgeFolders`, `knowledgeItems`, `agentFolderAssignments`; `user_feedback` extension; default taxonomy; registry seed; Convex module `convex/agentDirectory.ts`.
3. **Baseline:** no directory, no folders (see Phase 0).
4. **Files:** `convex/schema.ts` (+7 tables, `user_feedback` +4 optional fields + `by_firm_agent` index), `src/agent-system/registry.ts`, `src/agent-system/folders.ts`, `src/agent-system/authority.ts`, `convex/agentDirectory.ts`, `convex/agentSystemShared.ts`, tests `authority.test.ts`, `folders.test.ts`, `registry.test.ts`.
5. **Data model:** folders carry `folderClass` (A–F), `product`, `jurisdiction`, `authorityFloor`, `inheritanceMode`, `parentId`; children inherit unless they override (`"inherit"` sentinel); in strict mode a child can only raise the floor. Items carry `authorityRank` 1–8, `jurisdiction` (`NG` | `NG-XX` | `all`), `status`, `version`, `supersedesItemId`, conflict pointers. Agents: `agentKey`, `product`, `instructionSource` (must exist — enforced by test), `executionMode`, `model`, `auditWeaknesses`, `recommendation`.
6. **Functions (7):** `seedAgentDirectory` (admin, idempotent: registry + taxonomy + default assignments), `listAgents`, `getAgent`, `setAgentStatusForFirm` (admin, per-tenant enable/disable), `listAgentAssignments`, `assignFolderToAgent` (admin), `unassignFolderFromAgent` (admin; system assignments protected).
7. **Security:** all reads/writes derive `firmId` from `requireFirmUser`; caller-supplied `firmId` is cross-checked and rejected on mismatch with a SECURITY ALERT log; system rows read-only for firms; admin mutations use `requireAdmin`.
8. **Gates:** `node --test` authority/folders/registry suites (23 tests), static check (`schema.* has by_firm index`, registry file existence).
9. **Deviations:** none material. Registry entries record audit facts rather than target-state design.
10. **Risks:** `schemaValidation` stays `false` (pre-existing repo decision), so schema conformance is enforced by code review + static gate, not by Convex.
11. **Rollback:** remove the seven tables and the `user_feedback` additions (additive fields — removing them needs no data migration); delete `convex/agentDirectory.ts`.
12. **Acceptance criteria:** folder classes A–F with metadata and inheritance ✔; agent directory of real agents ✔; tenant isolation ✔.
13. **Operations:** after deploy, an Admin opens *Settings → Agents & Knowledge → Initialise agent directory* (or calls `seedAgentDirectory`); idempotent, safe to re-run after registry changes.
14. **Next:** Phase 2 retrieval uses assignments as the least-privilege allow-list.
15. **Status:** implemented; not deployed (Phase 7 gate).

---

## 3. Phase 2 — Knowledge retrieval and folder governance

1. **Objective:** decide *what knowledge reaches a model* deterministically: authority-ranked, jurisdiction-filtered, conflict-aware and injection-hardened.
2. **Scope:** pure retrieval module, Convex knowledge module (folders CRUD, items with approval, versioning, rollback, conflicts, retrieval query, agent feedback).
3. **Baseline:** unlabelled RAG snippets (Phase 0).
4. **Files:** `src/agent-system/knowledgeContext.ts`, `convex/knowledgeSystem.ts`, test `knowledgeContext.test.ts`.
5. **Data model:** items are REFERENCE DATA; status `draft` → `approved` (admin) → `archived`; new content = new row `version+1` with `supersedesItemId`; conflicts stored as `conflictWithItemId`/`conflictNote` on both items.
6. **Functions (14):** `listFolders` (with resolved metadata + item counts), `createFolder`, `updateFolder`, `listKnowledgeItems`, `createKnowledgeItem` (validates against folder floor/product), `approveKnowledgeItem`, `createKnowledgeItemVersion`, `rollbackKnowledgeItem`, `archiveKnowledgeItem`, `recomputeConflicts`, `getAgentKnowledge` (retrieval: assignment allow-list → filters → ordering → budget → rendered block), `getKnowledgeDashboard`, `submitAgentFeedback` (writes `user_feedback`), `listAgentFeedback`.
7. **Retrieval rules (tested):** only approved items; product match (`all` or caller); jurisdiction (`NG`/`all` always; state code only if the firm practises there); optional authority floor; conflicts: lower rank wins, tie → most recent verification, tie → **manual review with both items kept**; ordering strongest-first; item/char budget truncates the tail. Sanitiser neutralises instruction-override, identity-override, jailbreak, fake system message, prompt exfiltration, role spoof, concealment and tag spoofing, and reports what it withheld.
8. **Gates:** `knowledgeContext.test.ts` (15 tests), static check (14 functions authenticate first).
9. **Deviations:** jurisdiction of an item defaults to its folder's resolved jurisdiction; firm jurisdictions come from `firms.defaultStateOfPractice` + `statesOfPractice` + `practiceJurisdictions`.
10. **Risks:** keyword topic-hint ranking is a relevance boost only; no vector retrieval is wired into folder selection yet (existing `memories` vectors remain available to ALOA chat).
11. **Rollback:** delete `knowledgeSystem.ts` + `knowledgeContext.ts`; tables are additive.
12. **Acceptance criteria:** source authority hierarchy ✔; conflicts explicitly identified ✔; Nigeria jurisdiction explicit (36 states + FCT) ✔; reference data never treated as instructions ✔; firm knowledge never shared across firms ✔.
13. **Operations:** knowledge is added via `createKnowledgeItem`; an Admin approves; conflicts recompute automatically on approval/rollback.
14. **Next:** Phase 3 consumes `getAgentKnowledge` output as the retrieval stage.
15. **Status:** implemented; not deployed.

---

## 4. Phase 3 — Execution engine: 7-stage drafting pipeline

1. **Objective:** one shared production pipeline for document drafting instead of per-agent engines.
2. **Scope:** pure orchestrator with injectable generation; server action that runs it end-to-end and records the execution.
3. **Baseline:** `streamDraft` one-shot generation; `convex/drafting.ts` single template.
4. **Files:** `src/agent-system/draftingPipeline.ts`, `src/agent-system/client.ts`, `convex/agentExecution.ts`, tests `draftingPipeline.test.ts`, `client.test.ts`.
5. **Data model:** `agentExecutions` (agent, type, status, category, model, input, `stages[]` with timing, output, `knowledgeItemIds`, `evaluationId`, error, matter link).
6. **Functions (7):** `runDraftingPipeline` (action), `startExecution`, `completeExecution`, `failExecution`, `listExecutions`, `getExecution`, `evaluateExecutionOutput` (re-run QC on a stored output).
7. **Pipeline (brief order, enforced by test):** task understanding (jurisdiction from matter → single-state firm → flagged missing) → classification (6 categories; court-process sub-types notice/motion/pleading/originating) → knowledge retrieval → planning (required sections + skeleton + placeholders + the DraftPro AST document type when recognised) → draft generation (injected; the server runs the AST engine path — blueprint → hydrate → prose-slot fill → `validateProseFill` → `assembleBundle` — when the type resolves, else free prose via the existing `convex/ai.generateContent` proxy with `getAloaProtocol` + `DRAFT_QUALITY_BAR` + `buildJurisdictionContextBlock`) → quality review → finalisation (fences/filler removed, bare text wrapped). A failed QC yields `requiresRevision` with findings — never a silent pass; a failed generation is attributed to its stage.
8. **Security:** instruction/data separation — the lawyer's instruction sits in `<draft_request>`; matter facts in `<matter_facts reference_data="true">` after sanitisation; knowledge in the sanitised `<reference_knowledge>` block; the protocol is the only authoritative instruction set. Matter access is firm-checked.
9. **Gates:** `draftingPipeline.test.ts` (13 tests incl. stage order, failure attribution, prompt separation, AST/blueprint path and prose fallback), `client.test.ts` (3).
10. **Deviations from the brief:** none on the integration — the pipeline reuses the existing `DraftBlueprint` / `HydratedDraftContext` / `DocumentAST` engine via injected adapters (`resolveDocumentType` → `resolveDocumentTypeByAlias`, `listBlueprintSlots` → `collectProseSlotSpecs`, `generateViaBlueprint` → `buildProseFillPrompt` → model → `validateProseFill` → `assembleBundle` → `bundleToHtml`). The pure pipeline module itself imports nothing from `src/` so it stays unit-testable. The DraftPro generation overlay has **not** been rewired to the action yet (UI change needs a build/test cycle); the panel's test runner exercises both generation paths today.
11. **Risks:** server-side generation is non-streaming; the model comes from the central registry (`QUALITY_MODEL`) and is recorded on each execution.
12. **Rollback:** delete `agentExecution.ts`; the pure pipeline has no side effects.
13. **Acceptance criteria:** 7-stage pipeline ✔; shared engine (generation injected, no duplicate client) ✔; DraftPro output contract respected (raw HTML) ✔.
14. **Operations:** `npm run test:agent-system`; pipeline runs from the dashboard or `api.agentExecution.runDraftingPipeline`.
15. **Status:** implemented; not deployed; DraftPro overlay rewire pending.

---

## 5. Phase 4 — Quality and verification

1. **Objective:** deterministic, per-category quality checks with persisted evaluations.
2. **Scope:** 6 QC profiles, evaluator, `agentEvaluations` persistence, RPC ethics check.
3. **Baseline:** prompt-only quality bar.
4. **Files:** `src/agent-system/qcProfiles.ts`, `src/agent-system/qualityReview.ts`, `scripts/agent-system-eval.ts`, test `qualityReview.test.ts`; evaluations written by `agentExecution.ts`.
5. **Data model:** `agentEvaluations` (execution, agent, category, `profileVersion`, `score`, `passed`, `findings[]`, reviewer).
6. **Profiles:** contract (parties, recitals, numbered clauses, governing law, dispute resolution, execution, witnesses, defined terms); affidavit (caption, title, deponent, numbered facts, jurat, Commissioner for Oaths, BEFORE ME, centred attestation); written address (title, caption, opening, issues, argument, authorities, conclusion, sign-off); legal opinion (title, background, issues, law/analysis, conclusion, qualifications, authorities); business report (title, summary, findings, numbered recommendations, date, next steps); court process (notice: TAKE NOTICE, recipient, capacity recital, closing; filings: caption, parties, title, suit number, relief/grounds, counsel block). Shared: HTML paragraphs, no fences, no filler, actionable placeholders / no split dates, no guaranteed outcomes (RPC).
7. **Scoring:** weights critical 15 / major 8 / minor 3; score = earned/total; pass = no failed critical and score ≥ 70. Sub-type-specific checks are skipped (not counted) when inapplicable.
8. **Gates:** `qualityReview.test.ts` (12 tests), `agent-system-eval.ts` (golden drafts 100/100 pass; defective drafts 0–53 fail).
9. **Deviations:** the brief named five profiles; a sixth (`court_process`, the litigation skeleton family) was added because notices and filings are the dominant Vega output.
10. **Risks:** regex checks verify structure and prohibited content, not legal correctness — they complement, not replace, lawyer review.
11. **Rollback:** delete profile/evaluator files and `agentEvaluations` writes (table additive).
12. **Acceptance criteria:** QC profiles per document type ✔; evaluations recorded per execution ✔.
13. **Operations:** `npm run eval:agent-system` after any profile or protocol change.
14. **Next:** Phase 5 uses evaluations as regression evidence.
15. **Status:** implemented; not deployed.

---

## 6. Phase 5 — Continuous improvement

1. **Objective:** turn feedback and QC findings into reviewed, versioned, reversible changes.
2. **Scope:** proposals workflow, knowledge versioning/rollback, regression check, agent feedback.
3. **Baseline:** `user_feedback` inbox with no link to agents or quality.
4. **Files:** `convex/agentImprovement.ts`, `convex/knowledgeSystem.ts` (versioning/rollback/feedback), schema.
5. **Data model:** `improvementProposals` (status `proposed|under_review|approved|rejected|superseded`, evidence incl. `proposedContent`, `targetItemId`, `appliedItemVersion`, `supersedesProposalId`, `regressionResult`); `user_feedback.agentId/executionId/evaluationId/category`.
6. **Functions (6 + reuse):** `createProposal`, `listProposals`, `startReview`, `approveProposal`, `rejectProposal`, `getDashboard`; knowledge: `createKnowledgeItemVersion`, `approveKnowledgeItem`, `rollbackKnowledgeItem`; feedback: `submitAgentFeedback`, `listAgentFeedback`.
7. **Workflow:** proposed → under review (any firm user) → approved/rejected (admin). Approval with a target item creates an approved new version (old archived) and runs a regression: the agent's recent completed executions are re-evaluated with the current profile and compared with their stored scores; regressions are listed on the proposal. Superseded proposals are marked when a replacement is approved.
8. **Security:** proposals and evidence are firm rows; only this firm's items can be targeted; admin approval required; no global sharing path exists.
9. **Gates:** static check (6 functions authenticate first); workflow exercised via dashboard actions.
10. **Deviations:** "rollback" flips status between versions rather than deleting data (audit trail preserved).
11. **Risks:** regression compares deterministic QC scores only; LLM-judged quality is not yet part of the loop.
12. **Rollback:** delete `agentImprovement.ts`; proposals table additive.
13. **Acceptance criteria:** feedback capture ✔; recurring weaknesses → proposals ✔; approval flow with versioning and rollback ✔; regression testing ✔; institutional learning stays in-firm ✔.
14. **Operations:** proposals are created from the dashboard; approval triggers regression automatically.
15. **Status:** implemented; not deployed.

---

## 7. Phase 6 — Dashboard and test environment

1. **Objective:** make the system observable and testable without new agents.
2. **Scope:** aggregated dashboard query, settings panel, test scripts, npm scripts.
3. **Baseline:** none.
4. **Files:** `src/components/settings/AgentSystemPanel.tsx`, `src/components/settings/SettingsView.tsx` (new "Agents & Knowledge" group, Admin only), `scripts/agent-system-check.ts`, `scripts/agent-system-eval.ts`, `package.json` scripts.
5. **Data:** `getDashboard` returns agents (total/disabled), knowledge (total/approved/draft/conflicts/weak sources), executions (30 days by status), quality (avg score, pass rate), proposals by status, feedback by category.
6. **Panel:** KPI cards; agent directory with per-firm enable/disable; knowledge summary with approve actions; pipeline test runner (product, optional category, instruction → stages, QC score, failed checks, draft as text); proposals with review/approve/reject and a create form.
7. **Security:** panel calls pass only `userEmail`; draft output is rendered as text, never as HTML (XSS-safe).
8. **Gates:** `npm run test:agent-system` (64 tests), `npm run check:agent-system` (58 checks), `npm run eval:agent-system`.
9. **Deviations:** no separate test environment deployment; the test environment is the dependency-free runner suite (no `node_modules` required), which CI can execute with Node ≥ 22.6.
10. **Risks:** the panel is untested in a browser in this sandbox (no `node_modules`); TypeScript/JSX reviewed manually.
11. **Rollback:** remove the panel and the two SettingsView lines.
12. **Acceptance criteria:** performance dashboard ✔ (quality, executions, proposals, feedback); test environment ✔.
13. **Operations:** Settings → Agents & Knowledge (Admin).
14. **Next:** Phase 7 on authorisation.
15. **Status:** implemented; not deployed.

---

## 8. Phase 7 — Deployment (executed with authorisation)

Executed 2026-12-17 after explicit authorisation:
- `main` advanced through the commit series ending at `9a61f9b3` (audit + Phases 1–6 + CI-gate alignment).
- **CI quality gates passed in production CI**: `tsc -p convex` 0 errors · root `tsc` 0 errors · identity audit (R16) green · UI-primitives ratchet held at 2,145 · parties-writers guard green (register 14) · vitest **5,872 passed**.
- **Convex production backend deployed** and live-probe verified (`{"status":"success","value":{"ok":true}}` at https://gregarious-malamute-537.convex.cloud).
- **Frontend promoted to production** — https://practice-pro-vega.vercel.app serves commit `9a61f9b3` (`version.json` reports `status: healthy`).
- The first dispatch attempt failed the CI typecheck (a JSX splice error CI caught that the last local run missed); it was fixed and re-dispatched — the gate did its job.

**Remaining operational step (requires a verified admin session):** open Settings → Agents & Knowledge → *Initialise agent directory* (idempotent; registers the 12 audited agents, the A–F default taxonomy and default assignments), then smoke-test the pipeline runner (AST path, e.g. "Draft a notice to quit…" and prose path) and run `npm run eval:agent-system`.

---

## 9. Running the gates

```bash
npm run test:agent-system     # 62 unit tests (Node ≥ 22.6, no dependencies)
npm run check:agent-system    # static tenant-isolation + schema + registry gate
npm run eval:agent-system     # QC regression: golden vs defective drafts per category
```

## 10. Open items (not hidden)

- DraftPro generation overlay (`GenerationOverlay.tsx`) still calls `streamDraft` directly; wiring it to `api.agentExecution.runDraftingPipeline` (or to a streaming variant) is the remaining Phase 3 integration step.
- `ALOA`/`ARIA` chat still assembles its own prompt; `getAgentKnowledge` is ready to replace the unlabelled RAG block in `AgencyHub.ts`.
- Duplications listed in Phase 0 (RPC, PII, protocols, `streamDraft`) are documented, not yet consolidated.
- `schemaValidation` remains `false` repo-wide.

---

## 11. Phase 8 — Simplified Agents & Knowledge experience and skill observability (2026-12-20)

Owner brief: "show what the machinery accomplishes, not the machinery itself", and keep the
distinction between *a skill being registered*, *a skill actually being invoked* and *a skill
producing a verified useful result*. Implemented as an audit-led refinement — no architecture was
rebuilt and no competing skills/telemetry subsystem was introduced.

**11.1 Page structure (`src/components/settings/AgentSystemPanel.tsx`)** — four sections, progressive
disclosure; every previous control still exists:

1. **Overview — what PracticePro handles automatically** (default view). Plain-English explanation of
   how the active matter, document, jurisdiction and estate context drive capability selection, plus
   four real summary indicators: available capabilities, recent activity (30 days), approved knowledge
   sources and items needing attention (pending approvals + open conflicts + failed runs).
2. **Skills — what your AI capabilities can do.** Capabilities are grouped by outcome (Research &
   Authorities, Drafting, Litigation, Document Analysis, Property & Estate Operations, Matter &
   Practice Operations). Each row separates four different measurements:
   - **Registered** — present in the registry (`listSkills`).
   - **Enabled** — the firm's per-firm status (`firmStatus`).
   - **Invoked** — recorded uses (see 11.2); "No use recorded" when there are none.
   - **Evaluated** — only actual QC/evaluation results; "Not evaluated" when none exist. A
     registered, enabled or frequently-run skill is never thereby labelled accurate/healthy.
   A **View activity** drawer shows last used, recorded runs split completed/failed, quality evidence
   and activation rules. Failed runs are never presented as successful outcomes.
3. **Knowledge — what PracticePro knows.** Three channels: working knowledge (automatic indexing),
   firm/estate knowledge (approval controlled) and authoritative legal knowledge (curated, with its
   separate verification/currency controls). The page states explicitly that **automatic indexing is
   not approval**. Two low-friction actions — **Save to Firm Knowledge** and **Save to Estate
   Knowledge** — reuse the existing folder taxonomy, metadata and approval workflow
   (`createKnowledgeItem` + `approveKnowledgeItem`); no parallel knowledge store. Non-admin saves
   create a draft for admin approval. The approval queue and recent items remain.
4. **Advanced controls** — collapsed by default, outcome-labelled accordions: What this handles · How
   capabilities are selected · Knowledge sources and indexing · AI providers and engines (points to
   AI Settings instead of duplicating it) · Registry and permissions · Quality checks and evaluations
   · System diagnostics.

**11.2 Skill observability (`convex/skillDirectory.ts#getSkillUsage`)** — an additive read model built
only on records the architecture already writes:

- `aloaMessages.metadata.skills` — the skills active on a chat turn (per-turn selection).
- `agentExecutions.skillVersions` — the skills an execution recorded, split `completed`/`failed`.
- `agentEvaluations` — deterministic QC results, joined through the execution's `evaluationId`.

It writes nothing and changes no behaviour. A `windowDays` argument (default 30, capped 365) bounds the
scan. Skills with no recorded activity simply report no usage.

**11.3 Honest-status rules shipped with it.** No invented percentages; the UI renders "—" or "Not
evaluated" where the data does not exist. Evaluation chips appear only when an evaluation exists, and
their tone derives from the real pass rate.

**11.4 Workspace switcher parity (same brief, Part B).** The Classic Sidebar switcher was extracted to
`src/components/workspace/WorkspaceSwitcher.tsx`; the Modern Workspace rail and its mobile app bar now
render the same component (previously a static monogram with no handler). The switching mutation now
carries the bearer session (the old Classic call omitted it under strict identity) and the server
rejects switching into a workspace the caller is not entitled to (creator / joined / current).

**11.5 Remaining limitations (not hidden).**

- Chat-level "open the knowledge source used for this answer" is not yet surfaced in the ALOA/ARIA
  transcript; the ids are already available from `getSkillContext` (`knowledgeItemIds`) and are the
  next increment. Source visibility today is at the capability level (each skill's reference folders).
- The drafting pipeline does not select skills, so pipeline executions record no `skillVersions`;
  usage evidence therefore comes from chat turns until that path is wired.
- The Legal Knowledge Engine indexing remains manual (no cron) — see AI Settings.
- `agentDirectory` disable is enforced in the drafting pipeline only, not in chat.
- `getSkillUsage` follows the existing dashboard pattern (a bounded window over the firm's rows, evaluated in memory). If a firm's message/execution volume grows, replace it with additive counters written next to the turn/ledger records rather than widening the scan.
