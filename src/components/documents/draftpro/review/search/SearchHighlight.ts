/**
 * Find & replace (DraftPro rebuild, Phase 6 — document navigation/search).
 *
 * Pure document scanning over ProseMirror textblocks plus a TipTap
 * extension that paints the hits as decorations. Replace works across
 * mark boundaries (the match is a text range, not a node) and replaces
 * from the end backwards so earlier positions stay valid.
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface SearchOptions {
    caseSensitive?: boolean;
    wholeWord?: boolean;
}

export interface SearchHit {
    from: number;
    to: number;
    /** Index of the textblock containing the hit, for panel grouping. */
    block: number;
    text: string;
}

/** All occurrences of `query` across textblocks (never across block boundaries). */
export function findMatches(doc: any, query: string, opts: SearchOptions = {}): SearchHit[] {
    const q = (opts.caseSensitive ? query : query.toLowerCase()).trim();
    if (!q) return [];
    const hits: SearchHit[] = [];
    let block = 0;
    doc.descendants((node: any, pos: number) => {
        if (node.isTextblock) {
            const text = node.textContent;
            const hay = opts.caseSensitive ? text : text.toLowerCase();
            let idx = 0;
            while (idx <= hay.length - q.length) {
                const at = hay.indexOf(q, idx);
                if (at < 0) break;
                const end = at + q.length;
                const okStart = !opts.wholeWord || at === 0 || !isWordChar(text[at - 1]);
                const okEnd = !opts.wholeWord || end === text.length || !isWordChar(text[end]);
                if (okStart && okEnd) {
                    hits.push({ from: pos + 1 + at, to: pos + 1 + end, block, text: text.slice(at, end) });
                }
                idx = at + Math.max(1, q.length);
            }
            block++;
            return false;
        }
        return true;
    });
    return hits;
}

function isWordChar(ch: string): boolean {
    return /[\p{L}\p{N}_]/u.test(ch);
}

/** Replace every occurrence; returns the number of replacements. */
export function replaceAllInDoc(tr: any, query: string, replacement: string, opts: SearchOptions = {}): number {
    const hits = findMatches(tr.doc, query, opts).sort((a: SearchHit, b: SearchHit) => b.from - a.from);
    for (const h of hits) {
        if (replacement) tr.insertText(replacement, h.from, h.to);
        else tr.delete(h.from, h.to);
    }
    if (hits.length > 0) {
        const last = hits[hits.length - 1];
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(last.from + replacement.length, tr.doc.content.size)), 1));
    }
    return hits.length;
}

export const searchKey = new PluginKey<{ query: string; active: number; opts: SearchOptions }>('draftproSearch');

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        search: {
            setSearch: (query: string, opts?: SearchOptions) => ReturnType;
            nextSearchResult: () => ReturnType;
            previousSearchResult: () => ReturnType;
            replaceCurrent: (replacement: string) => ReturnType;
            replaceAll: (replacement: string) => ReturnType;
        };
    }
}

export function hitsOf(state: any): SearchHit[] {
    const s = searchKey.getState(state);
    if (!s || !s.query) return [];
    return findMatches(state.doc, s.query, s.opts || {});
}

export const SearchHighlight = Extension.create({
    name: 'searchHighlight',

    addCommands() {
        return {
            setSearch:
                (query: string, opts: SearchOptions = {}) =>
                    ({ tr }) => {
                        tr.setMeta(searchKey, { query, opts, active: 0 });
                        return true;
                    },
            nextSearchResult:
                () =>
                    ({ state, tr }) => {
                        const s = searchKey.getState(state);
                        if (!s || !s.query) return false;
                        const hits = hitsOf(state);
                        if (hits.length === 0) return false;
                        const active = ((s.active ?? -1) + 1) % hits.length;
                        tr.setMeta(searchKey, { active });
                        selectHit(tr, hits[active]);
                        return true;
                    },
            previousSearchResult:
                () =>
                    ({ state, tr }) => {
                        const s = searchKey.getState(state);
                        if (!s || !s.query) return false;
                        const hits = hitsOf(state);
                        if (hits.length === 0) return false;
                        const active = ((s.active ?? 0) - 1 + hits.length) % hits.length;
                        tr.setMeta(searchKey, { active });
                        selectHit(tr, hits[active]);
                        return true;
                    },
            replaceCurrent:
                (replacement: string) =>
                    ({ state, tr }) => {
                        const s = searchKey.getState(state);
                        if (!s || !s.query) return false;
                        const hits = hitsOf(state);
                        if (hits.length === 0) return false;
                        const idx = Math.min(Math.max(s.active ?? 0, 0), hits.length - 1);
                        const h = hits[idx];
                        if (replacement) tr.insertText(replacement, h.from, h.to);
                        else tr.delete(h.from, h.to);
                        tr.setMeta(searchKey, { active: Math.max(0, Math.min(idx, hits.length - 2)) });
                        return true;
                    },
            replaceAll:
                (replacement: string) =>
                    ({ tr, state }) => {
                        const s = searchKey.getState(state);
                        if (!s || !s.query) return false;
                        replaceAllInDoc(tr, s.query, replacement, s.opts || {});
                        tr.setMeta(searchKey, { active: 0 });
                        return true;
                    },
        };
    },

    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: searchKey,
                state: {
                    init: () => ({ query: '', active: 0, opts: {} }),
                    apply(tr, value) {
                        const meta = tr.getMeta(searchKey);
                        if (meta && typeof meta === 'object') {
                            return { ...value, ...meta };
                        }
                        return value;
                    },
                },
                props: {
                    decorations(state: any) {
                        const s = searchKey.getState(state);
                        if (!s || !s.query) return null;
                        const hits = findMatches(state.doc, s.query, s.opts || {});
                        const decs = hits.map((h, i) =>
                            Decoration.inline(h.from, h.to, { class: i === s.active ? 'dp-search-hit dp-search-hit-active' : 'dp-search-hit' }),
                        );
                        return DecorationSet.create(state.doc, decs) as any;
                    },
                },
            }),
        ];
    },
});

function selectHit(tr: any, hit: SearchHit) {
    tr.setSelection(TextSelection.create(tr.doc, hit.from, hit.to));
    tr.scrollIntoView();
}
