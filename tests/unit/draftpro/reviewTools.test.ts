/**
 * reviewTools.test.ts — Phase 5/6 review instruments: comments model +
 * extension, redline comparison, pre-finalisation review, find & replace.
 */
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Comments, CommentMark, CommentsStore, getThreads, threadAnchorText } from '../../../src/components/documents/draftpro/review/comments/Comments';
import { addThread, replyToThread, setThreadResolved, removeThread, openThreadCount, parseThreads, anchorExcerpt } from '../../../src/components/documents/draftpro/review/comments/commentStore';
import { compareHtml, tokenize, extractBlocks } from '../../../src/components/documents/draftpro/review/compare/redline';
import { reviewDocument, classifyPlaceholder, findPlaceholdersInHtml } from '../../../src/components/documents/draftpro/review/prefinalisation';
import { SearchHighlight, findMatches, replaceAllInDoc, hitsOf } from '../../../src/components/documents/draftpro/review/search/SearchHighlight';
import { TrackInsert, TrackDelete, TrackChanges } from '../../../src/components/documents/draftpro/review/tracking/TrackChanges';
import { convertHtmlToOoxml } from '../../../src/utils/docxExport';

const makeEditor = (content: string, extra: any[] = []) => new Editor({
    extensions: [StarterKit, CommentMark, CommentsStore, Comments.configure({ author: () => 'Ada' }), TrackInsert, TrackDelete, TrackChanges.configure({ author: () => 'Ada' }), SearchHighlight, ...extra],
    content,
});

describe('comments — model', () => {
    it('adds, replies, resolves, reopens and deletes threads', () => {
        const { threads, id } = addThread([], { author: 'Ada', text: 'Check this clause', now: 1 });
        expect(threads).toHaveLength(1);
        const replied = replyToThread(threads, id, { author: 'Emeka', text: 'Agreed.', now: 2 });
        expect(replied[0].replies).toHaveLength(1);
        const resolved = setThreadResolved(replied, id, true, 'Emeka', 3);
        expect(openThreadCount(resolved)).toBe(0);
        const reopened = setThreadResolved(resolved, id, false, 'Emeka', 4);
        expect(openThreadCount(reopened)).toBe(1);
        expect(removeThread(reopened, id)).toHaveLength(0);
    });
    it('parses malformed store data as no comments instead of throwing', () => {
        expect(parseThreads('not json')).toEqual([]);
        expect(parseThreads('{"a":1}')).toEqual([]);
        expect(parseThreads(null)).toEqual([]);
        expect(anchorExcerpt('  a   very  long   passage  '.repeat(10), 20).length).toBeLessThanOrEqual(20);
    });
});

describe('comments — in the editor', () => {
    it('anchors a comment to the selection and stores the thread inside the document', () => {
        const editor = makeEditor('<p>The tenant shall pay rent monthly.</p>');
        editor.commands.setTextSelection({ from: 5, to: 11 });
        expect(editor.commands.setComment('Who is the tenant?')).toBe(true);
        const html = editor.getHTML();
        expect(html).toContain('data-comment-id=');
        expect(html).toContain('data-comments-store');
        const threads = getThreads(editor.state.doc);
        expect(threads).toHaveLength(1);
        expect(threads[0]).toMatchObject({ author: 'Ada', text: 'Who is the tenant?', resolved: false });
        expect(threadAnchorText(editor.state.doc, threads[0].id)).toBe('tenant');
        editor.destroy();
    });
    it('refuses to comment on an empty selection or empty text', () => {
        const editor = makeEditor('<p>Hello</p>');
        editor.commands.setTextSelection(2);
        expect(editor.commands.setComment('x')).toBe(false);
        editor.commands.setTextSelection({ from: 1, to: 3 });
        expect(editor.commands.setComment('   ')).toBe(false);
        expect(getThreads(editor.state.doc)).toHaveLength(0);
        editor.destroy();
    });
    it('replies, resolves and reopens through commands; survives save → reopen', () => {
        const editor = makeEditor('<p>Rent is payable annually.</p>');
        editor.commands.setTextSelection({ from: 1, to: 5 });
        editor.commands.setComment('Confirm the rent clause');
        const id = getThreads(editor.state.doc)[0].id;
        editor.commands.addCommentReply(id, 'Confirmed with the client.');
        editor.commands.setCommentResolved(id, true);
        expect(getThreads(editor.state.doc)[0].resolved).toBe(true);
        const saved = editor.getHTML();
        const reopened = makeEditor(saved);
        const threads = getThreads(reopened.state.doc);
        expect(threads).toHaveLength(1);
        expect(threads[0].replies).toHaveLength(1);
        expect(threads[0].resolved).toBe(true);
        reopened.commands.setCommentResolved(id, false);
        expect(getThreads(reopened.state.doc)[0].resolved).toBe(false);
        reopened.commands.removeComment(id);
        expect(getThreads(reopened.state.doc)).toHaveLength(0);
        expect(reopened.getHTML()).not.toContain('data-comment-id');
        editor.destroy();
        reopened.destroy();
    });
    it('never leaks comments into the DOCX export', () => {
        const editor = makeEditor('<p>Visible text.</p>');
        editor.commands.setTextSelection({ from: 1, to: 7 });
        editor.commands.setComment('secret note');
        const paragraphs = convertHtmlToOoxml(editor.getHTML()).paragraphs;
        const body = paragraphs.join('');
        expect(body.replace(/<[^>]+>/g, '')).toBe('Visible text.');
        expect(paragraphs.filter((p) => p.includes('<w:t'))).toHaveLength(1);
        expect(editor.getHTML()).toContain('data-comments-store');
        expect(body).not.toContain('secret note');
        expect(body).not.toContain('comments-store');
        editor.destroy();
    });
});

describe('redline comparison', () => {
    const oldDoc = '<p>Recitals are long.</p><p>The tenant shall pay rent on the first day of every month.</p><h2>Termination</h2><p>Either party may terminate.</p>';
    const newDoc = '<p>Recitals are long.</p><p>The tenant shall pay rent on or before the fifth day of every month.</p><h2>Termination</h2><p>Either party may terminate on thirty days notice.</p><p>Governing law is Lagos State.</p>';

    it('tokenizes words and whitespace', () => {
        expect(tokenize('pay  rent\nnow')).toEqual(['pay', '  ', 'rent', '\n', 'now']);
    });
    it('extracts paragraphs, headings, list items and table cells as blocks', () => {
        const c = document.createElement('div');
        c.innerHTML = '<h1>Title</h1><ul><li>One</li><li>Two</li></ul><table><tr><td>A</td><td>B</td></tr></table>';
        expect(extractBlocks(c).map((b) => b.text)).toEqual(['Title', 'One', 'Two', 'A', 'B']);
    });
    it('reports identical documents as identical', () => {
        const r = compareHtml(oldDoc, oldDoc);
        expect(r.identical).toBe(true);
        expect(r.html).not.toContain('<ins');
        expect(r.html).not.toContain('<del');
    });
    it('marks a modified sentence inline with del/ins and an added paragraph as inserted', () => {
        const r = compareHtml(oldDoc, newDoc);
        // the rent sentence and the termination sentence both changed
        expect(r.stats.modifiedBlocks).toBe(2);
        expect(r.stats.addedBlocks).toBe(1);
        expect(r.stats.removedBlocks).toBe(0);
        const html = r.html;
        expect(html).toContain('<del class="dp-cmp-del">first</del>');
        expect(html).toContain('<ins class="dp-cmp-ins">fifth</ins>');
        expect(html).toContain('<ins class="dp-cmp-ins">or before </ins>');
        expect(r.stats.removedWords).toBeGreaterThan(0);
        expect(html).toContain('<ins class="dp-cmp-ins">Governing law is Lagos State.</ins>');
        // headings survive as headings
        expect(html).toContain('<h2>Termination</h2>');
    });
    it('marks removed paragraphs and never modifies either source', () => {
        const r = compareHtml(newDoc, oldDoc);
        expect(r.stats.removedBlocks).toBe(1);
        expect(r.stats.addedBlocks).toBe(0);
        expect(r.html).toContain('<del class="dp-cmp-del">Governing law is Lagos State.</del>');
        expect(oldDoc).toContain('first day');
        expect(newDoc).toContain('fifth day');
    });
    it('handles empty sides', () => {
        expect(compareHtml('', '').identical).toBe(true);
        const r = compareHtml('', '<p>Only new.</p>');
        expect(r.stats.addedBlocks).toBe(1);
        expect(compareHtml('<p>Only old.</p>', '').stats.removedBlocks).toBe(1);
    });
    it('escapes HTML in compared text', () => {
        const r = compareHtml('<p>a &lt;script&gt; tag</p>', '<p>a &lt;b&gt; tag</p>');
        expect(r.html).not.toContain('<script>');
        expect(r.html).toContain('&lt;script&gt;');
    });
});

describe('pre-finalisation review', () => {
    const placeholderHtml = (label: string, category = 'court') => `<p>Before <span data-type="legal-placeholder" data-label="${label}" data-category="${category}"></span> after</p>`;

    it('classifies placeholders as unresolved, requires-confirmation or optional', () => {
        expect(classifyPlaceholder('[SUIT NUMBER]')).toEqual({ state: 'unresolved' });
        expect(classifyPlaceholder('[CLIENT NAME]', () => 'Chika Okafor')).toEqual({ state: 'requires-confirmation', suggestion: 'Chika Okafor' });
        expect(classifyPlaceholder('[SUIT NUMBER]', () => null)).toEqual({ state: 'unresolved' });
        expect(classifyPlaceholder('[GUARANTOR NAME]')).toEqual({ state: 'optional' });
        expect(classifyPlaceholder('[EXTRA CLAUSE — OPTIONAL]')).toEqual({ state: 'optional' });
    });
    it('finds placeholder atoms in HTML', () => {
        expect(findPlaceholdersInHtml(placeholderHtml('[COURT NAME]'))).toEqual([{ label: '[COURT NAME]', category: 'court' }]);
    });
    it('blocks on unresolved placeholders unless the user allowed them', () => {
        const html = placeholderHtml('[SUIT NUMBER]') + placeholderHtml('[CLIENT NAME]', 'parties');
        const blocked = reviewDocument({ html, resolveAutoFill: (l) => (l.includes('CLIENT') ? 'Ada' : null) });
        expect(blocked.status).toBe('blocked');
        expect(blocked.placeholders.unresolved.map((p) => p.label)).toEqual(['[SUIT NUMBER]']);
        expect(blocked.placeholders.requiresConfirmation).toHaveLength(1);
        expect(blocked.placeholders.requiresConfirmation[0].suggestion).toBe('Ada');
        const allowed = reviewDocument({ html, allowUnfilledPlaceholders: true });
        expect(allowed.status).toBe('attention');
        expect(allowed.blockers).toHaveLength(0);
        expect(allowed.warnings[0]).toContain('allowed unfilled');
    });
    it('is ready when nothing is pending and warns on tracked changes and open comments', () => {
        const clean = reviewDocument({ html: '<p>Done.</p>', filledThisSession: 3 });
        expect(clean.status).toBe('ready');
        expect(clean.placeholders.resolved).toBe(3);
        const pending = reviewDocument({
            html: '<p>Done.</p>',
            trackedChanges: { insertions: 2, deletions: 1 },
            threads: [{ id: 'c1', author: 'A', text: 'x', createdAt: '', replies: [], resolved: false }],
        });
        expect(pending.status).toBe('attention');
        expect(pending.warnings.join(' ')).toContain('3 tracked changes pending');
        expect(pending.warnings.join(' ')).toContain('1 open comment');
    });
});

describe('find & replace', () => {
    const html = '<p>The tenant shall pay rent. The landlord shall inspect.</p><p>The tenant</p>';
    it('finds matches across textblocks, case-insensitively by default', () => {
        const editor = makeEditor(html);
        const hits = findMatches(editor.state.doc, 'the tenant');
        expect(hits.map((h) => h.block)).toEqual([0, 1]);
        expect(editor.state.doc.textBetween(hits[0].from, hits[0].to)).toBe('The tenant');
        expect(findMatches(editor.state.doc, 'The tenant', { caseSensitive: true })).toHaveLength(2);
        expect(findMatches(editor.state.doc, 'the tenant', { caseSensitive: true })).toHaveLength(0);
        expect(findMatches(editor.state.doc, 'tenant', { wholeWord: true })).toHaveLength(2);
        expect(findMatches(editor.state.doc, 'tenan', { wholeWord: true })).toHaveLength(0);
        editor.destroy();
    });
    it('replaces all occurrences from a transaction and keeps positions valid', () => {
        const editor = makeEditor(html);
        const tr = editor.state.tr;
        const n = replaceAllInDoc(tr, 'tenant', 'licensee');
        expect(n).toBe(2);
        expect(tr.doc.textContent).toContain('The licensee shall pay rent');
        expect(tr.doc.textContent).toContain('The licensee');
        editor.destroy();
    });
    it('drives highlight decorations, next/previous and replaceCurrent through commands', () => {
        const editor = makeEditor(html);
        editor.commands.setSearch('tenant');
        expect(hitsOf(editor.state)).toHaveLength(2);
        const searchPlugin = editor.state.plugins.find((p: any) => p.key === 'draftproSearch$') as any;
        const set = searchPlugin.props.decorations(editor.state);
        expect(set.find(0, editor.state.doc.content.size).length).toBe(2);
        expect(editor.getHTML()).not.toContain('dp-search-hit'); // decorations never enter the content
        editor.commands.nextSearchResult();
        expect(editor.state.selection.empty).toBe(false);
        expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to).toLowerCase()).toBe('tenant');
        editor.commands.replaceCurrent('licensee');
        expect(editor.state.doc.textContent.match(/licensee/g)).toHaveLength(1);
        editor.commands.replaceAll('licensee');
        expect(editor.state.doc.textContent).not.toMatch(/tenant/);
        editor.commands.setSearch('');
        expect(hitsOf(editor.state)).toHaveLength(0);
        editor.destroy();
    });
});
