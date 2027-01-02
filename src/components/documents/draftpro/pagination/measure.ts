/**
 * pagination/measure.ts — MEASURED pagination for stored-content previews
 * (DocumentDetailView · DocumentPreviewModal), replacing HtmlPagePreview's
 * private character-count approximation (rebuild audit B-2).
 *
 * The blocks of a document are laid out once in a detached A4 sheet that
 * uses the SAME typography and margins as the editor canvas and print
 * (utils/pageFormat.ts), their real heights are measured, and the pure
 * flow engine (flow.ts — keep-with-next for headings, keep-together groups,
 * explicit breaks, oversized blocks flowing naturally) assigns the pages.
 *
 * Environments without layout (jsdom/unit tests, SSR) fall back to a
 * conservative paragraph-boundary heuristic whose page size derives from
 * the same contract — never from a private constant.
 */
import { A4_SHEET_PX, PAGE_MARGIN, PAGE_TYPOGRAPHY, PAGE_HEADER_RESERVE_PX, PAGE_FOOTER_RESERVE_PX, PAGE_SHEET_GAP_PX } from '../../../../utils/pageFormat';
import { getRoleStyleCss } from '../../../../legal/drafting/typography';
import { assignPages, type FlowNode } from './flow';

const PAGE_WIDTH_PX = A4_SHEET_PX.width;            // 794
const PAGE_HEIGHT_PX = A4_SHEET_PX.height;          // 1123
const MARGIN_PX = Math.round(PAGE_MARGIN.px);       // 94 (25 mm)
const USABLE_HEIGHT_PX = PAGE_HEIGHT_PX - MARGIN_PX * 2 - PAGE_HEADER_RESERVE_PX - PAGE_FOOTER_RESERVE_PX;
const FIRST_CONTENT_TOP = MARGIN_PX + PAGE_HEADER_RESERVE_PX;
const PAGE_STRIDE = PAGE_HEIGHT_PX + PAGE_SHEET_GAP_PX;

/** Sheet CSS for the measuring container — contract typography, no chrome.
 *
 * PAGINATION OWNER ADOPTION (2026-12-30, owner go: "deal with the pagination
 * files as best as you see fit"): the measuring sheet now carries the SAME
 * role-typography rules the print pipeline and the page-sheet preview use
 * (getRoleStyleCss — SpacingRole registry; the values are the house
 * defaults that encode Nigerian civil litigation conventions: single-spaced
 * caption/party blocks, 1.5 body, single-spaced indented block quotes,
 * cohesive signature/jurat/franking blocks). Before this, the measurer
 * laid EVERY block out at the uniform 1.5 while print applied role
 * spacing — multi-page boundaries in the preview/print could drift from
 * the editor's measured flow (one dense page per role-dense document).
 * Measurement and print now share one typography contract; blocks stamped
 * with data-role measure at their role's real height, unstamped legacy
 * content falls back to the same base rules print uses. */
export const MEASURE_SHEET_CSS = `
  .dp-measure-sheet, .dp-measure-sheet * { box-sizing: border-box; }
  .dp-measure-sheet { font-family: ${PAGE_TYPOGRAPHY.fontFamily}; font-size: ${PAGE_TYPOGRAPHY.fontSizePt}pt; line-height: ${PAGE_TYPOGRAPHY.lineHeight}; color: ${PAGE_TYPOGRAPHY.color}; }
  .dp-measure-sheet h1 { font-size: 16pt; font-weight: bold; text-transform: uppercase; text-align: center; margin: 1.1em 0 0.5em; }
  .dp-measure-sheet h2 { font-size: 14pt; font-weight: bold; margin: 1em 0 0.45em; }
  .dp-measure-sheet h3 { font-size: 12pt; font-weight: bold; margin: 0.9em 0 0.4em; }
  .dp-measure-sheet h4, .dp-measure-sheet h5, .dp-measure-sheet h6 { font-size: 12pt; font-weight: bold; margin: 0.8em 0 0.4em; }
  .dp-measure-sheet p { margin: 0 0 0.7em 0; text-align: justify; orphans: 2; widows: 2; }
  .dp-measure-sheet ul, .dp-measure-sheet ol { padding-left: 1.5em; margin: 0 0 0.7em 0; }
  .dp-measure-sheet li { margin-bottom: 0.25em; }
  .dp-measure-sheet table { border-collapse: collapse; width: 100%; margin: 0 0 1.2em; }
  .dp-measure-sheet th, .dp-measure-sheet td { border: 1px solid #cbd5e1; padding: 8px 12px; }
  .dp-measure-sheet img { max-width: 100%; height: auto; margin: 1em 0; }
  .dp-measure-sheet blockquote { border-left: 3px solid #ccc; padding-left: 12pt; margin: 8pt 0; color: #555; }
  .dp-measure-sheet [data-type="page-break"] { display: none; }
  ${getRoleStyleCss('general', '.dp-measure-sheet')}
`;

const PAGE_BREAK_RE = /<div[^>]*data-type="page-break"[^>]*><\/div>|<div[^>]*class="[^"]*page-break[^"]*"[^>]*><\/div>|<div[^>]*style="[^"]*page-break[^"]*"[^>]*><\/div>|<hr[^>]*class="[^"]*page-break[^"]*"[^>]*\/?>(?:<\/hr>)?/i;

/** Split a section into top-level blocks (markup-preserving; loose text is kept). */
export function splitBlocks(html: string): string[] {
    const container = document.createElement('div');
    container.innerHTML = html;
    const blocks: string[] = [];
    Array.from(container.childNodes).forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent?.trim();
            if (text) blocks.push(`<p>${node.textContent}</p>`);
            return;
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
            const el = node as HTMLElement;
            if (el.tagName === 'UL' || el.tagName === 'OL') {
                // list items paginate individually so a long list flows
                Array.from(el.children).forEach((li) => blocks.push(li.outerHTML));
                return;
            }
            blocks.push(el.outerHTML);
        }
    });
    return blocks;
}

/** True when the environment lays out boxes (browsers). */
function hasLayout(el: HTMLElement): boolean {
    return typeof el.getBoundingClientRect === 'function' && el.getBoundingClientRect().height > 0;
}

/**
 * Paginate stored HTML into page HTML strings. Explicit page breaks always
 * start a new page; inside a section, blocks are assigned by the flow engine.
 */
export function paginateHtml(rawHtml: string, sanitize: (s: string) => string = (s) => s): string[] {
    const clean = sanitize(rawHtml || '');
    if (!clean.trim()) return ['<p style="color:#94a3b8;text-align:center;padding:40px;">No content on this page.</p>'];

    const sections = clean.split(PAGE_BREAK_RE).filter((s) => s.trim());
    const pages: string[] = [];

    // Detached measuring sheet (removed before returning).
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_WIDTH_PX}px;padding:${MARGIN_PX}px;background:#fff;pointer-events:none;visibility:hidden;`;
    host.className = 'dp-measure-sheet';
    document.body.appendChild(host);
    try {
        sections.forEach((sectionHtml) => {
            const blocks = splitBlocks(sectionHtml);
            if (blocks.length === 0) return;
            host.innerHTML = blocks.join('');
            const children = Array.from(host.children) as HTMLElement[];
            const measurable = children.length > 0 && hasLayout(children[0]);
            if (!measurable) {
                heuristicAssign(blocks).forEach((pageBlocks) => pages.push(pageBlocks.join('')));
                return;
            }
            const nodes: FlowNode[] = children.map((el, i) => ({
                pos: i,
                nodeSize: 1,
                naturalTop: el.offsetTop,
                height: boxHeight(el),
                isHeading: /^H[1-6]$/.test(el.tagName),
            }));
            const assignment = assignPages(nodes, {
                pageStride: PAGE_STRIDE,
                firstContentTop: FIRST_CONTENT_TOP,
                usableHeight: USABLE_HEIGHT_PX,
            });
            const byPage = new Map<number, string[]>();
            assignment.forEach((a) => {
                const list = byPage.get(a.page) || [];
                list.push(blocks[a.pos]);
                byPage.set(a.page, list);
            });
            const maxPage = Math.max(...assignment.map((a) => a.page));
            for (let p = 0; p <= maxPage; p++) {
                const list = byPage.get(p);
                pages.push(list ? list.join('') : '');
            }
        });
    } finally {
        host.remove();
    }
    const nonEmpty = pages.filter((p) => p.trim().length > 0);
    return nonEmpty.length > 0 ? nonEmpty : [clean];
}

function boxHeight(el: HTMLElement): number {
    const style = getComputedStyle(el);
    const margin = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
    return el.getBoundingClientRect().height + margin;
}

/** The measuring heuristic's line-height anchor: the body role's spacing for
 *  the general profile (the same value the print contract uses for the
 *  paragraphs that dominate a litigation document's page area). */
const HEURISTIC_BODY_LINE_HEIGHT = (() => {
    try {
        const css = getRoleStyleCss('general', '.dp-measure-sheet');
        const m = css.match(/\.dp-measure-sheet \[data-role="body"\]\s*\{[^}]*line-height:\s*([\d.]+)/);
        if (m) return parseFloat(m[1]);
    } catch { /* registry unavailable — fall through */ }
    return PAGE_TYPOGRAPHY.lineHeight;
})();

/**
 * Fallback for environments without layout: ~3000 characters of text per
 * page (derived from the contract's content area: 607 × 934 px). The line
 * height used is the BODY role's spacing from the active profile — body
 * text dominates every Nigerian litigation document's page area (the
 * single-spaced caption/party/signature roles occupy comparatively little),
 * so the body-class value, not the legacy uniform 1.5, is the honest bound.
 * Oversized blocks become their own page, exactly like the flow engine.
 */
export const HEURISTIC_CHARS_PER_PAGE = Math.round(
    (A4_SHEET_PX.width - 2 * Math.round(PAGE_MARGIN.px)) * (USABLE_HEIGHT_PX / (PAGE_TYPOGRAPHY.fontSizePt * 1.333 * HEURISTIC_BODY_LINE_HEIGHT)) * 0.09,
);

export function heuristicAssign(blocks: string[]): string[][] {
    const pages: string[][] = [];
    let current: string[] = [];
    let currentLen = 0;
    for (const block of blocks) {
        const textLen = block.replace(/<[^>]+>/g, '').length;
        if (textLen >= HEURISTIC_CHARS_PER_PAGE) {
            if (current.length > 0) { pages.push(current); current = []; currentLen = 0; }
            pages.push([block]);
            continue;
        }
        if (currentLen + textLen > HEURISTIC_CHARS_PER_PAGE && current.length > 0) {
            pages.push(current);
            current = [];
            currentLen = 0;
        }
        current.push(block);
        currentLen += textLen;
    }
    if (current.length > 0) pages.push(current);
    return pages.length > 0 ? pages : [[blocks.join('')]];
}
