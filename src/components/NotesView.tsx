
import React, { useMemo, useCallback, useState } from 'react';
// APP-17 (2026-12-10): @hello-pangea/dnd removed with the fake drag handles —
// the onDragEnd below was a literal no-op, so "drag to reorder" reordered
// nothing. See NoteColumn.tsx for the removal note.
import { NoteNotebook, NotePage, ModalType, User, Matter, View } from '../types';
import { NotesIcon, MATTERS_NOTEBOOK_ID, PRACTICE_NOTES_NOTEBOOK_ID } from '../constants';
import { NoteColumn } from './notes/NoteColumn';
import { NoteEditor } from './notes/NoteEditor';
// UX-27: the read-only renderer for matter pages browsed in the Matters
// notebook — the canonical write surface is the matter's own Notes tab.
import MatterPageReadOnly from './notes/MatterPageReadOnly';
import { useCoreState } from '../contexts/CoreContext';
import { useMatterState } from '../contexts/MatterContext';
import { useDocumentState } from '../contexts/DocumentContext';
import { useAuth } from '../contexts/AuthContext';
import { useDataActions } from '../contexts/DataContext';
import { useUI } from '../contexts/UIContext';
import ProTip from './ProTip';
import { Button } from './ui';
import { PanelRightClose, PanelRightOpen } from 'lucide-react';

const NotesPlaceholder: React.FC = () => (
    <div className="flex flex-col items-center justify-center h-full text-center text-slate-400 dark:text-zinc-500 p-8">
        <NotesIcon className="w-24 h-24 text-slate-300 dark:text-zinc-700" />
        <p className="mt-4 text-lg font-semibold">Select a note to view</p>
        <p className="mt-1 text-sm">Or, create a new page.</p>
    </div>
);

export const NotesView: React.FC<{ noBox?: boolean }> = ({ noBox }) => {
    const { coreState, coreActions } = useCoreState();
    const { documentState, documentActions } = useDocumentState();
    const { matterState } = useMatterState();
    const { currentUser } = useAuth();
    const { openModal, closeModal, navigateTo, currentHistoryEntry, updateCurrentHistoryEntry } = useUI();

    
    // De-structure state
    const { noteNotebooks } = coreState;
    const { notePages } = documentState;
    const { matters } = matterState;
    const { handleUpdatePageContent, handleDeleteNotebook, onDeletePage } = documentActions;

    const selectionPath = currentHistoryEntry.notesSelectionPath || [];
    const [expandedPages, setExpandedPages] = useState<Set<string>>(new Set());
    // PAGES DRAWER (2026-12-15, owner brief): the middle `PAGES IN …` column
    // collapses so a multi-page notebook can be read/edited at full width.
    const [pagesCollapsed, setPagesCollapsed] = useState(false);

    const setSelectionPath = useCallback((path: string[]) => {
        updateCurrentHistoryEntry({ notesSelectionPath: path });
    }, [updateCurrentHistoryEntry]);

    const userNotebooks = noteNotebooks.filter(nb =>
        nb.scope === 'firm' || (nb.scope === 'private' && nb.userId === currentUser?.id)
    );

    // ── Top-level pages per notebook, with ORPHAN RESCUE (2026-12-15) ──
    // INVISIBLE-NOTES FIX: a sub-page whose parent was deleted kept a
    // dangling `parentId` and rendered NOWHERE (it only ever appeared as its
    // parent's child, and the parent is gone). Promote orphans to top-level
    // so every saved page is reachable. Also guards the `order` comparator —
    // undefined `order` values produced NaN comparisons (no stable ordering).
    const topLevelPagesFor = useCallback((nbId: string): NotePage[] => {
        const inNotebook = notePages.filter(p => p.notebookId === nbId);
        const isOrphan = (p: NotePage) =>
            p.parentId !== null && !inNotebook.some(pp => pp.id === p.parentId);
        return inNotebook
            .filter(p => p.parentId === null || isOrphan(p))
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }, [notePages]);
    
    const sortedUserNotebooks = useMemo(() => {
        return [...userNotebooks].sort((a,b) => (b.isCore ? 1 : 0) - (a.isCore ? 1 : 0) || a.name.localeCompare(b.name));
    }, [userNotebooks]);

    // --- Selection Logic ---
    const selectedNotebookId = selectionPath[0]?.split(/_(.*)/s)[1];
    const selectedNotebook = sortedUserNotebooks.find(nb => nb.id === selectedNotebookId);
    const isMatterNotebook = selectedNotebookId === MATTERS_NOTEBOOK_ID;

    // Determine active Matter (if in Matter Notebook)
    const selectedMatterId = isMatterNotebook && selectionPath.length > 1 ? selectionPath[1].split(/_(.*)/s)[1] : null;
    const selectedMatter = selectedMatterId ? matters.find(m => m.id === selectedMatterId) : null;

    // Determine active Page for Editor
    const lastPathSegment = selectionPath[selectionPath.length - 1];
    const pageIdForEditor = lastPathSegment?.startsWith('page_') ? lastPathSegment.split(/_(.*)/s)[1] : null;
    const pageForEditor = notePages.find(p => p.id === pageIdForEditor);

    // Breadcrumbs for Editor
    const breadcrumbItems = useMemo(() => {
        if (!pageForEditor) return [];
        const items: { name: string; path: string[] }[] = [];
        
        if (selectedNotebook) {
             const notebookPath = [`notebook_${selectedNotebook.id}`];
             items.push({ name: selectedNotebook.name, path: notebookPath });

             if (selectedMatter) {
                 items.push({ name: selectedMatter.title, path: [...notebookPath, `matter_${selectedMatter.id}`] });
             }
        }
        
        items.push({ name: pageForEditor.title, path: selectionPath });
        return items;
    }, [pageForEditor, selectedNotebook, selectedMatter, selectionPath]);
    

    const handleSelect = (level: number, id: string) => {
        const newPath = selectionPath.slice(0, level);
        newPath.push(id);
        setSelectionPath(newPath);
    };

    // DIRECT OPEN (2026-12-15, owner brief): clicking a notebook that is a
    // standalone note (or has a single primary page) opens that note DIRECTLY
    // in the editor pane — no empty intermediate column with a dead placeholder.
    const handleSelectNotebook = (level: number, id: string) => {
        const nbId = id.startsWith('notebook_') ? id.split(/_(.*)/s)[1] : null;
        if (nbId && nbId !== MATTERS_NOTEBOOK_ID) {
            const pages = topLevelPagesFor(nbId);
            if (pages.length === 1) {
                setSelectionPath([id, `page_${pages[0].id}`]);
                return;
            }
        }
        handleSelect(level, id);
    };

    const handleBreadcrumbNav = (path: string[]) => setSelectionPath(path);

    // Responsive Mobile State Logic
    const isMobileCol1 = !selectedNotebook;
    const isMobileCol2 = selectedNotebook && (!isMatterNotebook ? !pageForEditor : !selectedMatter);
    const isMobileCol3 = isMatterNotebook ? (selectedMatter && !pageForEditor) : !!pageForEditor;
    const isMobileCol4 = isMatterNotebook && !!pageForEditor;

    const handleBackCol2 = () => setSelectionPath([]);
    const handleBackCol3 = () => setSelectionPath([`notebook_${selectedNotebookId}`]);
    // UX-27: handleBackCol4 (the matter-notebook editor's mobile back
    // action) went with the editor — Column 4 is now the read-only page
    // view with a single jump affordance.

    const confirmDeleteNotebook = (notebook: NoteNotebook) => {
        openModal('deleteConfirmation', notebook.id, {
            title: 'Delete Notebook?',
            message: `Are you sure you want to delete "${notebook.name}"?`,
            onConfirm: () => {
                if (selectionPath[0] === `notebook_${notebook.id}`) setSelectionPath([]);
                handleDeleteNotebook(notebook.id, notebook.name);
                closeModal();
            }
        });
    };
    
    const confirmDeletePage = (pageId: string) => {
         const page = notePages.find(p => p.id === pageId);
         if (!page) return;
         openModal('deleteConfirmation', pageId, {
            title: 'Delete Page?',
            message: `Delete "${page.title}"? This cannot be undone.`,
            onConfirm: () => {
                const identifier = `page_${pageId}`;
                if (selectionPath.includes(identifier)) setSelectionPath(selectionPath.slice(0, selectionPath.indexOf(identifier)));
                onDeletePage(pageId);
                closeModal();
            }
        });
    };

    return (
        <div className="h-full flex flex-col bg-slate-50 dark:bg-zinc-900 overflow-hidden">
            {!noBox && (
                <header className="sticky top-0 z-30 glass flex-shrink-0 py-2.5 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 flex justify-between items-center mb-0">
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Firm Knowledge</h2>
                </header>
            )}

            <div className={`flex-grow flex flex-col overflow-hidden ${noBox ? '' : 'p-4 sm:p-6 lg:p-8'}`}>
                {!noBox && (
                    <div className="mb-6 hidden md:block">
                        <ProTip id="notes_nav_tip">
                            PracticePro Notes are context-aware. Use 'Matter Notes' to browse notes by case, or 'Practice Notes' for general firm knowledge.
                        </ProTip>
                    </div>
                )}

            <div className={`flex-grow flex relative ${noBox ? '' : 'bg-white dark:bg-zinc-800 md:rounded-lg md:shadow-md md:border border-black/5 dark:border-white/5'} overflow-hidden`}>
                
                    {/* Column 1: Notebooks */}
                    <div className={`w-full md:w-72 flex-shrink-0 h-full md:border-r border-slate-200 dark:border-dim-700 ${isMobileCol1 ? 'block' : 'hidden md:block'}`}>
                        <NoteColumn 
                            title="Practice Notes" 
                            level={0} 
                            items={sortedUserNotebooks} 
                            type="notebook" 
                            selectionPath={selectionPath} 
                            onSelect={handleSelectNotebook} 
                            showBackButton={false} 
                            onAddNotebook={() => openModal('newNotebook')} 
                            onDeleteNotebook={confirmDeleteNotebook} 
                            onRenamePage={documentActions.handleRenamePage} 
                            onDeletePage={confirmDeletePage} 
                            allPages={notePages} 
                            noteNotebooks={sortedUserNotebooks} 
                            expandedPages={expandedPages} 
                            setExpandedPages={setExpandedPages} 
                        />
                    </div>

                    {/* Column 2: Context (Matters or Top-Level Pages) */}
                    {selectedNotebook && (
                        <div className={`w-full md:w-72 flex-shrink-0 h-full md:border-r border-slate-200 dark:border-dim-700 ${
                            pagesCollapsed && !isMatterNotebook
                                ? (isMobileCol2 ? 'block md:hidden' : 'hidden')
                                : (isMobileCol2 ? 'block' : 'hidden md:block')
                        }`}>
                             {isMatterNotebook ? (
                                <NoteColumn 
                                    key={`matters-list`}
                                    title="Browse by Matter" 
                                    level={1} 
                                    items={[...matters].sort((a, b) => a.title.localeCompare(b.title))} 
                                    type="matter" 
                                    notebookId={selectedNotebookId} 
                                    selectionPath={selectionPath} 
                                    onSelect={handleSelect}
                                    onBack={handleBackCol2}
                                    showBackButton={true}
                                    allPages={notePages}
                                    noteNotebooks={sortedUserNotebooks}
                                    expandedPages={expandedPages} 
                                    setExpandedPages={setExpandedPages}
                                    onRenamePage={documentActions.handleRenamePage}
                                    onDeletePage={confirmDeletePage}
                                />
                             ) : (
                                <NoteColumn 
                                    key={`pages-list-${selectedNotebook.id}`}
                                    title={`Pages in ${selectedNotebook.name}`}
                                    level={1} 
                                    items={topLevelPagesFor(selectedNotebook.id)}
                                    type="page" 
                                    notebookId={selectedNotebook.id} 
                                    selectionPath={selectionPath} 
                                    onSelect={handleSelect}
                                    onBack={handleBackCol2}
                                    showBackButton={true}
                                    onAddPage={(nbId) => openModal('newPage', null, { notebookId: nbId })} 
                                    onRenamePage={documentActions.handleRenamePage}
                                    onDeletePage={confirmDeletePage}
                                    allPages={notePages}
                                    noteNotebooks={sortedUserNotebooks}
                                    expandedPages={expandedPages} 
                                    setExpandedPages={setExpandedPages}
                                />
                             )}
                        </div>
                    )}

                    {/* PAGES DRAWER COLLAPSE STRIP (2026-12-15, owner brief):
                        one quiet edge control — collapse for full-width
                        reading/editing, expand to get the pages list back.
                        Desktop only; mobile keeps its stacked columns. */}
                    {selectedNotebook && !isMatterNotebook && (
                        <Button
                            variant="bare"
                            iconOnly
                            onClick={() => setPagesCollapsed(v => !v)}
                            aria-label={pagesCollapsed ? 'Show pages panel' : 'Hide pages panel for full-width reading'}
                            aria-expanded={!pagesCollapsed}
                            title={pagesCollapsed ? 'Show pages panel' : 'Hide pages panel — read and edit at full width'}
                            className="hidden md:flex w-6 h-full flex-shrink-0 items-center justify-center rounded-none border-l border-slate-200 dark:border-dim-700 text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800/60"
                            icon={pagesCollapsed ? PanelRightOpen : PanelRightClose}
                        />
                    )}

                    {/* Column 3 & 4 Wrapper */}
                    <div className={`flex-1 min-w-0 h-full md:flex ${isMobileCol3 || isMobileCol4 ? 'block' : 'hidden md:flex'}`}>
                        {/* Column 3 (matter pages) is a BROWSER — UX-27: no
                            add-page affordance here. New matter notes are
                            written in the matter's Notes tab (the canonical
                            surface); this column just navigates to them. */}
                        {isMatterNotebook && selectedMatter ? (
                             <div className={`w-full md:w-72 flex-shrink-0 h-full md:border-r border-slate-200 dark:border-dim-700 ${isMobileCol3 ? 'block' : 'hidden md:block'}`}>
                                <NoteColumn 
                                    key={`matter-pages-${selectedMatter.id}`}
                                    title={`Notes for ${selectedMatter.title}`}
                                    level={2} 
                                    items={notePages
                                        .filter(p => p.matterId === selectedMatter.id && p.parentId === null)
                                        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))} 
                                    type="page" 
                                    notebookId={MATTERS_NOTEBOOK_ID} 
                                    selectionPath={selectionPath} 
                                    onSelect={handleSelect}
                                    onBack={handleBackCol3}
                                    showBackButton={true}
                                    onRenamePage={documentActions.handleRenamePage}
                                    onDeletePage={confirmDeletePage}
                                    allPages={notePages}
                                    noteNotebooks={sortedUserNotebooks}
                                    expandedPages={expandedPages} 
                                    setExpandedPages={setExpandedPages}
                                />
                             </div>
                        ) : !isMatterNotebook && pageForEditor ? (
                             <div className={`flex-1 h-full ${isMobileCol3 ? 'block' : 'hidden md:block'}`}>
                                <NoteEditor
                                    key={`editor-${pageForEditor.id}`}
                                    page={pageForEditor}
                                    matter={matters.find(m => m.id === pageForEditor.matterId)}
                                    onSave={(id, title, content) => documentActions.handleUpdatePageContent(id, title, content)}
                                    onDelete={confirmDeletePage}
                                    onCopy={(pageId) => openModal('newPage', null, { copyFromPageId: pageId })}
                                    onNavigateToMatter={(matterId) => navigateTo('matterDetail', matterId, { initialTab: 'endorsements' })}
                                    onBack={handleBackCol3}
                                    showBackButton={true}
                                    breadcrumbItems={breadcrumbItems}
                                    onBreadcrumbNav={handleBreadcrumbNav}
                                />
                             </div>
                        ) : !isMatterNotebook && !pageForEditor && selectedNotebook ? (
                             <div className="flex-1 h-full hidden md:block"><NotesPlaceholder /></div>
                        ) : null}

                        {/* Column 4 (matter notebook) — UX-27: READ-ONLY.
                            The matter's Notes tab is the canonical surface;
                            this browser renders the page and offers one
                            affordance: jump to the matter. */}
                        {isMatterNotebook && selectedMatter && (
                            <div className={`flex-1 h-full md:border-l border-slate-200 dark:border-dim-700 ${isMobileCol4 ? 'block' : 'hidden md:block'}`}>
                                {pageForEditor ? (
                                     <MatterPageReadOnly
                                        key={`readonly-${pageForEditor.id}`}
                                        page={pageForEditor}
                                        matter={selectedMatter}
                                        onOpenInMatter={() => navigateTo('matterDetail', selectedMatter.id, { initialTab: 'notes' })}
                                    />
                                ) : (
                                    <div className="hidden md:block"><NotesPlaceholder /></div>
                                )}
                            </div>
                        )}
                </div>
            </div>
        </div>
    </div>
);
};

export default NotesView;
