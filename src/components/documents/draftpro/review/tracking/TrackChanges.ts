/**
 * TrackChanges — real tracked changes for DraftPro (rebuild Phase 5 §13.2).
 *
 * Two marks (`trackInsert`, `trackDelete`) carry the revision metadata
 * (id / author / date) and serialise into the saved HTML, so changes
 * survive save → reopen. A ProseMirror plugin captures the user's edits
 * while tracking is ON:
 *   - inserted inline content receives the `trackInsert` mark;
 *   - deleted content is re-inserted (inverted step) carrying the
 *     `trackDelete` mark instead of vanishing — the document keeps the
 *     struck-through original exactly like Word's revisions.
 *
 * Not simulated with colours: the marks ARE the model, the Review panel
 * lists them, accept/reject are real document transformations, and the
 * DOCX exporter writes them as `w:ins` / `w:del`.
 *
 * Deliberately NOT captured (documented limits): undo/redo of tracked edits
 * (history transactions are skipped), whole-document replacements (AI
 * drafting / setContent), and block-only atoms such as images.
 */
import { Extension, Mark } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Mapping, ReplaceStep, type Step } from '@tiptap/pm/transform';
import {
    TRACK_DELETE,
    TRACK_INSERT,
    collectTrackedChanges,
    isUntrackedInline,
    markSliceDeleted,
    newChangeAttrs,
    resolveTrackedChanges,
    type TrackedChange,
} from './engine';

export const trackChangesKey = new PluginKey<{ enabled: boolean }>('trackChanges');

export interface TrackChangesStorage {
    enabled: boolean;
    changes: TrackedChange[];
}

declare module '@tiptap/core' {
    interface Storage {
        trackChanges: TrackChangesStorage;
    }
    interface Commands<ReturnType> {
        trackChanges: {
            /** Turn change tracking on or off. */
            setTrackChanges: (enabled: boolean) => ReturnType;
            toggleTrackChanges: () => ReturnType;
            /** Accept one change (by id) or all changes. */
            acceptChange: (id?: string) => ReturnType;
            /** Reject one change (by id) or all changes. */
            rejectChange: (id?: string) => ReturnType;
        };
    }
}

/** prosemirror-history tags its undo/redo transactions with this meta key. */
const HISTORY_META = 'history$';

const trackAttrs = () => ({
    id: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-track-id'), renderHTML: (a: any) => ({ 'data-track-id': a.id }) },
    author: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-author'), renderHTML: (a: any) => ({ 'data-author': a.author }) },
    date: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-date'), renderHTML: (a: any) => ({ 'data-date': a.date }) },
});

export const TrackInsert = Mark.create({
    name: TRACK_INSERT,
    inclusive: false,
    excludes: '',
    addAttributes() {
        return trackAttrs();
    },
    parseHTML() {
        return [{ tag: 'span[data-track="insert"]' }];
    },
    renderHTML({ HTMLAttributes }) {
        return ['span', { ...HTMLAttributes, 'data-track': 'insert', class: 'dp-track-insert' }, 0];
    },
});

export const TrackDelete = Mark.create({
    name: TRACK_DELETE,
    inclusive: false,
    excludes: '',
    addAttributes() {
        return trackAttrs();
    },
    parseHTML() {
        return [{ tag: 'span[data-track="delete"]' }];
    },
    renderHTML({ HTMLAttributes }) {
        return ['span', { ...HTMLAttributes, 'data-track': 'delete', class: 'dp-track-delete' }, 0];
    },
});

/** Map a position from the post-step document through the rest of the
 *  transaction batch and through the transaction being built. */
function mapForward(pos: number, assoc: number, txn: any, stepIndex: number, transactions: readonly any[], txnIndex: number, tr: any): number {
    const rest = new Mapping(txn.mapping.maps.slice(stepIndex + 1));
    let out = rest.map(pos, assoc);
    for (let j = txnIndex + 1; j < transactions.length; j++) out = transactions[j].mapping.map(out, assoc);
    return tr.mapping.map(out, assoc);
}

export const TrackChanges = Extension.create({
    name: 'trackChanges',

    addOptions() {
        return {
            author: () => 'Unknown',
        };
    },

    addStorage() {
        return { enabled: false, changes: [] } as TrackChangesStorage;
    },

    addCommands() {
        return {
            setTrackChanges:
                (enabled: boolean) =>
                    ({ tr }) => {
                        tr.setMeta(trackChangesKey, { enabled });
                        return true;
                    },
            toggleTrackChanges:
                () =>
                    ({ state, tr }) => {
                        tr.setMeta(trackChangesKey, { enabled: !trackChangesKey.getState(state)?.enabled });
                        return true;
                    },
            acceptChange:
                (id?: string) =>
                    ({ tr }) => {
                        resolveTrackedChanges(tr, tr.doc.type.schema, 'accept', id);
                        return true;
                    },
            rejectChange:
                (id?: string) =>
                    ({ tr }) => {
                        resolveTrackedChanges(tr, tr.doc.type.schema, 'reject', id);
                        return true;
                    },
        };
    },

    addProseMirrorPlugins() {
        const extension = this; // eslint-disable-line @typescript-eslint/no-this-alias
        let seq = 0;

        return [
            new Plugin({
                key: trackChangesKey,
                state: {
                    init: () => ({ enabled: false }),
                    apply(tr, value) {
                        const meta = tr.getMeta(trackChangesKey);
                        return meta && typeof meta.enabled === 'boolean' ? { ...value, enabled: meta.enabled } : value;
                    },
                },
                appendTransaction: (transactions, _oldState, newState) => {
                    if (!trackChangesKey.getState(newState)?.enabled) return null;
                    const schema = newState.schema;
                    const insertType = schema.marks[TRACK_INSERT];
                    const deleteType = schema.marks[TRACK_DELETE];
                    if (!insertType || !deleteType) return null;

                    const author = extension.options.author() || 'Unknown';
                    const tr = newState.tr;
                    let changed = false;
                    let txnSeq = 0;

                    transactions.forEach((txn, txnIndex) => {
                        if (txn.getMeta('draftpro:trackResolve') || txn.getMeta(HISTORY_META) || txn.getMeta('draftpro:trackSkip')) return;
                        let docBefore = txn.before;
                        txn.steps.forEach((step: Step, i: number) => {
                            const applied = step.apply(docBefore);
                            if (applied.doc) docBefore = applied.doc;
                            if (!(step instanceof ReplaceStep)) return;
                            const docBeforeStep = applySteps(txn.before, txn.steps, i);
                            // Whole-document replacement with block content (AI
                            // drafting, setContent, bundle tab switch) is never a
                            // user revision. An empty-slice select-all delete IS.
                            const firstChild = step.slice.content.firstChild;
                            if (step.from === 0 && step.to >= txn.before.content.size && firstChild && firstChild.isBlock) return;

                            const attrs = newChangeAttrs(author, Date.now(), (seq << 16) + (++txnSeq));
                            const inverted = step.invert(docBeforeStep) as any as ReplaceStep | null;
                            if (!inverted) return;

                            // (a) Insertion — the inverted step's range is the
                            //     inserted content in the post-step document.
                            if (step.slice.content.size > 0) {
                                const insertMark = insertType.create(attrs);
                                const from = mapForward(inverted.from, 1, txn, i, transactions, txnIndex, tr);
                                const to = mapForward(inverted.to, -1, txn, i, transactions, txnIndex, tr);
                                if (to > from) {
                                    newState.doc.nodesBetween(from, to, (node: any, pos: number) => {
                                        if (isUntrackedInline(node, insertType, deleteType)) {
                                            tr.addMark(Math.max(from, pos), Math.min(to, pos + node.nodeSize), insertMark);
                                            changed = true;
                                        }
                                    });
                                }
                            }

                            // (b) Deletion — re-insert the removed inline content
                            //     (struck) right after any replacement content.
                            if (step.to > step.from) {
                                let pos = mapForward(inverted.to, 1, txn, i, transactions, txnIndex, tr);
                                const marked = markSliceDeleted(inverted.slice as any, insertType as any, deleteType as any, attrs) as any;
                                if (marked) {
                                    tr.replace(pos, pos, marked);
                                    changed = true;
                                }
                            }
                        });
                    });
                    seq++;
                    return changed ? tr : null;
                },
            }),
        ];
    },

    onTransaction({ transaction }) {
        const state = trackChangesKey.getState(transaction as any);
        if (state) this.storage.enabled = state.enabled;
        this.storage.changes = collectTrackedChanges(transaction.doc, transaction.doc.type.schema as any);
    },
});

function applySteps(doc: any, steps: Step[], upto: number) {
    let out = doc;
    for (let k = 0; k < upto; k++) {
        const applied = steps[k].apply(out);
        if (applied.doc) out = applied.doc;
    }
    return out;
}

/** Live change list for the Review panel. */
export function listTrackedChanges(doc: any): TrackedChange[] {
    return collectTrackedChanges(doc, doc.type.schema as any);
}
