/**
 * MessageActionRow — PHASE 4.4: the message chrome as 44 px touch targets.
 *
 * Before this phase the per-message actions were six ~20 px text chips
 * (`px-1.5 py-0.5`, `text-3xs`) — below every touch-target standard and hard
 * to hit on a phone. Every action is now a 44 px pill (icon + label,
 * `touch-target`, semantic tokens only). On narrow screens Copy, Regenerate and
 * Draft stay visible and Edit, Save and Research move into one overflow menu,
 * so the row never wraps across the message bubble.
 *
 * This component renders and calls back — it holds no chat state. The visibility
 * rules (which actions a message can carry) stay with the caller, exactly as
 * they were.
 */

import React, { useRef, useState } from 'react';
import { Button } from '../ui';
import { Menu, MenuItem } from '../ui/Menu';
import { CheckIcon, ClipboardIcon, BookmarkIcon, PencilIcon, RefreshIcon, DocumentIcon } from '../../constants';

/** The old open-book "Research" glyph, kept so the affordance looks the same. */
const ResearchGlyph: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
    </svg>
);

const MoreGlyph: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} fill="currentColor" viewBox="0 0 24 24">
        <path d="M12 8.25a1.5 1.5 0 110 3 1.5 1.5 0 010-3zm-5.25 0a1.5 1.5 0 110 3 1.5 1.5 0 010-3zm10.5 0a1.5 1.5 0 110 3 1.5 1.5 0 010-3z" />
    </svg>
);

export interface MessageActionRowProps {
    role: 'user' | 'model';
    canCopy: boolean;
    copied: boolean;
    canRegenerate: boolean;
    canDraft: boolean;
    canEdit: boolean;
    canSave: boolean;
    canResearch: boolean;
    onCopy: () => void;
    onRegenerate: () => void;
    onDraft: () => void;
    onEdit: () => void;
    onSave: () => void;
    onResearch: () => void;
}

/** The pill register shared by every message action (44 px via touch-target). */
const PILL_CLASS = 'touch-target rounded-full border border-hairline bg-surface text-body hover:bg-surface-2 hover:text-strong focus-visible:ring-2 focus-visible:ring-primary-500 motion-safe:transition-colors';

export const MessageActionRow: React.FC<MessageActionRowProps> = ({
    role, canCopy, copied, canRegenerate, canDraft, canEdit, canSave, canResearch,
    onCopy, onRegenerate, onDraft, onEdit, onSave, onResearch,
}) => {
    const moreRef = useRef<HTMLSpanElement>(null);
    const [moreOpen, setMoreOpen] = useState(false);
    // Hover-reveal on desktop, always visible on touch — the same contract the
    // old chip row had, so nothing changes for pointer users.
    const hiddenOnDesktop = 'hidden lg:inline-flex';
    const hasOverflow = canEdit || canSave || canResearch;

    return (
        <div
            className={`flex flex-wrap items-center gap-1 mt-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity motion-safe:duration-200 ${role === 'user' ? 'justify-end' : 'justify-start'}`}
            data-testid="message-actions"
        >
            {canCopy ? (
                <Button
                    variant="ghost"
                    size="sm"
                    minTouchTarget
                    icon={copied ? CheckIcon : ClipboardIcon}
                    onClick={onCopy}
                    className={`${PILL_CLASS} ${copied ? 'border-success text-success' : ''}`}
                    title="Copy text"
                    aria-label={copied ? 'Copied' : 'Copy text'}
                >
                    {copied ? 'Copied' : 'Copy'}
                </Button>
            ) : null}

            {canRegenerate ? (
                <Button
                    variant="ghost"
                    size="sm"
                    minTouchTarget
                    icon={RefreshIcon}
                    onClick={onRegenerate}
                    className={PILL_CLASS}
                    title="Regenerate this response"
                >
                    Regenerate
                </Button>
            ) : null}

            {canDraft ? (
                <Button
                    variant="ghost"
                    size="sm"
                    minTouchTarget
                    icon={DocumentIcon}
                    onClick={onDraft}
                    className={`${PILL_CLASS} border-primary-300 text-primary-700 hover:bg-primary-50 dark:border-primary-700 dark:text-primary-300 dark:hover:bg-primary-900/40`}
                    title="Send this document to DraftPro for proper editing"
                >
                    Draft in DraftPro
                </Button>
            ) : null}

            {canEdit ? (
                <Button variant="ghost" size="sm" minTouchTarget icon={PencilIcon} onClick={onEdit}
                    className={`${PILL_CLASS} ${hiddenOnDesktop}`} title="Edit & resend">
                    Edit
                </Button>
            ) : null}

            {canSave ? (
                <Button variant="ghost" size="sm" minTouchTarget icon={BookmarkIcon} onClick={onSave}
                    className={`${PILL_CLASS} ${hiddenOnDesktop} hover:text-success`} title="Save to Notes">
                    Save
                </Button>
            ) : null}

            {canResearch ? (
                <Button variant="ghost" size="sm" minTouchTarget icon={ResearchGlyph} onClick={onResearch}
                    className={`${PILL_CLASS} ${hiddenOnDesktop}`} title="Send to Research Studio for deeper analysis">
                    Research
                </Button>
            ) : null}

            {hasOverflow ? (
                <>
                    <span ref={moreRef} className="inline-flex lg:hidden">
                        <Button
                            variant="ghost"
                            size="sm"
                            minTouchTarget
                            iconOnly
                            icon={MoreGlyph}
                            onClick={() => setMoreOpen(true)}
                            className={PILL_CLASS}
                            title="More actions"
                            aria-label="More actions"
                            aria-haspopup="menu"
                            aria-expanded={moreOpen}
                        />
                    </span>
                    <Menu anchorRef={moreRef} open={moreOpen} onClose={() => setMoreOpen(false)} align="end" ariaLabel="More message actions">
                        {canEdit ? <MenuItem icon={<PencilIcon className="w-4 h-4" />} onClick={() => { setMoreOpen(false); onEdit(); }} className="touch-target">Edit & resend</MenuItem> : null}
                        {canSave ? <MenuItem icon={<BookmarkIcon className="w-4 h-4" />} onClick={() => { setMoreOpen(false); onSave(); }} className="touch-target">Save to Notes</MenuItem> : null}
                        {canResearch ? <MenuItem icon={<ResearchGlyph className="w-4 h-4" />} onClick={() => { setMoreOpen(false); onResearch(); }} className="touch-target">Send to Research Studio</MenuItem> : null}
                    </Menu>
                </>
            ) : null}
        </div>
    );
};
