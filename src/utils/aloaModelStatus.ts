/**
 * aloaModelStatus — the pure contract behind ALOA's temporary model status
 * indicator (owner brief §5, 2026-12-30) and the Auto escalation route.
 *
 * The indicator exists ONLY while a response is being generated under the
 * Auto preference. It names the model that is ACTUALLY serving the turn —
 * the classification route, an escalation, and a provider ladder fallback
 * are all real execution-path facts — and it clears the moment processing
 * ends, returning the display to plain `Auto`. Manual selections are
 * respected verbatim and never badge (the user's explicit choice is already
 * on the selector; silently overriding it is forbidden).
 *
 * Pure functions only — unit-pinned by tests/unit/aloaModelStatus.test.ts.
 */

export type AloaModelPreference = 'auto' | 'flash' | 'pro' | 'research';

/**
 * The temporary status label for one turn.
 *
 * @param preferredModel the selector value — the badge exists only for 'auto'.
 * @param effectiveModel the route ACTUALLY being executed ('flash' | 'pro' |
 *        'research'), after classification and any escalation.
 * @param actualModelId  the concrete provider model id reported by the
 *        execution (onModel) — when present it WINS, because a ladder
 *        fallback changes what is really running (the route label would lie).
 * @param webHierarchyRunning true while the retrieval hierarchy (corpus →
 *        decomposed web) is executing on this turn — the compose form
 *        `Auto · Pro + Research`.
 */
export function modelStatusFor(
    preferredModel: AloaModelPreference,
    effectiveModel: 'flash' | 'pro' | 'research',
    opts: { actualModelId?: string | null; webHierarchyRunning?: boolean } = {},
): string | null {
    if (preferredModel !== 'auto') return null;
    if (opts.actualModelId) {
        const tier = tierLabelForModelId(opts.actualModelId);
        if (tier) return `Auto · ${tier}`;
    }
    if (opts.webHierarchyRunning && effectiveModel === 'pro') {
        return 'Auto · Pro + Research';
    }
    const label = effectiveModel.charAt(0).toUpperCase() + effectiveModel.slice(1);
    return `Auto · ${label}`;
}

/**
 * Map a concrete provider model id to the tier label it serves. The ladders
 * (aiUtils.AI_CONFIG) end at the frontier `gemini-4-hydrogen` for Pro and run
 * the 2.5/3.x flash chain for Flash — a fallback hop must show the model
 * that is genuinely running, never the one that was requested.
 */
export function tierLabelForModelId(modelId?: string | null): string | null {
    const m = String(modelId || '').toLowerCase();
    if (!m) return null;
    if (m.includes('hydrogen') || m.includes('pro')) return 'Pro';
    return 'Flash';
}
