// @vitest-environment node
/**
 * Komplete editor crash regression (2026-12-20 owner report).
 *
 * Symptom: opening/leaving the DraftPro editor surfaced
 *   TypeError: Cannot read properties of null (reading 'cached')
 * from `DOMSerializer.fromSchema(null)` out of `Editor.getHTML()`.
 * Root cause: `Editor.destroy()` sets `editor.schema = null` and
 * `@tiptap/react` destroys the instance one tick after unmount, so any
 * late `editor.getHTML()` — an effect still holding the dead instance, a
 * transaction handler firing during teardown — threw inside a lifecycle
 * method and the error boundary replaced the whole editor with
 * "Something went wrong".
 *
 * These tests pin the contract that fixed it:
 *  1. `safeGetHTML` is a no-op for a missing/destroyed/schema-less editor
 *     and never raises the cached-schema TypeError.
 *  2. The editor surface no longer calls `editor.getHTML()` directly —
 *     every call site goes through the helper.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeGetHTML, isEditorLive } from '../../src/utils/editorHtml';

const root = join(__dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');

/** A realistic destroyed-editor stub: `schema` is null exactly like Tiptap's. */
const deadEditor = () =>
    ({
        isDestroyed: true,
        schema: null,
        getHTML: () => {
            // prosemirror-model's DOMSerializer.fromSchema reads `schema.cached`
            throw new TypeError("Cannot read properties of null (reading 'cached')");
        },
    }) as never;

const liveEditor = (html = '<p>Hello</p>') =>
    ({
        isDestroyed: false,
        schema: { nodes: {}, marks: {} },
        getHTML: () => html,
    }) as never;

describe('safeGetHTML — destroyed editor cannot crash the surface', () => {
    it('returns empty string for null/undefined editors', () => {
        expect(safeGetHTML(null)).toBe('');
        expect(safeGetHTML(undefined)).toBe('');
    });

    it('returns empty string for a destroyed editor instead of throwing', () => {
        expect(safeGetHTML(deadEditor())).toBe('');
    });

    it('returns empty string for an editor whose schema is already null', () => {
        const editor = { isDestroyed: false, schema: null, getHTML: () => '<p>nope</p>' } as never;
        expect(safeGetHTML(editor)).toBe('');
    });

    it('returns empty string when getHTML itself throws (serialization failure)', () => {
        const editor = {
            isDestroyed: false,
            schema: {},
            getHTML: () => { throw new Error('bad node spec'); },
        } as never;
        expect(safeGetHTML(editor)).toBe('');
    });

    it('passes through real content for a live editor', () => {
        expect(safeGetHTML(liveEditor())).toBe('<p>Hello</p>');
        expect(safeGetHTML(liveEditor('<p></p>'))).toBe('<p></p>');
    });

    it('isEditorLive distinguishes live from dead instances', () => {
        expect(isEditorLive(null)).toBe(false);
        expect(isEditorLive(deadEditor())).toBe(false);
        expect(isEditorLive({ isDestroyed: false, schema: null } as never)).toBe(false);
        expect(isEditorLive(liveEditor())).toBe(true);
    });
});

describe('editor surface uses the safe serialiser', () => {
    const files = [
        'src/components/documents/tiptap/DraftProEditor.tsx',
        'src/components/documents/draftpro/components/DocumentReviewPanel.tsx',
        'src/components/documents/draftpro/components/DraftProRibbon.tsx',
        'src/components/notes/NoteEditor.tsx',
        'src/components/practice-notes/PracticeNotesEditor.tsx',
    ];

    for (const file of files) {
        it(`${file} has no direct getHTML() call left`, () => {
            const src = read(file);
            // Strip comments and string literals so explanatory prose about
            // "getHTML" (e.g. the HistoricalNote about the crash) is ignored.
            const code = src
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/\/\/.*$/gm, '')
                .replace(/'(?:[^'\\]|\\.)*'/g, "''")
                .replace(/`(?:[^`\\]|\\.)*`/g, '``');
            expect(code).not.toMatch(/\.getHTML\(\)/);
        });

        it(`${file} imports the helper`, () => {
            expect(read(file)).toMatch(/safeGetHTML/);
        });
    }
});
