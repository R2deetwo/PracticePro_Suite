import React, { createContext, useContext, useMemo } from 'react';
import { Document, DocumentFolder, NotePage, ResearchNotebook, ResearchSource } from '../types';

export interface DocumentState {
    documents: Document[];
    documentFolders: DocumentFolder[];
    notePages: NotePage[];
    researchNotebooks: ResearchNotebook[];
    researchSources: ResearchSource[];
}

export interface DocumentActions {
    updateDocument: (doc: Partial<Document> & { id: string }) => Promise<void>;
    deleteDocument: (id: string, name?: string) => Promise<void>;
    createDocumentFolder: (name: string) => Promise<any>;
    renameDocumentFolder: (folder: DocumentFolder, name: string) => Promise<void>;
    deleteDocumentFolder: (id: string, name?: string) => Promise<void>;
    handleUpdatePageContent: (pageId: string, title: string, content: string) => void;
    handleRenamePage: (pageId: string, newTitle: string) => void;
    handleDeleteNotebook: (id: string, name: string) => void;
    onDeletePage: (id: string) => void;
    handleAddMatterNote: (matterId: string, title: string, content: string, type?: 'user' | 'endorsement') => void | Promise<void>;
    /** PRACTICE NOTES (2026-12-17): tag/pin metadata patches through the
     *  generic offline-capable updateItem path. */
    handleUpdatePageMeta: (id: string, patch: Partial<{ tags: string[] | null; pinnedAt: number | null; title: string; order: number }>) => Promise<void>;
    /** Generic offline-capable create (used for new note pages). */
    addItem: (table: string, data: any, itemName?: string) => Promise<any>;
}

import { useDataState, useDataActions } from './DataContext';
import { useAuth } from './AuthContext';

const DocumentContext = createContext<{ documentState: DocumentState; documentActions: DocumentActions } | undefined>(undefined);

export const DocumentProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const { appState } = useDataState();
    const actions = useDataActions();
    const { currentUser } = useAuth();
    
    const documentState: DocumentState = useMemo(() => ({
        documents: appState.documents,
        documentFolders: appState.documentFolders || [],
        notePages: appState.notePages,
        researchNotebooks: appState.researchNotebooks,
        researchSources: appState.researchSources
    }), [appState.documents, appState.documentFolders, appState.notePages, appState.researchNotebooks, appState.researchSources]);

    const documentActions: DocumentActions = useMemo(() => ({
        updateDocument: (item, opts?: { expectedUpdatedAt?: number }) => actions.updateItem('documents', item, 'Document', opts),
        deleteDocument: (id, name) => actions.deleteItem('documents', id, name || 'Document'),
        // Round 39: custom folders for the Drive-style file manager. The
        // generic addItem path inserts into the documentFolders Convex
        // table and lands in appState.documentFolders automatically.
        createDocumentFolder: (name: string) => actions.addItem('documentFolders', {
            name: name.trim(),
            parentId: null,
            createdBy: currentUser?.id,
            createdAt: new Date().toISOString(),
        }, 'Folder'),
        renameDocumentFolder: (folder, name) => actions.updateItem('documentFolders', { ...folder, name: name.trim(), updatedAt: new Date().toISOString() }, 'Folder'),
        deleteDocumentFolder: (id, name) => actions.deleteItem('documentFolders', id, name || 'Folder'),
        handleUpdatePageContent: (id, title, content) => actions.handleUpdatePageContent(id, title, content),
        handleRenamePage: actions.handleRenamePage,
        handleDeleteNotebook: (id, name) => actions.handleDeleteNotebook(id, name),
        onDeletePage: (id) => actions.deleteItem('notePages', id, 'page'),
        handleAddMatterNote: actions.handleAddMatterNote,
        handleUpdatePageMeta: (id, patch) => actions.handleUpdatePageMeta(id, patch),
        addItem: (table: string, data: any, itemName?: string) => (actions.addItem as (t: any, d: any, n?: string) => Promise<any>)(table, data, itemName)
    }), [actions, currentUser?.id]);

    const value = useMemo(() => ({ documentState, documentActions }), [documentState, documentActions]);

    return (
        <DocumentContext.Provider value={value}>
            {children}
        </DocumentContext.Provider>
    );
};


export const useDocumentState = () => {
    const context = useContext(DocumentContext);
    if (!context) throw new Error('useDocumentState must be used within DocumentProvider');
    return context;
};
