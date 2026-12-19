import React from 'react';
import { VegaMark, AtriumMark, SentryMark } from '../marketing/brand/ProductMarks';
import { normalizeSignupProduct } from '../../utils/signupProduct';

/**
 * authTheme — per-product identity for the auth surfaces (R27).
 *
 * Owner direction: "the login and signup modals have not been improved or
 * made to match the products; I am still seeing the old modal that was on
 * the PracticePro web site — sort this out for the vega and atrium."
 *
 * The auth modal now carries the identity of the page that opened it.
 * A login/signup opened from /vega renders in the light-enterprise
 * register (white card on a deep-navy blur, navy accent bar, the Seal
 * in the new navy/white); from /atrium it renders in the Well-Kept
 * Estate register (cream card, emerald accent, the Stepped Stack).
 * Opened anywhere else — the hub, the native app, the portals — it
 * stays EXACTLY the modal that has always shipped (chrome: null →
 * Modal's defaults are used untouched), so no other surface moves.
 *
 * This is also the first consumer of the two-distinct-apps theming
 * strategy (see APP_UI_SEPARATION.md): one resolver, product-scoped
 * token classes, zero app-shell changes. The theme is resolved from the
 * modal context ONLY — explicit `productTheme`, or the signup funnel's
 * normalized `selectedProduct` — never from the URL, so a shared
 * component never guesses.
 */

export type AuthThemeId = 'hub' | 'vega' | 'atrium' | 'sentry';

export interface AuthChrome {
    /** Backdrop classes replacing Modal's default overlay. */
    overlayClass: string;
    /** Card surface + border classes replacing Modal's default card. */
    cardClass: string;
    /** Top accent bar classes replacing Modal's default gradient bar. */
    accentBarClass: string;
}

export interface AuthThemeDef {
    id: AuthThemeId;
    /** Product name shown in the themed header ('' for hub — no header). */
    name: string;
    /** One-line product tagline under the name. */
    tagline: string;
    /** null = hub → Modal renders its default chrome, untouched. */
    chrome: AuthChrome | null;
    /** The product mark; hub has none (its chrome already ships). */
    Mark?: React.FC<{ className?: string; title?: string }>;
    /** Primary submit class string for the auth forms (hub = verbatim
     *  shipped string so the hub modal stays pixel-identical). */
    primaryBtn: string;
    /** Inline link class string (switch-to / forgot-password links). */
    linkBtn: string;
    /** Focus-ring swaps for the shared auth inputs (inputLarge's emerald
     *  ring only belongs to the hub register). '' = keep inputLarge as-is. */
    inputFocus: string;
    /** The noun the themed header's "Create your <Product> ___" line uses.
     *  Sentry organisations are ORGANISATIONS (estates/security teams), not
     *  workspaces; vega/atrium keep 'workspace'. */
    orgNoun?: string;
}

/** The hub / native / portal theme — the modal that has always shipped.
 *  chrome: null means ModalManager passes no overrides and Modal renders
 *  its exact default surface. */
const HUB_THEME: AuthThemeDef = {
    id: 'hub',
    name: '',
    tagline: '',
    chrome: null,
    primaryBtn:
        'bg-primary-600 text-white hover:bg-primary-700 shadow-sm',
    linkBtn: 'text-primary-600 hover:text-primary-700',
    inputFocus: '',
};

const VEGA_THEME: AuthThemeDef = {
    id: 'vega',
    name: 'Vega',
    tagline: 'Legal workflow automation for Nigerian law firms.',
    chrome: {
        overlayClass: 'bg-vega-night/70 sm:backdrop-blur-md',
        cardClass: 'bg-vega-parchment border-vega-gilt/30',
        accentBarClass: 'bg-vega-gilt',
    },
    Mark: VegaMark,
    primaryBtn:
        'bg-vega-gilt text-white hover:bg-vega-gilt-bright shadow-sm',
    linkBtn: 'text-vega-gilt hover:text-vega-gilt-bright',
    inputFocus: 'focus:ring-vega-gilt/60 focus:border-vega-gilt',
};

const ATRIUM_THEME: AuthThemeDef = {
    id: 'atrium',
    name: 'Atrium',
    tagline: 'The Well-Kept Estate — built by PracticePro.',
    chrome: {
        overlayClass: 'bg-zinc-900/70 sm:backdrop-blur-md',
        cardClass: 'bg-atrium-cream border-atrium-emerald/30',
        accentBarClass: 'bg-atrium-emerald',
    },
    Mark: AtriumMark,
    primaryBtn:
        'bg-atrium-emerald text-white hover:bg-atrium-emerald/90 shadow-sm',
    linkBtn: 'text-atrium-emerald hover:text-atrium-emerald/80',
    inputFocus: 'focus:ring-atrium-emerald/60 focus:border-atrium-emerald',
};

/** SENTRY STANDALONE PHASE 1: the Gatehouse register. The card stays on
 *  white paper (the gatehouse surfaces pair a dark chrome with paper
 *  cards); the accent bar, submit button and focus ring carry the
 *  gatehouse dark #0B1220 — the same ground the /sentry portal chrome and
 *  the /visitormanagement shell pre-paint use, so the modal reads as the
 *  product it signs up. The header says ORGANISATION, not workspace. */
const SENTRY_THEME: AuthThemeDef = {
    id: 'sentry',
    name: 'Sentry',
    tagline: 'Visitor management and access control, built by PracticePro.',
    chrome: {
        overlayClass: 'bg-slate-950/70 sm:backdrop-blur-md',
        cardClass: 'bg-white border-slate-900/15',
        accentBarClass: 'bg-slate-900',
    },
    Mark: SentryMark,
    primaryBtn:
        'bg-slate-900 text-white hover:bg-slate-800 shadow-sm',
    linkBtn: 'text-slate-700 hover:text-slate-900',
    inputFocus: 'focus:ring-slate-900/40 focus:border-slate-900',
    orgNoun: 'organisation',
};

export const AUTH_THEMES: Record<AuthThemeId, AuthThemeDef> = {
    hub: HUB_THEME,
    vega: VEGA_THEME,
    atrium: ATRIUM_THEME,
    sentry: SENTRY_THEME,
};

/**
 * Resolve the auth theme from a modal context. Explicit `productTheme`
 * wins (set by the product sites); then the signup funnel's normalized
 * `selectedProduct` (legal → Vega, property → Atrium); anything else —
 * including 'unified'/Komplete, hub CTAs, native app and portal logins —
 * resolves to the untouched hub modal.
 */
export function resolveAuthThemeId(modalContext: any): AuthThemeId {
    const explicit = modalContext?.productTheme;
    if (explicit === 'vega' || explicit === 'atrium' || explicit === 'hub' || explicit === 'sentry') {
        return explicit;
    }
    const product = normalizeSignupProduct(modalContext?.selectedProduct);
    if (product === 'legal') return 'vega';
    if (product === 'property') return 'atrium';
    if (product === 'sentry') return 'sentry';
    return 'hub';
}

/**
 * AuthHeader — the themed header block rendered INSIDE the auth form
 * when a product theme is active (ModalManager hides the generic modal
 * header for these). Mark + name + tagline, and the mode line the
 * generic header used to carry ("Log in" / "Create your workspace").
 *
 * 2026-11-25: the mono microlabel ("LEGAL WORKFLOW AUTOMATION") is
 * retired — it duplicated the tagline one line above it and cost the
 * compact modal ~40px of vertical budget on 720p viewports.
 */
export const AuthHeader: React.FC<{
    theme: AuthThemeDef;
    mode: 'login' | 'signup';
}> = ({ theme, mode }) => {
    if (theme.id === 'hub' || !theme.Mark) return null;
    const ModeMark = theme.Mark;
    return (
        <div className="flex flex-col items-center text-center -mt-1 mb-4">
            <ModeMark className="h-11 w-11 mb-2.5" title={`${theme.name} — a PracticePro product`} />
            <h3 className="text-xl font-bold tracking-tight text-slate-900">
                {mode === 'login' ? `Log in to ${theme.name}` : `Create your ${theme.name} ${theme.orgNoun ?? 'workspace'}`}
            </h3>
            <p className="text-sm text-slate-500 mt-1.5 max-w-[38ch]">{theme.tagline}</p>
        </div>
    );
};
