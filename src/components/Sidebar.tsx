
import React, { useState, useEffect } from 'react';
import { useMatterState } from '../contexts/MatterContext';
import { useExecutionState } from '../contexts/ExecutionContext';
import { useCoreState } from '../contexts/CoreContext';
import { useUI } from '../contexts/UIContext';
import { UserRole } from '../types';
import { useProduct } from '../contexts/ProductContext';
import {
    DashboardIcon, MattersIcon, TasksIcon, DocumentsIcon, CalendarIcon,
    ContactsIcon, BillingIcon, ReportingIcon, MessagingIcon, CogIcon,
    ResearchIcon, OfficeBuildingIcon,
    ShieldCheckIcon, LockClosedIcon, ReportingIcon as DashboardChartIcon,
    ArchiveIcon, HelpIcon
} from '../constants';
import { CalendarCheck as OperationsIcon, Users as UsersIcon } from 'lucide-react';
import { lazyWithReload } from '../utils/lazyWithReload';
import { useMessagesBadge } from '../hooks/useMessagesBadge';
import { useAloa } from '../contexts/AloaProvider';
import { useHapticFeedback } from '../hooks/useHapticFeedback';
// The workspace switcher (diagnoseConnectivity + repairAccountConnection) is
// extracted into workspace/WorkspaceSwitcher so the Classic Sidebar and the
// Modern shell render the SAME control. It carries the bearer session for the
// R16 strict identity gate.
import { WorkspaceSwitcher } from './workspace/WorkspaceSwitcher';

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
    const { isSidebarRetracted, openModal } = useUI();
    const { isLegal, isProperty, product, hasPropertyFeatures, hasShortletFeatures, terminology } = useProduct();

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

    // Sidebar ARIA-X Toggle Visibility
    const [showAloaX, setShowAloaX] = useState(() => localStorage.getItem('aloax_sidebar_enabled') === 'true');
    useEffect(() => {
        const handleToggle = () => setShowAloaX(localStorage.getItem('aloax_sidebar_enabled') === 'true');
        window.addEventListener('aloa_x_toggled', handleToggle);
        return () => window.removeEventListener('aloa_x_toggled', handleToggle);
    }, []);


    return (
        <aside className={`
            fixed inset-y-0 left-0 z-50 
            glass
            border-r border-slate-200/50 dark:border-zinc-800/50 
            transition-all duration-300 flex flex-col 
            hidden md:flex 
            ${isSidebarRetracted ? 'w-20' : 'w-64'}
        `}>

            {/* Workspace identity — the ONE switcher shared with the Modern
                shell (workspace/WorkspaceSwitcher). It owns its bearer-
                session diagnosis and switching logic, so the Classic header
                and the Modern monogram can never drift apart again. */}
            <WorkspaceSwitcher
                variant="classic"
                currentUser={currentUser}
                retracted={isSidebarRetracted}
            />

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
                    {/* ATRIUM SHORTLET (ADR-0008): the operator command centre.
                        Shortlet-product firms only — never mixed into the
                        Atrium Estate navigation. */}
                    {hasShortletFeatures && (
                        <NavItemLink
                            item={{ view: 'shortlet', text: 'Shortlet Ops', icon: <OfficeBuildingIcon /> }}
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
