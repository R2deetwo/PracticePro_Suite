/**
 * ChatMessageBubble — a reusable chat message bubble with hover actions.
 *
 * Features:
 * - Copy: available on ALL messages (own and others)
 * - Edit: available ONLY on own messages (isMe === true)
 * - Delete: available ONLY on own messages (isMe === true)
 * - Three-dot menu ONLY on own messages (isMe === true)
 *
 * ROUND 37 (owner spec 2026-11-30): the OWN bubble is the SOFT BLUE-GRAY
 * tier (bg-sky-100/80 + sky border, dark slate text — AA legible) instead
 * of the harsh saturated blue; incoming stays the neutral slate bubble.
 * - Right-aligned for own messages, left-aligned for others
 * - Timestamp right-aligned inside the bubble
 * - Menu renders via React Portal to document.body (escapes all overflow/stacking)
 * - break-words for long strings without spaces (prevents layout overflow —
 *   break-all was removed: it let short words wrap mid-word, e.g. "WELL?" → "WE"/"LL?")
 */
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Z_CLASS } from '../../overlays/constants';

export interface ChatMessageBubbleProps {
    content: string;
    timestamp: string | number | Date;
    isMe: boolean;
    isEdited?: boolean;
    editedAt?: string;
    authorName?: string;
    onDelete?: () => void;
    onEdit?: (newContent: string) => void;
    /** Called when the user clicks "Edit" in the menu — parent should set isEditing=true */
    onStartEdit?: () => void;
    /** Whether the message is currently in edit mode (parent controls) */
    isEditing?: boolean;
    /** Called when the user cancels editing */
    onCancelEdit?: () => void;
}

export const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = ({
    content,
    timestamp,
    isMe,
    isEdited,
    editedAt,
    authorName,
    onDelete,
    onEdit,
    onStartEdit,
    isEditing = false,
    onCancelEdit,
}) => {
    const [showMenu, setShowMenu] = useState(false);
    const [editText, setEditText] = useState(content);
    const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);

    // Reset edit text when entering edit mode
    useEffect(() => {
        if (isEditing) setEditText(content);
    }, [isEditing, content]);

    // Close menu on outside click — uses mousedown with a small delay so the
    // opening click doesn't immediately trigger a close.
    useEffect(() => {
        if (!showMenu) return;
        // Use a tiny delay so the click that OPENED the menu doesn't
        // immediately trigger the outside-click handler.
        const timer = setTimeout(() => {
            const handler = (e: MouseEvent) => {
                if (menuRef.current && !menuRef.current.contains(e.target as Node) &&
                    triggerRef.current && !triggerRef.current.contains(e.target as Node)) {
                    setShowMenu(false);
                }
            };
            document.addEventListener('mousedown', handler);
            // Store cleanup on the timer's closure
            (timer as any).__cleanup = () => document.removeEventListener('mousedown', handler);
        }, 0);
        return () => {
            clearTimeout(timer);
            if ((timer as any).__cleanup) (timer as any).__cleanup();
        };
    }, [showMenu]);

    // Compute menu position relative to viewport — menu will be rendered
    // via Portal to document.body so position:fixed works correctly.
    const openMenu = useCallback(() => {
        if (!triggerRef.current) return;
        const rect = triggerRef.current.getBoundingClientRect();
        const menuWidth = 140;
        const menuHeight = 130;
        let top = rect.bottom + 4;
        let left = isMe ? rect.right - menuWidth : rect.left;

        if (top + menuHeight > window.innerHeight) {
            top = rect.top - menuHeight - 4;
        }
        if (top < 8) top = rect.bottom + 4;
        if (left < 8) left = 8;
        if (left + menuWidth > window.innerWidth - 8) left = window.innerWidth - menuWidth - 8;

        setMenuPos({ top, left });
        setShowMenu(true);
    }, [isMe]);

    const handleCopy = () => {
        navigator.clipboard.writeText(content).then(() => {
            setShowMenu(false);
        });
    };

    const handleEditClick = () => {
        setShowMenu(false);
        onStartEdit?.();
    };

    const handleSaveEdit = () => {
        if (editText.trim() && editText.trim() !== content) {
            onEdit?.(editText.trim());
        } else {
            onCancelEdit?.();
        }
    };

    const timeStr = new Date(timestamp).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' });

    // Only render the three-dot menu on OWN messages.
    // Incoming messages (isMe === false) should NOT have edit/delete options.
    const canShowMenu = isMe && !isEditing;

    return (
        <div className={`group relative flex ${isMe ? 'justify-end' : 'justify-start'}`}>
            <div className={`relative max-w-[80%] sm:max-w-[75%] ${isMe ? 'items-end' : 'items-start'} flex flex-col gap-1`}>
                {isEditing ? (
                    <div className="px-4 py-3 rounded-2xl bg-white dark:bg-zinc-800 border-2 border-primary-400 shadow-sm w-full">
                        <textarea
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            autoFocus
                            rows={Math.min(4, editText.split('\n').length)}
                            className="w-full bg-transparent text-sm text-slate-900 dark:text-white outline-none resize-none"
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    handleSaveEdit();
                                } else if (e.key === 'Escape') {
                                    onCancelEdit?.();
                                }
                            }}
                        />
                        <div className="flex items-center justify-end gap-2 mt-2">
                            <button
                                onClick={onCancelEdit}
                                className="text-xs font-bold text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 px-3 py-1"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleSaveEdit}
                                className="text-xs font-bold text-white bg-primary-600 hover:bg-primary-700 px-3 py-1 rounded-md"
                            >
                                Save
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className={`px-3.5 py-1.5 rounded-2xl text-sm shadow-sm min-w-0 ${isMe ? 'bg-sky-100/80 text-slate-900 border border-sky-200/80 dark:bg-sky-900/30 dark:text-slate-100 dark:border-sky-800/60 rounded-br-md' : 'bg-slate-100 dark:bg-zinc-800 text-slate-900 dark:text-white rounded-bl-md'}`}>
                        {/* break-words (NOT break-all): break-all makes the
                            browser treat ONE character as the minimum line
                            width, so short words like "WELL?" wrap mid-word
                            ("WE"/"LL?") whenever the flex chain exerts any
                            squeeze. break-words still breaks genuinely long
                            unbroken strings (URLs, hashes) without ever
                            splitting a normal word. */}
                        <p className="leading-snug whitespace-pre-wrap break-words">{content}</p>
                        <span className={`block text-2xs mt-0.5 text-right ${isMe ? 'text-slate-500 dark:text-slate-400' : 'text-slate-400'}`}>
                            {isEdited && <span className="italic mr-1 opacity-80">edited</span>}
                            {timeStr}
                        </span>
                    </div>
                )}

                {/* Three-dot menu — ONLY on own messages (isMe === true).
                    Incoming messages have NO action menu (users should not
                    be able to edit or delete another person's messages).
                    Copy is handled via right-click or text selection for
                    incoming messages. */}
                {canShowMenu && (
                    <button
                        ref={triggerRef}
                        onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            if (showMenu) setShowMenu(false);
                            else openMenu();
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className={`p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-700 transition-all self-end opacity-60 hover:opacity-100 [@media(hover:none)]:opacity-100`}
                        aria-label="Message actions"
                    >
                        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                            <path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" />
                        </svg>
                    </button>
                )}
            </div>

            {/* Menu rendered via React Portal to document.body.
                This escapes ALL parent overflow-hidden / overflow-y-auto
                containers and ALL stacking contexts. The menu will never
                be clipped or hidden behind other elements.
                R89: zIndex was a raw 99999 inline literal — ABOVE the crash
                screen tier and outside the Z_TIERS governance ladder; it now
                rides the systemAlert rung (9999) like every other context
                menu (ux-18 z-index governance). */}
            {showMenu && menuPos && createPortal(
                <div
                    ref={menuRef}
                    style={{ position: 'fixed', top: menuPos.top, left: menuPos.left }}
                    className={`${Z_CLASS.systemAlert} py-1 bg-white dark:bg-zinc-800 rounded-lg shadow-xl border border-slate-200 dark:border-zinc-700 min-w-[130px] animate-in fade-in zoom-in-95 duration-100`}
                    onClick={(e) => e.stopPropagation()}
                >
                    <button
                        onClick={handleCopy}
                        className="w-full text-left px-3 py-2 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-700 flex items-center gap-2"
                    >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                        Copy
                    </button>
                    {onStartEdit && (
                        <button
                            onClick={handleEditClick}
                            className="w-full text-left px-3 py-2 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-700 flex items-center gap-2"
                        >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                            Edit
                        </button>
                    )}
                    {onDelete && (
                        <button
                            onClick={() => { setShowMenu(false); onDelete(); }}
                            className="w-full text-left px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/20 flex items-center gap-2"
                        >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                            Delete
                        </button>
                    )}
                </div>,
                document.body
            )}
        </div>
    );
};

export default ChatMessageBubble;
