
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { ChatConversation, ChatMessage, User, ModalType, View } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useMatterState } from '../contexts/MatterContext';
import { useCoreState } from '../contexts/CoreContext';
import { useDataActions } from '../contexts/DataContext';
import { useUI } from '../contexts/UIContext';
import { PaperClipIcon, SendIcon, TrashIcon, DocumentIcon, ChevronRightIcon, ClockIcon, CheckIcon, DownloadIcon, PlusIcon, BellIcon, SparklesIcon } from '../constants';
import { getUserColor, getInitials, timeAgo } from '../utils/colorUtils';
import { useQuery, useMutation, useConvex } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { parseAloaMarkdown } from '../utils/markdownUtils';
import { surfaceUploadError } from '../utils/convexUpload';
import { useProduct } from '../contexts/ProductContext';
import { ComposeModal, ComposeModalPrefill } from './atrium/ComposeModal';
import TeamMessageModal from './modals/TeamMessageModal';
// SIMPLIFY FIX: dead AtriumInbox import removed — the WhatsApp & Email tab
// was merged into Conversations (inbox) in a prior session.
import { NoticeBoardTab, ScheduledTab, OutboxTab } from './messaging';
import { SectionErrorBoundary } from './ui/SectionErrorBoundary';
import { MessageThread } from './messaging/MessageThread';
import { AUTOMATION_WORKFLOW_LABELS } from '../utils/messageTypes';
import {
    InboxSection,
    ClientThreadTag,
    mapLegacyInboxType,
    deriveClientThreadTag,
    CLIENT_THREAD_TAG_STYLES,
    normalizeChatMessage,
    normalizePortalMessage,
    sortUnifiedMessages,
    pickLatestMessage,
} from '../messaging/model';
import {
    INBOX_SECTION_IDS,
    getSmartDefaultOpenSection,
    loadPersistedCollapsed,
    persistCollapsed,
} from '../messaging/sections';
import type { InboxSectionId } from '../messaging/sections';
import { ListItemSkeleton } from './ui/Skeleton';
import { useConfirm } from './ui/ConfirmDialog';
import { Button } from './ui/Button';
// §9.2 (post-polish round 2026-12-16): the ticket status/assignment controls
// moved off the bulky inline <select> row into a clean `...` action menu.
import { Menu, MenuItem, MenuLabel, MenuSeparator } from './ui/Menu';
import { AutoExpandingChatInput } from './ui/AutoExpandingChatInput';
import { useStreamingVox } from '../hooks/useStreamingVox';
import { VoxTrigger } from './vox/VoxTrigger';
import { InlineTicketReply } from './messaging/InlineTicketReply';
import { ChatMessageBubble } from './ui/ChatMessageBubble';

// --- Icons (If not in constants) ---
const DotsVerticalIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
    </svg>
);

const ExclamationIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" className={className} viewBox="0 0 20 20" fill="currentColor">
        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
    </svg>
);

const ImageIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
);

const PdfIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
);

// ── Tab type for the unified messaging hub ──────────────────────────────
// 'inbox'     = Conversations (portal chat with clients/residents + team DMs)
// 'notices'   = Notice Board (property only)
// 'scheduled' = Scheduled messages (queued for future send)
// 'outbox'   = Sent-messages history — every email/WhatsApp/portal/in-app
//              send with delivery status + failure reason (the "Sent"
//              folder users expect from an email service)
// SIMPLIFY FIX: 'communications' removed — inbound WhatsApp/Email threads now
// render inside Conversations.
// SIMPLIFY FIX: 'team' removed — the standalone Team tab duplicated the
// inbox's "Team DMs" section + thread 1:1; team chat lives inside
// Conversations ("New team message" button on that section).
type MessagingTab = 'inbox' | 'notices' | 'scheduled' | 'outbox';

// ── Channel label helpers (shared with AtriumInbox) ────────────────────
const CHANNEL_COLORS: Record<string, string> = {
    whatsapp: 'text-green-500 bg-green-100 dark:text-green-400 dark:bg-green-900/30',
    email: 'text-blue-500 bg-blue-100 dark:text-blue-400 dark:bg-blue-900/30',
    portal: 'text-emerald-500 bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-900/30',
    sms: 'text-purple-500 bg-purple-100 dark:text-purple-400 dark:bg-purple-900/30',
};

const CHANNEL_LABELS: Record<string, string> = {
    whatsapp: 'WhatsApp',
    email: 'Email',
    sms: 'SMS',
    portal: 'Portal',
};

// ── Conversation tagging (collapsed union) ────────────────────────────────
// The old ConversationType union ('maintenance' | 'service_request' | 'portal'
// | 'admin_reply' | 'team') was DERIVED BY SNIFFING MESSAGE-PREVIEW PREFIXES
// (T:/R:/A: prefixes) — the "type" changed whenever the last message changed
// and rows were mislabelled. It is replaced by deriveClientThreadTag() from
// src/messaging/model.ts, which reads STORED FIELDS (linkedTicketId /
// linkedRequestId / lastMessageBy) with the shared CLIENT_THREAD_TAG_STYLES.
// 'team' was never a client-thread tag — team rows live in their own inbox
// section and are visually identified by their own styling.

function getRoleLabel(conv: any): string {
    const role: string = conv?.participantRole || '';
    if (role === 'Client') return 'Client';
    if (role === 'Tenant') return 'Resident';
    return ''; // Return empty string instead of 'Portal User' to avoid
               // duplicate label with the 'Portal' type badge. The type
               // badge already says 'Portal' — showing 'Portal User' next
               // to it is redundant and confusing.
}

// ══════════════════════════════════════════════════════════════════════════
// ChatWindow — DELETED (was dead code: defined here but never rendered;
// the inbox renders its own team thread below). The team thread now uses
// the shared MessageThread component like every other conversation kind.
// ══════════════════════════════════════════════════════════════════════════


// ─── MessageContent — progressive disclosure for long message text ──────
// Truncates after 4 lines / 280 chars, shows "See More" to expand inline.
// Uses line-clamp-4 (CSS) + overflow hidden to prevent layout jump.
// The expand/collapse is purely visual — no scroll position reset.
const MessageContent: React.FC<{ content: string; isAdmin: boolean }> = ({ content, isAdmin }) => {
    const [expanded, setExpanded] = React.useState(false);
    const isLong = content.length > 280 || content.split('\n').length > 4;
    return (
        <>
            <p
                className={`text-sm leading-relaxed whitespace-pre-wrap ${isAdmin ? '' : 'text-slate-700 dark:text-slate-300'} ${isLong && !expanded ? 'line-clamp-4' : ''}`}
            >
                {content}
            </p>
            {isLong && (
                <button
                    onClick={() => setExpanded(!expanded)}
                    className={`text-2xs font-bold mt-0.5 transition-colors ${isAdmin ? 'text-primary-200 hover:text-primary-100' : 'text-primary-600 hover:text-primary-500'}`}
                >
                    {expanded ? '▲ Show less' : '▼ See more'}
                </button>
            )}
        </>
    );
};

// ══════════════════════════════════════════════════════════════════════════
// ─── Slack-style collapsible section header ──────────────────────────────────
// Renders a category header with icon, label, unread count badge, and a
// chevron that rotates when collapsed. Clicking toggles the section.
const SectionHeader: React.FC<{
    icon: React.ReactNode;
    label: string;
    count?: number;
    unreadCount?: number;
    isCollapsed: boolean;
    onToggle: () => void;
    accentColor?: string;
}> = ({ icon, label, count, unreadCount, isCollapsed, onToggle, accentColor = 'text-slate-500' }) => (
    <div className="w-full flex items-center gap-2 px-3 py-2 bg-slate-50 dark:bg-zinc-800/50 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors border-b border-slate-100 dark:border-zinc-800 group">
        <button
            onClick={onToggle}
            className="flex items-center gap-2 flex-1 min-w-0 text-left"
        >
            <svg className={`w-3 h-3 text-slate-400 transition-transform flex-shrink-0 ${isCollapsed ? '' : 'rotate-90'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
            <span className={`flex-shrink-0 ${accentColor}`}>{icon}</span>
            <span className="text-xs font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider flex-1 text-left">
                {label}
            </span>
        </button>
        {unreadCount !== undefined && unreadCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-red-500 text-white text-2xs font-bold flex-shrink-0">
                {unreadCount > 99 ? '99+' : unreadCount}
            </span>
        )}
        {count !== undefined && count > 0 && (
            <span className="text-2xs text-slate-400 font-medium flex-shrink-0">
                {count}
            </span>
        )}
    </div>
);

// ══════════════════════════════════════════════════════════════════════════
// TicketActionsMenu — §9.2 (post-polish round 2026-12-16): ONE compact `...`
// control owning the ticket's status transitions and assignment, replacing
// the old bulky inline <select> row. The status reads as a small pill
// (Received / In Progress / Addressed / Closed, plus the assignee when set);
// the menu carries the logical transitions — forward-only by convention but
// every state stays reachable — and the assignee list.
// ══════════════════════════════════════════════════════════════════════════
const TICKET_STATUS_FLOW: { value: 'open' | 'in_progress' | 'resolved' | 'closed'; label: string; dot: string }[] = [
    { value: 'open', label: 'Received', dot: 'bg-amber-400' },
    { value: 'in_progress', label: 'In Progress', dot: 'bg-blue-500' },
    { value: 'resolved', label: 'Addressed', dot: 'bg-emerald-500' },
    { value: 'closed', label: 'Closed', dot: 'bg-slate-400' },
];

const TicketActionsMenu: React.FC<{
    status: string;
    assignedTo?: string;
    assignees: { id: string; name: string }[];
    isMe: boolean;
    onStatus: (status: 'open' | 'in_progress' | 'resolved' | 'closed') => void;
    onAssign: (userId: string, userName: string) => void;
}> = ({ status, assignedTo, assignees, isMe, onStatus, onAssign }) => {
    const [open, setOpen] = useState(false);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    const current = TICKET_STATUS_FLOW.find(s => s.value === status) || TICKET_STATUS_FLOW[0];
    const assigneeName = assignedTo
        ? (assignees.find(a => a.id === assignedTo)?.name || 'Assigned')
        : null;
    return (
        <div className="inline-flex items-center gap-1.5 min-w-0">
            {/* Status pill — read-only; the … menu does the changing */}
            <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-bold whitespace-nowrap ${
                    isMe
                        ? 'bg-primary-500/20 text-primary-100 border border-primary-400/50'
                        : 'bg-slate-100 dark:bg-zinc-700/70 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-600'
                }`}
                title={assigneeName ? `Assigned to ${assigneeName}` : 'Not assigned yet'}
            >
                <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${current.dot}`} aria-hidden="true" />
                {current.label}
                {assigneeName && <span className="opacity-60">· {assigneeName}</span>}
            </span>
            <button
                type="button"
                ref={triggerRef}
                onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
                className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors ${
                    isMe
                        ? 'text-primary-200 hover:bg-primary-500/30'
                        : 'text-slate-400 hover:text-slate-600 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-700'
                } ${open ? 'bg-slate-100 dark:bg-zinc-700' : ''}`}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label="Ticket actions — status and assignment"
                title="Ticket actions"
            >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
                </svg>
            </button>
            <Menu anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} align={isMe ? 'end' : 'start'} minWidth={230} maxWidth={300} ariaLabel="Ticket actions">
                <MenuLabel>Status</MenuLabel>
                {TICKET_STATUS_FLOW.map(s => (
                    <MenuItem
                        key={s.value}
                        icon={<span className={`w-2 h-2 rounded-full ${s.dot}`} aria-hidden="true" />}
                        active={s.value === status}
                        disabled={s.value === status}
                        onClick={() => { setOpen(false); if (s.value !== status) onStatus(s.value); }}
                    >
                        {s.label}
                    </MenuItem>
                ))}
                <MenuSeparator />
                <MenuLabel>Assign to</MenuLabel>
                {assignees.length === 0 ? (
                    <MenuLabel>No team members available</MenuLabel>
                ) : assignees.map(member => (
                    <MenuItem
                        key={member.id}
                        active={member.id === assignedTo}
                        disabled={member.id === assignedTo}
                        onClick={() => { setOpen(false); onAssign(member.id, member.name); }}
                    >
                        {member.name}
                    </MenuItem>
                ))}
            </Menu>
        </div>
    );
};

// ══════════════════════════════════════════════════════════════════════════
// Unified MessagesView — Conversations / Notices / Scheduled
// ══════════════════════════════════════════════════════════════════════════
const MessagesView: React.FC = () => {
    const { coreState, isDataLoaded } = useCoreState();
    const { matterState } = useMatterState();
    const { currentUser, bearerToken } = useAuth();
    const { handleMarkNotificationsRead, handleEditMessage, handleDeleteMessage, handleDeleteChat } = useDataActions();
    const { openModal, closeModal, navigateTo, currentHistoryEntry, addToast, activePeers } = useUI();
    const { isProperty, isLegal, isUnified, hasPropertyFeatures } = useProduct();

    // Helper: check if a peer is online from the rich activePeers data.
    // activePeers is now an array of { userId, updatedAt, isOnline } objects.
    // Falls back to string comparison for backward compat.
    const isPeerOnline = (userId: string): boolean => {
        if (!activePeers || !userId) return false;
        const uid = String(userId);
        return activePeers.some((p: any) => {
            if (typeof p === 'string') return p === uid;
            return String(p.userId) === uid && p.isOnline;
        });
    };

    // Helper: get last-seen timestamp for a peer
    const getPeerLastSeen = (userId: string): number => {
        if (!activePeers || !userId) return 0;
        const uid = String(userId);
        for (const p of activePeers as any[]) {
            if (typeof p === 'string') { if (p === uid) return Date.now(); }
            else if (String(p.userId) === uid) return p.updatedAt || 0;
        }
        return 0;
    };
    const { confirm, ConfirmDialog } = useConfirm();

    // NOTE: Do NOT early-return before hooks (Rules of Hooks violation).
    // Previously this had `if (!currentUser) return null;` BEFORE 15+ useQuery/
    // useState/useEffect calls. When currentUser transitioned from non-null to
    // null (logout), React threw "Rendered fewer hooks than expected" and
    // crashed the entire messaging view. Now all hooks run unconditionally,
    // and the guard is applied in the render body below.

    // Demo sessions (DEV demo mode) have no verified bearer — server-authed
    // queries would throw Unauthenticated and trip the error boundary.
    // Defined BEFORE the first such query (getChatMessages) so every
    // server-authed query below can gate on it.
    const mvIsDemo = currentUser?.email === 'demo@demo.invalid';

    const conversations = coreState.chatConversations || [];
    const users = coreState.users || [];
    const firmId = coreState.firmDetails?.id || currentUser?.firmId || '';

    // Load chat messages from Convex (getFirmData returns chatMessages: [])
    // This is the REAL data source — without this, messages disappear on refresh
    const chatMessagesResult = useQuery(api.myFunctions.getChatMessages,
        // V1-D: the server now requires a verified session (strict identity) —
        // forward the bearer with the firm-scoped read.
        firmId && !mvIsDemo ? { firmId, sessionToken: (bearerToken ?? undefined) || undefined } : 'skip'
    );
    const messages = chatMessagesResult || [];
    const onNavigate = (view: any, id: any, context: any) => navigateTo(view, id, context);

    // ── Tab state — respect initialTab from navigation context (e.g. notification click) ──
    const [activeTab, setActiveTab] = useState<MessagingTab>(() => {
        const hint = currentHistoryEntry.context?.initialTab;
        if (hint === 'inbox') return 'inbox';
        if (hint === 'notices') return 'notices';
        if (hint === 'scheduled') return 'scheduled';
        if (hint === 'outbox') return 'outbox';
        return 'inbox';
    });

    // Also switch tabs when navigating from notifications while already on messaging view
    useEffect(() => {
        const hint = currentHistoryEntry.context?.initialTab;
        if (hint === 'inbox' || hint === 'notices' || hint === 'scheduled' || hint === 'outbox') {
            setActiveTab(hint as MessagingTab);
        }
        // If navigating to inbox with a specific inbound message ID, select it
        if (hint === 'inbox' && currentHistoryEntry.context?.selectedInboxId) {
            setSelectedInboxId(String(currentHistoryEntry.context.selectedInboxId));
            // Also set the inbox section if provided (e.g. 'team' for team chat
            // notifications, 'conversation' for portal threads).
            const legacyType = currentHistoryEntry.context?.selectedInboxType;
            const section = mapLegacyInboxType(legacyType);
            if (section) {
                setSelectedSection(section);
                if (section === 'client_tenant') {
                    setCollapsedSections(prev => {
                        const next = new Set(prev);
                        next.delete('portal_residents');
                        next.delete('portal_clients');
                        return next;
                    });
                    defaultsAppliedRef.current = true;
                } else if (section === 'team') {
                    setCollapsedSections(prev => {
                        const next = new Set(prev);
                        next.delete('team');
                        return next;
                    });
                    defaultsAppliedRef.current = true;
                }
            }
        }
        // ─── System Inbox auto-open ───────────────────────────────────
        // When a founder-reply notification is clicked, the context carries
        // { systemInbox: true, selectedInboxId: 'system-inbox' }. Auto-open
        // the System Inbox thread so the user sees the reply immediately
        // instead of landing on a generic inbox with no thread visible.
        if (currentHistoryEntry.context?.systemInbox === true) {
            setSelectedInboxId('system-inbox');
            setSelectedSection('system');
            setActiveTab('inbox');
        }
        // ─── Contact-initiated messaging ────────────────────────────────
        // When navigated from ContactDetailView's "Message" button, OPEN THE
        // COMPOSE MODAL with the contact pre-selected and the preferred
        // channel set. Previously this only showed a toast telling the user
        // to "use the compose box below" — which was confusing because there
        // was no compose box visible.
        const contactName = currentHistoryEntry.context?.contactName;
        const composeChannel = currentHistoryEntry.context?.composeChannel;
        const composeRecipient = currentHistoryEntry.context?.composeRecipient;
        const contactId = currentHistoryEntry.context?.contactId;
        if (contactName && composeChannel) {
            setComposePrefill({
                contactId,
                contactName,
                tenantName: contactName,
                tenantPhone: composeChannel === 'whatsapp' ? composeRecipient : undefined,
                tenantEmail: composeChannel === 'email' ? composeRecipient : undefined,
                channel: composeChannel as any,
                recipientType: 'client' as any,
            } as any);
            setShowCompose(true);
        }
    }, [currentHistoryEntry.context?.initialTab, currentHistoryEntry.context?.selectedInboxId, currentHistoryEntry.context?.selectedInboxType, currentHistoryEntry.context?.contactName]);

    // ── OPEN-CHAT DEEP-LINK: actually OPEN the conversation asked for ────
    // navigateTo('messaging', null, { activeConversationId }) used to drop
    // that key on the floor — every "Open Chat" / "Start Chat" / channel
    // compose landed on the Messages page with whatever conversation was
    // last open instead of the requested thread (owner report 2026-12-10:
    // "it just took me to the messages page rather than opening the
    // conversation"). Depends on the ENTRY (not the id string) so a second
    // deep-link to the SAME conversation re-fires after the user has
    // wandered to another thread. Mirrors the row-click behavior:
    // inbox tab, team section, accordion open, unread badges cleared.
    useEffect(() => {
        const ctx = currentHistoryEntry.context as any;
        const convId = ctx?.activeConversationId;
        if (!convId || ctx?.systemInbox === true) return;
        const idStr = String(convId);
        setActiveTab('inbox');
        setSelectedInboxId(idStr);
        const explicitSection = mapLegacyInboxType(ctx?.selectedInboxType);
        if (explicitSection === 'client_tenant') {
            setSelectedSection('client_tenant');
            setCollapsedSections(prev => {
                const next = new Set(prev);
                next.delete('portal_residents');
                next.delete('portal_clients');
                return next;
            });
        } else {
            setSelectedSection('team');
            setCollapsedSections(prev => {
                const next = new Set(prev);
                next.delete('team');
                return next;
            });
        }
        defaultsAppliedRef.current = true;
        // Same mark-read the accordion row click performs — arriving via the
        // link counts as reading this conversation's unread badges.
        const myId = String(currentUser?.id || currentUser?._id || '');
        const notifIds = (coreState.notifications || [])
            .filter((n: any) => !n.isRead && n.userId === myId &&
                n.link?.view === 'messaging' &&
                (n.link?.id === idStr || n.link?.context?.activeConversationId === idStr || n.link?.context?.selectedInboxId === idStr))
            .map((n: any) => n.id);
        if (notifIds.length > 0) handleMarkNotificationsRead(notifIds);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentHistoryEntry]);

    // ── Team DM state (team chat renders inside the Conversations inbox) ──
    // V1-B (SEC-9): forward the verified bearer — feedback replies are
    // session-scoped server-side now.
    const myFeedbackResult = useQuery(api.feedback.getMyFeedbackReplies, mvIsDemo ? 'skip' : { userId: currentUser?.id || '', sessionToken: (bearerToken ?? undefined) });
    const myFeedback = myFeedbackResult || [];

    // ── Inbox data — Atrium (property) or Vega (legal) ──
    // Atrium: inbound WhatsApp/Email messages from residents
    const atriumInboundResult = useQuery(api.sentry.getInboundMessages, firmId && !mvIsDemo ? { firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip');
    const atriumInbound = atriumInboundResult || [];
    // Atrium: portal conversations (conversation-based, replaces flat portal messages)
    const portalConversationsResult = useQuery(api.portals.getPortalConversationsByFirm, firmId && !mvIsDemo ? { firmId, sessionToken: bearerToken ?? undefined } : 'skip');
    const portalConversations = portalConversationsResult || [];
    // Legacy: still fetch portal messages for backward compat
    const portalMessagesResult = useQuery(api.portals.getPortalMessagesByFirm, firmId && !mvIsDemo ? { firmId, sessionToken: bearerToken ?? undefined } : 'skip');
    const portalMessages = portalMessagesResult || [];
    // Vega: client messages on matters
    const clientMessages = matterState?.clientMessages || [];
    // Audit trail for outbound messages
    const automationLogs = useQuery(api.sentry.getAutomationLogs, firmId && !mvIsDemo ? { firmId, limit: 100, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip') || [];

    // ── Loading state detection ──
    const isInboxLoading = atriumInboundResult === undefined || portalConversationsResult === undefined || portalMessagesResult === undefined;

    // ── Scheduled messages — state managed by ScheduledTab component ──

    // ── Compose modal for inbox replies ──
    const [showCompose, setShowCompose] = useState(false);
    const [showTeamMessage, setShowTeamMessage] = useState(false);
    const [teamReplyText, setTeamReplyText] = useState('');
    // Live mirrors for the Vox engine (read at start/stop, never a stale closure).
    const teamReplyRef = useRef(teamReplyText);
    useEffect(() => { teamReplyRef.current = teamReplyText; }, [teamReplyText]);
    // ── ALOA VOX in the team composer (ROUND 42): dictate the message —
    //    words stream into the composer live and, on Stop, the message
    //    pass shapes them into clean natural copy for review. NEVER
    //    auto-sends: Send stays the user's own action, and an existing
    //    rough draft can be reformatted in place.
    const teamVox = useStreamingVox({
        surface: 'message',
        entityContext: [{ key: 'Channel', value: 'Team conversation' }],
        getText: () => teamReplyRef.current,
        onText: (text) => setTeamReplyText(text),
        onError: (message, opts) => addToast(message, opts),
    });
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
    const [teamAttachments, setTeamAttachments] = useState<{ storageId: string; name: string }[]>([]);
    const teamFileInputRef = useRef<HTMLInputElement>(null);
    const [composePrefill, setComposePrefill] = useState<ComposeModalPrefill | undefined>(undefined);
    const logAutomation = useMutation(api.sentry.logAutomation);
    const markInboundRead = useMutation(api.sentry.markMessageAsRead);
    const deleteInboundMessage = useMutation(api.sentry.deleteInboundMessage);
    // ─── SUPPORT THREAD DELETION ───────────────────────────────────────
    // Soft-deletes a user's own support thread (System Inbox). The thread is
    // hidden from the user's inbox but preserved in the DB for audit trail.
    // Founder can restore via the admin inbox.
    const deleteFeedbackThread = useMutation(api.feedback.deleteFeedbackThread);
    // ─── USER REPLY TO FEEDBACK ───────────────────────────────────────
    // Allows the user to send a follow-up message in their support thread
    // after the founder has responded. The input is permanently mounted
    // at the bottom of the System Inbox thread.
    const userReplyToFeedback = useMutation(api.feedback.userReplyToFeedback);
    // ─── DELETE ONE'S OWN SUPPORT MESSAGE (ROUND 37, 2026-11-30) ──────
    // The user can delete their own messages in the PracticePro Team /
    // Support Channel thread (root post or their replies). Soft-delete
    // server-side (audit trail preserved); the founder's messages stay.
    const deleteFeedbackMessage = useMutation(api.feedback.deleteFeedbackMessage);
    const handleDeleteSupportMessage = async (feedbackId: string, replyTimestamp?: number) => {
        const ok = await confirm({
            title: 'Delete this message?',
            message: 'This message will be removed from your support thread. PracticePro may retain a copy for audit purposes.',
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel',
            danger: true,
        });
        if (!ok) return;
        try {
            await deleteFeedbackMessage({
                feedbackId: feedbackId as any,
                replyTimestamp,
                sessionToken: (bearerToken ?? undefined),
            });
            addToast('Message deleted.', { type: 'success', duration: 2500 });
        } catch (e: any) {
            addToast(e?.message || 'Failed to delete message.', { type: 'error' });
        }
    };
    // ─── START A NEW SUPPORT THREAD ───────────────────────────────────
    // 2026-09-14: the PracticePro Team section now always renders; users
    // without an existing thread get this compose box in the System Inbox
    // so the channel is usable from day one (not reply-only).
    const submitFeedback = useMutation(api.feedback.submitFeedback);
    const [feedbackNewThreadText, setFeedbackNewThreadText] = useState('');
    const [isStartingFeedbackThread, setIsStartingFeedbackThread] = useState(false);

    const handleStartFeedbackThread = async () => {
        if (!feedbackNewThreadText.trim() || isStartingFeedbackThread) return;
        if (!firmId || !currentUser) return;
        setIsStartingFeedbackThread(true);
        try {
            await submitFeedback({
                firmId: String(firmId),
                userId: String(currentUser.id || currentUser._id),
                userName: currentUser.name || currentUser.email || 'User',
                userEmail: currentUser.email || '',
                type: 'Support',
                message: feedbackNewThreadText.trim(),
                // V1-B: session-derived attribution — the server overrides
                // the identity hints above with the verified session caller.
                sessionToken: (bearerToken ?? undefined),
            });
            addToast('Message sent. The PracticePro team will reply here.', { type: 'success' });
            setFeedbackNewThreadText('');
        } catch (e: any) {
            addToast(e?.message || 'Failed to send message.', { type: 'error' });
        } finally {
            setIsStartingFeedbackThread(false);
        }
    };
    const [feedbackReplyText, setFeedbackReplyText] = useState('');
    const [isSendingFeedbackReply, setIsSendingFeedbackReply] = useState(false);

    const handleSendFeedbackReply = async (feedbackId: string) => {
        if (!feedbackReplyText.trim() || isSendingFeedbackReply) return;
        setIsSendingFeedbackReply(true);
        try {
            await userReplyToFeedback({
                feedbackId: feedbackId as any,
                message: feedbackReplyText.trim(),
                userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
            });
            addToast('Reply sent. The PracticePro team will be notified.', { type: 'success' });
            setFeedbackReplyText('');
        } catch (e: any) {
            addToast(e?.message || 'Failed to send reply.', { type: 'error' });
        } finally {
            setIsSendingFeedbackReply(false);
        }
    };
    // Admin-side delete for portal conversation messages. Allows admin to
    // delete ANY message in a conversation (their own or the portal user's).
    // Uses the new adminDeletePortalMessage mutation which has a cross-firm guard.
    const adminDeletePortalMsg = useMutation(api.portals.adminDeletePortalMessage);
    // TASK 15: Hard-delete an entire conversation record (used by bulk delete).
    // We soft-delete the messages first (adminDeletePortalMessage) for compliance,
    // then hard-delete the conversation record itself so it disappears from the list.
    const hardDeleteConv = useMutation(api.portals.hardDeleteConversation);
    // TASK 15: useConvex for ad-hoc queries during bulk delete (fetch messages per conversation)
    const convex = useConvex();

    // ── Inbox: selected conversation ──
    // Initial state respects navigation context so that clicking a notification
    // opens the specific conversation directly — not just the messaging page.
    const [selectedInboxId, setSelectedInboxId] = useState<string | null>(() => {
        const ctx = currentHistoryEntry.context;
        if (ctx?.initialTab === 'inbox' && ctx?.selectedInboxId) return ctx.selectedInboxId;
        // OPEN-CHAT DEEP-LINK (owner report 2026-12-10): "Open Chat" in the
        // new-DM form, a fresh "Start Chat", the channel composer and
        // ComposeModal links all arrive with { activeConversationId } —
        // open that conversation on FIRST PAINT, not one effect-tick later.
        if (ctx?.activeConversationId) return String(ctx.activeConversationId);
        return null;
    });
    // ONE selection union (collapsed from the old selectedInboxType string
    // union + ConversationType overlap). 'client_tenant' = threaded portal
    // conversations; 'flat' = legacy single rows (inbound WhatsApp/Email or
    // pre-conversation portal messages); 'team'/'system' as before.
    const [selectedSection, setSelectedSection] = useState<InboxSection | null>(() => {
        const ctx = currentHistoryEntry.context;
        if (ctx?.initialTab === 'inbox' && ctx?.selectedInboxId) {
            return mapLegacyInboxType(ctx?.selectedInboxType as string) || 'client_tenant';
        }
        if (ctx?.selectedInboxType === 'conversation') return 'client_tenant';
        if (ctx?.activeConversationId) return 'team';
        return null;
    });
    const [inboxReply, setInboxReply] = useState('');
    const [isSendingReply, setIsSendingReply] = useState(false);
    // ── ALOA VOX in the inbox reply composer (ROUND 42) — same streaming
    //    contract as the team composer; nothing sends behind the user's back.
    const inboxReplyRef = useRef(inboxReply);
    useEffect(() => { inboxReplyRef.current = inboxReply; }, [inboxReply]);
    const inboxVox = useStreamingVox({
        surface: 'message',
        entityContext: [{ key: 'Channel', value: 'Inbox reply' }],
        getText: () => inboxReplyRef.current,
        onText: (text) => setInboxReply(text),
        onError: (message, opts) => addToast(message, opts),
    });

    // ── TASK 15: Multi-select for bulk conversation deletion ──
    // Tracks which conversation IDs the user has checked. When non-empty,
    // a "Delete selected" button appears in the inbox header.
    // Uses the existing `confirm`/`ConfirmDialog` from useConfirm() at line 310.
    const [selectedConvIds, setSelectedConvIds] = useState<Set<string>>(new Set());
    const [isBulkDeleting, setIsBulkDeleting] = useState(false);

    // ── Conversation type filters ─────────────────────────────────────────
    // 'automated' (2026-09-14): conversations whose last admin-side message
    // came from the automation engine — separate from 'replied' so a human
    // reply and a scheduled robot send are never conflated again.
    const [typeFilters, setTypeFilters] = useState<{
        request: boolean;
        ticket: boolean;
        replied: boolean;
        automated: boolean;
        portal: boolean;
        team: boolean;
    }>({ request: true, ticket: true, replied: true, automated: true, portal: true, team: true });

    // ── Slack-style collapsible section state — SMART DEFAULTS + PERSISTED ──
    // USER DIRECTIVE (2026-09-14): every section starts CLOSED on first
    // visit except ONE contextually-relevant section — no team → the
    // PracticePro support channel; Atrium → Residents; Vega/Komplete →
    // Clients. Once the user manually collapses/expands sections, THEIR
    // layout is remembered (per user, via localStorage) and restored on
    // every return visit — "the one that was left open stays open".
    const [collapsedSections, setCollapsedSections] = useState<Set<InboxSectionId>>(() =>
        // Start fully collapsed; the effect below opens the smart default
        // once auth + data are settled (or restores the saved layout).
        new Set<InboxSectionId>(INBOX_SECTION_IDS)
    );
    const hasManualToggleRef = useRef(false);
    const defaultsAppliedRef = useRef(false);

    // Other firm members besides me → "has a team".
    const myUserId = currentUser?.id || currentUser?._id || '';
    const hasTeamMembers = useMemo(
        () => (users as any[]).some((u: any) => {
            const uid = String(u?.id || u?._id || '');
            return uid && uid !== String(myUserId);
        }),
        [users, myUserId]
    );

    // Sections that actually RENDER for this product/user (an "open" state
    // on a section that never draws is indistinguishable from all-collapsed).
    const availableSectionCtx = useMemo(() => ({
        isAtrium: isProperty,
        hasTeam: hasTeamMembers,
        hasSupportThread: (myFeedback as any[]).length > 0,
        hasClientsSection: isLegal || isUnified,
        hasResidentsSection: hasPropertyFeatures || isUnified,
    }), [isProperty, hasTeamMembers, myFeedback, isLegal, isUnified, hasPropertyFeatures]);

    // Apply the smart default ONCE (after data settles), or restore the
    // user's saved layout. Never fights a manual toggle: once the user
    // touches a section header this effect stands down permanently.
    useEffect(() => {
        if (hasManualToggleRef.current || defaultsAppliedRef.current) return;
        const uid = String(currentUser?.id || currentUser?._id || '');
        if (!uid) return;                        // wait for auth
        if (myFeedbackResult === undefined) return;   // wait for support-thread presence

        const stored = loadPersistedCollapsed(uid);
        if (stored) {
            setCollapsedSections(stored);
            defaultsAppliedRef.current = true;
            return;
        }
        const openSection = getSmartDefaultOpenSection(availableSectionCtx);
        setCollapsedSections(new Set<InboxSectionId>(
            INBOX_SECTION_IDS.filter((id) => id !== openSection)
        ));
        defaultsAppliedRef.current = true;
    }, [currentUser?.id, currentUser?._id, myFeedbackResult, availableSectionCtx]);

    const toggleSection = (sectionId: string) => {
        hasManualToggleRef.current = true;
        setCollapsedSections(prev => {
            const next = new Set(prev);
            if (next.has(sectionId as InboxSectionId)) next.delete(sectionId as InboxSectionId);
            else next.add(sectionId as InboxSectionId);
            const uid = String(currentUser?.id || currentUser?._id || '');
            if (uid) persistCollapsed(uid, next);
            return next;
        });
    };

    // SIMPLIFY FIX: accordion REORDERING removed — reorder arrows, persisted
    // order, and per-section order wrappers were chrome users never asked for.
    // Sections render in a fixed, sensible order; collapse/expand remains.

    // SIMPLIFY FIX: roleFilter state removed — Clients/Residents already live
    // in separate accordions, so the filter was permanently 'all' (dead state).

    // Search query for filtering by name/subject
    const [conversationSearch, setConversationSearch] = useState('');

    // ── Data-derived conversation tags (replaces preview-prefix sniffing) ──
    // One pass over the firm's portal_messages (already loaded) records, per
    // conversation, whether a ticket/request ORIGINATED there. Rows keep
    // their tag even after admin replies — derived from STORED fields
    // (linkedTicketId/linkedRequestId), never from lastMessagePreview text.
    const conversationTagMap = useMemo(() => {
        const hasTicket = new Set<string>();
        const hasRequest = new Set<string>();
        for (const m of (portalMessages as any[])) {
            const cid = m?.conversationId ? String(m.conversationId) : null;
            if (!cid) continue;
            if (m.linkedTicketId) hasTicket.add(cid);
            if (m.linkedRequestId) hasRequest.add(cid);
        }
        const map = new Map<string, ClientThreadTag>();
        for (const conv of (portalConversations as any[])) {
            const id = String(conv._id);
            map.set(id, hasTicket.has(id) ? 'ticket'
                : hasRequest.has(id) ? 'request'
                    : deriveClientThreadTag(conv, []));
        }
        return map;
    }, [portalConversations, portalMessages]);

    const filteredPortalConversations = useMemo(() => {
        return (portalConversations as any[]).filter((conv: any) => {
            // Type filter — data-derived tag (see conversationTagMap above).
            // 'general' is the "Portal" filter chip (plain 2-way chat rows).
            const convTag = conversationTagMap.get(String(conv._id)) || 'general';
            if (convTag === 'request' && !typeFilters.request) return false;
            if (convTag === 'ticket' && !typeFilters.ticket) return false;
            if (convTag === 'replied' && !typeFilters.replied) return false;
            if (convTag === 'automated' && !typeFilters.automated) return false;
            if (convTag === 'general' && !typeFilters.portal) return false;
            // Search filter
            if (conversationSearch.trim()) {
                const q = conversationSearch.toLowerCase();
                const name = (conv.participantName || '').toLowerCase();
                const preview = (conv.lastMessagePreview || '').toLowerCase();
                if (!name.includes(q) && !preview.includes(q)) return false;
            }
            return true;
        });
    }, [portalConversations, typeFilters, conversationSearch, conversationTagMap]);

    // Split portal conversations by role for separate accordions.
    // For unified (Komplete) firms: show both "Clients" and "Residents" sections.
    // For Vega-only: show only "Clients".
    // For Atrium-only: show only "Residents".
    const clientPortalConversations = useMemo(() =>
        filteredPortalConversations.filter((conv: any) => conv.participantRole === 'Client'),
        [filteredPortalConversations]
    );
    const residentPortalConversations = useMemo(() =>
        filteredPortalConversations.filter((conv: any) => conv.participantRole === 'Tenant'),
        [filteredPortalConversations]
    );

    // ── Team conversations for the unified inbox ──────────────────────────
    // Builds a sorted list of the current user's team direct-message
    // conversations, each enriched with: the other member's user object,
    // their online status (from activePeers), and the last message preview.
    // These render inline in the Conversations list alongside portal convos,
    // with an indigo "Team" badge so users can tell them apart at a glance.
    const teamConversationsForInbox = useMemo(() => {
        const myId = currentUser?.id || currentUser?._id || '';
        return (conversations as any[])
            .filter((c: any) => c && c.type === 'direct' &&
                (c.memberIds?.includes(myId) || c.memberIds?.includes(currentUser?._id || '')) &&
                !c.hiddenForUserIds?.includes(myId))
            .map((c: any) => {
                const otherMemberId = (c.memberIds || []).find((id: string) => id !== myId && id !== currentUser?._id);
                const otherMember = (users as any[]).find((u: any) => u.id === otherMemberId || u._id === otherMemberId);
                const convMessages = (messages as any[]).filter((m: any) =>
                    (String(m.conversationId) === String(c.id) || String(m.conversationId) === String(c._id)) && !m.isDeleted
                );
                // FIX (2026-09-14): the accordion preview showed the FIRST
                // message instead of the LATEST. getChatMessages({firmId})
                // returns messages sorted ASCENDING (oldest first) — a stale
                // comment here claimed DESC and took convMessages[0] as
                // "newest". Pick the latest ORDER-INDEPENDENTLY (max by
                // timestamp via pickLatestMessage) so the preview is correct
                // no matter what order the query returns.
                const lastMsg = pickLatestMessage(convMessages);
                // 2026-09-14 (moniker resilience): the header/moniker used to
                // resolve the OTHER member solely from coreState.users — any
                // hiccup in that query (or a member outside the staff list)
                // dropped the name to 'Unknown' and the avatar to '?'. Fall
                // back to the latest message's authorName (now persisted and
                // read-enriched server-side) so the identity never blanks.
                const otherMemberResolvedName =
                    (otherMember?.name && String(otherMember.name).trim())
                    || (lastMsg?.authorName && String(lastMsg.authorName).trim())
                    || undefined;
                const unreadCount = (coreState.notifications || []).filter((n: any) =>
                    !n.isRead &&
                    n.userId === myId &&
                    n.link?.view === 'messaging' &&
                    (n.link?.id === c.id || n.link?.id === c._id ||
                     n.link?.context?.activeConversationId === c.id ||
                     n.link?.context?.activeConversationId === c._id)
                ).length;
                return {
                    _id: c._id,
                    id: c.id,
                    otherMember,
                    otherMemberId,
                    otherMemberResolvedName,
                    isOnline: isPeerOnline(otherMemberId),
                    lastMsg,
                    lastMessageAt: lastMsg?.timestamp || lastMsg?.createdAt || c.createdAt,
                    lastMessagePreview: lastMsg?.content || '',
                    unreadCount,
                    conversationId: c.id || c._id,
                };
            })
            .sort((a: any, b: any) => {
                const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
                const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
                return tb - ta;
            });
    }, [conversations, messages, users, currentUser, activePeers, coreState.notifications]);

    // ── Reactive deep-link resolver (portal vs team + auto-expand accordion) ──
    useEffect(() => {
        if (!selectedInboxId) return;
        const idStr = String(selectedInboxId);
        const portalMatch = (portalConversations as any[]).find((c: any) => String(c._id) === idStr);
        if (portalMatch) {
            if (selectedSection !== 'client_tenant') {
                setSelectedSection('client_tenant');
            }
            const targetAccordion: InboxSectionId = portalMatch.participantRole === 'Client' ? 'portal_clients' : 'portal_residents';
            setCollapsedSections(prev => {
                if (!prev.has(targetAccordion)) return prev;
                const next = new Set(prev);
                next.delete(targetAccordion);
                return next;
            });
            defaultsAppliedRef.current = true;
            return;
        }
        const teamMatch = teamConversationsForInbox.find((t: any) => String(t.conversationId) === idStr);
        if (teamMatch) {
            if (selectedSection !== 'team') {
                setSelectedSection('team');
            }
            setCollapsedSections(prev => {
                if (!prev.has('team')) return prev;
                const next = new Set(prev);
                next.delete('team');
                return next;
            });
            defaultsAppliedRef.current = true;
        }
    }, [selectedInboxId, portalConversations, teamConversationsForInbox, selectedSection]);

    // ── Portal conversation messages (when a conversation is selected) ──
    const conversationMessages = useQuery(
        api.portals.getConversationMessages,
        (selectedSection === 'client_tenant' && selectedInboxId && !mvIsDemo) ? { conversationId: selectedInboxId, sessionToken: bearerToken ?? undefined } : 'skip'
    );

    // ── Admin file upload for replies + Sentry Pass quick-action mutation ──
    const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);
    const decideResidentSentryPass = useMutation(api.portals.decideResidentSentryPassRequest);
    const [decidingSentryMsgId, setDecidingSentryMsgId] = useState<string | null>(null);
    const [adminAttachments, setAdminAttachments] = useState<{ storageId: string; name: string }[]>([]);
    const adminFileInputRef = useRef<HTMLInputElement>(null);

    // ── Notice Board — count for tab badge (content rendered by NoticeBoardTab) ──
    const allNotices = useQuery(api.portals.getAllNotices, firmId && !mvIsDemo ? { firmId, sessionToken: bearerToken ?? undefined } : 'skip') || [];
    const activeNoticesCount = useMemo(() => (allNotices as any[]).filter((n: any) => n.status === 'active').length, [allNotices]);

    // ── Scheduled — count for tab badge (content rendered by ScheduledTab) ──
    const scheduledMessagesCount = useQuery(api.portals.getScheduledMessagesByFirm, firmId && !mvIsDemo ? { firmId, sessionToken: (bearerToken ?? undefined), } : 'skip') || [];
    const pendingScheduled = useMemo(() => (scheduledMessagesCount as any[]).filter((m: any) => m.status === 'scheduled').length, [scheduledMessagesCount]);
    // Failed sends badge on the Outbox tab — draws attention to delivery
    // problems the moment they exist (was invisible before this round).
    const failedSendsCount = useMemo(() => (automationLogs as any[]).filter((l: any) => l.status === 'failed' && l.direction !== 'inbound').length, [automationLogs]);

    // ── ROUND 53: automation digest activity, surfaced INSIDE Messages ──
    // The "Automation sent N message(s)" bell/notification rows (type
    // "automation_digest") used to be visible ONLY on the outer Messages nav
    // badge + the notifications popover — nothing inside Messages pointed at
    // them and nothing in the view could clear them, so the sidebar badge sat
    // stale at ≥1 with a fully-read inbox. Now the Sent tab (where the digest
    // links to, and where the delivery history actually lives) carries the
    // unread digest count as an amber activity badge, and VISITING the
    // Scheduled or Sent tab marks those notifications read — the sidebar
    // badge drops the moment the user looks at where the activity happened.
    const myUnreadDigests = useMemo(
        () => (coreState.notifications || []).filter((n: any) =>
            n.userId === (currentUser?.id || currentUser?._id) &&
            !n.isRead &&
            n.type === 'automation_digest' &&
            n.link?.view === 'messaging'),
        [coreState.notifications, currentUser]
    );
    const automationDigestUnread = myUnreadDigests.length;

    // Visiting Scheduled or Sent = looking at the automation activity — mark
    // the digest rows read (the same handleMarkNotificationsRead path team DM
    // rows use). Old digest rows still deep-link to 'scheduled'; new ones to
    // 'outbox' — clearing on BOTH visits means no stale badge either way.
    useEffect(() => {
        if ((activeTab === 'outbox' || activeTab === 'scheduled') && myUnreadDigests.length > 0) {
            handleMarkNotificationsRead(myUnreadDigests.map((n: any) => String(n.id || n._id || '')));
        }
    }, [activeTab, myUnreadDigests, handleMarkNotificationsRead]);

    // ── Inbox: compute unread counts ──
    const inboundUnreadCount = atriumInbound.filter((m: any) => !m.isRead).length;
    const portalUnreadCount = (portalConversations as any[]).reduce((sum: number, c: any) => sum + (c.unreadByAdmin || 0), 0);
    // Team unread = sum of unreadCount across all team conversations in the unified inbox
    const teamUnreadCount = teamConversationsForInbox.reduce((sum: number, tc: any) => sum + (tc.unreadCount || 0), 0);
    const totalInboxUnread = inboundUnreadCount + portalUnreadCount + clientMessages.filter(m => !m.isRead).length + teamUnreadCount;

    // ── Inbox: find selected conversation/message ──
    const selectedInboundMsg = useMemo(() => {
        // Threaded client/tenant conversation
        if (selectedSection === 'client_tenant') {
            const conv = (portalConversations as any[]).find((c: any) => String(c._id) === selectedInboxId);
            if (conv) return {
                _id: conv._id,
                _inboxType: 'conversation' as const,
                senderName: conv.participantName || 'Unknown',
                senderContact: conv.participantEmail || conv.participantId,
                channel: 'portal',
                content: conv.lastMessagePreview || '',
                receivedAt: conv.lastMessageAt,
                isRead: (conv.unreadByAdmin || 0) === 0,
                status: (conv.unreadByAdmin || 0) > 0 ? 'unread' : 'read',
                conversationId: String(conv._id),
                participantRole: conv.participantRole,
                propertyId: conv.propertyId,
                unitId: conv.unitId,
                matterId: conv.matterId,
            };
        }
        // Flat rows — legacy inbound WhatsApp/Email OR pre-conversation portal
        // messages. Both render through the same detail pane, so they share ONE
        // section; the source order resolves which table the id belongs to.
        if (selectedSection === 'flat') {
            const inbound = atriumInbound.find((m: any) => String(m._id) === String(selectedInboxId));
            if (inbound) return { ...inbound, _inboxType: 'inbound' as const };
            const portal = (portalMessages as any[]).find((m: any) => String(m._id) === String(selectedInboxId));
            if (portal) return {
                ...portal,
                _inboxType: 'portal' as const,
                senderName: portal.senderName || 'Unknown',
                senderContact: portal.senderEmail || portal.senderId,
                channel: 'portal',
                content: portal.content || portal.subject,
                receivedAt: portal.createdAt,
                isRead: portal.status === 'read' || portal.status === 'replied',
            };
        }
        return undefined;
    }, [atriumInbound, portalConversations, portalMessages, selectedInboxId, selectedSection]);

    // ── Inbox: portal message reply mutations ──
    const replyToPortal = useMutation(api.portals.replyToPortalMessage);
    const sendAdminReply = useMutation(api.portals.sendAdminReply);
    const markConvReadByAdmin = useMutation(api.portals.markConversationReadByAdmin);
    // R27: per-thread clearing only — markConversationNotificationsRead
    // drops the notifyFirmAdmins rows linked to ONE thread when that thread
    // is clicked (the page-open mass clear was removed with the old model).
    const markConversationNotifsRead = useMutation(api.myFunctions.markConversationNotificationsRead);

    // ── Team Chat: server-side message + notification mutation ──
    // This atomically creates the chat message AND notifications for all
    // other conversation members. Replaces the old client-side dual-call
    // pattern (addItem('chatMessages') + addItem('notifications')) which
    // silently dropped notifications if the second call failed or was
    // missing entirely (the root cause of the "notifications stopped
    // working" bug).
    const sendChatMessageMutation = useMutation(api.myFunctions.sendChatMessage);

    // ── Ticketing: status update mutations ──
    const updateTicketStatus = useMutation(api.portals.updateMaintenanceTicketStatus);
    const updateRequestStatus = useMutation(api.portals.updateClientServiceRequestStatus);
    const assignTicketMutation = useMutation(api.portals.assignTicketToTeamMember);

    // Find ALL linked tickets/requests in the currently-selected conversation.
    // Each message with linkedTicketId or linkedRequestId represents a separate
    // ticket/request. We collect them all so we can show a status bar for EACH
    // one individually — the user explicitly asked for per-ticket control.
    const linkedTickets = useMemo(() => {
        if (selectedSection !== 'client_tenant' || !selectedInboxId) return [];
        const msgs = (conversationMessages as any[]) || [];
        const seen = new Set<string>();
        const tickets: { kind: 'maintenance' | 'client_service'; id: string; requestTypeLabel?: string; requestTypeKey?: string }[] = [];
        for (const m of msgs) {
            const ticketId = m.linkedTicketId || m.linkedRequestId;
            if (ticketId && !seen.has(String(ticketId))) {
                seen.add(String(ticketId));
                tickets.push({
                    kind: m.linkedTicketId ? 'maintenance' : 'client_service',
                    id: String(ticketId),
                    requestTypeLabel: m.requestTypeLabel,
                    requestTypeKey: m.requestTypeKey,
                });
            }
        }
        return tickets;
    }, [selectedSection, selectedInboxId, conversationMessages]);

    // Fetch ALL linked tickets/requests to get their current statuses.
    // We fetch each one individually via the convex client and store them
    // in a map keyed by ticket ID.
    const [linkedTicketRecords, setLinkedTicketRecords] = useState<Record<string, any>>({});
    useEffect(() => {
        if (linkedTickets.length === 0) { setLinkedTicketRecords({}); return; }
        let cancelled = false;
        const fetchAll = async () => {
            const records: Record<string, any> = {};
            for (const t of linkedTickets) {
                try {
                    const queryFn = t.kind === 'maintenance'
                        ? api.portals.getTicketById
                        : api.portals.getServiceRequestById;
                    const argKey = t.kind === 'maintenance' ? 'ticketId' : 'requestId';
                    const rec = await convex.query(queryFn, { [argKey]: t.id, sessionToken: (bearerToken ?? undefined), } as any);
                    records[t.id] = rec;
                } catch {
                    records[t.id] = null;
                }
            }
            if (!cancelled) setLinkedTicketRecords(records);
        };
        fetchAll();
        return () => { cancelled = true; };
    }, [linkedTickets, convex]);

    const refreshTicketRecord = async (ticketInfo: { kind: string; id: string }) => {
        const queryFn = ticketInfo.kind === 'maintenance'
            ? api.portals.getTicketById
            : api.portals.getServiceRequestById;
        const argKey = ticketInfo.kind === 'maintenance' ? 'ticketId' : 'requestId';
        try {
            // STRICT-IDENTITY FIX (messaging audit): getTicketById/
            // getServiceRequestById auth-first — without the bearer this
            // refresh always threw "Unauthenticated" (silently caught),
            // so the inline status select showed the PRE-update status
            // until a full reload.
            const rec = await convex.query(queryFn, { [argKey]: ticketInfo.id, sessionToken: (bearerToken ?? undefined) || undefined } as any);
            setLinkedTicketRecords(prev => ({ ...prev, [ticketInfo.id]: rec }));
        } catch {}
    };

    const handleAdvanceTicket = async (ticketInfo: { kind: 'maintenance' | 'client_service'; id: string }, newStatus: 'open' | 'in_progress' | 'resolved' | 'closed') => {
        // OFFLINE GUARD — admin-side ticket status update. The existing
        // try/catch below would catch a Convex error, but the mutation
        // might also hang waiting for reconnection. Give a specific offline
        // message so the admin knows to retry after reconnecting. (We don't
        // queue these because admin ticket updates are office-side and the
        // admin can easily re-click the status button when back online.)
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            addToast("You're offline. Ticket status update requires internet — please reconnect and try again.", { type: 'error', duration: 6000 });
            return;
        }
        try {
            const resolution = (newStatus === 'resolved' || newStatus === 'closed')
                ? `Status updated to ${newStatus === 'resolved' ? 'Addressed' : 'Closed'}.`
                : undefined;
            if (ticketInfo.kind === 'maintenance') {
                await updateTicketStatus({
                    ticketId: ticketInfo.id as any,
                    status: newStatus,
                    resolution,
                    userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined,
                });
            } else {
                await updateRequestStatus({
                    requestId: ticketInfo.id as any,
                    status: newStatus,
                    resolution,
                    userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined,
                });
            }
            const statusLabel = TICKET_STATUS_FLOW.find(s => s.value === newStatus)?.label || newStatus.replace(/_/g, ' ');
            addToast(`Status updated to "${statusLabel}".`, { type: 'success' });
            await refreshTicketRecord(ticketInfo);
            // Trigger visual highlight on the message card that owns this ticket
            const cardEl = document.querySelector(`[data-ticket-id="${ticketInfo.id}"]`);
            if (cardEl) {
                cardEl.classList.remove('state-changed');
                void (cardEl as HTMLElement).offsetWidth; // force reflow to restart animation
                cardEl.classList.add('state-changed');
                setTimeout(() => cardEl.classList.remove('state-changed'), 1000);
            }
        } catch (err: any) {
            addToast(err.message || 'Failed to update status.', { type: 'error' });
        }
    };

    // ── Delegate ticket to a team member ───────────────────────────────
    const handleAssignTicket = async (ticketInfo: { kind: 'maintenance' | 'client_service'; id: string }, userId: string, userName: string) => {
        if (!firmId || !currentUser?.id) return;
        try {
            await assignTicketMutation({
                requestKind: ticketInfo.kind,
                requestId: ticketInfo.id,
                assignedToUserId: userId,
                assignedToName: userName,
                assignedBy: currentUser.id,
                firmId,
                // ROUND A2: server verifies the staff session + firm binding.
                sessionToken: bearerToken ?? undefined,
            });
            addToast(`Ticket assigned to ${userName}. Portal user has been notified.`, { type: 'success' });
            await refreshTicketRecord(ticketInfo);
        } catch (err: any) {
            addToast(err.message || 'Failed to assign ticket.', { type: 'error' });
        }
    };

    // (Auto-scroll for the team-DM thread is now owned by MessageThread —
    // the old teamChatEndRef effect was removed with it.)

    // AUDIT CLEANUP: renderSidebarPreview (dead — no caller since the
    // inbox preview moved to stored lastMessagePreview fields) and the
    // unused retryMessage/handleSendMessage/actionsAddItem destructures
    // were removed with this pass.

    // ── TASK 15: Bulk conversation deletion + Mark all as read ──

    // Shared cascade for deleting ONE conversation (soft-delete every
    // message for compliance, then hard-delete the conversation record
    // so it leaves the list). Used by both the bulk flow and the single
    // thread-header trash button.
    const deleteConversationCascade = async (convId: string) => {
        // Fetch messages for this conversation and soft-delete them
        const msgs: any = await convex.query(api.portals.getConversationMessages, { conversationId: convId, sessionToken: bearerToken ?? undefined });
        if (Array.isArray(msgs)) {
            for (const msg of msgs) {
                try {
                    await adminDeletePortalMsg({
                        messageId: String(msg._id),
                        adminId: currentUser?.id || '',
                        firmId: currentUser?.firmId || '',
                        // ROUND A2: server verifies the staff session.
                        sessionToken: bearerToken ?? undefined,
                    });
                } catch { /* message may already be deleted */ }
            }
        }
        // Delete the conversation record itself
        try {
            await hardDeleteConv({ conversationId: convId, sessionToken: bearerToken ?? undefined });
        } catch { /* may not exist */ }
    };

    // ── SINGLE-THREAD DELETE (thread header trash) ──────────────────────
    // ROUTES BY TYPE (messaging audit): the old handler always called
    // deleteInboundMessage — whose validator only accepts
    // atrium_inbound_messages ids. On a client/resident conversation it
    // rejected the conversation id (unhandled rejection, nothing visibly
    // happened); on a legacy portal message the failure was silently
    // swallowed. Each type now reaches the mutation that actually
    // deletes it.
    const handleDeleteThread = async () => {
        if (!selectedInboundMsg) return;
        if (selectedInboundMsg._inboxType === 'conversation') {
            const conv = (portalConversations as any[]).find((c: any) => String(c._id) === String(selectedInboxId));
            const name = conv?.participantName || 'this contact';
            const ok = await confirm({
                title: 'Delete this conversation?',
                message: `The conversation with ${name} and all its messages will be permanently removed. This action cannot be undone.`,
                confirmLabel: 'Delete',
                cancelLabel: 'Cancel',
                danger: true,
            });
            if (!ok) return;
            try {
                await deleteConversationCascade(String(selectedInboxId));
                addToast('Conversation deleted.', { type: 'success' });
                setSelectedConvIds(prev => {
                    const next = new Set(prev);
                    next.delete(String(selectedInboxId));
                    return next;
                });
                setSelectedInboxId(null);
                setSelectedSection(null);
            } catch (err: any) {
                addToast(err?.message || 'Failed to delete conversation.', { type: 'error' });
            }
            return;
        }
        if (selectedInboundMsg._inboxType === 'portal') {
            const ok = await confirm({
                title: 'Delete this message?',
                message: 'This message will be removed from the inbox. A record will be retained for compliance.',
                confirmLabel: 'Delete',
                cancelLabel: 'Cancel',
                danger: true,
            });
            if (!ok) return;
            try {
                // Legacy portal message → the portal soft-delete (NOT the
                // inbound-message delete, which rejected this id).
                await adminDeletePortalMsg({
                    messageId: String(selectedInboundMsg._id),
                    adminId: currentUser?.id || '',
                    firmId: currentUser?.firmId || '',
                    sessionToken: bearerToken ?? undefined,
                });
                addToast('Message deleted.', { type: 'success' });
                setSelectedInboxId(null);
                setSelectedSection(null);
            } catch (err: any) {
                addToast(err?.message || 'Failed to delete message.', { type: 'error' });
            }
            return;
        }
        // Inbound WhatsApp/Email row — the only type the old code handled.
        const ok = await confirm({
            title: 'Delete this message?',
            message: 'This message will be permanently removed from the inbox.',
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel',
            danger: true,
        });
        if (!ok) return;
        try {
            await deleteInboundMessage({ messageId: selectedInboundMsg._id as any, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
            addToast('Message deleted.', { type: 'success' });
            setSelectedInboxId(null);
            setSelectedSection(null);
        } catch (err: any) {
            addToast(err?.message || 'Failed to delete message.', { type: 'error' });
        }
    };

    // Toggle a conversation's selection checkbox
    const toggleConvSelection = (convId: string, e: React.MouseEvent) => {
        e.stopPropagation(); // Don't trigger the conversation open onClick
        setSelectedConvIds(prev => {
            const next = new Set(prev);
            if (next.has(convId)) next.delete(convId);
            else next.add(convId);
            return next;
        });
    };

    // Select all conversations — both Client and Resident rows carry the
    // selection checkbox and the bulk cascade is role-agnostic, so the
    // old `participantRole !== 'Client'` exclusion (dead code from Task 15's
    // first cut) only made "Select all" silently skip client threads.
    const selectAllConversations = () => {
        setSelectedConvIds(new Set<string>(
            (portalConversations as any[]).map((c: any) => String(c._id))
        ));
    };

    // Clear selection
    const clearSelection = () => setSelectedConvIds(new Set());

    // Bulk delete selected conversations + their messages
    const handleBulkDeleteConversations = async () => {
        if (selectedConvIds.size === 0 || isBulkDeleting) return;
        const ok = await confirm({
            title: `Delete ${selectedConvIds.size} conversation${selectedConvIds.size > 1 ? 's' : ''}?`,
            message: 'All messages in these conversations will be permanently removed. This action cannot be undone.',
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel',
            danger: true,
        });
        if (!ok) return;
        setIsBulkDeleting(true);
        try {
            for (const convId of selectedConvIds) {
                try {
                    await deleteConversationCascade(convId);
                } catch (e) {
                    console.warn('[MessagesView] Bulk delete failed for conversation:', convId, e);
                }
            }
            addToast(`Deleted ${selectedConvIds.size} conversation${selectedConvIds.size > 1 ? 's' : ''}.`, { type: 'success' });
            setSelectedConvIds(new Set());
            setSelectedInboxId(null);
            setSelectedSection(null);
        } catch (err: any) {
            addToast(err.message || 'Failed to delete conversations.', { type: 'error' });
        } finally {
            setIsBulkDeleting(false);
        }
    };

    // R27 MESSAGES READ MODEL (owner report: "I could see on the left panel
    // — Messages — that there were 4 messages, but when I clicked Messages,
    // the notification badges disappeared and it was not clear which
    // messages were newly received; the badge should only disappear once
    // the message is OPENED").
    //
    // The old model auto-marked EVERYTHING read the moment the page opened,
    // which destroyed the signal before the admin ever saw it. Opening the
    // page now changes NOTHING. Read state only changes when a specific
    // thread is opened, via the row handlers that already exist:
    //   • flat inbound rows  → markInboundRead (line ~1590)
    //   • portal conversations → markConvReadByAdmin + markConversationNotifsRead
    //   • team DMs           → handleMarkNotificationsRead(notifIds)
    // The per-section unread counts + per-row bold/badges (already rendered
    // by SectionHeader and the row markup) now actually persist until each
    // thread is opened, and the sidebar badge (Sidebar, computed live from
    // the same queries) drops one thread at a time.

    // ── Sub-thread state ──
    // When the admin taps "Reply" on a specific ticket's inline controls,
    // we set activeThreadTicketId so the reply is grouped under that ticket.
    // null = general conversation reply (no sub-thread).
    const [activeThreadTicketId, setActiveThreadTicketId] = useState<string | null>(null);

    // ── Inbox reply handler ──
    const handleInboxReply = async () => {
        if ((!inboxReply.trim() && adminAttachments.length === 0) || !selectedInboundMsg) return;
        setIsSendingReply(true);
        try {
            // Conversation-based portal messages: use sendAdminReply
            if (selectedInboundMsg._inboxType === 'conversation') {
                await sendAdminReply({
                    conversationId: selectedInboxId!,
                    firmId,
                    adminId: currentUser?.id || '',
                    adminName: currentUser?.name || 'Admin',
                    content: inboxReply.trim(),
                    attachments: adminAttachments.length > 0 ? adminAttachments.map(a => a.storageId) : undefined,
                    attachmentNames: adminAttachments.length > 0 ? adminAttachments.map(a => a.name) : undefined,
                    threadTicketId: activeThreadTicketId || undefined,
                    // STRICT-IDENTITY FIX (messaging audit): this call went out
                    // WITHOUT the bearer — requireStaffCaller rejected every
                    // general conversation reply with "Unauthenticated" while
                    // ticket-thread replies worked (InlineTicketReply passed
                    // it). Same Round A2 pattern as every other call here.
                    userEmail: currentUser?.email,
                    sessionToken: (bearerToken ?? undefined) || undefined,
                });
                addToast('Reply sent.', { type: 'success' });
                setInboxReply('');
                setAdminAttachments([]);
                return;
            }

            // Legacy portal messages: use the old reply mutation
            if (selectedInboundMsg._inboxType === 'portal') {
                await replyToPortal({
                    messageId: selectedInboxId as any,
                    replyContent: inboxReply.trim(),
                    replierName: currentUser?.name || 'Admin',
                    // ROUND A2: server verifies the staff session + firm.
                    sessionToken: bearerToken ?? undefined,
                });
                addToast('Reply sent to portal user.', { type: 'success' });
                setInboxReply('');
                return;
            }

            // Inbound messages (WhatsApp/Email)
            const integrationStatus = coreState.firmDetails?.automationSettings?.chakra?.isActive ? 'connected' : 'simulated';
            if (integrationStatus === 'connected') {
                const channel = selectedInboundMsg.channel as any;
                // HANDOFF, not a send: the actual delivery happens in the
                // compose modal (channel routing, template fallback, per-
                // recipient logging). The text the user ALREADY typed carries
                // over — previously it was silently discarded here (the modal
                // opened empty) while the toast below claimed "Reply sent".
                setComposePrefill({
                    tenantName: selectedInboundMsg.senderName,
                    tenantEmail: channel === 'email' ? selectedInboundMsg.senderContact : undefined,
                    tenantPhone: channel === 'whatsapp' ? selectedInboundMsg.senderContact : undefined,
                    channel,
                    message: inboxReply.trim() || undefined,
                });
                setShowCompose(true);
                // Keep the composer text as the user's draft — if they cancel
                // the compose modal nothing is lost.
                addToast('Continue in the compose window — your message carried over. Review and send.', { type: 'info', duration: 5000 });
                return;
            } else {
                // Save to audit log so reply is not lost
                try {
                    await logAutomation({
                        firmId,
                        userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                        unitId: selectedInboundMsg.unitId || undefined,
                        tenantId: selectedInboundMsg.tenantId || undefined,
                        messageType: 'custom' as any,
                        channel: selectedInboundMsg.channel || 'whatsapp',
                        recipient: selectedInboundMsg.senderContact || selectedInboundMsg.senderName || '',
                        messageContent: inboxReply.trim(),
                        messagePreview: inboxReply.trim().substring(0, 80),
                        direction: 'outbound',
                        senderName: currentUser?.name || 'Admin',
                        status: 'simulated',
                        triggeredBy: 'manual_reply_offline',
                    });
                } catch (e) { console.warn('[Inbox] Could not save reply to audit log:', e); }
                // HONEST FEEDBACK (messaging audit): the reply was NOT
                // delivered — WhatsApp/Email isn't configured, so it was
                // only logged for manual delivery. The old "Reply sent."
                // success toast lied about what happened.
                addToast('Saved to your send log — the channel is not connected, so the reply was not delivered. Finish it from the Sent tab.', { type: 'info', duration: 6000 });
            }
            setInboxReply('');
        } catch (e: any) {
            addToast(e.message || 'Failed to send reply.', { type: 'error' });
        } finally {
            setIsSendingReply(false);
        }
    };

    // ══════════════════════════════════════════════════════════════════════════
    // RENDER: Unified Messaging Hub
    // ══════════════════════════════════════════════════════════════════════════
    if (!currentUser) return null;

    return (
        <div className="flex flex-col h-full w-full bg-white dark:bg-zinc-900 border-x border-slate-200 dark:border-zinc-800">
            {/* ── Page Header (matches Documents/Contacts pattern) ── */}
            <div className="flex-shrink-0 sticky top-0 z-30 glass py-2.5 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-100 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Conversations</h2>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setShowCompose(true)}
                            className="px-4 py-2.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors shadow-sm flex items-center gap-2 text-xs font-bold"
                            aria-label="New Message"
                        >
                            <PlusIcon className="w-4 h-4" /> New Message
                        </button>
                    </div>
                </div>
            </div>
            {/* ── Top Tab Bar ── */}
            <div className="flex-shrink-0 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2 sm:px-4 pt-2">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap">
                    {/* Messages Tab (was "Conversations" / "Inbox") — live 2-way
                        chat threads with clients/residents via the portal.
                        2026-12-17 (owner spec, ChatGPT brief): the PAGE is
                        "Conversations" (matching the nav item); this first
                        sub-tab is "Messages", so the tab bar reads
                        Messages | Notices | Scheduled | Sent. Internal keys
                        ('inbox') and routes are untouched. */}
                    <button
                        onClick={() => setActiveTab('inbox')}
                        className={`flex-shrink-0 flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition-colors ${
                            activeTab === 'inbox'
                                ? 'border-primary-600 text-primary-700 dark:text-primary-400 dark:border-primary-500'
                                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200'
                        }`}
                    >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
                            <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
                        </svg>
                        <span className="hidden sm:inline">Messages</span>
                        {totalInboxUnread > 0 && (
                            <span className="min-w-[18px] h-[18px] bg-red-600 text-white text-2xs font-bold rounded-full flex items-center justify-center shadow-sm">
                                {totalInboxUnread > 9 ? '9+' : totalInboxUnread}
                            </span>
                        )}
                    </button>

                    {/* Notice Board Tab — available for ALL firms (both Vega
                        and Atrium). Admins can post internal notices for
                        their team, and property managers can post resident-
                        facing notices. The NoticeBoardTab handles both. */}
                    {(
                    <button
                        onClick={() => setActiveTab('notices')}
                        className={`flex-shrink-0 flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition-colors ${
                            activeTab === 'notices'
                                ? 'border-amber-600 text-amber-700 dark:text-amber-400 dark:border-amber-500'
                                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200'
                        }`}
                    >
                        <BellIcon className="w-4 h-4" />
                        <span className="hidden sm:inline">Notices</span>
                        {activeNoticesCount > 0 && (
                            <span className="min-w-[18px] h-[18px] bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold rounded-full flex items-center justify-center shadow-sm">
                                {activeNoticesCount > 9 ? '9+' : activeNoticesCount}
                            </span>
                        )}
                    </button>
                    )}

                    {/* Scheduled Tab */}
                    <button
                        onClick={() => setActiveTab('scheduled')}
                        className={`flex-shrink-0 flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition-colors ${
                            activeTab === 'scheduled'
                                ? 'border-primary-600 text-primary-700 dark:text-primary-400 dark:border-primary-500'
                                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200'
                        }`}
                    >
                        <ClockIcon className="w-4 h-4" />
                        <span className="hidden sm:inline">Scheduled</span>
                        {pendingScheduled > 0 && (
                            <span className="min-w-[18px] h-[18px] bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold rounded-full flex items-center justify-center shadow-sm">
                                {pendingScheduled > 9 ? '9+' : pendingScheduled}
                            </span>
                        )}
                    </button>

                    {/* Sent Tab (was "Outbox") — the send history for every
                        channel. MESSAGES OVERHAUL: renamed to "Sent" (the
                        Gmail/Outlook mental model) and made the ONE send-
                        history surface in the app — the Financials audit-trail
                        and Message Logs feeds were removed and point here. */}
                    <button
                        onClick={() => setActiveTab('outbox')}
                        className={`flex-shrink-0 flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition-colors ${
                            activeTab === 'outbox'
                                ? 'border-primary-600 text-primary-700 dark:text-primary-400 dark:border-primary-500'
                                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200'
                        }`}
                    >
                        <SendIcon className="w-4 h-4" />
                        <span className="hidden sm:inline">Sent</span>
                        {/* ROUND 53: unread automation-digest notifications — new
                            automation activity ("Automation sent 3 messages…"),
                            the same rows the outer Messages badge counts. Surfaced
                            HERE so the activity is visible on the tab it concerns,
                            and cleared the moment this tab is visited. */}
                        {automationDigestUnread > 0 && (
                            <span
                                title={`${automationDigestUnread} new automation update${automationDigestUnread === 1 ? '' : 's'} — delivery history is in this tab.`}
                                className="min-w-[18px] h-[18px] bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold rounded-full flex items-center justify-center shadow-sm"
                            >
                                {automationDigestUnread > 9 ? '9+' : automationDigestUnread}
                            </span>
                        )}
                        {failedSendsCount > 0 && (
                            <span className="min-w-[18px] h-[18px] bg-rose-600 text-white text-2xs font-bold rounded-full flex items-center justify-center shadow-sm">
                                {failedSendsCount > 9 ? '9+' : failedSendsCount}
                            </span>
                        )}
                    </button>

                    {/* WhatsApp & Email tab REMOVED — its content (AtriumInbox)
                        has been merged into the Conversations tab. The inbound
                        WhatsApp/Email messages now appear inline in the All
                        Conversations list alongside portal messages. No more
                        separate tab needed. */}
                </div>
            </div>

            {/* ── Tab Content ── */}
            <div className="flex-1 flex overflow-hidden min-h-0 min-w-0">
                {/* ═══ INBOX TAB ═══ */}
                {activeTab === 'inbox' && (
                    <div className="flex w-full h-full min-h-0">
                        {/* Inbox Threads List */}
                        <div className={`${selectedInboxId ? 'hidden md:block' : 'block'} w-full md:w-80 flex flex-col min-h-0 border-r border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden`}>
                            {/* ── Merged header: title + type filters in one row ──
                                Saves vertical space by combining the "All Conversations" title
                                bar with the type filter checkboxes into a single compact row.
                                The mark-all-read button was removed per user request — users
                                can mark individual messages as read by opening them. */}
                            <div className="flex-shrink-0 px-3 py-1.5 border-b border-slate-200 dark:border-zinc-800">
                                {/* Type filter checkboxes — compact pills that fit the panel width */}
                                {((portalConversations as any[]).length > 0 || teamConversationsForInbox.length > 0) && selectedConvIds.size === 0 && (
                                    <div className="flex items-center gap-1 overflow-x-auto custom-scrollbar whitespace-nowrap">
                                        {([
                                            { key: 'team'     as const, label: 'Team',      style: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400',       dot: 'bg-indigo-400' },
                                            { key: 'request'  as const, label: 'Requests',   style: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400',           dot: 'bg-rose-400' },
                                            { key: 'ticket'   as const, label: 'Tickets',    style: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',       dot: 'bg-amber-400' },
                                            { key: 'replied'  as const, label: 'Replied',    style: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',         dot: 'bg-blue-400' },
                                            { key: 'automated' as const, label: 'Automated',  style: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-400',           dot: 'bg-cyan-400' },
                                            { key: 'portal'   as const, label: 'Portal',     style: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400', dot: 'bg-emerald-400' },
                                        ]).map(f => (
                                            <label
                                                key={f.key}
                                                className="inline-flex items-center cursor-pointer select-none flex-shrink-0"
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={typeFilters[f.key]}
                                                    onChange={(e) => setTypeFilters(prev => ({ ...prev, [f.key]: e.target.checked }))}
                                                    className="sr-only"
                                                />
                                                <span className={`text-2xs font-bold px-2 py-1 rounded-full flex items-center gap-1 ${typeFilters[f.key] ? f.style : 'text-slate-400 dark:text-zinc-500 bg-slate-100 dark:bg-zinc-800'}`}>
                                                    <span className={`w-2 h-2 rounded-full ${typeFilters[f.key] ? f.dot : 'bg-slate-300 dark:bg-zinc-600'}`} />
                                                    {f.label}
                                                </span>
                                            </label>
                                        ))}
                                    </div>
                                )}
                            </div>
                            {/* Bulk action bar — shown when conversations are selected */}
                            {selectedConvIds.size > 0 && (
                                <div className="flex-shrink-0 py-2 px-4 border-b border-slate-200 dark:border-zinc-800 bg-emerald-50 dark:bg-emerald-900/20 flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                                        {selectedConvIds.size} of {(portalConversations as any[]).length} selected
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                        {/* Select all / adjust the bulk selection in-bar (was dead
                                            code until this round — selectAllConversations existed
                                            but nothing invoked it). Button primitive per ADR-0004. */}
                                        {selectedConvIds.size < (portalConversations as any[]).length && (
                                            <Button
                                                variant="bare"
                                                onClick={selectAllConversations}
                                                className="px-2 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-100 transition-colors"
                                                title="Select every conversation for bulk deletion"
                                            >
                                                Select all
                                            </Button>
                                        )}
                                        <button
                                            onClick={clearSelection}
                                            className="px-2 py-1 text-xs font-semibold text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            onClick={handleBulkDeleteConversations}
                                            disabled={isBulkDeleting}
                                            className="px-3 py-1.5 text-xs font-bold bg-rose-600 text-white rounded-lg hover:bg-rose-700 transition-colors disabled:opacity-50 flex items-center gap-1"
                                        >
                                            {isBulkDeleting ? (
                                                <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                            ) : (
                                                <TrashIcon className="w-3 h-3" />
                                            )}
                                            Delete
                                        </button>
                                    </div>
                                </div>
                            )}
                            {/* ── Search bar ───────────────────────────────────────────
                                Role-filter pills REMOVED (Aug 2026) — Clients and Residents
                                now have separate accordions below, making the role filter redundant.
                                Only the search input remains for free-text filtering. */}
                            {(portalConversations as any[]).length > 0 && selectedConvIds.size === 0 && (
                                <div className="flex-shrink-0 px-4 py-2 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center gap-2">
                                    {/* Search input */}
                                    <input
                                        type="text"
                                        value={conversationSearch}
                                        onChange={e => setConversationSearch(e.target.value)}
                                        placeholder="Search conversations..."
                                        className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 placeholder:text-slate-500 focus:ring-1 focus:ring-primary-500/30 focus:border-primary-400"
                                    />
                                    {conversationSearch && (
                                        <button
                                            onClick={() => setConversationSearch('')}
                                            className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 flex-shrink-0"
                                        >
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                                        </button>
                                    )}
                                    {/* Bulk-manage entry point: select every conversation
                                        (and every row checkbox) in one tap. Button primitive
                                        per ADR-0004. */}
                                    <Button
                                        variant="bare"
                                        onClick={selectAllConversations}
                                        className="px-2 py-1 text-2xs font-bold text-slate-500 hover:text-primary-600 dark:text-zinc-400 dark:hover:text-primary-400 flex-shrink-0 transition-colors"
                                        title="Select all conversations for bulk delete"
                                    >
                                        Select all
                                    </Button>
                                </div>
                            )}
<div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar flex flex-col">
                                {isInboxLoading ? (
                                    <div className="p-3">
                                        <ListItemSkeleton count={6} />
                                    </div>
                                ) : (() => {
                                    // ─── UNIFIED INBOX LIST ────────────────────────────────────
                                    // Previously this branch was split into two halves:
                                    //   isProperty  → show residents' inbound + resident conversations
                                    //   !isProperty → show client conversations only
                                    // That broke for Komplete (unified) firms where BOTH isProperty
                                    // AND isLegal are true — client conversations were filtered out
                                    // because the property branch excluded participantRole === 'Client'.
                                    //
                                    // Now we always show ALL portal conversations regardless of role.
                                    // WhatsApp/Email inbound messages are shown only when the firm
                                    // has property management (they come from the Atrium inbox).
                                    // Internal client messages (legacy matter-scoped messages) are
                                    // shown only when the firm has legal practice.
                                    //
                                    // Each conversation gets a color-coded badge based on its type:
                                    //   T: → amber "Ticket" (maintenance)
                                    //   R: → red   "Request" (client service request)
                                    //   A: → blue  "Replied" (admin's last reply)
                                    //   (default) → emerald "Portal"

                                    const hasAnyMessages =
                                        atriumInbound.length > 0 ||
                                        (portalConversations as any[]).length > 0 ||
                                        clientMessages.length > 0 ||
                                        teamConversationsForInbox.length > 0;

                                    // If filters have hidden everything but messages DO exist,
                                    // show a "no matches" state instead of the generic empty state.
                                    const hasFilteredMessages =
                                        atriumInbound.length > 0 ||
                                        filteredPortalConversations.length > 0 ||
                                        clientMessages.length > 0 ||
                                        teamConversationsForInbox.length > 0;

                                    if (!hasAnyMessages) {
                                        return (
                                            <div className="flex flex-col items-center justify-center py-16 text-center px-6">
                                                <div className="w-16 h-16 bg-slate-100 dark:bg-zinc-800 rounded-full flex items-center justify-center mb-4">
                                                    <svg className="w-8 h-8 text-slate-300 dark:text-zinc-600" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                                                </div>
                                                <p className="text-sm text-slate-400">No messages yet</p>
                                            </div>
                                        );
                                    }

                                    if (!hasFilteredMessages) {
                                        return (
                                            <div className="flex flex-col items-center justify-center py-12 text-center px-6">
                                                <div className="w-12 h-12 bg-slate-100 dark:bg-zinc-800 rounded-full flex items-center justify-center mb-3">
                                                    <svg className="w-6 h-6 text-slate-300 dark:text-zinc-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
                                                    </svg>
                                                </div>
                                                <p className="text-sm font-medium text-slate-500 dark:text-zinc-400">No conversations match your filters</p>
                                                <button
                                                    onClick={() => setTypeFilters({ request: true, ticket: true, replied: true, automated: true, portal: true, team: true })}
                                                    className="mt-3 px-3 py-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-lg transition-colors"
                                                >
                                                    Show all
                                                </button>
                                            </div>
                                        );
                                    }

                                    return (
                                        <>
                                            {/* ── Section: PracticePro Team (System Inbox) ──────────────────
                                                Pinned at the top — founder replies to user feedback.
                                                2026-09-14: ALWAYS renders (user directive — the section
                                                vanished for users without an existing thread). The row
                                                doubles as the entry point to START a support thread. */}
                                            {(
                                                <>
                                                    <SectionHeader
                                                        icon={<svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" /></svg>}
                                                        label="PracticePro Team"
                                                        count={myFeedback.length}
                                                        isCollapsed={collapsedSections.has('system')}
                                                        onToggle={() => toggleSection('system')}
                                                        accentColor="text-emerald-500"
                                                    />
                                                    {!collapsedSections.has('system') && (
                                                <div
                                                    onClick={() => {
                                                        setSelectedInboxId('system-inbox');
                                                        setSelectedSection('system');
                                                        // Mark feedback reply notifications as read
                                                        const systemNotifs = (coreState.notifications || []).filter(n =>
                                                            n && n.userId === currentUser.id &&
                                                            !n.isRead &&
                                                            n.link?.view === 'messaging' &&
                                                            n.link?.context?.systemInbox
                                                        );
                                                        if (systemNotifs.length > 0) {
                                                            handleMarkNotificationsRead(systemNotifs.map((n: any) => String(n.id || n._id || '')));
                                                        }
                                                    }}
                                                    className={`py-2 px-3 border-b border-slate-100 dark:border-zinc-800 cursor-pointer transition-all duration-200 hover:bg-slate-50 dark:hover:bg-zinc-800 hover:border-primary-500/30 border-l-2 ${selectedInboxId === 'system-inbox' ? 'bg-primary-50 dark:bg-primary-900/20 border-l-primary-500' : 'border-l-transparent'}`}
                                                >
                                                    <div className="flex justify-between items-start mb-1">
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <div className="w-8 h-8 rounded-full bg-primary-100 dark:bg-primary-900/40 flex items-center justify-center flex-shrink-0">
                                                                <svg className="w-4 h-4 text-primary-600 dark:text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 01-1.043 3.296 3.745 3.745 0 01-3.296 1.043A3.745 3.745 0 0112 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 01-3.296-1.043 3.745 3.745 0 01-1.043-3.296A3.745 3.745 0 013 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 011.043-3.296 3.746 3.746 0 013.296-1.043A3.746 3.746 0 0112 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 013.296 1.043 3.746 3.746 0 011.043 3.296A3.745 3.745 0 0121 12z" />
                                                                </svg>
                                                            </div>
                                                            <div className="min-w-0">
                                                                <p className="text-sm font-bold text-slate-900 dark:text-slate-100 font-semibold truncate">PracticePro Team</p>
                                                                <p className="text-2xs text-primary-600 dark:text-primary-400 font-medium uppercase tracking-wider">Support Channel</p>
                                                            </div>
                                                        </div>
                                                        {(coreState.notifications || []).filter(n =>
                                                            n && n.userId === currentUser.id &&
                                                            !n.isRead &&
                                                            n.link?.view === 'messaging' &&
                                                            n.link?.context?.systemInbox
                                                        ).length > 0 && (
                                                            <span className="flex-shrink-0 bg-red-500 text-white text-2xs font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                                                                {(coreState.notifications || []).filter(n =>
                                                                    n && n.userId === currentUser.id &&
                                                                    !n.isRead &&
                                                                    n.link?.view === 'messaging' &&
                                                                    n.link?.context?.systemInbox
                                                                ).length}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {myFeedback[0] ? (
                                                        <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-1 pl-10">
                                                            {myFeedback[0].adminReply || myFeedback[0].message}
                                                        </p>
                                                    ) : (
                                                        <p className="text-xs text-slate-400 dark:text-zinc-500 line-clamp-1 pl-10">
                                                            Message the PracticePro team — questions, bugs, or help getting started
                                                        </p>
                                                    )}
                                                </div>
                                                    )}
                                                </>
                                            )}

                                            {/* ── Section: Inbound WhatsApp & Email (Atrium/Komplete only) ── */}
                                            <div>
                                            {hasPropertyFeatures && (atriumInbound as any[]).length > 0 && (
                                                <>
                                                    <SectionHeader
                                                        icon={<svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" /></svg>}
                                                        label="WhatsApp & Email"
                                                        count={(atriumInbound as any[]).length}
                                                        unreadCount={(atriumInbound as any[]).filter((m: any) => !m.isRead).length}
                                                        isCollapsed={collapsedSections.has('inbound')}
                                                        onToggle={() => toggleSection('inbound')}
                                                        accentColor="text-amber-500"
                                                    />
                                                    {!collapsedSections.has('inbound') && (atriumInbound as any[]).map((msg: any) => (
                                                <div
                                                    key={msg._id}
                                                    onClick={() => { setSelectedInboxId(msg._id); setSelectedSection('flat'); markInboundRead({ messageId: msg._id, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) }); }}
                                                    className={`py-2 px-3 border-b border-slate-100 dark:border-zinc-800 cursor-pointer transition-all hover:bg-slate-50 dark:hover:bg-zinc-800 ${selectedInboxId === msg._id ? 'bg-primary-50 dark:bg-primary-900/20 border-l-2 border-l-primary-500' : ''}`}
                                                >
                                                    <div className="flex justify-between items-start mb-1">
                                                        <div className="flex items-center gap-2">
                                                            {!msg.isRead && <span className="w-2 h-2 rounded-full bg-primary-500 flex-shrink-0" />}
                                                            <span className={`text-sm truncate max-w-[160px] ${!msg.isRead ? 'font-bold text-slate-900 dark:text-white' : 'font-medium text-slate-600 dark:text-zinc-300'}`}>
                                                                {msg.senderName || msg.senderContact}
                                                            </span>
                                                        </div>
                                                        <span className="text-2xs text-slate-400 flex-shrink-0">
                                                            {msg.receivedAt ? new Date(msg.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-1.5 text-2xs mb-1">
                                                        <span className={`px-1.5 py-0.5 rounded uppercase font-bold ${CHANNEL_COLORS[msg.channel] || 'text-slate-500 bg-slate-100'}`}>
                                                            {CHANNEL_LABELS[msg.channel] || msg.channel}
                                                        </span>
                                                        {msg.unitId && <span className="text-slate-400">Unit</span>}
                                                    </div>
                                                    <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2">{msg.content}</p>
                                                </div>
                                                    ))}
                                                </>
                                            )}

                                            </div>
                                            <div>
                                            {/* ── Section: Team Direct Messages ────────────────────────── */}
                                            {typeFilters.team && (
                                                <>
                                                    <SectionHeader
                                                        icon={<svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" /></svg>}
                                                        label="Team DMs"
                                                        count={teamConversationsForInbox.length}
                                                        unreadCount={teamConversationsForInbox.reduce((sum: number, tc: any) => sum + (tc.unreadCount || 0), 0)}
                                                        isCollapsed={collapsedSections.has('team')}
                                                        onToggle={() => toggleSection('team')}
                                                        accentColor="text-indigo-500"
                                                    />
                                                    {!collapsedSections.has('team') && (
                                                        <>
                                                        <button
                                                            onClick={() => setShowTeamMessage(true)}
                                                            className="w-full flex items-center gap-2 px-3 py-2 border-b border-slate-100 dark:border-zinc-800 text-left text-xs font-bold text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/10 transition-colors"
                                                        >
                                                            <PlusIcon className="w-3.5 h-3.5" /> New team message
                                                        </button>
                                                        {teamConversationsForInbox.map((tc: any) => {
                                                const convId = String(tc.conversationId);
                                                const isThisSelected = selectedInboxId === convId && selectedSection === 'team';
                                                // Team rows carry their own indigo identity — not a client-thread tag
                                                const typeStyle = { badge: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400', dot: 'bg-indigo-500', label: 'Team' };
                                                const activeTint = 'bg-indigo-50 dark:bg-indigo-900/20 border-l-indigo-500';
                                                return (
                                                    <div
                                                        key={convId}
                                                        onClick={() => {
                                                            setSelectedInboxId(convId);
                                                            setSelectedSection('team');
                                                            // Clear unread notifications for this conversation
                                                            const notifIds = (coreState.notifications || [])
                                                                .filter((n: any) => !n.isRead && n.userId === (currentUser?.id || currentUser?._id) &&
                                                                    n.link?.view === 'messaging' &&
                                                                    (n.link?.id === convId || n.link?.context?.activeConversationId === convId))
                                                                .map((n: any) => n.id);
                                                            if (notifIds.length > 0) handleMarkNotificationsRead(notifIds);
                                                        }}
                                                        className={`group relative py-2 px-3 border-b border-slate-100 dark:border-zinc-800 cursor-pointer transition-all hover:bg-slate-50 dark:hover:bg-zinc-800 ${isThisSelected ? `border-l-2 ${activeTint}` : ''}`}
                                                    >
                                                        <div className="flex justify-between items-start mb-1">
                                                            <div className="flex items-center gap-2 min-w-0">
                                                                {/* Avatar with online status dot (the "moniker") */}
                                                                <div className="relative flex-shrink-0">
                                                                    <div className="w-7 h-7 rounded-full bg-indigo-100 dark:bg-indigo-900/30 flex items-center justify-center text-indigo-700 dark:text-indigo-400 font-bold text-xs">
                                                                        {tc.otherMemberResolvedName?.charAt(0)?.toUpperCase() || '?'}
                                                                    </div>
                                                                    <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-zinc-900 ${tc.isOnline ? 'bg-green-500' : 'bg-slate-300 dark:bg-zinc-600'}`}></span>
                                                                </div>
                                                                <span className={`text-sm truncate max-w-[100px] ${tc.unreadCount > 0 ? 'font-bold text-slate-900 dark:text-white' : 'font-medium text-slate-600 dark:text-zinc-300'}`}>
                                                                    {tc.otherMemberResolvedName || 'Team member'}
                                                                </span>
                                                                {/* Team badge on same line as name — slimmer profile */}
                                                                <span className={`px-1.5 py-0.5 rounded uppercase font-bold text-2xs ${typeStyle.badge} flex-shrink-0`}>
                                                                    {typeStyle.label}
                                                                </span>
                                                                {tc.unreadCount > 1 && (
                                                                    <span className={`px-1.5 py-0.5 rounded-full text-white font-bold text-2xs ${typeStyle.dot} flex-shrink-0`}>
                                                                        {tc.unreadCount}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            {/* Timestamp — padded right so the hover delete button doesn't overlap it */}
                                                            <span className="text-2xs text-slate-400 flex-shrink-0 mr-7 leading-5">
                                                                {tc.lastMessageAt ? new Date(tc.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                                                            </span>
                                                        </div>
                                                        {/* Message preview — left-aligned with the text content (avatar width + gap) */}
                                                        <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2 pl-9">
                                                            {tc.lastMessagePreview || 'No messages yet'}
                                                        </p>
                                                        {/* Delete conversation button — positioned at right edge, doesn't overlap timestamp (timestamp has mr-7) */}
                                                        <button
                                                            onClick={async (e) => {
                                                                e.stopPropagation();
                                                                const ok = await confirm({
                                                                    title: 'Delete this conversation?',
                                                                    message: `Your conversation with ${tc.otherMember?.name || 'this team member'} will be permanently removed. All messages in it will be deleted.`,
                                                                    confirmLabel: 'Delete',
                                                                    cancelLabel: 'Cancel',
                                                                    danger: true,
                                                                });
                                                                if (!ok) return;
                                                                try {
                                                                    const convMessages = (messages as any[]).filter((m: any) =>
                                                                        (String(m.conversationId) === String(tc.conversationId) || String(m.conversationId) === String(tc._id)) && !m.isDeleted
                                                                    );
                                                                    const messageIds = convMessages.map((m: any) => m.id || m._id);
                                                                    await Promise.all(messageIds.map((mid: string) =>
                                                                        Promise.resolve(handleDeleteMessage(mid, true, currentUser?.id || currentUser?._id || '')).catch(() => {})
                                                                    ));
                                                                    await handleDeleteChat(tc.conversationId, true, currentUser?.id || currentUser?._id || '');
                                                                    if (selectedInboxId === convId) { setSelectedInboxId(null); setSelectedSection(null); }
                                                                    addToast('Conversation deleted.', { type: 'success', duration: 2500 });
                                                                } catch (err: any) {
                                                                    addToast(err?.message || 'Failed to delete conversation.', { type: 'error' });
                                                                }
                                                            }}
                                                            className="absolute top-1/2 right-1.5 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/20 rounded-lg transition-all opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100"
                                                            title="Delete conversation"
                                                            aria-label="Delete conversation"
                                                        >
                                                            <TrashIcon className="w-3.5 h-3.5" />
                                                        </button>
                                                    </div>
                                                );
                                                    })}
                                                        </>
                                                    )}
                                                </>
                                            )}

                                            </div>
                                            <div>
                                            {/* ── Section: Clients (Portal Conversations — Client role) ── */}
                                            {(isLegal || isUnified) && (
                                                <>
                                                    <SectionHeader
                                                        icon={<svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" /></svg>}
                                                        label="Clients"
                                                        count={clientPortalConversations.length}
                                                        unreadCount={clientPortalConversations.reduce((sum: number, conv: any) => sum + (conv.unreadByAdmin || 0), 0)}
                                                        isCollapsed={collapsedSections.has('portal_clients')}
                                                        onToggle={() => toggleSection('portal_clients')}
                                                        accentColor="text-violet-500"
                                                    />
                                                    {!collapsedSections.has('portal_clients') && (
                                                        clientPortalConversations.length > 0 ? clientPortalConversations.map((conv: any) => {
                                                const convId = String(conv._id);
                                                const isSelected = selectedConvIds.has(convId);
                                                const convTag = conversationTagMap.get(String(conv._id)) || 'general';
                                                const typeStyle = CLIENT_THREAD_TAG_STYLES[convTag];
                                                const isThisSelected = selectedInboxId === convId && selectedSection === 'client_tenant';
                                                const activeTint = convTag === 'request'
                                                    ? 'bg-rose-50 dark:bg-rose-900/20 border-l-rose-500'
                                                    : convTag === 'ticket'
                                                    ? 'bg-amber-50 dark:bg-amber-900/20 border-l-amber-500'
                                                    : convTag === 'replied'
                                                    ? 'bg-blue-50 dark:bg-blue-900/20 border-l-blue-500'
                                                    : convTag === 'automated'
                                                    ? 'bg-cyan-50 dark:bg-cyan-900/20 border-l-cyan-500'
                                                    : 'bg-violet-50 dark:bg-violet-900/20 border-l-violet-500';
                                                return (
                                                    <div
                                                        key={conv._id}
                                                        onClick={() => {
                                                            setSelectedInboxId(convId);
                                                            setSelectedSection('client_tenant');
                                                            if ((conv.unreadByAdmin || 0) > 0) markConvReadByAdmin({ conversationId: convId, sessionToken: (bearerToken ?? undefined), });
                                                            // BADGE FIX: clear notifications linked to this thread
                                                            markConversationNotifsRead({
                                                                conversationId: convId,
                                                                userEmail: currentUser?.email,
                                                                sessionToken: (bearerToken ?? undefined) || undefined,
                                                            }).catch(() => {});
                                                        }}
                                                        className={`py-2 px-3 border-b border-slate-100 dark:border-zinc-800 cursor-pointer transition-all hover:bg-slate-50 dark:hover:bg-zinc-800 ${isThisSelected ? `border-l-2 ${activeTint}` : ''} ${isSelected ? 'bg-rose-50 dark:bg-rose-900/10' : ''}`}
                                                    >
                                                        <div className="flex justify-between items-start mb-1">
                                                            <div className="flex items-center gap-2 min-w-0">
                                                                <button
                                                                    onClick={(e) => toggleConvSelection(convId, e)}
                                                                    className={`flex-shrink-0 w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${isSelected ? 'bg-rose-600 border-rose-600' : 'border-slate-300 dark:border-zinc-600 hover:border-rose-500'}`}
                                                                    title={isSelected ? 'Deselect' : 'Select for bulk delete'}
                                                                >
                                                                    {isSelected && (<svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>)}
                                                                </button>
                                                                {(conv.unreadByAdmin || 0) > 0
                                                                    ? <span className={`w-2 h-2 rounded-full ${typeStyle.dot} flex-shrink-0`} />
                                                                    : (conv.lastMessageBy === 'admin' && (
                                                                        // Automated last send → zap glyph (not a "you replied"
                                                                        // checkmark — nothing human happened here).
                                                                        conv.lastMessageIsAutomation === true
                                                                            ? <svg className="w-3 h-3 text-cyan-500 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4.09 12.97a1 1 0 00.77 1.64H9.5l-1.4 6.53a1 1 0 001.72.86l8.09-10.97a1 1 0 00-.77-1.64H12.9l1.05-4.89A1 1 0 0013 2z" /></svg>
                                                                            : <CheckIcon className="w-3 h-3 text-emerald-500 flex-shrink-0" />
                                                                    ))}
                                                                <span className={`text-sm truncate max-w-[140px] ${(conv.unreadByAdmin || 0) > 0 ? 'font-bold text-slate-900 dark:text-white' : 'font-medium text-slate-600 dark:text-zinc-300'}`}>
                                                                    {conv.participantName || 'Unknown'}
                                                                </span>
                                                            </div>
                                                            <span className="text-2xs text-slate-400 flex-shrink-0 mr-7">
                                                                {conv.lastMessageAt ? new Date(conv.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 text-2xs mb-1 flex-wrap">
                                                            <span className={`px-1.5 py-0.5 rounded uppercase font-bold ${typeStyle.badge}`}>
                                                                {typeStyle.label}
                                                            </span>
                                                            {(conv.unreadByAdmin || 0) > 1 && (
                                                                <span className={`px-1.5 py-0.5 rounded-full text-white font-bold ${typeStyle.dot}`}>
                                                                    {conv.unreadByAdmin}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2 pl-9">{conv.lastMessagePreview}</p>
                                                    </div>
                                                );
                                                        }) : (
                                                            <div className="flex flex-col items-center justify-center py-6 text-center">
                                                                <div className="w-10 h-10 bg-slate-100 dark:bg-zinc-800 rounded-full flex items-center justify-center mb-2">
                                                                    <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" /></svg>
                                                                </div>
                                                                <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">No Clients yet</p>
                                                            </div>
                                                        )
                                                    )}
                                                </>
                                            )}

                                            </div>
                                            <div>
                                            {/* ── Section: Residents (Portal Conversations — Tenant role) ── */}
                                            {(hasPropertyFeatures || isUnified) && (
                                                <>
                                                    <SectionHeader
                                                        icon={<svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.5a.75.75 0 00.75.75h4.5a.75.75 0 00.75-.75V15a.75.75 0 01.75-.75h3a.75.75 0 01.75.75v5.25a.75.75 0 00.75.75h4.5a.75.75 0 00.75-.75V9.75M8.25 21h8.25" /></svg>}
                                                        label="Residents"
                                                        count={residentPortalConversations.length}
                                                        unreadCount={residentPortalConversations.reduce((sum: number, conv: any) => sum + (conv.unreadByAdmin || 0), 0)}
                                                        isCollapsed={collapsedSections.has('portal_residents')}
                                                        onToggle={() => toggleSection('portal_residents')}
                                                        accentColor="text-sky-500"
                                                    />
                                                    {!collapsedSections.has('portal_residents') && (
                                                        residentPortalConversations.length > 0 ? residentPortalConversations.map((conv: any) => {
                                                const convId = String(conv._id);
                                                const isSelected = selectedConvIds.has(convId);
                                                const convTag = conversationTagMap.get(String(conv._id)) || 'general';
                                                const typeStyle = CLIENT_THREAD_TAG_STYLES[convTag];
                                                const isThisSelected = selectedInboxId === convId && selectedSection === 'client_tenant';
                                                const activeTint = convTag === 'request'
                                                    ? 'bg-rose-50 dark:bg-rose-900/20 border-l-rose-500'
                                                    : convTag === 'ticket'
                                                    ? 'bg-amber-50 dark:bg-amber-900/20 border-l-amber-500'
                                                    : convTag === 'replied'
                                                    ? 'bg-blue-50 dark:bg-blue-900/20 border-l-blue-500'
                                                    : convTag === 'automated'
                                                    ? 'bg-cyan-50 dark:bg-cyan-900/20 border-l-cyan-500'
                                                    : 'bg-sky-50 dark:bg-sky-900/20 border-l-sky-500';
                                                return (
                                                    <div
                                                        key={conv._id}
                                                        onClick={() => {
                                                            setSelectedInboxId(convId);
                                                            setSelectedSection('client_tenant');
                                                            if ((conv.unreadByAdmin || 0) > 0) markConvReadByAdmin({ conversationId: convId, sessionToken: (bearerToken ?? undefined), });
                                                            // BADGE FIX: clear notifications linked to this thread
                                                            markConversationNotifsRead({
                                                                conversationId: convId,
                                                                userEmail: currentUser?.email,
                                                                sessionToken: (bearerToken ?? undefined) || undefined,
                                                            }).catch(() => {});
                                                        }}
                                                        className={`py-2 px-3 border-b border-slate-100 dark:border-zinc-800 cursor-pointer transition-all hover:bg-slate-50 dark:hover:bg-zinc-800 ${isThisSelected ? `border-l-2 ${activeTint}` : ''} ${isSelected ? 'bg-rose-50 dark:bg-rose-900/10' : ''}`}
                                                    >
                                                        <div className="flex justify-between items-start mb-1">
                                                            <div className="flex items-center gap-2 min-w-0">
                                                                <button
                                                                    onClick={(e) => toggleConvSelection(convId, e)}
                                                                    className={`flex-shrink-0 w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${isSelected ? 'bg-rose-600 border-rose-600' : 'border-slate-300 dark:border-zinc-600 hover:border-rose-500'}`}
                                                                    title={isSelected ? 'Deselect' : 'Select for bulk delete'}
                                                                >
                                                                    {isSelected && (<svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>)}
                                                                </button>
                                                                {(conv.unreadByAdmin || 0) > 0
                                                                    ? <span className={`w-2 h-2 rounded-full ${typeStyle.dot} flex-shrink-0`} />
                                                                    : (conv.lastMessageBy === 'admin' && (
                                                                        // Automated last send → zap glyph (not a "you replied"
                                                                        // checkmark — nothing human happened here).
                                                                        conv.lastMessageIsAutomation === true
                                                                            ? <svg className="w-3 h-3 text-cyan-500 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4.09 12.97a1 1 0 00.77 1.64H9.5l-1.4 6.53a1 1 0 001.72.86l8.09-10.97a1 1 0 00-.77-1.64H12.9l1.05-4.89A1 1 0 0013 2z" /></svg>
                                                                            : <CheckIcon className="w-3 h-3 text-emerald-500 flex-shrink-0" />
                                                                    ))}
                                                                <span className={`text-sm truncate max-w-[140px] ${(conv.unreadByAdmin || 0) > 0 ? 'font-bold text-slate-900 dark:text-white' : 'font-medium text-slate-600 dark:text-zinc-300'}`}>
                                                                    {conv.participantName || 'Unknown'}
                                                                </span>
                                                            </div>
                                                            <span className="text-2xs text-slate-400 flex-shrink-0 mr-7">
                                                                {conv.lastMessageAt ? new Date(conv.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 text-2xs mb-1 flex-wrap">
                                                            <span className={`px-1.5 py-0.5 rounded uppercase font-bold ${typeStyle.badge}`}>
                                                                {typeStyle.label}
                                                            </span>
                                                            {(conv.unreadByAdmin || 0) > 1 && (
                                                                <span className={`px-1.5 py-0.5 rounded-full text-white font-bold ${typeStyle.dot}`}>
                                                                    {conv.unreadByAdmin}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2 pl-9">{conv.lastMessagePreview}</p>
                                                    </div>
                                                );
                                                        }) : (
                                                            <div className="flex flex-col items-center justify-center py-6 text-center">
                                                                <div className="w-10 h-10 bg-slate-100 dark:bg-zinc-800 rounded-full flex items-center justify-center mb-2">
                                                                    <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.5a.75.75 0 00.75.75h4.5a.75.75 0 00.75-.75V15a.75.75 0 01.75-.75h3a.75.75 0 01.75.75v5.25a.75.75 0 00.75.75h4.5a.75.75 0 00.75-.75V9.75M8.25 21h8.25" /></svg>
                                                                </div>
                                                                <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">No Residents yet</p>
                                                            </div>
                                                        )
                                                    )}
                                                </>
                                            )}

                                            </div>
                                            <div>
                                            {/* ── Section: Client Messages (Legacy, Vega only) ── */}
                                            {!isProperty && clientMessages.filter((m: any) => !m.isRead).length > 0 && (
                                                <>
                                                    <SectionHeader
                                                        icon={<svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" /></svg>}
                                                        label="Matter Messages"
                                                        count={clientMessages.filter((m: any) => !m.isRead).length}
                                                        isCollapsed={collapsedSections.has('client')}
                                                        onToggle={() => toggleSection('client')}
                                                        accentColor="text-violet-500"
                                                    />
                                                    {!collapsedSections.has('client') && clientMessages
                                                .filter((m: any) => !m.isRead)
                                                .map((msg: any) => (
                                                    <div
                                                        key={msg.id}
                                                        onClick={() => { navigateTo('matterDetail', msg.matterId, { initialTab: 'messages' }); }}
                                                        className="py-2 px-3 border-b border-slate-100 dark:border-zinc-800 cursor-pointer transition-all hover:bg-slate-50 dark:hover:bg-zinc-800"
                                                    >
                                                        <div className="flex justify-between items-start mb-1">
                                                            <span className="text-sm font-bold text-slate-900 dark:text-white truncate max-w-[200px]">Client Message</span>
                                                            <span className="text-2xs text-slate-400 flex-shrink-0">{msg.timestamp ? timeAgo(msg.timestamp) : ''}</span>
                                                        </div>
                                                        <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2">{msg.content}</p>
                                                    </div>
                                                ))}
                                                </>
                                            )}
                                            </div>
                                        </>
                                    );
                                })()}
                            </div>
                        </div>

                        {/* Inbox Thread Detail — bounded to viewport, no spillover */}
                        <div className={`${selectedInboxId ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 min-h-0 overflow-hidden bg-slate-50 dark:bg-zinc-950`}>
                            {/* ── TEAM CHAT THREAD (rendered when a team conversation is selected from the unified inbox) ── */}
                            {selectedSection === 'team' && selectedInboxId && (() => {
                                const tc = teamConversationsForInbox.find((t: any) => String(t.conversationId) === String(selectedInboxId));
                                if (!tc) {
                                    // Check if team conversations are still loading.
                                    // coreState.chatConversations is hydrated in Phase B
                                    // (getFirmData). If it's empty AND we have a selected
                                    // conversation ID (e.g., from a notification deep-link),
                                    // show a loading spinner instead of the misleading
                                    // "Select a conversation" placeholder.
                                    const portalMatchLoading = portalConversationsResult === undefined ||
                                        (portalConversations as any[]).some((c: any) => String(c._id) === String(selectedInboxId));
                                    const teamConvsLoading = portalMatchLoading || (!(coreState.chatConversations && coreState.chatConversations.length > 0) && !isDataLoaded);
                                    return (
                                        <div className="flex-1 flex flex-col items-center justify-center text-slate-400 dark:text-zinc-600 p-8 text-center">
                                            {teamConvsLoading ? (
                                                <>
                                                    <div className="w-10 h-10 border-2 border-slate-300 dark:border-zinc-700 border-t-primary-600 rounded-full animate-spin mb-4"></div>
                                                    <p className="text-sm font-medium text-slate-500 dark:text-zinc-400">Loading conversation…</p>
                                                </>
                                            ) : (
                                                <>
                                                    <p className="text-sm text-slate-400">Conversation not found</p>
                                                    <p className="text-xs text-slate-400 mt-1">It may have been deleted</p>
                                                </>
                                            )}
                                        </div>
                                    );
                                }
                                // Unified model: chatMessages rows → UnifiedMessage (epoch-ms
                                // sentAt, resolved isMe) — sorted through the shared helper so
                                // string/number timestamp divergence is handled at ONE boundary.
                                const convMessages = sortUnifiedMessages(
                                    (messages as any[])
                                        .filter((m: any) => (String(m.conversationId) === String(selectedInboxId) || String(m.conversationId) === String(tc._id)) && !m.isDeleted)
                                        .map((m: any) => normalizeChatMessage(m, currentUser))
                                );
                                return (
                                    <>
                                        {/* Team chat header — with online status + clear-all */}
                                        <div className="flex-shrink-0 px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex items-center gap-3 bg-white dark:bg-zinc-900">
                                            <button onClick={() => { setSelectedInboxId(null); setSelectedSection(null); }} className="md:hidden p-2 -ml-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-700 rounded-full flex-shrink-0">
                                                <ChevronRightIcon className="w-5 h-5 rotate-180" />
                                            </button>
                                            <div className="flex-shrink-0">
                                                <div className="w-9 h-9 rounded-full bg-indigo-100 dark:bg-indigo-900/30 flex items-center justify-center text-indigo-700 dark:text-indigo-400 font-bold text-sm">
                                                    {tc.otherMemberResolvedName?.charAt(0)?.toUpperCase() || '?'}
                                                </div>
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{tc.otherMemberResolvedName || 'Unknown'}</p>
                                                <p className="text-xs text-slate-400 flex items-center gap-1">
                                                    {tc.isOnline ? (
                                                        <><span className="w-1.5 h-1.5 rounded-full bg-green-500 inline-block"></span> Active now</>
                                                    ) : tc.otherMemberId ? (
                                                        <>{(() => {
                                                            const lastSeen = getPeerLastSeen(tc.otherMemberId);
                                                            if (lastSeen > 0) {
                                                                const diff = Date.now() - lastSeen;
                                                                const mins = Math.floor(diff / 60000);
                                                                if (mins < 1) return 'Last seen just now';
                                                                if (mins < 60) return `Last seen ${mins}m ago`;
                                                                const hours = Math.floor(mins / 60);
                                                                if (hours < 24) return `Last seen ${hours}h ago`;
                                                                return `Last seen ${new Date(lastSeen).toLocaleDateString('en-NG', { month: 'short', day: 'numeric' })}`;
                                                            }
                                                            return tc.otherMember?.role || '';
                                                        })()}</>
                                                    ) : (
                                                        <>{tc.otherMember?.role || ''}</>
                                                    )}
                                                </p>
                                            </div>
                                            {convMessages.length > 0 && (
                                                <button
                                                    onClick={async () => {
                                                        const ok = await confirm({
                                                            title: 'Clear all messages?',
                                                            message: `All ${convMessages.length} message(s) in this conversation will be permanently deleted. The conversation itself will remain.`,
                                                            confirmLabel: 'Clear all',
                                                            cancelLabel: 'Cancel',
                                                            danger: true,
                                                        });
                                                        if (!ok) return;
                                                        try {
                                                            const messageIds = convMessages.map((m: any) => m.id || m._id);
                                                            await Promise.all(messageIds.map((mid: string) =>
                                                                Promise.resolve(handleDeleteMessage(mid, true, currentUser?.id || currentUser?._id || '')).catch(() => {})
                                                            ));
                                                            addToast('All messages cleared.', { type: 'success', duration: 2500 });
                                                        } catch (err: any) {
                                                            addToast(err?.message || 'Failed to clear messages.', { type: 'error' });
                                                        }
                                                    }}
                                                    className="flex items-center gap-1 px-2.5 py-1.5 text-2xs font-bold text-slate-500 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/20 rounded-lg transition-colors flex-shrink-0"
                                                    title="Clear all messages in this conversation"
                                                    aria-label="Clear all messages"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                    <span className="hidden sm:inline">Clear all</span>
                                                </button>
                                            )}
                                        </div>
                                        {/* Messages — shared MessageThread (variant 'team').
                                            Day dividers, sender grouping, auto-scroll and the
                                            jump-to-bottom affordance come from MessageThread; the
                                            interactive bubble (copy/edit/delete menu) stays
                                            ChatMessageBubble via the renderBubble slot. */}
                                        <MessageThread
                                            className="ticket-body-scroll bg-white dark:bg-zinc-900"
                                            variant="team"
                                            threadKey={String(selectedInboxId)}
                                            messages={convMessages}
                                            emptyState={<div className="flex items-center justify-center h-full text-slate-400 text-sm">No messages yet. Start the conversation below.</div>}
                                            renderBubble={(m) => (
                                                <ChatMessageBubble
                                                    content={m.content}
                                                    timestamp={m.sentAt}
                                                    isMe={m.isMe}
                                                    isEdited={m.isEdited}
                                                    isEditing={editingMessageId === m.id}
                                                    onCancelEdit={() => setEditingMessageId(null)}
                                                    onStartEdit={() => setEditingMessageId(m.id)}
                                                    onEdit={async (newContent) => {
                                                        try {
                                                            await handleEditMessage(m.id, newContent);
                                                            setEditingMessageId(null);
                                                            addToast('Message updated.', { type: 'success', duration: 2500 });
                                                        } catch (err: any) {
                                                            addToast(err?.message || 'Failed to edit message.', { type: 'error' });
                                                        }
                                                    }}
                                                    onDelete={async () => {
                                                        const ok = await confirm({
                                                            title: 'Delete this message?',
                                                            message: 'This message will be permanently removed from the conversation.',
                                                            confirmLabel: 'Delete',
                                                            cancelLabel: 'Cancel',
                                                            danger: true,
                                                        });
                                                        if (!ok) return;
                                                        try {
                                                            await handleDeleteMessage(m.id, true, currentUser?.id || currentUser?._id || '');
                                                            addToast('Message deleted.', { type: 'success', duration: 2500 });
                                                        } catch (err: any) {
                                                            addToast(err?.message || 'Failed to delete message.', { type: 'error' });
                                                        }
                                                    }}
                                                />
                                            )}
                                        />
                                        {/* Reply input — uses .chat-input-dock for correct bottom-nav spacing */}
                                        <div className="flex-shrink-0 p-2 sm:p-3 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 chat-input-dock">
                                            {/* Hidden file input for attachments */}
                                            <input
                                                type="file"
                                                ref={teamFileInputRef}
                                                onChange={async (e) => {
                                                    const file = e.target.files?.[0];
                                                    if (!file) return;
                                                    try {
                                                        const postUrl = await generateUploadUrl({ sessionToken: (bearerToken ?? undefined) || undefined });
                                                        const res = await fetch(postUrl, { method: 'POST', body: file });
                                                        if (!res.ok) throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
                                                        const { storageId } = await res.json();
                                                        if (storageId) setTeamAttachments(prev => [...prev, { storageId, name: file.name }]);
                                                    } catch (uploadErr: any) {
                                                        surfaceUploadError(addToast, file, uploadErr);
                                                    } finally {
                                                        if (teamFileInputRef.current) teamFileInputRef.current.value = '';
                                                    }
                                                }}
                                                multiple
                                                className="hidden"
                                            />
                                            <AutoExpandingChatInput
                                                    value={teamReplyText}
                                                    onChange={setTeamReplyText}
                                                    leadingSlot={
                                                        <VoxTrigger
                                                            vox={teamVox}
                                                            ariaLabelPrefix="Team message"
                                                            reformatAvailable={!!teamReplyText.trim()}
                                                            iconOnly
                                                            className="shrink-0"
                                                        />
                                                    }
                                                    attachments={teamAttachments}
                                                    onRemoveAttachment={(i) => setTeamAttachments(prev => prev.filter((_, j) => j !== i))}
                                                    onAttachClick={() => teamFileInputRef.current?.click()}
                                                    onSend={async () => {
                                                        if (!teamReplyText.trim() && teamAttachments.length === 0) return;
                                                        if (!selectedInboxId) { addToast('No conversation selected. Please select a conversation first.', { type: 'info' }); return; }
                                                        const text = teamReplyText.trim();
                                                        const attachments = [...teamAttachments];
                                                        setTeamReplyText('');
                                                        setTeamAttachments([]);
                                                        try {
                                                            await sendChatMessageMutation({
                                                                conversationId: selectedInboxId || '',
                                                                content: text || (attachments.length > 0 ? '(file attachment)' : ''),
                                                                authorId: currentUser?._id || currentUser?.id || '',
                                                                authorName: currentUser?.name || '',
                                                                userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                                                                // FIX: Pass attachment storage IDs and names so recipients
                                                                // can see and download the files. Previously attachments were
                                                                // uploaded to Convex storage but the storageId was discarded
                                                                // — files were silently lost.
                                                                // REGRESSION GUARD (messages-don't-send bug): send these ONLY
                                                                // when non-empty. `.map()` on an empty array produces `[]`,
                                                                // which is still a payload field — the old backend validator
                                                                // rejected it and EVERY text-only team DM failed with
                                                                // ArgumentValidationError "extra field 'attachmentNames'".
                                                                attachments: attachments.length > 0 ? attachments.map(a => a.storageId) : undefined,
                                                                attachmentNames: attachments.length > 0 ? attachments.map(a => a.name) : undefined,
                                                                idempotencyKey: uuidv4(),
                                                            });
                                                        } catch (err: any) { console.error('[Team chat] Reply failed:', err); addToast(err?.message || 'Failed to send message. Please try again.', { type: 'error' }); }
                                                    }}
                                                    placeholder="Type a message..."
                                                    sendDisabled={!teamReplyText.trim() && teamAttachments.length === 0}
                                                    sendIcon={<SendIcon />}
                                                    sendAriaLabel="Send team message"
                                                    containerClassName="flex-1 min-w-0"
                                                />
                                        </div>
                                    </>
                                );
                            })()}
                            {/* ── PORTAL / INBOUND THREAD (original inbox detail) ── */}
                            {selectedSection !== 'team' && selectedInboundMsg ? (
                                <>
                                    {/* Thread Header — adaptive flex, no hardcoded heights */}
                                    <div className="flex-shrink-0 min-h-[3.5rem] py-2 px-4 border-b border-slate-200 dark:border-zinc-700 flex items-center justify-between gap-2 bg-white dark:bg-zinc-800 z-20">
                                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                            <button onClick={() => setSelectedInboxId(null)} className="md:hidden p-2 -ml-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-700 rounded-full flex-shrink-0">
                                                <ChevronRightIcon className="w-5 h-5 rotate-180" />
                                            </button>
                                            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-xs flex-shrink-0 ${getUserColor(selectedInboundMsg.senderName || 'U')}`}>
                                                {getInitials(selectedInboundMsg.senderName || 'U')}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <h3 className="font-bold text-slate-900 dark:text-white text-sm truncate">{selectedInboundMsg.senderName || selectedInboundMsg.senderContact}</h3>
                                                <div className="flex items-center gap-1.5 text-2xs flex-wrap mt-0.5">
                                                    <span className={`px-1.5 py-0.5 rounded uppercase font-bold flex-shrink-0 ${CHANNEL_COLORS[selectedInboundMsg.channel]}`}>
                                                        {CHANNEL_LABELS[selectedInboundMsg.channel] || selectedInboundMsg.channel}
                                                    </span>
                                                    {selectedSection === 'client_tenant' && (() => {
                                                        const conv = (portalConversations as any[]).find((c: any) => String(c._id) === selectedInboxId);
                                                        if (!conv) return null;
                                                        const convTag = conversationTagMap.get(String(selectedInboxId)) || 'general';
                                                        const typeStyle = CLIENT_THREAD_TAG_STYLES[convTag];
                                                        return (
                                                            <span className={`px-1.5 py-0.5 rounded uppercase font-bold flex-shrink-0 ${typeStyle.badge}`}>
                                                                {typeStyle.label}
                                                            </span>
                                                        );
                                                    })()}
                                                    <span className="text-slate-400 truncate min-w-0">{selectedInboundMsg.senderContact}</span>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1 flex-shrink-0">
                                            {selectedInboundMsg._inboxType === 'portal' && selectedInboundMsg.status === 'replied' && (
                                                <span className="hidden sm:flex items-center gap-1 px-2 py-1 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 text-2xs font-bold rounded-lg">
                                                    <CheckIcon className="w-3 h-3" /> Replied
                                                </span>
                                            )}
                                            <button
                                                onClick={handleDeleteThread}
                                                className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors flex-shrink-0"
                                                title={selectedInboundMsg._inboxType === 'conversation' ? 'Delete this conversation' : 'Delete this message'}
                                                aria-label={selectedInboundMsg._inboxType === 'conversation' ? 'Delete this conversation' : 'Delete this message'}
                                            >
                                                <TrashIcon className="w-4 h-4" />
                                            </button>
                                        </div>
                                    </div>

                                    {/* Message Content — Conversation View
                                        flex: 1 1 0% + min-h-0 forces Safari to bound
                                        the scroll container to viewport height.

                                        SCROLL FIX (2026-09-14): previously the shared
                                        MessageThread was nested INSIDE this outer
                                        overflow-y-auto div, so MessageThread's own
                                        scroller never actually scrolled — its onScroll
                                        never fired, isAtBottom stayed true, the auto-
                                        scroll effect fired on every re-render and the
                                        thread kept forcing the admin back to the bottom
                                        ("no matter what I do it just keeps forcing its
                                        way back down"). Now the conversation branch
                                        renders MessageThread DIRECTLY in the flex column
                                        — its root is the one true scroller (identical to
                                        the working team-DM thread). The legacy branch
                                        keeps the old scroll wrapper. */}
                                    {selectedInboundMsg._inboxType === 'conversation' ? (
                                        (() => {
                                            // BUG FIX (Task 12): Filter out isDeleted messages — the
                                            // adminDeletePortalMessage mutation marks them as isDeleted:true
                                            // but getConversationMessages still returns them. Without
                                            // this filter, deleted messages would stay visible forever.
                                            const threadMsgs = sortUnifiedMessages(
                                                ((conversationMessages as any[]) || [])
                                                    .filter((msg: any) => !msg.isDeleted)
                                                    .map((msg: any) => normalizePortalMessage(msg, currentUser))
                                            );
                                            return (
                                                <MessageThread
                                                    className="bg-white dark:bg-zinc-900"
                                                    innerClassName="max-w-2xl mx-auto w-full box-border"
                                                    variant="client_tenant"
                                                    threadKey={String(selectedInboxId)}
                                                    messages={threadMsgs}
                                                            emptyState={<div className="flex flex-col items-center justify-center py-16 text-center"><p className="text-sm text-slate-400">No messages in this conversation yet.</p></div>}
                                                            renderBubbleContent={(m) => (
                                                                <MessageContent content={m.content} isAdmin={m.isMe} />
                                                            )}
                                                            canDeleteMessage={() => true}
                                                            onDeleteMessage={async (m) => {
                                                                // Soft-delete for compliance; admin may delete any
                                                                // message in a portal conversation (cross-firm guarded).
                                                                const ok = await confirm({
                                                                    title: 'Delete this message?',
                                                                    message: 'The message will be removed from this conversation. A record will be retained for compliance.',
                                                                    confirmLabel: 'Delete',
                                                                    cancelLabel: 'Cancel',
                                                                    danger: true,
                                                                });
                                                                if (!ok) return;
                                                                try {
                                                                    await adminDeletePortalMsg({
                                                                        messageId: String(m.id),
                                                                        adminId: currentUser?.id || '',
                                                                        firmId: currentUser?.firmId || '',
                                                                        // ROUND A2: server verifies the staff session.
                                                                        sessionToken: bearerToken ?? undefined,
                                                                    });
                                                                    addToast('Message deleted.', { type: 'success', duration: 2500 });
                                                                } catch (err: any) {
                                                                    addToast(err.message || 'Failed to delete message.', { type: 'error' });
                                                                }
                                                            }}
                                                            renderAboveBubble={(m) => {
                                                                // AUTOMATION PROVENANCE (2026-09-14): engine-sent messages
                                                                // wear a zap badge naming the workflow + step, and link to
                                                                // the delivery trail in Scheduled. Previously they looked
                                                                // like ordinary admin messages (only an "Automated:" subject
                                                                // prefix) and the conversation was falsely tagged "Replied".
                                                                const raw = (m as any).raw;
                                                                if (raw?.isAutomation) {
                                                                    const wfName = AUTOMATION_WORKFLOW_LABELS[String(raw.workflowKey)] || raw.workflowKey || 'Automation';
                                                                    return (
                                                                        <div className="mb-1.5">
                                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-400" title={`${wfName}${raw.stepKey ? ` · step ${raw.stepKey}` : ''} — scheduled message sent automatically. Delivery history: Messages → Sent.`}>
                                                                                <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4.09 12.97a1 1 0 00.77 1.64H9.5l-1.4 6.53a1 1 0 001.72.86l8.09-10.97a1 1 0 00-.77-1.64H12.9l1.05-4.89A1 1 0 0013 2z" /></svg>
                                                                                Automated · {wfName}{raw.stepKey ? ` · ${raw.stepKey.replace(/_/g, ' ')}` : ''}
                                                                            </span>
                                                                        </div>
                                                                    );
                                                                }
                                                                return (m.linkedTicketId || m.linkedRequestId) ? (
                                                                    <div className="mb-1.5">
                                                                        <span className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-2xs font-bold ${m.linkedTicketId ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' : 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'}`}>
                                                                            {m.linkedTicketId ? 'T:' : 'R:'} {m.requestTypeLabel || (m.linkedTicketId ? 'Ticket' : 'Request')}
                                                                        </span>
                                                                    </div>
                                                                ) : null;
                                                            }}
                                                            renderBelowBubble={(m) => {
                                                                const raw = (m as any).raw;
                                                                const isSentryRequest = !m.isMe && (
                                                                    raw?.requestActionType === 'sentry_pass_enable' ||
                                                                    raw?.subject === 'Sentry Pass Enablement Request' ||
                                                                    /sentry pass be enabled/i.test(m.content || '')
                                                                );
                                                                const msgTicketId = m.linkedTicketId || m.linkedRequestId;
                                                                if (!msgTicketId && !isSentryRequest) return null;
                                                                const actionStatus = raw?.requestActionStatus || 'pending';
                                                                const isDecidingThis = decidingSentryMsgId === String(m.id);
                                                                const handleSentryDecision = async (decision: 'activate' | 'decline') => {
                                                                    if (isDecidingThis) return;
                                                                    setDecidingSentryMsgId(String(m.id));
                                                                    try {
                                                                        await decideResidentSentryPass({
                                                                            messageId: m.id as any,
                                                                            decision,
                                                                            firmId,
                                                                            adminId: currentUser?.id || '',
                                                                            adminName: currentUser?.name || 'Property Manager',
                                                                            sessionToken: bearerToken ?? undefined,
                                                                            userEmail: currentUser?.email,
                                                                        });
                                                                        addToast(
                                                                            decision === 'activate'
                                                                                ? 'Sentry Pass activated! The resident has been notified.'
                                                                                : 'Sentry Pass request declined.',
                                                                            { type: decision === 'activate' ? 'success' : 'info' }
                                                                        );
                                                                    } catch (err: any) {
                                                                        addToast(err?.message || 'Failed to update Sentry Pass request.', { type: 'error' });
                                                                    } finally {
                                                                        setDecidingSentryMsgId(null);
                                                                    }
                                                                };
                                                                const msgTicketInfo = msgTicketId ? linkedTickets.find(t => t.id === String(msgTicketId)) : undefined;
                                                                const msgTicketRecord = msgTicketId ? linkedTicketRecords[String(msgTicketId)] : undefined;
                                                                const isReplyingToThis = msgTicketId ? activeThreadTicketId === String(msgTicketId) : false;
                                                                return (
                                                                    <div className="w-full">
                                                                        {isSentryRequest && (
                                                                            <div className="mt-2.5 pt-2.5 border-t border-slate-200 dark:border-zinc-700 flex flex-wrap items-center gap-2">
                                                                                {actionStatus === 'approved' ? (
                                                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-2xs font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                                                                                        <CheckIcon className="w-3 h-3" /> Sentry Pass Activated{raw?.requestUnitName ? ` · Unit ${raw.requestUnitName}` : ''}
                                                                                    </span>
                                                                                ) : actionStatus === 'declined' ? (
                                                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-2xs font-bold bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300">
                                                                                        Declined{raw?.requestUnitName ? ` · Unit ${raw.requestUnitName}` : ''}
                                                                                    </span>
                                                                                ) : (
                                                                                    <>
                                                                                        <Button
                                                                                            size="sm"
                                                                                            variant="primary"
                                                                                            disabled={isDecidingThis}
                                                                                            onClick={() => handleSentryDecision('activate')}
                                                                                        >
                                                                                            {isDecidingThis ? 'Activating…' : 'Activate Sentry Pass'}
                                                                                        </Button>
                                                                                        <Button
                                                                                            size="sm"
                                                                                            variant="outline"
                                                                                            disabled={isDecidingThis}
                                                                                            onClick={() => handleSentryDecision('decline')}
                                                                                        >
                                                                                            Decline
                                                                                        </Button>
                                                                                    </>
                                                                                )}
                                                                                <Button
                                                                                    size="sm"
                                                                                    variant="ghost"
                                                                                    onClick={() => navigateTo('settings', null, { settingsTargetId: 'portal-access' })}
                                                                                >
                                                                                    Portal Access Settings →
                                                                                </Button>
                                                                            </div>
                                                                        )}
                                                                        {/* §9.2: Ticket controls — the compact status pill +
                                                                            the `...` action menu (status flow + assignment),
                                                                            replacing the old bulky two-select row. */}
                                                                        {msgTicketInfo && msgTicketRecord && (
                                                                            <div className={`mt-2.5 pt-2 border-t ${m.isMe ? 'border-primary-500/40' : 'border-slate-200 dark:border-zinc-700'}`}>
                                                                                {msgTicketRecord.status !== 'cancelled' ? (
                                                                                    <TicketActionsMenu
                                                                                        status={msgTicketRecord.status}
                                                                                        assignedTo={msgTicketRecord.assignedTo}
                                                                                        assignees={(coreState.users || [])
                                                                                            .filter((u: any) => ['Admin', 'Lawyer', 'Paralegal', 'ExternalCounsel', 'Founder'].includes(u.role))
                                                                                            .map((u: any) => ({ id: u.id, name: u.name || u.email }))}
                                                                                        isMe={!!m.isMe}
                                                                                        onStatus={(next) => void handleAdvanceTicket(msgTicketInfo, next)}
                                                                                        onAssign={(userId, userName) => void handleAssignTicket(msgTicketInfo, userId, userName)}
                                                                                    />
                                                                                ) : (
                                                                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-bold bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400">
                                                                                        ✕ Cancelled
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                        )}
                                                                        {/* Threaded replies under this ticket */}
                                                                        {conversationMessages && (() => {
                                                                            const threadReplies = (conversationMessages as any[]).filter(
                                                                                (r: any) => !r.isDeleted && r.threadTicketId === String(msgTicketId) && String(r._id) !== String(m.id)
                                                                            );
                                                                            if (threadReplies.length === 0) return null;
                                                                            return (
                                                                                <div className={`mt-2 ml-1 pl-2.5 border-l-2 space-y-1 ${m.isMe ? 'border-primary-300/50' : 'border-slate-300 dark:border-zinc-600'}`}>
                                                                                    {threadReplies.map((reply: any) => {
                                                                                        const replyIsAdmin = reply.senderRole === 'Admin';
                                                                                        return (
                                                                                            <div key={String(reply._id)} className={`text-2xs leading-relaxed ${replyIsAdmin ? 'text-primary-100' : 'text-slate-600 dark:text-zinc-400'}`}>
                                                                                                <span className="font-bold">{replyIsAdmin ? 'You' : (reply.senderName || 'User')}:</span> {reply.content?.substring(0, 280)}
                                                                                                {reply.content && reply.content.length > 280 && '...'}
                                                                                            </div>
                                                                                        );
                                                                                    })}
                                                                                </div>
                                                                            );
                                                                        })()}
                                                                        {/* INLINE REPLY COMPOSER — appears when "Reply to this ticket" is clicked */}
                                                                        {isReplyingToThis && msgTicketRecord && msgTicketRecord.status !== 'cancelled' && selectedInboxId && (
                                                                            <InlineTicketReply
                                                                                ticketId={String(msgTicketId)}
                                                                                conversationId={selectedInboxId}
                                                                                firmId={firmId}
                                                                                adminId={currentUser?.id || ''}
                                                                                adminName={currentUser?.name || 'Admin'}
                                                                                sendAdminReply={sendAdminReply}
                                                                                addToast={addToast}
                                                                                onSent={() => {}}
                                                                                onCancel={() => setActiveThreadTicketId(null)}
                                                                            />
                                                                        )}
                                                                        {/* Reply button + timestamp — bottom row */}
                                                                        <div className="flex items-center justify-between gap-2 mt-1.5">
                                                                            {msgTicketInfo && msgTicketRecord && msgTicketRecord.status !== 'cancelled' ? (
                                                                                <button
                                                                                    onClick={() => {
                                                                                        const ticketId = String(msgTicketId);
                                                                                        setActiveThreadTicketId(prev => prev === ticketId ? null : ticketId);
                                                                                    }}
                                                                                    className={`text-2xs font-bold px-2 py-0.5 rounded-full transition-colors ${
                                                                                        isReplyingToThis
                                                                                            ? 'bg-emerald-500 text-white'
                                                                                            : m.isMe
                                                                                            ? 'bg-primary-500/30 text-primary-100 hover:bg-primary-500/50'
                                                                                            : 'bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-600'
                                                                                    }`}
                                                                                >
                                                                                    {isReplyingToThis ? '✕ Cancel' : '↩ Reply'}
                                                                                </button>
                                                                            ) : <span />}
                                                                            <span className={`text-3xs flex-shrink-0 ${m.isMe ? 'text-primary-200' : 'text-slate-400'}`}>
                                                                                {m.sentAt ? new Date(m.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                                                                                {m.isMe && (m.read === 'read' || m.read === 'replied' ? ' · ✓✓' : ' · ✓')}
                                                                            </span>
                                                                        </div>
                                                                    </div>
                                                                );
                                                            }}
                                                        />
                                                    );
                                                })()
                                            ) : (
                                                <div className="ticket-body-scroll flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
                                                    <div className="max-w-2xl mx-auto w-full box-border">
                                                    {/* Legacy single-message view (inbound WhatsApp/Email or legacy portal message) */}
                                                    <div className="flex justify-start mb-4">
                                                        <div className="bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-2xl rounded-tl-none px-5 py-4 shadow-sm max-w-[85%]">
                                                            <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-100 dark:border-zinc-700">
                                                                <span className="text-2xs font-bold text-slate-500 uppercase tracking-widest">{selectedInboundMsg.senderName || 'Sender'}</span>
                                                                <span className="text-2xs text-slate-400">{selectedInboundMsg.receivedAt ? new Date(selectedInboundMsg.receivedAt).toLocaleString() : ''}</span>
                                                            </div>
                                                            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">{selectedInboundMsg.content}</p>
                                                            {selectedInboundMsg.mediaUrl && (
                                                                <div className="mt-3 rounded-lg overflow-hidden border border-slate-200 dark:border-zinc-700">
                                                                    <img src={selectedInboundMsg.mediaUrl} alt="Attachment" className="w-full h-auto max-h-64 object-cover" />
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {/* Admin reply bubble (for legacy portal messages that have been replied to) */}
                                                    {selectedInboundMsg._inboxType === 'portal' && selectedInboundMsg.replyContent && (
                                                        <div className="flex justify-end mb-4">
                                                            <div className="bg-primary-600 text-white rounded-2xl rounded-tr-none px-5 py-4 shadow-sm max-w-[85%]">
                                                                <div className="flex items-center justify-between mb-2 pb-2 border-b border-primary-500">
                                                                    <span className="text-2xs font-bold text-primary-200 uppercase tracking-widest">You</span>
                                                                    <span className="text-2xs text-primary-200">{selectedInboundMsg.repliedAt ? new Date(selectedInboundMsg.repliedAt).toLocaleString() : ''}</span>
                                                                </div>
                                                                <p className="text-sm leading-relaxed whitespace-pre-wrap">{selectedInboundMsg.replyContent}</p>
                                                            </div>
                                                        </div>
                                                    )}

                                            {/* AI Suggested Reply (only for inbound messages with AI analysis) */}
                                            {selectedInboundMsg._inboxType === 'inbound' && selectedInboundMsg.aiAnalysis?.suggestedReply && (
                                                <div className="mx-2 md:mx-8 mb-4 bg-primary-50 dark:bg-primary-900/20 rounded-2xl border border-primary-200 dark:border-primary-800 p-4">
                                                    <div className="flex items-center gap-2 mb-2">
                                                        <SparklesIcon className="w-3.5 h-3.5 text-primary-500" />
                                                        <span className="text-2xs font-bold uppercase tracking-widest text-primary-500">Suggested Reply</span>
                                                    </div>
                                                    <p className="text-sm text-slate-600 dark:text-slate-300 mb-3 italic">"{selectedInboundMsg.aiAnalysis.suggestedReply}"</p>
                                                    <button
                                                        onClick={() => setInboxReply(selectedInboundMsg.aiAnalysis!.suggestedReply!)}
                                                        className="px-3 py-1.5 bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold rounded-lg transition-colors"
                                                    >
                                                        Use Reply
                                                    </button>
                                                </div>
                                            )}
                                                    </div>
                                                </div>
                                            )}

                                    {/* The separate "Ticket Status Bars" section has been REMOVED.
                                        Ticket controls (status pills + assign dropdown) are now
                                        embedded INLINE within each message bubble that originated
                                        a ticket/request. This eliminates the split-view redundancy
                                        and makes the conversation a unified timeline. */}

                                    {/* Reply Input — sticky bottom action tray, card-based
                                        Uses .chat-input-dock for correct bottom-nav spacing. */}
                                    <div className="flex-shrink-0 border-t border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-2 sm:p-3 chat-input-dock">
                                        <div className="max-w-2xl mx-auto w-full box-border">
                                            {/* Pending file attachments for admin reply */}
                                            {adminAttachments.length > 0 && (
                                                <div className="flex flex-wrap gap-2 mb-2">
                                                    {adminAttachments.map((att, i) => (
                                                        <div key={i} className="flex items-center gap-1.5 bg-slate-100 dark:bg-zinc-700 rounded-lg px-2.5 py-1.5 text-xs max-w-full min-w-0">
                                                            <DocumentIcon className="w-3 h-3 text-slate-400 flex-shrink-0" />
                                                            <span className="max-w-[120px] truncate text-slate-700 dark:text-zinc-300 min-w-0">{att.name}</span>
                                                            <button onClick={() => setAdminAttachments(prev => prev.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-500 ml-0.5 flex-shrink-0">
                                                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                            <div className="flex items-end gap-2 w-full box-border">
                                                {selectedInboundMsg._inboxType === 'conversation' && (
                                                    <>
                                                        {/* Thread reply banner — shows when the admin has activated
                                                            a ticket thread reply via the inline composer above.
                                                            The bottom composer is for GENERAL conversation replies,
                                                            not ticket-specific replies. This banner makes it clear. */}
                                                        {activeThreadTicketId && (
                                                            <div className="flex items-center justify-between gap-2 mb-2 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-700/40 rounded-lg w-full box-border">
                                                                <span className="text-2xs font-bold text-emerald-700 dark:text-emerald-400 min-w-0 truncate">
                                                                    ↩ Replying to ticket thread — use the inline composer above
                                                                </span>
                                                                <button
                                                                    onClick={() => setActiveThreadTicketId(null)}
                                                                    className="text-2xs font-bold text-emerald-600 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300 flex-shrink-0"
                                                                >
                                                                    ✕ Clear
                                                                </button>
                                                            </div>
                                                        )}
                                                        <input
                                                            type="file"
                                                            ref={adminFileInputRef}
                                                            onChange={async (e) => {
                                                                const files = Array.from(e.target.files || []);
                                                                for (const file of files) {
                                                                    if (file.size > 10 * 1024 * 1024) {
                                                                        surfaceUploadError(addToast, file, new Error('too large'), 10);
                                                                        continue;
                                                                    }
                                                                    try {
                                                                        const postUrl = await generateUploadUrl({ sessionToken: (bearerToken ?? undefined) || undefined });
                                                                        const res = await fetch(postUrl, { method: 'POST', body: file });
                                                                        if (!res.ok) throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
                                                                        const { storageId } = await res.json();
                                                                        if (storageId) setAdminAttachments(prev => [...prev, { storageId, name: file.name }]);
                                                                    } catch (uploadErr: any) {
                                                                        surfaceUploadError(addToast, file, uploadErr);
                                                                    }
                                                                }
                                                                if (adminFileInputRef.current) adminFileInputRef.current.value = '';
                                                            }}
                                                            multiple
                                                            className="hidden"
                                                        />
                                                        <button
                                                            onClick={() => adminFileInputRef.current?.click()}
                                                            className="p-2.5 text-slate-400 hover:text-primary-600 hover:bg-primary-50 dark:hover:bg-primary-900/20 rounded-lg transition-colors flex-shrink-0"
                                                            title="Attach file"
                                                        >
                                                            <PaperClipIcon className="w-5 h-5" />
                                                        </button>
                                                    </>
                                                )}
                                                <AutoExpandingChatInput
                                                    value={inboxReply}
                                                    onChange={setInboxReply}
                                                    onSend={handleInboxReply}
                                                    leadingSlot={
                                                        <VoxTrigger
                                                            vox={inboxVox}
                                                            ariaLabelPrefix="Inbox reply"
                                                            reformatAvailable={!!inboxReply.trim()}
                                                            iconOnly
                                                            className="shrink-0"
                                                        />
                                                    }
                                                    placeholder={selectedInboundMsg._inboxType === 'conversation'
                                                        ? (activeThreadTicketId ? 'General conversation reply... (ticket reply is above)' : 'Reply in conversation...')
                                                        : selectedInboundMsg._inboxType === 'portal'
                                                        ? 'Reply to portal user...'
                                                        : `Reply via ${selectedInboundMsg.channel || 'message'}...`}
                                                    sendDisabled={(!inboxReply.trim() && adminAttachments.length === 0) || isSendingReply}
                                                    sendIcon={<SendIcon />}
                                                    sendAriaLabel="Send reply"
                                                    containerClassName="flex-1 min-w-0"
                                                    textareaClassName="text-sm px-3 py-2"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </>
                            ) : selectedSection !== 'team' && !selectedInboundMsg && !selectedInboxId ? (
                                <div className="flex-1 flex flex-col items-center justify-center text-slate-400 dark:text-zinc-600 p-8 text-center">
                                    <div className="w-20 h-20 bg-slate-50 dark:bg-zinc-800 rounded-full flex items-center justify-center mb-4">
                                        <svg className="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}><path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                                    </div>
                                    <p className="text-base font-medium text-slate-500 dark:text-zinc-400">
                                        {isUnified ? 'Select a conversation to respond' : 'Select a conversation to view'}
                                    </p>
                                    <p className="text-xs text-slate-400 mt-1">
                                        {isProperty ? 'WhatsApp, email, and portal messages from residents' : 'Messages from your clients on matters'}
                                    </p>
                                </div>
                            ) : selectedInboxId === 'system-inbox' ? (
                                /* ─── SYSTEM INBOX THREAD (Founder ↔ User) ───────────────
                                   Renders the full conversation between the user and the
                                   PracticePro founder team. User's original feedback messages
                                   appear on the right (primary-600 bubbles). Founder replies
                                   appear on the left with smoky-glass-green styling:
                                     bg-emerald-950/30 backdrop-blur-sm border border-emerald-500/20
                                   Each founder message has a "FOUNDER" badge so it's
                                   immediately distinguishable from regular team messages.

                                   Previously this was dead code — the System Inbox was built
                                   in filteredConversations but never rendered. Now it's
                                   accessible when the user clicks the System Inbox entry. */
                                <div className="flex-1 flex flex-col bg-slate-50 dark:bg-zinc-900 overflow-hidden">
                                    {/* Thread header — with mobile back button to escape the
                                        navigation trap where users couldn't get back to the
                                        inbox list from the System Inbox thread. */}
                                    <div className="flex items-center gap-3 p-4 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-800">
                                        {/* Back to Inbox — visible on mobile/tablet only.
                                            Clears selectedInboxId so the conversation list reappears. */}
                                        <button
                                            onClick={() => { setSelectedInboxId(null); setSelectedSection(null); }}
                                            className="md:hidden p-2 -ml-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-700 rounded-full flex-shrink-0 flex items-center gap-1"
                                            aria-label="Back to inbox"
                                        >
                                            <ChevronRightIcon className="w-5 h-5 rotate-180" />
                                        </button>
                                        {/* PracticePro Support avatar — branded shield icon.
                                            Replaced the generic SparklesIcon (which resembled
                                            Gemini's branding) with a professional support shield
                                            in PracticePro's emerald brand color. */}
                                        <div className="w-10 h-10 rounded-full bg-primary-100 dark:bg-primary-900/40 flex items-center justify-center flex-shrink-0">
                                            <svg className="w-5 h-5 text-primary-600 dark:text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 01-1.043 3.296 3.745 3.745 0 01-3.296 1.043A3.745 3.745 0 0112 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 01-3.296-1.043 3.745 3.745 0 01-1.043-3.296A3.745 3.745 0 013 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 011.043-3.296 3.746 3.746 0 013.296-1.043A3.746 3.746 0 0112 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 013.296 1.043 3.746 3.746 0 011.043 3.296A3.745 3.745 0 0121 12z" />
                                            </svg>
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">PracticePro Team</h3>
                                            <p className="text-2xs text-primary-500 dark:text-primary-400 font-medium uppercase tracking-wider">Support Channel</p>
                                        </div>
                                    </div>
                                    {/* Conversation thread */}
                                    <div className="flex-1 overflow-y-auto p-4 space-y-4">
                                        {myFeedback.length === 0 ? (
                                            /* START-THREAD VIEW — the section always renders now
                                               (2026-09-14); a user with no existing support
                                               conversation gets a compose box instead of a dead
                                               "No messages yet" stub. */
                                            <div className="flex flex-col items-center justify-center py-10 text-center px-4">
                                                <div className="w-14 h-14 rounded-2xl bg-primary-100 dark:bg-primary-900/40 flex items-center justify-center mb-4">
                                                    <svg className="w-7 h-7 text-primary-600 dark:text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z" />
                                                    </svg>
                                                </div>
                                                <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-1">Message the PracticePro team</h4>
                                                <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-xs mb-4 leading-relaxed">
                                                    Questions, bug reports, or help getting started. We reply right here — you&apos;ll see it in your notifications.
                                                </p>
                                                <div className="w-full max-w-md flex items-end gap-2">
                                                    <textarea
                                                        value={feedbackNewThreadText}
                                                        onChange={(e) => setFeedbackNewThreadText(e.target.value)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter' && !e.shiftKey) {
                                                                e.preventDefault();
                                                                handleStartFeedbackThread();
                                                            }
                                                        }}
                                                        placeholder="Type your message…"
                                                        rows={2}
                                                        className="flex-1 px-3 py-2 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-primary-500 resize-none"
                                                    />
                                                    <button
                                                        onClick={handleStartFeedbackThread}
                                                        disabled={!feedbackNewThreadText.trim() || isStartingFeedbackThread}
                                                        className="w-10 h-10 flex-shrink-0 flex items-center justify-center bg-primary-600 text-white rounded-full hover:bg-primary-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                        aria-label="Send to PracticePro team"
                                                        title="Send to PracticePro team"
                                                    >
                                                        {isStartingFeedbackThread ? (
                                                            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                                        ) : (
                                                            <SendIcon className="w-4 h-4" />
                                                        )}
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            myFeedback.map((fb: any) => {
                                                if (!fb) return null;
                                                return (
                                                    <div key={fb._id || fb.id} className="space-y-3 group/thread">
                                                        {/* Delete thread button — appears on hover (desktop) or always visible (mobile) */}
                                                        <div className="flex justify-end">
                                                            <button
                                                                type="button"
                                                                onClick={async () => {
                                                                    const ok = await confirm({
                                                                        title: 'Delete this support thread?',
                                                                        message: 'The conversation will be removed from your inbox. PracticePro may retain a copy for audit purposes.',
                                                                        confirmLabel: 'Delete',
                                                                        cancelLabel: 'Cancel',
                                                                        danger: true,
                                                                    });
                                                                    if (!ok) return;
                                                                    try {
                                                                        await deleteFeedbackThread({
                                                                            feedbackId: fb._id,
                                                                            deletedBy: currentUser?.email || 'user',
                                                                            userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                                                                        });
                                                                        addToast('Thread deleted.', { type: 'success' });
                                                                    } catch (e: any) {
                                                                        addToast(e?.message || 'Failed to delete thread.', { type: 'error' });
                                                                    }
                                                                }}
                                                                className="text-2xs text-slate-400 hover:text-rose-500 dark:text-zinc-500 dark:hover:text-rose-400 transition-colors flex items-center gap-1 px-2 py-1 rounded-md hover:bg-rose-50 dark:hover:bg-rose-900/20"
                                                                title="Delete this support thread"
                                                            >
                                                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                                </svg>
                                                                Delete thread
                                                            </button>
                                                        </div>
                                                        {/* User's original feedback — right aligned.
                                                            ROUND 37 (owner spec 2026-11-30): the user's own bubble is the
                                                            SOFT BLUE-GRAY tier (bg-sky-100/80, dark text) — calm against the
                                                            founder's deep legal navy, per the blue legal/Vega/Komplete brand
                                                            hierarchy. The root post is deletable by its owner (soft-delete
                                                            server-side; the placeholder below keeps thread structure). */}
                                                        <div className="flex items-end justify-end gap-1.5">
                                                            <div className="max-w-[75%] bg-sky-100/80 text-slate-900 border border-sky-200/80 dark:bg-sky-900/30 dark:text-slate-100 dark:border-sky-800/60 rounded-2xl rounded-tr-sm px-4 py-3 shadow-sm">
                                                                {fb.title && <p className="text-2xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1">{fb.type || 'Feedback'}</p>}
                                                                {fb.userMessageDeletedAt ? (
                                                                    <p className="text-sm italic text-slate-400 dark:text-zinc-500 leading-relaxed">You deleted this message.</p>
                                                                ) : (
                                                                    <p className="text-sm leading-relaxed">{fb.message}</p>
                                                                )}
                                                                <p className="text-2xs text-slate-500 dark:text-slate-400 mt-1">
                                                                    {fb.timestamp ? new Date(fb.timestamp).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
                                                                </p>
                                                            </div>
                                                            {!fb.userMessageDeletedAt && (
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    type="button"
                                                                    icon={TrashIcon}
                                                                    iconOnly
                                                                    aria-label="Delete this message"
                                                                    title="Delete this message"
                                                                    onClick={() => handleDeleteSupportMessage(String(fb._id || (fb as { id?: string }).id))}
                                                                    className="flex-shrink-0 text-slate-400 hover:text-rose-500 dark:text-zinc-500 dark:hover:text-rose-400"
                                                                />
                                                            )}
                                                        </div>
                                                        {/* Founder reply — left aligned, deep legal navy.
                                                            ROUND 37 (owner spec 2026-11-30): the raw green is retired —
                                                            the founder speaks with the authoritative navy of the
                                                            blue legal/Vega/Komplete brand (bg-blue-950, white text),
                                                            clearly apart from the user's soft blue-gray bubble and
                                                            from bright UI blue. Relief: border-blue-800/60 + a
                                                            white-on-white ring. */}
                                                        {fb.adminReply && (
                                                            <div className="flex justify-start">
                                                                <div className="max-w-[75%]">
                                                                    <div className="flex items-center gap-1.5 mb-1">
                                                                        <span className="text-2xs font-black uppercase tracking-wider text-white bg-blue-950 px-2 py-0.5 rounded-full">
                                                                            Founder
                                                                        </span>
                                                                        <span className="text-2xs text-slate-400">Support Channel</span>
                                                                    </div>
                                                                    <div className="bg-blue-950 dark:bg-blue-950 border border-blue-800/60 shadow-sm ring-1 ring-white/10 dark:ring-black/20 text-white rounded-2xl rounded-tl-sm px-4 py-3">
                                                                        <p className="text-sm leading-relaxed whitespace-pre-wrap text-white">{fb.adminReply}</p>
                                                                        {fb.replies && fb.replies.length > 0 && (
                                                                            <p className="text-2xs text-blue-200 mt-1">
                                                                                {new Date(fb.replies[fb.replies.length - 1].timestamp).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                                                                            </p>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )}
                                                        {/* Additional replies in the thread.
                                                            ROUND 37 (2026-11-30): soft-deleted replies are filtered out;
                                                            the user's own replies carry a delete affordance (founder
                                                            replies stay); the bubble tiers mirror the pair above —
                                                            user soft blue-gray, founder deep legal navy. */}
                                                        {fb.replies && fb.replies.filter((r: any) => r.adminId !== 'system_auto_reply' && !r.isDeleted).map((reply: any, idx: number) => (
                                                            <div key={idx} className={`flex items-end gap-1.5 ${reply.isUserReply ? 'justify-end' : 'justify-start'}`}>
                                                                <div className="max-w-[75%]">
                                                                    <div className="flex items-center gap-1.5 mb-1">
                                                                        <span className={`text-2xs font-black uppercase tracking-wider ${
                                                                            reply.isUserReply
                                                                                ? 'text-primary-600 dark:text-primary-400 bg-primary-100 dark:bg-primary-900/40'
                                                                                : 'text-white bg-blue-950'
                                                                        } px-2 py-0.5 rounded-full`}>
                                                                            {reply.isUserReply ? 'You' : 'Founder'}
                                                                        </span>
                                                                    </div>
                                                                    <div className={`${
                                                                        reply.isUserReply
                                                                            ? 'bg-sky-100/80 text-slate-900 border border-sky-200/80 dark:bg-sky-900/30 dark:text-slate-100 dark:border-sky-800/60 rounded-2xl rounded-tr-sm'
                                                                            : 'bg-blue-950 dark:bg-blue-950 border border-blue-800/60 shadow-sm ring-1 ring-white/10 dark:ring-black/20 text-white rounded-2xl rounded-tl-sm'
                                                                    } px-4 py-3`}>
                                                                        <p className={`text-sm leading-relaxed whitespace-pre-wrap ${reply.isUserReply ? '' : 'text-white'}`}>{reply.message}</p>
                                                                        <p className={`text-2xs mt-1 ${reply.isUserReply ? 'text-slate-500 dark:text-slate-400' : 'text-blue-200'}`}>
                                                                            {new Date(reply.timestamp).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                                                                        </p>
                                                                    </div>
                                                                </div>
                                                                {reply.isUserReply && (
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        type="button"
                                                                        icon={TrashIcon}
                                                                        iconOnly
                                                                        aria-label="Delete this message"
                                                                        title="Delete this message"
                                                                        onClick={() => handleDeleteSupportMessage(String(fb._id || (fb as { id?: string }).id), Number(reply.timestamp))}
                                                                        className="flex-shrink-0 text-slate-400 hover:text-rose-500 dark:text-zinc-500 dark:hover:text-rose-400"
                                                                    />
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                    {/* ─── Reply Input (permanently mounted at bottom) ──────
                                        Allows the user to send a follow-up message in their
                                        support thread. Enter = send, Shift+Enter = newline.
                                        The input is always visible so the user can reply at
                                        any time without scrolling or looking for a button. */}
                                    <div className="flex-shrink-0 p-3 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-800">
                                        <div className="flex items-end gap-2">
                                            <textarea
                                                value={feedbackReplyText}
                                                onChange={e => setFeedbackReplyText(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && !e.shiftKey) {
                                                        e.preventDefault();
                                                        // Send on Enter (use the most recent feedback thread)
                                                        const latestFeedback = myFeedback[0];
                                                        if (latestFeedback) {
                                                            handleSendFeedbackReply(String(latestFeedback._id || (latestFeedback as { id?: string }).id));
                                                        }
                                                    }
                                                    // Shift+Enter inserts a newline (default behavior, no preventDefault needed)
                                                }}
                                                placeholder="Type a reply to the PracticePro team..."
                                                rows={1}
                                                className="flex-1 px-3 py-2 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-primary-500 resize-none min-h-[40px] max-h-32"
                                                style={{ fieldSizing: 'content' } as any}
                                            />
                                            <button
                                                onClick={() => {
                                                    const latestFeedback = myFeedback[0];
                                                    if (latestFeedback) {
                                                        handleSendFeedbackReply(String(latestFeedback._id || (latestFeedback as { id?: string }).id));
                                                    }
                                                }}
                                                disabled={!feedbackReplyText.trim() || isSendingFeedbackReply}
                                                className="w-10 h-10 flex-shrink-0 flex items-center justify-center bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                aria-label="Send reply to PracticePro team"
                                                title="Send"
                                            >
                                                {isSendingFeedbackReply ? (
                                                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                                ) : (
                                                    <SendIcon className="w-5 h-5" />
                                                )}
                                            </button>
                                        </div>
                                        <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-1">
                                            Press Enter to send · Shift+Enter for a new line
                                        </p>
                                    </div>
                                </div>
                            ) : selectedSection !== 'team' && !selectedInboundMsg && selectedInboxId ? (
                                /* ─── LOADING STATE ──────────────────────────────────────
                                   When a conversation is selected (selectedInboxId is set)
                                   but the message data hasn't arrived yet (selectedInboundMsg
                                   is still undefined because portalConversations / atriumInbound
                                   / portalMessages queries are in flight), show a loading
                                   spinner instead of a blank pane.

                                   Previously this fell through to `null` (blank screen), and the
                                   user had to leave and come back to see the conversation. Now
                                   we show a spinner that automatically disappears once the data
                                   arrives and selectedInboundMsg resolves. */
                                <div className="flex-1 flex flex-col items-center justify-center text-slate-400 dark:text-zinc-600 p-8 text-center">
                                    <div className="w-10 h-10 border-2 border-slate-300 dark:border-zinc-700 border-t-primary-600 rounded-full animate-spin mb-4"></div>
                                    <p className="text-sm font-medium text-slate-500 dark:text-zinc-400">
                                        Loading conversation…
                                    </p>
                                    <p className="text-xs text-slate-400 mt-1">
                                        Fetching messages from the server
                                    </p>
                                </div>
                            ) : null}
                        </div>

                        {/* Compose Modal (for inbox/portal messages) — rendered outside tab blocks */}
                    </div>
                )}

                {/* ═══ NOTICE BOARD TAB ═══ — available for ALL firms */}
                {activeTab === 'notices' && (
                    <NoticeBoardTab firmId={firmId} allNotices={allNotices} />
                )}

                {/* ═══ SCHEDULED TAB ═══ */}
                {/* SectionErrorBoundary (2026-09-14 incident): a failing
                    backend query in this tab used to hit the ROOT boundary
                    and replace the entire app. Scope it here so the rest of
                    Messages stays interactive. */}
                {activeTab === 'scheduled' && (
                    <SectionErrorBoundary sectionName="Scheduled messages">
                        <ScheduledTab firmId={firmId} />
                    </SectionErrorBoundary>
                )}

                {/* ═══ OUTBOX TAB ═══ — sent-messages history */}
                {activeTab === 'outbox' && (
                    <OutboxTab firmId={firmId} />
                )}

                {/* ═══ COMMUNICATIONS TAB ═══ */}
                {/* WhatsApp & Email tab content removed — merged into
                    All Conversations. The AtriumInbox (audit trail, scheduled
                    messages, etc.) is still accessible via the Scheduled tab
                    and the Conversations inbox now shows inbound WhatsApp/Email
                    messages inline. */}
            </div>

            {/* Modals — rendered OUTSIDE tab blocks so they work on any tab */}
            {showCompose && firmId && (
                <ComposeModal
                    firmId={firmId}
                    prefill={composePrefill}
                    onClose={() => { setShowCompose(false); setComposePrefill(undefined); }}
                    onToast={(msg) => addToast(msg, { type: msg.includes('Error') || msg.includes('Failed') ? 'error' : 'success' })}
                />
            )}
            {showTeamMessage && (
                <TeamMessageModal onClose={() => setShowTeamMessage(false)} />
            )}

            {ConfirmDialog}
        </div>
    );
};

export default MessagesView;
