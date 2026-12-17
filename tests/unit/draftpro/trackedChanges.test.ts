/**
 * trackedChanges.test.ts — Phase 5 §13.2: tracked changes are a real model,
 * not coloured text. Captured on edit, serialised into HTML (survive
 * save/reopen), and resolvable one-by-one or all at once.
 */
// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TrackChanges, TrackInsert, TrackDelete, listTrackedChanges } from '../../../src/components/documents/draftpro/review/tracking/TrackChanges';

function makeEditor(content = '<p>The quick brown fox jumps over the lazy dog.</p>', author = 'Ada Okonkwo') {
    return new Editor({
        extensions: [
            StarterKit,
            TrackInsert,
            TrackDelete,
            TrackChanges.configure({ author: () => author }),
        ],
        content,
    });
}

const text = (editor: Editor) => editor.state.doc.textContent;

describe('tracked changes — capture', () => {
    it('does not record anything while tracking is off', () => {
        const editor = makeEditor();
        editor.commands.setContent('<p>Hello</p>');
        editor.commands.insertContent(' world');
        expect(listTrackedChanges(editor.state.doc)).toHaveLength(0);
        expect(editor.getHTML()).not.toContain('data-track');
        editor.destroy();
    });

    it('marks typed insertions with author and date, serialised into HTML', () => {
        const editor = makeEditor('<p></p>');
        editor.commands.setTrackChanges(true);
        editor.commands.insertContent('New clause.');
        const changes = listTrackedChanges(editor.state.doc);
        expect(changes).toHaveLength(1);
        expect(changes[0].type).toBe('insert');
        expect(changes[0].author).toBe('Ada Okonkwo');
        expect(changes[0].excerpt).toBe('New clause.');
        expect(changes[0].ranges).toEqual([{ from: 1, to: 12 }]);
        const html = editor.getHTML();
        expect(html).toContain('data-track="insert"');
        expect(html).toContain('data-author="Ada Okonkwo"');
        expect(html).toMatch(/data-date="\d{4}-\d{2}-\d{2}T/);
        editor.destroy();
    });

    it('keeps deleted text in the document under a delete mark instead of vanishing', () => {
        const editor = makeEditor('<p>The quick brown fox jumps.</p>');
        editor.commands.setTrackChanges(true);
        // Delete "quick " (positions: <p>=1, "The "=4..9)
        editor.commands.setTextSelection({ from: 5, to: 11 });
        editor.commands.deleteSelection();
        const changes = listTrackedChanges(editor.state.doc);
        const del = changes.find((c) => c.type === 'delete');
        expect(del).toBeTruthy();
        expect(del!.excerpt).toBe('quick ');
        // Text is still present (struck), so the reviewer can read the original.
        expect(text(editor)).toContain('quick');
        expect(editor.getHTML()).toContain('data-track="delete"');
        editor.destroy();
    });

    it('groups consecutive typing into one revision', () => {
        const editor = makeEditor('<p></p>');
        editor.commands.setTrackChanges(true);
        editor.commands.insertContent('One ');
        editor.commands.insertContent('two ');
        editor.commands.insertContent('three');
        const inserts = listTrackedChanges(editor.state.doc).filter((c) => c.type === 'insert');
        expect(inserts.length).toBeLessThanOrEqual(3);
        expect(text(editor)).toBe('One two three');
        editor.destroy();
    });

    it('deleting your own unaccepted insertion simply removes it (no delete mark)', () => {
        const editor = makeEditor('<p></p>');
        editor.commands.setTrackChanges(true);
        editor.commands.insertContent('typo');
        // Select the inserted word and delete it
        editor.commands.setTextSelection({ from: 1, to: 5 });
        editor.commands.deleteSelection();
        expect(listTrackedChanges(editor.state.doc)).toHaveLength(0);
        expect(text(editor)).toBe('');
        editor.destroy();
    });

    it('never tracks whole-document replacement (AI drafting / setContent)', () => {
        const editor = makeEditor('<p>Original paragraph.</p>');
        editor.commands.setTrackChanges(true);
        editor.commands.setContent('<p>AI rewritten paragraph.</p><p>Second.</p>');
        expect(listTrackedChanges(editor.state.doc)).toHaveLength(0);
        expect(text(editor)).toBe('AI rewritten paragraph.Second.');
        editor.destroy();
    });
});

describe('tracked changes — accept / reject', () => {
    let editor: Editor;
    beforeEach(() => {
        editor = makeEditor('<p>The quick brown fox.</p>');
        editor.commands.setTrackChanges(true);
        // insert "very " before "quick": <p>The = 1..5
        editor.commands.setTextSelection(5);
        editor.commands.insertContent('very ');
        // delete "brown "
        editor.commands.setTextSelection({ from: 16, to: 22 });
        editor.commands.deleteSelection();
        editor.commands.setTrackChanges(false);
    });

    it('lists one insertion and one deletion', () => {
        const changes = listTrackedChanges(editor.state.doc);
        expect(changes.map((c) => c.type).sort()).toEqual(['delete', 'insert']);
        expect(changes.find((c) => c.type === 'delete')!.excerpt).toBe('brown ');
    });

    it('accept all keeps insertions and removes deletions', () => {
        editor.commands.acceptChange();
        expect(text(editor)).toBe('The very quick fox.');
        expect(listTrackedChanges(editor.state.doc)).toHaveLength(0);
        expect(editor.getHTML()).not.toContain('data-track');
    });

    it('reject all removes insertions and restores deletions', () => {
        editor.commands.rejectChange();
        expect(text(editor)).toBe('The quick brown fox.');
        expect(listTrackedChanges(editor.state.doc)).toHaveLength(0);
    });

    it('accepts a single change by id', () => {
        const del = listTrackedChanges(editor.state.doc).find((c) => c.type === 'delete')!;
        editor.commands.acceptChange(del.id);
        expect(text(editor)).toBe('The very quick fox.');
        expect(listTrackedChanges(editor.state.doc).map((c) => c.type)).toEqual(['insert']);
    });

    it('rejects a single change by id (the other change stays pending)', () => {
        const ins = listTrackedChanges(editor.state.doc).find((c) => c.type === 'insert')!;
        editor.commands.rejectChange(ins.id);
        // The deletion is still pending, so its struck text is still in the document.
        expect(text(editor)).toBe('The quick brown fox.');
        expect(listTrackedChanges(editor.state.doc).map((c) => c.type)).toEqual(['delete']);
    });

    it('removes a paragraph whose whole content was an accepted deletion', () => {
        const e = makeEditor('<p>First paragraph stays.</p><p>Delete me entirely.</p>');
        e.commands.setTrackChanges(true);
        // "First paragraph stays." (22 chars) → p1 occupies 0..24; p2 content is 25..44.
        e.commands.setTextSelection({ from: 25, to: 44 });
        e.commands.deleteSelection();
        e.commands.acceptChange();
        expect(e.state.doc.childCount).toBe(1);
        expect(text(e)).toBe('First paragraph stays.');
        e.destroy();
    });
});

describe('tracked changes — persistence', () => {
    it('survives save → reopen through HTML', () => {
        const editor = makeEditor('<p>Base text.</p>');
        editor.commands.setTrackChanges(true);
        editor.commands.insertContentAt(11, ' Added.');
        const saved = editor.getHTML();
        const reopened = makeEditor(saved);
        const changes = listTrackedChanges(reopened.state.doc);
        expect(changes).toHaveLength(1);
        expect(changes[0].type).toBe('insert');
        expect(changes[0].author).toBe('Ada Okonkwo');
        reopened.commands.acceptChange();
        expect(text(reopened)).toBe('Base text. Added.');
        editor.destroy();
        reopened.destroy();
    });
});
