/**
 * Design Tokens — Single source of truth for typography, spacing, and layout.
 *
 * Import these instead of inlining Tailwind class strings. This makes future
 * migrations trivial and prevents drift.
 *
 * Usage:
 *   import { PAGE_TITLE, CARD_BASE, INPUT_BASE } from '../utils/designTokens';
 *   <h2 className={PAGE_TITLE}>Matters</h2>
 *   <div className={CARD_BASE}>...</div>
 */

// ─── Typography ──────────────────────────────────────────────────
// BRAND OVERHAUL (docs/design/brand.md §4.2): section labels render in
// the mono register (the ledger) — tracked uppercase IBM Plex Mono.
export const PAGE_TITLE = 'text-xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white';
export const PAGE_SUBTITLE = 'text-2xs sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5';
export const SECTION_LABEL = 'font-mono text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500';
export const SECTION_TITLE = 'font-mono text-sm font-bold uppercase tracking-widest text-slate-500 dark:text-zinc-400 mb-3';

// Stat numbers — unified across StatCard, AnalyticsView, BillingMonitorView
export const STAT_VALUE_LG = 'text-2xl font-bold tracking-tight text-slate-900 dark:text-white leading-none';
export const STAT_VALUE_SM = 'text-base lg:text-lg font-bold tracking-tight text-slate-900 dark:text-white leading-tight';

// Body text
export const BODY_TEXT = 'text-sm text-slate-600 dark:text-zinc-300';
export const BODY_MUTED = 'text-xs text-slate-500 dark:text-zinc-400';

// ─── Layout ──────────────────────────────────────────────────────
export const PAGE_CONTAINER = 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6';
export const PAGE_CONTAINER_NARROW = 'max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6';

// ─── Cards ───────────────────────────────────────────────────────
// BRAND OVERHAUL (brand.md §4.3/§4.4): containers render at 12px
// (rounded-md) and sit at elevation-2 (neutral `shadow`); the elevated
// family keeps elevation-3 for in-page hierarchy. The former rounded-lg /
// rounded-2xl resolved to 20px — the "inflated" look the brand retires.
export const CARD_BASE = 'bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-md shadow';
export const CARD_WIDGET = 'bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-md shadow';
export const CARD_PAD = 'p-5';
// Chunk B (Task 61) — the elevated card family (settings screens, detail
// panels). MEASURED: 49 occurrences of "rounded-lg shadow-md" cards in 21
// files. Kept as a FULL string (not CARD_BASE + shadow-md) because Tailwind
// v3's lexicographic emission order puts shadow-md BEFORE shadow-sm — a
// composed override would silently lose and flatten every adopted card.
export const CARD_ELEVATED = 'bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-md shadow-md';

// ─── Glass materials (shared cross-product foundation, 2026-12-26) ─────────
// The class-string face of the GLASS MATERIAL SYSTEM (src/index.css — the
// variables are the source of truth, docs/design/TOKENS.md §8 the spec).
// Four strengths; the material class owns tint, blur, edge, highlight and
// elevation so components never hand-roll opacity/blur/shadow values.
// Import these instead of typing the class strings:
//   <aside className={`${GLASS_NAV} hidden md:flex ...`}>
export const GLASS_SUBTLE = 'surface-glass-subtle';      // secondary floating surfaces
export const GLASS_STANDARD = 'surface-glass-standard';  // navigation + floating app chrome
export const GLASS_ELEVATED = 'surface-glass-elevated';  // drawers, popovers, dropdown panels
export const GLASS_MODAL = 'surface-glass-modal';        // modal shells
export const GLASS_NAV = GLASS_STANDARD;                 // semantic alias for nav chrome
export const GLASS_FLOATING = GLASS_ELEVATED;            // semantic alias for floating panels

// ─── Inputs ──────────────────────────────────────────────────────
export const INPUT_BASE = 'w-full bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-sm px-3 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-all';
export const LABEL_BASE = 'block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest mb-1.5';

// ─── Buttons ─────────────────────────────────────────────────────
// BRAND OVERHAUL (docs/design/brand.md §4.3 "drawn, not inflated"):
// interactive elements render at 6px (rounded-sm) per the repo's own
// radius doctrine; buttons at rest sit at elevation-1 (shadow-sm),
// never higher, and never with coloured shadows. The former rounded-lg
// resolved to 20px — pill buttons — which the brand retires.
export const BTN_PRIMARY = 'bg-primary-600 text-white rounded-sm font-semibold hover:bg-primary-700 shadow-sm transition-colors';
export const BTN_SECONDARY = 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-sm font-semibold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors';
export const BTN_GHOST = 'text-slate-600 dark:text-zinc-300 rounded-sm font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors';
export const BTN_DANGER = 'bg-rose-600 text-white rounded-sm font-semibold hover:bg-rose-700 shadow-sm transition-colors';
export const BTN_DANGER_SOFT = 'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300 rounded-sm font-semibold hover:bg-rose-200 dark:hover:bg-rose-900/80 transition-colors';
export const BTN_OUTLINE = 'border border-slate-300 dark:border-zinc-600 text-slate-700 dark:text-zinc-300 rounded-sm font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors';

// ─── Chunk B variants (Task 61, ui-primitives adoption) ────────────────────
// Each mirrors a MEASURED multi-file pattern in the codebase (same discipline
// as the original Chunk A set — see ADR-0004 §"Variant strings = measured
// dominant patterns"), so the ProfileSettings reference migration and every
// future one is a zero-visual-change refactor:
//   success        — "bg-emerald-600 hover:bg-emerald-500" CTA family:
//                    16 occurrences in 10 files (99 emerald-CTA buttons in 57
//                    files overall). First adopter: settings/ProfileSettings
//                    "Update Profile".
//   dark           — "bg-slate-900 dark:bg-white dark:bg-zinc-900" inverse
//                    CTA: 13 occurrences in 9 files. The conflicting dark:
//                    classes are PRESERVED VERBATIM. Tailwind v3 emits
//                    utilities in LEXICOGRAPHIC order, so dark:bg-zinc-900
//                    ("z" > "w") wins over dark:bg-white — which means this
//                    pattern renders dark:text-slate-900 on dark:bg-zinc-900
//                    (near-invisible) in dark mode. That is a PRE-EXISTING
//                    bug in every current usage, preserved here deliberately:
//                    zero-visual-change migrations must not fix visuals.
//                    Fix it per-screen in a deliberate follow-up.
//   tab / tab-active — underline tab-bar buttons ("border-b-2 border-
//                    primary-500" active state): 16 occurrences in 8 files.
//                    Pair with Button size="tab" (pb-3 px-1 text-sm).
//   segmented / segmented-active — segmented-control buttons (rounded-md
//                    font-bold capitalize): first adopter ProfileSettings
//                    font-size picker; pair with size="md".
export const BTN_SUCCESS = 'bg-emerald-600 hover:bg-emerald-500 text-white rounded-sm font-semibold shadow-sm transition-colors';
// BRAND FIX — the measured pattern carried `dark:bg-white dark:bg-zinc-900`
// (conflicting dark utilities; zinc-900 wins lexicographically) with
// `dark:text-slate-900` — dark text on a dark surface, near-invisible.
// The deliberate follow-up the migration comments called for: a true
// inverse button — light surface + dark text in dark mode (AA contrast).
export const BTN_DARK = 'bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 rounded-sm font-semibold hover:opacity-90 transition-all';
export const BTN_TAB = 'border-b-2 border-transparent text-slate-500 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-300 font-bold flex-shrink-0 transition-colors';
export const BTN_TAB_ACTIVE = 'border-b-2 border-primary-500 text-primary-600 dark:text-primary-400 font-bold flex-shrink-0 transition-colors';
export const BTN_SEGMENTED = 'rounded-sm font-bold capitalize transition-all text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200';
export const BTN_SEGMENTED_ACTIVE = 'rounded-sm font-bold capitalize transition-all bg-white dark:bg-zinc-700 shadow-sm text-slate-900 dark:text-white';

// ─── Colors ──────────────────────────────────────────────────────
export const TEXT_PRIMARY = 'text-slate-900 dark:text-white';
export const TEXT_MUTED = 'text-slate-500 dark:text-zinc-400';
export const TEXT_SECONDARY = 'text-slate-600 dark:text-zinc-300';
export const BORDER_STANDARD = 'border-slate-200 dark:border-zinc-700';
export const BG_PAGE = 'bg-slate-50 dark:bg-zinc-900';
export const BG_CARD = 'bg-white dark:bg-zinc-800';
/** ROUND 46 (Phase 2): the resizable-pane divider hairline — the 1px line
 *  on the resize handle (thickens to 3px primary on hover/drag). */
export const DIVIDER_HANDLE = 'bg-slate-300 dark:bg-zinc-700';

// ─── Product Brand Colors (single source of truth) ───────────────
// TOKEN RECONCILIATION (2026-12-26, design-system phase 1): this map
// describes the SHIPPED APP-SKIN accents — the `--color-primary-*` ramps
// under `.app-skin-*` in src/index.css — for product swatches (admin
// analytics, product pickers). It previously described Vega as amber
// #D97706, which was never the app skin: the amber/gold register belongs
// to ATRIUM's installation identity (docs/design/brand.md §4.1, F-009)
// and Vega's shipped app accent is the light-enterprise blue. Fixed from
// the LIVE CSS triplets, not from the comments: `.app-skin-vega`
// --color-primary-500 is `30 78 216` = #1E4ED8 (its inline comment reads
// "#1D4ED8", Tailwind blue-700 — a 1/255 delta in red; the triplet wins)
// and --color-primary-700 is `30 58 138` = #1E3A8A. Pinned by
// tests/unit/activityIsland.test.ts §E.
//
// SCOPE: swatches only. App UI never hardcodes a product hue — it uses the
// `primary-*` utilities so the active skin decides. Functional status
// colour is ALWAYS the `status-*` vocabulary and is never redefined by a
// brand accent. Marketing-site identities (/vega "Reading Room" claret,
// /atrium emerald) live in DESIGN.md + docs/brand/* and are separate from
// the app skin. Sentry has no app skin of its own yet (it rides the
// corporate register) — deliberately absent rather than invented.
//
// Per entry, the source of the swatch:
//   vega     — app skin   `.app-skin-vega`   (blue, the legal app)
//   atrium   — app skin   `.app-skin-atrium` (emerald)
//   komplete — HUB IDENTITY violet (rgb 124 58 237) — the recognisable
//              Komplete mark on the hub/product pages. Its legacy app skin
//              `.app-skin-komplete` is deliberately the SAME blue as Vega
//              (the private/legacy unified build), so a "skin" swatch
//              would make Komplete indistinguishable from Vega.
export const PRODUCT_COLORS = {
    vega: { primary: 'blue', literal: '#1E4ED8', tailwind: 'bg-blue-700', text: 'text-blue-700' },
    atrium: { primary: 'emerald', literal: '#059669', tailwind: 'bg-emerald-600', text: 'text-emerald-600' },
    komplete: { primary: 'violet', literal: '#7C3AED', tailwind: 'bg-violet-500', text: 'text-violet-500' },
} as const;

// ─── Surface & elevation roles (2026-12-26) ──────────────────────
// The layering model every surface shares (docs/design/TOKENS.md §6):
//   canvas  = the page (BG_PAGE)
//   S1      = primary working areas (BG_CARD + BORDER_STANDARD)
//   S2      = inset / nested working areas (surface-2)
//   S3      = raised cards, floating panels, the Activity Island
//   overlay = drawers, modals, popovers (overlay primitives own these)
// Elevation is neutral and dark-only (brand.md §4.4): borders + tonal
// difference + one of the four shadow-elevation levels, never colour.
export const SURFACE_INSET = 'bg-surface-2 dark:bg-zinc-800/60';
export const SURFACE_RAISED = 'bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 shadow-elevation-3';
export const SURFACE_FLOATING = 'bg-white/95 dark:bg-zinc-800/95 backdrop-blur-sm border border-slate-200 dark:border-zinc-700 shadow-elevation-4';
/** Hairline divider inside a working surface (never a heavy rule). */
export const DIVIDER_HAIRLINE = 'border-t border-slate-200 dark:border-zinc-700';

// ─── Motion roles (2026-12-26) ───────────────────────────────────
// One purposeful system (STYLE_GUIDE §4 + --duration-* in index.css).
// Every animated class ships as a motion-safe: variant so
// prefers-reduced-motion collapses it to an instant state change.
//   MOTION_ENTER   entry of a transient surface (toast/island row)
//   MOTION_EXIT    graceful dismissal
//   MOTION_FEEDBACK hover/press feedback on controls
export const MOTION_ENTER = 'motion-safe:transition-all motion-safe:duration-200 motion-safe:ease-out motion-reduce:transition-none';
export const MOTION_EXIT = 'motion-safe:transition-all motion-safe:duration-200 motion-safe:ease-in motion-reduce:transition-none';
export const MOTION_FEEDBACK = 'motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none';
