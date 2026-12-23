
import * as React from 'react';
import { AppState, DataActionsContextType, FirmActivity, UserRole, User, TaskStatus, Lead, SubscriptionPlan, Matter, Contact, ChatConversation, ChatMessage, ContactType, Document, Property, PropertyStatus, PropertyCategory, Product } from '../types';
import { useAuth } from './AuthContext'; // Import useAuth to access user
import { EMPTY_APP_STATE } from '../utils/mockData';
import { v4 as uuidv4 } from 'uuid';
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { analyzeDocument } from '../agents/AdvancedLegalDocumentIntelligenceAgent';

export interface DataFreshness {
    /** 'local' = rendered from the device snapshot; 'cloud' = server-confirmed. */
    source: 'local' | 'cloud';
    cachedAt: number | null;
    lastCloudSyncAt: number | null;
    isStale: boolean;
}

interface DataStateContextType {
    appState: AppState;
    setAppState: React.Dispatch<React.SetStateAction<AppState>>;
    isDataLoaded: boolean;
    isSaving: boolean;
    isOutdated: boolean;
    availableBackups: string[];
    // V7 (B: overflow markers) — firm tables whose getFirmData read hit the
    // 1000-row cap; surfaced so truncation is visible instead of silent.
    overflowTables: string[];
    // Local-first read control (2026-12-23). Optional so existing mocks and
    // providers that predate the upgrade remain type-compatible.
    dataFreshness?: DataFreshness;
    checkCloudForUpdates?: () => Promise<void>;
    syncPreference?: 'smart' | 'manual';
    setSyncPreference?: (preference: 'smart' | 'manual') => void;
}

export interface ExtendedDataActions extends DataActionsContextType {
    refreshData: (user?: any) => Promise<void>;
    handleDeleteAllChats: () => void;
    handleRunDocumentAnalysis: (documentId: string) => Promise<void>;
    forceSync: () => Promise<void>;
    restoreFromLocalBackup: () => Promise<void>;
    handleRestoreBackup: (dateKey: string) => Promise<void>;
    handleUpdateUser: (userId: string, data: Partial<User>) => Promise<void>;
    handleExportData: () => Promise<void>;
    /** DATA PORTABILITY (2026-12-15): single-category export — one clean
     *  .csv (matters.csv, contacts.csv, invoices.csv, …) instead of raw
     *  JSON. Category keys: PORTABILITY_ENTITIES in utils/dataPortabilityExport. */
    handleExportCategory: (category: string) => Promise<void>;
    handleResetPracticeData: () => Promise<void>;
    handleClearState: () => void;
    handleDeleteChat: (conversationId: string, deleteForEveryone: boolean, userId: string) => void;
    handleDeleteMessage: (messageId: string, deleteForEveryone: boolean, userId: string) => void;
    handleCreateDirectMessage: (recipientId: string, firstMessage?: string, currentUserId?: string, matterId?: string, forceCreate?: boolean) => Promise<string>;
    handleCreateChannel: (name: string, memberIds: string[], creatorId: string, matterId?: string) => Promise<string>;
    handleRenamePage: (pageId: string, newTitle: string) => void;
    handleApplyStageChecklist: (matterId: string, stage: string, templateId: string, shareWithClient: boolean) => void;
    handleApplyCustomStageChecklist: (matterId: string, stage: string, name: string, items: { text: string }[], saveAsTemplate: boolean, shareWithClient: boolean) => void;
    handleEditMessage: (messageId: string, newContent: string) => void;
    handleLinkMatterToContact: (contactId: string, matterId: string, asClient: boolean) => void;
    registerBroadcastHandler: (handler: (type: string, data: any, senderId?: string) => void) => void;
    handleRemoteAction: (payload: any) => void;
    ensureUserInState: (user: User) => Promise<void>;
    retryMessage: (messageId: string, isClientMessage: boolean) => void;

    // ATOMIC RPC FUNCTIONS
    createFirm: (firmName: string, address: string, plan: SubscriptionPlan, userDetails?: { email: string, name: string }, product?: Product, isDataMigration?: boolean, trial?: boolean) => Promise<string | null>;
    joinFirm: (inviteCode: string) => Promise<string | null>;
    validateInviteCode: (inviteCode: string) => Promise<{ valid: boolean, firmName?: string, firmId?: string }>;
    regenerateInviteCode: (firmId: string) => Promise<string | null>;

    // Explicitly Typed Handlers
    onAddMatter: (matterData: any, clientData: { data: any, createPortal: boolean } | null) => Promise<any>;
    handleAddDocumentAndAnalyze: (docData: any) => Promise<void>;
    handleAddResearchNotebook: (data: any) => any;
    handleAddResearchSource: (notebookId: string, source: any) => void;
    handleSendResearchMessage: (notebookId: string, content: string, sourceIds?: string[]) => void;
    handleDeleteResearchNotebook: (id: string, name: string) => void;
    handleDeleteResearchSource: (id: string, name: string) => void;
    handleSaveAnalysisResult: (result: any) => void;
    handleDeleteAnalysisResult: (id: string) => void;
    handleToggleBookmarkCase: (id: string) => void;
    archiveItem: (type: string, id: string, name: string, data?: any) => void | Promise<void>;
    handleSendEmail: (data: any) => Promise<{ success: boolean; sentCount: number; failedCount: number; firstError?: string }>;
    handleRequestFinancialDocument: (matterId: string, type: string) => void;
    handleAddLead: (lead: any, isClientRequest?: boolean) => void;
    handleSendIntakeLink: (leadId: string) => void;
    handleClientSubmitIntakeAudio: (leadId: string, recordings: any[], transcription: string) => void;
    handleAnalyzeIntake: (leadId: string) => void;
    handleActivateLead: (lead: Lead, matterData: any, billingData: any) => void;
    handleCancelIntakeRequest: (leadId: string) => void;
    handleClientUploadDocument: (matterId: string, fileDetails: any) => void;
    handleClientMarkDocumentAsReviewed: (id: string) => void;
    handleUpdateClientActionItem: (matterId: string, itemId: string, completed: boolean) => void;
    handleSendClientMessage: (matterId: string, content: string) => void;
    handleSaveEmailAsDocument: (email: any) => void;
    handleUpdateTaskPriority: (id: string, priority: any) => void;
    /** Dedicated task update path (avoids duplicate-card side effects of
     *  generic updateItem). Optional: providers that lack it fall back to
     *  updateItem('tasks', …) in ExecutionContext. */
    handleUpdateTask?: (item: any) => Promise<void>;
    handleInviteExternalCounsel: (invite: any) => void;
    handleSyncGoogleContacts: () => Promise<void>;
    handleDetermineJurisdiction: (matterId: string) => Promise<void>;
    handleDeleteProperty: (id: string, name: string) => Promise<void>;
    handleBulkUpdateProperties: (ids: string[], data: { status?: PropertyStatus, category?: PropertyCategory }) => Promise<void>;
    onUpdateContactProperties: (contactId: string, properties: Property[]) => void;
    handleDismissNotification: (id: string) => Promise<void>;
    handleUpdateFirmDetails: (details: any, opts?: { successToast?: string | null }) => Promise<void>;
    handleBulkArchiveTasks: (ids: string[]) => Promise<void>;
    handleBulkUpdateTaskStatus: (ids: string[], status: TaskStatus) => Promise<void>;
    handleBulkDeleteTasks: (ids: string[]) => Promise<void>;
    handleDeleteAllDoneTasks: () => Promise<void>;
    handleArchiveAllDoneTasks: () => Promise<void>;
    handleUpdatePageContent: (id: string, title: string, content: string) => Promise<void>;
    /** PRACTICE NOTES (2026-12-17): tag / pin / section metadata patches on
     *  a page through the generic offline-capable updateItem path. */
    handleUpdatePageMeta: (id: string, patch: Partial<{ tags: string[] | null; pinnedAt: number | null; sectionId: string | null; title: string; order: number }>) => Promise<void>;
    handleDeleteNotebook: (id: string, name: string) => Promise<void>;
    handleRestoreItem: (item: any) => Promise<void>;
    // V3 (V-MATTER-4/8): accepts the archive row (for matters, which route to
    // the hardened cascade) or a plain archive-row id.
    handlePermanentDeleteFromArchive: (target: any) => Promise<void>;
    handleDeleteTimeEntry: (id: string) => Promise<void>;
    handleDeleteExpense: (id: string) => Promise<void>;
    handleUpdateMatter: (m: Matter) => Promise<void>;
    // V3 (V-MATTER-3): the validated lifecycle mutations.
    handleReopenMatter: (id: string) => Promise<any>;
    handleCloseMatter: (id: string, closingNote?: string) => Promise<any>;
    handleBulkAssignMatters: (matterIds: string[], assignedUsers: string[]) => Promise<any>;
    handleRestoreMatter: (opts: { matterId?: string; archiveRowId?: string }) => Promise<any>;
    handleLinkContactToMatter: (matterId: string, contactIds: string[]) => Promise<void>;
    handleAddMatterNote: (matterId: string, title: string, content: string, type?: 'user' | 'endorsement') => Promise<void>;
    handleDeleteMatter: (id: string, name: string) => Promise<void>;
    handleUpdateMatterStage: (id: string, stage: string) => void;
    switchDemoProduct: (product: 'vega' | 'atrium') => void;
    removeItemFromState: (table: string, id: string) => void;
}

export const DataStateContext = React.createContext<DataStateContextType | undefined>(undefined);
export const DataActionsContext = React.createContext<ExtendedDataActions | undefined>(undefined);

export const useDataState = () => {
    const context = React.useContext(DataStateContext);
    if (context === undefined) throw new Error('useDataState must be used within a DataProvider');
    return context;
};

export const useDataActions = () => {
    const context = React.useContext(DataActionsContext);
    if (context === undefined) throw new Error('useDataActions must be used within a DataProvider');
    return context;
};
