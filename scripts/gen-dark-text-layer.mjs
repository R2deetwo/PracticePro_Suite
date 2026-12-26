#!/usr/bin/env node
/**
 * gen-dark-text-layer.mjs — generates src/styles/dark-text-foreground.css
 * ═══════════════════════════════════════════════════════════════════════
 * DARK-MODE LEGIBILITY OVERHAUL (2026-12-26) — the root-cause fix.
 *
 * THE DEFECT: every dark theme authors the slate/zinc/dim ramps as SURFACE
 * ramps (OLED: 500 = #505050, 600 = #323232; plain .dark pins slate at its
 * light values: slate-500 = #64748b on #18181b = 4.3:1) — but the SAME
 * variables feed text-slate-500 / dark:text-dim-300 / dark:text-zinc-500,
 * the codebase's de-facto "secondary text" vocabulary (≈7,600 sites). The
 * result was faint grey-on-black client names, dates and table headers, and
 * `!text-*` light shades that no dark: partner could beat.
 *
 * THE FIX (the repo's proven fg-white/fg-black technique, generalised): under
 * .dark the muted-scale TEXT utilities resolve to four WCAG-targeted
 * foreground roles instead of the theme's surface ramp. Surfaces, borders and
 * the dark: partners for 800/900/950 (the light-accent exception on amber
 * badges) are untouched.
 *
 *   --dark-fg-strong  #f4f4f5  primary text & headings
 *   --dark-fg-body    #d4d4d8  body / emphasised secondary (slate-600, -700)
 *   --dark-fg-muted    #cbd5e1  secondary text, headers, dates, labels
 *   --dark-fg-subtle   #94a3b8  the FLOOR — placeholders, disabled, tertiary
 *
 * SPECIFICITY DISCIPLINE: bare rules are written as `:where(.dark) .text-x` so
 * they carry ONLY the utility's own specificity and sit later in the bundle —
 * they beat the generated utility and LOSE to every explicit dark: partner,
 * to !important utilities (handled separately with !important) and to the
 * paper rules below. dark:-prefixed partners reuse Tailwind's own selector
 * shape and win by source order alone.
 *
 * PAPER: .paper-surface is a true sheet of paper under every theme — the
 * document sheets (invoice, receipt, DraftPro page, HTML page preview) read
 * as documents, not dark cards. It resets the colour variables inside to the
 * :root LIGHT ramp (parsed from index.css, so the two can never disagree)
 * and re-asserts every utility this layer touches, so text on paper keeps
 * its light-mode ink under dark themes. The wrapper markup must not carry
 * dark:-prefixed SURFACE partners (they would resolve to light-ramp values).
 *
 * GUARD: tests/unit/darkTextForeground.test.ts regenerates and diffs this file.
 * Run: node scripts/gen-dark-text-layer.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const CSS_IN = join(ROOT, 'src', 'index.css');
const CSS_OUT = join(ROOT, 'src', 'styles', 'dark-text-foreground.css');

// ── Light-ramp source of truth: the FIRST declaration of each variable in
// index.css (the :root block precedes every theme block) ───────────────────
const indexCss = readFileSync(CSS_IN, 'utf8');
function lightTriplet(name) {
  const m = indexCss.match(new RegExp(`\\n\\s*${name}:\\s*([\\d ]+);`));
  if (!m) throw new Error(`[dark-text-layer] ${name} not found in index.css`);
  return m[1].trim().split(/\s+/).map(Number).join(' ');
}
const SCALES = ['slate', 'zinc', 'dim'];
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];

// ── Shade → role (light-mode meaning preserved: 400/500 = muted, 600/700 =
// body, 800/900/950 = strong; dim's low shades are the renamed gray ramp whose
// dark-theme values are SURFACES) ───────────────────────────────────────────
const ROLE_OF = { '400': 'muted', '500': 'muted', '600': 'body', '700': 'body', '800': 'strong', '900': 'strong', '950': 'strong' };
const DIM_ROLE = { '50': 'muted', '100': 'muted', '200': 'muted', '300': 'muted', '400': 'muted', '500': 'muted', '600': 'body', '700': 'strong', '800': 'strong', '900': 'strong', '950': 'strong' };
/** Shades whose dark: partners are ALSO lifted: 400–700 on slate/zinc, and the
 *  whole low band on dim (its 50–300 values are SURFACES in every dark theme —
 *  dark:text-dim-300 rendered #323232 on #111 in OLED). 800/900/950 partners
 *  are the light-accent exception — dark text on light badge fills — and stay. */
const PARTNER_SHADES = (scale, shade) =>
  (scale === 'dim' ? ['50', '100', '200', '300', '400', '500', '600', '700'] : ['400', '500', '600', '700']).includes(shade);
const ROLE_RGB = { strong: '244 244 245', body: '212 212 216', muted: '203 213 225', subtle: '148 163 184' };

const roleFor = (scale, shade) => (scale === 'dim' ? DIM_ROLE[shade] : ROLE_OF[shade]);

// ── Utility shapes. Each descriptor: [name, selector-builder under .dark,
//    pseudo, light-selector-builder (for paper)] ─────────────────────────────
// Tailwind 3.4 (darkMode: 'class') compiles dark: partners as
// `.dark\:x:is(.dark *)`; the bare utility as `.x`.
const DARK_SUFFIX = ':is(.dark *)';
const SHAPES = [
  { v: '', bare: (c) => `.${c}`, dark: (c) => `.dark\\:${c}`, pseudo: '' },
  { v: 'hover', bare: (c) => `.hover\\:${c}`, dark: (c) => `.dark\\:hover\\:${c}`, pseudo: ':hover' },
  { v: 'focus', bare: (c) => `.focus\\:${c}`, dark: (c) => `.dark\\:focus\\:${c}`, pseudo: ':focus' },
  { v: 'focus-visible', bare: (c) => `.focus-visible\\:${c}`, dark: null, pseudo: ':focus-visible' },
  { v: 'active', bare: (c) => `.active\\:${c}`, dark: null, pseudo: ':active' },
  { v: 'disabled', bare: (c) => `.disabled\\:${c}`, dark: (c) => `.dark\\:disabled\\:${c}`, pseudo: ':disabled' },
  { v: 'focus-within', bare: (c) => `.focus-within\\:${c}`, dark: null, pseudo: ':focus-within' },
  { v: 'placeholder', bare: (c) => `.placeholder\\:${c}`, dark: (c) => `.dark\\:placeholder\\:${c}`, pseudo: '::placeholder' },
  { v: 'group-hover', bare: (c) => `.group:hover .group-hover\\:${c}`, dark: null, pseudo: '' },
  { v: 'group-focus', bare: (c) => `.group:focus .group-focus\\:${c}`, dark: null, pseudo: '' },
  { v: 'group-active', bare: (c) => `.group:active .group-active\\:${c}`, dark: null, pseudo: '' },
];
const EMPHASISING = new Set(['hover', 'group-hover', 'focus', 'focus-visible', 'active', 'group-active', 'group-focus', 'focus-within']);
const variantRole = (role, v) =>
  v === 'placeholder' || v === 'disabled' ? 'subtle'
    : EMPHASISING.has(v) ? (role === 'muted' ? 'body' : role === 'body' ? 'strong' : role)
    : role;

const lines = [];
const push = (s = '') => lines.push(s);
const covered = [];

push('/*');
push(' * GENERATED by scripts/gen-dark-text-layer.mjs — DO NOT EDIT BY HAND.');
push(' * Dark-theme text foreground layer + .paper-surface (2026-12-26 legibility overhaul).');
push(' * Imported AFTER foreground-overrides.css (which follows index.css): the last');
push(' * word in the bundle at equal specificity — no !important except where the');
push(' * overridden utility itself is !important.');
push(' * Regenerate: node scripts/gen-dark-text-layer.mjs  (guarded by tests/unit/darkTextForeground.test.ts)');
push(' */');
push();

// ── 1. Roles ────────────────────────────────────────────────────────────────
push('/* ── 1. The four dark foreground roles (WCAG targets, neutral in every theme) ── */');
push(':root {');
for (const [role, rgb] of Object.entries(ROLE_RGB)) push(`  --dark-fg-${role}: ${rgb};`);
push('}');
push('/* The P4 semantic roles resolve to the same targets under .dark (they alias the');
push(' * zinc ramp, whose mid shades the dark themes author as surfaces). Later in the');
push(' * bundle than index.css, same specificity — wins by source order. */');
push('.dark {');
for (const role of Object.keys(ROLE_RGB)) push(`  --text-${role}: var(--dark-fg-${role});`);
push('}');
push('.dark select[data-placeholder] { color: rgb(var(--dark-fg-subtle)); }');
push();

// ── 2. Bare + variant utilities under .dark ──────────────────────────────────
push('/* ── 2. Bare and variant TEXT utilities under .dark → foreground roles ──');
push(" * :where(.dark) keeps the utility's own specificity: explicit dark: partners");
push(' * and the paper rules still win. */');
for (const scale of SCALES) {
  for (const shade of SHADES) {
    const role = roleFor(scale, shade);
    if (!role) continue;
    const cls = `text-${scale}-${shade}`;
    for (const s of SHAPES) {
      const r = variantRole(role, s.v);
      push(`:where(.dark) ${s.bare(cls)}${s.pseudo} { color: rgb(var(--dark-fg-${r}) / var(--tw-text-opacity, 1)); }`);
      if (s.v === 'placeholder') push(`:where(.dark) ${s.bare(cls)}::-moz-placeholder { color: rgb(var(--dark-fg-${r}) / var(--tw-text-opacity, 1)); }`);
      covered.push({ scale, shade, cls, v: s.v, r });
    }
  }
}
push();

// ── 3. dark: partners (muted band + 600/700) ────────────────────────────────
push('/* ── 3. Explicit dark: partners on the muted/600/700 shades → the same roles.');
push(' * (dark:text-zinc-500 was #505050 on #111 in OLED; dark:text-dim-300 is a');
push(' * SURFACE shade in every dark theme.) 800/900/950 partners are the light-accent');
push(' * exception and stay untouched. */');
for (const scale of SCALES) {
  for (const shade of SHADES) {
    const role = roleFor(scale, shade);
    if (!role || !PARTNER_SHADES(scale, shade)) continue;
    const cls = `text-${scale}-${shade}`;
    for (const s of SHAPES) {
      if (!s.dark) continue;
      const r = variantRole(role, s.v);
      push(`${s.dark(cls)}${s.pseudo}${DARK_SUFFIX} { color: rgb(var(--dark-fg-${r}) / var(--tw-text-opacity, 1)); }`);
      if (s.v === 'placeholder') push(`${s.dark(cls)}::-moz-placeholder${DARK_SUFFIX} { color: rgb(var(--dark-fg-${r}) / var(--tw-text-opacity, 1)); }`);
      covered.push({ scale, shade, cls, v: `dark:${s.v}`, r });
    }
  }
}
push();

// ── 4. !important utilities ─────────────────────────────────────────────────
push('/* ── 4. !important utilities (an !text-slate-600 beat every dark: partner) ── */');
for (const scale of SCALES) {
  for (const shade of SHADES) {
    const role = roleFor(scale, shade);
    if (!role) continue;
    const cls = `text-${scale}-${shade}`;
    push(`:where(.dark) .\\!${cls} { color: rgb(var(--dark-fg-${role}) / var(--tw-text-opacity, 1)) !important; }`);
    push(`:where(.dark) .hover\\:\\!${cls}:hover { color: rgb(var(--dark-fg-${variantRole(role, 'hover')}) / var(--tw-text-opacity, 1)) !important; }`);
    covered.push({ scale, shade, cls, v: '!', r: role });
    covered.push({ scale, shade, cls, v: 'hover!', r: variantRole(role, 'hover') });
  }
}
push();

// ── 5. Alpha variants present in the codebase ───────────────────────────────
push('/* ── 5. Alpha text variants present in src (rgb(var(role) / α)) ── */');
const ALPHA = [['slate', '400', '80'], ['slate', '600', '70'], ['slate', '800', '70'], ['slate', '900', '80'], ['zinc', '500', '80']];
for (const [scale, shade, alpha] of ALPHA) {
  const role = roleFor(scale, shade);
  const cls = `text-${scale}-${shade}\\/${alpha}`;
  push(`:where(.dark) .${cls} { color: rgb(var(--dark-fg-${role}) / .${alpha}); }`);
  covered.push({ scale, shade, cls, v: 'alpha', r: role, alpha });
}
push();

// ── 6. Paper ────────────────────────────────────────────────────────────────
push('/* ── 6. .paper-surface — a true sheet of paper under every theme ──');
push(' * Document sheets (invoice, receipt, DraftPro page, HTML page preview) are');
push(' * DOCUMENTS: they keep white paper and light-mode ink in dark themes, framed by');
push(' * the dark canvas. The variables below mirror :root (parsed from index.css). */');
push('.paper-surface {');
push('  background-color: #ffffff;');
push('  color: #0f172a;');
for (const scale of SCALES) for (const shade of SHADES) push(`  --color-${scale}-${shade}: ${lightTriplet(`--color-${scale}-${shade}`)};`);
push('  --color-white: 255 255 255;');
push('  --color-black: 0 0 0;');
push('  --color-fg-white: 255 255 255;');
push('  --color-fg-black: 0 0 0;');
push('  --color-surface-black: 0 0 0;');
push('}');
push('/* Re-assert the LIGHT ink for every utility the dark layer touches, so paper');
push(' * text never inherits a dark-theme foreground. dark: TEXT partners inside');
push(' * paper fall back to the sheet ink (sheet markup should not carry them). */');
const shapeOf = (v) => SHAPES.find((s) => s.v === v);
for (const c of covered) {
  const light = `rgb(var(--color-${c.scale}-${c.shade}) / var(--tw-text-opacity, 1))`;
  const cls = c.cls;
  if (c.v === '') push(`.paper-surface .${cls} { color: ${light}; }`);
  else if (c.v === 'alpha') push(`.paper-surface .${cls} { color: rgb(var(--color-${c.scale}-${c.shade}) / .${c.alpha}); }`);
  else if (c.v === '!') push(`.paper-surface .\\!${cls} { color: ${light} !important; }`);
  else if (c.v === 'hover!') push(`.paper-surface .hover\\:\\!${cls}:hover { color: ${light} !important; }`);
  else if (c.v.startsWith('dark:')) {
    const s = shapeOf(c.v.slice(5));
    if (!s || !s.dark || s.v === 'placeholder') continue;
    push(`.paper-surface ${s.dark(cls)}${s.pseudo}${DARK_SUFFIX} { color: inherit; }`);
  } else {
    const s = shapeOf(c.v);
    if (!s) continue;
    if (s.v === 'placeholder') {
      push(`.paper-surface ${s.bare(cls)}::placeholder { color: ${light}; }`);
      push(`.paper-surface ${s.bare(cls)}::-moz-placeholder { color: ${light}; }`);
    } else {
      push(`.paper-surface ${s.bare(cls)}${s.pseudo} { color: ${light}; }`);
    }
  }
}
push();

const out = lines.join('\n') + '\n';
writeFileSync(CSS_OUT, out);
console.log(`wrote ${CSS_OUT} (${lines.length} lines, ${covered.length} covered utilities)`);
