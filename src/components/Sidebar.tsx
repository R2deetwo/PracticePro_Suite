
import React, { useState, useEffect } from 'react';
import { useMatterState } from '../contexts/MatterContext';
import { useExecutionState } from '../contexts/ExecutionContext';
import { useCoreState } from '../contexts/CoreContext';
import { useUI } from '../contexts/UIContext';
import { UserRole } from '../types';
import { useProduct } from '../contexts/ProductContext';
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import {
    DashboardIcon, MattersIcon, TasksIcon, DocumentsIcon, CalendarIcon,
    ContactsIcon, BillingIcon, ReportingIcon, MessagingIcon, CogIcon,
    ResearchIcon, OfficeBuildingIcon, ChevronDownIcon, CheckCircleIcon, PlusIcon,
    ShieldCheckIcon, LockClosedIcon, ReportingIcon as DashboardChartIcon,
    ArchiveIcon, HelpIcon
} from '../constants';
import { CalendarCheck as OperationsIcon, Users as UsersIcon } from 'lucide-react';
import { lazyWithReload } from '../utils/lazyWithReload';
import { useMessagesBadge } from '../hooks/useMessagesBadge';
import { useAloa } from '../contexts/AloaProvider';
import { useHapticFeedback } from '../hooks/useHapticFeedback';
// PASS 2 §5: the workspace switcher's diagnose call needs the bearer —
// R16 strict identity rejects email-only calls, which is why the dropdown
// always fell back to "No other workspaces found.".
import { useAuth } from '../contexts/AuthContext';

// V7 (A: initial payload): the onboarding checklist (~40 KB source) rode
// the eager entry chunk via Sidebar's static import though it only renders
// for signed-in staff whose sidebar is expanded. Lazy — same pattern as
// the App.tsx views. (Import placement note: lazy const must come after
// the constants import; kept adjacent to its single render site below.)
const GettingStartedChecklist = lazyWithReload(() => import('./GettingStartedChecklist'));

// 2026-11-24: the colleague-invite panel rides the same lazy pattern —
// owner-level users with an expanded sidebar render it, nobody else pays
// for the bytes.
const InviteColleagueRow = lazyWithReload(() => import('./workspace/InviteColleagueRow'));

// ARIA-X inline icon
const IndexerIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3L3 9l9 6 9-6-9-6z" />
        <path d="M3 15l9 6 9-6" />
        <path d="M3 12l9 6 9-6" />
    </svg>
);
import { View, SubscriptionPlan } from '../types';
import { useFeatures } from '../hooks/useFeatures';
import { usePermissions } from '../hooks/usePermissions';
import { formatFirmLegalName } from '../utils/professionalIdentity';

import { Skeleton } from './ui/Skeleton';
interface SidebarProps {
    currentView: View;
    setView: (view: View, targetId?: string | null, context?: any) => void;
    currentUser: any;
}

const NavSection: React.FC<{ title?: string; children: React.ReactNode; isRetracted?: boolean }> = ({ title, children, isRetracted }) => (
    <div className={`mb-2 ${isRetracted ? 'px-1' : 'px-3'}`}>
        {title && (
            <h4 className={`
                px-1 mb-2 text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest mt-2 transition-all duration-300
                ${isRetracted ? 'text-center opacity-40' : 'px-3'}
            `}>
                {isRetracted ? (title === 'OPERATIONS' ? 'OPS' : title === 'MY WORK' ? 'WORK' : 'MENU') : title}
            </h4>
        )}
        <div className="space-y-0.5">
            {children}
        </div>
    </div>
);

const NavItemLink: React.FC<{
    item: any;
    setView: any;
    currentView: any;
    isSidebarRetracted: boolean;
    counts: any;
    id?: string;
    locked?: boolean;
    onLockedClick?: () => void;
}> = ({ item, setView, currentView, isSidebarRetracted, counts, id, locked, onLockedClick }) => {
    const isActive = currentView === item.view || (item.view === 'matters' && currentView === 'matterDetail') || (item.view === 'contacts' && currentView === 'contactDetail');

    // Badge Logic
    let badgeCount = 0;
    let badgeColor = 'bg-primary-600'; // Default Brand Green

    if (item.view === 'matters') badgeCount = counts.updatedMatters;
    if (item.view === 'messaging') {
        badgeCount = counts.messages;
        badgeColor = 'bg-red-500';
    }
    if (item.view === 'tasks') {
        badgeCount = counts.tasks;
        badgeColor = 'bg-zinc-500';
    }

    return (
        <button
            id={id}
            onClick={() => {
                if (locked && onLockedClick) {
                    onLockedClick();
                    return;
                }
                if (locked) return; // Guard: locked items without handler should not navigate
                setView(item.view, null);
            }}
            data-tour-id={`nav-${item.view}`}
            aria-disabled={locked ? 'true' : undefined}
            aria-current={isActive ? 'page' : undefined}
            className={`
                group flex items-center ${isSidebarRetracted ? 'justify-center p-2.5' : 'px-3 py-2.5'} w-full rounded-lg transition-all duration-200 relative
                ${locked ? 'opacity-60 cursor-not-allowed' : ''}
                ${isActive
                    ? 'bg-primary-600 text-white dark:bg-primary-500 font-bold shadow-md shadow-primary-600/20'
                    : locked
                    ? 'text-slate-400 dark:text-zinc-500'
                    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 hover:bg-slate-100/50 dark:hover:bg-zinc-800/50'
                }
            `}
            aria-label={item.text} title={item.text}
        >
            <div className={`flex-shrink-0 ${isSidebarRetracted ? '' : 'mr-3'} ${isActive ? 'text-primary-200' : 'text-slate-400 dark:text-zinc-500 group-hover:text-slate-600 dark:group-hover:text-zinc-300'}`}>
                {React.cloneElement(item.icon, {
                    className: `w-5 h-5`
                })}
            </div>

            {!isSidebarRetracted && (
                <div className="flex-1 flex items-center justify-between min-w-0">
                    <span className="text-sm truncate flex items-center gap-1.5">{item.text}{locked && <LockClosedIcon className="w-3 h-3 text-slate-400 dark:text-zinc-500" />}</span>
                    {badgeCount > 0 && (
                        <span className={`ml-2 ${badgeColor} text-white text-3xs font-bold px-1.5 py-0.5 rounded-full shadow-sm relative z-10`}>
                            {badgeCount}
                        </span>
                    )}
                </div>
            )}
            {item.view === 'indexer' && (
                <span className="aloax-nav-badge absolute right-2 top-2 w-2.5 h-2.5 bg-indigo-500 rounded-full border border-white dark:border-zinc-900 animate-pulse hidden" />
            )}
        </button>
    );
};


// SIMPLIFY FIX: dead RevenueEngineShieldIcon + RevenueEngineNavItem removed —
// the nav item was never rendered (Revenue Monitor lives in Financials now;
// BottomNav has its own icon copy). ~45 LOC of unreachable code.

const Sidebar: React.FC<SidebarProps> = ({ currentView, setView, currentUser }) => {
    const { matterState } = useMatterState();
    const { executionState } = useExecutionState();
    const { coreState, isDataLoaded } = useCoreState();
    const { isSidebarRetracted, openModal, addToast } = useUI();
    const { isLegal, isProperty, isUnified, product, hasPropertyFeatures, terminology } = useProduct();
    const [isWorkspaceOpen, setIsWorkspaceOpen] = useState(false);
    const { bearerToken } = useAuth();

    // Data fetching for workspaces
    const diagnoseMutation = useMutation(api.myFunctions.diagnoseConnectivity);
    const repairMutation = useMutation(api.myFunctions.repairAccountConnection);
    const [availableWorkspaces, setAvailableWorkspaces] = useState<any[]>([]);
    const [isLoadingWorkspaces, setIsLoadingWorkspaces] = useState(false);

    // Fetch inbound resident messages for unified badge count.
    // UX-43: the Messages badge itself moved to useMessagesBadge — the ONE
    // selector both nav surfaces render (the Sidebar previously computed
    // chat+inbound+portal here while BottomNav counted notifications only,
    // so the two badges could never be reconciled).
    const unifiedMessagesBadge = useMessagesBadge();

    const counts = {
        updatedMatters: (matterState.clientMessages || []).filter(m => !m.isRead && m.authorId !== currentUser.id).length,
        tasks: (executionState.tasks || []).filter(t => t && t.assignedUsers && t.assignedUsers.includes(currentUser.id) && t.status !== 'done').length,
        // UX-43: same selector as BottomNav — identical number on both
        // surfaces, drops live as threads are opened (R27 read model).
        messages: unifiedMessagesBadge,
    };

    const currentPlan = coreState.firmDetails?.subscriptionPlan || SubscriptionPlan.Core; // Task 62: firmDetails can be undefined booting from the offline cache
    const features = useFeatures();
    // K-3: plan hierarchy from the ONE authoritative (trial-aware)
    // entitlement computation — a firm trialing Komplete sees ALOA-X for
    // the trial window; the old raw-subscriptionPlan read said 'Core'
    // throughout every trial.
    const isHighTier = features.currentPlan === SubscriptionPlan.Enterprise || features.currentPlan === SubscriptionPlan.Komplete;
    // K-2 (nav parity): the same role+product permission BottomNav applies
    // to the Financials/Analytics items — one rule across both surfaces.
    const permissions = usePermissions();
    // Allow all users to access the firm switcher to find their other offices or switch back to original offices 
    const canUseMultiFirm = true;

    // Sidebar ARIA-X Toggle Visibility
    const [showAloaX, setShowAloaX] = useState(() => localStorage.getItem('aloax_sidebar_enabled') === 'true');
    useEffect(() => {
        const handleToggle = () => setShowAloaX(localStorage.getItem('aloax_sidebar_enabled') === 'true');
        window.addEventListener('aloa_x_toggled', handleToggle);
        return () => window.removeEventListener('aloa_x_toggled', handleToggle);
    }, []);

    // Logo / Initials Logic — the name at the top of the page carries the
    // firm's legal form ("Atrium Estates Ltd", "The Estate of X") once set.
    const firmName = formatFirmLegalName({
        name: coreState.firmDetails.name || (isProperty ? 'My Agency' : 'My Firm'),
        legalEntityType: (coreState.firmDetails as any).legalEntityType,
        legalEntityCustom: (coreState.firmDetails as any).legalEntityCustom,
    });
    const firmInitials = (coreState.firmDetails.name || 'F').substring(0, 2).toUpperCase();
    const logoUrl = coreState.firmDetails.logoUrl;

    // Fetch available workspaces when dropdown opens.
    // PASS 2 §5 (single source of truth): the call now carries the bearer
    // session (R16 strict identity) — diagnoseConnectivity previously got
    // ONLY the email, so resolveCaller threw Unauthenticated, the catch
    // zeroed the list, and the dropdown showed "No other workspaces
    // found." for everyone. The server response lists the CURRENT firm
    // first (status 'Linked') plus every firm the user created, joined or
    // is linked to — the dropdown therefore shows ALL workspaces with
    // "Active" on the current one, one-click switching for the rest, and
    // the empty message only when the user truly has no workspaces.
    useEffect(() => {
        if (isWorkspaceOpen && currentUser?.email && canUseMultiFirm) {
            setIsLoadingWorkspaces(true);
            diagnoseMutation({
                email: currentUser.email,
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser.email,
            })
                .then((result) => {
                    if (result.availableFirms) {
                        // Stable order: the linked (current) firm first, then
                        // the others oldest-created first — same ordering the
                        // ConnectionStatus diagnostics list uses.
                        const sorted = [...result.availableFirms].sort((a: any, b: any) => {
                            const aLinked = a.status === 'Linked' ? 0 : 1;
                            const bLinked = b.status === 'Linked' ? 0 : 1;
                            if (aLinked !== bLinked) return aLinked - bLinked;
                            return (a.createdAt || 0) - (b.createdAt || 0);
                        });
                        setAvailableWorkspaces(sorted);
                    }
                })
                .catch(() => {
                    setAvailableWorkspaces([]);
                })
                .finally(() => setIsLoadingWorkspaces(false));
        }
    }, [isWorkspaceOpen, currentUser?.email, diagnoseMutation, canUseMultiFirm, bearerToken]);

    const handleSwitchWorkspace = async (targetFirmId: string) => {
        if (targetFirmId === coreState.firmDetails.id) return;

        try {
            await repairMutation({ email: currentUser.email, targetFirmId });
            window.location.reload();
        } catch (e: any) {
            // UX-49 (Phase 1): silent failure made the switcher look broken —
            // users retried blind with no idea anything had failed. The
            // error is now surfaced; the user stays on the current workspace
            // and can retry from the same switcher.
            addToast(
                e?.message || 'Could not switch workspace. Please try again — you remain in your current workspace.',
                { type: 'error', duration: 6000 }
            );
        }
    };

    return (
        <aside className={`
            fixed inset-y-0 left-0 z-50 
            glass
            border-r border-slate-200/50 dark:border-zinc-800/50 
            transition-all duration-300 flex flex-col 
            hidden md:flex 
            ${isSidebarRetracted ? 'w-20' : 'w-64'}
        `}>
            {/* Firm Header with Dropdown */}
            <div className="relative">
                <button
                    onClick={() => !isSidebarRetracted && canUseMultiFirm && setIsWorkspaceOpen(!isWorkspaceOpen)}
                    className={`
                        w-full h-16 flex items-center ${isSidebarRetracted ? 'justify-center' : 'px-4'}
                        border-b border-slate-200 dark:border-zinc-800
                        ${!isSidebarRetracted && canUseMultiFirm ? 'hover:bg-slate-50 dark:hover:bg-zinc-800/50 cursor-pointer' : 'cursor-default'}
                        transition-colors focus:outline-none
                    `}
                >
                    {!isSidebarRetracted ? (
                        <div className="flex-1 min-w-0 flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-primary-600 flex items-center justify-center text-white font-bold text-xs overflow-hidden flex-shrink-0 shadow-sm">
                                {logoUrl ? (
                                    <img src={logoUrl} alt="Logo" className="w-full h-full object-cover" />
                                ) : (
                                    firmInitials
                                )}
                            </div>
                            <div className="flex-1 min-w-0 text-left">
                                <h1 className="font-bold text-sm text-slate-800 dark:text-zinc-100 truncate leading-tight flex items-center gap-1.5">
                                    <span className="truncate">{firmName}</span>
                                    {canUseMultiFirm && (
                                        <ChevronDownIcon className={`w-3.5 h-3.5 flex-shrink-0 text-slate-400 dark:text-zinc-500 transition-transform duration-200 ${isWorkspaceOpen ? 'rotate-180' : ''}`} />
                                    )}
                                </h1>
                                <p className="text-2xs text-slate-500 dark:text-zinc-500 font-medium uppercase tracking-wider mt-0.5">{isUnified ? 'Komplete ● Unified' : isProperty ? 'Atrium OS' : 'Vega OS'}</p>
                            </div>
                        </div>
                    ) : (
                        <div className="mx-auto w-9 h-9 bg-primary-600 rounded-lg flex items-center justify-center text-white font-bold overflow-hidden shadow-sm">
                            {logoUrl ? (
                                <img src={logoUrl} alt="Logo" className="w-full h-full object-cover" />
                            ) : (
                                firmInitials
                            )}
                        </div>
                    )}
                </button>

                {/* Workspace Dropdown */}
                {isWorkspaceOpen && !isSidebarRetracted && canUseMultiFirm && (
                    <div className="absolute top-full left-2 right-2 mt-1 bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 shadow-xl rounded-lg z-50 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
                        <div className="p-1 space-y-0.5 max-h-[60vh] overflow-y-auto custom-scrollbar">
                            <p className="px-3 py-2 text-2xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wider">Switch Workspace</p>

                            {isLoadingWorkspaces ? (
                                <div className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">Loading...</div>
                            ) : availableWorkspaces.length === 0 ? (
                                <p className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">No other workspaces found.</p>
                            ) : (
                                availableWorkspaces.map((firm: any) => {
                                    const isActive = firm.id === coreState.firmDetails.id;
                                    return (
                                        <button
                                            key={firm.id}
                                            onClick={() => handleSwitchWorkspace(firm.id)}
                                            disabled={isActive}
                                            title={isActive ? 'This is your current workspace' : `Switch to ${firm.name}`}
                                            className={`
                                                w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors 
                                                ${isActive
                                                    ? 'bg-primary-50 text-primary-700 dark:bg-primary-950/30 dark:text-primary-400 cursor-default'
                                                    : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-700'
                                                }
                                            `}
                                        >
                                            <span className="truncate">{firm.name}</span>
                                            {isActive ? (
                                                <span className="flex shrink-0 items-center gap-1 text-2xs font-bold text-primary-600 dark:text-primary-400">
                                                    <CheckCircleIcon className="w-3.5 h-3.5" /> Active
                                                </span>
                                            ) : (
                                                <span className="shrink-0 text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                                                    Switch
                                                </span>
                                            )}
                                        </button>
                                    );
                                })
                            )}

                            <div className="h-px bg-slate-100 dark:bg-zinc-700 my-1 mx-2"></div>

                            {canUseMultiFirm && (
                                <button
                                    onClick={() => { setIsWorkspaceOpen(false); openModal('joinFirm'); }}
                                    className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-zinc-700 rounded-lg transition-colors"
                                >
                                    <PlusIcon className="w-3.5 h-3.5" /> Connect New Workspace
                                </button>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {/* Invite Colleague (2026-11-24 owner directive) — one quiet,
                understated row under the workspace header: copy the join
                link or share the pre-written WhatsApp invitation. Gated to
                the workspace owner level (solo or admin — the same level
                that sees the code in FirmSettings); hidden when the
                sidebar is retracted (no room, and the understated tone
                should not become an icon shouting). */}
            {!isSidebarRetracted && permissions.canManageFirmDetails && currentUser?.firmId && (
                <React.Suspense fallback={null}>
                    <InviteColleagueRow
                        firmName={coreState.firmDetails.name || (isProperty ? 'My Agency' : 'My Firm')}
                        inviteCode={(coreState.firmDetails as any).inviteCode}
                        inviterName={currentUser.name || currentUser.email || ''}
                        isLegal={isLegal}
                        dismissKey={String(currentUser.firmId)}
                    />
                </React.Suspense>
            )}

            {/* Getting Started Checklist — Phase 2 widget from docs/archive/specs/SETUP_WIZARD_DESIGN.md.
                Persistent, dismissible, auto-completes items when actions are done.
                ROLE GATE (owner brief 2026-12-10): the checklist drives FIRM SETUP
                (bank account, billing rates, portal invites, team management) —
                admin-only actions. Invited members (Lawyer/Paralegal/External
                Counsel) now SKIP it — they get the MemberWelcome dashboard card
                (Help Center nudge) and the app tour instead, instead of dead-end
                permission walls. Only Admin/Founder see the widget.
                Only when the sidebar is expanded — when retracted, the icon-only
                mode doesn't have room for a multi-item card. */}
            {!isSidebarRetracted && currentUser?.firmId &&
             (currentUser.role === UserRole.Admin || currentUser.role === UserRole.Founder) && (
                <React.Suspense fallback={
                    <div className="mx-3 mb-3 rounded-lg border border-black/5 dark:border-white/5 p-4 space-y-2" role="status" aria-label="Loading checklist…">
                        <Skeleton variant="text" className="h-3 w-2/3" />
                        <Skeleton variant="text" className="h-3 w-1/2" />
                    </div>
                }>
                    <GettingStartedChecklist />
                </React.Suspense>
            )}

            {/* Nav List */}
            <div key={product} className="flex-1 overflow-y-auto py-4 custom-scrollbar scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-zinc-800 scrollbar-track-transparent animate-fade-in-up">

                {/* Main Menu — SIMPLIFY S3 (owner decision 2026-12-18, doc 04
                    §1 [D1]): the owner confirmed the primary set with Tasks
                    and Calendar staying top-level inside "My Work" (their
                    own section below). Research and ALOA-X are DEMOTED out
                    of the primary menu (reachable via the contextual
                    entries, the ⌘K palette and the secondary "Knowledge &
                    Research" entry) — the workspace, its routes, its data
                    and every permission are untouched; only menu placement
                    moves. Residents (D2) joins as a lens over the same
                    people directory, not a new data model. */}
                <NavSection title="MAIN MENU" isRetracted={isSidebarRetracted}>

                    {/* (ROUND 21, owner directive 2026-11-26: the sidebar
                        Vox pill is REMOVED — voice capture is already
                        reachable from the header mic. Voice entry points
                        that remain: the header mic, the mobile bottom-nav
                        Vox tab, and the in-panel chat mic.) */}
                    <NavItemLink
                        item={{ view: 'dashboard', text: 'Home', icon: <DashboardIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    {isLegal && (
                        <NavItemLink
                            item={{ view: 'matters', text: 'Matters', icon: <MattersIcon /> }}
                            setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                        />
                    )}
                    {isLegal && (
                        <NavItemLink
                            item={{ view: 'documents', text: 'Documents', icon: <DocumentsIcon /> }}
                            setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                        />
                    )}
                    {/* Property Navigation — shown for Atrium AND Komplete
                        (unified).
                        NOTE: Standalone "Revenue Monitor" nav item removed.
                        Revenue Monitor is now a tab inside the Financials page,
                        unified with billing for both legal and property firms. */}
                    {hasPropertyFeatures && (
                        <NavItemLink
                            item={{ view: 'properties', text: 'Properties', icon: <OfficeBuildingIcon /> }}
                            setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                        />
                    )}
                    {/* D2 — RESIDENTS AS A LENS (owner decision 2026-12-18,
                        doc 04 §2): the resident roster derived from the
                        tenancy ledger server-side (staff-gated), surfacing
                        the same ResidentProfilePanel as the rest of the
                        product. NOT a new data model — the unified contacts
                        directory stays the source of truth. Property-capable
                        firms only (Atrium + Komplete). */}
                    {hasPropertyFeatures && (
                        <NavItemLink
                            item={{ view: 'residents', text: 'Residents', icon: <UsersIcon /> }}
                            setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                        />
                    )}
                    <NavItemLink
                        item={{ view: 'messaging', text: 'Conversations', icon: <MessagingIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    <NavItemLink
                        item={{ view: 'contacts', text: terminology.clients, icon: <ContactsIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                </NavSection>

                {/* MY WORK — D1 (owner decision 2026-12-18): Tasks and
                    Calendar stay TOP-LEVEL inside "My Work". The grouping is
                    presentational only: the views, routes and deep links are
                    exactly /tasks and /calendar as before. */}
                <div className="my-4 border-t border-slate-100 dark:border-zinc-800 mx-6"></div>

                <NavSection title="MY WORK" isRetracted={isSidebarRetracted}>
                    <NavItemLink
                        item={{ view: 'tasks', text: 'Tasks', icon: <TasksIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    <NavItemLink
                        item={{ view: 'calendar', text: 'Calendar', icon: <CalendarIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                </NavSection>

                {/* Operations (Finance, Analytics, secondary knowledge entries, Settings) */}
                <div className="my-4 border-t border-slate-100 dark:border-zinc-800 mx-6"></div>

                <NavSection title="OPERATIONS" isRetracted={isSidebarRetracted}>
                    {/* K-2 (nav parity): Financials is visible exactly when
                        the role+product permission says so (canViewBilling —
                        the same gate BottomNav applies), and locked only for
                        Vega-only firms below Pro. Property-capable firms
                        (Atrium AND Komplete/unified) never lock: Financials
                        is their operational revenue hub (rent ledger, service
                        charges, payment proofs, reconciliation) — the old
                        isProperty test locked unified firms out of their own
                        property revenue. */}
                    {/* OPERATIONS CADENCE (PM/FM/CSO, 2026-12-15 owner brief):
                        the unified estate operations workspace — role-filtered
                        views, operating cadence checklists, one-click tasks.
                        Property-capable firms only (Atrium + Komplete's
                        property bridge; standalone Vega never sees it). */}
                    {hasPropertyFeatures && (
                    <NavItemLink
                        item={{ view: 'operations', text: 'Operations', icon: <OperationsIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    )}
                    {permissions.canViewBilling && (
                    <NavItemLink
                        item={{ view: 'billing', text: 'Financials', icon: <BillingIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                        // C-A (2026-12-18): the lock reads the Financials
                        // entitlement itself — paying Growth opens the hub
                        // for Vega firms; only Core (Free) stays locked.
                        locked={!features.canUseFinancials}
                        onLockedClick={() => openModal('upgradePlan')}
                    />
                    )}
                    {permissions.canViewBilling && (
                    <NavItemLink
                        item={{ view: 'reporting', text: 'Analytics', icon: <ReportingIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                        locked={!features.canUseReportGenerator}
                        onLockedClick={() => openModal('upgradePlan')}
                    />
                    )}
                    {/* SIMPLIFY S3 — KNOWLEDGE & RESEARCH (owner decision
                        2026-12-18, doc 04 §1): the secondary navigation entry
                        for the demoted Research workspace. Same view, route
                        (/research), permissions and tabs as before — only the
                        menu placement moved out of the primary menu. The
                        contextual entries (DraftPro "Send to Research", ALOA
                        research chips, /analyzer deep links, ⌘K palette) are
                        untouched. Still NEVER plan-locked: Practice Notes and
                        Contract Analyzer are standard on every legal plan; the
                        AI Notes tab self-gates inside the view. */}
                    {isLegal && (
                    <NavItemLink
                        item={{ view: 'research', text: 'Knowledge & Research', icon: <ResearchIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    )}
                    {/* ALOA-X — demoted alongside Research (doc 04 §1). Same
                        double gate as before: high tier + the owner's explicit
                        in-settings opt-in (aloax_sidebar_enabled). */}
                    {isHighTier && showAloaX && (
                        <NavItemLink
                            item={{ view: 'indexer', text: 'ALOA-X', icon: <IndexerIcon /> }}
                            setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                        />
                    )}
                    {/* UX-42 (nav parity): Archive and Help were reachable on
                        mobile's More sheet but absent from the desktop Sidebar
                        (Help was Settings-only, Archive Cmd+K-only). Both now
                        sit in OPERATIONS with the same permission gate the
                        mobile surface applies (canViewArchive = solo/admin;
                        Help is universal). */}
                    {permissions.canViewArchive && (
                    <NavItemLink
                        item={{ view: 'archive', text: 'Archive', icon: <ArchiveIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    )}
                    <NavItemLink
                        item={{ view: 'help', text: 'Help', icon: <HelpIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    {/* Compliance page deprecated — moved to Settings */}
                    <NavItemLink
                        id="nav-settings-sidebar"
                        item={{ view: 'settings', text: 'Settings', icon: <CogIcon /> }}
                        setView={setView} currentView={currentView} isSidebarRetracted={isSidebarRetracted} counts={counts}
                    />
                    {/* Founder Dashboard has been REMOVED from the consumer app.
                        It is ONLY accessible via the separate Founder APK
                        (com.practicepro.admin). This prevents consumer app
                        users from seeing the founder's private platform
                        metrics (revenue, firms, users, etc.). */}
                </NavSection>

            </div>

        </aside>
    );
};

export default Sidebar;
