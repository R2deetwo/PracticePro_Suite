/**
 * docxExport — client-side DOCX export utility (V4 rewrite).
 *
 * Converts HTML content (from DraftPro or ALOA chat) into a real Office
 * Open XML .docx package (ZIP via JSZip) that Word opens without repair.
 *
 * V4 (V-DOC-11) — what was broken and is fixed here:
 *   RUN SPLITTING: the pre-V4 tokenizer emitted a new <w:p> paragraph at
 *     every formatting boundary, so "a <b>bold</b> word" exported as three
 *     paragraphs. Formatting now emits <w:r> runs INSIDE one paragraph.
 *   LIST SPLITTING: lists exported as literal "• " text (and 'ol' also got
 *     a bullet — both ternary branches were identical). Lists now use real
 *     OOXML numbering (<w:numPr> + numbering.xml), each top-level list gets
 *     a fresh numId so ordered lists restart at 1, and nesting maps to ilvl.
 *   HEADINGS: a heading left `isBold` latched ON for the rest of the
 *     document (everything after an <h1> exported bold). Headings are now
 *     paragraphs with pStyle Heading1-3 and never leak state.
 *   PAGE SIZE: the export wrote US LETTER (12240×15840 twips). It now
 *     derives A4 + 25mm margins from utils/pageFormat.ts, so the DOCX
 *     paginates identically to the DraftPro canvas and the print pipeline.
 *   PLACEHOLDERS: legal-placeholder chips exported as invisible empty
 *     spans; they now export as bracketed [LABEL] text.
 *   PAGE BREAKS: page-break nodes now export as real <w:br w:type="page"/>.
 *
 * Legacy retirements (V-DOC-11 "retire broken legacy export paths"):
 *   - exportHtmlToDocx previously wrote RAW XML with a .docx extension
 *     (not a ZIP — Word could not open it). It is now a thin wrapper over
 *     the real Blob pipeline below.
 *   - exportHtmlToPdfBlob (html2canvas rasterised "PDF" — a screenshot,
 *     no selectable text, gaps at every page seam) is DELETED. PDF output
 *     goes through the browser's vector print engine (DraftPro pipeline).
 *
 * DOM note: parsing uses the browser DOM (document.createElement). In
 * tests, run this module under jsdom (`@vitest-environment jsdom`).
 */

import { ooxmlSectionProperties } from './pageFormat';
import {
    decodeDataUrl,
    drawingXml,
    imageKindFromBytes,
    imageKindFromMime,
    imageToken,
    imageTokenRegex,
    probeDimensions,
    sizeEmu,
    type DocxImage,
    type ImageKind,
    type ImageRef,
} from './docxImages';
import { footnoteReferenceXml, footnotesXml, FOOTNOTE_STYLES_XML, type DocxFootnote } from './docxFootnotes';

import type { DocumentProfileId } from '../components/documents/draftpro/documentProfiles';
import { getRoleStyle, type SpacingRole } from '../legal/drafting/typography';

export interface DocxExportOptions {
  title?: string;
  author?: string;
  firmName?: string;
  /** Tracked changes (rebuild Phase 5): 'keep' writes real Word revisions
   *  (w:ins / w:del) so the reviewer accepts/rejects in Word; 'accept' and
   *  'reject' flatten the revisions into clean text before export. */
  trackedChanges?: 'keep' | 'accept' | 'reject';
  /** Document profile whose role styles drive paragraph spacing (default:
   *  general). The role is also read from each block's `data-role`, so a
   *  document tagged by the AST or the free-form classifier keeps its
   *  spacing in Word. */
  profile?: DocumentProfileId;
}

// ─── XML helpers ────────────────────────────────────────────────────────────

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ─── Run/paragraph model ────────────────────────────────────────────────────

interface RunFlags {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  superscript?: boolean;
  subscript?: boolean;
}

function runXml(text: string, flags: RunFlags): string {
  const props: string[] = [];
  if (flags.bold) props.push('<w:b/>');
  if (flags.italic) props.push('<w:i/>');
  if (flags.underline) props.push('<w:u w:val="single"/>');
  // Strikethrough is a real run property in Word — never a smaller font or a
  // text substitution (DraftPro document-processor upgrade, 2026-12-21).
  if (flags.strike) props.push('<w:strike/>');
  if (flags.superscript) props.push('<w:vertAlign w:val="superscript"/>');
  if (flags.subscript) props.push('<w:vertAlign w:val="subscript"/>');
  const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

interface ParaOptions {
  style?: string;         // pStyle id (Heading1…)
  numbering?: number;     // numId allocated for this list
  ilvl?: number;          // list nesting level (0-3)
  indentLeft?: number;    // twips (legacy)
  quote?: boolean;
  pageBreakBefore?: boolean;
  /** Paragraph justification — blueprint documents use right-aligned case
   *  numbers, franking blocks and date lines (voice→draftpro pipeline). */
  align?: 'left' | 'center' | 'right' | 'both';
  /** Role-derived spacing (DraftPro typography round). Word units:
   *  line in 240ths (240 = single), before/after in twips (20 = 1pt). */
  line?: number;
  before?: number;
  after?: number;
  keepNext?: boolean;
  keepLines?: boolean;
  indentLeftTwips?: number;
  hangingTwips?: number;
  firstLineTwips?: number;
}

function paraXml(runs: string[], opts: ParaOptions = {}): string {
  const pPrParts: string[] = [];
  // OOXML pPr child order: pStyle, keepNext, keepLines, pageBreakBefore,
  // numPr, spacing, ind, jc.
  if (opts.style) pPrParts.push(`<w:pStyle w:val="${opts.style}"/>`);
  if (opts.keepNext) pPrParts.push('<w:keepNext/>');
  if (opts.keepLines) pPrParts.push('<w:keepLines/>');
  if (opts.pageBreakBefore) pPrParts.push('<w:pageBreakBefore/>');
  if (opts.numbering !== undefined) {
    pPrParts.push(`<w:numPr><w:ilvl w:val="${opts.ilvl ?? 0}"/><w:numId w:val="${opts.numbering}"/></w:numPr>`);
  }
  if (opts.line !== undefined || opts.before !== undefined || opts.after !== undefined) {
    pPrParts.push(
      `<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 0}" ` +
      `w:line="${opts.line ?? 360}" w:lineRule="auto"/>`
    );
  }
  const left = opts.indentLeftTwips ?? opts.indentLeft;
  if (left !== undefined || opts.hangingTwips !== undefined || opts.firstLineTwips !== undefined || opts.quote) {
    const indParts: string[] = [];
    indParts.push(`w:left="${left ?? (opts.quote ? 720 : 0)}"`);
    if (opts.hangingTwips) indParts.push(`w:hanging="${opts.hangingTwips}"`);
    else if (opts.firstLineTwips) indParts.push(`w:firstLine="${opts.firstLineTwips}"`);
    else indParts.push('w:hanging="0"');
    pPrParts.push(`<w:ind ${indParts.join(' ')}/>`);
  }
  if (opts.align) pPrParts.push(`<w:jc w:val="${opts.align}"/>`);
  if (opts.quote) pPrParts.push('<w:i/>');
  const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join('')}</w:pPr>` : '';
  const body = runs.length > 0 ? runs.join('') : '';
  return `<w:p>${pPr}${body}</w:p>`;
}

/** Parse a pt value from an inline style declaration. */
function cssPt(style: string, prop: string): number | undefined {
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)pt`, 'i').exec(style);
  return m ? Number(m[1]) : undefined;
}

/** Parse an mm value from an inline style declaration (may be negative). */
function cssMm(style: string, prop: string): number | undefined {
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(-?[0-9.]+)mm`, 'i').exec(style);
  return m ? Number(m[1]) : undefined;
}

/** Parse line-height: unitless multiple, or pt relative to the 12pt body. */
function cssLine(style: string): number | undefined {
  const m = /(?:^|;)\s*line-height\s*:\s*([0-9.]+)(pt)?/i.exec(style);
  if (!m) return undefined;
  const value = Number(m[1]);
  return m[2] ? value / 12 : value;
}

const mmToTwips = (mm: number) => Math.round((mm / 25.4) * 1440);
const ptToTwips = (pt: number) => Math.round(pt * 20);

/**
 * Resolve a paragraph's Word spacing from its role and its inline style.
 * Role defaults come from typography.ts; an inline declaration (a manual
 * ribbon adjustment) always wins, so deliberate lawyer formatting survives
 * the export.
 */
function paraSpacing(el: HTMLElement, state: ConvertState, fallbackRole: SpacingRole = 'body'): ParaOptions {
  const role = (el.getAttribute('data-role') as SpacingRole | null) ?? fallbackRole;
  const roleStyle = getRoleStyle(state.profile, role);
  const style = el.getAttribute('style') || '';
  const line = cssLine(style) ?? roleStyle?.lineHeight;
  const beforePt = cssPt(style, 'margin-top') ?? roleStyle?.beforePt;
  const afterPt = cssPt(style, 'margin-bottom') ?? roleStyle?.afterPt;
  const indentLeftMm = cssMm(style, 'margin-left') ?? roleStyle?.indentLeftMm;
  const textIndentMm = cssMm(style, 'text-indent');
  const keepNext = /(?:^|;)\s*break-after\s*:\s*avoid/i.test(style) || !!roleStyle?.keepWithNext;
  const keepLines = /(?:^|;)\s*break-inside\s*:\s*avoid/i.test(style) || !!roleStyle?.keepTogether;
  const out: ParaOptions = { keepNext, keepLines };
  if (line !== undefined) out.line = Math.round(line * 240);
  if (beforePt !== undefined) out.before = ptToTwips(beforePt);
  if (afterPt !== undefined) out.after = ptToTwips(afterPt);
  if (indentLeftMm) out.indentLeftTwips = mmToTwips(indentLeftMm);
  if (textIndentMm !== undefined && textIndentMm < 0) out.hangingTwips = mmToTwips(Math.abs(textIndentMm));
  else if (textIndentMm !== undefined && textIndentMm > 0) out.firstLineTwips = mmToTwips(textIndentMm);
  else if (roleStyle?.hangingMm) out.hangingTwips = mmToTwips(roleStyle.hangingMm);
  else if (roleStyle?.firstLineMm) out.firstLineTwips = mmToTwips(roleStyle.firstLineMm);
  return out;
}

/** Paragraph justification from a block element's inline style or
 *  data-align attribute (the AST renderer emits both). */
function paraAlign(el: HTMLElement): ParaOptions['align'] {
  const attr = (el.getAttribute('data-align') || '').toLowerCase();
  if (attr === 'center' || attr === 'right' || attr === 'left' || attr === 'both') return attr;
  const style = (el.getAttribute('style') || '').toLowerCase();
  const m = /text-align\s*:\s*(center|right|left|both|justify)/.exec(style);
  if (!m) return undefined;
  return m[1] === 'justify' ? 'both' : (m[1] as ParaOptions['align']);
}

// ─── List registry (each top-level list gets a fresh numId) ─────────────────

interface ListKind { kind: 'ul' | 'ol'; numId: number }

// ─── Conversion ─────────────────────────────────────────────────────────────

interface ConvertState {
  paragraphs: string[];
  profile: DocumentProfileId;
  lists: ListKind[];      // numbering.xml is generated from this at the end
  /** Real hyperlink relationships (rebuild Phase 4). */
  links: DocxLink[];
  /** Numeric w:id for the next w:ins / w:del revision (Word requires numbers). */
  nextRevisionId: number;
  /** True when the document carried tracked changes (w:ins / w:del emitted). */
  hasTrackedChanges: boolean;
  /** Images registered during conversion (resolved into media parts at package time). */
  images: ImageRef[];
  /** Footnotes in document order (rebuild Phase 5) → footnotes.xml. */
  footnotes: DocxFootnote[];
}

/** Wrap runs in a Word revision envelope (rebuild Phase 5). Deleted runs use
 *  <w:delText> instead of <w:t>, exactly as Word writes them. */
function revisionXml(state: ConvertState, kind: 'insert' | 'delete', el: HTMLElement, inner: string[]): string {
  const id = state.nextRevisionId++;
  state.hasTrackedChanges = true;
  const author = escapeXml(el.getAttribute('data-author') || 'DraftPro');
  const date = escapeXml(el.getAttribute('data-date') || new Date().toISOString());
  const body = inner.join('');
  if (kind === 'delete') {
    const deletedRuns = body.replace(/<w:t(\s|>)/g, '<w:delText$1').replace(/<\/w:t>/g, '</w:delText>');
    return `<w:del w:id="${id}" w:author="${author}" w:date="${date}">${deletedRuns}</w:del>`;
  }
  return `<w:ins w:id="${id}" w:author="${author}" w:date="${date}">${body}</w:ins>`;
}

/**
 * Flatten tracked changes in an HTML string (rebuild Phase 5): 'accept' keeps
 * insertions and drops deletions; 'reject' drops insertions and keeps the
 * original (deleted) text. Untracked markup is untouched.
 */
export function flattenTrackedHtml(html: string, mode: 'accept' | 'reject'): string {
  const container = document.createElement('div');
  container.innerHTML = html;
  const drop = mode === 'accept' ? 'delete' : 'insert';
  const unwrap = mode === 'accept' ? 'insert' : 'delete';
  container.querySelectorAll(`span[data-track="${drop}"]`).forEach((el) => el.remove());
  container.querySelectorAll(`span[data-track="${unwrap}"]`).forEach((el) => {
    const parent = el.parentNode;
    if (!parent) return;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    parent.removeChild(el);
  });
  return container.innerHTML;
}

/** Hyperlink registry for the document being exported (real <w:hyperlink>
 *  rels — rebuild Phase 4: links are no longer flattened to underlined
 *  plain text). */
interface DocxLink {
    id: string;
    url: string;
}

function registerLink(state: ConvertState, url: string): string {
    if (!state.links) state.links = [];
    const existing = state.links.find((l) => l.url === url);
    if (existing) return existing.id;
    const id = `rIdH${state.links.length + 1}`;
    state.links.push({ id, url });
    return id;
}

const MAX_LIST_DEPTH = 4;

/**
 * Convert the children of a DOM node into OOXML paragraphs appended to
 * state.paragraphs. Block elements recurse; inline content accumulates
 * into the current paragraph via a ParaAccumulator.
 */
function convertChildren(parent: Node, flags: RunFlags, state: ConvertState, listCtx: { numId?: number; ilvl: number } = { ilvl: 0 }): void {
  parent.childNodes.forEach((node) => convertNode(node, flags, state, listCtx));
}

function convertNode(node: Node, flags: RunFlags, state: ConvertState, listCtx: { numId?: number; ilvl: number }): void {
  // DraftPro review furniture (the hidden comments store) never reaches Word.
  if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).hasAttribute && (node as HTMLElement).hasAttribute('data-comments-store')) return;
  if (node.nodeType === Node.TEXT_NODE) {
    // Top-level bare text: wrap into a paragraph (loose text between blocks).
    const text = node.textContent ?? '';
    if (!text.trim()) return;
    state.paragraphs.push(paraXml([runXml(text, flags)]));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  switch (tag) {
    case 'p':
    case 'div': {
      if (isPageBreak(el)) { emitPageBreak(state); return; }
      // The Nigerian court-process party row (voice→draftpro pipeline): a
      // name at the left margin, one dotted leader, the designation in the
      // right-hand column — mapped to the construct real pleadings use in
      // Word: a RIGHT TAB STOP with a DOT LEADER at the text width.
      if (el.getAttribute('data-type') === 'party-row') { emitPartyRow(el, flags, state); return; }
      // divs with block children recurse; plain divs act as paragraphs.
      if (hasBlockChild(el)) { convertChildren(el, flags, state, listCtx); return; }
      emitSimpleParagraph(el, flags, state, { align: paraAlign(el) });
      return;
    }
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      // Rebuild Phase 4: h4-h6 export as their own Word styles (were all
      // flattened into Heading3), each keepNext + outline-leveled.
      const level = Number(tag[1]);
      const style = `Heading${level}` as 'Heading1' | 'Heading2' | 'Heading3' | 'Heading4' | 'Heading5' | 'Heading6';
      const runs = collectInline(el, { ...flags, bold: true }, state);
      state.paragraphs.push(paraXml(runs, { ...paraSpacing(el, state, 'heading'), style }));
      return;
    }
    case 'ul':
    case 'ol': {
      const numId = allocateList(state, tag as 'ul' | 'ol');
      el.childNodes.forEach((child) => {
        if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName.toLowerCase() === 'li') {
          convertListItem(child as HTMLElement, flags, state, numId, 0);
        }
      });
      return;
    }
    case 'li': {
      // Loose li outside a list: treat as a bullet paragraph.
      const numId = listCtx.numId ?? allocateList(state, 'ul');
      convertListItem(el, flags, state, numId, listCtx.ilvl);
      return;
    }
    case 'table':
      state.paragraphs.push(tableXml(el, flags, state));
      return;
    case 'blockquote': {
      const runs = collectInline(el, { ...flags, italic: true }, state);
      state.paragraphs.push(paraXml(runs.length ? runs : [runXml('', {})], { ...paraSpacing(el, state), quote: true, indentLeft: 720 }));
      return;
    }
    case 'hr':
      state.paragraphs.push(paraXml([runXml('', {})], {}));
      return;
    case 'br':
      emitPageBreak(state); // only reached for a stray top-level <br>
      return;
    default:
      // Inline or unknown element at block position: if it contains block
      // children, recurse as a block container; otherwise emit a paragraph.
      if (hasBlockChild(el)) { convertChildren(el, flags, state, listCtx); return; }
      emitSimpleParagraph(el, flags, state, {});
      return;
  }
}

function convertListItem(li: HTMLElement, flags: RunFlags, state: ConvertState, numId: number, ilvl: number): void {
  const boundedIlvl = Math.min(ilvl, MAX_LIST_DEPTH - 1);
  const runs: string[] = [];
  const nested: HTMLElement[] = [];

  li.childNodes.forEach((child) => {
    if (child.nodeType !== Node.ELEMENT_NODE) {
      const text = child.textContent ?? '';
      if (text) runs.push(...splitRunsText(text, flags));
      return;
    }
    const cel = child as HTMLElement;
    const ctag = cel.tagName.toLowerCase();
    if (ctag === 'ul' || ctag === 'ol') { nested.push(cel); return; }
    if (ctag === 'p' || ctag === 'div') {
      if (isPageBreak(cel)) { emitPageBreak(state); return; }
      // A paragraph inside a list item: merge its inline content into this
      // item's text (single w:p per item keeps Word's list behaviour sane).
      runs.push(...collectInline(cel, flags, state));
      return;
    }
    runs.push(...collectInline(cel, flags));
  });

  state.paragraphs.push(paraXml(runs, { numbering: numId, ilvl: boundedIlvl }));

  nested.forEach((cel) => {
    const ctag = cel.tagName.toLowerCase();
    const nestedNumId = allocateList(state, ctag as 'ul' | 'ol');
    cel.childNodes.forEach((child) => {
      if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName.toLowerCase() === 'li') {
        convertListItem(child as HTMLElement, flags, state, nestedNumId, boundedIlvl + 1);
      }
    });
  });
}

/** Inline content of an element as runs (no paragraph emission). */
function collectInline(parent: Node, flags: RunFlags, state?: ConvertState): string[] {
  const runs: string[] = [];
  const walk = (node: Node, current: RunFlags, out: string[]) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push(...splitRunsText(node.textContent ?? '', current));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const next: RunFlags = { ...current };
    switch (tag) {
      case 'b': case 'strong': next.bold = true; break;
      case 'i': case 'em': next.italic = true; break;
      case 'u': next.underline = true; break;
      case 's': case 'strike': next.strike = true; break;   // <del> belongs to the tracked-changes pipeline
      case 'sup':
        if (el.getAttribute('data-type') === 'footnote' && state) {
          // Rebuild Phase 5: real Word footnote (footnotes.xml + reference).
          state.footnotes.push({ id: state.footnotes.length + 1, content: el.getAttribute('data-content') || '' });
          out.push(footnoteReferenceXml(state.footnotes.length));
          return;
        }
        next.superscript = true;
        break;
      case 'sub': next.subscript = true; break;
      case 'br':
        out.push('<w:r><w:br/></w:r>');
        return;
      case 'a': {
        // Rebuild Phase 4: links export as REAL Word hyperlinks
        // (w:hyperlink + document.xml.rels). Internal anchors (#) stay as
        // underlined text — honest, no dead relationships.
        const href = el.getAttribute('href') || '';
        const inner: string[] = [];
        el.childNodes.forEach((child) => walk(child, { ...next, underline: true }, inner));
        if (href && !href.startsWith('#') && state) {
          const id = registerLink(state, href);
          out.push(`<w:hyperlink r:id="${id}">${inner.join('')}</w:hyperlink>`);
        } else {
          out.push(...inner);
        }
        return;
      }
      case 'span': {
        if (isLegalPlaceholder(el)) {
          const label = el.getAttribute('data-label') || 'PLACEHOLDER';
          out.push(runXml(`[${label}]`, { ...next, bold: true }));
          return;
        }
        const track = el.getAttribute('data-track');
        if ((track === 'insert' || track === 'delete') && state) {
          // Tracked change → real Word revision (w:ins / w:del).
          const inner: string[] = [];
          el.childNodes.forEach((child) => walk(child, next, inner));
          out.push(revisionXml(state, track, el, inner));
          return;
        }
        break; // plain span: transparent
      }
      case 'img':
        // Rebuild Phase 4 (fidelity): images are embedded as real media
        // parts. Conversion registers the image and leaves a token run; the
        // package step resolves the bytes (data URL or fetched) and swaps
        // the token for a <w:drawing>. Unresolvable images keep the honest
        // bracketed note.
        if (state) {
          const src = el.getAttribute('src') || '';
          if (src) {
            const id = `img${state.images.length + 1}`;
            const width = parseFloat(el.getAttribute('width') || '');
            const height = parseFloat(el.getAttribute('height') || '');
            state.images.push({ id, src, width: Number.isFinite(width) ? width : undefined, height: Number.isFinite(height) ? height : undefined });
            out.push(runXml(imageToken(id), next));
            return;
          }
        }
        out.push(runXml('[image]', next));
        return;
      default:
        if (isPageBreak(el)) { out.push('<w:r><w:br w:type="page"/></w:r>'); return; }
        break;
    }
    el.childNodes.forEach((child) => walk(child, next, out));
  };
  walk(parent, flags, runs);
  return runs;
}

/** A plain paragraph (p / text-only div): one w:p with inline runs. */
function emitSimpleParagraph(el: HTMLElement, flags: RunFlags, state: ConvertState, opts: ParaOptions): void {
  opts = { ...paraSpacing(el, state), ...opts };
  if (isPageBreak(el)) { emitPageBreak(state); return; }
  const runs = collectInline(el, flags, state);
  state.paragraphs.push(paraXml(runs, opts));
}

/** The party-row div (Nigerian court-process party line): exported as the
 *  construct real pleadings use in Word — ONE paragraph with a RIGHT TAB
 *  STOP at the text width carrying a DOT LEADER, so the designation lands
 *  flush right (under the right-aligned case number) and the leader is
 *  Word's own uniform dotted rule, exactly like the on-screen geometry. */
function emitPartyRow(el: HTMLElement, flags: RunFlags, state: ConvertState): void {
  // A4 (11906 twips) minus two 25mm margins (2 × 1417) = 9072 twips of text.
  const TAB_POS = 9072;
  const designation =
    el.getAttribute('data-designation') || el.getAttribute('data-capacity') || '';
  // The party NAME is the row's FIRST child span (the renderer emits
  // name-span | leader-span | designation-span; collecting the whole div
  // would duplicate the designation text).
  const nameEl = el.firstElementChild as HTMLElement | null;
  const nameRuns = nameEl ? collectInline(nameEl, flags, state) : collectInline(el, flags, state);
  const parts: string[] = [];
  parts.push('<w:p>');
  parts.push(
    `<w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${TAB_POS}"/></w:tabs>` +
    '<w:spacing w:after="120" w:line="240" w:lineRule="auto"/></w:pPr>'
  );
  if (nameRuns.length) parts.push(...nameRuns);
  parts.push('<w:r><w:tab/></w:r>');
  if (designation) parts.push(runXml(designation, flags));
  parts.push('</w:p>');
  state.paragraphs.push(parts.join(''));
}

function emitPageBreak(state: ConvertState): void {
  state.paragraphs.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
}

function isPageBreak(el: HTMLElement): boolean {
  if (el.getAttribute('data-type') === 'page-break') return true;
  const cls = el.getAttribute('class') || '';
  return /(^|\s)(page-break|page-break-node)(\s|$)/.test(cls);
}

function isLegalPlaceholder(el: HTMLElement): boolean {
  return el.getAttribute('data-type') === 'legal-placeholder';
}

function hasBlockChild(el: HTMLElement): boolean {
  return Array.from(el.children).some((child) =>
    BLOCK_TAGS.has(child.tagName.toLowerCase()) || isPageBreak(child as HTMLElement)
  );
}

const BLOCK_TAGS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
  'table', 'blockquote', 'hr', 'section', 'article', 'header', 'footer', 'pre',
]);

/** Long text is split into ≤4000-char runs (Word's practical w:t limit safety). */
function splitRunsText(text: string, flags: RunFlags): string[] {
  if (!text) return [];
  const out: string[] = [];
  let rest = text;
  while (rest.length > 4000) {
    out.push(runXml(rest.slice(0, 4000), flags));
    rest = rest.slice(4000);
  }
  if (rest) out.push(runXml(rest, flags));
  return out;
}

function allocateList(state: ConvertState, kind: 'ul' | 'ol'): number {
  const numId = 100 + state.lists.length; // numIds start past fixed ones
  state.lists.push({ kind, numId });
  return numId;
}

// ─── Tables ─────────────────────────────────────────────────────────────────
//
// Rebuild Phase 4 (fidelity): the previous exporter emitted every cell at an
// equal fixed width with no merges, no header repetition and no shading.
// Word now receives:
//   - <w:gridSpan> for colspan and <w:vMerge> restart/continue for rowspan
//     (rowspan continuations are emitted as empty continuation cells);
//   - <w:tblHeader/> on a leading th row so LONG TABLES REPEAT THEIR HEADER
//     on every page in Word;
//   - column widths from <colgroup>/<col> when the editor produced them
//     (TipTap resizable tables), falling back to equal widths;
//   - cell background shading and per-cell text alignment.

/** Table content width in twips (A4 25mm margins ≈ 9026 twips). */
const TABLE_CONTENT_TWIPS = 9026;

function parseColWidth(el: Element, fallback: number): number {
  const style = el.getAttribute('style') || '';
  let m = /width:\s*([\d.]+)\s*%/.exec(style);
  if (m) return Math.max(120, Math.round((parseFloat(m[1]) / 100) * TABLE_CONTENT_TWIPS));
  m = /width:\s*([\d.]+)\s*px/i.exec(style);
  if (m) return Math.max(120, Math.round(parseFloat(m[1]) * 15)); // 96dpi → twips
  const w = parseInt(el.getAttribute('width') || '', 10);
  if (!Number.isNaN(w) && w > 0) return w > 100 ? w : Math.round((w / 100) * TABLE_CONTENT_TWIPS);
  return fallback;
}

function cellShading(el: HTMLElement): string {
  const bg =
    el.style?.backgroundColor ||
    el.getAttribute('bgcolor') ||
    (/background-color:\s*(#[0-9a-fA-F]{3,6}|rgb\([^)]+\))/.exec(el.getAttribute('style') || '') || [])[1] ||
    '';
  if (!bg || bg === 'transparent') return '';
  let hex = bg.trim();
  const rgb = /rgb\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)\)/.exec(hex);
  if (rgb) {
    hex =
      '#' +
      [1, 2, 3]
        .map((i) => parseInt(rgb[i], 10).toString(16).padStart(2, '0'))
        .join('');
  }
  if (hex.startsWith('#')) hex = hex.slice(1);
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return '';
  return `<w:shd w:val="clear" w:color="auto" w:fill="${hex.toUpperCase()}"/>`;
}

function tableXml(table: HTMLElement, flags: RunFlags, state: ConvertState): string {
  const rows = Array.from(table.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr'));
  if (rows.length === 0) return paraXml([runXml('', {})], {});

  // Column grid: honour <colgroup>/<col> widths; else equal split.
  const colEls = Array.from(table.querySelectorAll(':scope > colgroup > col, :scope > col'));
  const colCount = Math.max(
    ...rows.map((row) => {
      let n = 0;
      for (const c of Array.from((row as HTMLElement).querySelectorAll(':scope > td, :scope > th'))) {
        n += Math.min(parseInt(c.getAttribute('colspan') || '1', 10) || 1, 50);
      }
      return n;
    }),
    1,
  );
  const equal = Math.floor(TABLE_CONTENT_TWIPS / colCount);
  const gridWidths =
    colEls.length === colCount
      ? colEls.map((c) => parseColWidth(c, equal))
      : Array.from({ length: colCount }, () => equal);

  // Per-column rowspan continuation bookkeeping.
  const activeRowspans: number[] = Array.from({ length: colCount }, () => 0);
  const mergeCell = (width: number, val: 'restart' | 'continue') =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vMerge w:val="${val}"/></w:tcPr><w:p/></w:tc>`;
  const emptyCell = (width: number) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`;

  const bodyRows: string[] = [];
  rows.forEach((row, rowIdx) => {
    const cells = Array.from((row as HTMLElement).querySelectorAll(':scope > td, :scope > th'));
    const isHeaderRow = rowIdx === 0 && cells.length > 0 && cells[0].tagName.toLowerCase() === 'th';
    // Repeat the leading header row on every page in Word.
    const rowPr = isHeaderRow ? '<w:trPr><w:tblHeader/></w:trPr>' : '';
    const parts: string[] = [];
    let col = 0;

    for (const cell of cells) {
      // Skip columns still occupied by a rowspan continuation from above.
      while (col < colCount && activeRowspans[col] > 0) {
        parts.push(mergeCell(gridWidths[col], 'continue'));
        activeRowspans[col] -= 1;
        col += 1;
      }
      if (col >= colCount) break; // over-full row: Word repairs gracefully
      const colspan = Math.max(1, Math.min(parseInt(cell.getAttribute('colspan') || '1', 10) || 1, colCount - col));
      const rowspan = Math.max(1, Math.min(parseInt(cell.getAttribute('rowspan') || '1', 10) || 1, 200));
      const width = gridWidths.slice(col, col + colspan).reduce((a, b) => a + b, 0);
      const isHeader = cell.tagName.toLowerCase() === 'th';
      const shd = cellShading(cell as HTMLElement);
      const align = paraAlign(cell as HTMLElement);
      const runs = collectInline(cell, { ...flags, bold: isHeader || flags.bold }, state);
      const vMerge = rowspan > 1 ? '<w:vMerge w:val="restart"/>' : '';
      parts.push(
        `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${colspan > 1 ? `<w:gridSpan w:val="${colspan}"/>` : ''}${shd}${vMerge}</w:tcPr>` +
        `<w:p>${runs.join('') || (align ? '' : '')}</w:p></w:tc>`,
      );
      for (let c = col; c < col + colspan; c++) activeRowspans[c] = rowspan - 1;
      col += colspan;
    }
    // Trailing columns occupied by continuations (or empty grid padding).
    while (col < colCount) {
      if (activeRowspans[col] > 0) {
        parts.push(mergeCell(gridWidths[col], 'continue'));
        activeRowspans[col] -= 1;
      } else {
        parts.push(emptyCell(gridWidths[col]));
      }
      col += 1;
    }
    bodyRows.push(`<w:tr>${rowPr}${parts.join('')}</w:tr>`);
  });

  return [
    '<w:tbl>',
    '<w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>',
    '<w:top w:val="single" w:sz="4" w:color="cccccc"/><w:left w:val="single" w:sz="4" w:color="cccccc"/>',
    '<w:bottom w:val="single" w:sz="4" w:color="cccccc"/><w:right w:val="single" w:sz="4" w:color="cccccc"/>',
    '<w:insideH w:val="single" w:sz="4" w:color="cccccc"/><w:insideV w:val="single" w:sz="4" w:color="cccccc"/>',
    '</w:tblBorders></w:tblPr>',
    `<w:tblGrid>${gridWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`,
    bodyRows.join(''),
    '</w:tbl>',
    paraXml([runXml('', {})], {}), // spacer paragraph after the table (Word requirement)
  ].join('');
}

// ─── numbering.xml ──────────────────────────────────────────────────────────

function numberingXml(lists: ListKind[]): string {
  if (lists.length === 0) return '';
  const levels = (kind: 'ul' | 'ol'): string => {
    const fmt: string[] = [];
    for (let lvl = 0; lvl < MAX_LIST_DEPTH; lvl++) {
      const left = 720 * (lvl + 1);
      const text = kind === 'ul' ? '•' : `%${lvl + 1}.`;
      const numFmt = kind === 'ul' ? 'bullet' : 'decimal';
      fmt.push(
        `<w:lvl w:ilvl="${lvl}"><w:start w:val="1"/><w:numFmt w:val="${numFmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
        `<w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr></w:lvl>`
      );
    }
    return fmt.join('');
  };
  const abstracts =
    `<w:abstractNum w:abstractNumId="0">${levels('ul')}</w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="1">${levels('ol')}</w:abstractNum>`;
  const nums = lists
    .map((l) => `<w:num w:numId="${l.numId}"><w:abstractNumId w:val="${l.kind === 'ul' ? 0 : 1}"/></w:num>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
${abstracts}
${nums}
</w:numbering>`;
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Generate a DOCX Blob from HTML. Creates a valid OOXML ZIP package:
 * [Content_Types].xml, _rels/.rels, word/document.xml (+ numbering.xml
 * when lists are present), word/_rels/document.xml.rels, word/styles.xml,
 * docProps/core.xml, docProps/app.xml.
 */

/**
 * Convert HTML to the raw OOXML paragraph stream + list registry (V4).
 * Exported for tests: the DOCX engine's conversion rules (run splitting,
 * list numbering allocation, heading styles, page breaks, placeholders)
 * are assertable without building a ZIP.
 */
export function convertHtmlToOoxml(html: string, options: Pick<DocxExportOptions, 'trackedChanges' | 'profile'> = {}): {
  paragraphs: string[];
  lists: { kind: 'ul' | 'ol'; numId: number }[];
  /** Real hyperlink relationships registered during conversion (rebuild
   *  Phase 4) — consumed by exportHtmlToDocxBlob when writing document rels. */
  links: DocxLink[];
  /** True when w:ins / w:del revisions were emitted (rebuild Phase 5). */
  hasTrackedChanges: boolean;
  /** Images registered for embedding (rebuild Phase 4 fidelity). */
  images: ImageRef[];
  /** Footnotes in document order (rebuild Phase 5). */
  footnotes: DocxFootnote[];
} {
  // Parse into a detached container so conversion never touches the live DOM.
  const source = options.trackedChanges && options.trackedChanges !== 'keep'
    ? flattenTrackedHtml(html, options.trackedChanges)
    : html;
  const container = document.createElement('div');
  container.innerHTML = source;
  const state: ConvertState = { paragraphs: [], lists: [], links: [], nextRevisionId: 100, hasTrackedChanges: false, images: [], footnotes: [], profile: options.profile ?? 'general' };
  convertChildren(container, {}, state);
  return state;
}
export async function exportHtmlToDocxBlob(html: string, options: DocxExportOptions = {}): Promise<Blob> {
  const { title = 'Document', author = 'PracticePro', firmName = '' } = options;

  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();

  // V4: conversion is extracted (convertHtmlToOoxml) so the DOCX engine is
  // unit-testable without building a ZIP.
  const state = convertHtmlToOoxml(html, { trackedChanges: options.trackedChanges });

  const numbering = numberingXml(state.lists);
  const hasNumbering = numbering !== '';

  // ─── Images: resolve bytes, build media parts, swap tokens for drawings ──
  const resolvedImages: DocxImage[] = [];
  for (const ref of state.images) {
    let bytes: Uint8Array | null = null;
    let kind: ImageKind | null = null;
    if (/^data:/i.test(ref.src)) {
      const decoded = decodeDataUrl(ref.src);
      if (decoded) {
        bytes = decoded.bytes;
        kind = imageKindFromMime(decoded.mime) || imageKindFromBytes(decoded.bytes);
      }
    } else if (/^https?:/i.test(ref.src) && typeof fetch === 'function') {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 6000) : null;
        const res = await fetch(ref.src, { signal: controller?.signal });
        if (timer) clearTimeout(timer);
        if (res.ok) {
          bytes = new Uint8Array(await res.arrayBuffer());
          kind = imageKindFromMime(res.headers.get('content-type') || '') || imageKindFromBytes(bytes);
        }
      } catch {
        bytes = null; // offline / blocked → honest [image] note below
      }
    }
    if (bytes && kind && bytes.length > 0) {
      const natural = probeDimensions(bytes, kind);
      const { cx, cy } = sizeEmu(ref, natural);
      const n = resolvedImages.length + 1;
      const ext = kind === 'jpeg' ? 'jpeg' : kind;
      resolvedImages.push({
        rid: `rIdImg${n}`,
        part: `media/image${n}.${ext}`,
        kind,
        bytes,
        contentType: `image/${ext}`,
        widthPx: cx,
        heightPx: cy,
      });
    }
  }
  let bodyContent = state.paragraphs.join('\n    ') || '<w:p><w:r><w:t xml:space="preserve"> </w:t></w:r></w:p>';
  state.images.forEach((ref, i) => {
    const img = resolvedImages[i];
    if (img) {
      bodyContent = bodyContent.replace(imageTokenRegex(ref.id), drawingXml(img, 1000 + i));
    } else {
      bodyContent = bodyContent.replace(imageTokenRegex(ref.id), escapeXml('[image]'));
    }
  });
  const imageRels = resolvedImages
    .map((img) => `\n  <Relationship Id="${img.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${img.part}"/>`)
    .join('');
  const imageContentTypes = [...new Set(resolvedImages.map((img) => img.contentType))]
    .map((ct) => `\n  <Default Extension="${ct.replace('image/', '')}" ContentType="${ct}"/>`)
    .join('');
  resolvedImages.forEach((img) => zip.folder('word')!.file(img.part, img.bytes as any));

  // ─── [Content_Types].xml ──────────────────────────────────────────
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>${imageContentTypes}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${state.footnotes.length ? `
  <Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>` : ''}${hasNumbering ? `
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` : ''}
</Types>`;
  zip.file('[Content_Types].xml', contentTypes);

  // ─── _rels/.rels ──────────────────────────────────────────────────
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  zip.folder('_rels')!.file('.rels', rels);

  // ─── word/document.xml ────────────────────────────────────────────
  // A4 + 25mm margins from the shared page contract (was US Letter).
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${bodyContent}
    ${ooxmlSectionProperties()}
  </w:body>
</w:document>`;
  zip.folder('word')!.file('document.xml', documentXml);

  // ─── word/_rels/document.xml.rels ─────────────────────────────────
  const hyperlinkRels = (state.links || [])
    .map(
      (l) => `
  <Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(l.url)}" TargetMode="External"/>`,
    )
    .join('');
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${hasNumbering ? `
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` : ''}${state.footnotes.length ? `
  <Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>` : ''}${hyperlinkRels}${imageRels}
</Relationships>`;
  zip.folder('word/_rels')!.file('document.xml.rels', docRels);

  if (hasNumbering) {
    zip.folder('word')!.file('numbering.xml', numbering);
  }
  if (state.footnotes.length > 0) {
    zip.folder('word')!.file('footnotes.xml', footnotesXml(state.footnotes));
  }

  // ─── word/styles.xml — Times New Roman 12pt base + Heading1-3 ─────
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="24"/>
        <w:szCs w:val="24"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="160" w:line="360" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="240" w:after="60"/>
      <w:outlineLvl w:val="0"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>
      <w:b/>
      <w:sz w:val="32"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="200" w:after="40"/>
      <w:outlineLvl w:val="1"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>
      <w:b/>
      <w:sz w:val="28"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="160" w:after="40"/>
      <w:outlineLvl w:val="2"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>
      <w:b/>
      <w:sz w:val="24"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="140" w:after="30"/>
      <w:outlineLvl w:val="3"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>
      <w:b/>
      <w:sz w:val="24"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading5">
    <w:name w:val="heading 5"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="120" w:after="30"/>
      <w:outlineLvl w:val="4"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>
      <w:b/>
      <w:sz w:val="22"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading6">
    <w:name w:val="heading 6"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="120" w:after="20"/>
      <w:outlineLvl w:val="5"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>
      <w:b/>
      <w:i/>
      <w:sz w:val="22"/>
    </w:rPr>
  </w:style>
  ${FOOTNOTE_STYLES_XML}
</w:styles>`;
  zip.folder('word')!.file('styles.xml', styles);

  // ─── docProps/core.xml + app.xml ──────────────────────────────────
  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcterms="http://purl.org/dc/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(title)}</dc:title>
  <dc:creator>${escapeXml(author)}</dc:creator>
  <cp:lastModifiedBy>${escapeXml(author)}</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:modified>
</cp:coreProperties>`;
  zip.folder('docProps')!.file('core.xml', coreXml);

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"
  xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Application>PracticePro DraftPro</Application>
  <Company>${escapeXml(firmName || 'PracticePro')}</Company>
</Properties>`;
  zip.folder('docProps')!.file('app.xml', appXml);

  const relsCore = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;
  zip.folder('_rels')!.file('.rels', relsCore);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/**
 * Generate a .docx file from HTML content and trigger a download.
 * V4: delegates to exportHtmlToDocxBlob — the download is now a real
 * OOXML ZIP (the pre-V4 version wrote raw XML that Word could not open).
 */
export async function exportHtmlToDocx(html: string, filename: string, options: DocxExportOptions = {}): Promise<void> {
  const blob = await exportHtmlToDocxBlob(html, options);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.docx') ? filename : `${filename}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Export plain text to a .docx file.
 */
export async function exportTextToDocx(text: string, filename: string, options: DocxExportOptions = {}): Promise<void> {
  const html = text
    .split('\n')
    .map((line) => (line.trim() ? `<p>${line}</p>` : '<p></p>'))
    .join('');
  await exportHtmlToDocx(html, filename, options);
}
