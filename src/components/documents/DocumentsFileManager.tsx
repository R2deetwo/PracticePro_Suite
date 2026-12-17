import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { Document, Matter, DocumentCategory, DocumentFolder, User, UserRole } from '../../types';
import {
    PlusIcon, SearchIcon, LargeFolderIcon, EditIcon, UploadIcon,
    ChevronRightIcon, ChevronLeftIcon, GridIcon, ListIcon, ChevronDownIcon,
} from '../../constants';
import { useUI } from '../../contexts/UIContext';
import { usePaneWidth } from '../../hooks/usePaneWidth';
import { useDocumentState } from '../../contexts/DocumentContext';
import { Button, Input, Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui';
import { dateSortKeySafe } from '../../utils/formatting';
import {
    buildFolderTree, flattenTree, breadcrumbNodes, searchDocuments, searchFolders,
    sortFolderNodes, FolderNode, type SortKey, type SortDir,
} from '../../utils/documentFolderTree';
import { Z_CLASS } from '../../overlays/constants';
import {
    ModalShell, DocActionMenu, FolderActionMenu, MoveModal,
    FolderGridContent, FolderRowsContent, SearchResults, DocRow, DocumentsEmptyState,
} from './fileManagerParts';

// ─────────────────────────────────────────────────────────────────────────────
// DocumentsFileManager — the Google Drive–style middle panel of Documents
// (Round 39; Round 40 legibility pass; Round 41 Stitch-craft pass
// 2026-12-01 — the owner's Google Stitch mockup: richer file rows (badge →
// bold title → parties subtitle → hairline divider → size/ext + date footer),
// folder rows with icon tiles + chevrons, and search file matches grouped
// under their parent folder). The hierarchy is VIRTUAL
// and FLAT (derived from matters/documents/custom folders — see
// src/utils/documentFolderTree.ts): each matter's documents sit directly
// inside its folder, so existing files organize themselves on first paint,
// with no migration and no forced subfolders.
//
// Layout per folder level:
//   [Breadcrumb bar]  Documents › Chinedu & Sons — Commercial Litigation
//   [Toolbar]         search(+scope) | sort · view · My/All | + New
//   [Content]         ROW CARDS by default (spacious horizontal rows) — Grid
//                    view optional (wide cards, clean line-clamp-2 titles)
//
// Presentational subcomponents live in ./fileManagerParts.tsx.
// ─────────────────────────────────────────────────────────────────────────────

export interface DocumentsFileManagerProps {
    documents: Document[];
    matters: Matter[];
    categories: DocumentCategory[];
    folders: DocumentFolder[];
    currentUser: User | null;
    /** e.g. terminology.matter → "Matter" / "Property" per product. */
    matterLabel: string;
    onViewDetails: (id: string) => void;
    onDownload: (doc: Document) => void;
    onEdit: (doc: Document) => void;
    onDelete: (doc: Document) => void;
    onUploadFiles: (files: File[], ctx: { matterId?: string; categoryId?: string }) => void;
    onCreateDocument: (ctx: { matterId?: string; categoryId?: string }) => void;
    onQuickPreview: (doc: Document) => void;
    actionsRef?: React.MutableRefObject<DocumentsManagerActions | null>;
}

export interface DocumentsManagerActions {
    openCreateDocument: () => void;
    triggerUpload: () => void;
    openNewFolder: () => void;
}

/** ROUND 45: the four sort choices the owner listed by name — one constant
 *  source for the sort Menu's rows (and the trigger's live label). */
const SORT_OPTIONS: { key: SortKey; dir: SortDir; label: string }[] = [
    { key: 'modified', dir: 'desc', label: 'Newest first' },
    { key: 'modified', dir: 'asc', label: 'Oldest first' },
    { key: 'name', dir: 'asc', label: 'Name A to Z' },
    { key: 'name', dir: 'desc', label: 'Name Z to A' },
];

const isTouchDevice = () => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try { return window.matchMedia('(pointer: coarse)').matches; } catch { return false; }
};

export const DocumentsFileManager: React.FC<DocumentsFileManagerProps> = ({
    documents, matters, categories, folders, currentUser, matterLabel,
    onViewDetails, onDownload, onEdit, onDelete, onUploadFiles, onCreateDocument, onQuickPreview, actionsRef,
}) => {
    const { addToast, selectedId } = useUI();
    const { documentActions } = useDocumentState();

    // ─── Navigation state ────────────────────────────────────────────────
    const [path, setPath] = useState<string[]>([]);
    // Round 40: ROWS is the default presentation (spacious horizontal row
    // cards); grid is optional. The -v2 storage key deliberately ignores the
    // Round 39 saved value — that key was auto-written as 'grid' for every
    // user on mount, so honoring it would keep the cramped tiles forever.
    const [view, setView] = useState<'rows' | 'grid'>(() => {
        if (typeof localStorage !== 'undefined') {
            const saved = localStorage.getItem('pp-docs-filemanager-view-v2');
            if (saved === 'rows' || saved === 'grid') return saved;
        }
        return 'rows';
    });
    useEffect(() => {
        try { localStorage.setItem('pp-docs-filemanager-view-v2', view); } catch { /* private mode */ }
    }, [view]);

    const [sortKey, setSortKey] = useState<SortKey>('modified');
    const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
    const [sortMenuOpen, setSortMenuOpen] = useState(false);
    const sortAnchorRef = useRef<HTMLDivElement>(null);
    const [search, setSearch] = useState('');
    // ROUND 45 (owner report 2026-12-02 — "when I hit all and when I hit
    // folder, they do nothing"): the scope toggle is now a REAL view filter,
    // not just a search-scope hint. 'folder' (default) = the folder-tree
    // browse (folder tiles + the current folder's files); 'all' = a flat
    // list of every document in the firm with its folder as the row hint.
    // While a search is active it keeps its original search-scope meaning.
    const [searchScope, setSearchScope] = useState<'folder' | 'all'>('folder');
    const [assignmentFilter, setAssignmentFilter] = useState<'all' | 'my'>(
        currentUser?.role === UserRole.Admin ? 'all' : 'my'
    );

    const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
    // Follow the routed detail selection (deep link, back/forward, the
    // detail pane's own navigation) while keeping local selection for
    // quick previews. Previously the highlight lived only in local state,
    // so a deep-linked document rendered with no row selected.
    useEffect(() => {
        if (selectedId) setSelectedDocId(selectedId);
    }, [selectedId]);
    // Keep the selected row visible when the selection changes from outside
    // the list (keyboard navigation, deep links) without jumping the scroll.
    useEffect(() => {
        if (!selectedDocId) return;
        const raf = requestAnimationFrame(() => {
            document.getElementById(`doc-row-${selectedDocId}`)?.scrollIntoView({ block: 'nearest' });
        });
        return () => cancelAnimationFrame(raf);
    }, [selectedDocId]);
    const [newMenuOpen, setNewMenuOpen] = useState(false);
    const newAnchorRef = useRef<HTMLDivElement>(null);
    // Round 47: the ⋮ menus are ANCHORED dropdowns (the shared Menu
    // primitive) — each keeps the kebab button it opened from as its
    // anchor so the panel positions + clamps against the real button.
    const [menuDoc, setMenuDoc] = useState<Document | null>(null);
    const docMenuAnchorRef = useRef<HTMLElement | null>(null);
    const openDocMenu = useCallback((doc: Document, anchor: HTMLElement) => {
        docMenuAnchorRef.current = anchor;
        setMenuDoc(doc);
    }, []);
    const [folderMenuNode, setFolderMenuNode] = useState<FolderNode | null>(null);
    const folderMenuAnchorRef = useRef<HTMLElement | null>(null);
    const openFolderMenu = useCallback((node: FolderNode, anchor: HTMLElement) => {
        folderMenuAnchorRef.current = anchor;
        setFolderMenuNode(node);
    }, []);
    const [renameTarget, setRenameTarget] = useState<Document | null>(null);
    const [renameValue, setRenameValue] = useState('');
    const [moveTarget, setMoveTarget] = useState<Document | null>(null);
    const [linkToMatterTarget, setLinkToMatterTarget] = useState<Document | null>(null);
    const [newFolderOpen, setNewFolderOpen] = useState(false);
    const [newFolderName, setNewFolderName] = useState('');
    const [folderRenameTarget, setFolderRenameTarget] = useState<FolderNode | null>(null);

    // HTML5 drag-and-drop (pointer-fine devices; touch uses ⋮ → Move to…).
    const [dragDocId, setDragDocId] = useState<string | null>(null);
    const [dropTargetId, setDropTargetId] = useState<string | null>(null);
    const isTouch = useMemo(isTouchDevice, []);

    const fileInputRef = useRef<HTMLInputElement>(null);

    // ─── Assignment filter (My/All — parity with the pre-Round-39 list) ──
    const scopedDocuments = useMemo(() => {
        if (assignmentFilter === 'all') return documents;
        return documents.filter(d => {
            const isUploadedByMe = d.uploadedBy === currentUser?.id;
            const isAssignedToMe = d.assignedUsers?.includes(currentUser?.id || '');
            const mId = d.matterId || d.matter?.id;
            const isMatterAssignedToMe = mId && matters.find(m => m.id === mId)?.assignedUsers?.includes(currentUser?.id || '');
            return isUploadedByMe || isAssignedToMe || isMatterAssignedToMe;
        });
    }, [documents, assignmentFilter, currentUser?.id, matters]);

    // ─── The virtual tree ────────────────────────────────────────────────
    const tree = useMemo(() => buildFolderTree({
        documents: scopedDocuments,
        matters,
        customFolders: folders,
    }), [scopedDocuments, matters, folders]);

    const flat = useMemo(() => flattenTree(tree), [tree]);
    const crumbs = useMemo(() => breadcrumbNodes(tree, path), [tree, path]);
    // Round 41: which folder each document lives in — used by the grouped
    // search results ("Matches in <folder>" + View-folder link).
    const parentByDocId = useMemo(() => {
        const m = new Map<string, FolderNode>();
        const visit = (node: FolderNode) => {
            node.docs.forEach(d => m.set(d.id, node));
            node.children.forEach(visit);
        };
        visit(tree);
        return m;
    }, [tree]);
    const current: FolderNode = path.length ? (flat.get(path[path.length - 1]) || tree) : tree;

    const navigateTo = useCallback((nodeId: string) => {
        // Jump to any breadcrumb/ancestor level directly (root = clear).
        if (nodeId === 'root') { setPath([]); }
        else {
            const idx = path.indexOf(nodeId);
            if (idx >= 0) setPath(path.slice(0, idx + 1));
            else setPath(p => [...p, nodeId]);
        }
        setSearch('');
        setSelectedDocId(null);
    }, [path]);

    const openFolder = useCallback((node: FolderNode) => {
        setPath(p => [...p, node.id]);
        setSearch('');
        setSelectedDocId(null);
    }, []);

    // ─── Sorting ──────────────────────────────────────────────────────────
    const sortDocs = useCallback((docs: Document[]) => {
        const mul = sortDir === 'asc' ? 1 : -1;
        return [...docs].sort((a, b) => {
            if (sortKey === 'name') return mul * (a.title || '').localeCompare(b.title || '');
            return mul * (dateSortKeySafe(a.dateFiled) - dateSortKeySafe(b.dateFiled));
        });
    }, [sortKey, sortDir]);

    const visibleFolders = useMemo(() => {
        if (current.kind === 'root') return tree.children;
        return current.children;
    }, [current, tree]);

    // ROUND 45 (owner report 2026-12-02): the folder tiles ALSO follow the
    // sort control — the root view is folders, so sorting only the file
    // list meant pressing the control visibly changed NOTHING (the owner:
    // "when I press them they do absolutely nothing"). Name sorts order
    // by label; date sorts by the folder's rolled-up newest-document date
    // (empty folders always last).
    const sortedFolders = useMemo(
        () => sortFolderNodes(visibleFolders, sortKey, sortDir),
        [visibleFolders, sortKey, sortDir]
    );

    const categoryName = useCallback((id?: string) => categories.find(c => c.id === id)?.name, [categories]);

    // ─── Search ───────────────────────────────────────────────────────────
    const activeSearch = search.trim().length > 0;
    const searchHits = useMemo(() => {
        if (!activeSearch) return [];
        const scopeNode = searchScope === 'folder' ? current : undefined;
        return searchDocuments(tree, search, scopeNode, categories);
    }, [activeSearch, search, searchScope, current, tree, categories]);
    const searchFolderHits = useMemo(() => {
        if (!activeSearch || searchScope === 'folder') return [];
        return searchFolders(tree, search);
    }, [activeSearch, searchScope, search, tree]);

    // ─── File operations ──────────────────────────────────────────────────
    const updateDocument = documentActions.updateDocument;

    const performMove = useCallback(async (doc: Document, node: FolderNode) => {
        const updates: Record<string, any> = { id: doc.id };
        if (node.kind === 'matter' && node.matter) {
            updates.matterId = node.matter.id;
            updates.matter = { id: node.matter.id, title: node.matter.title };
            updates.customFolderId = null;
        } else if (node.kind === 'general') {
            updates.matterId = null;
            updates.matter = null;
            updates.customFolderId = null;
        } else if (node.kind === 'custom' && node.customFolder) {
            updates.customFolderId = node.customFolder.id;
        } else {
            return;
        }
        try {
            await updateDocument(updates as any);
            addToast(`Moved "${doc.title}" to ${node.label}.`, { type: 'success' });
        } catch {
            addToast('Could not move the document. Please try again.', { type: 'error' });
        }
    }, [categories, updateDocument, addToast]);

    const performRename = useCallback(async () => {
        if (!renameTarget) return;
        const name = renameValue.trim();
        if (!name) { addToast('Name cannot be empty.', { type: 'error' }); return; }
        try {
            await updateDocument({ id: renameTarget.id, title: name } as any);
            addToast('Renamed.', { type: 'success' });
        } catch {
            addToast('Rename failed. Please try again.', { type: 'error' });
        }
        setRenameTarget(null);
    }, [renameTarget, renameValue, updateDocument, addToast]);

    const createFolder = useCallback(async () => {
        const name = newFolderName.trim();
        if (!name) { addToast('Folder name cannot be empty.', { type: 'error' }); return; }
        try {
            await documentActions.createDocumentFolder(name);
            addToast(`Folder "${name}" created.`, { type: 'success' });
        } catch {
            addToast('Could not create the folder. Please try again.', { type: 'error' });
        }
        setNewFolderOpen(false);
        setNewFolderName('');
    }, [newFolderName, documentActions, addToast]);

    const performFolderRename = useCallback(() => {
        if (!folderRenameTarget || folderRenameTarget.kind !== 'custom' || !folderRenameTarget.customFolder) return;
        const name = newFolderName.trim();
        if (!name) { addToast('Folder name cannot be empty.', { type: 'error' }); return; }
        documentActions.renameDocumentFolder(folderRenameTarget.customFolder, name)
            .then(() => addToast('Folder renamed.', { type: 'success' }))
            .catch(() => addToast('Rename failed. Please try again.', { type: 'error' }));
        setFolderRenameTarget(null);
        setNewFolderOpen(false);
        setNewFolderName('');
    }, [folderRenameTarget, newFolderName, documentActions, addToast]);

    const deleteCustomFolder = useCallback(async (node: FolderNode) => {
        if (node.kind !== 'custom' || !node.customFolder) return;
        const contained = node.docs;
        try {
            // Zero lost files: contained documents fall back to General.
            for (const doc of contained) {
                await updateDocument({ id: doc.id, customFolderId: null } as any);
            }
            await documentActions.deleteDocumentFolder(node.customFolder.id, node.label);
            addToast(`Folder "${node.label}" deleted — ${contained.length} file${contained.length !== 1 ? 's' : ''} moved to General / Unassigned.`, { type: 'success' });
        } catch {
            addToast('Could not delete the folder. Please try again.', { type: 'error' });
        }
        setFolderMenuNode(null);
    }, [documentActions, updateDocument, addToast]);

    // ─── + New handlers (context-aware) ────────────────────────────────────
    const currentMatterId = current.kind === 'matter' ? current.matter?.id : undefined;
    const canCreateFolder = current.kind === 'root' || current.kind === 'general' || current.kind === 'custom';

    const triggerUpload = () => {
        if (fileInputRef.current) {
            if (currentMatterId) fileInputRef.current.setAttribute('data-matter-id', currentMatterId);
            else fileInputRef.current.removeAttribute('data-matter-id');
            fileInputRef.current.removeAttribute('data-category-id');
            fileInputRef.current.click();
        }
    };

    const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        const matterId = e.target.getAttribute('data-matter-id') || undefined;
        const categoryId = e.target.getAttribute('data-category-id') || undefined;
        onUploadFiles(Array.from(files), { matterId, categoryId });
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    // ─── Card / row interactions ─────────────────────────────────────────
    // Desktop: single click = select (+ update right inspector); double
    // click = open. Touch: single tap opens directly (owner spec §2.3).
    const onDocSingleClick = (doc: Document) => {
        setSelectedDocId(doc.id);
        onViewDetails(doc.id);
    };
    const onDocOpen = (doc: Document) => {
        setSelectedDocId(doc.id);
        onQuickPreview(doc);
    };

    const docFiles = useMemo(() => sortDocs(current.docs), [current, sortDocs]);
    const sortedSearchDocs = useMemo(() => sortDocs(searchHits.map(h => h.doc)), [searchHits, sortDocs]);
    // ROUND 45: the flat ALL-documents list (scope = "All", no search) —
    // every document in the firm, sorted by the same control, each row
    // carrying its folder as the subtitle hint.
    const allFlatDocs = useMemo(() => sortDocs(scopedDocuments), [scopedDocuments, sortDocs]);

    const findDocAndMove = useCallback((docId: string, node: FolderNode) => {
        const doc = scopedDocuments.find(d => d.id === docId);
        if (doc) performMove(doc, node);
    }, [scopedDocuments, performMove]);

    // Expose header +New actions to DocumentList's Row 1 button
    useEffect(() => {
        if (!actionsRef) return;
        actionsRef.current = {
            openCreateDocument: () => onCreateDocument({ matterId: currentMatterId }),
            triggerUpload,
            openNewFolder: () => {
                if (!canCreateFolder) {
                    addToast(`Matter folders organize themselves — custom folders live at the top level or inside General.`, { type: 'info' });
                    return;
                }
                setNewFolderName('');
                setFolderRenameTarget(null);
                setNewFolderOpen(true);
            },
        };
    }, [actionsRef, onCreateDocument, currentMatterId, triggerUpload, canCreateFolder, addToast]);

    // ═════════════════════════════ RENDER ═════════════════════════════════
    // ROUND 46 (Phase 1): pane-width-driven chrome. The toolbar adapts to
    // the MEASURED master-pane width, never the viewport — a 340px pane on
    // a 1920px display must not lay its controls out like a 1920px canvas
    // (the root cause of every "sm:flex-row inside the pane" cramp).
    // 0 = not yet measured → the safe narrow fallback for one frame.
    const [paneRef, paneWidth] = usePaneWidth<HTMLDivElement>();
    const paneWide = paneWidth >= 560;
    const panePad = paneWide ? 'px-4' : 'px-3';

    return (
        <div ref={paneRef} className="flex flex-col h-full min-w-0 min-h-0 bg-white dark:bg-zinc-900">
            <Input styleVariant="bare"  autoComplete="off" data-lpignore="true"
                type="file" ref={fileInputRef} onChange={handleFilesSelected}
                inputClassName="hidden" multiple accept=".pdf,.docx,.doc,.txt,.jpg,.jpeg,.png"
            />

            {/* ─── Breadcrumb bar (only shown when inside a subfolder) ─── */}
            {path.length > 0 && (
                <div className={`flex items-center gap-1 ${panePad} py-2 border-b border-slate-100 dark:border-zinc-800 flex-shrink-0 overflow-x-auto custom-scrollbar`}>
                    <Button variant="bare"
                        onClick={() => navigateTo(path.length >= 2 ? path[path.length - 2] : 'root')}
                        className="flex-shrink-0 p-1.5 rounded-lg text-slate-500 hover:text-primary-600 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                        aria-label="Back"
                        title="Back"
                    >
                        <ChevronLeftIcon className="w-4 h-4" />
                    </Button>
                    <Button variant="bare"
                        onClick={() => { setPath([]); setSearch(''); }}
                        className="flex-shrink-0 px-2 py-1 rounded-md text-sm font-bold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                    >
                        Documents
                    </Button>
                    {crumbs.map(node => (
                        <React.Fragment key={node.id}>
                            <ChevronRightIcon className="w-3.5 h-3.5 text-slate-300 dark:text-zinc-600 flex-shrink-0" />
                            <Button variant="bare"
                                onClick={() => navigateTo(node.id)}
                                title={node.label}
                                className="flex-shrink-0 max-w-[42%] truncate px-2 py-1 rounded-md text-sm font-bold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                            >
                                {node.label}
                            </Button>
                        </React.Fragment>
                    ))}
                </div>
            )}

            {/* ─── Row 2: Single Clean Search & Filter Bar ─── */}
            <div className={`flex-shrink-0 ${panePad} pb-3 pt-1 border-b border-slate-100 dark:border-zinc-800/80`}>
                <div className="flex items-center gap-2">
                    {/* Clean full-pill search bar at 36px height */}
                    <div className="relative flex-1 min-w-0 h-9 flex items-center bg-slate-50 dark:bg-zinc-800/90 border border-slate-200 dark:border-zinc-700/80 rounded-full focus-within:ring-2 focus-within:ring-primary-500 focus-within:border-transparent transition-all">
                        <SearchIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                        <Input
                            styleVariant="bare"
                            autoComplete="off"
                            data-lpignore="true"
                            type="text"
                            placeholder="Search folders and documents..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            inputClassName="w-full h-9 pl-10 pr-8 text-sm bg-transparent border-0 focus:ring-0"
                        />
                        {search.length > 0 && (
                            <Button
                                variant="bare"
                                onClick={() => setSearch('')}
                                aria-label="Clear search"
                                title="Clear search"
                                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 transition-colors"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </Button>
                        )}
                    </div>

                    {/* Compact "Newest first ▾" sort & filter pill button */}
                    <div ref={sortAnchorRef} className="flex-shrink-0">
                        <Button
                            variant="bare"
                            onClick={() => setSortMenuOpen(o => !o)}
                            aria-haspopup="menu"
                            aria-expanded={sortMenuOpen}
                            aria-label="Sort and filter documents"
                            title="Sort, filter, and layout options"
                            className="h-9 flex items-center gap-1.5 px-3.5 text-xs font-semibold bg-slate-50 dark:bg-zinc-800/90 border border-slate-200 dark:border-zinc-700/80 rounded-full text-slate-700 dark:text-zinc-200 hover:border-primary-400 transition-colors"
                        >
                            <span>{SORT_OPTIONS.find(o => o.key === sortKey && o.dir === sortDir)?.label || 'Newest first'}</span>
                            <ChevronDownIcon className="w-3.5 h-3.5 opacity-60" />
                        </Button>
                        <Menu
                            anchorRef={sortAnchorRef}
                            open={sortMenuOpen}
                            onClose={() => setSortMenuOpen(false)}
                            align="end"
                            minWidth={210}
                            ariaLabel="Sort and filter documents"
                        >
                            <MenuLabel>Sort by</MenuLabel>
                            {SORT_OPTIONS.map(option => (
                                <MenuItem
                                    key={`${option.key}:${option.dir}`}
                                    active={sortKey === option.key && sortDir === option.dir}
                                    onClick={() => {
                                        setSortKey(option.key);
                                        setSortDir(option.dir);
                                        setSortMenuOpen(false);
                                    }}
                                >
                                    {option.label}
                                </MenuItem>
                            ))}
                            <MenuSeparator />
                            <MenuLabel>Ownership</MenuLabel>
                            <MenuItem
                                active={assignmentFilter === 'all'}
                                onClick={() => { setAssignmentFilter('all'); setSortMenuOpen(false); }}
                            >
                                All Firm Documents
                            </MenuItem>
                            <MenuItem
                                active={assignmentFilter === 'my'}
                                onClick={() => { setAssignmentFilter('my'); setSortMenuOpen(false); }}
                            >
                                My Documents
                            </MenuItem>
                            <MenuSeparator />
                            <MenuLabel>Browse & Search Scope</MenuLabel>
                            <MenuItem
                                active={searchScope === 'folder'}
                                onClick={() => { setSearchScope('folder'); setSortMenuOpen(false); }}
                            >
                                Browse by Folder
                            </MenuItem>
                            <MenuItem
                                active={searchScope === 'all'}
                                onClick={() => { setSearchScope('all'); setSortMenuOpen(false); }}
                            >
                                All Documents (Flat)
                            </MenuItem>
                            <MenuSeparator />
                            <MenuLabel>Layout</MenuLabel>
                            <MenuItem
                                active={view === 'rows'}
                                onClick={() => { setView('rows'); setSortMenuOpen(false); }}
                            >
                                List Rows
                            </MenuItem>
                            <MenuItem
                                active={view === 'grid'}
                                onClick={() => { setView('grid'); setSortMenuOpen(false); }}
                            >
                                Grid Tiles
                            </MenuItem>
                        </Menu>
                    </div>
                </div>
            </div>

            {/* ─── Content ─── */}
            <div className={`flex-1 overflow-y-auto custom-scrollbar ${paneWide ? 'p-4' : 'p-3'} min-h-0`}>
                {!activeSearch && scopedDocuments.length === 0 && folders.length === 0 && visibleFolders.every(n => n.kind === 'general') ? (
                    <DocumentsEmptyState onUpload={triggerUpload} />
                ) : activeSearch ? (
                    <SearchResults
                        hits={searchHits}
                        folderHits={searchFolderHits}
                        docs={sortedSearchDocs}
                        view={view}
                        selectedDocId={selectedDocId}
                        isTouch={isTouch}
                        categoryName={categoryName}
                        parentOf={(d) => parentByDocId.get(d.id)}
                        onOpenFolder={(node) => { setSearch(''); openFolder(node); }}
                        onSelect={onDocSingleClick}
                        onOpen={onDocOpen}
                        onMenu={openDocMenu}
                    />
                ) : searchScope === 'all' ? (
                    // ROUND 45: scope "All" (no search) — the flat
                    // all-documents view: every document in the firm, sorted
                    // by the live control, each row carrying its folder as
                    // the subtitle. The All/Folder toggle now DOES
                    // something in browse mode too.
                    <div className="space-y-2">
                        <p className="text-2xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500">
                            All documents — {allFlatDocs.length}
                            <span className="ml-1.5 font-normal normal-case tracking-normal text-slate-400 dark:text-zinc-600">across every folder · tap “Folder” for the folder view</span>
                        </p>
                        {allFlatDocs.length === 0 ? (
                            <p className="text-sm text-slate-400 dark:text-zinc-500 py-8 text-center">
                                No documents yet — upload with New → Upload File.
                            </p>
                        ) : allFlatDocs.map(doc => (
                            <DocRow
                                key={doc.id}
                                doc={doc}
                                selected={selectedDocId === doc.id}
                                isTouch={isTouch}
                                categoryName={categoryName(doc.categoryId)}
                                showAssign={!doc.matterId && !doc.matter}
                                matterHint={parentByDocId.get(doc.id)?.label}
                                onSelect={() => onDocSingleClick(doc)}
                                onOpen={() => onDocOpen(doc)}
                                onMenu={(anchor) => openDocMenu(doc, anchor)}
                                onAssignToMatter={() => setLinkToMatterTarget(doc)}
                            />
                        ))}
                    </div>
                ) : view === 'grid' ? (
                    <FolderGridContent
                        current={current}
                        visibleFolders={sortedFolders}
                        docFiles={docFiles}
                        selectedDocId={selectedDocId}
                        isTouch={isTouch}
                        dragDocId={dragDocId}
                        dropTargetId={dropTargetId}
                        categoryName={categoryName}
                        matterLabel={matterLabel}
                        onOpenFolder={openFolder}
                        onSelect={onDocSingleClick}
                        onOpen={onDocOpen}
                        onMenu={openDocMenu}
                        onFolderMenu={openFolderMenu}
                        onDragStart={setDragDocId}
                        onDropOnFolder={findDocAndMove}
                        setDropTargetId={setDropTargetId}
                        onAssignToMatter={(doc) => setLinkToMatterTarget(doc)}
                    />
                ) : (
                    <FolderRowsContent
                        current={current}
                        visibleFolders={sortedFolders}
                        docFiles={docFiles}
                        selectedDocId={selectedDocId}
                        isTouch={isTouch}
                        dragDocId={dragDocId}
                        dropTargetId={dropTargetId}
                        categoryName={categoryName}
                        matterLabel={matterLabel}
                        onOpenFolder={openFolder}
                        onSelect={onDocSingleClick}
                        onOpen={onDocOpen}
                        onMenu={openDocMenu}
                        onFolderMenu={openFolderMenu}
                        onDragStart={setDragDocId}
                        onDropOnFolder={findDocAndMove}
                        setDropTargetId={setDropTargetId}
                        onAssignToMatter={(doc) => setLinkToMatterTarget(doc)}
                    />
                )}
            </div>

            {/* ─── Document ⋮ action menu (Round 47: the compact anchored
                dropdown — ONE dropdown standard, portal + clamping + fixed
                icon/text axes; Delete alone at the bottom in danger) ─── */}
            {menuDoc && (
                <DocActionMenu
                    anchorRef={docMenuAnchorRef}
                    doc={menuDoc}
                    unassigned={!menuDoc.matterId && !menuDoc.matter}
                    onClose={() => setMenuDoc(null)}
                    onOpen={() => { setMenuDoc(null); onDocOpen(menuDoc); }}
                    onViewDetails={() => { setMenuDoc(null); onViewDetails(menuDoc.id); }}
                    onEdit={() => { setMenuDoc(null); onEdit(menuDoc); }}
                    onRename={() => { setRenameTarget(menuDoc); setRenameValue(menuDoc.title); setMenuDoc(null); }}
                    onMove={() => { setMoveTarget(menuDoc); setMenuDoc(null); }}
                    onLinkToMatter={() => { setLinkToMatterTarget(menuDoc); setMenuDoc(null); }}
                    onDownload={() => { setMenuDoc(null); onDownload(menuDoc); }}
                    onDelete={() => { setMenuDoc(null); onDelete(menuDoc); }}
                />
            )}

            {/* ─── Folder ⋮ action menu (compact anchored dropdown) ─── */}
            {folderMenuNode && (
                <FolderActionMenu
                    anchorRef={folderMenuAnchorRef}
                    node={folderMenuNode}
                    onClose={() => setFolderMenuNode(null)}
                    onOpen={() => { openFolder(folderMenuNode); setFolderMenuNode(null); }}
                    onRename={() => {
                        if (folderMenuNode.kind !== 'custom') {
                            addToast('Matter folders are named automatically from the matter (party — type).', { type: 'info' });
                            setFolderMenuNode(null);
                            return;
                        }
                        setNewFolderName(folderMenuNode.label);
                        setFolderRenameTarget(folderMenuNode);
                        setNewFolderOpen(true);
                        setFolderMenuNode(null);
                    }}
                    onDelete={() => deleteCustomFolder(folderMenuNode)}
                />
            )}

            {/* ─── Rename document modal ─── */}
            {renameTarget && (
                <ModalShell title="Rename Document" onClose={() => setRenameTarget(null)}>
                    <Input styleVariant="bare" 
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') performRename(); }}
                        inputClassName="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500"
                        placeholder="Document name"
                    />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button variant="bare"  onClick={() => setRenameTarget(null)} className="px-4 py-2 text-sm font-bold rounded-lg bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200">Cancel</Button>
                        <Button variant="bare"  onClick={performRename} className="px-4 py-2 text-sm font-bold rounded-lg bg-primary-600 text-white hover:bg-primary-700">Rename</Button>
                    </div>
                </ModalShell>
            )}

            {/* ─── Move / Link-to-Matter modal ─── */}
            {(moveTarget || linkToMatterTarget) && (
                <MoveModal
                    doc={(moveTarget || linkToMatterTarget)!}
                    tree={tree}
                    mattersOnly={!!linkToMatterTarget && !moveTarget}
                    onClose={() => { setMoveTarget(null); setLinkToMatterTarget(null); }}
                    onMove={(node) => {
                        const doc = (moveTarget || linkToMatterTarget)!;
                        performMove(doc, node);
                        setMoveTarget(null);
                        setLinkToMatterTarget(null);
                    }}
                />
            )}

            {/* ─── New / rename custom folder modal ─── */}
            {newFolderOpen && (
                <ModalShell title={folderRenameTarget ? 'Rename Folder' : 'New Folder'} onClose={() => { setNewFolderOpen(false); setFolderRenameTarget(null); setNewFolderName(''); }}>
                    <Input styleVariant="bare" 
                        autoFocus
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key !== 'Enter') return;
                            if (folderRenameTarget) performFolderRename();
                            else createFolder();
                        }}
                        inputClassName="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500"
                        placeholder="Folder name"
                    />
                    <p className="mt-2 text-xs text-slate-400">
                        Custom folders live at the top of Documents (or inside General) — {matterLabel} folders are generated automatically and organize themselves.
                    </p>
                    <div className="flex justify-end gap-2 mt-4">
                        <Button variant="bare"  onClick={() => { setNewFolderOpen(false); setFolderRenameTarget(null); setNewFolderName(''); }} className="px-4 py-2 text-sm font-bold rounded-lg bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200">Cancel</Button>
                        <Button variant="bare" 
                            onClick={() => { if (folderRenameTarget) performFolderRename(); else createFolder(); }}
                            className="px-4 py-2 text-sm font-bold rounded-lg bg-primary-600 text-white hover:bg-primary-700"
                        >{folderRenameTarget ? 'Rename' : 'Create'}</Button>
                    </div>
                </ModalShell>
            )}
        </div>
    );
};
