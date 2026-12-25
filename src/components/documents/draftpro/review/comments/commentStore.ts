/**
 * Comments — data model (DraftPro rebuild, Phase 5 §13.1).
 *
 * A comment thread is anchored to a text range by the `comment` mark
 * (data-comment-id) and stored in a hidden `commentsStore` block at the end
 * of the document. Because the store travels INSIDE the document content,
 * comments survive save → reopen and the vault round-trip without a schema
 * change; the export and print pipelines strip/ignore the store so comments
 * never leak into DOCX or PDF output.
 */
export interface CommentReply {
    id: string;
    author: string;
    text: string;
    createdAt: string;
}

export interface CommentThread {
    id: string;
    author: string;
    text: string;
    createdAt: string;
    replies: CommentReply[];
    resolved: boolean;
    resolvedBy?: string | null;
    resolvedAt?: string | null;
}

export const COMMENTS_STORE_TYPE = 'commentsStore';
export const COMMENT_MARK = 'comment';

export function newCommentId(now: number = Date.now()): string {
    return `cm-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyThreads(): CommentThread[] {
    return [];
}

/** Parse the store attribute; malformed JSON degrades to "no comments" instead of throwing. */
export function parseThreads(raw: string | null | undefined): CommentThread[] {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(isThread);
    } catch {
        return [];
    }
}

function isThread(v: unknown): v is CommentThread {
    if (!v || typeof v !== 'object') return false;
    const t = v as Record<string, unknown>;
    return typeof t.id === 'string' && typeof t.author === 'string' && typeof t.text === 'string' && Array.isArray(t.replies);
}

export function serializeThreads(threads: CommentThread[]): string {
    return JSON.stringify(threads);
}

export function addThread(
    threads: CommentThread[],
    input: { author: string; text: string; now?: number },
): { threads: CommentThread[]; id: string } {
    const now = input.now ?? Date.now();
    const id = newCommentId(now);
    const thread: CommentThread = {
        id,
        author: input.author,
        text: input.text,
        createdAt: new Date(now).toISOString(),
        replies: [],
        resolved: false,
    };
    return { threads: [...threads, thread], id };
}

export function replyToThread(threads: CommentThread[], id: string, input: { author: string; text: string; now?: number }): CommentThread[] {
    const now = input.now ?? Date.now();
    return threads.map((t) => (t.id === id
        ? { ...t, replies: [...t.replies, { id: `${t.id}-r${t.replies.length + 1}`, author: input.author, text: input.text, createdAt: new Date(now).toISOString() }] }
        : t));
}

export function setThreadResolved(threads: CommentThread[], id: string, resolved: boolean, by: string, now: number = Date.now()): CommentThread[] {
    return threads.map((t) => (t.id === id
        ? { ...t, resolved, resolvedBy: resolved ? by : null, resolvedAt: resolved ? new Date(now).toISOString() : null }
        : t));
}

export function removeThread(threads: CommentThread[], id: string): CommentThread[] {
    return threads.filter((t) => t.id !== id);
}

export function openThreadCount(threads: CommentThread[]): number {
    return threads.filter((t) => !t.resolved).length;
}

/** The excerpt of the anchored passage, for the panel header. */
export function anchorExcerpt(text: string, max = 90): string {
    const clean = text.replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
