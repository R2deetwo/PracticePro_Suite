/**
 * Safe editor serialisation helpers.
 *
 * WHY THIS EXISTS (Komplete editor crash, 2026-12-20):
 * `Editor.destroy()` sets `editor.schema = null`, and `@tiptap/react`'s
 * instance manager destroys the editor one tick after unmount (or one tick
 * after a dependency change). Any late `editor.getHTML()` — an effect that
 * still holds the dead instance, a transaction handler firing during
 * teardown, a debounced callback outliving its surface — reaches
 * `DOMSerializer.fromSchema(null)` and throws
 * `TypeError: Cannot read properties of null (reading 'cached')`.
 * React's error boundary catches that (the error is raised inside a
 * lifecycle method), so the whole editor surface is replaced by
 * "Something went wrong" — even though the user's data is intact.
 *
 * These helpers turn that crash into a no-op. They never fabricate content:
 * a dead editor yields '' so callers keep their existing "empty document"
 * semantics (and existing try/catch fallbacks keep working).
 */
import type { Editor } from '@tiptap/react';

/** True when the editor instance can still serialise content. */
export function isEditorLive(editor: Editor | null | undefined): boolean {
    if (!editor) return false;
    try {
        return !editor.isDestroyed && !!(editor as unknown as { schema?: unknown }).schema;
    } catch {
        return false;
    }
}

/**
 * `editor.getHTML()` that can never throw the "reading 'cached'" TypeError.
 * Returns '' for a missing/destroyed/schema-less editor or on any
 * serialisation error.
 */
export function safeGetHTML(editor: Editor | null | undefined): string {
    if (!isEditorLive(editor)) return '';
    try {
        return editor?.getHTML() ?? '';
    } catch {
        return '';
    }
}
