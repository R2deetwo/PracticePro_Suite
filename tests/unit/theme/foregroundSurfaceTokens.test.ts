/**
 * foregroundSurfaceTokens.test.ts — P0 dark-contrast regression guard
 * (2026-12-19 incident: dark:text-white resolved to the dark card surface
 * because Tailwind generates text-white and bg-white from the ONE
 * --color-white variable that every dark theme remaps for SURFACE reasons).
 *
 * Pins four layers of the contract:
 *  1. The variable split in src/index.css (:root fg/surface tokens; .dark
 *     keeps the surface remap but never remaps the fg faces).
 *  2. The utility override block: every text-white/text-black/bg-black
 *     shape this codebase uses reads a dedicated foreground/surface variable.
 *  3. The source scan: no text-white token shape exists in src/ that the
 *     override block does not cover, and no text-white sits on an accent
 *     that stays light in dark themes without an explicit dark foreground
 *     partner.
 *  4. WCAG contrast math on the actual token values for the affected
 *     surfaces (headings, unread notifications, KPI numbers, conversation
 *     names) across Light, Dark, OLED Black and Army Green.
 *
 * Final principle: background tokens control surfaces, foreground tokens
 * control text — never allow one to compromise the other.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { resolve, join } from 'path';

const repoRoot = resolve(__dirname, '../../..');
const indexCss = readFileSync(resolve(repoRoot, 'src/index.css'), 'utf8');
const overridesCssPath = resolve(repoRoot, 'src/styles/foreground-overrides.css');
const overridesCss = readFileSync(overridesCssPath, 'utf8');
const mainTsx = readFileSync(resolve(repoRoot, 'src/main.tsx'), 'utf8');
const adminMainTsx = readFileSync(resolve(repoRoot, 'src/admin/main.tsx'), 'utf8');

/* ── helpers ─────────────────────────────────────────────────────────── */

/** Extract a named CSS rule block's custom-property declarations. */
function blockVars(blockSelector: string): Record<string, string> {
    // find the block whose selector line matches, then take its braces
    const esc = blockSelector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^{}]*)\\}`);
    const m = indexCss.match(re);
    if (!m) return {};
    const vars: Record<string, string> = {};
    for (const line of m[1].split('\n')) {
        const vm = line.match(/^\s*(--[\w-]+)\s*:\s*([^;]+);/);
        if (vm) vars[vm[1]] = vm[2].trim();
    }
    return vars;
}

/** WCAG 2.1 relative luminance from an "R G B" 0-255 triplet string. */
function luminance(rgb: string): number {
    const [r, g, b] = rgb.trim().split(/\s+/).map(Number);
    if ([r, g, b].some((v) => Number.isNaN(v))) throw new Error(`bad rgb: ${rgb}`);
    const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(fg: string, bg: string): number {
    const l1 = luminance(fg);
    const l2 = luminance(bg);
    const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
    return (hi + 0.05) / (lo + 0.05);
}

/** Composite `fgRGB` at alpha over `bgRGB` (for translucent surfaces). */
function over(fg: string, alpha: number, bg: string): string {
    const f = fg.trim().split(/\s+/).map(Number);
    const b = bg.trim().split(/\s+/).map(Number);
    return f.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha))).join(' ');
}

/* ── documented token values (mirrors of src/index.css) ──────────────── */
// .dark does NOT remap zinc — these are the standard Tailwind zinc values,
// which the per-theme zinc re-authoring tunes per dark theme.
const ZINC = {
    100: '244 244 245', // #F4F4F5
    300: '212 212 216', // #D4D4D8
    400: '161 161 170', // #A1A1AA
    800: '39 39 42',    // #27272A
    900: '24 24 27',    // #18181B
};
const DARK_CARD = '39 39 42';      // .dark --bg-card === --color-white remap
const OLED_CARD = '17 17 17';      // html.theme-oled --bg-card
const ARMY_CARD = '15 20 15';      // html.theme-army-dark --bg-card
const PRIMARY_900 = '23 37 84';    // blue-900 (unmapped in dark themes)

/* ── 1. the variable split ───────────────────────────────────────────── */

describe('index.css — the foreground/surface variable split', () => {
    it(':root defines the dedicated foreground/surface faces', () => {
        const root = blockVars(':root');
        expect(root['--color-fg-white']).toBe('255 255 255');
        expect(root['--color-fg-black']).toBe('0 0 0');
        expect(root['--color-surface-black']).toBe('0 0 0');
    });

    it('.dark keeps the SURFACE remap of --color-white (bg-white must stay a dark card)', () => {
        const dark = blockVars('.dark');
        expect(dark['--color-white']).toBe('39 39 42');
    });

    it('.dark never remaps the FOREGROUND face of white — text-white stays light under every dark theme', () => {
        // no block may override --color-fg-white away from 255
        const overrides = [...indexCss.matchAll(/--color-fg-white:\s*([^;]+);/g)].map((m) => m[1].trim());
        expect(overrides.length).toBe(1);
        expect(overrides[0]).toBe('255 255 255');
    });

    it('.dark flips the text face of black light and pins the surface face true black', () => {
        const dark = blockVars('.dark');
        expect(dark['--color-fg-black']).toBe('244 244 245');
        expect(dark['--color-surface-black']).toBe('0 0 0');
    });

    const darkThemeBlocks = ['html.theme-midnight', 'html.theme-army-dark', 'html.theme-midnight-emerald', 'html.theme-oled', 'html.theme-neon-cyber'];
    it.each(darkThemeBlocks)('%s carries its own light text-black face', (block) => {
        const vars = blockVars(block);
        expect(vars['--color-fg-black']).toBeDefined();
        expect(vars['--color-fg-black']).toBe(vars['--color-black']);
    });

    it.each(darkThemeBlocks)('%s keeps remapping the white SURFACE and never the white FOREGROUND', (block) => {
        const vars = blockVars(block);
        expect(vars['--color-white']).toBeDefined();
        const l = luminance(vars['--color-white']);
        expect(l).toBeLessThan(0.06); // dark surface
        expect(vars['--color-fg-white']).toBeUndefined();
    });

    it('.dark carries the semantic dark-role layer (TOKENS.md batch 7) aliasing the zinc ramp', () => {
        const dark = blockVars('.dark');
        expect(dark['--text-strong']).toBe('var(--color-zinc-100)');
        expect(dark['--text-body']).toBe('var(--color-zinc-300)');
        expect(dark['--text-muted']).toBe('var(--color-zinc-400)');
        expect(dark['--text-subtle']).toBe('var(--color-zinc-400)');
        expect(dark['--bg-surface']).toBe('var(--color-zinc-900)');
        expect(dark['--bg-surface-2']).toBe('var(--color-zinc-800)');
        expect(dark['--border-subtle']).toBe('var(--color-zinc-700)');
        expect(dark['--border-strong']).toBe('var(--color-zinc-600)');
    });
});

/* ── 2. the utility override block ───────────────────────────────────── */

const FG_WHITE_RULES = [
    '.text-white', '.\\!text-white',
    '.text-white\\/40', '.text-white\\/50', '.text-white\\/60', '.text-white\\/70',
    '.text-white\\/80', '.text-white\\/85', '.text-white\\/90',
    '.hover\\:text-white:hover', '.focus\\:text-white:focus',
    '.group[open] .group-open\\:text-white', '.group:hover .group-hover\\:text-white',
    '.dark\\:text-white:is(.dark *)', '.dark\\:text-white\\/80:is(.dark *)',
    '.dark\\:hover\\:text-white:hover:is(.dark *)',
    '.placeholder\\:text-white\\/40::placeholder', '.placeholder\\:text-white\\/40::-moz-placeholder',
];
const SURFACE_BLACK_RULES = [
    '.bg-black',
    '.bg-black\\/5', '.bg-black\\/20', '.bg-black\\/25', '.bg-black\\/30', '.bg-black\\/40',
    '.bg-black\\/50', '.bg-black\\/60', '.bg-black\\/70', '.bg-black\\/80', '.bg-black\\/90',
    '.hover\\:bg-black:hover',
    '.dark\\:bg-black:is(.dark *)', '.dark\\:bg-black\\/20:is(.dark *)', '.dark\\:bg-black\\/30:is(.dark *)',
    '.dark\\:bg-black\\/50:is(.dark *)', '.dark\\:bg-black\\/70:is(.dark *)',
];

describe('index.css — the foreground override block', () => {
    it('the overrides file is imported AFTER index.css in BOTH app entries (cascade order is load-bearing)', () => {
        for (const [name, src] of [['src/main.tsx', mainTsx], ['src/admin/main.tsx', adminMainTsx]] as const) {
            const iIndex = src.indexOf("index.css");
            const iOverrides = src.indexOf('foreground-overrides.css');
            expect(iIndex, `${name} must import index.css`).toBeGreaterThan(-1);
            expect(iOverrides, `${name} must import foreground-overrides.css`).toBeGreaterThan(-1);
            expect(iOverrides, `${name}: overrides must come AFTER index.css — Tailwind emits generated utilities last`).toBeGreaterThan(iIndex);
        }
    });

    it.each(FG_WHITE_RULES)('%s reads var(--color-fg-white), not the surface variable', (sel) => {
        const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`${esc}\\s*\\{([^{}]*)\\}`);
        const m = overridesCss.match(re);
        expect(m, `missing override for ${sel} in foreground-overrides.css`).toBeTruthy();
        expect(m![1]).toContain('var(--color-fg-white)');
        expect(m![1]).not.toContain('var(--color-white)/');
    });

    it.each(SURFACE_BLACK_RULES)('%s reads var(--color-surface-black) — scrims stay true black', (sel) => {
        const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`${esc}\\s*\\{([^{}]*)\\}`);
        const m = overridesCss.match(re);
        expect(m, `missing override for ${sel} in foreground-overrides.css`).toBeTruthy();
        expect(m![1]).toContain('var(--color-surface-black)');
    });

    it('.text-black reads var(--color-fg-black)', () => {
        const m = overridesCss.match(/\.text-black\s*\{([^{}]*)\}/);
        expect(m).toBeTruthy();
        expect(m![1]).toContain('var(--color-fg-black)');
    });

    it('index.css no longer carries the utility overrides (they must live in the post-utilities file)', () => {
        expect(indexCss).not.toMatch(/\.dark\\:text-white:is\(\.dark \*\)\s*\{/);
        expect(indexCss).not.toMatch(/\.text-white\s*\{[^}]*--color-fg-white/);
    });

    it('bg-white keeps the dark-surface behaviour (no override re-pointing, .dark remap intact)', () => {
        expect(overridesCss).not.toMatch(/\.bg-white\s*\{[^}]*--color-fg-white/);
        expect(blockVars('.dark')['--color-white']).toBe(DARK_CARD);
    });

    it('the btn component classes no longer pair dark:bg-white with a dark text colour', () => {
        const btnPrimary = indexCss.match(/\.btn-primary\s*\{([^{}]*)\}/)![1];
        expect(btnPrimary).toContain('dark:bg-zinc-50');
        expect(btnPrimary).not.toContain('dark:bg-white');
        const btnSecondary = indexCss.match(/\.btn-secondary\s*\{([^{}]*)\}/)![1];
        expect(btnSecondary).toContain('dark:text-zinc-100');
        expect(btnSecondary).not.toContain('dark:text-white');
    });
});

/* ── 3. source scan guards ───────────────────────────────────────────── */

const OVERRIDE_COVERED = new Set([
    'text-white', '!text-white',
    'text-white/40', 'text-white/50', 'text-white/60', 'text-white/70',
    'text-white/80', 'text-white/85', 'text-white/90',
    'hover:text-white', 'focus:text-white', 'group-open:text-white', 'group-hover:text-white',
    'dark:text-white', 'dark:text-white/80', 'dark:hover:text-white',
    'placeholder:text-white/40',
    'file:text-white',
]);

function* walkFiles(dir: string): Generator<string> {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        const st = statSync(p);
        if (st.isDirectory()) yield* walkFiles(p);
        else if (/\.(tsx?|css)$/.test(entry)) yield p;
    }
}

describe('source scan — every text-white usage is covered or explicitly paired', () => {
    it('no text-white token shape exists that the override block does not cover', () => {
        // usage scan covers components only — index.css legitimately contains
        // the override selectors (and documents future shapes in comments)
        const shapes = new Set<string>();
        for (const f of walkFiles(resolve(repoRoot, 'src'))) {
            if (!/\.(tsx|ts)$/.test(f)) continue;
            const txt = readFileSync(f, 'utf8');
            for (const m of txt.matchAll(/[a-zA-Z0-9_:.-]*text-white(?:\/[0-9]+)?\b/g)) {
                shapes.add(m[0]);
            }
        }
        const uncovered = [...shapes].filter((s) => !OVERRIDE_COVERED.has(s));
        // dark:prose-strong:text-white generates no CSS (unknown variant) — dead class
        const uncoveredLive = uncovered.filter((s) => s !== 'dark:prose-strong:text-white');
        expect(uncoveredLive, `uncovered text-white shapes: ${uncoveredLive}`).toEqual([]);
    });

    it('text-white never sits on an accent that stays light in dark themes without a dark foreground partner', () => {
        const lightAccent = /\bbg-(?:amber|yellow|lime|orange)-(?:100|200|300|400|500)\b|\bbg-(?:emerald|green|teal|sky|blue|indigo|violet|purple|fuchsia|pink|red|rose)-(?:100|200|300)\b|\bbg-(?:slate|zinc|stone|neutral)-(?:100|200|300)\b|\bbg-primary-(?:100|200|300)\b/;
        const darkTextPartner = /dark:(?:hover:|group-open:)?text-(?:zinc|slate|stone|neutral)-(?:800|900|950)\b/;
        const darkBgPartner = /dark:bg-|group-open:bg-/;
        const violations: string[] = [];
        for (const f of walkFiles(resolve(repoRoot, 'src'))) {
            if (!/\.(tsx|ts)$/.test(f)) continue;
            const lines = readFileSync(f, 'utf8').split('\n');
            lines.forEach((line, i) => {
                for (const m of line.matchAll(/["'`]([^"'`]*text-white[^"'`]*)["'`]/g)) {
                    const s = m[1];
                    if (!/(?:[\w-]+:)*text-white(?:\/[0-9]+)?\b/.test(s)) continue;
                    for (const bgm of s.matchAll(/(?:[\w-]+:)*bg-[\w[\]/.%-]+\b/g)) {
                        const bg = bgm[0];
                        if (/^(dark|hover|focus|sm|md|lg|group-hover|peer|disabled|group-open):/.test(bg)) continue;
                        // safe when the dark branch repaints the surface dark
                        // (dark:bg-* partner) or the text carries an explicit
                        // dark: dark-foreground partner (e.g. dark:text-zinc-900
                        // on the amber badge family)
                        if (lightAccent.test(bg) && !darkBgPartner.test(s) && !darkTextPartner.test(s)) {
                            violations.push(`${f.replace(repoRoot + '/', '')}:${i + 1}: ${s.trim().slice(0, 120)}`);
                        }
                        break;
                    }
                }
            });
        }
        expect(violations, `dark-on-light-accent regressions:\n${violations.join('\n')}`).toEqual([]);
    });
});

/* ── 4. WCAG contrast math on the actual token values ────────────────── */

describe('WCAG contrast — the corrected dark-theme pairs (4.5:1 normal text)', () => {
    // Headings / unread notification titles / KPI numbers: text-white and
    // dark:text-white now resolve to fg-white on the dark card surface.
    it.each([
        ['Dark', DARK_CARD],
        ['OLED', OLED_CARD],
        ['Army Green', ARMY_CARD],
    ])('%s: fg-white on card ≥ 7:1', (_theme, bg) => {
        expect(contrast('255 255 255', bg)).toBeGreaterThanOrEqual(7);
    });

    it('Dark: unread-notification row (primary-900/10 veil over card) keeps fg-white ≥ 4.5:1', () => {
        const veil = over(PRIMARY_900, 0.1, DARK_CARD);
        expect(contrast('255 255 255', veil)).toBeGreaterThanOrEqual(4.5);
    });

    it('Dark: semantic roles on the card surface hold the hierarchy ≥ 4.5:1', () => {
        expect(contrast(ZINC[100], DARK_CARD)).toBeGreaterThanOrEqual(4.5); // text-strong
        expect(contrast(ZINC[300], DARK_CARD)).toBeGreaterThanOrEqual(4.5); // text-body
        expect(contrast(ZINC[400], DARK_CARD)).toBeGreaterThanOrEqual(4.5); // text-muted/subtle
    });

    it('Dark: text-strong/body/muted on the deepest surface (zinc-900) ≥ 4.5:1', () => {
        expect(contrast(ZINC[100], ZINC[900])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(ZINC[300], ZINC[900])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(ZINC[400], ZINC[900])).toBeGreaterThanOrEqual(4.5);
    });

    it('OLED: semantic roles resolve to the theme-tuned light neutrals ≥ 4.5:1', () => {
        // html.theme-oled re-authors zinc: 100→230, 400→130, card 17.
        expect(contrast('230 230 230', OLED_CARD)).toBeGreaterThanOrEqual(4.5);
        expect(contrast('130 130 130', OLED_CARD)).toBeGreaterThanOrEqual(4.5);
    });

    it('Army Green: light-green-tinted text on its card ≥ 4.5:1', () => {
        expect(contrast('220 235 220', ARMY_CARD)).toBeGreaterThanOrEqual(4.5);
    });

    it('Dark: the amber-badge correction (dark:text-zinc-900 on amber-500) ≥ 4.5:1', () => {
        // amber-500 #F59E0B is NOT remapped by dark themes; white on it is
        // ~2.2:1, so those badges take dark zinc-900 text in dark themes.
        expect(contrast(ZINC[900], '245 158 11')).toBeGreaterThanOrEqual(4.5);
        expect(contrast(ZINC[900], '234 179 8')).toBeGreaterThanOrEqual(4.5); // yellow-500 #EAB308
    });

    it('Light theme sanity: slate-900 headings on white ≥ 7:1 (unchanged by the fix)', () => {
        expect(contrast('15 23 42', '255 255 255')).toBeGreaterThanOrEqual(7);
    });

    it('Dark: inverted CTA (btn-primary dark branch: slate-900 text on zinc-50) ≥ 7:1', () => {
        expect(contrast('15 23 42', '250 250 252')).toBeGreaterThanOrEqual(7);
    });
});
