/**
 * ALOA Activity Status — the shared, typed contract for "what is ALOA doing
 * right now" (Ask · Vox · Court).
 *
 * ── WHY THIS MODULE EXISTS ────────────────────────────────────────────────
 * Before this module the activity state was a single ad-hoc string
 * (`aloaStatus`) inside AloaChat:
 *   • it was LOST when the panel closed mid-generation (the component
 *     unmounts; the provider kept `isLoading` but the label/timer vanished and
 *     the user saw a bare blinking cursor);
 *   • 12 of the assistant's tools fell through to the raw tool name
 *     (`query_financials`, `verify_citation` …) because the label map only
 *     covered the first wave of tools;
 *   • progress strings were PERSISTED as chat bubbles (and untagged, so they
 *     followed the user into other conversations);
 *   • Stop produced a "Request Timed Out" failure card because the queue's
 *     abort path was indistinguishable from a timeout.
 *
 * This module is the ONE place that maps an internal operation to a truthful,
 * user-facing stage. It never carries prompts, payloads, reasoning or matter
 * data — only a label, an optional safe detail (a host name, a count, a
 * truncated search subject) and the internal operation id.
 */

export type AloaActivityType =
    | 'preparing'
    | 'understanding'
    | 'searching_records'
    | 'retrieving_knowledge'
    | 'searching_authorities'
    | 'searching_web'
    | 'reading_source'
    | 'reviewing_document'
    | 'checking_citations'
    | 'applying_rule'
    | 'preparing_draft'
    | 'preparing_answer'
    | 'waiting_external'
    | 'awaiting_input'
    | 'queued'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'working';

export type AloaActivityStatus = 'active' | 'completed' | 'failed' | 'cancelled';

export interface AloaActivity {
    /** Stable id — one per stage so repeated updates replace, not stack. */
    id: string;
    type: AloaActivityType;
    /** The exact sentence shown to the user. */
    label: string;
    status: AloaActivityStatus;
    startedAt: number;
    completedAt?: number;
    /** Safe progress metadata only: a host name, a result count, a truncated
     *  search subject. NEVER a prompt, payload, reasoning trace or matter data. */
    detail?: string;
    /** Internal operation identifier (tool name / phase key) — not shown. */
    tool?: string;
}

const CANCELLED_TEXT = 'Request cancelled by the user.';

/** A label → stage classifier for the ad-hoc status strings the send flow
 *  already produces. Kept here so every surface derives the same stage. */
export const activityTypeForLabel = (label: string): AloaActivityType => {
    const l = label.toLowerCase();
    if (/web|online|internet/.test(l)) return 'searching_web';
    if (/reading .*\(|reading .*\b(?:com|org|ng|gov|net)\b|reading (the )?(page|site|source|article)/.test(l)) return 'reading_source';
    if (/citation|source/.test(l)) return 'checking_citations';
    if (/structur|document packet|plan.*packet/.test(l)) return 'preparing_draft';
    if (/rule|form|authorit|legal repo|court rules|statute|corpus|nigerian legal/.test(l)) return 'searching_authorities';
    if (/record|matter|client|firm data|account|book/.test(l)) return 'searching_records';
    if (/knowledge|notebook|memory/.test(l)) return 'retrieving_knowledge';
    if (/document|attachment|upload|pdf/.test(l)) return 'reviewing_document';
    if (/draft|writing|preparing .*draftpro/.test(l)) return 'preparing_draft';
    if (/compliance|filing window|deadline|tenancy|interest|rule/.test(l)) return 'applying_rule';
    if (/waiting|queue/.test(l)) return 'queued';
    if (/analys|understanding|mapping/.test(l)) return 'understanding';
    if (/writing|response|answer|formulating/.test(l)) return 'preparing_answer';
    if (/retry/.test(l)) return 'working';
    return 'working';
};

export const startActivity = (
    type: AloaActivityType,
    label: string,
    opts?: { id?: string; detail?: string; tool?: string; status?: AloaActivityStatus },
): AloaActivity => ({
    id: opts?.id || `${type}:${label}`,
    type,
    label,
    status: opts?.status || 'active',
    startedAt: Date.now(),
    ...(opts?.detail ? { detail: opts.detail } : {}),
    ...(opts?.tool ? { tool: opts.tool } : {}),
});

export const completeActivity = (activity: AloaActivity | null, status: AloaActivityStatus = 'completed'): AloaActivity | null =>
    activity ? { ...activity, status, completedAt: Date.now() } : null;

/** Build an activity from an existing status string — used by the send flow's
 *  legacy call sites so every label gets a real stage and a stable id. */
export const activityFromLabel = (
    label: string,
    opts?: { id?: string; detail?: string; tool?: string },
): AloaActivity =>
    startActivity(activityTypeForLabel(label), label, {
        id: opts?.id || `${activityTypeForLabel(label)}:${label}`,
        detail: opts?.detail,
        tool: opts?.tool,
    });

const trunc = (s: string, n = 48) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Map EVERY assistant tool to a truthful, human sentence. The second wave of
 *  legal-engine tools used to fall through to the raw function name. */
const TOOL_LABELS: Record<string, (a: Record<string, any>) => { type: AloaActivityType; label: string; detail?: string }> = {
    search_web: (a) => ({
        type: 'searching_web',
        label: a.query ? `Searching the web for “${trunc(String(a.query))}”` : 'Searching the web',
        detail: a.query ? String(a.query).slice(0, 120) : undefined,
    }),
    fetch_web_page: (a) => {
        let host = 'a source';
        try { host = new URL(String(a.url)).hostname; } catch { /* keep default */ }
        return { type: 'reading_source', label: `Reading ${host}`, detail: host };
    },
    query_firm_data: (a) => ({
        type: 'searching_records',
        label: a.query ? `Reviewing your matter records for “${trunc(String(a.query))}”` : 'Reviewing your matter records',
        detail: a.query ? String(a.query).slice(0, 120) : undefined,
    }),
    get_workflow_history: () => ({ type: 'searching_records', label: 'Reading the matter’s workflow history' }),
    plan_document_packet: () => ({ type: 'preparing_draft', label: 'Structuring your document packet' }),
    start_drafting: (a) => ({
        type: 'preparing_draft',
        label: a.title ? `Preparing “${trunc(String(a.title))}” in DraftPro` : 'Preparing your draft in DraftPro',
        detail: a.title ? String(a.title).slice(0, 120) : undefined,
    }),
    analyze_document: () => ({ type: 'reviewing_document', label: 'Extracting information from your document' }),
    get_note_details: () => ({ type: 'retrieving_knowledge', label: 'Retrieving the note' }),
    create_matter: () => ({ type: 'working', label: 'Opening a new matter form' }),
    create_contact: () => ({ type: 'working', label: 'Opening a new contact form' }),
    create_task: () => ({ type: 'working', label: 'Opening a new task form' }),
    create_event: () => ({ type: 'working', label: 'Opening a new diary event form' }),
    create_property: () => ({ type: 'working', label: 'Opening a new property form' }),
    navigate_to: (a) => ({ type: 'working', label: 'Navigating', detail: a.view ? String(a.view) : undefined }),
    execute_quick_action: () => ({ type: 'working', label: 'Executing the change' }),
    update_open_form: () => ({ type: 'working', label: 'Filling the form' }),
    draft_workflow: () => ({ type: 'preparing_draft', label: 'Drafting the workflow' }),
    open_matter_ingestion_wizard: () => ({ type: 'working', label: 'Opening the matter intake wizard' }),
    query_financials: () => ({ type: 'searching_records', label: 'Checking your financial records' }),
    tax_compliance_preflight: () => ({ type: 'checking_citations', label: 'Checking tax-record completeness' }),
    run_legal_compliance_check: () => ({ type: 'applying_rule', label: 'Running the compliance check' }),
    verify_citation: () => ({ type: 'checking_citations', label: 'Checking available citations' }),
    check_sc_filing_window: () => ({ type: 'applying_rule', label: 'Checking the Supreme Court filing window' }),
    compute_frep_timeline: () => ({ type: 'applying_rule', label: 'Computing the pre-election timetable' }),
    plan_enforcement: () => ({ type: 'applying_rule', label: 'Planning the enforcement steps' }),
    compute_post_judgment_interest: () => ({ type: 'applying_rule', label: 'Computing post-judgment interest' }),
    strip_argumentative_content: () => ({ type: 'reviewing_document', label: 'Reviewing the argument' }),
    check_lawyer_filing_readiness: () => ({ type: 'applying_rule', label: 'Checking filing readiness' }),
    get_tenancy_notice_period: () => ({ type: 'applying_rule', label: 'Checking the tenancy notice period' }),
    search_knowledge: () => ({ type: 'retrieving_knowledge', label: 'Retrieving relevant knowledge' }),
    search_legal_knowledge: () => ({ type: 'searching_authorities', label: 'Searching Nigerian legal authorities' }),
    ask_vox: () => ({ type: 'searching_records', label: 'Reviewing the recording' }),
};

/** Public: one activity for one tool call — covers every tool the assistant
 *  can call, and falls back to a readable sentence instead of the raw name. */
export const activityForTool = (toolName: string, args: Record<string, any> = {}): AloaActivity => {
    const builder = TOOL_LABELS[toolName];
    const built = builder
        ? builder(args || {})
        : {
            type: 'working' as AloaActivityType,
            label: toolName
                .replace(/_/g, ' ')
                .replace(/\b\w/g, (c) => c.toUpperCase()),
        };
    return startActivity(built.type, built.label, {
        id: `tool:${toolName}`,
        detail: built.detail,
        tool: toolName,
    });
};

/** Sentence case for a single-line status. */
export const capitalise = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ─── Inline telemetry icons (owner directive §7.1) ─────────────────────────
// The compact single-line thinking bar shows TINY icons for the agents/skills
// ACTUALLY participating in the current execution, between the animated dots
// and the stage text. The icons must stay on the one line (h-3.5, shrink-0)
// and only represent real activations — never every available skill.

export type TelemetryIconKey =
    | 'web'          // open-web research (search_web / legal_research / ResearchAgent)
    | 'litigation'   // litigation-domain skills + court engines
    | 'drafting'     // document drafting (DraftPro pipeline, pleading/affidavit skills)
    | 'records'      // firm records / matter intelligence / knowledge retrieval
    | 'citation'     // authority verification / citation checks
    | 'rule';        // deterministic rule engines (tenancy notice, filing windows)
export const TELEMETRY_ICON_KEYS: readonly TelemetryIconKey[] = ['web', 'litigation', 'drafting', 'records', 'citation', 'rule'];

const TELEMETRY_ICON_MAP: Array<[RegExp, TelemetryIconKey]> = [
    [/search_web|fetch_web_page|legal_research|^research$|web/i, 'web'],
    [/litigation|court_rules|procedural_bundle|judgment_enforcement|writ|appeal/i, 'litigation'],
    [/drafting|pleading|affidavit|written_address|motion|legal_opinion|draft/i, 'drafting'],
    [/matter_intelligence|query_firm_data|get_note_details|search_knowledge|knowledge|tenancy_compliance|portfolio|contract_review|brain/i, 'records'],
    [/citation|authority|verify_citation/i, 'citation'],
    [/compliance|filing_window|frep|interest|notice_period|enforcement_plan|rule/i, 'rule'],
];

/** Map a skill key / tool name / agent key to ONE telemetry icon. Pure. */
export const telemetryIconKeyFor = (keyOrTool: string): TelemetryIconKey => {
    const k = String(keyOrTool || '').toLowerCase();
    for (const [re, key] of TELEMETRY_ICON_MAP) {
        if (re.test(k)) return key;
    }
    return 'records';
};

/**
 * The icon set for one turn: dedupe skills + tools through the icon mapping,
 * preserve first-activation order, cap at 4 (the bar stays single-line).
 */
export const telemetryIconKeysForTurn = (
    skills: ReadonlyArray<{ skillKey?: string; name?: string }>,
    tools: readonly string[],
): TelemetryIconKey[] => {
    const out: TelemetryIconKey[] = [];
    const push = (k: TelemetryIconKey) => { if (!out.includes(k) && out.length < 4) out.push(k); };
    for (const s of skills) {
        push(telemetryIconKeyFor(s.skillKey || s.name || ''));
    }
    for (const t of tools) {
        push(telemetryIconKeyFor(t));
    }
    return out;
};

export const isUserCancellation = (error: unknown): boolean => {
    const message = (error as any)?.message || String(error || '');
    return message.includes('cancelled by the user');
};

export { CANCELLED_TEXT };
