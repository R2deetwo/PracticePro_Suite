/**
 * documentFolderTree.ts — Google Drive–style virtual folder system for the
 * Documents section (Round 39 build, Round 40 flattening 2026-12-01).
 *
 * DESIGN: the hierarchy is VIRTUAL — it is derived on the fly from the data
 * the app already has (matters + documents + custom folders), never stored
 * as a copy of itself. That is what makes backward compatibility / zero
 * migration free and lossless:
 *
 *   Root
 *   ├── [Party Name] — [Matter Type]   (one auto-folder per matter; its
 *   │     documents sit DIRECTLY inside — no forced subfolders, Round 40)
 *   ├── General / Unassigned           (docs with no resolvable matter)
 *   └── <user-created custom folders>  (persisted in the documentFolders table,
 *                                       created only on explicit request)
 *
 * Placement rules (first match wins):
 *   1. doc.customFolderId set → that custom folder (manual move).
 *   2. doc.matterId (or legacy doc.matter?.id) resolves to a live matter →
 *      that matter's folder, filed directly inside it.
 *   3. otherwise → General / Unassigned.
 *
 * A legacy document with a dangling matterId (matter since deleted) falls to
 * rule 3 — it is never lost, it just surfaces in General.
 */

import { Document, DocumentFolder, Matter } from '../types';

// ─── Auto-labeling ─────────────────────────────────────────────────────────

/** Titles that carry no information — replaced by the auto-label. */
const UNTITLED_PLACEHOLDERS = new Set([
    '', 'untitled', 'untitled document', 'untitled doc', 'new document', 'document', 'doc', 'draft', 'matter', 'file', 'new file',
]);

export function isUntitledTitle(title: string | undefined | null): boolean {
    return UNTITLED_PLACEHOLDERS.has((title || '').trim().toLowerCase());
}

/** `[Party Name] - [Document Type] - [YYYY-MM-DD]` — the owner's auto-label
 *  format. Only fires when the current title is blank/placeholder. */
export function autoLabelDocumentTitle(opts: {
    title?: string;
    matterTitle?: string;
    documentType?: string;
    date?: string;
}): string | null {
    if (!isUntitledTitle(opts.title)) return null;
    const party = (opts.matterTitle || '').trim();
    const type = (opts.documentType || '').trim();
    const date = (opts.date || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    // Never compose junk: with no party AND no type there is nothing
    // meaningful to label the file with.
    if (!party && !type) return null;
    const parts = [party, type || 'Document', date].filter(Boolean);
    return parts.join(' - ');
}

// ─── Folder tree ───────────────────────────────────────────────────────────

/** A user-created folder (root-level custom folders; parentId reserved for
 *  future nesting) — defined in types.ts and re-exported here so callers of
 *  the tree API get the type from one import. */
export type { DocumentFolder };

export type FolderKind = 'root' | 'matter' | 'general' | 'custom';

export interface FolderNode {
    /** Stable navigation id: 'root' | 'general' | 'matter:<matterId>' |
     *  'custom:<folderId>'. */
    id: string;
    kind: FolderKind;
    label: string;
    /** Set on matter folders. */
    matter?: Matter;
    /** Set on custom folders. */
    customFolder?: DocumentFolder;
    /** Metadata pill: matter/suit number (matters only). */
    suitNumber?: string;
    /** Documents filed directly in this node. */
    docs: Document[];
    /** Documents in this node INCLUDING all descendants. */
    totalDocs: number;
    lastModified?: string;
    children: FolderNode[];
}

/** The displayed matter type — the sub-category when the workflow defines
 *  one ("Tenancy & Possession"), otherwise the MatterType. */
export function matterTypeLabel(matter: Matter): string {
    return (matter.subCategory || matter.type || '').toString().trim();
}

/** `[Party Name] — [Matter Type]` — the owner's folder naming convention.
 *  matter.title is the party/case name in this app. */
export function matterFolderLabel(matter: Matter): string {
    const party = (matter.title || '').trim();
    const type = matterTypeLabel(matter);
    if (!party) return type || 'Unnamed Matter';
    if (!type) return party;
    return `${party} — ${type}`;
}

/** Resolves a document's matter — tolerating the legacy nested snapshot
 *  (doc.matter?.id) and dangling ids. Returns null for unassigned docs. */
export function resolveDocumentMatter(doc: Document, matters: Matter[]): Matter | null {
    const mId = doc.matterId || doc.matter?.id;
    if (!mId) return null;
    return matters.find(m => m.id === mId) || null;
}

interface BuildTreeInput {
    documents: Document[];
    matters: Matter[];
    customFolders: DocumentFolder[];
}

/**
 * Builds the full virtual folder tree. FLAT BY DESIGN (Round 40): a matter's
 * documents sit directly inside its `[Party] — [Type]` folder — no forced
 * subfolders, no category→subfolder routing. Every non-archived matter gets
 * its folder even with zero documents (honest structure + drop target).
 */
export function buildFolderTree(input: BuildTreeInput): FolderNode {
    const { documents, matters, customFolders } = input;

    const root: FolderNode = {
        id: 'root',
        kind: 'root',
        label: 'Documents',
        docs: [],
        totalDocs: 0,
        children: [],
    };

    // ── General / Unassigned (always present) ──
    const general: FolderNode = {
        id: 'general',
        kind: 'general',
        label: 'General / Unassigned',
        docs: [],
        totalDocs: 0,
        children: [],
    };

    // ── One folder per matter — documents file DIRECTLY into it (flat) ──
    const matterNodes: FolderNode[] = matters.map(matter => ({
        id: `matter:${matter.id}`,
        kind: 'matter' as FolderKind,
        label: matterFolderLabel(matter),
        matter,
        suitNumber: matter.suitNumber || matter.referenceNumber || undefined,
        docs: [],
        totalDocs: 0,
        lastModified: undefined,
        children: [],
    }));
    const matterById = new Map(matterNodes.map(n => [n.matter!.id, n]));

    // ── Custom folders (root-level) ──
    const customNodes: FolderNode[] = customFolders
        .filter(f => !f.parentId || !customFolders.some(p => p.id === f.parentId))
        .map(f => ({
            id: `custom:${f.id}`,
            kind: 'custom' as FolderKind,
            label: f.name,
            customFolder: f,
            docs: [] as Document[],
            totalDocs: 0,
            children: [] as FolderNode[],
        }));
    const customById = new Map(customNodes.map(n => [n.customFolder!.id, n]));

    // ── File every document ──
    for (const doc of documents) {
        const target = (() => {
            const folderHit = doc.customFolderId ? customById.get(doc.customFolderId) : undefined;
            if (folderHit) return folderHit;
            const matter = resolveDocumentMatter(doc, matters);
            if (matter) {
                const node = matterById.get(matter.id);
                if (node) return node; // files directly inside the matter folder
            }
            return general;
        })();
        target.docs.push(doc);
    }

    // ── Roll counts/timestamps up ──
    const stamp = (node: FolderNode): { count: number; last?: string } => {
        let count = node.docs.length;
        let last: string | undefined = node.lastModified;
        const docDates = node.docs.map(d => d.dateFiled).filter(Boolean) as string[];
        if (docDates.length) {
            const newest = docDates.sort().pop()!;
            last = (!last || newest > last) ? newest : last;
        }
        for (const child of node.children) {
            const r = stamp(child);
            count += r.count;
            if (r.last && (!last || r.last > last)) last = r.last;
        }
        node.totalDocs = count;
        node.lastModified = last;
        return { count, last };
    };
    stamp(general);
    matterNodes.forEach(stamp);
    customNodes.forEach(stamp);
    root.totalDocs = general.totalDocs + matterNodes.reduce((s, n) => s + n.totalDocs, 0) + customNodes.reduce((s, n) => s + n.totalDocs, 0);

    root.children = [...matterNodes, general, ...customNodes];
    return root;
}

/** Flat id → node map (for breadcrumb / direct navigation). */
export function flattenTree(root: FolderNode): Map<string, FolderNode> {
    const map = new Map<string, FolderNode>();
    const walk = (node: FolderNode) => {
        map.set(node.id, node);
        node.children.forEach(walk);
    };
    walk(root);
    return map;
}

/** Breadcrumb segment list for a path (root excluded — the caller renders
 *  its own root label). Returns nodes in walk order. */
export function breadcrumbNodes(root: FolderNode, path: string[]): FolderNode[] {
    const flat = flattenTree(root);
    return path.map(id => flat.get(id)).filter((n): n is FolderNode => !!n);
}

// ─── Search ───────────────────────────────────────────────────────────────

export interface SearchHit {
    doc: Document;
    /** Where the match came from — surfaced so the caller can show why. */
    field: 'title' | 'matter' | 'suit' | 'category' | 'folder';
    matterId?: string;
}

/** Scope: match documents by title, matter label, suit number, or category
 *  name. When `node` is provided only that subtree is searched (folder
 *  scope); otherwise the whole tree (all-documents scope). Folder labels
 *  (e.g. a party name on a matter folder) match via the matter label. */
export function searchDocuments(
    root: FolderNode,
    query: string,
    node?: FolderNode,
    categories?: { id: string; name: string }[]
): SearchHit[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const catName = (id?: string) => {
        if (!id || !categories) return undefined;
        return categories.find(c => c.id === id)?.name.toLowerCase();
    };

    const scope: FolderNode[] = [];
    const collect = (n: FolderNode) => {
        scope.push(n);
        n.children.forEach(collect);
    };
    collect(node || root);

    const hits: SearchHit[] = [];
    const seen = new Set<string>();
    for (const folder of scope) {
        // Searchable folder identity: label, [Party] — [Type], suit number
        // and reference number — taken from the folder itself OR the matter
        // it belongs to (both carry the same data in the flat Round 40 tree).
        const labels = [
            folder.label.toLowerCase(),
            folder.matter ? matterFolderLabel(folder.matter).toLowerCase() : '',
            (folder.suitNumber || folder.matter?.suitNumber || folder.matter?.referenceNumber || '')?.toString().toLowerCase(),
        ].filter(Boolean);
        const folderMatches = labels.some(l => l.includes(q));
        for (const doc of folder.docs) {
            if (seen.has(doc.id)) continue;
            const title = (doc.title || doc.file?.name || '').toLowerCase();
            const cat = catName(doc.categoryId);
            let field: SearchHit['field'] | null = null;
            if (title.includes(q)) field = 'title';
            else if (cat && cat.includes(q)) field = 'category';
            else if (folderMatches && folder.kind !== 'root') field = 'folder';
            if (field) {
                seen.add(doc.id);
                hits.push({ doc, field, matterId: folder.matter?.id });
            }
        }
    }
    return hits;
}

/** Matter folders whose label/suit matches the query (for "search across
 *  all documents" showing matching folders, Drive-style). */
export function searchFolders(root: FolderNode, query: string): FolderNode[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return root.children.filter(n => {
        if (n.kind === 'root') return false;
        const hay = [n.label.toLowerCase(), n.suitNumber?.toLowerCase() || ''];
        return hay.some(h => h.includes(q));
    });
}

// ─── Folder sorting (Round 45, owner report 2026-12-02) ─────────────────────

export type SortKey = 'name' | 'modified';
export type SortDir = 'asc' | 'desc';

/**
 * Sorts FOLDER tiles by the same rule the file list uses — the owner's
 * report ("there's newest first, oldest first, name A to Z, name Z to A —
 * when I press them they do absolutely nothing") was that pressing the sort
 * control visibly changed nothing at the Documents ROOT, where the view is
 * folder tiles. `name` sorts by label; `modified` sorts by the folder's
 * rolled-up `lastModified` (the newest document it contains — the tree's
 * stamp() rollup keeps it current). Pure: never mutates the input.
 */
export function sortFolderNodes(nodes: FolderNode[], key: SortKey, dir: SortDir): FolderNode[] {
    const mul = dir === 'asc' ? 1 : -1;
    return [...nodes].sort((a, b) => {
        if (key === 'name') return mul * (a.label || '').localeCompare(b.label || '');
        const at = a.lastModified ? new Date(a.lastModified).getTime() || 0 : null;
        const bt = b.lastModified ? new Date(b.lastModified).getTime() || 0 : null;
        // Empty folders (no date) always sort to the END, regardless of
        // direction — an empty folder first on "Oldest first" would read
        // as a bug.
        if (at === null && bt === null) return 0;
        if (at === null) return 1;
        if (bt === null) return -1;
        return mul * (at - bt);
    });
}
