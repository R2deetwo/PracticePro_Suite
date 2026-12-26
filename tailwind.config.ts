import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

const config: Config = {
    darkMode: "class",
    content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
    "./index.html",
  ],
  theme: {
        extend: {
                // ─── TYPE ROLES (brand overhaul, docs/design/brand.md §4.2) ──
                // Three registers: Space Grotesk (display — the engineer's
                // voice), Figtree (body — the human hand, replaces Inter),
                // IBM Plex Mono (the ledger — kickers, IDs, prices).
                // var()-backed so src/index.css :root stays the single
                // source of truth (same philosophy as the color scales).
                fontFamily: {
                        display: ['var(--font-display)'],
                        sans: ['var(--font-sans)'],
                        mono: ['var(--font-mono)'],
                        // Vega register — the legal display serif. Used ONLY
                        // on /vega markup (font-vega / font-vega-italic via
                        // .theme-vega scoping in index.css); every other
                        // page keeps the geometric-sans voice.
                        vega: ['var(--font-vega-display)', 'Georgia', 'serif'],
                        // ─── MODERN WORKSPACE type register (MW) ───────────────
                        // Extracted from the owner-supplied Google Stitch design
                        // (palm_grove_court_units.html). var()-backed and SCOPED:
                        // the --font-mw-* variables and the compiled sizes below
                        // are consumed only by the Modern workspace chrome and
                        // its shared master/detail primitives (data-mw root), so
                        // Classic and the marketing surfaces keep Figtree /
                        // Space Grotesk untouched.
                        'mw-headline': ['var(--font-mw-headline)'],
                        'mw-body': ['var(--font-mw-body)'],
                        'mw-mono': ['var(--font-mw-mono)'],
                },
                colors: {
                        // ─── UX-02: SEMANTIC STATUS COLORS ────────────────────
                        // The ONE status vocabulary, CSS-var driven and
                        // theme-aware (light ramps in :root, dark ramps in
                        // .dark — see index.css). Every status map, badge,
                        // dot and toast accent converges on these instead of
                        // hand-picking from 7 raw hue scales.
                        status: {
                                success: 'rgb(var(--status-success) / <alpha-value>)',
                                warning: 'rgb(var(--status-warning) / <alpha-value>)',
                                danger: 'rgb(var(--status-danger) / <alpha-value>)',
                                info: 'rgb(var(--status-info) / <alpha-value>)',
                        },
                        background: 'hsl(var(--background))',
                        foreground: 'hsl(var(--foreground))',
                        card: {
                                DEFAULT: 'hsl(var(--card))',
                                foreground: 'hsl(var(--card-foreground))'
                        },
                        popover: {
                                DEFAULT: 'hsl(var(--popover))',
                                foreground: 'hsl(var(--popover-foreground))'
                        },
                        primary: {
                                DEFAULT: 'hsl(var(--primary))',
                                foreground: 'hsl(var(--primary-foreground))',
                                50: 'rgb(var(--color-primary-50) / <alpha-value>)',
                                100: 'rgb(var(--color-primary-100) / <alpha-value>)',
                                200: 'rgb(var(--color-primary-200) / <alpha-value>)',
                                300: 'rgb(var(--color-primary-300) / <alpha-value>)',
                                400: 'rgb(var(--color-primary-400) / <alpha-value>)',
                                500: 'rgb(var(--color-primary-500) / <alpha-value>)',
                                600: 'rgb(var(--color-primary-600) / <alpha-value>)',
                                700: 'rgb(var(--color-primary-700) / <alpha-value>)',
                                800: 'rgb(var(--color-primary-800) / <alpha-value>)',
                                900: 'rgb(var(--color-primary-900) / <alpha-value>)',
                                950: 'rgb(var(--color-primary-950) / <alpha-value>)',
                        },
                        secondary: {
                                DEFAULT: 'hsl(var(--secondary))',
                                foreground: 'hsl(var(--secondary-foreground))'
                        },
                        muted: {
                                DEFAULT: 'rgb(var(--text-muted) / <alpha-value>)',
                                foreground: 'rgb(var(--text-subtle) / <alpha-value>)'
                        },
                        accent: {
                                DEFAULT: 'hsl(var(--accent))',
                                foreground: 'hsl(var(--accent-foreground))'
                        },
                        destructive: {
                                DEFAULT: 'hsl(var(--destructive))',
                                foreground: 'hsl(var(--destructive-foreground))'
                        },
                        border: 'hsl(var(--border))',
                        input: 'hsl(var(--input))',
                        ring: 'hsl(var(--ring))',
                        chart: {
                                '1': 'hsl(var(--chart-1))',
                                '2': 'hsl(var(--chart-2))',
                                '3': 'hsl(var(--chart-3))',
                                '4': 'hsl(var(--chart-4))',
                                '5': 'hsl(var(--chart-5))'
                        },
                        // ─── THEME-AWARE NEUTRAL COLORS (Aug 2026 fix) ────────
                        // Maps Tailwind's slate/zinc/dim/white/black to the CSS
                        // variables defined in index.css. Without this mapping,
                        // bg-white, bg-slate-50, dark:bg-zinc-800, text-slate-900
                        // etc. generate hardcoded hex values from Tailwind's default
                        // palette — they NEVER respond to theme overrides.
                        // Now every theme class (.dark, .theme-midnight, .theme-oled
                        // etc.) can override --color-white, --color-slate-800, etc.
                        // and all Tailwind utilities that reference those colors
                        // will update automatically.
                        slate: {
                                50:  'rgb(var(--color-slate-50) / <alpha-value>)',
                                100: 'rgb(var(--color-slate-100) / <alpha-value>)',
                                200: 'rgb(var(--color-slate-200) / <alpha-value>)',
                                300: 'rgb(var(--color-slate-300) / <alpha-value>)',
                                400: 'rgb(var(--color-slate-400) / <alpha-value>)',
                                500: 'rgb(var(--color-slate-500) / <alpha-value>)',
                                600: 'rgb(var(--color-slate-600) / <alpha-value>)',
                                700: 'rgb(var(--color-slate-700) / <alpha-value>)',
                                800: 'rgb(var(--color-slate-800) / <alpha-value>)',
                                900: 'rgb(var(--color-slate-900) / <alpha-value>)',
                                950: 'rgb(var(--color-slate-950) / <alpha-value>)',
                        },
                        zinc: {
                                50:  'rgb(var(--color-zinc-50) / <alpha-value>)',
                                100: 'rgb(var(--color-zinc-100) / <alpha-value>)',
                                200: 'rgb(var(--color-zinc-200) / <alpha-value>)',
                                300: 'rgb(var(--color-zinc-300) / <alpha-value>)',
                                400: 'rgb(var(--color-zinc-400) / <alpha-value>)',
                                500: 'rgb(var(--color-zinc-500) / <alpha-value>)',
                                600: 'rgb(var(--color-zinc-600) / <alpha-value>)',
                                700: 'rgb(var(--color-zinc-700) / <alpha-value>)',
                                800: 'rgb(var(--color-zinc-800) / <alpha-value>)',
                                900: 'rgb(var(--color-zinc-900) / <alpha-value>)',
                                950: 'rgb(var(--color-zinc-950) / <alpha-value>)',
                        },
                        // ─── DIM SCALE (P4 batch 2) ────────────────────────────
                        // The theme-INVERTED neutral ramp (formerly the `gray` key).
                        // Every dark theme remaps these vars so dim-N AUTO-FLIPS:
                        // low shades become dark surfaces, high shades light text.
                        // Use for unpaired light classes and dark: variants that
                        // rely on the flip; converges into the batch-7 dark role
                        // layer. The `gray` name is deleted — re-adding it is a
                        // CI failure (scripts/check-design-tokens.mjs).
                        dim: {
                                50:  'rgb(var(--color-dim-50) / <alpha-value>)',
                                100: 'rgb(var(--color-dim-100) / <alpha-value>)',
                                200: 'rgb(var(--color-dim-200) / <alpha-value>)',
                                300: 'rgb(var(--color-dim-300) / <alpha-value>)',
                                400: 'rgb(var(--color-dim-400) / <alpha-value>)',
                                500: 'rgb(var(--color-dim-500) / <alpha-value>)',
                                600: 'rgb(var(--color-dim-600) / <alpha-value>)',
                                700: 'rgb(var(--color-dim-700) / <alpha-value>)',
                                800: 'rgb(var(--color-dim-800) / <alpha-value>)',
                                900: 'rgb(var(--color-dim-900) / <alpha-value>)',
                                950: 'rgb(var(--color-dim-950) / <alpha-value>)',
                        },
                        white: 'rgb(var(--color-white) / <alpha-value>)',
                        black: 'rgb(var(--color-black) / <alpha-value>)',
                        // ─── GLASS MATERIAL EDGE (shared glass foundation) ────
                        // The hairline edge register of the glass material
                        // system (src/index.css GLASS MATERIAL SYSTEM block:
                        // --glass-edge-rgb/--glass-edge-alpha). Exposed so
                        // components INSIDE a glass panel can draw dividers,
                        // separators and hover edges in the SAME register
                        // (border-glass-edge, divide-glass-edge) instead of
                        // guessing slate/zinc per theme. The material classes
                        // themselves draw the panel edge via box-shadow —
                        // this key is for edges WITHIN a glass surface.
                        glass: {
                                edge: 'rgb(var(--glass-edge-rgb) / <alpha-value>)',
                        },
                        // ─── Premium Portal Design Tokens ──────────────────────
                        // Used by the portal pages (ClientDashboard, TenantPortal)
                        // to create the soft, elevated, borderless aesthetic.
                        brand: {
                                primary: '#10b981',      // Emerald green — keeps your brand identity
                                surface: '#F8FAF6',      // Very light off-white with a hint of green
                                card: '#FFFFFF',          // Pure white for card elevation
                        },
                        // ─── SEMANTIC ROLE TOKENS (P4, docs/design/TOKENS.md) ──
                        // Exact aliases of the neutral scale vars — a class swap
                        // (text-slate-900 → text-strong) is zero-visual-change by
                        // construction: same var, same value, every theme. The old
                        // shadcn `muted` entry (hsl(var(--muted)) — var never
                        // defined, zero usages) was repurposed into this layer.
                        //
                        // BRAND HIERARCHY (Unified Pass 2026-12-15, documented
                        // without changing any active hex): PracticePro (parent)
                        // = emerald green; Vega = royal/navy blue #1E3A8A-#2563EB
                        // (the Seal register below); Atrium = warm amber-orange
                        // LOGO (#EAB308 tile / #F59E0B / #D97706 family) with
                        // deliberately EMERALD-green UI highlights — Atrium's
                        // buttons and active accents wear the parent's green so
                        // the suite reads as one family at UI scale; Komplete =
                        // amber + royal blue in its ICON MARK ONLY (the Twin
                        // Coins — resolved hex in public/brand/komplete/
                        // favicon.svg + ProductMarks.tsx, never here).
                        // NOTE: a Tailwind color key serves every utility prefix
                        // (text-/bg-/border-), so border roles get DISTINCT key
                        // names (hairline/edge) that alias the --border-* vars —
                        // sharing the `subtle`/`strong` keys would have made
                        // border-subtle resolve to the TEXT value (slate-400),
                        // caught by the built-CSS equivalence check.
                        strong:  'rgb(var(--text-strong) / <alpha-value>)',      // = slate-900
                        body:    'rgb(var(--text-body) / <alpha-value>)',        // = slate-700
                        subtle:  'rgb(var(--text-subtle) / <alpha-value>)',     // = slate-400
                        hairline: 'rgb(var(--border-subtle) / <alpha-value>)',   // border-hairline = slate-200
                        edge:    'rgb(var(--border-strong) / <alpha-value>)',    // border-edge = slate-300
                        surface: {
                                DEFAULT: 'rgb(var(--bg-surface) / <alpha-value>)',   // = slate-50
                                2: 'rgb(var(--bg-surface-2) / <alpha-value>)',       // = slate-100
                        },
                        // ─── PRODUCT PAGE ACCENTS (product-page rebrand) ─────
                        // Vega ("The Night Chambers"): the page runs on a
                        // near-black night ground; gilt is the brass accent
                        // (rules, numerals, CTA fills), gilt-bright the text
                        // register on night, parchment the display type, and
                        // claret the seals/ribbon marks. night/night-2 are
                        // the ground + panel surfaces.
                        vega: {
                                claret: 'rgb(var(--color-vega-claret) / <alpha-value>)',
                                'claret-deep': 'rgb(var(--color-vega-claret-deep) / <alpha-value>)',
                                'claret-bright': 'rgb(var(--color-vega-claret-bright) / <alpha-value>)',
                                gilt: 'rgb(var(--color-vega-gilt) / <alpha-value>)',
                                'gilt-bright': 'rgb(var(--color-vega-gilt-bright) / <alpha-value>)',
                                ink: 'rgb(var(--color-vega-ink) / <alpha-value>)',
                                'ink-soft': 'rgb(var(--color-vega-ink-soft) / <alpha-value>)',
                                night: 'rgb(var(--color-vega-night) / <alpha-value>)',
                                'night-2': 'rgb(var(--color-vega-night-2) / <alpha-value>)',
                                parchment: 'rgb(var(--color-vega-parchment) / <alpha-value>)',
                        },
                        // Atrium ("The Well-Kept Estate"): emerald + a warm
                        // clay supporting tone + cream base surface.
                        // (The R32 terracotta rebrand was reverted by owner
                        // order — Atrium returns to its emerald register.)
                        atrium: {
                                emerald: 'rgb(var(--color-atrium-emerald) / <alpha-value>)',
                                clay: 'rgb(var(--color-clay) / <alpha-value>)',
                                cream: 'rgb(var(--color-cream) / <alpha-value>)',
                        },
                        // ─── MODERN WORKSPACE TOKENS (MW) — Stitch-extracted ──────
                        // The Modern workspace's own surface ladder, text/line
                        // roles, status trio and PRODUCT-SCOPED accent. Every
                        // entry is a CSS variable defined in index.css under
                        // [data-mw] (light) and .dark [data-mw] (dark), so the
                        // same utility resolves per theme. The accent family
                        // (--mw-accent*) reads the active app skin's
                        // --color-primary-* ramp: Atrium jade, Vega/Komplete
                        // blue — never a hardcoded product colour.
                        mw: {
                                base: 'rgb(var(--mw-base) / <alpha-value>)',
                                surface: {
                                        DEFAULT: 'rgb(var(--mw-surface-1) / <alpha-value>)',
                                        1: 'rgb(var(--mw-surface-1) / <alpha-value>)',
                                        2: 'rgb(var(--mw-surface-2) / <alpha-value>)',
                                        3: 'rgb(var(--mw-surface-3) / <alpha-value>)',
                                        4: 'rgb(var(--mw-surface-4) / <alpha-value>)',
                                },
                                fg: 'rgb(var(--mw-fg) / <alpha-value>)',
                                'fg-muted': 'rgb(var(--mw-fg-muted) / <alpha-value>)',
                                'fg-subtle': 'rgb(var(--mw-fg-subtle) / <alpha-value>)',
                                line: 'rgb(var(--mw-line) / <alpha-value>)',
                                'line-strong': 'rgb(var(--mw-line-strong) / <alpha-value>)',
                                success: 'rgb(var(--mw-success) / <alpha-value>)',
                                'success-container': 'rgb(var(--mw-success-container) / <alpha-value>)',
                                'on-success-container': 'rgb(var(--mw-on-success-container) / <alpha-value>)',
                                'success-text': 'rgb(var(--mw-success-text) / <alpha-value>)',
                                warning: 'rgb(var(--mw-warning) / <alpha-value>)',
                                'warning-container': 'rgb(var(--mw-warning-container) / <alpha-value>)',
                                'on-warning-container': 'rgb(var(--mw-on-warning-container) / <alpha-value>)',
                                'warning-text': 'rgb(var(--mw-warning-text) / <alpha-value>)',
                                danger: 'rgb(var(--mw-danger) / <alpha-value>)',
                                'danger-container': 'rgb(var(--mw-danger-container) / <alpha-value>)',
                                'on-danger-container': 'rgb(var(--mw-on-danger-container) / <alpha-value>)',
                                'danger-text': 'rgb(var(--mw-danger-text) / <alpha-value>)',
                                accent: 'rgb(var(--mw-accent) / <alpha-value>)',
                                'on-accent': 'rgb(var(--mw-on-accent) / <alpha-value>)',
                                'accent-text': 'rgb(var(--mw-accent-text) / <alpha-value>)',
                                'accent-container': 'rgb(var(--mw-accent-container) / <alpha-value>)',
                                'on-accent-container': 'rgb(var(--mw-on-accent-container) / <alpha-value>)',
                                'accent-hover': 'rgb(var(--mw-accent-hover) / <alpha-value>)',
                        },
                },
                // ─── BORDER RADIUS (3 tokens, enforced) ─────────────────────────
                // sm  = 6px   → Buttons, inputs, badges, pills
                // md  = 12px  → Cards, modals, banners
                // lg  = 20px  → Hero sections, landing cards, bottom sheets
                // premium/icon kept for backward compat (mapped to lg/md)
                borderRadius: {
                        sm: '6px',
                        md: '12px',
                        lg: '20px',
                        xl: '20px',         // alias — old rounded-xl now = rounded-lg
                        '2xl': '20px',      // alias — old rounded-2xl now = rounded-lg
                        '3xl': '24px',      // hero cards only
                        full: '9999px',
                        premium: '20px',    // alias to lg (backward compat)
                        icon: '12px',       // alias to md (backward compat)
                        // Modern Workspace (Stitch): 8px control radius (inputs,
                        // buttons, icon triggers) and 12px card/table radius.
                        mw: '8px',
                        'mw-lg': '12px',
                },
                // ─── SHADOW (4 elevation levels, enforced) ───────────────────────
                // elevation-1 = buttons at rest
                // elevation-2 = cards, list items
                // elevation-3 = modals, dropdowns, popovers
                // elevation-4 = floating elements (tooltips, bottom sheets)
                // soft/softer/premium kept as aliases for backward compat
                boxShadow: {
                        'elevation-1': '0 1px 2px 0 rgb(0 0 0 / 0.05)',
                        'elevation-2': '0 1px 3px 0 rgb(0 0 0 / 0.08), 0 1px 2px -1px rgb(0 0 0 / 0.04)',
                        'elevation-3': '0 4px 6px -1px rgb(0 0 0 / 0.08), 0 2px 4px -2px rgb(0 0 0 / 0.04)',
                        'elevation-4': '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.05)',
                        // Aliases for backward compat
                        sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
                        DEFAULT: '0 1px 3px 0 rgb(0 0 0 / 0.08), 0 1px 2px -1px rgb(0 0 0 / 0.04)',
                        md: '0 4px 6px -1px rgb(0 0 0 / 0.08), 0 2px 4px -2px rgb(0 0 0 / 0.04)',
                        lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.05)',
                        soft: '0 1px 3px 0 rgb(0 0 0 / 0.08), 0 1px 2px -1px rgb(0 0 0 / 0.04)',
                        softer: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
                        premium: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.05)',
                },
                // ─── TYPOGRAPHY SCALE (enforced) ────────────────────────────────
                // 8 sizes total: 2 micro + 6 standard.
                // BAN arbitrary values (text-[11px], text-[13px]) — use these.
                fontSize: {
                        '3xs': ['0.5rem',   { lineHeight: '0.75rem',   letterSpacing: '0.02em' }],     // 8px  / 12px
                        '2xs': ['0.625rem', { lineHeight: '0.875rem',   letterSpacing: '0.02em' }],     // 10px / 14px
                        'xs':  ['0.75rem',  { lineHeight: '1rem',       letterSpacing: '0.01em' }],     // 12px / 16px
                        'sm':  ['0.875rem', { lineHeight: '1.25rem',    letterSpacing: '0' }],         // 14px / 20px
                        'base':['1rem',     { lineHeight: '1.5rem',     letterSpacing: '0' }],         // 16px / 24px
                        'lg':  ['1.125rem', { lineHeight: '1.75rem',    letterSpacing: '-0.01em' }],   // 18px / 28px
                        'xl':  ['1.25rem',  { lineHeight: '1.75rem',    letterSpacing: '-0.02em' }],   // 20px / 28px
                        '2xl': ['1.5rem',   { lineHeight: '2rem',       letterSpacing: '-0.02em' }],   // 24px / 32px
                        '3xl': ['1.875rem', { lineHeight: '2.25rem',    letterSpacing: '-0.03em' }],   // 30px / 36px
                        // ─── MODERN WORKSPACE scale (Stitch-extracted, px-exact) ──
                        // Scoped by convention: these names are applied only inside
                        // data-mw surfaces (Modern chrome + shared master/detail
                        // primitives), never on the global product typography.
                        'headline-lg': ['26px', { lineHeight: '32px', letterSpacing: '-0.4px', fontWeight: '700' }],
                        'headline-md': ['18px', { lineHeight: '24px', letterSpacing: '-0.2px', fontWeight: '700' }],
                        'headline-sm': ['15px', { lineHeight: '20px', letterSpacing: '-0.1px', fontWeight: '600' }],
                        'title-md':    ['14px', { lineHeight: '20px', letterSpacing: '0px',   fontWeight: '600' }],
                        'body-md':     ['13px', { lineHeight: '18px', letterSpacing: '0px',   fontWeight: '400' }],
                        'body-sm':     ['12px', { lineHeight: '16px', letterSpacing: '0px',   fontWeight: '400' }],
                        'label-lg':    ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '600' }],
                        'label-md':    ['12px', { lineHeight: '14px', letterSpacing: '0.3px', fontWeight: '600' }],
                        'label-sm':    ['12px', { lineHeight: '14px', letterSpacing: '0.4px', fontWeight: '600' }],
                        'mono-sm':     ['12px', { lineHeight: '14px', letterSpacing: '0px',   fontWeight: '500' }],
                },
                // Stitch transitionDuration: state changes settle in 120ms.
                transitionDuration: {
                        'state-change': '120ms',
                },
                letterSpacing: {
                        'wide-label': '0.05em',
                        wider: '0.05em',
                        widest: '0.1em',
                },
        }
  },
  plugins: [tailwindcssAnimate],
};
export default config;
