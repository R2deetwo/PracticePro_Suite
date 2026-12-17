/**
 * Agent Directory registry — Layer 1.
 *
 * One entry per agent that ACTUALLY exists in this codebase. This file is the
 * seed for the `agentDirectory` table (see convex/agentDirectory.ts). It was
 * produced by the Phase 0 audit of src/agents/*, convex/proactive.ts and the
 * prompt assets in ai/prompts/ + src/constants/. Nothing here is speculative:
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
}

export const AGENT_REGISTRY: readonly AgentSpec[] = [
  {
    agentKey: 'aloa',
    name: 'ALOA — Legal Practice Assistant',
    product: 'vega',
    purpose: 'Conversational entry point for Vega: answers practice questions, reads firm context (matters, tasks, events, notes), retrieves firm memory and hands off to DraftPro drafting.',
    instructionSource: 'src/agents/AgencyHub.ts',
    executionMode: 'client_sdk',
    model: 'gemini-2.0-flash (AI_CONFIG default; firm/user Gemini key)',
    tools: ['app state (matters, tasks, events, notes, users)', 'firm RAG (memories)', 'ALOA-X library', 'start_drafting → DraftPro', 'interactive form protocol'],
    outputType: 'chat + structured actions',
    auditWeaknesses: [
      'Identity, guardrail, RAG snippets, dashboard data and protocols are concatenated into one system prompt with no instruction/data separation (prompt-injection surface).',
      'Retrieved memory snippets carry no source authority, jurisdiction or conflict information.',
      'ai/prompts/05-precision-protocol.md and 03-identity-guardrail.md are orphaned; live text is duplicated in src/constants/aloaPrompts.ts and identityGuardrails.ts.',
    ],
    recommendation: 'Route knowledge through the folder system (authority-ranked, jurisdiction-filtered, sanitised) and feed ALOA a single HydratedDraftContext instead of ad-hoc concatenation.',
    defaultFolderRoles: ['A_agent_instructions', 'B_knowledge_reference', 'D_procedures_workflows', 'E_approved_institutional'],
  },
  {
    agentKey: 'aria',
    name: 'ARIA — Property Management Assistant',
    product: 'atrium',
    purpose: 'Conversational entry point for Atrium: portfolio overview, tenant and property queries, revenue monitoring, document drafting for property managers.',
    instructionSource: 'src/agents/PropertyManagementAgent.ts',
    executionMode: 'client_sdk',
    model: 'gemini-2.0-flash (AI_CONFIG default; firm/user Gemini key)',
    tools: ['app state (properties, tenancies, ledger, service charges)', 'firm RAG (memories)', 'interactive form protocol', 'DraftPro drafting (ARIA protocol)'],
    outputType: 'chat + structured actions',
    auditWeaknesses: [
      'Shares the monolithic prompt assembly and injection surface with ALOA.',
      'Property context is injected as raw JSON including nested payloads.',
      'No jurisdiction awareness for state tenancy laws beyond the prompt text.',
    ],
    recommendation: 'Assign Atrium-specific knowledge folders (state tenancy law) and inject only sanitised, authority-ranked knowledge.',
    defaultFolderRoles: ['A_agent_instructions', 'B_knowledge_reference', 'C_templates_examples', 'D_procedures_workflows'],
  },
  {
    agentKey: 'drafting',
    name: 'Legal & Property Drafting Agent (DraftPro)',
    product: 'komplete',
    purpose: 'Generates and rewrites court-ready documents as HTML for the DraftPro editor using the ALOA/ARIA/Komplete precision protocols, litigation skeletons and the draft quality bar.',
    instructionSource: 'src/agents/DraftingAgent.ts',
    executionMode: 'client_sdk',
    model: 'gemini-1.5-flash (rewriteText); gemini-2.0-flash (streamDraft default)',
    tools: ['ALOA_PRECISION_PROTOCOL / ALOA_ATRIUM_PROTOCOL / ALOA_KOMPLETE_PROTOCOL', 'LITIGATION_SKELETONS', 'DRAFT_QUALITY_BAR', 'DraftPro HTML formatting rules'],
    outputType: 'HTML document',
    auditWeaknesses: [
      'No task understanding or document classification step; the model is trusted to infer the document type.',
      'No retrieval of firm knowledge or precedent before drafting.',
      'No post-generation quality review; the quality bar is prompt-only and unverified.',
      'Three protocol variants are maintained by hand with overlapping text.',
      'convex/drafting.ts implements only one hard-coded template (rent demand) separate from the AI path.',
    ],
    recommendation: 'Run every draft through the 7-stage pipeline (classify → retrieve → plan → generate → QC) and evaluate against the per-category QC profile before it reaches the editor.',
    defaultFolderRoles: ['C_templates_examples', 'D_procedures_workflows', 'E_approved_institutional'],
  },
  {
    agentKey: 'research',
    name: 'Research & Analysis Agent',
    product: 'vega',
    purpose: 'Analyses research-notebook sources (chronology, brief, digest, gap, adversarial) and answers questions grounded in those sources with citation markers.',
    instructionSource: 'src/agents/ResearchAgent.ts',
    executionMode: 'client_sdk',
    model: 'gemini-2.0-flash (AI_CONFIG default; firm/user Gemini key)',
    tools: ['research notebooks and sources (text + PDF)', 'streamGemini / streamGeminiMultipart'],
    outputType: 'analysis text with citations',
    auditWeaknesses: [
      'Sources are notebook-scoped; no authority ranking or jurisdiction tagging of sources.',
      'Citation extraction relies on the [[source_id]] convention with no validation that claims are actually supported.',
    ],
    recommendation: 'Tag notebook sources with authority/jurisdiction and rank them before analysis; expose conflicts between sources explicitly.',
    defaultFolderRoles: ['B_knowledge_reference'],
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
    model: 'gemini-1.5-flash',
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
    name: 'Nigerian Tax Compliance Agent',
    product: 'vega',
    purpose: 'Assesses whether an expense is deductible under the WENR principle (CITA/PITA) and explains the reasoning.',
    instructionSource: 'src/agents/NigerianTaxComplianceAgent.ts',
    executionMode: 'client_sdk',
    model: 'gemini-2.5-flash',
    tools: ['structured JSON output'],
    outputType: 'deductibility analysis',
    auditWeaknesses: [
      'CITA/PITA provisions are not retrieved from a knowledge source; reasoning is model memory.',
      'Only expense-level analysis; no matter-level tax workflow.',
    ],
    recommendation: 'Back with a tax knowledge folder and persist analyses for the firm\u2019s tax reporting.',
    defaultFolderRoles: ['B_knowledge_reference'],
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
    model: 'gemini-2.0-flash (AI_CONFIG default)',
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
    model: 'gemini-2.0-flash (AI_CONFIG default)',
    tools: ['PDF/image inline data', 'PII stripping (aiUtils)', 'structured JSON output', 'inline RPC guardian'],
    outputType: 'document intelligence report',
    auditWeaknesses: [
      'Document content is passed as a user message with the orchestrator prompt; no explicit reference-data directive.',
      'RPC guardian prompt is a second inline copy of the RPC Guidance Agent.',
      'Risk scores (1–10) are model judgments with no rubric persisted.',
    ],
    recommendation: 'Run document content through the sanitiser, reuse the RPC agent, and persist the report as an evaluation.',
    defaultFolderRoles: ['B_knowledge_reference', 'F_evaluation_testing'],
  },
  {
    agentKey: 'proactive_engine',
    name: 'Proactive Intelligence Engine',
    product: 'all',
    purpose: 'Server-side deadline scanner, anomaly detector and morning briefing generator that surfaces insights to ALOA/ARIA.',
    instructionSource: 'convex/proactive.ts',
    executionMode: 'convex_action',
    model: 'rule-based scanners; gemini-2.0-flash for the morning briefing',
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
