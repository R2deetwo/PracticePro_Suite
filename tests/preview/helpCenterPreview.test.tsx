/**
 * helpCenterPreview.test.tsx — VISUAL harness for the 2026-12-23 Help Center
 * dark-mode contrast + scroll-stability round (the house preview pattern:
 * real component markup with mocked contexts → static HTML + the SHIPPED
 * production stylesheet → screenshots taken by the caller).
 *
 * WHY: the Playwright spec (tests/e2e/help-center-visual.spec.ts) asserts
 * computed colours and scroll geometry; this harness renders the REAL
 * HelpView page — search, quick cards, category nav and the full article
 * accordion — in BOTH themes so the final light/dark rendering can be
 * compared by eye against §7 of the acceptance criteria.
 *
 * Run:  npx vitest run tests/preview/helpCenterPreview.test.tsx
 * Then: node scripts/screenshot-help-previews.mjs
 * Out:  /tmp/help-e2e/preview-*.html + *.png
 */
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { writeFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

vi.mock('../../src/contexts/UIContext', () => ({
    useUI: () => ({ currentHistoryEntry: { context: { activeSection: 'revenue-engine' } }, navigateTo: vi.fn() }),
}));
vi.mock('../../src/contexts/ProductContext', () => ({
    useProduct: () => ({ isProperty: true, isVega: false, hasPropertyFeatures: true, hasLegalFeatures: false, isUnified: false }),
}));
vi.mock('../../src/contexts/AloaProvider', () => ({
    useAloa: () => ({ togglePanel: vi.fn() }),
}));
vi.mock('../../src/components/quickcapture/VoiceTipsPanel', () => ({ VoiceTipsPanel: () => null }));
vi.mock('../../src/utils/usageTelemetry', () => ({ trackModuleOpen: vi.fn() }));
vi.mock('../../src/components/ui', () => ({
    Button: (props: Record<string, unknown>) =>
        React.createElement('button', { onClick: props.onClick, className: props.className, type: 'button' },
            props.children as React.ReactNode),
}));

const ROOT = join(__dirname, '..', '..');
/** Local visual tool only: needs the SHIPPED stylesheet from a production
    build. CI's vitest job runs without a build — skip honestly there (the
    same contract as tests/e2e/help-center-visual.spec.ts). */
function hasDistCss(): boolean {
    try {
        return readdirSync(join(ROOT, 'dist', 'assets')).some(f => f.endsWith('.css'));
    } catch {
        return false;
    }
}
const HAS_BUILD = hasDistCss();
function distCss(): string {
    const dir = join(ROOT, 'dist', 'assets');
    const css = readdirSync(dir).filter(f => f.endsWith('.css'));
    if (!css.length) throw new Error('no dist CSS — run npm run build first');
    return readFileSync(join(dir, css.sort().at(-1)!), 'utf8');
}

describe('Help Center — visual preview harness (dark + light)', () => {
    (HAS_BUILD ? it : it.skip)('renders the real Atrium Help Center (Revenue Monitor open) in both themes', async () => {
        const { default: HelpView } = await import('../../src/components/HelpView');
        const html = renderToStaticMarkup(React.createElement(HelpView, { initialSection: null }));
        const out = join(tmpdir(), 'help-e2e');
        mkdirSync(out, { recursive: true });
        const css = distCss();
        for (const theme of ['dark', 'light']) {
            writeFileSync(
                join(out, `preview-${theme}.html`),
                `<!doctype html><html lang="en" class="${theme === 'dark' ? 'dark' : ''}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head>
<body class="${theme === 'dark' ? 'dark' : ''}" style="margin:0">
<div style="height:100vh">${html}</div>
<script>
  window.addEventListener('load', () => {
    const target = document.getElementById('revenue-engine');
    const c = document.querySelector('.help-scroll-container');
    if (target && c) c.scrollTop = target.getBoundingClientRect().top - c.getBoundingClientRect().top - 90;
  });
</script>
</body></html>`,
                'utf8',
            );
        }
        // The Atrium page really mounts its article set, product-scoped.
        expect(html).toContain('Revenue Monitor (Atrium)');
        expect(html).not.toContain('Litigation Tracking');
        expect(html).toContain('help-article');
    });
});
