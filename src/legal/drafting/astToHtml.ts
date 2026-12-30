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
 * Placeholders: both typed `placeholder` Slots and `[[LABEL]]` markers in
 * literal text render as legal-placeholder pills (the TipTap
 * LegalPlaceholder node; DOCX exports them as bold [LABEL] text; print CSS
 * shows them bracketed). The counsel-review banner is NOT part of this
 * output — it is an editor-only overlay (AC6.2).
 *
 * Pure function; no DOM needed at render time.
 */

import { formatRepresentativeDescription } from "./partyLayout";
import type { CaptionModel } from "./partyCaption";
import type { Block, DraftBundle, Slot } from "./types";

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

/** Leading list numerals the model (or a dictated line) may prepend to an
 *  item. The template's numbered block owns numbering (owner brief 2026-12-29
 *  §2.5) — applied where an <ol> supplies the numbers, never to plain clauses. */
export function stripLeadingNumeral(text: string): string {
  return String(text || "").replace(/^\s*(?:\(?\d{1,3}[.)]|\d{1,3}\s*[-––])\s*/, "");
}

/** A paragraph that is ONLY a list numeral ("1.", "(2)") carries no content. */
const BARE_NUMERAL = /^\s*\(?\d{1,3}[.)]\s*$/;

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
    // §2.5: a bare numeral line ("1.") is the empty numbered paragraph the
    // owner saw — the NEXT line carries the real "1. …" text.
    .filter((p) => p && !BARE_NUMERAL.test(p));
  if (paragraphs.length === 0) return "";
  if (paragraphs.length === 1) return inlineText(paragraphs[0]);
  return paragraphs.map((p) => `<p>${inlineText(p)}</p>`).join("");
}

/**
 * One Nigerian court-process party, as the CONVENTIONAL VERTICAL BLOCK
 * (owner brief 2026-12-29 §2.2 — replaces the pill-beside-dotted-rule row
 * the owner rejected): the party name (or its placeholder pill) on its own
 * line, an address line beneath it, and the role label (CLAIMANT /
 * DEFENDANT / APPLICANT …) right-aligned BELOW the name. "AND" is centred
 * between parties by the partiesBlock. The row keeps the party-row /
 * data-designation contract the TipTap node and the DOCX exporter parse.
 */
function partyRow(
  p: { name: string; capacity: string; address?: string },
  opts: { showRole?: boolean } = {},
): string {
  // The name goes through inlineText so [[LABEL]] fallbacks render as
  // placeholder pills inside the row's name block.
  const name = inlineText(p.name);
  const designation = escapeHtml(p.capacity);
  const address = inlineText(p.address || `[[${p.capacity} ADDRESS]]`);
  const showRole = opts.showRole !== false;
  return (
    `<div data-type="party-row" data-designation="${designation}"` +
    ` style="margin:0 0 0.6em 0;break-inside:avoid;">` +
    `<div style="font-weight:600;">${name}</div>` +
    `<div style="font-size:0.95em;">${address}</div>` +
    (showRole
      ? `<div style="text-align:right;font-variant:all-small-caps;letter-spacing:0.06em;">${designation}</div>`
      : "") +
    `</div>`
  );
}

/** One caption side. Single parties render as the conventional vertical
 *  block; 2–40 parties render as a brace group; >40 render as the scheduled
 *  form (the "and others" wording is DEFERRED-OWNER). The editor node view and
 *  the serialised renderHTML add the grid/SVG brace and the designation. */
function partyGroupHtml(g: {
  side: "claim" | "defend";
  label: string;
  members: Array<{ name: string; capacity: string; address?: string }>;
  presentation: "single" | "brace" | "scheduled" | "representative";
  compact?: boolean;
  representative?: unknown;
}): string {
  if (g.presentation === "single") {
    return partyRow(g.members[0]);
  }
  if (g.presentation === "representative") {
    const spec = g.representative as
      | { description?: { text?: string; label?: string }; classDescription?: unknown }
      | undefined;
    const description = spec?.description
      ? formatRepresentativeDescription(spec as never)
      : "[REPRESENTATIVE DESCRIPTION]";
    const member = g.members[0];
    const row = partyRow(member, { showRole: false });
    // The representative description is a slot; the wording is DEFERRED-OWNER.
    return (
      row +
      `<div data-type="representative-description" style="font-size:0.95em;font-style:italic;">${escapeHtml(description)}</div>`
    );
  }
  if (g.presentation === "scheduled") {
    const first = g.members[0];
    const label = escapeHtml(g.label);
    return (
      `<div data-type="legal-parties-group" data-presentation="scheduled"` +
      ` data-count="${g.members.length}" data-label="${label}"` +
      ` style="margin:0 0 0.6em 0;">` +
      partyRow(first, { showRole: false }) +
      `<div style="font-variant:all-small-caps;letter-spacing:0.06em;">${label}</div>` +
      `</div>`
    );
  }
  const label = escapeHtml(g.label);
  return (
    `<div data-type="legal-parties-group" data-presentation="brace"` +
    ` data-count="${g.members.length}" data-compact="${g.compact ? "true" : "false"}"` +
    ` data-label="${label}" style="margin:0 0 0.6em 0;">` +
    g.members.map((m) => partyRow(m, { showRole: false })).join("") +
    `</div>`
  );
}

/** Schedule of Parties page for a scheduled (>40) group. The heading and the
 *  "and others" wording are DEFERRED-OWNER; the table is structural. */
function partiesScheduleHtml(groups: Array<{ members: Array<{ name: string; capacity: string; address?: string }> }>): string {
  const rows = groups.flatMap((g) => g.members);
  if (!rows.length) return "";
  const body = rows
    .map((m, i) => {
      const address = escapeHtml(m.address || `[[${m.capacity} ADDRESS]]`);
      return (
        `<tr><td>${i + 1}</td><td>${escapeHtml(m.name)}</td>` +
        `<td>${address}</td><td>${escapeHtml(m.capacity)}</td></tr>`
      );
    })
    .join("");
  return (
    `<div data-type="page-break"></div>` +
    `<p data-align="center" style="text-align: center;"><strong>[RULE TO BE CONFIRMED: SCHEDULE OF PARTIES]</strong></p>` +
    `<table style="width:100%;border-collapse:collapse;margin:0.6em 0;">` +
    `<thead><tr><th>S/N</th><th>NAME</th><th>ADDRESS</th><th>CAPACITY</th></tr></thead>` +
    `<tbody>${body}</tbody></table>`
  );
}

const BRACE_PIECES = `<div class="brace" aria-hidden="true">`
  + `<svg width="16" height="12" viewBox="0 0 16 12"><path d="M0.5 0.5 C6 0.5 8 2.5 8 8 L8 12" fill="none" stroke="currentColor" stroke-width="1"/></svg>`
  + `<div class="stem"></div>`
  + `<svg width="16" height="24" viewBox="0 0 16 24"><path d="M8 0 L8 5 C8 9 10 12 15.5 12 C10 12 8 15 8 19 L8 24" fill="none" stroke="currentColor" stroke-width="1"/></svg>`
  + `<div class="stem"></div>`
  + `<svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 0 L8 4 C8 9.5 6 11.5 0.5 11.5" fill="none" stroke="currentColor" stroke-width="1"/></svg>`
  + `</div>`;

function captionPartyHtml(row: { name: string; address?: string; description?: string; designation: string }): string {
  const name = inlineText(row.name);
  const address = row.address ? `<div class="addr">${inlineText(row.address)}</div>` : "";
  const description = row.description ? `<div class="desc">${inlineText(row.description)}</div>` : "";
  const designation = escapeHtml(row.designation);
  return (
    `<div class="party" data-type="party-row" data-designation="${designation}">` +
    `<div class="name">${name}</div>${address}${description}` +
    `<div class="role">${designation}</div></div>`
  );
}

function captionGroupHtml(g: {
  side: "A" | "B" | "C";
  label: string;
  subLabel?: string;
  rows: Array<{ name: string; address?: string; description?: string; designation: string; ordinal: number | null }>;
  presentation: string;
}): string {
  if (g.presentation === "single" || g.presentation === "representative") {
    return g.rows.map((r) => captionPartyHtml(r)).join("");
  }
  if (g.presentation === "scheduled") {
    const first = g.rows[0];
    const label = escapeHtml(g.label);
    return captionPartyHtml(first) + `<div class="glabel" style="text-align:right">${label}</div>`;
  }
  const rows = g.rows
    .map((r) => {
      const desc = r.description ? `<span class="d">${inlineText(r.description)}</span>` : "";
      return `<li><span class="n">${r.ordinal ? `${r.ordinal}.` : ""}</span><span>${inlineText(r.name)}${desc}</span></li>`;
    })
    .join("");
  const label = escapeHtml(g.label);
  return (
    `<div class="group" role="group" aria-label="${label}" data-type="legal-parties-group"` +
    ` data-label="${label}" data-count="${g.rows.length}" data-presentation="${g.presentation}"` +
    ` data-sublabel="${escapeHtml(g.subLabel || "")}">` +
    `<ol class="names" style="list-style:none">${rows}</ol>` +
    (g.presentation === "brace" ? BRACE_PIECES : "") +
    `<div class="glabel">${label}${g.subLabel ? `<span class="sub">${escapeHtml(g.subLabel)}</span>` : ""}</div>` +
    `</div>`
  );
}

function captionSideHtml(groups: CaptionModel["sides"]["A"]): string {
  if (!groups.length) return "";
  const scheduled = groups.filter((g) => g.presentation === "scheduled");
  const normal = groups.filter((g) => g.presentation !== "scheduled");
  return (
    scheduled.map(captionGroupHtml).join("") +
    (normal.length ? `<div class="side">${normal.map(captionGroupHtml).join("")}</div>` : "")
  );
}

/** The golden caption markup (classes styled by the editor/print CSS). */
function captionHtml(c: CaptionModel): string {
  const parts: string[] = [];
  parts.push(`<p class="connector first" style="text-align: center;">BETWEEN</p>`);
  parts.push(captionSideHtml(c.sides.A));
  if (c.sides.B.length) parts.push(`<p class="connector" style="text-align: center;">AND</p>`, captionSideHtml(c.sides.B));
  for (const section of c.sections) {
    if (section.label === "THIRD PARTY") parts.push(`<p class="connector" style="text-align: center;">AND</p>`);
    parts.push(`<p class="section">${escapeHtml(section.label)}</p>`);
    parts.push(section.rows.map((r) => captionPartyHtml(r)).join(""));
  }
  if (c.schedule?.length) {
    const rows = c.schedule.flatMap((g) => g.rows);
    if (rows.length) {
      parts.push(`<div data-type="page-break"></div>`);
      parts.push(`<p class="section">${escapeHtml("SCHEDULE OF PARTIES")}</p>`);
      parts.push(
        `<table style="width:100%;border-collapse:collapse"><thead><tr><th>S/N</th><th>NAME</th><th>ADDRESS</th><th>DESIGNATION</th></tr></thead><tbody>` +
        rows
          .map((r, i) => `<tr><td>${i + 1}</td><td>${inlineText(r.name)}</td><td>${r.address ? inlineText(r.address) : ""}</td><td>${escapeHtml(r.designation)}</td></tr>`)
          .join("") +
        `</tbody></table>`
      );
    }
  }
  return parts.join("");
}

function renderBlock(b: Block): string {
  switch (b.t) {
    case "courtHeading":
      return b.lines
        .map(
          (line) =>
            `<p data-align="center" style="text-align: center;"><strong>${inlineText(line.toUpperCase())}</strong></p>`
        )
        .join("");
    case "caseNumber":
      return `<p data-align="right" style="text-align: right;">${renderSlot(b.value)}</p>`;
    case "partiesBlock": {
      if (b.caption) return captionHtml(b.caption);
      const parts: string[] = [];
      if (b.groups && b.groups.length) {
        b.groups.forEach((g, i) => {
          parts.push(
            `<p data-align="center" style="text-align: center;">${i === 0 ? escapeHtml(b.connectors) : "AND"}</p>`
          );
          parts.push(partyGroupHtml(g));
        });
        if (b.schedule && b.schedule.length) parts.push(partiesScheduleHtml(b.schedule));
        return parts.join("");
      }
      // Compat: old flat party lines.
      b.parties.forEach((p, i) => {
        parts.push(
          `<p data-align="center" style="text-align: center;">${i === 0 ? escapeHtml(b.connectors) : "AND"}</p>`
        );
        parts.push(partyRow(p));
      });
      return parts.join("");
    }
    case "processTitle":
      return `<p data-align="center" style="text-align: center;"><strong><u>${inlineText(b.text.toUpperCase())}</u></strong></p>`;
    case "clause":
      return `<p>${renderSlot(b.text)}</p>`;
    case "numbered": {
      // §2.5: the <ol> owns the numbers — strip any numeral the model or a
      // dictated line prepended, and never emit an empty <li>.
      const items = b.items.map((s) => {
        const inner = stripLeadingNumeral(renderSlot(s)).trim();
        return inner ? `<li><p>${inner}</p></li>` : "";
      }).join("");
      return `<ol>${items}</ol>`;
    }
    case "section": {
      const heading = `${b.number ? b.number + " " : ""}${b.heading}`.trim();
      const children = b.children.map(renderBlock).join("");
      return `<h3>${inlineText(heading)}</h3>${children}`;
    }
    case "dateLine":
      return `<p data-align="right" style="text-align: right;">${renderSlot(b.value)}</p>`;
    case "frankingBlock":
      return `<div>
<p data-align="right" style="text-align: right;">________________________</p>
<p data-align="right" style="text-align: right;">(Counsel) for the ${escapeHtml(b.party)}</p>
<p data-align="right" style="text-align: right;">${renderSlot(b.counsel)}</p>
<p data-align="right" style="text-align: right;">${renderSlot(b.firm)}</p>
<p data-align="right" style="text-align: right;">${renderSlot(b.address)}</p>
<p data-align="right" style="text-align: right;">${renderSlot(b.email)}</p>
<p data-align="right" style="text-align: right;">${renderSlot(b.phone)}</p>
</div>`;
    case "serviceBlock":
      return `<div><p><strong>FOR SERVICE ON:</strong></p>${b.recipients
        .map((s) => `<p>${renderSlot(s)}</p>`)
        .join("")}</div>`;
    case "jurat":
      return `<div>
<p>SWORN TO at ${renderSlot(b.place)} this _____ day of _______________, 20___</p>
<p data-align="center" style="text-align: center;">BEFORE ME</p>
<p data-align="center" style="text-align: center;">________________________</p>
<p data-align="center" style="text-align: center;"><strong>COMMISSIONER FOR OATHS</strong></p>
</div>`;
    case "signature":
      return `<div>
${b.label ? `<p><strong>${escapeHtml(b.label)}</strong></p>` : ""}
<p>${renderSlot(b.name)}</p>
</div>`;
    case "letterhead":
      return `<div class="letterhead"><p data-align="center" style="text-align: center;"><strong>${renderSlot(b.firm)}</strong></p></div>`;
    case "recipient":
      return b.lines.map((s) => `<p>${renderSlot(s)}</p>`).join("");
    case "subjectLine":
      return `<p data-align="center" style="text-align: center;"><strong><u>${renderSlot(b.text)}</u></strong></p>`;
    case "pageBreak":
      return `<div class="page-break" data-type="page-break"></div>`;
  }
}

/** Render ONE DocumentAST to editor/export HTML. */
export function astToHtml(ast: { blocks: Block[] }): string {
  return ast.blocks.map(renderBlock).join("");
}

/** Render a whole bundle, documents separated by page breaks. */
export function bundleToHtml(bundle: DraftBundle): string {
  return bundle.documents.map((d) => astToHtml(d)).join(renderBlock({ t: "pageBreak" }));
}
