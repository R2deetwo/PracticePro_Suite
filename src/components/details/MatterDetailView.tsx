
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { MoreVertical, ListChecks } from 'lucide-react';
import { Matter, WorkflowDefinition, User, Document, Task, TimeEntry, Expense, CalendarEvent, Invoice, CustomEventType, NotePage, ClientMessage, FirmDetails, ModalType, AppMode, Contact, View, TaskStatus, MatterType, AriaChatContext } from '../../types';
import { ChevronRightIcon, GavelIconLarge, MattersIcon, ScalesIcon, SparklesIcon, CogIcon, TrashIcon, CloudArrowUpIcon, LockClosedIcon, EditIcon, PlusIcon } from '../../constants';
import { useUI } from '../../contexts/UIContext';
import { useAloa } from '../../contexts/AloaProvider';
import { useQuery, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { usePermissions } from '../../hooks/usePermissions';
import MatterStageTracker from '../MatterStageTracker';
import BillingSummaryWidget from './BillingSummaryWidget';
import { DocumentsTab } from './DocumentsTab';
import { TasksAndEventsTab } from './TasksAndEventsTab';

// Matter types that involve court proceedings, judgements, or formal endorsements.
// All other types are considered transactional/non-contentious.
const CONTENTIOUS_MATTER_TYPES: string[] = [
    MatterType.CivilLitigation,
    MatterType.CriminalDefense,
    MatterType.FamilyLaw,
    MatterType.EmploymentLabor,
];
import TeamDiscussionTab from './TeamDiscussionTab';
// import { AiIntakeAnalysis } from './AiIntakeAnalysis'; // Removed
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useAuth } from '../../contexts/AuthContext';
import { Button, Menu, MenuItem, MenuSeparator } from '../ui';
import { useMatterState } from '../../contexts/MatterContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useExecutionState } from '../../contexts/ExecutionContext';
import { useFinanceState } from '../../contexts/FinanceContext';
// CRO AUDIT FIX — MatterBrief import removed (unused, dead code)
import ErrorBoundary from '../ErrorBoundary';
import { MattersSkeleton } from '../ui/Skeleton';
import { useHighlight } from '../../hooks/useHighlight';
import { resolveContactById } from '../../utils/resolveContact';
// Round 19 — the header Court Mode entry point reuses the diary's own
// qualifier (same predicate as getCourtModeMatters) so the button and the
// diary agree on what counts as a court matter.
import { getCourtModeMatters } from '../aloa/courtModeUtils';
import { useProduct } from '../../contexts/ProductContext';
// ROUND 57 (owner spec 2026-12-09, appeals chunk) + owner polish round
// (2026-12-16): the appeal chain now renders as the COMPACT toggle pills in
// the title row (identifier + "On appeal · CA/SC" / back-to-parent pills) —
// the bulky Linked-Matters strip is gone.
import { appealChainOf, appealChipTier, appealChipIdentifier, appealTierShort, appealWhoLabel, isOnAppeal } from '../../utils/matterAppeals';
// ROUND 1 — C4: the court-orders surface (read + record + the append-only
// status transitions). 2026-12-12 (the four-chunk brief): the orders and
// the applications moved OUT of Endorsements into their own dedicated
// APPLICATIONS & ORDERS tab on this view.
import { CourtOrdersCard } from './CourtOrdersCard';
import { ApplicationsCard } from './ApplicationsCard';
import { copyToClipboard } from '../../utils/clipboard';
import { FeesCard } from './FeesCard';
import { MatterFactsPanel } from './MatterFactsPanel';
// UI polish round (owner spec): the review-reminder banner — overdue /
// imminent file reviews are unmistakable on the matter header, with the
// explicit Mark-as-reviewed vs Clear actions.
import ReviewReminderBanner from './ReviewReminderBanner';

// 2026-12-16 (owner brief §3 "Hit Targets"): the tabs carry explicit
// py-2.5/py-2 padding so the touch target is ~36px tall — clicking a tab
// never requires sniper accuracy on mobile.
const TabButton: React.FC<{ label: string; isActive: boolean; onClick: () => void; badgeCount?: number; compact?: boolean; 'data-tour-id'?: string }> = ({ label, isActive, onClick, badgeCount, compact, ...rest }) => (
    <button
        onClick={onClick}
        data-tour-id={rest['data-tour-id']}
        className={`flex-none text-center relative whitespace-nowrap border-b-2 font-semibold transition-colors ${compact ? 'px-2.5 sm:px-3 py-2 text-xs sm:text-sm' : 'px-4 py-2.5 text-sm'} ${isActive
            ? 'border-primary-500 text-primary-600 dark:text-primary-400 bg-primary-50/50 dark:bg-primary-900/10'
            : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
    >
        {label}
        {badgeCount !== undefined && badgeCount > 0 && (
            <span className="ml-2 bg-red-500 text-white text-2xs px-1.5 py-0.5 rounded-full animate-pulse">
                {badgeCount}
            </span>
        )}
    </button>
);

const SlimDetailItem: React.FC<{ label: string, value: React.ReactNode, icon?: React.ReactNode }> = ({ label, value, icon }) => (
    <div className="flex flex-col justify-center min-w-0">
        <span className="text-3xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-widest truncate mb-0.5 leading-none">{label}</span>
        <div className="flex items-center gap-1 text-2xs font-bold text-slate-700 dark:text-zinc-200 truncate w-full leading-tight">
            {icon && <span className="opacity-60 flex-shrink-0 -mt-0.5 scale-90">{icon}</span>}
            <span className="truncate">{value}</span>
        </div>
    </div>
);

type MatterTab = 'notes' | 'facts' | 'applications_orders' | 'schedule_tasks' | 'billing' | 'documents';

const MatterDetailViewContent: React.FC = () => {
    const { addToast, closeModal, openModal, navigateTo, selectedId, currentHistoryEntry, updateCurrentHistoryEntry } = useUI();
    const { openWithContext, openPanel } = useAloa();

    // DEEP AUDIT FIX: Wire useHighlight so the "New Event" button gets a pulse
    // ring when the user clicks "Add a court date" in the Getting Started checklist.
    const matterDetailContainerRef = useRef<HTMLDivElement>(null);
    useHighlight(matterDetailContainerRef, 'matterDetail', 'ring');
    const { matterState, matterActions } = useMatterState();
    const { coreState, coreActions } = useCoreState();
    const { documentState, documentActions } = useDocumentState();
    const { executionState, executionActions } = useExecutionState();
    const { financeState, financeActions } = useFinanceState();
    const dataHandlers = useDataActions();
    const { deleteItem } = dataHandlers;
    const { currentUser, bearerToken } = useAuth();
    const { canViewBilling, canArchiveMatters } = usePermissions();
    const setMatterPrivacyMutation = useMutation(api.myFunctions.setMatterPrivacy);
    const [privacyLoading, setPrivacyLoading] = useState(false);
    
    // On-demand fetch for deep-linking/refresh scenarios.
    // SECURITY FIX: pass requestUserId — the backend's private-matter RBAC
    // (myFunctions getMatterDetails) only applies when it knows the caller.
    // Omitting it (as before) let any firm member deep-link into a private
    // matter's full details.
    const onDemandMatter = useQuery(
        api.myFunctions.getMatterDetails,
        (selectedId && currentUser?.firmId)
            ? { matterId: selectedId, firmId: currentUser.firmId, requestUserId: currentUser?.id, sessionToken: (bearerToken ?? undefined) } 
            : 'skip'
    );

    // Load the matter-scoped records even when the matter itself is already
    // in the firm list: that list is intentionally bounded and may carry
    // records under either the legacy UUID or Convex _id convention.
    const isOnDemandLoading = Boolean(selectedId && currentUser?.firmId && onDemandMatter === undefined);

    // TASK: Timeout fallback — if the on-demand query takes more than 8 seconds,
    // stop showing the skeleton and show a "not found" message instead.
    // This prevents the indefinite skeleton hang on slow connections (APK).
    const [hasTimedOut, setHasTimedOut] = useState(false);
    useEffect(() => {
        if (!isOnDemandLoading) {
            setHasTimedOut(false);
            return;
        }
        const timer = setTimeout(() => setHasTimedOut(true), 8000);
        return () => clearTimeout(timer);
    }, [isOnDemandLoading, selectedId]);

    // ── Derived helpers wired to contexts ──────────────────────────────────────
    const users = coreState.users;
    const onGoBack = () => navigateTo('matters');
    const onUpdateStage = async (id: string, stage: string) => matterActions.updateMatter({ id, stage, stageLastUpdated: new Date().toISOString() });
    const onUpdateMatter = (m: any) => matterActions.updateMatter(m);
    const handleUpdateTaskStatus = (taskId: string, status: any) => executionActions.handleUpdateTaskStatus(taskId, status);
    const onDeleteTimeEntry = (id: string) => financeActions.deleteTimeEntry(id, 'Time Entry');
    const onDeleteExpense = (id: string) => financeActions.deleteExpense(id, 'Expense');
    const onViewDocumentDetails = (id: string) => navigateTo('documentDetail', id);
    
    const matterData = useMemo(() => {
        const inState = matterState.matters.find(m => m.id === selectedId);
        if (onDemandMatter !== undefined) return onDemandMatter || null;
        return inState || null;
    }, [matterState.matters, selectedId, onDemandMatter]);
    const matterReferenceIds = useMemo(
        () => new Set([selectedId, matterData?.id, String((matterData as any)?._id || "")].filter(Boolean).map(String)),
        [selectedId, matterData],
    );
    
    // Filtered data for this matter — all computed unconditionally so hooks always fire in same order
    // V3 (V-MATTER-13): documents match EITHER convention — the legacy
    // `matter: {id}` snapshot (old main upload form) or the `matterId`
    // column (portal/batch/new-form uploads).
    const documents = useMemo(() => {
        if (onDemandMatter?.documents) return onDemandMatter.documents;
        return documentState.documents.filter(d =>
            matterReferenceIds.has(String(d.matterId || "")) || matterReferenceIds.has(String(d.matter?.id || ""))
        );
    }, [documentState.documents, matterReferenceIds, onDemandMatter]);

    const tasks = useMemo(() => {
        if (onDemandMatter?.tasks) return onDemandMatter.tasks;
        return executionState.tasks.filter(t => matterReferenceIds.has(String(t.matterId || "")));
    }, [executionState.tasks, matterReferenceIds, onDemandMatter]);

    const timeEntries = useMemo(() => {
        if (onDemandMatter?.timeEntries) return onDemandMatter.timeEntries;
        return financeState.timeEntries.filter(t => matterReferenceIds.has(String(t.matterId || "")));
    }, [financeState.timeEntries, matterReferenceIds, onDemandMatter]);

    const expenses = useMemo(() => {
        if (onDemandMatter?.expenses) return onDemandMatter.expenses;
        return financeState.expenses.filter(e => matterReferenceIds.has(String(e.matterId || "")));
    }, [financeState.expenses, matterReferenceIds, onDemandMatter]);

    const events = useMemo(() => {
        if (onDemandMatter?.events) return onDemandMatter.events;
        return executionState.events.filter(e => matterReferenceIds.has(String(e.matterId || "")));
    }, [executionState.events, matterReferenceIds, onDemandMatter]);

    const invoices = useMemo(() => {
        // V3 (V-MATTER-14): invoices relate to matters via EITHER the new
        // `matterId` column or the legacy `matter: {id}` snapshot — the old
        // snapshot-only filter hid every invoice created with the new link.
        return financeState.invoices.filter(i =>
            (i.matter && matterReferenceIds.has(String(i.matter.id || ""))) || matterReferenceIds.has(String((i as any).matterId || ""))
        );
    }, [financeState.invoices, matterReferenceIds]);

    const notePages = useMemo(() => {
        if (onDemandMatter?.notes) return onDemandMatter.notes;
        return documentState.notePages.filter(n => matterReferenceIds.has(String(n.matterId || "")));
    }, [documentState.notePages, matterReferenceIds, onDemandMatter]);

    const resolveTab = (t?: string): MatterTab => {
        if (t === 'endorsements_logs' || t === 'endorsements') return 'notes';
        // 2026-12-12 (the four-chunk brief): the dedicated Applications &
        // Orders tab — applications and orders moved out of Endorsements.
        // Deep-link aliases: 'applications_orders' (the tab's own key),
        // 'applications' and 'orders' (the singular surfaces).
        if (t === 'applications_orders' || t === 'applications' || t === 'orders') return 'applications_orders';
        // Legacy aliases: 'overview' (old Brief tab) and 'processes' both
        // redirect to 'notes' (Endorsements) since the Brief tab was removed
        // per user request — it was non-functional.
        if (t === 'processes' || t === 'overview' || t === 'brief') return 'notes';
        // MessagesView deep-links with initialTab:'messages' — this view has
        // no messages tab, so the link previously fell through to Endorsements
        // silently. Mapped explicitly to documents (the closest shared-content
        // tab) until a dedicated matter-messages tab exists.
        if (t === 'messages' || t === 'communications') return 'documents';
        const validTabs: MatterTab[] = ['notes', 'facts', 'applications_orders', 'schedule_tasks', 'billing', 'documents'];
        return validTabs.includes(t as MatterTab) ? (t as MatterTab) : 'notes'; // default to Endorsements (first tab)
    };

    const initialTab = currentHistoryEntry.initialTab || currentHistoryEntry.context?.initialTab;
    const [activeTab, setActiveTab] = useState<MatterTab>(resolveTab(initialTab));
    const [showWorkflow, setShowWorkflow] = useState(false);
    const [showMoreMenu, setShowMoreMenu] = useState(false);
    // CHUNK 5 (owner spec 2026-12-08): the ⋮ menu rides the shared ui/Menu
    // primitive — portal-anchored, collision-clamped, compact 200-280px,
    // one MenuItem grammar (16px stroke icons, gap-3, medium labels) and a
    // separator before destructive actions.
    const moreMenuTriggerRef = useRef<HTMLButtonElement>(null);
    const [updatingStage, setUpdatingStage] = useState<string | null>(null);

    // Reset active tab if the current tab's render condition becomes false
    // (e.g., user was on the 'billing' tab but lost billing permission)
    useEffect(() => {
        if (activeTab === 'billing' && !canViewBilling) {
            setActiveTab('notes');
        }
    }, [activeTab, canViewBilling]);

    // Robust persistent baseline logic per tab
    const getTabBaseline = (tab: MatterTab) => {
        const matterId = matterData?.id || selectedId || '';
        const key = `matter_v3_${matterId}_${currentUser?.id}_${tab}`;
        const stored = localStorage.getItem(key);
        return stored ? parseInt(stored, 10) : 0;
    };

    const updateTabBaseline = (tab: MatterTab) => {
        const matterId = matterData?.id || selectedId || '';
        const key = `matter_v3_${matterId}_${currentUser?.id}_${tab}`;
        localStorage.setItem(key, Date.now().toString());
    };

    // When entering the view or changing tabs, mark the CURRENT active tab as read
    useEffect(() => {
        if (!matterData) return;
        updateTabBaseline(activeTab);
        return () => { updateTabBaseline(activeTab); };
    }, [activeTab, matterData?.id]);

    // Auto-initialize baseline for new matters to avoid "everything is unread" shock
    // SIMPLIFY FIX: 'overview' is a removed tab (resolveTab maps it to notes) and
    // 'documents' was never initialized — fresh matters could show phantom unread
    // counts on the Documents tab. Iterate over the five real tabs instead.
    useEffect(() => {
        if (!matterData) return;
        const isNewMatter = matterData.createdAt && (Date.now() - new Date(matterData.createdAt).getTime() < 60000);
        if (isNewMatter) {
            (['notes', 'applications_orders', 'schedule_tasks', 'billing', 'documents'] as MatterTab[]).forEach(t => {
                if (getTabBaseline(t) === 0) {
                    updateTabBaseline(t);
                }
            });
        }
    }, [matterData?.id, matterData?.createdAt]);

    // Is this a contentious matter type that requires formal court endorsements?
    const isContentious = matterData ? CONTENTIOUS_MATTER_TYPES.includes(matterData.type) : false;

    const tabBadges = useMemo(() => {
        const checkUnread = (tab: MatterTab, items: any[], dateField: string, authorField: string = 'authorId') => {
            if (activeTab === tab) return 0;
            const baseline = getTabBaseline(tab);
            return items.filter(item => {
                const date = item[dateField];
                const authorId = String(item[authorField] || item.creatorId || item.uploadedBy || '');
                const currentUserId = String(currentUser?.id);
                if (!date || authorId === currentUserId) return false;
                return new Date(date).getTime() > baseline;
            }).length;
        };

        // Note badge counts both plain notes AND endorsements
        const noteItems = notePages.filter((n: any) => n.matterId === matterData?.id && (n.type === 'user' || n.type === 'endorsement'));

        return {
            docs: checkUnread('documents', documents, 'dateFiled'),
            tasks: checkUnread('schedule_tasks', tasks, 'createdAt') + checkUnread('schedule_tasks', events, 'created_at'),
            notes: checkUnread('notes', noteItems, 'createdAt'),
            finance: canViewBilling ? checkUnread('billing', invoices, 'issueDate') : 0
        };
    }, [documents, tasks, events, notePages, invoices, currentUser?.id, matterData?.id, activeTab, canViewBilling]);

    const client = resolveContactById(matterState.contacts, matterData?.clientId);
    const workflow = executionState.workflows.find(w => w.type === matterData?.type);

    const stages = useMemo(() => {
        if (!workflow) return [];
        if (matterData?.subCategory && workflow.subCategories && workflow.subCategories[matterData.subCategory]) {
            return workflow.subCategories[matterData.subCategory].stages || [];
        }
        return workflow.default?.stages || [];
    }, [workflow, matterData?.subCategory]);

    const handleTabClick = (tab: MatterTab) => {
        setActiveTab(tab);
        // Persist tab state in history context so it's remembered when navigating back
        if (updateCurrentHistoryEntry) {
            updateCurrentHistoryEntry({ context: { ...currentHistoryEntry?.context, initialTab: tab } });
        }
    };



    const handleStageUpdate = async (newStage: string) => {
        setUpdatingStage(newStage);
        // CRO AUDIT FIX — removed fake 800ms delay. The spinner now shows
        // only for the actual duration of the optimistic update (which is
        // instant). If the user wants visible spinner feedback, it should
        // be gated behind actual network latency (show spinner only if
        // mutation hasn't resolved in 300ms), not artificial delay.

        // UX-06 (Phase 1): the toast now reflects the actual write result.
        // The old flow fired "Matter moved to X" without awaiting the
        // mutation, so a failed stage change still told the user it
        // succeeded. updateMatter rolls the optimistic state back and
        // surfaces the failure reason via its own error toast — here we
        // only confirm on success and stay quiet (no duplicate error) on
        // failure.
        try {
            await onUpdateStage(matterData!.id, newStage);
            addToast(`Matter moved to ${newStage}`, { type: 'success' });
        } catch {
            // already surfaced by the update pipeline
        } finally {
            setUpdatingStage(null);
        }
    };

    const confirmDelete = () => {
        if (!canArchiveMatters) {
            // V3 (V-MATTER-8): communicate the restriction BEFORE the click
            // damages anything — the old button failed only after the fact.
            addToast('Deleting and archiving matters requires an Administrator role. Close the matter instead, or ask your admin.', { type: 'info', duration: 6000 });
            return;
        }
        const associatedTaskCount = tasks.length;
        const associatedDocCount = documents.length;
        const associatedNoteCount = notePages.filter((n: any) => n.matterId === matterData!.id).length;
        const associatedEventCount = events.length;

        openModal('deleteConfirmation', matterData!.id, {
            title: `Delete Matter "${matterData!.title}"?`,
            message: (
                <div className="space-y-3">
                    <p>Are you sure you want to <strong>permanently delete</strong> this matter?</p>
                    
                    <div className="p-3 bg-red-50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/30 rounded-lg space-y-2">
                        <p className="text-red-700 dark:text-red-400 font-bold text-xs uppercase tracking-wider">Associated Data Blast Radius:</p>
                        <ul className="text-xs text-red-600 dark:text-red-400 space-y-1 font-medium">
                            {associatedTaskCount > 0 && <li>• {associatedTaskCount} Tasks will be deleted</li>}
                            {associatedDocCount > 0 && <li>• {associatedDocCount} Documents will be deleted</li>}
                            {associatedNoteCount > 0 && <li>• {associatedNoteCount} Notes will be deleted</li>}
                            {associatedEventCount > 0 && <li>• {associatedEventCount} Calendar Events will be removed</li>}
                        </ul>
                    </div>

                    <p className="text-slate-500 dark:text-zinc-400 text-xs italic">
                        Warning: This action cannot be undone. All private matter data will be permanently wiped.
                    </p>
                </div>
            ),
            onConfirm: async () => {
                if (!matterData) return;
                try {
                    await matterActions.deleteMatter(matterData.id, matterData.title);
                    closeModal();
                    onGoBack();
                } catch (err: any) {
                    console.error('[MatterDetailView] Delete failed:', err);
                    addToast('Failed to delete matter: ' + err.message, { type: 'error' });
                    // Keep modal open so user sees the error
                }
            },
            onConfirmArchive: () => {
                if (!matterData) return;
                dataHandlers.archiveItem('matters', matterData.id, matterData.title, matterData);
                closeModal();
                onGoBack();
            },
            archiveText: 'Archive Instead',
            confirmText: 'Delete Everything',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700 shadow-lg shadow-red-500/30'
        });
    };

    // DRAFTPRO-NEW-TAB — secondary entry point (TODO: route through openDraftProNewTab)
    const handleDraftDocument = () => { if (matterData) navigateTo('editor', null, { matterId: matterData.id }); };

    const handleTogglePrivacy = async () => {
        if (!matterData || !currentUser?.firmId || !currentUser?.id) return;
        setPrivacyLoading(true);
        try {
            await setMatterPrivacyMutation({
                matterId: matterData.id,
                firmId: currentUser.firmId,
                isPrivate: !(matterData as any).isPrivate,
                requestUserId: currentUser.id,
            });
            addToast((matterData as any).isPrivate ? 'Matter is now visible to all firm members.' : 'Matter is now private — only assigned team members can access it.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not update matter privacy.', { type: 'error' });
        } finally {
            setPrivacyLoading(false);
        }
    };


    const formattedDate = useMemo(() => {
        if (!matterData?.createdAt && !matterData?.stageLastUpdated) return 'Unknown';
        try { return new Date(matterData.createdAt || matterData.stageLastUpdated || '').toLocaleDateString('en-GB'); } catch (e) { return 'Invalid Date'; }
    }, [matterData?.createdAt, matterData?.stageLastUpdated]);

    // Round 19 — Court Mode entry: the same qualifier the Court Mode diary
    // uses (getCourtModeMatters on this single matter), shown for Vega only.
    const qualifiesForCourtMode = useMemo(
        () => Boolean(matterData) && getCourtModeMatters([matterData as Matter], events).length > 0,
        [matterData, events]
    );
    const { isProperty } = useProduct();

    // All hooks have now been called; safe to execute early returns.
    if (isOnDemandLoading && !hasTimedOut) {
        return <MattersSkeleton />;
    }
    if (!matterData) {
        return (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8">
                <p className="text-lg font-medium mb-2">{hasTimedOut ? 'Taking too long to load' : 'Matter not found'}</p>
                <p className="text-sm text-slate-400 mb-4">{hasTimedOut ? 'Your connection may be slow. Try going back and opening the matter again.' : 'This matter may have been deleted or you may not have access.'}</p>
                <button onClick={onGoBack} className="px-4 py-2 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg font-bold text-sm hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors">
                    Back to Matters
                </button>
            </div>
        );
    }

    return (
        <div ref={matterDetailContainerRef} className="flex flex-col h-full bg-slate-50 dark:bg-zinc-900">
            <header className="sticky top-0 z-10 glass flex-shrink-0 border-b border-slate-200 dark:border-zinc-800 shadow-sm">
                <div className="px-4 pt-3 sm:px-6">
                    <div className="flex items-center justify-between mb-2">
                        <button onClick={onGoBack} className="flex items-center text-2xs font-bold uppercase text-slate-400 hover:text-primary-600 transition-colors">
                            <ChevronRightIcon className="w-3 h-3 rotate-180 mr-1" /> Back
                        </button>
                        <div className="flex items-center gap-1.5">
                            {/* Workflow Progress toggle icon */}
                            <button
                                onClick={() => setShowWorkflow(v => !v)}
                                title="Workflow Progress"
                                className={`p-1.5 rounded-lg transition-colors ${showWorkflow ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-zinc-800'}`}
                            >
                                <ListChecks className="w-4 h-4" />
                            </button>

                            {/* Ask ALOA — opens the AI assistant with this
                                matter's context. Sparkles = the ALOA copilot brand
                                mark (same icon as the ALOA FAB); the Scale icon is
                                RESERVED for Open in Court Mode so the two actions
                                are never confused side-by-side. Same Button ghost
                                md iconOnly grammar as Court Mode = matching size,
                                hover and focus states. */}
                            <Button
                                variant="ghost"
                                size="md"
                                iconOnly
                                icon={SparklesIcon}
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (matterData) {
                                        openWithContext({
                                            entityType: 'matter',
                                            entityId: matterData.id,
                                            entityName: matterData.title,
                                            payload: {
                                                title: matterData.title,
                                                type: matterData.type,
                                                stage: matterData.stage,
                                                status: matterData.status,
                                                court: matterData.court,
                                                clientId: matterData.clientId,
                                            },
                                        });
                                    }
                                }}
                                className="p-1.5 text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors flex items-center"
                                title="Ask ALOA about this matter"
                                aria-label="Ask ALOA about this matter"
                            />

                            {/* Round 19 — Court Mode: the diary/endorsement view
                                for this matter (Vega only, qualifying matters). */}
                            {!isProperty && qualifiesForCourtMode && (
                                <Button
                                    variant="ghost"
                                    size="md"
                                    iconOnly
                                    icon={ScalesIcon}
                                    type="button"
                                    title="Open in Court Mode"
                                    aria-label="Open in Court Mode"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (matterData) openPanel('court', { matterId: matterData.id });
                                    }}
                                    className="p-1.5 text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors flex items-center"
                                />
                            )}

                            {/* ⋮ More menu — ui/Menu primitive (CHUNK 5) */}
                            <div className="relative">
                                <button
                                    ref={moreMenuTriggerRef}
                                    onClick={(e) => { e.stopPropagation(); setShowMoreMenu(m => !m); }}
                                    className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                                    title="More actions"
                                    aria-haspopup="menu"
                                    aria-expanded={showMoreMenu}
                                >
                                    <MoreVertical className="w-4 h-4" />
                                </button>
                                <Menu
                                    anchorRef={moreMenuTriggerRef}
                                    open={showMoreMenu}
                                    onClose={() => setShowMoreMenu(false)}
                                    align="end"
                                    minWidth={200}
                                    maxWidth={280}
                                    ariaLabel="Matter actions"
                                >
                                    <MenuItem icon={<EditIcon />} onClick={() => { setShowMoreMenu(false); openModal('editMatter', matterData.id); }}>
                                        Edit Matter
                                    </MenuItem>
                                    <MenuItem
                                        onClick={async () => {
                                            setShowMoreMenu(false);
                                            const refVal = matterData.referenceNumber || matterData.suitNumber || matterData.title;
                                            const ok = await copyToClipboard(refVal);
                                            addToast(ok ? `Copied "${refVal}".` : 'Could not copy reference.', { type: ok ? 'success' : 'error' });
                                        }}
                                    >
                                        Copy Reference
                                    </MenuItem>
                                    {/* V3 (V-MATTER-3/15): the lifecycle menu — Close/Reopen
                                        (validated transitions), Assign Team (single-matter;
                                        the modal path existed but nothing opened it) and
                                        Link Contacts (secondary contacts on the REAL field). */}
                                    {(matterData as any).status === 'Closed' ? (
                                        <MenuItem
                                            icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>}
                                            onClick={() => { setShowMoreMenu(false); matterActions.handleReopenMatter(matterData.id).catch(() => {}); }}
                                        >
                                            Reopen Matter
                                        </MenuItem>
                                    ) : (
                                        <MenuItem
                                            icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
                                            onClick={() => { setShowMoreMenu(false); openModal('closeMatter', matterData.id); }}
                                        >
                                            Close Matter
                                        </MenuItem>
                                    )}
                                    <MenuItem
                                        icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" /></svg>}
                                        onClick={() => { setShowMoreMenu(false); openModal('assignUsers', matterData.id, { item: matterData, itemType: 'Matter', itemTitle: matterData.title }); }}
                                    >
                                        Assign Team
                                    </MenuItem>
                                    <MenuItem
                                        icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" /></svg>}
                                        onClick={() => { setShowMoreMenu(false); openModal('linkContactToMatter', matterData.id); }}
                                    >
                                        Link Contacts
                                    </MenuItem>
                                    {canArchiveMatters && (
                                        <MenuItem
                                            icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" /></svg>}
                                            onClick={() => { setShowMoreMenu(false); openModal('archiveMatter', matterData.id); }}
                                            className="text-amber-600 dark:text-amber-400"
                                        >
                                            Archive Matter
                                        </MenuItem>
                                    )}
                                    {currentUser?.role === 'Admin' && (
                                        <MenuItem icon={<CogIcon />} onClick={() => { setShowMoreMenu(false); openModal('editWorkflow', workflow?.id, { subCategoryName: matterData.subCategory }); }}>
                                            Edit Workflow
                                        </MenuItem>
                                    )}
                                    <MenuSeparator />
                                    <MenuItem
                                        icon={<LockClosedIcon />}
                                        disabled={privacyLoading}
                                        onClick={() => { setShowMoreMenu(false); handleTogglePrivacy(); }}
                                        className="text-amber-600 dark:text-amber-400"
                                    >
                                        {(matterData as any).isPrivate ? 'Remove Privacy' : 'Make Private'}
                                    </MenuItem>
                                    <MenuSeparator />
                                    <MenuItem
                                        icon={<TrashIcon />}
                                        onClick={() => { setShowMoreMenu(false); confirmDelete(); }}
                                        danger
                                    >
                                        Delete Matter
                                    </MenuItem>
                                </Menu>
                            </div>

                        </div>
                    </div>
                    <div className="mb-1 flex items-start gap-2.5 min-w-0">
                        {/* STITCH ROUND (2026-12-26): slim record header — tinted
                            icon tile + title, matching the property detail
                            header grammar. The scales glyph stays RESERVED for
                            Court Mode; the tile carries the Matters mark. */}
                        <div className="hidden sm:flex h-9 w-9 shrink-0 rounded-lg bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-300 items-center justify-center ring-1 ring-primary-100 dark:ring-primary-900/60" aria-hidden="true">
                            <MattersIcon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight truncate">{matterData.title}</h2>
                        {/* Owner polish round (2026-12-16) — COMPACT APPEAL HEADER.
                            The old layout stacked a "LINKED MATTERS" label plus
                            one bulky pill per court rung (High Court · suit no,
                            Court of Appeal · appeal no) under the title, eating
                            two rows of the matter's vertical space. It is now a
                            single slim row:
                              • the CURRENT file's number, verbatim — the suit
                                number on the trial file ("LSD/5321/2026", no
                                "High Court" prefix), the appeal number on an
                                appellate file ("CA/LAG/CV/1206/2026");
                              • an interactive toggle pill per ADJACENT rung —
                                "On appeal · CA" (soft amber, the existing tint)
                                / "On appeal · SC" (soft rose for the Supreme
                                Court) to climb the ladder, or the parent rung's
                                name to drop back down ("High Court"). Tapping a
                                pill opens THAT matter's view, which shows its
                                own number and its own toggle back — a clean
                                two-way switch instead of the stacked boxes.
                            Everything stays inside min-w-0 + max-w-full and
                            wraps/truncates within the pill — narrow panes can
                            never clip or spill (containment contract kept). */}
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap min-w-0 max-w-full">
                            <span className="text-2xs font-mono text-slate-400">{matterData.referenceNumber}</span>
                            {matterData.court && (
                                <span className="text-2xs font-medium text-slate-500 dark:text-zinc-400 truncate max-w-[220px]">
                                    {matterData.court}
                                </span>
                            )}
                            {appealChipIdentifier(matterData) ? (
                                <span className="text-2xs font-mono text-slate-600 dark:text-zinc-300 min-w-0 max-w-full break-words">{appealChipIdentifier(matterData)}</span>
                            ) : null}
                            {(() => {
                                const chain = appealChainOf(matterData, matterState.matters);
                                if (chain.length === 0) {
                                    // No linked appellate file yet — the derived
                                    // "On appeal" marker stays a quiet status pill
                                    // (flag-only matters, e.g. flagged before the
                                    // appeal file was opened).
                                    if (!isOnAppeal(matterData, matterState.matters)) return null;
                                    return (
                                        <span className="inline-flex items-center gap-1 text-2xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700/50 rounded-full px-2 py-0.5 min-w-0 max-w-full">
                                            On appeal{matterData.whoAppealed ? ` — ${appealWhoLabel(matterData.whoAppealed).toLowerCase()}` : ''}
                                        </span>
                                    );
                                }
                                const index = chain.findIndex((chainMatter) => chainMatter.id === matterData.id);
                                type TogglePill = { target: typeof chain[number]; label: string; tone: 'back' | 'ca' | 'sc' };
                                const pills: TogglePill[] = [];
                                // Down the ladder: the parent rung (e.g. the CA file
                                // toggles back to "High Court").
                                const parent = index > 0 ? chain[index - 1] : null;
                                if (parent) {
                                    pills.push({ target: parent, label: appealChipTier(parent), tone: 'back' });
                                }
                                // Up the ladder: the next appellate rung.
                                const child = index >= 0 && index + 1 < chain.length ? chain[index + 1] : null;
                                if (child) {
                                    const short = appealTierShort(child);
                                    pills.push({ target: child, label: `On appeal · ${short}`, tone: short === 'SC' ? 'sc' : 'ca' });
                                }
                                return pills.map(({ target: chainMatter, label, tone }) => (
                                    <Button
                                        key={chainMatter.id}
                                        variant="ghost"
                                        size="sm"
                                        type="button"
                                        onClick={() => chainMatter.id !== matterData.id && navigateTo('matterDetail', chainMatter.id)}
                                        title={chainMatter.title}
                                        className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-2xs font-semibold transition-colors ${
                                            tone === 'back'
                                                ? 'border-slate-200 bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:border-primary-300 hover:text-primary-700 dark:hover:text-primary-300'
                                                : tone === 'sc'
                                                    ? 'border-rose-200 bg-rose-50 dark:border-rose-800/50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 hover:border-rose-300'
                                                    : 'border-amber-200 bg-amber-50 dark:border-amber-700/50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 hover:border-amber-300'
                                        }`}
                                    >
                                        {tone === 'back' ? (
                                            <svg className="w-3 h-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
                                            </svg>
                                        ) : null}
                                        <span className="min-w-0 max-w-full truncate">{label}</span>
                                    </Button>
                                ));
                            })()}
                        </div>
                        </div>
                    </div>
                    {/* UI polish round (owner spec): the review-reminder banner —
                        overdue / imminent file reviews, unmistakable, with the
                        explicit completion flow. Renders only when the reminder
                        is due within 3 days or lapsed (a distant review stays
                        the quiet list chip). */}
                    <ReviewReminderBanner matter={matterData} />
                    {/* P5 Phase 3: Four-Column Matter Metadata Grid (responsive: 1 col -> 2 col -> 4 col) */}
                    <div
                        data-testid="matter-metadata-grid"
                        className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-800/40 px-3 py-2.5 text-xs"
                    >
                        <div className="min-w-0">
                            <p className="text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Matter ID</p>
                            <p className="font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                {matterData.referenceNumber || 'Unassigned ref'}
                            </p>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 truncate">
                                {[matterData.type, matterData.subCategory].filter(Boolean).join(' · ') || 'General'}
                            </p>
                        </div>
                        <div className="min-w-0">
                            <p className="text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Parties & Client</p>
                            <p className="font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                {client?.name || 'Client not linked'}
                            </p>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 truncate">
                                {matterData.opposingCounsel ? `vs. ${matterData.opposingCounsel}` : `${(matterData.parties || []).length} party record(s)`}
                            </p>
                        </div>
                        <div className="min-w-0">
                            <p className="text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Court & Proceedings</p>
                            <p className="font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                {matterData.court || 'Court not set'}
                            </p>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 truncate">
                                {matterData.nextAdjournedDate
                                    ? `Next: ${new Date(matterData.nextAdjournedDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
                                    : (matterData.suitNumber || 'No suit no.')}
                            </p>
                        </div>
                        <div className="min-w-0">
                            <p className="text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Counsel & Status</p>
                            <p className="font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                {(matterData.assignedUsers || [])
                                    .map((uid: string) => users.find((u) => u.id === uid)?.name)
                                    .filter(Boolean)
                                    .join(', ') || 'Unassigned'}
                            </p>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 truncate">
                                {[matterData.stage, matterData.status].filter(Boolean).join(' · ')}
                            </p>
                        </div>
                    </div>
                    {showWorkflow && (
                        <div className="mb-2">
                            {stages && stages.length > 0 ? (
                                <MatterStageTracker currentStage={matterData.stage} stages={stages} onStageChange={handleStageUpdate} updatingStage={updatingStage} />
                            ) : (
                                <div className="p-2 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 text-xs rounded border border-amber-200 dark:border-amber-800 flex items-center justify-between">
                                    <span><strong>Safe Mode:</strong> Workflow definition missing.</span>
                                    <button onClick={() => openModal('editMatter', matterData.id)} className="underline font-bold">Edit Matter Type</button>
                                </div>
                            )}
                        </div>
                    )}
                </div>



                {/* 2026-12-16 (owner brief §3): mt-3 keeps a clear dead zone
                    between the header content (compact appeal pills, banners)
                    and the tab strip — no accidental cross-hits. */}
                <nav className="mt-3 flex w-full overflow-x-auto custom-scrollbar border-t border-slate-100 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                    {/* Tab order: Endorsements (first) → Applications & Orders →
                        Tasks & Events → Financials → Documents (last).
                        2026-12-12 (the four-chunk brief): Applications and
                        Orders moved OUT of Endorsements into their own
                        dedicated tab — counsel references rulings/judgments
                        and tracks pending applications (ours and the opposing
                        party's) in one place. Fees are kept with Financials,
                        not Endorsements. The tab renders compact so the label
                        never overflows or wraps awkwardly on mobile. */}
                    {/* ROUND 23 (owner vocabulary): the first tab is ENDORSEMENTS —
                        never "Notes", never "Court endorsements". Plain notes
                        stay listed distinctly inside (TeamDiscussionTab). */}
                    <TabButton label="Endorsements" isActive={activeTab === 'notes'} onClick={() => handleTabClick('notes')} badgeCount={tabBadges.notes} />
                    <TabButton label="Facts" isActive={activeTab === 'facts'} onClick={() => handleTabClick('facts')} />
                    <TabButton label="Applications & Orders" compact isActive={activeTab === 'applications_orders'} onClick={() => handleTabClick('applications_orders')} data-tour-id="matter-tab-applications-orders" />
                    {/* DEEP AUDIT FIX: Renamed "Tasks" to "Tasks & Events" so users know
                        court dates (which are events) live here. The checklist hint
                        previously said "Schedule tab" which didn't exist. */}
                    <TabButton label="Tasks & Events" isActive={activeTab === 'schedule_tasks'} onClick={() => handleTabClick('schedule_tasks')} badgeCount={tabBadges.tasks} data-tour-id="matter-tab-tasks" />
                    {canViewBilling && <TabButton label="Accounts" isActive={activeTab === 'billing'} onClick={() => handleTabClick('billing')} />}
                    <TabButton label="Documents" isActive={activeTab === 'documents'} onClick={() => handleTabClick('documents')} badgeCount={tabBadges.docs} />
                </nav>
            </header>

            <main className="flex-grow overflow-y-auto custom-scrollbar p-4 bg-slate-50 dark:bg-zinc-900">
                <div className="max-w-5xl mx-auto">

                    {activeTab === 'notes' ? (
                        <div className="space-y-4">
                            {/* ROUND 23 (owner spec §2): the Endorsements tab —
                                the entry box is hidden by default and opens on
                                demand from the NEW Endorsement trigger in
                                TeamDiscussionTab's own header (which replaced
                                this view's old blue-bar heading). The tab
                                label follows the owner's vocabulary: never
                                "Court endorsements", and endorsements stay
                                distinct from plain notes inside. */}
                            <TeamDiscussionTab
                                    matterId={matterData.id}
                                    notes={notePages}
                                    users={users}
                                    currentUser={currentUser || {} as User}
                                    onAddNote={(matterId, title, content, type) => documentActions.handleAddMatterNote(matterId, title, content, type)}
                                    onUpdateNote={(note) => documentActions.handleUpdatePageContent(note.id, note.title, note.content)}
                                    onDeleteNote={(id, title) => documentActions.onDeletePage(id)}
                                    openModal={openModal}
                                    lastViewedAt={getTabBaseline('notes')}
                                    filterType="all"
                                />
                        </div>
                    ) : activeTab === 'facts' ? (
                        <MatterFactsPanel matterId={matterData.id} />
                    ) : activeTab === 'applications_orders' ? (
                        <div className="space-y-4">
                            {/* 2026-12-12 (the four-chunk brief): the dedicated
                                Applications & Orders tab — filed applications
                                (OURS and the OPPOSING party's, the ones that
                                require a response) alongside court orders,
                                rulings and judgments; each record can carry
                                its uploaded process document, ALDIA's read
                                of it (classification, response timing) and
                                the DraftPro response launch. */}
                            <ApplicationsCard matterId={matterData.id} matter={matterData} documents={documents} />
                            {/* ROUND 1 — C4: the structured court orders — the order the
                                court made, its own compliance window computed by the
                                deterministic engine, and its append-only status chain
                                (complied / vacated with mandatory reasons). */}
                            <CourtOrdersCard matterId={matterData.id} matter={matterData} />
                        </div>
                    ) : activeTab === 'schedule_tasks' ? (
                        <div className="space-y-3">
                            {/* UX-03: a time-entry affordance visible to ALL staff on
                                the matter — the Financials tab (BillingSummaryWidget,
                                the old sole entry point) is canViewBilling-gated, so
                                non-admin lawyers in a multi-lawyer firm had NO way to
                                log billable time or expenses from any screen while the
                                first-run banner told them to. Placed on the work tab. */}
                            <div className="flex items-center gap-2 justify-end px-1">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500 mr-auto hidden sm:inline">Billable work</span>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => openModal('newTimeEntry', matterData.id)}
                                    title="Log billable time against this matter"
                                >
                                    <PlusIcon className="w-3.5 h-3.5" /> Log Time
                                </Button>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => openModal('newExpense', matterData.id)}
                                    title="Log an expense against this matter"
                                >
                                    <PlusIcon className="w-3.5 h-3.5" /> Log Expense
                                </Button>
                            </div>
                            <TasksAndEventsTab
                                tasks={tasks}
                                events={events}
                                matterId={matterData.id}
                                matter={matterData}
                                documents={documents}
                                openModal={openModal}
                                onUpdateTaskStatus={handleUpdateTaskStatus}
                                lastViewedAt={getTabBaseline('schedule_tasks')}
                                currentUser={currentUser || {} as User}
                                navigateTo={navigateTo}
                                onDeleteItem={deleteItem as any}
                                initialSubView={((currentHistoryEntry as any).initialSubView ?? (currentHistoryEntry.context as any)?.initialSubView) as 'timeline' | 'list' | 'events' | undefined}
                                checklistAction={((currentHistoryEntry as any).checklistAction ?? (currentHistoryEntry.context as any)?.checklistAction) ?? null}
                            />
                        </div>
                    ) : activeTab === 'billing' ? (
                        !canViewBilling ? null : (
                            <div className="space-y-4">
                                <BillingSummaryWidget matter={matterData} timeEntries={timeEntries} expenses={expenses} invoices={invoices} openModal={openModal} onDeleteTimeEntry={onDeleteTimeEntry} onDeleteExpense={onDeleteExpense} navigateTo={navigateTo} />
                                <FeesCard matterId={matterData.id} matter={matterData} />
                            </div>
                        )
                    ) : activeTab === 'documents' ? (
                        // Top-level Documents tab — promoted from the Brief sub-tab
                        // so the matter detail page has a cleaner tab order.
                        <div className="min-h-[400px]">
                            <DocumentsTab
                                documents={documents}
                                matterId={matterData.id}
                                openModal={openModal}
                                onViewDocumentDetails={onViewDocumentDetails}
                                users={users}
                                onDraftDocument={handleDraftDocument}
                                variant="embedded"
                                lastViewedAt={getTabBaseline('documents')}
                            />
                        </div>
                    ) : null}
                </div>
            </main>
        </div>
    );
};

export const MatterDetailView: React.FC = () => (
    <ErrorBoundary>
        <MatterDetailViewContent />
    </ErrorBoundary>
);
