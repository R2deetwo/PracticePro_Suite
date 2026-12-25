/**
 * Comments — TipTap extension (DraftPro rebuild, Phase 5 §13.1).
 *
 * `comment` mark anchors a thread to a text range (data-comment-id);
 * `commentsStore` is a hidden block at the end of the document carrying the
 * thread data as JSON (see commentStore.ts). Comments are never part of the
 * printed or exported document: the store is display:none and the exporter
 * skips it, the mark only paints a highlight.
 *
 * Commands: setComment (on the selection) · addCommentReply ·
 * setCommentResolved · removeComment (thread + its mark).
 */
import { Extension, Mark, Node, type CommandProps } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import {
    COMMENT_MARK,
    COMMENTS_STORE_TYPE,
    addThread,
    parseThreads,
    removeThread,
    replyToThread,
    serializeThreads,
    setThreadResolved,
    type CommentThread,
} from './commentStore';

export const commentsKey = new PluginKey<{ version: number }>('draftproComments');

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        comments: {
            /** Anchor a new comment thread to the current selection. */
            setComment: (text: string) => ReturnType;
            addCommentReply: (id: string, text: string) => ReturnType;
            setCommentResolved: (id: string, resolved: boolean) => ReturnType;
            removeComment: (id: string) => ReturnType;
        };
    }
}

export const CommentMark = Mark.create({
    name: COMMENT_MARK,
    inclusive: false,
    excludes: '',
    addAttributes() {
        return {
            tid: {
                default: null,
                parseHTML: (el: HTMLElement) => el.getAttribute('data-comment-id'),
                renderHTML: (a: any) => ({ 'data-comment-id': a.tid }),
            },
        };
    },
    parseHTML() {
        return [{ tag: 'span[data-comment-id]' }];
    },
    renderHTML({ HTMLAttributes }) {
        return ['span', { ...HTMLAttributes, class: 'dp-comment-mark' }, 0];
    },
});

export const CommentsStore = Node.create({
    name: COMMENTS_STORE_TYPE,
    group: 'block',
    atom: true,
    selectable: false,
    addAttributes() {
        return {
            data: {
                default: '[]',
                parseHTML: (el: HTMLElement) => el.getAttribute('data-json') || '[]',
                renderHTML: (a: any) => ({ 'data-json': a.data }),
            },
        };
    },
    parseHTML() {
        return [{ tag: 'div[data-comments-store]' }];
    },
    renderHTML({ HTMLAttributes }) {
        return ['div', {
            ...HTMLAttributes,
            'data-comments-store': '',
            hidden: 'hidden',
            contenteditable: 'false',
            style: 'display:none',
            'aria-hidden': 'true',
        }];
    },
    addNodeView() {
        return () => {
            const dom = document.createElement('div');
            dom.setAttribute('data-comments-store', '');
            dom.setAttribute('hidden', '');
            dom.style.display = 'none';
            dom.setAttribute('aria-hidden', 'true');
            return { dom, ignoreMutation: () => true };
        };
    },
});

/** Read the threads from the document's store node. */
export function getThreads(doc: any): CommentThread[] {
    let raw: string | null = null;
    doc.descendants((node: any) => {
        if (node.type.name === COMMENTS_STORE_TYPE) {
            raw = node.attrs.data;
            return false;
        }
        return true;
    });
    return parseThreads(raw);
}

/** Write threads back into the store node (created at the end if missing). */
function writeThreads(tr: any, doc: any, threads: CommentThread[]) {
    const type = doc.type.schema.nodes[COMMENTS_STORE_TYPE];
    if (!type) return;
    const json = serializeThreads(threads);
    let found = false;
    doc.descendants((node: any, pos: number) => {
        if (node.type.name === COMMENTS_STORE_TYPE) {
            tr.replaceWith(pos, pos + node.nodeSize, type.create({ data: json }));
            found = true;
            return false;
        }
        return true;
    });
    if (!found) tr.insert(tr.doc.content.size, type.create({ data: json }));
    tr.setMeta('draftpro:trackSkip', true);
    tr.setMeta(commentsKey, { version: (Date.now() % 1e9) + Math.random() });
}

/** Excerpt of the text under the first range carrying the thread's mark. */
export function threadAnchorText(doc: any, tid: string, max = 120): string {
    let text = '';
    doc.descendants((node: any) => {
        if (text.length >= max) return false;
        if (node.isText && node.marks.some((m: any) => m.type.name === COMMENT_MARK && m.attrs.tid === tid)) {
            text += node.text || '';
        }
        return true;
    });
    return text.slice(0, max);
}

export const Comments = Extension.create({
    name: 'comments',

    addOptions() {
        return { author: () => 'Unknown' };
    },

    addCommands() {
        return {
            setComment:
                (text: string) =>
                    ({ tr, state }: CommandProps) => {
                        const trimmed = text.trim();
                        const { from, to } = state.selection;
                        if (!trimmed || from === to) return false;
                        const markType = state.schema.marks[COMMENT_MARK];
                        if (!markType) return false;
                        const author = this.options.author() || 'Unknown';
                        const { threads, id } = addThread(getThreads(state.doc), { author, text: trimmed });
                        tr.addMark(from, to, markType.create({ tid: id }));
                        writeThreads(tr, state.doc, threads);
                        return true;
                    },
            addCommentReply:
                (id: string, text: string) =>
                    ({ tr, state }: CommandProps) => {
                        if (!text.trim()) return false;
                        const threads = replyToThread(getThreads(state.doc), id, { author: this.options.author() || 'Unknown', text: text.trim() });
                        writeThreads(tr, state.doc, threads);
                        return true;
                    },
            setCommentResolved:
                (id: string, resolved: boolean) =>
                    ({ tr, state }: CommandProps) => {
                        const threads = setThreadResolved(getThreads(state.doc), id, resolved, this.options.author() || 'Unknown');
                        writeThreads(tr, state.doc, threads);
                        return true;
                    },
            removeComment:
                (id: string) =>
                    ({ tr, state }: CommandProps) => {
                        const markType = state.schema.marks[COMMENT_MARK];
                        let removed = false;
                        if (markType) {
                            state.doc.descendants((node: any, pos: number) => {
                                if (!node.isText) return true;
                                if (node.marks.some((m: any) => m.type === markType && m.attrs.tid === id)) {
                                    tr.removeMark(pos, pos + node.nodeSize, markType);
                                    removed = true;
                                }
                                return false;
                            });
                        }
                        const threads = removeThread(getThreads(state.doc), id);
                        writeThreads(tr, state.doc, threads);
                        return removed || threads.length >= 0;
                    },
        };
    },

    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: commentsKey,
                state: {
                    init: () => ({ version: 0 }),
                    apply(tr, value) {
                        const meta = tr.getMeta(commentsKey);
                        return meta ? { version: meta.version } : value;
                    },
                },
            }),
        ];
    },
});
