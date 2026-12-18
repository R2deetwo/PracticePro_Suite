
import React, { useState, useMemo, useEffect } from 'react';
import { View } from '../types';
import { usePermissions } from '../hooks/usePermissions';
import { useFeatures } from '../hooks/useFeatures';
import { useCoreState } from '../contexts/CoreContext';
import { useAuth } from '../contexts/AuthContext';
import { useProduct } from '../contexts/ProductContext';
import { useUI } from '../contexts/UIContext';
import { useHapticFeedback } from '../hooks/useHapticFeedback';
import { useMessagesBadge } from '../hooks/useMessagesBadge';
import { Z_CLASS } from '../overlays/constants';
import { VoxUpsellModal } from './quickcapture/VoxUpsellModal';
import { 
    DashboardIcon, MattersIcon, TasksIcon, CalendarIcon, ContactsIcon,
    DocumentsIcon, BillingIcon, ReportingIcon, MessagingIcon, ArchiveIcon, HelpIcon, CogIcon, ResearchIcon, OfficeBuildingIcon, LockClosedIcon, MicrophoneIcon
} from '../constants';
import { Users as UsersIcon } from 'lucide-react';

interface NavItemDef {
    view: View;
    text: string;
    icon: React.ReactElement<any>;
    permission: (p: ReturnType<typeof usePermissions>) => boolean;
}

// Replaced with a standard Ellipsis icon
const MoreIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg xmlns="http://www.w3.org/2000/svg" className={className} viewBox="0 0 20 20" fill="currentColor">
        <path d="M6 10a2 2 0 11-4 0 2 2 0 014 0zM12 10a2 2 0 11-4 0 2 2 0 014 0zM16 12a2 2 0 100-4 2 2 0 000 4z" />
    </svg>
);


const navItemsList: NavItemDef[] = [
    { view: 'dashboard', text: 'Home', icon: <DashboardIcon />, permission: () => true },
    { view: 'matters', text: 'Matters', icon: <MattersIcon />, permission: () => true },
    { view: 'tasks', text: 'Tasks', icon: <TasksIcon />, permission: () => true },
    // Quick Capture Mode: full-screen voice capture. Owner addendum
    // (2026-11-18): the app boots into the Full Office dashboard for
    // everyone — this entry (plus the Header mic button and the ALOA
    // panel's Quick Capture mode) is the explicit way IN.
    { view: 'quickCapture', text: 'ALOA Vox', icon: <MicrophoneIcon />, permission: () => true },
    { view: 'research', text: 'Research', icon: <ResearchIcon />, permission: () => true },
    { view: 'calendar', text: 'Calendar', icon: <CalendarIcon />, permission: () => true },
    { view: 'contacts', text: 'Contacts', icon: <ContactsIcon />, permission: () => true },
    { view: 'documents', text: 'Documents', icon: <DocumentsIcon />, permission: () => true },
    // 2026-11-22: the standalone Contract Analyzer entry is GONE — it is
    // now the third tab inside Research (AI Notes / Practice Notes /
    // Contract Analyzer, owner direction). Mobile users reach it via the
    // Research tab; the /analyzer route still deep-links correctly.
    { view: 'billing', text: 'Financials', icon: <BillingIcon />, permission: (p) => p.canViewBilling },
    { view: 'reporting', text: 'Analytics', icon: <ReportingIcon />, permission: (p) => p.canViewBilling },
    { view: 'properties', text: 'Properties', icon: <OfficeBuildingIcon />, permission: () => true },
    // D2 Residents lens (owner decision 2026-12-18): the tenancy-ledger
    // roster for property-capable firms — filtered below like Properties.
    { view: 'residents', text: 'Residents', icon: <UsersIcon />, permission: () => true },
    { view: 'messaging', text: 'Conversations', icon: <MessagingIcon />, permission: (p) => p.canViewMessaging },
    { view: 'archive', text: 'Archive', icon: <ArchiveIcon />, permission: (p) => p.canViewArchive },
    { view: 'help', text: 'Help', icon: <HelpIcon />, permission: () => true },
    { view: 'settings', text: 'Settings', icon: <CogIcon />, permission: () => true },
];

const detailViewMap: Record<string, View> = {
    matterDetail: 'matters',
    contactDetail: 'contacts',
    documentDetail: 'documents',
    invoiceDetail: 'billing',
    receiptDetail: 'billing',
    // K-1: property results from mobile search land on the property detail
    // page — map it back so the Properties tab highlights while open.
    propertyDetail: 'properties',
};

const NavItem: React.FC<{
    text: string;
    icon: React.ReactElement<any>;
    isActive: boolean;
    onClick: (e: React.MouseEvent) => void;
    view: View;
    badgeCount?: number;
    locked?: boolean;
}> = ({ text, icon, isActive, onClick, view, badgeCount, locked }) => {
    const { light } = useHapticFeedback();
    return (
        <button
            onClick={(e) => {
                light(); // Haptic feedback on tap
                onClick(e);
            }}
            data-tour-id={`nav-${view}`}
            className={`active-press touch-target relative flex flex-col items-center justify-center flex-1 pt-1.5 pb-1 h-14 transition-colors duration-200 ${isActive ? 'text-primary-600 dark:text-primary-400' : 'text-slate-500 dark:text-zinc-400'}`}
            aria-current={isActive ? 'page' : undefined}
            aria-label={text}
        >
            <div className="relative">
                {React.cloneElement(icon, { className: 'w-5 h-5 mb-0.5' })}
                {locked && (
                    <LockClosedIcon className="absolute -top-1 -right-1.5 w-3 h-3 text-slate-400 dark:text-zinc-500" />
                )}
                {badgeCount !== undefined && badgeCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-3xs font-bold ring-2 ring-white dark:ring-zinc-900 shadow-sm z-10">
                        {badgeCount > 9 ? '9+' : badgeCount}
                    </span>
                )}
            </div>
            {/* whitespace-nowrap (2026-11-28 mobile audit): a nav label must
                never fold onto two lines on a 360px viewport — "Properties"
                and "Financials" wrapped and pushed the tab bar taller on
                narrow devices. */}
            <span className="text-2xs font-medium whitespace-nowrap">{text}</span>
        </button>
    );
};

interface BottomNavProps {
    currentView: View;
    setView: (view: View) => void;
}

const BottomNav: React.FC<BottomNavProps> = ({ currentView, setView }) => {
    const permissions = usePermissions();
    const { coreState, isDataLoaded } = useCoreState();
    const { currentUser } = useAuth();
    const { openModal } = useUI();
    const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
    const { light } = useHapticFeedback();

    // UX-43 (badge parity): the Messages badge is the ONE selector shared
    // with the desktop Sidebar (chat notifications + unread inbound resident
    // messages + unread admin-side portal conversations). BottomNav
    // previously counted coreState.notifications only — a badge that could
    // not be cleared by opening the threads it pointed at and disagreed
    // with the desktop number.
    const unifiedMessagesBadge = useMessagesBadge();

    // Unified Badge Logic: Strictly filters for the current user and maps notifications to their respective tabs.
    // HOME/DASHBOARD: No badges — notifications belong on the Bell icon and Messages tab only.
    const getBadgeCountForView = React.useCallback((view: View) => {
        if (!currentUser) return 0;

        // Dashboard/Home gets NO badge — clean home view, no duplicate alerts
        if (view === 'dashboard') return 0;

        // UX-43: Messages uses the shared selector (see useMessagesBadge).
        if (view === 'messaging') return unifiedMessagesBadge;

        // We filter notifications that:
        // 1. Belong to this user
        // 2. Are unread
        // 3. Match the target view (or related view context)
        return coreState.notifications.filter(n => {
            if (n.userId !== currentUser.id || n.isRead || !n.link) return false;

            // Views can have aliases or sub-views (e.g. matterDetail is nested under matters)
            const targetView = n.link.view;
            if (!targetView) return false;

            if (targetView === view) return true;

            // Alias groups
            if (view === 'matters' && targetView === 'matterDetail') return true;
            if (view === 'billing' && (targetView === 'invoiceDetail' || targetView === 'receiptDetail')) return true;

            return false;
        }).length;
    }, [coreState.notifications, currentUser, unifiedMessagesBadge]);

    const { isLegal, hasPropertyFeatures, isUnified, terminology } = useProduct();
    const features = useFeatures();

    // K-2 (nav parity): the SAME entitlement rules the desktop Sidebar
    // applies — one interpretation, both surfaces. Locked items stay
    // visible (matching the desktop's locked-with-upgrade-CTA treatment)
    // but tap opens the upgrade modal, never the view.
    const lockedViews: Partial<Record<View, boolean>> = {
        // 2026-11-22: Research is NO LONGER plan-locked — Contract Analyzer
        // (standard on every plan per R48) and Practice Notes now live as
        // Research tabs. The AI Notes tab gates ITSELF inside the view
        // (locked screen + upgrade CTA), so free users keep the analyzer.
        // Financials: property-capable firms never lock (their revenue
        // hub); Vega-only firms lock only on Core — Growth (a paying plan)
        // opens Financials (C-A, 2026-12-18; Sidebar: same rule)
        billing: !features.canUseFinancials,
        // Analytics: Growth+ (Sidebar: locked + upgrade modal)
        reporting: !features.canUseReportGenerator,
        // VOX (owner spec 2026-11-20; Pro-target since 2026-11-23): voice
        // capture is Pro+ — the tab stays VISIBLE with a lock badge
        // (discoverability), and tapping it opens the DEDICATED Vox upgrade
        // card, not the generic one.
        quickCapture: !features.canUseVox,
    };

    // ── VOX UPSELL (owner spec 2026-11-20): the dedicated Vox modal —
    // Growth pre-selected, three Vox-specific value points. Free-tier
    // taps on the Vox tab land here.
    const [showVoxUpsell, setShowVoxUpsell] = useState(false);


    // Apply product-aware labels to nav items (override the static 'Contacts' / 'Matters' labels).
    const labeledNavItems = navItemsList.map(item => {
        if (item.view === 'contacts') return { ...item, text: terminology.clients };
        if (item.view === 'matters') return { ...item, text: terminology.matters };
        return item;
    });

    const filteredNavItems = labeledNavItems.filter(item => {
        // K-2 (nav parity with the desktop Sidebar — same product rules):
        // Matters/Research/Documents are legal surfaces (hidden for
        // Atrium-only firms); Properties is a property surface (hidden for
        // Vega-only firms — it was previously ungated on mobile, showing
        // Vega firms an empty Properties module the desktop never shows).
        if (item.view === 'matters' && !isLegal) return false;
        if (item.view === 'research' && !isLegal) return false;
        if (item.view === 'documents' && !isLegal) return false;
        // PRODUCT BOUNDARY (Atrium isolation): ALOA Vox (quickCapture) is a
        // legal-practice surface — the tab never renders in pure Atrium, so
        // an Atrium firm can never reach the legal capture view (or its
        // upgrade card) from the mobile bar. Vega/Komplete unchanged.
        if (item.view === 'quickCapture' && !isLegal) return false;
        if (item.view === 'properties' && !hasPropertyFeatures) return false;
        // D2: Residents is a property surface — hidden for Vega-only firms
        // exactly like Properties (same parity rule the desktop applies).
        if (item.view === 'residents' && !hasPropertyFeatures) return false;
        return item.permission(permissions);
    });

    const handleNavTap = (e: React.MouseEvent, view: View) => {
        e.preventDefault();
        // K-2: locked items open the upgrade modal — the same destination
        // the desktop's lock icon goes to — instead of the view.
        if (lockedViews[view]) {
            // VOX: the dedicated Vox upgrade card (Growth pre-selected),
            // not the generic upgrade modal.
            if (view === 'quickCapture') {
                setShowVoxUpsell(true);
                return;
            }
            openModal('upgradePlan');
            return;
        }
        setView(view);
        setIsMoreMenuOpen(false);
    };

    // Product-aware primary nav.
    // Unified: Dashboard + Matters + Properties + Tasks
    // Property (Atrium): Dashboard + Properties + Financials + Tasks
    // Legal (Vega): Dashboard + Matters + Tasks + Documents
    //
    // NOTE: 'atriumEngine' removed from primary nav — Revenue Monitor is now
    // a tab inside Financials (billing view), unified across all products.
    // SIMPLIFY FIX: swapped Research → Documents in the mobile primary bar.
    // Research is plan-gated (Growth+) yet held a primary slot for every Vega
    // user, while Documents — a core daily surface — was buried in "More".
    const primaryViews: View[] = isUnified
        ? ['dashboard', 'matters', 'properties', 'tasks']
        : hasPropertyFeatures
        ? ['dashboard', 'properties', 'billing', 'tasks']
        : ['dashboard', 'matters', 'tasks', 'documents'];
    
    const primaryItems = useMemo(() => {
        return primaryViews
            .map(view => filteredNavItems.find(item => item.view === view))
            .filter(Boolean) as NavItemDef[];
    }, [filteredNavItems, isLegal]);

    const secondaryItems = useMemo(() => {
        const primarySet = new Set(primaryViews);
        return filteredNavItems.filter(item => !primarySet.has(item.view));
    }, [filteredNavItems, isLegal]);

    const parentView = detailViewMap[currentView] || currentView;
    const isMoreActive = useMemo(() => secondaryItems.some(item => item.view === parentView), [secondaryItems, parentView]);
    
    // Check if ANY item in the "More" menu has a notification
    const moreMenuBadgeCount = useMemo(() => {
        return secondaryItems.reduce((acc, item) => acc + getBadgeCountForView(item.view), 0);
    }, [secondaryItems, getBadgeCountForView]);

    const handleMoreItemClick = (e: React.MouseEvent, view: View) => {
        e.preventDefault();
        e.stopPropagation();
        light(); // Haptic feedback
        // K-2: the More sheet honors the same locks as the primary bar.
        if (lockedViews[view]) {
            if (view === 'quickCapture') {
                setShowVoxUpsell(true);
                return;
            }
            openModal('upgradePlan');
            return;
        }
        setView(view);
        setIsMoreMenuOpen(false);
    };
    
    const handleToggleMore = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        light(); // Haptic feedback
        setIsMoreMenuOpen(prev => !prev);
    };

    // Close More menu on Escape key
    useEffect(() => {
        if (!isMoreMenuOpen) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                setIsMoreMenuOpen(false);
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isMoreMenuOpen]);

    return (
        <>
            <nav id="bottom-nav" className={`fixed bottom-0 left-0 right-0 ${Z_CLASS.bottomNav} bg-white/95 dark:bg-zinc-900/95 backdrop-blur-lg border-t border-slate-200 dark:border-zinc-700 md:hidden pb-safe pt-1`}>
                <div className="flex items-start">
                    {primaryItems.map(item => {
                        return (
                            <NavItem
                                key={item.view}
                                text={item.text}
                                icon={item.icon}
                                isActive={parentView === item.view}
                                view={item.view}
                                locked={lockedViews[item.view]}
                                badgeCount={getBadgeCountForView(item.view)}
                                onClick={(e) => handleNavTap(e, item.view)}
                            />
                        );
                    })}
                    <NavItem
                        text="More"
                        icon={<MoreIcon />}
                        view="settings" // Fallback view mostly, or use unique ID for More
                        isActive={isMoreActive || isMoreMenuOpen}
                        badgeCount={moreMenuBadgeCount}
                        onClick={handleToggleMore}
                    />
                </div>
            </nav>
            {isMoreMenuOpen && (
                <>
                    <div 
                        className={`fixed inset-0 ${Z_CLASS.bottomNavVeil} bg-black/40 backdrop-blur-[2px] md:hidden`} 
                        onClick={() => setIsMoreMenuOpen(false)} 
                    />
                    
                    <div className={`fixed bottom-24 left-4 right-4 ${Z_CLASS.bottomNavSheet} md:hidden outline-none animate-slide-in-up origin-bottom max-h-[calc(100vh-7rem)] overflow-y-auto custom-scrollbar`}>
                        <div className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl rounded-2xl shadow-2xl border border-slate-200/50 dark:border-zinc-700/50 p-4">
                            <div className="flex justify-between items-center mb-4 px-2">
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white">More Options</h3>
                                <button onClick={() => setIsMoreMenuOpen(false)} className="p-1 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-700 dark:hover:text-zinc-300" aria-label="Close menu">
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                                        <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                                    </svg>
                                </button>
                            </div>
                            <div className="grid grid-cols-4 gap-4">
                                {secondaryItems.map(item => {
                                    const count = getBadgeCountForView(item.view);
                                    return (
                                        <button
                                            key={item.view}
                                            data-tour-id={`nav-${item.view}`}
                                            onClick={(e) => handleMoreItemClick(e, item.view)}
                                            className="active-press flex flex-col items-center gap-2 group relative"
                                        >
                                            <div className={`relative w-14 h-14 rounded-2xl flex items-center justify-center transition-all shadow-sm ${parentView === item.view ? 'bg-primary-600 text-white shadow-primary-500/30' : 'bg-slate-50 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 group-active:scale-95'}`}>
                                                {React.cloneElement(item.icon, { className: "w-6 h-6" })}
                                                {lockedViews[item.view] && (
                                                    <LockClosedIcon className="absolute -top-1 -right-1 w-3.5 h-3.5 text-slate-400 dark:text-zinc-500" />
                                                )}
                                            </div>
                                            {count > 0 && (
                                                <span className="absolute top-0 right-1 flex items-center justify-center min-w-[16px] h-4 px-1 bg-red-600 text-white text-3xs font-bold rounded-full border-2 border-white dark:border-zinc-900 z-10 animate-pulse">
                                                    {count > 9 ? '9+' : count}
                                                </span>
                                            )}
                                            <span className={`text-2xs font-medium text-center leading-tight line-clamp-1 ${parentView === item.view ? 'text-primary-700 dark:text-primary-400' : 'text-slate-600 dark:text-zinc-400'}`}>{item.text}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </>
            )}
            {/* VOX UPSELL (owner spec 2026-11-20): Free-tier tap on the Vox
                tab opens the dedicated Growth upgrade card. */}
            {showVoxUpsell && <VoxUpsellModal onClose={() => setShowVoxUpsell(false)} />}
        </>
    );
};

export default BottomNav;
