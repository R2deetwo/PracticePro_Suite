import React, { createContext, useContext } from 'react';
import {
    User, FirmDetails, Notification, Lead, FirmActivity,
    Email, AutomationRule, IntakeFormTemplate, ArchivedItem,
    Theme, AppMode, CustomEventType, ContactCategory, ChecklistTemplate,
    DocumentTemplate, DocumentTemplateCategory, DocumentCategory,
    ExternalCounselInvite, NoteNotebook, NoteSection, StudioAnalysisResult,
    ResearchMessage, UserRole, Property,
    LedgerEntry, ServiceCharge, LeadPipelineEntry, AutomationLog
} from '../types';
import { useProduct } from './ProductContext';

export interface CoreState {
    users: User[];
    firmDetails: FirmDetails;
    notifications: Notification[];
    leads: Lead[];
    firmActivity: FirmActivity[];
    emails: Email[];
    automationRules: AutomationRule[];
    intakeForms: IntakeFormTemplate[];
    archive: ArchivedItem[];
    theme: Theme;
    appMode: AppMode;
    onboardingStatus?: any;
    externalCounselInvites: ExternalCounselInvite[];
    // Categories and metadata
    eventTypes: any[];
    contactCategories: any[];
    documentCategories: any[];
    documentTemplateCategories: any[];
    folderPermissions: Record<string, UserRole[]>;
    checklistTemplates: any[];
    documentTemplates: any[];
    chatConversations: any[]; // Missing from previous
    chatMessages: any[]; // Missing from previous
    noteNotebooks: NoteNotebook[];
    noteSections: NoteSection[];
    bookmarkedCaseIds: string[];
    researchAnalysisResults: StudioAnalysisResult[];
    properties: Property[];
    ledgerEntries: LedgerEntry[];
    serviceCharges: ServiceCharge[];
    /** ATRIUM §1.1: lease-expiry lane (property-capable firms only). */
    tenancies: any[];
    leadsPipeline: LeadPipelineEntry[];
    automationLogs: AutomationLog[];
}

export interface CoreActions {
    handleUpdateUser: (userId: string, data: any) => void;
    handleUpdateFirmDetails: (details: any, opts?: { successToast?: string | null }) => void;
    handleMarkNotificationsRead: (ids: string[]) => void;
    handleDismissNotification: (id: string) => void;
    handleClearAllNotifications: () => void;
    handleSendMessage: (conversationId: string, content: string, senderId: string, overrideMembers?: string[]) => void;
    handleDeleteChat: (id: string, name: string) => void;
    deleteItem: (table: any, id: string, name?: string) => void;
}

import { useDataState, useDataActions } from './DataContext';

const CoreContext = createContext<{ coreState: CoreState; coreActions: CoreActions; isDataLoaded: boolean; } | undefined>(undefined);

export const CoreProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const { appState, isDataLoaded } = useDataState();
    const actions = useDataActions();
    const { product } = useProduct();
    
    // PRACTICE-PROFILE ENGINE — "DB-first" category resolution.
    // Previously these product-mode lists REPLACED whatever the firm had
    // saved, so a firm that configured curated categories (via the Practice
    // Blueprint in onboarding or Settings) never saw its own rows — the
    // hardcoded "stock" list always won. Now:
    //   - firm has rows saved  → show THE FIRM's rows (blueprint-curated)
    //   - firm has no rows yet → fall back to the product-mode stock list
    // The stock lists double as the fallback for firms that skip the
    // blueprint, and the backend seeds product-appropriate rows at
    // createFirm time (see convex/myFunctions.ts createFirm).
    const productCategories = React.useMemo(() => {
        const dbContacts = appState.contactCategories || [];
        const dbDocs = appState.documentCategories || [];
        const categories = {
            contactCategories: dbContacts,
            documentCategories: dbDocs,
        };

        const emptyContacts = dbContacts.length === 0;
        const emptyDocs = dbDocs.length === 0;

        if (product === 'property' || product === 'atrium') {
            if (emptyContacts) {
                categories.contactCategories = [
                    { id: 'cat_landlord', name: 'Landlord', firmId: '' },
                    { id: 'cat_tenant', name: 'Tenant', firmId: '' },
                    { id: 'cat_agent', name: 'Property Agent', firmId: '' },
                    { id: 'cat_manager', name: 'Facility Manager', firmId: '' },
                    { id: 'cat_vendor', name: 'Vendor/Artisan', firmId: '' },
                    { id: 'cat_govt', name: 'Govt Agency', firmId: '' }
                ];
            }
            if (emptyDocs) {
                categories.documentCategories = [
                    { id: 'doc_leases', name: 'Lease Agreements', firmId: '', parentId: null },
                    { id: 'doc_deeds', name: 'Title Deeds', firmId: '', parentId: null },
                    { id: 'doc_utility', name: 'Utility Bills', firmId: '', parentId: null },
                    { id: 'doc_service', name: 'Service Charges', firmId: '', parentId: null },
                    { id: 'doc_maint', name: 'Maintenance Records', firmId: '', parentId: null },
                    { id: 'doc_tax', name: 'Tax/Rates', firmId: '', parentId: null }
                ];
            }
        } else if (product === 'legal' || product === 'vega') {
            if (emptyContacts) {
                categories.contactCategories = [
                    { id: 'cat_client', name: 'Client', firmId: '' },
                    { id: 'cat_opposing', name: 'Opposing Counsel', firmId: '' },
                    { id: 'cat_judiciary', name: 'Judiciary Staff', firmId: '' },
                    { id: 'cat_witness', name: 'Expert Witness', firmId: '' },
                    { id: 'cat_advocate', name: 'Advocate', firmId: '' }
                ];
            }
            if (emptyDocs) {
                categories.documentCategories = [
                    { id: 'doc_pleadings', name: 'Pleadings', firmId: '', parentId: null },
                    { id: 'doc_corresp', name: 'Correspondence', firmId: '', parentId: null },
                    { id: 'doc_evidence', name: 'Evidence', firmId: '', parentId: null },
                    { id: 'doc_agreements', name: 'Agreements', firmId: '', parentId: null },
                    { id: 'doc_orders', name: 'Court Orders', firmId: '', parentId: null },
                    { id: 'doc_opinions', name: 'Legal Opinions', firmId: '', parentId: null }
                ];
            }
        } else if (product === 'unified') {
            // Komplete (unified) firms need BOTH legal and property contact and
            // document categories. Previously this branch was missing — Komplete
            // firms fell through with whatever appState.contactCategories was set
            // to, which was typically legal-only defaults.
            if (emptyContacts) {
                categories.contactCategories = [
                    // Legal contacts
                    { id: 'cat_client', name: 'Client', firmId: '' },
                    { id: 'cat_opposing', name: 'Opposing Counsel', firmId: '' },
                    { id: 'cat_judiciary', name: 'Judiciary Staff', firmId: '' },
                    { id: 'cat_witness', name: 'Expert Witness', firmId: '' },
                    { id: 'cat_advocate', name: 'Advocate', firmId: '' },
                    // Property contacts
                    { id: 'cat_landlord', name: 'Landlord', firmId: '' },
                    { id: 'cat_tenant', name: 'Tenant', firmId: '' },
                    { id: 'cat_agent', name: 'Property Agent', firmId: '' },
                    { id: 'cat_manager', name: 'Facility Manager', firmId: '' },
                    { id: 'cat_vendor', name: 'Vendor/Artisan', firmId: '' },
                    { id: 'cat_govt', name: 'Govt Agency', firmId: '' }
                ];
            }
            if (emptyDocs) {
                categories.documentCategories = [
                    // Legal documents
                    { id: 'doc_pleadings', name: 'Pleadings', firmId: '', parentId: null },
                    { id: 'doc_corresp', name: 'Correspondence', firmId: '', parentId: null },
                    { id: 'doc_evidence', name: 'Evidence', firmId: '', parentId: null },
                    { id: 'doc_agreements', name: 'Agreements', firmId: '', parentId: null },
                    { id: 'doc_orders', name: 'Court Orders', firmId: '', parentId: null },
                    { id: 'doc_opinions', name: 'Legal Opinions', firmId: '', parentId: null },
                    // Property documents
                    { id: 'doc_leases', name: 'Lease Agreements', firmId: '', parentId: null },
                    { id: 'doc_deeds', name: 'Title Deeds', firmId: '', parentId: null },
                    { id: 'doc_utility', name: 'Utility Bills', firmId: '', parentId: null },
                    { id: 'doc_service', name: 'Service Charges', firmId: '', parentId: null },
                    { id: 'doc_maint', name: 'Maintenance Records', firmId: '', parentId: null },
                    { id: 'doc_tax', name: 'Tax/Rates', firmId: '', parentId: null }
                ];
            }
        }

        return categories;
    }, [product, appState.contactCategories, appState.documentCategories]);

    const coreState: CoreState = React.useMemo(() => ({
        users: appState.users || [],
        chatMessages: appState.chatMessages || [],
        firmDetails: appState.firmDetails,
        notifications: appState.notifications || [],
        leads: appState.leads || [],
        firmActivity: appState.firmActivity || [],
        emails: appState.emails || [],
        automationRules: appState.automationRules || [],
        intakeForms: appState.intakeForms || [],
        archive: appState.archive || [],
        theme: appState.theme,
        appMode: appState.appMode,
        externalCounselInvites: appState.externalCounselInvites || [],
        eventTypes: appState.eventTypes || [],
        contactCategories: productCategories.contactCategories,
        documentCategories: productCategories.documentCategories,
        documentTemplateCategories: appState.documentTemplateCategories || [],
        folderPermissions: appState.folderPermissions || {},
        checklistTemplates: appState.checklistTemplates || [],
        documentTemplates: appState.documentTemplates || [],
        chatConversations: appState.chatConversations || [],
        noteNotebooks: appState.noteNotebooks || [],
        noteSections: appState.noteSections || [],
        bookmarkedCaseIds: appState.bookmarkedCaseIds || [],
        researchAnalysisResults: appState.researchAnalysisResults || [],
        properties: appState.properties || [],
        ledgerEntries: appState.ledgerEntries || [],
        serviceCharges: appState.serviceCharges || [],
        tenancies: appState.tenancies || [],
        leadsPipeline: appState.leadsPipeline || [],
        automationLogs: appState.automationLogs || [],
    }), [appState, productCategories.contactCategories, productCategories.documentCategories]);

    const coreActions: CoreActions = React.useMemo(() => ({
        handleUpdateUser: actions.handleUpdateUser,
        handleUpdateFirmDetails: actions.handleUpdateFirmDetails,
        handleMarkNotificationsRead: actions.handleMarkNotificationsRead,
        handleDismissNotification: actions.handleDismissNotification,
        handleClearAllNotifications: actions.handleClearAllNotifications,
        handleSendMessage: actions.handleSendMessage,
        handleDeleteChat: (id, name) => actions.deleteItem('chatConversations', id, name || 'Chat'),
        deleteItem: (table, id, name) => actions.deleteItem(table as any, id, name || 'Item'),
    }), [actions]);

    const value = React.useMemo(() => ({ coreState, coreActions, isDataLoaded }), [coreState, coreActions, isDataLoaded]);

    return (
        <CoreContext.Provider value={value}>
            {children}
        </CoreContext.Provider>
    );
};


export const useCoreState = () => {
    const context = useContext(CoreContext);
    if (!context) throw new Error('useCoreState must be used within CoreProvider');
    return context;
};
