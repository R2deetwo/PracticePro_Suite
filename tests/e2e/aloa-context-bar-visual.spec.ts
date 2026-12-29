/**
 * aloa-context-bar-visual.spec.ts — BROWSER-level verification of the PHASE 4
 * composer context bar and the 44 px message chrome (2026-12-29).
 *
 * WHY: the section-4 acceptance asks for measured chip heights and
 * screenshots. The story-level spec (aloa-context-bar.spec.ts) needs a real
 * Vega backend and self-skips without one, so THIS spec renders the REAL
 * components — ComposerContextBar, MessageActionRow and the Button primitive,
 * bundled from src with esbuild (no copy) — in real Chromium against the
 * SHIPPED production stylesheet (dist/assets/*.css from `vite build`) and
 * measures every button with a real bounding box at 390x844 and 1440x900,
 * light and dark.
 *
 * It is a COMPONENT fixture, not the authenticated acceptance story: Convex is
 * stubbed (useQuery/useMutation/the api object) and the Phase 3 strip is a
 * placeholder, so nothing here claims the end-to-end flow ran. Screenshots
 * land in docs/ui-audit/aloa-context-bar/ as `fixture-*.png` so they can never
 * be mistaken for story screenshots.
 *
 * In CI (e2e-smoke) there is no local build — the spec self-skips honestly
 * rather than testing a synthetic stylesheet. Locally: `npm run build` first.
 *
 * Verified here:
 *   • every button in the context bar measures at least 44 px square (both
 *     viewports, both themes), unbound AND bound;
 *   • the bar is at most 96 px tall collapsed and the page never scrolls
 *     horizontally at 390 px;
 *   • the "What ALOA can see" popover opens (dialog), lists the matter record
 *     and the rules library for a bound thread, and closes on Escape;
 *   • every message action measures at least 44 px; at 390 px Edit, Save and
 *     Research are hidden (they live in the overflow menu) and the More button
 *     opens a menu whose items are at least 44 px; at 1440 px all are visible;
 *   • the error-card Retry pill (its shipped class string, regexed out of
 *     AloaChat.tsx at runtime) measures at least 44 px.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHOT_DIR = join(ROOT, 'docs/ui-audit/aloa-context-bar');
mkdirSync(SHOT_DIR, { recursive: true });

/**
 * EVERY shipped stylesheet, concatenated — Tailwind utilities live in the
 * entry chunk (main-*.css) while the house layer (src/index.css: the semantic
 * tokens, `.touch-target`, the dark theme) compiles to its own chunk. Loading
 * one of them alone would measure against a half-styled page.
 */
function latestBuiltCss(): string | null {
    const dir = join(ROOT, 'dist', 'assets');
    try {
        const files = readdirSync(dir).filter((f) => f.endsWith('.css')).sort();
        if (!files.length) return null;
        return files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    } catch {
        return null;
    }
}

const CSS = latestBuiltCss();
test.skip(!CSS, 'needs a local production build (npm run build) — no dist CSS to test against');

/** The error-card Retry pill's SHIPPED class string (so the fixture measures what ships). */
const RETRY_CLASS = (() => {
    const chat = readFileSync(join(ROOT, 'src/components/aloa/AloaChat.tsx'), 'utf8');
    const m = chat.match(/className="(mt-2 touch-target rounded-full border border-danger\/40[^"]+)"/);
    if (!m) throw new Error('cannot locate the shipped error-card Retry class string');
    return m[1];
})();

// ─── The component fixture (real components, Convex stubbed) ────────────────
const ENTRY = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ComposerContextBar } from '${ROOT}/src/components/aloa/ComposerContextBar';
import { MessageActionRow } from '${ROOT}/src/components/aloa/MessageActionRow';

const noop = () => {};
declare const window: any;

function Bar({ bound }: { bound: boolean }) {
  return bound ? (
    <ComposerContextBar
      matter={{ id: 'm1', title: 'Okafor v Nwosu', court: 'High Court of Lagos State' }}
      unavailableMatterTitle={null}
      matters={[{ id: 'm1', title: 'Okafor v Nwosu' }, { id: 'm2', title: 'Adebayo v Kaiyo' }]}
      attachments={[{ name: 'deed.pdf' }, { name: 'receipt.pdf' }]}
      firmMemoryOn={true}
      corpusJurisdiction="Lagos"
      activeSkills={[{ skillKey: 'pleading_drafting', name: 'Pleading Drafting' }]}
      onOpenMatter={noop} onAttachMatter={noop} onSendFollowUp={noop} onOpenBundle={noop}
    />
  ) : (
    <ComposerContextBar
      matter={null} unavailableMatterTitle={null}
      matters={[{ id: 'm1', title: 'Okafor v Nwosu' }, { id: 'm2', title: 'Adebayo v Kaiyo' }]}
      attachments={[]} firmMemoryOn={true} corpusJurisdiction={null} activeSkills={[]}
      onOpenMatter={noop} onAttachMatter={noop} onSendFollowUp={noop} onOpenBundle={noop}
    />
  );
}

function Messages() {
  return (
    <div className="space-y-4 px-3 py-3">
      <div className="group">
        <div className="ml-auto max-w-[80%] rounded-2xl bg-primary-500 text-white p-3 text-sm">What is the procedure for filing a motion on notice?</div>
        <MessageActionRow role="user" canCopy copied={false} canRegenerate={false} canDraft={false} canEdit canSave={false} canResearch
          onCopy={noop} onRegenerate={noop} onDraft={noop} onEdit={noop} onSave={noop} onResearch={noop} />
      </div>
      <div className="group">
        <div className="max-w-[80%] rounded-2xl border border-hairline bg-surface-2 p-3 text-sm text-body">File a motion on notice under the applicable rules; the motion must be served before the hearing.</div>
        <MessageActionRow role="model" canCopy copied canRegenerate canDraft canEdit={false} canSave canResearch={false}
          onCopy={noop} onRegenerate={noop} onDraft={noop} onEdit={noop} onSave={noop} onResearch={noop} />
      </div>
      <button id="retry" className={window.__RETRY_CLASS__}>
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
        Retry
      </button>
    </div>
  );
}

function App({ scenario }: { scenario: string }) {
  if (scenario === 'unbound') return <Bar bound={false} />;
  if (scenario === 'bound') return <Bar bound={true} />;
  return <Messages />;
}

window.__mount = (scenario: string) => {
  const root = document.getElementById('root')!;
  root.innerHTML = '';
  createRoot(root).render(<App scenario={scenario} />);
};
`;

let BUNDLE: string;
test.beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aloa-bar-'));
    const write = (name: string, body: string) => {
        const p = join(dir, name);
        writeFileSync(p, body);
        return p;
    };
    const stubConvexReact = write('convex-react.ts', `export const useQuery = () => 'skip';
export const useMutation = () => () => {};
export const useAction = () => async () => {};
export const useConvex = () => ({});`);
    const stubApi = write('api.ts', `export const api: any = new Proxy({}, { get: () => new Proxy({}, { get: () => ({}) }) });`);
    const stubStrip = write('strip.tsx', `import React from 'react';
export const NextActionsStrip = () => <div data-testid="strip-stub" className="px-3 py-1 text-2xs text-muted">Next actions (Phase 3 strip — stubbed in this fixture)</div>;`);
    const stubUi = write('ui.ts', `export { Button } from '${ROOT}/src/components/ui/Button';
export { Input } from '${ROOT}/src/components/ui/Input';
export { Menu, MenuItem } from '${ROOT}/src/components/ui/Menu';`);
    const entry = write('entry.tsx', ENTRY);
    const result = await esbuild({
        entryPoints: [entry],
        bundle: true,
        write: false,
        // ESM, injected as <script type="module">: modules in the graph use import.meta,
        // which a classic (iife) script cannot parse
        format: 'esm',
        platform: 'browser',
        jsx: 'automatic',
        // the entry lives in a temp dir outside the repo — resolve React and every
        // dependency from the repo's own node_modules
        absWorkingDir: ROOT,
        nodePaths: [join(ROOT, 'node_modules')],
        // Vite-flavoured modules read import.meta.env at module scope
        define: {
            'process.env.NODE_ENV': '"production"',
            // a placeholder URL satisfies the module-scope config check only — convex/react is stubbed, nothing connects
            'import.meta.env': '{"MODE":"production","DEV":false,"PROD":true,"BASE_URL":"/","VITE_CONVEX_URL":"https://fixture.invalid.convex.cloud"}',
        },
        loader: { '.svg': 'dataurl', '.png': 'dataurl', '.css': 'empty' },
        plugins: [{
            name: 'phase4-stubs',
            setup: (b) => {
                b.onResolve({ filter: /^convex\/react$/ }, () => ({ path: stubConvexReact }));
                b.onResolve({ filter: /_generated\/api$/ }, () => ({ path: stubApi }));
                b.onResolve({ filter: /\/NextActionsStrip$/ }, () => ({ path: stubStrip }));
                b.onResolve({ filter: /src\/components\/ui$/ }, () => ({ path: stubUi }));
            },
        }],
    });
    BUNDLE = result.outputFiles![0].text;
});

async function mount(page: Page, scenario: string, dark: boolean) {
    // the bar sits at the BOTTOM of the real panel and its popover opens upward — give the
    // fixture headroom so the popover is on-screen in the screenshots
    await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${CSS}</style></head><body style="background:rgb(var(--bg-ground))"><div style="height:${scenario === 'messages' ? 0 : 55}vh"></div><div id="root" style="min-height:45vh;background:rgb(var(--bg-ground));color:rgb(var(--text-strong))"></div></body></html>`);
    await page.addScriptTag({ content: `window.__RETRY_CLASS__ = ${JSON.stringify(RETRY_CLASS)};` });
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.addScriptTag({ type: 'module', content: BUNDLE });
    await page.waitForFunction(() => typeof (window as any).__mount === 'function', null, { timeout: 15000 })
        .catch((e) => { throw new Error(`fixture bundle did not expose window.__mount — page errors: ${pageErrors.join(' | ') || 'none captured'} (${e.message})`); });
    await page.evaluate((d) => { document.documentElement.classList.toggle('dark', d); }, dark);
    await page.evaluate((s) => (window as any).__mount(s), scenario);
}

interface Box { w: number; h: number; text: string; display: string }
async function boxes(page: Page, selector: string): Promise<Box[]> {
    return page.locator(selector).evaluateAll((els) =>
        els.map((el) => {
            const r = (el as HTMLElement).getBoundingClientRect();
            const cs = getComputedStyle(el);
            return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, text: (el.textContent || '').trim().slice(0, 20), display: cs.display };
        }),
    );
}

async function printAndAssert(page: Page, selector: string, label: string, opts: { allowHidden?: boolean } = {}) {
    const bs = await boxes(page, selector);
    const visible = bs.filter((b) => b.w > 0 && b.h > 0);
    const hidden = bs.filter((b) => b.w === 0 || b.h === 0);
    console.log(`[phase4 measured] ${label}: ` + bs.map((b) => `"${b.text}" ${b.w}x${b.h}${b.w === 0 ? ' (hidden)' : ''}`).join(', '));
    expect(visible.length, `${label}: no visible buttons`).toBeGreaterThan(0);
    for (const b of visible) {
        expect(b.w, `${label}: "${b.text}" is ${b.w}px wide`).toBeGreaterThanOrEqual(44);
        expect(b.h, `${label}: "${b.text}" is ${b.h}px tall`).toBeGreaterThanOrEqual(44);
    }
    if (!opts.allowHidden) expect(hidden, `${label}: hidden buttons`).toEqual([]);
    return bs;
}

async function noHorizontalScroll(page: Page, label: string) {
    const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    expect(sw, `${label}: horizontal scroll`).toBeLessThanOrEqual(iw);
}

const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOT_DIR, `fixture-${name}.png`), fullPage: false });

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    for (const dark of [false, true]) {
        const tag = `${viewport.width}-${dark ? 'dark' : 'light'}`;
        test.describe(`PHASE 4 fixture — ${tag}`, () => {
            test.use({ viewport });

            test('context bar: every button 44 px, ≤96 px collapsed, no horizontal scroll, popover lists real state', async ({ page }) => {
                await mount(page, 'unbound', dark);
                await expect(page.getByTestId('context-bar-general')).toHaveText('General thread');
                await printAndAssert(page, '[data-testid="composer-context-bar"] button', `${tag} bar (unbound)`);
                await noHorizontalScroll(page, `${tag} unbound`);
                await shot(page, `${tag}-1-bar-unbound`);

                // the popover on an unbound thread: no matter selected, no corpus claim
                await page.getByTestId('context-bar-sources').click();
                await expect(page.getByRole('dialog', { name: 'What ALOA can see' })).toBeVisible();
                await expect(page.getByTestId('context-source-matter')).toContainText('Not included: no matter selected');
                await expect(page.getByTestId('context-source-corpus')).toHaveCount(0);
                await shot(page, `${tag}-2-sources-unbound`);
                await page.keyboard.press('Escape');
                await expect(page.getByRole('dialog', { name: 'What ALOA can see' })).toBeHidden();

                // the attach picker is a searchable dialog over the visible matters
                await page.getByTestId('context-bar-attach').click();
                const picker = page.getByRole('dialog', { name: 'Attach to a matter' });
                await expect(picker).toBeVisible();
                await page.getByLabel('Search matters').fill('nwosu');
                await expect(picker.locator('ul li button')).toHaveCount(1);
                await expect(picker.locator('ul li button').first()).toContainText('Okafor v Nwosu');
                await printAndAssert(page, '[role="dialog"] button', `${tag} picker`);
                await shot(page, `${tag}-3-picker`);
                await page.keyboard.press('Escape');
                await expect(picker).toBeHidden();

                // bound: the strip slot, the matter pill, the court chip, attachments, the popover listing
                await mount(page, 'bound', dark);
                await expect(page.getByTestId('context-bar-matter')).toContainText('Okafor v Nwosu');
                await expect(page.getByTestId('strip-stub')).toBeVisible();
                await printAndAssert(page, '[data-testid="composer-context-bar"] button', `${tag} bar (bound)`);
                const barHeight = await page.getByTestId('composer-context-bar').evaluate((el) => {
                    // the chips row (the bar minus the Phase 3 slot) must be ≤96 px
                    const row = el.lastElementChild as HTMLElement;
                    return Math.round(row.getBoundingClientRect().height * 10) / 10;
                });
                console.log(`[phase4 measured] ${tag} chips row height: ${barHeight}px`);
                expect(barHeight).toBeLessThanOrEqual(96);
                await noHorizontalScroll(page, `${tag} bound`);
                await page.getByTestId('context-bar-sources').click();
                await expect(page.getByTestId('context-source-matter')).toContainText('Matter record: Okafor v Nwosu');
                await expect(page.getByTestId('context-source-matter')).toContainText('Court: High Court of Lagos State');
                await expect(page.getByTestId('context-source-corpus')).toContainText('Nigerian rules and forms library (Lagos)');
                await expect(page.getByTestId('context-source-firm_notes')).toContainText('saved notes');
                await expect(page.getByTestId('context-source-attachments')).toContainText('2 attached documents');
                await expect(page.getByTestId('context-source-skills')).toContainText('Pleading Drafting');
                await shot(page, `${tag}-4-sources-bound`);
                await page.keyboard.press('Escape');
                await expect(page.getByRole('dialog', { name: 'What ALOA can see' })).toBeHidden();
                await shot(page, `${tag}-5-bar-bound`);
            });

            test('message chrome: every action 44 px; narrow screens move Edit/Save/Research into the overflow menu; Retry 44 px', async ({ page }) => {
                await mount(page, 'messages', dark);
                const userRow = page.locator('[data-testid="message-actions"]').nth(0);
                const modelRow = page.locator('[data-testid="message-actions"]').nth(1);
                const narrow = viewport.width < 1024;

                if (narrow) {
                    // Edit, Save, Research are hidden (display none) and live behind the 44 px More button
                    const hiddenLabels = ['Edit', 'Save', 'Research'];
                    for (const row of [userRow, modelRow]) {
                        const bs = await row.locator('button').evaluateAll((els) =>
                            els.map((el) => {
                                const r = (el as HTMLElement).getBoundingClientRect();
                                return { text: (el.textContent || '').trim(), w: r.width, h: r.height };
                            }),
                        );
                        for (const b of bs) {
                            if (hiddenLabels.some((l) => b.text === l)) {
                                expect(b.w, `${tag}: "${b.text}" should be hidden on narrow screens`).toBe(0);
                            } else {
                                expect(b.w).toBeGreaterThanOrEqual(44);
                                expect(b.h).toBeGreaterThanOrEqual(44);
                            }
                        }
                        console.log(`[phase4 measured] ${tag} message row: ` + bs.map((b) => `"${b.text}" ${Math.round(b.w)}x${Math.round(b.h)}${b.w === 0 ? ' (hidden)' : ''}`).join(', '));
                    }
                    await modelRow.getByRole('button', { name: 'More actions' }).click();
                    const menu = page.getByRole('menu', { name: 'More message actions' });
                    await expect(menu).toBeVisible();
                    await printAndAssert(page, '[role="menu"] button', `${tag} overflow menu`);
                    await expect(menu.getByRole('menuitem', { name: 'Save to Notes' })).toBeVisible();
                    await shot(page, `${tag}-6-overflow-menu`);
                    await page.keyboard.press('Escape');
                } else {
                    // every visible action is 44 px; the only hidden buttons are the two More
                    // buttons (narrow screens only) — one per message row
                    const bs = await printAndAssert(page, '[data-testid="message-actions"] button', `${tag} message actions`, { allowHidden: true });
                    const hidden = bs.filter((b) => b.w === 0 || b.h === 0);
                    expect(hidden.length, `${tag}: only the More buttons are hidden on desktop`).toBe(2);
                    // hover reveals the row on pointer devices; assert the labels that moved are visible
                    await expect(modelRow.getByRole('button', { name: 'Save' })).toBeVisible();
                    await expect(userRow.getByRole('button', { name: 'Research' })).toBeVisible();
                    await modelRow.hover().catch(() => {});
                    await shot(page, `${tag}-7-message-actions`);
                }

                // Copy and Regenerate and Draft are always present and 44 px
                await expect(modelRow.getByRole('button', { name: /Cop(y|ied)/i })).toBeVisible(); // the fixture sets copied=true on the model row
                await expect(modelRow.getByRole('button', { name: /Regenerate/i })).toBeVisible();
                await expect(modelRow.getByRole('button', { name: /Draft in DraftPro/i })).toBeVisible();

                // the error-card Retry pill
                const retry = await page.locator('#retry').evaluate((el) => {
                    const r = (el as HTMLElement).getBoundingClientRect();
                    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
                });
                console.log(`[phase4 measured] ${tag} error-card Retry: ${retry.w}x${retry.h}`);
                expect(retry.w).toBeGreaterThanOrEqual(44);
                expect(retry.h).toBeGreaterThanOrEqual(44);
                await noHorizontalScroll(page, `${tag} messages`);
            });
        });
    }
}
