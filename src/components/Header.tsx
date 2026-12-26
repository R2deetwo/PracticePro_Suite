
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { View, Theme, Notification, UserRole } from '../types';
import { SearchIcon, SunIcon, MoonIcon, BellIcon, LogoutIcon, DesktopComputerIcon, RevertIcon, ChatAltIcon, PencilSquareIcon, LockClosedIcon, MicrophoneIcon } from '../constants';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { Capacitor } from '@capacitor/core';
import { useUI } from '../contexts/UIContext';
import { useAuth } from '../contexts/AuthContext';
import { useCoreState } from '../contexts/CoreContext';
import { useMatterState } from '../contexts/MatterContext';
import { useDataActions } from '../contexts/DataContext';
import { getInitials, getUserColor, timeAgo } from '../utils/colorUtils';
import { usePermissions } from '../hooks/usePermissions';
import { useFeatures } from '../hooks/useFeatures';
// CHUNK 5 (owner spec 2026-12-08): the account menu rides the shared ui/Menu
// primitive — compact, collision-clamped, one item grammar, destructive row
// separated by a clean divider.
import { Menu, MenuItem, MenuSeparator } from './ui';
import ConnectionStatus from './auth/ConnectionStatus';
import { PresenceAvatars } from './ui/PresenceAvatars';
import { useProduct } from '../contexts/ProductContext';
import { useAloa } from '../contexts/AloaProvider';
import { useHapticFeedback } from '../hooks/useHapticFeedback';
import { Button } from './ui/Button';
import { useWorkspaceMode } from '../workspace/WorkspaceModeContext';
// MODERN WORKSPACE CHROME (Stitch standardisation): in Modern mode the header
// becomes the slim horizontal top bar — the workspace moniker IS the existing
// switcher (header variant), the four-square AppTrayLauncher opens the ONE
// AppLauncher overlay through the shared launcherState store, and pinned apps
// (owned by the shell, read through WorkspaceChromeContext) stay one click
// away. Classic keeps its hamburger/sidebar-collapse control untouched.
import { WorkspaceSwitcher } from './workspace/WorkspaceSwitcher';
import { useLauncherOpen } from '../workspace/launcherState';
import { useWorkspaceChrome } from '../workspace/WorkspaceChromeContext';
import { APP_ICONS } from '../workspace/appIcons';
import { AppTrayLauncher } from './ui';
// REMINDERS & NOTIFICATION CENTER (owner direction 2026-11-22): quick actions
// on reminder notifications — Open · Snooze · Done.
import { snoozeReminder, DEFAULT_SNOOZE_MINUTES } from '../utils/reminderEngine';

import { Z_CLASS } from '../overlays/constants';
interface HeaderProps {
    onToggleToolkit: () => void;
}

// DUPLICATE-NOTIFICATION FIX (2026-09-14): notification types the SERVER
// pushes via FCM at send time. For these, the tray row is owned by the
// native MessagingStyle service (or the system tray on stale APKs) — the
// Header watcher must NOT post a competing local row. Kept in sync with
// the FCM dispatch callers (sendChatMessage, notifyFirmAdmins,
// sendAdminReply, feedback threads) and channelForType's message bucket.
const FCM_PUSHED_TYPES = new Set([
    'message', 'chat_message', 'portal_reply', 'portal_message',
    'portal_new_message', 'incoming_message', 'feedback_user_reply',
    'feedback_reply', 'feedback_new', 'feedback_issue', 'feedback_auto_reply',
    'automation_digest',
    // JOIN-REQUEST LADDER (owner brief 2026-12-10): joinFirm now dispatches a
    // REAL FCM push to admins at request time — the tray row is owned by the
    // native service. Without this entry the watcher below ALSO posted a
    // local row for the bell notification, and the admin's phone showed the
    // join request TWICE.
    'team_join_request',
]);

const getNotificationStyle = (type: string = 'info') => {
    switch (type) {
        case 'success': return { icon: <div className="w-2 h-2 bg-green-500 rounded-full" />, color: 'bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800' };
        case 'alert': return { icon: <div className="w-2 h-2 bg-red-500 rounded-full" />, color: 'bg-red-50 dark:bg-red-900/30 border-red-200 dark:border-red-800' };
        case 'message': return { icon: <ChatAltIcon className="w-3 h-3 text-blue-500" />, color: 'bg-blue-50 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800' };
        // JOIN-REQUEST LADDER (owner brief 2026-12-10): a positive,
        // people-shaped event — style it as success, not generic info.
        case 'team_join_request': return { icon: <div className="w-2 h-2 bg-green-500 rounded-full" />, color: 'bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800' };
        default: return { icon: <div className="w-2 h-2 bg-blue-500 rounded-full" />, color: 'bg-blue-50 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800' };
    }
};

const Header: React.FC = React.memo(() => {
    const isNativePlatform = Capacitor.isNativePlatform();
    const { theme, setTheme, navigateTo, goBack, goForward, canGoBack, canGoForward, setMobileSearchOpen, openModal, toggleCommandPalette, toggleSidebarRetraction, activePeers, addToast, setIsSessionLocked } = useUI();
    const { mode, setMode } = useWorkspaceMode();
    // ── MODERN WORKSPACE TOP BAR (Stitch standardisation) ──────────────────
    // The hamburger / sidebar-collapse control is a CLASSIC-only affordance:
    // Modern renders the four-square AppTray + the workspace moniker instead.
    // The decision reads the REAL workspace-mode state (never viewport width).
    const isModern = mode === 'modern';
    const chrome = useWorkspaceChrome();
    const [launcherOpen, setLauncherOpenState] = useLauncherOpen();
    const { currentUser, logout, isImpersonating, revertToOriginalUser, bearerToken } = useAuth();
    const { coreState, isDataLoaded } = useCoreState();
    const { matterState } = useMatterState();
    const actions = useDataActions();
    const { handleMarkNotificationsRead, handleClearAllNotifications } = actions;
    const { notifications } = coreState;
    const { clientMessages } = matterState;
    const permissions = usePermissions();
    const { isProperty, hasPropertyFeatures } = useProduct();
    // QUICK CAPTURE one-tap launch (owner addendum 2026-11-18): opens the
    // ALOA panel directly in Quick Capture mode — same unified home as the
    // mic button inside ALOA chat and the Dashboard capture card.
    const { openPanel: openAloaPanel } = useAloa();
    const openAloaCapture = React.useCallback(() => openAloaPanel('capture'), [openAloaPanel]);
    const { light: hapticLight } = useHapticFeedback();
    // Default snooze interval for the quick action (per-user preference).
    const defaultSnoozeMinutes = (currentUser?.notificationSettings as any)?.defaultSnoozeMinutes || DEFAULT_SNOOZE_MINUTES;
    // VOX ENTITLEMENT (owner spec 2026-11-20): drives the mic's Free-tier
    // lock dot — see the mic button render below.
    const { canUseVox: voxEnabled } = useFeatures();

    const [isNotificationsOpen, setNotificationsOpen] = useState(false);
    // OWNER BRIEF 2026-11-25 (Bell tab order & labels): 'firm' is the DEFAULT
    // active tab and renders FIRST in the popover (the firm's own traffic is
    // what a practitioner opens the bell for); 'platform' is second. Labels
    // shortened to "Firm" / "Platform" — no redundant "Notices" suffix.
    const [notifTab, setNotifTab] = useState<'firm' | 'platform'>('firm');
    const notificationsRef = useRef<HTMLDivElement>(null);
    const [isUserMenuOpen, setUserMenuOpen] = React.useState(false);
    const userMenuRef = React.useRef<HTMLDivElement>(null);
    const accountMenuTriggerRef = React.useRef<HTMLButtonElement>(null);
    const seenIdsRef = useRef<Set<string>>(new Set());

    // ─── App Notifications (APK updates, system alerts) ────────────────────
    // V1-A (SEC-10): forward the verified bearer — notification reads are
    // session-scoped server-side now. Dev-demo users have no session, so
    // the queries stay skipped for them (badge 0, same as before).
    const appNotifications = useQuery(api.pushNotifications.getUserNotifications,
        currentUser?.id && currentUser?.email !== 'demo@demo.invalid' ? { userId: currentUser.id, limit: 10, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );
    const appUnreadCount = useQuery(api.pushNotifications.getUnreadNotificationCount,
        currentUser?.id && currentUser?.email !== 'demo@demo.invalid' ? { userId: currentUser.id, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );
    const markAppNotifRead = useMutation(api.pushNotifications.markNotificationRead);
    const markAllAppNotifsRead = useMutation(api.pushNotifications.markAllNotificationsRead);
    const appUnread = appUnreadCount || 0;

    const handleAppNotifClick = async (notif: any) => {
        if (!notif.isRead) {
            try { await markAppNotifRead({ notificationId: notif._id, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) }); } catch {}
        }
        if (notif.actionType === 'apk_download' && notif.actionUrl) {
            if (Capacitor.isNativePlatform()) {
                import('@capacitor/browser').then(({ Browser }) => {
                    Browser.open({ url: notif.actionUrl });
                }).catch(() => window.open(notif.actionUrl, '_blank'));
            } else {
                window.open(notif.actionUrl, '_blank');
            }
        }
    };

    // Fetch inbound tenant messages for notification bell.
    // IMPORTANT: Use hasPropertyFeatures (not isProperty) so Komplete firms
    // also get resident messages. isProperty is only for the assistant name.
    const headerFirmId = coreState.firmDetails?.id || currentUser?.firmId || '';
    // Demo sessions (DEV demo mode) have no verified bearer — the server-authed
    // inbox query would throw Unauthenticated and trip the error boundary.
    const headerIsDemo = currentUser?.email === 'demo@demo.invalid';
    const inboundTenantMessages = useQuery(api.sentry.getInboundMessages, hasPropertyFeatures && headerFirmId && !headerIsDemo ? { firmId: headerFirmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip') || [];

    const rawUserName = currentUser?.name || currentUser?.email?.split('@')[0] || 'User';
    const displayUserName = isProperty ? rawUserName.replace(/Lawyer/g, 'Manager').replace(/Attorney/g, 'Agent') : rawUserName;

    // --- AGGREGATE NOTIFICATIONS ---
    const aggregatedNotifications = useMemo(() => {
        if (!currentUser) return [];

        // Cast notifications to any[] — the Notification type doesn't
        // declare `type` and `title` fields, but the backend includes them.
        const rawNotes = notifications as any[];

        // Split notifications into broadcasts and non-broadcasts.
        // Broadcasts are deduplicated by title+message so a user never
        // sees the same announcement multiple times (e.g., if they had
        // duplicate user records and received N copies of the same broadcast).
        // Broadcasts are EXCLUDED from the toast system — they're handled
        // by the persistent BroadcastBanner component in the Dashboard.
        const broadcastNotes = rawNotes
            .filter(n => (n.type || '').startsWith('broadcast_'))
            .map(n => ({
                ...n,
                _isBroadcast: true,  // flag for toast logic to skip
                type: 'info' as const,
                timestampStr: n.timestamp,
            }));

        const seenBroadcast = new Set<string>();
        const uniqueBroadcasts = broadcastNotes.filter(n => {
            const key = `${n.title || ''}|||${n.message || ''}`;
            if (seenBroadcast.has(key)) return false;
            seenBroadcast.add(key);
            return true;
        });

        // Non-broadcast system notes (keep original behavior)
        const nonBroadcastNotes = rawNotes.filter(n =>
            !(n.type || '').startsWith('broadcast_') && (
                n.userId === currentUser.id ||
                n.userId === currentUser._id ||
                n.userId === String(currentUser._id || '')
            )
        ).map(n => ({
            ...n,
            _isBroadcast: false,
            type: n.message.includes('joined') ? 'success' as const :
                  (n.message.toLowerCase().includes('message') ? 'message' as const : 'info' as const),
            timestampStr: n.timestamp
        }));

        // Unread Client Messages (Vega/legal) — EXCLUDES deleted messages
        // (ghost badge fix: deleted messages left unread status lingering)
        const unreadClientMessages = clientMessages.filter(m => !m.isRead && m.authorId !== currentUser.id && !(m as any).isDeleted).map(m => ({
            id: m.id,
            userId: currentUser.id,
            message: `New message from Client in matter`,
            link: { view: 'matterDetail', id: m.matterId, context: { initialTab: 'messages' } },
            isRead: false,
            timestamp: m.timestamp,
            type: 'message',
            timestampStr: m.timestamp
        }));

        // Inbound Tenant Messages (Atrium/property) — shown in notification bell
        // EXCLUDES deleted messages (ghost badge fix)
        const unreadTenantMessages = (inboundTenantMessages as any[])
            .filter((m: any) => !m.isRead && !m.isDeleted)
            .slice(0, 10)
            .map((m: any) => ({
                id: m._id,
                userId: currentUser.id,
                message: `${m.senderName || m.senderContact}: ${m.content?.substring(0, 60) || 'New message'}`,
                link: { view: 'messaging' as View, id: null, context: { initialTab: 'inbox', selectedInboxId: m._id } },
                isRead: false,
                timestamp: m.receivedAt ? new Date(m.receivedAt).toISOString() : new Date().toISOString(),
                type: 'message',
                timestampStr: m.receivedAt ? new Date(m.receivedAt).toISOString() : new Date().toISOString(),
            }));

        // Combine and Sort
        return [...uniqueBroadcasts, ...nonBroadcastNotes, ...unreadClientMessages, ...unreadTenantMessages].sort((a, b) => new Date(b.timestampStr).getTime() - new Date(a.timestampStr).getTime());

    }, [notifications, clientMessages, currentUser, inboundTenantMessages]);

    // UNREAD BADGE FIX — filter out dismissed notice IDs so deleted notices
    // don't artificially inflate the unread count. Checks both localStorage
    // (permanent dismissals) and sessionStorage (session dismissals).
    const unreadCount = aggregatedNotifications.filter(n => {
        if (n.isRead) return false;
        // Check if this notice was dismissed via the BroadcastBanner X button
        const notifId = String(n.id || '');
        const broadcastId = (n as any).broadcastId || (n as any).link?.context?.broadcastId || '';
        if (notifId) {
            try {
                if (localStorage.getItem(`dismissed_banner_${notifId}`) === 'true') return false;
                if (sessionStorage.getItem(`dismissed_banner_${notifId}`) === 'true') return false;
            } catch {}
        }
        if (broadcastId) {
            try {
                if (localStorage.getItem(`dismissed_banner_${broadcastId}`) === 'true') return false;
                if (sessionStorage.getItem(`dismissed_banner_${broadcastId}`) === 'true') return false;
            } catch {}
        }
        return true;
    }).length;

    // --- Toast Alert Logic (Only for non-message system alerts) ---
    useEffect(() => {
        if (!isDataLoaded || !currentUser) return;

        // Initial load shouldn't trigger toasts
        if (seenIdsRef.current.size === 0 && aggregatedNotifications.length > 0) {
            aggregatedNotifications.forEach(n => seenIdsRef.current.add(n.id));
            return;
        }

        aggregatedNotifications.forEach(n => {
            if (!seenIdsRef.current.has(n.id)) {
                seenIdsRef.current.add(n.id);
                if (!n.isRead) {
                    // SKIP TOAST for broadcast notifications — these are now
                    // handled by the persistent BroadcastBanner component in
                    // the Dashboard. Showing a toast too would be redundant
                    // spam (user sees the banner AND a 5-second toast).
                    if ((n as any)._isBroadcast) return;

                    // In-app toast (always shown for non-broadcast notifications)
                    addToast(n.message, {
                        type: n.type === 'success' ? 'success' : 'info',
                        link: n.link ? {
                            text: 'View',
                            // BRIEF #3: Deep-link navigation — pass the full link
                            // context through so the destination page can auto-select
                            // the specific conversation, receipt, or matter.
                            // Previously, only `n.link?.context` was passed, which
                            // dropped top-level `initialTab` and `activeConversationId`.
                            onClick: () => {
                                const link = n.link;
                                const navContext: any = { ...link?.context };
                                if (link?.initialTab) navContext.initialTab = link.initialTab;
                                if (link?.activeConversationId) navContext.activeConversationId = link.activeConversationId;
                                if (link?.id) navContext.selectedInboxId = link.id;
                                navigateTo(link?.view as any, link?.id || null, navContext);
                            }
                        } : undefined
                    });
                    // Native push notification (mobile only) — shows in the
                    // phone's notification shade if the app is backgrounded.
                    // Also triggers haptic feedback + sound via the notification manager.
                    //
                    // DUPLICATE-NOTIFICATION FIX (2026-09-14): the FCM push
                    // for conversational types (message/chat_message/
                    // portal_*/feedback_*) is dispatched by the SERVER at
                    // send time — the native PracticeProMessagingService (or
                    // the system tray for stale APKs) posts that tray row.
                    // Posting a SECOND local row here produced the
                    // "two notifications that give a preview" bug. Local
                    // posting is now reserved for types the server does NOT
                    // push — everything else relies on FCM delivery.
                    if (isNativePlatform && !FCM_PUSHED_TYPES.has(String(n.type || ''))) {
                        import('../utils/notifications').then(({ showLocalNotification }) => {
                            showLocalNotification({
                                title: n.title || 'PracticePro',
                                body: n.message || 'You have a new notification',
                                type: n.type,
                                extraData: n.link,
                            });
                        });
                    }
                }
            }
        });
    }, [aggregatedNotifications, isDataLoaded, addToast, navigateTo, currentUser]);


    useEffect(() => {
        // Outside-click dismissal for the NOTIFICATIONS panel only — it renders
        // INLINE inside notificationsRef, so a containment check is valid.
        // The ACCOUNT menu is NOT closed here: it rides the shared ui/Menu
        // primitive, whose panel is PORTALED to document.body — outside this
        // ref. A mousedown on a portal item used to hit this clause, unmount
        // the menu before the click event dispatched, and swallow My Profile /
        // Settings / Lock Workspace / Sign out (menu closed, action never ran).
        // Menu owns its own outside-mousedown + Escape dismissal, so the
        // account menu needs no second, racing handler here.
        const handleClickOutside = (event: MouseEvent) => {
            if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
                setNotificationsOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const handleThemeCycle = () => {
        const themes: Theme[] = ['system', 'light', 'dark'];
        const nextIndex = (themes.indexOf(theme) + 1) % themes.length;
        setTheme(themes[nextIndex]);
    };

    // Long-press the theme toggle → open Settings → Theme preference dropdown.
    // Lets users access the full theme picker (midnight, oled, neon-cyber, etc.)
    // instead of just cycling through system/light/dark.
    const themeLongPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const themeLongPressFired = useRef(false);

    const handleThemeTouchStart = () => {
        themeLongPressFired.current = false;
        themeLongPressTimer.current = setTimeout(() => {
            themeLongPressFired.current = true;
            // Navigate to settings with a context hint so DisplaySettings
            // can auto-open the theme dropdown
            navigateTo('settings', null, { settingsTargetId: 'theme-preference' });
        }, 500); // 500ms = long press
    };

    const handleThemeTouchEnd = () => {
        if (themeLongPressTimer.current) {
            clearTimeout(themeLongPressTimer.current);
            themeLongPressTimer.current = null;
        }
    };

    const handleThemeClick = () => {
        // If the long-press already fired, don't also cycle the theme
        if (themeLongPressFired.current) {
            themeLongPressFired.current = false;
            return;
        }
        handleThemeCycle();
    };

    const toggleUserMenu = (e: React.MouseEvent) => {
        e.stopPropagation();
        setUserMenuOpen(prev => !prev);
    };

    const ThemeIcon = () => {
        if (theme === 'light') return <SunIcon className="w-5 h-5 text-slate-500" />;
        if (theme === 'dark') return <MoonIcon className="w-5 h-5 text-slate-500" />;
        return <DesktopComputerIcon className="w-5 h-5 text-slate-500" />;
    };

    if (!currentUser) return null;

    /** Back/forward chrome: MW tokens in Modern, the measured Classic
     *  slate/zinc pair otherwise. Disabled is colour-based, never opacity. */
    const navBtnClass = (enabled: boolean) => isModern
        ? `flex items-center justify-center w-8 h-8 p-0 rounded-mw transition-colors ${enabled ? 'text-mw-fg-muted hover:bg-mw-surface-3 hover:text-mw-fg active:bg-mw-surface-4' : 'text-mw-fg-subtle/60 cursor-not-allowed'}`
        : `flex items-center justify-center w-9 h-9 p-0 rounded-lg transition-colors ${enabled ? 'hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 active:bg-slate-200 dark:active:bg-zinc-600' : 'text-slate-400 dark:text-zinc-500 cursor-not-allowed'}`;

    /** Pinned-app shortcuts — the former icon rail's useful navigation,
     *  re-homed beside the history controls. Owned by the Modern shell
     *  (WorkspaceChromeContext); null in Classic so nothing renders. */
    const pinnedShortcuts = isModern && chrome && chrome.pinnedApps.length > 0 ? (
        <>
            <span className="mx-1 h-5 w-px bg-mw-line" aria-hidden="true" />
            {chrome.pinnedApps.map((app) => {
                const label = chrome.labelOverrides[app.id] ?? app.label;
                return (
                    <Button
                        key={app.id}
                        variant="bare"
                        iconOnly
                        onClick={() => chrome.onOpenApp(app)}
                        aria-label={`Open ${label}`}
                        title={label}
                        className="h-8 w-8 rounded-mw text-mw-fg-muted transition-colors hover:bg-mw-surface-3 hover:text-mw-fg focus-visible:ring-mw-accent"
                    >
                        {APP_ICONS[app.id]}
                    </Button>
                );
            })}
        </>
    ) : null;

    /** Centre search pill (Stitch): the existing ⌘K command-palette trigger
     *  with its shortcut hint, centred in the Modern bar. Classic keeps the
     *  left-aligned trigger in its right cluster (below). */
    const modernSearch = (
        <div className="hidden lg:flex flex-1 basis-0 items-center justify-center">
            <div className="relative flex w-full max-w-md items-center">
                <SearchIcon className="pointer-events-none absolute left-3 h-4 w-4 text-mw-fg-muted" />
                <button
                    type="button"
                    onClick={toggleCommandPalette}
                    aria-label="Search — open command palette"
                    className="h-8 w-full rounded-full border border-mw-line bg-mw-surface-2 pl-9 pr-12 text-left font-mw-body text-body-md text-mw-fg-muted transition-colors hover:border-mw-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-mw-accent"
                >
                    Search…
                </button>
                <kbd className="pointer-events-none absolute right-3 rounded-sm border border-mw-line bg-mw-surface-3 px-1.5 py-0.5 font-mw-mono text-mono-sm text-mw-fg-muted">⌘K</kbd>
            </div>
        </div>
    );

    return (
        <header data-layoutdbg="app-header" className={isModern
            // MODERN (Stitch): slim 48px horizontal top bar on the MW surface
            // ladder, hairline bottom border, no glass, shellHeader z rung.
            ? `sticky top-0 flex-shrink-0 h-12 flex items-center gap-3 px-3 sm:px-4 border-b border-mw-line bg-mw-surface-1 text-mw-fg ${Z_CLASS.shellHeader}`
            : 'z-40 flex-shrink-0 glass border-b border-slate-200/50 dark:border-zinc-700/50 h-14 md:h-16 flex items-center justify-between px-2 sm:px-4 sticky top-0'}>
            {/* Impersonation Banner — uses isImpersonating (synchronous) rather than
                originalUser (async query) so the banner is always visible during
                impersonation, even if the admin's DB record is still loading or
                has a missing role. */}
            {isImpersonating && (
                <div className="absolute top-full left-0 right-0 bg-yellow-400 text-black text-center py-1 text-xs font-semibold z-50 flex items-center justify-center gap-4 shadow-sm">
                    <span>Viewing as <strong>{displayUserName}</strong> ({currentUser.role}).</span>
                    <button onClick={revertToOriginalUser} className="flex items-center gap-1 underline font-bold hover:text-white">
                        <RevertIcon className="w-3 h-3" /> Return
                    </button>
                </div>
            )}

            <div className={`flex items-center ${isModern ? 'min-w-0 flex-1 basis-0 gap-2' : ''}`}>
                {/* Mobile: back + forward (owner direction 2026-11-29: BOTH
                    nav arrows on phones — forward enables after a back,
                    mirroring the desktop pair; the earlier forward-hidden
                    "dead slot" made the header look like it was missing a
                    control). */}
                <div className="md:hidden flex items-center -ml-1">
                    {/* SPEC COMPLIANCE — Icon Button Hover Centering:
                        strict flex-center container, p-0, explicit w-9 h-9.
                        Previous `touch-target p-2` left the icon off-center
                        inside the 44px min-size box because padding pushed
                        it leftward without a centering flex. */}
                    <button
                        onClick={goBack}
                        disabled={!canGoBack}
                        className={navBtnClass(canGoBack)}
                        aria-label="Go back"
                    >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg>
                    </button>
                    <button
                        onClick={goForward}
                        disabled={!canGoForward}
                        className={navBtnClass(canGoForward)}
                        aria-label="Go forward"
                    >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" /></svg>
                    </button>
                </div>

                {/* The mobile top bar is CLEAN (owner direction
                    2026-11-20): the PracticePro "P" logo is gone from the
                    phone header — "let's just have the clean app". Product
                    identity comes from the features themselves, not a logo
                    tile. Desktop keeps its own chrome below. */}

                <div className="hidden md:flex items-center gap-1">
                    {isModern ? (
                        /* MODERN (HARD REQUIREMENT): the three-line hamburger is
                           NOT rendered. Its slot carries the existing workspace
                           switcher in its compact header variant — the office
                           moniker stays a live control, same Convex mutations —
                           and the four-square App Tray, wired to the ONE
                           launcherState store so aria-expanded is truthful and
                           the trigger closes the real AppLauncher overlay. */
                        <>
                            <WorkspaceSwitcher variant="header" currentUser={currentUser} />
                            <AppTrayLauncher
                                open={launcherOpen}
                                onToggle={() => setLauncherOpenState(!launcherOpen)}
                            />
                        </>
                    ) : (
                        /* CLASSIC keeps its hamburger / sidebar-collapse control. */
                        <button onClick={toggleSidebarRetraction} aria-label="Toggle sidebar" className="flex items-center justify-center w-9 h-9 p-0 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500 transition-colors">
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h7" /></svg>
                        </button>
                    )}
                    {/* PAIR-VISIBILITY FIX: `disabled:opacity-30` rendered the
                        forward arrow at ~30% on white — effectively invisible, so
                        the pair looked like a lone back button. Disabled is now
                        color-based, matching the mobile pair. */}
                    <button onClick={goBack} disabled={!canGoBack} aria-label="Go back" className={navBtnClass(canGoBack)}>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7"></path></svg>
                    </button>
                    <button onClick={goForward} disabled={!canGoForward} aria-label="Go forward" className={navBtnClass(canGoForward)}>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"></path></svg>
                    </button>
                    {pinnedShortcuts}
                </div>
            </div>

            {/* MODERN centre: the global search / command-palette pill. */}
            {isModern && modernSearch}

            <div className={`flex items-center gap-1.5 sm:gap-4 ${isModern ? 'min-w-0 flex-1 basis-0 justify-end' : ''}`}>
                {!isModern && (
                <div className="relative hidden lg:block mr-2">
                    <button
                        onClick={toggleCommandPalette}
                        className="flex items-center w-56 pl-3 pr-2 py-1.5 text-xs bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 border border-transparent rounded-md hover:border-primary-500 transition-all focus:outline-none"
                    >
                        <SearchIcon className="w-3.5 h-3.5 mr-2" />
                        <span className="flex-grow text-left">Search...</span>
                        <kbd className="hidden sm:inline-block px-1.5 text-2xs font-semibold bg-slate-200 dark:bg-zinc-600 rounded">⌘K</kbd>
                    </button>
                </div>
                )}

                {/* V7 (D: mobile reachability): this button was
                    hidden below the sm breakpoint — phones (<640px) had NO
                    search entry point at all (FullScreenSearch existed but
                    nothing opened it). It now shows on every width below
                    lg, where the ⌘K command palette button takes over. */}
                <div className="relative block lg:hidden">
                    <button onClick={() => setMobileSearchOpen(true)} aria-label="Search" className="flex items-center justify-center w-9 h-9 p-0 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500 transition-colors">
                        <SearchIcon className="w-5 h-5" />
                    </button>
                </div>

                {/* QUICK CAPTURE (owner addendum 2026-11-18): a prominent,
                    always-visible mic button in the top navigation bar —
                    "jump straight into recording in 1 tap from anywhere".
                    Opens the ALOA panel directly in Quick Capture mode
                    (voice, dictation and AI share one unified home).
                    Built on the ui/Button primitive (ADR-0004) with the
                    'bare' variant for the one-off emerald look.
                    MOBILE AUDIT (2026-11-28): DESKTOP-ONLY now. Phones had
                    THREE voice doors (this mic, the Home card, the ALOA
                    FAB) — the mic duplicated the FAB's long-press Vox
                    shortcut on every screen, and together with the search,
                    status, theme, bell and account controls it squeezed the
                    account avatar off the right edge of a 360px viewport.
                    Mobile keeps ONE door: the ALOA FAB (tap = ALOA,
                    press-and-hold = ALOA Vox + auto-record).
                    VOX ENTITLEMENT (owner spec 2026-11-20; Pro-target since
                    2026-11-23): Free- and Growth-tier users still see the
                    mic (discoverability) with a subtle lock dot — tapping it
                    opens Vox, where the upgrade card explains what they get
                    on Pro. */}
                {/* PRODUCT BOUNDARY (Atrium isolation): the mic opens ALOA Vox
                    (legal voice capture). Pure Atrium workspaces get no mic —
                    their single assistant door is the ARIA FAB. Vega and
                    Komplete are unchanged. */}
                {!isProperty && (
                <div className="relative hidden md:flex">
                    <Button
                        variant="bare"
                        size="md"
                        iconOnly
                        icon={MicrophoneIcon}
                        aria-label="ALOA Vox — start recording"
                        title="ALOA Vox — dictate a note, task or question"
                        className="rounded-lg bg-primary-600 text-white hover:bg-primary-700 active:bg-primary-800 transition-colors shadow-sm"
                        onClick={() => {
                            hapticLight();
                            openAloaCapture();
                        }}
                    />
                    {!voxEnabled && (
                        <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-white border-2 border-primary-600 flex items-center justify-center" aria-hidden>
                            <LockClosedIcon className="w-1.5 h-1.5 text-primary-600" />
                        </span>
                    )}
                </div>
                )}

                {/* R61 — the demo Vega|Atrium product switcher is RETIRED.
                    Owner direction: it made no sense in the workspace captures
                    ("this is not how the app is even for komplete on the dash")
                    — a real firm never sees a product toggle in its own
                    header. The demo product is chosen where it belongs: at
                    login/session-restore time via the
                    practicepro_demo_product session key. */}

                {/* DB Connection Status */}
                <ConnectionStatus />

                <button
                    onClick={handleThemeClick}
                    onContextMenu={(e) => {
                        // Right-click also opens the full theme picker (desktop equivalent of long-press)
                        e.preventDefault();
                        navigateTo('settings', null, { settingsTargetId: 'theme-preference' });
                    }}
                    onTouchStart={handleThemeTouchStart}
                    onTouchEnd={handleThemeTouchEnd}
                    onTouchMove={handleThemeTouchEnd}
                    onMouseDown={handleThemeTouchStart}
                    onMouseUp={handleThemeTouchEnd}
                    onMouseLeave={handleThemeTouchEnd}
                    className="flex items-center justify-center w-9 h-9 p-0 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500 select-none transition-colors"
                    title="Click to cycle (System → Light → Dark). Long-press or right-click for full theme picker."
                    aria-label="Theme toggle — long-press for more options"
                >
                    <ThemeIcon />
                </button>

                <div className="relative" ref={notificationsRef}>
                    <button onClick={() => setNotificationsOpen(!isNotificationsOpen)} aria-label="Notifications" className="relative flex items-center justify-center w-9 h-9 p-0 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500 transition-colors">
                        <BellIcon className="w-5 h-5" />
                        {(unreadCount > 0 || appUnread > 0) && <span className="absolute top-1 right-1 w-2 h-2 bg-red-500 rounded-full border-2 border-white dark:border-zinc-800 animate-pulse"></span>}
                    </button>
                    {isNotificationsOpen && (
                        <div className={`fixed top-16 right-4 w-96 max-w-[calc(100vw-2rem)] max-h-[calc(100vh-4rem)] flex flex-col bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-2xl shadow-2xl ${Z_CLASS.systemAlert} overflow-hidden animate-fade-in-up`}>
                            <div className="p-4 border-b border-slate-100 dark:border-zinc-700 flex justify-between items-center bg-slate-50/50 dark:bg-zinc-900/50 backdrop-blur-sm">
                                <div className="flex items-center gap-2">
                                    <h3 className="font-bold text-sm text-slate-800 dark:text-white">Notifications</h3>
                                    {(unreadCount > 0 || appUnread > 0) && <span className="bg-red-100 text-red-600 text-2xs font-bold px-1.5 py-0.5 rounded-full">{unreadCount + appUnread} new</span>}
                                </div>
                                <div className="flex gap-3 items-center">
                                    {notifTab === 'platform' && aggregatedNotifications.filter(n => (n as any)._isBroadcast).length > 0 && (
                                        <button onClick={() => handleMarkNotificationsRead(aggregatedNotifications.filter(n => (n as any)._isBroadcast && !n.isRead).map(n => String(n._id || n.id || '')))} className="text-2xs font-bold text-primary-600 hover:underline">Mark all read</button>
                                    )}
                                    {notifTab === 'platform' && appUnread > 0 && (
                                        <button onClick={() => markAllAppNotifsRead({ userId: currentUser.id, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) })} className="text-2xs font-bold text-emerald-600 hover:underline">Clear system alerts</button>
                                    )}
                                    {notifTab === 'firm' && aggregatedNotifications.filter(n => !(n as any)._isBroadcast).length > 0 && (
                                        <button onClick={() => handleMarkNotificationsRead(aggregatedNotifications.filter(n => !(n as any)._isBroadcast && !n.isRead).map(n => String(n._id || n.id || '')))} className="text-2xs font-bold text-primary-600 hover:underline">Mark all read</button>
                                    )}
                                    {/* CLEAR ALL — hoisted to the header (2026-09-14). It used
                                        to live ONLY in the footer below the (unbounded) list:
                                        with dozens of messages the user could never scroll far
                                        enough to reach it ("i could not get to the bottom of the
                                        page"). The footer copy stays as a convenience; this one
                                        is permanently visible. */}
                                    {aggregatedNotifications.length > 0 && (
                                        <button
                                            onClick={handleClearAllNotifications}
                                            className="text-2xs font-bold text-slate-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400 transition-colors"
                                            title="Delete all notifications (both tabs)"
                                        >
                                            Clear all
                                        </button>
                                    )}
                                    <button onClick={() => setNotificationsOpen(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300">
                                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                    </button>
                                </div>
                            </div>

                            {/* Tab switcher — Firm | Platform (owner brief
                                2026-11-25: Firm first + default, short labels;
                                System merged into Platform). */}
                            <div className="flex border-b border-slate-100 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900">
                                <button
                                    onClick={() => setNotifTab('firm')}
                                    className={`flex-1 py-3 text-xs font-bold transition-colors flex items-center justify-center gap-1.5 border-b-2 ${
                                        notifTab === 'firm'
                                            ? 'text-primary-600 dark:text-primary-400 border-primary-500'
                                            : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 border-transparent'
                                    }`}
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                                    </svg>
                                    Firm
                                    {aggregatedNotifications.filter(n => !(n as any)._isBroadcast && !n.isRead).length > 0 && (
                                        <span className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0" />
                                    )}
                                </button>
                                <button
                                    onClick={() => setNotifTab('platform')}
                                    className={`flex-1 py-3 text-xs font-bold transition-colors flex items-center justify-center gap-1.5 border-b-2 ${
                                        notifTab === 'platform'
                                            ? 'text-primary-600 dark:text-primary-400 border-primary-500'
                                            : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 border-transparent'
                                    }`}
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M10.34 15.84a3 3 0 100-5.68 3 3 0 000 5.68zM7.51 7.34a6 6 0 018.98 0M4.66 4.49a10 10 0 0114.69 0M2.81 1.64a15 15 0 0118.38 0" />
                                    </svg>
                                    Platform
                                    {aggregatedNotifications.filter(n => (n as any)._isBroadcast && !n.isRead).length > 0 && (
                                        <span className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0" />
                                    )}
                                </button>
                            </div>

                            <div className="flex-1 overflow-y-auto custom-scrollbar">
                                {(() => {
                                    // ─── Platform / Firm tabs (existing notification logic) ───────
                                    // STRICT SURFACE ISOLATION: never render Aloa X platform ops alerts inside
                                    // tenant workspaces (Vega, Atrium, Komplete).
                                    const tenantVisibleNotifications = aggregatedNotifications.filter(n => {
                                        const t = String((n as any).type || '');
                                        const v = String((n as any).link?.view || '');
                                        return !t.startsWith('alox_') && t !== 'founder_login' && v !== 'aloax';
                                    });
                                    // Filter notifications by the selected tab
                                    const tabNotifications = notifTab === 'platform'
                                        ? tenantVisibleNotifications.filter(n => (n as any)._isBroadcast)
                                        : tenantVisibleNotifications.filter(n => !(n as any)._isBroadcast);

                                    // Platform tab also shows app/system notifications (APK updates etc.)
                                    const showAppNotifs = notifTab === 'platform' && appNotifications && appNotifications.length > 0;

                                    if (tabNotifications.length === 0 && !showAppNotifs) {
                                        return (
                                            <div className="py-12 flex flex-col items-center justify-center text-slate-400">
                                                <BellIcon className="w-12 h-12 mb-3 opacity-20" />
                                                <p className="text-sm">
                                                    {notifTab === 'platform'
                                                        ? 'No platform notices yet'
                                                        : 'No firm notices yet'}
                                                </p>
                                                <p className="text-2xs mt-1 text-slate-400">
                                                    {notifTab === 'platform'
                                                        ? 'Announcements from PracticePro appear here'
                                                        : 'Client/tenant messages appear here'}
                                                </p>
                                            </div>
                                        );
                                    }

                                    return (
                                        <div className="divide-y divide-slate-100 dark:divide-zinc-700">
                                            {/* App/system notifications (APK updates etc.) — shown at top of Platform tab */}
                                            {showAppNotifs && appNotifications.map((notif: any) => (
                                                <button
                                                    key={notif._id}
                                                    onClick={() => handleAppNotifClick(notif)}
                                                    className={`w-full text-left p-4 hover:bg-slate-50 dark:hover:bg-zinc-700/50 flex gap-4 transition-colors ${!notif.isRead ? 'bg-emerald-50/30 dark:bg-emerald-900/10' : ''}`}
                                                >
                                                    <div className="mt-1 flex-shrink-0">
                                                        <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
                                                            notif.priority === 'high' ? 'bg-red-100 dark:bg-red-900/30' : 'bg-emerald-100 dark:bg-emerald-900/30'
                                                        }`}>
                                                            <svg className={`w-4 h-4 ${notif.priority === 'high' ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 01-1.043 3.296 3.745 3.745 0 01-3.296 1.043A3.745 3.745 0 0112 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 01-3.296-1.043 3.745 3.745 0 01-1.043-3.296A3.745 3.745 0 013 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 011.043-3.296 3.746 3.746 0 013.296-1.043A3.746 3.746 0 0112 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 013.296 1.043 3.746 3.746 0 011.043 3.296A3.745 3.745 0 0121 12z" />
                                                            </svg>
                                                        </div>
                                                    </div>
                                                    <div className="flex-grow">
                                                        <p className={`text-sm leading-snug mb-1 ${!notif.isRead ? 'font-bold text-slate-900 dark:text-white' : 'text-slate-600 dark:text-zinc-300'}`}>
                                                            {notif.title}
                                                        </p>
                                                        <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2">
                                                            {notif.body}
                                                        </p>
                                                        {notif.actionType === 'apk_download' && notif.actionUrl && (
                                                            <div className="mt-2 inline-flex items-center gap-1 px-2 py-1 bg-emerald-600 text-white text-2xs font-bold rounded-lg">
                                                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                                                                </svg>
                                                                Download Update
                                                            </div>
                                                        )}
                                                        <p className="text-2xs font-medium text-slate-400 mt-1">
                                                            {new Date(notif.createdAt).toLocaleString()}
                                                        </p>
                                                    </div>
                                                </button>
                                            ))}
                                            {tabNotifications.map((notification: any) => {
                                                const style = getNotificationStyle(notification.type);
                                                return (
                                                    <div
                                                        key={notification.id}
                                                        className={`group relative p-4 hover:bg-slate-50 dark:hover:bg-zinc-700/50 flex gap-4 transition-colors ${!notification.isRead ? 'bg-primary-50/30 dark:bg-primary-900/10' : ''}`}
                                                    >
                                                        <div className="mt-1 flex-shrink-0">{style.icon}</div>
                                                        <div className="flex-grow min-w-0 flex flex-col">
                                                        <div
                                                            className="cursor-pointer"
                                                            onClick={() => {
                                                                if (notification.link) {
                                                                    navigateTo(notification.link.view, notification.link.id, notification.link.context);
                                                                }
                                                                setNotificationsOpen(false);
                                                                if (!notification.isRead) handleMarkNotificationsRead([String(notification._id || notification.id || '')]);
                                                            }}
                                                        >
                                                            <p className={`text-sm leading-snug mb-1 ${!notification.isRead ? 'font-bold text-slate-900 dark:text-white' : 'text-slate-600 dark:text-zinc-300'}`}>
                                                                {notification.title ? `${notification.title}: ` : ''}{notification.message}
                                                            </p>
                                                            <p className="text-2xs font-medium text-slate-400">{timeAgo(notification.timestampStr)}</p>
                                                        </div>
                                                        {/* ── QUICK ACTIONS (reminders) ──────────────────────────
                                                            Reminder notifications (type 'event_reminder', created by
                                                            useReminderEngine) carry quick actions so a one-off reminder
                                                            is never silently missed: Open the item, Snooze it back into
                                                            the queue, or Mark done / dismiss it. */}
                                                        {String(notification.type || '') === 'event_reminder' && (
                                                            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                                                                <Button
                                                                    variant="bare"
                                                                    onClick={(e) => { e.stopPropagation(); if (notification.link) { navigateTo(notification.link.view, notification.link.id, notification.link.context); setNotificationsOpen(false); if (!notification.isRead) handleMarkNotificationsRead([String(notification._id || notification.id || '')]); } }}
                                                                    className="px-2 py-1 text-2xs font-bold rounded-md bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-900/50 transition-colors"
                                                                >
                                                                    Open
                                                                </Button>
                                                                <Button
                                                                    variant="bare"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        snoozeReminder({
                                                                            minutes: defaultSnoozeMinutes,
                                                                            title: notification.title || 'Reminder',
                                                                            message: notification.message,
                                                                            link: notification.link,
                                                                            occurrenceKey: notification.link?.context?.occurrenceKey,
                                                                        });
                                                                        actions.handleDismissNotification(String(notification._id || notification.id || ''));
                                                                        hapticLight();
                                                                        addToast(`Snoozed for ${defaultSnoozeMinutes} minutes.`, { type: 'info' });
                                                                    }}
                                                                    className="px-2 py-1 text-2xs font-bold rounded-md bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors"
                                                                >
                                                                    Snooze {defaultSnoozeMinutes}m
                                                                </Button>
                                                                <Button
                                                                    variant="bare"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        snoozeReminder({
                                                                            minutes: 60,
                                                                            title: notification.title || 'Reminder',
                                                                            message: notification.message,
                                                                            link: notification.link,
                                                                            occurrenceKey: notification.link?.context?.occurrenceKey,
                                                                        });
                                                                        actions.handleDismissNotification(String(notification._id || notification.id || ''));
                                                                        hapticLight();
                                                                        addToast('Snoozed for 1 hour.', { type: 'info' });
                                                                    }}
                                                                    className="px-2 py-1 text-2xs font-bold rounded-md bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors"
                                                                >
                                                                    1h
                                                                </Button>
                                                                <Button
                                                                    variant="bare"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        if (!notification.isRead) handleMarkNotificationsRead([String(notification._id || notification.id || '')]);
                                                                        actions.handleDismissNotification(String(notification._id || notification.id || ''));
                                                                        hapticLight();
                                                                        addToast('Marked done.', { type: 'success' });
                                                                    }}
                                                                    className="px-2 py-1 text-2xs font-bold rounded-md bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
                                                                >
                                                                    Done
                                                                </Button>
                                                            </div>
                                                        )}
                                                        </div>
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                // FIX: Virtual notifications (client messages, tenant messages)
                                                                // don't have a real notification table row — their id is a
                                                                // ChatMessage ID or AtriumInbound ID. Calling
                                                                // handleDismissNotification on them silently no-ops because
                                                                // the deleteItem mutation can't find them in the notifications
                                                                // table. For virtual notifications, we mark the underlying
                                                                // message as read instead. For real notifications, we delete.
                                                                const notifId = String(notification._id || notification.id || '');
                                                                const isVirtual = !(notification as any)._id && (
                                                                    (notification as any).type === 'message' ||
                                                                    // Virtual notifications from unreadClientMessages have id = m.id (ChatMessage ID)
                                                                    // Virtual notifications from unreadTenantMessages have id = m._id (AtriumInbound ID)
                                                                    // They don't have a _id field (only real notifications do)
                                                                    !notification._id
                                                                );
                                                                if (isVirtual && notification.link?.context) {
                                                                    // For tenant messages, mark as read via the inbox
                                                                    if (notification.link.context.selectedInboxId) {
                                                                        // This will be handled when the user navigates to the message
                                                                        // For now, just remove it from the local state
                                                                        actions.handleDismissNotification(notifId);
                                                                    } else {
                                                                        actions.handleDismissNotification(notifId);
                                                                    }
                                                                } else {
                                                                    actions.handleDismissNotification(notifId);
                                                                }
                                                            }}
                                                            className="absolute top-2 right-2 p-1.5 text-slate-400 hover:text-red-500 rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-600 transition-all"
                                                            title="Delete"
                                                        >
                                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    );
                                })()}
                            </div>
                            {aggregatedNotifications.length > 0 && (
                                <div className="p-2 border-t border-slate-100 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-center">
                                    <button onClick={handleClearAllNotifications} className="text-xs font-bold text-slate-500 hover:text-red-600 transition-colors py-1">Clear all notifications</button>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Active Peers Display - MOVED HERE.
                    ANDROID HEADER GUARD (owner brief 2026-11-24): the strip is
                    a min-w-0 + overflow-hidden flex slot so it can never push
                    the user menu or search off the narrow mobile viewport;
                    the moniker + "+N" chip inside are shrink-0. */}
                <div className="flex items-center min-w-0 overflow-hidden px-1">
                    <PresenceAvatars activePeers={activePeers} currentUser={currentUser} />
                </div>

                {/* ACCOUNT TRIGGER (2026-11-28 mobile audit): shrink-0 — the
                    avatar and its dropdown are the one control that must
                    NEVER be clipped off the right edge (settings + sign-out
                    live here). The PresenceAvatars strip above is the
                    min-w-0/overflow-hidden shock absorber; this block is
                    rigid. */}
                <div className="relative flex items-center gap-2 sm:gap-3 pl-2 sm:pl-3 ml-1 border-l border-slate-200 dark:border-zinc-700 shrink-0" ref={userMenuRef}>
                    <div className="hidden lg:block text-right">
                        <p className="text-xs font-bold text-slate-700 dark:text-slate-200">{displayUserName}</p>
                        <p className="text-2xs text-slate-500 dark:text-zinc-500 uppercase">{currentUser.role}</p>
                    </div>
                    <button
                        ref={accountMenuTriggerRef}
                        onClick={toggleUserMenu}
                        className="relative focus:outline-none touch-target rounded-full"
                        aria-label="User menu"
                        aria-haspopup="menu"
                        aria-expanded={isUserMenuOpen}
                    >
                        <div className={`h-8 w-8 rounded-full flex items-center justify-center text-white font-bold text-xs shadow-sm ${getUserColor(displayUserName)} ring-2 ring-transparent hover:ring-slate-200 dark:hover:ring-zinc-600 transition-all`}>
                            {getInitials(displayUserName)}
                        </div>
                    </button>

                    {/* Account menu — ui/Menu primitive (CHUNK 5) */}
                    <Menu
                        anchorRef={accountMenuTriggerRef}
                        open={isUserMenuOpen}
                        onClose={() => setUserMenuOpen(false)}
                        align="end"
                        minWidth={220}
                        maxWidth={280}
                        ariaLabel="Account menu"
                    >
                        {/* CRO AUDIT FIX — all menu items carry matching 16px icons
                            for visual consistency. */}
                        <MenuItem
                            icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" /></svg>}
                            onClick={() => { navigateTo('settings', null, { settingsTargetId: 'my-profile' }); setUserMenuOpen(false); }}
                        >
                            My Profile
                        </MenuItem>
                        <MenuItem
                            icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" /></svg>}
                            onClick={() => {
                                setMode(mode === 'modern' ? 'classic' : 'modern');
                                setUserMenuOpen(false);
                            }}
                        >
                            {mode === 'modern' ? 'Switch to Classic workspace' : 'Switch to Modern workspace'}
                        </MenuItem>
                        <MenuItem
                            icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 010 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.241.437-.613.43-.992a7.723 7.723 0 010-.255c.007-.378-.138-.75-.43-.991l-1.004-.827a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>}
                            onClick={() => { navigateTo('settings'); setUserMenuOpen(false); }}
                        >
                            Settings
                        </MenuItem>
                        {currentUser.email === 'demo@demo.invalid' ? (
                            <MenuItem
                                icon={<svg fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" /></svg>}
                                onClick={() => { openModal('signup'); setUserMenuOpen(false); }}
                                className="text-primary-600 dark:text-primary-400 font-bold"
                            >
                                Sign Up (Exit Demo)
                            </MenuItem>
                        ) : (
                            <MenuItem
                                icon={<LockClosedIcon />}
                                onClick={() => { setIsSessionLocked(true); setUserMenuOpen(false); }}
                            >
                                Lock Workspace
                            </MenuItem>
                        )}
                        <MenuSeparator />
                        <MenuItem
                            icon={<LogoutIcon />}
                            danger
                            onClick={() => {
                                // Sign out directly — no browser confirm dialog.
                                // The user menu already provides context (Sign Out button).
                                logout();
                                setUserMenuOpen(false);
                            }}
                        >
                            {currentUser.email === 'demo@demo.invalid' ? 'Exit Demo' : 'Sign out'}
                        </MenuItem>
                    </Menu>
                </div>
            </div>
        </header>
    );
});

export default Header;
