/**
 * MessageThread — the ONE shared thread-rendering surface for every
 * conversation kind (Path B presentation-layer unification).
 *
 * Consumers:
 *  - Team chat                 (MessagesView ChatWindow)      — variant 'team'
 *  - Client & Tenant threads   (MessagesView portal thread)   — variant 'client_tenant'
 *  - AI Assistant chat         (ResearchChat; AloaChat)       — variant 'ai'
 *
 * It owns: scroll container + auto-scroll + jump-to-bottom, day dividers,
 * sender grouping/avatars, alignment, bubble frame styling, the shared
 * attachment grid, deleted placeholders, failed/retry affordances.
 * It does NOT own: message data shapes (bring UnifiedMessage from
 * src/messaging/model.ts), composers (render your own input dock below),
 * or specialized bubble internals (use the render* slots).
 *
 * Slots (per message):
 *  - renderAboveBubble: badge strip above the bubble (ticket badge, PII shield…)
 *  - renderBubbleContent: replaces the plain-text body (AI markdown,
 *    progressive disclosure, streaming cursors…)
 *  - renderBelowBubble: below the bubble (threaded replies, citations,
 *    ticket controls, copy buttons…)
 *
 * MESSAGE ACTIONS (v2, 2026-09-08): pass canDeleteMessage /
 * onDeleteMessage / extraMessageActions to enable a ⋮ menu on every
 * message (touch-visible; hover-revealed on pointer devices) plus a
 * long-press / right-click context menu on the bubble itself. Copy text
 * is built-in. Consumers that render interactive bubbles (the team
 * thread's ChatMessageBubble) keep their own menus — the ⋮ is skipped
 * when renderBubble is provided.
 */
import React, { useEffect, useRef, useState, useCallback, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Menu, MenuItem, MenuSeparator } from '../ui';
import { UnifiedMessage } from '../../messaging/model';
import { getUserColor, getInitials, timeAgo } from '../../utils/colorUtils';
import { parseSharedDocumentMessage, stripSharedDocumentMarker } from '../../utils/sharedDocumentMessage';
import { useUI } from '../../contexts/UIContext';

export type ThreadVariant = 'team' | 'client_tenant' | 'ai';

/**
 * MessageContent — V4 (V-DOC-18): the default message body renderer.
 *
 * A message containing a shared-document sentinel ([FILE: title](id) — the
 * ShareDocumentModal format) renders as the accompanying text PLUS a
 * clickable document chip that opens the shared document, instead of the
 * pre-V4 raw markdown gibberish the recipient could do nothing with.
 */
const MessageContent: React.FC<{ msg: UnifiedMessage }> = ({ msg }) => {
    const { navigateTo } = useUI();
    const shared = parseSharedDocumentMessage(msg.content);
    if (!shared) {
        return <span className="text-sm leading-relaxed whitespace-pre-wrap break-words">{msg.content}</span>;
    }
    const text = stripSharedDocumentMarker(msg.content);
    return (
        <span className="block min-w-0">
            {text && <span className="block text-sm leading-relaxed whitespace-pre-wrap break-words">{text}</span>}
            <button
                type="button"
                onClick={() => navigateTo('documents', shared.documentId)}
                className="mt-1.5 flex items-center gap-2 w-full text-left px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800/60 hover:border-primary-400 dark:hover:border-primary-600 transition-colors"
                title="Open the shared document"
            >
                <span className="flex-shrink-0 w-8 h-8 rounded-lg bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300 flex items-center justify-center font-bold text-2xs">DOC</span>
                <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-700 dark:text-zinc-200 truncate">{shared.title}</span>
                    <span className="block text-2xs text-slate-400 dark:text-zinc-500">Shared document — click to open</span>
                </span>
            </button>
        </span>
    );
};

/** A custom entry in the per-message actions menu. */
export interface MessageActionItem {
    label: string;
    onSelect: () => void;
    danger?: boolean;
}

export interface MessageThreadProps {
    /** Pre-normalised messages (src/messaging/model.ts). Oldest-first is
     *  recommended; the component sorts defensively anyway. */
    messages: UnifiedMessage[];
    variant: ThreadVariant;
    /** Stable thread identity — scroll resets to bottom when it changes. */
    threadKey?: string;
    /** Replaces the plain-text bubble body (AI markdown etc.). */
    renderBubbleContent?: (msg: UnifiedMessage) => React.ReactNode;
    /** Replaces the WHOLE bubble (e.g. the team thread's interactive
     *  ChatMessageBubble with its edit/delete menu). Day dividers,
     *  grouping, alignment and scroll stay owned by MessageThread. */
    renderBubble?: (msg: UnifiedMessage) => React.ReactNode;
    /** Delete permission check — when provided AND true for a message,
     *  the actions menu shows a Delete entry for it. */
    canDeleteMessage?: (msg: UnifiedMessage) => boolean;
    /** Invoked when the user picks Delete in the actions menu. The
     *  consumer owns confirmation (ConfirmDialog) + the backend call +
     *  toast feedback. */
    onDeleteMessage?: (msg: UnifiedMessage) => void;
    /** Extra per-message menu entries (Reply, Forward, …) appended after
     *  Copy and Delete. */
    extraMessageActions?: (msg: UnifiedMessage) => MessageActionItem[];
    /** Badge strip rendered above the bubble (ticket badges, PII shield). */
    renderAboveBubble?: (msg: UnifiedMessage) => React.ReactNode;
    /** Rendered below the bubble (threaded replies, citations, actions). */
    renderBelowBubble?: (msg: UnifiedMessage) => React.ReactNode;
    /** Replaces the other-side avatar (AI assistant branding). */
    renderAvatar?: (msg: UnifiedMessage) => React.ReactNode;
    /** Retry handler — shows a Retry affordance on failed messages. */
    onRetry?: (id: string) => void;
    /** Custom empty state; defaults to a quiet centered hint. */
    emptyState?: React.ReactNode;
    /** Extra classes for the scroll container (width constraints etc.). */
    className?: string;
    /** Inner content width wrapper — defaults to max-w-3xl. */
    innerClassName?: string;
    /** Bubble frame style override (AloaChat's glassy AI style). */
    bubbleClassName?: (msg: UnifiedMessage) => string;
    /** Hide avatars entirely (compact AI threads). */
    showAvatars?: boolean;
    /** EMBEDDED MODE: don't render the scroll container or any scroll
     *  behavior — the PARENT owns scrolling (AloaChat's scroll-to-top /
     *  jump-to-bottom architecture). MessageThread then owns only the
     *  message rendering: day dividers, alignment, bubble frames, slots. */
    embedded?: boolean;
}

// ─── Day divider ──────────────────────────────────────────────────────────
const isSameDay = (a: number, b: number) => {
    const da = new Date(a);
    const db = new Date(b);
    return da.getFullYear() === db.getFullYear()
        && da.getMonth() === db.getMonth()
        && da.getDate() === db.getDate();
};

const formatDay = (ts: number) => {
    const d = new Date(ts);
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86400000);
    if (isSameDay(ts, today.getTime())) return 'Today';
    if (isSameDay(ts, yesterday.getTime())) return 'Yesterday';
    return d.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric' });
};

const DayDivider: React.FC<{ ts: number }> = ({ ts }) => (
    <div className="flex items-center gap-3 my-4 px-1">
        <div className="flex-1 h-px bg-slate-200 dark:bg-zinc-700" />
        <span className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 bg-slate-50 dark:bg-zinc-900 px-2 py-0.5 rounded-full border border-slate-200 dark:border-zinc-700">
            {formatDay(ts)}
        </span>
        <div className="flex-1 h-px bg-slate-200 dark:bg-zinc-700" />
    </div>
);

// ─── Shared attachment grid (was triplicated across 3 views) ──────────────
const AttachmentGrid: React.FC<{ msg: UnifiedMessage; isMe: boolean }> = ({ msg, isMe }) => {
    if (!msg.attachments || msg.attachments.length === 0) return null;
    const convexBase = (import.meta as any).env?.VITE_CONVEX_URL || '';
    return (
        <div className="mt-2 grid grid-cols-2 gap-1.5">
            {msg.attachments.map((att, idx) => {
                const isImage = /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(att.name);
                const url = `${convexBase}/api/storage/${att.storageId}`;
                if (isImage) {
                    return (
                        <a key={att.storageId + idx} href={url} target="_blank" rel="noopener noreferrer"
                            className="block rounded-lg overflow-hidden border border-slate-200 dark:border-zinc-700">
                            <img src={url} alt={att.name} className="w-full h-24 object-cover" />
                        </a>
                    );
                }
                return (
                    <a key={att.storageId + idx} href={url} target="_blank" rel="noopener noreferrer"
                        className={`rounded-lg flex items-center gap-2 px-2.5 py-1.5 ${isMe ? 'bg-primary-500/30' : 'bg-slate-100 dark:bg-zinc-700'} hover:opacity-80 transition-opacity`}>
                        <svg className={`w-4 h-4 flex-shrink-0 ${isMe ? 'text-primary-200' : 'text-slate-500'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                        </svg>
                        <span className={`text-xs truncate flex-1 ${isMe ? 'text-primary-100' : 'text-slate-600 dark:text-zinc-300'}`}>{att.name}</span>
                    </a>
                );
            })}
        </div>
    );
};

// ─── Bubble frame ─────────────────────────────────────────────────────────
const defaultBubbleClassName = (msg: UnifiedMessage, variant: ThreadVariant): string => {
    if (variant === 'ai') {
        if (msg.sender.role === 'user') {
            return 'bg-primary-600 text-white rounded-2xl rounded-tr-md shadow-sm';
        }
        if (msg.deliveryStatus === 'failed') {
            return 'px-4 py-3 rounded-2xl text-sm leading-relaxed break-words bg-red-50/80 dark:bg-red-900/10 text-red-700 dark:text-red-300 border border-red-100 dark:border-red-900/30';
        }
        // R31 — the ai variant's model register is FLAT (the modern assistant
        // pattern, ChatGPT/Claude/Gemini): no card, no border, no shadow. The
        // SAME default applies to every ai consumer (AloaChat, ResearchChat),
        // so one assistant product renders one surface across both modes.
        return 'px-1 py-2 text-sm leading-relaxed break-words bg-transparent';
    }
    // team + client_tenant share the same bubble language
    return msg.isMe
        ? 'bg-primary-600 text-white rounded-2xl rounded-br-md shadow-sm'
        : 'bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 rounded-2xl rounded-bl-md shadow-sm';
};

// ─── Message actions (v2) ─────────────────────────────────────────────────
// Clipboard with WebView fallback — the Android APK's WebView doesn't
// always expose the async clipboard API for writeText.
const copyToClipboard = async (text: string): Promise<boolean> => {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* fall through to the legacy path */ }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
    } catch {
        return false;
    }
};

// Compact icon set for the menu (inline so this file stays dependency-free)
const CopyIcon = () => (
    <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
    </svg>
);
const CheckIcon = () => (
    <svg className="w-3.5 h-3.5 flex-shrink-0 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
);
const TrashIcon = () => (
    <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
);
const DotIcon = () => (
    <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />
    </svg>
);
const DotsIcon = () => (
    <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
        <circle cx="12" cy="5" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="12" cy="19" r="1.9" />
    </svg>
);

interface MessageActionsMenuProps {
    /** Legacy pointer/rect anchoring — the bespoke thread renderers
     *  (TenantPortal MessagesTab, ClientDashboard) still pass coordinates
     *  captured from their own triggers / long-press events. */
    top?: number;
    left?: number;
    /** Preferred: a RefObject attached to the ⋮ trigger element itself —
     *  the shared Menu measures + collision-clamps against it live. */
    anchorRef?: React.RefObject<HTMLElement | null>;
    /** Which edge of the anchor the panel aligns with — own messages align
     *  'end' so the panel visually belongs to the right-aligned bubble. */
    align?: 'start' | 'end';
    onClose: () => void;
    /** Message text to copy. When undefined, no Copy entry is shown. */
    copyText?: string;
    items: MessageActionItem[];
}

/** Per-message actions menu — now a thin wrapper over the ONE shared `Menu`
 *  primitive (body portal, measured placement, four-side collision clamping)
 *  instead of hand-rolled fixed positioning + zIndex 9999. Anchored to the
 *  ⋮ trigger RefObject when provided; legacy coordinate callers get an
 *  invisible fixed 1px anchor at the requested point so the same clamping
 *  math applies. Exported so bespoke thread renderers (TenantPortal,
 *  ClientDashboard) can reuse the exact same menu UX without adopting
 *  MessageThread. */
export const MessageActionsMenu: React.FC<MessageActionsMenuProps> = ({ top, left, anchorRef: anchorRefProp, align = 'start', onClose, copyText, items }) => {
    const fallbackAnchorRef = useRef<HTMLDivElement | null>(null);
    const anchorRef = anchorRefProp ?? fallbackAnchorRef;
    const [copied, setCopied] = useState(false);

    const handleCopy = async () => {
        if (!copyText) return;
        const ok = await copyToClipboard(copyText);
        if (ok) {
            setCopied(true);
            setTimeout(() => { setCopied(false); onClose(); }, 900);
        } else {
            onClose();
        }
    };

    // Destructive entries get the standard separator before them — only when
    // something sits above, so the panel never opens on a hairline.
    const firstDangerIdx = items.findIndex(item => item.danger);

    return (
        <>
            {!anchorRefProp && createPortal(
                <div
                    ref={fallbackAnchorRef}
                    aria-hidden="true"
                    style={{ position: 'fixed', top: top ?? 0, left: left ?? 0, width: 1, height: 1, pointerEvents: 'none' }}
                />,
                document.body
            )}
            <Menu anchorRef={anchorRef} open onClose={onClose} align={align} minWidth={170} ariaLabel="Message actions">
                {copyText !== undefined && (
                    <MenuItem icon={copied ? <CheckIcon /> : <CopyIcon />} onClick={handleCopy}>
                        {copied ? 'Copied!' : 'Copy text'}
                    </MenuItem>
                )}
                {items.map((item, idx) => (
                    <React.Fragment key={item.label}>
                        {idx === firstDangerIdx && (idx > 0 || copyText !== undefined) && <MenuSeparator />}
                        <MenuItem
                            icon={item.danger ? <TrashIcon /> : <DotIcon />}
                            danger={item.danger}
                            onClick={() => { onClose(); item.onSelect(); }}
                        >
                            {item.label}
                        </MenuItem>
                    </React.Fragment>
                ))}
            </Menu>
        </>
    );
};

// ─── MessageThread ────────────────────────────────────────────────────────
export const MessageThread: React.FC<MessageThreadProps> = ({
    messages,
    variant,
    threadKey = 'default',
    renderBubbleContent,
    renderBubble,
    canDeleteMessage,
    onDeleteMessage,
    extraMessageActions,
    renderAboveBubble,
    renderBelowBubble,
    renderAvatar,
    onRetry,
    emptyState,
    className = '',
    innerClassName = 'max-w-3xl mx-auto w-full',
    bubbleClassName,
    showAvatars = true,
    embedded = false,
}) => {
    const scrollRef = useRef<HTMLDivElement>(null);
    const endRef = useRef<HTMLDivElement>(null);
    const [isAtBottom, setIsAtBottom] = useState(true);

    // ── Message actions (v2) ──
    // Opt-in: only when a consumer passes action props AND doesn't render
    // its own interactive bubble (the team thread's ChatMessageBubble has
    // its own menu). AI threads keep their bespoke action rows.
    const actionsEnabled = !renderBubble
        && variant !== 'ai'
        && !!(canDeleteMessage || onDeleteMessage || extraMessageActions);
    const [menu, setMenu] = useState<{ msgId: string } | null>(null);
    const closeMenu = useCallback(() => setMenu(null), []);

    // Thread switch dismisses any open menu.
    useEffect(() => { setMenu(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [threadKey]);

    // Per-message ⋮ trigger RefObjects — the shared Menu anchors to the
    // trigger element itself (created lazily per message id).
    const msgTriggerRefs = useRef<Record<string, React.RefObject<HTMLButtonElement>>>({});
    const getMsgTriggerRef = useCallback((id: string): React.RefObject<HTMLButtonElement> => {
        if (!msgTriggerRefs.current[id]) msgTriggerRefs.current[id] = React.createRef<HTMLButtonElement>();
        return msgTriggerRefs.current[id];
    }, []);

    // Open from the ⋮ trigger OR a long-press / right-click on the bubble —
    // both anchor the shared Menu to the message's ⋮ trigger RefObject
    // (the primitive owns placement + viewport clamping).
    const openMessageMenu = useCallback((msg: UnifiedMessage) => {
        setMenu({ msgId: msg.id });
    }, []);

    // Deterministic chronological order (master repair 2026-12-23): sentAt
    // ascending, with an id tie-breaker so equal-timestamp messages (same-ms
    // optimistic user+placeholder pairs, batched server inserts) can NEVER
    // reorder between renders — a plain `.sort(a.sentAt - b.sentAt)` returns
    // implementation-order for ties, which flickered threads when the merge
    // layer appended rows in a different order than the previous render.
    const sorted = React.useMemo(
        () => [...messages].sort((a, b) =>
            (a.sentAt - b.sentAt)
            || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
        [messages],
    );

    // Items for the currently-open menu (Copy is handled inside the menu
    // component itself; these are the consumer-provided entries).
    const activeMenuMsg = menu ? sorted.find(m => m.id === menu.msgId) : undefined;
    const activeMenuItems: MessageActionItem[] = activeMenuMsg
        ? [
            ...(extraMessageActions?.(activeMenuMsg) || []),
            ...(canDeleteMessage?.(activeMenuMsg) && onDeleteMessage
                ? [{ label: 'Delete message', danger: true as const, onSelect: () => onDeleteMessage(activeMenuMsg) }]
                : []),
        ]
        : [];

    const handleScroll = useCallback(() => {
        if (!scrollRef.current) return;
        const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
        setIsAtBottom(scrollHeight - scrollTop - clientHeight < 100);
    }, []);

    // ── Thread switch: ALWAYS jump to bottom (instantly) ──────────────
    // (FIX 2026-09-14: "when I open the conversation it does not scroll to
    // the bottom") The old version only jumped when the thread was EMPTY,
    // which is exactly backwards — an empty thread has nothing to scroll
    // to, and a thread WITH messages was left wherever the previous
    // thread's scroll position / stale isAtBottom left it. Now: every
    // thread open snaps to the latest message, marks at-bottom true so the
    // new-message effect behaves, and resets the tracker. 'instant' beats
    // the container's CSS `scroll-smooth` — opening a long thread must not
    // crawl through months of history for seconds (which also LOOKED like
    // "stuck at the top" mid-animation). If messages load later (async
    // query after a deep-link), the new-message effect below catches the
    // arrival via its first-sight branch.
    const lastSeenIdRef = useRef<string | null>(null);
    useEffect(() => {
        if (embedded) return;
        lastSeenIdRef.current = null;
        setIsAtBottom(true);
        const raf = requestAnimationFrame(() => {
            endRef.current?.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'end' });
        });
        return () => cancelAnimationFrame(raf);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [threadKey]);

    // ── Auto-scroll policy — round 2 (2026-09-14: "send doesn't scroll /
    //    toast View opens at the top") ──
    // Round 1 keyed the scroll effect on the `sorted` ARRAY IDENTITY. Both
    // thread surfaces (team + portal) recompute their messages array
    // inline in JSX, so EVERY parent re-render produced a fresh identity,
    // re-ran the effect, and its cleanup CANCELLED the pending 100ms
    // scroll timeout. The re-render storm that follows every Convex query
    // update — including the very update that delivers the message you
    // just SENT, and the burst after a deep-link mount — reliably killed
    // the scroll before it fired. The visible symptoms were exactly the
    // two user reports: own sends don't scroll, notification "View" opens
    // the conversation at the top.
    // Fix: derive the last message's id as a PRIMITIVE and key the effect
    // on it. Pure re-renders don't re-run the effect at all, so nothing
    // can cancel the scroll. It runs in useLayoutEffect — after the DOM
    // update, before paint, no timer involved. Own sends and thread-opens
    // jump INSTANTLY (like WhatsApp); incoming messages while at the
    // bottom glide smoothly; incoming while scrolled up leave you in
    // place (the sticky "Jump to latest" button surfaces).
    const lastId = sorted.length > 0 ? sorted[sorted.length - 1].id : null;
    const lastIsMe = sorted.length > 0 ? !!sorted[sorted.length - 1].isMe : false;

    useLayoutEffect(() => {
        if (embedded || lastId === null) return;
        const firstSight = lastSeenIdRef.current === null;
        const isNewMessage = lastId !== lastSeenIdRef.current;
        if (firstSight || isNewMessage) lastSeenIdRef.current = lastId;
        if (!firstSight && !isNewMessage) return;
        if (firstSight || isAtBottom || lastIsMe) {
            endRef.current?.scrollIntoView({
                behavior: firstSight || lastIsMe ? ('instant' as ScrollBehavior) : 'smooth',
                block: 'end',
            });
        }
    }, [lastId, isAtBottom, lastIsMe, embedded]);

    const showAvatarsForMsg = (msg: UnifiedMessage, idx: number) => {
        if (!showAvatars || msg.isMe) return false;
        if (variant === 'ai') return true; // AI keeps its branded avatar on every turn
        const prev = sorted[idx - 1];
        return !prev || prev.sender.id !== msg.sender.id || prev.sender.name !== msg.sender.name;
    };

    const body = (
        <>
            <div className={`${innerClassName} ${embedded ? '' : 'pb-4'}`}>
                {sorted.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                        {emptyState !== undefined ? emptyState : (
                            <>
                                <div className="w-16 h-16 bg-slate-100 dark:bg-zinc-800 rounded-full flex items-center justify-center mb-4">
                                    <svg className="w-8 h-8 text-slate-300 dark:text-zinc-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                                    </svg>
                                </div>
                                <p className="text-sm text-slate-400 dark:text-zinc-500">No messages yet. Start the conversation!</p>
                            </>
                        )}
                    </div>
                )}

                {sorted.map((msg, idx) => {
                    const prev = sorted[idx - 1];
                    const showDivider = !prev || !isSameDay(prev.sentAt, msg.sentAt);
                    const showAvatar = showAvatarsForMsg(msg, idx);
                    const failed = msg.deliveryStatus === 'failed' || msg.deliveryStatus === 'sent_failed';
                    const senderLabel = msg.isMe
                        ? 'You'
                        : (msg.sender.name || (msg.sender.contact || 'Unknown'));

                    if (msg.isDeleted) {
                        return (
                            <React.Fragment key={msg.id}>
                                {showDivider && <DayDivider ts={msg.sentAt} />}
                                <div className={`flex ${msg.isMe ? 'justify-end' : 'justify-start'} my-1`}>
                                    <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 ${
                                        msg.isMe
                                            ? 'bg-primary-600/20 text-primary-300/60 dark:text-primary-400/40 rounded-tr-none italic'
                                            : 'bg-white dark:bg-zinc-800/50 text-slate-400 dark:text-zinc-500 border border-slate-200/50 dark:border-zinc-700/50 rounded-tl-none italic'
                                    }`}>
                                        <p className="text-xs">This message was deleted</p>
                                    </div>
                                </div>
                            </React.Fragment>
                        );
                    }

                    return (
                        <React.Fragment key={msg.id}>
                            {showDivider && <DayDivider ts={msg.sentAt} />}
                            <div className={`flex ${msg.isMe ? 'justify-end' : 'justify-start'} group ${showAvatar || variant === 'ai' ? 'mt-4' : 'mt-1'}`}>
                                {/* Avatar column */}
                                {showAvatar && !msg.isMe && (
                                    renderAvatar
                                        ? <div className="mr-2.5 mt-0.5 flex-shrink-0">{renderAvatar(msg)}</div>
                                        : <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-xs flex-shrink-0 mr-2.5 mt-0.5 ${getUserColor(msg.sender.name || 'U')}`}>
                                            {getInitials(msg.sender.name || 'U')}
                                        </div>
                                )}

                                <div
                                    className={`flex flex-col min-w-0 ${msg.isMe ? 'items-end' : 'items-start'} ${variant === 'ai' ? (msg.isMe ? 'max-w-[88%]' : 'w-full max-w-[88%]') : 'max-w-[85%]'}`}
                                    onContextMenu={actionsEnabled ? (e) => {
                                        // Android long-press + desktop right-click both land
                                        // here; our menu replaces the native one.
                                        e.preventDefault();
                                        e.stopPropagation();
                                        openMessageMenu(msg);
                                    } : undefined}
                                >
                                    {/* Sender label + relative time — human threads only */}
                                    {variant !== 'ai' && (
                                        <div className={`flex items-center gap-1.5 mb-1 ${msg.isMe ? 'justify-end' : 'justify-start'}`}>
                                            <span className="text-2xs font-bold text-slate-400 dark:text-zinc-500">{senderLabel}</span>
                                            <span className="text-2xs text-slate-300 dark:text-zinc-600">
                                                {msg.sentAt ? timeAgo(new Date(msg.sentAt).toISOString()) : ''}
                                            </span>
                                            {actionsEnabled && (
                                                <button
                                                    type="button"
                                                    ref={getMsgTriggerRef(msg.id)}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        openMessageMenu(msg);
                                                    }}
                                                    className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 dark:text-zinc-500 hover:text-slate-600 dark:hover:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-700/70 focus:opacity-100 focus:outline-none focus-visible:ring-1 focus-visible:ring-primary-400 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
                                                    aria-label="Message actions"
                                                    title="Message actions (or long-press the message)"
                                                >
                                                    <DotsIcon />
                                                </button>
                                            )}
                                        </div>
                                    )}

                                    {/* Badge strip above the bubble (ticket badge, PII shield…) */}
                                    {renderAboveBubble?.(msg)}

                                    {/* Bubble — fully replaceable for interactive bubbles
                                        (team ChatMessageBubble with edit/delete menu).
                                        R28/R31: in the AI variant the bubble frame
                                        (bubbleClassName / defaultBubbleClassName)
                                        OWNS all chrome for EVERY message — the baked
                                        wrapper card is skipped for the whole variant,
                                        so there is exactly one source of padding,
                                        radius and shadow (no CSS-cascade wars
                                        between wrapper and frame classes). */}
                                    {renderBubble ? renderBubble(msg) : (
                                        <div className={`${variant === 'ai' ? '' : 'rounded-2xl px-3.5 py-2.5 shadow-sm'} min-w-0 box-border ${
                                            bubbleClassName ? bubbleClassName(msg) : defaultBubbleClassName(msg, variant)
                                        } ${failed ? 'border border-red-300 dark:border-red-700' : ''}`}>
                                            {msg.subject && (
                                                <p className={`text-xs font-bold mb-1 ${msg.isMe ? 'text-primary-100' : 'text-slate-500 dark:text-zinc-400'}`}>
                                                    {msg.subject}
                                                </p>
                                            )}
                                            {renderBubbleContent
                                                ? renderBubbleContent(msg)
                                                : <MessageContent msg={msg} />
                                            }
                                            <AttachmentGrid msg={msg} isMe={msg.isMe} />
                                            {failed && onRetry && (
                                                <button onClick={() => onRetry(msg.id)}
                                                    className="text-2xs text-red-400 hover:text-red-300 font-bold ml-2">
                                                    Retry
                                                </button>
                                            )}
                                            {msg.isEdited && (
                                                <span className={`block text-2xs mt-0.5 text-right italic ${msg.isMe ? 'text-primary-200' : 'text-slate-400'}`}>edited</span>
                                            )}
                                        </div>
                                    )}

                                    {renderBelowBubble?.(msg)}
                                </div>
                            </div>
                        </React.Fragment>
                    );
                })}
                <div ref={endRef} />
            </div>
            {menu && activeMenuMsg && (
                <MessageActionsMenu
                    anchorRef={getMsgTriggerRef(menu.msgId)}
                    align={activeMenuMsg.isMe ? 'end' : 'start'}
                    onClose={closeMenu}
                    copyText={activeMenuMsg.content}
                    items={activeMenuItems}
                />
            )}
        </>
    );

    if (embedded) {
        return <div className={className}>{body}</div>;
    }

    return (
        // 2026-09-14 (horizontal-scroll fix): overflow-y-auto alone leaves
        // overflow-x computing to `auto` (CSS: one non-visible axis forces
        // the other off `visible`) — a long URL or wide attachment made the
        // whole conversation pannable LEFT/RIGHT on mobile. Clamp x.
        <div className={`relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-6 custom-scrollbar scroll-smooth ${className}`}
            ref={scrollRef} onScroll={handleScroll}>
            {body}

            {/* Jump to bottom — appears whenever the user scrolls up */}
            {isAtBottom || sorted.length === 0 ? null : (
                <button
                    onClick={() => endRef.current?.scrollIntoView({ behavior: 'smooth' })}
                    className="sticky bottom-4 ml-auto mr-2 flex items-center justify-center w-9 h-9 rounded-full bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 shadow-lg text-slate-500 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-600 transition-colors"
                    aria-label="Scroll to latest message"
                    title="Jump to latest"
                >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 13l-7 7-7-7M14 6l-2-2-2 2" />
                    </svg>
                </button>
            )}
        </div>
    );
};

export default MessageThread;
