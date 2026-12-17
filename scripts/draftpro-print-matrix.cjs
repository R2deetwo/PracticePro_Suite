/**
 * scripts/draftpro-print-matrix.cjs — Appendix C five-surface matrix,
 * print/PDF surface: renders each stored fixture through the REAL print
 * pipeline CSS (utils/pageFormat.ts PAGE_CSS_PRINT — the same stylesheet
 * the editor's hidden-iframe print path injects) and saves a PDF per
 * fixture, so the owner can eyeball the print/PDF surface against the
 * canvas and the DOCX-in-Word surface without opening the app.
 *
 * Usage: node scripts/draftpro-print-matrix.cjs [outdir]
 * (Run from the repo root; output defaults to download/draftpro-print-matrix.)
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'download', 'draftpro-print-matrix'));

// The V4 print pipeline injects this one CSS block — import it from the
// source of truth so this script can never drift from the app.
const pageFormatSrc = fs.readFileSync(path.join(ROOT, 'src/utils/pageFormat.ts'), 'utf8');
const cssMatch = pageFormatSrc.match(/export const PAGE_CSS_PRINT = `([\s\S]*?)`;/);
if (!cssMatch) {
    console.error('[print-matrix] could not extract PAGE_CSS_PRINT from pageFormat.ts');
    process.exit(1);
}
const PAGE_CSS_PRINT = cssMatch[1].replace(/\$\{PAGE_MARGIN\.mm\}/g, '25').replace(/\$\{PAGE_TYPOGRAPHY\.fontFamily\}/g, "'Times New Roman', serif").replace(/\$\{PAGE_TYPOGRAPHY\.fontSizePt\}/g, '12').replace(/\$\{PAGE_TYPOGRAPHY\.lineHeight\}/g, '1.5').replace(/\$\{PAGE_TYPOGRAPHY\.color\}/g, '#1a1a1a');

const EXTRA_PRINT_CSS = `
  span[data-type="legal-placeholder"]::after { content: "[" attr(data-label) "]"; font-weight: bold; }
`;

const FIXTURES_DIR = path.join(ROOT, 'tests/fixtures/draftpro');
const fixtures = fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.html'));

(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const fallbackChrome = '/home/z/.agent-browser/browsers/chrome-158.0.8127.107/chrome';
    const launchOpts = { args: ['--no-sandbox'] };
    if (fs.existsSync(fallbackChrome)) launchOpts.executablePath = fallbackChrome;
    const browser = await chromium.launch(launchOpts);
    const page = await browser.newPage();
    const results = [];
    for (const file of fixtures) {
        const html = fs.readFileSync(path.join(FIXTURES_DIR, file), 'utf8');
        const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${file}</title><style>${PAGE_CSS_PRINT}${EXTRA_PRINT_CSS}</style></head><body>${html}</body></html>`;
        await page.setContent(doc, { waitUntil: 'load' });
        const outPath = path.join(OUT, file.replace('.html', '.pdf'));
        await page.pdf({ path: outPath, format: 'A4', printBackground: true, margin: { top: '25mm', right: '25mm', bottom: '25mm', left: '25mm' } });
        const pdfBytes = fs.statSync(outPath).size;
        // count pages via the PDF /Count marker (rough but dependency-free)
        const buf = fs.readFileSync(outPath, 'latin1');
        const counts = [...buf.matchAll(/\/Count (\d+)/g)].map((m) => parseInt(m[1], 10));
        const pageCount = Math.max(1, ...counts.filter((c) => c > 0 && c < 500));
        results.push({ fixture: file, pdf: path.basename(outPath), approxPages: pageCount, bytes: pdfBytes });
        console.log(`[print-matrix] ${file} -> ${path.basename(outPath)} (~${pageCount} pages, ${(pdfBytes / 1024).toFixed(0)} KB)`);
    }
    await browser.close();
    fs.writeFileSync(path.join(OUT, 'matrix.json'), JSON.stringify(results, null, 2));
    console.log(`[print-matrix] ${fixtures.length} PDFs written to ${OUT}`);
})();
