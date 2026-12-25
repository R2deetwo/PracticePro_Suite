/**
 * help-center-visual.spec.ts — BROWSER-level verification of the 2026-12-23
 * Help Center dark-mode contrast + accordion scroll-stability round.
 *
 * WHY: source-level assertions cannot establish that the rendered colours
 * resolve correctly (CSS cascade, var() resolution, specificity) or that the
 * scroll coordinator actually lands the clicked heading below the sticky
 * header in a real layout. This spec runs the REAL coordinator module
 * (bundled from src/utils/helpScroll.ts with esbuild — no copy) inside real
 * Chromium against a fixture built from the SHIPPED class strings (regexed
 * out of Accordion.tsx / HelpView.tsx at runtime) and the SHIPPED production
 * stylesheet (dist/assets/*.css from `vite build`).
 *
 * In CI (e2e-smoke) there is no local build — the spec self-skips honestly
 * rather than testing a synthetic stylesheet. Locally: `npm run build` first.
 *
 * Verified here:
 *   • dark-mode collapsed accordion header/chevron/body computed colours +
 *     WCAG ratios (real cascade, both themes);
 *   • size-only (text-sm) paragraphs/lists resolve to the semantic body role
 *     in dark AND stay intact in light; coloured warnings keep their colour;
 *   • opening an accordion below an open one → heading lands in the
 *     sticky-aware band with exactly ONE container scroll;
 *   • collapsing issues no scroll; already-visible headings are not scrolled;
 *   • responsive header growth updates the measured offset and the next
 *     anchor respects it;
 *   • prefers-reduced-motion scrolls instantly (behavior: auto).
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

function latestBuiltCss(): string | null {
    const dir = join(ROOT, 'dist', 'assets');
    try {
        const css = readdirSync(dir).filter(f => f.endsWith('.css'));
        if (!css.length) return null;
        return readFileSync(join(dir, css.sort().at(-1)!), 'utf8');
    } catch {
        return null;
    }
}

/** Extract the SHIPPED class strings out of the component sources. */
function shippedClasses() {
    const acc = read('src/components/Accordion.tsx');
    const help = read('src/components/HelpView.tsx');
    const grab = (src: string, re: RegExp, what: string) => {
        const m = src.match(re);
        if (!m) throw new Error(`cannot locate shipped classes for ${what}`);
        return m[1];
    };
    const titleTpl = acc.match(/isOpen \? '([^']+)' : '([^']+)'/)!;
    const chevronTpl = acc.match(/className=\{`([^`]+)\$\{isOpen \? 'rotate-180[^`]*`\}/)!;
    const chevronBase = chevronTpl[1].replace(/\$\{[^}]*\}/, '').replace(/\s+/g, ' ').trim();
    return {
        container: grab(help, /ref=\{scrollContainerRef\} className="([^"]+)"/, 'container'),
        header: grab(help, /ref=\{stickyHeaderRef\} className="([^"]+)"/, 'header'),
        card: grab(help, /ref=\{accordionRef\} className="([^"]+)"/, 'card'),
        row: grab(acc, /className="(border-b border-slate-200[^"]+)"/, 'row'),
        button: grab(acc, /className="(w-full flex justify-between[^"]+)"/, 'button'),
        titleOpen: titleTpl[1],
        titleClosed: titleTpl[2],
        chevronBase,
        panelOpen: 'overflow-hidden transition-all duration-300 ease-in-out max-h-[2000px] opacity-100',
        panelClosed: 'overflow-hidden transition-all duration-300 ease-in-out max-h-0 opacity-0',
        wrapper: grab(acc, /className="(p-4 pt-0 text-slate-600[^"]+)"/, 'wrapper'),
    };
}

const FIXTURE_SECTIONS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const SECTION_TITLES: Record<string, string> = {
    s1: 'Getting Started', s2: 'Revenue Monitor', s3: 'Security & 2FA',
    s4: 'Notifications', s5: 'Gate Log Retention', s6: 'PWA Installs',
};

let fixtureDir: string;
let cssInlined: string;

async function writeFixture(name: string, dark: boolean, bodyHtml: string, driverJs: string): Promise<string> {
    const c = shippedClasses();
    const rows = FIXTURE_SECTIONS.map((id, i) => `
      <div id="${id}" class="${c.row}">
        <button class="${c.button}" aria-expanded="${i === 0}" data-section="${id}">
          <span class="acc-title ${i === 0 ? c.titleOpen : c.titleClosed}">${SECTION_TITLES[id]}</span>
          <span class="acc-chevron ${c.chevronBase}"><svg viewBox="0 0 20 20" class="h-5 w-5" fill="currentColor"><path d="M5.3 7.3a1 1 0 011.4 0L10 10.6l3.3-3.3a1 1 0 111.4 1.4l-4 4a1 1 0 01-1.4 0l-4-4a1 1 0 010-1.4z"/></svg></span>
        </button>
        <div class="acc-panel ${i === 0 ? c.panelOpen : c.panelClosed}">
          <div class="${c.wrapper}">
            <p class="plain-p">Ordinary article paragraph copy that must stay readable in every theme.</p>
            <p class="sized-p text-sm">A text-sm paragraph that the old CSS guard escaped.</p>
            <ul class="sized-ul list-disc pl-5 space-y-1 text-sm"><li>First sized list item</li><li>Second sized list item</li></ul>
            <ol class="sized-ol list-decimal pl-5 space-y-1 text-sm mb-3"><li>Ordered item one</li><li>Ordered item two</li></ol>
            <p class="warn-p text-sm text-red-600 dark:text-red-400">Warning: this notice keeps its colour.</p>
            <h4 class="font-bold text-lg mb-2">A nested subsection heading</h4>
            <div class="meta text-xs text-slate-500 dark:text-zinc-400">Article metadata line</div>
            <div style="height:${560 + i * 40}px"></div>
          </div>
        </div>
      </div>`).join('');
    const html = `<!doctype html><html class="${dark ? 'dark' : ''}"><head><meta charset="utf-8">
<style>${cssInlined}</style></head>
<body class="${dark ? 'dark' : ''}" style="margin:0">
<div id="app">
  <div id="help-root" class="${c.container}" style="height:600px">
    <header id="help-header" class="${c.header}">
      <div><h2 class="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Help Center</h2>
      <p class="text-xs font-medium text-slate-500 dark:text-zinc-400 mt-1">Find answers and master workflows.</p></div>
    </header>
    <!-- Realistic page mass: the Help Center has hero + search + quick cards
         above the article card, and trailing content below it. Without this
         mass the collapsed fixture barely outgrows the container and scroll
         clamping makes the park scenarios geometrically impossible. -->
    <div data-mass="above" style="height:800px"></div>
    <div class="${c.card}">
${rows}
    </div>
    <div data-mass="below" style="height:600px"></div>
  </div>
</div>
<script src="./helpScroll.bundle.js"></script>
<script>
${driverJs}
</script>
</body></html>`;
    const file = join(fixtureDir, name);
    writeFileSync(file, html, 'utf8');
    return `file://${file}`;
}

const DRIVER = `
const FIXTURE_SECTIONS = ${JSON.stringify(FIXTURE_SECTIONS)};
window.__scrolls = [];
(function init() {
  const c = document.getElementById('help-root');
  const h = document.getElementById('help-header');
  const orig = c.scrollTo.bind(c);
  c.scrollTo = (opts) => { window.__scrolls.push(opts); orig(opts); };
  // Replicates HelpView's measurement effect (that wiring is jsdom-tested in
  // tests/preview/helpCenterRender.test.tsx): the sticky header is measured
  // LIVE — ResizeObserver → applyStickyAnchorVar → --help-sticky-top — using
  // the REAL coordinator functions from the bundle.
  const applyMeasure = () => window.helpScroll.applyStickyAnchorVar(c, h);
  applyMeasure();
  if (typeof ResizeObserver === 'function') new ResizeObserver(applyMeasure).observe(h);
  else window.addEventListener('resize', applyMeasure);
  window.openSection = (id, closeId) => {
    if (closeId) setPanel(closeId, false);
    setPanel(id, true);
    return window.helpScroll.scrollToHelpSection({
      container: document.getElementById('help-root'),
      header: document.getElementById('help-header'),
      sectionId: id,
    });
  };
  window.closeSection = (id) => setPanel(id, false);
  window.closeAll = () => FIXTURE_SECTIONS.forEach(id => setPanel(id, false));
  window.setPanel = setPanel;
  window.FIXTURE_SECTIONS = FIXTURE_SECTIONS;
  function setPanel(id, open) {
    const row = document.getElementById(id);
    const panel = row.querySelector('.acc-panel');
    const btn = row.querySelector('button');
    btn.setAttribute('aria-expanded', String(open));
    panel.classList.toggle('max-h-0', !open);
    panel.classList.toggle('opacity-0', !open);
    panel.classList.toggle('max-h-[2000px]', open);
    panel.classList.toggle('opacity-100', open);
  }
})();
`;

async function boot(page: Page, name: string, dark: boolean) {
    const url = await writeFixture(name, dark, '', DRIVER);
    await page.goto(url);
    await page.waitForFunction(() => !!(window as any).helpScroll);
    return page;
}

type RGB = [number, number, number];
function parseRgb(s: string): RGB {
    const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)!;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function contrast(a: RGB, b: RGB): number {
    const lum = (rgb: RGB) => {
        const [r, g, bl] = rgb.map(v => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
}
async function color(page: Page, selector: string): Promise<RGB> {
    return parseRgb(await page.$eval(selector, el => getComputedStyle(el).color));
}

test.beforeAll(async () => {
    const css = latestBuiltCss();
    test.skip(!css, 'requires a local production build (npm run build) — CI e2e runs against the deployed app instead');
    if (!css) return;
    fixtureDir = join(tmpdir(), 'help-center-e2e');
    mkdirSync(fixtureDir, { recursive: true });
    cssInlined = css!;
    // Bundle the REAL coordinator for the browser — no copied logic.
    await esbuild({
        entryPoints: [join(ROOT, 'src/utils/helpScroll.ts')],
        bundle: true, format: 'iife', globalName: 'helpScrollRaw',
        outfile: join(fixtureDir, 'helpScroll.bundle.js'), logLevel: 'silent',
    });
    writeFileSync(join(fixtureDir, 'helpScroll.bundle.js'),
        readFileSync(join(fixtureDir, 'helpScroll.bundle.js'), 'utf8') +
        '\nwindow.helpScroll = helpScrollRaw;', 'utf8');
});

test.describe('Help Center — rendered dark-mode contrast (real cascade, shipped CSS)', () => {
    test('collapsed rows: title, chevron and body resolve to the semantic roles and clear WCAG', async ({ page }) => {
        const p = await boot(page, 'dark-colors.html', true);
        const title = await color(p, '#s1 .acc-title');          // expanded branch
        const titleClosed = await color(p, '#s2 .acc-title');    // collapsed branch
        const chevron = await color(p, '#s2 .acc-chevron');
        const body = await color(p, '#s1 .plain-p');
        const sized = await color(p, '#s1 .sized-p');
        const sizedUl = await color(p, '#s1 .sized-ul');
        const sizedOl = await color(p, '#s1 .sized-ol');
        const card = parseRgb(await p.$eval('#s2', el => getComputedStyle(el.closest('[class*="bg-"]') || el).backgroundColor));
        const cardBg: RGB = card[0] === 0 && card[1] === 0 && card[2] === 0
            ? parseRgb(await p.$eval('#s2', el => getComputedStyle(el.parentElement as Element).backgroundColor))
            : card;
        // Dark semantic roles: strong #F4F4F5, muted #A1A1AA, body #D4D4D8.
        expect(titleClosed).toEqual([244, 244, 245]);
        expect(chevron).toEqual([161, 161, 170]);
        expect(body).toEqual([212, 212, 216]);
        expect(sized).toEqual([212, 212, 216]);   // the escaped text-sm case — fixed
        expect(sizedUl).toEqual([212, 212, 216]);
        expect(sizedOl).toEqual([212, 212, 216]);
        // WCAG on the REAL rendered pair.
        expect(contrast(titleClosed, cardBg)).toBeGreaterThanOrEqual(7);
        expect(contrast(chevron, cardBg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(body, cardBg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(sized, cardBg)).toBeGreaterThanOrEqual(4.5);
    });

    test('coloured warnings keep their own colour in dark (no blanket override)', async ({ page }) => {
        const p = await boot(page, 'dark-warn.html', true);
        const warn = await color(p, '#s1 .warn-p');
        expect(warn).toEqual([248, 113, 113]); // red-400 dark
        const meta = await color(p, '#s1 .meta');
        expect(meta).toEqual([161, 161, 170]); // zinc-400 muted role
    });

    test('light mode: existing styling preserved, text-sm joins the hierarchy', async ({ page }) => {
        const p = await boot(page, 'light-colors.html', false);
        expect(await color(p, '#s2 .acc-title')).toEqual([31, 41, 55]);     // dim-800 light
        expect(await color(p, '#s1 .plain-p')).toEqual([51, 65, 85]);       // slate-700 body
        expect(await color(p, '#s1 .sized-p')).toEqual([51, 65, 85]);       // now consistent
        expect(await color(p, '#s1 .warn-p')).toEqual([220, 38, 38]);       // red-600 light
        const cardBg: RGB = [255, 255, 255];
        expect(contrast(await color(p, '#s2 .acc-title'), cardBg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(await color(p, '#s1 .sized-p'), cardBg)).toBeGreaterThanOrEqual(4.5);
    });
});

test.describe('Help Center — accordion scroll stability (real layout, real coordinator)', () => {
    const headingTop = (page: Page, id: string) =>
        page.evaluate((sid) => {
            const c = document.getElementById('help-root');
            const h = document.getElementById(sid)!.getBoundingClientRect();
            return h.top - c!.getBoundingClientRect().top;
        }, id);
    const stickyOffset = (page: Page) =>
        page.evaluate(() => {
            const h = document.getElementById('help-header')!;
            return h.offsetHeight + 14;
        });

    test('opening an accordion below an open one: heading lands below the sticky header with ONE scroll', async ({ page }) => {
        const p = await boot(page, 'scroll-open-below.html', true);
        await p.evaluate(() => (window as any).openSection('s2'));
        await p.waitForTimeout(1300); // transitions (300ms) + settle + smooth scroll
        const off = await stickyOffset(p);
        const top = await headingTop(p, 's2');
        expect(top).toBeGreaterThanOrEqual(off - 4);
        expect(top).toBeLessThanOrEqual(off + 48);
        expect(await p.evaluate(() => (window as any).__scrolls.length)).toBe(1);
        // The scroll went to the actual container (counted via the container's own scrollTo).
        expect(await p.evaluate(() => (window as any).__scrolls[0].behavior)).toBe('smooth');
    });

    test('collapsing the open section issues no additional scroll', async ({ page }) => {
        const p = await boot(page, 'scroll-collapse.html', true);
        await p.evaluate(() => (window as any).openSection('s2'));
        await p.waitForTimeout(1300);
        expect(await p.evaluate(() => (window as any).__scrolls.length)).toBe(1);
        await p.evaluate(() => (window as any).closeSection('s2'));
        await p.waitForTimeout(900);
        expect(await p.evaluate(() => (window as any).__scrolls.length)).toBe(1);
    });

    test('a heading already properly visible is not scrolled', async ({ page }) => {
        const p = await boot(page, 'scroll-visible.html', true);
        // All sections closed (the default fixture opens s1) — then no collapse
        // can shift the clicked heading at all.
        await p.evaluate(() => (window as any).closeAll());
        await p.waitForTimeout(450);
        await p.evaluate(() => {
            // Park s3's heading inside the sticky-aware band before opening it.
            // Realistic page mass above/below the card makes this reachable.
            const c = document.getElementById('help-root')!;
            const target = document.getElementById('s3')!;
            const off = document.getElementById('help-header')!.offsetHeight + 14;
            const t = target.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - (off + 30);
            c.scrollTop = Math.max(0, t);
        });
        await p.waitForTimeout(150);
        await p.evaluate(() => (window as any).openSection('s3'));
        await p.waitForTimeout(1300);
        expect(await p.evaluate(() => (window as any).__scrolls.length)).toBe(0);
        const off = await stickyOffset(p);
        expect(await headingTop(p, 's3')).toBeGreaterThanOrEqual(off - 4);
        expect(await headingTop(p, 's3')).toBeLessThanOrEqual(off + 48);
    });

    test('responsive header growth updates the measured offset and the next anchor respects it', async ({ page }) => {
        const p = await boot(page, 'scroll-responsive.html', true);
        const before = await p.evaluate(() => document.getElementById('help-root')!.style.getPropertyValue('--help-sticky-top'));
        await p.evaluate(() => {
            // An 80px banner — TALLER than the header's existing content — so
            // the flex header actually grows (flex cross-size = max child).
            const banner = document.createElement('div');
            banner.style.height = '80px';
            banner.textContent = 'A responsive banner appears';
            document.getElementById('help-header')!.appendChild(banner);
        });
        await p.waitForTimeout(300); // ResizeObserver fires
        const headerH = await p.evaluate(() => document.getElementById('help-header')!.offsetHeight);
        const after = await p.evaluate(() => document.getElementById('help-root')!.style.getPropertyValue('--help-sticky-top'));
        // The contract: the var always tracks the LIVE header + breathing room.
        expect(parseFloat(after)).toBe(headerH + 14);
        expect(parseFloat(after)).toBeGreaterThan(parseFloat(before));
        await p.evaluate(() => (window as any).openSection('s3'));
        await p.waitForTimeout(1300);
        const off = await stickyOffset(p);
        const top = await headingTop(p, 's3');
        expect(top).toBeGreaterThanOrEqual(off - 4);
        expect(top).toBeLessThanOrEqual(off + 48);
    });

    test('prefers-reduced-motion scrolls instantly (behavior auto)', async ({ browser }) => {
        const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });
        const page = await ctx.newPage();
        const p = await boot(page, 'scroll-reduced.html', true);
        await p.evaluate(() => (window as any).openSection('s2'));
        await p.waitForTimeout(1300);
        expect(await p.evaluate(() => (window as any).__scrolls.length)).toBe(1);
        expect(await p.evaluate(() => (window as any).__scrolls[0].behavior)).toBe('auto');
        const off = await stickyOffset(p);
        const top = await headingTop(p, 's2');
        expect(top).toBeGreaterThanOrEqual(off - 4);
        expect(top).toBeLessThanOrEqual(off + 48);
        await ctx.close();
    });
});
