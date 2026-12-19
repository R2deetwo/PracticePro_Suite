# PracticePro — Skill-Driven Intelligence Architecture
## Phase 1 Audit & Recommended Implementation Plan (for approval)

**Date:** 2026-12-20 · **Repo:** `R2deetwo/PracticePro_Suite` @ `eceab39` (main, CI green) · **Status:** AUDIT ONLY — no implementation has begun, per the brief's non-negotiable instruction.

> **Implementation status (2026-12-20, same day):** owner approved Phases 2–3; both are
> implemented and gated — Phase 2 = Skill Registry v1 (commit `663ce264`), Phase 3 =
> progressive loading + chat orchestration (see `docs/worklog/worklog-2026-12.md`).
> Phases 4–7 remain per the sequence below, gate-by-gate. This document is unchanged.

---

## 0. Executive summary

PracticePro does **not** need a new intelligence layer. It already has, deployed and largely tested, the load-bearing components of a skill-driven architecture — assembled in the 2026-12-17 "Agent & Knowledge System" redevelopment (`AGENT_KNOWLEDGE_SYSTEM.md`, Phases 0–6, promoted to production 2026-12-17 as `9a61f9b3`):

- an **agent directory** of 12 real agents (`src/agent-system/registry.ts` → `agentDirectory` table),
- a **folder taxonomy** whose six classes A–F (`A_agent_instructions`, `B_knowledge_reference`, `C_templates_examples`, `D_procedures_workflows`, `E_approved_institutional`, `F_evaluation_testing`) map almost one-to-one onto the brief's skill structure (`SKILL.md`, `references/`, `scripts/`, `assets/`, `evaluations/`),
- an **8-level source-authority hierarchy** with 37 Nigerian jurisdictions and conflict detection (`src/agent-system/authority.ts`),
- deterministic, injection-hardened **knowledge retrieval** (`selectKnowledge` + `sanitiseReferenceData`, `src/agent-system/knowledgeContext.ts`), wired to live chat since Workflow-Intelligence Round 4,
- a **7-stage drafting pipeline** with 6 QC profiles and persisted evaluations (`src/agent-system/draftingPipeline.ts`, `convex/agentExecution.ts`),
- a **versioning + improvement-proposal workflow** with regression re-evaluation (`convex/knowledgeSystem.ts`, `convex/agentImprovement.ts`),
- **28 governed chat tools** behind one registry (`geminiService.ts`) with the `ASSISTANT_ENGINE_ACCESS` product-governance contract in code, and
- nine **tested deterministic legal engines** (compliance gate, limitation, CPR windows, court rules/FREP/enforcement/affidavits/ethics, tax, citation-hallucination stack).

What is missing is not capability but **wiring, unification and one missing concept**: the *skill* as a first-class, addressable unit. Today the pieces are either (a) wired (chat knowledge injection — but static, not per-turn), (b) implemented-but-unwired (the pipeline is not DraftPro's production path; the client execution ledger and 8 of 14 knowledge functions have zero callers; `renderInstructionEnvelope` unused; `legal.search.hybridSearch` unretrievable), or (c) duplicated across three generations of prompt code (precision protocol, RPC review, PII stripping, drafting prompts).

The recommended plan therefore **evolves the existing layer rather than building a new one**: introduce a lightweight Skill Registry that *references* existing assets (no content duplication), make loading progressive (catalogue → per-turn selection), wire the pipeline and the ledger into DraftPro and chat, consolidate the duplications, close the enumerated security gaps, and update the existing documentation surfaces. No new agents, no new user-facing complexity.

---

## 1. Audit method and scope

First-hand verification (read in full this session): `src/agents/AgencyHub.ts`, `src/agent-system/registry.ts`, `src/agent-system/folders.ts`, `src/agent-system/knowledgeContext.ts`, `src/agent-system/authority.ts` (pt. 1), `AGENT_KNOWLEDGE_SYSTEM.md`, the `getAgentKnowledge` wiring in `AloaChat.tsx` (270–292), the knowledge-block append in `geminiService.ts` (625–636), `ASSISTANT_ENGINE_ACCESS` in `src/constants/loadPrompts.ts`, and the rebase/CI state of `eceab39`.

Five parallel deep-dive audits (orchestration; knowledge assets; DraftPro/pipeline; tools/permissions/legal engines; documentation/settings) produced file-and-line-cited findings which were cross-checked for agreement; where two independent dives assert the same fact, it is stated here without re-verification. Everything below is verified against the current tree unless explicitly marked *inference*.

Audit covers, per the brief: AgencyHub; agents incl. ALDIA; ALOA/ARIA; agent folders, instruction files, Markdown resources, knowledge collections; versioning/prompt management/agent configuration; legal research, document analysis, drafting; DraftPro, DocumentAST, the Unified Document Production Pipeline; firm precedent and tenant isolation; tools/function calling; AI settings, entitlements, permissions; white papers, help, product guides, compliance docs.

---

## 2. Existing state — verified inventory

### 2.1 Agents and registry

12 registered agents (`registry.ts`, seed → `agentDirectory`): `aloa`, `aria`, `drafting` (DraftPro AST engine), `research`, `rpc_guidance`, `jurisdiction`, `scale_of_charges`, `tax_compliance`, `data_protection`, `ingestion`, `aldia`, `proactive_engine`. Each entry carries `instructionSource` (test-enforced to exist), `executionMode`, `model`, honest `auditWeaknesses`, `defaultFolderRoles`.

Live vs orphan (verified callers):

| Agent | State |
|---|---|
| aloa / aria | **Live** — one shared chat surface (`AloaChat.tsx` from `AloaPanel.tsx:513`), product-split by `useProduct()` |
| drafting | **Split-brain** — AST engine live via voice capture; free-prose `streamDraft` live for typed drafting; 7-stage pipeline server-side, only reachable from the admin panel test runner |
| research | **Live** (`ResearchStudio`) |
| aldia | **Live** (document vault, matter intake, applications/court orders) |
| ingestion | **Live** (`MatterIngestionWizard`) |
| tax_compliance | **Live** (server engine + `tax_compliance_preflight` tool) |
| proactive_engine | **Live** (cron + insights + briefing) — but briefings are **not** registered as executions (registry's own recorded weakness, still true) |
| rpc_guidance | **Orphaned** — zero callers; a second inline "RPC Guardian" copy lives in ALDIA (`AdvancedLegalDocumentIntelligenceAgent.ts:315-334`) |
| data_protection | **Orphaned** — zero callers; regex `aiUtils.stripPII` family is what production uses |
| jurisdiction | **Orphaned-ish** — "decorative" per worklog; a *generative* path used at matter creation, coexisting unreconciled with the deterministic `jurisdictionMatrix` |
| scale_of_charges | **Orphaned** — zero callers |

### 2.2 Orchestration (chat)

`AgencyHub.getSystemInstruction` (`AgencyHub.ts:8-423`) is a monolithic assembler, per turn: identity guardrail (md 03a/03b, injected first) → deep entity context → jurisdiction block → account/plan context → ALOA/ARIA protocol (`aloaPrompts.ts`) → demo guide → conversation memory → firm BRAIN RAG → Rules & Forms authority block → local docs → ALOA-X titles → dashboard → proactive insights → matter insight → institutional roll call → team schedule → identity md → interactive-form protocol; `getAgentKnowledge` output appended **after** persona blocks in `geminiService.ts:630-632`.

Retrieval channels feeding that prompt (verified end-to-end):

1. **Firm BRAIN** — `memories` 768-dim vector store, seeded from documents/notes (`brainIngestion.ts`), retrieved per turn only when a keyword gate fires (`AloaChat.tsx:2581` → `embeddings.searchMemories`).
2. **Rules & Forms engine** — curated corpus `institutions → instruments → provisions/forms` (`legalCorpus.ts` seeds: 44 institutions, ~235 instruments, ~110 provisions, ~280 forms; founder-seeded, verification/currency metadata), vector retrieval via `legalKnowledge.searchKnowledge`, jurisdiction-scoped, keyword-gated in chat (`AloaChat.tsx:2607`).
3. **Approved folder knowledge** — `getAgentKnowledge` (agentKey, product, maxItems:8), server-side `selectKnowledge` + sanitisation; **no `topicHint` passed** → static per-agent block, not per-turn retrieval.
4. **ALOA-X offline library** — only titles injected (`AgencyHub.ts:75-82`); `fullText` persisted but never retrieved.
5. **Legal playbooks** — localStorage store, injected into packet/draft paths.
6. **Research sources, conversation memory, proactive insights, account context** — as above.

**28 chat tools** centrally declared (`geminiService.ts:49-479`), centrally dispatched (`AloaChat.handleToolExecution`, `AloaChat.tsx:1041+`), product-gated by `ASSISTANT_ENGINE_ACCESS` (legal engines ALOA-only, re-blocked at dispatch). Notable guards: `intentGate` (blocks phantom mutations on greetings), `quickActionPolicy` (confirm-first for `delete_item`, matter/property status & archive), `complianceGate` safeStop, `stripPII` on retrieval queries and uploads, `aiAudit.logAiOutput` on every finalised output. `search_legal_repo` was deliberately removed (malpractice exposure) — documented in-source.

### 2.3 DraftPro, DocumentAST and the Unified Document Production Pipeline

- **AST engine** (`src/legal/drafting/`, 11 modules): `DraftBlueprint` → `hydrate()` (pure DB merge, provenance-tagged) → `collectProseSlotSpecs` → one batched strict-JSON slot-fill per document → `validateProseFill` (rejects court furniture, affidavit argument, **scrubs unverified citations** via `authorityLibrary`) → `assembleBundle` → `bundleToHtml`. 52 document types, 52 templates, ~135 aliases, 7 profile families. Structure is code; the model only fills bounded prose slots.
- **Four coexisting generation paths**: (1) free-prose `streamDraft` (`geminiService.ts:1253` — DraftPro typed drafting via `DraftProEditor.tsx:1574`, selection edits `:712`, ALOA hand-off/packet pre-drafts `AloaChat.tsx:975`, `DocumentForm.tsx:317`); (2) client AST path via voice Quick Capture (`draftProBlueprintService.generateDraftBundle`) — no folder knowledge, authority-library scrubbing only; (3) server 7-stage pipeline (`agentExecution.runDraftingPipeline`) — **only caller is the admin panel test runner** (`AgentSystemPanel.tsx:84`); (4) `automationDocuments.generate_document` — reuses the AST engine inline, review-gated, no pipeline.
- **QC**: 6 deterministic profiles (`qcProfiles.ts`, weights 15/8/3, pass ≥70, no failed critical) — runs **only** in the pipeline; live paths have at most an R28 model self-review.
- **Feature-preservation inventory** (must not regress): track changes (real Word revisions), comments, redline compare, pre-finalisation gate, footnotes (incl. DOCX part), DOCX export fidelity, print/PDF pipeline with measured pagination, autosave/recovery/stale-session guard, versions ≤20, voice edit with refusal guards — all file-located and test-pinned (see Appendix B of `docs/proposals/draftpro-rebuild-phase5-7.md`; both rebuild phases verified **landed and promoted**).

### 2.4 Legal engines and verification stack

Deterministic, tested, citation-carrying: `complianceGate` + `jurisdictionMatrix` (FHC/NICN/State-HC routing); `limitationEngine` (Lagos + federal POPA — other states return verify-notes); `cprWindows` (verified windows for SC/CA/FHC/Lagos/FCT only; unverified courts compute nothing); `courtOrderDeadlines` + append-only order chain + sole-writer allowlist; `proceedings.recordProceeding`; the blueprint five — `courtRules`, `frep`, `enforcement`, `affidavits` (Evidence Act s.115/119), `ethics` — now live as ALOA-only tools; `taxComplianceEngine` (verified + effective-dated rules, kobe-exact, source references); `authorityLibrary` (ships empty, firm-populated; unknown citations become `[CITATION TO BE VERIFIED: …]` pills); `lePhantomCite` (5-mode hallucination taxonomy, honest `UNVERIFIABLE` when no corpus), `citationClassifier`, 4-level `citationVerification` vocabulary ("authority_verified must never be claimed today" — by design until a corpus backend is wired).

**Acquisition pipeline** (`convex/legal/*`): robots-polite crawl → immutable artifacts → chunk+embed (768-dim) → `search.hybridSearch` (cache → dense+sparse → RRF, confidence + coverage-gap notices) — implemented, founder-gated cron; **`hybridSearch` has zero product callers**. `LawReportsView` still runs on `MOCK_CASE_LAW` with honest disclosure. The `statutes` table is dead (no writer, no reader).

### 2.5 Permissions, entitlements, audit

Bearer-only auth spine (`callerAuth.ts` — spoof probes rejected, test-pinned); `requireFirmUser`/`requireAdmin`; per-table sole-writer allowlists CI-enforced (`courtOrderWriters`, `proceedingsWriters`, …); private-matter visibility allowlist-checked both directions; firm isolation on memories/knowledgeItems/practiceNotes/aloa_documents/agentExecutions verified with citations (system folders are shared read-only **by design**). Entitlements: `canUseAI` = Growth+, Vox = Pro+ (server-enforced), Research = legal+Growth, Regulatory engine = Enterprise+; tier mirrors client/server; no per-message metering (30 gen/min proxy throttle only). AI audit: every finalised output → `ai_output_logs` (firm-scoped, PII-stripped preview) — **write-only; no viewer exists for any role**.

### 2.6 Documentation, help, settings

HelpView (27 sections) has **no article** on the Agents & Knowledge system. White papers are in-app markdown (`LegalResourcesPage`, `AtriumResourcesPage`). Settings already ship the admin surface: `AgentSystemPanel` (agent enable/disable per firm, knowledge approval with authority ladder/jurisdiction, pipeline test runner with QC score, improvement proposals). Honesty gates exist and are strong (`websiteRepositioning.test.ts`, `agentsHonesty.test.ts`, `helpSettingsLegal.test.ts`) — but `agentsHonesty`'s rationale is now stale (per-agent control now exists), ToS names retired agents ("Jurisdiction Scout", "Scale Expert") and claims consent withdrawal "via the AI Settings panel" (no such control exists), the demo-gate copy over-claims "AI personalities", and PrivacyPolicy §4.4 sits in unexplained tension with the no-training commitments. Raw prompts are correctly **not** exposed anywhere in the UI.

---

## 3. Findings — the seven audit-report requirements

### 3.1 Existing capabilities to RETAIN (do not rebuild)

1. The folder taxonomy A–F, authority hierarchy (1–8), jurisdiction model (37 codes), conflict detection, and the sanitiser — they already implement the brief's §9 source-hierarchy and injection-hardening requirements; they are pure, tested, and shared client/server.
2. The AST drafting engine + 52 templates + slot validation + citation scrubbing — the strongest single asset in the repo; the model fills bounded slots, structure is code.
3. The deterministic legal engines and the citation-honesty stack (`lePhantomCite`'s UNVERIFIABLE contract, the 4-level verification vocabulary).
4. The 28-tool central registry + `ASSISTANT_ENGINE_ACCESS` + intent gate + quick-action confirm policy — the "tools + permission boundaries" contract of brief §10 already in code.
5. The QC profiles + evaluation persistence + improvement-proposal/regression workflow.
6. The Convex auth spine, sole-writer allowlists, tenant isolation (verified), entitlements.
7. ICM markdown prompts (identity 03a/03b, form protocol 04, ALOA/ARIA identities 01/02) — versioned, diffable, test-pinned.
8. The firm BRAIN + Rules & Forms retrieval channels with their grounding directives ("never invent rule numbers…"; verification-status surfacing).

### 3.2 Existing capabilities that can be UPGRADED into reusable skills (the mapping)

| Candidate skill (brief §5) | Existing assets to wrap — no new content needed |
|---|---|
| Legal Research | Research Studio + ResearchAgent + Rules & Forms retrieval + `search_web`/`fetch_web_page` + (gap) `hybridSearch` as case-law backend |
| Authority/Citation Verification | `lePhantomCite` + `verificationHarness` + `citationClassifier` + `citationVerification` + `authorityLibrary` + `verify_citation` tool (needs a corpus backend — currently `null`) |
| Document Analysis | ALDIA (analyst/risk/privacy passes + processAnalysis) + RPC ethics review (consolidate to one implementation) |
| Evidence Analysis | Research chronology/brief/gap/adversarial analyses + ALDIA process extraction + matter roll call (partial; full Evidence Engine is a later composition) |
| Court Rules Compliance | `complianceGate` + `cprWindows` + blueprint-five engines + Rules & Forms corpus (already tools; needs skill-level procedure + activation metadata) |
| Contract Review | ALDIA contract analysis + `contract` QC profile + document comparison/redline (clause-library intelligence is the gap) |
| Pleading Drafting | AST blueprint path + litigation skeletons + `court_process` QC profile + jurisdiction profiles |
| Affidavit Drafting | AST affidavit templates + `affidavit` QC profile + Evidence Act s.115/119 engine + `strip_argumentative_content` |
| Legal Opinion Preparation | `legal_opinion` QC profile + document profile snippets + hydrate provenance |
| Document Production | 7-stage pipeline + AST engine (wire it to DraftPro; it is the skill) |
| Document Quality Assurance | `qcProfiles` + `evaluateDraft` + pre-finalisation gate (run on ALL live paths, not only the pipeline) |
| Matter Intelligence | institutional roll call + matter insight + `get_workflow_history` + `query_firm_data` + `query_financials` + proactive insights (compose into one procedure with an output contract) |
| ARIA-side: tenancy/property compliance, rent-demand drafting, portfolio/occupancy intelligence | `ALOA_ATRIUM_PROTOCOL` 36-state tenancy list, service-charge plans, tenancyLifecycle, financialReporting, `plan_document_packet`, property templates |

The deterministic engines are exactly the brief's "scripts/utilities/application tools" component of a skill; the QC profiles are the brief's "evaluation criteria"; folders B/C/D/E are "references/templates/procedures/approved institutional knowledge".

### 3.3 Duplicated or conflicting instructions and knowledge (verified register)

1. **Precision protocol**: orphaned `ai/prompts/05-precision-protocol.md` vs live inline `ALOA_PRECISION_PROTOCOL` (`aloaPrompts.ts:29-143`) — and the md's documented signature has drifted from the real one.
2. **Identity guardrail**: deprecated stub `03-identity-guardrail.md` still in-tree (03a/03b are the live sources; TS re-exports the md — duplication resolved by ICM, but the dead file remains).
3. **RPC ethics review**: `RpcGuidanceAgent.ts` (orphaned) vs ALDIA's inline "RPC Guardian" (`AdvancedLegalDocumentIntelligenceAgent.ts:315-334`) vs the deterministic encoding in `qcProfiles.ts:116`.
4. **PII stripping split-brain**: regex `aiUtils.stripPII/stripPIIWithReport` (production) vs model-based `DataProtectionAgent.ts` (orphaned) vs a third scrubber in `legalPlaybookStore.ts:78-90`.
5. **Prompt assembly triplication**: `AgencyHub.getSystemInstruction` vs `streamDraft`'s inline assembly (`geminiService.ts:1316-1347`) vs a dead branch in `aiUtils.streamGemini` (`:250-266`) — plus internal re-statement of `DRAFT_QUALITY_BAR` rules inside `streamDraft`.
6. **Research-mode protocol divergence**: `geminiService.ts:636-662` (sendMessage, full) vs `:1028-1037` (streamMessage — drops the citation-protocol section). Live behavioural divergence between two paths.
7. Duplicated "UPLOADED DOCUMENT HANDLING" literal (`geminiService.ts:629` vs `:1021`); grounding rules duplicated between `AgencyHub.ts:66-71` and `01-aloa-legal-identity.md:57`; placeholder instructions in three places; the 36-state tenancy list in four places; `01-aloa-legal-identity.md:72` still names the removed `search_legal_repo` tool; version-creation logic duplicated (`knowledgeSystem.createKnowledgeItemVersion` vs inline in `agentImprovement.approveProposal`).
8. **Naming collisions that mislead audits**: `zTiers` = z-index governance (not subscription tiers); `planResolution.ts` = service-charge billing plans (not subscriptions).

### 3.4 Missing infrastructure (gaps)

1. **The skill concept itself**: no addressable unit that bundles activation metadata + procedure + references + tool bindings + evaluation. The registry describes agents; folders hold content; nothing binds them as a reusable, discoverable capability with activation conditions.
2. **Progressive disclosure**: no lightweight catalogue; `getAgentKnowledge` receives no `topicHint` (the parameter exists and is ignored by every caller) — knowledge is static per agent; the brief's "load only what the task needs" is structurally impossible today.
3. **DraftPro ↔ pipeline wiring**: the 7-stage pipeline is not the production path for typed drafting; no streaming variant exists (the action is request/response while the UI expects progressive chunks).
4. **Execution-ledger coverage**: client `startExecution/completeExecution/failExecution` have zero callers — every `streamDraft`/packet draft is invisible to the ledger; proactive briefings and automation firings are not executions either.
5. **Instruction/data separation in chat**: `renderInstructionEnvelope` exists and is tested but unwired; BRAIN snippets, Rules & Forms text, playbooks and ALOA-X titles are injected **unsanitised** (only folder knowledge passes the sanitiser) — the sanitisation asymmetry.
6. **Citation verification backend**: `verify_citation` passes a `null` corpus → can never verify; the acquisition pipeline's `hybridSearch` has no consumer; case-law browsing is mock. The `CorpusBackend` seam is ready but unconnected.
7. **Knowledge lifecycle UI**: 8 of 14 `knowledgeSystem` functions have no caller (version create/rollback/archive, conflict recompute, feedback) — admin-API-only; instrument change-tracking has no UI.
8. **AI-output audit visibility**: `ai_output_logs` is write-only for every role.
9. **Agent-status enforcement**: per-firm enable/disable is enforced only in the server pipeline; chat, `getAgentKnowledge` and client drafting ignore it.
10. **Skill-relevant eval harness**: golden/defective suites exist for QC profiles, but nothing evaluates *skill activation* (did the right skill fire on the right task) or cross-skill composition.

### 3.5 Integration opportunities (existing seams the skill layer should ride)

- ALOA's tool layer is already the hand-off mechanism (`start_drafting`, `plan_document_packet`, `run_legal_compliance_check`, `verify_citation`) — skills surface as *better-behaved versions of these*, not new UI.
- The pipeline's stages are literally the skill-loading points (stage 3 "knowledge retrieval", stage 5 injects generation, stage 6 QC) — a skill-aware `DraftTask` slots in without redesign.
- `ASSISTANT_ENGINE_ACCESS` is the natural place to hang skill-level product permissions (extend the map from engines to skills).
- `agentFolderAssignments` already implements per-agent folder allow-lists — skills inherit their reference channels from folder assignments rather than new join tables.
- The Rules & Forms corpus's verification metadata (`currencyStatus`, `lastVerifiedAt`, "pending founder verification") is the raw material for Authority Verification skill outputs.
- The improvement-proposal workflow is the review/approval process the brief §9 requires for AI outputs entering institutional knowledge — it exists and needs only to be documented and applied to skill-sourced suggestions.

### 3.6 Security, performance, reliability, maintainability concerns

**Security (ordered by severity):**
1. **`execute_quick_action → delete_item` role parity gap**: the chat path reaches generic `myFunctions.deleteItem` which enforces only firm membership, while the UI hides delete from non-Admin roles (documents are the exception; contacts auto-soft-delete). A confirming user can delete rows the UI would not let them. *Fix: enforce the same role policy server-side for chat-initiated deletes.*
2. **Sanitisation asymmetry** (§3.4.5) — unsanitised RAG/authority text in the same prompt as sanitised folder knowledge.
3. `intentGate` is fail-open when `gateContext` is absent and swallows gate errors ("allowing tool").
4. `ai_output_logs` write-only; firm admins cannot inspect AI behaviour they are accountable for.
5. ToS/Privacy defects (retired agent names; promised consent-withdrawal control that does not exist; §4.4 monitor/improve tension with no-training) — compliance-facing, must be reconciled in Phase 7 (or sooner for the ToS claim).
6. Pre-existing, out of scope but on the record: Dependabot reports 10 vulnerabilities on main (1 critical, 1 high, 7 moderate, 1 low) — needs a separate remediation round; not introduced by any work in this brief.
7. Positive note (retain): bearer-only identity, allowlist-enforced sole writers, private-matter visibility checks, server-side key redaction with no hardcoded fallback, and consistent "AI proposes / human confirms + deterministic engines quote citations" discipline.

**Performance:** static 8-item knowledge injection every turn regardless of topic (token cost); dashboard/roll-call/schedule blocks always injected (schedule already budget-trimmed to 30 days); ALOA-X stores fullText it never uses; no caching layer for Rules & Forms hits within a conversation; `topicHint`-based selection is the cheapest big win (already implemented, just unused).

**Reliability:** the pipeline's failed QC → `requiresRevision` (never silent pass) is good; live paths have no equivalent; the four generation paths mean quality regressions can ship through any one of them; `schemaValidation:false` repo-wide remains a standing risk (code-review-enforced only).

**Maintainability:** the duplication register (§3.3); ~4,900-line `DraftProEditor.tsx` (documented follow-up); model config split (client `AI_CONFIG` ladders vs server `aiModels.ts` — "keep in sync" by comment only); prompt assembly in three places means a protocol change touches three files.

### 3.7 The smallest practical implementation plan

See §5 (architecture) and §6 (sequence). Shape: **one new pure module (Skill Registry) + one new table (skills) + wiring changes in 6 files + consolidation of 5 duplication clusters + targeted security fixes + doc updates**. No new agents. No new user-facing navigation. The heaviest engineering item is the DraftPro pipeline streaming variant; everything else is incremental wiring of already-tested components.

---

## 4. Recommended architecture — skills on the existing foundation

### 4.1 Definition (what a skill IS here)

A **skill** = a registered, versioned capability record that *references* existing assets; it is not a copy of them:

```
SkillSpec {
  skillKey, name, description,
  activation: { triggers, taskTypes, requiredContext },   // when it applies
  domain: 'research'|'drafting'|'litigation'|'practice_mgmt'|'finance'|'institutional'|'property',
  jurisdiction: 'NG'|'NG-XX'|'all',  product: 'vega'|'atrium'|'komplete'|'all',
  procedure: reference to a folder-D item (step-by-step) or engine invocation contract,
  references: [folderIds…],            // B folders — loaded on demand, budget-capped
  templates: [folderIds…],             // C folders
  tools: [tool/engine keys…],           // guarded by existing permission + ASSISTANT_ENGINE_ACCESS
  outputContract: { shape, qualityProfile (QC key), limitations[], humanReviewRequired },
  status: 'experimental'|'tested'|'approved'|'deprecated',  version, changelog
}
```

Markdown-portable per the brief: the seed registry lives in-repo as `ai/skills/<key>/SKILL.md` (+ optional `references/`, `evaluations/` pointers to folder ids), compiled by a pure `skillCatalogue.ts` into the `skills` table — mirroring exactly how `ai/prompts/*.md` already work (ICM pattern) and how `registry.ts` seeds `agentDirectory`. Existing folder content is **never duplicated** — folders keep being the store; the skill points at them.

### 4.2 Progressive disclosure mechanics

1. **Catalogue (always present, tiny):** skill key, name, one-line description, activation triggers — injected into the chat protocol as a short block ("available capabilities and when to use them"), capped and static per agent+product (like today's knowledge block, but ~1/20th the size).
2. **Selection (per turn):** pass the existing-but-unused `topicHint` (last user message, PII-stripped — same signal BRAIN/Rules&Forms already use) to `getAgentKnowledge`; new `getSkillContext(agentKey, taskType, topicHint)` returns (a) the matching skills' procedure blocks and (b) folder knowledge already ranked by the existing `selectKnowledge` with a `folderIds` allow-list derived from the matched skills.
3. **Load (on demand):** only the matched skills' procedures + their budget-capped references enter the prompt; conflicts/authority/currency handled by the existing retrieval rules; **nothing unrelated loads**.
4. **Tracking:** matched skill keys + versions recorded on the turn (`aloaMessages` metadata) and on pipeline runs (`agentExecutions.knowledgeItemIds` → extend with `skillVersions`), giving the brief's "track which skills were used" and §11's version-on-usage recording without new tables beyond `skills`.
5. **Conflicts/incompatibility:** skill `requires`/`conflictsWith` keys validated at selection time (pure function, unit-tested); graceful "skill unavailable" = today's degrade-to-plain-chat contract.

### 4.3 Orchestration changes (no new agents)

- **Chat (ALOA/ARIA):** `AgencyHub.getSystemInstruction` gains two things: (a) `renderInstructionEnvelope` around the assembled instructions (already written, tested, unwired), (b) the per-turn skill context block replacing/augmenting today's static knowledge query. BRAIN and Rules & Forms channels stay (they are retrieval channels; a Legal Research skill simply documents *when to trust and how to cite* them). ALOA task-type differentiation (brief §7: general question vs matter advice vs evidence review vs opinion vs document production) = skill `taskTypes` matching on the existing intent signals — no new router.
- **Drafting:** the 7-stage pipeline becomes DraftPro's production path (Phase 4): a streaming variant (poll `agentExecutions` stages or chunked action) replacing `DraftProEditor`'s direct `streamDraft`; free-prose fallback retained behind the same blueprint/prose branch the pipeline already has. Pipeline output must create the `documents` row + `draftBundle` exactly as `TriageCard.generateDraftBundle` does today (gap 3.4.3's sibling, listed in the DraftPro audit).
- **Deterministic engines:** unchanged; skills bind them via `tools:` with the existing guards. `verify_citation` gets its corpus backend = Rules & Forms + `hybridSearch` (closing the "can never verify" honesty gap with an actual, disclosed corpus).
- **Agent proliferation: none.** The 4 orphaned agents are *retired or consolidated*, not kept as dead code: rpc_guidance and data_protection fold into the QA/privacy skills; jurisdiction agent's generative suggestion gets reconciled with the deterministic matrix (deterministic answer + generative reasoning behind it, one contract).

### 4.4 What stays EXACTLY as is

All permission enforcement (bearer spine, allowlists, `requireFirmUser`/`requireAdmin`, entitlement gates, BYOK handling); Convex schema except one additive `skills` table; the AST engine; all DraftPro editor features (track changes, comments, footnotes, DOCX/PDF, autosave); the settings surface location (AgentSystemPanel gains a skills tab, admin-only); the user-facing chat UI (no new buttons); honesty gates (`websiteRepositioning`, `agentsHonesty` — rationale corrected, not weakened).

---

## 5. Affected modules (per phase, file-level)

| Phase | Touches |
|---|---|
| 2 — Registry | NEW `src/agent-system/skillCatalogue.ts` (+ `SKILL.md` seeds under `ai/skills/`); `convex/schema.ts` (+1 additive table); NEW `convex/skillDirectory.ts` (seed/list/get/status, ~120 lines mirroring agentDirectory); `registry.ts` (+skill bindings on agents); tests |
| 3 — Loading | `AloaChat.tsx` (topicHint + `getSkillContext`), `convex/knowledgeSystem.ts` (`getSkillContext` query — reuses `selectKnowledge`), `geminiService.ts` (envelope + block), `AgencyHub.ts` (acceptance of new params, envelope), `agentExecution.ts` (skillVersions on runs), `startExecution` wiring for client drafts, `AgentSystemPanel` (skills tab) |
| 4 — Pipeline wiring | NEW streaming transport (poll or chunked) in `convex/agentExecution.ts`; `DraftProEditor.tsx:1427-1781` generation effect → pipeline; `AloaChat.tsx:975` + `DocumentForm.tsx:317` → pipeline or ledger-tagged client runs; `run_legal_compliance_check`/`verify_citation` corpus wiring; QC gate on live client AST path |
| 5 — Consolidation | `aloaPrompts.ts` (05 md becomes source of truth or md deleted — one home), ALDIA RPC → shared module, PII detector unification, `geminiService` research-protocol dedup, `aiUtils.streamGemini` dead branch deletion, `01-aloa-legal-identity.md` tool-reference fix |
| 6 — Governance & security | `myFunctions.deleteItem` (role parity for chat path), agent-status enforcement in `getAgentKnowledge`+chat+client drafting (one `effectiveAgentStatus` helper), `ai_output_logs` firm-admin viewer (AgentSystemPanel), skill eval harness (`scripts/skill-eval.ts` + golden fixtures), ToS consent-withdrawal control (or claim removed — separate compliance decision), `proactive.ts:925`/`crons.ts:150` stale strings |
| 7 — Documentation | `HelpView.tsx` (one article, before `security-architecture` per pin), `WhatsNew.tsx` + `CHANGELOG.md`, `LegalResourcesPage` (white-paper §5 extension), `AtriumResourcesPage` (light mirror), `agentsHonesty.test.ts` rationale, `SettingsView.tsx:865` demo-gate copy, `TermsOfService.tsx` agent definitions + consent claim, `PrivacyPolicy.tsx` §4.4, `ALOAGUIDE.md`/`docs/glossary.md`, feature-catalog generator |

---

## 6. Implementation sequence (right-sized; maps to brief §15's Phases 1–7)

**Phase 1 — Audit (this document).** Exit: owner approval of findings, architecture and sequence.

**Phase 2 — Skill Registry v1 and format.** `SkillSpec` module + `SKILL.md` seeds for the first 6–8 skills (Court Rules Compliance, Authority Verification, Pleading Drafting, Affidavit Drafting, Legal Opinion Preparation, Document QA, Matter Intelligence, one ARIA property skill); additive `skills` table + seed/status functions; folder linkages only (zero content copies). Gates: pure-module unit tests (Node runner, no deps, like the agent-system suites), `agent-system-check` extended (auth-first, seed idempotency), tsc/vitest/eslint/ratchet. **Exit criterion: skills registered, versioned, lifecycle-statused; nothing behavioural changes yet** (catalogue not yet consumed anywhere).

**Phase 3 — Progressive loading + chat orchestration.** `getSkillContext` + topicHint; instruction envelope in chat; skill-version tracking on turns and runs; client `startExecution` ledger wiring for streamDraft runs (thin, non-UI); AgentSystemPanel skills tab (admin-only, existing panel). Gates: knowledgeContext tests extended for hint-based selection; prompt-size budget test (catalogue ≤ N tokens); sanitisation tests extended to all injected channels (close the asymmetry); aloaMessages/agentExecutions contract tests.

**Phase 4 — Foundational skills live + DraftPro pipeline.** Streaming pipeline variant; DraftProEditor + ALOA hand-off + DocumentForm move to it (with blueprint path and prose fallback); QC profiles gate all live paths; citation corpus backend (Rules & Forms + hybridSearch) behind `verify_citation` and the AST authority library; proactive briefings + automation firings registered as executions. Gates: end-to-end pipeline tests (stage order, ledger rows, QC fail → requiresRevision), DraftPro feature-preservation suite must stay green (tracked changes/comments/footnotes/DOCX/pagination/autosave), production build + Playwright smoke on the editor.

**Phase 5 — Application integration polish.** ALOA task-type differentiation through skill activation (no new router); Matter Intelligence composition (roll call + workflow history + financials into one procedure with output contract); ARIA property skill set (tenancy compliance, rent-demand drafting, occupancy intelligence) within `ASSISTANT_ENGINE_ACCESS` bounds; retire/consolidate the 5 duplication clusters (§3.3) — one home each, tests re-pointed, dead files deleted.

**Phase 6 — Evaluation, governance, security.** Skill eval harness (activation correctness on golden scenarios, jurisdictional correctness, permission enforcement, regression suites per skill, lifecycle gates so `experimental` skills can't reach production agents); the security fixes of §3.6.1–3.6.5 (delete parity first); `ai_output_logs` admin viewer; version gates (skill version bump ≠ silent behaviour change: require eval pass before `approved`).

**Phase 7 — Documentation and settings.** The §5 Phase-7 file list; every user-facing claim through the existing honesty gates; white-paper treatment stays in the existing "AI in Nigerian Legal Practice" framework (a *separate* standalone skill-architecture white paper is **not** recommended — the existing document accommodates it, per brief §13's "update rather than duplicate").

Sequencing rationale: Phases 2–3 are low-risk, additive, and unblock everything; Phase 4 is the only high-effort phase and lands once the registry proves itself in 3; 5–6 run in parallel tracks; 7 last so docs describe shipped reality. **Do not proceed to the next phase without the previous phase's gates green** — same discipline as the 2026-12-17 series.

---

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Streaming pipeline rework destabilises DraftPro generation (timeouts, UX regression) | Keep `streamDraft` as flagged fallback during Phase 4; feature-flag per firm; feature-preservation suite is a hard gate; rollback = flip the flag |
| Prompt growth from skill blocks raises latency/cost | Catalogue is static and tiny; reference loading budget-capped by the existing `selectKnowledge`; add a prompt-size budget test; topicHint means *less* irrelevant injection than today's static block |
| Skill instructions becoming a new injection surface | All skill-sourced reference text passes the existing sanitiser; procedures live in A-class folders with the authority-floor rules; envelope separation |
| Behaviour regression in production chat from protocol changes | Envelope + skill context behind the existing per-firm flags; aloaPhaseAKnowledge-style contract tests extended; staged rollout |
| Registry/seed drift (skills vs folders vs agents) | One pure catalogue module, seed idempotent, CI static checks (like agentsHonesty/agent-system-check); `instructionSource`-style existence enforcement |
| Over-engineering / framework bloat | Hard non-goals (§8); each phase ships user-visible value or closes a security gap; no phase adds a new user-facing surface |
| Eval harness false confidence (plausible ≠ correct, brief §11) | Deterministic-first evals (activation, grounding, citation-scrubbing) + golden/defective pairs per skill + UNVERIFIABLE-honesty contracts; never claim "reliable" from plausibility |
| ToS/Privacy reconciliation lag | The consent-withdrawal discrepancy is flagged for immediate legal-decision (ship the control or amend the text) independent of Phase 7 |

---

## 8. Explicit non-goals (guardrails for later phases)

No new agents; no standalone skills section in primary navigation; no skill pickers anywhere in the UI; no new parallel knowledge stores (folder content is the single store); no competing document pipeline; no bypass of backend permissions or approval flows by any skill instruction; no agent-to-agent calling network (one orchestrator per surface: AgencyHub for chat, the pipeline for drafting); no user exposure of raw prompts, skill files or orchestration settings; no marketing of untested capabilities (honesty gates govern).

---

## 9. Acceptance-criteria mapping (brief §16 → plan)

| # | Criterion | Satisfied by |
|---|---|---|
| 1 | Agents discover relevant skills | Ph2 registry + Ph3 catalogue injection |
| 2 | Skills load only when needed | Ph3 topicHint + on-demand reference loading |
| 3 | Multiple skills combine on one task | Ph3 multi-skill selection (pure fn, tested) |
| 4 | Existing knowledge folders reused | Design premise — references not copies (§4.1) |
| 5 | Skills reusable across authorised agents | Folder-assignment inheritance + `ASSISTANT_ENGINE_ACCESS` extension |
| 6 | Jurisdiction- and firm-specific knowledge applied | Existing `selectKnowledge` rules, unchanged |
| 7 | Firm knowledge securely isolated | Verified isolation (§2.5) + system-folder read-only design |
| 8 | Skills access tools only within permissions | Tools stay behind existing gates (§4.4) |
| 9 | Important skills have independent evals | Ph6 harness + lifecycle gates |
| 10 | Skill versions manageable without destabilising agents | `skills` versioning + eval-gated `approved` status |
| 11 | ALOA/ARIA better contextual results | Ph3 (per-turn relevance) + Ph4 (QC on live paths) + Ph5 (task types) |
| 12 | DraftPro benefits from document-production capabilities | Ph4 pipeline wiring + QC gating |
| 13 | Existing matter/document/task/financial workflows intact | Non-goal §8; feature-preservation suite as gate |
| 14 | White papers/Help/Settings reflect reality | Ph7 list, honesty-gate governed |
| 15 | Product not more complicated | Non-goals; admin-only skills tab in existing panel |
| 16 | No functionality/performance/security regression | Full gates per phase; §3.6 security fixes; Dependabot flagged separately |

---

## 10. Immediate operational notes

- The prior round's commit is now pushed and promoting: `eceab39` on main; CI Tests/CodeQL/Staging green at audit time; production promote (Convex + Vercel + E2E smoke) in flight — verify run completion before starting Phase 2.
- The 2026-12-19 cross-product reconciliation (ATRIUM/VEGA/KOMPLETE) remains **awaiting owner approval**; the skill-architecture phases 2–7 are a shared-layer (KOMPLETE) workstream and should slot into that plan's interleaved sequence rather than run in isolation — exactly the overlap discipline the owner directed.
- Production seeding of the agent directory (Settings → Agents & Knowledge → Initialise) still has no in-repo evidence of having been run; Phase 2's seed function should report seeded-state in the panel so this is observable.

**Recommendation:** approve Phase 2 (Skill Registry v1) and Phase 3 (progressive loading) as the first implementation slice; they are additive, reversible, and de-risk everything else. Phases 4–7 then proceed gate-by-gate per §6.
