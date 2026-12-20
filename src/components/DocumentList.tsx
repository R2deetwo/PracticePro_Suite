import React, { useState, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Document } from '../types';
import { DocumentIcon, SparklesIcon, ComputerDesktopIcon, PlusIcon, EditIcon, UploadIcon, LargeFolderIcon } from '../constants';
import { useDataActions } from '../contexts/DataContext';
import { useUI } from '../contexts/UIContext';
import { useAuth } from '../contexts/AuthContext';
import { useDocumentState } from '../contexts/DocumentContext';
import { useMatterState } from '../contexts/MatterContext';
import { useCoreState } from '../contexts/CoreContext';
import { LocalDocumentManager } from './LocalDocumentManager';
import { useProduct, useTerminology } from '../contexts/ProductContext';
import { DocumentsFileManager, DocumentsManagerActions } from './documents/DocumentsFileManager';
import DocumentPreviewModal from './documents/DocumentPreviewModal';
import { useSplitControls } from './layout/SplitMasterDetail';
import { Button, Menu, MenuItem, MenuLabel, MenuSeparator } from './ui';
import { openDraftProNewTab } from '../utils/tabNavigation';

// ─────────────────────────────────────────────────────────────────────────────
// DocumentList — the Documents section's middle panel host (Round 39 build,
// Round 40 flattening 2026-12-01). The flat, endless file dump is gone: the
// cloud branch now mounts the Drive-style DocumentsFileManager (auto matter
// folders `[Party] — [Matter Type]` with documents filed directly inside,
// General/Unassigned for unlinked files, custom folders on request,
// breadcrumbs, rows/grid, search, +New, move/rename — spacious row cards
// by default). The local-storage branch (LocalDocumentManager) is unchanged.
// ─────────────────────────────────────────────────────────────────────────────

export const DocumentList: React.FC<{ isCompact?: boolean; onPreviewLocalFile?: (doc: Document) => void }> = ({ isCompact, onPreviewLocalFile }) => {
    const { documentState } = useDocumentState();
    const { matterState } = useMatterState();
    const { coreState } = useCoreState();
    const { currentUser } = useAuth();
    const { openModal, closeModal, navigateTo, addToast, openEditor } = useUI();
    const { product } = useProduct();
    const terminology = useTerminology();
    const { deleteItem } = useDataActions();

    const documents = documentState.documents;
    const folders = documentState.documentFolders;
    const matters = matterState.matters;
    const documentCategories = coreState.documentCategories;
    const navigate = useNavigate();
    const location = useLocation();
    const onViewDetails = (id: string) => navigate(`/documents/${id}`);

    const [viewMode, setViewMode] = useState<'documents' | 'local'>('documents');
    const [newMenuOpen, setNewMenuOpen] = useState(false);
    const [moreMenuOpen, setMoreMenuOpen] = useState(false);
    const newAnchorRef = useRef<HTMLDivElement>(null);
    const moreAnchorRef = useRef<HTMLDivElement>(null);
    const managerActionsRef = useRef<DocumentsManagerActions | null>(null);
    const splitControls = useSplitControls();

    // ─── Quick full-screen preview ───────────────────────────────────
    // Renders the document in the immersive DocumentPreviewModal without
    // requiring a full route navigation. Falls back to the detail view if
    // the document has neither inline content nor an attached file.
    const [quickPreviewDoc, setQuickPreviewDoc] = useState<Document | null>(null);
    const onQuickFullScreenPreview = useCallback((doc: Document) => {
        if (!doc?.content && !doc?.file) {
            onViewDetails(doc.id);
            return;
        }
        setQuickPreviewDoc(doc);
    }, []);

    const handleDownload = async (doc: Document) => {
        if (!doc.file) return;
        // If the file has a storageId, download from Convex storage.
        if (doc.file.storageId) {
            try {
                const { downloadFromConvex } = await import('../utils/convexUpload');
                await downloadFromConvex(doc.file.storageId, doc.file.name);
                return;
            } catch (err) {
                console.error('Download from Convex failed:', err);
                // Fall through to dataUrl if available.
            }
        }
        // Fall back to dataUrl (base64 — used by older documents).
        if (doc.file.dataUrl) {
            const link = document.createElement('a');
            link.href = doc.file.dataUrl;
            link.download = doc.file.name;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
    };

    // Edit in DraftPro — DOCX files open in DraftPro editor, other files
    // open the edit metadata modal.
    const handleEditDoc = (doc: Document) => {
        const isDocx = doc.file?.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
                       doc.file?.name?.toLowerCase().endsWith('.docx');
        if (isDocx && doc.file?.storageId) {
            // Open DraftPro through the single launch path: inside the Modern
            // Workspace it opens as a workspace tab, in Classic it raises the
            // launch notice — never a silent window.
            const draftKey = `draft:docx:${doc.id}`;
            if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                openDraftProNewTab(draftKey, doc.title, undefined, {
                    documentId: doc.id,
                    disableAutoDraft: true,
                    openedByAloa: false,
                });
            } else {
                navigateTo('editor', null, {
                    draftTitle: doc.title,
                    draftContent: doc.content || '',
                    disableAutoDraft: true,
                    openedByAloa: false,
                });
            }
        } else {
            // Non-DOCX files: open the edit metadata modal (existing behavior).
            openModal('editDocument', doc.id);
        }
    };

    const handleDelete = (doc: Document) => {
        openModal('deleteConfirmation', doc.id, {
            title: `Delete Document "${doc.title}"?`,
            message: 'Are you sure you want to delete this document? This action cannot be undone.',
            onConfirm: async () => {
                try {
                    await deleteItem('documents', doc.id, doc.title);
                    // Only show ONE toast — deleteItem already shows a toast
                    // on error ("Document removed."), so we only show a toast
                    // on success here. No duplicate error toast.
                    addToast('Document deleted successfully.', { type: 'success' });
                } catch (err: any) {
                    // deleteItem already handled the error and showed a toast.
                    // Don't show a duplicate — just log for debugging.
                    console.error('Delete document error:', err);
                } finally {
                    // Round 47 (owner bug report 2026-12-03): the confirmation
                    // dialog used to stay MOUNTED after the deletion finished.
                    // Close it the moment the mutation completes — success or
                    // failure — and clear every stale trace of the deleted
                    // document: the full-screen quick preview and the details
                    // route if it was open on this document.
                    closeModal();
                    setQuickPreviewDoc(prev => (prev?.id === doc.id ? null : prev));
                    if (location.pathname === `/documents/${doc.id}`) {
                        navigate('/documents');
                    }
                }
            },
            confirmText: 'Delete Permanently',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700',
        });
    };

    // + New → Upload File: hand the picked files (plus the folder context
    // the user is standing in) to the batch-upload modal.
    const handleUploadFiles = (files: File[], ctx: { matterId?: string; categoryId?: string }) => {
        openModal('batchUpload', null, {
            files,
            matterId: ctx.matterId,
            categoryId: ctx.categoryId,
        });
    };

    // + New → Create Document: open the DocumentForm pre-scoped to the
    // folder the user is standing in.
    const handleCreateDocument = (ctx: { matterId?: string; categoryId?: string }) => {
        openModal('newDocument', null, {
            matterId: ctx.matterId,
            categoryId: ctx.categoryId,
        });
    };

    void product; // product scoping of categories is applied inside CoreContext.
    void isCompact;

    return (
        <div className="flex flex-col h-full bg-white dark:bg-zinc-900 border-r border-slate-200 dark:border-zinc-800">
            {/* Row 1: Top Header Bar — Documents heading on left; DraftPro pill, + New pill, and ⋮ menu on right (all 36px height). */}
            <div className="sticky top-0 z-30 flex-shrink-0 pt-3.5 pb-2.5 px-4 bg-white dark:bg-zinc-900">
                <div className="flex items-center justify-between gap-2">
                    {/* Heading scale parity with Matters & Properties (text-xl sm:text-3xl). */}
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight truncate">Documents</h2>
                    <div className="flex items-center gap-2 flex-shrink-0">
                        {/* DraftPro secondary pill */}
                        <Button
                            variant="bare"
                            onClick={() => {
                                if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                                    openDraftProNewTab('new', 'New Document');
                                } else {
                                    openEditor();
                                }
                            }}
                            title="Open DraftPro Editor"
                            className="h-9 px-3.5 rounded-full bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-200/80 dark:hover:bg-zinc-700 transition-colors flex items-center gap-1.5 text-xs font-semibold shrink-0"
                        >
                            <SparklesIcon className="w-3.5 h-3.5 text-primary-500" />
                            <span>DraftPro</span>
                        </Button>

                        {/* Primary blue + New pill */}
                        <div ref={newAnchorRef} className="flex-shrink-0">
                            <Button
                                variant="bare"
                                onClick={() => setNewMenuOpen(o => !o)}
                                aria-haspopup="menu"
                                aria-expanded={newMenuOpen}
                                className="h-9 px-4 rounded-full bg-primary-600 text-white hover:bg-primary-700 transition-colors shadow-sm flex items-center gap-1.5 text-xs font-bold shrink-0"
                            >
                                <PlusIcon className="w-3.5 h-3.5" />
                                <span>New</span>
                            </Button>
                            <Menu
                                anchorRef={newAnchorRef}
                                open={newMenuOpen}
                                onClose={() => setNewMenuOpen(false)}
                                align="end"
                                minWidth={220}
                                ariaLabel="New document actions"
                            >
                                <MenuItem
                                    icon={<EditIcon className="w-4 h-4 text-primary-500" />}
                                    onClick={() => {
                                        setNewMenuOpen(false);
                                        if (viewMode === 'documents' && managerActionsRef.current) {
                                            managerActionsRef.current.openCreateDocument();
                                        } else {
                                            handleCreateDocument({});
                                        }
                                    }}
                                >
                                    Create Document
                                </MenuItem>
                                {viewMode === 'documents' && (
                                    <>
                                        <MenuItem
                                            icon={<UploadIcon className="w-4 h-4 text-blue-500" />}
                                            onClick={() => {
                                                setNewMenuOpen(false);
                                                managerActionsRef.current?.triggerUpload();
                                            }}
                                        >
                                            Upload File
                                        </MenuItem>
                                        <MenuItem
                                            icon={<LargeFolderIcon className="w-4 h-4 text-amber-500" />}
                                            onClick={() => {
                                                setNewMenuOpen(false);
                                                managerActionsRef.current?.openNewFolder();
                                            }}
                                        >
                                            Create Folder
                                        </MenuItem>
                                    </>
                                )}
                            </Menu>
                        </div>

                        {/* Compact circular three-dots ("⋮") menu */}
                        <div ref={moreAnchorRef} className="flex-shrink-0">
                            {/* iconOnly is REQUIRED here: variant="bare" alone injects
                                the default md padding (px-4 py-2), whose 32px inside the
                                36px circle squeezed the w-4 SVG down to a 2px viewport —
                                the "empty circle" defect (same root cause as the blank
                                rotate buttons in PdfViewer). iconOnly swaps the padding
                                for ICON_ONLY_SIZES md (w-9 h-9, zero padding) so the
                                three-dot glyph renders crisp and centered. */}
                            <Button
                                variant="bare"
                                iconOnly
                                onClick={() => setMoreMenuOpen(o => !o)}
                                aria-haspopup="menu"
                                aria-expanded={moreMenuOpen}
                                aria-label="More document controls"
                                title="Storage & layout options"
                                className="h-9 w-9 rounded-full bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-300 hover:bg-slate-200/80 dark:hover:bg-zinc-700 transition-colors flex items-center justify-center shrink-0"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
                                </svg>
                            </Button>
                            <Menu
                                anchorRef={moreAnchorRef}
                                open={moreMenuOpen}
                                onClose={() => setMoreMenuOpen(false)}
                                align="end"
                                minWidth={210}
                                ariaLabel="Storage and layout options"
                            >
                                <MenuLabel>Storage</MenuLabel>
                                <MenuItem
                                    icon={<DocumentIcon className="w-4 h-4 text-primary-500" />}
                                    active={viewMode === 'documents'}
                                    onClick={() => { setViewMode('documents'); setMoreMenuOpen(false); }}
                                >
                                    Cloud Documents
                                </MenuItem>
                                <MenuItem
                                    icon={<ComputerDesktopIcon className="w-4 h-4 text-blue-500" />}
                                    active={viewMode === 'local'}
                                    onClick={() => { setViewMode('local'); setMoreMenuOpen(false); }}
                                >
                                    Local Storage
                                </MenuItem>
                                {splitControls && (
                                    <>
                                        <MenuSeparator />
                                        <MenuLabel>Workspace Pane</MenuLabel>
                                        <MenuItem
                                            onClick={() => { splitControls.onToggleFocusPreview(); setMoreMenuOpen(false); }}
                                        >
                                            {splitControls.focusPreview ? 'Exit focus preview' : 'Focus preview'}
                                        </MenuItem>
                                        <MenuItem
                                            onClick={() => { splitControls.onToggleRail(); setMoreMenuOpen(false); }}
                                        >
                                            {splitControls.rail ? 'Expand list pane' : 'Collapse pane'}
                                        </MenuItem>
                                        <MenuItem
                                            onClick={() => { splitControls.onResetLayout(); setMoreMenuOpen(false); }}
                                        >
                                            Reset layout
                                        </MenuItem>
                                    </>
                                )}
                            </Menu>
                        </div>
                    </div>
                </div>
            </div>

            {/* Body — one of the two modes fills the middle panel. */}
            <div className="flex flex-grow overflow-hidden min-h-0">
                {viewMode === 'local' ? (
                    <div className="flex-grow overflow-y-auto custom-scrollbar">
                        <LocalDocumentManager onPreviewLocalFile={onPreviewLocalFile} />
                    </div>
                ) : (
                    <DocumentsFileManager
                        documents={documents}
                        matters={matters}
                        categories={documentCategories}
                        folders={folders}
                        currentUser={currentUser}
                        matterLabel={terminology.matter}
                        onViewDetails={onViewDetails}
                        onDownload={handleDownload}
                        onEdit={handleEditDoc}
                        onDelete={handleDelete}
                        onUploadFiles={handleUploadFiles}
                        onCreateDocument={handleCreateDocument}
                        onQuickPreview={onQuickFullScreenPreview}
                        actionsRef={managerActionsRef}
                    />
                )}
            </div>

            {/* ─── Quick full-screen preview modal ─── */}
            {quickPreviewDoc && (
                <DocumentPreviewModal
                    html={quickPreviewDoc.content}
                    fileUrl={quickPreviewDoc.file?.dataUrl || undefined}
                    title={quickPreviewDoc.title || 'Untitled Document'}
                    onClose={() => setQuickPreviewDoc(null)}
                />
            )}
        </div>
    );
};
