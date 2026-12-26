
import * as React from 'react';
import { ModalType, SelectedId, Theme, View, HistoryEntry, Toast, TaskStatus, FontSize, AloaFormInteractionState, EditorState, ViewState, ContextMenuState, MatterStatus } from '../types';
import type { Banner } from '../overlays/layers/BannerLayer';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQuery, useMutation } from "convex/react";


import { api } from "../../convex/_generated/api";
import { useAuth } from './AuthContext';
// R12: user-scoped theme storage (kills the cross-account/cross-tab theme leak)
import { loadUserTheme, saveUserTheme, purgeLegacyThemeKey } from '../utils/themeStorage';
// D15 minimal usage telemetry: nav-item opens (top-level views only; the
// tracker's allowlist drops detail views, portals and marketing routes).
import { trackModuleOpen } from '../utils/usageTelemetry';
// TASK 64 — collision-free toast ids (see utils/toastIds.ts).
import { nextToastId } from '../utils/toastIds';
import { applyRouteSeo } from '../utils/seo';
import { sessionLockStorageKey } from '../utils/authStorage';
// 2026-12-21 resource round: the presence heartbeat cadence lives in ONE
// testable module (60s, hidden-tab skip, cross-tab dedupe) and the Convex URL
// has ONE resolver — silent hardcoded fallbacks are retired repo-wide.
import { startPresenceHeartbeat } from '../utils/presenceHeartbeat';
import { convexUrlFromEnv } from '../utils/convexEnv';
// 2026-12-21 owner brief: connectivity banners are AUTHENTICATED-ONLY (never
// on the marketing/landing surfaces) and carry diagnostic codes — see
// utils/backendErrors.ts + docs/ERROR_CODES.md.
import {
    shouldShowConnectivityBanners,
    sanitiseUserText,
    withErrorCode,
    BACKEND_ERROR_CODES,
} from '../utils/backendErrors';

export interface UIContextType {
    theme: Theme;
    setTheme: (theme: Theme) => void;
    fontSize: FontSize;
    setFontSize: (size: FontSize) => void;
    isSidebarOpen: boolean;
    toggleSidebar: () => void;
    closeSidebar: () => void;
    isSidebarRetracted: boolean;
    // V7 (type honesty): the provider has always supplied these (the Terms
    // gate in openModal sets the bar, App renders it) but the interface
    // omitted them — every consumer destructure was a baseline TS error.
    showTermsBar: boolean;
    setShowTermsBar: React.Dispatch<React.SetStateAction<boolean>>;
    toggleSidebarRetraction: () => void;
    modal: ModalType | null;
    modalContext: any;
    editingId: SelectedId;
    openModal: (modalType: ModalType, id?: string | null, context?: any) => void;
    closeModal: (idToClose?: string) => void;
    getModalTitle: (modalType: ModalType) => string;
    setModalContext: React.Dispatch<React.SetStateAction<any>>;
    history: HistoryEntry[];
    setHistory: React.Dispatch<React.SetStateAction<HistoryEntry[]>>;
    historyIndex: number;
    setHistoryIndex: React.Dispatch<React.SetStateAction<number>>;
    currentHistoryEntry: HistoryEntry;
    view: View;
    selectedId: SelectedId;
    canGoBack: boolean;
    canGoForward: boolean;
    navigateTo: (newView: View, newSelectedId?: SelectedId, context?: any) => void;
    goBack: () => void;
    goForward: () => void;
    updateCurrentHistoryEntry: (updates: Partial<HistoryEntry>) => void;
    settingsTargetId: string | null;
    setSettingsTargetId: React.Dispatch<React.SetStateAction<string | null>>;
    searchQuery: string | null;
    setSearchQuery: React.Dispatch<React.SetStateAction<string | null>>;
    toasts: Toast[];
    addToast: (message: React.ReactNode, options?: { type?: Toast['type']; link?: Toast['link']; links?: Toast['links']; duration?: number }) => void;
    removeToast: (id: number) => void;
    taskStatusFilter: TaskStatus | null;
    setTaskStatusFilter: React.Dispatch<React.SetStateAction<TaskStatus | null>>;
    highlightTarget: { view: View; filter: any; color?: 'red' | 'orange' | 'blue' | 'shimmer' } | null;
    setHighlightTarget: React.Dispatch<React.SetStateAction<UIContextType['highlightTarget']>>;
    isMobileSearchOpen: boolean;
    setMobileSearchOpen: (isOpen: boolean) => void;
    dockedModalType: ModalType | null;
    setDockedModalType: React.Dispatch<React.SetStateAction<ModalType | null>>;

    // Form Interaction & Persistence
    formInteractionState: AloaFormInteractionState;
    setFormInteractionState: React.Dispatch<React.SetStateAction<AloaFormInteractionState>>;
    activeFormSnapshot: any; // Persist form data even when closed
    setActiveFormSnapshot: React.Dispatch<React.SetStateAction<any>>;

    editorState: EditorState;
    openEditor: (documentId?: string | null, context?: any) => void;
    closeEditor: () => void;

    isCommandPaletteOpen: boolean;
    toggleCommandPalette: () => void;
    setCommandPaletteOpen: (isOpen: boolean) => void;

    contextMenu: ContextMenuState;
    setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState>>;
    closeContextMenu: () => void;

    viewState: ViewState;
    setViewState: React.Dispatch<React.SetStateAction<ViewState>>;

    activePeers: Array<{ userId: string; updatedAt: number; isOnline: boolean }>;
    isOnline: boolean;

    // Lock Screen Management
    isSessionLocked: boolean;
    setIsSessionLocked: (locked: boolean) => void;

    // ─── UNIFIED BANNER SYSTEM (Aug 2026) ──────────────────────────────
    // Replaces ad-hoc banner components (VersionRefreshBanner, ApkUpdateBanner,
    // CriticalLeaseBanner, TermsAcceptance, ToastRefreshNotification) with
    // a single queue managed by BannerLayer. Banners stack vertically at the
    // top of the viewport, always above modals (z-banner=500), below toasts.
    //
    // Usage: addBanner({ type: 'offline', message: "You're offline.", action: { label: 'Retry', onClick: () => ... } })
    banners: Banner[];
    addBanner: (banner: Omit<Banner, 'id'>) => void;
    dismissBanner: (id: string) => void;
}

export const UIContext = React.createContext<UIContextType | undefined>(undefined);

export const useUI = () => {
    const context = React.useContext(UIContext);
    if (context === undefined) {
        throw new Error('useUI must be used within a UIProvider');
    }
    return context;
};

// ... (getModalTitle helper remains same)
const getModalTitle = (modalType: ModalType): string => {
    switch (modalType) {
        case 'login': return 'Sign In';
        case 'signup': return 'Create Account';
        case 'newMatter': return 'New Matter';
        case 'editMatter': return 'Edit Matter';
        case 'closeMatter': return 'Close Matter';
        case 'archiveMatter': return 'Archive Matter';
        case 'newContact': return 'New Contact';
        case 'editContact': return 'Edit Contact';
        case 'newDocument': return 'Upload Document';
        case 'editDocument': return 'Edit Document';
        case 'shareDocument': return 'Share Document';
        case 'signDocument': return 'Sign Document';
        case 'newEvent': return 'New Event';
        case 'editEvent': return 'Edit Event';
        case 'viewEvent': return 'Event Details';
        case 'newInvoice': return 'New Invoice';
        case 'editInvoice': return 'Edit Invoice';
        case 'generateInvoice': return 'Generate Invoice';
        case 'newUser': return 'Invite User';
        case 'editUser': return 'Edit User';
        case 'newTimeEntry': return 'Log Time';
        case 'editTimeEntry': return 'Edit Time Entry';
        case 'newExpense': return 'Log Expense';
        case 'editExpense': return 'Edit Expense';
        case 'deleteConfirmation': return 'Confirm Delete';
        case 'newWorkflow': return 'Create Workflow';
        case 'editWorkflow': return 'Edit Workflow';
        case 'newEventType': return 'New Event Type';
        case 'editEventType': return 'Edit Event Type';
        case 'newContactCategory': return 'New Contact Category';
        case 'mergeContact': return 'Merge Contact Record';
        case 'editContactCategory': return 'Edit Contact Category';
        case 'newChecklistTemplate': return 'New Checklist Template';
        case 'editChecklistTemplate': return 'Edit Checklist Template';
        case 'editFirmDetails': return 'Firm Details';
        case 'newTemplate': return 'New Document Template';
        case 'editTemplate': return 'Edit Document Template';
        case 'newTemplateCategory': return 'New Template Category';
        case 'editTemplateCategory': return 'Edit Template Category';
        case 'googleDrivePicker': return 'Select from Google Drive';
        case 'noTeamMembers': return 'Add Team Members';
        case 'folderPermissions': return 'Folder Permissions';
        case 'assignUsers': return 'Assign Users';
        case 'viewTask': return 'Task Details';
        case 'newTask': return 'New Task';
        case 'stageChecklist': return 'Stage Checklist';
        case 'newChannel': return 'New Channel';
        case 'newDirectMessage': return 'New Message';
        case 'externalCounsel': return 'External Counsel Access';
        case 'newExternalCounsel': return 'Invite External Counsel';
        case 'aloaHelp': return 'AI Assistant Help';
        case 'feedback': return 'Send Feedback';
        case 'newBankAccount': return 'Add Bank Account';
        case 'editBankAccount': return 'Edit Bank Account';
        case 'newNotebook': return 'New Notebook';
        case 'editNotebook': return 'Edit Notebook';
        case 'newPage': return 'New Page';
        case 'copyPage': return 'Copy Page';
        case 'sendPostActivationEmail': return 'Send Welcome Email';
        case 'requestFinancialDocument': return 'Request Document';
        case 'linkContactToMatter': return 'Link Contacts';
        case 'newProperty': return 'Add Property';
        case 'editProperty': return 'Edit Property';
        case 'newDocumentCategory': return 'New Folder';
        case 'editDocumentCategory': return 'Edit Folder';
        case 'newResearchNotebook': return 'New Research Notebook';
        case 'addResearchSource': return 'Add Source';
        case 'addCaseToNotebook': return 'Add Case to Notebook';
        case 'keyboardShortcuts': return 'Keyboard Shortcuts';
        case 'quickLook': return 'Quick Look';
        case 'requestTrustDeposit': return 'Request Trust Deposit';
        case 'compareDocuments': return 'Compare Documents';
        case 'composeEmail': return 'Compose Email';
        case 'paymentGateway': return 'Complete Payment';
        case 'upgradePlan': return 'Upgrade Plan';
        case 'onboarding': return 'Setup Your Firm';

        case 'saveToNote': return 'Save to Note';
        case 'matterIngestion': return 'Smart Matter Ingestion';
        case 'collectRent': return 'Collect Rent';
        case 'bulkEditProperty': return 'Bulk Edit Properties';
        case 'editTask': return 'Edit Task';
        case 'newDraft': return 'New Draft';
        case 'linkMatterToContact': return 'Link Matter to Contact';
        case 'batchUpload': return 'Upload Files';
        case 'joinFirm': return 'Join Firm';
        case 'aiConsent': return 'AI Assistant Consent';
        case 'create_matter': return 'Create Matter';
        case 'create_contact': return 'Create Contact';
        case 'create_task': return 'Create Task';
        default: return 'Modal';
    }
};

export const UIProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {

    // R12: Theme state — starts at 'system'. The actual per-user preference
    // is loaded by the login effect below from a USER-SCOPED key (see
    // utils/themeStorage). The pre-R12 global `practicepro_theme` read
    // leaked the previous user's theme across accounts and tabs (user
    // report: dark onboarding after email verification on a machine where
    // another account had picked dark). The legacy key is purged on login.
    const [theme, setTheme] = React.useState<Theme>('system');
    // Bumped by the 'practicepro:theme-sync' event (dispatched by App.tsx
    // when the onboarding wizard completes) and by OS-pref changes while in
    // 'system' mode, so the theme effect below re-evaluates immediately.
    const [themeSyncTick, setThemeSyncTick] = React.useState(0);

    const { currentUser, bearerToken } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const sendHeartbeatMutation = useMutation(api.myFunctions.sendHeartbeat);
    const activePeersQuery = useQuery(api.myFunctions.getActivePeers, currentUser?.firmId ? { firmId: currentUser.firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : "skip");

    // R61 — DEV DEMO PRESENCE. Owner direction: the workspace captures
    // (and the dev demo generally) should show what MULTIPLE PEOPLE
    // LOGGED INTO THE WORKSPACE actually looks like — the overlapping
    // moniker avatars with live green rings that PresenceAvatars renders
    // for real firms. A dev demo session has no real presence records
    // (nobody else is actually connected), so when the real query comes
    // back empty the demo firm's seeded members are marked online —
    // dev-gated exactly like the demo session itself
    // (import.meta.env.DEV), so no production user ever sees synthetic
    // presence. The ids are the seeded demo firm member ids
    // (src/utils/demoData.ts — dId('u','1'…) for Vega, dId('su',…) for
    // Atrium).
    const activePeers = React.useMemo(() => {
        const peers = activePeersQuery || [];
        if (
            import.meta.env.DEV &&
            peers.length === 0 &&
            currentUser?.email === 'demo@demo.invalid'
        ) {
            const product = window.sessionStorage.getItem('practicepro_demo_product') || 'vega';
            const memberIds = product === 'atrium'
                ? ['demo-su-1', 'demo-su-2']
                : ['demo-u-1', 'demo-u-2', 'demo-u-3'];
            return memberIds.map((userId) => ({ userId, updatedAt: Date.now(), isOnline: true }));
        }
        return peers;
    }, [activePeersQuery, currentUser]);

    const [fontSize, setFontSize] = React.useState<FontSize>(() => {
        const stored = localStorage.getItem('practicepro_fontSize');
        return (stored as FontSize) || 'md';
    });
    const [isSidebarOpen, setIsSidebarOpen] = React.useState(true);
    // 2026-11-22 (owner task, collapsible sidebar): the desktop collapse
    // choice now PERSISTS across reloads — a lawyer who prefers the icon
    // rail keeps it after refresh. Read defensively: only the literal
    // string 'true' counts as retracted.
    const [isSidebarRetracted, setIsSidebarRetracted] = React.useState(() => {
        try {
            return localStorage.getItem('practicepro_sidebar_retracted') === 'true';
        } catch {
            return false;
        }
    });
    React.useEffect(() => {
        try {
            localStorage.setItem('practicepro_sidebar_retracted', isSidebarRetracted ? 'true' : 'false');
        } catch { /* storage unavailable — in-memory only */ }
    }, [isSidebarRetracted]);

    // ─── Terms Bar Visibility ─────────────────────────────────────────────
    // When a user dismisses the Terms bar with "Not Now" but later tries to
    // create a new entry, we need to re-show the bar so they can accept.
    // This state lets openModal trigger the bar re-display.
    const [showTermsBar, setShowTermsBar] = React.useState(false);

    // ─── Mobile Landscape Auto-Collapse ──────────────────────────────────
    // On mobile devices in landscape orientation, the sidebar takes up too
    // much horizontal space, cramping the list + detail panes. We auto-
    // collapse it to the icon-only rail (w-20) when the viewport is narrow
    // AND in landscape. This maximizes the active workspace in the 3-pane
    // layout (Sidebar + List + Detail).
    //
    // Detection:
    //   - matchMedia('(orientation: landscape)') — true when width > height
    //   - matchMedia('(max-width: 1024px)') — tablet/phone landscape
    //   (We use 1024px instead of 768px because tablets in landscape can
    //    still benefit from the collapsed sidebar — the 3-pane layout needs
    //    all the width it can get.)
    React.useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return;
        const landscapeMobile = window.matchMedia('(orientation: landscape) and (max-width: 1024px)');
        const handleLandscapeChange = (e: MediaQueryListEvent | MediaQueryList) => {
            const isLandscapeMobile = 'matches' in e ? e.matches : false;
            setIsSidebarRetracted(isLandscapeMobile);
        };
        // Set initial state
        handleLandscapeChange(landscapeMobile);
        // Listen for changes (rotation)
        try {
            landscapeMobile.addEventListener('change', handleLandscapeChange);
            return () => landscapeMobile.removeEventListener('change', handleLandscapeChange);
        } catch {
            // Safari < 14 fallback
            landscapeMobile.addListener(handleLandscapeChange);
            return () => landscapeMobile.removeListener(handleLandscapeChange);
        }
    }, []);

    const [history, setHistory] = React.useState<HistoryEntry[]>([{ view: 'dashboard', selectedId: null }]);
    const [historyIndex, setHistoryIndex] = React.useState(0);
    const [modal, setModal] = React.useState<ModalType | null>(null);
    const [modalContext, setModalContext] = React.useState<any>(null);
    const [editingId, setEditingId] = React.useState<SelectedId>(null);
    const [dockedModalType, setDockedModalType] = React.useState<ModalType | null>(null);
    const [toasts, setToasts] = React.useState<Toast[]>([]);
    const [searchQuery, setSearchQuery] = React.useState<string | null>(null);
    const [settingsTargetId, setSettingsTargetId] = React.useState<string | null>(null);
    const [taskStatusFilter, setTaskStatusFilter] = React.useState<TaskStatus | null>(null);
    const [highlightTarget, setHighlightTarget] = React.useState<{ view: View; filter: any; color?: 'red' | 'orange' | 'blue' | 'shimmer' } | null>(null);
    const [isMobileSearchOpen, setMobileSearchOpen] = React.useState(false);
    const [formInteractionState, setFormInteractionState] = React.useState<AloaFormInteractionState>({ highlightedFieldId: null, isReadyForSubmit: false, fieldValues: {} });
    const [activeFormSnapshot, setActiveFormSnapshot] = React.useState<any>(null);
    const [editorState, setEditorState] = React.useState<EditorState>({ isOpen: false, documentId: null });
    const [isCommandPaletteOpen, setCommandPaletteOpen] = React.useState(false);
    const [contextMenu, setContextMenu] = React.useState<ContextMenuState>({ isOpen: false, x: 0, y: 0, type: null, itemId: null });
    const [isOnline, setIsOnline] = React.useState(navigator.onLine);
    // 2026-12-21: DIFFERENT FROM OFFLINE. navigator.onLine can be true while
    // the Convex deployment is disabled/unreachable — the old UI showed
    // "You're offline" (or nothing) in both cases. backendUnreachable drives
    // its own accurate banner; a valid user session is NEVER cleared because
    // of it, and recovery (any successful backend read) clears it.
    const [backendUnreachable, setBackendUnreachable] = React.useState(false);
    const [viewState, setViewState] = React.useState<ViewState>({
        matters: { statusFilter: MatterStatus.Active, practiceAreaFilter: 'All', assigneeFilter: 'All', searchFilter: '' },
        tasks: { statusFilter: 'All', userFilter: 'All', searchFilter: '' },
        contacts: { categoryFilter: 'All' }
    });

    // session lock persistence logic
    const [isSessionLocked, setIsSessionLocked] = React.useState<boolean>(() => {
        return localStorage.getItem(sessionLockStorageKey()) === 'true';
    });

    // ─── UNIFIED BANNER SYSTEM (Aug 2026) ──────────────────────────────
    // Single queue for all banner types (version-refresh, apk-update, offline,
    // critical-lease, terms-acceptance, trial-ending, announcement).
    // Banners are pushed from anywhere via addBanner() and dismissed via
    // dismissBanner(). The BannerLayer renders them stacked at the top.
    const [banners, setBanners] = React.useState<Banner[]>([]);
    const addBanner = React.useCallback((banner: Omit<Banner, 'id'>) => {
        const id = `banner_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        setBanners(prev => [...prev, { ...banner, id }]);
    }, []);
    const dismissBanner = React.useCallback((id: string) => {
        setBanners(prev => prev.filter(b => b.id !== id));
    }, []);

    // ── TASK 62: global offline banner ─────────────────────────────────
    // Surfaces the offline state via the unified banner system. Two triggers:
    // (a) the device reports no network (classic offline), or (b) the auth
    // layer is serving the offline cache — the "connected but dead" network
    // case (see utils/offlineBoot.ts). The banner auto-dismisses when
    // connectivity (and real data) returns. If the user dismisses it
    // manually, it stays dismissed until the state cycles — the ref tracks
    // lifecycle, not the banner's presence.
    //
    // OWNER BRIEF (2026-12-21): AUTHENTICATED SURFACES ONLY. An anonymous
    // visitor on the marketing/landing pages must never read an outage
    // banner — it connotes a product that is broken. The gating decision
    // lives in utils/backendErrors.ts (pure, unit-tested); signed-out users
    // see nothing, signed-in users see it exactly as before, and it
    // disappears the moment the session ends.
    const offlineBannerShownRef = React.useRef(false);
    React.useEffect(() => {
        const servingOfflineCache = (currentUser as any)?.isOfflineCache === true;
        const { offline } = shouldShowConnectivityBanners({
            authenticated: !!currentUser,
            deviceOnline: isOnline,
            backendUnreachable,
            servingOfflineCache,
        });
        const shouldShow = offline;
        if (shouldShow && !offlineBannerShownRef.current) {
            offlineBannerShownRef.current = true;
            setBanners(prev => prev.some(b => b.type === 'offline') ? prev : [...prev, {
                type: 'offline',
                id: `banner_offline_${Date.now()}`,
                message: withErrorCode(
                    servingOfflineCache
                        ? "You're offline — showing saved data. New changes are kept on this device and will sync when you reconnect."
                        : "You're offline. Changes you make now will sync when you reconnect.",
                    BACKEND_ERROR_CODES.NETWORK,
                ),
                dismissible: true,
            } as Banner]);
        } else if (!shouldShow && offlineBannerShownRef.current) {
            offlineBannerShownRef.current = false;
            setBanners(prev => prev.filter(b => b.type !== 'offline'));
        }
    }, [isOnline, currentUser, backendUnreachable]);

    // ── 2026-12-21: backend-unreachable banner ─────────────────────────
    // A disabled Convex deployment or a backend outage used to masquerade as
    // "You're offline" (or show nothing at all while every query hung). This
    // banner is ONLY driven by real backend failures (the health poll or
    // three consecutive heartbeat failures) while the device still reports
    // connectivity. It never logs the user out and auto-dismisses when the
    // backend answers again.
    //
    // OWNER BRIEF (2026-12-21): AUTHENTICATED SURFACES ONLY — same gating as
    // the offline banner above; the marketing/landing pages stay clean no
    // matter how loud the backend outage is. Message carries ERR-SVC-503 so
    // a signed-in user can quote the code to support (docs/ERROR_CODES.md).
    const backendBannerShownRef = React.useRef(false);
    React.useEffect(() => {
        const servingOfflineCache = (currentUser as any)?.isOfflineCache === true;
        const { backend } = shouldShowConnectivityBanners({
            authenticated: !!currentUser,
            deviceOnline: isOnline,
            backendUnreachable,
            servingOfflineCache,
        });
        const shouldShow = backend;
        if (shouldShow && !backendBannerShownRef.current) {
            backendBannerShownRef.current = true;
            setBanners(prev => prev.some(b => b.type === 'backend-unreachable') ? prev : [...prev, {
                type: 'backend-unreachable',
                id: `banner_backend_${Date.now()}`,
                message: withErrorCode(
                    // OWNER BRIEF §5 copy (2026-12-21): says WHAT is
                    // unreachable, that saved records were NOT deleted by the
                    // interruption (no absolute data-safety promise — unsaved
                    // changes may need retrying), and that reconnection
                    // happens automatically where supported.
                    "PracticePro is temporarily unable to reach its backend service. Previously saved records have not been deleted by this connection interruption, but new changes may not save until service is restored. We'll reconnect automatically where possible.",
                    BACKEND_ERROR_CODES.SERVICE,
                ),
                dismissible: true,
            } as Banner]);
        } else if (!shouldShow && backendBannerShownRef.current) {
            backendBannerShownRef.current = false;
            setBanners(prev => prev.filter(b => b.type !== 'backend-unreachable'));
        }
    }, [backendUnreachable, isOnline, currentUser]);

    // ── User switch guard: reset history when user changes ───────────────
    const prevUserIdRef = React.useRef<string | null | undefined>(currentUser?.id);
    React.useEffect(() => {
        const prevId = prevUserIdRef.current;
        const nextId = currentUser?.id;
        if (prevId && nextId && prevId !== nextId) {
            setHistory([{ view: 'dashboard', selectedId: null }]);
            setHistoryIndex(0);
            setModal(null);
            setDockedModalType(null);
        }
        prevUserIdRef.current = nextId;
    }, [currentUser?.id]);

    React.useEffect(() => {
        localStorage.setItem(sessionLockStorageKey(), isSessionLocked ? 'true' : 'false');
    }, [isSessionLocked]);

    // ─── Cross-tab session-lock propagation (2026-11-22, owner task #4) ──
    // PRIVATE LEGAL RECORDS / MULTI-TAB BOUNDARY: the lock flag is persisted
    // above, but before this effect a SECOND tab only read it at mount — a
    // lock (or unlock) in tab A never reached an already-open tab B, so a
    // lawyer who locked the workspace in one tab left a fully-interactive
    // matter list live in the other. The `storage` event fires in every
    // OTHER tab whenever this key changes, so lock/unlock now propagates
    // live to all tabs of the same browser profile. (Unlock rides the same
    // channel: verifying the password in ONE tab unlocks the others —
    // possession of the password was just proven, re-asking per tab is
    // security theater that trains users to type passwords reflexively.)
    React.useEffect(() => {
        const onStorage = (e: StorageEvent) => {
            if (e.key !== sessionLockStorageKey()) return;
            const lockedNow = e.newValue === 'true';
            setIsSessionLocked((prev) => (prev === lockedNow ? prev : lockedNow));
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, []);

    // Heartbeat Effect (2026-12-21 resource round)
    // Cadence 20s → 60s via utils/presenceHeartbeat.ts: hidden tabs never
    // pulse, visible tabs dedupe through a BroadcastChannel, and timers are
    // cleaned up by the returned handle (no duplicate timers on re-runs).
    // Three consecutive failed pulses (while online) surface the
    // backend-unreachable banner; ANY successful pulse clears it. Failures
    // NEVER clear the user session and never retry aggressively — the next
    // scheduled pulse is the retry.
    React.useEffect(() => {
        // Demo sessions (DEV-only demo mode) carry no verified bearer, so the
        // server-authed heartbeat would throw Unauthenticated every pulse and
        // trip the Convex error boundary — skip it entirely for the demo user.
        if (!currentUser || !currentUser.firmId || currentUser.email === 'demo@demo.invalid') return;

        let consecutiveFailures = 0;
        const sendPulse = () => {
            sendHeartbeatMutation({
                firmId: currentUser.firmId!,
                userId: currentUser.id,
                userName: currentUser.name,
                // Pass userEmail so requireFirmUser can authenticate via the
                // fallback path if ctx.auth.getUserIdentity() is unavailable.
                // Without this, the heartbeat can fail silently with
                // "Unauthenticated" — and no presence data is stored.
                userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined),
            }).then(() => {
                consecutiveFailures = 0;
                setBackendUnreachable(false);
            }).catch(() => {
                // Heartbeat failure is non-critical; the next scheduled pulse
                // is the retry. Escalate to the accurate banner only after a
                // streak — one transient blip must not cry wolf.
                consecutiveFailures += 1;
                if (consecutiveFailures >= 3 && navigator.onLine) setBackendUnreachable(true);
            });
        };

        const handle = startPresenceHeartbeat(sendPulse);
        return () => handle.stop();
    }, [currentUser?.id, currentUser?.firmId, currentUser?.name, currentUser?.email]);

    // ─── R12: USER-SCOPED THEME LOAD/RESET ────────────────────────────────
    // On login / session restore: purge the legacy shared key (it is the
    // cross-account leak vector and cannot be attributed to a specific
    // user), then adopt this account's own saved theme.
    // On logout (email → null): reset to 'light' so the next account (or
    // the public pages) starts from a neutral state — the previous user's
    // theme never bleeds into the next session.
    // Deps are ONLY the email — live theme changes made while logged in are
    // persisted by the theme effect below, not re-loaded here.
    React.useEffect(() => {
        const email = currentUser?.email;
        if (!email) {
            setTheme('light');
            return;
        }
        purgeLegacyThemeKey();
        const stored = loadUserTheme(email);
        // R13: preference-less accounts default to LIGHT, never 'system'.
        // The user's directive: "all users should set up with the white
        // standard light theme." Onboarding already forces light (R12); this
        // closes the follow-on gap where a dark-OS machine flipped a fresh
        // user's UI to dark the moment onboarding ended, before they had
        // ever chosen a theme. Only an EXPLICIT saved choice (including a
        // deliberate 'system') is honored.
        setTheme((stored as Theme) || 'light');
    }, [currentUser?.email]);

    // R12: the wizard completion signal. App.tsx removes the wizard flag
    // and dispatches 'practicepro:theme-sync'; bumping the tick re-runs the
    // theme effect so the user's chosen theme (no longer forced light)
    // applies the moment onboarding ends — no stale light lock.
    React.useEffect(() => {
        const handler = () => setThemeSyncTick(t => t + 1);
        window.addEventListener('practicepro:theme-sync', handler);
        return () => window.removeEventListener('practicepro:theme-sync', handler);
    }, []);

    // Theme Effect - Applies class to HTML root
    // IMPORTANT: The user's saved theme (which may override brand colors)
    // is ONLY applied after login. On the landing page, login screen, and
    // signup screen, we always use the default brand green (#16A34A) so
    // the landing page looks consistent regardless of what theme the user
    // previously chose.
    //
    // R12: the same light-forcing now applies DURING ONBOARDING (any point
    // before the workspace exists). Onboarding must always render white
    // with green branding — mirroring App.tsx's exact OnboardingWizard
    // mount condition: an authenticated non-portal user with no firmId, or
    // inside the wizard-in-progress window after the firm was created.
    // Persisting the choice is USER-SCOPED (utils/themeStorage) — one
    // account's theme can never appear in another account's view.
    React.useEffect(() => {
        const root = window.document.documentElement;
        root.classList.remove(
            'light', 'dark',
            'theme-midnight', 'theme-oled', 'theme-neon-cyber', 'theme-sunlight-soft', 'theme-city-lights',
            'theme-city-emerald', 'theme-midnight-emerald', 'theme-army-dark', 'theme-army-light'
        );

        // Only apply the user's custom theme when they're logged in.
        // On the landing page / login / signup (no currentUser), use the
        // default light theme with brand green.
        if (!currentUser) {
            root.classList.add('light');
            return;
        }

        // R12: onboarding-active check — same rule App.tsx uses to render
        // the OnboardingWizard. While active, force light: a fresh user
        // must never inherit another account's (or their OS) dark theme
        // during setup.
        const isPortalUserRole = currentUser?.role === 'Client' || currentUser?.role === 'Tenant';
        let wizardInProgress = false;
        try {
            const ts = sessionStorage.getItem('practicepro_wizard_in_progress_ts');
            wizardInProgress = !!ts && (Date.now() - parseInt(ts, 10)) < 60 * 60 * 1000;
        } catch { wizardInProgress = false; }
        const onboardingActive = !isPortalUserRole && (!currentUser.firmId || wizardInProgress);
        if (onboardingActive) {
            root.classList.add('light');
            return;
        }

        let activeTheme = theme;
        if (theme === 'system') {
            activeTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }

        if (activeTheme === 'dark') {
            root.classList.add('dark');
        } else if (activeTheme === 'midnight') {
            root.classList.add('dark', 'theme-midnight');
        } else if (activeTheme === 'oled') {
            root.classList.add('dark', 'theme-oled');
        } else if (activeTheme === 'neon-cyber') {
            root.classList.add('dark', 'theme-neon-cyber');
        } else if (activeTheme === 'midnight-emerald') {
            root.classList.add('dark', 'theme-midnight-emerald');
        } else if (activeTheme === 'army-dark') {
            root.classList.add('dark', 'theme-army-dark');
        } else if (activeTheme === 'sunlight-soft') {
            root.classList.add('theme-sunlight-soft');
        } else if (activeTheme === 'city-lights') {
            root.classList.add('theme-city-lights');
        } else if (activeTheme === 'city-emerald') {
            root.classList.add('theme-city-emerald');
        } else if (activeTheme === 'army-light') {
            root.classList.add('theme-army-light');
        } else {
            root.classList.add('light');
        }

        // R12: persist under the USER-SCOPED key (never the legacy shared
        // one). Unauthenticated / onboarding states never persist.
        saveUserTheme(currentUser.email, theme);
    }, [theme, currentUser, themeSyncTick]);

    // System theme change listener — when the user's OS theme changes and the
    // app is in 'system' mode, re-apply the theme so the dark/light class
    // updates in real time. R12: instead of writing the root class directly,
    // this now bumps the sync tick so the re-apply flows through the theme
    // effect above (which knows about onboarding force-light and user
    // scoping). Without this, switching the OS theme while the app is open
    // had no effect until the user manually toggled or reloaded — and the
    // direct-write path could set 'dark' even mid-onboarding.
    React.useEffect(() => {
        if (theme !== 'system') return;
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const handler = () => setThemeSyncTick(t => t + 1);
        mq.addEventListener('change', handler);
        return () => mq.removeEventListener('change', handler);
    }, [theme]);
    // Font Size Effect - Applies class to HTML root for global scaling
    // FIX: Don't apply the user's saved font size on public routes (landing,
    // login, signup). The landing page should always use the default font size.
    React.useEffect(() => {
        const root = window.document.documentElement;
        root.classList.remove('font-size-sm', 'font-size-md', 'font-size-lg');

        // Check if we're on a public route where font size shouldn't apply
        const pathname = window.location.pathname;
        const isPublicRoute = pathname === '/' || pathname === '/login' || pathname === '/signup' ||
                           pathname === '/vega' || pathname === '/atrium' || pathname === '/komplet' ||
                           pathname.startsWith('/portal/') || pathname.startsWith('/legal/') ||
                           pathname.startsWith('/resources') || pathname.startsWith('/vega/resources') ||
                           pathname.startsWith('/atrium/resources') || pathname.startsWith('/privacy') ||
                           pathname.startsWith('/terms') || pathname.startsWith('/cookie') ||
                           pathname.startsWith('/usage') || pathname.startsWith('/data-processing');

        if (isPublicRoute || !currentUser) {
            root.classList.add('font-size-md'); // Default font size on public routes
            return;
        }

        root.classList.add(`font-size-${fontSize}`);
        localStorage.setItem('practicepro_fontSize', fontSize);
    }, [fontSize, currentUser, location.pathname]);

    // Network Listener — robust offline detection for both web AND Capacitor APK.
    //
    // The previous implementation only listened to window 'online'/'offline'
    // events, which are unreliable in a Capacitor WebView:
    //   - They don't fire when the device loses internet but stays on Wi-Fi
    //     (no network interface state change).
    //   - They don't fire when the WebView caches a stale connection state.
    //
    // This new implementation adds THREE layers of detection:
    //   1. window 'online'/'offline' events (instant, when they fire)
    //   2. Convex connection status (subscription error = offline)
    //   3. Active polling every 15s using fetch() to a tiny endpoint
    //
    // The polling catches the cases where events don't fire — e.g. the user
    // turns off mobile data but the WebView still thinks it's online.
    React.useEffect(() => {
        const handleOnline = () => setIsOnline(true);
        const handleOffline = () => setIsOnline(false);
        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        // Active polling — every 60 seconds (raised from 15s in the 2026-12-21
        // resource round: at 15s this poll alone cost every open client ~5,760
        // backend function calls per day, and logged-in sessions already have
        // the 60s heartbeat as a health signal), and ONLY while the tab is
        // visible — background tabs contribute nothing to health checking.
        // The result DIFFERENTIATES the failure modes: a failed poll while
        // the device still reports connectivity means the BACKEND is
        // unreachable (its own accurate banner) — it no longer hijacks the
        // offline state; the offline banner is reserved for the device
        // actually reporting no network.
        const convexUrl = convexUrlFromEnv();
        let pollInterval: ReturnType<typeof setInterval> | null = null;
        let lastReportedState = navigator.onLine;
        const pollNetwork = async () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            try {
                // Call a REAL query (myFunctions.ping) through ConvexHttpClient,
                // which surfaces backend errors as rejections. A 5s timeout
                // ensures we don't hang forever on a slow connection.
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 5000);
                const { ConvexHttpClient } = await import('convex/browser');
                const { api } = await import('../../convex/_generated/api');
                const healthClient = new ConvexHttpClient(convexUrl);
                await healthClient.query(api.myFunctions.ping, {});
                clearTimeout(timeoutId);
                // Query resolved — backend reachable AND healthy.
                if (!lastReportedState) {
                    lastReportedState = true;
                    setIsOnline(true);
                }
                setBackendUnreachable(false);
            } catch {
                // Request failed. If the DEVICE reports connectivity, the
                // backend (or the path to it) is down — do NOT claim the user
                // is offline; raise the backend banner instead.
                if (navigator.onLine) {
                    if (lastReportedState) {
                        lastReportedState = true;
                        setIsOnline(true);
                    }
                    setBackendUnreachable(true);
                } else {
                    if (lastReportedState) {
                        lastReportedState = false;
                        setIsOnline(false);
                    }
                }
            }
        };

        // Start polling after a short delay (don't fire immediately on mount)
        setTimeout(() => {
            pollNetwork();
            pollInterval = setInterval(pollNetwork, 60000);
        }, 2000);

        // Also try Capacitor's Network plugin if available (more reliable in APK)
        try {
            const capacitor = (window as any).Capacitor;
            if (capacitor?.Plugins?.Network) {
                const Network = capacitor.Plugins.Network;
                Network.addListener('networkStatusChange', (status: any) => {
                    const connected = status.connected && status.connectionType !== 'none';
                    lastReportedState = connected;
                    setIsOnline(connected);
                });
            }
        } catch {
            // Capacitor Network plugin not available — polling covers it
        }

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            if (pollInterval) clearInterval(pollInterval);
        };
    }, []);

    const view = React.useMemo(() => {
        const pathParts = location.pathname.split('/').filter(Boolean);
        const currentView = (pathParts[0] || 'dashboard') as View;
        const currentId = pathParts[1] || null;

        let mappedView = currentView;
        if (location.pathname === '/') mappedView = 'dashboard';
        if (location.pathname === '/quick-capture') mappedView = 'quickCapture';
        if (location.pathname === '/cookie-policy') mappedView = 'cookiePolicy' as any;
        if (location.pathname === '/privacy-policy') mappedView = 'privacyPolicy' as any;
        if (location.pathname === '/terms-of-service') mappedView = 'termsOfService' as any;
        if (location.pathname === '/data-processing-agreement') mappedView = 'dataProcessingAgreement' as any;
        if (location.pathname === '/usage-policy') mappedView = 'usagePolicy' as any;
        // FIX: /portal-terms-of-use was linked from the Resources page CTA and
        // the portal SetupPassword screen, but had no mapping here — authed
        // users saw NotFoundView and unauthenticated users got the LandingPage
        // instead of the actual terms document.
        if (location.pathname === '/portal-terms-of-use') mappedView = 'portalTermsOfUse' as any;
        if (location.pathname === '/resources' || location.pathname === '/vega/resources' || location.pathname === '/atrium/resources') mappedView = 'resources' as any;
        // SIMPLIFY FIX: the standalone 'atriumEngine' view was removed (its
        // tabs were duplicates of Financials). Old bookmarks/links redirect.
        if (location.pathname === '/atriumEngine') mappedView = 'billing';
        if (currentView === 'matters' && currentId) mappedView = 'matterDetail';
        if (currentView === 'contacts' && currentId) mappedView = 'contactDetail';
        if (currentView === 'documents' && currentId) mappedView = 'documentDetail';
        if (currentView === 'properties' && currentId) mappedView = 'propertyDetail';
        
        return mappedView;
    }, [location.pathname]);

    // TRS-13 (2026-12-10): per-route head metadata. The SPA shipped the hub's
    // static <title>/<description> on EVERY URL with no canonical — crawlers
    // saw identical metadata for the legal documents, product pages and
    // tokenised setup screens. One effect, driven by the same mapping above:
    // public routes get honest titles/canonicals/OG overrides, app-internal
    // surface gets noindex (auth-gated) and its title left alone.
    React.useEffect(() => {
        applyRouteSeo({ pathname: location.pathname, view });
    }, [location.pathname, view]);

    const selectedId = React.useMemo(() => {
        const pathParts = location.pathname.split('/').filter(Boolean);
        const id = pathParts[1] || null;
        return id === 'null' ? null : id; // Sanitize string "null"
    }, [location.pathname]);

    const currentHistoryEntry = history[historyIndex] || { view: 'dashboard', selectedId: null };

    const addToast = React.useCallback((message: React.ReactNode, options?: { type?: Toast['type']; link?: Toast['link']; links?: Toast['links']; duration?: number }) => {
        // 2026-12-21 CENTRAL ERROR SANITISATION — the single choke point every
        // toast passes through. Dozens of call sites do `addToast(err.message
        // || 'Failed to …')`; when the caught error is a Convex/transport
        // failure, the raw infrastructure text (request wrappers, request IDs,
        // stack frames, deployment identifiers, plan/billing language, vendor
        // support addresses) would reach the screen. sanitiseUserText passes
        // clean app copy through UNTOUCHED and rewrites only strings whose
        // fingerprints show a raw error was interpolated into them.
        if (typeof message === 'string') {
            message = sanitiseUserText(message);
        }
        const id = nextToastId();
        // DEBOUNCING — deduplicate identical toast messages within a 2-second
        // window to prevent UI spam (e.g. when a button is double-clicked or
        // a Convex subscription fires multiple rapid updates).
        const messageStr = typeof message === 'string' ? message : String(message);
        setToasts(prev => {
            const now = id;
            const isDuplicate = prev.some(t =>
                t.id > now - 2000 && // within 2 seconds
                (typeof t.message === 'string' ? t.message : String(t.message)) === messageStr &&
                t.type === (options?.type || 'info')
            );
            if (isDuplicate) return prev; // Skip — duplicate within debounce window

            // CAP: maximum 3 visible toasts at any time. Older toasts
            // are dropped so the screen doesn't fill up with a cascade
            // of alerts (e.g. when deleting a multi-unit property).
            // duration is stored on the toast — the Toast component owns
            // dismissal (auto-dismiss with hover-hold; see ToastAutoDismiss).
            //
            // UX-46 (duration presets): when the caller does not pass a
            // duration, the TYPE decides urgency. Errors and warnings
            // carry information the user must read before it disappears
            // (the audit found 8 hand-picked durations, with critical
            // errors vanishing at the 3500ms default before they could be
            // read); success/info confirmations are glanceable. Explicit
            // durations still win — this only replaces the silent default.
            const DEFAULT_TOAST_DURATIONS: Record<string, number> = {
                error: 8000,
                warning: 6000,
                success: 3500,
                info: 3500,
            };
            const toastType = options?.type || 'info';
            const duration = options?.duration ?? DEFAULT_TOAST_DURATIONS[toastType] ?? 3500;
            const newToasts = [...prev, { id, message, type: toastType, link: options?.link, links: options?.links, duration }];
            if (newToasts.length > 3) {
                return newToasts.slice(-3);
            }
            return newToasts;
        });
        try {
            const type = options?.type || 'info';
            if (type === 'success') {
                import('../utils/haptics').then(m => m.haptics.success());
            } else if (type === 'error') {
                import('../utils/haptics').then(m => m.haptics.error());
            } else if (type === 'warning' || type === 'info') {
                import('../utils/haptics').then(m => m.haptics.light());
            }
        } catch {}
        // Round 15: NO unconditional setTimeout here anymore. The Toast
        // component now owns its own dismissal via ToastAutoDismiss —
        // same default timing (3500ms), but hovering the toast holds it
        // in place and it removes gracefully on mouse-leave after expiry.
    }, []);

    React.useEffect(() => {
        const handleExternalToast = (e: any) => {
            const { message, options } = e.detail;
            addToast(message, options);
        };
        window.addEventListener('practicepro-toast', handleExternalToast);

        return () => {
            window.removeEventListener('practicepro-toast', handleExternalToast);
        };
    }, [addToast]);

    const navigateTo = React.useCallback((newView: View, newSelectedId: SelectedId = null, context?: any) => {
        // Sanitize string "null" or undefined IDs
        const safeId = (newSelectedId === 'null' || !newSelectedId) ? '' : newSelectedId;

        // D15 usage telemetry: nav-item open. The tracker allowlists the
        // top-level destinations (detail views / portals silently drop) and
        // records the view NAME only — no ids, no content.
        trackModuleOpen(String(newView));

        let path = `/${newView}`;
        
        // Map legacy view names to routes
        if (newView === 'dashboard') path = '/';
        else if (newView === 'quickCapture') path = '/quick-capture';
        else if (newView === 'cookiePolicy') path = '/cookie-policy';
        else if (newView === 'privacyPolicy') path = '/privacy-policy';
        else if (newView === 'termsOfService') path = '/terms-of-service';
        else if (newView === 'portalTermsOfUse') path = '/portal-terms-of-use';
        else if (newView === 'dataProcessingAgreement') path = '/data-processing-agreement';
        else if (newView === 'usagePolicy') path = '/usage-policy';
        else if (newView === 'resources') path = '/resources';
        else if (newView === 'matterDetail') path = `/matters/${safeId}`;
        else if (newView === 'contactDetail') path = `/contacts/${safeId}`;
        else if (newView === 'documentDetail') path = `/documents/${safeId}`;
        else if (newView === 'propertyDetail') path = `/properties/${safeId}`;
        else if (newView === 'properties') path = `/properties`;
        else if (safeId) {
            path = `/${newView}/${safeId}`;
        }
        
        // Remove trailing slashes resulting from empty IDs
        if (path.endsWith('/')) path = path.slice(0, -1);
        
        navigate(path, { state: context });
        
        // Sync custom history state
        // CRO AUDIT FIX — populate previousView so detail views know where
        // the user came from (e.g. matterDetail opened from matters list
        // → previousView = 'matters'). This was declared in the type but
        // never actually set, causing back buttons to go to the wrong place.
        const currentView = history[historyIndex]?.view || 'dashboard';
        // CHUNK 3 (owner spec 2026-12-08): "VIEW IN CALENDAR" from Event
        // Details must land on THAT EVENT'S date, not today. Callers pass
        // the target date in context.date (EventDetailModal →
        // DockedModal/ModalLayer), but the calendar reads its selected date
        // from the history entry's TOP-LEVEL calendarDate field — which this
        // push never populated, so the param was silently ignored. Map
        // context.date → calendarDate on calendar navigations (a caller can
        // still pass context.calendarDate explicitly to win).
        let calendarDate: string | undefined;
        if (newView === 'calendar') {
            const ctxDate = context?.calendarDate ?? context?.date;
            if (ctxDate) {
                const asString = String(ctxDate);
                if (/^\d{4}-\d{2}-\d{2}/.test(asString)) {
                    calendarDate = asString.slice(0, 10);
                } else {
                    const parsed = new Date(ctxDate);
                    if (!isNaN(parsed.getTime())) {
                        // Local yyyy-mm-dd (same shape CalendarView's
                        // onDateSelect writes) — never a UTC-shifted date.
                        calendarDate = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
                    }
                }
            }
        }
        setHistory(prev => {
            const newHistory = prev.slice(0, historyIndex + 1);
            newHistory.push({ view: newView, selectedId: newSelectedId, context, previousView: currentView, ...(calendarDate ? { calendarDate } : {}) });
            return newHistory;
        });
        setHistoryIndex(prev => prev + 1);

        setMobileSearchOpen(false);
        // CRO AUDIT FIX — only close modal if there's no dirty form.
        // If a form has unsaved changes, we skip the modal close — the
        // navigation still happens, but the modal stays mounted so the
        // user can see their draft. This is a simpler approach than a
        // confirmation dialog and prevents silent data loss.
        if (!formInteractionState.isReadyForSubmit || Object.keys(formInteractionState.fieldValues || {}).length === 0) {
            setModal(null);
        }
    }, [navigate, historyIndex, formInteractionState]);

    const goBack = React.useCallback(() => {
        if (historyIndex > 0) {
            setHistoryIndex(prev => prev - 1);
            navigate(-1);
        } else {
            // CRO AUDIT FIX — No in-app history to go back to. This happens
            // when a route was opened directly (e.g. deep link from a
            // notification). Previously fell through to window.history.back()
            // which could EJECT the user from the app entirely on a fresh tab.
            // Now: if we're on a detail view or legal doc, go to the parent
            // view. Otherwise, go to the dashboard.
            //
            // BUG FIX (this session): The previous implementation read
            // `history[historyIndex].view`, but `history` is initialised to
            // `[{view: 'dashboard'}]` on first mount — so for a deep-linked
            // URL like /privacy-policy, `currentEntry.view` was always
            // 'dashboard', never the actual current view. This caused legal
            // docs to fall through to the default 'dashboard' branch and call
            // `navigate('/dashboard')`, which is not a valid route (the real
            // dashboard lives at `/`). We now use the URL-derived `view`
            // (which IS the actual current view) and also map legal docs to
            // their parent ('resources') so deep-link visitors land on a
            // sensible page instead of being routed to a non-existent URL.
            const currentView = view;
            const parentMap: Record<string, string> = {
                'matterDetail': 'matters',
                'propertyDetail': 'properties',
                'invoiceDetail': 'billing',
                'documentDetail': 'documents',
                'contactDetail': 'contacts',
                'editor': 'matters',
                // Public legal/docs pages — fall back to Resources, which is
                // the page that links to all of them. Better than 'dashboard'
                // for unauthenticated visitors (who can't access dashboard).
                'privacyPolicy': 'resources',
                'termsOfService': 'resources',
                'portalTermsOfUse': 'resources',
                'dataProcessingAgreement': 'resources',
                'cookiePolicy': 'resources',
                'usagePolicy': 'resources',
            };
            const parentView = parentMap[currentView] || 'dashboard';
            // BUG FIX: previously called `navigate(`/${parentView}`)` which
            // produces `/dashboard` for the default case — but `/dashboard` is
            // NOT a valid route (dashboard lives at `/`). Use the same
            // view→path mapping that `navigateTo` uses.
            const parentPath = parentView === 'dashboard' ? '/' : `/${parentView}`;
            navigate(parentPath);
        }
    }, [navigate, historyIndex, history, view]);

    const goForward = React.useCallback(() => {
        if (historyIndex < history.length - 1) {
            setHistoryIndex(prev => prev + 1);
            navigate(1);
        }
    }, [navigate, historyIndex, history.length]);


    const updateCurrentHistoryEntry = React.useCallback((updates: Partial<HistoryEntry>) => {
        setHistory(prev => {
            const newHistory = [...prev];
            newHistory[historyIndex] = { ...newHistory[historyIndex], ...updates };
            return newHistory;
        });
    }, [historyIndex]);

    // Modals that CREATE new entries — blocked when terms aren't accepted.
    // Users can still VIEW and EDIT existing data, but can't create new
    // entries until they accept the Terms of Service and Privacy Policy.
    const CREATE_MODAL_TYPES: string[] = [
        'newTask', 'newMatter', 'newContact', 'newProperty', 'newDocument',
        'newInvoice', 'newEvent', 'newNotebook', 'newResearchNotebook',
        'newDraft', 'newChannel', 'newDirectMessage', 'addResearchSource',
        'newEventType', 'newContactCategory', 'newDocumentCategory',
        'newChecklistTemplate', 'newWorkflow', 'addProperty', 'addContact',
        'addUnit', 'addBankAccount', 'newExpenseCategory',
        'newDocumentTemplate', 'newDocumentTemplateCategory',
        'sendPostActivationEmail',
    ];

    const openModal = React.useCallback((modalType: ModalType, id: string | null = null, context: any = null) => {
        // ─── Terms Gate ────────────────────────────────────────────────
        // Block creating new entries if the user hasn't accepted the Terms
        // of Service and Privacy Policy. Users can still VIEW and EDIT
        // existing data — this gate only blocks CREATION.
        if (CREATE_MODAL_TYPES.includes(modalType as string)) {
            try {
                const termsAccepted = localStorage.getItem('practicepro_terms_accepted_version') === '2026-07-27-v4';
                if (!termsAccepted) {
                    // Re-show the Terms bar so the user can accept, and show
                    // a toast explaining why their action was blocked.
                    setShowTermsBar(true);
                    setToasts(prev => [...prev, {
                        id: nextToastId(),
                        message: 'You need to accept the Terms of Service and Privacy Policy before creating new entries. The acceptance bar is shown below.',
                        type: 'warning' as const,
                        link: undefined,
                    }]);
                    return; // Block the modal from opening
                }
            } catch {
                // localStorage might be blocked — allow the modal
            }
        }

        const isAloaTriggered = context?.openedByAloa === true;

        if (isAloaTriggered) {
            setDockedModalType(modalType);
            setModalContext(context);
            setEditingId(id);
            setModal(null); // Ensure regular modal is closed
        } else {
            // Default behavior: Center Modal
            setModal(modalType);
            setModalContext(context);
            setEditingId(id);
            setDockedModalType(null); // Ensure side modal is closed
        }
    }, []);

    const closeModal = React.useCallback((idToClose?: string) => {
        setModal(null);
        setDockedModalType(null);
        setModalContext(null);
        setEditingId(null);
        setFormInteractionState({ highlightedFieldId: null, isReadyForSubmit: false, fieldValues: {} });
    }, []);

    const removeToast = React.useCallback((id: number) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    }, []);

    const toggleSidebar = React.useCallback(() => setIsSidebarOpen(p => !p), []);
    const closeSidebar = React.useCallback(() => setIsSidebarOpen(false), []);
    const toggleSidebarRetraction = React.useCallback(() => setIsSidebarRetracted(p => !p), []);

    const openEditor = React.useCallback((documentId: string | null = null, context: any = null) => {
        if (context) {
            updateCurrentHistoryEntry({ context: { ...currentHistoryEntry.context, ...context } });
        }
        if (documentId) {
            navigateTo('editor', documentId, context);
        } else {
            navigateTo('editor', null, context);
        }
    }, [navigateTo, updateCurrentHistoryEntry, currentHistoryEntry]);

    const closeEditor = React.useCallback(() => {
        goBack();
    }, [goBack]);

    const toggleCommandPalette = React.useCallback(() => setCommandPaletteOpen(p => !p), []);
    const closeContextMenu = React.useCallback(() => setContextMenu(prev => ({ ...prev, isOpen: false })), []);

    const value = React.useMemo(() => ({
        theme, setTheme,
        fontSize, setFontSize,
        isSidebarOpen, toggleSidebar, closeSidebar,
        isSidebarRetracted, toggleSidebarRetraction,
        showTermsBar, setShowTermsBar,
        modal, modalContext, editingId, openModal, closeModal, getModalTitle, setModalContext,
        history, setHistory, historyIndex, setHistoryIndex, currentHistoryEntry,
        view, selectedId, canGoBack: historyIndex > 0, canGoForward: historyIndex < history.length - 1,
        navigateTo, goBack, goForward, updateCurrentHistoryEntry,
        settingsTargetId, setSettingsTargetId,
        searchQuery, setSearchQuery,
        toasts, addToast, removeToast,
        taskStatusFilter, setTaskStatusFilter,
        highlightTarget, setHighlightTarget,
        isMobileSearchOpen, setMobileSearchOpen,
        dockedModalType, setDockedModalType,
        formInteractionState, setFormInteractionState,
        activeFormSnapshot, setActiveFormSnapshot,
        editorState, openEditor, closeEditor,
        isCommandPaletteOpen, toggleCommandPalette, setCommandPaletteOpen,
        contextMenu, setContextMenu, closeContextMenu,
        viewState, setViewState,
        activePeers: activePeers,
        isOnline,
        isSessionLocked, setIsSessionLocked,
        banners, addBanner, dismissBanner
    }), [
        theme, fontSize, isSidebarOpen, toggleSidebar, closeSidebar,
        isSidebarRetracted, toggleSidebarRetraction,
        modal, modalContext, editingId, openModal, closeModal,
        history, historyIndex, currentHistoryEntry,
        view, selectedId, navigateTo, goBack, goForward, updateCurrentHistoryEntry,
        settingsTargetId, searchQuery, toasts, addToast, removeToast,
        taskStatusFilter, highlightTarget, isMobileSearchOpen, dockedModalType,
        formInteractionState, activeFormSnapshot, editorState, openEditor, closeEditor,
        isCommandPaletteOpen, toggleCommandPalette, contextMenu, closeContextMenu,
        viewState, activePeers, isOnline, isSessionLocked,
        banners, addBanner, dismissBanner
    ]);

    return (
        <UIContext.Provider value={value}>
            {children}
        </UIContext.Provider>
    );
};
