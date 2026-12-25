import React, { useMemo, useState } from 'react';
import { NoteNotebook, NotePage, User } from '../../types';
import { Button, Input } from '../ui';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui';
import { MATTERS_NOTEBOOK_ID } from '../../constants';
import { getEventTypeBadgeClass } from '../../utils/colorUtils';
import { timeAgo } from '../../utils/colorUtils';

/**
 * PracticeNotesSidebar — the dedicated notebook navigation for the Practice
 * Notes workspace (PART B §4.1): search, new notebook, notebook list with
 * scope badges + management menus, pinned pages and recently opened pages.
 * Collapsible to maximise the writing canvas. All controls ride the ui
 * primitives (ADR-0004: zero raw form elements).
 */

export interface NoteSearchResult {
    page: NotePage;
    notebookName: string;
    sectionName: string;
    snippet: string;
}

interface PracticeNotesSidebarProps {
    notebooks: NoteNotebook[];
    selectedNotebookId: string | null;
    onSelectNotebook: (id: string) => void;
    onNewNotebook: () => void;
    onRenameNotebook: (nb: NoteNotebook) => void;
    onDeleteNotebook: (nb: NoteNotebook) => void;
    searchValue: string;
    onSearchChange: (v: string) => void;
    searchResults: NoteSearchResult[];
    pinnedPages: { page: NotePage; notebookName: string }[];
    recentPages: { page: NotePage; notebookName: string }[];
    onOpenPage: (page: NotePage) => void;
    currentUserName?: string;
    collapsed: boolean;
    onToggleCollapse: () => void;
}

const PanelRightClose: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <line x1="15" y1="4" x2="15" y2="20" />
    </svg>
);

const PanelRightOpen: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <line x1="9" y1="4" x2="9" y2="20" />
    </svg>
);

const SearchIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <circle cx="11" cy="11" r="7" />
        <line x1="21" y1="21" x2="16.5" y2="16.5" />
    </svg>
);

const PlusIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <line x1="12" y1="5" x2="12" y2="19" />
        <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
);

const MoreIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <circle cx="5" cy="12" r="1.6" />
        <circle cx="12" cy="12" r="1.6" />
        <circle cx="19" cy="12" r="1.6" />
    </svg>
);

const DotsFor: React.FC<{ color?: string | null }> = ({ color }) => (
    <span className={`w-2 h-2 rounded-full flex-shrink-0 ${color ? getEventTypeBadgeClass(color, 'bg') : 'bg-slate-400'}`} aria-hidden="true" />
);

export const PracticeNotesSidebar: React.FC<PracticeNotesSidebarProps> = ({
    notebooks, selectedNotebookId, onSelectNotebook, onNewNotebook, onRenameNotebook, onDeleteNotebook,
    searchValue, onSearchChange, searchResults, pinnedPages, recentPages, onOpenPage,
    collapsed, onToggleCollapse,
}) => {
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const menuAnchorRef = React.useRef<HTMLButtonElement | null>(null);
    const [searchFocus, setSearchFocus] = useState(false);

    const showSearch = !collapsed;
    const searching = searchValue.trim().length > 0;

    if (collapsed) {
        return (
            <aside className="w-11 flex-shrink-0 h-full border-r border-slate-200 dark:border-dim-700 bg-white dark:bg-zinc-800 flex flex-col items-center py-2 gap-1.5">
                <Button
                    variant="ghost" size="sm" iconOnly onClick={onToggleCollapse}
                    title="Expand Practice Notes sidebar" aria-label="Expand sidebar"
                    className="text-slate-500 dark:text-zinc-400"
                    icon={PanelRightOpen}
                />
                <Button
                    variant="ghost" size="sm" iconOnly
                    onClick={() => { onToggleCollapse(); setSearchFocus(true); }}
                    title="Search Practice Notes" aria-label="Search notes"
                    className="text-slate-500 dark:text-zinc-400"
                    icon={SearchIcon}
                />
                <Button
                    variant="ghost" size="sm" iconOnly onClick={onNewNotebook}
                    title="New notebook" aria-label="New notebook"
                    className="text-slate-500 dark:text-zinc-400"
                    icon={PlusIcon}
                />
            </aside>
        );
    }

    return (
        <aside className="w-64 flex-shrink-0 h-full border-r border-slate-200 dark:border-dim-700 bg-white dark:bg-zinc-800 flex flex-col overflow-hidden">
            {/* Header row */}
            <div className="flex items-center justify-between px-3 pt-3 pb-1 flex-shrink-0">
                <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">Practice Notes</h2>
                    <p className="text-2xs text-slate-400 dark:text-zinc-500">Notebooks · Sections · Pages</p>
                </div>
                <Button
                    variant="ghost" size="sm" iconOnly onClick={onToggleCollapse}
                    title="Collapse sidebar — maximise writing space" aria-label="Collapse sidebar"
                    className="text-slate-400 dark:text-zinc-500 flex-shrink-0"
                    icon={PanelRightClose}
                />
            </div>

            {/* Search */}
            <div className="px-3 py-2 flex-shrink-0">
                <div className="relative">
                    <SearchIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <Input
                        styleVariant="bare"
                        value={searchValue}
                        onChange={(e) => onSearchChange(e.target.value)}
                        onFocus={() => setSearchFocus(true)}
                        onBlur={() => setSearchFocus(false)}
                        placeholder="Search notes…"
                        aria-label="Search notebooks, pages and content"
                        className={`w-full pl-8 pr-2 py-1.5 text-xs rounded-lg border transition-colors bg-slate-50 dark:bg-zinc-900/60 text-slate-700 dark:text-zinc-200 placeholder:text-slate-400 dark:placeholder:text-zinc-500 ${searchFocus ? 'border-primary-400 dark:border-primary-500' : 'border-slate-200 dark:border-dim-700'} focus:outline-none focus:ring-1 focus:ring-primary-400`}
                    />
                </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-2 pb-2">
                {/* SEARCH RESULTS overlay the tree while searching */}
                {searching ? (
                    <div className="space-y-0.5">
                        <p className="px-2 py-1 text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                            {searchResults.length} result{searchResults.length !== 1 ? 's' : ''}
                        </p>
                        {searchResults.map(({ page, notebookName, sectionName, snippet }) => (
                            <Button
                                key={page.id}
                                variant="bare"
                                onClick={() => onOpenPage(page)}
                                className="w-full flex-col items-stretch justify-start text-left !px-2 !py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                            >
                                <p className="text-xs font-semibold text-slate-800 dark:text-zinc-100 truncate">{page.title || 'Untitled'}</p>
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 truncate">
                                    {notebookName}{sectionName ? ` · ${sectionName}` : ''} · {timeAgo(page.updatedAt)}
                                </p>
                                {snippet && <p className="text-2xs text-slate-500 dark:text-zinc-400 line-clamp-2 mt-0.5">{snippet}</p>}
                            </Button>
                        ))}
                        {searchResults.length === 0 && (
                            <p className="px-2 py-3 text-2xs text-slate-400 dark:text-zinc-500">No matching pages.</p>
                        )}
                    </div>
                ) : (
                    <>
                        {/* Pinned (§9) */}
                        {pinnedPages.length > 0 && (
                            <div className="mb-2">
                                <MenuLabel>Pinned</MenuLabel>
                                {pinnedPages.slice(0, 6).map(({ page, notebookName }) => (
                                    <Button
                                        key={`pin-${page.id}`}
                                        variant="bare"
                                        onClick={() => onOpenPage(page)}
                                        className="w-full flex-col items-stretch justify-start text-left !px-2 !py-1 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                                        title={`Pinned · ${notebookName}`}
                                    >
                                        <p className="text-xs font-medium text-slate-700 dark:text-zinc-200 truncate">📌 {page.title || 'Untitled'}</p>
                                    </Button>
                                ))}
                            </div>
                        )}

                        {/* Notebook list */}
                        <MenuLabel>Notebooks</MenuLabel>
                        <div className="space-y-0.5">
                            <Button
                                variant="bare"
                                onClick={() => onSelectNotebook(MATTERS_NOTEBOOK_ID)}
                                className={`w-full flex items-center gap-2 !px-2 !py-1.5 rounded-lg text-left transition-colors ${
                                    selectedNotebookId === MATTERS_NOTEBOOK_ID
                                        ? 'bg-primary-100 dark:bg-primary-900/40 text-primary-900 dark:text-primary-100'
                                        : 'hover:bg-slate-100 dark:hover:bg-zinc-700/60 text-slate-700 dark:text-zinc-200'
                                }`}
                            >
                                <span className="w-5 h-5 rounded-md bg-slate-200 dark:bg-zinc-700 flex items-center justify-center flex-shrink-0 text-2xs">⚖️</span>
                                <span className="text-xs font-semibold truncate flex-1">Matter Notes</span>
                                <span className="text-3xs text-slate-400 dark:text-zinc-500 flex-shrink-0">read-only</span>
                            </Button>
                            {notebooks.map(nb => {
                                const active = selectedNotebookId === nb.id;
                                return (
                                    <div key={nb.id} className="relative">
                                        <Button
                                            variant="bare"
                                            onClick={() => onSelectNotebook(nb.id)}
                                            className={`w-full flex items-center gap-2 !px-2 !py-1.5 rounded-lg text-left transition-colors ${
                                                active
                                                    ? 'bg-primary-100 dark:bg-primary-900/40 text-primary-900 dark:text-primary-100'
                                                    : 'hover:bg-slate-100 dark:hover:bg-zinc-700/60 text-slate-700 dark:text-zinc-200'
                                            }`}
                                        >
                                            <DotsFor color={nb.color} />
                                            <span className="text-xs font-medium truncate flex-1">{nb.name}</span>
                                            {nb.scope === 'private' && (
                                                <span className="text-3xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 flex-shrink-0" title="Private notebook — only you can see it">🔒</span>
                                            )}
                                        </Button>
                                        <Button
                                            variant="bare" size="sm" iconOnly
                                            onClick={(e: any) => { e.stopPropagation(); setMenuFor(menuFor === nb.id ? null : nb.id); }}
                                            aria-label={`Notebook actions for ${nb.name}`}
                                            title="Notebook actions"
                                            ref={menuFor === nb.id ? menuAnchorRef : undefined}
                                            className={`absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6 !px-0 ${active ? 'text-primary-700 dark:text-primary-200' : 'text-slate-300 dark:text-zinc-600'} hover:text-slate-600 dark:hover:text-zinc-300`}
                                            icon={MoreIcon}
                                        />
                                        <Menu
                                            anchorRef={menuAnchorRef}
                                            open={menuFor === nb.id}
                                            onClose={() => setMenuFor(null)}
                                            ariaLabel={`Actions for ${nb.name}`}
                                            align="end"
                                        >
                                            <MenuItem icon={<PlusIcon className="w-4 h-4" />} onClick={() => { onNewNotebook(); setMenuFor(null); }}>New notebook</MenuItem>
                                            <MenuSeparator />
                                            <MenuItem onClick={() => { onRenameNotebook(nb); setMenuFor(null); }}>Rename notebook</MenuItem>
                                            <MenuItem danger onClick={() => { onDeleteNotebook(nb); setMenuFor(null); }}>Delete notebook…</MenuItem>
                                        </Menu>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Recent (§9) — user-scoped, private-notebook names never leak */}
                        {recentPages.length > 0 && (
                            <div className="mt-3">
                                <MenuLabel>Recently opened</MenuLabel>
                                {recentPages.slice(0, 8).map(({ page, notebookName }) => (
                                    <Button
                                        key={`rec-${page.id}`}
                                        variant="bare"
                                        onClick={() => onOpenPage(page)}
                                        className="w-full flex-col items-stretch justify-start text-left !px-2 !py-1 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                                        title={notebookName}
                                    >
                                        <p className="text-xs font-medium text-slate-600 dark:text-zinc-300 truncate">{page.title || 'Untitled'}</p>
                                        <p className="text-3xs text-slate-400 dark:text-zinc-500 truncate">{notebookName} · {timeAgo(page.updatedAt)}</p>
                                    </Button>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Footer: new notebook */}
            <div className="p-2 border-t border-slate-200 dark:border-dim-700 flex-shrink-0">
                <Button variant="secondary" size="sm" onClick={onNewNotebook} className="w-full justify-center">
                    <PlusIcon className="w-3.5 h-3.5" />
                    New Notebook
                </Button>
                <p className="mt-1.5 text-3xs text-slate-400 dark:text-zinc-500 px-1 leading-relaxed">
                    Ctrl+Alt+N new page · Ctrl+Alt+F search · Ctrl+S save now
                </p>
            </div>
        </aside>
    );
};

export default PracticeNotesSidebar;
