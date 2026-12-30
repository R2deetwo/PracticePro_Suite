
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { hasWorkspaceTabHost } from '../../workspace/workspaceTabHost';
import { useAloa } from '../../contexts/AloaProvider';
import { useConvex, useMutation, useAction, useQuery } from 'convex/react';
import { AloaMessage, ModalType, AppState, AloaHint, InteractiveFormSchema } from '../../types';
import { AutoExpandingChatInput } from '../ui/AutoExpandingChatInput';
import { MessageThread } from '../messaging/MessageThread';
import { normalizeAloaMessage } from '../../messaging/model';
import { useMatterState } from '../../contexts/MatterContext';
import { useExecutionState } from '../../contexts/ExecutionContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useFinanceState } from '../../contexts/FinanceContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import * as aiService from '../../services/aiService';
import { useProduct } from '../../contexts/ProductContext';
import { v4 as uuidv4 } from 'uuid';
import { parseAloaMarkdown } from '../../utils/markdownUtils';
import { Button, Badge } from '../ui';
// ROUND 45: the model menu rides the shared dropdown standard.
import { Menu, MenuItem, MenuLabel } from '../ui';
import { buildAccountContext as buildAccountContextPure } from '../../utils/aloaAccountContext';
import { runAriaFinancialQuery, describeAriaFinancialQuery, isAriaFinancialReport } from '../../utils/ariaFinancials';
import { requiresQuickActionConfirmation, describeQuickAction, confirmButtonLabel } from '../../utils/quickActionPolicy';
import { QuickActionConfirmCard } from './QuickActionConfirmCard';
import { handleCleanCopy } from '../../utils/copyUtils';
import { formatNairaInText } from '../../utils/formatting';
import { isFormalDocument, extractDocumentTitle, aloaContentToDraftHtml } from '../../utils/formalDocumentDetector';
import { CitationRegistry } from '../../utils/citationRegistry';
import { parseAIResponseForCitations } from '../../utils/citationParser';
import {
    assessConfidence,
    findCitationMarkers,
    findUnverifiedCitationNumbers,
    markUnverifiedCitationsInHtml,
    buildAiAuditPayload,
    trustPresentationFor,
    REVIEW_REQUIRED_HINT,
} from '../../utils/aiTrust';
import { ReviewRequiredHeader, ConfidenceChip, AiDisclaimerBanner, UnverifiedCitationLegend } from './TrustSignals';
import { validateSystemAction } from '../../utils/actionValidation';
import { AI_CONFIG, stripPII } from '../../utils/aiUtils';
import { renderSkillCatalogueBlock, inferTaskTypeFromText } from '../../agent-system/skillCatalogue';
import { classifyRequest, routingFor } from '../../services/aloaIntelligence';
import type { ChatSkillContext } from '../../services/geminiService';
import { draftSessionKey, loadDraftSession, saveDraftSession, pruneStaleDrafts } from '../../utils/draftSession';
import {
    clearComposerDraft,
    pruneComposerDrafts,
    readComposerDraft,
    writeComposerDraft,
} from '../../utils/composerDraft';
// PACKET JOB ENGINE (resource-control round, 2026-12-27): ONE global engine
// owns drafting concurrency (2 workers), in-flight dedupe, the 180s per-doc
// timeout and job cancellation — no card-local pool can bypass it.
import { createPacketJobLedger, packetJobServerId, packetDocLedgerKey, runPacketDocDraft, cancelPacketJobLocal, restorePacketJob, PacketJobCancelledError } from '../../utils/packetJobEngine';
import { setPendingDraft } from '../../utils/draftContentStore';
import { openDraftInTab, isDraftTabOpen } from '../../utils/draftTabs';
import { saveAloaSession } from '../../utils/aloaSession';
import { mergeAloaHistory, stripMergeInternals, STALE_TURN_MS } from '../../utils/aloaMessageMerge';
import {
    isFollowingLatest as isFollowingLatestSnapshot,
    shouldShowJumpToStart,
    pinnedScrollTop,
    anchorAfterPrepend,
    type ScrollMode,
} from '../../utils/aloaScrollPolicy';
import { shouldBlockToolCall } from '../../utils/intentGate';
import { buildAttentionFeed, topAttentionItems } from '../../utils/attentionCentre';
import { isFirmWideRole } from '../../utils/workloadScope';
import { deriveBuckets, derivePriorityActions } from '../atrium/estateOps/overviewModel';
import { currentPeriodStarts } from '../../utils/operationsCadence';
import { lagosToday } from '../../utils/lagosDate';
import { DocumentPacket, PacketDraftResult, normalizePacketArgs, buildPacketDraftPrompt, packetDocDraftKey, packetDocDraftUrl, mentionsDocumentSet } from '../../utils/documentPacket';
// STRUCTURED RESPONSE GUARD (interaction round B, 2026-12-26): raw JSON,
// arrays, internal metadata and half-streamed payloads are parsed, validated
// and hidden from the chat — packet-shaped payloads become real cards.
import { stripStructuredPayloads, extractDocumentPacketPayload } from '../../utils/aloaStructuredResponses';
import { augmentPacketWithBundle, annexForPacketDoc, detectCourtId } from '../../agent-system/bundleProduction';
import { finalizeDraftHtml, draftHasSubstance } from '../../utils/draftHtml';
import { buildDraftProTask } from '../../agent-system/client';
import { deriveProductionStatus, ledgerStatusFor } from '../../legal/drafting/documentProductionStatus';
import { savePlaybook, findRelevantPlaybooks, renderPlaybookContext } from '../../utils/legalPlaybookStore';
import { DocumentPacketCard, DocStatus } from './DocumentPacketCard';
import { BundleWorkflowPanel } from './BundleWorkflowPanel';
import { buildJurisdictionalReasoning } from '../../utils/jurisdictionConfig';
import { runComplianceGate } from '../../legal/complianceGate';
import {
    AloaActivity,
    activityForTool,
    activityFromLabel,
    isUserCancellation,
    startActivity,
    telemetryIconKeysForTurn,
} from '../../assistant/core/activity';
import { buildAloaSuggestions, aloaEmptyStateNotice } from './askSuggestions';
import type { AloaHandoff } from './handoff';
import { MAX_HANDOFF_TEXT_CHARS } from './handoff';
// PHASE C (ALOA audit §6/§174): the five Blueprint engines — dead code at
// audit time, now the executors behind the engines-as-tools declarations
// (gated by ASSISTANT_ENGINE_ACCESS in geminiService; ARIA never receives
// the declarations and this executor double-checks the product).
import { computeScFilingPosition } from '../../legal/courtRules';
import { computeFrepTimeline } from '../../legal/frep';
import { computeGarnisheePlan, computeFifaPlan, computeCommittalPlan, computePostJudgmentInterest } from '../../legal/enforcement';
import { stripArgumentativeContent } from '../../legal/affidavits';
import { checkLawyerFilingCompliance } from '../../legal/ethics';
import {
    evaluateLagosJurisdiction,
    selectLagosProcess,
    getLagosProcessSpecification,
    computeLagosDeadline,
    planLagosService,
    validateLagosCompliance,
} from '../../legal/lagos/engines';
import { extractCandidateFactsFromText } from '../../legal/matterFacts';
import { evaluateStrategicPosition, buildStrategyBrief } from '../../legal/strategicReasoning';
import {
    createOperationRecord,
    markOperationPersisted,
    markOperationSessionPrepared,
    markOperationEditorDelivery,
    markOperationAcknowledgement,
    determineRecoveryAction,
    saveOperationToStore,
    type AloaOperationRecord,
} from '../../legal/executionLifecycle';
import { getTenancyNoticePeriod, type TenancyPeriod } from '../../utils/tenancyNoticePeriods';
import { verifyCitation } from '../../legal/citations/verificationHarness';
import { searchPortfolio, toPropertyToolResult } from '../../utils/portfolioContext';
import { JurisdictionCard } from './JurisdictionCard';
import { 
    AloaIcon, MicrophoneIcon, StopIcon, SparklesIcon, ZapIcon, BookmarkIcon, 
    PlusIcon, ClipboardListIcon, ChevronDownIcon, CloudArrowUpIcon, 
    ClipboardIcon, CheckIcon, DocumentIcon,
    SearchIcon, XMarkIcon 
} from '../../constants';
import { TrashIcon, ChevronRightIcon, ArrowPathIcon as HistoryIcon, MessagingIcon as MessageSquareIcon, GlobeIcon, EditIcon, FolderIcon } from '../../constants';
import type { TelemetryIconKey } from '../../assistant/core/activity';

/** Inline agent/skill icons for the compact thinking bar (§7.1): one icon per
 *  activation family, rendered h-3.5 shrink-0 so the single line never wraps. */
const TELEMETRY_ICON_COMPONENTS: Record<TelemetryIconKey, React.FC<{ className?: string }>> = {
    web: GlobeIcon,
    litigation: ClipboardListIcon,
    drafting: EditIcon,
    records: FolderIcon,
    citation: SearchIcon,
    rule: ZapIcon,
};
// NOTE: Button is already imported above from '../ui' — reused for the
// Quick Capture header button (ADR-0004).
import { api } from '../../../convex/_generated/api';
import { analyzeDocument } from '../../agents/AdvancedLegalDocumentIntelligenceAgent';

// URL detection regex — matches http(s):// URLs in user messages
const URL_REGEX = /https?:\/\/[^\s<>"']{4,}/gi;

// ─── Background packet drafting (2026-09-24) ─────────────────────────
// In-flight background drafts are now deduped by the SHARED packet job
// engine (utils/packetJobEngine.ts — runPacketDocDraft): one promise per
// draft session key, a global two-worker limit, a 180s timeout and job
// cancellation. The old card-local pool and module-level in-flight map
// could not enforce any of those once two packets were on screen.
// of double-calling the drafting API for the same document.

// ─── TASK 63: message-save failure surfacing ──────────────────────────
// saveMessageMutation calls were fire-and-forget (`void`) — when a save
// failed (dead network, expired session, backend rejection) the message
// silently never persisted and vanished on the next history reload, with
// no error anywhere. Failures are now reported (console + debounced toast)
// so a "sent" message can't disappear without a trace. Debounced: on a
// dead network every save fails — one toast per 30s, not one per message.
let lastSaveFailureToastAt = 0;
const reportSaveFailure =
    (addToast: (m: React.ReactNode, o?: { type?: 'info' | 'success' | 'error' | 'warning' }) => void) =>
    (err: unknown) => {
        console.warn('[Aloa] Message could not be saved to the server (it will be missing after a reload):', err);
        const now = Date.now();
        if (now - lastSaveFailureToastAt > 30_000) {
            lastSaveFailureToastAt = now;
            addToast('Message not saved — check your connection. It may be missing when you reload.', { type: 'error' });
        }
    };
import { getGlobalAIQueue, validateAPIKey } from '../../utils/aiRequestQueue';
import { draftKeyFor, shouldRestoreDraft } from './draftTransition';
import PIIShieldBadge from './PIIShieldBadge';
import Tooltip from '../Tooltip';
import { SaveToNoteForm } from '../forms/SaveToNoteForm';
import { loadAloaXLibrary } from '../indexer/AloaXView';
import { analyzePartyName, analyzeMatterIntelligence } from '../../utils/defenseUtils';
import { getAssistantName, getAssistantFullName, getChatPlaceholder } from '../../utils/assistantIdentity';
import { ActionCard } from './ActionCard';
import { NoteDetails } from './NoteDetails';
import { ConversationList } from './ConversationList';
import { validateAIResponse } from '../../constants/identityGuardrails';
import { DynamicChatForm } from './DynamicChatForm';
import { useConfirm } from '../ui/ConfirmDialog';

import { Z_CLASS } from '../../overlays/constants';
import { convexUrlFromEnv } from '../../utils/convexEnv';
const SendIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M3.478 2.405a.75.75 0 00-.926.94l2.432 7.905H13.5a.75.75 0 010 1.5H4.984l-2.432 7.905a.75.75 0 00.926.94 60.519 60.519 0 0018.445-8.986.75.75 0 000-1.218A60.517 60.517 0 003.478 2.405z" />
    </svg>
);

// §2.1 (Round 24): the model choice is an explicit LABELLED menu — the old
// ModelBadge silently CYCLED through modes on every click (a hidden
// control). The current model is shown; every option is listed with its
// description. Pure presentational, built on the ui/Button primitive.
const MODEL_OPTIONS: { value: 'auto' | 'flash' | 'pro' | 'research'; label: string; description: string }[] = [
    { value: 'auto', label: 'Auto', description: 'AI picks Flash or Pro per query' },
    { value: 'flash', label: 'Flash', description: 'Fast responses for quick questions' },
    { value: 'pro', label: 'Pro', description: 'Deeper analysis, most capable model' },
    { value: 'research', label: 'Research', description: 'Multi-step reasoning + citations' },
];

const ModelMenu: React.FC<{
    model: string;
    onSelect: (value: 'auto' | 'flash' | 'pro' | 'research') => void;
}> = ({ model, onSelect }) => {
    // ROUND 45: the panel is the shared Menu primitive — portal to body +
    // measured clamping — so it can NEVER clip against the ALOA side
    // panel's overflow-hidden (the owner's clipped AUTO dropdown report,
    // 2026-12-02). The old absolute right-0 panel opened LEFTWARD from a
    // chip near the panel's left edge and was cut off at that edge.
    const [open, setOpen] = React.useState(false);
    const anchorRef = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [open]);
    const active = MODEL_OPTIONS.find((option) => option.value === model);
    return (
        <div ref={anchorRef} className="relative">
            <button
                onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`AI mode: ${active?.label ?? model} — choose mode`}
                title={`AI mode: ${active?.label ?? model}`}
                className="touch-target px-2 py-1 rounded-full text-2xs font-black uppercase tracking-tight transition-all border shadow-sm flex items-center gap-1 bg-surface-2 dark:bg-zinc-800 text-strong dark:text-zinc-100 border-hairline hover:border-primary-400 dark:hover:border-primary-600"
            >
                <SparklesIcon className="w-2.5 h-2.5" />
                {active?.label ?? model}
            </button>
            <Menu
                anchorRef={anchorRef}
                open={open}
                onClose={() => setOpen(false)}
                align="start"
                minWidth={240}
                // ROUND 55 (owner report: the selector ballooned across a
                // phone screen): cap the panel width — descriptions wrap
                // instead of stretching the menu edge-to-edge.
                maxWidth={280}
                ariaLabel="AI mode"
            >
                <MenuLabel>AI mode</MenuLabel>
                {MODEL_OPTIONS.map((option) => (
                    <MenuItem
                        key={option.value}
                        active={option.value === model}
                        description={option.description}
                        onClick={() => {
                            onSelect(option.value);
                            setOpen(false);
                        }}
                    >
                        {option.label}
                    </MenuItem>
                ))}
            </Menu>
        </div>
    );
};

export const AloaChat: React.FC<{
    onDraftStream?: (chunk: string) => void;
    isMobile?: boolean;
    onOpenCapture?: () => void;
    onOpenCourt?: () => void;
    onClosePanel?: () => void;
    /** ALOA OVERHAUL: the typed cross-mode handoff (Vox → Ask, Court → Ask).
     *  Consumed once on change: pre-fills the composer with the bounded text
     *  and, when a matter rides along, scopes the chat to that entity. */
    handoff?: AloaHandoff | null;
    onHandoffConsumed?: () => void;
}> = ({ onDraftStream, isMobile, onOpenCapture, onOpenCourt, onClosePanel, handoff, onHandoffConsumed }) => {
    // ROUND 24 (§1.1/§1.4): the panel's top row owns Close — the old
    // "bulletproof" onPointerDown close handler is gone with the button (a
    // touch that started on it closed the panel even when the user was
    // scrolling away — Phase 0 probe #4). The panel Close uses onClick and
    // is busy-guarded.
    const {
        messages, setMessages, isLoading, setIsLoading, resetChat, aloaState,
        preferredModel, setPreferredModel, localFiles, isFirmSearchEnabled, setIsFirmSearchEnabled,
        activeConversationId, setActiveConversationId, activeView, setActiveView,
        activeNoteId, setActiveNoteId,
        injectedContext, setInjectedContext,
        activity, recentActivity, reportActivity, finishActivity, resetActivity,
    } = useAloa();
    const { matterState } = useMatterState();
    const { executionState } = useExecutionState();
    const { documentState } = useDocumentState();
    const { financeState } = useFinanceState();
    const { coreState, isDataLoaded } = useCoreState();
    const { deleteItem, handleAddResearchNotebook, handleAddResearchSource } = useDataActions();
    const { currentUser, bearerToken } = useAuth();
    const { navigateTo, openModal, openEditor, currentHistoryEntry, isOnline, addToast } = useUI();
    const { isProperty, isAtrium } = useProduct();
    const convex = useConvex();
    const { confirm, ConfirmDialog } = useConfirm();

    // Convex Hooks
    const saveMessageMutation = useMutation(api.myFunctions.saveAloaMessage);
    // PHASE R (2026-12-17): persisted turn lifecycle — early-insert assistant rows
    // (status streaming) and patch each transition (completed | failed), so a
    // remount or page refresh renders an honest in-flight/interrupted state
    // instead of silently showing an unanswered question. truncateAloaMessages
    // makes Regenerate / Edit-and-resend durable (no reload resurrection).
    const updateAloaMessageMutation = useMutation(api.myFunctions.updateAloaMessage);
    const truncateAloaMessagesMutation = useMutation(api.myFunctions.truncateAloaMessages);
    // ── AI OUTPUT AUDIT (Item 3) — every finalized AI response is logged to
    // the firm-scoped ai_output_logs table: assistant, model, confidence,
    // citation coverage, bounded preview. Fire-and-forget: auditing must
    // NEVER block or break the chat response.
    const logAiOutputMutation = useMutation(api.aiAudit.logAiOutput);
    const createConversationMutation = useMutation(api.myFunctions.createAloaConversation);
    const deleteConversationMutation = useMutation(api.myFunctions.deleteAloaConversation);
    const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);
    // DRAFTPRO → SHARED SEVEN-STAGE PIPELINE (2026-12-17 integration): the
    // background packet pre-drafting submits through the same server pipeline
    // as DraftPro's in-editor drafting — classification, firm knowledge
    // retrieval, AST blueprint / free-prose generation, deterministic QC and
    // the agentExecutions ledger. No second drafting engine in the chat.
    const runDraftingPipelineAction = useAction(api.agentExecution.runDraftingPipeline);
    // PACKET JOB LEDGER (resource-control round, 2026-12-27): persistent,
    // idempotent job records (convex/packetJobs.ts). get-or-create dedupes on
    // (firmId, jobId) so repeated clicks / refreshes converge on ONE job;
    // per-document outcomes let a failed document retry alone and let a
    // refresh resume from the server's truth. Fire-and-forget: a ledger
    // failure never breaks drafting.
    const getOrCreatePacketJobMutation = useMutation((api as any).packetJobs.getOrCreatePacketJob);
    const recordPacketDocOutcomeMutation = useMutation((api as any).packetJobs.recordPacketDocOutcome);
    const cancelPacketJobMutation = useMutation((api as any).packetJobs.cancelPacketJob);
    const packetJobLedger = createPacketJobLedger({
        getOrCreatePacketJob: (a) => getOrCreatePacketJobMutation(a),
        recordPacketDocOutcome: (a) => recordPacketDocOutcomeMutation(a),
        cancelPacketJob: (a) => cancelPacketJobMutation(a),
        getPacketJob: (a) => Promise.resolve(null), // recovery goes through getOrCreate's idempotent return
        sessionToken: bearerToken,
    });
    // (V1-A: the dead `getFileUrl = useQuery as any` alias removed — it was
    // declared but never called; real getFileUrl callers forward the bearer.)

    // ─── Phase 2: Proactive Intelligence & Conversation Memory ──────────
    // Use currentUser.firmId (reliably populated from the user document)
    // instead of coreState.firmDetails.id (which is undefined for real
    // admin/staff users because the firms table has _id, not id).
    const firmId = currentUser?.firmId || coreState?.firmDetails?.id;
    const activeTurnOpRef = useRef<AloaOperationRecord | null>(null);
    const userId = currentUser?.id;
    // One-time per-mount cleanup: draft sessions (full HTML + prompt each)
    // previously accumulated forever — pruneStaleDrafts existed but was never
    // called. Run it once the firm id is known.
    React.useEffect(() => {
        if (!firmId) return;
        try {
            const pruned = pruneStaleDrafts(String(firmId));
            if (pruned > 0) console.info(`[AloaChat] pruned ${pruned} stale draft session(s) older than 7 days.`);
        } catch { /* best effort */ }
    }, [firmId]);

    // Fetch cross-session conversation memory for context injection
    const conversationMemory = useQuery(
        api.conversationMemory.getInjectionContext,
        firmId && userId && bearerToken ? { firmId, userId, sessionToken: bearerToken ?? undefined } : 'skip'
    );

    // Fetch un-dismissed proactive insights (deadlines, anomalies, briefings)
    // Only fetch if the user hasn't disabled AI suggestions in settings
    // ROUND D (D6): getInsights is now staff-session-authenticated server-side
    // (was: firmId-only, a cross-firm read hole) — pass the bearer + email.
    const showAiSuggestions = (currentUser as any).showAiSuggestions !== false;
    const proactiveInsights = useQuery(
        api.proactive.getInsights,
        showAiSuggestions && firmId && bearerToken
            ? { firmId, dismissed: false, limit: 10, sessionToken: bearerToken ?? undefined, userEmail: currentUser?.email ?? undefined }
            : 'skip'
    );

    // ─── WORKFLOW INTELLIGENCE: APPROVED AGENT KNOWLEDGE ────────────────
    // Until now only the server drafting pipeline read the knowledge system;
    // chat ignored it entirely. Fetch this agent's approved, authority-ranked
    // knowledge (sanitised server-side against prompt injection) and inject
    // it into the system instruction. Failure degrades to plain chat.
    const agentKeyForKnowledge = isAtrium ? 'aria' : 'aloa';
    const knowledgeQuery = useQuery(
        api.knowledgeSystem.getAgentKnowledge,
        firmId && bearerToken
            ? {
                agentKey: agentKeyForKnowledge,
                product: isAtrium ? 'atrium' : 'vega',
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email ?? undefined,
                maxItems: 8,
            }
            : 'skip'
    );
    const knowledgeContext = (knowledgeQuery as any)?.rendered ?? null;

    // ─── SKILL-DRIVEN ARCHITECTURE (Phase 3): always-present catalogue ────
    // Tiny (<= 2600 chars, renderSkillCatalogueBlock) and static per
    // agent+product — it teaches the assistant what it CAN do and when.
    // The PER-TURN selection (matched procedures + budget-capped folder
    // references) is fetched at send time via getSkillContext with the
    // PII-stripped last user message as the topic hint.
    const skillCatalogueQuery = useQuery(
        api.skillDirectory.getSkillCatalogue,
        firmId && bearerToken
            ? {
                agentKey: agentKeyForKnowledge,
                product: isAtrium ? 'atrium' : 'vega',
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email ?? undefined,
            }
            : 'skip'
    );
    const skillCatalogueBlock = useMemo(
        () => (skillCatalogueQuery && skillCatalogueQuery.length ? renderSkillCatalogueBlock(skillCatalogueQuery as any) : null),
        [skillCatalogueQuery],
    );

    // ─── PHASE 3: execution-ledger wiring for chat-originated drafts ────
    // Thin + non-UI: packet pre-drafts (streamDraft runs) record themselves
    // in the firm's execution ledger so quality becomes trackable over time
    // (the audit's zero-caller finding). A failed start returns null and
    // disables the ledger for that run; complete/fail failures are
    // swallowed — the ledger must never break drafting.
    const draftExecutionLedger = useMemo(() => ({
        start: async (input: { instructions: string; product: string }): Promise<string | null> => {
            try {
                return (await convex.mutation(api.agentExecution.startExecution, {
                    agentKey: 'drafting',
                    executionType: 'client_stream_draft',
                    input,
                    sessionToken: (bearerToken ?? undefined) || undefined,
                })) as string | null;
            } catch (e) {
                console.warn('[DraftLedger] start failed (drafting proceeds unledgered):', e);
                return null;
            }
        },
        complete: async (executionId: string, output: string): Promise<void> => {
            try {
                await convex.mutation(api.agentExecution.completeExecution, {
                    executionId: executionId as any,
                    status: 'completed',
                    output: output.slice(0, 100000),
                    sessionToken: (bearerToken ?? undefined) || undefined,
                });
            } catch (e) { console.warn('[DraftLedger] complete failed:', e); }
        },
        fail: async (executionId: string, errorMessage: string): Promise<void> => {
            try {
                await convex.mutation(api.agentExecution.failExecution, {
                    executionId: executionId as any,
                    errorMessage: errorMessage.slice(0, 2000),
                    sessionToken: (bearerToken ?? undefined) || undefined,
                });
            } catch (e) { console.warn('[DraftLedger] fail failed:', e); }
        },
    }), [convex, bearerToken]);

    // ─── TASK 64 — ACCOUNT / TIER / ONBOARDING AWARENESS ─────────────────
    // The user asked ALOA for help with Getting Started and got nothing
    // useful: the system prompt had NO idea which product the firm is on,
    // what plan/tier they pay for, or which onboarding steps remain. This
    // subscription feeds the same checklist query the sidebar widget uses;
    // the built context block (below, before send) teaches the assistant to
    // (a) answer setup questions concretely, (b) offer to DO the step via
    // its create_matter / create_contact / create_event tools, and (c) never
    // suggest features the current plan doesn't include.
    const onboardingChecklist = useQuery(
        api.myFunctions.getGettingStartedChecklist,
        firmId ? { firmId } : 'skip'
    );

    // TASK 64: the context builder lives in utils/aloaAccountContext.ts
    // (pure + unit-tested). Thin wrapper binds the live firm/checklist data.
    const buildAccountContext = (): string | null =>
        buildAccountContextPure(coreState?.firmDetails as any, onboardingChecklist as any, {
            productFallback: currentUser?.product,
        });

    const [textInput, setTextInput] = useState('');
    // ─── PER-CONVERSATION DRAFT PERSISTENCE ────────────────────────────────
    // Previously: switching conversations called setMessages([]) but kept
    // textInput intact → draft for conversation A was visible in conversation B
    // (context loss + privacy risk if A's draft contained sensitive info).
    // Switching back to A also lost the draft entirely (text was overwritten
    // by typing in B or cleared on send).
    //
    // FIX: keep a Map of conversationId → draft text. When activeConversationId
    // changes, save the outgoing draft and restore the incoming draft.
    // The "no-conversation" key '__new__' handles the new-chat state.
    const draftByConversationRef = useRef<Record<string, string>>({});
    const isRestoringDraftRef = useRef(false);
    const [pendingAttachments, setPendingAttachments] = useState<{ storageId: string; name: string; type: string }[]>([]);
    const [isUploading, setIsUploading] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    // 2026-11-18: duplicate-submission guard. The chat input lives inside a
    // <form onSubmit={…handleSend()}> and AutoExpandingChatInput's send
    // button was an IMPLICIT type="submit" — one tap fired BOTH the button's
    // onClick and the form's onSubmit, so every message was sent twice:
    // duplicated question + duplicated answer (founder report, 2026-11-18).
    // The button is now type="button" (component fix); this guard absorbs
    // double-taps and any other double-fire path that re-delivers the same
    // content within 1.2s. The intentional multi-message queue is unaffected
    // (a human cannot type a second, different message in under 1.2s).
    const lastSendGuardRef = useRef<{ content: string; at: number } | null>(null);
    const [showHistory, setShowHistory] = useState(false);
    const [expandedErrorIds, setExpandedErrorIds] = useState<Set<string>>(new Set());
    const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const chatScrollRef = useRef<HTMLElement>(null);
    // ─── AUTHORITATIVE SCROLL CONTROLLER (2026-12-23 repair) ────────────
    // ONE scroll owner: <main> (flex-1 min-h-0 overflow-y-auto). MessageThread
    // runs EMBEDDED and deliberately owns no scrolling (its contract — the
    // parent owns the viewport). Policy lives in aloaScrollPolicy (pure,
    // unit-tested): pinned within ~80px of the bottom = "following" — new
    // messages and content growth re-pin IMMEDIATELY (never a smooth
    // animation per streamed token); scrolled upward = "reading" — the
    // position is preserved; the down chevron returns to the latest message
    // and re-enables following.
    const isFollowingLatestRef = useRef(true);
    const [isFollowingLatest, setIsFollowingLatestState] = useState(true);
    const [showUpChevron, setShowUpChevron] = useState(false);
    const contentWrapperRef = useRef<HTMLDivElement | null>(null);

    // ─── Reasoning Timer ─────────────────────────────────────────────────
    // Shows how long the current AI request has been running. Started when
    // the turn actually begins EXECUTING (not at send — queue wait is not
    // reasoning), reset to 0 when the response completes.
    const [reasoningTime, setReasoningTime] = useState(0);

    // ─── ASK EMPTY STATE — context-aware suggestions ───────────────────
    // Built from the actual workspace (injected entity, upcoming hearings,
    // open matters, tasks due soon). Never fabricated stats; the screen has
    // an honest loading/fallback notice when data has not arrived yet.
    const askSuggestionInput = useMemo(() => ({
        isAtrium,
        matters: matterState?.matters as any,
        events: executionState?.events as any,
        tasks: executionState?.tasks as any,
        injectedContext,
        dataLoaded: isDataLoaded,
    }), [isAtrium, matterState?.matters, executionState?.events, executionState?.tasks, injectedContext, isDataLoaded]);
    const askSuggestions = useMemo(() => buildAloaSuggestions(askSuggestionInput), [askSuggestionInput]);
    const askNotice = useMemo(() => aloaEmptyStateNotice(askSuggestionInput), [askSuggestionInput]);

    // ─── CROSS-MODE HANDOFF CONSUMPTION (ALOA OVERHAUL) ─────────────────
    // Vox → Ask / Court → Ask: the typed handoff pre-loads the composer with
    // its bounded text and, when the matter rides along, injects the matter
    // entity so the answer is grounded in THIS matter's records. Consumed
    // exactly once (the panel clears it) — never re-fired on rerender.
    useEffect(() => {
        if (!handoff || handoff.destinationMode !== 'ask') return;
        const text = (handoff.text || '').trim();
        if (text) {
            setTextInput(text.slice(0, MAX_HANDOFF_TEXT_CHARS));
        }
        if (handoff.matterId) {
            const matter = matterState.matters.find(m => m.id === handoff.matterId);
            setInjectedContext({
                entityType: 'matter',
                entityId: handoff.matterId,
                entityName: handoff.matterTitle || matter?.title || handoff.matterId,
                payload: {},
            });
        }
        onHandoffConsumed?.();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [handoff?.id]);

    // ─── ALOA ACTIVITY STATUS (shared typed contract) ───────────────────
    // The old component-local `aloaStatus` string vanished on remount (panel
    // close → reopen mid-generation left a bare cursor). Every stage now
    // routes through the provider-held activity contract
    // (src/assistant/core/activity.ts) — it survives remount, carries a real
    // stage type, and keeps a small trail of completed stages.
    const setAloaStatus = (label: string) => {
        if (!label) {
            finishActivity();
            return;
        }
        // TURN TELEMETRY: the truthful stage label the turn is currently at —
        // the error card names the failed stage from this record (§5: identify
        // the failed stage).
        turnRetrievalRef.current.lastStage = label;
        reportActivity(activityFromLabel(label));
    };

    // ─── Insight Detail Panel ───────────────────────────────────────────
    // When the user clicks a proactive insight badge, this opens a detail
    // panel showing each insight with actionable buttons (Go to Matter, etc.)
    const [showInsightPanel, setShowInsightPanel] = useState<'critical' | 'warning' | null>(null);

    // ─── Insight Dismiss ────────────────────────────────────────────────
    // Allows the user to dismiss individual insights or snooze them.
    const dismissInsightMutation = useMutation(api.proactive.dismissInsight);
    const handleDismissInsight = async (insightId: string) => {
        try {
            await dismissInsightMutation({ insightId: insightId as any, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
            addToast('Insight dismissed.', { type: 'info' });
        } catch (e) {
            console.warn('[Dismiss Insight] failed:', e);
        }
    };

    // Workflow Intelligence (2026-12-17): "Remind me later" is a REAL snooze
    // now — the insight hides for the window (server-side snoozedUntil) and
    // resurfaces on its own, instead of a fake dismiss-and-forget.
    const handleSnoozeInsight = async (insightId: string) => {
        try {
            await dismissInsightMutation({ insightId: insightId as any, snoozeMinutes: 120, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
            addToast('Snoozed for 2 hours — it will come back on its own.', { type: 'info' });
        } catch (e) {
            console.warn('[Snooze Insight] failed:', e);
        }
    };

    // ─── Web Fetch Results (for UI display) ──────────────────────────────
    // When ALOA fetches web content (either from URLs in the user's message
    // or from auto-searching in research mode), the results are stored here
    // and displayed in collapsible panels (like expandable search results).
    //
    // The `content` field stores the full fetched text (up to 8000 chars)
    // so it can be pushed to the Research Studio as a source. It's populated
    // after the deep-fetch step completes.
    const [webFetchResults, setWebFetchResults] = useState<Array<{
        url: string;
        title: string;
        success: boolean;
        snippet: string;
        content?: string;  // full fetched text (for "Push to Research")
    }> | null>(null);
    // Collapsed state for the web results panel — user can click the chevron
    // to collapse/expand. NOT dismissable (the X is gone). Results persist
    // so the user can still "Push to Research" after the response completes.
    const [webResultsCollapsed, setWebResultsCollapsed] = useState(false);

    // Refs for callbacks
    // (Live-session refs removed 2026-11-19: the old Gemini Live voice mode
    // is deleted — ALOA's only voice surface is the Whisper-backed Quick
    // Capture opened from the header mic / Sidebar / Dashboard card.)
    const isGeneratingRef = useRef<boolean>(false);
    const aiQueueRef = useRef(getGlobalAIQueue());

    // ─── Chat Input Ref ─────────────────────────────────────────────────
    // Used to auto-focus the input after Stop/response completion
    const chatInputRef = useRef<HTMLTextAreaElement>(null);

    // ─── Stop Request (Kill Switch) ─────────────────────────────────────
    // When the user clicks "Stop", we abort the current AI request via
    // the queue's AbortController, clean up the loading state, and
    // return ALOA to an idle, responsive state.
    const handleStopRequest = useCallback(() => {
        aiQueueRef.current.cancelAll();
        setIsLoading(false);
        finishActivity('cancelled');
        setReasoningTime(0);
        isGeneratingRef.current = false;
        // Remove any empty model message (the streaming placeholder)
        setMessages(prev => prev.filter(m => m.content || m.attachments || m.toolAction || m.isError));
        addToast('Request cancelled.', { type: 'info' });
        // Auto-focus back to the chat input so the user can continue
        setTimeout(() => chatInputRef.current?.focus(), 100);
    }, [addToast, finishActivity, setMessages]);

    // ─── Citation Registry (per-conversation) ────────────────────────────
    // Populated when ALOA responds in research mode with [1], [2] markers
    // and a "## Sources" block. When the user sends the content to DraftPro,
    // the citations travel with it so they appear in the draft.
    const citationRegistryRef = useRef<CitationRegistry>(new CitationRegistry());

    // ─── TURN EXECUTION TELEMETRY (owner directive §4–§7) ────────────────
    // Real execution facts of the CURRENT turn, reset at send and read at
    // finalization:
    //   • corpus/web retrieval states — from the retrieval dossier + the
    //     Rules & Forms closure (NOT inferred from UI state);
    //   • toolErrors — counted in handleToolExecution when a tool returns an
    //     error, so failed tools can never inflate confidence;
    //   • lastStage — the truthful activity label the turn failed at (the
    //     error card names the failed stage);
    //   • activatedSkills/tools — what actually ran this turn (island icons).
    const turnRetrievalRef = useRef<{
        corpus?: { state: 'results' | 'empty' | 'unavailable' | 'timeout' | 'partial' | 'skipped'; hitCount: number };
        web?: { state: 'results' | 'empty' | 'unavailable' | 'timeout' | 'partial' | 'skipped'; resultCount: number; queries: string[] };
        toolErrors: number;
        lastStage: string;
        activatedTools: string[];
        activatedSkills: Array<{ skillKey: string; name: string }>;
    }>({ toolErrors: 0, lastStage: '', activatedTools: [], activatedSkills: [] });

    // Reactive mirror of the ref's activation facts (the ref alone does not
    // re-render the bar): the compact single-line thinking bar reads THIS
    // state for its inline agent/skill icons (§7.1 — real activations only,
    // deduped through the icon contract, capped so the line never wraps).
    const [turnTelemetryIcons, setTurnTelemetryIcons] = useState<ReturnType<typeof telemetryIconKeysForTurn>>([]);
    const syncTurnTelemetryIcons = () => {
        setTurnTelemetryIcons(telemetryIconKeysForTurn(
            turnRetrievalRef.current.activatedSkills,
            turnRetrievalRef.current.activatedTools,
        ));
    };

    // ─── AI TRUST SIGNALS (Item 3) ───────────────────────────────────────
    // Every finalized AI output is (a) assessed for confidence, (b) scanned
    // for unverified [n] citation markers, and (c) written to the firm's
    // ai_output_logs audit trail. The assessment is ALSO recomputed lazily
    // at render time for messages that predate these fields — trust signals
    // must appear on historical AI output too, not just new responses.
    const auditAiOutput = useCallback((
        text: string,
        opts: {
            model?: string; conversationId?: string; messageKind?: string;
            confidence?: { level: 'high' | 'moderate' | 'low'; score: number; indicators: string[] };
            citationCount?: number; unverifiedCitationCount?: number;
        },
    ) => {
        try {
            const payload = buildAiAuditPayload({
                assistant: getAssistantName(isProperty),
                text,
                model: opts.model,
                conversationId: opts.conversationId,
                messageKind: opts.messageKind,
                confidence: opts.confidence,
                citationCount: opts.citationCount,
                unverifiedCitationCount: opts.unverifiedCitationCount,
            });
            void logAiOutputMutation({
                firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                userEmail: currentUser?.email,
                sessionToken: (bearerToken ?? undefined) || undefined,
                userId: currentUser?.id,
                ...payload,
            } as any).catch((e: any) => console.warn('[aiAudit] log failed (chat continues):', e?.message || e));
        } catch {
            // audit must never break the chat
        }
    }, [logAiOutputMutation, isProperty, currentUser, coreState.firmDetails, bearerToken]);

    /** Trust bundle for a rendered model message — persisted fields first,
     *  lazy recompute for legacy messages. Pure + cheap (text heuristics). */
    const trustForMessage = useCallback((msg: any) => {
        const content = typeof msg?.content === 'string' ? msg.content : '';
        const citationNumbers: number[] = Array.isArray(msg?.citations?.citations)
            ? msg.citations.citations.map((c: any) => Number(c?.number)).filter((n: number) => Number.isFinite(n))
            : [];
        const markers = findCitationMarkers(content);
        const confidence = msg?.aiConfidence ?? assessConfidence(content, {
            citationMarkers: markers,
            verifiedCitationNumbers: citationNumbers,
            hasSourcesBlock: citationNumbers.length > 0,
        });
        const unverified = msg?.unverifiedCitations ?? findUnverifiedCitationNumbers(content, citationNumbers);
        return { confidence, unverified, verified: citationNumbers };
    }, []);

    const [pendingQueueCount, setPendingQueueCount] = useState(0);

    const openModalRef = useRef(openModal);
    // ROUND 24: the chat pane still needs to close the panel itself for
    // stored actions that navigate away (close-then-open-modal). The panel
    // owns the Close button; this is the pane-side escape hatch.
    const onClosePanelRef = useRef(onClosePanel);
    const navigateToRef = useRef(navigateTo);
    const openEditorRef = useRef(openEditor);

    // ─── Pre-opened DraftPro tab (popup-safe pattern) ──────────────────
    // Browsers block window.open() if it's not called within a user-gesture
    // call stack. By the time the AI responds with a `start_drafting` tool
    // call (after multiple awaits + a multi-second LLM round-trip), the
    // user gesture is long gone and the popup is blocked.
    //
    // FIX: In handleSend, BEFORE any await, we synchronously open a blank
    // tab if the user's message looks like a draft request. We hold the
    // Window proxy in this ref. When the AI later decides to draft, we
    // navigate the held tab to the editor URL instead of calling
    // window.open() (which would be blocked).
    //
    // If the AI doesn't end up drafting, we close the armed tab after a
    // timeout so the user isn't left with a stray blank tab.
    const armedDraftTabRef = useRef<Window | null>(null);
    const armedDraftTabTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Track whether the armed tab has been navigated to a real URL.
    // Previously we checked location.href.includes('blank') which was
    // fragile — if the user's message contained the word "blank" (e.g.
    // "draft a blank lease"), the URL-encoded query string would match
    // and the timer would erroneously close an active editor tab.
    const armedDraftTabNavigatedRef = useRef(false);

    /**
     * Detect whether a user message looks like a draft request.
     * If so, we pre-open a blank tab synchronously (in the user gesture)
     * so window.open() isn't blocked later by the popup blocker.
     */
    const maybeArmDraftTab = (message: string) => {
        if (typeof window === 'undefined') return;
        // Only on desktop — mobile doesn't use tabs
        if (window.innerWidth < 768) return;
        // Skip if running in Capacitor native
        if ((window as any).Capacitor?.isNativePlatform?.()) return;

        const draftKeywords = /\b(draft|generate|write me|create.*(?:agreement|contract|motion|letter|notice|pleading|affidavit|deed|lease|tenancy|will|petition|summons|brief|memo|memorandum))\b/i;
        if (!draftKeywords.test(message)) return;

        // Close any previously armed tab that wasn't used
        if (armedDraftTabRef.current && !armedDraftTabRef.current.closed) {
            // Don't close if it has actual content (user navigated it)
            try {
                if (armedDraftTabRef.current.location.href === 'about:blank' || armedDraftTabRef.current.location.href === '') {
                    armedDraftTabRef.current.close();
                }
            } catch {
                // cross-origin — can't read location, leave it
            }
        }
        // Clear any previous auto-close timer
        if (armedDraftTabTimerRef.current) {
            clearTimeout(armedDraftTabTimerRef.current);
        }

        // Open a blank tab WITHIN the user gesture — this is the critical
        // call that must happen synchronously (no await before it).
        // Use a real same-origin URL instead of 'about:blank' because
        // some browsers block about:blank popups even in user gestures.
        const tabName = `draftpro-armed-${Date.now()}`;
        const win = window.open('about:blank', tabName);
        if (win) {
            armedDraftTabRef.current = win;
            // Show a loading message so the user knows something is happening
            try {
                win.document.write(`
                    <html><head><title>Opening DraftPro…</title>
                    <style>
                        body { margin:0; display:flex; align-items:center; justify-content:center; height:100vh; background:#0f172a; color:#f8fafc; font-family:Inter,system-ui,sans-serif; }
                        .spinner { width:32px; height:32px; border:3px solid rgba(255,255,255,0.1); border-top-color:#10b981; border-radius:50%; animation:spin 1s linear infinite; margin-right:12px; }
                        @keyframes spin { to { transform:rotate(360deg) } }
                    </style></head>
                    <body><div class="spinner"></div><div>Preparing DraftPro…</div></body></html>
                `);
            } catch {
                // ignore — some browsers block document.write on cross-origin tabs
            }

            // Auto-close the armed tab if the AI doesn't draft within 90s.
            // Was 30s — too short for reasoning/thinking models that take
            // 30-60s to respond. Now matches the DraftPro safety timeout.
            armedDraftTabTimerRef.current = setTimeout(() => {
                // Only close if the tab hasn't been navigated to a real URL yet
                if (!armedDraftTabNavigatedRef.current && armedDraftTabRef.current && !armedDraftTabRef.current.closed) {
                    try {
                        if (armedDraftTabRef.current.location.href === 'about:blank' ||
                            armedDraftTabRef.current.location.href === '') {
                            armedDraftTabRef.current.close();
                        }
                    } catch {
                        // cross-origin — can't verify, leave it
                    }
                }
                armedDraftTabRef.current = null;
                armedDraftTabTimerRef.current = null;
            }, 90000);
        }
    };

    /**
     * Navigate the armed draft tab to the editor URL. Called from the
     * `start_drafting` tool handler when the AI decides to draft.
     * Returns true if the tab was successfully navigated, false otherwise.
     */
    const navigateArmedDraftTab = (url: string): boolean => {
        if (armedDraftTabRef.current && !armedDraftTabRef.current.closed) {
            try {
                armedDraftTabRef.current.location.href = url;
                armedDraftTabRef.current.focus();
                // Mark as navigated so the auto-close timer won't close it
                armedDraftTabNavigatedRef.current = true;
                // Clear the auto-close timer — the tab is now in use
                if (armedDraftTabTimerRef.current) {
                    clearTimeout(armedDraftTabTimerRef.current);
                    armedDraftTabTimerRef.current = null;
                }
                armedDraftTabRef.current = null;
                return true;
            } catch {
                // cross-origin error — can't navigate, fall through
                armedDraftTabRef.current = null;
            }
        }
        return false;
    };

    useEffect(() => {
        openModalRef.current = openModal;
        onClosePanelRef.current = onClosePanel;
        navigateToRef.current = navigateTo;
        openEditorRef.current = openEditor;
    }, [openModal, navigateTo, openEditor, onClosePanel]);

    // ─── AUTHORITATIVE SCROLL CONTROLLER — handlers ─────────────────────
    // All scrolling targets the CONTAINER (chatScrollRef.scrollTo) — never
    // scrollIntoView, which climbs the ancestor chain and scrolls the app
    // shell behind the drawer (the desync/jump defect).
    const scrollSyncRafRef = useRef<number | null>(null);
    const resizeRafRef = useRef<number | null>(null);

    const syncViewportState = useCallback(() => {
        const el = chatScrollRef.current;
        if (!el) return;
        const snap = { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
        const following = isFollowingLatestSnapshot(snap);
        isFollowingLatestRef.current = following;
        setIsFollowingLatestState(following);
        setShowUpChevron(shouldShowJumpToStart(snap));
    }, []);

    const handleChatScroll = useCallback(() => {
        // rAF-coalesced: one layout read + state commit per frame for bursty
        // scroll events and streaming re-render storms.
        if (scrollSyncRafRef.current !== null) return;
        scrollSyncRafRef.current = requestAnimationFrame(() => {
            scrollSyncRafRef.current = null;
            syncViewportState();
        });
    }, [syncViewportState]);

    /** Jump to the latest message. `immediate` while streaming/following (no
     *  animation pile-up); `smooth` for deliberate navigation. */
    const pinToBottom = useCallback((mode: ScrollMode = 'immediate') => {
        const el = chatScrollRef.current;
        if (!el) return;
        isFollowingLatestRef.current = true;
        setIsFollowingLatestState(true);
        el.scrollTo({
            top: pinnedScrollTop({ scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }),
            behavior: mode === 'smooth' ? 'smooth' : 'auto',
        });
    }, []);

    const scrollToTop = useCallback(() => {
        const el = chatScrollRef.current;
        if (!el) return;
        // Deliberate navigation to the beginning: reading mode, not following.
        isFollowingLatestRef.current = false;
        setIsFollowingLatestState(false);
        setShowUpChevron(false);
        el.scrollTo({ top: 0, behavior: 'smooth' });
    }, []);

    const scrollToBottom = useCallback(() => {
        // Down chevron: return to the latest message AND re-enable following.
        pinToBottom('smooth');
    }, [pinToBottom]);

    // "Load earlier messages" PREPENDS rows ABOVE the viewport — without
    // compensation the reading position drifts by exactly the inserted
    // height. Capture the anchor before, restore it after the rows commit.
    const handleLoadEarlier = useCallback(() => {
        const el = chatScrollRef.current;
        const before = el
            ? { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight }
            : null;
        setHistoryLimit(l => Math.min(500, l + 120));
        // Double rAF: first frame commits the React update, second lets the
        // browser lay out the new rows before we compensate scrollTop.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (!el || !before) return;
            el.scrollTop = anchorAfterPrepend(before, { scrollHeight: el.scrollHeight });
        }));
    }, []);

    // ─── PHASE R: REACTIVE SERVER HISTORY (replaces the one-shot load effect)
    // The old effect fetched history once per conversation switch with
    // `convex.query` and setMessages(history...) — an async overwrite that
    // raced the live stream (a fetch started before a response landed would
    // clobber the streaming placeholder on resolution, after which every
    // chunk mapped onto a message id that no longer existed — "thinks
    // forever then nothing", "visible only after navigating away and back").
    // The reactive useQuery instead MERGES into the optimistic layer (see
    // mergeAloaHistory): server completions arrive live, conversation
    // switches swap rows automatically, and the stale-overwrite race is
    // structurally impossible.
    // PHASE A residual (audit §12): paginated reactive history — the newest
    // window loads first; "Load earlier messages" (rendered above the
    // thread) raises the window. The merge is id-keyed so a capped window
    // never corrupts optimistic rows; the limit resets on conversation
    // switch.
    const [historyLimit, setHistoryLimit] = useState(80);
    useEffect(() => { setHistoryLimit(80); }, [activeConversationId]);
    const serverHistory = useQuery(api.myFunctions.getAloaMessages,
        activeConversationId
            ? { conversationId: activeConversationId, limit: historyLimit, sessionToken: (bearerToken ?? undefined) }
            : 'skip');
    // A full window means older rows may exist (the query clamps at 500).
    const mayHaveOlderMessages = (serverHistory?.length ?? 0) >= historyLimit;

    // Re-render ticker so orphaned live rows (status streaming/queued, their
    // generating process died with a page refresh) resolve into honest
    // failed cards even when nothing else re-renders. 30 s cadence — the
    // resolution deadline is STALE_TURN_MS (130 s).
    const [, setMergeTick] = useState(0);
    useEffect(() => {
        const t = setInterval(() => setMergeTick(x => (x + 1) % 100000), 30_000);
        return () => clearInterval(t);
    }, []);

    const displayMessages = React.useMemo(
        () => mergeAloaHistory(serverHistory, messages as any[], {
            conversationId: activeConversationId,
            now: Date.now(),
        }),
        // `serverHistory` identity changes on every server transition;
        // `messages` on every optimistic update. Both re-merge deterministically.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [serverHistory, messages, activeConversationId, bearerToken],
    );

    /** PHASE R: strip undefined values from a server patch — Convex patch
     *  rejects undefined fields; we only ever send present ones. */
    const cleanPatch = useCallback((p: Record<string, any>): Record<string, any> =>
        Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Record<string, any>,
    []);

    /** The optimistic layer, tagged with the conversation it belongs to.
     *  PHASE R: conversation switches no longer wipe the in-flight turn —
     *  the merge keeps entries scoped to the conversation they were sent in,
     *  so switching away and back mid-stream shows the live progress. */
    const tagOptimistic = useCallback((entries: AloaMessage[], convId: string | null): any[] =>
        entries.map(e => ({ ...(e as any), __convId: convId })),
    []);

    // ─── FOLLOW-AWARE AUTO-SCROLL (replaces the forced scrollIntoView) ────
    // The old effect scrolled to the bottom on EVERY displayMessages/isLoading
    // identity change — per streamed token — ignoring whether the user had
    // scrolled up to read (the "always scroll to the bottom" defect). The new
    // policy keys on the PRIMITIVE last-message id (pure re-renders never
    // re-run it), jumps on the user's own send, stays pinned ONLY while
    // following, and preserves the reading position otherwise. Conversation
    // switches and first hydration land on the latest message.
    const lastDisplayId = displayMessages.length > 0 ? String(displayMessages[displayMessages.length - 1]?.id ?? '') : '';
    const prevLastIdRef = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (!lastDisplayId) return;
        const firstSight = prevLastIdRef.current === null;
        const isNew = lastDisplayId !== prevLastIdRef.current;
        prevLastIdRef.current = lastDisplayId;
        if (!firstSight && !isNew) return;
        if (firstSight || isFollowingLatestRef.current) {
            pinToBottom('immediate');
        }
        // Not following: the user is reading history — preserve position.
    }, [lastDisplayId, pinToBottom]);

    // Conversation switch (or new-chat reset): land on the SELECTED
    // conversation's latest position with following re-enabled.
    const prevConvRef = useRef<string | null | undefined>(undefined);
    useLayoutEffect(() => {
        if (prevConvRef.current === activeConversationId) return;
        prevConvRef.current = activeConversationId;
        isFollowingLatestRef.current = true;
        setIsFollowingLatestState(true);
        prevLastIdRef.current = null; // next rows arrive = first sight → jump
        requestAnimationFrame(() => pinToBottom('immediate'));
    }, [activeConversationId, pinToBottom]);

    // ─── CONTENT-GROWTH RE-PIN (ResizeObserver on the content wrapper) ────
    // Content height changes when markdown, citations, tool output,
    // attachments, error cards, draft previews or expandable panels finish
    // rendering — none of which change the messages array. While following,
    // maintain the bottom (immediate, rAF-coalesced — never one smooth
    // animation per change, and never an observer feedback loop: setting
    // scrollTop changes neither the wrapper's nor the container's box size).
    // While reading, leave scrollTop untouched — preserveReadingPosition.
    useEffect(() => {
        const el = chatScrollRef.current;
        const wrap = contentWrapperRef.current;
        if (!el || !wrap || typeof ResizeObserver === 'undefined') return;
        const onGrowth = () => {
            if (resizeRafRef.current !== null) return;
            resizeRafRef.current = requestAnimationFrame(() => {
                resizeRafRef.current = null;
                if (isFollowingLatestRef.current) {
                    el.scrollTop = el.scrollHeight; // clamps to the exact bottom
                }
            });
        };
        const roContent = new ResizeObserver(onGrowth);
        roContent.observe(wrap);
        // The composer/viewport lives OUTSIDE the wrapper: observing the
        // container itself catches clientHeight changes (composer growth,
        // drawer resize, mobile keyboard) the wrapper cannot see.
        const roViewport = new ResizeObserver(onGrowth);
        roViewport.observe(el);
        const onWindowResize = () => onGrowth();
        window.addEventListener('resize', onWindowResize);
        return () => {
            roContent.disconnect();
            roViewport.disconnect();
            window.removeEventListener('resize', onWindowResize);
            if (scrollSyncRafRef.current !== null) { cancelAnimationFrame(scrollSyncRafRef.current); scrollSyncRafRef.current = null; }
            if (resizeRafRef.current !== null) { cancelAnimationFrame(resizeRafRef.current); resizeRafRef.current = null; }
        };
        // Refs are stable for the lifetime of the component.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ─── DRAFT RESTORE ON CONVERSATION SWITCH ─────────────────────────────
    // When the user switches to a different conversation (or starts a new chat),
    // restore that conversation's saved draft. The previous draft was already
    // saved by the textInput autosave effect below.
    //
    // TASK 63 FIX: the '__new__' → real-id transition is NOT a user switch —
    // it's the send flow's createConversationMutation resolving (seconds late
    // on slow networks). Restoring on that transition wiped the text the user
    // was actively typing ("message just disappears and does not send").
    // The promotion is now skipped; the autosave effect migrates in-progress
    // typing to the new key on the same render cycle. See draftTransition.ts.
    const prevConvKeyRef = useRef<string | null>(null);
    useEffect(() => {
        const key = draftKeyFor(activeConversationId);
        if (shouldRestoreDraft(prevConvKeyRef.current, key)) {
            isRestoringDraftRef.current = true;
            setTextInput(draftByConversationRef.current[key] || '');
            // Clear pending attachments too — they belonged to the previous conv
            setPendingAttachments([]);
            // Release the guard on next tick so the autosave effect can run again
            setTimeout(() => { isRestoringDraftRef.current = false; }, 0);
        }
        // ALOA overhaul (defect A6): the first send in a brand-new chat
        // promotes '__new__' to the real conversation id. The message is now
        // in the thread, so the new-chat draft mirror must not survive — it
        // used to sit in sessionStorage forever and could surface in a later
        // fresh conversation.
        if (prevConvKeyRef.current === '__new__' && key !== '__new__') {
            try { clearComposerDraft('__new__'); } catch { /* private mode */ }
        }
        prevConvKeyRef.current = key;
    }, [activeConversationId]);

    // ─── DRAFT AUTOSAVE (debounced) ───────────────────────────────────────
    // Saves the current textInput to the active conversation's draft slot.
    // Skipped while restoring a draft to avoid clobbering the restore with
    // the empty string from the previous render cycle.
    useEffect(() => {
        if (isRestoringDraftRef.current) return;
        const key = draftKeyFor(activeConversationId);
        // Only save non-empty drafts to avoid overwriting a saved draft with ''
        // when the input briefly flickers empty during a render.
        if (textInput || draftByConversationRef.current[key]) {
            draftByConversationRef.current[key] = textInput;
            // §2.5 (Round 24): the draft also survives panel close/reopen and
            // segment switches — mirrored to sessionStorage under the same
            // per-conversation key.
            try { writeComposerDraft(activeConversationId, textInput); } catch { /* private mode / quota */ }
        } else {
            // ALOA overhaul (defect A6): the composer is genuinely empty — the
            // send path just accepted the message. The old code only removed
            // the mirror inside the guard above, which is false exactly here,
            // so the submitted text stayed in sessionStorage and was restored
            // into the composer on the next mount. Remove it explicitly.
            try { clearComposerDraft(activeConversationId); } catch { /* private mode */ }
        }
    }, [textInput, activeConversationId]);

    // §2.5: on a FRESH mount (panel reopen / segment switch back), the
    // sessionStorage draft restores into the composer — in-memory drafts
    // win when they exist (same-session conversation switches).
    // Expired drafts are pruned first so a week-old half-typed note can never
    // resurface (the same TTL the draftpro drafts already have).
    useEffect(() => {
        try { pruneComposerDrafts(); } catch { /* private mode */ }
        const key = draftKeyFor(activeConversationId);
        if (draftByConversationRef.current[key]) return;
        try {
            const stored = readComposerDraft(activeConversationId);
            if (stored) {
                isRestoringDraftRef.current = true;
                setTextInput(stored);
                setTimeout(() => { isRestoringDraftRef.current = false; }, 0);
            }
        } catch { /* private mode */ }
        // mount-only: the active conversation at mount time
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const mapToolToModal = (toolName: string, args: any): { modalType: ModalType, mappedArgs: any } | null => {
        const normalizedName = toolName.toLowerCase();

        return (
            normalizedName === 'create_matter' ? { modalType: 'newMatter', mappedArgs: args } :
            normalizedName === 'create_contact' ? { modalType: 'newContact', mappedArgs: args } :
            normalizedName === 'create_property' ? { modalType: 'newProperty', mappedArgs: args } :
            normalizedName === 'create_task' ? { modalType: 'newTask', mappedArgs: args } :
            normalizedName === 'create_event' ? { modalType: 'newEvent', mappedArgs: args } :
            normalizedName === 'open_matter_ingestion_wizard' ? { modalType: 'matterIngestion', mappedArgs: args } :
            null
        );
    };

    /**
     * Best-effort web search: Convex server-side action first (no CORS
     * proxies, real UA, Nigerian-results bias), client CORS-proxy as the
     * fallback. Shared by the search_web tool handler and the research-mode
     * auto-search flow. (Task 69 — replaces the proxy-only path that
     * silently died whenever the public proxies were rate-limited.)
     *
     * RETRIEVAL REFORM (owner directive §3.2): the caller can now tell an
     * EMPTY result set (search succeeded, nothing relevant) apart from an
     * UNAVAILABLE channel (all paths failed) and a TIMEOUT — an empty search
     * is NOT a failed execution, and a failed search never terminates the
     * legal response (the retrieval hierarchy continues at the corpus /
     * base-reasoning tiers — see src/assistant/core/retrieval.ts).
     */
    const searchWebBest = async (query: string): Promise<{ success: boolean; results: any[]; query: string; state: 'results' | 'empty' | 'unavailable' | 'timeout' }> => {
        // Server path first.
        let serverTimedOut = false;
        try {
            // ROUND QA (§3): the web-research proxy is session-gated now.
            // RELIABILITY FIX (2026-12-27): bounded at 20 s — the server
            // search previously had NO timeout, so a stalled backend held the
            // turn open forever before the client fallback could run.
            const res: any = await Promise.race([
                convex.action(api.webFetch.searchWeb, { query, sessionToken: (bearerToken ?? undefined) || undefined }),
                new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Web search timed out (20s).')), 20_000)),
            ]);
            if (res?.success && Array.isArray(res.results) && res.results.length > 0) {
                return { success: true, results: res.results, query, state: 'results' };
            }
            if (res?.success) {
                // The server reached the engine and parsed zero results.
                return { success: false, results: [], query, state: 'empty' };
            }
            const serverErr = String(res?.error || '');
            serverTimedOut = /TIMEOUT/i.test(serverErr);
        } catch (e: any) {
            serverTimedOut = /timeout|timed out|abort/i.test(String(e?.message || e || ''));
            console.warn('[searchWebBest] server path failed:', e?.message || e);
        }
        try {
            const { searchWebClient } = await import('../../utils/webFetchClient');
            const clientRes = await searchWebClient(query);
            if (clientRes.success && Array.isArray(clientRes.results) && clientRes.results.length > 0) {
                return { success: true, results: clientRes.results, query, state: 'results' };
            }
            // Client search completed but found nothing relevant.
            if (clientRes.success) return { success: false, results: [], query, state: 'empty' };
            // All client paths failed after the server path also failed.
            return {
                success: false,
                results: [],
                query,
                state: serverTimedOut ? 'timeout' : 'unavailable',
            };
        } catch (e: any) {
            console.warn('[searchWebBest] client fallback failed:', e?.message || e);
            const msg = String(e?.message || e || '');
            return {
                success: false,
                results: [],
                query,
                state: serverTimedOut || /timeout|timed out|abort/i.test(msg) ? 'timeout' : 'unavailable',
            };
        }
    };

    /**
     * FIRST TIER of the retrieval hierarchy (owner directive §3.1): the
     * internal Nigerian legal corpus — Rules & Forms provisions + court
     * forms, jurisdiction-scoped to the firm's state of practice, with
     * verification + currency caveats carried per entry. Shared by the
     * chat grounding closure (inside execute) and the search_web tool
     * fallback (inside handleToolExecution). Tenant isolation is enforced
     * SERVER-SIDE (legalKnowledge derives the caller from the verified
     * session — the client never picks the firm).
     *
     * Returns a STRUCTURED outcome: the rendered text block, the usable
     * hit count and honest availability flags — an empty corpus is
     * 'empty', an unreachable corpus is 'unavailable'/'timeout'. An empty
     * retrieval is NEVER conflated with a failed execution.
     */
    const searchLegalCorpus = async (query: string): Promise<{ text: string; hitCount: number; unavailable?: boolean; timedOut?: boolean }> => {
        if (!query || !query.trim()) return { text: '', hitCount: 0 };
        // RELIABILITY FIX (2026-12-27, "stuck at Checking rules & forms"):
        // every await below used to be UNBOUNDED — a dead Convex WebSocket or
        // a stalled backend pinned the turn (and this status label) forever.
        // Each stage is now raced against a hard budget; a timeout degrades to
        // the honest 'unavailable' disclosure and the turn continues.
        const CORPUS_STAGE_TIMEOUT_MS = 20_000;
        const withCorpusTimeout = async <T,>(p: Promise<T>, what: string): Promise<T> => {
            let timer: ReturnType<typeof setTimeout> | null = null;
            try {
                return await Promise.race([
                    p,
                    new Promise<never>((_, reject) => {
                        timer = setTimeout(
                            () => reject(new Error(`Rules & forms ${what} timed out (${CORPUS_STAGE_TIMEOUT_MS / 1000}s).`)),
                            CORPUS_STAGE_TIMEOUT_MS,
                        );
                    }),
                ]);
            } finally {
                if (timer) clearTimeout(timer);
            }
        };
        try {
            setAloaStatus('Checking rules & forms…');
            const { generateEmbedding } = await import('../../utils/aiUtils');
            const queryEmbedding = await withCorpusTimeout(generateEmbedding(query), 'embedding');
            // V5 (jurisdiction correctness): retrieval is jurisdiction-scoped —
            // a Delta or Kano procedural query must not surface Lagos HC 2019 /
            // Lagos Tenancy Law provisions as "authoritative" anchors.
            const firmState = (coreState.firmDetails as any)?.defaultStateOfPractice;
            const results: any[] = await withCorpusTimeout(convex.action(api.legalKnowledge.searchKnowledge, {
                queryEmbedding,
                sessionToken: (bearerToken ?? undefined) || undefined,
                userEmail: currentUser?.email,
                limit: 6,
                ...(firmState ? { jurisdictionKey: firmState } : {}),
            }), 'search');
            if (!results || results.length === 0) {
                // V5 (corpus honesty): an empty corpus result is DISCLOSED to
                // the model instead of silently returning "".
                return {
                    text: "[RULES & FORMS ENGINE: no matching entries in the built-in coverage for this query. Tell the user plainly that the built-in rules & forms corpus does not cover this query, and that they must verify against the primary source (the current rules of court / statute).]",
                    hitCount: 0,
                };
            }
            const text = results.map((r: any) => {
                const unverified = r.verificationStatus === 'needs_founder_review'
                    ? ' [pending founder verification]' : '';
                // Workstream B (2026-11-24): currency caveat — the grounding
                // prompt must never let the model assert a repealed/superseded
                // or unverified provision as current law.
                const currency = String(r.currencyStatus || 'unverified_archive');
                const currencyNote =
                    currency === 'active_verified' ? '' :
                    currency === 'amended_partial' ? ' [currency: as amended — cite the amended text]' :
                    currency === 'superseded_or_repealed' ? ' [currency: REPEALED/SUPERSEDED — historical reference only, do NOT cite as current law]' :
                    ' [currency: unverified archive — confirm still in force before relying on it]';
                if (r.kind === 'provision') {
                    const version = r.instrumentVersion ? ` (${r.instrumentVersion})` : '';
                    return `[${r.instrumentTitle}${version} — ${r.ref}: ${r.heading}]${unverified}${currencyNote}\n${r.text}`;
                }
                return `[${r.institutionKey}${r.instrumentTitle ? `, per ${r.instrumentTitle}` : ''} — ${r.formNumber ? r.formNumber + ': ' : ''}${r.title}]${unverified}${currencyNote}\n${r.purpose ?? ''}${r.fee ? `\nFee: ${r.fee}` : ''}`;
            }).join('\n\n');
            return { text, hitCount: results.length };
        } catch (e) {
            console.warn('[LegalRepo] Search skipped:', e);
            // V5: corpus unavailability is disclosed, never silent.
            const msg = String((e as any)?.message || e || '');
            const timedOut = /timeout|timed out|abort/i.test(msg);
            return {
                text: "[RULES & FORMS ENGINE: unavailable right now. Tell the user plainly that the rules & forms corpus could not be reached, and that they must verify against the primary source.]",
                hitCount: 0,
                unavailable: true,
                timedOut,
            };
        }
    };

    /**
     * Prepare (and try to open) ONE document of a packet in DraftPro.
     * Called by DocumentPacketCard buttons — the card tracks per-doc status.
     *
     * The draft prompt is packet-aware (buildPacketDraftPrompt): it carries
     * the job, the process, the legal requirements, this document's purpose
     * + legal basis, its position in the sequence, and the user's facts from
     * the conversation. This is the Task 69 fix for "it drafted the next
     * one rather weakly" — no packet document is ever drafted from a bare
     * instruction.
     */
    // ─── MATTER CONTEXT FOR PACKETS (interaction round B) ──────────────────
    // The tool args may carry the matter; when they do not, the injected
    // entity context (a matter deep-link: Court Mode, MatterDetailView) is
    // the authoritative association. Never invented — absent stays absent.
    const packetMatterContext = React.useCallback((packet: DocumentPacket, args?: any): DocumentPacket['matter'] | undefined => {
        const fromArgsTitle = String(args?.matterTitle || '').trim();
        const injected = injectedContext && injectedContext.entityType === 'matter' ? injectedContext : null;
        if (packet.matter) return packet.matter;
        if (fromArgsTitle) {
            return {
                title: fromArgsTitle.slice(0, 300),
                id: String(args?.matterId || '').trim().slice(0, 80) || undefined,
                court: String(args?.matterCourt || '').trim().slice(0, 200) || undefined,
                matterNumber: String(args?.matterNumber || '').trim().slice(0, 80) || undefined,
                parties: Array.isArray(args?.parties)
                    ? (args.parties as any[]).filter((p: any) => p && typeof p.name === 'string' && p.name.trim())
                        .slice(0, 12)
                        .map((p: any) => ({ name: String(p.name).trim().slice(0, 200), role: String(p.role || '').trim().slice(0, 80) }))
                    : undefined,
            };
        }
        if (injected) {
            return {
                id: injected.entityId,
                title: injected.entityName,
            };
        }
        return undefined;
    }, [injectedContext]);

    const handlePacketDraft = async (packet: DocumentPacket, docIndex: number): Promise<PacketDraftResult> => {
        const doc = packet.documents[docIndex];
        if (!doc) return { status: 'error', draftKey: '', draftUrl: '', hadContent: false, error: 'Document not found in packet.' };

        const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
        const draftKey = packetDocDraftKey(packet, docIndex);
        const conversationContext = displayMessages
            .filter(m => m.role === 'user' && typeof m.content === 'string' && (m.content as string).trim())
            .slice(-6)
            .map(m => (m.content as string).trim())
            .join('\n');
        const draftUrl = packetDocDraftUrl(draftKey, doc.name);

        // ─── FIRM RESEARCH KNOWLEDGE (2026-09-24) ─────────────────────
        // Playbooks learned from past WEB RESEARCH for similar jobs —
        // process order, legal requirements, document lists. Never user
        // data (see legalPlaybookStore).
        let playbookContext = '';
        try {
            const playbooks = findRelevantPlaybooks(fid, `${packet.jobTitle} ${doc.name}`);
            playbookContext = renderPlaybookContext(playbooks);
        } catch { /* best-effort — drafting proceeds without it */ }

        const prompt = buildPacketDraftPrompt(packet, docIndex, {
            conversationContext,
            isProperty,
            playbookContext,
            bundleContext: annexForPacketDoc(packet, docIndex),
            matterContext: packet.matter,
            briefingContext: conversationContext,
        });

        try {
            // 1. Persist the draft session FIRST (never overwrite existing work).
            //    The matter rides WITH the draft session (requirement 8: every
            //    packet document keeps its own identity, type AND matter
            //    association) so DraftPro's save flow pre-selects the matter.
            let hadContent = false;
            try {
                const stored = fid ? loadDraftSession(fid, draftKey) : null;
                hadContent = !!(stored?.content && stored.content.trim().length > 0);
                if (!hadContent) {
                    saveDraftSession(fid, draftKey, {
                        title: doc.name,
                        content: '', // empty — DraftPro auto-drafts from the packet prompt
                        draftPrompt: prompt,
                        matterId: packet.matter?.id ?? null,
                        // The document's PERMANENT identity is its taxonomy type,
                        // never its display title (doc.name is the title; docKey is
                        // the production-order key — three separate concepts).
                        documentType: doc.documentType ?? null,
                        updatedAt: new Date().toISOString(),
                        savedAt: Date.now(),
                    });
                }
            } catch (e) {
                console.warn('[packetDraft] saveDraftSession failed:', e);
            }

            // 2. Mobile — in-place is correct (no tabs on mobile).
            if (typeof window !== 'undefined' && window.innerWidth < 768) {
                openEditorRef.current(null, {
                    openedByAloa: true,
                    draftTitle: doc.name,
                    draftPrompt: prompt,
                });
                return { status: 'opened', draftKey, draftUrl, hadContent };
            }

            // 3. Desktop — open via the single source of truth. The full
            // packet prompt may exceed the URL limit; openDraftProNewTab
            // omits over-long prompts from the URL and WordProcessor falls
            // back to the draft session we just saved (carrier chain).
            const { openDraftProNewTab } = await import('../../utils/tabNavigation');
            const result = openDraftProNewTab(draftKey, doc.name, prompt);
            if (result === 'new-tab' || result === 'existing-tab') {
                return { status: 'opened', draftKey, draftUrl, hadContent };
            }
            if (result === 'in-place') {
                openEditorRef.current(null, {
                    openedByAloa: true,
                    draftTitle: doc.name,
                    draftPrompt: prompt,
                });
                return { status: 'opened', draftKey, draftUrl, hadContent };
            }
            // 'blocked' — popup blocker. The card flips the row to an
            // "Open DraftPro" button (a real user gesture) that retries.
            return { status: 'blocked', draftKey, draftUrl, hadContent };
        } catch (e: any) {
            console.warn('[packetDraft] open failed:', e);
            return { status: 'error', draftKey, draftUrl, hadContent: false, error: e?.message || String(e) };
        }
    };

    // ─── BACKGROUND PACKET DRAFTING (2026-09-24, user feedback round 3) ──
    // "when i click to open the next one it is clear that it just started
    //  drafting it and had not actually been drafted yet despite hitting
    //  the draft all button."
    //
    // preDraftPacketDoc FULLY drafts one packet document in the background
    // (no tab) and persists it, so "Draft all" genuinely drafts every
    // document and opening any of them later is instant. The in-flight map
    // deduplicates concurrent runs of the same document.
    const preDraftPacketDoc = async (packet: DocumentPacket, docIndex: number): Promise<PacketDraftResult> => {
        const doc = packet.documents[docIndex];
        if (!doc) return { status: 'error', draftKey: '', draftUrl: '', hadContent: false, error: 'Document not found in packet.' };

        const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
        const draftKey = packetDocDraftKey(packet, docIndex);
        const draftUrl = packetDocDraftUrl(draftKey, doc.name);
        const serverJobId = packetJobServerId(packet);
        const ledgerDocKey = packetDocLedgerKey(packet, docIndex);

        // 1. Already drafted (or being edited)? Never re-draft over work.
        try {
            const stored = fid ? loadDraftSession(fid, draftKey) : null;
            if (stored?.content && draftHasSubstance(stored.content)) {
                return { status: 'ready', draftKey, draftUrl, hadContent: true };
            }
        } catch { /* fall through */ }

        // 2. Same rich, packet-aware prompt as the live path — plus the
        //    firm's research playbooks (learned from the web, never from
        //    user data).
        const conversationContext = displayMessages
            .filter(m => m.role === 'user' && typeof m.content === 'string' && (m.content as string).trim())
            .slice(-6)
            .map(m => (m.content as string).trim())
            .join('\n');
        let playbookContext = '';
        try {
            const playbooks = findRelevantPlaybooks(fid, `${packet.jobTitle} ${doc.name}`);
            playbookContext = renderPlaybookContext(playbooks);
        } catch { /* best-effort */ }
        const prompt = buildPacketDraftPrompt(packet, docIndex, {
            conversationContext,
            isProperty,
            playbookContext,
            bundleContext: annexForPacketDoc(packet, docIndex),
            matterContext: packet.matter,
            briefingContext: conversationContext,
        });

        // 3. Register the job server-side (idempotent on (firmId, jobId)):
        //    repeated clicks / refreshes converge on ONE job row, per-document
        //    outcomes survive a browser refresh, and failed documents can be
        //    retried alone. Fire-and-forget — a ledger failure never blocks
        //    the draft.
        void packetJobLedger.getOrCreate({
            jobId: serverJobId,
            jobTitle: packet.jobTitle,
            product: coreState?.firmDetails?.product ?? undefined,
            documents: packet.documents.slice(0, 12).map((d, i) => ({
                docKey: packetDocLedgerKey(packet, i),
                name: d.name,
            })),
        });

        // 4. THE ENGINE: global 2-worker limit, in-flight dedupe, 180s hard
        //    timeout and job cancellation — previously a plain `await` here
        //    could pin a row at "Drafting…" forever when the pipeline hung.
        return runPacketDocDraft(serverJobId, draftKey, async (): Promise<PacketDraftResult> => {
            await recordBundleGeneration(packet, (doc as any).docKey, 'started');
            void packetJobLedger.recordDoc({ jobId: serverJobId, docKey: ledgerDocKey, status: 'processing', draftKey });
            // EXECUTION LEDGER (intelligence round, preserved 2026-12-27):
            // chat-originated pipeline runs stay visible on the founder's
            // execution board — start → complete/fail around the pipeline
            // call. Best-effort by contract: a ledger failure never breaks
            // drafting (the helpers swallow their own errors).
            let ledgerExecutionId: string | null = null;
            try {
                ledgerExecutionId = await draftExecutionLedger.start({
                    instructions: prompt,
                    product: coreState?.firmDetails?.product ?? 'all',
                });
            } catch { /* ledger start is best-effort */ }
            // SHARED SEVEN-STAGE PIPELINE (2026-12-17): the packet prompt
            // (conversation context, playbooks, packet-aware structure, matter
            // context) is the lawyer's instruction; the server pipeline
            // classifies, retrieves the firm's knowledge, plans, generates
            // through the AST blueprint engine when the type resolves (free
            // prose otherwise), runs the deterministic QC and records the
            // execution — the SAME path as DraftPro's in-editor drafting. No
            // local model client here. (Merged 2026-12-27 with the packet
            // generation lifecycle from the packet-workflow round: the
            // recordBundleGeneration ledger still tracks started/succeeded/
            // failed around the pipeline call.)
            const startedAt = Date.now(); // non-destructive overwrite guard (below)
            const result = await runDraftingPipelineAction({
                task: buildDraftProTask({
                    instructions: prompt,
                    product: coreState?.firmDetails?.product,
                    // PHASE B (typed document routing): the packet document's
                    // taxonomy identity travels WITH the instruction, so the
                    // pipeline takes the AST blueprint path for this type
                    // instead of inferring it from a long packet instruction
                    // (the instruction's head is "You are drafting ONE document
                    // from an approved document packet" — no alias ever matched).
                    documentType: doc.documentType,
                    // PHASE C (matter context): the packet's matter reaches the
                    // server-side loader, which retrieves the firm's own records
                    // under the caller's session. Client-supplied text stays text.
                    matter: packet.matter?.id ? { id: packet.matter.id } as any : undefined,
                }),
                // The server resolves the matter through the session (firm-scoped
                // + authorised); a stale id simply degrades to instructions-only.
                matterId: packet.matter?.id ?? undefined,
                userEmail: currentUser?.email || undefined,
                sessionToken: bearerToken ?? undefined,
            });
            if (result.status === 'failed') {
                if (ledgerExecutionId) await draftExecutionLedger.fail(ledgerExecutionId, result.error || 'The drafting pipeline failed.');
                // FIX (2026-12-27): the pipeline-failure branch previously
                // skipped the bundle ledger — `procedural_bundle_documents`
                // rows stuck at `generation_started` forever.
                await recordBundleGeneration(packet, (doc as any).docKey, 'failed', draftKey, result.error || 'The drafting pipeline failed.');
                void packetJobLedger.recordDoc({ jobId: serverJobId, docKey: ledgerDocKey, status: 'failed', error: result.error || 'The drafting pipeline failed.', draftKey });
                return { status: 'error', draftKey, draftUrl, hadContent: false, error: result.error || 'The drafting pipeline failed.' };
            }
            // Shared deterministic pipeline — the same cleanup + [PLACEHOLDER]
            // conversion the DraftPro editor applies, so background drafts
            // are pixel-identical in quality to in-editor ones.
            const html = finalizeDraftHtml(String(result.draft || ''));
            if (!draftHasSubstance(html)) {
                if (ledgerExecutionId) await draftExecutionLedger.fail(ledgerExecutionId, 'The drafting model returned an empty draft.');
                await recordBundleGeneration(packet, (doc as any).docKey, 'failed', draftKey, 'The drafting model returned an empty draft.');
                void packetJobLedger.recordDoc({ jobId: serverJobId, docKey: ledgerDocKey, status: 'failed', error: 'The drafting model returned an empty draft.', draftKey });
                return { status: 'error', draftKey, draftUrl, hadContent: false, error: 'The drafting model returned an empty draft.' };
            }
            if (ledgerExecutionId) await draftExecutionLedger.complete(ledgerExecutionId, String(result.draft || ''));

            // NON-DESTRUCTIVE SAVE GUARD (2026-12-27): while this background
            // draft ran, the user may have opened the document and typed —
            // the live editor persists to the SAME session key. If the stored
            // session changed after this run started, the user's edits win:
            // we keep them and never clobber with the generated content.
            try {
                const storedNow = fid ? loadDraftSession(fid, draftKey) : null;
                const userEditedWhileRunning = !!storedNow
                    && typeof storedNow.savedAt === 'number'
                    && storedNow.savedAt > startedAt
                    && !!storedNow.content
                    && draftHasSubstance(storedNow.content);
                if (userEditedWhileRunning) {
                    console.info(`[preDraftPacketDoc] ${draftKey}: user edited during generation — keeping the user's edits.`);
                    // The user's own edits are kept, but the quality truth is not
                    // upgraded to "ready" merely because they typed.
                    const editedProduction = deriveProductionStatus(result);
                    void packetJobLedger.recordDoc({
                        jobId: serverJobId, docKey: ledgerDocKey,
                        status: ledgerStatusFor(editedProduction.status),
                        draftKey,
                        quality: { score: editedProduction.score ?? undefined, summary: editedProduction.summary, findings: editedProduction.findings },
                    });
                    await recordBundleGeneration(packet, (doc as any).docKey, 'succeeded', draftKey);
                    return {
                        status: editedProduction.status === 'needs_review' || editedProduction.status === 'blocked_by_critical_issue'
                            ? 'needs_review' : 'ready',
                        draftKey, draftUrl, hadContent: true,
                        quality: {
                            status: editedProduction.status,
                            summary: editedProduction.summary,
                            score: editedProduction.score,
                            findings: editedProduction.findings,
                        },
                    };
                }
                const saved = fid
                    ? saveDraftSession(fid, draftKey, {
                        title: doc.name,
                        content: html,
                        draftPrompt: prompt, // kept so Redraft can re-run it
                        matterId: packet.matter?.id ?? null,
                        documentType: doc.documentType ?? null,
                        updatedAt: new Date().toISOString(),
                        savedAt: Date.now(),
                    })
                    : false;
                if (!saved) {
                    // FIX (2026-12-27): a silently-failed localStorage write
                    // used to be reported as "ready" — an unpersisted draft is
                    // a FAILED document, not a ready one.
                    const saveError = 'The generated draft could not be saved on this device (storage quota). Try again or free up space.';
                    await recordBundleGeneration(packet, (doc as any).docKey, 'failed', draftKey, saveError);
                    void packetJobLedger.recordDoc({ jobId: serverJobId, docKey: ledgerDocKey, status: 'failed', error: saveError, draftKey });
                    return { status: 'error', draftKey, draftUrl, hadContent: false, error: saveError };
                }
            } catch (e) {
                console.warn('[preDraftPacketDoc] save path failed:', e);
                void packetJobLedger.recordDoc({ jobId: serverJobId, docKey: ledgerDocKey, status: 'failed', error: String((e as Error)?.message || e), draftKey });
                throw e;
            }
            // PHASE D (QC controls status): the pipeline's quality result is
            // AUTHORITATIVE. A draft with critical findings is never recorded as
            // ready; one with major findings is marked for review. The draft is
            // never discarded — it is saved, editable, and its findings travel
            // with it so the lawyer can correct and re-run.
            const production = deriveProductionStatus(result);
            void packetJobLedger.recordDoc({
                jobId: serverJobId, docKey: ledgerDocKey,
                status: ledgerStatusFor(production.status),
                draftKey,
                quality: { score: production.score ?? undefined, summary: production.summary, findings: production.findings },
            });
            await recordBundleGeneration(packet, (doc as any).docKey, 'succeeded', draftKey);
            return {
                status: production.status === 'needs_review' || production.status === 'blocked_by_critical_issue'
                    ? 'needs_review'
                    : production.status === 'failed' ? 'error' : 'ready',
                draftKey, draftUrl, hadContent: false,
                quality: {
                    status: production.status,
                    summary: production.summary,
                    score: production.score,
                    findings: production.findings,
                },
            };
        }).catch(async (e: any): Promise<PacketDraftResult> => {
            if (e instanceof PacketJobCancelledError) {
                void packetJobLedger.recordDoc({ jobId: serverJobId, docKey: ledgerDocKey, status: 'cancelled' });
                return { status: 'error', draftKey, draftUrl, hadContent: false, error: 'Generation was cancelled.' };
            }
            await recordBundleGeneration(packet, (doc as any).docKey, 'failed', draftKey, e?.message || String(e));
            void packetJobLedger.recordDoc({ jobId: serverJobId, docKey: ledgerDocKey, status: 'failed', error: e?.message || String(e), draftKey });
            return ({
                status: 'error',
                draftKey,
                draftUrl,
                hadContent: false,
                error: e?.message || String(e),
            });
        });
    };

    /** Toast summary when a "Draft all" run completes (chat-level cue). */
    const handlePacketDraftAllComplete = (s: { total: number; ready: number; opened: number; errors: number }) => {
        const readyTotal = s.ready + s.opened;
        if (s.errors > 0) {
            addToast(`Packet drafting finished — ${readyTotal} of ${s.total} drafts ready. ${s.errors} need a retry from the card.`, { type: 'warning' });
        } else if (readyTotal === s.total) {
            addToast(`All ${s.total} drafts in this packet are ready — they are now open as VEGA tabs.`, { type: 'success' });
        }
    };

    // ── PROCEDURAL BUNDLE PERSISTENCE (owner brief 2026-12-24 Part A) ──
    // A planned bundle becomes a resumable Convex workflow owned by a firm
    // matter: the lawyer picks the owning matter on the card (the chat never
    // guesses it), createBundle runs server-side (firm + matter ownership
    // enforced there), and the persisted bundle id rides inside the
    // message's toolAction so the saved state survives reloads. The
    // BundleWorkflowPanel renders the server's state — approve / exclude /
    // revisions / reopen / QC re-run — and reports refusals verbatim.
    const [workflowBundleId, setWorkflowBundleId] = useState<string | null>(null);
    const [bundleSaveBusy, setBundleSaveBusy] = useState(false);
    const [bundleSaveError, setBundleSaveError] = useState<string | null>(null);
    const createBundleMutation = useMutation((api as any).proceduralBundles.createBundle);
    const recordBundleGenerationMutation = useMutation((api as any).proceduralBundles.recordDocumentGeneration);

    /** Generation-state hooks for a PERSISTED bundle (best-effort, never blocks drafting). */
    const recordBundleGeneration = async (
        packet: DocumentPacket, docKey: string | undefined,
        phase: 'started' | 'succeeded' | 'failed', draftKey?: string, note?: string,
    ) => {
        const bundleId = (packet as any)?.persistedBundleId || (packet as any)?.bundle?.savedBundleId;
        if (!bundleId || !docKey || !bearerToken) return;
        try {
            await recordBundleGenerationMutation({
                sessionToken: bearerToken,
                userEmail: currentUser?.email || undefined,
                bundleId, docKey, phase,
                ...(draftKey ? { draftKey } : {}),
                ...(note ? { note } : {}),
            });
        } catch { /* generation bookkeeping is never a drafting blocker */ }
    };

    const handleSaveBundleForMessage = async (msg: any, matterId: string): Promise<void> => {
        const packet = msg?.toolAction?.packet;
        if (!packet?.bundle || !activeConversationId || bundleSaveBusy) return;
        setBundleSaveBusy(true);
        setBundleSaveError(null);
        try {
            // RETRY IDEMPOTENCY (owner directive §6): an earlier save that
            // already persisted this packet REUSES its bundle id — retry can
            // never create a second procedural bundle for the same work.
            const alreadyPersisted = String((packet as any).persistedBundleId || msg.toolAction.bundleId || '');
            if (alreadyPersisted) {
                setWorkflowBundleId(alreadyPersisted);
                addToast('This packet is already saved to the matter — reopening the saved bundle (no duplicate created).', { type: 'info' });
                return;
            }
            const res: any = await createBundleMutation({
                sessionToken: bearerToken,
                userEmail: currentUser?.email || undefined,
                matterId,
                legalObjective: packet.jobTitle,
                courtId: packet.bundle.courtId || undefined,
                title: packet.jobTitle,
            });
            const bundleId = String(res?.bundleId || '');
            if (bundleId) {
                // Attach on the in-memory packet too, so generation hooks in the
                // draft paths find the persisted bundle without a re-query.
                try { (packet as any).persistedBundleId = bundleId; } catch { }
                // Persist the linkage on the message row (updateAloaMessage
                // allow-lists toolAction) so the saved bundle survives reloads.
                try {
                    await updateAloaMessageMutation({
                        conversationId: activeConversationId,
                        userId: currentUser?.id,
                        sessionToken: (bearerToken ?? undefined) || undefined,
                        messageId: msg.id,
                        patch: { toolAction: { ...msg.toolAction, bundleId } },
                    });
                } catch { /* non-fatal — the workflow is openable this session regardless */ }
                setWorkflowBundleId(bundleId);
                addToast('Bundle saved to the matter — leave it incomplete and resume anytime from this card.', { type: 'success' });
            }
        } catch (e: any) {
            setBundleSaveError(String(e?.message || e || 'The bundle could not be saved.'));
        } finally {
            setBundleSaveBusy(false);
        }
    };

    /**
     * Row statuses for a packet card at mount: any document that already
     * has a persisted draft shows as "Drafted — ready to open" instead of
     * pretending nothing happened (survives reloads and re-opens).
     *
     * PERFORMANCE FIX (2026-12-27): this used to JSON.parse every full draft
     * session on EVERY chat render (streaming re-renders made this a storm).
     * Results are now cached per (firmId, packet.jobId) — the packet's drafts
     * change only through this chat's own writes, which explicitly invalidate
     * their entry after a Draft-all run.
     */
    const packetStatusCacheRef = useRef<Map<string, DocStatus[]>>(new Map());
    const getPacketInitialStatuses = (packet: DocumentPacket): DocStatus[] => {
        const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
        const cacheKey = `${fid}:${packet.jobId}`;
        const cached = packetStatusCacheRef.current.get(cacheKey);
        if (cached) return cached;
        const computed = packet.documents.map((doc, i) => {
            try {
                const stored = fid ? loadDraftSession(fid, packetDocDraftKey(packet, i)) : null;
                return stored?.content && draftHasSubstance(stored.content) ? 'ready' : 'idle';
            } catch {
                return 'idle' as DocStatus;
            }
        });
        packetStatusCacheRef.current.set(cacheKey, computed);
        if (packetStatusCacheRef.current.size > 24) {
            const firstKey = packetStatusCacheRef.current.keys().next().value;
            if (firstKey) packetStatusCacheRef.current.delete(firstKey);
        }
        return computed;
    };
    const invalidatePacketStatusCache = (packet: DocumentPacket) => {
        const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
        packetStatusCacheRef.current.delete(`${fid}:${packet.jobId}`);
    };

    // ─── VEGA MULTI-DOCUMENT OPENING (2026-12-27) ──────────────────────────
    // After a Draft-all run, every READY document opens as its own INTERNAL
    // workspace tab. openDraftProNewTab routes through the workspace tab host
    // (plain in-app navigation — no user gesture needed, no popup blocker,
    // no browser windows); duplicate-safe because the tab host upserts by
    // tab key. Error rows are never opened (no empty tabs).
    const handleOpenReadyDocs = async (packet: DocumentPacket, readyIndexes: number[]) => {
        const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
        try {
            const { openDraftProNewTab, isMobileOrNative } = await import('../../utils/tabNavigation');
            const mobile = isMobileOrNative();
            let opened = 0;
            let notices = 0;
            const skipped: string[] = [];
            for (const i of readyIndexes) {
                const draftKey = packetDocDraftKey(packet, i);
                const doc = packet.documents[i];
                if (!doc) continue;
                const stored = fid ? loadDraftSession(fid, draftKey) : null;
                if (!stored?.content || !draftHasSubstance(stored.content)) {
                    skipped.push(doc.name); // never open incomplete drafts — but SAY so
                    continue;
                }
                // Mobile has no tab strip: opening every document here would
                // yank the user through N in-place navigations. The FIRST
                // ready document opens in place; the rest stay on the card.
                if (mobile && opened + notices > 0) {
                    skipped.push(doc.name);
                    continue;
                }
                const result = openDraftProNewTab(draftKey, doc.name, stored.draftPrompt || '', undefined, { background: true });
                if (result === 'notice') notices += 1; // classic mode — the launch notice owns it
                else opened += 1; // 'new-tab' — the tab host upserts by key, duplicate-safe
            }
            if (skipped.length > 0) {
                addToast(
                    `Opened ${opened} document${opened === 1 ? '' : 's'} as VEGA tabs. Skipped ${skipped.length} (no readable content): ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''} — retry them from the packet card.`,
                    { type: 'warning' },
                );
            } else if (notices > 0 && opened === 0) {
                addToast(`${notices} draft${notices === 1 ? '' : 's'} ready — switch to Modern Workspace to open them as VEGA tabs (see the notice).`, { type: 'info' });
            } else if (opened > 0) {
                addToast(`Opened ${opened} document${opened === 1 ? '' : 's'} as VEGA tab${opened === 1 ? '' : 's'}.${notices > 0 ? ` ${notices} more need Modern Workspace (see the notice).` : ''}`, { type: 'success' });
            }
        } catch (e) {
            console.warn('[packetDraft] multi-open failed (non-fatal):', e);
        }
    };

    // Server-backed cancellation for a packet job: stops queued work at the
    // next engine boundary; completed outputs are preserved.
    const handleCancelPacketJob = (packet: DocumentPacket) => {
        const serverJobId = packetJobServerId(packet);
        cancelPacketJobLocal(serverJobId);
        void packetJobLedger.cancel(serverJobId);
    };

    // Retry-failed-only: regenerate a FAILED background draft through the
    // engine (the old Retry reused the open path and could never regenerate).
    // FIX (2026-12-27, cancel-retry round): an explicitly cancelled job used
    // to stay in the engine's cancellation registry forever, so EVERY retry
    // after a cancel was rejected with PacketJobCancelledError until the user
    // refreshed the page. A deliberate per-document retry re-arms the job.
    const handleRetryPacketDoc = async (packet: DocumentPacket, docIndex: number): Promise<PacketDraftResult> => {
        const serverJobId = packetJobServerId(packet);
        restorePacketJob(serverJobId);
        return preDraftPacketDoc(packet, docIndex);
    };

    const handleToolExecution = async (
        toolCalls: any[],
        conversationContext?: string,
        // ─── INTENT GATE CONTEXT (2026-09-23 phantom-document fix) ──────
        // The last user + model messages of THIS turn, so mutating tool
        // calls can be rejected when the user only said "hello". Omitted
        // when replaying historical tool calls (they already happened).
        gateContext?: { lastUserMessage: any; lastModelMessage: any }
    ): Promise<{ outputs: any[]; isTerminal: boolean }> => {
        if (!toolCalls || toolCalls.length === 0) return { outputs: [], isTerminal: false };

        const outputs: any[] = [];
        const isAdmin = currentUser?.role === 'Admin';
        let isTerminal = false; // True for tools that open modals/navigate — no second API round-trip needed

        for (const tool of toolCalls) {
            const { name, args } = tool;
            let feedbackMessage = "";
            let actionData: any = null;
            let toolOutput: any = { success: true };

            // ─── INTENT GATE — phantom-action backstop ───────────────────
            // A greeting ("hello") or bare ack ("ok") is not an instruction.
            // If the model tries to create a document / matter / task from
            // one, reject the call with a corrective tool result so it
            // recovers and answers conversationally instead. Prompt-side
            // instructions are advisory; this is deterministic.
            if (gateContext) {
                try {
                    const gate = shouldBlockToolCall({
                        lastUserMessage: gateContext.lastUserMessage,
                        lastModelMessage: gateContext.lastModelMessage,
                        toolName: name,
                        args,
                    });
                    if (gate.blocked) {
                        console.warn(`[ALOA][intentGate] Blocked ${name} — user message carried no actionable intent.`);
                        outputs.push({
                            toolName: name,
                            output: gate.reason || 'BLOCKED: not a user request. Reply conversationally and ask what they need.',
                        });
                        continue; // NOT terminal — let the model write a chat reply
                    }
                } catch (gateErr) {
                    console.warn('[ALOA][intentGate] gate check failed (allowing tool):', gateErr);
                }
            }

            try {
                if (name === 'get_workflow_history') {
                    // Workflow Intelligence (2026-12-17): the AI reads the
                    // firm's workflow_events orchestration ledger — the same
                    // execution history the Automation Studio timeline shows
                    // — so its "what has happened on this matter?" answers
                    // cite recorded transitions, not guesswork. READ-ONLY:
                    // this tool never mutates anything (intentGate treats it
                    // as safe).
                    const matterId = String(args.matterId || '');
                    if (!matterId) {
                        toolOutput = { error: 'No matterId provided. Resolve the matter with query_firm_data first.' };
                        feedbackMessage = 'I need to find the matter first.';
                    } else {
                        try {
                            const rows: any[] = await convex.query(api.workflowEvents.getWorkflowEvents, {
                                firmId,
                                entityType: 'matter',
                                entityId: matterId,
                                limit: Math.max(1, Math.min(100, Number(args.limit) || 30)),
                                sessionToken: (bearerToken ?? undefined) || undefined,
                                userEmail: currentUser?.email ?? undefined,
                            });
                            const timeline = (rows || []).map((r) => ({
                                type: r.type,
                                title: r.title || null,
                                detail: r.detail || null,
                                actor: r.actorName || null,
                                at: r.createdAt ? new Date(Number(r.createdAt)).toISOString() : null,
                            }));
                            toolOutput = {
                                matterId,
                                count: timeline.length,
                                events: timeline,
                                note: 'Recorded lifecycle transitions, newest first. Cite only these; if empty, the matter has no recorded transitions yet.',
                            };
                            feedbackMessage = timeline.length
                                ? `Fetched ${timeline.length} recorded transitions for this matter.`
                                : 'No recorded transitions for this matter yet.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'Could not read the workflow history.' };
                            feedbackMessage = 'Could not read the workflow history.';
                        }
                    }
                } else if (name === 'get_attention_items') {
                    // INTELLIGENT WORKSPACE (2026-12-21): the assistant reads the
                    // SAME deterministic feed the dashboard renders, so "what
                    // needs my attention?" is answered from records rather than
                    // from a model summary of the firm payload. READ-ONLY.
                    try {
                        const limitRaw = Number(args?.limit);
                        const limit = Number.isFinite(limitRaw)
                            ? Math.max(1, Math.min(12, Math.trunc(limitRaw)))
                            : 8;

                        // ARIA's estate operations ride the same aggregation the
                        // Operations command centre reads; ALOA never issues it.
                        // Demo sessions: skipped — the server's strict caller
                        // auth rejects them and the demo estate workspace has
                        // no verified backend to aggregate from.
                        let estateActions: any[] = [];
                        if (isAtrium && currentUser?.email !== 'demo@demo.invalid' && (coreState.properties || []).length > 0) {
                            const propertyIds = Array.from(
                                new Set(
                                    (coreState.properties || [])
                                        .map((p: any) => String(p?._id ?? p?.id ?? ''))
                                        .filter(Boolean),
                                ),
                            );
                            if (propertyIds.length > 0) {
                                const overview: any = await convex.query(
                                    api.estateOperations.getEstateOpsOverview,
                                    {
                                        firmId,
                                        propertyIds,
                                        periodStarts: currentPeriodStarts(),
                                        today: lagosToday(),
                                        userEmail: currentUser?.email ?? undefined,
                                        sessionToken: (bearerToken ?? undefined) || undefined,
                                    },
                                );
                                const buckets = deriveBuckets(overview, lagosToday(), null);
                                estateActions = derivePriorityActions(buckets);
                            }
                        }

                        const feed = buildAttentionFeed({
                            userId: currentUser?.id,
                            isFirmWide: isFirmWideRole(currentUser?.role),
                            canViewBilling: true,
                            hasPropertyFeatures: isAtrium || isProperty,
                            tasks: (executionState.tasks || []) as any,
                            matters: (matterState.matters || []) as any,
                            events: (executionState.events || []) as any,
                            invoices: (financeState.invoices || []) as any,
                            serviceCharges: (coreState.serviceCharges || []) as any,
                            insights: (proactiveInsights || []) as any,
                            estateActions: estateActions as any,
                        });

                        toolOutput = {
                            scope: isFirmWideRole(currentUser?.role) ? 'firm' : 'assigned-to-me',
                            total: feed.total,
                            counts: feed.counts,
                            items: topAttentionItems(feed, limit).map((item) => ({
                                kind: item.kind,
                                title: item.title,
                                detail: item.detail,
                                urgency: item.urgency,
                                due: item.dueLabel || null,
                                daysUntil: item.daysUntil,
                                reasons: item.reasons,
                                source: item.source,
                                recommendedAction: item.recommendedAction,
                                record: item.record,
                            })),
                            note: 'Items with source "insight" are generated recommendations, not records. Every other item is derived from a workspace record.',
                        };
                        feedbackMessage = feed.total > 0
                            ? `reviewed ${feed.total} attention item(s)`
                            : 'found nothing overdue or approaching';
                    } catch (err) {
                        console.warn('[ALOA][get_attention_items] failed:', err);
                        toolOutput = { error: 'Could not read the attention list. Say so plainly and offer to open the dashboard.' };
                    }
                } else if (name === 'query_firm_data') {
                    const query = (args.query || '').toLowerCase();
                    const category = args.category || 'all';
                    const results: any = { tasks: [], notes: [], matters: [], documents: [] };

                    // PORTFOLIO AWARENESS (2026-09-12): 'properties' was missing
                    // entirely — the AI could not search the portfolio by
                    // address/area/unit/tenant, which is why it never knew
                    // which property the user was referring to. Sourced from
                    // portfolioContext.ts so the system-prompt roster and this
                    // tool share ONE view of what is on record.
                    if (category === 'all' || category === 'properties') {
                        results.properties = searchPortfolio(coreState.properties || [], args.query || '')
                            .map(toPropertyToolResult);
                    }

                    if (category === 'all' || category === 'tasks') {
                        results.tasks = (executionState.tasks || []).filter(t =>
                            (t.title.toLowerCase().includes(query) || (t.description || '').toLowerCase().includes(query))
                        ).slice(0, 5);
                    }

                    if (category === 'all' || category === 'notes' || category === 'endorsements') {
                        results.notes = (documentState.notePages || []).filter(n => {
                            const isMatch = n.title.toLowerCase().includes(query) || n.content.toLowerCase().includes(query);
                            if (!isMatch) return false;

                            // Permission check
                            const notebook = coreState.noteNotebooks?.find(nb => nb.id === n.notebookId);
                            const hasAccess = isAdmin || n.authorId === currentUser?.id || notebook?.scope === 'firm';

                            if (!hasAccess) return false;
                            if (category === 'endorsements') return n.type === 'endorsement';
                            return true;
                        }).slice(0, 5).map(n => ({ 
                            id: n.id,
                            title: n.title, 
                            type: n.type, 
                            date: n.createdAt,
                            snippet: n.content.substring(0, 300) + (n.content.length > 300 ? '...' : '')
                        }));
                    }

                    if (category === 'all' || category === 'matters') {
                        // Return FULL matter details including ID so the AI
                        // can navigate to the matter detail page.
                        // Previously only returned { title, status, ref } —
                        // missing the ID, so the AI said "I cannot display
                        // the details" because it had no ID to navigate with.
                        results.matters = (matterState.matters || []).filter(m =>
                            m.title.toLowerCase().includes(query) || m.referenceNumber.toLowerCase().includes(query)
                        ).slice(0, 5).map(m => ({
                            id: m.id,
                            title: m.title,
                            status: m.status,
                            ref: m.referenceNumber,
                            matterType: (m as any).matterType || '',
                            court: (m as any).court || '',
                            suitNumber: (m as any).suitNumber || '',
                            clientId: (m as any).clientId || '',
                            stage: (m as any).stage || '',
                            assignedUsers: (m as any).assignedUsers || [],
                            createdAt: (m as any).createdAt,
                            updatedAt: (m as any).updatedAt,
                            description: (m as any).description || '',
                        }));
                    }

                    if (category === 'all' || category === 'documents') {
                        results.documents = (documentState.documents || []).filter(d =>
                            d.title.toLowerCase().includes(query)
                        ).slice(0, 5).map(d => ({ id: d.id, title: d.title, status: d.litigationStatus }));
                    }

                    toolOutput = { results };

                } else if (name === 'query_financials') {
                    // ── ROUND G (§2+§6): the REAL books ─────────────────────
                    // Every figure comes from the server's staff-authed
                    // financial reads (Round F's money-truth backend):
                    // getFinancialOverview / getFinancialReports /
                    // getResidentBill. ARIA never computes, totals or
                    // invents a money figure client-side — the tool result
                    // IS the server's answer, with a grounding note.
                    if (!isAriaFinancialReport(args?.report)) {
                        toolOutput = { error: `Unknown financial report '${String(args?.report)}'.` };
                        feedbackMessage = "I can read the overview, arrears aging, rent roll, collections, revenue by type, payment history, period comparison, or a resident's bill.";
                    } else {
                        feedbackMessage = describeAriaFinancialQuery(args);
                        try {
                            const fidFin = currentUser?.firmId || coreState?.firmDetails?.id || '';
                            const result = await runAriaFinancialQuery(
                                args,
                                {
                                    firmId: fidFin,
                                    sessionToken: (bearerToken ?? undefined) || undefined,
                                    userEmail: currentUser?.email,
                                },
                                {
                                    getFinancialOverview: (a) => convex.query(api.financialReporting.getFinancialOverview, a),
                                    getFinancialReports: (a) => convex.query(api.financialReporting.getFinancialReports, a),
                                    getResidentBill: (a) => convex.query(api.tenancyLifecycle.getResidentBill, a),
                                },
                            );
                            toolOutput = { report: result.report, data: result.data, note: result.note };
                            feedbackMessage = 'Reading your books…';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'The financial read failed.' };
                            feedbackMessage = `I couldn't read the books just now: ${err?.message || 'the query failed'}. Say so honestly and offer to retry.`;
                        }
                    }

                } else if (name === 'tax_compliance_preflight') {
                    try {
                        const firmId = currentUser?.firmId || coreState?.firmDetails?.id || '';
                        const summary = await convex.query(api.taxCompliance.getTaxPreflightSummary, {
                            firmId,
                            sessionToken: (bearerToken ?? undefined) || undefined,
                            userEmail: currentUser?.email,
                        });
                        toolOutput = {
                            summary,
                            note: 'Completeness checks only: do not calculate tax, infer statutory treatment, approve credits, or claim liability.',
                        };
                        feedbackMessage = 'Checking tax-record completeness…';
                    } catch (err: any) {
                        toolOutput = { error: err?.message || 'The tax-compliance preflight failed.' };
                        feedbackMessage = `I couldn't check tax-record completeness just now: ${err?.message || 'the query failed'}. I will not estimate tax or infer a liability.`;
                    }

                } else if (name === 'run_legal_compliance_check') {
                    // ── ALOA LEGAL ENGINE — deterministic control plane ──
                    // The compliance gate is the ONLY legitimate source of
                    // jurisdiction routing, limitation positions, frontloading
                    // status and signature compliance. Pure, synchronous,
                    // citation-carrying. A time-barred claim sets safeStop —
                    // the assistant presents the statutory exceptions to the
                    // lawyer instead of drafting the filing.
                    const gate = runComplianceGate({
                        subjectMatter: typeof args.subjectMatter === 'string' ? args.subjectMatter : undefined,
                        state: typeof args.state === 'string' ? args.state : undefined,
                        causeOfAction: typeof args.causeOfAction === 'string' ? args.causeOfAction : undefined,
                        accrualDate: typeof args.accrualDate === 'string' ? args.accrualDate : undefined,
                        proposedFilingDate: typeof args.proposedFilingDate === 'string' ? args.proposedFilingDate : undefined,
                        originatingProcess: typeof args.originatingProcess === 'string' ? args.originatingProcess : undefined,
                        documentTitles: Array.isArray(args.documentTitles) ? args.documentTitles.map(String) : undefined,
                        documentText: typeof args.documentText === 'string' ? args.documentText : undefined,
                    });
                    toolOutput = { gate };
                    feedbackMessage = gate.safeStop
                        ? 'SAFE STOP — the limitation gate flagged a potential time bar. Presenting the statutory exceptions to the lawyer instead of drafting.'
                        : 'Compliance gate complete — deterministic checks with citations.';
                } else if (name === 'verify_citation') {
                    // ── ALOA LEGAL ENGINE — Pillar 2 anti-hallucination ──
                    // Sequential verification harness. No licensed corpus is
                    // connected today, so the honest result is UNVERIFIABLE —
                    // the model must say so rather than imply verification
                    // (citationVerification.ts standing rule).
                    const citation = typeof args.citation === 'string' ? args.citation : '';
                    if (!citation) {
                        toolOutput = { error: 'No citation provided to verify.' };
                        feedbackMessage = 'I need the citation string to run the verification harness.';
                    } else {
                        const belief = await verifyCitation(
                            {
                                citation,
                                caseName: typeof args.caseName === 'string' ? args.caseName : undefined,
                                pincite: typeof args.pincite === 'string' ? args.pincite : undefined,
                                quote: typeof args.quote === 'string' ? args.quote : undefined,
                                proposition: typeof args.proposition === 'string' ? args.proposition : undefined,
                            },
                            null, // no licensed law-report corpus connected — see LAW_REPORTS_DISCLOSURE
                        );
                        toolOutput = { verification: belief };
                        feedbackMessage =
                            belief.status === 'VERIFIED'
                                ? 'Citation verified against the corpus.'
                                : 'Citation could NOT be verified — I will say so plainly rather than rely on it.';
                    }
                } else if (name === 'check_sc_filing_window') {
                    // PHASE C — the SC filing ladder, deterministic + cited.
                    if (isAtrium) { toolOutput = { error: 'Legal-engine tools are ALOA-only.' }; }
                    else {
                        try {
                            toolOutput = { position: computeScFilingPosition({
                                prescribedPeriodDays: Number(args.prescribedPeriodDays),
                                originalDueDate: String(args.originalDueDate || ''),
                                extensionsUsed: ([0, 1, 2, 3].includes(Number(args.extensionsUsed)) ? Number(args.extensionsUsed) : 0) as 0 | 1 | 2 | 3,
                                appealAgainstDeathSentence: args.appealAgainstDeathSentence === true,
                            }) };
                            feedbackMessage = 'Supreme Court filing-window position computed — quoting the rule ladder with citations.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'The filing-window computation failed.' };
                            feedbackMessage = 'I could not compute the filing window from those inputs — say so and ask for the correct dates.';
                        }
                    }
                } else if (name === 'compute_frep_timeline') {
                    if (isAtrium) { toolOutput = { error: 'Legal-engine tools are ALOA-only.' }; }
                    else {
                        try {
                            toolOutput = { timeline: computeFrepTimeline({
                                filingDate: String(args.filingDate || ''),
                                servedOn: args.servedOn ? String(args.servedOn) : undefined,
                            }) };
                            feedbackMessage = 'FREP urgent-track calendar computed — every step carries its due date and citation.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'The FREP timeline computation failed.' };
                            feedbackMessage = 'I could not compute the FREP timeline from those dates — say so and ask for the filing date.';
                        }
                    }
                } else if (name === 'plan_enforcement') {
                    if (isAtrium) { toolOutput = { error: 'Legal-engine tools are ALOA-only.' }; }
                    else {
                        try {
                            const kind = String(args.kind || '');
                            if (kind === 'garnishee') {
                                if (!args.nisiServedOn) throw new Error('The garnishee chain needs the date the order nisi was served (nisiServedOn).');
                                toolOutput = { plan: computeGarnisheePlan({ nisiServedOn: String(args.nisiServedOn) }) };
                            } else if (kind === 'fifa') {
                                if (!args.attachedOn) throw new Error('The FiFa chain needs the attachment date (attachedOn).');
                                toolOutput = { plan: computeFifaPlan({ attachedOn: String(args.attachedOn), immovable: args.immovable === true }) };
                            } else if (kind === 'committal') {
                                if (!args.form48ServedOn) throw new Error('The committal chain needs the Form 48 service date (form48ServedOn).');
                                toolOutput = { plan: computeCommittalPlan({ form48ServedOn: String(args.form48ServedOn), form49ServedOn: args.form49ServedOn ? String(args.form49ServedOn) : undefined }) };
                            } else {
                                throw new Error("Pick an enforcement route: 'garnishee', 'fifa' or 'committal'.");
                            }
                            feedbackMessage = 'Enforcement chain computed — every step, form and statutory gate, with citations.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'The enforcement plan failed.' };
                            feedbackMessage = `I could not plan that enforcement route: ${err?.message || 'the inputs were incomplete.'} Ask for the missing date.`;
                        }
                    }
                } else if (name === 'compute_post_judgment_interest') {
                    if (isAtrium) { toolOutput = { error: 'Legal-engine tools are ALOA-only.' }; }
                    else {
                        try {
                            const naira = Number(args.judgmentDebtNaira);
                            const days = Number(args.days);
                            if (!Number.isFinite(naira) || naira < 0) throw new Error('The judgment debt must be a non-negative number of naira.');
                            if (!Number.isInteger(days) || days < 0) throw new Error('Days must be a non-negative whole number.');
                            toolOutput = { interest: computePostJudgmentInterest({ judgmentDebtKobo: Math.round(naira * 100), days }) };
                            feedbackMessage = 'Post-judgment interest computed in exact kobo at the statutory 10% — never estimated.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'The interest computation failed.' };
                            feedbackMessage = `I could not compute the interest: ${err?.message || 'the inputs were not valid numbers.'}`;
                        }
                    }
                } else if (name === 'strip_argumentative_content') {
                    if (isAtrium) { toolOutput = { error: 'Legal-engine tools are ALOA-only.' }; }
                    else {
                        try {
                            const text = typeof args.text === 'string' ? args.text : '';
                            if (!text.trim()) throw new Error('No affidavit text provided to scan.');
                            toolOutput = { stripped: stripArgumentativeContent(text) };
                            feedbackMessage = 'Affidavit text scanned against the Evidence Act — argumentative content stripped, never silently.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'The affidavit scan failed.' };
                            feedbackMessage = 'I could not scan the affidavit text — say so rather than editing the deponent\'s facts yourself.';
                        }
                    }
                } else if (name === 'check_lawyer_filing_readiness') {
                    if (isAtrium) { toolOutput = { error: 'Legal-engine tools are ALOA-only.' }; }
                    else {
                        try {
                            toolOutput = { verdict: checkLawyerFilingCompliance({
                                lawyerName: String(args.lawyerName || ''),
                                hasStampAndSeal: args.hasStampAndSeal === true,
                                hasNinOnFile: args.hasNinOnFile === true,
                                cpdHoursThisYear: Number(args.cpdHoursThisYear) || 0,
                            }) };
                            feedbackMessage = 'Filing-readiness gate run — stamp, seal, NIN and CPD, each with its rule citation.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'Filing-readiness check failed.' };
                            feedbackMessage = 'I could not run the filing-readiness check.';
                        }
                    }
                } else if (name === 'evaluate_lagos_jurisdiction') {
                    if (isAtrium) { toolOutput = { error: 'Lagos Civil Procedure engines are ALOA-only.' }; }
                    else {
                        const res = evaluateLagosJurisdiction({
                            subjectMatter: typeof args.subjectMatter === 'string' ? args.subjectMatter : undefined,
                            text: typeof args.text === 'string' ? args.text : undefined,
                            claimValueNaira: typeof args.claimValueNaira === 'number' ? args.claimValueNaira : undefined,
                            partyIsFederalAgency: args.partyIsFederalAgency === true,
                            involvesLandTitle: args.involvesLandTitle === true,
                            involvesEmployment: args.involvesEmployment === true,
                        });
                        toolOutput = { jurisdiction: res };
                        feedbackMessage = res.status === 'INSUFFICIENT_INFORMATION'
                            ? 'Additional facts needed before recommending a Lagos or Federal court.'
                            : `Court routing resolved: ${res.courtLabel}.`;
                    }
                } else if (name === 'select_lagos_process') {
                    if (isAtrium) { toolOutput = { error: 'Lagos Civil Procedure engines are ALOA-only.' }; }
                    else {
                        const sel = selectLagosProcess({
                            disputeNature: typeof args.disputeNature === 'string' ? args.disputeNature : undefined,
                            reliefSought: typeof args.reliefSought === 'string' ? args.reliefSought : undefined,
                            materialFactsDisputed: typeof args.materialFactsDisputed === 'boolean' ? args.materialFactsDisputed : undefined,
                            isConstructionOfInstrumentOnly: args.isConstructionOfInstrumentOnly === true,
                            isFundamentalRightsOrPrerogative: args.isFundamentalRightsOrPrerogative === true,
                            isInterlocutory: args.isInterlocutory === true,
                            isUrgentExParte: args.isUrgentExParte === true,
                            isAppeal: args.isAppeal === true,
                            isEnforcement: args.isEnforcement === true,
                        });
                        const spec = sel.status === 'SELECTED'
                            ? getLagosProcessSpecification(sel.recommendedProcess, (typeof args.courtId === 'string' ? args.courtId : 'lagos-hc') as any)
                            : null;
                        toolOutput = { selection: sel, specification: spec };
                        feedbackMessage = sel.status === 'INSUFFICIENT_INFORMATION'
                            ? 'Need clarification on whether material facts are disputed before selecting originating process.'
                            : `Selected process: ${sel.recommendedProcess}.`;
                    }
                } else if (name === 'compute_lagos_deadline') {
                    if (isAtrium) { toolOutput = { error: 'Lagos Civil Procedure engines are ALOA-only.' }; }
                    else {
                        try {
                            const dl = computeLagosDeadline({
                                triggerEvent: String(args.triggerEvent || 'Procedural trigger'),
                                triggerKind: String(args.triggerKind || 'service_date') as any,
                                triggerDateISO: String(args.triggerDateISO || ''),
                                ruleId: typeof args.ruleId === 'string' ? args.ruleId : undefined,
                                counselSuppliedDays: typeof args.counselSuppliedDays === 'number' ? args.counselSuppliedDays : undefined,
                                counselAuthorityNote: typeof args.counselAuthorityNote === 'string' ? args.counselAuthorityNote : undefined,
                                serviceMethod: typeof args.serviceMethod === 'string' ? (args.serviceMethod as any) : undefined,
                            });
                            toolOutput = { deadline: dl };
                            feedbackMessage = dl.status === 'NEEDS_LEGAL_REVIEW'
                                ? 'No verified rule window matched — flagged NEEDS_LEGAL_REVIEW instead of guessing.'
                                : `Computed deadline: ${dl.finalDeadlineISO}.`;
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'Deadline computation failed.' };
                            feedbackMessage = 'Could not compute deadline — check trigger date format (YYYY-MM-DD).';
                        }
                    }
                } else if (name === 'plan_lagos_service') {
                    if (isAtrium) { toolOutput = { error: 'Lagos Civil Procedure engines are ALOA-only.' }; }
                    else {
                        const plan = planLagosService({
                            mode: (typeof args.mode === 'string' ? args.mode : 'personal') as any,
                            processType: (typeof args.processType === 'string' ? args.processType : 'writ_of_summons') as any,
                            targetState: typeof args.targetState === 'string' ? args.targetState : undefined,
                        });
                        toolOutput = { servicePlan: plan };
                        feedbackMessage = `Service plan prepared (${plan.mode}).`;
                    }
                } else if (name === 'validate_lagos_compliance') {
                    if (isAtrium) { toolOutput = { error: 'Lagos Civil Procedure engines are ALOA-only.' }; }
                    else {
                        const validation = validateLagosCompliance({
                            subjectMatter: typeof args.subjectMatter === 'string' ? args.subjectMatter : undefined,
                            text: typeof args.text === 'string' ? args.text : undefined,
                            courtId: typeof args.courtId === 'string' ? (args.courtId as any) : undefined,
                            processRoute: typeof args.processRoute === 'string' ? (args.processRoute as any) : undefined,
                            causeOfAction: typeof args.causeOfAction === 'string' ? args.causeOfAction : undefined,
                            accrualDate: typeof args.accrualDate === 'string' ? args.accrualDate : undefined,
                            originatingProcess: typeof args.originatingProcess === 'string' ? args.originatingProcess : undefined,
                            documentTitles: Array.isArray(args.documentTitles) ? args.documentTitles.map(String) : undefined,
                            documentText: typeof args.documentText === 'string' ? args.documentText : undefined,
                            leaveRequired: args.leaveRequired === true,
                            leaveObtained: args.leaveObtained === true,
                            sourceId: typeof args.sourceId === 'string' ? args.sourceId : undefined,
                        });
                        toolOutput = { compliance: validation };
                        feedbackMessage = validation.summary;
                    }
                } else if (name === 'extract_matter_facts') {
                    if (isAtrium) { toolOutput = { error: 'Matter Facts Ledger extraction is ALOA-only.' }; }
                    else {
                        const candidates = extractCandidateFactsFromText({
                            matterId: String(args.matterId || 'unlinked'),
                            text: String(args.text || ''),
                            sourceRef: String(args.sourceRef || 'ALOA conversation'),
                            defaultSourceType: (typeof args.defaultSourceType === 'string' ? args.defaultSourceType : 'client_instruction') as any,
                        });
                        toolOutput = { candidates, count: candidates.length };
                        feedbackMessage = `Extracted ${candidates.length} candidate fact(s) for counsel review (none auto-verified).`;
                    }
                } else if (name === 'evaluate_legal_strategy') {
                    if (isAtrium) { toolOutput = { error: 'Legal strategy evaluation is ALOA-only.' }; }
                    else {
                        const evalResult = evaluateStrategicPosition({
                            requestText: String(args.requestText || ''),
                            matterTitle: typeof args.matterTitle === 'string' ? args.matterTitle : undefined,
                            matterState: typeof args.matterState === 'string' ? args.matterState : undefined,
                            matterStage: typeof args.matterStage === 'string' ? args.matterStage : undefined,
                            engagementLevel: typeof args.engagementLevel === 'string' ? (args.engagementLevel as any) : undefined,
                        });
                        const brief = buildStrategyBrief(evalResult);
                        toolOutput = { evaluation: evalResult, brief };
                        feedbackMessage = `Strategic evaluation complete (${evalResult.practiceArea.label}) — recommended next step: ${evalResult.executionPlan.immediateNextStep.label}.`;
                    }
                } else if (name === 'get_tenancy_notice_period') {
                    // Skills Upgrade Phase 5 / DEF-005: the ARIA-only tenancy
                    // engine executor (orchestrator commit, per the register).
                    // The declaration is gated ARIA-side by
                    // ASSISTANT_ENGINE_ACCESS — ALOA never receives it — and
                    // the guard mirrors the legal-engine cases' defence in
                    // depth. The engine result is returned VERBATIM: for a
                    // state outside the encoded corpus the result IS the
                    // refusal note ('not encoded — requires verification',
                    // days: null, legalSource: null), which the skill text
                    // tells the model to relay honestly — no period is ever
                    // filled in from memory.
                    if (!isAtrium) { toolOutput = { error: 'Tenancy notice tools are ARIA-only.' }; }
                    else {
                        try {
                            const period = String(args.tenancyPeriod || '') as TenancyPeriod;
                            if (!(period === 'weekly' || period === 'monthly' || period === 'quarterly' || period === 'yearly' || period === 'at-will')) {
                                throw new Error("The tenancy period must be one of: weekly, monthly, quarterly, yearly, at-will.");
                            }
                            if (!String(args.state || '').trim()) {
                                throw new Error('The state is required — read it from the property record or ask the user rather than guessing.');
                            }
                            toolOutput = getTenancyNoticePeriod(String(args.state), period);
                            feedbackMessage = toolOutput.status === 'encoded'
                                ? 'Notice period read from the encoded statute — reported with its legal source.'
                                : 'That jurisdiction is not encoded — the statutory notice period must be verified before any notice is drafted or served.';
                        } catch (err: any) {
                            toolOutput = { error: err?.message || 'The tenancy notice lookup failed.' };
                            feedbackMessage = `I could not read the notice period: ${err?.message || 'the inputs were incomplete.'} Ask for the state and the rent cycle.`;
                        }
                    }
                } else {
                    const mappedAction = mapToolToModal(name, args);
                    if (mappedAction) {
                        const { modalType, mappedArgs } = mappedAction;
                        // FIX: Merge the mappedArgs (which contain title, dueDate, etc.) with context
                        const context = { ...(mappedArgs.context || {}), ...mappedArgs, openedByAloa: true };
                        // Remove nested context from the root to avoid clutter
                        delete context.context;

                        openModalRef.current(modalType, null, context);

                        actionData = {
                            type: 'modal',
                            modalType,
                            context,
                            label: `Open ${modalType.replace('new', 'New ')} Form`
                        };

                        // ADD DEFENSIVE LITIGATION INTELLIGENCE
                        try {
                            let insights: any[] = [];
                            if (modalType === 'newMatter') {
                                insights = [...analyzeMatterIntelligence(context.title, context.court)];
                            }
                            if (modalType === 'newContact' || modalType === 'newMatter') {
                                const nameToAnalyze = context.name || context.title || '';
                                insights = [...insights, ...analyzePartyName(nameToAnalyze, 'claimant', [], [])];
                            }
                            if (insights.length > 0) {
                                actionData.insights = insights;
                            }
                        } catch (intelligenceError) {
                            console.warn('[ARIA Intelligence] Skipping insights due to error:', intelligenceError);
                        }

                        feedbackMessage = `I've opened the form for you.`;
                        isTerminal = true; // Modal opened — no second API call needed

                    } else if (name === 'navigate_to') {
                        // ─── Normalize view names ────────────────────────
                        // The AI sometimes passes snake_case (matter_details) or
                        // variations (matter-details, MatterDetail) instead of
                        // the camelCase the app expects (matterDetail).
                        // Normalize all variations to the correct view name.
                        const viewAliases: Record<string, string> = {
                            'matter_details': 'matterDetail',
                            'matter-details': 'matterDetail',
                            'matterdetail': 'matterDetail',
                            'contact_details': 'contactDetail',
                            'contact-details': 'contactDetail',
                            'document_details': 'documentDetail',
                            'document-details': 'documentDetail',
                            'property_details': 'propertyDetail',
                            'property-details': 'propertyDetail',
                        };
                        const normalizedView = viewAliases[(args.view || '').toLowerCase()] || args.view;

                        // ─── Validate the selectedId ─────────────────────
                        // The AI sometimes passes the matter TITLE as the
                        // selectedId instead of the actual ID. This causes
                        // the URL to become /matters/Matter%20Title which
                        // results in a 404. If the selectedId looks like a
                        // title (contains spaces or is very long), try to
                        // find the actual matter by title.
                        let selectedId = args.selectedId;
                        if (selectedId && (selectedId.includes(' ') || selectedId.length > 50)) {
                            // Looks like a title, not an ID — try to find the matter
                            const matter = matterState.matters.find(m =>
                                m.title.toLowerCase() === selectedId.toLowerCase()
                            );
                            if (matter) {
                                selectedId = matter.id;
                            } else {
                                // Can't find the matter — show a toast instead of navigating to a 404
                                addToast(`Could not find "${selectedId}". Try searching for it in the Matters list.`, { type: 'info' });
                                isTerminal = true;
                                continue;
                            }
                        }

                        feedbackMessage = `Navigating to ${normalizedView}...`;
                        navigateToRef.current(normalizedView, selectedId, args.context);
                        isTerminal = true;

                    } else if (name === 'start_drafting') {
                        const draftConfig: any = {
                            openedByAloa: true,
                            draftTitle: args.title || 'New Draft',
                            draftPrompt: args.prompt,
                            // §1.1 structured type: the instrument the user asked for,
                            // decided here ONCE so tab title and drafted type agree.
                            documentType: typeof args.documentType === 'string' ? args.documentType : null,
                        };

                        // ─── FIRM RESEARCH KNOWLEDGE (2026-09-24) ───────
                        // Same web-research playbooks as packet drafts: if
                        // the firm has researched this kind of job before,
                        // the drafting prompt carries that process/legal
                        // knowledge. Never user data.
                        try {
                            const fidPb = currentUser?.firmId || coreState?.firmDetails?.id || '';
                            if (fidPb && draftConfig.draftPrompt) {
                                const playbooks = findRelevantPlaybooks(
                                    fidPb,
                                    `${draftConfig.draftTitle || ''} ${draftConfig.draftPrompt} ${conversationContext || ''}`.slice(0, 800),
                                );
                                const pbCtx = renderPlaybookContext(playbooks);
                                if (pbCtx) {
                                    draftConfig.draftPrompt = `${draftConfig.draftPrompt}\n\n${pbCtx}`;
                                }
                            }
                        } catch { /* best-effort — drafting proceeds without it */ }

                        // ─── Attach citations (research mode) ────────────────
                        // If the AI passed a citations array in the tool call,
                        // add them to the registry and attach to the draft.
                        // Also include any citations from earlier in the
                        // conversation (the registry accumulates across
                        // messages within the same conversation).
                        if (args.citations && Array.isArray(args.citations) && args.citations.length > 0) {
                            for (const cite of args.citations) {
                                citationRegistryRef.current.add({
                                    type: cite.type || 'other',
                                    text: cite.text || '',
                                    rawText: cite.text || '',
                                    url: cite.url,
                                    jurisdiction: cite.jurisdiction,
                                });
                            }
                        }
                        // Always attach the current registry state to the draft
                        const citationsPayload = citationRegistryRef.current.toJSON();
                        if (citationsPayload.citations.length > 0) {
                            draftConfig.citations = citationsPayload;
                        }

                        // ─── Jurisdictional Reasoning ─────────────────────────────
                        // Compute the jurisdictional analysis before drafting so we can
                        // show the user WHY a particular court was selected.
                        //
                        // IMPORTANT: We combine the AI's extracted prompt WITH the
                        // user's original conversation message. The AI sometimes
                        // extracts only "Draft a tenancy agreement" as the prompt,
                        // stripping the jurisdiction context (e.g. "for a property
                        // in San Francisco"). By checking the full conversation
                        // text, we correctly detect foreign jurisdictions instead
                        // of erroneously defaulting to the firm's home state.
                        const draftPromptText = args.prompt || draftConfig.draftTitle || '';
                        const jurisdictionAnalysis = buildJurisdictionalReasoning(
                            `${draftPromptText} ${conversationContext || ''}`,
                            coreState?.firmDetails?.defaultStateOfPractice
                        );

                        // On desktop, open the draft in a new browser tab so the
                        // user can keep the ALOA chat open alongside the editor.
                        //
                        // ─── NEW BEHAVIOUR (no more armed-tab pre-open) ───────
                        // We NO LONGER pre-open a blank "Preparing DraftPro…"
                        // tab at send time. That pattern showed a spinner tab
                        // the instant the user pressed Enter, even though the
                        // AI hadn't started reasoning yet — which felt broken
                        // and premature.
                        //
                        // Now we wait until the AI actually calls
                        // `start_drafting` (meaning it has reasoned about the
                        // request and is ready to produce the draft). At this
                        // point we try window.open() directly. Two outcomes:
                        //
                        // 1. SUCCESS: The browser allows the popup (either the
                        //    user has granted popup permission, or the browser
                        //    still considers this close enough to the user
                        //    gesture). The draft tab opens immediately.
                        //
                        // 2. BLOCKED: The popup blocker intervenes (returns
                        //    null). We do NOT silently fall back to in-place
                        //    navigation — that would replace the chat with the
                        //    editor, losing the conversation context. Instead,
                        //    we set `pendingDraftOpen: true` on the action
                        //    data, which causes a prominent "Open DraftPro"
                        //    button to appear under the AI's response. The
                        //    user clicks it (which IS a user gesture) and the
                        //    tab opens reliably via executeStoredAction.
                        try {
                            const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
                            const draftKey = draftSessionKey({
                                matterId: undefined,
                                title: draftConfig.draftTitle,
                            });
                            let opRecord = createOperationRecord({
                                operationId: `op_${uuidv4()}`,
                                firmId: fid,
                                userId: currentUser?.id,
                                conversationId: activeConversationId,
                                matterId: draftConfig.matterId || null,
                                requestedTitle: draftConfig.draftTitle || 'Untitled Draft',
                            });
                            activeTurnOpRef.current = opRecord;
                            saveOperationToStore(opRecord);

                            // ─── DRAFTPRO-NEW-TAB — SINGLE SOURCE OF TRUTH ──
                            // All DraftPro navigation MUST go through openDraftProNewTab.
                            // This function NEVER falls back to same-tab navigation on desktop
                            // (that was the root cause of the prior regressions).
                            // On mobile it returns 'in-place' and the caller opens in-place.

                            // Save the draft session to localStorage BEFORE opening the tab
                            try {
                                const { saveDraftSession } = await import('../../utils/draftSession');
                                saveDraftSession(fid, draftKey, {
                                    title: draftConfig.draftTitle,
                                    content: '', // empty — editor will auto-draft
                                    draftPrompt: draftConfig.draftPrompt || draftConfig.draftTitle,
                                    matterId: draftConfig.matterId || undefined, // FIX 5a: persist matterId
                                    citations: draftConfig.citations || undefined, // FIX 5b: persist citations
                                    draftDocumentType: draftConfig.documentType || null, // §1.1 structured type survives recovery
                                    updatedAt: new Date().toISOString(),
                                    savedAt: Date.now(),
                                });
                                // PHASE F (lifecycle correction): this is a
                                // PROMPT-ONLY session — the editor will draft on
                                // open. Recording it as generated+validated was
                                // the ambiguity that made a blank tab look like a
                                // finished document.
                                opRecord = markOperationSessionPrepared(opRecord, {
                                    draftKey,
                                    draftUrl: `/editor?draftKey=${encodeURIComponent(draftKey)}&title=${encodeURIComponent(draftConfig.draftTitle)}`,
                                });
                                activeTurnOpRef.current = opRecord;
                                saveOperationToStore(opRecord);
                            } catch (e) {
                                console.warn('[start_drafting] saveDraftSession failed:', e);
                            }

                            // Open DraftPro via the single source of truth
                            const { openDraftProNewTab } = await import('../../utils/tabNavigation');
                            const result = openDraftProNewTab(
                                draftKey,
                                draftConfig.draftTitle,
                                draftConfig.draftPrompt || '',
                                // FIX 5b: pass citations + matterId via hash context
                                {
                                    citations: draftConfig.citations,
                                    matterId: draftConfig.matterId,
                                    documentType: draftConfig.documentType || undefined,
                                }
                            );

                            if (result === 'new-tab' || result === 'existing-tab') {
                                opRecord = markOperationEditorDelivery(opRecord, 'opened');
                                activeTurnOpRef.current = opRecord;
                                saveOperationToStore(opRecord);
                                feedbackMessage = `Opened "${draftConfig.draftTitle}" in a new tab. You can continue chatting here.`;
                            } else if (result === 'in-place') {
                                // Mobile only — no tabs on mobile, in-place is correct
                                opRecord = markOperationEditorDelivery(opRecord, 'opened');
                                activeTurnOpRef.current = opRecord;
                                saveOperationToStore(opRecord);
                                feedbackMessage = `Drafting **${draftConfig.draftTitle}** — ${jurisdictionAnalysis.court}`;
                                openEditorRef.current(null, draftConfig);
                            } else {
                                // 'blocked' — desktop popup blocked. DO NOT navigate in-place.
                                // 2026-09-23 ALOA audit fix: arm the pending-open
                                // action so the "Open DraftPro" button under this
                                // response opens the draft on click (a real user
                                // gesture — window.open is allowed from it).
                                opRecord = markOperationEditorDelivery(opRecord, 'blocked_popup');
                                activeTurnOpRef.current = opRecord;
                                saveOperationToStore(opRecord);
                                draftConfig.__pendingDraftOpen = true;
                                draftConfig.__draftKey = draftKey;
                                draftConfig.__draftUrl = `/editor?draftKey=${encodeURIComponent(draftKey)}&title=${encodeURIComponent(draftConfig.draftTitle)}${draftConfig.draftPrompt ? `&prompt=${encodeURIComponent(draftConfig.draftPrompt)}` : ''}${draftConfig.documentType ? `&documentType=${encodeURIComponent(draftConfig.documentType)}` : ''}`;
                                feedbackMessage = `I prepared **${draftConfig.draftTitle}** but your browser blocked the pop-up. Click the button below to open it — your chat stays intact here.`;
                            }
                        } catch (e: any) {
                            console.warn('[start_drafting] tab open failed', e);
                            // DRAFTPRO-NEW-TAB — last-resort fallback (mobile/popup-blocked)
                            openEditorRef.current(null, draftConfig);
                        }
                        // Build the action data. Normal case: "Resume Drafting".
                        // Popup-blocked case: the config carries __pendingDraftOpen
                        // so the button click opens the prepared draft in a tab.
                        const popupWasBlocked = !!(draftConfig as any).__pendingDraftOpen;
                        actionData = {
                            type: 'draft',
                            config: draftConfig,
                            label: popupWasBlocked ? 'Open DraftPro' : 'Resume Drafting',
                            jurisdictionAnalysis,  // attach for the UI
                        };
                        if (!feedbackMessage) feedbackMessage = `Drafting in **${jurisdictionAnalysis.jurisdiction}** — ${jurisdictionAnalysis.court}`;
                        isTerminal = true;

                    } else if (name === 'plan_document_packet') {
                        // ── DOCUMENT PACKET (Task 69) ─────────────────────────
                        // The user asked for "the documents necessary" for a
                        // process. The model researched the process (search_web /
                        // fetch_web_page) and itemised the full set. We render a
                        // DocumentPacketCard in the chat; each document gets a
                        // Draft button (and a Draft-all button). The model is
                        // instructed NOT to start_drafting until the user
                        // confirms — this tool is a PLAN, not a draft.
                        //
                        // ── PROCEDURAL BUNDLE INTELLIGENCE (2026-12-24) ──────
                        // When the objective maps to a registered proceeding AND
                        // a court is detectable, the DETERMINISTIC bundle planner
                        // re-plans the packet: production order (dependencies
                        // first), required/conditional labels with rule bases at
                        // their honest verification level, the filing/service
                        // order kept SEPARATE, the lawyer-only decisions (ex
                        // parte…) and the missing information surfaced. The
                        // model's sources survive; ordinary packets pass through
                        // untouched. The planner never invents a list and never
                        // blocks a packet it cannot map.
                        const rawPacket = normalizePacketArgs(args);
                        if (!rawPacket) {
                            toolOutput = {
                                error: 'NO_DOCUMENTS',
                                message: 'The packet plan carried no documents. Ask the user to describe the job/process, then itemise the documents it genuinely requires before planning.',
                            };
                            feedbackMessage = '';
                        } else {
                            const { packet: bundlePacket, bundleMeta } = augmentPacketWithBundle(rawPacket, {
                                courtId: detectCourtId(`${rawPacket.jobTitle} ${rawPacket.processSummary || ''}`),
                            });
                            // MATTER ASSOCIATION (interaction round B): the tool args or the
                            // injected entity context name the matter — attached to the packet
                            // itself so the card shows it and every draft carries it.
                            const matterRef = packetMatterContext(rawPacket, args);
                            const packet: DocumentPacket = matterRef ? { ...bundlePacket, matter: matterRef } : bundlePacket;
                            // Register research sources into the citation
                            // registry so they travel into packet drafts.
                            if (packet.sources && packet.sources.length > 0) {
                                for (const src of packet.sources) {
                                    citationRegistryRef.current.add({
                                        type: (src.type || 'other') as any,
                                        text: src.text || '',
                                        rawText: src.text || '',
                                        url: src.url,
                                        jurisdiction: src.jurisdiction,
                                    });
                                }
                            }

                            // ─── LEARN FROM THE RESEARCH (2026-09-24) ─────
                            // The user: "anything it gets from the web it
                            // should learn from in terms of legal drafting
                            // and law — but it should not use user data to
                            // learn." The researched process knowledge
                            // (process order, legal requirements, document
                            // list, sources) is saved as a firm playbook so
                            // future similar jobs draft sharper. The
                            // scrubber guarantees no user-identifying
                            // material is ever persisted.
                            try {
                                const fidPb = currentUser?.firmId || coreState?.firmDetails?.id || '';
                                if (fidPb) {
                                    savePlaybook(fidPb, {
                                        jobTitle: packet.jobTitle,
                                        processSummary: packet.processSummary,
                                        legalRequirements: packet.legalRequirements,
                                        documents: packet.documents.map(d => ({
                                            name: d.name,
                                            purpose: d.purpose,
                                            legalBasis: d.legalBasis,
                                        })),
                                        sources: packet.sources?.map(s => ({ text: s.text, url: s.url })),
                                    });
                                }
                            } catch (pbErr) {
                                console.warn('[plan_document_packet] playbook save failed (non-fatal):', pbErr);
                            }

                            actionData = {
                                type: 'document_packet',
                                packet,
                            };

                            const n = packet.documents.length;
                            feedbackMessage = bundleMeta
                                ? `I have planned this as a **${bundleMeta.proceedingLabel}** — a ${n}-document bundle for the ${bundleMeta.courtLabel} (${bundleMeta.requiredKeys.length} required). The card shows the filing order, the decisions that are yours to make, and what is still missing — review it, tell me which documents to draft, or say "draft them all".`
                                : `I have itemised the **${n}-document packet** for **${packet.jobTitle}** below — review it and tell me which documents to draft, or say "draft them all".`;

                            toolOutput = {
                                success: true,
                                packetId: packet.jobId,
                                documentCount: n,
                                guidance: 'The packet card is now displayed to the user. In your reply: (1) summarise the process and what the law requires in a few tight bullets — the card already itemises the documents, so do NOT repeat the full list; (2) ask which documents to draft, or offer to draft them all. Do NOT call start_drafting yet — wait for the user to confirm. When they confirm, call start_drafting once per confirmed document, and each prompt MUST carry the job, that document\'s purpose, its legal basis, and the parties/facts from the conversation — never a bare instruction.',
                            };
                        }
                    } else if (name === 'draft_workflow') {
                        const context = {
                            openedByAloa: true,
                            isNewSub: true,
                            matterType: args.type,
                            subCategoryName: args.subCategoryName || 'Custom Workflow',
                            generatedStages: args.stages
                        };
                        openModalRef.current('editWorkflow', null, context);
                        actionData = {
                            type: 'modal',
                            modalType: 'editWorkflow',
                            context,
                            label: 'Edit Workflow'
                        };
                        feedbackMessage = `I've drafted a workflow for "${args.subCategoryName}".`;
                        isTerminal = true;

                    } else if (name === 'analyze_document') {
                        const { sourceId, type } = args;
                        feedbackMessage = `Analyzing ${type === 'document' ? 'document' : 'note'}...`;

                        let analyzable: any = null;
                        if (type === 'document') {
                            const doc = documentState.documents?.find(d => d.id === sourceId);
                            if (doc) analyzable = { title: doc.title, content: doc.content, file: doc.file };
                        } else {
                            const note = documentState.notePages?.find(p => p.id === sourceId);
                            if (note) analyzable = { title: note.title, content: note.content };
                        }

                        if (!analyzable) {
                            toolOutput = { error: "Source not found." };
                        } else {
                            try {
                                const report = await analyzeDocument(analyzable);
                                toolOutput = { report };
                                actionData = {
                                    type: 'analysis',
                                    report,
                                    label: 'View Full Analysis'
                                };
                                // Include PII stripping info in the feedback message.
                                // V1-D: also state WHAT was transmitted — a file-mode
                                // analysis sends the document itself, and the user must
                                // never be told otherwise.
                                const piiNote = report.piiTotalStripped && report.piiTotalStripped > 0
                                    ? ` 🛡️ ${report.piiTotalStripped} PII item(s) were detected and stripped from the text before AI analysis.`
                                    : '';
                                const transmissionNote = report.transmission?.mode === 'file'
                                    ? ` 📄 The document file itself was transmitted to the AI provider for analysis (file contents are not redacted — text analyses are).`
                                    : '';
                                feedbackMessage = `Deep analysis complete. ${report.summary}${piiNote}${transmissionNote}`;
                            } catch (err: any) {
                                toolOutput = { error: err.message || "Analysis failed." };
                                feedbackMessage = `Analysis failed: ${err.message}`;
                            }
                        }
                    } else if (name === 'get_note_details') {
                        const { noteId } = args;
                        const note = documentState.notePages?.find(n => n.id === noteId);
                        
                        if (note) {
                            setActiveNoteId(noteId);
                            setActiveView('details');
                            feedbackMessage = `I've retrieved the details for "${note.title}". You can view the full content in the panel above.`;
                            toolOutput = { success: true, title: note.title, hasContent: !!note.content };
                        } else {
                            feedbackMessage = "I couldn't find that specific note.";
                            toolOutput = { error: "Note not found." };
                        }
                    } else if (name === 'execute_quick_action') {
                        const { action, targetType, targetId, value } = args;

                        // ── ROUND G (§3+§6): MAJOR actions NEVER auto-execute.
                        // delete_item (any target) and update_status/archive on
                        // properties render an explicit Confirm card; the
                        // mutation only runs when the user clicks Confirm
                        // (executeConfirmedQuickAction). Prompt-side rules are
                        // advisory — THIS deterministic gate is the guarantee
                        // that the LLM never executes a major mutation alone.
                        if (requiresQuickActionConfirmation(action, targetType)) {
                            actionData = {
                                type: 'confirmQuickAction',
                                quickAction: { action, targetType, targetId, value },
                                description: describeQuickAction(action, targetType, value, targetId),
                                confirmLabel: confirmButtonLabel(action),
                            };
                            toolOutput = {
                                awaitingConfirmation: true,
                                action,
                                targetType,
                                targetId,
                                note: 'The action was NOT executed. A confirmation card is shown to the user; it will only run if they click Confirm. Do NOT claim the change is done — say it awaits their confirmation, and summarise what will happen if they confirm.',
                            };
                            feedbackMessage = `This is a significant change — I've prepared it, but I need your confirmation below before I touch anything.`;
                        } else {
                            feedbackMessage = `Executing ${action.replace('_', ' ')} on ${targetType}...`;
                            try {
                                await runQuickActionMutation({ action, targetType, targetId, value });
                                toolOutput = { success: true, action, targetId };
                                feedbackMessage = `Action "${action.replace('_', ' ')}" executed successfully.`;
                            } catch (err: any) {
                                toolOutput = { success: false, error: err.message };
                                feedbackMessage = `Failed to execute action: ${err.message}`;
                            }
                        }
                    } else if (name === 'update_open_form') {
                        // This tool interacts with the currently open modal's state
                        // We emit a custom event that forms can listen to
                        const event = new CustomEvent('aloa_update_form', { detail: args.data });
                        window.dispatchEvent(event);
                        
                        feedbackMessage = "I've pushed those details into the form for you.";
                        toolOutput = { success: true };
                        isTerminal = false; // Allow AI to continue talking while form is filled
                    } else if (name === 'search_web') {
                        // ── LIVE WEB SEARCH ──────────────────────────────────
                        // The AI actively searches the web for current information.
                        // This is DIFFERENT from the reactive URL-fetching above
                        // (which only triggers when the user pastes a URL).
                        // search_web lets the AI decide on its own that it needs
                        // fresh info, then formulate a search query.
                        //
                        // 2026-09-24 (Task 69): CONVEX-FIRST. The server-side
                        // action (convex/webFetch.ts searchWeb) fetches
                        // DuckDuckGo directly — no CORS proxies, a real UA, and
                        // a Nigerian-results bias. The public CORS proxies the
                        // client path relies on are fragile/rate-limited, so
                        // they are now the FALLBACK.
                        //
                        // RETRIEVAL REFORM (owner directive §3, 2026-12-27):
                        // zero results or an unavailable engine is NOT the end of
                        // the legal response — the internal Nigerian legal corpus
                        // is retrieved and handed to the model as the fallback
                        // tier, and the search_web action card is rendered ONLY
                        // for a completed search WITH results (the old
                        // `Open Item` phantom card died here).
                        const { query } = args;
                        feedbackMessage = `Researching “${query}”…`;
                        try {
                            // Convex server-side first (searchWebBest), client
                            // CORS-proxy fallback — see searchWebBest above.
                            const searchRes = await searchWebBest(query);
                            const webResults: any[] = searchRes.success ? searchRes.results : [];

                            if (webResults.length > 0) {
                                toolOutput = { results: webResults };
                                actionData = {
                                    type: 'web_search',
                                    query,
                                    results: webResults,
                                    label: 'View Web Results',
                                };
                                feedbackMessage = `Found ${webResults.length} source${webResults.length > 1 ? 's' : ''} for “${query}” — reading the most relevant now…`;
                            } else {
                                // Empty or unavailable web — fall back to the
                                // internal corpus (the deterministic FIRST tier of
                                // the retrieval hierarchy) and let the model
                                // continue with corpus material + qualified
                                // reasoning. NEVER a dead-end "refine the search".
                                const corpusQuery = typeof query === 'string' && query.trim() ? query : '';
                                let corpusNote = '';
                                if (corpusQuery) {
                                    try {
                                        const corpus = await searchLegalCorpus(corpusQuery);
                                        if (corpus.text) {
                                            toolOutput = {
                                                results: [],
                                                webSearchState: searchRes.state,
                                                corpusFallback: corpus.text,
                                                note: searchRes.state === 'empty'
                                                    ? 'Web search completed with zero relevant results. Answer from the corpus material below and established legal reasoning; qualify anything unverified. An empty search is NOT proof the law is unavailable.'
                                                    : `External search is ${searchRes.state === 'timeout' ? 'timed out' : 'currently unavailable'} — a tooling outage, NOT a statement about the law. Answer from the corpus material below and established legal reasoning; qualify anything unverified.`,
                                            };
                                            corpusNote = searchRes.state === 'empty'
                                                ? `No web results for “${query}” — answering from the internal Nigerian legal corpus instead.`
                                                : `Web search is ${searchRes.state === 'timeout' ? 'timed out' : 'unavailable'} — answering from the internal Nigerian legal corpus instead.`;
                                        }
                                    } catch (corpusErr) {
                                        console.warn('[search_web] corpus fallback failed:', corpusErr);
                                    }
                                }
                                if (!toolOutput || (toolOutput as any).results === undefined) {
                                    toolOutput = {
                                        results: [],
                                        webSearchState: searchRes.state,
                                        note: searchRes.state === 'empty'
                                            ? 'Web search completed with zero relevant results. Continue with established legal reasoning and clearly qualify every unverified proposition — do NOT claim the law is unavailable. Do NOT fabricate statutory sections or case citations.'
                                            : `External search is ${searchRes.state === 'timeout' ? 'timed out' : 'currently unavailable'} — a tooling outage, NOT a statement about the law. Continue with established legal reasoning and clearly qualify every unverified proposition — do NOT claim the law is unavailable.`,
                                    };
                                    corpusNote = searchRes.state === 'empty'
                                        ? `No web results for “${query}” — continuing with the internal corpus and qualified legal reasoning.`
                                        : `Web search is ${searchRes.state === 'timeout' ? 'timed out' : 'unavailable'} — continuing with the internal corpus and qualified legal reasoning.`;
                                }
                                // NO actionData: an empty/failed search renders no
                                // action card (§4.2). The retrieval status is
                                // carried by the tool result + the reply text.
                                actionData = null;
                                feedbackMessage = corpusNote;
                            }
                        } catch (err: any) {
                            toolOutput = { error: err.message };
                            feedbackMessage = `Web search encountered an issue: ${err.message}. I'll answer from the internal legal corpus and qualified reasoning instead.`;
                        }
                    } else if (name === 'fetch_web_page') {
                        // ── FETCH + READ A SPECIFIC WEB PAGE ─────────────────
                        // Used after search_web to read a result in depth, OR
                        // when the user provides a URL and wants ALOA to
                        // actually READ the page (not just show a preview).
                        // 2026-09-24 (Task 69): Convex server-side fetch first
                        // (no CORS issues, real UA), client proxy fallback.
                        const { url } = args;
                        let host = url;
                        try { host = new URL(url).hostname; } catch { /* keep raw */ }
                        feedbackMessage = `Reading ${host}…`;
                        try {
                            let result: any = null;
                            // 1. Server-side fetch via Convex (preferred).
                            try {
                                result = await convex.action(api.webFetch.fetchUrlContent, { url, sessionToken: (bearerToken ?? undefined) || undefined });
                            } catch (serverErr: any) {
                                console.warn('[fetch_web_page] server-side fetch failed:', serverErr?.message || serverErr);
                                result = null;
                            }
                            // 2. Client-side CORS-proxy fallback.
                            if (!result?.success || !result.content) {
                                try {
                                    const { fetchUrlContentClient } = await import('../../utils/webFetchClient');
                                    result = await fetchUrlContentClient(url);
                                } catch (clientErr) {
                                    console.warn('[fetch_web_page] client fetch failed:', clientErr);
                                    if (!result) result = { success: false, url, message: 'All fetch paths failed.' };
                                }
                            }

                            if (result.success && result.content) {
                                toolOutput = {
                                    success: true,
                                    url: result.url,
                                    title: result.title,
                                    description: result.description,
                                    content: result.content,
                                    contentType: result.contentType,
                                };
                                feedbackMessage = `I've read “${result.title || host}” — extracting what matters for your question…`;
                            } else {
                                toolOutput = {
                                    success: false,
                                    error: result.error || 'FETCH_FAILED',
                                    message: result.message || 'Could not fetch the page.',
                                };
                                feedbackMessage = `I couldn't read that page: ${result.message || 'unknown error'}. You can paste the text directly if you have it.`;
                            }
                        } catch (err: any) {
                            toolOutput = { error: err.message };
                            feedbackMessage = `Failed to fetch the page: ${err.message}. Please try again or paste the text directly.`;
                        }
                    }
                }

                if (feedbackMessage) {
                    const modelMsg: AloaMessage = {
                        id: uuidv4(),
                        role: 'model',
                        content: feedbackMessage,
                        createdAt: Date.now(),
                        toolAction: actionData,
                        // PHASE R scoping: a tool/progress bubble belongs to the
                        // conversation whose turn produced it — without the tag
                        // the merge shows it under EVERY conversation until a
                        // reload (the "progress follows me into other chats" bug).
                        __convId: activeConversationId ?? undefined,
                    } as any;
                    
                    setMessages(prev => [...prev, modelMsg]);

                    if (currentUser?.email !== 'demo@demo.invalid' && activeConversationId) {
                        try {
                            const convexMsgId = await saveMessageMutation({
                                conversationId: activeConversationId!,
                                firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                userId: currentUser?.id,
                                sessionToken: (bearerToken ?? undefined) || undefined,
                                message: modelMsg
                            });
                            if (actionData && actionData.context) {
                                actionData.context.aloaMessageId = convexMsgId;
                            }
                        } catch (e) {
                            console.error("Failed to save tool feedback message:", e);
                        }
                    }
                }

                outputs.push({ toolName: name, output: toolOutput });

                // TURN TELEMETRY (§4): a tool that returned an error is a real
                // failed execution stage — counted here so the confidence gate
                // can never rate the turn HIGH on the strength of prose alone.
                if (toolOutput && typeof toolOutput === 'object' && toolOutput.error) {
                    turnRetrievalRef.current.toolErrors += 1;
                }

            } catch (e) {
                console.error("Tool execution failed", e);
                outputs.push({ toolName: name, output: { error: String(e) } });
                turnRetrievalRef.current.toolErrors += 1;
            }
        }
        return { outputs, isTerminal };
    };

    // ─────────────────────────────────────────────────────────────────────
    // OLD VOICE MODE REMOVED (2026-11-19, owner direction: "get rid of the
    // old one that did not work in the aloa and replace it with the whispr
    // one"). The former toggleLiveSession() — a client-side Gemini Live
    // session (gemini-2.0-flash-live-001, 'Zephyr' voice) that demanded the
    // user's own API key in the browser and died with "Voice connection
    // interrupted / Failed to establish voice connection" — is deleted in
    // full, along with its playback refs and unmount cleanup. It had already
    // been unwired from the UI (no button called it). ALOA's ONLY voice
    // surface is now the Whisper-backed Quick Capture (voiceCaptureService →
    // convex/voiceCapture.ts: Whisper → Gemini provider chain, firm key
    // first), opened from the Header mic, the Sidebar entry, the Dashboard
    // card, or the mic inside the ALOA chat header.
    // ─────────────────────────────────────────────────────────────────────

    /** Attempts to parse an LLM response as an INTERACTIVE_FORM JSON block. */
    const tryParseInteractiveForm = (text: string): InteractiveFormSchema | null => {
        try {
            const match = text.match(/```json\s*([\s\S]*?)```/);
            const jsonStr = match ? match[1].trim() : text.trim();
            const parsed = JSON.parse(jsonStr);
            if (parsed && parsed.type === 'INTERACTIVE_FORM' && Array.isArray(parsed.fields)) {
                return parsed as InteractiveFormSchema;
            }
        } catch { /* not a form payload */ }
        return null;
    };

    // ─── File Upload Handler ────────────────────────────────────────────
    // Uploads files to Convex storage and attaches them to the next message.
    const handleFileUpload = async (files: FileList) => {
        setIsUploading(true);
        try {
            for (const file of Array.from(files)) {
                if (file.size > 20 * 1024 * 1024) {
                    addToast(`${file.name} is too large (max 20MB).`, { type: 'error' });
                    continue;
                }
                // STRICT-IDENTITY FIX (messaging audit): generateUploadUrl
                // auth-first — without the bearer every ALOA attachment
                // upload failed with "Unauthenticated".
                const postUrl = await generateUploadUrl({ sessionToken: (bearerToken ?? undefined) || undefined });
                const res = await fetch(postUrl, { method: 'POST', body: file });
                if (!res.ok) {
                    throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
                }
                const { storageId } = await res.json();
                if (storageId) {
                    setPendingAttachments(prev => [...prev, {
                        storageId,
                        name: file.name,
                        type: file.type || 'application/octet-stream',
                    }]);
                }
            }
        } catch (err: any) {
            addToast('Upload failed: ' + (err.message || 'Unknown error'), { type: 'error' });
        } finally {
            setIsUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleSend = async (overrideContent?: string, opts?: { isRetry?: boolean; retryOfMessageId?: string }) => {
        const content = overrideContent ?? textInput;
        if (!content.trim() && pendingAttachments.length === 0) return;

        // ─── DOUBLE-FIRE GUARD (2026-11-18) ─────────────────────────────
        // One user action must enqueue exactly ONE message. See the
        // lastSendGuardRef declaration comment for the history.
        // 2026-11-20: explicit retries (the Retry button on error cards,
        // Regenerate) are EXEMPT — they intentionally re-send the same
        // content and must never be suppressed by this guard.
        const guardNow = Date.now();
        const guardLast = lastSendGuardRef.current;
        if (
            !opts?.isRetry &&
            guardLast &&
            guardLast.content === content &&
            guardNow - guardLast.at < 1200
        ) {
            console.warn('[ALOA] Duplicate send suppressed (double-fire guard).');
            if (!overrideContent) {
                setTextInput('');
                draftByConversationRef.current[activeConversationId || '__new__'] = '';
                clearComposerDraft(activeConversationId);
            }
            return;
        }
        lastSendGuardRef.current = { content, at: guardNow };

        // ─── DRAFT TAB OPENING ───────────────────────────────────────────
        // NOTE: We NO LONGER pre-open a blank "Preparing DraftPro…" tab
        // at send time. That pattern showed a spinner tab the instant the
        // user pressed Enter, even though the AI hadn't started reasoning
        // yet — which felt broken and premature.
        //
        // Instead, we wait until the AI actually calls `start_drafting`
        // (meaning it has reasoned about the request and is ready to
        // produce the draft). At that point we try window.open(). If the
        // popup blocker intervenes (because we're outside the user's
        // click gesture after multiple awaits), we surface a prominent
        // "Open DraftPro" button in the chat — the user clicks it (which
        // IS a user gesture) and the tab opens reliably.
        //
        // The armed-tab refs below are kept for backward compatibility
        // with handleDraftInDraftPro (which still uses the held-tab
        // pattern for the "send chat content to DraftPro" flow), but
        // maybeArmDraftTab is no longer called from handleSend.

        // Clear previous web fetch results when starting a new message
        setWebFetchResults(null);
        setWebResultsCollapsed(false);  // reset collapsed state for new results

        // ─── API KEY PRE-FLIGHT VALIDATION ──────────────────────────────
        // Check that a valid Gemini API key exists BEFORE we do any work.
        // If missing, show a graceful error card instead of letting the
        // request fail with an unhandled exception mid-stream.
        const isDemo = currentUser?.email === 'demo@demo.invalid';
        if (!isDemo) {
            const aiSettings = coreState.firmDetails?.aiSettings;
            // S2: the firm key material is redacted from reads — when the
            // firm key is stored server-side (`firmGeminiKeySet`), chat
            // routes through the platform proxy and no local key is needed.
            const keyCheck = validateAPIKey(aiSettings?.firmGeminiApiKey, { firmKeySet: !!aiSettings?.firmGeminiKeySet });
            if (!keyCheck.valid) {
                // 2026-12-23: message the ACTUAL key condition — "API Key
                // Required" only when NO key resolves anywhere; a present-but-
                // malformed key (or a redacted/masked firm value shadowing a
                // healthy personal key) gets its own honest copy. Ordering:
                // every optimistic message carries createdAt (sort contract).
                const preflightTitle = keyCheck.reason === 'malformed'
                    ? '**Saved Gemini key looks incomplete**'
                    : '**API Key Required**';
                const preflightBody = keyCheck.reason === 'malformed'
                    ? `The ${keyCheck.source === 'firm' ? 'workspace AI key' : 'saved key on this device'} is too short to be a real Gemini key (${String(keyCheck.error ?? '')}).\n\n**Fix:** open **Settings → AI Settings → API Key Configuration**, re-save the full key (or remove the broken one so your personal key is used).\n\n> If you already saved a valid key and see this, your key may not have finished syncing — sign out and back in once.`
                    : `To use AI features, you need a Google Gemini API key. It's free and takes 30 seconds:\n\n**1. Get your free key** → [Google AI Studio](https://aistudio.google.com/app/apikey)\n\n**2. Paste it** in **Settings → AI Settings → API Key Configuration**\n\n> The key syncs to your PracticePro account — it survives app updates and follows you to new devices.\n\nClick the button below to go straight to your AI Settings →`;
                setMessages(prev => [...prev, {
                    id: uuidv4(),
                    role: 'user',
                    content: content,
                    createdAt: Date.now(),
                }, {
                    id: uuidv4(),
                    role: 'model',
                    content: `${preflightTitle}\n\n${preflightBody}`,
                    isError: true,
                    toolAction: {
                        type: 'navigate',
                        target: 'settings',
                        context: { settingsTargetId: 'api-config', activeTab: 'agents' },
                        label: 'Go to AI Settings →',
                    },
                }]);
                if (!overrideContent) {
                    setTextInput('');
                    // Clear the saved draft for this conversation so switching
                    // away and back doesn't restore a sent message
                    draftByConversationRef.current[draftKeyFor(activeConversationId)] = '';
                    clearComposerDraft(activeConversationId);
                }
                return;
            }
        }

        // ─── PII Scan — check the user's message for PII before sending ──
        const { stripPIIWithReport, toPersistablePiiReport } = await import('../../utils/aiUtils');
        const piiResult = stripPIIWithReport(content);

        const userMessagesCount = displayMessages.filter(m => m.role === 'user').length;
        if (isDemo && userMessagesCount >= 5) {
            setMessages(prev => [...prev, {
                id: uuidv4(),
                role: 'model',
                createdAt: Date.now(),
                content: `**Demo Limit Reached.** You've used all 5 demo messages. To continue exploring ${getAssistantName(isProperty)}'s capabilities and ${isProperty ? 'automate your property operations' : 'automate your legal practice'}, please create your account.`,
                toolAction: {
                    type: 'modal',
                    modalType: 'demoUpsell',
                    context: { source: 'aloa_limit' },
                    label: 'Create Your Account'
                }
            }]);
            if (!overrideContent) {
                setTextInput('');
                draftByConversationRef.current[draftKeyFor(activeConversationId)] = '';
                clearComposerDraft(activeConversationId);
            }
            return;
        }

        // ─── PHASE R: TURN IDENTITY ──────────────────────────────────────
        // A turn = one user question + its assistant response rows, linked by
        // turnId. A Retry REUSES the failed turn's message id and server row
        // (patched back to streaming) — no new user message is appended and
        // no duplicate question is ever saved.
        const isTurnRetry = !!opts?.retryOfMessageId;
        const turnId = uuidv4();
        const streamMsgId = isTurnRetry ? opts!.retryOfMessageId! : uuidv4();

        const newUserMsg: AloaMessage = {
            id: uuidv4(),
            role: 'user',
            // ORDERING CONTRACT (2026-12-23): optimistic rows MUST carry
            // createdAt — normalizeAloaMessage maps it to sentAt and the
            // thread sorts oldest-first. Without it sentAt resolves to 0 and
            // the new turn sorts ABOVE the entire history until reload.
            createdAt: Date.now(),
            content: content.trim() || '(attachment)',
            attachments: pendingAttachments.length > 0 ? pendingAttachments.map(a => a.storageId) : undefined,
            attachmentNames: pendingAttachments.length > 0 ? pendingAttachments.map(a => a.name) : undefined,
        } as any;

        if (!isTurnRetry) {
            // Store PII result on the user message so PIIShieldBadge can render.
            // V1-D (AI privacy truth): the persisted record carries MASKED
            // previews only — the original values exist solely in the in-memory
            // scan and are never saved with the message row (saveAloaMessage
            // spreads this object into the aloaMessages table). When the message
            // carries attachments, the flag tells the badge to render the honest
            // caveat: extracted attachment text is redacted, image/scanned files
            // are transmitted for analysis as-is.
            (newUserMsg as any).piiResult = piiResult.totalStripped > 0 ? toPersistablePiiReport(piiResult) : undefined;
            (newUserMsg as any).attachmentsTransmitted = (newUserMsg.attachments?.length ?? 0) > 0;
            (newUserMsg as any).turnId = turnId;
            // PHASE R: tag ONLY the new optimistic entries with the conversation
            // they were sent in (existing entries keep their own tags) — the
            // reactive merge keeps other conversations' turns out of this view
            // while an in-flight turn survives a switch.
            setMessages(prev => [...prev, ...tagOptimistic([newUserMsg, { id: streamMsgId, role: 'model', content: '', turnId, createdAt: Date.now() } as any], activeConversationId)] as any);
        } else {
            // Retry: replace the failed card IN PLACE with a fresh placeholder
            // (same id → same server row; the merge overlay keeps it visible).
            const retryConv = activeConversationId;
            setMessages(prev => prev.map(m => m.id === streamMsgId
                ? { ...(m as any), role: 'model', content: '', isError: undefined, errorDetails: undefined, status: 'streaming', statusUpdatedAt: Date.now(), turnId: (m as any).turnId || turnId, createdAt: (m as any).createdAt ?? Date.now(), __convId: retryConv }
                : m) as any);
        }
        if (!overrideContent) {
            setTextInput('');
            draftByConversationRef.current[activeConversationId || '__new__'] = '';
            // ALOA overhaul (defect A6): the submitted message must never
            // survive as an unsent draft. The sessionStorage mirror is the
            // only copy that outlives this component, so clear it here —
            // explicitly, not as a side effect of the autosave guard.
            clearComposerDraft(activeConversationId);
        }
        // Clear attachments after sending
        const sentAttachments = [...pendingAttachments];
        setPendingAttachments([]);

        // ALOA ACTIVITY STATUS: the queue wait is reported honestly — the
        // stage only starts when the turn actually begins executing (inside
        // execute below), so the timer never counts queue time and no canned
        // research phrases cycle while a tool is genuinely running.
        if (aiQueueRef.current.isProcessing) {
            reportActivity(startActivity('queued', 'Waiting for earlier requests…', { id: 'queued:waiting' }));
        }

        // ─── DETERMINISTIC REQUEST QUEUE ────────────────────────────────
        // The AI execution is enqueued in a global sequential queue.
        // Task N+1 cannot fire until Task N resolves or catches. This
        // eliminates race conditions where responses print out of order.
        // While queued, we show a pending indicator to the user.
        setPendingQueueCount(prev => prev + 1);

        // Capture context values at enqueue time so they don't drift
        // if the user sends another message while this is queued.
        // PHASE R: the payload builds from the MERGED view (server history +
        // optimistic), so a turn sent after a remount includes the rows the
        // old one-shot fetch would have missed; merge-internal fields are
        // stripped before the payload leaves the component.
        const capturedMessages = isTurnRetry
            ? displayMessages.filter(m => m.id !== streamMsgId).map(m => stripMergeInternals(m as any))
            : [...displayMessages.map(m => stripMergeInternals(m as any)), stripMergeInternals(newUserMsg as any) as any];

        // ── 2026-11-20 (owner spec): SHORT FOLLOW-UPS AFTER A FAILED TURN ──
        // "Well??", "And?", "So?" right after an unanswered/errored turn must
        // NEVER be ignored. When the previous model message is an error card
        // (or the previous user message never got a reply at all), the nudge
        // is augmented — for the AI call only — with an instruction to answer
        // the pending question now. The displayed/saved bubble keeps exactly
        // what the user typed.
        const NUDGE_RE = /^(?:well+|so+|and+|yes|yeah|please|go\s+on|continue|answer|respond|reply|hmm+|\?+)[\s?!.]*$/i;
        const trimmedContent = content.trim();
        const lastStateMsg = displayMessages[displayMessages.length - 1];
        const lastWasError = !!lastStateMsg && (lastStateMsg as any).role === 'model' && !!(lastStateMsg as any).isError;
        const lastWasUnansweredUser = !!lastStateMsg && (lastStateMsg as any).role === 'user';
        const isNudgeAfterFailure =
            !isTurnRetry &&
            trimmedContent.length > 0 &&
            trimmedContent.length <= 12 &&
            NUDGE_RE.test(trimmedContent) &&
            (lastWasError || lastWasUnansweredUser);
        let aiPayloadMessages = capturedMessages;
        if (isNudgeAfterFailure) {
            // Find the unanswered question: the last user message BEFORE the
            // nudge (skipping error cards).
            const priorUser = [...displayMessages].reverse().find(m => m.role === 'user' && typeof m.content === 'string' && m.content.trim());
            const priorText = typeof priorUser?.content === 'string' ? priorUser.content.trim().slice(0, 600) : '';
            aiPayloadMessages = [...capturedMessages];
            aiPayloadMessages[aiPayloadMessages.length - 1] = {
                ...newUserMsg,
                content: priorText
                    ? `${trimmedContent}\n\n[System note: your previous reply to the user's last message failed to arrive (technical error). The user is prompting you to answer. Answer their previous question now, completely and substantively. Their pending message was: "${priorText}"]`
                    : `${trimmedContent}\n\n[System note: your previous reply failed to arrive (technical error) and the user is prompting you. Acknowledge the failure in one line, then ask what they need.]`,
            };
        }
        const capturedActiveConvId = activeConversationId;
        const capturedAiContext = {
            appState: { ...coreState, ...matterState, ...executionState, ...financeState, ...documentState } as any,
            currentUser: currentUser!,
            currentHistoryEntry,
            localFiles,
            aloaXLibrary: loadAloaXLibrary(),
            isFirmSearchEnabled,
            searchBrain: undefined as ((query: string) => Promise<string>) | undefined,
            // Task 51 — Rules & Forms engine retrieval (curated Nigerian
            // legal knowledge: provisions + court forms with citations).
            searchLegalRepo: undefined as ((query: string) => Promise<string>) | undefined,
            injectedContext,
            conversationMemoryContext: conversationMemory ?? null,
            proactiveInsights: proactiveInsights?.map(i => ({
                category: i.category,
                severity: i.severity,
                title: i.title,
                body: i.body,
            })) ?? null,
            // WORKFLOW INTELLIGENCE (2026-12-17): the firm's approved agent
            // knowledge rides into every chat turn (see the query above).
            knowledgeContext,
            // SKILL-DRIVEN ARCHITECTURE (Phase 3): the per-turn skill context
            // (procedures inside the instruction envelope + budget-capped
            // references outside it + skill versions for tracking). Assigned
            // inside execute after the per-turn fetch; null = degrade to
            // plain chat (the static knowledge block stays the fallback).
            skillContext: null as ChatSkillContext | null,
            // The always-present tiny catalogue block (static query above).
            skillCatalogue: skillCatalogueBlock,
            // TASK 64 — account/tier/onboarding awareness (see the builder
            // above): the assistant knows the product, plan, trial state and
            // the exact remaining Getting Started steps, and can offer to
            // complete them with its tools.
            accountContext: buildAccountContext(),
            // RELIABILITY FIX (2026-12-27, "stuck at Checking rules & forms"):
            // geminiService builds its retrieval context (firm records, rules
            // & forms) INSIDE the model call. The retrieval closures set their
            // stage labels, but nothing restored "Writing…" once retrieval
            // ENDED — so the entire (sometimes 30-60 s, occasionally hung)
            // model call displayed under a stale retrieval label, which read
            // as "stuck at checking rules and forms". onStage lets the service
            // report accurate stage transitions back to the activity bar.
            onStage: (label: string) => setAloaStatus(label),
        };

        // The execute function runs inside the queue — it receives an
        // AbortSignal for timeout cancellation. All references inside
        // use the captured context (capturedMessages, capturedAiContext,
        // capturedActiveConvId) so queued tasks don't drift.
        // Use .catch() to prevent unhandled promise rejection on Safari/iOS
        // which causes "Application Error" and a full app reset.
        // The onError handler already deals with errors — the .catch()
        // just silently swallows the promise rejection.
        // PHASE R: taskCtx carries the turn's server-side anchors across the
        // execute/onError boundary — onError persists the failed card with the
        // conversation the turn actually landed in (conversation creation may
        // happen inside execute).
        const taskCtx: { conversationId: string | null; userSaved: boolean | null } = {
            conversationId: capturedActiveConvId,
            userSaved: null,
        };
        // The reasoning timer starts when the turn actually executes (inside
        // execute) and is cleared from either the success finally or onError.
        // Declared in the send scope so BOTH boundaries can reach it.
        let timerInterval: ReturnType<typeof setInterval> | null = null;
        aiQueueRef.current.enqueue({
            id: streamMsgId,
            execute: async (signal: AbortSignal) => {
                let currentConvId = capturedActiveConvId;
                // SKILL-DRIVEN ARCHITECTURE (Phase 3): populated after the
                // per-turn skill fetch below and recorded on the turn's
                // aloaMessages row (metadata.skills) — which skill versions
                // were active for THIS turn.
                let skillVersionsForTurn: { skillKey: string; version: number }[] | null = null;
                isGeneratingRef.current = true; // Prevent history-load from overwriting optimistic UI
                setIsLoading(true); // Show loading state immediately for ALL message types

                // ─── ALOA ACTIVITY STATUS + TIMER ─────────────────────────
                // Both start when the turn actually begins EXECUTING, not at
                // send: queue wait is not reasoning. The label names the real
                // work (attachments, research, document-set mapping) and is
                // replaced by real tool stages below.
                const startTime = Date.now();
                const updateTimer = () => {
                    const elapsed = Math.floor((Date.now() - startTime) / 1000);
                    setReasoningTime(elapsed);
                };
                timerInterval = setInterval(updateTimer, 1000);
                const baseStatus = pendingAttachments.length > 0
                    ? `Reading ${pendingAttachments.length} document${pendingAttachments.length > 1 ? 's' : ''}…`
                    : preferredModel === 'research'
                        ? 'Analyzing your query…'
                        : mentionsDocumentSet(content)
                            ? 'Mapping what this job needs…'
                            : 'Preparing your request…';
                resetActivity();
                // TURN TELEMETRY RESET: every turn starts with clean execution
                // facts — stale retrieval states or tool errors from a previous
                // turn must never gate THIS turn's confidence (§5: no stale
                // failed tool state).
                turnRetrievalRef.current = { toolErrors: 0, lastStage: baseStatus, activatedTools: [], activatedSkills: [] };
                activeTurnOpRef.current = null;
                setTurnTelemetryIcons([]);
                setAloaStatus(baseStatus);
                try {
                    const isDemo = currentUser?.email === 'demo@demo.invalid';

                    // TASK 63 FIX: Convex mutations don't observe AbortSignals.
                    // On a connected-but-dead network (the Task 62 boot-grace
                    // reality) `await createConversationMutation(...)` hung
                    // FOREVER — the queue's 120s timeout aborted a signal
                    // nobody listened to, and every subsequent message sat
                    // behind a permanently stuck queue ("does not send").
                    // Racing the signal lets the timeout actually unstick
                    // the queue with a normal AbortError path.
                    const abortRace = <T,>(p: Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
                        const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
                        if (signal.aborted) { onAbort(); return; }
                        signal.addEventListener('abort', onAbort, { once: true });
                        p.then(
                            (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
                            (e) => { signal.removeEventListener('abort', onAbort); reject(e); }
                        );
                    });

                    if (!isDemo) {
                        if (!currentConvId) {
                            const title = content.length > 30 ? content.substring(0, 30) + '...' : content;
                            currentConvId = await abortRace(createConversationMutation({
                                firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                userId: currentUser?.id || '',
                                title: title,
                                // R16 strict identity: mutations require the bearer
                                // session token — omitting it throws "Unauthenticated".
                                sessionToken: (bearerToken ?? undefined) || undefined
                            }));
                            setActiveConversationId(currentConvId);
                            // PHASE R: re-tag the optimistic entries that were
                            // tagged null (conversation didn't exist at send
                            // time) so the reactive merge scopes them to the
                            // conversation they actually landed in.
                            setMessages(prev => prev.map(m => {
                                const e = m as any;
                                return (e.__convId === activeConversationId && (e.id === newUserMsg.id || e.id === streamMsgId || (e as any).turnId === turnId))
                                    ? { ...e, __convId: currentConvId } : e;
                            }) as any);
                            // Persist the new conversation ID immediately so
                            // it survives page reloads (the AloaProvider's
                            // session persistence uses this).
                            try {
                                saveAloaSession('global', {
                                    conversationId: currentConvId,
                                    lastMessageAt: Date.now(),
                                });
                            } catch { /* ignore */ }
                        }
                        taskCtx.conversationId = currentConvId;

                        // ─── PHASE R: PERSIST-ON-TRANSITION ─────────────
                        // F1 fix: the user save is now AWAITED before any
                        // generation starts (it was fire-and-forget — a
                        // close/refresh mid-save silently lost the question,
                        // leaving an unanswered turn with no record).
                        // F2 fix: the assistant row is inserted EARLY with
                        // status `streaming` (empty content) and patched at
                        // every transition below, so an interrupted turn is
                        // visible and resolvable after reload.
                        if (!isTurnRetry) {
                            try {
                                await abortRace(saveMessageMutation({
                                    conversationId: currentConvId!,
                                    firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                    userId: currentUser?.id,
                                    sessionToken: (bearerToken ?? undefined) || undefined,
                                    message: stripMergeInternals(newUserMsg as any)
                                }));
                                taskCtx.userSaved = true;
                            } catch (saveErr) {
                                taskCtx.userSaved = false;
                                reportSaveFailure(addToast)(saveErr as any);
                                // The answer is still generated — the save is
                                // retried once at finalize (see persistTurnArtifacts).
                            }
                            try {
                                await abortRace(saveMessageMutation({
                                    conversationId: currentConvId!,
                                    firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                    userId: currentUser?.id,
                                    sessionToken: (bearerToken ?? undefined) || undefined,
                                    message: {
                                        id: streamMsgId,
                                        role: 'model',
                                        content: '',
                                        turnId,
                                        status: 'streaming',
                                        statusUpdatedAt: Date.now(),
                                    }
                                }));
                            } catch (earlyErr) {
                                // Non-fatal: finalize falls back to a full insert
                                // when the patch finds no row.
                                console.warn('[ALOA] early assistant row insert failed (finalize will fall back to insert):', (earlyErr as any)?.message);
                            }
                        } else {
                            // Retry: the user row already exists. Reset the SAME
                            // assistant row back to streaming (idempotent retry).
                            try {
                                await abortRace(updateAloaMessageMutation({
                                    conversationId: currentConvId!,
                                    userId: currentUser?.id,
                                    sessionToken: (bearerToken ?? undefined) || undefined,
                                    messageId: streamMsgId,
                                    patch: { status: 'streaming', content: '', isError: false },
                                }));
                            } catch {
                                try {
                                    await saveMessageMutation({
                                        conversationId: currentConvId!,
                                        firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                        userId: currentUser?.id,
                                        sessionToken: (bearerToken ?? undefined) || undefined,
                                        message: { id: streamMsgId, role: 'model', content: '', turnId, status: 'streaming', statusUpdatedAt: Date.now() }
                                    });
                                } catch { /* finalize insert fallback covers it */ }
                            }
                        }
                    }

                    // ─── PHASE R: TURN FINALIZER ─────────────────────────
                    // F2/F3 fix: the response is no longer saved once,
                    // fire-and-forget, after the full stream. The row created
                    // early (status streaming) is PATCHED to its terminal
                    // state — completed with full content, or failed with the
                    // partial text / error card. Every artifact of the turn
                    // survives aborts, timeouts and reloads.
                    const persistTurnArtifacts = (modelMsg: AloaMessage) => {
                        if (isDemo || !currentConvId) return;
                        const finalizePatch = cleanPatch({
                            content: modelMsg.content,
                            status: 'completed',
                            isError: false,
                            modelUsed: modelMsg.modelUsed,
                            modelRequested: (modelMsg as any).modelRequested,
                            citations: (modelMsg as any).citations,
                            aiConfidence: (modelMsg as any).aiConfidence,
                            unverifiedCitations: (modelMsg as any).unverifiedCitations,
                            interactiveForm: (modelMsg as any).interactiveForm,
                            turnId,
                            // SKILL-DRIVEN ARCHITECTURE (Phase 3): turn-level
                            // skill provenance ("track which skills were
                            // used"); undefined when no skill matched.
                            metadata: skillVersionsForTurn && skillVersionsForTurn.length ? { skills: skillVersionsForTurn } : undefined,
                        });
                        void (async () => {
                            try {
                                const patched = await updateAloaMessageMutation({
                                    conversationId: currentConvId!,
                                    userId: currentUser?.id,
                                    sessionToken: (bearerToken ?? undefined) || undefined,
                                    messageId: streamMsgId,
                                    patch: finalizePatch,
                                });
                                if (patched === null) {
                                    // Row never made it (early insert failed) —
                                    // full insert fallback so the response is never
                                    // lost server-side.
                                    await saveMessageMutation({
                                        conversationId: currentConvId!,
                                        firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                        userId: currentUser?.id,
                                        sessionToken: (bearerToken ?? undefined) || undefined,
                                        message: { ...modelMsg, turnId, status: 'completed', statusUpdatedAt: Date.now() }
                                    });
                                }
                            } catch (patchErr: any) {
                                console.warn('[ALOA] finalize patch failed — retrying once:', patchErr?.message);
                                try {
                                    await updateAloaMessageMutation({
                                        conversationId: currentConvId!,
                                        userId: currentUser?.id,
                                        sessionToken: (bearerToken ?? undefined) || undefined,
                                        messageId: streamMsgId,
                                        patch: finalizePatch,
                                    });
                                } catch (retryErr: any) { reportSaveFailure(addToast)(retryErr); }
                            }
                        })();
                        // F1 continuation: the awaited user save failed earlier —
                        // retry it once now that the answer is in hand.
                        if (taskCtx.userSaved === false && !isTurnRetry) {
                            saveMessageMutation({
                                conversationId: currentConvId!,
                                firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                userId: currentUser?.id,
                                sessionToken: (bearerToken ?? undefined) || undefined,
                                message: stripMergeInternals(newUserMsg as any)
                            }).catch(reportSaveFailure(addToast));
                        }
                    };

                    const { brain } = await import('../../services/brainService');

                    const wantsDataSearch = /\b(find|show|list|how many|what are|who are|which|all my|my current|pending|outstanding|overdue|recent|last|today|summary|status|balance|total|count|details|information|record|document|contract|lease|tenant|landlord|property|matter|invoice|payment|rent|charge|fee|agreement|compliance|report)\b/i.test(content);

                    capturedAiContext.searchBrain = async (query: string) => {
                        if (!wantsDataSearch) return "";
                        setAloaStatus('Searching records…');
                        return await brain.search({
                            query,
                            firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                            scope: isProperty ? 'property' : 'legal',
                            // 2026-09-23 ALOA audit fix: searchMemories is a Convex
                            // ACTION — calling it through convex.query() made every
                            // Brain/RAG search fail server-side ("defined as
                            // Action"). The firm-memory retrieval was silently dead.
                            convexQuery: (name: any, args: any) => convex.action(name, args),
                            userId: currentUser?.id,
                            userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined
                        });
                    };
                    capturedAiContext.isFirmSearchEnabled = true;

                    // ── RULES & FORMS ENGINE (Task 51) ──
                    // Legal-procedural questions (rules of court, forms, filing,
                    // jurisdiction, limitation, enforcement, CAC practice) pull
                    // grounded entries — with instrument citations, verification
                    // status and as-at dates — from the curated Nigerian legal
                    // knowledge base. Works in both products: tenancy-law and
                    // recovery questions arise in Atrium too.
                    const wantsLegalLookup = /\b(rule|rules|order|form|forms|court|courts|file|filing|procedure|jurisdiction|limitation|service|appeal|costs?|fees?|affidavit|writ|summons|motion|pleading|pleadings|CAC|registry|probate|garnishee|tenancy\s+law|evidence|CAMA|constitution|incorporat\w*|annual\s+return|governor'?s?\s+consent|notice\s+to\s+quit|enforce\w*|judgment|injunction)\b/i.test(content);
                    // ─── STRUCTURED CORPUS RETRIEVAL (owner directive §3.1) ──
                    // The retrieval hierarchy needs a STRUCTURED corpus result
                    // (state + hit count) so it can decide whether the internal
                    // corpus answered the question before spending a web search,
                    // and whether the corpus material backs a confidence rating.
                    // The rendered TEXT contract below stays byte-identical.
                    // Per-turn MEMO: the orchestrator primes the corpus with the
                    // same PII-stripped query geminiService issues later, so the
                    // embedding call happens once per turn, not twice. Promises
                    // are memoised (not results) so concurrent callers share one
                    // in-flight request.
                    const legalRepoMemo = new Map<string, Promise<{ text: string; hitCount: number; unavailable?: boolean; timedOut?: boolean }>>();
                    // Per-turn wrapper: the turn gate (wantsLegalLookup) + the
                    // promise memo sit HERE; the retrieval itself is the shared
                    // component-scope searchLegalCorpus.
                    const searchLegalRepoStructured = async (query: string): Promise<{ text: string; hitCount: number; unavailable?: boolean; timedOut?: boolean }> => {
                        const memoKey = String(query || '');
                        const hit = legalRepoMemo.get(memoKey);
                        if (hit) return hit;
                        if (!wantsLegalLookup) return { text: '', hitCount: 0 };
                        const result = searchLegalCorpus(query);
                        // Promise memo: concurrent identical queries share one
                        // in-flight retrieval; failures are NOT cached (a
                        // transient corpus outage must not poison the turn).
                        legalRepoMemo.set(memoKey, result);
                        return result;
                    };
                    capturedAiContext.searchLegalRepo = async (query: string): Promise<string> => {
                        const structured = await searchLegalRepoStructured(query);
                        // EXECUTION TELEMETRY (owner directive §7): the corpus
                        // outcome rides the turn ref so the confidence gate and
                        // the island see the REAL retrieval result.
                        turnRetrievalRef.current.corpus = {
                            state: structured.unavailable ? 'unavailable' : structured.timedOut ? 'timeout' : structured.hitCount > 0 ? 'results' : 'empty',
                            hitCount: structured.hitCount,
                        };
                        return structured.text;
                    };

                    // ─── SKILL-DRIVEN ARCHITECTURE (Phase 3): per-turn ────
                    // skill selection (progressive loading). The PII-stripped
                    // message is the topic hint (the same signal BRAIN and
                    // Rules & Forms already use); the server matches skills
                    // against the catalogue (pure, deterministic) and returns
                    // the matched procedures (instruction content — rides
                    // INSIDE the envelope via geminiService) plus budget-
                    // capped folder references (sanitised server-side,
                    // OUTSIDE the envelope). Failures degrade to plain chat.
                    try {
                        const contextKeys: string[] = [
                            ...(injectedContext ? [injectedContext.entityType] : []),
                            ...(currentHistoryEntry.view === 'matterDetail' || currentHistoryEntry.view === 'matters' ? ['matter'] : []),
                            ...(currentHistoryEntry.view === 'properties' || currentHistoryEntry.view === 'propertyDetail' ? ['portfolio'] : []),
                        ];
                        const perTurnSkillContext = await convex.query(api.knowledgeSystem.getSkillContext, {
                            agentKey: agentKeyForKnowledge,
                            product: isAtrium ? 'atrium' : 'vega',
                            topicHint: stripPII(content).slice(0, 600),
                            taskType: inferTaskTypeFromText(content),
                            contextKeys,
                            sessionToken: (bearerToken ?? undefined) || undefined,
                            userEmail: currentUser?.email ?? undefined,
                        });
                        capturedAiContext.skillContext = perTurnSkillContext as ChatSkillContext | null;
                        skillVersionsForTurn = (perTurnSkillContext as any)?.skillVersions ?? null;
                        // ISLAND TELEMETRY (§7.1): the skills ACTUALLY matched for
                        // this turn — never every available skill. The compact
                        // thinking bar renders these real activations inline.
                        const matchedSkills = Array.isArray((perTurnSkillContext as any)?.matched)
                            ? (perTurnSkillContext as any).matched.slice(0, 4)
                            : [];
                        turnRetrievalRef.current.activatedSkills = matchedSkills
                            .map((s: any) => ({ skillKey: String(s?.skillKey || ''), name: String(s?.name || s?.skillKey || '') }))
                            .filter((s: { skillKey: string }) => s.skillKey);
                        syncTurnTelemetryIcons();
                    } catch (e) {
                        console.warn('[SkillContext] selection skipped — degrading to plain chat:', e);
                        capturedAiContext.skillContext = null;
                        skillVersionsForTurn = null;
                    }

                    // Determine the effective model (needed for auto web search below).
                    // ── ALOA OVERHAUL (adaptive reasoning): AUTO routes on the
                    // shared request classifier, not one regex. A short
                    // high-stakes instruction ("draft the stay application for
                    // tomorrow") now reaches the Pro tier, while a long
                    // greeting stays on Flash. The tier also states whether
                    // retrieval and source verification are required, so the
                    // choice is observable instead of implied. The chosen
                    // route is disclosed on the reply (the model badge).
                    const turnClassification = classifyRequest(content, {
                        hasMatterContext: !!injectedContext,
                        hasAttachments: pendingAttachments.length > 0,
                    });
                    const turnRouting = routingFor(turnClassification.tier);
                    const effectiveModel = preferredModel === 'auto'
                        ? turnRouting.model
                        : preferredModel;

                    // ── LIVE WEB QUERYING (CLIENT-SIDE — no Convex needed) ──
                    // Detect URLs in the user's message and fetch their content
                    // using client-side CORS proxies. The fetched content is
                    // injected into the AI context so the model can "read" the
                    // web page.
                    //
                    // PREVIOUSLY this used `convex.action(api.webFetch.fetchUrlContent)`
                    // but that was UNDEFINED at runtime because the Convex backend
                    // was never deployed. Every web fetch silently failed in a
                    // try/catch, so ALOA never actually read any websites.
                    //
                    // NOW we use `fetchUrlContentClient` from webFetchClient.ts
                    // which works entirely client-side via CORS proxies.
                    const urls = content.match(URL_REGEX);
                    let webContent = '';
                    if (urls && urls.length > 0) {
                        setAloaStatus(`Reading ${urls.length} website${urls.length > 1 ? 's' : ''}…`);
                        try {
                            const { fetchUrlContentClient } = await import('../../utils/webFetchClient');
                            const fetchResults = await Promise.all(
                                urls.slice(0, 3).map(async (url) => {
                                    try {
                                        const result = await fetchUrlContentClient(url);
                                        if (result.success && result.content) {
                                            return {
                                                url,
                                                title: result.title || url,
                                                content: result.content,
                                                success: true,
                                            };
                                        }
                                        return { url, success: false, message: result.message };
                                    } catch {
                                        return { url, success: false, message: 'Fetch failed' };
                                    }
                                })
                            );

                            // Build the web content string for the AI
                            const successfulFetches = fetchResults.filter(r => r.success);
                            if (successfulFetches.length > 0) {
                                webContent = successfulFetches.map(r =>
                                    `\n--- WEB CONTENT FROM ${r.url} ---\nTitle: ${r.title}\n${r.content}\n--- END WEB CONTENT ---\n`
                                ).join('\n');
                            }

                            // Show web fetch results in the UI (like expandable search panels)
                            // Store the full content (up to 8000 chars) for "Push to Research"
                            setWebFetchResults(fetchResults.map(r => ({
                                url: r.url,
                                title: r.title || r.url,
                                success: r.success,
                                snippet: r.success ? (r.content || '').substring(0, 200) + '...' : (r.message || 'Failed to fetch'),
                                content: r.success ? (r.content || '').substring(0, 8000) : undefined,
                            })));

                            if (webContent) {
                                // Inject the web content into the last user message
                                // so the AI sees it as part of the conversation
                                const lastMsg = capturedMessages[capturedMessages.length - 1];
                                if (lastMsg && lastMsg.role === 'user') {
                                    lastMsg.content = `${typeof lastMsg.content === 'string' ? lastMsg.content : ''}\n\n[The following web content was fetched for you to analyze. Use this information to provide an accurate, informed response:]\n${webContent}`;
                                }
                            }
                        } catch {
                            // If web fetching fails entirely, continue without it
                        }
                    }

                    // ── RETRIEVAL HIERARCHY (owner directive §3.1, 2026-12-27) ──
                    // For legal questions in research mode the retrieval order is
                    // DETERMINISTIC and no longer begins with the web:
                    //
                    //   FIRST  — the internal Nigerian legal corpus (Rules & Forms
                    //            provisions + firm knowledge). Tenant-isolated
                    //            upstream; an empty corpus is disclosed, never fatal.
                    //   SECOND — DECOMPOSED external web search: independent
                    //            questions generated from the legal issues (never
                    //            one wholesale mega-query), executed independently —
                    //            one failed search never cancels the others or the
                    //            response.
                    //   THIRD  — base legal reasoning on whatever material exists,
                    //            with unverified propositions explicitly qualified.
                    //
                    // The hierarchy returns a dossier that (a) injects an honest
                    // retrieval-status block into the model context, (b) feeds the
                    // confidence gate (failed retrieval can NEVER produce HIGH) and
                    // (c) drives truthful activity telemetry.
                    if (effectiveModel === 'research' && (!urls || urls.length === 0)) {
                        const legalKeywords = /\b(law|legal|statute|regulation|compliance|contract|agreement|liability|jurisdiction|court|rights|obligations|duty|tort|negligence|breach|damages|injunction|liability|hipaa|gdpr|ccpa|privacy|employment|independent contractor|misclassification|AB5|professional|ethics|fee|referral|witness|expert|advisory|advise|counsel)\b/i;
                        if (legalKeywords.test(content)) {
                            const { runRetrievalHierarchy } = await import('../../assistant/core/retrieval');
                            setAloaStatus('Searching the Nigerian legal corpus…');

                            // The web tier's result rows are collected INSIDE the
                            // hierarchy's search step — each query runs exactly once.
                            const collectedWeb: Array<{ query: string; results: any[] }> = [];

                            const dossier = await runRetrievalHierarchy({
                                question: content,
                                searchCorpus: async (query) => {
                                    const structured = await searchLegalRepoStructured(stripPII(query));
                                    return structured;
                                },
                                searchWeb: async (query) => {
                                    const r = await searchWebBest(query);
                                    if (r.success && r.results.length > 0) collectedWeb.push({ query, results: r.results });
                                    return r;
                                },
                            });

                            // TELEMETRY: the real web state rides the turn ref for
                            // the confidence gate and the island.
                            turnRetrievalRef.current.web = {
                                state: dossier.web.state,
                                resultCount: dossier.web.resultCount,
                                queries: dossier.web.queries.map(q => q.query),
                            };
                            if (!turnRetrievalRef.current.corpus) {
                                turnRetrievalRef.current.corpus = {
                                    state: dossier.corpus.state,
                                    hitCount: dossier.corpus.hitCount,
                                };
                            }

                            // ── Model context: the honest retrieval status block
                            // ALWAYS reaches the model, in every outcome
                            // combination. An empty or unavailable search is a
                            // TOOLING state, never a statement about the law.
                            const lastMsg = capturedMessages[capturedMessages.length - 1];
                            if (lastMsg && lastMsg.role === 'user') {
                                lastMsg.content = `${typeof lastMsg.content === 'string' ? lastMsg.content : ''}\n\n${dossier.disclosure}`;
                            }

                            // ── Web-tier material: deep-fetch what the hierarchy
                            // actually retrieved (only successful queries produced
                            // rows here — a failed individual search never cancels
                            // the successful ones or the response).
                            const allResults: Array<{ url: string; title: string; snippet: string; query: string }> = [];
                            const seenUrls = new Set<string>();
                            for (const { query, results } of collectedWeb) {
                                for (const r of results) {
                                    if (r?.url && !seenUrls.has(r.url)) {
                                        seenUrls.add(r.url);
                                        allResults.push({ ...r, query });
                                    }
                                }
                            }

                            if (allResults.length > 0) {
                                // Show ALL search results in the UI (like expandable panels)
                                setWebFetchResults(allResults.map(r => ({
                                    url: r.url,
                                    title: r.title,
                                    success: true,
                                    snippet: r.snippet,
                                })));

                                // Fetch the top 4 results IN PARALLEL for deeper content
                                setAloaStatus(`Reading ${Math.min(4, allResults.length)} web pages in parallel…`);
                                const { fetchUrlContentClient } = await import('../../utils/webFetchClient');
                                const topResults = allResults.slice(0, 4);
                                const deepFetches = await Promise.all(
                                    topResults.map(async (r) => {
                                        try {
                                            const fetchResult = await fetchUrlContentClient(r.url);
                                            if (fetchResult.success && fetchResult.content) {
                                                return {
                                                    url: r.url,
                                                    title: fetchResult.title || r.title,
                                                    content: fetchResult.content.substring(0, 8000),
                                                    success: true,
                                                };
                                            }
                                            return { url: r.url, title: r.title, content: r.snippet, success: true };
                                        } catch {
                                            return { url: r.url, title: r.title, content: r.snippet, success: true };
                                        }
                                    })
                                );

                                // ─── Update webFetchResults with the full content ──
                                // Merge the deep-fetched content into the existing
                                // webFetchResults state so the "Push to Research"
                                // button can send the actual page text (not just
                                // the snippet) to the Research Studio.
                                setWebFetchResults(prev => {
                                    if (!prev) return prev;
                                    const contentMap = new Map(deepFetches.map(r => [r.url, r.content]));
                                    return prev.map(r => ({
                                        ...r,
                                        content: contentMap.get(r.url) || r.content || r.snippet,
                                    }));
                                });

                                const deepContent = deepFetches
                                    .filter(r => r.success && r.content)
                                    .map(r => `\n--- WEB CONTENT FROM ${r.url} ---\nTitle: ${r.title}\n${r.content}\n--- END WEB CONTENT ---\n`)
                                    .join('\n');

                                if (deepContent) {
                                    if (lastMsg && lastMsg.role === 'user') {
                                        lastMsg.content = `${typeof lastMsg.content === 'string' ? lastMsg.content : ''}\n\n[The following web content was found via ${collectedWeb.length} independent web search${collectedWeb.length === 1 ? '' : 'es'} and fetched for your analysis. Use this to provide accurate, cited information:]\n${deepContent}`;
                                    }
                                }
                            }
                        }
                    }

                    if (wantsDataSearch) {
                        setAloaStatus('Searching records…');
                    }

                    // ── STREAM-FIRST FOR EVERY MESSAGE (2026-09-23 ALOA audit) ──
                    // The old `wantsToolAction` regex gate pushed any message
                    // containing "matter", "new", "draft", "add", … onto the
                    // BLOCKING path — which is most real legal questions — so
                    // most users never saw progressive rendering. streamMessage
                    // now declares tools and returns functionCalls, so we stream
                    // every message first; when the model calls tools we hand the
                    // calls to the tool loop below and stream the follow-up
                    // rounds the same way.
                    let streamHandoff: { text?: string; toolCalls?: any[]; modelUsed?: string; thoughtSignature?: string } | null = null;
                    // ALOA overhaul (progress truth): the old label was a flat
                    // "Writing…" for the whole turn. Name the stage from what
                    // this turn ACTUALLY did — retrieval, record search or
                    // first-pass understanding — so the lawyer can tell a
                    // slow lookup apart from a slow model. Never a fabricated
                    // percentage or a canned rotating phrase.
                    setAloaStatus(
                        (turnRetrievalRef.current.corpus?.state === 'results' ||
                            turnRetrievalRef.current.corpus?.state === 'partial' ||
                            turnRetrievalRef.current.web?.state === 'results')
                            ? 'Analysing legal issues…'
                            : wantsDataSearch
                                ? 'Retrieving matter information…'
                                : 'Understanding your request…'
                    );
                    try {
                        const streamed = await aiService.streamMessage(
                            aiPayloadMessages,
                            capturedAiContext,
                            (chunk) => {
                                setMessages(prev => prev.map(m =>
                                    m.id === streamMsgId ? { ...m, content: `${typeof m.content === 'string' ? m.content : ''}${chunk}` } : m
                                ));
                            },
                            effectiveModel,
                            signal // ── AbortSignal passed for timeout cancellation
                        );
                        if (streamed.toolCalls && streamed.toolCalls.length > 0) {
                            // The model wants tools — execute them via the loop below.
                            streamHandoff = streamed;
                        } else if (streamed.text?.trim()) {
                                const validatedText = validateAIResponse(streamed.text, isProperty);
                                // ── AI TRUST SIGNALS (Item 3) ── confidence +
                                // unverified-citation scan + audit log on every
                                // finalized AI output (this is the streaming path).
                                // V5: confidence is scored on the RAW model text
                                // (pre-identity-strip) — scoring the stripped
                                // text removed the very hedging signals the
                                // heuristic weighs, inflating the chip.
                                const trustMarkers = findCitationMarkers(validatedText);
                                const trustVerified = citationRegistryRef.current.getAll().map((c: any) => Number(c.number)).filter((n: number) => Number.isFinite(n));
                                // CONFIDENCE GATE (owner directive §5): the score is
                                // hard-capped by the turn's REAL execution outcomes —
                                // retrieval states and tool errors — so a failed
                                // search can never produce HIGH (HEURISTIC).
                                const turnOutcome = {
                                    corpusState: turnRetrievalRef.current.corpus?.state,
                                    webState: turnRetrievalRef.current.web?.state,
                                    corpusHitCount: turnRetrievalRef.current.corpus?.hitCount ?? 0,
                                    webResultCount: turnRetrievalRef.current.web?.resultCount ?? 0,
                                    toolErrors: turnRetrievalRef.current.toolErrors,
                                };
                                const trustConfidence = assessConfidence(streamed.text, {
                                    citationMarkers: trustMarkers,
                                    verifiedCitationNumbers: trustVerified,
                                    hasSourcesBlock: trustVerified.length > 0,
                                    outcome: turnOutcome,
                                });
                                const trustUnverified = findUnverifiedCitationNumbers(validatedText, trustVerified);
                                const parsedForm = tryParseInteractiveForm(validatedText);
                                const modelMsg: AloaMessage = {
                                    id: streamMsgId,
                                    role: 'model',
                                    // ORDERING CONTRACT: finalized replacement of
                                    // the streaming placeholder keeps a real
                                    // createdAt so the reply never re-sorts.
                                    createdAt: Date.now(),
                                    content: parsedForm ? '' : validatedText,
                                    interactiveForm: parsedForm ?? undefined,
                                    modelUsed: streamed.modelUsed,
                                    // ROUND 55: the REQUESTED tier rides the message so
                                    // the reply can disclose a provider fallback (the
                                    // owner's "doesn't silently fall back" report).
                                    modelRequested: effectiveModel,
                                    aiConfidence: trustConfidence,
                                    unverifiedCitations: trustUnverified,
                                } as any;
                                setMessages(prev => prev.map(m => m.id === streamMsgId ? modelMsg : m));
                                auditAiOutput(validatedText, {
                                    model: streamed.modelUsed,
                                    conversationId: currentConvId || undefined,
                                    messageKind: 'chat',
                                    confidence: trustConfidence,
                                    citationCount: trustMarkers.length,
                                    unverifiedCitationCount: trustUnverified.length,
                                });
                                if (!isDemo && currentConvId) {
                                    // PHASE R: patch the early streaming row to its
                                    // terminal completed state (content + trust fields).
                                    persistTurnArtifacts(modelMsg);
                                }
                                return modelMsg;
                            }
                        } catch (streamErr: any) {
                            if (signal.aborted) throw streamErr; // timeout — propagate
                            console.warn('[ALOA] Stream path failed, using tool-capable request:', streamErr);
                        }

                    // ── TOOL-CAPABLE PATH ── also serves the stream handoff
                    // (streamHandoff carries toolCalls collected mid-stream) and
                    // remains the fallback when the stream yields nothing.
                    setAloaStatus(pendingAttachments.length > 0 ? `Reading ${pendingAttachments.length} document${pendingAttachments.length > 1 ? 's' : ''}…` : 'Thinking…');
                    // PHASE R: only a TOOL HANDOFF wipes the partial stream text —
                    // the next round streams fresh into the same bubble. When the
                    // stream itself FAILED, the partial text is kept and marked:
                    // the blocking fallback below replaces it, and if even that
                    // fails, the partial survives into the failed card instead of
                    // being silently erased (audit F2).
                    if (streamHandoff) {
                        setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...m, content: '' } : m));
                    }

                    // ── BLOCKING FALLBACK ── serves the stream handoff
                    // (streamHandoff carries toolCalls collected mid-stream) and
                    // remains the fallback when the stream yields nothing.
                    //
                    // RETRY DISCIPLINE (owner directive §6, 2026-12-27): the
                    // former ONE-SHOT LEAN RETRY was removed. It silently
                    // re-submitted a DIFFERENT, truncated prompt (last 6 turns,
                    // RAG stripped, web content trimmed, flash model) — a
                    // mutated execution the user never asked for. Retry now
                    // ALWAYS re-runs the ORIGINAL request through the ORIGINAL
                    // pipeline, either via the automatic same-payload blocking
                    // fallback above (same messages, same context) or the
                    // user-tappable Retry on the error card (resubmits the exact
                    // prompt, reuses the turn's message id, never duplicates
                    // persisted work).
                    let response: any = streamHandoff;
                    if (!response) {
                        response = await aiService.sendMessage(
                            aiPayloadMessages,
                            capturedAiContext,
                            effectiveModel,
                            signal
                        );
                    }

                    let currentResponse = response;
                    let iterationCount = 0;
                    // 2026-09-24 (Task 69): 3 → 6. A packet-planning turn is a
                    // multi-round sequence (search_web → fetch_web_page →
                    // plan_document_packet → final answer), and research often
                    // needs two searches + two reads. 3 rounds cut legitimate
                    // research off mid-flight; 6 bounds it while letting the
                    // full packet workflow complete inside one message turn.
                    const maxIterations = 6;
                    let turnHistory = [...aiPayloadMessages];

                    while (currentResponse.toolCalls && currentResponse.toolCalls.length > 0 && iterationCount < maxIterations) {
                        iterationCount++;

                        // ─── Show which tools are being called ──────────────
                        // ALOA ACTIVITY STATUS: every tool maps to a truthful
                        // stage through the shared activity module — the
                        // second wave of legal-engine tools no longer falls
                        // through to the raw function name.
                        const toolActivities: AloaActivity[] = currentResponse.toolCalls.map((tc: any) =>
                            activityForTool(tc.name || '', tc.args || {})
                        );
                        // ISLAND TELEMETRY (§7.1): record the tools ACTUALLY
                        // invoked this turn — the compact bar shows only real
                        // activations, never every available skill.
                        for (const tc of currentResponse.toolCalls) {
                            const tName = String(tc?.name || '');
                            if (tName && !turnRetrievalRef.current.activatedTools.includes(tName)) {
                                turnRetrievalRef.current.activatedTools.push(tName);
                            }
                        }
                        syncTurnTelemetryIcons();
                        if (toolActivities.length === 1) {
                            reportActivity(toolActivities[0]);
                        } else if (toolActivities.length > 1) {
                            reportActivity({
                                ...toolActivities[0],
                                id: `tool-multi:${toolActivities.map(t => t.tool).join('+')}`,
                                label: `${toolActivities[0].label} (+${toolActivities.length - 1} more)`,
                            });
                        } else {
                            setAloaStatus('Working…');
                        }

                        // Build a conversation context string from recent user
                        // messages so tool handlers (especially start_drafting)
                        // can detect jurisdiction from the user's ORIGINAL
                        // message, not just the AI's extracted args.
                        const conversationContext = capturedMessages
                            .filter(m => m.role === 'user')
                            .slice(-3) // last 3 user messages for context
                            .map(m => typeof m.content === 'string' ? m.content : '')
                            .join(' \n ');

                        // INTENT GATE CONTEXT — the messages this turn is
                        // actually responding to. capturedMessages was frozen
                        // at send time and ends with the user's new message,
                        // so the last user/model entries are exactly what the
                        // gate needs (the tool loop appends to turnHistory,
                        // not to capturedMessages).
                        const gateContext = {
                            lastUserMessage: [...capturedMessages].reverse().find(m => m.role === 'user'),
                            lastModelMessage: [...capturedMessages].reverse().find((m: any) => m.role === 'model' || m.role === 'assistant'),
                        };

                        const { outputs: toolOutputs, isTerminal } = await handleToolExecution(currentResponse.toolCalls, conversationContext, gateContext);

                        if (isTerminal) {
                            setMessages(prev => prev.filter(m => m.id !== streamMsgId));
                            break;
                        }

                        const assistantToolCallMsg: AloaMessage = {
                            id: uuidv4(),
                            role: 'model',
                            toolCalls: currentResponse.toolCalls,
                            // Preserve thought_signature so the next API call
                            // doesn't throw "Function call is missing a thought_signature"
                            ...(currentResponse as any).thoughtSignature ? {
                                thoughtSignature: (currentResponse as any).thoughtSignature
                            } : {},
                        } as any;

                        const toolResultsMsgs: AloaMessage[] = toolOutputs.map(output => ({
                            id: uuidv4(),
                            role: 'tool',
                            toolResult: output
                        }));

                        turnHistory = [...turnHistory, assistantToolCallMsg, ...toolResultsMsgs];

                        // Tools ran — the next stream is the answer itself.
                        setAloaStatus('Preparing your response…');
                        // ── Stream the follow-up round too (2026-09-23 ALOA audit):
                        // the final answer after tools renders progressively, exactly
                        // like the first message. Falls back to the blocking request
                        // if the stream fails for any reason.
                        try {
                            const streamedRound = await aiService.streamMessage(
                                turnHistory,
                                capturedAiContext,
                                (chunk) => {
                                    setMessages(prev => prev.map(m =>
                                        m.id === streamMsgId ? { ...m, content: `${typeof m.content === 'string' ? m.content : ''}${chunk}` } : m
                                    ));
                                },
                                effectiveModel,
                                signal
                            );
                            if (streamedRound.toolCalls && streamedRound.toolCalls.length > 0) {
                                // Another tool round — clear the partial text and loop.
                                setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...m, content: '' } : m));
                                currentResponse = streamedRound;
                            } else if (streamedRound.text?.trim()) {
                                currentResponse = streamedRound;
                            } else {
                                currentResponse = await aiService.sendMessage(
                                    turnHistory, capturedAiContext, effectiveModel, signal
                                );
                            }
                        } catch (roundErr: any) {
                            if (signal.aborted) throw roundErr; // timeout — propagate
                            console.warn('[ALOA] Stream round failed, blocking fallback:', roundErr);
                            currentResponse = await aiService.sendMessage(
                                turnHistory, capturedAiContext, effectiveModel, signal
                            );
                        }
                    }

                    if (currentResponse.text && currentResponse.text.trim()) {
                        const validatedText = validateAIResponse(currentResponse.text, isProperty);

                        // ─── Parse citations (research mode) ─────────────────
                        // If in research mode, parse the AI response for [1], [2]
                        // markers and a "## Sources" block. Populate the
                        // citation registry so citations travel with the
                        // content when sent to DraftPro.
                        let displayText = validatedText;
                        let messageCitations: any = undefined;
                        if (effectiveModel === 'research') {
                            const parsed = parseAIResponseForCitations(validatedText, citationRegistryRef.current);
                            if (parsed.hasSources) {
                                displayText = parsed.displayText;
                                messageCitations = citationRegistryRef.current.toJSON();
                            }
                        }

                        const parsedForm = tryParseInteractiveForm(displayText);
                        // ── AI TRUST SIGNALS (Item 3) — tool/research path:
                        // confidence + unverified [n] scan + audit log.
                        // V5: confidence is scored on the RAW model text
                        // (pre-identity-strip) — see the streaming-path note.
                        const trustMarkers = findCitationMarkers(displayText);
                        const trustVerified = messageCitations?.citations
                            ? (messageCitations.citations as any[]).map((c: any) => Number(c?.number)).filter((n: number) => Number.isFinite(n))
                            : [];
                        // CONFIDENCE GATE (owner directive §5): same real-outcome
                        // caps on the tool/research path — failed searches and
                        // errored tools can never produce HIGH.
                        const turnOutcome = {
                            corpusState: turnRetrievalRef.current.corpus?.state,
                            webState: turnRetrievalRef.current.web?.state,
                            corpusHitCount: turnRetrievalRef.current.corpus?.hitCount ?? 0,
                            webResultCount: turnRetrievalRef.current.web?.resultCount ?? 0,
                            toolErrors: turnRetrievalRef.current.toolErrors,
                        };
                        const trustConfidence = assessConfidence(currentResponse.text, {
                            citationMarkers: trustMarkers,
                            verifiedCitationNumbers: trustVerified,
                            hasSourcesBlock: !!messageCitations,
                            outcome: turnOutcome,
                        });
                        const trustUnverified = findUnverifiedCitationNumbers(displayText, trustVerified);
                        const modelMsg: AloaMessage = {
                                    // ORDERING CONTRACT: finalized replacement of the streaming placeholder keeps a real createdAt so the reply never re-sorts.
                                    createdAt: Date.now(),
                            id: streamMsgId,
                            role: 'model',
                            content: parsedForm ? '' : displayText,
                            interactiveForm: parsedForm ?? undefined,
                            modelUsed: currentResponse.modelUsed,
                            // ROUND 55: the REQUESTED tier rides the message so
                            // the reply can disclose a provider fallback.
                            modelRequested: effectiveModel,
                            // Attach citations to the message so they can be
                            // rendered in the chat and passed to DraftPro
                            ...(messageCitations ? { citations: messageCitations } : {}),
                            aiConfidence: trustConfidence,
                            unverifiedCitations: trustUnverified,
                        } as any;
                        setMessages(prev => prev.map(m => m.id === streamMsgId ? modelMsg : m));
                        auditAiOutput(displayText, {
                            model: currentResponse.modelUsed,
                            conversationId: currentConvId || undefined,
                            messageKind: effectiveModel === 'research' ? 'research' : 'chat',
                            confidence: trustConfidence,
                            citationCount: trustMarkers.length,
                            unverifiedCitationCount: trustUnverified.length,
                        });

                        // ─── Armed draft tab cleanup ─────────────────────────
                        // Previously we pre-opened a blank "Preparing DraftPro…"
                        // tab at send time and updated/closed it here based on
                        // whether the AI response was a formal document. That
                        // pattern was removed because the premature spinner
                        // tab felt broken. armedDraftTabRef is now always null
                        // at this point (we never arm a tab from handleSend),
                        // so this block is a no-op — kept as a defensive guard
                        // in case handleDraftInDraftPro left a stray tab.
                        if (armedDraftTabRef.current && !armedDraftTabRef.current.closed) {
                            // If the AI responded with a formal document, the
                            // user can click "Draft in DraftPro" — we leave
                            // the tab alone (handleDraftInDraftPro will use it).
                            // Otherwise close any stray armed tab.
                            if (!isFormalDocument(validatedText)) {
                                if (!armedDraftTabNavigatedRef.current) {
                                    try {
                                        if (armedDraftTabRef.current.location.href === 'about:blank' ||
                                            armedDraftTabRef.current.location.href === '') {
                                            armedDraftTabRef.current.close();
                                        }
                                    } catch {
                                        // cross-origin — can't verify, leave it
                                    }
                                }
                                armedDraftTabRef.current = null;
                                if (armedDraftTabTimerRef.current) {
                                    clearTimeout(armedDraftTabTimerRef.current);
                                    armedDraftTabTimerRef.current = null;
                                }
                            }
                        }

                        if (!isDemo && currentConvId) {
                            // PHASE R: patch the early streaming row to completed.
                            persistTurnArtifacts(modelMsg);
                        }
                        return modelMsg;
                    } else {
                        // ── 2026-11-20 (owner: "ALOA still fails to deliver
                        // the response after thinking") ── this branch used to
                        // DELETE the placeholder bubble and return null — the
                        // user watched the thinking indicator stop into a
                        // silent, empty conversation. That can NEVER happen
                        // again: a turn that ends with no text and no terminal
                        // action renders a visible, actionable message. The
                        // service layer now throws on empty streams (so the
                        // ladder + error card fire first); this is the
                        // last-resort guard for any path that still sneaks an
                        // empty response through (e.g. tool loop exhausted).
                        console.warn('[ALOA] Turn ended with empty text — rendering visible failure card instead of dropping silently.');
                        const emptyMsg: AloaMessage = {
                            // ORDERING CONTRACT: real createdAt (see newUserMsg).
                            createdAt: Date.now(),
                            id: streamMsgId,
                            role: 'model',
                            content: `**I wasn't able to complete that response** — the model returned an empty answer.\n\nTap **Retry** and I'll answer it again.`,
                            isError: true,
                            retryPrompt: content,
                        } as any;
                        setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...emptyMsg, __convId: currentConvId } : m));
                        // PHASE R (F3 fix): the failure card is now PERSISTED — the
                        // early streaming row is patched to failed with the card
                        // content, so a reload shows the same honest failure the
                        // user saw instead of a naked unanswered question.
                        if (!isDemo && currentConvId) {
                            void (async () => {
                                try {
                                    const patched = await updateAloaMessageMutation({
                                        conversationId: currentConvId,
                                        userId: currentUser?.id,
                                        sessionToken: (bearerToken ?? undefined) || undefined,
                                        messageId: streamMsgId,
                                        patch: cleanPatch({
                                            status: 'failed',
                                            isError: true,
                                            content: emptyMsg.content,
                                            retryPrompt: content,
                                            errorDetails: 'empty_response',
                                            turnId,
                                        }),
                                    });
                                    if (patched === null) {
                                        await saveMessageMutation({
                                            conversationId: currentConvId,
                                            firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                            userId: currentUser?.id,
                                            sessionToken: (bearerToken ?? undefined) || undefined,
                                            message: { ...emptyMsg, turnId, status: 'failed', statusUpdatedAt: Date.now() }
                                        });
                                    }
                                } catch (e: any) { reportSaveFailure(addToast)(e); }
                            })();
                        }
                        return emptyMsg;
                    }
                } finally {
                    if (timerInterval) clearInterval(timerInterval);
                    timerInterval = null;
                    setReasoningTime(0);
                    setIsLoading(false);
                    finishActivity();
                    isGeneratingRef.current = false;
                    // Auto-focus back to the chat input after response completes
                    setTimeout(() => chatInputRef.current?.focus(), 100);
                }
            },
            onSuccess: () => {
                setPendingQueueCount(prev => Math.max(0, prev - 1));
            },
            onError: (error: Error) => {
                if (timerInterval) clearInterval(timerInterval);
                timerInterval = null;
                setReasoningTime(0);
                setPendingQueueCount(prev => Math.max(0, prev - 1));
                setIsLoading(false);
                finishActivity('failed');
                // RELIABILITY FIX (2026-12-27): the queue's abort race can
                // settle while `execute` is still hung (a Convex action that
                // ignores the abort). `execute`'s own finally never runs in
                // that case, so isGeneratingRef stayed true forever — history
                // loads were suppressed and later UI state degraded. Reset it
                // here, on the boundary that ALWAYS runs.
                isGeneratingRef.current = false;

                let errorMessage = "I encountered an issue processing your request.";
                let isAuthError = false;
                let isQuotaError = false;
                let helpText = "Please try again later.";

                if (error.message) {
                    if (isUserCancellation(error)) {
                        errorMessage = "Request Stopped";
                        helpText = "You stopped this request. Your conversation is intact — send the message again when you're ready.";
                    }
                    else if (error.name === 'AbortError' || error.message.includes('timed out')) {
                        errorMessage = "Request Timed Out";
                        helpText = "The AI took too long to respond. This is common on slow mobile connections. Please try again.";
                    }
                    else if (/firm('s)? (gemini|ai) key/i.test(error.message)
                        || /firm['’]?s? AI key/i.test(error.message)
                        || /workspace AI key/i.test(error.message)
                        || (/api key not valid/i.test(error.message) && /firm/i.test(error.message))) {
                        // RELIABILITY FIX (2026-12-27, "reliable AI" round): the
                        // FIRM's stored key was rejected by Google. This is an
                        // admin fix, not a personal-key fix — and it used to fall
                        // into the generic card, hiding the real problem behind
                        // "contact support". Surface it exactly.
                        errorMessage = "The firm's Gemini API key was rejected by Google.";
                        isAuthError = true;
                        helpText = "The workspace AI key stored in **Settings → AI Settings → Firm-Wide API Keys** is invalid, revoked or mis-typed (Google keys start with `AIza`). An admin must re-enter it. Until then, AI answers fall back to the platform key where one is configured — or will keep failing with this message.";
                    }
                    else if (error.message.toLowerCase().includes('location is not supported')
                        || error.message.toLowerCase().includes('user location')
                        || error.message.toLowerCase().includes('service_disabled')) {
                        // 2026-12-23: a 403 that Google scopes to REGION is not a
                        // key problem — never tell the user to re-enter a valid key.
                        errorMessage = "Gemini is unavailable from this network location.";
                        helpText = "Your key can be fine and still be blocked by Google for this region (common on some Nigerian ISPs and VPNs). Try a different network, or ask your workspace admin about the platform AI proxy. Nothing is wrong with your saved key.";
                    }
                    else if (error.message.includes('503') || error.message.toLowerCase().includes('overloaded')
                        || error.message.includes('500') || error.message.toLowerCase().includes('internal error')
                        || error.message.toLowerCase().includes('provider unavailable')) {
                        errorMessage = "AI provider temporarily unavailable.";
                        helpText = "Google's service is struggling right now (overloaded or a temporary outage). Your message and key are fine — try again in a few minutes.";
                    }
                    else if (error.message.toLowerCase().includes('proxy') && !error.message.toLowerCase().includes('api key')) {
                        // Platform-proxy failures resolve per workspace — a
                        // workspace/account configuration mismatch, not a key.
                        errorMessage = "AI configuration could not be resolved for this workspace.";
                        helpText = "The workspace AI settings (provider or proxy) rejected this request. Check Settings → AI Settings, or contact your workspace admin. Your message was preserved — Retry is available.";
                    }
                    else if (error.message.includes('API key') || error.message.includes('403')) {
                        errorMessage = "Authentication Error: API Key is invalid or missing.";
                        isAuthError = true;
                        helpText = "Please check your AI Settings and verify your API key.\n\n**Need a key?** Get one free at [Google AI Studio](https://aistudio.google.com/app/apikey)\n\n**Where to paste it?** Settings → AI Settings → API Key Configuration";
                    }
                    else if (error.message.includes('quota') || error.message.includes('429') || error.message.includes('RESOURCE_EXHAUSTED')) {
                        errorMessage = "Quota Exceeded: Your AI usage limit has been reached.";
                        isQuotaError = true;
                        helpText = "**Solutions:**\n\n1. **Wait**: Free tier quotas reset daily\n2. **Upgrade**: Get higher limits at [Google AI Studio](https://ai.google.dev/pricing)\n3. **Monitor Usage**: Check your quota at [AI Dev Console](https://ai.dev/rate-limit)\n4. **Alternative**: Try switching to DeepSeek in Settings (if configured)";
                    }
                    else if (error.message.includes('network') || error.message.includes('fetch')) {
                        errorMessage = "Network Error: Please check your internet connection.";
                        helpText = "Verify you're online and try again.";
                    }
                    else if (error.message.includes('not found') || error.message.includes('404')) {
                        errorMessage = "Model Configuration Error: The requested AI model is unavailable.";
                        helpText = "The AI model may have been deprecated. Please contact support or check for app updates.";
                    }
                    // §2.3 (Round 24): errors never render raw backend text —
                    // each class gets a specific message + a single next step.
                    else if (error.message.includes('Unauthorized') || error.message.includes('401') || error.message.toLowerCase().includes('session')) {
                        errorMessage = "Your session needs refreshing.";
                        helpText = "Sign out and sign back in — your conversation is saved in History.";
                    }
                    else {
                        errorMessage = "I couldn't complete that request.";
                        helpText = "If this persists, please contact support.";
                    }
                }

                // FALSE-FAILURE GUARD (ALOA Reliability Part X): if a document was
                // already generated and persisted during this turn before a trailing
                // stream/acknowledgement error, NEVER replace it with a false error
                // card or invite duplicate regeneration — recover the saved draft!
                const activeOp = activeTurnOpRef.current;
                if (activeOp && !isUserCancellation(error)) {
                    const recovery = determineRecoveryAction(
                        markOperationAcknowledgement(activeOp, 'interrupted', String((error as any)?.message || error)),
                    );
                    if (recovery.isFalseFailurePrevented && activeOp.draftKey) {
                        const recoveredOp = markOperationAcknowledgement(activeOp, 'interrupted', String((error as any)?.message || error));
                        saveOperationToStore(recoveredOp);
                        const recoveredMsg: AloaMessage = {
                            id: streamMsgId,
                            role: 'model',
                            createdAt: Date.now(),
                            content: recovery.userMessage,
                            isError: false,
                            toolAction: {
                                type: 'draft',
                                label: 'Open DraftPro',
                                config: {
                                    draftTitle: activeOp.requestedTitle,
                                    __pendingDraftOpen: true,
                                    __draftKey: activeOp.draftKey,
                                    __draftUrl: activeOp.draftUrl || `/editor?draftKey=${encodeURIComponent(activeOp.draftKey)}`,
                                    matterId: activeOp.matterId || undefined,
                                },
                            },
                            __convId: taskCtx.conversationId,
                        } as any;
                        setMessages(prev => [...prev.filter(m => m.id !== streamMsgId), recoveredMsg]);
                        if (currentUser?.email !== 'demo@demo.invalid' && taskCtx.conversationId) {
                            updateAloaMessageMutation({
                                conversationId: taskCtx.conversationId!,
                                userId: currentUser?.id,
                                sessionToken: (bearerToken ?? undefined) || undefined,
                                messageId: streamMsgId,
                                patch: cleanPatch({
                                    status: 'completed',
                                    isError: false,
                                    content: recoveredMsg.content,
                                    turnId,
                                }),
                            }).catch(() => {});
                        }
                        return;
                    }
                }

                // PHASE R: the error card REUSES the turn's message id — it
                // replaces the placeholder in place, and it IS the persisted
                // server row (the early streaming row patched to failed), so a
                // reload shows the exact failure the user saw instead of a
                // naked unanswered question (audit F3).
                const errorId = streamMsgId;
                // RECOVERY CONTEXT (owner directive §6): the card names the
                // failed stage, so Retry is an informed action — the user knows
                // WHAT failed before re-running it.
                const failedStage = turnRetrievalRef.current.lastStage || '';
                const stageLine = !isUserCancellation(error) && failedStage && !errorMessage.includes('Request Stopped')
                    ? `\n\nFailed during: ${failedStage.replace(/…$/, '')}.`
                    : '';
                const errorMsgObj: AloaMessage = {
                    id: errorId,
                    role: 'model',
                    // ORDERING CONTRACT: real createdAt (see newUserMsg).
                    createdAt: Date.now(),
                    content: `**${errorMessage}**\n\n${helpText}${stageLine}`,
                    isError: true,
                    errorDetails: JSON.stringify(error.message || error, null, 2),
                    // 2026-11-20: 1-tap Retry — the card carries the prompt of
                    // the turn that failed so the button can re-send it.
                    retryPrompt: content,
                    // PHASE R: keep the optimistic entry scoped to its conversation.
                    __convId: taskCtx.conversationId,
                } as any;

                setMessages(prev => [...prev.filter(m => m.id !== streamMsgId), errorMsgObj]);

                // PHASE R (F3): persist the failure — patch the early streaming
                // row to `failed` with the card content; if the row never landed
                // (pre-conversation failure), insert the card. The timeout copy
                // shown here now reflects the REAL queue deadline (PHASE R fix
                // in aiRequestQueue).
                if (currentUser?.email !== 'demo@demo.invalid' && taskCtx.conversationId) {
                    void (async () => {
                        try {
                            const patched = await updateAloaMessageMutation({
                                conversationId: taskCtx.conversationId!,
                                userId: currentUser?.id,
                                sessionToken: (bearerToken ?? undefined) || undefined,
                                messageId: streamMsgId,
                                patch: cleanPatch({
                                    status: 'failed',
                                    isError: true,
                                    content: errorMsgObj.content,
                                    errorDetails: errorMsgObj.errorDetails,
                                    retryPrompt: content,
                                    turnId,
                                }),
                            });
                            if (patched === null) {
                                await saveMessageMutation({
                                    conversationId: taskCtx.conversationId!,
                                    firmId: currentUser?.firmId || coreState.firmDetails?.id || '',
                                    userId: currentUser?.id,
                                    sessionToken: (bearerToken ?? undefined) || undefined,
                                    message: { ...errorMsgObj, turnId, status: 'failed', statusUpdatedAt: Date.now() }
                                });
                            }
                        } catch (persistErr: any) {
                            console.warn('[ALOA] failed-card persistence skipped:', persistErr?.message);
                        }
                    })();
                }

                // R32 — key health in the chat: when the failure smells like
                // the KEY (auth or quota), probe Google's free models.list
                // endpoint and append the classified verdict to the error
                // card — the ordinary-user answer to "has my key expired?",
                // right where the failure happened.
                if (isAuthError || isQuotaError) {
                    void (async () => {
                        try {
                            const { checkGeminiKeyHealth, getGeminiApiKey } = await import('../../utils/aiUtils');
                            const key = getGeminiApiKey();
                            if (!key) return; // no key to probe — the pre-flight card covers it
                            const h = await checkGeminiKeyHealth(key);
                            const verdict = h.note ? `\n\n> **Key check:** ${h.note}` : '';
                            setMessages(prev => prev.map(m => m.id === errorId ? {
                                ...m,
                                content: `**${errorMessage}**${verdict}\n\n${helpText}`,
                                actions: [{ type: 'navigate', target: '/settings?tab=agents', label: 'Open AI Settings →' }],
                            } : m));
                        } catch { /* keep the original card */ }
                    })();
                }
            },
        }).catch(() => {
            // Silently swallow promise rejection — onError handler already
            // deals with the error. This prevents Safari/iOS from showing
            // "Application Error" due to unhandled promise rejection.
        });
    };

    const toggleErrorDetails = (id: string) => {
        setExpandedErrorIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    /**
     * Called when the user submits a DynamicChatForm.
     * Formats the field values into a concise text summary and injects it
     * as a user turn so the LLM processes it on the next run.
     */
    const handleFormSubmit = (formId: string, values: Record<string, any>) => {
        const summary = Object.entries(values)
            .map(([k, v]) => `${k}="${Array.isArray(v) ? v.join(', ') : v}"`)
            .join(', ');
        const syntheticContent = `[Form Submitted — ${formId}: ${summary}]`;
        handleSend(syntheticContent);
    };

    const handleSaveMessage = (content: string) => {
        // ROUND 23 (owner spec §1): the quick-notes pencil mode is gone — the
        // Save affordance on a chat answer opens the same Save-to-Note modal
        // the rest of the app uses (DockedModal 'saveToNote'), not an
        // in-panel compose mode. Aloa Vox owns voice capture and notes.
        openModal('saveToNote', null, { content });
    };

    // §2.1 (Round 24): the old blind model CYCLE (one tap = silently hop to
    // the next mode) is gone — the ModelMenu above lists every mode with its
    // description and sets the choice explicitly.

    // §2.6 (Round 24): delete confirmation for conversations — the same
    // ConfirmDialog the notes use; the raw onDelete no longer fires blind.
    const handleDeleteConversation = async (id: string) => {
        const ok = await confirm({
            title: 'Delete chat?',
            message: 'This conversation will be permanently removed from History.',
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel',
            danger: true,
        });
        if (!ok) return;
        await deleteConversationMutation({ conversationId: id, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
        if (activeConversationId === id) {
            setActiveConversationId(null);
            setMessages([]);
        }
    };

    const handleCopyMessage = (id: string, content: string) => {
        navigator.clipboard.writeText(content);
        setCopiedMessageId(id);
        setTimeout(() => setCopiedMessageId(null), 2000);
    };

    // ─── R28 — Regenerate ──────────────────────────────────────────────
    // Modern AI-chat affordance: on the LAST model message, drop the turn
    // (the model reply and everything after it) and re-send the same user
    // prompt — ALOA takes another pass at the question. No-ops while a
    // response is streaming.
    const handleRegenerate = (modelMsgId: string) => {
        if (isLoading) return;
        const idx = displayMessages.findIndex(m => m.id === modelMsgId);
        if (idx === -1) return;
        let userIdx = idx - 1;
        while (userIdx >= 0 && displayMessages[userIdx].role !== 'user') userIdx--;
        if (userIdx === -1) return;
        const prompt = displayMessages[userIdx].content;
        if (typeof prompt !== 'string' || !prompt.trim()) return;
        // PHASE R: the truncation is now durable — the superseded rows are
        // deleted server-side too, so a reload can no longer resurrect the
        // dropped turn ("question appears twice with one answer").
        const truncatedIds = displayMessages.slice(userIdx).map(m => m.id);
        if (activeConversationId && truncatedIds.length > 0) {
            truncateAloaMessagesMutation({
                conversationId: activeConversationId,
                sessionToken: (bearerToken ?? undefined) || undefined,
                userId: currentUser?.id,
                messageIds: truncatedIds,
            }).catch((e: any) => console.warn('[ALOA] truncate (regenerate) failed:', e?.message || e));
        }
        setMessages(prev => prev.slice(0, userIdx));
        // Let the truncation commit before re-sending the same turn.
        // isRetry bypasses the double-fire guard (same content, <1200ms).
        setTimeout(() => { handleSend(prompt, { isRetry: true }); }, 50);
    };

    // ─── Draft in DraftPro ────────────────────────────────────────────────
    // When ALOA generates a formal document/letter in the chat (instead of
    // calling start_drafting), the user can click "Draft in DraftPro" to
    // send that content to DraftPro for proper editing. This converts the
    // ALOA markdown to HTML and opens the editor with the content pre-loaded
    // and auto-draft DISABLED (so the user keeps the exact content).
    const handleDraftInDraftPro = (content: string, msgCitations?: any) => {
        try {
            const title = extractDocumentTitle(content);
            const html = aloaContentToDraftHtml(content);

            // V5 (chat vs document separation): a chat answer pasted into
            // DraftPro verbatim has NOT been through the drafting protocol
            // (no jurisdiction block, no quality bar, no self-review). The
            // imported draft now carries a visible origin marker so it can
            // never masquerade as a protocol-generated document.
            const originNote = '<p style="text-align:center;"><em>[Imported from ALOA chat as-is — not generated through the drafting protocol. Review and rework before filing.]</em></p>';
            const htmlWithOrigin = `${originNote}${html}`;

            // Build the draft config — pass the content as draftContent so
            // DraftPro loads it directly. disableAutoDraft=true so it doesn't
            // re-generate (the AI already wrote the content).
            const draftConfig: any = {
                openedByAloa: true,
                draftTitle: title,
                draftContent: htmlWithOrigin,
                disableAutoDraft: true,
                draftPrompt: undefined,
            };

            // Attach citations if available (from the message or the registry)
            const citationsToAttach = msgCitations || citationRegistryRef.current.toJSON();
            if (citationsToAttach && citationsToAttach.citations && citationsToAttach.citations.length > 0) {
                draftConfig.citations = citationsToAttach;
            }

            // Save to localStorage first so the draft persists (best-effort)
            const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
            if (fid) {
                const key = draftSessionKey({
                    matterId: undefined,
                    title: title,
                });
                try {
                    saveDraftSession(fid, key, {
                        title,
                        content: htmlWithOrigin,
                        draftPrompt: undefined,
                        matterId: undefined,
                        updatedAt: new Date().toISOString(),
                        savedAt: Date.now(),
                    });
                } catch (e) {
                    console.warn('[handleDraftInDraftPro] localStorage save failed:', e);
                }

                // On desktop, try to open in a new tab
                if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                    try {
                        // RESOURCE-CONTROL ROUND (2026-12-27): in the Modern
                        // Workspace the DraftPro launch MUST go through the
                        // single source of truth (openDraftProNewTab → the tab
                        // host). The legacy openDraftInTab call below spawns a
                        // REAL browser window per document — exactly the
                        // "documents open as separate browser windows" failure
                        // the packet spec forbids.
                        if (hasWorkspaceTabHost()) {
                            import('../../utils/tabNavigation').then(({ openDraftProNewTab }) => {
                                openDraftProNewTab(key, title);
                                addToast(`Opened "${title}" in DraftPro.`, { type: 'success' });
                            });
                            return;
                        }
                        const url = `/editor?draftKey=${encodeURIComponent(key)}&title=${encodeURIComponent(title)}`;
                        const armed = navigateArmedDraftTab(url);
                        if (armed) {
                            openDraftInTab({ key, url, title });
                            addToast(`Opened "${title}" in DraftPro (new tab).`, { type: 'success' });
                            return;
                        }
                        const result = openDraftInTab({ key, url, title });
                        if (result !== 'in-place') {
                            addToast(`Opened "${title}" in DraftPro (new tab).`, { type: 'success' });
                            return;
                        }
                    } catch (e) {
                        console.warn('[handleDraftInDraftPro] new tab failed, falling back to in-place:', e);
                    }
                }
            }

            // Mobile or popup blocked — open in-place
            // This is the reliable path: just navigate to the editor with the content.
            // Save to module-level store FIRST so WordProcessor can read it even if
            // React Router's location.state doesn't persist (common in Capacitor).
            setPendingDraft(draftConfig);
            openEditorRef.current(null, draftConfig);
            addToast(`Opened "${title}" in DraftPro.`, { type: 'success' });
        } catch (e: any) {
            console.error('[handleDraftInDraftPro] Failed:', e);
            addToast(`Failed to open DraftPro: ${e?.message || 'Unknown error'}`, { type: 'error' });
        }
    };

    // ─── Inline Action Pill: Draft + Generate ──────────────────────────
    // Called when the user clicks "✦ Draft in DraftPro" on a specific
    // list item. Unlike handleDraftInDraftPro (which loads the text as-is),
    // this function passes the item as a PROMPT and sets disableAutoDraft=false
    // so DraftPro immediately generates a full legal document from it.
    const handleInlineDraftGenerate = (itemContent: string, msgCitations?: any) => {
        try {
            // Extract a clean title from the item text
            const title = extractDocumentTitle(itemContent) || 'Untitled Document';

            // Build the draft config — pass the item as draftPrompt so the AI
            // generates a FULL document from it (not just copies the text).
            // disableAutoDraft=false triggers immediate AI generation.
            const draftConfig: any = {
                openedByAloa: true,
                draftTitle: title,
                draftPrompt: `Draft a complete, professional legal document based on the following item from an AI-generated list. The document should be fully formatted with proper legal structure, boilerplate clauses, and Nigerian legal conventions where applicable:\n\n${itemContent}`,
                draftContent: undefined,
                disableAutoDraft: false,
            };

            // Attach citations if available
            const citationsToAttach = msgCitations || citationRegistryRef.current.toJSON();
            if (citationsToAttach && citationsToAttach.citations && citationsToAttach.citations.length > 0) {
                draftConfig.citations = citationsToAttach;
            }

            // Save to localStorage + open in tab or in-place
            const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
            if (fid) {
                const key = draftSessionKey({ matterId: undefined, title });
                try {
                    saveDraftSession(fid, key, {
                        title,
                        content: '',
                        draftPrompt: draftConfig.draftPrompt,
                        matterId: undefined,
                        updatedAt: new Date().toISOString(),
                        savedAt: Date.now(),
                    });
                } catch (e) {
                    console.warn('[handleInlineDraftGenerate] localStorage save failed:', e);
                }

                if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                    try {
                        // RESOURCE-CONTROL ROUND (2026-12-27): Modern-workspace
                        // guard — see the sibling call site above.
                        if (hasWorkspaceTabHost()) {
                            import('../../utils/tabNavigation').then(({ openDraftProNewTab }) => {
                                openDraftProNewTab(key, title);
                                addToast(`Generating "${title}" in DraftPro...`, { type: 'success' });
                            });
                            return;
                        }
                        const url = `/editor?draftKey=${encodeURIComponent(key)}&title=${encodeURIComponent(title)}&autoDraft=true`;
                        const armed = navigateArmedDraftTab(url);
                        if (armed) {
                            openDraftInTab({ key, url, title });
                            addToast(`Generating "${title}" in DraftPro...`, { type: 'success' });
                            return;
                        }
                        const result = openDraftInTab({ key, url, title });
                        if (result !== 'in-place') {
                            addToast(`Generating "${title}" in DraftPro (new tab)...`, { type: 'success' });
                            return;
                        }
                    } catch (e) {
                        console.warn('[handleInlineDraftGenerate] new tab failed:', e);
                    }
                }
            }

            // Mobile or popup blocked — open in-place
            setPendingDraft(draftConfig);
            openEditorRef.current(null, draftConfig);
            addToast(`Generating "${title}" in DraftPro...`, { type: 'success' });
        } catch (e: any) {
            console.error('[handleInlineDraftGenerate] Failed:', e);
            addToast(`Failed to open DraftPro: ${e?.message || 'Unknown error'}`, { type: 'error' });
        }
    };

    // ─── Send to Research Studio ──────────────────────────────────────────
    // ADR-0007 (one assistant, actions visible): takes an ALOA chat message
    // and opens the Research Studio on it. WITH attachments: each document
    // becomes a source in a new notebook (the original behavior). WITHOUT
    // attachments: the message text itself becomes the source — so every
    // user message carries the Research affordance, not just uploads.
    const handleSendToResearch = async (msg: AloaMessage) => {
        const hasAttachments = !!(msg.attachments && msg.attachments.length > 0);
        const messageText = (msg.content || '').trim();
        if (!hasAttachments && !messageText) return;
        const attachmentNames = msg.attachmentNames || (msg.attachments || []).map(() => 'Uploaded Document');
        const notebookName = `${getAssistantName(isProperty)} Research — ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;

        try {
            // 1. Create a new research notebook
            const notebook = handleAddResearchNotebook({
                name: notebookName,
                firmId: currentUser?.firmId || coreState?.firmDetails?.id || '',
                userId: currentUser?.id || '',
            });

            if (!notebook?.id) {
                addToast('Could not create research notebook.', { type: 'error' });
                return;
            }

            // 2. Add each attachment as a source in the notebook
            for (let i = 0; i < (msg.attachments || []).length; i++) {
                const storageId = msg.attachments![i];
                const name = attachmentNames[i] || `Document ${i + 1}`;
                // Fetch the file content from Convex storage and extract text
                // using the attachmentProcessor (handles PDF, DOCX, TXT, images)
                try {
                    const { processAttachment } = await import('../../utils/attachmentProcessor');
                    const processed = await processAttachment(storageId, name, convexUrlFromEnv());

                    if (processed.extractedText) {
                        // Text was successfully extracted from the document
                        handleAddResearchSource(notebook.id, {
                            name,
                            type: 'text',
                            content: processed.extractedText,
                            file: {
                                name,
                                type: processed.mimeType,
                                size: 0,
                                filePath: '',
                                storageId,
                            },
                        });
                    } else if (processed.inlineData) {
                        // Image or scanned PDF — store as file reference
                        handleAddResearchSource(notebook.id, {
                            name,
                            type: 'text',
                            content: `[Image/Scanned document: ${name}. The AI can see this image when you ask about it.]`,
                            file: {
                                name,
                                type: processed.mimeType,
                                size: 0,
                                filePath: '',
                                storageId,
                            },
                        });
                    } else {
                        // Extraction failed — store as reference with error info
                        handleAddResearchSource(notebook.id, {
                            name,
                            type: 'text',
                            content: `Document uploaded from ALOA chat: ${name}. Note: ${processed.error || 'Text extraction failed — the AI may not be able to read this file.'}`,
                            file: {
                                name,
                                type: processed.mimeType,
                                size: 0,
                                filePath: '',
                                storageId,
                            },
                        });
                    }
                } catch (e) {
                    console.warn('[Send to Research] Failed to fetch/extract attachment:', e);
                    handleAddResearchSource(notebook.id, {
                        name,
                        type: 'text',
                        content: `Document uploaded from ALOA chat. File: ${name}. Text extraction failed — please upload a PDF or TXT version for analysis.`,
                        file: {
                            name,
                            type: 'unknown',
                            size: 0,
                            filePath: '',
                            storageId,
                        },
                    });
                }
            }

            // 2b. ADR-0007: no attachments → the message text itself becomes
            // the source, so any user message can seed a research notebook.
            if (!hasAttachments) {
                handleAddResearchSource(notebook.id, {
                    name: `Chat note — ${messageText.slice(0, 40)}${messageText.length > 40 ? '…' : ''}`,
                    type: 'text',
                    // Cap at 4,000 chars — enough to carry the question and its
                    // context, without shipping a whole conversation as a source.
                    content: messageText.slice(0, 4000),
                });
            }

            // 3. Open the Research Studio in a NEW browser tab with the
            //    new notebook pre-selected. This preserves the ALOA chat
            //    session — the user can keep chatting while Research runs
            //    in the parallel tab. Falls back to in-place nav on mobile
            //    or when pop-ups are blocked.
            addToast(hasAttachments
                ? `Sent ${msg.attachments!.length} document(s) to Research Studio.`
                : 'Sent your message to Research Studio.', { type: 'success' });
            const ctx = { selectedNotebookId: notebook.id };
            try {
                const { openInNewTab, buildRouteUrlWithHashContext } = await import('../../utils/tabNavigation');
                const url = buildRouteUrlWithHashContext('research', ctx);
                const opened = openInNewTab(url);
                if (!opened) {
                    // Fall back to in-app navigation
                    navigateTo('research', null, ctx);
                }
            } catch {
                navigateTo('research', null, ctx);
            }
        } catch (e: any) {
            console.error('[Send to Research] Failed:', e);
            addToast('Could not send to Research Studio: ' + (e.message || 'Unknown error'), { type: 'error' });
        }
    };

    // ─── Push Web Results to Research Studio ───────────────────────────
    // Takes the web fetch results (from URL extraction or parallel search)
    // and pushes them as sources into a NEW research notebook. Opens the
    // Research Studio in a new tab so the user can do deeper analysis.
    //
    // This is triggered from the "Push to Research" button on the web
    // results panel — a user gesture, so window.open works.
    const handlePushWebResultsToResearch = async () => {
        if (!webFetchResults || webFetchResults.length === 0) return;
        const successfulResults = webFetchResults.filter(r => r.success);
        if (successfulResults.length === 0) {
            addToast('No successful web results to push.', { type: 'info' });
            return;
        }

        try {
            const notebookName = `Web Research — ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;

            // 1. Create a new research notebook
            const notebook = handleAddResearchNotebook({
                name: notebookName,
                firmId: currentUser?.firmId || coreState?.firmDetails?.id || '',
                userId: currentUser?.id || '',
            });

            if (!notebook?.id) {
                addToast('Could not create research notebook.', { type: 'error' });
                return;
            }

            // 2. Add each web result as a source
            for (const r of successfulResults) {
                handleAddResearchSource(notebook.id, {
                    name: r.title || r.url,
                    type: 'text',
                    content: r.content || r.snippet || `Source: ${r.title}\nURL: ${r.url}`,
                });
            }

            // 3. Open Research in a new tab with the notebook pre-selected
            addToast(`Pushed ${successfulResults.length} web source${successfulResults.length > 1 ? 's' : ''} to Research Studio.`, { type: 'success' });
            const ctx = { selectedNotebookId: notebook.id };
            try {
                const { openInNewTab, buildRouteUrlWithHashContext } = await import('../../utils/tabNavigation');
                const url = buildRouteUrlWithHashContext('research', ctx);
                const opened = openInNewTab(url);
                if (!opened) {
                    navigateTo('research', null, ctx);
                }
            } catch {
                navigateTo('research', null, ctx);
            }
        } catch (e: any) {
            console.error('[Push Web Results to Research] failed:', e);
            addToast('Could not push to Research Studio: ' + (e.message || 'Unknown error'), { type: 'error' });
        }
    };

    // ── ROUND G (§3+§6): the quick-action mutation runner ─────────────
    // ONE implementation shared by the immediate path and the confirm
    // card — identical auth (sessionToken + userEmail), identical
    // constrained writes (status/priority/assignment/delete via the
    // authed updateItem/deleteItem surfaces — never raw DB access).
    const runQuickActionMutation = async (proposal: { action: string; targetType: string; targetId: string; value?: string }) => {
        const { action, targetType, targetId, value } = proposal;
        if (action === 'update_status') {
            await convex.mutation(api.myFunctions.updateItem, { table: targetType, id: targetId, data: { status: value }, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
        } else if (action === 'set_priority' && targetType === 'tasks') {
            await convex.mutation(api.myFunctions.updateItem, { table: 'tasks', id: targetId, data: { priority: value }, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
        } else if (action === 'assign_user') {
            await convex.mutation(api.myFunctions.updateItem, { table: targetType, id: targetId, data: { assignedUserId: value }, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
        } else if (action === 'archive' && targetType === 'matters') {
            // Workflow Intelligence: matter archiving is a legal-file decision
            // gated by the confirm card — and it must run through the
            // audited archiveMatter mutation (ghost-guard + priorStatus
            // snapshot), never a generic patch.
            await convex.mutation(api.matterLifecycle.archiveMatter, { matterId: targetId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
        } else if (action === 'delete_item') {
            await deleteItem(targetType as any, targetId, 'Item');
        } else {
            throw new Error(`Unsupported quick action "${action}".`);
        }
    };

    // Confirm click on a major-action card: run the mutation, then flip
    // the card to done (locally + the saved message via the existing
    // markAloaActionCompleted surface when available). Runs ONLY on the
    // explicit user click — that is the whole point of the card.
    const executeConfirmedQuickAction = async (msgId: string, proposal: { action: string; targetType: string; targetId: string; value?: string }) => {
        try {
            await runQuickActionMutation(proposal);
            setMessages(prev => prev.map(m => m.id === msgId
                ? { ...m, toolAction: { ...m.toolAction, isCompleted: true, error: null } }
                : m));
            const savedId = (displayMessages.find(m => m.id === msgId)?.toolAction as any)?.context?.aloaMessageId;
            if (savedId) {
                try { await convex.mutation(api.myFunctions.markAloaActionCompleted, { messageId: savedId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) }); } catch { /* best effort — the local card already reflects the truth */ }
            }
        } catch (err: any) {
            setMessages(prev => prev.map(m => m.id === msgId
                ? { ...m, toolAction: { ...m.toolAction, isCompleted: true, error: err?.message || 'The change failed.' } }
                : m));
        }
    };

    // Cancel click: nothing runs, ever. The card flips to declined.
    const declineQuickAction = (msgId: string) => {
        setMessages(prev => prev.map(m => m.id === msgId
            ? { ...m, toolAction: { ...m.toolAction, declined: true } }
            : m));
    };

    const executeStoredAction = (action: any) => {
        if (action.type === 'modal') {
            onClosePanelRef.current?.(); // Close ALOA panel first so the modal isn't blurred behind it
            openModalRef.current(action.modalType, null, action.context);
        } else if (action.type === 'navigate') {
            onClosePanelRef.current?.(); // Close ALOA panel first so the target page is visible and not blurred
            navigateToRef.current(action.target, null, action.context);
        } else if (action.type === 'draft') {
            // ─── Open existing draft in a NEW TAB ────────────────────────
            //
            // KEY PRINCIPLES:
            // 1. "Open Item" ALWAYS opens in a NEW TAB on desktop
            // 2. If a draft already exists (stored in localStorage), open THAT —
            //    NEVER create a new draft
            // 3. If no draft exists, re-draft using the original prompt
            //
            // This is called from a button click — which IS a user gesture —
            // so window.open() should work. If the popup blocker catches it,
            // we tell the user to allow popups (we do NOT silently open in-place).
            //
            // PENDING-OPEN CASE: If the draft was created by `start_drafting`
            // but the popup was blocked at that time, the config has
            // `__pendingDraftOpen: true` and `__draftUrl` set. We use the
            // stored URL to open the tab directly — no need to rebuild it.
            const cfg = action.config || {};

            // ─── Pending-open shortcut ──────────────────────────────────
            // The draft session was already saved to localStorage by
            // start_drafting. We just need to open the tab with the
            // stored URL. This is a user gesture, so window.open works.
            if (cfg.__pendingDraftOpen && cfg.__draftUrl) {
                if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                    // RESOURCE-CONTROL ROUND (2026-12-27, follow-up): when the
                    // Modern workspace tab host is mounted, the pending draft
                    // opens as an INTERNAL workspace tab — the old code left
                    // `win` null on purpose and then reported "Pop-up blocked!"
                    // for a launch that never even tried a window.
                    if (hasWorkspaceTabHost() && cfg.__draftKey) {
                        import('../../utils/tabNavigation').then(({ openDraftProNewTab }) => {
                            openDraftProNewTab(cfg.__draftKey, cfg.draftTitle || 'Draft', cfg.draftPrompt || undefined);
                            addToast(`Opened "${cfg.draftTitle}" in DraftPro.`, { type: 'success' });
                        });
                        return;
                    }
                    let opened = false;
                    try {
                        // NAMED window (2026-09-23): the draft tab identifies
                        // itself as a dedicated DraftPro tab via window.name,
                        // so the editor shows Close instead of a dead Back
                        // button. Also dedupes repeat opens of the same draft.
                        const tabName = cfg.__draftKey
                            ? `draftpro-${String(cfg.__draftKey).replace(/[^a-z0-9]/gi, '-').slice(0, 80)}`
                            : '_blank';
                        const win = hasWorkspaceTabHost() ? null : window.open(cfg.__draftUrl, tabName);
                        if (win && !win.closed) {
                            win.focus();
                            opened = true;
                        }
                    } catch {
                        // window.open threw
                    }
                    if (opened) {
                        // Register in tab registry
                        try {
                            const draftKey = cfg.__draftKey;
                            if (draftKey) {
                                const tabName = `draftpro-${draftKey.replace(/[^a-z0-9]/gi, '-')}`;
                                const regKey = 'practicepro:draft-tabs:registry';
                                const raw = localStorage.getItem(regKey);
                                const reg = raw ? JSON.parse(raw) : {};
                                reg[draftKey] = {
                                    key: draftKey,
                                    tabName,
                                    url: cfg.__draftUrl,
                                    title: cfg.draftTitle,
                                    lastHeartbeat: Date.now(),
                                };
                                localStorage.setItem(regKey, JSON.stringify(reg));
                            }
                        } catch { /* ignore */ }
                        addToast(`Opened "${cfg.draftTitle}" in a new tab.`, { type: 'success' });
                        return;
                    }
                    // Popup still blocked even from a user gesture — tell user
                    addToast(`Pop-up blocked! Please allow pop-ups for this site. Click the pop-up icon in your address bar → Allow.`, { type: 'error' });
                    return;
                }
            }
            try {
                const fid = currentUser?.firmId || coreState?.firmDetails?.id || '';
                if (fid && cfg.draftTitle) {
                    const key = draftSessionKey({
                        matterId: cfg.matterId,
                        title: cfg.draftTitle,
                        documentId: cfg.documentId,
                    });
                    const editorUrl = `/editor?draftKey=${encodeURIComponent(key)}&title=${encodeURIComponent(cfg.draftTitle)}`;

                    // ─── Check if we have stored content ────────────────
                    const stored = loadDraftSession(fid, key);
                    const hasStoredContent = stored?.content && stored.content.trim().length > 0;

                    // ─── On desktop, ALWAYS open in a new tab ───────────
                    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                        // Save the draft content to localStorage FIRST so the
                        // new tab can load it. If we have stored content,
                        // make sure it's saved. If not, we'll re-draft.
                        if (!hasStoredContent) {
                            // No stored content — save the prompt so the new
                            // tab auto-drafts with the original prompt
                            import('../../utils/draftSession').then(({ saveDraftSession }) => {
                                saveDraftSession(fid, key, {
                                    title: cfg.draftTitle,
                                    content: '', // empty — will auto-draft
                                    draftPrompt: cfg.draftPrompt || cfg.draftTitle,
                                    matterId: cfg.matterId,
                                    updatedAt: new Date().toISOString(),
                                    savedAt: Date.now(),
                                });
                            });
                        }

                        // Try to open in a new tab.
                        // This is a user gesture (button click), so window.open
                        // should work. If it returns null, the popup was blocked.
                        let openedNewTab = false;

                        // Strategy 1: openDraftInTab (handles dedup + registry).
                        // RESOURCE-CONTROL ROUND (2026-12-27): in the Modern
                        // Workspace the launch goes through the tab host (no
                        // real browser window per document).
                        if (hasWorkspaceTabHost()) {
                            import('../../utils/tabNavigation').then(({ openDraftProNewTab }) => {
                                openDraftProNewTab(key, cfg.draftTitle, cfg.draftPrompt || cfg.draftTitle);
                                addToast(`Opened "${cfg.draftTitle}" in DraftPro.`, { type: 'success' });
                            });
                            return;
                        }
                        const result = openDraftInTab({
                            key,
                            url: editorUrl,
                            title: cfg.draftTitle,
                        });
                        if (result === 'new-tab' || result === 'existing-tab') {
                            openedNewTab = true;
                        }

                        // Strategy 2: Direct window.open (if Strategy 1 fell back to in-place)
                        if (!openedNewTab) {
                            try {
                                const win = hasWorkspaceTabHost() ? null : window.open(editorUrl, '_blank');
                                if (win && !win.closed) {
                                    win.focus();
                                    openedNewTab = true;
                                }
                            } catch {
                                // continue to fallback
                            }
                        }

                        if (openedNewTab) {
                            // Success — draft opened in a new tab
                            if (hasStoredContent) {
                                addToast(`Opened "${cfg.draftTitle}" in a new tab.`, { type: 'success' });
                            } else {
                                addToast(`Drafting "${cfg.draftTitle}" in a new tab…`, { type: 'info' });
                            }
                            return;
                        }

                        // Popup was blocked — tell the user, do NOT silently open in-place
                        addToast(`Pop-up blocked! Please allow pop-ups for this site to open drafts in a new tab. (Click the pop-up icon in your address bar → Allow)`, { type: 'error' });
                        return;
                    }

                    // ─── Mobile: open in-place ──────────────────────────
                    if (hasStoredContent) {
                        // DRAFTPRO-NEW-TAB — mobile fallback (allowed)
                        openEditorRef.current(null, {
                            ...cfg,
                            draftContent: stored.content,
                            disableAutoDraft: true,
                            draftPrompt: undefined,
                        });
                    } else {
                        // No stored content → re-draft directly
                        addToast(`Re-opening "${cfg.draftTitle}" in DraftPro…`, { type: 'info' });
                        // DRAFTPRO-NEW-TAB — mobile fallback (allowed)
                        openEditorRef.current(null, {
                            ...cfg,
                            draftPrompt: cfg.draftPrompt || cfg.draftTitle,
                            disableAutoDraft: false,
                        });
                    }
                    return;
                }
            } catch (e) {
                console.warn('[executeStoredAction] draft lookup failed', e);
            }
            // DRAFTPRO-NEW-TAB — last-resort fallback (allowed)
            openEditorRef.current(null, action.config);
        } else if (action.type === 'web_search' && Array.isArray(action.results)) {
            // ─── View Web Results ─────────────────────────────────────────
            // 2026-09-24 (Task 69): this button existed (label "View Web
            // Results" on the ActionCard) but executeStoredAction had no
            // branch for it — clicking did nothing. It now populates the
            // web results panel (the same expandable panel the research
            // flow uses), where the user can browse the sources and push
            // them to Research Studio.
            setWebFetchResults(action.results.map((r: any) => ({
                url: r.url,
                title: r.title,
                snippet: r.snippet,
                success: true,
            })));
            setWebResultsCollapsed(false);
        } else if (action.type === 'note' && action.noteId) {
            setActiveNoteId(action.noteId);
            setActiveView('form');
        }
    };

    return (
        <div className="flex flex-col h-full bg-white dark:bg-zinc-950 overflow-hidden relative">
            <header className="flex-shrink-0 px-3 sm:px-4 py-3 sm:py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center gap-2 bg-slate-50/50 dark:bg-zinc-900/50 relative z-10">
                {/* Left: icon + title */}
                <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                    {/* DEFERRED(quick-note-removal): the form/details back
                        chevron + the mark button's view-reset belong to the
                        Quick Note surfaces (activeView 'form' | 'details')
                        that are being removed — leave as is until then. */}
                    {(activeView === 'form' || activeView === 'details') && (
                        <button
                            onClick={() => { setActiveView('chat'); setActiveNoteId(null); }}
                            className="flex-shrink-0 p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors bg-white dark:bg-zinc-800 shadow-sm border border-slate-100 dark:border-zinc-700"
                        >
                            <ChevronRightIcon className="w-5 h-5 rotate-180" />
                        </button>
                    )}
                    <button
                        onClick={() => { setActiveView('chat'); setActiveNoteId(null); }}
                        className={`flex-shrink-0 p-2 sm:p-2.5 rounded-md transition-all duration-150 active:scale-[0.98] ${activeView === 'chat' ? 'bg-primary-600' : 'bg-slate-200 dark:bg-zinc-800 text-slate-400'}`}
                    >
                        <AloaIcon className={`w-6 h-6 sm:w-7 sm:h-7 ${activeView === 'chat' ? 'text-white' : ''} ${aloaState === 'speaking' ? 'animate-pulse' : ''}`} />
                    </button>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2">
                            <h2 className="font-extrabold text-base sm:text-lg text-slate-900 dark:text-white leading-none truncate">
                                {activeView === 'form' ? 'Edit Note' : activeView === 'details' ? 'Note Details' : getAssistantName(isProperty)}
                            </h2>
                            {activeView === 'chat' && <ModelMenu model={preferredModel} onSelect={(value) => setPreferredModel(value)} />}
                        </div>
                        {activeView === 'chat' && getAssistantFullName(isProperty) && (
                            <p className="text-2xs text-slate-400 dark:text-zinc-500 font-medium leading-none mt-0.5 truncate">
                                {getAssistantFullName(isProperty)}
                            </p>
                        )}
                    </div>
                </div>

                {/* Right: action buttons — ALL wrapped in a container with
                    stopPropagation so the parent panel's onClick doesn't
                    interfere. Each button also has its own stopPropagation.
                    ROUND 24 (§1.1): the chat header keeps ONLY pane-specific
                    actions — History + the model choice. The Close button
                    (panel top row owns it) and the Vox mic (redundant with
                    the Vox segment) are gone. */}
                <div
                    className="flex items-center gap-0.5 sm:gap-1 ml-1 sm:ml-2 flex-shrink-0 relative z-20"
                    onClick={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    {onOpenCapture ? (
                        <Button
                            variant="bare"
                            size="md"
                            iconOnly
                            icon={MicrophoneIcon}
                            title="Vox — dictate a note by voice"
                            aria-label="Open Vox mode"
                            className="touch-target p-2 rounded-lg transition-all bg-primary-50 text-primary-600 hover:bg-primary-100 dark:bg-primary-900/30 dark:text-primary-400 dark:hover:bg-primary-900/50"
                            onClick={(e) => { e.stopPropagation(); onOpenCapture(); }}
                        />
                    ) : null}
                    <button
                        onClick={(e) => { e.stopPropagation(); setShowHistory(!showHistory); }}
                        className={`touch-target p-2 rounded-lg transition-all ${showHistory ? 'bg-primary-100 text-primary-600 dark:bg-primary-900/40 dark:text-primary-400' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}
                        title="Conversation History"
                        aria-label="Conversation History"
                    >
                        <HistoryIcon className="w-5 h-5" />
                    </button>
                </div>
            </header>

            {/* DEFERRED(quick-note-removal): the Quick Note detail/form views
                (activeView 'details' | 'form', NoteDetails + SaveToNoteForm)
                are being removed — leave functionally and visually as is. */}
            {activeView === 'details' ? (
                <NoteDetails 
                    note={documentState.notePages.find(n => n.id === activeNoteId)}
                    onEdit={() => setActiveView('form')}
                    onBack={() => {
                        setActiveView('chat');
                        setActiveNoteId(null);
                    }}
                />
            ) : activeView === 'form' ? (
                <div className="flex-1 overflow-hidden bg-white dark:bg-zinc-950">
                    <SaveToNoteForm 
                        initialContent={''} 
                        noteId={activeNoteId}
                        onClose={() => {
                            setActiveView('chat');
                            setActiveNoteId(null);
                        }}
                        onSearch={(query) => {
                            setTextInput(query);
                            setActiveView('chat');
                            setIsFirmSearchEnabled(true);
                            setActiveNoteId(null);
                        }}
                        embeddedMode={true}
                    />
                </div>
            ) : (
                <>
                    <div className="flex-1 flex overflow-hidden relative">
                     {/* History sidebar — kept MOUNTED (hidden via CSS) so the
                         reactive useQuery subscription in ConversationList
                         stays alive even when the sidebar is closed. This
                         ensures the conversation list is always up-to-date
                         when the user reopens the sidebar. Previously this
                         was conditionally rendered ({showHistory && ...}),
                         which unmounted ConversationList and lost the
                         subscription — causing the user to see a stale/empty
                         list and think their previous conversations were lost. */}
                     <aside className={`absolute inset-0 z-20 border-r border-slate-200 dark:border-zinc-800 flex-col bg-white dark:bg-zinc-900 animate-in slide-in-from-left duration-200 ${showHistory ? 'flex' : 'hidden'}`}>
                        <div className="p-4 border-b border-slate-200 dark:border-zinc-800 space-y-2">
                            <div className="flex items-center justify-between mb-1">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-400">History</h3>
                                <button
                                    onClick={() => setShowHistory(false)}
                                    aria-label="Close history"
                                    title="Close history"
                                    className="touch-target p-2 -mr-1 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                                >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>
                            <button
                                onClick={() => {
                                    // "New chat" (§2.6, Round 24 — was "New Search") —
                                    // clears the current conversation and starts
                                    // fresh. The previous conversation is NOT
                                    // deleted — it remains in the History list and
                                    // can be reopened at any time.
                                    setActiveConversationId(null);
                                    setMessages([]);
                                    setShowHistory(false);
                                    setActiveView('chat');
                                }}
                                className="w-full py-2.5 px-4 bg-primary-600 text-white rounded-lg text-sm font-bold hover:bg-primary-700 transition-all duration-150 active:scale-[0.98] flex items-center justify-center gap-2"
                            >
                                <PlusIcon className="w-4 h-4" />
                                New chat
                            </button>
                            {/* DEFERRED(quick-note-removal): the in-drawer "New Note"
                                entry is gone with the quick-notes pencil mode —
                                Aloa Vox (the Consultation / Note pane) owns
                                voice capture and notes. */}
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-6 custom-scrollbar">
                            <section>
                                <h3 className="text-2xs font-black uppercase tracking-widest text-slate-400 mb-3 px-2">Recent chats</h3>
                                <ConversationList
                                    activeId={activeConversationId}
                                    onSelect={(id) => {
                                        setActiveConversationId(id);
                                        setActiveView('chat');
                                        setShowHistory(false);
                                    }}
                                    onDelete={(id) => void handleDeleteConversation(id)}
                                />
                            </section>

                            {/* DEFERRED(quick-note-removal): the "Archived Notes"
                                section belongs to the Quick Note surfaces being
                                removed — leave functionally and visually as is
                                (two-tap trash confirm included). */}
                            <section>
                                <h3 className="text-2xs font-black uppercase tracking-widest text-slate-400 mb-3 px-2">Archived Notes</h3>
                                <div className="space-y-1">
                                    {documentState.notePages?.slice(0, 10).map(note => (
                                        <div key={note.id} className="group relative">
                                            <button
                                                onClick={() => {
                                                    setActiveNoteId(note.id);
                                                    setActiveView('details');
                                                    setShowHistory(false);
                                                }}
                                                className="w-full text-left p-3 pr-10 rounded-lg hover:bg-slate-50 dark:hover:bg-zinc-800/70 transition-colors duration-150 active:scale-[0.98]"
                                            >
                                                <div className="text-xs font-bold text-slate-700 dark:text-zinc-200 truncate">{note.title}</div>
                                                <div className="text-2xs text-slate-400 mt-0.5 line-clamp-1 opacity-60">{note.content}</div>
                                            </button>
                                            <button
                                                onClick={async (e) => {
                                                    e.stopPropagation();
                                                    const ok = await confirm({
                                                        title: 'Delete note?',
                                                        message: 'This note will be permanently removed.',
                                                        confirmLabel: 'Delete',
                                                        cancelLabel: 'Cancel',
                                                        danger: true,
                                                        context: note.title,
                                                    });
                                                    if (!ok) return;
                                                    deleteItem('notePages', note.id, note.title);
                                                }}
                                                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 text-slate-400 hover:text-red-500 transition-all z-20"
                                                title="Delete Note"
                                            >
                                                <TrashIcon className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    ))}
                                    {(!documentState.notePages || documentState.notePages.length === 0) && (
                                        <div className="text-2xs text-slate-400 italic px-2">No notes yet...</div>
                                    )}
                                </div>
                            </section>
                        </div>
                    </aside>

                <main
                    ref={chatScrollRef as any}
                    onScroll={handleChatScroll}
                    onClick={(e) => {
                        if (isMobile && showHistory) {
                            setShowHistory(false);
                            return;
                        }

                        const target = e.target as HTMLElement;
                        const taskEl = target.closest('.aloa-interactive-task');
                        if (taskEl) {
                            const taskTitle = taskEl.getAttribute('data-task-title');
                            if (taskTitle) {
                                // ─── Fix: Only open DraftPro for actual drafting tasks ──
                                // "Create a new task" should open the task modal, NOT DraftPro.
                                // Only "Draft" and "Prepare" are drafting actions.
                                // "Create" is too broad — it matches "Create a new task",
                                // "Create a contact", "Create a matter" etc.
                                const isDraftingAction = taskTitle.match(/^(Draft|Prepare)\b/i);
                                const isTaskCreation = taskTitle.match(/^Create.{0,5}(a )?(new )?task\b/i);
                                const isMatterCreation = taskTitle.match(/^Create.{0,5}(a )?(new )?matter\b/i);
                                const isContactCreation = taskTitle.match(/^Create.{0,5}(a )?(new )?contact\b/i);
                                const isEventCreation = taskTitle.match(/^Create.{0,5}(a )?(new )?(event|meeting|hearing)\b/i);

                                if (isDraftingAction) {
                                    // Draft/Prepare → open DraftPro
                                    // FIX: Pass draftPrompt so the editor actually triggers AI drafting.
                                    // Previously, draftPrompt was missing — the editor opened empty.
                                    const draftPrompt = `Draft a ${taskTitle}. Follow Nigerian law and applicable state civil procedure rules. Format as a professional legal document with proper headings, recitals, operative clauses, and signature blocks. Use placeholders in [SQUARE BRACKETS] for case-specific details like names, dates, addresses, and amounts that need to be filled in.`;
                                    openEditorRef.current(null, {
                                        draftTitle: taskTitle,
                                        draftPrompt,
                                        isCourtProcess: /quit|evict|notice|court|summons|claim|motion|petition/i.test(taskTitle),
                                        openedByAloa: true
                                    });
                                } else if (isTaskCreation) {
                                    // Create task → open task modal
                                    openModalRef.current('newTask', null, { openedByAloa: true });
                                } else if (isMatterCreation) {
                                    // Create matter → open matter modal
                                    openModalRef.current('newMatter', null, { openedByAloa: true });
                                } else if (isContactCreation) {
                                    // Create contact → open contact modal
                                    openModalRef.current('newContact', null, { openedByAloa: true });
                                } else if (isEventCreation) {
                                    // Create event → open event modal
                                    openModalRef.current('newEvent', null, { openedByAloa: true });
                                } else {
                                    // Everything else → ask ALOA
                                    setTextInput(`I want to ${taskTitle.toLowerCase()}`);
                                }
                            }
                        }
                    }}
                    className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-6 custom-scrollbar bg-white dark:bg-zinc-950 transition-all min-w-0`}
                >
                    {/* SCROLL CONTENT WRAPPER — observed by the ResizeObserver
                        (content growth = markdown/cards/streaming/attachments
                        finishing render, not just appended messages). Owns the
                        inter-block spacing that used to sit on <main>. */}
                    <div ref={contentWrapperRef} className="space-y-6">
                    {/* PHASE R: while the reactive history query is fetching,
                        show a quiet loading line instead of flashing the
                        greeting, then swapping it out for content. */}
                    {/* PHASE A residual (audit §12): the paginated window's
                        "Load earlier messages" affordance — visible only when
                        the newest window came back full (older rows may
                        exist). */}
                    {mayHaveOlderMessages && (
                        <div className="flex justify-center pb-2">
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={handleLoadEarlier}
                                aria-label="Load earlier messages"
                            >
                                Load earlier messages
                            </Button>
                        </div>
                    )}
                    {displayMessages.length === 0 && activeConversationId && serverHistory === undefined && (
                        <div className="flex items-center justify-center gap-2 py-6 text-slate-400 dark:text-zinc-500 text-xs font-semibold" role="status" aria-live="polite">
                            <span className="w-1.5 h-3.5 bg-primary-500 animate-pulse rounded-sm" />
                            Loading conversation…
                        </div>
                    )}
                    {displayMessages.length === 0 && !(activeConversationId && serverHistory === undefined) && (
                        <div className="flex flex-col items-center justify-center min-h-[50vh] text-left p-5 sm:p-6 w-full max-w-[380px] mx-auto">
                            {/* §2.2 (Round 24): the empty state is a greeting +
                                one-sentence capability line — the stacked icon,
                                name and subtitle are gone (the panel top row
                                already names ALOA). ALOA OVERHAUL (2026-12-21):
                                the greeting is compact and the suggestions
                                come from the ACTUAL workspace (hearings,
                                matters, tasks, injected entity) — never
                                fabricated stats. */}
                            <h3 className="text-base font-bold text-strong dark:text-white mb-0.5">
                                How can I help{currentUser?.name ? `, ${currentUser.name.split(' ')[0]}` : ''}?
                            </h3>
                            <p className="text-2xs text-muted max-w-[320px] leading-relaxed mb-1.5">
                                {isAtrium
                                    ? 'Portfolio, tenant and drafting support — grounded in your records.'
                                    : 'Drafting, research and matter support — grounded in your records.'}
                            </p>
                            {askNotice && (
                                <p className="text-3xs text-muted text-center max-w-[320px] mb-1" role="status">
                                    {askNotice}
                                </p>
                            )}

                            {/* ─── Proactive Insight Badges ──────────────────
                                These show system-generated alerts (deadline reminders,
                                anomaly detections, morning briefings). Same logic as
                                before — restyled on the Badge primitive's semantic
                                tones (danger / warning / info).

                                When clicked, they open an INSIGHT DETAIL PANEL
                                (not just injecting text into the chat). The panel
                                shows each insight with:
                                - Title and description
                                - How many days stale/overdue (for matters/tasks)
                                - "Go to Matter" / "Go to Task" action button
                                - "Dismiss" button to clear the insight */}
                            {proactiveInsights && proactiveInsights.length > 0 && (
                                <div className="mt-3 mb-1 flex flex-wrap gap-2 justify-center max-w-[320px]">
                                    {proactiveInsights.filter(i => i.severity === 'critical').length > 0 && (
                                        <Badge
                                            tone="danger"
                                            size="sm"
                                            role="button"
                                            tabIndex={0}
                                            aria-label={`${proactiveInsights.filter(i => i.severity === 'critical').length} urgent insights — view`}
                                            className="cursor-pointer touch-target rounded-full"
                                            onClick={() => setShowInsightPanel('critical')}
                                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowInsightPanel('critical'); } }}
                                        >
                                            <span className="w-1.5 h-1.5 rounded-full bg-current motion-safe:animate-pulse mr-1" />
                                            {proactiveInsights.filter(i => i.severity === 'critical').length} Urgent — View
                                        </Badge>
                                    )}
                                    {proactiveInsights.filter(i => i.severity === 'warning').length > 0 && (
                                        <Badge
                                            tone="warning"
                                            size="sm"
                                            role="button"
                                            tabIndex={0}
                                            aria-label={`${proactiveInsights.filter(i => i.severity === 'warning').length} items needing attention — view`}
                                            className="cursor-pointer touch-target rounded-full"
                                            onClick={() => setShowInsightPanel('warning')}
                                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowInsightPanel('warning'); } }}
                                        >
                                            <span className="w-1.5 h-1.5 rounded-full bg-current mr-1" />
                                            {proactiveInsights.filter(i => i.severity === 'warning').length} Attention — View
                                        </Badge>
                                    )}
                                    {proactiveInsights.filter(i => i.category === 'briefing').length > 0 && (
                                        <Badge
                                            tone="info"
                                            size="sm"
                                            role="button"
                                            tabIndex={0}
                                            aria-label="Morning briefing ready — ask for it"
                                            className="cursor-pointer touch-target rounded-full"
                                            onClick={() => setTextInput("Show me today's morning briefing")}
                                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTextInput("Show me today's morning briefing"); } }}
                                        >
                                            Briefing Ready
                                        </Badge>
                                    )}
                                </div>
                            )}

                            {/* ─── Context-aware suggestions (ALOA OVERHAUL 2026-12-21)
                                One compact list, kicker + headline, built from the
                                real workspace. Tapping only fills the composer —
                                it never sends. Four max; a drafting action is
                                always present so the screen is useful even with
                                no records. */}
                            <div className="mt-3 w-full space-y-1.5">
                                {askSuggestions.map(suggestion => (
                                    <button
                                        key={suggestion.key}
                                        onClick={() => setTextInput(suggestion.prompt)}
                                        className="w-full text-left bg-surface dark:bg-zinc-800/70 text-strong dark:text-zinc-300 rounded-lg hover:bg-primary-50 dark:hover:bg-primary-900/20 hover:text-primary-700 dark:hover:text-primary-300 transition-all duration-150 active:scale-[0.99] border border-hairline px-3 py-2 min-h-[44px] flex flex-col justify-center"
                                        aria-label={`Fill the composer: ${suggestion.prompt}`}
                                    >
                                        <span className="text-3xs font-bold uppercase tracking-widest text-primary-500 dark:text-primary-400">
                                            {suggestion.kicker}
                                        </span>
                                        <span className="text-2xs font-semibold leading-snug line-clamp-1">{suggestion.label}</span>
                                    </button>
                                ))}
                            </div>

                            {/* §2.2: the other two panes are discoverable from the
                                empty state — quiet text links, one line. */}
                            <div className="mt-4 flex items-center justify-center gap-4 text-2xs font-semibold">
                                {onOpenCapture ? (
                                    <button
                                        onClick={onOpenCapture}
                                        className="text-primary-600 dark:text-primary-400 hover:underline transition-colors touch-target"
                                    >
                                        Dictate with Vox
                                    </button>
                                ) : null}
                                {onOpenCourt ? (
                                    <button
                                        onClick={onOpenCourt}
                                        className="text-muted hover:text-strong hover:underline transition-colors touch-target"
                                    >
                                        Open Court Mode
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    )}

                    {/* Message loop — shared MessageThread (variant 'ai', EMBEDDED
                        mode: AloaChat keeps its own scroll architecture —
                        scroll-to-top, jump-to-bottom, distance tracking —
                        while alignment, day dividers and the bubble frame
                        come from the shared component. All specialized AI
                        content (markdown, streaming cursor, interactive
                        forms, jurisdiction cards, action cards, per-message
                        actions) rides the renderBubbleContent slot; the PII
                        shield rides renderAboveBubble. This is what makes
                        ALOA and Research feel like ONE assistant product:
                        same thread surface, two intelligence modes. */}
                    {(() => {
                        // Attachments render inside the slot content below
                        // (AloaChat's exact grid), so they are stripped from
                        // the unified payload to avoid double rendering.
                        const unifiedAloa = displayMessages.map(m => {
                            const u = normalizeAloaMessage(m);
                            u.attachments = [];
                            return u;
                        });
                        return (
                            <>
                            {/* ── AI TRUST SIGNALS (Item 3) ── per-session disclaimer banner.
                                Shows once per browser session (sessionStorage), then stays
                                quiet — the non-dismissible Review Required header on every
                                AI bubble carries the standing warning from then on. */}
                            <AiDisclaimerBanner assistantName={getAssistantName(isProperty)} />
                            <MessageThread
                                embedded
                                variant="ai"
                                threadKey={activeConversationId || '__new__'}
                                messages={unifiedAloa}
                                innerClassName="w-full"
                                showAvatars={false}
                                emptyState={null}
                                bubbleClassName={(m) => {
                                    const msg = m.raw;
                                    // R28 — MODERN AI-CHAT REGISTER: the assistant speaks in
                                    // FLAT full-width blocks (ChatGPT/Claude/Gemini pattern)
                                    // — no bubble card, no border, no shadow; the user keeps
                                    // their raised bubble. Trust chrome (review header,
                                    // confidence chip) rides above the flat block.
                                    if (msg.role === 'user') return 'px-4 py-3 rounded-2xl rounded-tr-md text-sm leading-relaxed break-words shadow-sm bg-primary-600 text-white';
                                    if (msg.isError) return 'px-4 py-3 rounded-2xl text-sm leading-relaxed break-words bg-red-50/80 dark:bg-red-900/10 text-red-700 dark:text-red-300 border border-red-100 dark:border-red-900/30';
                                    return 'px-1 py-2 text-sm leading-relaxed break-words bg-transparent';
                                }}
                                renderAboveBubble={(m) => {
                                    // ── AI TRUST SIGNALS (Item 3, 2026-12-23
                                    // proportionate presentation) ── the trust
                                    // CONTRACT is unchanged (every AI output is
                                    // review-required; confidence is a labelled
                                    // heuristic; unverified citations stay
                                    // marked at the citation). What changed is
                                    // PROPORTION: formal legal documents, court
                                    // processes and interactive tool forms keep
                                    // the prominent Review Required header;
                                    // ordinary conversational answers carry one
                                    // quiet metadata row instead of a red
                                    // banner on every reply; error cards render
                                    // nothing here (the card explains itself —
                                    // never stack a generic warning above it).
                                    // User messages keep the PII shield.
                                    const raw = m.raw as any;
                                    const presentation = m.isMe ? 'none' : trustPresentationFor(raw);
                                    if (presentation !== 'none') {
                                        const { confidence } = trustForMessage(raw);
                                        // ── ROUND 55 (mode-routing diagnostics): the
                                        // reply discloses the model that actually
                                        // served it — and marks a provider FALLBACK
                                        // (the owner's "doesn't silently fall back
                                        // without clear reason" report).
                                        const usedModel = String(raw.modelUsed || '').trim();
                                        const requestedTier = String(raw.modelRequested || '');
                                        const TIER_PRIMARY: Record<string, string> = {
                                            auto: AI_CONFIG.gemini.defaultModel,
                                            flash: AI_CONFIG.gemini.flashModel || AI_CONFIG.gemini.defaultModel,
                                            pro: AI_CONFIG.gemini.proModel,
                                            research: AI_CONFIG.gemini.researchModel || AI_CONFIG.gemini.proModel,
                                        };
                                        const primary = TIER_PRIMARY[requestedTier] || AI_CONFIG.gemini.defaultModel;
                                        const fellBack = Boolean(usedModel) && requestedTier
                                            && !usedModel.toLowerCase().includes(primary.toLowerCase())
                                            && !usedModel.toLowerCase().includes('auto');
                                        const modelChip = usedModel ? (
                                            <span
                                                className={`text-2xs font-bold px-1.5 py-0.5 rounded-full border ${
                                                    fellBack
                                                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/40'
                                                        : 'bg-slate-500/10 text-slate-500 dark:text-zinc-400 border-slate-300 dark:border-zinc-700'
                                                }`}
                                                title={fellBack
                                                    ? `${requestedTier} requested, but the provider served ${usedModel} — the tier's model was unavailable and the ladder retried with a lighter model.`
                                                    : `Served by ${usedModel}`}
                                            >
                                                {fellBack ? '⚠ fallback · ' : 'via '}{usedModel.replace(/ \(Proxy\)$/, '')}
                                            </span>
                                        ) : null;
                                        if (presentation === 'full') {
                                            return (
                                                <div className="flex flex-col gap-1 mb-1.5 max-w-full">
                                                    <ReviewRequiredHeader />
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <ConfidenceChip assessment={confidence} />
                                                        {modelChip}
                                                    </div>
                                                </div>
                                            );
                                        }
                                        // 'compact' — ordinary answers: one quiet
                                        // metadata row; the full explanation lives
                                        // in the tooltips (detail on demand, no
                                        // full-width warning above every reply).
                                        return (
                                            <div
                                                className="flex items-center gap-1.5 flex-wrap mb-1 max-w-full"
                                                role="note"
                                                aria-label={`AI-generated output — review required before relying on it. Confidence ${confidence.level} (heuristic, not a verification).`}
                                            >
                                                <span
                                                    className="inline-flex items-center gap-1 text-3xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 whitespace-nowrap"
                                                    title={REVIEW_REQUIRED_HINT}
                                                >
                                                    <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9.303 3.376c.866 1.5-.217 3.374-1.948 3.374H3.645c-1.73 0-2.813-1.874-1.948-3.374L10.05 3.378c.866-1.5 3.032-1.5 3.898 0l7.355 13.248zM12 15.75h.007v.008H12v-.008z" />
                                                    </svg>
                                                    AI · review required
                                                </span>
                                                <ConfidenceChip assessment={confidence} />
                                                {modelChip}
                                            </div>
                                        );
                                    }
                                    return (m.isMe && (m.raw as any).piiResult) ? (
                                        <PIIShieldBadge result={(m.raw as any).piiResult} attachmentsTransmitted={!!(m.raw as any).attachmentsTransmitted} />
                                    ) : null;
                                }}
                                renderBubbleContent={(m) => {
                                    const msg = m.raw;
                                    const idx = displayMessages.findIndex(x => x.id === msg.id);
                                    return (
                                        <>

                                    {msg.content && (() => {
                                        // ── STRUCTURED RESPONSE GUARD (interaction round B) ──
                                        // Model text is parsed and validated BEFORE rendering:
                                        // fenced/bare JSON, arrays and internal metadata are
                                        // hidden (including a HALF-STREAMED ```json block, whose
                                        // unterminated tail is suppressed live and disappears
                                        // entirely once the turn finalises), and a packet-shaped
                                        // payload is lifted out into a real Document Packet card.
                                        // Ordinary prose — even prose full of braces, statutes
                                        // and [BRACKETED PLACEHOLDERS] — is never touched.
                                        const safeContent = msg.role === 'model'
                                            ? stripStructuredPayloads(String(msg.content)).text
                                            : String(msg.content);
                                        // ── Unverified citation markers (Item 3) ──
                                        // [n] markers with no source entry get a warning sup in the rendered HTML.
                                        const { unverified } = trustForMessage(msg);
                                        const baseHtml = parseAloaMarkdown(formatNairaInText(safeContent));
                                        const html = msg.role === 'model'
                                            ? markUnverifiedCitationsInHtml(baseHtml, unverified)
                                            : baseHtml;
                                        return (
                                            <>
                                            <div
                                            className="prose prose-sm dark:prose-invert max-w-none prose-p:my-1.5 prose-headings:mb-2"
                                            dangerouslySetInnerHTML={{ __html: html }}
                                            onCopy={handleCleanCopy}
                                            onClick={(e) => {
                                                // ─── Inline Action Pill Handler ──────────────
                                                // Intercepts clicks on .aloa-inline-action-pill
                                                // buttons and triggers context-aware document
                                                // GENERATION (not just loading text) in DraftPro.
                                                // The specific list item's content is passed as
                                                // a prompt so the AI generates a full legal draft.
                                                const target = e.target as HTMLElement;
                                                const pill = target.closest('.aloa-inline-action-pill') as HTMLElement;
                                                if (pill) {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    const draftContent = pill.getAttribute('data-draft-content') || '';
                                                    if (draftContent) {
                                                        handleInlineDraftGenerate(draftContent, (msg as any).citations);
                                                    }
                                                }
                                            }}
                                        />
                                            {msg.role === 'model' && (
                                                <UnverifiedCitationLegend count={unverified.length} />
                                            )}
                                            </>
                                        );
                                    })()}
                                    {(() => {
                                        /* A packet the model wrote as JSON instead of calling the
                                           plan tool: validated through normalizePacketArgs and
                                           rendered with the SAME drafting handlers as a
                                           tool-produced card (per-document Draft + Draft all). */
                                        const extracted = msg.role === 'model' && !msg.toolAction
                                            ? extractDocumentPacketPayload(String(msg.content))
                                            : null;
                                        if (!extracted) return null;
                                        return (
                                            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800">
                                                <DocumentPacketCard
                                                    packet={extracted.packet}
                                                    onDraftDoc={handlePacketDraft}
                                                    onPreDraftDoc={preDraftPacketDoc}
                                                    onRetryDoc={handleRetryPacketDoc}
                                                    onOpenReadyDocs={handleOpenReadyDocs}
                                                    onCancelJob={() => handleCancelPacketJob(extracted.packet)}
                                                    onDraftAllComplete={(s) => { invalidatePacketStatusCache(extracted.packet); handlePacketDraftAllComplete(s); }}
                                                    initialStatuses={getPacketInitialStatuses(extracted.packet)}
                                                    saveBundle={(matterState?.matters?.length ?? 0) > 0 ? {
                                                        matters: (matterState.matters || []).map((m: any) => ({ id: m.id, title: m.title, status: m.status })),
                                                        onSave: (matterId: string) => handleSaveBundleForMessage(msg, matterId),
                                                        busy: bundleSaveBusy,
                                                        error: bundleSaveError,
                                                    } : undefined}
                                                />
                                            </div>
                                        );
                                    })()}
                                    {/* ── 2026-11-20 (owner spec): 1-tap Retry on
                                        error cards. A user must NEVER face a
                                        silent failed turn — the card carries
                                        the failed turn's prompt and one tap
                                        re-sends it. Always visible (error
                                        recovery must not hide behind hover). */}
                                    {msg.isError && (msg as any).retryPrompt && !isLoading && (
                                        <Button
                                            variant="ghost"
                                            onClick={() => {
                                                // PHASE R: the retry REUSES the failed turn — same
                                                // message id, same server row (patched back to
                                                // streaming). No new user message is appended and
                                                // no duplicate question is saved (the old flow re-sent
                                                // the prompt as a brand-new turn, duplicating the
                                                // question in history).
                                                const promptToRetry = (msg as any).retryPrompt as string;
                                                setTimeout(() => { handleSend(promptToRetry, { isRetry: true, retryOfMessageId: msg.id }); }, 50);
                                            }}
                                            className="mt-2 rounded-md bg-white dark:bg-zinc-800 border border-red-200 dark:border-red-900/40 px-2.5 py-1 text-xs font-semibold text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                                        >
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                            </svg>
                                            Retry
                                        </Button>
                                    )}
                                    {/* Attachment thumbnails/files */}
                                    {msg.attachments && msg.attachments.length > 0 && (
                                        <div className="grid grid-cols-2 gap-2 mt-2">
                                            {msg.attachments.map((storageId: string, idx: number) => {
                                                const fileName = msg.attachmentNames?.[idx] || `File ${idx + 1}`;
                                                const isImage = /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(fileName);
                                                const convexFileUrl = `${convexUrlFromEnv()}/api/storage/${storageId}`;
                                                if (isImage) {
                                                    return (
                                                        <a key={storageId + idx} href={convexFileUrl} target="_blank" rel="noopener noreferrer" className="block rounded-lg overflow-hidden border border-slate-200 dark:border-zinc-700">
                                                            <img src={convexFileUrl} alt={fileName} className="w-full h-24 object-cover" />
                                                        </a>
                                                    );
                                                }
                                                return (
                                                    <a key={storageId + idx} href={convexFileUrl} target="_blank" rel="noopener noreferrer" className={`rounded-lg flex items-center gap-2 px-2.5 py-2 ${msg.role === 'user' ? 'bg-primary-500/30' : 'bg-slate-100 dark:bg-zinc-700'} hover:opacity-80 transition-opacity`}>
                                                        <svg className="w-4 h-4 flex-shrink-0 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                                            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                                                        </svg>
                                                        <span className="text-xs truncate flex-1 text-slate-600 dark:text-zinc-300">{fileName}</span>
                                                    </a>
                                                );
                                            })}
                                        </div>
                                    )}
                                    {/* Streaming cursor — shows blinking cursor when AI is actively writing this message */}
                                    {isLoading && msg.role === 'model' && idx === displayMessages.length - 1 && !msg.content && (
                                        <div className="flex items-center gap-1 py-1">
                                            <span className="w-2 h-4 bg-primary-500 animate-pulse rounded-sm" />
                                            {(msg as any)._pendingElsewhere && (
                                                <span className="text-2xs font-semibold text-slate-400 dark:text-zinc-500">ALOA is generating this response…</span>
                                            )}
                                            {pendingQueueCount > 1 && (
                                                <span className="text-2xs font-semibold text-slate-400 dark:text-zinc-500">
                                                    {pendingQueueCount - 1} message{pendingQueueCount > 2 ? 's' : ''} queued
                                                </span>
                                            )}
                                        </div>
                                    )}
                                    {isLoading && msg.role === 'model' && idx === displayMessages.length - 1 && msg.content && (
                                        <span className="inline-block w-1.5 h-4 bg-primary-500 animate-pulse rounded-sm align-text-bottom ml-0.5" />
                                    )}
                                    {msg.interactiveForm && (
                                        <DynamicChatForm
                                            schema={msg.interactiveForm}
                                            onSubmit={(values) => handleFormSubmit(msg.interactiveForm!.formId, values)}
                                        />
                                    )}

                                    {/* ─── Jurisdictional Analysis (for draft actions) ───
                                        Now uses the concise JurisdictionCard with 3-pillar layout:
                                        Applicable Law, Competent Forum, Filing/Practice Key.
                                        Replaces the old verbose JurisdictionReasoning component. */}
                                    {msg.toolAction?.jurisdictionAnalysis && (
                                        <JurisdictionCard
                                            governingLaw={msg.toolAction.jurisdictionAnalysis.governingLaw || 'Verify applicable statutes with counsel.'}
                                            forum={msg.toolAction.jurisdictionAnalysis.forum || msg.toolAction.jurisdictionAnalysis.court}
                                            filingKey={msg.toolAction.jurisdictionAnalysis.filingKey || 'Consult procedural rules for filing requirements.'}
                                            court={msg.toolAction.jurisdictionAnalysis.court}
                                            jurisdiction={msg.toolAction.jurisdictionAnalysis.jurisdiction}
                                            reasoning={msg.toolAction.jurisdictionAnalysis.reasoning}
                                            warning={msg.toolAction.jurisdictionAnalysis.warning}
                                        />
                                    )}

                                    {/* ─── DOCUMENT PACKET CARD (Task 69) ───────
                                        Renders the itemised packet plan with
                                        per-document Draft buttons and a
                                        Draft-all button. Handled BEFORE the
                                        generic ActionCard so packets get the
                                        dedicated UI. */}
                                    {msg.toolAction?.type === 'document_packet' && msg.toolAction.packet && (
                                        <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800">
                                            <DocumentPacketCard
                                                packet={msg.toolAction.packet}
                                                onDraftDoc={handlePacketDraft}
                                                onPreDraftDoc={preDraftPacketDoc}
                                                onRetryDoc={handleRetryPacketDoc}
                                                onOpenReadyDocs={handleOpenReadyDocs}
                                                onCancelJob={() => handleCancelPacketJob(msg.toolAction.packet)}
                                                onDraftAllComplete={(s) => { invalidatePacketStatusCache(msg.toolAction.packet); handlePacketDraftAllComplete(s); }}
                                                initialStatuses={getPacketInitialStatuses(msg.toolAction.packet)}
                                                bundleSavedId={msg.toolAction.bundleId ?? null}
                                                onOpenWorkflow={() => setWorkflowBundleId(msg.toolAction.bundleId!)}
                                                saveBundle={!msg.toolAction.bundleId && (matterState?.matters?.length ?? 0) > 0 ? {
                                                    matters: (matterState.matters || []).map((m: any) => ({ id: m.id, title: m.title, status: m.status })),
                                                    onSave: (matterId: string) => handleSaveBundleForMessage(msg, matterId),
                                                    busy: bundleSaveBusy,
                                                    error: bundleSaveError,
                                                } : undefined}
                                            />
                                            {msg.toolAction.bundleId && workflowBundleId === msg.toolAction.bundleId && (
                                                <BundleWorkflowPanel
                                                    bundleId={msg.toolAction.bundleId}
                                                    sessionToken={(bearerToken ?? undefined) || undefined}
                                                    userEmail={currentUser?.email || undefined}
                                                    onClose={() => setWorkflowBundleId(null)}
                                                    onSelectBundle={(bid: string) => setWorkflowBundleId(bid)}
                                                />
                                            )}
                                        </div>
                                    )}

                                    {/* ─── ROUND G (§3): MAJOR QUICK-ACTION CONFIRMATION CARD ──
                                        delete_item (any target) and update_status/archive on
                                        properties never auto-execute — this card holds them
                                        until the user clicks Confirm. Handled BEFORE the
                                        generic ActionCard so confirmations get the dedicated
                                        two-button UI. */}
                                    {msg.toolAction?.type === 'confirmQuickAction' && msg.toolAction.quickAction && (
                                        <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800">
                                            <QuickActionConfirmCard
                                                proposal={msg.toolAction.quickAction}
                                                description={msg.toolAction.description || describeQuickAction(msg.toolAction.quickAction.action, msg.toolAction.quickAction.targetType, msg.toolAction.quickAction.value, msg.toolAction.quickAction.targetId)}
                                                confirmLabel={msg.toolAction.confirmLabel || confirmButtonLabel(msg.toolAction.quickAction.action)}
                                                status={msg.toolAction.isCompleted ? 'done' : msg.toolAction.declined ? 'declined' : 'pending'}
                                                error={msg.toolAction.error}
                                                onConfirm={() => executeConfirmedQuickAction(msg.id, msg.toolAction.quickAction)}
                                                onCancel={() => declineQuickAction(msg.id)}
                                            />
                                        </div>
                                    )}

                                    {(() => {
                                        // ─── PHANTOM-ACTION GATE (owner directive §4.1) ───
                                        // A system action card renders ONLY when the action
                                        // represents a real, completed operation: a valid
                                        // action type, a completed status, usable payload
                                        // results, a persisted entity where one is claimed,
                                        // and a concrete (non-generic) label. Rejected
                                        // actions render NOTHING — no "System Action
                                        // Available" header over thin air, no generic
                                        // "Open Item" fallback.
                                        const ta = msg.toolAction;
                                        if (!ta || ta.type === 'document_packet' || ta.type === 'confirmQuickAction') return null;
                                        const verdict = validateSystemAction({
                                            type: ta.type,
                                            actionName: ta.modalType || ta.type,
                                            label: ta.label,
                                            // Stored toolAction cards are only produced by
                                            // COMPLETED tool executions (declined/pending
                                            // quick actions render via QuickActionConfirmCard
                                            // above); anything explicitly not completed is a
                                            // pending operation and gets no action card.
                                            status: ta.isCompleted === false ? 'pending' : 'completed',
                                            resultCount: Array.isArray(ta.results) ? ta.results.length : (ta.type === 'web_search' ? 0 : undefined),
                                            payloadCount: ta.type === 'analysis'
                                                ? (ta.context ? 1 : 0)
                                                : ta.type === 'jurisdictionAnalysis'
                                                    ? (ta.jurisdictionAnalysis ? 1 : 0)
                                                    : undefined,
                                            entity: ta.type === 'draft'
                                                ? { id: ta.config?.__draftKey || ta.config?.draftKey || ta.context?.draftKey, exists: ta.config ? true : undefined }
                                                : ta.completedResult
                                                    ? { id: ta.completedResult.id, type: ta.completedResult.type, title: ta.completedResult.title, exists: true }
                                                    : undefined,
                                        });
                                        if (!verdict.valid) {
                                            console.warn('[ALOA][actionGate] Suppressed phantom action card:', (verdict as any).reason, ta?.type);
                                            return null;
                                        }
                                        return (
                                            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800">
                                                <ActionCard
                                                    actionName={ta.modalType || ta.type || 'action'}
                                                    args={{ context: ta.context }}
                                                    onExecute={() => executeStoredAction(ta)}
                                                    insights={ta.insights}
                                                    isLastMessage={idx === displayMessages.length - 1}
                                                    completedResult={msg.completedResult}
                                                    customLabel={ta.label}
                                                />
                                            </div>
                                        );
                                    })()}

                                    {/* Action buttons row — hover-only on desktop, tap-to-reveal on touch.
                                        Copy AND Save are hidden for messages that have a toolAction
                                        (the output is a structured document opened in DraftPro or a
                                        modal — not copyable/saveable text). Edit remains for user messages.
                                        "Draft in DraftPro" appears when the AI's response contains a
                                        formal document/letter — letting the user send it to DraftPro
                                        for proper editing with formatting preserved. */}
                                    <div className={`flex gap-0.5 mt-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity duration-200 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                                        {!msg.toolAction && (
                                            <button
                                                onClick={() => handleCopyMessage(msg.id, msg.content || '')}
                                                className={`${copiedMessageId === msg.id ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400' : 'bg-slate-100 dark:bg-zinc-700 text-slate-400 hover:text-primary-600'} rounded-md px-1.5 py-0.5 text-3xs font-bold transition-all flex items-center gap-0.5`}
                                                title="Copy text"
                                            >
                                                {copiedMessageId === msg.id ? (
                                                    <>
                                                        <CheckIcon className="w-2.5 h-2.5" />
                                                        Copied
                                                </>
                                            ) : (
                                                <>
                                                    <ClipboardIcon className="w-2.5 h-2.5" />
                                                    Copy
                                                </>
                                            )}
                                        </button>
                                        )}

                                        {/* ─── R28 — Regenerate ──────────────────────────
                                            Modern AI-chat affordance: on the LAST model
                                            message only — drops the turn and re-sends the
                                            same prompt so ALOA takes another pass. */}
                                        {msg.role === 'model' && !msg.isError && !msg.toolAction &&
                                         idx === displayMessages.length - 1 && !isLoading && (msg.content || '').trim().length > 0 && (
                                            <Button
                                                variant="bare"
                                                onClick={() => handleRegenerate(msg.id)}
                                                className="bg-slate-100 dark:bg-zinc-700 text-slate-400 hover:text-primary-600 rounded-md px-1.5 py-0.5 text-3xs font-bold transition-all flex items-center gap-0.5"
                                                title="Regenerate this response"
                                            >
                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                                </svg>
                                                Regenerate
                                            </Button>
                                        )}

                                        {/* ─── Draft in DraftPro ──────────────────────────
                                            Shows when:
                                            1. The message is from the AI (role === 'model')
                                            2. The message has NO toolAction (not already a draft)
                                            3. The message is NOT an error
                                            4. The message has content (any non-empty content)

                                            Previously this was gated by isFormalDocument() which
                                            hid the button for most responses. Now it shows for
                                            ALL AI responses so the user can always send content
                                            to DraftPro for editing. */}
                                        {msg.role === 'model' && !msg.isError && !msg.toolAction && msg.content && msg.content.trim().length > 50 && !msg.content.trim().match(/^(yes|no|ok|sure|done|thanks|thank you|got it|understood|certainly|of course)[.!]?$/i) && (
                                            <button
                                                onClick={() => handleDraftInDraftPro(msg.content || '', (msg as any).citations)}
                                                className="bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 hover:bg-primary-200 dark:hover:bg-primary-900/60 rounded-md px-2 py-0.5 text-3xs font-bold transition-all flex items-center gap-0.5 border border-primary-300 dark:border-primary-700"
                                                title="Send this document to DraftPro for proper editing"
                                            >
                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                                </svg>
                                                Draft in DraftPro
                                            </button>
                                        )}

                                        {msg.role === 'user' && (
                                            <button
                                                onClick={() => {
                                                    setTextInput(msg.content || '');
                                                    // PHASE R: durable truncation — the superseded turn's
                                                    // server rows are deleted, not just hidden optimistically.
                                                    const msgIdx = displayMessages.findIndex(m => m.id === msg.id);
                                                    if (msgIdx >= 0) {
                                                        const truncatedIds = displayMessages.slice(msgIdx).map(m => m.id);
                                                        if (activeConversationId && truncatedIds.length > 0) {
                                                            truncateAloaMessagesMutation({
                                                                conversationId: activeConversationId,
                                                                sessionToken: (bearerToken ?? undefined) || undefined,
                                                                userId: currentUser?.id,
                                                                messageIds: truncatedIds,
                                                            }).catch((e: any) => console.warn('[ALOA] truncate (edit-resend) failed:', e?.message || e));
                                                        }
                                                        setMessages(prev => prev.slice(0, msgIdx));
                                                    }
                                                    setTimeout(() => {
                                                        const input = document.querySelector('input[data-lpignore="true"]') as HTMLInputElement;
                                                        input?.focus();
                                                    }, 100);
                                                }}
                                                className="bg-slate-100 dark:bg-zinc-700 text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 rounded-md px-1.5 py-0.5 text-3xs font-bold transition-all flex items-center gap-0.5"
                                                title="Edit & resend"
                                            >
                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z" />
                                                </svg>
                                                Edit
                                            </button>
                                        )}

                                        {/* Save to Notes — hidden for toolAction messages (drafts/modals) */}
                                        {msg.role === 'model' && !msg.isError && !msg.toolAction && (
                                            <button
                                                onClick={() => handleSaveMessage(msg.content || '')}
                                                className="bg-slate-100 dark:bg-zinc-700 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 rounded-md px-1.5 py-0.5 text-3xs font-bold transition-all flex items-center gap-0.5"
                                                title="Save to Notes"
                                            >
                                                <BookmarkIcon className="w-2.5 h-2.5" />
                                                Save
                                            </button>
                                        )}

                                        {/* Send to Research — ADR-0007: every
                                            user message carries the affordance
                                            (attachments → docs as sources; plain
                                            text → the message as the source). */}
                                        {msg.role === 'user' && (
                                            <button
                                                onClick={() => handleSendToResearch(msg)}
                                                className="bg-slate-100 dark:bg-zinc-700 text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 rounded-md px-1.5 py-0.5 text-3xs font-bold transition-all duration-150 active:scale-[0.98] flex items-center gap-0.5"
                                                title="Send to Research Studio for deeper analysis"
                                            >
                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
                                                </svg>
                                                Research
                                            </button>
                                        )}
                                    </div>
                                        </>
                                    );
                                }}
                            />
                            </>
                        );
                    })()}

                    {/* ─── Web Fetch Results Panel (like expandable search panels) ──
                        Shows the URLs ALOA has fetched and read, with titles
                        and snippets. Collapsible via the chevron toggle —
                        NOT dismissable (results persist so the user can
                        still "Push to Research" after the response completes). */}
                    {webFetchResults && webFetchResults.length > 0 && (
                        <div className="mx-auto max-w-md mb-4">
                            <div className="bg-slate-50 dark:bg-zinc-800/50 rounded-lg border border-slate-200 dark:border-zinc-700 overflow-hidden">
                                <div className="flex items-center justify-between px-3 py-2 bg-slate-100 dark:bg-zinc-800 border-b border-slate-200 dark:border-zinc-700">
                                    <button
                                        onClick={() => setWebResultsCollapsed(!webResultsCollapsed)}
                                        className="flex items-center gap-2 hover:text-slate-900 dark:hover:text-white transition-colors"
                                        title={webResultsCollapsed ? 'Expand web results' : 'Collapse web results'}
                                    >
                                        {/* Chevron icon — rotates up/down */}
                                        <svg className={`w-3 h-3 text-slate-500 transition-transform ${webResultsCollapsed ? '' : 'rotate-180'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                                        </svg>
                                        <svg className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                                        </svg>
                                        <span className="text-2xs font-bold text-slate-700 dark:text-zinc-200">
                                            {webFetchResults.length} web result{webFetchResults.length > 1 ? 's' : ''} {isLoading && '· reading…'}
                                        </span>
                                    </button>
                                    <div className="flex items-center gap-1.5">
                                        {/* ─── Push to Research button ──────────────────
                                            Always available (even when collapsed) so the
                                            user can push sources without expanding. */}
                                        {!isLoading && webFetchResults.some(r => r.success) && (
                                            <button
                                                onClick={handlePushWebResultsToResearch}
                                                className="flex items-center gap-1 px-2 py-0.5 bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 hover:bg-primary-200 dark:hover:bg-primary-900/60 rounded-md text-3xs font-bold transition-all duration-150 active:scale-[0.98] border border-primary-200 dark:border-primary-800/50"
                                                title="Push these web sources to a new Research notebook"
                                            >
                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
                                                </svg>
                                                Push to Research
                                            </button>
                                        )}
                                    </div>
                                </div>
                                {/* Results list — hidden when collapsed */}
                                {!webResultsCollapsed && (
                                <div className="max-h-48 overflow-y-auto custom-scrollbar">
                                    {webFetchResults.map((r, i) => (
                                        <a
                                            key={i}
                                            href={r.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="flex items-start gap-2 px-3 py-2 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors border-b border-slate-100 dark:border-zinc-700/50 last:border-0"
                                        >
                                            <div className={`flex-shrink-0 w-4 h-4 rounded-full flex items-center justify-center mt-0.5 ${r.success ? 'bg-emerald-100 dark:bg-emerald-900/40' : 'bg-red-100 dark:bg-red-900/40'}`}>
                                                {r.success ? (
                                                    <svg className="w-2.5 h-2.5 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                                    </svg>
                                                ) : (
                                                    <svg className="w-2.5 h-2.5 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                                    </svg>
                                                )}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="text-2xs font-semibold text-slate-800 dark:text-zinc-200 truncate">{r.title}</p>
                                                <p className="text-3xs text-slate-500 dark:text-zinc-500 truncate">{r.url}</p>
                                                {r.snippet && (
                                                    <p className="text-2xs text-slate-500 dark:text-zinc-400 line-clamp-2 mt-0.5">{r.snippet}</p>
                                                )}
                                            </div>
                                        </a>
                                    ))}
                                </div>
                                )}
                            </div>
                        </div>
                    )}

                    {isLoading && activity && (
                        <div
                            className="flex items-center gap-2.5 px-3 py-2 mx-2 rounded-lg bg-primary-50/50 dark:bg-primary-900/10 border border-primary-100 dark:border-primary-900/20"
                            role="status"
                            aria-live="polite"
                            aria-atomic="true"
                            aria-label={`ALOA is ${activity.label.replace(/…$/, '')}`}
                        >
                            <div className="flex gap-1 flex-shrink-0" aria-hidden="true">
                                <span className="w-1.5 h-1.5 rounded-full bg-primary-500 motion-safe:animate-bounce" style={{ animationDelay: '0ms' }} />
                                <span className="w-1.5 h-1.5 rounded-full bg-primary-500 motion-safe:animate-bounce" style={{ animationDelay: '150ms' }} />
                                <span className="w-1.5 h-1.5 rounded-full bg-primary-500 motion-safe:animate-bounce" style={{ animationDelay: '300ms' }} />
                            </div>
                            {/* ─── INLINE AGENT/SKILL ICONS (§7.1) ─────────────
                                Tiny icons for the agents/skills ACTUALLY activated
                                this turn, between the dots and the stage text.
                                Deduped through the icon contract, capped at 4,
                                h-3.5 shrink-0 — the row height and the single
                                line are unchanged. */}
                            {turnTelemetryIcons.length > 0 && (
                                <div className="flex items-center gap-1 flex-shrink-0" aria-hidden="true">
                                    {turnTelemetryIcons.map((key) => {
                                        const IconCmp = TELEMETRY_ICON_COMPONENTS[key];
                                        return IconCmp ? (
                                            <span key={key} title={key} className="text-primary-400 dark:text-primary-400/80 flex-shrink-0">
                                                <IconCmp className="w-3.5 h-3.5" />
                                            </span>
                                        ) : null;
                                    })}
                                </div>
                            )}
                            <div className="flex-1 min-w-0">
                                <p className="text-2xs font-medium text-primary-700 dark:text-primary-300 truncate">{activity.label}</p>
                                {recentActivity.length > 0 && (
                                    <p className="text-3xs text-primary-500/80 dark:text-primary-400/70 truncate" aria-hidden="true">
                                        {recentActivity.slice(0, 3).map(a => a.label.replace(/…$/, '')).join(' · ')}
                                    </p>
                                )}
                            </div>
                            {reasoningTime > 0 && (
                                <span className="text-2xs font-mono text-primary-500 dark:text-primary-400 tabular-nums flex-shrink-0">
                                    {reasoningTime < 60 ? `${reasoningTime}s` : `${Math.floor(reasoningTime / 60)}m ${reasoningTime % 60}s`}
                                </span>
                            )}
                            {/* ─── Stop Request (Kill Switch) ───────────────
                                Visible whenever ALOA is loading. Clicking
                                aborts the current request instantly. */}
                            <button
                                onClick={handleStopRequest}
                                className="flex items-center gap-1 px-2 py-1 bg-red-500 hover:bg-red-600 text-white rounded-md text-2xs font-bold transition-all duration-150 active:scale-[0.98] flex-shrink-0"
                                title="Cancel request"
                            >
                                <svg className="w-2.5 h-2.5" fill="currentColor" viewBox="0 0 24 24">
                                    <rect x="6" y="6" width="12" height="12" rx="2" />
                                </svg>
                                Stop
                            </button>
                        </div>
                    )}
                    <div ref={messagesEndRef} />
                    </div>
                </main>

                {/* ─── Insight Detail Panel ────────────────────────────────
                    When the user clicks a proactive insight badge, this panel
                    slides in from the right showing each insight with:
                    - Title and body description
                    - Entity type (Matter, Task, Event)
                    - "Go to Matter/Task" action button that navigates directly
                    - "Dismiss" button to clear the insight
                    - "Ask ALOA" button to get AI help with the insight */}
                {showInsightPanel && proactiveInsights && (
                    <div className={`absolute inset-0 ${Z_CLASS.panelRaise} bg-black/20`} onClick={() => setShowInsightPanel(null)}>
                        <div
                            className="absolute top-0 right-0 h-full w-full max-w-md bg-white dark:bg-zinc-900 border-l border-slate-200 dark:border-zinc-800 flex flex-col animate-in slide-in-from-right duration-200"
                            onClick={e => e.stopPropagation()}
                        >
                            {/* Header */}
                            <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-zinc-800">
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                    {showInsightPanel === 'critical' ? (
                                        <><span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> Urgent Alerts</>
                                    ) : (
                                        <><span className="w-2 h-2 rounded-full bg-amber-500" /> ALOA's Attention</>
                                    )}
                                </h3>
                                <button
                                    onClick={() => setShowInsightPanel(null)}
                                    className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800"
                                >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>

                            {/* Insight cards */}
                            <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
                                {proactiveInsights
                                    .filter(i => i.severity === showInsightPanel)
                                    .map((insight: any) => {
                                        // Extract days from the body text (e.g., "14 days" or "3 hour(s)")
                                        const daysMatch = insight.body?.match(/(\d+)\s+day/);
                                        const hoursMatch = insight.body?.match(/(\d+)\s+hour/);
                                        const timeText = daysMatch ? `${daysMatch[1]} days stale` : hoursMatch ? `${hoursMatch[1]} hours left` : '';

                                        // Determine the navigation target
                                        const navTarget = insight.entityType === 'matter' ? 'matterDetail'
                                            : insight.entityType === 'task' ? 'tasks'
                                            : insight.entityType === 'event' ? 'calendar'
                                            : insight.entityType === 'service_charge' ? 'billing'
                                            : insight.entityType === 'property' ? 'propertyDetail'
                                            : insight.entityType === 'firm' ? 'dashboard'
                                            : null;

                                        return (
                                            <div key={insight._id || insight.id} className={`p-3 rounded-lg border ${showInsightPanel === 'critical' ? 'bg-red-50/50 dark:bg-red-900/10 border-red-200 dark:border-red-900/30' : 'bg-amber-50/50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-900/30'}`}>
                                                <div className="flex items-start gap-2">
                                                    <div className={`flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center ${showInsightPanel === 'critical' ? 'bg-red-100 dark:bg-red-900/30' : 'bg-amber-100 dark:bg-amber-900/30'}`}>
                                                        <svg className={`w-4 h-4 ${showInsightPanel === 'critical' ? 'text-red-600' : 'text-amber-600'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                            <path strokeLinecap="round" strokeLinejoin="round" d={insight.entityType === 'matter' ? "M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" : insight.entityType === 'task' ? "M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" : "M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"} />
                                                        </svg>
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <p className="text-xs font-bold text-slate-900 dark:text-white">{insight.title}</p>
                                                        <p className="text-2xs text-slate-600 dark:text-zinc-400 mt-0.5 leading-relaxed">{insight.body}</p>
                                                        {timeText && (
                                                            <span className={`inline-block mt-1.5 text-3xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${showInsightPanel === 'critical' ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300' : 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'}`}>
                                                                {timeText}
                                                            </span>
                                                        )}
                                                        {/* Action buttons */}
                                                        <div className="flex gap-1.5 mt-2.5 flex-wrap">
                                                            {navTarget && insight.entityId && (
                                                                <button
                                                                    onClick={() => {
                                                                        navigateTo(navTarget, insight.entityId);
                                                                        setShowInsightPanel(null);
                                                                    }}
                                                                    className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-slate-900 dark:bg-zinc-700 text-white rounded-md text-2xs font-bold hover:bg-slate-800 dark:hover:bg-zinc-600 transition-colors"
                                                                >
                                                                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                                                                    </svg>
                                                                    Go to {insight.entityType}
                                                                </button>
                                                            )}
                                                            <button
                                                                onClick={() => {
                                                                    setTextInput(`Help me with this: ${insight.title} — ${insight.body}`);
                                                                    setShowInsightPanel(null);
                                                                }}
                                                                className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-primary-600 text-white rounded-md text-2xs font-bold hover:bg-primary-700 transition-colors"
                                                            >
                                                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
                                                                </svg>
                                                                Ask ALOA
                                                            </button>
                                                            {/* Dismiss button — clears this insight permanently */}
                                                            <button
                                                                onClick={() => {
                                                                    handleDismissInsight(insight._id || insight.id);
                                                                }}
                                                                className="flex items-center justify-center gap-1 px-2 py-1.5 bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 rounded-md text-2xs font-bold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                                                                title="Dismiss this insight"
                                                            >
                                                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                                                </svg>
                                                                Dismiss
                                                            </button>
                                                            {/* Remind me later — a REAL 2-hour snooze that re-arms */}
                                                            <button
                                                                onClick={() => {
                                                                    handleSnoozeInsight(insight._id || insight.id);
                                                                }}
                                                                className="flex items-center justify-center gap-1 px-2 py-1.5 bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400 rounded-md text-2xs font-bold hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors border border-amber-200 dark:border-amber-800/50"
                                                                title="Snooze this insight"
                                                            >
                                                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                                </svg>
                                                                Remind me later
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                            </div>

                            {/* Footer */}
                            <div className="p-3 border-t border-slate-200 dark:border-zinc-800 flex gap-2">
                                <button
                                    onClick={() => {
                                        setTextInput(`Show me all ${showInsightPanel === 'critical' ? 'urgent alerts' : 'items needing attention'} and help me prioritize what to do first`);
                                        setShowInsightPanel(null);
                                    }}
                                    className="flex-1 px-3 py-2 bg-primary-600 text-white rounded-lg text-xs font-bold hover:bg-primary-700 transition-colors"
                                >
                                    Ask ALOA to prioritize
                                </button>
                                <button
                                    onClick={() => setShowInsightPanel(null)}
                                    className="px-3 py-2 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 rounded-lg text-xs font-bold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                                >
                                    Close
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* ─── Floating Scroll Buttons ───────────────────────────
                    Like Z.ai — a "scroll to top" button when the user has
                    scrolled down, and a "scroll to bottom" button when
                    they've scrolled up. Both show when in the middle. */}
                {(showUpChevron || !isFollowingLatest) && (
                    <div className="absolute bottom-24 right-4 flex flex-col gap-2 z-30">
                        {/* Up chevron — jump to the beginning. Hidden at the top
                            (no meaningful destination). Keyboard accessible. */}
                        {showUpChevron && (
                            <button
                                onClick={scrollToTop}
                                className="w-9 h-9 bg-white dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 rounded-full shadow-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-700 hover:text-slate-900 dark:hover:text-white transition-all duration-150 active:scale-[0.98] flex items-center justify-center"
                                title="Scroll to the beginning of the conversation"
                                aria-label="Scroll to the beginning of the conversation"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
                                </svg>
                            </button>
                        )}
                        {/* Down chevron — visible ONLY while the user is NOT
                            following the latest message (>80px from bottom).
                            Returns to the latest message and re-enables
                            following. Keyboard accessible. */}
                        {!isFollowingLatest && (
                            <button
                                onClick={scrollToBottom}
                                className="w-9 h-9 bg-primary-600 text-white rounded-full shadow-lg hover:bg-primary-700 transition-all duration-150 active:scale-[0.98] flex items-center justify-center"
                                title="Jump to the latest message"
                                aria-label="Jump to the latest message"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                                </svg>
                            </button>
                        )}
                    </div>
                )}
            </div>

            <footer className="flex-shrink-0 p-4 sm:p-6 chat-input-dock bg-white dark:bg-zinc-950 border-t border-slate-100 dark:border-zinc-900">
                {/* §2.5 (Round 24): offline = inline banner, composer stays
                    usable for drafting — the send button disables with the
                    visible reason right here. */}
                {!isOnline && (
                    <div role="status" className="mb-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-2xs font-semibold text-amber-700 dark:text-amber-400">
                        You're offline — keep typing, your message stays as a draft and sends when you're back online.
                    </div>
                )}
                {/* Pending attachment chips */}
                {pendingAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-2 px-1">
                        {pendingAttachments.map((att, i) => (
                            <div key={i} className="flex items-center gap-1.5 bg-slate-100 dark:bg-zinc-800 rounded-lg px-2.5 py-1.5 text-xs border border-slate-200 dark:border-zinc-700">
                                <svg className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                                </svg>
                                <span className="max-w-[140px] truncate text-slate-700 dark:text-zinc-300">{att.name}</span>
                                <button
                                    onClick={() => setPendingAttachments(prev => prev.filter((_, j) => j !== i))}
                                    className="text-slate-400 hover:text-red-500 ml-0.5 flex-shrink-0"
                                >
                                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>
                        ))}
                    </div>
                )}
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        handleSend();
                    }}
                    className="flex gap-1.5 items-end"
                >
                    {displayMessages.length > 0 && (
                        <button onClick={resetChat} type="button" className="p-2.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg text-slate-400 hover:text-red-500 transition-all flex-shrink-0" aria-label="Clear chat" title="Clear chat">
                            <TrashIcon className="w-3.5 h-3.5" />
                        </button>
                    )}
                    {/* Hidden file input */}
                    <input
                        type="file"
                        ref={fileInputRef}
                        onChange={(e) => e.target.files && handleFileUpload(e.target.files)}
                        multiple
                        className="hidden"
                    />
                    {/* Attach button */}
                    <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isUploading}
                        className="p-2.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg text-slate-400 hover:text-primary-600 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-all flex-shrink-0 disabled:opacity-50"
                        title="Attach files"
                    >
                        {isUploading ? (
                            <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                            </svg>
                        ) : (
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94A3 3 0 1119.5 7.372L8.552 18.32m.009-.01l-.01.01m5.699-9.941l-7.693 7.693" />
                            </svg>
                        )}
                    </button>
                    <div className={`flex-1 rounded-2xl flex items-end border transition-all duration-150 p-1 bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 focus-within:bg-white dark:focus-within:bg-zinc-800 focus-within:border-primary-400 dark:focus-within:border-primary-700 focus-within:ring-2 focus-within:ring-primary-500/20`}>
                        <AutoExpandingChatInput
                            value={textInput}
                            onChange={setTextInput}
                            onSend={handleSend}
                            placeholder={isAtrium ? `Ask ${getAssistantName(isProperty)} about your properties…` : `Ask ${getAssistantName(isProperty)} about your practice…`}
                            sendDisabled={(!textInput.trim() && pendingAttachments.length === 0) || !isOnline}
                            maxLines={6}
                            sendOnEnter={!isMobile}
                            sendIcon={<SendIcon />}
                            sendAriaLabel="Send to ALOA"
                            containerClassName="flex-1"
                            textareaClassName="bg-transparent border-none text-base p-3 focus:ring-0"
                        />
                    </div>
                </form>
            </footer>
                </>
            )}
            {ConfirmDialog}
        </div>
    );
};
