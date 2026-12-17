import React, { useState } from 'react';
import { Document } from '../../types';
import {
    DocumentIcon, LargeFolderIcon, EditIcon, TrashIcon, DownloadIcon, EyeIcon, ShareIcon,
    ChevronRightIcon, ArrowsExpandIcon, LinkIcon, UserUploadIcon,
    SparklesIcon, ImageIcon, ChartBarIcon, UserCircleIcon, UploadIcon,
} from '../../constants';
import Tooltip from '../Tooltip';
import { Button, Input, Menu, MenuItem, MenuSeparator } from '../ui';
import { formatBytes, formatDateSafe, fileExtensionSafe } from '../../utils/formatting';
import { FolderNode } from '../../utils/documentFolderTree';
import { Z_CLASS } from '../../overlays/constants';

// ─────────────────────────────────────────────────────────────────────────────
// fileManagerParts.tsx — presentational building blocks of the Drive-style
// Documents file manager (Round 39 build; Round 40 legibility pass 2026-12-01;
// Round 41 Stitch-craft pass 2026-12-01 — the owner's Google Stitch mockup:
// badge → bold title → gray parties subtitle → hairline divider → size/ext +
// date footer on every file row/card, folder icons in soft tiles with a
// right chevron, search file matches GROUPED under their parent folder with
// a View-folder link, selection carries a left accent edge). Everything here
// is pure UI: callbacks in, pixels out. All tree/data logic lives in
// documentFolderTree.ts + DocumentsFileManager.tsx.
// ─────────────────────────────────────────────────────────────────────────────

// Light-mode aesthetic per the owner's craft spec: white cards, hairline
// borders, slate-900 titles, slate-500 metadata. Dark classes preserved.
const CARD = 'relative bg-white dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700 rounded-md hover:border-primary-400/70 hover:shadow-sm transition-all';
// Round 40: WIDE cards only — cramped 3–5 column tiles truncated titles to
// 3–4 characters. ROUND 46 (Phase 1): the column count is INTRINSIC to the
// pane (auto-fill + minmax), not to the viewport — a resizable master pane
// gets exactly as many ~210px card columns as it has room for (1 in a
// 340px pane, 2–3 as it grows), same grammar as the APK's grid.
const GRID_COLS = 'grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3';
const KEBAB = 'p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-zinc-700 transition-colors flex-shrink-0';
// Every action label stays on ONE line — never stacks into a narrow column.
const ACTION_NOWRAP = 'whitespace-nowrap';

export const getFileIcon = (fileName: string, mimeType?: string) => {
    const extension = fileExtensionSafe(fileName, '');
    if (extension === 'pdf' || mimeType === 'application/pdf') {
        return <div className="p-2 bg-red-100 dark:bg-red-900/30 rounded-lg text-red-600 dark:text-red-400 font-bold text-2xs flex items-center justify-center w-9 h-9">PDF</div>;
    }
    if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(extension) || mimeType?.startsWith('image/')) {
        return <div className="p-2 bg-purple-100 dark:bg-purple-900/30 rounded-lg text-purple-600 dark:text-purple-400 flex items-center justify-center w-9 h-9"><ImageIcon className="w-5 h-5" /></div>;
    }
    if (['xls', 'xlsx', 'csv'].includes(extension) || mimeType?.includes('sheet') || mimeType?.includes('excel')) {
        return <div className="p-2 bg-green-100 dark:bg-green-900/30 rounded-lg text-green-600 dark:text-green-400 flex items-center justify-center w-9 h-9"><ChartBarIcon className="w-5 h-5" /></div>;
    }
    if (['doc', 'docx'].includes(extension) || mimeType?.includes('word')) {
        return <div className="p-2 bg-blue-100 dark:bg-blue-900/30 rounded-lg text-blue-600 dark:text-blue-400 font-bold text-2xs flex items-center justify-center w-9 h-9">DOC</div>;
    }
    return <div className="p-2 bg-slate-100 dark:bg-zinc-700 rounded-lg text-slate-500 dark:text-zinc-400 flex items-center justify-center w-9 h-9"><DocumentIcon className="w-5 h-5" /></div>;
};

const FOLDER_ICON_COLORS: Record<string, string> = {
    // Warm amber #D97706 (amber-600) for matter folders per the design-token
    // spec — matches the existing --color-amber brand token; General /
    // Unassigned stays neutral slate.
    matter: 'text-amber-600',
    general: 'text-slate-400',
    custom: 'text-sky-500',
};

// Round 41: folder icons sit in a soft rounded tile (the Stitch mockup's
// icon-in-tile look) so folder rows read with the same rhythm as file rows.
const FOLDER_TILES: Record<string, string> = {
    matter: 'bg-amber-100 dark:bg-amber-900/30',
    general: 'bg-slate-100 dark:bg-zinc-700/60',
    custom: 'bg-sky-100 dark:bg-sky-900/30',
};

/** Status badge: court processes carry their litigation lifecycle (DRAFT /
 *  FILED / SERVED / CONFIRMED); other files show a soft category chip. */
export const DocStatusBadge: React.FC<{ doc: Document; categoryName?: string }> = ({ doc, categoryName }) => {
    if (doc.isCourtProcess && doc.litigationStatus) {
        const map: Record<string, string> = {
            draft: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-zinc-700 dark:text-zinc-300 dark:border-zinc-600',
            filed: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/30 dark:text-orange-300 dark:border-orange-800',
            served: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800',
            acknowledged: 'bg-green-50 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-300 dark:border-green-800',
        };
        const labels: Record<string, string> = { draft: 'DRAFT', filed: 'FILED', served: 'SERVED', acknowledged: 'CONFIRMED' };
        return (
            <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-tight border ${map[doc.litigationStatus] || map.draft}`}>
                {labels[doc.litigationStatus] || doc.litigationStatus.toUpperCase()}
            </span>
        );
    }
    if (doc.signedAt) {
        return <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-tight border bg-green-50 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-300 dark:border-green-800">Signed Original</span>;
    }
    if (categoryName) {
        return (
            <span className="inline-flex max-w-full truncate px-1.5 py-0.5 rounded-full text-3xs font-bold uppercase tracking-tight border bg-slate-50 text-slate-600 border-slate-200 dark:bg-zinc-700 dark:text-zinc-300 dark:border-zinc-600">
                {categoryName}
            </span>
        );
    }
    return null;
};

const SectionLabel: React.FC<{ label: string; count?: number; hint?: string; action?: React.ReactNode }> = ({ label, count, hint, action }) => (
    <div className="flex items-baseline gap-2 px-1 mb-2 min-w-0">
        <h4 className="text-2xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500 flex-shrink-0">{label}</h4>
        {typeof count === 'number' && <span className="text-2xs font-bold text-primary-600 dark:text-primary-400 flex-shrink-0">{count}</span>}
        <div className="ml-auto flex items-center gap-2 min-w-0">
            {hint && <span className="text-2xs text-slate-400 dark:text-zinc-500 truncate text-right">{hint}</span>}
            {action}
        </div>
    </div>
);

// ─── Folder card ────────────────────────────────────────────────────────────

interface FolderCardProps {
    node: FolderNode;
    isDropTarget: boolean;
    onOpen: () => void;
    onMenu: (anchor: HTMLElement) => void;
    onDropOnFolder: () => void;
}

const FolderCard: React.FC<FolderCardProps> = ({ node, isDropTarget, onOpen, onMenu, onDropOnFolder }) => {
    const iconColor = FOLDER_ICON_COLORS[node.kind] || 'text-slate-400';
    const tile = FOLDER_TILES[node.kind] || 'bg-slate-100 dark:bg-zinc-700/60';
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={onOpen}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpen(); }}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
            onDrop={(e) => { e.preventDefault(); onDropOnFolder(); }}
            title={node.label}
            className={`${CARD} p-3 flex flex-col gap-2 cursor-pointer ${isDropTarget ? 'ring-2 ring-primary-400 border-primary-400' : ''}`}
        >
            <div className="flex items-start justify-between gap-1">
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${tile}`}>
                    <LargeFolderIcon className={`w-6 h-6 ${iconColor}`} />
                </div>
                <Button variant="bare"  onClick={(e) => { e.stopPropagation(); onMenu(e.currentTarget as HTMLElement); }} className={KEBAB} aria-label="Folder options">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
                    </svg>
                </Button>
            </div>
            <Tooltip text={node.label}>
                {/* Round 40: clean line-clamp-2 title on WIDE cards — full
                    label legible; no inner truncate spans eating party names. */}
                <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">
                    {node.label}
                </p>
            </Tooltip>
            <div className="mt-auto flex flex-wrap items-center gap-1.5 text-3xs text-slate-500 dark:text-zinc-400">
                {node.suitNumber && (
                    <Tooltip text={node.suitNumber}>
                        <span className={`${ACTION_NOWRAP} px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 font-mono font-medium tabular-nums max-w-[140px] truncate`}>
                            {node.suitNumber}
                        </span>
                    </Tooltip>
                )}
                <span className="font-bold">{node.totalDocs} item{node.totalDocs !== 1 ? 's' : ''}</span>
                {node.totalDocs === 0 && <span className="truncate">· {node.kind === 'matter' ? 'empty matter' : 'empty'}</span>}
                {node.lastModified && <span className="truncate">· {formatDateSafe(node.lastModified)}</span>}
            </div>
        </div>
    );
};

// ─── Document card (grid) ───────────────────────────────────────────────────

interface DocCardProps {
    doc: Document;
    selected: boolean;
    isTouch: boolean;
    categoryName?: string;
    showAssign?: boolean;
    onSelect: () => void;
    onOpen: () => void;
    onMenu: (anchor: HTMLElement) => void;
    onAssignToMatter?: () => void;
    onDragStart?: () => void;
    onDragEnd?: () => void;
    matterHint?: string;
}

const DocCard: React.FC<DocCardProps> = ({ doc, selected, isTouch, categoryName, showAssign, onSelect, onOpen, onMenu, onAssignToMatter, onDragStart, onDragEnd, matterHint }) => {
    const fileName = doc.file?.name || doc.title;
    // Round 41 subtitle: the parties the analysis extracted, else the
    // match/matter hint — the gray second line under the bold title.
    const subtitle = doc.extractedMetadata?.partiesInvolved?.length
        ? doc.extractedMetadata.partiesInvolved.join(' & ')
        : matterHint;
    const ext = fileExtensionSafe(fileName, '');
    return (
        <div
            draggable={!isTouch && !!onDragStart}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onDragStart?.(); }}
            onDragEnd={onDragEnd}
            onClick={() => (isTouch ? onOpen() : onSelect())}
            onDoubleClick={onOpen}
            title={doc.title}
            className={`${CARD} p-3 flex flex-col gap-2 cursor-pointer ${selected ? 'ring-2 ring-primary-400 border-primary-400' : ''}`}
        >
            {/* Selection accent — the mockup's left blue edge. */}
            {selected && <span aria-hidden="true" className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-primary-500" />}
            <div className="flex items-start justify-between gap-1">
                {getFileIcon(fileName, doc.file?.type)}
                <Button variant="bare"  onClick={(e) => { e.stopPropagation(); onMenu(e.currentTarget as HTMLElement); }} className={KEBAB} aria-label="More options">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
                    </svg>
                </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                <DocStatusBadge doc={doc} categoryName={categoryName} />
                {doc.analysisState === 'complete' && <SparklesIcon className="w-3 h-3 text-purple-500 flex-shrink-0" />}
            </div>
            <Tooltip text={doc.title}>
                {/* Round 40: clean line-clamp-2 title on WIDE cards — full
                    label legible; no inner truncate spans eating party names. */}
                <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">{doc.title}</p>
            </Tooltip>
            {subtitle && <p className="-mt-1 text-xs text-slate-500 dark:text-zinc-400 truncate">{subtitle}</p>}
            {/* Meta footer — below a hairline divider, Drive-style. */}
            <div className="mt-auto pt-2 border-t border-slate-100 dark:border-zinc-700/60 flex flex-wrap items-center gap-1.5 text-3xs text-slate-500 dark:text-zinc-400">
                <span className="font-bold truncate">{doc.file ? `${formatBytes(doc.file.size)}${ext ? ` · ${ext.toUpperCase()}` : ''}` : categoryName || 'Document'}</span>
                <span className="ml-auto pl-2 whitespace-nowrap flex-shrink-0">{formatDateSafe(doc.dateFiled)}</span>
            </div>
            {/* Secondary actions (Assign to Matter) live in the item's ⋮ menu
                (DocActionMenu → "Assign to Matter") — no bulky on-row button. */}
        </div>
    );
};

// ─── Grid content (folders + files) ─────────────────────────────────────────

export interface FolderGridContentProps {
    current: FolderNode;
    visibleFolders: FolderNode[];
    docFiles: Document[];
    selectedDocId: string | null;
    isTouch: boolean;
    dragDocId: string | null;
    dropTargetId: string | null;
    categoryName: (id?: string) => string | undefined;
    matterLabel: string;
    onOpenFolder: (node: FolderNode) => void;
    onSelect: (doc: Document) => void;
    onOpen: (doc: Document) => void;
    onMenu: (doc: Document, anchor: HTMLElement) => void;
    onFolderMenu: (node: FolderNode, anchor: HTMLElement) => void;
    onDragStart: (docId: string) => void;
    onDropOnFolder: (docId: string, node: FolderNode) => void;
    setDropTargetId: (id: string | null) => void;
    onAssignToMatter: (doc: Document) => void;
}

export const FolderGridContent: React.FC<FolderGridContentProps> = ({
    current, visibleFolders, docFiles, selectedDocId, isTouch, dragDocId, dropTargetId,
    categoryName, matterLabel, onOpenFolder, onSelect, onOpen, onMenu, onFolderMenu,
    onDragStart, onDropOnFolder, setDropTargetId, onAssignToMatter,
}) => {
    const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
    const showAssign = current.kind === 'general' || current.kind === 'root';
    return (
        <div className="pb-24">
            {visibleFolders.length > 0 && (
                <div className="mb-5">
                    <SectionLabel
                        label={current.kind === 'root' ? 'Folders' : 'Subfolders'}
                        count={visibleFolders.length}
                        hint={current.kind === 'root' ? `auto-organized by ${matterLabel.toLowerCase()}` : undefined}
                    />
                    <div className={GRID_COLS}>
                        {visibleFolders.map(node => (
                            <FolderCard
                                key={node.id}
                                node={node}
                                isDropTarget={(dropTargetId || dragOverFolder) === node.id && !!dragDocId}
                                onOpen={() => onOpenFolder(node)}
                                onMenu={(anchor) => onFolderMenu(node, anchor)}
                                onDropOnFolder={() => { setDragOverFolder(null); if (dragDocId) onDropOnFolder(dragDocId, node); }}
                            />
                        ))}
                    </div>
                </div>
            )}
            {docFiles.length > 0 ? (
                <div>
                    <SectionLabel label="Files" count={docFiles.length} />
                    <div className={GRID_COLS}>
                        {docFiles.map(doc => (
                            <DocCard
                                key={doc.id}
                                doc={doc}
                                selected={selectedDocId === doc.id}
                                isTouch={isTouch}
                                categoryName={categoryName(doc.categoryId)}
                                showAssign={showAssign && !doc.matterId && !doc.matter}
                                onSelect={() => onSelect(doc)}
                                onOpen={() => onOpen(doc)}
                                onMenu={(anchor) => onMenu(doc, anchor)}
                                onAssignToMatter={() => onAssignToMatter(doc)}
                                onDragStart={() => onDragStart(doc.id)}
                                onDragEnd={() => { setDragOverFolder(null); setDropTargetId(null); }}
                            />
                        ))}
                    </div>
                </div>
            ) : visibleFolders.length === 0 ? (
                <div className="py-16 flex flex-col items-center text-center">
                    <LargeFolderIcon className="w-12 h-12 text-slate-200 dark:text-zinc-700 mb-3" />
                    <p className="text-sm font-bold text-slate-500">This folder is empty</p>
                    <p className="text-xs text-slate-400 mt-1">Upload a file or create a document with + New.</p>
                </div>
            ) : null}
            {dragDocId && (
                <p className="fixed bottom-2 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-slate-900/85 text-white text-xs font-bold pointer-events-none">
                    Drag onto a folder to move the file
                </p>
            )}
        </div>
    );
};

// ─── Row cards (the DEFAULT presentation, Round 40) ───────────────────────
// Spacious, scannable horizontal rows: clear primary line (title, clean
// line-clamp-2, never mid-word broken), clean secondary metadata line, and
// single-line actions. Replaces the cramped compact table.

interface FolderRowProps {
    node: FolderNode;
    isDropTarget: boolean;
    onOpen: () => void;
    onMenu: (anchor: HTMLElement) => void;
    onDropOnFolder: () => void;
}

const FolderRow: React.FC<FolderRowProps> = ({ node, isDropTarget, onOpen, onMenu, onDropOnFolder }) => {
    const iconColor = FOLDER_ICON_COLORS[node.kind] || 'text-slate-400';
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={onOpen}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpen(); }}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
            onDrop={(e) => { e.preventDefault(); onDropOnFolder(); }}
            title={node.label}
            className={`group flex items-center gap-3.5 px-2 py-4 cursor-pointer transition-colors hover:bg-slate-50/80 dark:hover:bg-zinc-800/40 ${isDropTarget ? 'ring-2 ring-primary-400 rounded-lg bg-primary-50/40 dark:bg-primary-900/15' : ''}`}
        >
            <div className="flex items-center justify-center flex-shrink-0">
                <LargeFolderIcon className={`w-5 h-5 ${iconColor}`} />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">{node.label}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                    {node.suitNumber && (
                        <Tooltip text={node.suitNumber}>
                            <span className={`${ACTION_NOWRAP} px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 font-mono font-medium tabular-nums text-slate-600 dark:text-zinc-300 max-w-[160px] truncate`}>
                                {node.suitNumber}
                            </span>
                        </Tooltip>
                    )}
                    <span className="font-medium">{node.totalDocs} item{node.totalDocs !== 1 ? 's' : ''}</span>
                    {node.totalDocs === 0 && <span className="truncate">· {node.kind === 'matter' ? 'Empty matter' : 'Empty'}</span>}
                    {node.lastModified && <span className="truncate">· Modified {formatDateSafe(node.lastModified)}</span>}
                </div>
            </div>
            <Button
                variant="bare"
                onClick={(e) => { e.stopPropagation(); onMenu(e.currentTarget as HTMLElement); }}
                className={`${KEBAB} opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity`}
                aria-label="Folder options"
            >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
                </svg>
            </Button>
            <span aria-hidden="true" className="flex-shrink-0">
                <ChevronRightIcon className="w-4 h-4 text-slate-400 dark:text-zinc-500" />
            </span>
        </div>
    );
};

interface DocRowProps {
    doc: Document;
    selected: boolean;
    isTouch: boolean;
    categoryName?: string;
    showAssign?: boolean;
    onSelect: () => void;
    onOpen: () => void;
    onMenu: (anchor: HTMLElement) => void;
    onAssignToMatter?: () => void;
    onDragStart?: () => void;
    onDragEnd?: () => void;
    matterHint?: string;
}

export const DocRow: React.FC<DocRowProps> = ({ doc, selected, isTouch, categoryName, showAssign, onSelect, onOpen, onMenu, onAssignToMatter, onDragStart, onDragEnd, matterHint }) => {
    const fileName = doc.file?.name || doc.title;
    // Round 41 subtitle: the parties the analysis extracted, else the
    // match/matter hint — the gray second line under the bold title.
    const subtitle = doc.extractedMetadata?.partiesInvolved?.length
        ? doc.extractedMetadata.partiesInvolved.join(' & ')
        : matterHint;
    const ext = fileExtensionSafe(fileName, '');
    return (
        <div
            id={`doc-row-${doc.id}`}
            draggable={!isTouch && !!onDragStart}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onDragStart?.(); }}
            onDragEnd={onDragEnd}
            onClick={() => (isTouch ? onOpen() : onSelect())}
            onDoubleClick={onOpen}
            onKeyDown={(e) => {
                // Keyboard parity with the pointer row: Enter opens the
                // preview on touch-style layouts, Space/Enter selects.
                if (e.key === 'Enter') { e.preventDefault(); onSelect(); }
                else if (e.key === ' ') { e.preventDefault(); onSelect(); }
            }}
            role="option"
            aria-selected={selected}
            aria-label={`${doc.title}${doc.file ? `, ${formatBytes(doc.file.size)}` : ''}`}
            tabIndex={0}
            title={doc.title}
            className={`${CARD} group flex items-start gap-2.5 px-2.5 py-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/60 ${
                selected
                    ? 'bg-primary-50/70 dark:bg-primary-900/15 border-primary-300 dark:border-primary-700 ring-1 ring-primary-300 dark:ring-primary-700'
                    : ''
            }`}
        >
            {/* Selection accent — the mockup's left blue edge. */}
            {selected && <span aria-hidden="true" className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r-full bg-primary-500 flex-shrink-0" />}
            {getFileIcon(fileName, doc.file?.type)}
            <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                    <DocStatusBadge doc={doc} categoryName={categoryName} />
                    {doc.analysisState === 'complete' && <SparklesIcon className="w-3 h-3 text-purple-500 flex-shrink-0" />}
                </div>
                <p className={`text-[13px] font-semibold leading-snug line-clamp-2 break-words ${selected ? 'text-primary-900 dark:text-primary-100' : 'text-slate-900 dark:text-white'}`}>{doc.title}</p>
                {subtitle && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400 truncate">{subtitle}</p>}
                {/* Meta footer — below a hairline divider, Drive-style. */}
                <div className="mt-1 pt-1 border-t border-slate-100 dark:border-zinc-700/60 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
                    <span className="font-bold truncate">{doc.file ? `${formatBytes(doc.file.size)}${ext ? ` · ${ext.toUpperCase()}` : ''}` : categoryName || 'Document'}</span>
                    <span className="ml-auto pl-2 whitespace-nowrap flex-shrink-0">{formatDateSafe(doc.dateFiled)}</span>
                </div>
            </div>
            {/* Secondary actions (Assign to Matter) live in the item's ⋮ menu
                (DocActionMenu → "Assign to Matter") — no bulky on-row button,
                keeping document rows slim and compact. */}
            <Button variant="bare"  onClick={(e) => { e.stopPropagation(); onMenu(e.currentTarget as HTMLElement); }} className={KEBAB} aria-label="More options">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
                </svg>
            </Button>
        </div>
    );
};

/** Empty state for a workspace with no documents yet. Replaces the old
 *  one-line "No documents yet" text with a clear next action. */
export const DocumentsEmptyState: React.FC<{ onUpload?: () => void }> = ({ onUpload }) => (
    <div className="flex flex-col items-center justify-center text-center px-6 py-14">
        <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-zinc-800 flex items-center justify-center mb-4">
            <LargeFolderIcon className="w-6 h-6 text-slate-400" />
        </div>
        <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100">No documents yet</h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400 max-w-xs leading-relaxed">
            Upload a file or create a document to get started. Files are organised into matter folders automatically.
        </p>
        {onUpload && (
            <Button
                variant="bare"
                onClick={onUpload}
                className="mt-4 h-8 px-3 rounded-md bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700 transition-colors inline-flex items-center gap-1.5"
            >
                <UploadIcon className="w-3.5 h-3.5" />
                Upload a file
            </Button>
        )}
    </div>
);

export interface FolderRowsContentProps {
    current: FolderNode;
    visibleFolders: FolderNode[];
    docFiles: Document[];
    selectedDocId: string | null;
    isTouch: boolean;
    dragDocId: string | null;
    dropTargetId: string | null;
    categoryName: (id?: string) => string | undefined;
    matterLabel: string;
    onOpenFolder: (node: FolderNode) => void;
    onSelect: (doc: Document) => void;
    onOpen: (doc: Document) => void;
    onMenu: (doc: Document, anchor: HTMLElement) => void;
    onFolderMenu: (node: FolderNode, anchor: HTMLElement) => void;
    onDragStart: (docId: string) => void;
    onDropOnFolder: (docId: string, node: FolderNode) => void;
    setDropTargetId: (id: string | null) => void;
    onAssignToMatter: (doc: Document) => void;
}

export const FolderRowsContent: React.FC<FolderRowsContentProps> = ({
    current, visibleFolders, docFiles, selectedDocId, isTouch, dragDocId, dropTargetId,
    categoryName, matterLabel, onOpenFolder, onSelect, onOpen, onMenu, onFolderMenu,
    onDragStart, onDropOnFolder, setDropTargetId, onAssignToMatter,
}) => {
    const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
    const showAssign = current.kind === 'general' || current.kind === 'root';
    return (
        <div className="pb-24">
            {visibleFolders.length > 0 && (
                <div className="mb-5">
                    <SectionLabel
                        label={current.kind === 'root' ? 'Folders' : 'Subfolders'}
                        count={visibleFolders.length}
                        hint={current.kind === 'root' ? `auto-organized by ${matterLabel.toLowerCase()}` : undefined}
                    />
                    <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 border-b border-slate-100 dark:border-zinc-800/80">
                        {visibleFolders.map(node => (
                            <FolderRow
                                key={node.id}
                                node={node}
                                isDropTarget={(dropTargetId || dragOverFolder) === node.id && !!dragDocId}
                                onOpen={() => onOpenFolder(node)}
                                onMenu={(anchor) => onFolderMenu(node, anchor)}
                                onDropOnFolder={() => { setDragOverFolder(null); if (dragDocId) onDropOnFolder(dragDocId, node); }}
                            />
                        ))}
                    </div>
                </div>
            )}
            {docFiles.length > 0 ? (
                <div>
                    <SectionLabel label="Files" count={docFiles.length} />
                    <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 border-b border-slate-100 dark:border-zinc-800/80">
                        {docFiles.map(doc => (
                            <DocRow
                                key={doc.id}
                                doc={doc}
                                selected={selectedDocId === doc.id}
                                isTouch={isTouch}
                                categoryName={categoryName(doc.categoryId)}
                                showAssign={showAssign && !doc.matterId && !doc.matter}
                                onSelect={() => onSelect(doc)}
                                onOpen={() => onOpen(doc)}
                                onMenu={(anchor) => onMenu(doc, anchor)}
                                onAssignToMatter={() => onAssignToMatter(doc)}
                                onDragStart={() => onDragStart(doc.id)}
                                onDragEnd={() => { setDragOverFolder(null); setDropTargetId(null); }}
                            />
                        ))}
                    </div>
                </div>
            ) : visibleFolders.length === 0 ? (
                <div className="py-16 flex flex-col items-center text-center">
                    <LargeFolderIcon className="w-12 h-12 text-slate-200 dark:text-zinc-700 mb-3" />
                    <p className="text-sm font-bold text-slate-500">This folder is empty</p>
                    <p className="text-xs text-slate-400 mt-1">Upload a file or create a document with + New.</p>
                </div>
            ) : null}
            {dragDocId && (
                <p className="fixed bottom-2 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-slate-900/85 text-white text-xs font-bold pointer-events-none">
                    Drag onto a folder to move the file
                </p>
            )}
        </div>
    );
};

// ─── Search results ─────────────────────────────────────────────────────────

export interface SearchResultsProps {
    hits: { doc: Document; field: string }[];
    folderHits: FolderNode[];
    docs: Document[];
    view: 'grid' | 'rows';
    selectedDocId: string | null;
    isTouch: boolean;
    categoryName: (id?: string) => string | undefined;
    /** Round 41: the folder each hit lives in — file matches group under
        their parent folder's header with a one-click jump to it. */
    parentOf?: (doc: Document) => FolderNode | undefined;
    onOpenFolder: (node: FolderNode) => void;
    onSelect: (doc: Document) => void;
    onOpen: (doc: Document) => void;
    onMenu: (doc: Document, anchor: HTMLElement) => void;
}

export const SearchResults: React.FC<SearchResultsProps> = ({ hits, folderHits, docs, view, selectedDocId, isTouch, categoryName, parentOf, onOpenFolder, onSelect, onOpen, onMenu }) => {
    const fieldLabel: Record<string, string> = {
        title: 'title match', matter: 'matter match', suit: 'suit number match',
        category: 'category match', folder: 'folder match',
    };

    // Round 41: group the file hits under their parent folder — the Stitch
    // search layout ("MATCHES IN CHINEDU AND SONS (1)" + View-folder link),
    // so every hit shows WHERE it lives, not just that it matched.
    const groups: { node: FolderNode | undefined; hits: { doc: Document; field: string }[] }[] = [];
    const groupIndex = new Map<string, number>();
    hits.forEach(h => {
        const parent = parentOf?.(h.doc);
        const key = parent ? parent.id : 'ungrouped';
        let idx = groupIndex.get(key);
        if (idx === undefined) {
            idx = groups.length;
            groupIndex.set(key, idx);
            groups.push({ node: parent, hits: [] });
        }
        groups[idx].hits.push(h);
    });

    return (
        <div className="pb-24 space-y-5">
            {folderHits.length > 0 && (
                <div>
                    <SectionLabel label="Matching Folders" count={folderHits.length} />
                    <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 border-b border-slate-100 dark:border-zinc-800/80">
                        {folderHits.map(node => (
                            <Button variant="bare"  key={node.id} onClick={() => onOpenFolder(node)}
                                className={`w-full flex items-center gap-3 p-3 sm:px-4 ${CARD} text-left`}>
                                <LargeFolderIcon className={`w-5 h-5 ${FOLDER_ICON_COLORS[node.kind] || 'text-slate-400'} flex-shrink-0`} />
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">{node.label}</p>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                                        {node.suitNumber ? `${node.suitNumber} · ` : ''}{node.totalDocs} item{node.totalDocs !== 1 ? 's' : ''}
                                    </p>
                                </div>
                                <ChevronRightIcon className="w-4 h-4 text-slate-300 flex-shrink-0" />
                            </Button>
                        ))}
                    </div>
                </div>
            )}
            {groups.map(g => (
                <div key={g.node ? g.node.id : 'ungrouped'}>
                    <SectionLabel
                        label={g.node ? `Matches in ${g.node.label}` : 'Matches'}
                        count={g.hits.length}
                        action={g.node ? (
                            <Button variant="bare" 
                                onClick={() => onOpenFolder(g.node!)}
                                className="whitespace-nowrap text-2xs font-bold text-primary-600 dark:text-primary-400 hover:underline"
                                title="Open this folder"
                            >View folder</Button>
                        ) : undefined}
                    />
                    {view === 'grid' ? (
                        <div className={GRID_COLS}>
                            {g.hits.map(h => (
                                <DocCard
                                    key={h.doc.id}
                                    doc={h.doc}
                                    selected={selectedDocId === h.doc.id}
                                    isTouch={isTouch}
                                    categoryName={categoryName(h.doc.categoryId)}
                                    onSelect={() => onSelect(h.doc)}
                                    onOpen={() => onOpen(h.doc)}
                                    onMenu={(anchor) => onMenu(h.doc, anchor)}
                                    matterHint={fieldLabel[h.field]}
                                />
                            ))}
                        </div>
                    ) : (
                        <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 border-b border-slate-100 dark:border-zinc-800/80">
                            {g.hits.map(h => (
                                <DocRow
                                    key={h.doc.id}
                                    doc={h.doc}
                                    selected={selectedDocId === h.doc.id}
                                    isTouch={isTouch}
                                    categoryName={categoryName(h.doc.categoryId)}
                                    onSelect={() => onSelect(h.doc)}
                                    onOpen={() => onOpen(h.doc)}
                                    onMenu={(anchor) => onMenu(h.doc, anchor)}
                                    matterHint={fieldLabel[h.field]}
                                />
                            ))}
                        </div>
                    )}
                </div>
            ))}
            {hits.length === 0 && docs.length === 0 && folderHits.length === 0 && (
                <div className="py-12 flex flex-col items-center text-center">
                    <DocumentIcon className="w-10 h-10 text-slate-200 dark:text-zinc-700 mb-3" />
                    <p className="text-sm font-bold text-slate-500">No matches</p>
                    <p className="text-xs text-slate-400 mt-1">Try another term — titles, party names, suit numbers and categories are searched.</p>
                </div>
            )}
        </div>
    );
};

// ─── Context action menus (Round 47, owner report 2026-12-03) ────────────────
// The ⋮ menus were full-width bottom-sheets / centered sm:max-w-sm modals with
// w-9 icon tiles + sub-descriptions — an oversized card whose rows read
// inconsistently centered. They are now the ONE dropdown standard: the
// shared Menu primitive (portal + measured clamping + systemAlert tier)
// anchored to the ⋮ button itself, with compact MenuItem rows — a FIXED w-4
// icon slot and consistent gap-3 so every leading icon shares ONE x-coordinate
// and every label a second, sub-labels dropped (they bloated the menu), and
// Delete alone at the bottom in danger styling behind a hairline separator.

export interface DocActionMenuProps {
    anchorRef: React.RefObject<HTMLElement | null>;
    doc: Document;
    unassigned: boolean;
    onClose: () => void;
    onOpen: () => void;
    onViewDetails: () => void;
    onEdit: () => void;
    onRename: () => void;
    onMove: () => void;
    onLinkToMatter: () => void;
    onDownload: () => void;
    onDelete: () => void;
}

const PencilIcon: React.FC = () => (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 11-3.536 3.536L6.5 13.5V17h3.5l7.071-7.071z" />
    </svg>
);
const MoveIcon: React.FC = () => (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
    </svg>
);

export const DocActionMenu: React.FC<DocActionMenuProps> = ({
    anchorRef, doc, unassigned, onClose, onOpen, onViewDetails, onEdit, onRename, onMove, onLinkToMatter, onDownload, onDelete,
}) => (
    <Menu anchorRef={anchorRef} open onClose={onClose} align="end" minWidth={200} ariaLabel={`Actions for ${doc.title}`}>
        <MenuItem icon={<ArrowsExpandIcon className="w-4 h-4 text-emerald-500" />} onClick={onOpen}>Open</MenuItem>
        <MenuItem icon={<EyeIcon className="w-4 h-4 text-slate-400" />} onClick={onViewDetails}>Document Details</MenuItem>
        <MenuItem icon={<EditIcon className="w-4 h-4 text-primary-500" />} onClick={onEdit}>Edit in DraftPro</MenuItem>
        <MenuItem icon={<PencilIcon />} onClick={onRename}>Rename</MenuItem>
        <MenuItem icon={<MoveIcon />} onClick={onMove}>Move to…</MenuItem>
        {unassigned && (
            <MenuItem icon={<LinkIcon className="w-4 h-4 text-primary-500" />} onClick={onLinkToMatter}>Assign to Matter</MenuItem>
        )}
        {doc.file && (
            <MenuItem icon={<DownloadIcon className="w-4 h-4 text-emerald-500" />} onClick={onDownload}>Download / Export</MenuItem>
        )}
        <MenuSeparator />
        <MenuItem danger icon={<TrashIcon className="w-4 h-4" />} onClick={onDelete}>Delete</MenuItem>
    </Menu>
);

export interface FolderActionMenuProps {
    anchorRef: React.RefObject<HTMLElement | null>;
    node: FolderNode;
    onClose: () => void;
    onOpen: () => void;
    onRename: () => void;
    onDelete: () => void;
}

export const FolderActionMenu: React.FC<FolderActionMenuProps> = ({ anchorRef, node, onClose, onOpen, onRename, onDelete }) => {
    const isCustom = node.kind === 'custom';
    return (
        <Menu anchorRef={anchorRef} open onClose={onClose} align="end" minWidth={200} ariaLabel={`Actions for ${node.label}`}>
            <MenuItem icon={<ChevronRightIcon className="w-4 h-4 text-primary-500" />} onClick={onOpen}>Open</MenuItem>
            <MenuItem icon={<PencilIcon />} onClick={onRename}>Rename</MenuItem>
            {isCustom && (
                <>
                    <MenuSeparator />
                    <MenuItem danger icon={<TrashIcon className="w-4 h-4" />} onClick={onDelete}>Delete Folder</MenuItem>
                </>
            )}
        </Menu>
    );
};

// ─── Modal shell (rename / move / new folder) ────────────────────────────────

export const ModalShell: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
    <div className={`fixed inset-0 ${Z_CLASS.modal} flex items-end sm:items-center justify-center animate-in fade-in duration-200 p-4`}>
        <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
        <div className="relative w-full sm:max-w-md bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-zinc-700 p-5 max-h-[85vh] overflow-y-auto animate-in slide-in-from-bottom sm:zoom-in-95 duration-300">
            <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{title}</h3>
                <Button variant="bare"  onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-zinc-800" aria-label="Close">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </Button>
            </div>
            {children}
        </div>
    </div>
);

// ─── Move modal (folder picker) ─────────────────────────────────────────────

export interface MoveModalProps {
    doc: Document;
    tree: FolderNode;
    mattersOnly?: boolean;
    onClose: () => void;
    onMove: (node: FolderNode) => void;
}

export const MoveModal: React.FC<MoveModalProps> = ({ doc, tree, mattersOnly, onClose, onMove }) => {
    const [filter, setFilter] = useState('');
    const q = filter.trim().toLowerCase();
    const matterNodes = tree.children.filter(n => n.kind === 'matter');
    const general = tree.children.find(n => n.kind === 'general');
    const customNodes = tree.children.filter(n => n.kind === 'custom');
    const filteredMatterNodes = q
        ? matterNodes.filter(n => n.label.toLowerCase().includes(q) || (n.suitNumber || '').toLowerCase().includes(q))
        : matterNodes;

    const Row: React.FC<{ node: FolderNode; bold?: boolean }> = ({ node, bold }) => (
        <Button variant="bare" 
            onClick={() => onMove(node)}
            className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-left transition-colors hover:bg-primary-50 dark:hover:bg-primary-900/20 ${bold ? 'font-bold' : ''}`}
        >
            <LargeFolderIcon className={`w-4 h-4 flex-shrink-0 ${FOLDER_ICON_COLORS[node.kind] || 'text-slate-400'}`} />
            <span className="flex-1 min-w-0 truncate text-sm text-slate-700 dark:text-zinc-200">{node.label}</span>
            {node.suitNumber && <span className="text-2xs text-slate-400 flex-shrink-0 hidden sm:inline">{node.suitNumber}</span>}
        </Button>
    );

    return (
        <ModalShell title={`Move "${doc.title}"`} onClose={onClose}>
            <Input styleVariant="bare" 
                autoFocus={!mattersOnly}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter matters by name or suit number…"
                inputClassName="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 mb-3"
            />
            <div className="max-h-80 overflow-y-auto custom-scrollbar border border-slate-200 dark:border-zinc-700 rounded-lg p-1.5 space-y-0.5">
                <p className="px-3 py-1.5 text-2xs font-black uppercase tracking-widest text-slate-400">Matter folders</p>
                {filteredMatterNodes.length === 0 && <p className="px-3 py-2 text-xs text-slate-400 italic">No matters match "{filter}".</p>}
                {filteredMatterNodes.map(node => <Row key={node.id} node={node} bold />)}
                {!mattersOnly && (
                    <>
                        <p className="px-3 py-1.5 mt-2 text-2xs font-black uppercase tracking-widest text-slate-400">Other destinations</p>
                        {general && <Row node={general} bold />}
                        {customNodes.map(node => <Row key={node.id} node={node} />)}
                    </>
                )}
            </div>
            <p className="mt-3 text-xs text-slate-400">
                Moving a file into a matter folder keeps it linked to that matter; moving to General / Unassigned clears the link.
            </p>
            <div className="flex justify-end mt-4">
                <Button variant="bare"  onClick={onClose} className="px-4 py-2 text-sm font-bold rounded-lg bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200">Cancel</Button>
            </div>
        </ModalShell>
    );
};
