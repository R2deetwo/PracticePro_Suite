# Design Tokens — Inventory, Semantic Layer & Migration Plan

**Status:** Token set defined ✅ · Batch 1 (Task components) ✅ · Batch 2 (gray scale eliminated → `dim` + slate convergence) ✅ · **§6 token reconciliation shipped 2026-12-26 ✅** (the current architecture; §§1–5 below are the dated inventory and migration history that led to it) · Batches 3–N planned
**Source of truth:** `src/index.css` (variables) · `tailwind.config.ts` (utility mapping) · `src/utils/designTokens.ts` (shared class constants)
**Migration rule:** a component migrates from a scale class to a role token **only when the token aliases the exact same CSS variable** — the refactor is zero-visual-change *by construction* (same variable, same value, under every theme).

---

## 1. Full variable inventory (as of 2026-09-14)

### 1a. Landing-page brand tokens (`:root`)

| Token | Value | Used for |
|-------|-------|----------|
| `--color-ink` | `#0B1220` | Landing hero text (near-black navy) |
| `--color-paper` | `#FBFBF9` | Landing page background (warm paper) |
| `--color-sage` | `#EEF2EB` | Soft sage section background |
| `--color-moss` | `#16A34A` | Brand moss green (logo green) |
| `--color-amber` | `#D97706` | Amber accent (highlights) |
| `--color-emerald` | `#059669` | Emerald accent (success-adjacent) |

### 1b. App functional tokens (`:root`, overridden per theme)

| Token | Light value | Notes |
|-------|-------------|-------|
| `--bg-main` | `248 250 252` | Page background |
| `--bg-card` | `255 255 255` | Card surface |
| `--text-main` | `15 23 42` | Primary text |
| `--text-muted` | `100 116 139` | Secondary text |
| `--primary-accent` / `--primary-light` | `22,163,74` / `220,252,231` | Brand accents |
| `--success` / `--warning` / `--danger` | `16,185,129` / `245,158,11` / `239,68,68` | Status |
| `--radius-sm/md/lg/xl` | `0.5/0.75/1/1.5rem` | Radii |
| `--duration-fast/base/slow`, `--ease-out`, `--ease-in-out` | — | Motion |
| `--shadow-sm/md/lg`, `--shadow-card*`, `--border-card*`, `--radius-card*` | — | Landing card kit |

### 1c. Neutral scales (Tailwind-mapped, theme-overridable)

All scales are mapped in `tailwind.config.ts` to `rgb(var(--color-*) / <alpha-value>)`, so **every `slate-*`/`zinc-*`/`dim-*` class is variable-backed and theme-aware**:

| Scale | Occurrences (src/components) | Role in the app |
|-------|------------------------------|-----------------|
| `slate-*` | 8,655 | **Light-mode workhorse** — text/borders/surfaces |
| `zinc-*` | 6,351 | **Dark-mode workhorse** — explicit `dark:` variants (5,798 `dark:`-prefixed neutral classes) |
| `dim-*` | 373 | **Theme-inverted neutral ramp** (formerly `gray-*`, renamed batch 2) — auto-flips in every dark/colored theme; converges into the batch-7 dark role layer |
| `white`/`black` | — | Var-backed (`.dark` flips both) |

Top shades: `zinc-700` (1,703) · `zinc-800` (1,433) · `slate-200` (1,432) · `slate-400` (1,330) · `slate-500` (1,292) · `slate-100` (1,049).

**Consistency verdict:** the same semantic role (e.g. "muted text") can still render as `slate-400`, `slate-500` or `dim-400` depending on the file — that drift is what batches 3–7 retire as each area moves to role tokens. The theme layer is consistent (`.dark` flips `white`/`black`/`dim` and pins `zinc`/`slate`), so the drift is hue-level, not theme-level.

### 1d. Brand scale

`--color-primary-50…950` (moss green ramp, `primary-500` = `#16A34A`), exposed as `primary-*` utilities, plus the Premium Portal tokens (`brand.primary/surface/card`).

### 1e. Dead config (flagged, not removed)

The shadcn-style HSL token block in `tailwind.config.ts` (`background`, `foreground`, `card`, `popover`, `secondary`, `accent`, `destructive`, `border`, `input`, `ring`, `chart-*`, bare `primary` DEFAULT) has **zero component usages** and its HSL variables are **not defined anywhere**. The `muted` key was repurposed for the semantic layer (Batch 1); the rest is inert and safe to leave until a cleanup pass.

---

## 2. The semantic role layer (new, Batch 1)

Defined in `src/index.css` as **variable references, not literals** — they track every theme override automatically:

```css
--text-strong:   var(--color-slate-900);   /* headings, emphasized text   */
--text-body:     var(--color-slate-700);   /* body copy                   */
--text-muted:    var(--color-slate-500);   /* secondary text, captions    */
--text-subtle:   var(--color-slate-400);   /* placeholders, timestamps    */
--bg-surface:    var(--color-slate-50);    /* page/inset backgrounds      */
--bg-surface-2:  var(--color-slate-100);   /* nested surfaces, hover fill */
--border-subtle: var(--color-slate-200);   /* default borders, dividers   */
--border-strong: var(--color-slate-300);   /* emphasized borders          */
```

Tailwind keys (`tailwind.config.ts`): `strong`, `body`, `subtle`, `hairline` (class `border-hairline` = `--border-subtle`), `edge` (class `border-edge` = `--border-strong`), `surface` (`DEFAULT`/`2`), `muted` (redefined from the dead shadcn entry).

> **Why border keys have distinct names:** a Tailwind color key serves *every* utility prefix (`text-`/`bg-`/`border-`). Sharing the `subtle`/`strong` keys would have made `border-subtle` resolve to the TEXT variable (`--text-subtle`, slate-400) instead of the border one (slate-200). The first built-CSS equivalence check caught exactly this during batch 1 — `border-hairline`/`border-edge` are the fix.

**Why aliases, not new values:** replacing `text-slate-900` with `text-strong` compiles to `rgb(var(--text-strong))` = `rgb(var(--color-slate-900))` — the identical declaration under every theme. This is the zero-visual-change guarantee.

**Verification method (used for batch 1):** production build → extract the generated rule for each new class and its old counterpart from `dist/assets/*.css` → confirm the declarations differ only by variable name → confirm the alias lines (`--text-strong: var(--color-slate-900)` etc.) exist in the built CSS. Resolved values are identical by construction, so rendered pixels are unchanged; on-device confirmation rides along with the next APK build.

**Migration discipline:** a class is only swapped when the token aliases its exact variable. E.g. `text-slate-600` (no exact token yet) stays as-is until a decision is made about whether body text converges to 600 or 700 — that's a *visual* decision, not a refactor. Dark-mode classes (`dark:text-zinc-*`) are deliberately untouched in Batch 1; they get their own role layer (`--text-strong-dark` etc.) in a later batch after the light layer proves out.

### 2b. Batch 2 — why "gray → slate everywhere" was impossible, and what shipped instead

The batch plan's original line ("gray → slate, mechanical") assumed the two scales only differ by hue. **They do not.** Per-theme analysis of all 10 theme combinations (`scripts/compare_gray_slate.py`, `dark_gray_zinc_map.py`) found:

- **Light (`:root`):** gray-N vs slate-N differ by ≤ 8/255 per channel — genuinely sub-perceptual.
- **`.dark`:** `gray` is remapped to the inverted zinc ramp (auto-flips: low shades → dark surfaces, high shades → light text) while `slate` is *pinned* at light-theme values. An unpaired `text-gray-800` is light text on dark bg; the same element as `text-slate-800` would be **invisible**.
- **Colored themes (midnight, oled, neon-cyber, …):** gray and slate get *independently authored* ramps — `dark:gray-N → dark:zinc-M` carries 15–51/255 deltas; there is no non-gray class that matches gray-N across all themes.

So the only zero-visual-change elimination is a **rename**, not a remap:

| Rule | Pattern | Target | Why it's exact |
|------|---------|--------|----------------|
| D | gray class under `dark:` | `dim-N` | same variable, renamed |
| S | light gray + same-utility `dark:` partner **in the same string literal** | `slate-N` | dark covered by partner (`.dark .dark\:*` always outspecifies); light delta ≤ 8/255 |
| X | everything else (auto-flip reliance, ternary branches, cross-literal pairing) | `dim-N` | same variable, renamed |

- New Tailwind key **`dim`** maps `--color-dim-50…950` — the variables formerly named `--color-gray-*`, values untouched in all 9 theme blocks (verified: 99/99 var lines byte-identical).
- The **`gray` key is deleted** from `tailwind.config.ts` — any future `gray-*` class silently generates no CSS, so the CI gate now **hard-fails on any gray-* occurrence**.
- Rule S is restricted to a single string literal because a ternary can put mutually-exclusive branches on one line (`x ? 'bg-gray-100' : 'bg-white dark:bg-zinc-900'`) — line-level pairing would convert the light branch to slate and break its dark auto-flip.
- Totals: 779 occurrences in 67 files → **406 slate + 373 dim**; built-CSS proof (`scripts/batch2_css_proof.py`): all 42 dim selectors declaration-identical to their gray predecessors, 0 gray selectors residual, 0 `var(--color-gray-*)` refs.
- `dim` is a **transitional name**: those 373 usages rely on the theme auto-flip and converge into the batch-7 dark role layer (`--text-strong-dark` etc.).

---

## 3. Batch plan

| Batch | Scope | Files (approx.) | Status |
|-------|-------|-----------------|--------|
| 1 | Task components: `TasksView`, `TaskList`, `TaskDetailModal`, `TasksWidget`, `UserTaskSummaryPanel` — 96 class swaps (incl. `hover:`/`focus:` variants); `divide-slate-*` and non-exact shades deliberately held | 5 | ✅ done (this round) |
| 2 | Orphan `gray-*` elimination — **executed as a rename + split**, see §2b: 406 paired classes → `slate-*` (light-side convergence, dark covered by existing `dark:` partners); 373 auto-flip/dark-variant classes → new `dim-*` key mapped to the SAME variables (renamed `--color-dim-*`); `gray` Tailwind key deleted | 67 | ✅ done |
| 3 | Financial components (`BillingView`, `BillingMonitorView`, `reports/FinancialReports`, invoice/receipt details) | ~15 | planned |
| 4 | Messaging components (`MessagesView`, `messaging/*`, `aloa/*`) | ~20 | planned |
| 5 | Settings & modals (`settings/*`, `modals/*`) | ~55 | planned |
| 6 | Details & forms (`details/*`, `forms/*`) | ~57 | planned |
| 7 | Dark-mode role layer (`--text-strong-dark` etc.) + `dark:` pair consolidation | — | planned, needs design |
| 8 | Landing page: converge on `--color-ink/paper/sage` brand tokens where they already match | 1 | planned |

## 4. Enforcement decision (recorded, updated batch 2)

**Hard gate — gray zero-tolerance:** `scripts/check-design-tokens.mjs` (CI via `tests.yml`) counts neutral-scale usage in `src/` against a committed baseline (`scripts/.token-baseline.json`). Since batch 2 the `gray` Tailwind key **no longer exists** — any `gray-*` class generates no CSS at all, so the gate **fails on any gray-* occurrence** (was: growth-only ban). It **warns** when `slate-*`/`zinc-*` grow in already-migrated files. Rationale: a hard ban on all scales is premature until the semantic layer covers dark-mode roles (batch 7).

**Revisit trigger:** flip `slate-*`/`zinc-*` growth to *fail* (per-file allowlist for unmigrated areas) after batches 2–6 land.

---

## 5. The foreground/surface split (P0 contrast round, 2026-12-19)

**Incident:** every `dark:text-white` in the app resolved to the dark card
surface. Tailwind generates `text-white`, `bg-white` and `border-white` from
ONE config key (`white` → `var(--color-white)`), and each dark theme remaps
`--color-white` to the dark card value so `bg-white` components render dark.
The moment that remap became *valid* CSS (the DraftPro round fixed 78
comma-form variables that silently computed `rgb(39, 39, 42 / 1)` → invalid →
transparent → inherited colour), the masked foreground defect surfaced:
Overview headings, KPI numbers, unread notifications, conversation names,
Firm Tasks and `.btn-primary` all painted dark-on-dark.

**The systemic correction** (background tokens control surfaces, foreground
tokens control text):

| Variable | Role | Dark themes |
|---|---|---|
| `--color-white` | **Surface** face of white (`bg-white`, `border-white`, `ring-white`) | remapped to the dark card (unchanged — load-bearing) |
| `--color-fg-white` | **Foreground** face of white (`text-white` family) | NEVER remapped — light under every theme |
| `--color-fg-black` | **Foreground** face of black (`text-black`) | flips light, mirroring the old `--color-black` flip (per-theme tints preserved) |
| `--color-surface-black` | **Surface** face of black (`bg-black` scrims/overlays) | stays true black — the old flip made modal veils render near-white |

Mechanics: Tailwind's config key cannot split by utility prefix, so the
`text-white`/`text-black`/`bg-black` utilities are re-pointed to the fg/surface
variables in **`src/styles/foreground-overrides.css`** — imported immediately
AFTER `index.css` in `src/main.tsx` + `src/admin/main.tsx`, because Tailwind
emits its generated utilities (including the `dark:` variants) at the END of
the compiled stylesheet; a same-specificity override inside index.css would
LOSE the cascade. Same-specificity, source-order-later — no `!important`, no
escalation.

**Batch 7 (dark semantic role layer) — shipped in the same round.** The P4
semantic tokens alias the slate ramp, which `.dark` never remaps — so
`text-strong` resolved to near-black on dark surfaces (the ALOA drawer had a
scoped fix, R48). `.dark` now carries the app-wide dark layer aliasing the
zinc ramp (strong=zinc-100, body=zinc-300, muted/subtle=zinc-400,
bg-surface=zinc-900, bg-surface-2=zinc-800, border-subtle=zinc-700,
border-strong=zinc-600). Custom properties substitute at the declaring
element, so the single `.dark` declaration tracks every dark theme's own zinc
re-authoring (OLED 230s, army-dark greens, …) automatically. Component
migration to the semantic tokens can now proceed under the zero-visual-change
rule in dark themes too.

**Light-accent exception (deliberate):** text on accents that stay LIGHT in
dark themes (amber/yellow/orange-500 badges) pairs `text-white` with an
explicit `dark:text-zinc-900` — white on amber-500 is ~2.2:1 in the dark
themes; dark zinc-900 on amber is ~8:1. Light themes unchanged.

**Guards:** `tests/unit/theme/foregroundSurfaceTokens.test.ts` pins the
variable split, every overridden shape, the import order (overrides must come
after index.css), the light-accent pairing rule, and WCAG math on the real
token values; `scripts/check_fg_surface_css.py` verifies the built CSS
cascade (the LAST rule of every shape reads the dedicated variable).

---

## 6. Token reconciliation — the architecture as SHIPPED (2026-12-26)

Design-system phase 1 read every token source (index.css, tailwind.config.ts,
designTokens.ts, this file, brand.md, DESIGN.md, STYLE_GUIDE.md, the brand
records) against the **live CSS** and reconciled the disagreements. This
section is the current contract; earlier sections are the dated history.

### 6.1 Four kinds of colour, kept separate

| Kind | Where | Rule |
|---|---|---|
| **Brand primitives** | `:root` corporate green (`--color-primary-500` 22 163 74 = #16A34A); app skins `.app-skin-vega` (blue, `--color-primary-500` 30 78 216 = #1E4ED8, `--primary-700` #1E3A8A), `.app-skin-atrium` (emerald #059669), `.app-skin-komplete` (the legacy unified build, deliberately Vega's blue); hub/product-page identities (`--color-amber` #D97706 = Atrium installation identity; Komplete violet `rgb(124 58 237)`; the /vega Reading-Room claret in DESIGN.md) | Identify a product. Never used to mean a status. |
| **Surface roles** | `--bg-main`, `--bg-card`, `--bg-surface` (slate-50), `--bg-surface-2` (slate-100), `.dark` zinc aliases | Canvas → S1 primary → S2 inset/nested → S3 raised → overlay (drawers, modals, popovers). |
| **Content roles** | `--text-strong` (slate-900), `--text-body` (700), `--text-muted` (500), `--text-subtle` (400); `.dark` zinc aliases; `--color-fg-white` / `--color-fg-black` foreground faces (§5) | Text hierarchy only. |
| **Functional status** | `--status-success` 5 150 105, `--status-warning` 217 119 6, `--status-danger` 225 29 72, `--status-info` 37 99 235 → `status-*` utilities | Success / warning / danger / info mean the same thing in VEGA, ATRIUM, Sentry and the portals. **A brand accent never redefines a status** — a received payment is `status-success` in every product. Pending / active / completed / disabled are state combinations of these plus neutral surfaces, not new hues. |

### 6.2 Conflicts resolved (from the live CSS, not from prose)

| Conflict | Resolution | Pin |
|---|---|---|
| `PRODUCT_COLORS.vega` in `designTokens.ts` described Vega as **amber #D97706** (Atrium's installation identity) while the shipped `.app-skin-vega` is blue | `vega → blue #1E4ED8` (the live triplet `30 78 216`; the inline CSS comment says "#1D4ED8", Tailwind blue-700 — one unit of red apart; the triplet wins). Atrium emerald and Komplete violet kept; Komplete's entry is its HUB IDENTITY (its app skin is the legacy blue) and is documented as such | `tests/unit/activityIsland.test.ts` §E |
| `brand.md` §6 said product-page accents were "(amber / emerald)" for /vega and /atrium | Corrected: /vega is the R38 Reading-Room claret; the Vega APP skin is blue; amber belongs to Atrium's installation identity | `brand.md` §4.1 F-009 note (unchanged) |
| `STYLE_GUIDE.md` §5 named Inter as the primary font; §6 drew buttons at `rounded-md` | Marked superseded: brand.md §4.2 (Figtree, Space Grotesk, IBM Plex Mono) and brand.md §4.3 / `designTokens.ts` (`rounded-sm` 6px interactive, 12px containers, 20px stage) describe the shipped faces and radii | STYLE_GUIDE banners |

### 6.3 Elevation — four neutral levels (enforced)

`shadow-elevation-1` buttons at rest · `-2` cards / list items · `-3` modals, dropdowns, popovers · `-4` floating layers. Depth = hairline border + tonal surface difference + ONE of these shadows; never a coloured shadow and never a shadow as the only separator (brand.md §4.4). Shared role strings: `SURFACE_INSET` (S2), `SURFACE_RAISED` (S3), `SURFACE_FLOATING` (S3 translucent, `backdrop-blur-sm` — restraint, not glassmorphism), `DIVIDER_HAIRLINE`.

### 6.4 Typography, spacing and shape roles

- **Type roles** (compiled scale, `tailwind.config.ts`): display / page title (`PAGE_TITLE`), section label & title (`SECTION_LABEL`, `SECTION_TITLE`, mono register), body (`BODY_TEXT`), compact body / metadata (`BODY_MUTED`, `text-2xs`), stat & financial numerals (`STAT_VALUE_*`, `tabular-nums`), identifiers (`font-mono`). Arbitrary `text-[Npx]` is ratcheted to zero growth.
- **Spacing** uses the Tailwind 4px grid: 4 / 8 / 12 / 16 / 24 / 32 (`p-1`…`p-8`) with per-context density (dense tables 8–12, forms 12–16, dashboard sections 16–24, dialogs 24).
- **Shape**: 6px interactive · 12px working cards & panels · 20px large cards/stage (24px hero only) · `rounded-full` for true pills (the Activity Island in compact mode, status pills, CTAs). Not every container is a pill; `rounded-xl` is a deprecated alias (ratchet 74, may only shrink).

### 6.5 Motion

`--duration-fast` 150ms (feedback) · 200–300ms enter/exit of transient surfaces (`ease-out` in, `ease-in` out) · `--duration-base` 400ms reveals · progress bars `linear`. Every animated class ships as a `motion-safe:` variant with a `motion-reduce:` collapse (`MOTION_ENTER`, `MOTION_EXIT`, `MOTION_FEEDBACK` in `designTokens.ts`). No ambient animation on static screens; `animate-pulse` stays reserved for semantic attention (ratchet 88) — the island uses the established `animate-ping` live ring and never a fabricated progress.

### 6.6 Gates that hold all of the above (CI, `.github/workflows/tests.yml`)

gray-* zero-tolerance · rounded-xl / text-[Npx] / animate-pulse ratchets · `z-[N]` literals only in `overlays/constants.ts` (Z_CLASS ≡ Z_TIERS) · UI-primitives ratchet (raw `<button>/<input>` may only shrink — 2081 → 2079 in this round) · foreground/surface split pins · `status-*` vocabulary pins.

---

## 7. Dark-theme text foreground layer + paper (2026-12-26 legibility overhaul)

**Defect (root cause).** Every dark theme authors the slate/zinc/dim ramps as *surface* ramps — OLED sets 500 = `#505050`, 600 = `#323232`; plain `.dark` pins slate at its light values (`slate-500` = `#64748b` on `#18181b` = 4.3:1) — but the same variables feed `text-slate-500`, `dark:text-dim-300`, `dark:text-zinc-500`: the de-facto "secondary text" vocabulary (≈7,600 sites). Result: 1.47–1.97:1 table headers, client names and dates; `!text-*` light shades no `dark:` partner could beat; document sheets (`bg-white` → dark card) carrying navy/`text-dim-900` ink.

**Fix (generated, guarded).** `src/styles/dark-text-foreground.css` is produced by `scripts/gen-dark-text-layer.mjs` and imported last (after `foreground-overrides.css`) in `main.tsx`, `admin/main.tsx`, `sentry/main.tsx`:

| Role | Value | Use |
|---|---|---|
| `--dark-fg-strong` | `#f4f4f5` | slate/zinc 800–950, dim 700+ (bare, non-`dark:`) → primary text & headings |
| `--dark-fg-body` | `#d4d4d8` | slate/zinc 600–700, dim 600 → body / emphasised secondary |
| `--dark-fg-muted` | `#cbd5e1` | slate/zinc 400–500, dim 50–500 → secondary text, headers, dates, labels |
| `--dark-fg-subtle` | `#94a3b8` | placeholders, disabled → the floor |

Under `.dark` the bare + variant (hover/focus/group/placeholder/disabled…) + alpha + `!important` TEXT utilities of those shades resolve to the roles; the explicit `dark:` partners on 400–700 and dim 50–700 are lifted too. **`dark:text-{800,900,950}` partners are untouched** (the light-accent exception: dark ink on light badge fills). The P4 semantic roles (`--text-strong/body/muted/subtle`) follow the same targets under `.dark`. Specificity discipline: bare rules are `:where(.dark) .text-x` (utility-level), partners reuse Tailwind's `:is(.dark *)` shape — nothing beats an explicit partner except where the partner itself is the defect.

**Paper.** `.paper-surface` is a true sheet of paper under every theme: it resets slate/zinc/dim/white/black to the `:root` light ramp (parsed from `index.css` by the generator, parity pinned by test) and re-asserts the light ink for every utility the layer touches; `dark:` text partners inside paper fall back to the sheet ink. Document sheets — `InvoiceSheet`, `ReceiptDetailView`, `HtmlPagePreview`, `DraftProEditor` page, `previewSurfaces`, `HeaderDesigner` — are paper (clean dark framing via `dark:ring-1 dark:ring-white/10`); `PrintPreviewDrawer` owns a white `srcdoc` page. **Never add `dark:`-prefixed SURFACE partners inside a sheet** — they resolve to light-ramp values. Print/PDF output is unchanged (it was always a white sheet).

**Gate.** `scripts/check-dark-contrast.mjs` (CI + lint): dead `text-muted-foreground`/`text-gray-N` must be 0; every A4/document sheet must be paper; `!text-*`, `text-[#hex]`, inline `color:` and light-fill strong text are ratchets that may only shrink (`scripts/.dark-contrast-baseline.json`). Audit numbers at the overhaul: mutedBare 4,799 · mutedDark 2,771 · strongBare 3,821 — all CSS-covered; the gate reports them for information.
---

## 8. The glass material layer (shared cross-product foundation, 2026-12-26)

**Source of truth:** `src/index.css` — token values in the MAIN `:root`
(light) and `.dark` (dark) blocks under the `GLASS MATERIAL SYSTEM`
comments; the `.surface-glass-*` component classes, legacy aliases and
fallback blocks in the `GLASS MATERIAL CLASSES` block (kept AFTER those
token blocks so theme guards read single canonical `:root`/`.dark`); the
system index header at the top of the file. **React primitive:**
`src/components/ui/GlassSurface.tsx` (+ the `GLASS_*` class-string
constants in `src/utils/designTokens.ts`). **Usage rules:**
`STYLE_GUIDE.md §7`. **Guards:** `tests/unit/theme/glassMaterialTokens.test.ts`
+ `tests/unit/glassSurface.test.tsx`.

This layer retires the four competing glass recipes that used to coexist
(a hardcoded-alpha `.glass` block, a SECOND `.glass` `@apply` definition
1,200 lines later that silently won the cascade, `.glass-card`, and the
dead `.glass-premium` — the latter two had lost every consumer and are
gone, not aliased) and the per-surface opacity/blur guesses
(`bg-white/80 backdrop-blur-sm` on the Modern icon rail,
`bg-white/95 backdrop-blur-lg` on the mobile app bar). One material
language, four semantic strengths, every value a token.

### 8a. Variables

| Variable | Light (`:root`) | Dark (`.dark`) | Role |
|---|---|---|---|
| `--glass-tint` | `var(--color-white)` | `var(--color-zinc-900)` | The tint face — **variable references**, so the material tracks every theme automatically (tinted whites in the custom light skins; midnight navy / army green / neon purple / OLED true black via each theme's own zinc-900) |
| `--glass-edge-rgb` / `--glass-edge-alpha` | `15 23 42` / `0.10` | `255 255 255` / `0.10` | The 1px edge ring — drawn in `box-shadow`, never the `border` property, so component border utilities never fight the material |
| `--glass-highlight` | `inset 0 1px 0 rgb(255 255 255 / 0.55)` | `inset 0 1px 0 rgb(255 255 255 / 0.06)` | The lit inner edge (depth) |
| `--glass-alpha-subtle/standard/elevated/modal` | `0.60 / 0.90 / 0.94 / 0.97` | `0.65 / 0.92 / 0.94 / 0.97` | Strength alphas (dark never undercuts light) |
| `--glass-blur-subtle/standard/elevated/modal` | `8 / 16 / 20 / 24 px` | — | Per-strength backdrop blur |
| `--glass-saturation` | `160%` | — | Backdrop saturation boost |
| `--glass-shadow-subtle/standard/elevated/modal` | mirrors `elevation-1..4` | same | One elevation system, var-ified (a composed `box-shadow` cannot `@apply`) |

Tailwind exposure: `glass.edge` (`border-glass-edge`,
`rgb(var(--glass-edge-rgb) / <alpha-value>)`) for dividers/hover edges
WITHIN a glass panel. TS exposure: `GLASS_SUBTLE / GLASS_STANDARD /
GLASS_ELEVATED / GLASS_MODAL` (+ `GLASS_NAV`, `GLASS_FLOATING` aliases) in
`designTokens.ts`.

### 8b. The four strengths

| Class | Strength | Intended surfaces | First adopters |
|---|---|---|---|
| `.surface-glass-subtle` | Restrained tint | Secondary floating surfaces (floating toolbars, status chips over content) | — (available) |
| `.surface-glass-standard` | THE default for navigation + floating app chrome | Icon rail, mobile bottom app bar, sticky page headers | ModernWorkspaceShell rail + app bar (via `GlassSurface`), legacy `.glass` headers |
| `.surface-glass-elevated` | Stronger separation | Drawers, popovers, dropdown panels, command surfaces | shared `Menu` panel, AppLauncher shell, WorkspaceSwitcher menu |
| `.surface-glass-modal` | Near-solid modal treatment | Modal shells where focused work must never fight the background | the Activity Island (live-activity upgrade, 2026-12-26 — compact capsule + expanded panel, framer-motion springs, passive tier unchanged) |

### 8c. Fallbacks and performance (owned by the CSS layer)

- `@supports not (backdrop-filter…)` → every material renders as a SOLID
  tinted surface (separation and contrast survive; only the translucency
  is lost).
- `@media (prefers-reduced-transparency: reduce)` → same solid treatment.
- `@media (hover: none) and (pointer: coarse)` → saturation 100% and
  reduced blur radii (the expensive parts of the composite on
  lower-powered / mobile devices).
- Elevation, focus states, keyboard behaviour and z-tier rules are
  UNCHANGED — the material owns only the surface.

### 8d. Identity safety

The material is accent-agnostic: it consumes ONLY neutral variables
(`--color-white`, the zinc ramp), never `--color-primary-*`. VEGA's blue,
Atrium's emerald and Komplete's blue stay exclusively in the
`.app-skin-*` scopes (buttons, active states, focus rings) — the shared
material makes the CHROME consistent without touching any product's
identity. Sentry remains fully standalone; nothing in the material layer
reaches its shell.

### 8e. Where glass goes — and where it never goes

See `STYLE_GUIDE.md §7` for the enforced do/don't list (short version:
floating chrome and transient panels may be glass; dense data tables,
accounting/financial records, forms, the DraftPro document canvas and
content-heavy panels stay SOLID). Cards/dashboards use glass only where
it genuinely improves hierarchy.

### 8f. Guards

`tests/unit/theme/glassMaterialTokens.test.ts` pins: the four strengths
and ONLY four, token consumption in every class rule (no `rgba()` /
utility guesses in the section's rules), the ascending strength ladder,
theme tracking via variable references, dark-never-undercuts-light
alphas, the accent-agnostic guarantee, one `.glass` rule (no cascade
ghosts), `.glass-premium` AND `.glass-card` retired, both fallback
blocks, the
coarse-pointer derating, the Tailwind/TS exposure, WCAG math on the
worst-case composites (tint at declared alpha over a fully black / fully
white backdrop for the semantic text roles), and the adoption pins for
the migrated surfaces. `tests/unit/glassSurface.test.tsx` pins the
primitive contract; `tests/unit/menuPrimitive.test.ts` pins the Menu
panel's glass-elevated grammar.
