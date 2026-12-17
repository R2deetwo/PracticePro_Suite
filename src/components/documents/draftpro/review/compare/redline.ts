/**
 * Document comparison — pure redline engine (DraftPro rebuild, Phase 5 §13.3).
 *
 * Compares two HTML documents at two levels: block (paragraph) alignment
 * via longest-common-subsequence, then word-level diff inside replaced
 * block pairs. The output is view-only HTML with <ins>/<del> highlights;
 * neither source document is modified.
 */

export interface CompareStats {
    addedBlocks: number;
    removedBlocks: number;
    modifiedBlocks: number;
    addedWords: number;
    removedWords: number;
}

export interface CompareResult {
    html: string;
    stats: CompareStats;
    identical: boolean;
}

interface Block {
    text: string;
    tag: string;
}

/** Top-level text blocks of an HTML document (paragraphs, headings, list items, cells). */
export function extractBlocks(container: HTMLElement): Block[] {
    const blocks: Block[] = [];
    const isInline = (el: Element) => /^(A|B|STRONG|I|EM|U|S|SPAN|SUP|SUB|BR|CODE|MARK|SMALL|FONT)$/.test(el.tagName);
    const walk = (node: Element) => {
        const children = Array.from(node.children);
        if (children.length === 0 || children.every(isInline)) {
            const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
            blocks.push({ text, tag: node.tagName.toLowerCase() });
            return;
        }
        children.forEach((child) => {
            if (child.tagName === 'UL' || child.tagName === 'OL') {
                Array.from(child.children).forEach((li) => walk(li));
            } else if (child.tagName === 'TABLE') {
                Array.from(child.querySelectorAll('tr')).forEach((tr) => {
                    Array.from(tr.children).forEach((cell) => walk(cell));
                });
            } else {
                walk(child);
            }
        });
    };
    Array.from(container.children).forEach(walk);
    return blocks.filter((b) => b.text.length > 0);
}

function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Words and inter-word whitespace as separate tokens. */
export function tokenize(text: string): string[] {
    const out: string[] = [];
    const re = /\s+|[^\s]+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) out.push(m[0]);
    return out;
}

type Op =
    | { type: 'same'; a: number; b: number }
    | { type: 'del'; a: number }
    | { type: 'ins'; b: number };

/** LCS diff over two sequences compared by key. */
export function diffSeq<T>(a: T[], b: T[], key: (t: T) => string = (t) => String(t)): Op[] {
    const n = a.length;
    const m = b.length;
    // Trim common prefix / suffix — typical revisions touch a small region.
    let start = 0;
    while (start < n && start < m && key(a[start]) === key(b[start])) start++;
    let endA = n;
    let endB = m;
    while (endA > start && endB > start && key(a[endA - 1]) === key(b[endB - 1])) { endA--; endB--; }
    const ops: Op[] = [];
    for (let i = 0; i < start; i++) ops.push({ type: 'same', a: i, b: i });
    const ai = a.slice(start, endA);
    const bi = b.slice(start, endB);
    const ln = ai.length;
    const lm = bi.length;
    // dp[i][j] = LCS length of ai[i..], bi[j..]
    const dp: Uint32Array[] = new Array(ln + 1);
    for (let i = ln; i >= 0; i--) {
        dp[i] = new Uint32Array(lm + 1);
        for (let j = lm; j >= 0; j--) {
            if (i === ln || j === lm) dp[i][j] = 0;
            else if (key(ai[i]) === key(bi[j])) dp[i][j] = dp[i + 1][j + 1] + 1;
            else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }
    let i = 0;
    let j = 0;
    while (i < ln && j < lm) {
        if (key(ai[i]) === key(bi[j])) {
            ops.push({ type: 'same', a: start + i, b: start + j });
            i++; j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            ops.push({ type: 'del', a: start + i });
            i++;
        } else {
            ops.push({ type: 'ins', b: start + j });
            j++;
        }
    }
    while (i < ln) { ops.push({ type: 'del', a: start + i }); i++; }
    while (j < lm) { ops.push({ type: 'ins', b: start + j }); j++; }
    for (let k = 0; k < n - endA; k++) ops.push({ type: 'same', a: endA + k, b: endB + k });
    return ops;
}

function renderTokens(oldTokens: string[], newTokens: string[]): string {
    const ops = diffSeq(oldTokens, newTokens);
    const parts: string[] = [];
    let del = '';
    let ins = '';
    const flush = () => {
        if (del) parts.push(`<del class="dp-cmp-del">${escapeHtml(del)}</del>`);
        if (ins) parts.push(`<ins class="dp-cmp-ins">${escapeHtml(ins)}</ins>`);
        del = '';
        ins = '';
    };
    for (const op of ops) {
        if (op.type === 'same') {
            flush();
            parts.push(escapeHtml(oldTokens[op.a]));
        } else if (op.type === 'del') {
            del += oldTokens[op.a];
        } else {
            ins += newTokens[op.b];
        }
    }
    flush();
    return parts.join('');
}

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function renderBlock(tag: string, inner: string, cls?: string): string {
    const t = HEADING_TAGS.has(tag) ? tag : 'p';
    const klass = cls ? ` class="${cls}"` : '';
    return `<${t}${klass}>${inner}</${t}>`;
}

/** Compare two HTML strings; returns redline HTML and change statistics. */
export function compareHtml(oldHtml: string, newHtml: string): CompareResult {
    const oldContainer = document.createElement('div');
    oldContainer.innerHTML = oldHtml || '';
    const newContainer = document.createElement('div');
    newContainer.innerHTML = newHtml || '';
    const oldBlocks = extractBlocks(oldContainer);
    const newBlocks = extractBlocks(newContainer);
    const stats: CompareStats = { addedBlocks: 0, removedBlocks: 0, modifiedBlocks: 0, addedWords: 0, removedWords: 0 };

    if (oldBlocks.length === 0 && newBlocks.length === 0) {
        return { html: '', stats, identical: true };
    }

    const ops = diffSeq(oldBlocks, newBlocks, (b) => b.text);
    const out: string[] = [];
    let i = 0;
    while (i < ops.length) {
        const op = ops[i];
        if (op.type === 'same') {
            out.push(renderBlock(newBlocks[op.b].tag, escapeHtml(newBlocks[op.b].text)));
            i++;
            continue;
        }
        // Collect a run of deletions followed by insertions (a replacement).
        const dels: number[] = [];
        const ins: number[] = [];
        while (i < ops.length && ops[i].type === 'del') { dels.push((ops[i] as { a: number }).a); i++; }
        while (i < ops.length && ops[i].type === 'ins') { ins.push((ops[i] as { b: number }).b); i++; }
        const pairs = Math.min(dels.length, ins.length);
        for (let k = 0; k < pairs; k++) {
            const ob = oldBlocks[dels[k]];
            const nb = newBlocks[ins[k]];
            const inner = renderTokens(tokenize(ob.text), tokenize(nb.text));
            if (inner.includes('<ins') || inner.includes('<del')) {
                stats.modifiedBlocks++;
                stats.removedWords += countMarked(inner, 'del');
                stats.addedWords += countMarked(inner, 'ins');
                out.push(renderBlock(nb.tag, inner, 'dp-cmp-modified'));
            } else {
                out.push(renderBlock(nb.tag, escapeHtml(nb.text)));
            }
        }
        for (let k = pairs; k < dels.length; k++) {
            stats.removedBlocks++;
            stats.removedWords += tokenize(oldBlocks[dels[k]].text).filter((t) => t.trim()).length;
            out.push(renderBlock(oldBlocks[dels[k]].tag, `<del class="dp-cmp-del">${escapeHtml(oldBlocks[dels[k]].text)}</del>`, 'dp-cmp-removed'));
        }
        for (let k = pairs; k < ins.length; k++) {
            stats.addedBlocks++;
            stats.addedWords += tokenize(newBlocks[ins[k]].text).filter((t) => t.trim()).length;
            out.push(renderBlock(newBlocks[ins[k]].tag, `<ins class="dp-cmp-ins">${escapeHtml(newBlocks[ins[k]].text)}</ins>`, 'dp-cmp-added'));
        }
    }

    const identical = stats.addedBlocks + stats.removedBlocks + stats.modifiedBlocks === 0;
    return { html: out.join(''), stats, identical };
}

function countMarked(inner: string, tag: 'ins' | 'del'): number {
    const re = new RegExp(`<${tag} class="dp-cmp-(?:ins|del)">([\\s\\S]*?)</${tag}>`, 'g');
    let words = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(inner))) words += m[1].split(/\s+/).filter(Boolean).length;
    return words;
}
