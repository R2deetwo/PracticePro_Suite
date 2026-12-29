/**
 * buildPrintBody — turn the live DraftPro editor DOM into a print/PDF body
 * whose page breaks land on the same lines as the screen.
 *
 * The screen engine never mutates the saved document; it adds inert
 * decorations. For print we clone the editor DOM (the .ProseMirror content,
 * not the painted page sheets) and translate those decorations into real
 * print break points:
 *   - a text continuation spacer splits its paragraph at that line: the
 *     first part keeps `text-align-last: justify` (the line before the break
 *     stays justified), the second becomes a new paragraph. No forced break
 *     is added: the browser already starts a continuation line on the next
 *     page, and a forced break would leave a blank page when the previous
 *     line ends exactly at the page bottom.
 *   - a table page spacer row becomes a zero-height table row with
 *     break-after: page, so the table breaks between the same two rows;
 *   - a whole-block jump (auto-paginated-node) is a screen margin only; the
 *     browser's own keep rules (heading break-after: avoid, the jurat wrapper,
 *     orphans/widows, image break-inside: avoid) produce the same block moves.
 *     The screen margin is removed; a forced break here would double-break.
 *   - the repeated header clones are kept when the table has no <thead>;
 *     when the table already has a <thead>, the browser repeats it natively,
 *     so the screen clones are removed to avoid a double header.
 *
 * The returned string is the editor content only. The caller supplies the
 * page CSS, letterhead and watermark. No saved document is changed.
 */
import type { Editor } from '@tiptap/core';

export function buildPrintBody(editor: Editor): string {
    const root = editor.view.dom as HTMLElement;
    const clone = root.cloneNode(true) as HTMLElement;

    // ── Whole-block jumps ───────────────────────────────────────────────
    clone.querySelectorAll<HTMLElement>('.auto-paginated-node').forEach((el) => {
        el.classList.remove('auto-paginated-node');
        el.style.marginTop = '0';
    });

    // ── Line continuations ─────────────────────────────────────────────
    let guard = 0;
    let spacer = clone.querySelector<HTMLElement>('.dp-page-continuation');
    while (spacer && guard++ < 5000) {
        const paragraph = spacer.closest<HTMLElement>('p, li, h1, h2, h3, h4, h5, h6');
        if (!paragraph) {
            const br = document.createElement('div');
            br.className = 'dp-print-page-break';
            br.setAttribute('aria-hidden', 'true');
            br.style.cssText =
                'break-after:page;page-break-after:always;height:0;margin:0;border:0;padding:0;';
            spacer.replaceWith(br);
        } else {
            const after = document.createElement(paragraph.tagName) as HTMLElement;
            after.className = paragraph.className;
            after.style.cssText = paragraph.style.cssText;
            after.style.marginTop = '0';
            after.style.marginBottom = paragraph.style.marginBottom || '';
            // No forced break: the browser already starts a continuation line
            // on the next page. A forced break here would leave a blank page
            // when the previous line ends exactly at the page bottom.
            while (spacer.nextSibling) after.appendChild(spacer.nextSibling);
            paragraph.style.marginBottom = '0';
            paragraph.style.textAlignLast = 'justify';
            paragraph.parentNode?.insertBefore(after, paragraph.nextSibling);
            spacer.remove();
        }
        spacer = clone.querySelector<HTMLElement>('.dp-page-continuation');
    }

    // ── Table row breaks ────────────────────────────────────────────────
    clone.querySelectorAll<HTMLElement>('.dp-table-page-spacer').forEach((row) => {
        row.style.breakAfter = 'page';
        row.style.pageBreakAfter = 'always';
        row.style.height = '0';
        const cell = row.querySelector<HTMLElement>('td');
        if (cell) {
            cell.style.height = '0';
            cell.style.padding = '0';
            cell.style.border = 'none';
        }
    });

    // ── Header repetition ───────────────────────────────────────────────
    // A table with a real <thead> is repeated natively by the print engine;
    // the screen header clones would duplicate it.
    clone.querySelectorAll('table').forEach((table) => {
        if (table.querySelector('thead')) {
            table.querySelectorAll('.dp-table-header-repeat').forEach((tr) => tr.remove());
        }
    });

    return clone.innerHTML;
}

export default buildPrintBody;
