/**
 * Tracked changes — pure engine (DraftPro rebuild, Phase 5 §13.2).
 *
 * Everything here is DOM-free and React-free: it works on ProseMirror
 * documents and transactions only, so the rules can be unit-tested in the
 * node vitest environment and reused by the editor commands, the Review
 * panel and the export pipeline.
 *
 * Model (matches Word's): an insertion is ordinary text carrying the
 * `trackInsert` mark; a deletion is the ORIGINAL text, kept in the document
 * and carrying the `trackDelete` mark (rendered struck-through). The marks
 * serialise into the saved HTML with author/date/id attributes, so tracked
 * changes survive save → reopen and are exported to DOCX as real
 * `w:ins` / `w:del` revisions.
 */
// ProseMirror types are intentionally `any` at the function boundaries: the
// repository carries a nested prosemirror-model copy under prosemirror-transform
// (duplicate-type conflict — see DraftProEditor's `as never` casts), and the
// engine only relies on the Node/Mark/Transaction API shape.
import { Fragment, Slice } from 'prosemirror-model';

export const TRACK_INSERT = 'trackInsert';
export const TRACK_DELETE = 'trackDelete';

export interface TrackAttrs {
    id: string;
    author: string;
    date: string;
}

export interface ChangeRange {
    from: number;
    to: number;
}

export interface TrackedChange extends TrackAttrs {
    type: 'insert' | 'delete';
    /** Exact text ranges carrying this change (several when one edit spans
     *  paragraphs or skips untracked text). Accept/reject operate on these,
     *  never on a bounding span, so untracked text between two ranges is
     *  never touched. */
    ranges: ChangeRange[];
    /** First range start — document order key. */
    from: number;
    /** Last range end. */
    to: number;
    /** Short text excerpt for the Review panel. */
    excerpt: string;
}

/** Merge consecutive text positions carrying the same change id. */
function pushRange(list: Map<string, TrackedChange>, type: 'insert' | 'delete', pos: number, size: number, attrs: TrackAttrs, text: string) {
    const key = `${attrs.id}:${type}`;
    const existing = list.get(key);
    const last = existing ? existing.ranges[existing.ranges.length - 1] : null;
    if (existing && last && last.to === pos) {
        last.to = pos + size;
    } else if (existing) {
        existing.ranges.push({ from: pos, to: pos + size });
    } else {
        list.set(key, { ...attrs, type, ranges: [{ from: pos, to: pos + size }], from: pos, to: pos + size, excerpt: '' });
    }
    const entry = list.get(key)!;
    if (entry.excerpt.length < 120) entry.excerpt += text;
    entry.from = entry.ranges[0].from;
    entry.to = entry.ranges[entry.ranges.length - 1].to;
}

/** Every tracked change in the document, one entry per change id, in document order. */
export function collectTrackedChanges(doc: any, schema: any): TrackedChange[] {
    const insertType = schema.marks[TRACK_INSERT];
    const deleteType = schema.marks[TRACK_DELETE];
    const list = new Map<string, TrackedChange>();
    if (!insertType || !deleteType) return [];
    doc.descendants((node: any, pos: any) => {
        if (!node.isText) return true;
        for (const mark of node.marks) {
            if (mark.type === insertType) pushRange(list, 'insert', pos, node.nodeSize, mark.attrs as TrackAttrs, node.text || '');
            else if (mark.type === deleteType) pushRange(list, 'delete', pos, node.nodeSize, mark.attrs as TrackAttrs, node.text || '');
        }
        return false;
    });
    return [...list.values()].sort((a, b) => a.from - b.from);
}

export function countTrackedChanges(doc: any, schema: any): { insertions: number; deletions: number } {
    const changes = collectTrackedChanges(doc, schema);
    return {
        insertions: changes.filter((c) => c.type === 'insert').length,
        deletions: changes.filter((c) => c.type === 'delete').length,
    };
}

/**
 * Apply (accept) or revert (reject) tracked changes inside a transaction.
 * `id` limits the operation to one change; undefined means all changes.
 *
 * Accept: insertions lose their mark (text stays); deletions are removed.
 * Reject: insertions are removed; deletions lose their mark (text stays).
 *
 * Deleted ranges are processed from the end of the document backwards so
 * earlier positions stay valid; a textblock whose entire content was
 * removed by the operation is itself removed when the document keeps at
 * least one block (Word merges the paragraph the same way).
 */
export function resolveTrackedChanges(
    tr: any,
    schema: any,
    action: 'accept' | 'reject',
    id?: string,
): number {
    const insertType = schema.marks[TRACK_INSERT];
    const deleteType = schema.marks[TRACK_DELETE];
    if (!insertType || !deleteType) return 0;
    const doc = tr.doc;
    const changes = collectTrackedChanges(doc, schema).filter((c) => (id === undefined ? true : c.id === id));

    // 1. Ranges whose text disappears under this action.
    const vanishingType = action === 'accept' ? 'delete' : 'insert';
    const vanishRanges = changes
        .filter((c) => c.type === vanishingType)
        .flatMap((c) => c.ranges)
        .sort((a, b) => b.from - a.from);

    // Textblocks that lose ALL their content to this action — remembered
    // by their pre-deletion start position, re-mapped after the deletions.
    const emptiedBlocks: number[] = [];
    for (const r of vanishRanges) {
        const $from = doc.resolve(r.from);
        const parent = $from.parent;
        if (parent.isTextblock && $from.parentOffset === 0 && r.to >= r.from + parent.content.size) {
            const start = $from.before();
            if (!emptiedBlocks.includes(start)) emptiedBlocks.push(start);
        }
    }

    let resolved = 0;
    for (const r of vanishRanges) {
        if (r.to > r.from) tr.delete(r.from, r.to);
        resolved++;
    }
    // 2. Remove the marks of the changes that stay.
    const keepingType = action === 'accept' ? insertType : deleteType;
    const kept = changes.filter((c) => c.type !== vanishingType);
    if (kept.length > 0) {
        tr.removeMark(0, tr.doc.content.size, keepingType);
        resolved += kept.length;
    }
    // 3. Drop emptied top-level blocks (only when the document keeps another block).
    for (const start of emptiedBlocks) {
        const mapped = tr.mapping.map(start, -1);
        const node = tr.doc.nodeAt(mapped);
        if (node && node.isTextblock && node.content.size === 0 && tr.doc.childCount > 1) {
            const $pos = tr.doc.resolve(mapped);
            if ($pos.depth === 0) tr.delete(mapped, mapped + node.nodeSize);
        }
    }
    tr.setMeta('draftpro:trackResolve', { action, id });
    return resolved;
}

/** New change attributes for one editing transaction. */
export function newChangeAttrs(author: string, now: number = Date.now(), seq: number = 0): TrackAttrs {
    return {
        id: `tc-${now.toString(36)}-${seq.toString(36)}`,
        author: author || 'Unknown',
        date: new Date(now).toISOString(),
    };
}

/**
 * Mark the inline text of a slice as deleted (used when the capture plugin
 * re-inserts content the user just removed). Text that was itself an
 * unaccepted insertion is dropped instead — deleting your own tracked
 * insertion simply removes it, exactly like Word.
 * Returns null when nothing survives.
 */
export function markSliceDeleted(slice: any, insertType: any, deleteType: any, attrs: TrackAttrs): Slice | null {
    let kept = 0;
    const walk = (frag: any): Fragment => {
        const out: any[] = [];
        frag.forEach((node: any) => {
            if (node.isText) {
                if (node.marks.some((m: any) => m.type === insertType)) return;
                kept += node.text ? node.text.length : 0;
                const marks = node.marks.filter((m: any) => m.type !== insertType && m.type !== deleteType);
                out.push(node.mark([...marks, deleteType.create(attrs)]));
                return;
            }
            if (node.isInline) {
                kept += 1;
                out.push(node);
                return;
            }
            out.push(node.copy(walk(node.content)));
        });
        return Fragment.from(out);
    };
    const content = walk(slice.content);
    if (kept === 0) return null;
    return new Slice(content, slice.openStart, slice.openEnd);
}

/** True when `node` is inline and carries no tracked mark yet. */
export function isUntrackedInline(node: any, insertType: any, deleteType: any): boolean {
    if (!node.isInline) return false;
    return !node.marks.some((m: any) => m.type === insertType || m.type === deleteType);
}
