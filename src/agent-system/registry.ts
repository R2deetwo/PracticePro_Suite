/**
 * Agent Directory registry — Layer 1.
 *
 * One entry per agent that ACTUALLY exists in this codebase. This file is the
 * seed for the `agentDirectory` table (see convex/agentDirectory.ts). It was
 * produced by the Phase 0 audit of src/agents/*, src/legal/drafting/* (the
 * DraftPro AST engine), convex/taxComplianceEngine.ts, convex/proactive.ts and
 * the prompt assets in ai/prompts/ + src/constants/. Nothing here is speculative:
 * `instructionSource` must point at a real file (enforced by tests), and
 * `auditWeaknesses` records what the audit found so improvement work targets
 * real gaps instead of imagined ones.
 *
 * No imports: unit-tested with Node's native TypeScript runner.
 */

export type AgentProduct = 'vega' | 'atrium' | 'komplete' | 'all';
export type ExecutionMode = 'client_sdk' | 'convex_action';

export interface AgentSpec {
  agentKey: string;
  name: string;
  product: AgentProduct;
  purpose: string;
  instructionSource: string;
  executionMode: ExecutionMode;
  /** Model in use at audit time (several agents use different models). */
  model: string;
  tools?: string[];
  outputType: string;
  auditWeaknesses: string[];
  recommendation: string;
  /** Default folder-class roles this agent should be assigned to. */
  defaultFolderRoles: Array<'A_agent_instructions' | 'B_knowledge_reference' | 'C_templates_examples' | 'D_procedures_workflows' | 'E_approved_institutional' | 'F_evaluation_testing'>;
  /**
   * Skill-driven architecture (Phase 2): the skills this agent may activate.
   * Keys must exist in src/agent-system/skillCatalogue.ts (enforced by tests
   * and scripts/agent-system-check.ts). Unlisted agents may not activate any
   * skill — same least-privilege discipline as defaultFolderRoles.
   */
  skills?: string[];
}

export const AGENT_REGISTRY: readonly AgentSpec[] = [
  {
    agentKey: 'aloa',
    name: 'ALOA — Legal Practice Assistant',
    product: 'vega',
    purpose: 'Conversational entry point for Vega: answers practice questions, reads firm context (matters, tasks, events, notes), retrieves firm memory and hands off to DraftPro drafting.',
    instructionSource: 'src/agents/AgencyHub.ts',
    executionMode: 'client_sdk',
    model: 'AI_CONFIG.gemini.defaultModel (gemini-2.5-flash; firm/user Gemini key)',
    tools: ['app state (matters, tasks, events, notes, users)', 'firm RAG (memories)', 'ALOA-X library', 'start_drafting → DraftPro', 'interactive form protocol'],
    outputType: 'chat + structured actions',
    auditWeaknesses: [
      'Identity, guardrail, RAG snippets, dashboard data and protocols are concatenated into one system prompt with no instruction/data separation (prompt-injection surface).',
      'Retrieved memory snippets carry no source authority, jurisdiction or conflict information.',
      'ai/prompts/05-precision-protocol.md and 03-identity-guardrail.md are orphaned; live text is duplicated in src/constants/aloaPrompts.ts and identityGuardrails.ts.',
    ],
    recommendation: 'Route knowledge through the folder system (authority-ranked, jurisdiction-filtered, sanitised) and feed ALOA a single HydratedDraftContext instead of ad-hoc concatenation.',
    defaultFolderRoles: ['A_agent_instructions', 'B_knowledge_reference', 'D_procedures_workflows', 'E_approved_institutional'],
    skills: ['court_rules_compliance', 'authority_verification', 'litigation_process_drafting', 'pleading_drafting', 'affidavit_drafting', 'legal_opinion', 'document_qa', 'matter_intelligence', 'written_address', 'motions_and_applications', 'procedural_bundle_planning', 'contract_review', 'judgment_enforcement', 'legal_research', 'engineering_intelligence'],
  },
  {
    agentKey: 'aria',
    name: 'ARIA — Property Management Assistant',
    product: 'atrium',
    purpose: 'Conversational entry point for Atrium: portfolio overview, tenant and property queries, revenue monitoring, document drafting for property managers.',
    instructionSource: 'src/agents/PropertyManagementAgent.ts',
    executionMode: 'client_sdk',
    model: 'AI_CONFIG.gemini.defaultModel (gemini-2.5-flash; firm/user Gemini key)',
    tools: ['app state (properties, tenancies, ledger, service charges)', 'firm RAG (memories)', 'interactive form protocol', 'DraftPro drafting (ARIA protocol)'],
    outputType: 'chat + structured actions',
    auditWeaknesses: [
      'Shares the monolithic prompt assembly and injection surface with ALOA.',
      'Property context is injected as raw JSON including nested payloads.',
      'No jurisdiction awareness for state tenancy laws beyond the prompt text.',
    ],
    recommendation: 'Assign Atrium-specific knowledge folders (state tenancy law) and inject only sanitised, authority-ranked knowledge.',
    defaultFolderRoles: ['A_agent_instructions', 'B_knowledge_reference', 'C_templates_examples', 'D_procedures_workflows'],
    skills: ['tenancy_compliance', 'document_qa', 'portfolio_intelligence', 'contract_review'],
  },
  {
    agentKey: 'drafting',
    name: 'DraftPro AST Drafting Engine',
    product: 'komplete',
    purpose: 'DraftPro document engine: a blueprint selects the document type(s), hydration merges matter/firm facts with provenance, templates build a DocumentAST with bounded prose slots, the model fills only those slots, fills are validated (court furniture, affidavit argument markers, unverified citations) and the bundle is rendered to HTML. A free-prose streamDraft path also exists.',
    instructionSource: 'src/legal/drafting/blueprint.ts',
    executionMode: 'client_sdk',
    model: 'AI_CONFIG.gemini.defaultModel (gemini-2.5-flash)',
    tools: ['blueprint / hydrate / templates / assembleBundle / bundleToHtml', 'collectProseSlotSpecs + buildProseFillPrompt + validateProseFill', 'authorityLibrary citation scrubbing', 'ALOA_*_PROTOCOL + DRAFT_QUALITY_BAR (free-prose path)'],
    outputType: 'HTML document (assembled from a DocumentAST)',
    auditWeaknesses: [
      'The authority library used to verify citations is caller-supplied; there is no retrieval from the firm\u2019s knowledge folders before prose slots are filled.',
      'Post-assembly verification is slot-level (shape, furniture, citations); there is no per-document-category QC profile (jurat, parties block, governing law, execution blocks).',
      'The free-prose streamDraft path bypasses the AST engine entirely.',
      'Runs client-side with no execution ledger, so quality cannot be tracked over time.',
    ],
    recommendation: 'Feed the AST engine\u2019s prose fills with folder-based, authority-ranked knowledge (getAgentKnowledge), run the assembled HTML through the category QC profile, and record the run as an execution.',
    defaultFolderRoles: ['C_templates_examples', 'D_procedures_workflows', 'E_approved_institutional'],
    skills: ['litigation_process_drafting', 'pleading_drafting', 'affidavit_drafting', 'legal_opinion', 'document_qa', 'written_address', 'motions_and_applications', 'procedural_bundle_planning'],
  },
  {
    agentKey: 'research',
    name: 'Research & Analysis Agent',
    product: 'vega',
    purpose: 'Analyses research-notebook sources (chronology, brief, digest, gap, adversarial) and answers questions grounded in those sources with citation markers.',
    instructionSource: 'src/agents/ResearchAgent.ts',
    executionMode: 'client_sdk',
    model: 'AI_CONFIG.gemini.defaultModel (gemini-2.5-flash; firm/user Gemini key)',
    tools: ['research notebooks and sources (text + PDF)', 'streamGemini / streamGeminiMultipart'],
    outputType: 'analysis text with citations',
    auditWeaknesses: [
      'Sources are notebook-scoped; no authority ranking or jurisdiction tagging of sources.',
      'Citation extraction relies on the [[source_id]] convention with no validation that claims are actually supported.',
    ],
    recommendation: 'Tag notebook sources with authority/jurisdiction and rank them before analysis; expose conflicts between sources explicitly.',
    defaultFolderRoles: ['B_knowledge_reference'],
    skills: ['authority_verification', 'legal_research'],
  },
  {
    agentKey: 'rpc_guidance',
    name: 'RPC Guidance Agent',
    product: 'vega',
    purpose: 'Reviews AI-generated summaries for ethical risk under the Rules of Professional Conduct (accuracy, hallucination, client communication, supervision) and returns approved/warning with commentary.',
    instructionSource: 'src/agents/RpcGuidanceAgent.ts',
    executionMode: 'client_sdk',
    model: 'gemini-2.5-flash',
    tools: ['structured JSON output'],
    outputType: 'ethics review (status + commentary)',
    auditWeaknesses: [
      'Only reviews summaries, not drafts.',
      'The same review logic is duplicated inline inside ALDIA with a different prompt.',
      'No persisted record of reviews, so recurring ethical issues cannot be tracked.',
    ],
    recommendation: 'Make RPC review a stage of the quality layer that persists evaluations, and expose a single implementation to both ALDIA and the pipeline.',
    defaultFolderRoles: ['B_knowledge_reference', 'F_evaluation_testing'],
  },
  {
    agentKey: 'jurisdiction',
    name: 'Nigerian Legal Jurisdiction Agent',
    product: 'vega',
    purpose: 'Recommends Federal High Court vs State High Court jurisdiction for a new matter based on its title and type, with reasoning and a confidence score.',
    instructionSource: 'src/agents/NigerianLegalJurisdictionAgent.ts',
    executionMode: 'client_sdk',
    model: 'AI_CONFIG.gemini.defaultModel (gemini-2.5-flash)',
    tools: ['structured JSON output'],
    outputType: 'jurisdictional analysis',
    auditWeaknesses: [
      'Binary outcome (FHC vs State High Court); no state-level or tribunal-specific reasoning.',
      'Reasoning is model memory only — s. 251 Constitution is cited in the prompt but not retrieved from a knowledge source.',
    ],
    recommendation: 'Ground the recommendation in a jurisdiction knowledge folder (Constitution, court rules) and record the analysis as an execution for review.',
    defaultFolderRoles: ['B_knowledge_reference'],
  },
  {
    agentKey: 'scale_of_charges',
    name: 'Scale of Charges Agent',
    product: 'vega',
    purpose: 'Determines whether the Legal Practitioners (Remuneration for Legal Documentation and Other Land Matters) Order 2023 applies to a matter and gives fee-calculation guidance.',
    instructionSource: 'src/agents/ScaleOfChargesAgent.ts',
    executionMode: 'client_sdk',
    model: 'gemini-2.5-flash',
    tools: ['structured JSON output'],
    outputType: 'scale-of-charges analysis',
    auditWeaknesses: [
      'The Order is described in the prompt only; the actual scale bands are not retrieved from a knowledge item.',
      'Results are not persisted, so billing compliance cannot be audited.',
    ],
    recommendation: 'Store the Order as a primary/secondary legislation knowledge item and cite it from the agent; persist analyses.',
    defaultFolderRoles: ['B_knowledge_reference'],
  },
  {
    agentKey: 'tax_compliance',
    name: 'Tax Compliance Engine',
    product: 'vega',
    purpose: 'Server-side Nigerian tax workspace: preflight summary, firm tax profile, rules, tax entries and obligation templates (the earlier client-side LLM deductibility agent was retired).',
    instructionSource: 'convex/taxComplianceEngine.ts',
    executionMode: 'convex_action',
    model: 'rule-based engine (no model call in the engine file)',
    tools: ['tax workspace / preflight / profile / rules / entries / obligation templates'],
    outputType: 'tax workspace data and obligations',
    auditWeaknesses: [
      'Rule-based obligations are not grounded in a tax knowledge folder (CITA/PITA/FIRS guidance) that the firm can inspect, version and approve.',
      'Tax analyses are not linked to agent executions or evaluations.',
    ],
    recommendation: 'Back the engine with an approved tax knowledge folder and record its outputs as executions for the improvement loop.',
    defaultFolderRoles: ['B_knowledge_reference', 'D_procedures_workflows'],
  },
  {
    agentKey: 'data_protection',
    name: 'NDPA Data Protection Agent',
    product: 'all',
    purpose: 'Scans document text for Nigerian PII (NIN, BVN, account numbers, etc.), assesses risk and returns a redacted copy.',
    instructionSource: 'src/agents/DataProtectionAgent.ts',
    executionMode: 'client_sdk',
    model: 'gemini-2.5-flash',
    tools: ['structured JSON output'],
    outputType: 'PII analysis + redacted content',
    auditWeaknesses: [
      'PII detection logic is duplicated across DataProtectionAgent, aiUtils.stripPII/stripPIIWithReport and ALDIA.',
      'Risk assessments are not persisted for NDPA accountability.',
    ],
    recommendation: 'Persist redaction outcomes as evaluations and share one PII detection implementation.',
    defaultFolderRoles: ['B_knowledge_reference'],
  },
  {
    agentKey: 'ingestion',
    name: 'Matter Ingestion Agent',
    product: 'vega',
    purpose: 'Extracts matter title, client, matter type, suit number and opposing parties from uploaded files when a new matter is created.',
    instructionSource: 'src/agents/IngestionAgent.ts',
    executionMode: 'client_sdk',
    model: 'AI_CONFIG.gemini.defaultModel (gemini-2.5-flash)',
    tools: ['docx/txt/pdf/image extraction', 'structured JSON output'],
    outputType: 'matter metadata',
    auditWeaknesses: [
      'Extracted text from untrusted documents is sent to the model without instruction/data separation.',
      'No confidence or verification signal returned to the user.',
    ],
    recommendation: 'Treat extracted text as reference data (sanitised) and surface a confidence flag.',
    defaultFolderRoles: ['B_knowledge_reference'],
  },
  {
    agentKey: 'aldia',
    name: 'ALDIA — Advanced Legal Document Intelligence',
    product: 'komplete',
    purpose: 'Single-shot document analysis emulating three sub-agents (analyst, risk auditor, privacy shield) plus an RPC guardian pass; returns summary, risk scores, metadata and NDPA findings.',
    instructionSource: 'src/agents/AdvancedLegalDocumentIntelligenceAgent.ts',
    executionMode: 'client_sdk',
    model: 'AI_CONFIG.gemini.defaultModel (gemini-2.5-flash)',
    tools: ['PDF/image inline data', 'PII stripping (aiUtils)', 'structured JSON output', 'inline RPC guardian'],
    outputType: 'document intelligence report',
    auditWeaknesses: [
      'Document content is passed as a user message with the orchestrator prompt; no explicit reference-data directive.',
      'RPC guardian prompt is a second inline copy of the RPC Guidance Agent.',
      'Risk scores (1–10) are model judgments with no rubric persisted.',
    ],
    recommendation: 'Run document content through the sanitiser, reuse the RPC agent, and persist the report as an evaluation.',
    defaultFolderRoles: ['B_knowledge_reference', 'F_evaluation_testing'],
    skills: ['document_qa', 'contract_review'],
  },
  {
    agentKey: 'proactive_engine',
    name: 'Proactive Intelligence Engine',
    product: 'all',
    purpose: 'Server-side deadline scanner, anomaly detector and morning briefing generator that surfaces insights to ALOA/ARIA.',
    instructionSource: 'convex/proactive.ts',
    executionMode: 'convex_action',
    model: 'rule-based scanners; BACKGROUND_MODEL (gemini-3.5-flash-lite) for the morning briefing',
    tools: ['matters, tasks, events, service charges', 'Gemini generateContent (REST)'],
    outputType: 'insights + briefing',
    auditWeaknesses: [
      'Briefing generation bypasses the agent directory (no agentKey, no knowledge context).',
      'Insights are not linked to agent executions or evaluations.',
    ],
    recommendation: 'Register briefing runs as executions of this agent and feed them jurisdiction-scoped knowledge.',
    defaultFolderRoles: ['D_procedures_workflows'],
  },
] as const;

export const DRAFTING_AGENT_KEY = 'drafting';

export function findAgentSpec(agentKey: string): AgentSpec | undefined {
  return AGENT_REGISTRY.find((a) => a.agentKey === agentKey);
}
