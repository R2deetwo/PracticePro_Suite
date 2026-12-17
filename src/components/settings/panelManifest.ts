/**
 * panelManifest.ts — the page-level Simple/Advanced manifest
 * (settings redesign brief §7.2, Unified Builder Pass Chunk 4).
 *
 * Every settings panel declares the ADVANCED BLOCK IDS it can hide in
 * Simple mode. Panels with an empty array have NO mode-dependent content:
 * they render no "Advanced options" disclosure and — via SettingsView —
 * no AdvancedModeHint footer (the P2 fix: the footer used to promise
 * advanced content on every panel, including the ones with none).
 *
 * HONESTY RULE: an id may only appear here when the block is actually
 * wired to the mode (directly gated, or wrapped in <AdvancedDisclosure>).
 * The brief's remaining panels (Communications endpoints, Security logs,
 * …) are added here at the moment their blocks are wired — never before,
 * or the hint would over-promise again.
 *
 * Block ids double as deep-link anchors where a matching one exists
 * (tabMapping in SettingsView).
 */

/** The settings tab ids (single source of truth — SettingsView imports this). */
export type SettingsTab =
    | 'profile'
    | 'firm'
    | 'subscription'
    | 'security'
    | 'templates'
    | 'agents'
    | 'agentSystem'
    | 'help'
    | 'data'
    | 'changelog'
    | 'legalIntel'
    | 'recovery'
    | 'communications'
    | 'notifications'
    | 'portal'
    | 'securityAccess'
    | 'categories'
    | 'display';

/**
 * Advanced block ids per panel (empty array = no advanced content).
 *
 *  • profile  — Professional Standards (firm-gated, legal) + In-App
 *    Guidance: both advanced-only, grouped behind AdvancedDisclosure.
 *  • agents   — the AI granular surface (provider switch, base URL +
 *    model ladders, Brain memory index, legal-knowledge corpus, agents
 *    registry) — already wired to the mode via the `advanced` prop.
 *  • notifications — the firm-wide Email Notifications engine (per-type
 *    toggles grouped into category accordions) is Advanced-only; the
 *    per-user reminder/device cards stay in Simple (Pass 2, §2).
 *  • data     — the Danger Zone (destructive exports / repair / purge)
 *    sits behind AdvancedDisclosure.
 */
export const PANEL_ADVANCED_MAP: Record<SettingsTab, string[]> = {
    profile: ['professional-standards', 'in-app-guidance'],
    firm: [],
    subscription: [],
    security: [],
    templates: [],
    agents: ['api-config', 'brain-index', 'legal-knowledge-index', 'agent-config'],
    agentSystem: [],
    help: [],
    data: ['danger-zone'],
    changelog: [],
    legalIntel: [],
    recovery: [],
    communications: [],
    notifications: ['email-notification-types'],
    portal: [],
    securityAccess: [],
    categories: [],
    display: [],
};

/**
 * Panels whose advanced blocks are ALREADY reachable in Simple mode via an
 * in-page "Advanced options" disclosure (AdvancedDisclosure). For these
 * panels the footer AdvancedModeHint would be a REDUNDANT second affordance
 * (Pass 2, §2: "without a duplicate/redundant bottom banner") — the
 * accordion IS the honest Simple-mode gateway, so SettingsView skips the
 * footer hint for them. Panels that hide advanced content entirely in
 * Simple mode (agents) keep the footer hint.
 */
export const PANEL_INLINE_DISCLOSURE: ReadonlySet<SettingsTab> = new Set([
    'profile',
    'data',
    'notifications',
]);

/** Does the active panel have any mode-dependent (advanced) content? */
export function panelHasAdvanced(tab: SettingsTab): boolean {
    return (PANEL_ADVANCED_MAP[tab]?.length ?? 0) > 0;
}

/** Honest per-panel copy for the AdvancedModeHint footer. */
export const PANEL_ADVANCED_HINTS: Partial<Record<SettingsTab, string>> = {
    profile:
        'Professional Standards tracking and the In-App Guidance controls are available in Advanced mode.',
    agents:
        'Provider routing, base URLs, model ladders, memory indexing and the agents registry are available in Advanced mode.',
    data: 'Danger-zone tools (destructive exports, repairs and purges) are available in Advanced mode.',
    notifications: 'The firm-wide email notification engine (per-event-type toggles) is available in Advanced mode.',
};
