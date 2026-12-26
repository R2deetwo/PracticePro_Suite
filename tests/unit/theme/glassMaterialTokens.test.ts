/**
 * glassMaterialTokens.test.ts — the GLASS MATERIAL SYSTEM contract.
 *
 * The shared glass-material foundation (src/index.css "GLASS MATERIAL
 * SYSTEM" block; spec: docs/design/TOKENS.md §8; usage rules:
 * STYLE_GUIDE.md §7) replaces four competing hand-rolled glass recipes
 * with ONE token-driven material family:
 *
 *   .surface-glass-subtle / standard / elevated / modal
 *
 * This file pins the contract the way foregroundSurfaceTokens.test.ts
 * pins the foreground/surface split:
 *
 *   1. TOKEN DISCIPLINE — every value lives in a :root/.dark variable;
 *      the material classes reference them. No rgba() literals, no
 *      per-surface opacity/blur guesses inside the glass section.
 *   2. THEME TRACKING — the tint is a VARIABLE REFERENCE (light: the
 *      theme's own white; dark: the theme's zinc-900), so the material
 *      follows every theme automatically — midnight navy, army green,
 *      neon purple, OLED true black — without a single theme branch.
 *      Product accents are NOT part of the material (accent-agnostic):
 *      VEGA blue / Atrium emerald / Komplete blue stay in the app-skin
 *      primary ramps only, so the three product identities are untouched.
 *   3. ONE GRAMMAR — the duplicate cascade-shadowing .glass definition
 *      and the dead .glass-premium recipe are gone; the legacy .glass /
 *      .glass-card names survive as token-driven aliases for their ~40
 *      existing consumers.
 *   4. FALLBACKS — @supports not (backdrop-filter) and
 *      prefers-reduced-transparency both resolve the materials to solid
 *      tinted surfaces; coarse-pointer devices get reduced blur +
 *      saturation.
 *   5. READABILITY MATH — real WCAG contrast on the WORST-CASE composite
 *      (the panel's tint at its alpha over a fully black / fully white
 *      backdrop) for the semantic text roles that sit on glass.
 *   6. ADOPTION — the migrated surfaces consume the material classes and
 *      no longer carry their own bg/blur/border guesses.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const indexCss = read('src/index.css');

/** Strip block comments — the discipline checks apply to CSS RULES,
 *  not to the explanatory prose (which quotes the retired utilities). */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The glass CLASSES section: from the classes header to the next section
 *  header (the R48 ALOA tokens). The bounds are located on the RAW css
 *  (the markers live in the section header comments); the slice starts at
 *  the header comment's opening "slash-star" so stripComments removes the
 *  prose cleanly. Token VALUES come from the main :root/.dark blocks. */
const glassSection = (() => {
  const marker = indexCss.indexOf('─── GLASS MATERIAL CLASSES');
  const end = indexCss.indexOf('─── R48');
  expect(marker, 'the GLASS MATERIAL CLASSES section exists in src/index.css').toBeGreaterThan(-1);
  expect(end, 'the R48 section still follows it').toBeGreaterThan(marker);
  const start = Math.max(0, marker - 3); // include the "/* " prefix
  return stripComments(indexCss.slice(start, end));
})();

const rootBlock = indexCss.match(/\n:root\s*\{([^{}]*)\}/)?.[1] ?? '';
expect(rootBlock, 'the main :root block exists in src/index.css').toContain('--color-fg-white');
// The dark glass overrides live in the MAIN .dark block (the one
// dark-override home, shared with the P4 role layer — never a second
// .dark block, which the foregroundSurfaceTokens guard would trip over).
const darkBlock = indexCss.match(/\n\.dark\s*\{([^{}]*)\}/)?.[1] ?? '';
expect(darkBlock, 'the main .dark block exists in src/index.css').toContain('--bg-card');

const varIn = (block: string, name: string) =>
  block.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`))?.[1]?.trim();

const alphaVar = (block: string, strength: string) =>
  parseFloat(varIn(block, `glass-alpha-${strength}`) ?? 'NaN');

// ── WCAG helpers (same math as foregroundSurfaceTokens.test.ts) ─────────
const lum = (r: number, g: number, b: number) => {
  const f = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const l1 = lum(...a);
  const l2 = lum(...b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};
/** The glass composite: tint at alpha over a worst-case solid backdrop. */
const composite = (
  tint: [number, number, number],
  alpha: number,
  backdrop: [number, number, number],
): [number, number, number] =>
  tint.map((t, i) => alpha * t + (1 - alpha) * backdrop[i]) as [number, number, number];

// Light-theme values from :root (src/index.css); dark zinc values from .dark.
const LIGHT_WHITE: [number, number, number] = [255, 255, 255];
const DARK_ZINC_900: [number, number, number] = [24, 24, 27];
const OLED_ZINC_900: [number, number, number] = [0, 0, 0];
const SLATE_900: [number, number, number] = [15, 23, 42];   // --text-strong (light)
const SLATE_700: [number, number, number] = [51, 65, 85];   // --text-body (light)
const ZINC_100: [number, number, number] = [244, 244, 245]; // --text-strong (dark)
const ZINC_200: [number, number, number] = [228, 228, 231]; // zinc-200 rows
const ZINC_300: [number, number, number] = [212, 212, 216]; // --text-body (dark)

describe('GLASS MATERIAL SYSTEM — token discipline', () => {
  it('defines the four semantic strengths and ONLY those four', () => {
    for (const strength of ['subtle', 'standard', 'elevated', 'modal']) {
      expect(glassSection).toContain(`.surface-glass-${strength}`);
      expect(glassSection).toContain(`--glass-alpha-${strength}`);
      expect(glassSection).toContain(`--glass-blur-${strength}`);
      expect(glassSection).toContain(`--glass-shadow-${strength}`);
    }
    expect(glassSection.match(/\.surface-glass-[a-z]+/g)?.filter((c, i, a) => a.indexOf(c) === i))
      .toEqual([
        '.surface-glass-subtle',
        '.surface-glass-standard',
        '.surface-glass-elevated',
        '.surface-glass-modal',
      ]);
  });

  it('every material class consumes the tint/alpha/blur tokens — no rgba literals', () => {
    for (const strength of ['subtle', 'standard', 'elevated', 'modal']) {
      const rule = glassSection.match(new RegExp(`\\.surface-glass-${strength}\\s*\\{[\\s\\S]*?\\}`))?.[0] ?? '';
      expect(rule).toContain(`rgb(var(--glass-tint) / var(--glass-alpha-${strength}))`);
      expect(rule).toContain('backdrop-filter: blur(var(--glass-blur-' + strength + ')) saturate(var(--glass-saturation))');
      expect(rule).toContain('-webkit-backdrop-filter');
      // Edge + highlight ride the box-shadow (never the border property,
      // so component border utilities can never fight the material).
      expect(rule).toContain('box-shadow: var(--glass-highlight), 0 0 0 1px rgb(var(--glass-edge-rgb) / var(--glass-edge-alpha)), var(--glass-shadow-' + strength + ')');
    }
    // The one home for values: the section's CSS rules carry NO rgba()
    // literals and no Tailwind opacity/blur utility guesses.
    expect(glassSection).not.toMatch(/rgba\(/);
    expect(glassSection).not.toMatch(/backdrop-blur-/);
    expect(glassSection).not.toMatch(/bg-white\//);
  });

  it('the strength ladder ascends (subtle < standard < elevated < modal)', () => {
    expect(alphaVar(rootBlock, 'subtle')).toBeLessThan(alphaVar(rootBlock, 'standard'));
    expect(alphaVar(rootBlock, 'standard')).toBeLessThan(alphaVar(rootBlock, 'elevated'));
    expect(alphaVar(rootBlock, 'elevated')).toBeLessThan(alphaVar(rootBlock, 'modal'));
    for (const strength of ['subtle', 'standard', 'elevated', 'modal']) {
      expect(alphaVar(rootBlock, strength)).toBeGreaterThan(0);
      expect(alphaVar(rootBlock, strength)).toBeLessThanOrEqual(1);
    }
  });
});

describe('GLASS MATERIAL SYSTEM — theme tracking & identity safety', () => {
  it('the tint is a variable reference that tracks the themes', () => {
    // Light: the theme's own white (tinted whites of the custom light
    // skins track automatically). Dark: the theme's zinc-900 (re-authored
    // by every dark theme — midnight navy, army green, OLED true black).
    expect(varIn(rootBlock, 'glass-tint')).toBe('var(--color-white)');
    expect(varIn(darkBlock, 'glass-tint')).toBe('var(--color-zinc-900)');
  });

  it('dark alphas never undercut the light ones (contrast over dark content)', () => {
    for (const strength of ['subtle', 'standard', 'elevated', 'modal']) {
      expect(alphaVar(darkBlock, strength)).toBeGreaterThanOrEqual(alphaVar(rootBlock, strength));
    }
  });

  it('the edge flips to a white hairline in dark themes', () => {
    expect(varIn(rootBlock, 'glass-edge-rgb')).toBe('15 23 42');
    expect(varIn(darkBlock, 'glass-edge-rgb')).toBe('255 255 255');
  });

  it('the material carries NO product accent — identities stay in the app-skin ramps', () => {
    // VEGA blue / Atrium emerald / Komplete blue live ONLY in
    // .app-skin-*; the glass section must not re-introduce them (no
    // accent variables, no skin scopes defined inside the material).
    expect(glassSection).not.toContain('--color-primary');
    expect(glassSection).not.toMatch(/\.app-skin-[a-z]+\s*\{/);
    expect(glassSection).not.toContain('#1D4ED8');
    expect(glassSection).not.toContain('#059669');
    expect(glassSection).not.toContain('#7C3AED');
    // The app-skin scopes stay intact and untouched by the material.
    const css = indexCss;
    expect(css).toContain('.app-skin-vega');
    expect(css).toContain('.app-skin-atrium');
    expect(css).toContain('.app-skin-komplete');
  });
});

describe('GLASS MATERIAL SYSTEM — one grammar, no cascade ghosts', () => {
  it('the duplicate cascade-shadowing .glass definition is gone', () => {
    // The retired duplicate (@apply bg-white/95 dark:bg-zinc-900/95
    // backdrop-blur-xl) used to silently outrank the original 1,200
    // lines later in the file. Exactly ONE rule for each legacy name
    // survives — inside the glass components layer (the fallback blocks
    // only REFERENCE the classes, they do not define them).
    expect(indexCss.match(/@apply bg-white\/95 dark:bg-zinc-900\/95 backdrop-blur-xl/)).toBeNull();
    const glassComponentsLayer = indexCss.match(/@layer components \{\s*\.surface-glass-subtle[\s\S]*?\n\}/)?.[0] ?? '';
    expect(glassComponentsLayer).toBeTruthy();
    expect(glassComponentsLayer.match(/\.glass\s*\{/g)?.length).toBe(1);
  });

  it('legacy .glass is a token-driven alias now', () => {
    const glassRule = indexCss.match(/\.glass\s*\{[\s\S]*?\}/)?.[0] ?? '';
    expect(glassRule).toContain('rgb(var(--glass-tint) / var(--glass-alpha-standard))');
    expect(glassRule).toContain('backdrop-filter: blur(var(--glass-blur-standard))');
  });

  it('the dead recipes (.glass-premium, .glass-card) are retired', () => {
    // .glass-premium had zero consumers and was deleted; .glass-card's
    // last two consumers had ALREADY migrated to the card-premium surface
    // before this round — Tailwind pruned the unused class from the build,
    // so the rule was retired with it instead of shipping a dead alias.
    expect(indexCss).not.toMatch(/\.glass-premium\s*\{/);
    expect(indexCss).not.toMatch(/\.glass-card\s*\{/);
    expect(stripComments(indexCss)).not.toContain('.glass-card,');
    for (const f of ['src/components/modals/TaskDetailModal.tsx', 'src/components/details/EventDetailModal.tsx']) {
      expect(read(f)).not.toContain('glass-card');
    }
  });

  it('the theme-transition list covers the new material classes', () => {
    const transitionBlock = indexCss.match(/Themed surface elements also get smooth color transitions\s*\*?\/?[\s\S]*?\.bg-slate-50,/)?.[0] ?? '';
    for (const strength of ['subtle', 'standard', 'elevated', 'modal']) {
      expect(transitionBlock).toContain(`.surface-glass-${strength}`);
    }
  });
});

describe('GLASS MATERIAL SYSTEM — fallbacks', () => {
  it('no-backdrop-filter support resolves the materials to a solid tint', () => {
    const supports = glassSection.match(/@supports not \(\(backdrop-filter[\s\S]*?\n\}/)?.[0] ?? '';
    expect(supports).toBeTruthy();
    for (const cls of ['subtle', 'standard', 'elevated', 'modal']) {
      expect(supports).toContain(`.surface-glass-${cls}`);
    }
    expect(supports).toContain('.glass');
    expect(supports).toContain('background-color: rgb(var(--glass-tint))');
  });

  it('prefers-reduced-transparency resolves to the same solid treatment', () => {
    const reduced = glassSection.match(/@media \(prefers-reduced-transparency: reduce\)[\s\S]*?\n\}/)?.[0] ?? '';
    expect(reduced).toBeTruthy();
    for (const cls of ['subtle', 'standard', 'elevated', 'modal']) {
      expect(reduced).toContain(`.surface-glass-${cls}`);
    }
    expect(reduced).toContain('.glass');
    expect(reduced).toContain('background-color: rgb(var(--glass-tint))');
    expect(reduced).toContain('backdrop-filter: none');
  });

  it('coarse-pointer (mobile / lower-powered) devices get reduced blur + saturation', () => {
    const coarse = glassSection.match(/@media \(hover: none\) and \(pointer: coarse\)[\s\S]*?\n\}/)?.[0] ?? '';
    expect(coarse).toBeTruthy();
    expect(coarse).toContain('--glass-saturation: 100%');
    const desktopStandard = varIn(rootBlock, 'glass-blur-standard');
    const coarseStandard = coarse.match(/--glass-blur-standard:\s*([^;]+);/)?.[1]?.trim();
    expect(parseFloat(coarseStandard ?? 'NaN')).toBeLessThan(parseFloat(desktopStandard ?? 'NaN'));
  });
});

describe('GLASS MATERIAL SYSTEM — readability math (WCAG on worst-case composites)', () => {
  // The adversarial model: the tint at its declared alpha over a FULLY
  // BLACK (light themes) / FULLY WHITE (dark themes) backdrop — anything
  // a page can scroll under the glass. Backdrop blur only averages the
  // neighbourhood, so a solid worst-case backdrop is the honest bound.
  const lightStandard = alphaVar(rootBlock, 'standard');
  const lightElevated = alphaVar(rootBlock, 'elevated');
  const darkStandard = alphaVar(darkBlock, 'standard');
  const darkElevated = alphaVar(darkBlock, 'elevated');

  it('light standard glass keeps header text (slate-900) far above AA', () => {
    const worst = composite(LIGHT_WHITE, lightStandard, [0, 0, 0]);
    expect(contrast(SLATE_900, worst)).toBeGreaterThanOrEqual(7);
  });

  it('light elevated glass keeps body text (slate-700) above AA', () => {
    const worst = composite(LIGHT_WHITE, lightElevated, [0, 0, 0]);
    expect(contrast(SLATE_700, worst)).toBeGreaterThanOrEqual(4.5);
  });

  it('dark standard glass keeps strong text (zinc-100) above AA', () => {
    const worst = composite(DARK_ZINC_900, darkStandard, [255, 255, 255]);
    expect(contrast(ZINC_100, worst)).toBeGreaterThanOrEqual(4.5);
    // Body register too.
    expect(contrast(ZINC_300, worst)).toBeGreaterThanOrEqual(4.5);
  });

  it('dark elevated glass keeps row text (zinc-200) above AA', () => {
    const worst = composite(DARK_ZINC_900, darkElevated, [255, 255, 255]);
    expect(contrast(ZINC_200, worst)).toBeGreaterThanOrEqual(4.5);
  });

  it('OLED glass (true-black tint over a white backdrop) keeps text above AA', () => {
    // theme-oled re-authors zinc-900 to 0 0 0; the .dark alpha applies.
    const worstStandard = composite(OLED_ZINC_900, darkStandard, [255, 255, 255]);
    expect(contrast(ZINC_100, worstStandard)).toBeGreaterThanOrEqual(4.5);
    const worstElevated = composite(OLED_ZINC_900, darkElevated, [255, 255, 255]);
    expect(contrast(ZINC_200, worstElevated)).toBeGreaterThanOrEqual(4.5);
  });

  it('the fallback path (solid tint) is never below AA either', () => {
    // No-backdrop-filter / reduced-transparency: the tint renders solid.
    expect(contrast(SLATE_900, LIGHT_WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ZINC_100, DARK_ZINC_900)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ZINC_100, OLED_ZINC_900)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('GLASS MATERIAL SYSTEM — exposure through the token architecture', () => {
  it('tailwind.config.ts exposes the glass edge register', () => {
    const config = read('tailwind.config.ts');
    expect(config).toContain('glass: {');
    expect(config).toContain("'rgb(var(--glass-edge-rgb) / <alpha-value>)'");
  });

  it('designTokens.ts ships the class-string constants', () => {
    const tokens = read('src/utils/designTokens.ts');
    for (const cls of ['surface-glass-subtle', 'surface-glass-standard', 'surface-glass-elevated', 'surface-glass-modal']) {
      expect(tokens).toContain(`'${cls}'`);
    }
  });

  it('the GlassSurface primitive exists in the ui/ layer and is exported', () => {
    const primitive = read('src/components/ui/GlassSurface.tsx');
    expect(primitive).toContain('surface-glass-${strength}');
    const barrel = read('src/components/ui/index.ts');
    expect(barrel).toContain("export { GlassSurface } from './GlassSurface'");
  });
});

describe('GLASS MATERIAL SYSTEM — adoption (the migrated surfaces)', () => {
  it('the shared Menu panel consumes the elevated material', () => {
    const menu = read('src/components/ui/Menu.tsx');
    expect(menu).toContain('surface-glass-elevated');
    expect(menu).not.toContain('bg-white dark:bg-zinc-800');
    expect(menu).not.toContain('shadow-xl');
  });

  it('the Modern phone app bar is standard glass chrome — the icon rail it shared the material with is RETIRED', () => {
    // MASTER-DETAIL STANDARDISATION (Stitch, 2026-12-26): the 56px icon rail was
    // removed (switcher + launcher moved into the horizontal top bar), so the
    // phone app bar is the shell's remaining adopter of the shared material.
    const shell = read('src/workspace/ModernWorkspaceShell.tsx');
    expect(shell).not.toContain('w-14 shrink-0');           // the rail is gone outright
    expect(shell).not.toContain('GlassSurface');             // its host was the rail
    expect(shell).toContain('surface-glass-standard');       // the bar keeps the material
    // The retired hand-rolled recipes are still gone.
    expect(shell).not.toContain('bg-white/80 dark:bg-zinc-950/60');
    expect(shell).not.toContain('backdrop-blur-sm');
    expect(shell).not.toContain('bg-white/95 dark:bg-zinc-900/95 backdrop-blur-lg');
  });

  it('the AppLauncher shell consumes the elevated material', () => {
    const launcher = read('src/workspace/AppLauncher.tsx');
    expect(launcher).toContain('surface-glass-elevated');
    expect(launcher).not.toContain('bg-white dark:bg-zinc-900');
    expect(launcher).not.toContain('shadow-2xl');
  });

  it('the workspace-switching popover consumes the elevated material', () => {
    const switcher = read('src/components/workspace/WorkspaceSwitcher.tsx');
    expect(switcher).toContain('surface-glass-elevated');
    expect(switcher).not.toContain('bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700');
    expect(switcher).not.toContain('shadow-xl');
  });
});
