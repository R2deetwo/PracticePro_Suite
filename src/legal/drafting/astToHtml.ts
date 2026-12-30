/**
 * legal/drafting/astToHtml.ts — the ONE renderer from DocumentAST to the
 * HTML the whole product consumes (owner spec 2026-11-19, §1 + §7).
 *
 *   DocumentAST ──astToHtml──>  TipTap editor content
 *                            └> DOCX export (docxExport.ts)
 *                            └> PDF/print pipeline (PAGE_CSS_PRINT)
 *
 * There is NO other generation path: editor, DOCX and PDF all render this
 * same output, so what the lawyer sees is what files.
 *
 * Court-layout styling (spec §7.1): centred caps heading, right-aligned
 * case number, party blocks as STRUCTURAL rows (name left, one uniform
 * dotted leader, designation in a right-hand column under the case number
 * — the PartyRow node), centred bold underlined process titles, numbered
 * paragraphs as real lists, right-aligned franking block, page breaks
 * between bundle documents.
 *
 * TYPOGRAPHY (2026-12-29 role round): every block is stamped with its
 * spacing role (`data-role`) and the role's inline style — caption and party
 * rows are single-spaced, body is 1.5, block quotes are single-spaced and
 * indented, headings keep with the next block, signature/jurat blocks stay
 * together. The role is the single source of truth for the editor, print CSS
 * and the DOCX exporter; a manual text-align still wins over the role default.
 *
 * Placeholders: both typed `placeholder` Slots and `[[LABEL]]` markers in
 * literal text render as legal-placeholder pills (the TipTap
 * LegalPlaceholder node; DOCX exports them as bold [LABEL] text; print CSS
 * shows them bracketed). The counsel-review banner is NOT part of this
 * output — it is an editor-only overlay (AC6.2).
 *
 * Pure function; no DOM needed at render time.
 */

import type { Block, DraftBundle, Slot, SpacingRole } from "./types";
import type { DocumentProfileId } from "../../components/documents/draftpro/documentProfiles";
import {
  getRoleStyle,
  roleForBlockKind,
  roleStyleToInline,
  type SpacingPreset,
} from "./typography";

export interface RenderOptions {
  /** Document profile whose role styles apply (default: general). */
  profile?: DocumentProfileId;
  court?: string | null;
  state?: string | null;
  preset?: SpacingPreset;
}

/** Convert `[[LABEL]]` markers inside literal text to placeholder pills. */
function inlineText(text: string): string {
  return escapeHtml(text).replace(
    /\[\[([^\]]+)\]\]/g,
    (_m, label: string) =>
      `<span data-type="legal-placeholder" data-label="${label.trim()}"></span>`
  );
}

function escapeHtml(s: string): string {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSlot(slot: Slot): string {
  switch (slot.kind) {
    case "literal":
    case "hydrated":
      return inlineText(slot.text);
    case "prose":
      // DEB-01 (2026-12-26): prose fills are model-generated prose, and the
      // model often returns paragraphs wrapped in <p>/<br> tags. Escaping
      // them verbatim printed literal "<p>…</p>" text inside every blueprint
      // draft in the benchmark. Normalise the fill into paragraphs instead:
      // strip the tags, split on paragraph breaks, keep the [[LABEL]] →
      // placeholder-pill conversion, and wrap each paragraph only when the
      // clause/numbered block does not already supply the <p>.
      return proseToHtml(slot.text);
    case "placeholder":
      return `<span data-type="legal-placeholder" data-label="${escapeHtml(slot.label)}"></span>`;
  }
}

/** Model prose fill → paragraph HTML. Single paragraphs stay unwrapped (the
 *  clause/numbered block supplies the <p>); multi-paragraph fills become real
 *  <p> paragraphs so the editor, DOCX and print output all structure them. */
function proseToHtml(text: string): string {
  const paragraphs = String(text || "")
    .replace(/<\s*br\s*\/?>/gi, "\n\n")
    .replace(/<\s*\/?\s*p[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return "";
  if (paragraphs.length === 1) return inlineText(paragraphs[0]);
  return paragraphs.map((p) => `<p>${inlineText(p)}</p>`).join("");
}

/**
 * One paragraph with its role style. `alignOverride` preserves a deliberate
 * per-block alignment (the case number is right-aligned even though the
 * caption role is centred); `extraStyle` carries block-specific CSS.
 */
function roleStyleFor(role: SpacingRole, opts: RenderOptions) {
  return getRoleStyle(opts.profile ?? 'general', role, {
    court: opts.court,
    state: opts.state,
    preset: opts.preset,
  });
}

function roleInline(role: SpacingRole, opts: RenderOptions, alignOverride?: 'left' | 'center' | 'right' | 'justify'): string {
  const style = roleStyleFor(role, opts);
  const extra: Record<string, string | undefined> = {};
  if (alignOverride) extra['text-align'] = alignOverride;
  return roleStyleToInline(style, extra);
}

function styledParagraph(
  role: SpacingRole,
  inner: string,
  opts: RenderOptions,
  alignOverride?: 'left' | 'center' | 'right' | 'justify'
): string {
  const style = roleStyleFor(role, opts);
  const align = alignOverride ?? style.align;
  const extra: Record<string, string | undefined> = {};
  if (alignOverride) extra['text-align'] = alignOverride;
  const inline = roleStyleToInline(style, extra);
  // data-align stays first for backward compatibility (docxExport and the
  // party-row contract tests read it); data-role is the typography key.
  return `<p data-align="${align}" data-role="${role}" style="${inline}">${inner}</p>`;
}

/** A prose fill may already contain paragraph tags (proseToHtml splits
 *  multi-paragraph fills). Style each one instead of nesting an outer <p>
 *  around them — nested paragraphs are invalid HTML and lose their role. */
function styledSlotParagraphs(
  role: SpacingRole,
  slotHtml: string,
  opts: RenderOptions,
  alignOverride?: 'left' | 'center' | 'right' | 'justify'
): string {
  if (/<p[\s>]/.test(slotHtml)) {
    return slotHtml.replace(
      /<p>([\s\S]*?)<\/p>/g,
      (_m, inner: string) => styledParagraph(role, inner, opts, alignOverride)
    );
  }
  return styledParagraph(role, slotHtml, opts, alignOverride);
}

/** A structural div (party row, franking, jurat) carrying a role tag. */
function styledDiv(role: SpacingRole, inner: string, opts: RenderOptions, extraStyle?: string): string {
  const style = getRoleStyle(opts.profile ?? 'general', role, {
    court: opts.court,
    state: opts.state,
    preset: opts.preset,
  });
  const inline = roleStyleToInline(style);
  const styleAttr = extraStyle ? `${extraStyle};${inline}` : inline;
  return `<div data-role="${role}" style="${styleAttr}">${inner}</div>`;
}

/**
 * One Nigerian court-process party line, as a STRUCTURAL row (2026-11-22
 * owner direction, the DraftPro demo review): the party name sits at the
 * left margin, a single uniform dotted leader spans the middle, and the
 * designation (CLAIMANT / DEFENDANT / APPLICANT …) sits in a right-hand
 * column — aligned under the right-aligned case number above it. The old
 * renderer counted dots per name (`64 - name.length`), so in a proportional
 * font every designation landed mid-page at a different x-position
 * (visually under the centered BETWEEN) and the leaders broke across
 * lines. The row is emitted as a party-row div (the TipTap PartyRow node;
 * the DOCX export maps it to a native right-tab + dot-leader paragraph).
 */
function partyRow(p: { name: string; capacity: string }, opts: RenderOptions): string {
  // The name goes through inlineText so [[LABEL]] fallbacks render as
  // placeholder pills inside the row's name span.
  const name = inlineText(p.name);
  const designation = escapeHtml(p.capacity);
  const style = getRoleStyle(opts.profile ?? 'general', 'party', {
    court: opts.court,
    state: opts.state,
    preset: opts.preset,
  });
  const inline = roleStyleToInline(style);
  return (
    `<div data-type="party-row" data-role="party" data-designation="${designation}"` +
    ` style="display:flex;align-items:baseline;gap:10px;${inline}">` +
    `<span style="white-space:nowrap;">${name}</span>` +
    `<span aria-hidden="true" style="flex:1 1 auto;border-bottom:1.5pt dotted #111;transform:translateY(-0.22em);min-width:2em;"></span>` +
    `<span style="white-space:nowrap;font-variant:all-small-caps;letter-spacing:0.06em;">${designation}</span>` +
    `</div>`
  );
}

function renderBlock(b: Block, opts: RenderOptions): string {
  const role: SpacingRole = b.role ?? roleForBlockKind(b.t);
  switch (b.t) {
    case "courtHeading":
      return b.lines
        .map((line) => styledParagraph(role, `<strong>${inlineText(line.toUpperCase())}</strong>`, opts))
        .join("");
    case "caseNumber":
      return styledParagraph(role, renderSlot(b.value), opts, 'right');
    case "partiesBlock": {
      const parts: string[] = [];
      b.parties.forEach((p, i) => {
        parts.push(styledParagraph('party', escapeHtml(i === 0 ? b.connectors : 'AND'), opts, 'center'));
        parts.push(partyRow(p, opts));
      });
      return parts.join("");
    }
    case "processTitle":
      return styledParagraph(role, `<strong><u>${inlineText(b.text.toUpperCase())}</u></strong>`, opts);
    case "clause":
      return styledSlotParagraphs(role, renderSlot(b.text), opts);
    case "numbered": {
      const items = b.items.map((s) => `<li>${styledSlotParagraphs('body', renderSlot(s), opts)}</li>`).join("");
      return `<ol>${items}</ol>`;
    }
    case "section": {
      const heading = `${b.number ? b.number + " " : ""}${b.heading}`.trim();
      const headingInline = roleInline('heading', opts);
      const children = b.children.map((c) => renderBlock(c, opts)).join("");
      return `<h3 data-role="heading" style="${headingInline}">${inlineText(heading)}</h3>${children}`;
    }
    case "dateLine":
      return styledParagraph(role, renderSlot(b.value), opts, 'right');
    case "frankingBlock": {
      const line = (content: string) =>
        `<p data-role="franking" style="${roleInline('franking', opts, 'right')}">${content}</p>`;
      return styledDiv(
        'franking',
        [
          line('________________________'),
          line(`(Counsel) for the ${escapeHtml(b.party)}`),
          line(renderSlot(b.counsel)),
          line(renderSlot(b.firm)),
          line(renderSlot(b.address)),
          line(renderSlot(b.email)),
          line(renderSlot(b.phone)),
        ].join(''),
        opts
      );
    }
    case "serviceBlock":
      return styledDiv(
        'service',
        styledParagraph('service', '<strong>FOR SERVICE ON:</strong>', opts) +
          b.recipients.map((s) => styledParagraph('service', renderSlot(s), opts)).join(''),
        opts
      );
    case "jurat":
      return styledDiv(
        'jurat',
        styledParagraph('jurat', `SWORN TO at ${renderSlot(b.place)} this _____ day of _______________, 20___`, opts) +
          styledParagraph('jurat', 'BEFORE ME', opts, 'center') +
          styledParagraph('jurat', '________________________', opts, 'center') +
          styledParagraph('jurat', '<strong>COMMISSIONER FOR OATHS</strong>', opts, 'center'),
        opts
      );
    case "signature":
      return styledDiv(
        'signature',
        (b.label ? styledParagraph('signature', `<strong>${escapeHtml(b.label)}</strong>`, opts) : '') +
          styledParagraph('signature', renderSlot(b.name), opts),
        opts
      );
    case "letterhead":
      return styledDiv('letterAddress', styledParagraph('letterAddress', `<strong>${renderSlot(b.firm)}</strong>`, opts, 'center'), opts, 'text-align:center');
    case "recipient":
      return b.lines.map((s) => styledParagraph('letterAddress', renderSlot(s), opts)).join("");
    case "subjectLine":
      return styledParagraph('heading', `<strong><u>${renderSlot(b.text)}</u></strong>`, opts, 'center');
    case "pageBreak":
      return `<div class="page-break" data-type="page-break"></div>`;
  }
}

/** Render ONE DocumentAST to editor/export HTML. */
export function astToHtml(
  ast: { blocks: Block[]; documentType?: string },
  opts: RenderOptions = {}
): string {
  return ast.blocks.map((b) => renderBlock(b, opts)).join("");
}

/** Render a whole bundle, documents separated by page breaks. */
export function bundleToHtml(bundle: DraftBundle, opts: RenderOptions = {}): string {
  return bundle.documents.map((d) => astToHtml(d, opts)).join(renderBlock({ t: "pageBreak" }, opts));
}
