/**
 * nextActions — PHASE 3: one visible next-actions strip per matter.
 *
 * Before this module, cross-feature handoff was one-way and one-shot: a
 * handoff carried a source mode, a destination mode, an anchor id and a
 * bounded text seed — and nothing came BACK. A saved bundle, a recorded
 * outcome or a completed Vox synthesis simply vanished from the conversation.
 *
 * This module is the deterministic half of the fix: given what a feature just
 * produced on a matter, it returns AT MOST FOUR next actions, and the bounded
 * user-visible prompt that a `start_ask` action sends through the NORMAL send
 * path (so Phase R, the intent gate and the trust chrome all still apply).
 *
 * Pure: a lookup, never a model call. No transcripts, no invented next steps —
 * an action exists only when the feature can really offer it.
 */

export type NextActionKind =
    | 'start_ask'
    | 'create_tasks'
    | 'create_event'
    | 'open_matter'
    | 'open_bundle'
    | 'open_schedule';

export type FeatureSource = 'vox' | 'court' | 'packet' | 'intake';

export interface NextAction {
    id: string;
    kind: NextActionKind;
    /** Plain words, at most 60 chars — shown on the strip. */
    label: string;
    payload?: Record<string, unknown>;
    status: 'open' | 'done' | 'dismissed';
}

export interface FeatureResult {
    matterId: string;
    source: FeatureSource;
    artifact: { type: 'vox_session' | 'proceeding' | 'bundle' | 'matter'; id: string };
    actions: NextAction[];
}

/** The most actions a single feature result may propose. */
export const MAX_NEXT_ACTIONS = 4;
/** The label budget — the strip is one line on a phone. */
export const MAX_NEXT_ACTION_LABEL_CHARS = 60;

export interface NextActionFacts {
    /** Vox: the action items its synthesis extracted. */
    actionItems?: readonly string[];
    /** Court: computed order deadlines that exist for this matter. */
    orderDeadlines?: readonly string[];
    /** Packet: the saved bundle id, if any. */
    bundleId?: string | null;
}

const clip = (label: string) => String(label || '').trim().slice(0, MAX_NEXT_ACTION_LABEL_CHARS);

/**
 * The deterministic source → actions mapping.
 *
 * | source  | trigger                                     | actions                                              |
 * | ------- | ------------------------------------------- | ---------------------------------------------------- |
 * | vox     | session synthesis attached to a matter       | create_tasks from extracted items; start_ask plan    |
 * | court   | outcome saved through recordProceeding       | create_event for computed deadlines (only if any);   |
 * |         |                                             | start_ask draft next steps; open_matter               |
 * | packet  | bundle saved to a matter                    | open_schedule; open_bundle                           |
 * | intake  | matter created from an intake sheet (P2)    | start_ask analyse + plan; open_matter               |
 *
 * An action is emitted ONLY when the feature can really offer it: no deadlines
 * means no reminder action; no extracted action items means no task action.
 */
export function buildNextActions(source: FeatureSource, facts: NextActionFacts = {}): NextAction[] {
    const actions: NextAction[] = [];

    if (source === 'vox') {
        const items = (facts.actionItems || []).map((s) => String(s || '').trim()).filter(Boolean);
        if (items.length > 0) {
            actions.push({
                id: 'vox-tasks',
                kind: 'create_tasks',
                label: clip(`Create ${items.length === 1 ? 'a task' : `${items.length} tasks`} from the action items`),
                payload: { items: items.slice(0, 12) },
                status: 'open',
            });
        }
        actions.push({ id: 'vox-plan', kind: 'start_ask', label: 'Plan documents for this matter', status: 'open' });
    }

    if (source === 'court') {
        const deadlines = (facts.orderDeadlines || []).map((s) => String(s || '').trim()).filter(Boolean);
        if (deadlines.length > 0) {
            actions.push({
                id: 'court-reminders',
                kind: 'create_event',
                label: clip(`Set reminders for ${deadlines.length === 1 ? 'the computed deadline' : `${deadlines.length} computed deadlines`}`),
                payload: { deadlines: deadlines.slice(0, 12) },
                status: 'open',
            });
        }
        actions.push({ id: 'court-draft', kind: 'start_ask', label: 'Draft the next-step documents', status: 'open' });
        actions.push({ id: 'court-open', kind: 'open_matter', label: 'Open matter', status: 'open' });
    }

    if (source === 'packet') {
        actions.push({ id: 'packet-schedule', kind: 'open_schedule', label: 'Schedule the packet', status: 'open' });
        actions.push({ id: 'packet-open', kind: 'open_bundle', label: 'Open bundle workflow', payload: facts.bundleId ? { bundleId: facts.bundleId } : undefined, status: 'open' });
    }

    if (source === 'intake') {
        actions.push({ id: 'intake-analyse', kind: 'start_ask', label: 'Analyse and plan documents', status: 'open' });
        actions.push({ id: 'intake-open', kind: 'open_matter', label: 'Open matter', status: 'open' });
    }

    return actions.slice(0, MAX_NEXT_ACTIONS);
}

/** A prompt is bounded so one action can never dump a transcript into the chat. */
const MAX_PROMPT_CHARS = 400;

/**
 * The bounded, USER-VISIBLE text a `start_ask` action sends as a normal
 * message through the standard send path. It names the matter and the ask; it
 * never carries a transcript, and it never claims an action was taken.
 */
export function buildFollowUpPrompt(result: FeatureResult, action: NextAction): string {
    const sourceLabel: Record<FeatureSource, string> = {
        vox: 'the consultation notes',
        court: 'the recorded outcome',
        packet: 'the saved bundle',
        intake: 'the intake sheet',
    };
    const base = action.kind === 'start_ask'
        ? `Following ${sourceLabel[result.source]}, ${String(action.label || '').trim().toLowerCase()}`
        : String(action.label || '').trim();
    const prompt = `${base}. Matter: ${String(result.matterId).trim()}.`;
    return prompt.slice(0, MAX_PROMPT_CHARS);
}

/** Label the artifact of a feature result for the strip's "what happened" line. */
export function describeFeatureResult(result: FeatureResult): string {
    const sourceLabel: Record<FeatureSource, string> = {
        vox: 'Consultation captured',
        court: 'Outcome recorded',
        packet: 'Bundle saved',
        intake: 'Matter created',
    };
    return sourceLabel[result.source];
}
