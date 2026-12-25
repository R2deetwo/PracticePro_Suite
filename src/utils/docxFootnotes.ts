/**
 * DOCX footnotes (DraftPro rebuild, Phase 5). Word keeps footnotes in a
 * separate part (word/footnotes.xml) referenced from the document body by
 * <w:footnoteReference w:id="n"/>. Ids -1 and 0 are the separator and
 * continuation separator every Word file carries.
 */

export interface DocxFootnote {
    /** Numeric w:id (starts at 1). */
    id: number;
    content: string;
}

function escapeXml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Run placed in the document body where the footnote marker belongs. */
export function footnoteReferenceXml(id: number): string {
    return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
}

export function footnotesXml(notes: DocxFootnote[]): string {
    const entries = notes
        .map((n) => `<w:footnote w:id="${n.id}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> ${escapeXml(n.content)}</w:t></w:r></w:p></w:footnote>`)
        .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>
  <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
  ${entries}
</w:footnotes>`;
}

/** Styles Word expects for footnotes (appended to styles.xml). */
export const FOOTNOTE_STYLES_XML = `  <w:style w:type="paragraph" w:styleId="FootnoteText">
    <w:name w:val="footnote text"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
    <w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="FootnoteReference">
    <w:name w:val="footnote reference"/>
    <w:rPr><w:vertAlign w:val="superscript"/></w:rPr>
  </w:style>`;

/** Print/preview: a numbered "Notes" block appended after the document text,
 *  because browser print engines cannot lay out real per-page footnotes. */
export function footnotesBlockHtml(notes: { content: string }[]): string {
    if (notes.length === 0) return '';
    const items = notes.map((n) => `<li>${escapeXml(n.content)}</li>`).join('');
    return `<div class="dp-notes-block" style="margin-top: 18pt; border-top: 1px solid #999; padding-top: 6pt;"><p style="font-weight: bold; margin: 0 0 4pt;">Notes</p><ol style="font-size: 10pt; padding-left: 18pt;">${items}</ol></div>`;
}

/** Footnotes found in an HTML string (editor output or stored content). */
export function footnotesFromHtml(html: string): { content: string }[] {
    if (!html || !/data-type=["']footnote["']/.test(html)) return [];
    const container = document.createElement('div');
    container.innerHTML = html;
    const out: { content: string }[] = [];
    container.querySelectorAll('sup[data-type="footnote"], span[data-type="footnote"]').forEach((el) => {
        // The node view renders an inner span carrying the attributes; avoid duplicates.
        if (el.parentElement && el.parentElement.closest('sup[data-type="footnote"]')) return;
        out.push({ content: el.getAttribute('data-content') || '' });
    });
    return out;
}
