/**
 * pageFormat — ONE canonical A4 page contract for every Vega document
 * surface (V4, V-DOC-11).
 *
 * Before V4 the product paginated the "same" document with four
 * disagreeing engines:
 *   - the DraftPro canvas / print pipeline: A4 @ 96 dpi, 25mm margins
 *   - HtmlPagePreview sheets: A4 with its own character-count approximation
 *   - PrintPreviewDrawer: A4 @page CSS (a third copy of the same rules)
 *   - the DOCX export: US LETTER (12240×15840 twips) — a different sheet
 *     entirely, so a "saved" DOCX printed with different margins and line
 *     breaks than the on-screen A4 original.
 *
 * Every surface now derives its numbers from the constants here, so
 * "what you see in DraftPro" is "what prints" is "what exports".
 *
 * This module is intentionally dependency-free and DOM-free so it can be
 * unit-tested in the node vitest environment and imported from Convex-
 * adjacent code paths without pulling React or jsdom.
 */

// ─── Physical page: A4 portrait ─────────────────────────────────────────────
export const A4 = {
    /** millimetres — the ISO 216 A4 sheet */
    widthMm: 210,
    heightMm: 297,
    /** twips (1/1440 inch) — the OOXML <w:pgSz> unit. 11906×16838 is A4;
     * the previous export wrote 12240×15840, which is US Letter. */
    widthTwips: 11906,
    heightTwips: 16838,
} as const;

// ─── Margins: 25mm on all sides ─────────────────────────────────────────────
export const PAGE_MARGIN = {
    mm: 25,
    /** 25mm in twips (25 / 25.4 * 1440, rounded) */
    twips: 1417,
    /** 25mm in CSS px at 96dpi (25 / 25.4 * 96 ≈ 94.49).
     * Rebuild fix (was 944.88 — wrong by 10×; unreferenced latent trap,
     * pinned by tests/unit/draftpro/pageFormatContract.test.ts). */
    px: 94.49,
} as const;

// ─── Editor chrome contract (DraftPro canvas) ───────────────────────────────
// The on-screen page-sheet chrome the EDITOR paints around the content.
// Every surface that lays out a DraftPro page derives these from here —
// previously they were hardcoded inside DraftProEditor.tsx.

/** Space reserved below the top margin for the letterhead band. */
export const PAGE_HEADER_RESERVE_PX = 80;
/** Space reserved above the bottom margin for the page-number footer. */
export const PAGE_FOOTER_RESERVE_PX = 40;
/** Vertical gap between painted page sheets on the canvas. */
export const PAGE_SHEET_GAP_PX = 40;

/** A4 content box at 96 dpi with 25mm margins — the DraftPro canvas math. */
export const A4_CONTENT_PX = {
    width: Math.round((A4.widthMm - 2 * PAGE_MARGIN.mm) / 25.4 * 96),   // ≈ 607
    height: Math.round((A4.heightMm - 2 * PAGE_MARGIN.mm) / 25.4 * 96), // ≈ 934 (247mm at 96dpi)
} as const;

/** Full A4 sheet in CSS px at 96 dpi (the editor page-sheet dimensions). */
export const A4_SHEET_PX = {
    width: Math.round(A4.widthMm / 25.4 * 96),   // ≈ 794
    height: Math.round(A4.heightMm / 25.4 * 96), // ≈ 1123
} as const;

// Role-based typography (DraftPro typography round): the same RoleStyle
// registry the AST renderer and the DOCX writer use, emitted as CSS so the
// print/preview surfaces and the editor agree. Inline styles emitted by
// astToHtml still win for a specific document profile.
import { getRoleStyleCss } from '../legal/drafting/typography';

// ─── Typography ─────────────────────────────────────────────────────────────
/** The Vega pleading contract: 12pt Times New Roman, 1.5 line height. */
export const PAGE_TYPOGRAPHY = {
    fontFamily: "'Times New Roman', serif",
    fontSizePt: 12,
    lineHeight: 1.5,
    color: '#1a1a1a',
} as const;

// ─── Shared CSS blocks ──────────────────────────────────────────────────────

/**
 * The @page rule + base element styling for print/PDF output.
 * Used verbatim by the DraftPro print pipeline (iframe) and the
 * PrintPreviewDrawer preview document, so the preview IS the print.
 */
export const PAGE_CSS_PRINT = `
  @page { size: A4; margin: ${PAGE_MARGIN.mm}mm ${PAGE_MARGIN.mm}mm ${PAGE_MARGIN.mm}mm ${PAGE_MARGIN.mm}mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: ${PAGE_TYPOGRAPHY.fontFamily};
    font-size: ${PAGE_TYPOGRAPHY.fontSizePt}pt;
    line-height: ${PAGE_TYPOGRAPHY.lineHeight};
    color: ${PAGE_TYPOGRAPHY.color};
  }
  .letterhead { margin-bottom: 16pt; text-align: center; }
  h1 { font-size: 16pt; font-weight: bold; margin: 16pt 0 8pt; break-after: avoid; break-inside: avoid; }
  h2 { font-size: 14pt; font-weight: bold; margin: 14pt 0 6pt; break-after: avoid; break-inside: avoid; }
  h3 { font-size: 12pt; font-weight: bold; margin: 12pt 0 4pt; break-after: avoid; break-inside: avoid; }
  h4 { font-size: 11pt; font-weight: bold; margin: 10pt 0 4pt; break-after: avoid; break-inside: avoid; }
  h5 { font-size: 11pt; font-weight: bold; font-style: italic; margin: 10pt 0 4pt; break-after: avoid; break-inside: avoid; }
  h6 { font-size: 10pt; font-weight: bold; font-style: italic; margin: 10pt 0 4pt; break-after: avoid; break-inside: avoid; }
  h1 + p, h2 + p, h3 + p, h4 + p, h5 + p, h6 + p { break-before: avoid; }
  /* PRINT/PREVIEW PARITY (2026-12-27): paragraphs BREAK across pages (the
     on-screen A4 preview splits them too — the continuation engine), held
     honest by orphans/widows. A whole-paragraph break-inside rule used to
     leave large blank bands at page bottoms. Table rows stay atomic and
     headers repeat when a table continues onto the next page. */
  p { margin: 0 0 8pt; text-align: justify; orphans: 2; widows: 2; }
  ul, ol { margin: 0 0 8pt; padding-left: 20pt; }
  li { margin-bottom: 4pt; break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; margin: 8pt 0; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  img { break-inside: avoid; page-break-inside: avoid; }
  td, th { border: 1px solid #ccc; padding: 4pt 8pt; text-align: left; }
  th { background: #f5f5f5; font-weight: bold; }
  strong { font-weight: bold; }
  em { font-style: italic; }
  u { text-decoration: underline; }
  sup { font-size: 0.7em; vertical-align: super; }
  sub { font-size: 0.7em; vertical-align: sub; }
  .page-break { page-break-after: always; break-after: page; }
  .page-break-node { break-after: page; page-break-after: always; height: 0; margin: 0; border: none; padding: 0; }
  .page-break-node::after { display: none; }
  .dp-print-page-break { break-after: page; page-break-after: always; height: 0; margin: 0; border: 0; padding: 0; }
  .dp-table-page-spacer { break-after: page; page-break-after: always; height: 0; }
  .dp-jurat-keep, .signature-block, [data-type="legal-parties-group"] { break-inside: avoid; page-break-inside: avoid; }
  /* Golden court-caption layout (partyCaption.ts). Serialised HTML = editor = print. */
  .connector { text-align: center; line-height: 1.15; margin: 12pt 0; }
  .connector.first { margin-top: 0; }
  .party { break-inside: avoid; margin: 0 0 4pt; }
  .party .name { font-weight: 700; text-transform: uppercase; line-height: 1.15; }
  .party .addr, .party .desc { font-size: 11pt; line-height: 1.15; }
  .party .role { text-align: right; font-variant: all-small-caps; letter-spacing: .06em; font-weight: 700; line-height: 1.15; margin-top: 2pt; }
  .side { display: grid; grid-template-columns: fit-content(62%) 16px minmax(0, 1fr); column-gap: 6px; }
  .group { display: grid; grid-template-columns: subgrid; grid-column: 1/-1; align-items: stretch; break-inside: avoid; margin: 0 0 8pt; }
  .names { margin: 0; padding: 0; list-style: none; line-height: 1.15; }
  .names li { display: flex; gap: .6em; padding: 2pt 0; font-weight: 700; text-transform: uppercase; }
  .names .n { flex: none; min-width: 1.6em; }
  .names .a, .names .d { display: block; font-weight: 400; text-transform: none; font-size: 11pt; line-height: 1.15; }
  .names .d { font-style: italic; }
  .brace { display: flex; flex-direction: column; width: 16px; }
  .brace svg { display: block; flex: none; }
  .brace .stem { flex: 1 1 0; min-height: 0; background: linear-gradient(currentColor, currentColor) 7.5px 0/1px 100% no-repeat; }
  .glabel { align-self: center; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; font-size: 11pt; line-height: 1.15; }
  .glabel small, .glabel .sub { display: block; font-weight: 400; font-size: 10pt; letter-spacing: .02em; text-transform: none; font-style: italic; }
  .section { text-align: center; font-weight: 700; text-transform: uppercase; line-height: 1.15; margin: 12pt 0 6pt; font-size: 11pt; letter-spacing: .04em; }
  /* DraftPro review furniture (rebuild Phase 5): comments never print; the
     comments store node is hidden; tracked changes print as markup
     (underlined insertions, struck deletions) exactly as Word prints them. */
  [data-comments-store] { display: none !important; }
  .dp-comment-mark { background: none !important; }
  .dp-search-hit, .dp-search-hit-active { background: none !important; }
  .dp-track-insert { color: #1d4ed8; text-decoration: underline; }
  .dp-track-delete { color: #b91c1c; text-decoration: line-through; }
  .watermark {
    position: fixed; top: 50%; left: 50%;
    transform: translate(-50%, -50%) rotate(-35deg);
    font-size: 120px; font-weight: 900;
    color: rgba(220, 38, 38, 0.08);
    white-space: nowrap; pointer-events: none; z-index: 0;
  }
  /* Role-based spacing (typography.ts): captions/parties/signatures single,
     body 1.5, block quotes single+indented, headings keep-with-next. */
  ${getRoleStyleCss('general', 'body')}
`;

/**
 * On-screen page-sheet CSS (preview panes: HtmlPagePreview-class surfaces).
 * Same typography and margins as print; adds the sheet chrome (white
 * background) that only exists on a screen.
 */
export const PAGE_CSS_SHEET = `
  .page-sheet, .page-sheet * { box-sizing: border-box; }
  .page-sheet {
    width: ${A4.widthMm}mm;
    min-height: ${A4.heightMm}mm;
    padding: ${PAGE_MARGIN.mm}mm;
    background: white;
    font-family: ${PAGE_TYPOGRAPHY.fontFamily};
    font-size: ${PAGE_TYPOGRAPHY.fontSizePt}pt;
    line-height: ${PAGE_TYPOGRAPHY.lineHeight};
    color: ${PAGE_TYPOGRAPHY.color};
    word-wrap: break-word;
  }
  .page-sheet h1 { font-size: 16pt; font-weight: bold; margin: 16pt 0 8pt; }
  .page-sheet h2 { font-size: 14pt; font-weight: bold; margin: 14pt 0 6pt; }
  .page-sheet h3 { font-size: 12pt; font-weight: bold; margin: 12pt 0 4pt; }
  .page-sheet h4 { font-size: 11pt; font-weight: bold; margin: 10pt 0 4pt; }
  .page-sheet h5 { font-size: 11pt; font-weight: bold; font-style: italic; margin: 10pt 0 4pt; }
  .page-sheet h6 { font-size: 10pt; font-weight: bold; font-style: italic; margin: 10pt 0 4pt; }
  .page-sheet p { margin: 0 0 8pt; text-align: justify; }
  .page-sheet ul, .page-sheet ol { margin: 0 0 8pt; padding-left: 20pt; }
  .page-sheet li { margin-bottom: 4pt; }
  .page-break { page-break-after: always; break-after: page; }
  .page-break-node { break-after: page; page-break-after: always; height: 0; margin: 0; border: none; padding: 0; }
  .page-break-node::after { display: none; }
  ${getRoleStyleCss('general', '.page-sheet')}
`;

// ─── OOXML fragments (DOCX export) ──────────────────────────────────────────

/** A4 portrait + 25mm margins in the <w:sectPr> of word/document.xml. */
export function ooxmlSectionProperties(): string {
    return `<w:sectPr>
      <w:pgSz w:w="${A4.widthTwips}" w:h="${A4.heightTwips}"/>
      <w:pgMar w:top="${PAGE_MARGIN.twips}" w:right="${PAGE_MARGIN.twips}" w:bottom="${PAGE_MARGIN.twips}" w:left="${PAGE_MARGIN.twips}" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>`;
}
