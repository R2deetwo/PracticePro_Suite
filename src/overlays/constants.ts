/**
 * Z_TIERS / Z_CLASS — Single source of truth for overlay z-index stacking.
 *
 * UX-18 (z-index governance): the codebase used to carry 125 hardcoded
 * `z-[NNNN]` literals across 60+ files. Every one of them now maps to a
 * named tier below; ESLint bans raw `z-[NNNN]` outside this file, so a
 * new overlay must take a tier (or consciously add one here, with a
 * comment, next to its neighbours).
 *
 * The values are the ladder the codebase already used — this file gives
 * it names and one home, it does not renumber history. Two deliberate
 * corrections shipped with the migration (both audit findings):
 *   - `modal` is 3000 (the real modal tier). The previous idealised
 *     value of 300 put registry-path ModalShell dialogs UNDER the bottom
 *     nav (1000), side panels (2000) and every legacy-path modal (3000).
 *   - `banner` is 9990 (top chrome). The previous idealised value of 500
 *     put the (still unmounted) BannerLayer under every legacy banner.
 *
 * Semantic aliases (toast vs systemAlert, banner vs checklist) share a
 * value today; splitting them later is a one-line change here.
 *
 * Use Z_TIERS for `style={{ zIndex }}` and Z_CLASS for Tailwind
 * classNames. Z_CLASS strings are static literals so the Tailwind
 * scanner generates the utilities from this file.
 */

// ── Local chrome — inside a panel/editor stacking context ──────────────
// Absolute values here are local: they only fight siblings inside the
// same panel, so the numbers stay small and dense.
const LOCAL = {
  /** R80: the interactive preview's dim veil (gray-out-the-rest) —
   * above the capture pixels, below every zone/hint/menu layer. */
  captureDim: 5,
  /** DraftPro page-number stamp (opt-in printed page chrome): above the
   * page-sheet decoration layers, BELOW the editor body (z-20) so a stamp
   * can never paint over body text and “slice” a line. */
  pageStamp: 15,
  /** In-capture hint zones (VegaAppShot/DashboardHotspots) — above the
   *  capture's expand hit-area, below the three menu hotspots (z-20). */
  captureHint: 15,
  /** R82: the interactive preview's per-date calendar buttons — above
   *  the zone rings (z-15) so every date stays clickable, below the
   *  flip stage. */
  captureDate: 16,
  /** R82: the interactive preview's calendar flip stage — the 3D card
   *  that turns over to the clicked date's day view; above the date
   *  buttons, below the floating hint notes (z-25). */
  captureFlip: 17,
  /** R80: the interactive preview's floating hint notes — above the
   * zones and the calendar flip, below the menu hotspots (z-20). */
  captureHintNote: 25,
  /** In-panel dropdown menu (TaskList status menu). */
  panelDropdown: 50,
  /** Sticky sub-bars, in-panel menus and their close veils, loading veils. */
  panelRaise: 60,
  /** Editor toolbar menus (one above their z-60 close veils). */
  panelMenu: 61,
  /** In-content floating notices/shortcuts (demo banner, editor assists). */
  panelFloat: 70,
  /** Editor side dock (above its z-70 floating buttons). */
  panelDock: 71,
  /** In-panel choice dialogs, tab menus, avatar menus, mobile search. */
  panelOverlay: 100,
  /** Test-controls panel, avatar-stack hover raise. */
  panelTop: 110,
} as const;

/**
 * AUDIT REMEDIATION P2-12 (2026-12-18): the skip links need the FOCUS
 * variant of the site-overlay tier as a COMPLETE class literal — an
 * interpolated `focus:${Z_CLASS.siteOverlay}` never generated CSS (the
 * scanner only extracts whole class tokens). The literal lives here, the
 * gate-exempt home of the ladder; it deliberately sits OUTSIDE Z_CLASS so
 * the Z_CLASS↔Z_TIERS 1:1 governance map (zTiers.test) is unchanged —
 * this is a variant of the existing 300 rung, not a new rung.
 */
export const SITE_OVERLAY_FOCUS = 'focus:z-[300]';

// ── Shells — marketing sites and product app shells ───────────────────
const SHELL = {
  /** Command palette dialog. */
  palette: 200,
  /** Mobile quick-actions dock (site shells). */
  shellDock: 210,
  /** Floating action buttons (site shells). */
  shellFab: 220,
  /** Mobile menu sheets (site shells). */
  shellMenu: 240,
  /** Fixed site headers. */
  shellHeader: 250,
  /** Marketing lightbox. */
  lightbox: 280,
  /** Marketing hotspot popovers. */
  hotspot: 290,
  /** Skip-links, SCM partial-payment overlay. */
  siteOverlay: 300,
} as const;

// ── Mobile chrome ──────────────────────────────────────────────────────
const MOBILE = {
  /** Bottom nav bars; DraftProEditor blocking veil rides the same rung. */
  bottomNav: 1000,
  /** Sheet backdrops above the nav; ALOA FAB. */
  bottomNavVeil: 1001,
  /** Sheets above the nav. */
  bottomNavSheet: 1002,
  /** PWA install card (2026-12-13) — above nav + FAB veil, below the
   *  bulk-action bar: a passive nudge never outranks a working surface. */
  installPrompt: 1090,
  /** Bulk-action bar. */
  bulkBar: 1100,
} as const;

// ── Portal-rendered shell popovers ────────────────────────────────────
const SHELL_POPOVER = {
  /** Portal-rendered popover menus launched from the shells' identity
   *  chrome — the workspace switcher dropdown (Classic sidebar header,
   *  Modern icon rail, mobile app bar). The menu must overlay every piece
   *  of page chrome around its anchor (app header z-40, mobile bottom nav
   *  1000, PWA install card 1090, bulk-action bar 1100), yet stay under
   *  docked panels / modals / system chrome — it is transient navigation,
   *  not a modal surface. It renders through createPortal(document.body)
   *  because the shells' own stacking contexts (backdrop-blur icon rails,
   *  sticky headers) trap any in-flow z-value beneath the very bars the
   *  menu has to clear (owner report 2026-12-20: the rail dropdown painted
   *  under the app header). Above bulkBar — an actively-opened menu is a
   *  working surface and must never be covered by a passive bar. */
  shellPopover: 1200,
} as const;

// ── Docked panels ──────────────────────────────────────────────────────
const DOCKED = {
  /** Side-panel backdrop (ALOA). */
  panelVeil: 1999,
  /** Side panels: ALOA panel, lock screen, admin compose modals, editor embed picker. */
  sidePanel: 2000,
  /** DockedModal backdrop. */
  dockedVeil: 2100,
  /** DockedModal panel. */
  docked: 2101,
} as const;

// ── The modal ladder ───────────────────────────────────────────────────
// 3000 is THE modal tier (legacy Modal.tsx + ModalShell + direct fixed
// modals). Everything above it is a surface that opens FROM a modal:
const MODAL = {
  /** R89 (ergonomics pass): the persistent "What's New" announcement pill.
   * Sits ABOVE the docked panels + bottom chrome so it is visible while
   * browsing, but BELOW every modal — a persistent promo pill must never
   * cover focused modal work (owner finding 2026-12-12: the floater at
   * toastSub 9998 sat ON TOP of the document preview overlay and covered
   * the thumbnail strip's first page numbers). Transient toasts stay at
   * their own rungs — only the persistent pill moved. */
  whatsNew: 2900,
  /** Background setup progress pill (2026-12-16, owner brief §4): the
   * non-blocking "Setting up your office… → ready" status indicator shown
   * while the onboarding blueprint seeds in the background. A PASSIVE
   * status surface — same rule as whatsNew: visible while browsing, but
   * never covers focused modal work, so it sits under the modal tier. */
  setupProgress: 2950,
  /** Terms-acceptance bar (below modals so its dimmer never covers them). */
  termsBar: 2990,
  /** THE modal tier — both render paths (registry ModalShell, legacy Modal). */
  modal: 3000,
  /** Modal opened from a modal (SmartMatter); APK update banner. */
  modalRaised: 4000,
  /** Drawer opened from a modal — backdrop (service-charge bars). */
  drawerVeil: 4500,
  /** Drawer opened from a modal — panel. */
  drawer: 4501,
  /** Receipts / unit-ledger (second modal stack). */
  modalStack: 4600,
  /** Drawer opened FROM A DRAWER (interaction-audit nested-drawer rung,
   *  2026-12-19): unit-scoped message composer over the unit-detail drawer
   *  (4501) and the Quick Payment Drawer when hosted inside that same
   *  drawer — the old same-runt stacking survived only on DOM order.
   *  Strictly above drawer/modalStack, strictly below modalPeak. */
  nestedDrawerVeil: 4700,
  /** Drawer opened from a drawer — panel. */
  nestedDrawer: 4701,
  /** Document preview — top of the modal ladder. */
  modalPeak: 5000,
  /** Hover tooltip (the ONE shared viewport-safe Tooltip) — must sit
   *  ABOVE every product overlay it can be hovered over (document
   *  preview is the top of the modal ladder), yet below system chrome
   *  (toasts, print preview, banners). 2026-12-01 tooltip anti-clipping
   *  standard: portal-rendered, measured, viewport-clamped. */
  tooltip: 5100,
} as const;

// ── System chrome — global surfaces above all product UI ───────────────
const SYSTEM = {
  /** Print preview drawer — backdrop / panel. */
  printVeil: 9000,
  /** Print preview drawer — panel. */
  print: 9001,
  /** Landing assistant (marketing) — proactive nudge bubble. */
  alaoNudge: 9300,
  /** Landing assistant (marketing) — panel + click-away veil. */
  alaoPanel: 9400,
  /** Contact-sales drawer (marketing) — backdrop / panel. */
  contactVeil: 9500,
  /** Contact-sales drawer (marketing) — panel. */
  contact: 9600,
  /** Getting-started checklist; banner-layer scaffold rides this rung. */
  checklist: 9990,
  /** Alias for the (unmounted) BannerLayer scaffold. */
  banner: 9990,
  /** Refresh toasts, what's-new, billing monitor — just under toasts. */
  toastSub: 9998,
  /** Standard toast stack. */
  toast: 9999,
  /** Confirm dialogs, context menus, tours, cookie consent, connection status. */
  systemAlert: 9999,
  /** Version-refresh banner, client receipt overlay, top lightbox, skip-links. */
  refreshBanner: 10000,
  /** Layout diagnostics overlay (?layoutdebug=1 — dev/founder tool). Above
   * every product surface incl. the refresh banner so it can measure them;
   * below crash screens. Genuinely no rung existed for dev tooling. */
  diagnostics: 10001,
  /** Boot splash (consumer + founder APKs) - the full-viewport brand
   *  stage that owns the screen until the first authenticated frame is
   *  ready. Above diagnostics (it is the screen, not a tool over it),
   *  below crash screens. Genuinely no rung existed for boot chrome. */
  splash: 10002,
  /** Crash screens — nothing renders above this. */
  crashScreen: 99999,
} as const;

export const Z_TIERS = {
  ...LOCAL,
  ...SHELL,
  ...MOBILE,
  ...SHELL_POPOVER,
  ...DOCKED,
  ...MODAL,
  ...SYSTEM,
} as const;

export type ZTier = keyof typeof Z_TIERS;

/**
 * Z_CLASS — Tailwind className twin of Z_TIERS.
 * Static string literals (not derived) so the Tailwind content scanner
 * generates every `z-[NNNN]` utility from this file alone; the unit
 * test (tests/unit/zTiers.test.ts) asserts Z_CLASS ≡ Z_TIERS so the
 * two can never drift.
 */
export const Z_CLASS = {
  // LOCAL
  captureDim: 'z-[5]',
  pageStamp: 'z-[15]',
  captureHint: 'z-[15]',
  captureDate: 'z-[16]',
  captureFlip: 'z-[17]',
  captureHintNote: 'z-[25]',
  panelDropdown: 'z-[50]',
  panelRaise: 'z-[60]',
  panelMenu: 'z-[61]',
  panelFloat: 'z-[70]',
  panelDock: 'z-[71]',
  panelOverlay: 'z-[100]',
  panelTop: 'z-[110]',
  // SHELL
  palette: 'z-[200]',
  shellDock: 'z-[210]',
  shellFab: 'z-[220]',
  shellMenu: 'z-[240]',
  shellHeader: 'z-[250]',
  lightbox: 'z-[280]',
  hotspot: 'z-[290]',
  siteOverlay: 'z-[300]',

  // MOBILE
  bottomNav: 'z-[1000]',
  bottomNavVeil: 'z-[1001]',
  bottomNavSheet: 'z-[1002]',
  // PWA install card (2026-12-13): floats above the bottom nav and the
  // ALOA FAB veil (its offsets clear them physically), below the bulk
  // action bar and every modal — a passive nudge must never outrank a
  // working surface.
  installPrompt: 'z-[1090]',
  bulkBar: 'z-[1100]',
  // Portal-rendered shell popovers (workspace switcher dropdown).
  shellPopover: 'z-[1200]',
  // DOCKED
  panelVeil: 'z-[1999]',
  sidePanel: 'z-[2000]',
  dockedVeil: 'z-[2100]',
  docked: 'z-[2101]',
  // MODAL
  whatsNew: 'z-[2900]',
  setupProgress: 'z-[2950]',
  termsBar: 'z-[2990]',
  modal: 'z-[3000]',
  modalRaised: 'z-[4000]',
  drawerVeil: 'z-[4500]',
  drawer: 'z-[4501]',
  modalStack: 'z-[4600]',
  nestedDrawerVeil: 'z-[4700]',
  nestedDrawer: 'z-[4701]',
  modalPeak: 'z-[5000]',
  tooltip: 'z-[5100]',
  // SYSTEM
  printVeil: 'z-[9000]',
  print: 'z-[9001]',
  alaoNudge: 'z-[9300]',
  alaoPanel: 'z-[9400]',
  contactVeil: 'z-[9500]',
  contact: 'z-[9600]',
  checklist: 'z-[9990]',
  banner: 'z-[9990]',
  toastSub: 'z-[9998]',
  toast: 'z-[9999]',
  systemAlert: 'z-[9999]',
  refreshBanner: 'z-[10000]',
  diagnostics: 'z-[10001]',
  splash: 'z-[10002]',
  crashScreen: 'z-[99999]',
} as const;

export type ZClassName = keyof typeof Z_CLASS;
