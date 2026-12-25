import React, { useRef, useState } from 'react';
import { NotePage, NoteSection } from '../../types';
import { Button, Menu, MenuItem, MenuLabel, MenuSeparator, Input } from '../ui';
import { timeAgo } from '../../utils/colorUtils';
import { InlinePromptDialog } from './InlinePromptDialog';

/**
 * PageTree — hierarchical page navigation for the Practice Notes workspace
 * (§3.3): nested sub-pages, active highlighting, per-page actions (new
 * subpage, duplicate, move, pin, tags, archive/delete) and EXPLICIT reorder
 * actions. Drag-and-drop is deliberately absent: reordering goes through
 * reorderNotePages so the order always PERSISTS (the legacy cosmetic DnD
 * was removed for exactly this reason).
 */

interface PageTreeProps {
    pages: NotePage[];              // pages of the notebook (already filtered to section when selected)
    allNotebookPages: NotePage[];   // full notebook page set (for child lookup)
    selectedPageId: string | null;
    onSelectPage: (pageId: string) => Promise<void> | void;
    onNewPage: () => void;
    onNewSubpage: (parent: NotePage) => void;
    onRenamePage: (page: NotePage, title: string) => void;
    onDuplicatePage: (page: NotePage) => void;
    onPinPage: (page: NotePage) => void;
    onDeletePage: (page: NotePage) => void;
    onMovePageToSection: (page: NotePage, sectionId: string) => void;
    onMovePageToNotebook: (page: NotePage, notebookId: string) => void;
    onReorderPage: (page: NotePage, direction: -1 | 1) => void;
    sections: NoteSection[];
    otherNotebooks: { id: string; name: string }[];
    collapsed: boolean;
    onToggleCollapse: () => void;
    title: string;
}

const ChevronIcon: React.FC<{ className?: string; expanded?: boolean }> = ({ className, expanded }) => (
    <svg
        className={`${className || 'w-3 h-3'} transition-transform flex-shrink-0 ${expanded ? 'rotate-90' : ''}`}
        viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}
    >
        <polyline points="9 18 15 12 9 6" />
    </svg>
);

const MoreIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
    </svg>
);

const PlusIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
    </svg>
);

const PageRow: React.FC<{
    page: NotePage;
    depth: number;
    children: NotePage[];
    expanded: Set<string>;
    toggleExpand: (id: string) => void;
    selectedPageId: string | null;
    treeProps: PageTreeProps;
    menuFor: string | null;
    setMenuFor: (v: string | null) => void;
    menuAnchorRef: React.MutableRefObject<HTMLButtonElement | null>;
    onRequestRename: (page: NotePage) => void;
}> = ({ page, depth, children: childPages, expanded, toggleExpand, selectedPageId, treeProps, menuFor, setMenuFor, menuAnchorRef, onRequestRename }) => {
    const hasChildren = childPages.length > 0;
    const isExpanded = expanded.has(page.id);
    const active = selectedPageId === page.id;
    const t = treeProps;

    return (
        <div>
            <div
                className={`group relative flex items-center gap-1 pr-1 rounded-lg transition-colors ${
                    active
                        ? 'bg-primary-100 dark:bg-primary-900/40 text-primary-900 dark:text-primary-100'
                        : 'hover:bg-slate-100 dark:hover:bg-zinc-700/60 text-slate-700 dark:text-zinc-200'
                }`}
                style={{ paddingLeft: `${depth * 14 + 4}px` }}
            >
                {hasChildren ? (
                    <Button
                        variant="bare"
                        onClick={() => toggleExpand(page.id)}
                        aria-label={isExpanded ? 'Collapse sub-pages' : 'Expand sub-pages'}
                        aria-expanded={isExpanded}
                        className="!p-1 rounded hover:bg-slate-200 dark:hover:bg-zinc-600 text-slate-400"
                    >
                        <ChevronIcon expanded={isExpanded} />
                    </Button>
                ) : (
                    <span className="p-1 w-[22px]" aria-hidden="true" />
                )}
                <Button
                    variant="bare"
                    onClick={() => void t.onSelectPage(page.id)}
                    className="flex-1 min-w-0 flex-col items-stretch justify-start text-left !px-0 !py-1.5"
                    title={page.title}
                >
                    <span className={`block truncate text-xs ${active ? 'font-bold' : 'font-medium'}`}>
                        {page.pinnedAt ? '📌 ' : ''}{page.title || 'Untitled'}
                    </span>
                    <span className="block truncate text-3xs text-slate-400 dark:text-zinc-500">
                        {timeAgo(page.updatedAt)}
                        {Array.isArray(page.tags) && page.tags.length > 0 ? ` · ${page.tags.slice(0, 2).join(', ')}` : ''}
                    </span>
                </Button>
                <Button
                    variant="bare" size="sm" iconOnly
                    onClick={(e: any) => { e.stopPropagation(); setMenuFor(menuFor === page.id ? null : page.id); }}
                    aria-label={`Page actions for ${page.title || 'Untitled'}`}
                    title="Page actions"
                    ref={menuFor === page.id ? menuAnchorRef : undefined}
                    className={`h-6 w-6 !px-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${active ? 'text-primary-700 dark:text-primary-200' : 'text-slate-400 dark:text-zinc-500'}`}
                    icon={MoreIcon}
                />
                <Menu
                    anchorRef={menuAnchorRef}
                    open={menuFor === page.id}
                    onClose={() => setMenuFor(null)}
                    ariaLabel="Page actions"
                    align="end"
                >
                    <MenuItem icon={<PlusIcon className="w-4 h-4" />} onClick={() => { t.onNewSubpage(page); setMenuFor(null); }}>Add sub-page</MenuItem>
                    <MenuItem onClick={() => { onRequestRename(page); setMenuFor(null); }}>Rename…</MenuItem>
                    <MenuItem onClick={() => { t.onDuplicatePage(page); setMenuFor(null); }}>Duplicate page</MenuItem>
                    <MenuItem onClick={() => { t.onPinPage(page); setMenuFor(null); }} active={!!page.pinnedAt}>{page.pinnedAt ? 'Unpin page' : 'Pin page'}</MenuItem>
                    <MenuSeparator />
                    <MenuLabel>Move up / down</MenuLabel>
                    <MenuItem onClick={() => { t.onReorderPage(page, -1); setMenuFor(null); }}>Move up</MenuItem>
                    <MenuItem onClick={() => { t.onReorderPage(page, 1); setMenuFor(null); }}>Move down</MenuItem>
                    <MenuSeparator />
                    <MenuLabel>Move to section</MenuLabel>
                    {t.sections.map(s => (
                        <MenuItem key={s.id} active={page.sectionId === s.id} onClick={() => { t.onMovePageToSection(page, s.id); setMenuFor(null); }}>
                            {s.name}
                        </MenuItem>
                    ))}
                    {t.otherNotebooks.length > 0 && <MenuLabel>Move to notebook</MenuLabel>}
                    {t.otherNotebooks.slice(0, 10).map(nb => (
                        <MenuItem key={nb.id} onClick={() => { t.onMovePageToNotebook(page, nb.id); setMenuFor(null); }}>{nb.name}</MenuItem>
                    ))}
                    <MenuSeparator />
                    <MenuItem danger onClick={() => { t.onDeletePage(page); setMenuFor(null); }}>Delete page…</MenuItem>
                </Menu>
            </div>
            {hasChildren && isExpanded && (
                <div>
                    {childPages.map(child => (
                        <PageRow
                            key={child.id}
                            page={child}
                            depth={depth + 1}
                            children={t.allNotebookPages.filter(p => p.parentId === child.id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))}
                            expanded={expanded}
                            toggleExpand={toggleExpand}
                            selectedPageId={selectedPageId}
                            treeProps={t}
                            menuFor={menuFor}
                            setMenuFor={setMenuFor}
                            menuAnchorRef={menuAnchorRef}
                            onRequestRename={onRequestRename}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

export const PageTree: React.FC<PageTreeProps> = (props) => {
    const { pages, allNotebookPages, selectedPageId, onNewPage, collapsed, onToggleCollapse, title } = props;
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const menuAnchorRef = useRef<HTMLButtonElement | null>(null);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [filter, setFilter] = useState('');
    const [renamePage, setRenamePage] = useState<NotePage | null>(null);

    const toggleExpand = (id: string) => {
        setExpanded(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    if (collapsed) {
        return (
            <div className="hidden md:flex w-7 flex-shrink-0 h-full border-r border-slate-200 dark:border-dim-700 bg-white dark:bg-zinc-800/50">
                <Button
                    variant="bare" iconOnly
                    onClick={onToggleCollapse}
                    aria-label="Show pages panel"
                    aria-expanded={false}
                    title="Show pages panel"
                    className="w-full h-full rounded-none border-l border-slate-200 dark:border-dim-700 text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200"
                    icon={ChevronIcon}
                />
            </div>
        );
    }

    const visible = filter.trim()
        ? allNotebookPages.filter(p => (p.title || '').toLowerCase().includes(filter.trim().toLowerCase()))
        : pages;

    return (
        <nav className="w-full md:w-72 flex-shrink-0 h-full border-r border-slate-200 dark:border-dim-700 bg-white dark:bg-zinc-800/50 flex flex-col overflow-hidden" aria-label="Pages in notebook">
            <div className="flex items-center justify-between px-3 py-2 border-b border-slate-100 dark:border-dim-700 flex-shrink-0">
                <p className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 truncate">{title}</p>
                <div className="flex items-center gap-0.5 flex-shrink-0">
                    <Button
                        variant="ghost" size="sm" iconOnly onClick={onNewPage}
                        aria-label="New page in this notebook" title="New page (Ctrl+Alt+N)"
                        className="text-slate-500 dark:text-zinc-400"
                        icon={PlusIcon}
                    />
                    <Button
                        variant="bare" size="sm" iconOnly onClick={onToggleCollapse}
                        aria-label="Hide pages panel — read and edit at full width" aria-expanded={true}
                        title="Hide pages panel — read and edit at full width"
                        className="h-6 w-6 !px-0 text-slate-400 dark:text-zinc-500"
                        icon={ChevronIcon}
                    />
                </div>
            </div>
            <div className="px-2 pt-2 flex-shrink-0">
                <Input
                    styleVariant="bare"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter pages…"
                    aria-label="Filter pages in this notebook"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-dim-700 bg-slate-50 dark:bg-zinc-900/60 text-slate-700 dark:text-zinc-200 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-primary-400"
                />
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2 space-y-0.5">
                {visible.map(page => (
                    <PageRow
                        key={page.id}
                        page={page}
                        depth={0}
                        children={allNotebookPages.filter(p => p.parentId === page.id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))}
                        expanded={expanded}
                        toggleExpand={toggleExpand}
                        selectedPageId={selectedPageId}
                        treeProps={props}
                        menuFor={menuFor}
                        setMenuFor={setMenuFor}
                        menuAnchorRef={menuAnchorRef}
                        onRequestRename={setRenamePage}
                    />
                ))}
                {visible.length === 0 && (
                    <p className="px-2 py-4 text-2xs text-slate-400 dark:text-zinc-500 text-center">
                        {filter.trim() ? 'No pages match.' : 'No pages yet — create the first one.'}
                    </p>
                )}
            </div>
            <InlinePromptDialog
                open={!!renamePage}
                title="Rename page"
                label="A clear title makes the page findable in search."
                initialValue={renamePage?.title || ''}
                placeholder="Page title"
                confirmLabel="Rename"
                onConfirm={(v) => {
                    if (renamePage && v) props.onRenamePage(renamePage, v);
                    setRenamePage(null);
                }}
                onCancel={() => setRenamePage(null)}
            />
        </nav>
    );
};

export default PageTree;
