# DESIGN.md — the PracticePro house design system (locked R38)

This file is the contract. Every round of design or copy work on this repo
obeys it. If a change violates a rule here, the change is wrong — not the
rule. (Established R37, "The Daylight Chambers"; rebuilt R38, "The Reading
Room", 2026-10-28.)

> **Scope clarification (2026-12-26, token reconciliation — no direction
> change).** This file governs the PUBLIC MARKETING SURFACES: the hub (`/`),
> the product pages (`/vega`, `/atrium`), auth and their registers in §1.
> The **app skins** of the products are a different register, defined in
> `src/index.css` under `.app-skin-*` and documented in
> `docs/design/TOKENS.md` §6: VEGA's app accent is the light-enterprise blue
> (`--primary-500` #1E4ED8), ATRIUM's is emerald, and the `status-*` functional
> vocabulary is shared by all. §3's "no purple/blue-indigo" rule therefore
> applies to the marketing pages, not to the Vega app skin (which was
> shipped before this file and is owner-approved). The three registers share
> typography, spacing, elevation and motion discipline.

## 0. The one-line law

Warm paper, espresso ink, one accent per surface, an editorial serif doing
the talking — never the statistical average of AI-generated landing pages.

## 1. Surfaces and their registers

| Surface | Route | Register | Accent |
|---|---|---|---|
| Corporate hub | `/` | Paper + moss, the builder's studio | Moss/emerald (existing) |
| **Vega** | `/vega` | **Reading Room (R38)** — daylight throughout, cream chrome | **Notary claret** |
| Atrium | `/atrium` | Well-Kept Estate — photo-led, warm | Emerald `#059669` |

The logo system stays as-is (owner direction R37). Products may be named
in the "Our Work / systems we've built" surfaces and on the product pages
themselves — never inside the hub's capability sections, which sell what
we can build for THE VISITOR'S business, not our catalogue.

## 2. Vega — "The Reading Room" (R38) exact values

All Vega tokens live in `src/index.css` under `.theme-vega` / `.site-vega`
(`--color-vega-*`). Do not invent new colors; re-use these tokens.

### Palette

| Token | Hex | Role |
|---|---|---|
| `--color-paper` | `#F5EFE3` | Page ground — warm ivory, never stark white |
| `--color-ink` | `#2A2118` | Display + body ink — espresso, never pure black |
| `--color-vega-gilt` | `#7B1E1E` | THE accent: notary claret — rules, fills, rings, CTA fills |
| `--color-vega-gilt-bright` | `#8E261E` | Claret type register on the ivory ground |
| `--color-vega-claret-bright` | `#C45C5C` | Lit claret — legible accent type on espresso interludes |
| `--color-vega-night` | `#22170F` | Espresso chrome: masthead, ledger band, deep footer |
| `--color-vega-night-2` | `#382A1C` | Raised dark panels (the evening exchange, dropdowns) |
| `--color-vega-parchment` | `#FBF6EC` | Cream card stock on the ivory ground |
| `--color-vega-ink-soft` | `#6E5C4A` | Taupe body type on cream stock |

The espresso side is TYPE and the DEEP FOOTER — nothing else (R38). The
masthead is cream glass (`--color-vega-parchment` at 90% + blur) with
espresso links; no band on the page paints espresso. The page reads as
one bright law library; drama is an accent, not the ground.

### R38 architecture (the redo, not a re-tint)

- ONE feature index: `VegaSuite` is the merged instrument index — the
  six-card catalogue grid, the dark matters ledger and the separate
  workspace gallery are folded into ONE ruled, expandable index whose
  rows open into capability entries + a live capture in the `.vg-shot`
  cream sheet.
- Every band runs on `var(--color-paper)`; exhibits are real captures
  in `.vg-shot` (one hairline, soft warm shadow, 12px sheet radius) —
  never the old deep-shadow `.vg-doc` lamp chrome.
- The hero's evening exchange is a daylight thread card on cream stock
  (claret-tinted practitioner bubbles, white ALOA replies) — no dark
  slab anywhere on the page.
- Minimum type colors on ivory: body `slate-700`, mono micro-labels and
  captions `slate-600` (the remapped warm scale). `slate-400/500` are
  dark-ground-only. On espresso, minimum is `slate-300`.

### Typography (all self-hosted via @fontsource — no Google CDN)

| Voice | Stack | Use |
|---|---|---|
| Display | `Fraunces Variable` (`--font-vega-display`) | Every Vega headline; weight 600; ONE italic Fraunces flourish per headline, in claret |
| Body/UI | `Figtree` (`--font-sans`) | Body copy, controls, nav |
| Micro/data | `IBM Plex Mono` (`--font-mono`) | Eyebrows, captions, timestamps, ledger numerals |
| Documents | `Times New Roman` (`--font-vega-document`) | The pleading exhibits only |

Scale: hero `clamp(2.75rem, 6.2vw, 5.25rem)`; section heads `text-3xl → text-5xl`;
body `text-base/lg` at `leading-[1.65–1.75]`. Mobile hero floor `2.5rem`.

### Radius, borders, shadows

- Radius: pills (`rounded-full`) for CTAs and tabs; `rounded-xl/2xl` only
  on card stock and the product chrome. Never round every container.
- Borders: 1px hairlines — `rgb(vega-night / 0.10–0.26)` on ivory,
  `white/10` on espresso. Rules are quiet; the claret hairline under
  section heads (`vg-rule-h`) is the signature.
- Shadows: warm-tinted only (`rgb(42 33 24 / …)`), long and soft.
  No black shadows, no colored glows.
- Atmosphere: paper grain at 0.04 multiply; hero/CTA washes at 0.05
  claret/ink alpha. A wash, not a lamp — no vignettes, no glows, no orbs.

## 3. Anti-slop restrictions (STRICT — every surface)

- NO purple/blue-indigo anything, rainbow accents, neon glows, glowing
  orbs or floating lights. One accent per surface, used sparingly.
- NO Inter, Geist or Space Grotesk on `/vega` (Fraunces + Figtree there).
  Hub display may keep Space Grotesk until its own re-theme round.
- NO pure black on white, or white on pure black — espresso on ivory.
- NO bento-grid monotony, default 3-column feature cards, decorative
  terminal windows, dot grids, sparkles/stars.
- NO liquid-glass everything, cards inside cards, or rounded corners on
  every single container.
- NO fabricated social proof: no star ratings, anonymous quotes, or
  client logos that are not real and ours.
- NO emoji as UI bullets. Icons only where they clarify an action
  (custom wireframe/iso shapes + the shipped icon set; no Lucide on
  marketing surfaces).
- NO fake screenshots — exhibits are real UI, labeled honestly
  ("illustrative" where synthetic).
- Motion: state transitions and scroll reveals only, 150–320ms; no
  scroll-jacking, no parallax circus, no unnecessary ambient animation.
  Respect `prefers-reduced-motion`.

## 4. Copy rules

- Direct, benefit-focused, workflow-specific. Say what the user's day
  looks like; never "the future of productivity".
- No product names in the hub's capability sections ("What we can
  build for you" sells the visitor's system; "Our Work" is where
  Vega/Atrium/Kozy Care live and are proven).
- Prefer em-dash-free constructions in NEW copy; never the formula
  "not X — Y" twice in a row.
- One primary focal point per section; one CTA voice per page.
- Micro-copy in mono uppercase with wide tracking reads as archival
  labelling — use it, don't abuse it.

## 5. Accessibility floors (non-negotiable)

- Body text ≥ 4.5:1 contrast; large display ≥ 3:1. Claret on ivory and
  lit-claret on espresso are the sanctioned pairs; test anything new.
- Tap targets ≥ 44px; visible keyboard focus rings (claret register);
  roving tab focus on persona/segment tab rows (arrow keys).
- No horizontal overflow at any width ≥ 360px (grid items get `min-w-0`
  when they hold text — the R37 hero lesson).
- Every interactive control is a real `<button>`/`<a>` with an accessible
  name; decorative art is `aria-hidden`.

## 6. How to change this file

Design direction changes come from the owner. When one lands, re-value the
tokens in `src/index.css` (same token names — tests pin class strings,
not values), update this file in the same commit, and append the round to
`worklog.md`.
