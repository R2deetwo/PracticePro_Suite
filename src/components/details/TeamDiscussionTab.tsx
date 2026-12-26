import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { NotePage, User, ModalType, UserRole, TaskStatus, TaskPriority } from '../../types';
import { getInitials, getUserColor } from '../../utils/colorUtils';
import { CalendarIcon, TasksIcon, TrashIcon, PlusIcon, EditIcon, CheckIcon, XIcon, DocumentIcon, ChatAltIcon } from '../../constants';
import { useUI } from '../../contexts/UIContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useExecutionState } from '../../contexts/ExecutionContext';
import { useDataActions } from '../../contexts/DataContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useAuth } from '../../contexts/AuthContext';
import { sanitize } from '../../utils/sanitization';
import { useStreamingVox } from '../../hooks/useStreamingVox';
import { useEndorsementNotify } from '../../hooks/useEndorsementNotify';
import { extractDatedMention, formatDatedMention, endorsementTitleFrom } from '../../utils/endorsementDateParser';
import {
    parseEndorsementFollowUps,
    splitFollowUpStatements,
    toggleFollowUpInContent,
    extractNextAdjournedLine,
    updateNextAdjournedInContent,
    isAdjournedDateElapsed,
    displayEndorsementBody,
    type ParsedFollowUpItem,
} from '../../utils/endorsementFollowUps';
import { nextAdjournedDayKey } from '../../utils/courtPresentableEndorsement';
import { VoxTrigger } from '../vox/VoxTrigger';
// ROUND 49 (owner spec 2026-12-03): legal WhatsApp parity — one-click
// client-only post-court / adjournment update from the Endorsements composer,
// built from the client-safe template library and logged to the Matter +
// Messages audit trail.
import { buildPostCourtUpdateTemplate, clientSafeCourtSummary, clientWhatsAppNumber } from '../../utils/legalMessageTemplates';
import {
    endorsementCounselOf,
    endorsementOrderMs,
    endorsementSittingDayKey,
    formatEndorsementJacket,
    caseNoteFromEndorsementJacket,
} from '../aloa/courtModeUtils';
// Vox provenance round (owner spec 2026-12-03): court appearances
// canonicalize to the firm's "Court Hearing" type — never a bare "Court".
import { canonicalEventTypeName, isCourtTypeName } from '../../utils/courtEventLabels';
import { Button, Input } from '../ui';

/** Notes authored elsewhere (DraftPro, ALOA drafts) can carry rich HTML.
 *  Rendered as sanitized rich text in the timeline — raw tags never show. */
const looksLikeHtml = (s: string) =>
    /<\/(p|h[1-6]|ol|ul|li|strong|em|b|i|div|blockquote|table)\s*>|<br\s*\/?>/i.test(s || '');

/** Coerce a spoken/event type against the firm's real event-type names —
 * same rules as TriageCard's identical helper (court aliases additionally
 * canonicalize to the firm's "Court Hearing" type, owner spec 2026-12-03). */
function coerceEventType(type: string | undefined, eventTypeNames: string[]): string {
    if (!type) return eventTypeNames[0] || 'Meeting';
    const exact = eventTypeNames.find((t) => t.toLowerCase() === type.toLowerCase());
    if (exact) return canonicalEventTypeName(exact, eventTypeNames.map((name) => ({ name })));
    if (isCourtTypeName(type)) {
        const canonical = canonicalEventTypeName(type, eventTypeNames.map((name) => ({ name })));
        if (canonical !== type) return canonical;
    }
    const partial = eventTypeNames.find(
        (t) => t.toLowerCase().includes(type.toLowerCase()) || type.toLowerCase().includes(t.toLowerCase())
    );
    if (partial) return canonicalEventTypeName(partial, eventTypeNames.map((name) => ({ name })));
    return eventTypeNames[0] || 'Meeting';
}

/** Local YYYY-MM-DD for an <Input type="date"> value (today by default). */
const todayKey = (): string => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/** "26 Nov" (en-GB) for a sitting-day key or an ISO date. */
const shortDateOf = (value: string): string => {
    if (!value) return '';
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    if (!year || !month || !day) return '';
    return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** "4 January 2027" (en-GB) — the FULL adjourned date, year included, that
 * the interactive pill shows (post-polish round 2026-12-16, owner spec §4:
 * the old pill printed "4 Dec" — no year, no purpose). */
const fullDateOf = (value: string | null | undefined): string => {
    if (!value) return '';
    const iso = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    let y: number, m: number, d: number;
    if (iso) {
        y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]);
    } else {
        const parsed = Date.parse(String(value));
        if (Number.isNaN(parsed)) return String(value);
        const dt = new Date(parsed);
        y = dt.getFullYear(); m = dt.getMonth() + 1; d = dt.getDate();
    }
    if (!y || !m || !d) return String(value);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

/** The pill label: "4 January 2027 — Mention". The date comes from the
 * record's own line (ISO, D/M/Y or long form) or the matter's ISO field;
 * the purpose from the record line's "— …" tail or the matter's stage.
 * Nothing is invented — no purpose on record shows the date alone. */
const formatAdjournedLabel = (
    line: string | null,
    iso: string | null | undefined,
    purpose?: string | null,
): string => {
    const source = line || iso || '';
    const dayKey = nextAdjournedDayKey(source);
    const full = (dayKey && fullDateOf(dayKey)) || (line ? line.replace(/\s*[—-]\s*[^—-]*$/, '').trim() : '') || fullDateOf(iso || '');
    let pur = (purpose || '').trim();
    if (!pur && line) {
        const tail = /\s[—-]\s*(.+)$/.exec(line);
        if (tail) pur = tail[1].replace(/^For\s+/i, '').trim();
    }
    return pur ? `${full} — ${pur}` : full;
};

/** ROUND 23 — who the record itself names as the attending counsel. Order of
 *  authority: the note's authorId (the recording counsel), then the jacket's
 *  first Appearances line, then the legacy "Endorsement by {name}" title.
 *  "System" is NEVER shown — no name on record renders the card unnamed. */
const authorNameOf = (note: NotePage, users: User[]): string | null => {
    const byId = users.find((u) => u.id === note.authorId);
    if (byId?.name) return byId.name;
    const fromJacket = endorsementCounselOf(note.content || '');
    if (fromJacket) return fromJacket;
    const fromTitle = /^Endorsement by (.+)$/i.exec(note.title || '');
    return fromTitle ? fromTitle[1].trim() : null;
};

/** The date label for one timeline entry: the jacket's SITTING date when the
 *  record carries one, else the save moment. */
const sittingDateLabelOf = (note: NotePage): string =>
    shortDateOf(endorsementSittingDayKey(note.content || '') || note.createdAt || '') || shortDateOf(note.createdAt || '');

interface TeamDiscussionTabProps {
    matterId: string;
    notes: NotePage[];
    users: User[];
    currentUser: User;
    onAddNote: (matterId: string, title: string, content: string, type?: 'user' | 'endorsement') => void | Promise<void>;
    onUpdateNote: (note: NotePage) => void | Promise<void>;
    onDeleteNote: (noteId: string, noteTitle: string) => void;
    openModal: (type: ModalType, id: string | null, context?: any) => void;
    lastViewedAt: number;
    filterType?: 'all' | 'user' | 'endorsement';
}

const EndorsementTimelineItem: React.FC<{
    note: NotePage;
    users: User[];
    currentUser: User;
    onDelete: (noteId: string, noteTitle: string) => void;
    onUpdate: (note: NotePage) => void | Promise<void>;
    /** ROUND 49 (owner spec, image_cddce7): "Move / Convert to Case Note" —
     *  never re-record when the entry was meant as a note. */
    onConvertToCaseNote: (note: NotePage) => void | Promise<void>;
    onToggleFollowUp?: (note: NotePage, item: ParsedFollowUpItem) => void | Promise<void>;
    onSplitFollowUp?: (note: NotePage, item: ParsedFollowUpItem) => void | Promise<void>;
    onAddFollowUpItem?: (note: NotePage, text: string) => void | Promise<void>;
    onUpdateAdjournedDate?: (note: NotePage, dateISO: string, purpose?: string) => void | Promise<void>;
    matterNextAdjournedDate?: string;
    /** The purpose/stage recorded with the matter's next adjourned date
     * (matter.stage) — the pill's "— Mention" tail. */
    matterNextAdjournedPurpose?: string;
    isLast: boolean;
}> = ({
    note,
    users,
    currentUser,
    onDelete,
    onUpdate,
    onConvertToCaseNote,
    onToggleFollowUp,
    onSplitFollowUp,
    onAddFollowUpItem,
    onUpdateAdjournedDate,
    matterNextAdjournedDate,
    matterNextAdjournedPurpose,
    isLast,
}) => {

    const [isEditing, setIsEditing] = useState(false);
    const [editContent, setEditContent] = useState(note.content);
    // Post-polish round (2026-12-16, owner spec §3): the note HEADING edits
    // alongside the body — a note's title is a first-class editable field,
    // never locked or omitted in edit mode.
    const [editTitle, setEditTitle] = useState(note.title || '');
    const [newFollowUp, setNewFollowUp] = useState('');
    const [addingFollowUp, setAddingFollowUp] = useState(false);
    const [editingAdjourned, setEditingAdjourned] = useState(false);
    const [adjournedDateInput, setAdjournedDateInput] = useState(
        (matterNextAdjournedDate || '').slice(0, 10) || todayKey()
    );
    const [adjournedPurposeInput, setAdjournedPurposeInput] = useState('');
    const canManage = currentUser.id === note.authorId || currentUser.role === UserRole.Admin;

    const followUps = useMemo(
        () => (note.type === 'endorsement' ? parseEndorsementFollowUps(note.content || '') : []),
        [note.content, note.type]
    );
    // Post-polish round (§5): active vs completed follow-ups — ticking a task
    // strikes it through and folds it into the Completed group; unticking
    // restores it to the active list. Zero duplicate rows either way.
    const activeFollowUps = useMemo(() => followUps.filter((f) => !f.done), [followUps]);
    const doneFollowUps = useMemo(() => followUps.filter((f) => f.done), [followUps]);
    const [doneFoldedOut, setDoneFoldedOut] = useState(false);
    const nextAdjournedLine = useMemo(
        () => (note.type === 'endorsement' ? extractNextAdjournedLine(note.content || '') : null),
        [note.content, note.type]
    );
    // §4: "Next Adjourned: 4 January 2027 — Mention" — full date with year +
    // the recorded purpose, from the record line or the matter's own fields.
    const adjournedPillLabel = useMemo(
        () => formatAdjournedLabel(nextAdjournedLine, matterNextAdjournedDate, matterNextAdjournedPurpose),
        [nextAdjournedLine, matterNextAdjournedDate, matterNextAdjournedPurpose]
    );
    // §4: the DISPLAY body — the raw record's NEXT ADJOURNED DATE line and
    // FOLLOW-UP: checklist blocks are rendered by the interactive pill and
    // checkboxes below, so the body never duplicates them as plain text.
    const displayContent = useMemo(
        () => (note.type === 'endorsement' ? displayEndorsementBody(note.content || '') : (note.content || '')),
        [note.content, note.type]
    );
    const effectiveAdjournedForStatus = matterNextAdjournedDate || nextAdjournedLine;
    const adjournedElapsed = useMemo(
        () => isAdjournedDateElapsed(effectiveAdjournedForStatus),
        [effectiveAdjournedForStatus]
    );

    const authorName = authorNameOf(note, users);
    // The institutional record marks its own edit history: an updatedAt
    // meaningfully after the create is an edit (existing schema fields only).
    const wasEdited =
        new Date(note.updatedAt || note.createdAt || '').getTime() - new Date(note.createdAt || '').getTime() >
        60_000;

    const handleSave = async () => {
        if (!editContent.trim()) return;
        await onUpdate({
            ...note,
            // §3: plain notes carry an editable heading; endorsements keep
            // their system title (the record itself is the content).
            title: note.type === 'endorsement' ? note.title : (editTitle.trim() || note.title),
            content: editContent,
            updatedAt: new Date().toISOString(),
        });
        setIsEditing(false);
    };

    const handleCancel = () => {
        setEditContent(note.content);
        setEditTitle(note.title || '');
        setIsEditing(false);
    };

    return (
        <div className="flex gap-3 relative group">
            {/* Timeline Line — tighter between cards (ROUND 23) */}
            {!isLast && (
                <div className="absolute left-[17px] top-9 bottom-[-6px] w-px bg-slate-200 dark:bg-zinc-700 z-0"></div>
            )}

            {/* Avatar — the ATTENDING COUNSEL's moniker (e.g. "CU"); never "System". */}
            <div className={`
                relative z-10 w-9 h-9 rounded-full flex items-center justify-center text-white font-bold text-2xs shadow-sm ring-4 ring-slate-50 dark:ring-zinc-900 flex-shrink-0
                ${authorName ? getUserColor(authorName) : 'bg-slate-400 dark:bg-zinc-600'}
            `}>
                {authorName ? getInitials(authorName) : <DocumentIcon className="w-4 h-4" />}
            </div>

            {/* Content Bubble — tighter padding and spacing (ROUND 23) */}
            <div className="flex-grow pb-3 min-w-0">
                <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg rounded-tl-none p-3 shadow-sm relative hover:shadow-md transition-shadow">

                    <div className="flex justify-between items-start mb-1.5">
                        <div className="flex flex-col gap-0.5">
                            {/* Plain notes lead with their TITLE; endorsements
                                carry no meaningful title — the record itself is
                                the content (kept distinct, owner spec §2). */}
                            {note.type !== 'endorsement' && note.title ? (
                                <span className="text-sm font-bold text-slate-900 dark:text-white break-words">
                                    {note.title}
                                </span>
                            ) : null}
                            {authorName ? (
                                <span className={`text-sm ${note.type !== 'endorsement' ? 'font-medium text-slate-500 dark:text-zinc-400' : 'font-bold text-slate-900 dark:text-white'}`}>
                                    {authorName}
                                </span>
                            ) : null}
                            <span className="text-2xs text-slate-400 dark:text-zinc-500 font-medium">
                                {sittingDateLabelOf(note)}
                                {wasEdited ? ' · edited' : ''}
                            </span>
                        </div>

                        {canManage && !isEditing && (
                            <div className="flex items-center gap-1 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                                {/* ROUND 49 (owner spec, image_cddce7): one-click
                                    "Convert to Case Note" — the record keeps
                                    its words and dates, but moves to the
                                    matter's Notes surface (registry searches
                                    and follow-ups never pollute Endorsements). */}
                                {note.type === 'endorsement' && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        icon={ChatAltIcon}
                                        aria-label="Convert to Case Note — move this record to the matter's Notes surface without re-recording"
                                        title="Convert to Case Note — move this record to the matter's Notes surface without re-recording"
                                        onClick={() => void onConvertToCaseNote(note)}
                                    />
                                )}
                                <button
                                    onClick={() => setIsEditing(true)}
                                    className="text-slate-400 hover:text-primary-600 p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-700 transition-colors"
                                    title="Edit Endorsement"
                                >
                                    <EditIcon className="w-3.5 h-3.5" />
                                </button>
                                <button
                                    onClick={() => onDelete(note.id, note.title)}
                                    className="text-slate-400 hover:text-red-500 p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-700 transition-colors"
                                    title="Delete Endorsement"
                                >
                                    <TrashIcon className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Body */}
                    {isEditing ? (
                        <div className="space-y-2.5">
                            {/* Post-polish §3: the heading edits alongside the
                                body for plain notes — never locked, never
                                omitted in edit mode. */}
                            {note.type !== 'endorsement' && (
                                <Input
                                    label="Heading"
                                    value={editTitle}
                                    onChange={(e) => setEditTitle(e.target.value)}
                                    placeholder="e.g. New matter intake"
                                    inputClassName="text-sm font-semibold"
                                />
                            )}
                            <textarea
                                value={editContent}
                                onChange={(e) => setEditContent(e.target.value)}
                                className="w-full text-sm p-3 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 focus:ring-2 focus:ring-primary-500 min-h-[100px] outline-none"
                            />
                            <p className="text-2xs text-slate-400 dark:text-zinc-500">
                                Edit the record and its dates directly — saving logs your name, the matter and the time to the firm activity trail and notifies everyone on the matter.
                            </p>
                            <div className="flex justify-end gap-2">
                                <button onClick={handleCancel} className="p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-700 rounded-lg text-xs font-bold flex items-center gap-1">
                                    <XIcon className="w-3.5 h-3.5" /> Cancel
                                </button>
                                <button onClick={() => void handleSave()} className="bg-primary-600 text-white px-4 py-2 rounded-lg text-xs font-bold hover:bg-primary-700 transition-all flex items-center gap-1.5">
                                    <CheckIcon className="w-3.5 h-3.5" /> Save Changes
                                </button>
                            </div>
                        </div>
                    ) : looksLikeHtml(displayContent) ? (
                        /* Rich notes (DraftPro/ALOA-authored) render as sanitized
                         * HTML — headings and lists read as written, never as
                         * a wall of tags. The DISPLAY copy: the interactive
                         * pill/checkboxes own the adjourned + follow-up data,
                         * so the body never duplicates them as plain text. */
                        <div
                            className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed break-words prose prose-sm dark:prose-invert max-w-none prose-p:my-1.5 prose-headings:mb-2 prose-headings:mt-3 prose-li:my-0.5"
                            dangerouslySetInnerHTML={{ __html: sanitize(displayContent) }}
                        />
                    ) : (
                        <div className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
                            {displayContent}
                        </div>
                    )}

                    {/* Interactive NEXT ADJOURNED DATE & ELAPSED badge */}
                    {note.type === 'endorsement' && (nextAdjournedLine || matterNextAdjournedDate) && !isEditing && (
                        <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-zinc-700/60">
                            {!editingAdjourned ? (
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                        variant="bare"
                                        size="sm"
                                        onClick={() => {
                                            setAdjournedDateInput((matterNextAdjournedDate || '').slice(0, 10) || todayKey());
                                            setEditingAdjourned(true);
                                        }}
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
                                        title="Click to update Next Adjourned Date"
                                    >
                                        <CalendarIcon className="w-3.5 h-3.5" />
                                        <span>Next Adjourned: {adjournedPillLabel}</span>
                                    </Button>
                                    {adjournedElapsed && (
                                        <span className="px-2 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                                            ELAPSED
                                        </span>
                                    )}
                                </div>
                            ) : (
                                <div className="flex flex-wrap items-end gap-2 bg-slate-50 dark:bg-zinc-900/60 p-2.5 rounded-lg border border-slate-200 dark:border-zinc-700">
                                    <Input
                                        type="date"
                                        label="New Adjourned Date"
                                        value={adjournedDateInput}
                                        onChange={(e) => setAdjournedDateInput(e.target.value)}
                                        className="w-40"
                                        containerClassName="!mb-0"
                                    />
                                    <Input
                                        type="text"
                                        label="Purpose / Stage (optional)"
                                        placeholder="e.g. Hearing / Ruling"
                                        value={adjournedPurposeInput}
                                        onChange={(e) => setAdjournedPurposeInput(e.target.value)}
                                        className="w-44"
                                        containerClassName="!mb-0"
                                    />
                                    <Button
                                        variant="primary"
                                        size="sm"
                                        onClick={() => {
                                            if (adjournedDateInput && onUpdateAdjournedDate) {
                                                void onUpdateAdjournedDate(note, adjournedDateInput, adjournedPurposeInput);
                                                setEditingAdjourned(false);
                                            }
                                        }}
                                    >
                                        Save Date
                                    </Button>
                                    <Button variant="ghost" size="sm" onClick={() => setEditingAdjourned(false)}>
                                        Cancel
                                    </Button>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Interactive Follow-Up Action Checkboxes — §5: the
                        ACTIVE tasks stay listed; ticking one strikes it
                        through with a crisp green checkmark and folds it
                        into the Completed group (collapsed by default);
                        unticking restores it cleanly to the active list.
                        The literal "[x]" text never renders — the record
                        stores it, the checkbox owns the display. */}
                    {note.type === 'endorsement' && !isEditing && (followUps.length > 0 || onAddFollowUpItem) && (
                        <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-zinc-700/60 space-y-1.5">
                            {(activeFollowUps.length > 0 || doneFollowUps.length > 0) && (
                                <p className="text-3xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500">
                                    Follow-up tasks
                                </p>
                            )}
                            {activeFollowUps.map((item) => {
                                const canSplit = splitFollowUpStatements(item.text).length > 1;
                                return (
                                    <div key={item.id} className="flex items-start gap-2 group/fu animate-in fade-in slide-in-from-top-1 duration-200">
                                        <Button
                                            variant="bare"
                                            size="sm"
                                            role="checkbox"
                                            aria-checked={false}
                                            onClick={() => onToggleFollowUp?.(note, item)}
                                            aria-label={`Toggle follow-up: ${item.text}`}
                                            className={`mt-0.5 w-4 h-4 p-0 rounded border flex items-center justify-center flex-shrink-0 transition-colors ${
                                                'border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 hover:border-emerald-400 dark:hover:border-emerald-500'
                                            }`}
                                        >
                                        </Button>
                                        <span className="text-xs flex-1 leading-snug text-slate-700 dark:text-zinc-200">
                                            {item.text}
                                        </span>
                                        {canSplit && onSplitFollowUp && (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => void onSplitFollowUp(note, item)}
                                                className="text-3xs px-1.5 py-0.5 h-auto"
                                                title="Split compound statement into separate follow-up tasks"
                                            >
                                                Split
                                            </Button>
                                        )}
                                    </div>
                                );
                            })}
                            {/* §5: the Completed group — struck-through, green
                                checkmarks, folded by default; unticking a row
                                restores it to the active list above with no
                                duplicate rows anywhere. */}
                            {doneFollowUps.length > 0 && (
                                <div className="rounded-md bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-700/60 px-1.5 py-1">
                                    <button
                                        onClick={() => setDoneFoldedOut((v) => !v)}
                                        className="flex w-full items-center gap-1.5 text-3xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500 hover:text-slate-600 dark:hover:text-zinc-300 transition-colors"
                                        aria-expanded={doneFoldedOut}
                                    >
                                        <svg
                                            className={`w-3 h-3 transition-transform duration-200 ${doneFoldedOut ? 'rotate-90' : ''}`}
                                            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}
                                        >
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                                        </svg>
                                        Completed ({doneFollowUps.length})
                                    </button>
                                    {doneFoldedOut && (
                                        <div className="mt-1 space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-200">
                                            {doneFollowUps.map((item) => (
                                                <div key={item.id} className="flex items-start gap-2 group/fu">
                                                    <Button
                                                        variant="bare"
                                                        size="sm"
                                                        role="checkbox"
                                                        aria-checked={true}
                                                        onClick={() => onToggleFollowUp?.(note, item)}
                                                        aria-label={`Mark follow-up active again: ${item.text}`}
                                                        className="mt-0.5 w-4 h-4 p-0 rounded border flex items-center justify-center flex-shrink-0 transition-all bg-emerald-500 border-emerald-500 text-white"
                                                    >
                                                        <CheckIcon className="w-3 h-3" />
                                                    </Button>
                                                    <span className="text-xs flex-1 leading-snug line-through text-slate-400 dark:text-zinc-500">
                                                        {item.text}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                            {addingFollowUp ? (
                                <div className="flex items-center gap-1.5 pt-1">
                                    <Input
                                        type="text"
                                        placeholder="Add follow-up step(s)…"
                                        value={newFollowUp}
                                        onChange={(e) => setNewFollowUp(e.target.value)}
                                        className="text-xs py-1 flex-1"
                                        containerClassName="!mb-0 flex-1"
                                    />
                                    <Button
                                        variant="primary"
                                        size="sm"
                                        onClick={() => {
                                            if (newFollowUp.trim() && onAddFollowUpItem) {
                                                void onAddFollowUpItem(note, newFollowUp.trim());
                                                setNewFollowUp('');
                                                setAddingFollowUp(false);
                                            }
                                        }}
                                    >
                                        Add
                                    </Button>
                                    <Button variant="ghost" size="sm" onClick={() => setAddingFollowUp(false)}>
                                        Cancel
                                    </Button>
                                </div>
                            ) : onAddFollowUpItem ? (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setAddingFollowUp(true)}
                                    className="text-2xs text-primary-600 dark:text-primary-400 px-1 py-0.5 h-auto"
                                >
                                    + Add follow-up task
                                </Button>
                            ) : null}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

const TeamDiscussionTab: React.FC<TeamDiscussionTabProps> = ({ matterId, notes, users, currentUser, onAddNote, onUpdateNote, openModal, onDeleteNote, filterType = 'all' }) => {
    // ROUND 23 (owner spec §2): the entry box is NOT always open — court and
    // outcome entries normally arrive through the court/outcome workflows, so
    // the timeline stays clean by default and the header's NEW ENDORSEMENT
    // trigger drops the compose box down on demand.
    const [composerOpen, setComposerOpen] = useState(false);
    const [sittingDate, setSittingDate] = useState(todayKey());
    const [content, setContent] = useState('');
    const { addToast } = useUI();
    const { coreState } = useCoreState();
    const { executionState } = useExecutionState();
    const { matterState } = useMatterState();
    const { addItem, handleUpdateMatter, handleAddTask, handleUpdateTaskStatus, logActivity } = useDataActions();
    const notifyEndorsement = useEndorsementNotify();
    // ROUND 49: legal WhatsApp parity — the manual one-click client update
    // runs through the SAME gated public action ComposeModal uses (session +
    // firm verified, rate-limited) and logs an audit row with the matter link.
    const { bearerToken } = useAuth();
    const sendWhatsAppAction = useMutation(api.communications.sendWhatsApp as any);
    const logAutomationAction = useMutation(api.sentry.logAutomation as any);

    // The composer value mirrored in a ref — the Stage-B formatting pass
    // reads the live field through it, and the matter context lines below
    // ground it so a half-heard name is never silently "corrected".
    const contentRef = useRef(content);
    useEffect(() => { contentRef.current = content; }, [content]);


    const eventTypeNames = useMemo(
        () => (coreState.eventTypes || []).map((t: any) => t.name).filter(Boolean) as string[],
        [coreState.eventTypes]
    );
    const matter = useMemo(
        () => (matterState.matters || []).find((m: any) => m.id === matterId || m._id === matterId),
        [matterState.matters, matterId]
    );
    const matterTitle: string | undefined = matter?.title;
    const matterSuitNumber: string | undefined = matter?.suitNumber;

    // ── ALOA VOX in the composer (ROUND 42 — two-stage streaming): words
    //    stream into the endorsement box LIVE while speaking (interim +
    //    finalized chunks, deduplicated so words never repeat; existing
    //    text preserved when appending), and pressing Stop runs the one
    //    shared endorsement formatting pass — filler out, structure in,
    //    every fact frozen exactly as dictated. The raw transcript is kept
    //    so the Raw chip can swap back; a failed pass never eats the words.
    const vox = useStreamingVox({
        surface: 'endorsement',
        entityContext: [
            { key: 'Matter title', value: matterTitle || '(not stated)' },
            { key: 'Suit number', value: matterSuitNumber || '(not stated)' },
        ],
        getText: () => contentRef.current,
        onText: (text) => setContent(text),
        onError: (message, opts) => addToast(message, opts),
        onFormatted: () => addToast('Endorsement refined — check it before posting.', { type: 'success', duration: 5000 }),
    });


    // ROUND 23 — one choke point for posting an endorsement note. The record
    // saves as the standard Nigerian file jacket: Date (the SITTING date, so a
    // missed sitting backdates cleanly into chronological order), Appearances
    // (from the matter's own parties), the lawyer's words, and no
    // Next-Adjourned-Date line (a next date is set through the outcome flow).
    const postEndorsementNote = async (): Promise<void> => {
        const assignedUsers = matter?.assignedUsers || [];
        const isColleaguesMatter = assignedUsers.length > 0 && !assignedUsers.includes(currentUser.id);
        const title =
            `Endorsement — ${matterTitle || 'Matter'}` +
            (isColleaguesMatter ? ` (brief held by ${currentUser.name})` : '');
        const jacket = formatEndorsementJacket({
            matter: matter as any,
            viewerName: currentUser.name,
            bodyText: content,
            nowISO: sittingDate || todayKey(),
            nextDate: null,
        });
        await onAddNote(matterId, title, jacket, 'endorsement');
        // ROUND 23 (owner spec §4): the matter's attached users are notified
        // — best-effort, never blocks or alarms.
        notifyEndorsement({ matterId, action: 'created', snippet: content.trim().slice(0, 90) });
    };

    const closeComposer = () => {
        setComposerOpen(false);
        setContent('');
        setSittingDate(todayKey());
    };

    const handlePost = async () => {
        if (!content.trim()) return;
        try {
            await postEndorsementNote();
            closeComposer();
        } catch {
            /* addItem already surfaced the server's verbatim rejection —
             * the composer stays open with the text intact. */
        }
    };

    // ROUND 23 — editing an endorsement also writes the institutional audit
    // row and notifies the matter's attached users (legal record standards).
    const handleUpdateNoteWithAudit = async (note: NotePage) => {
        await onUpdateNote(note);
        if (note.type === 'endorsement') {
            logActivity('Edited an endorsement', 'Matter', matterId, matterTitle || 'Matter', matterId);
            notifyEndorsement({
                matterId,
                noteId: note.id,
                action: 'edited',
                snippet: (note.content || '').trim().slice(0, 90),
            });
        }
    };

    // ── ONE-CLICK TASK (owner brief 2026-11-24: "Should this not be
    //    automatically recorded? Must there be some extra step… before it
    //    can be logged as something that will enter the calendar…?").
    //    The endorsement is posted AND the task is created directly — no
    //    form round-trip. The first line becomes the task title; a spoken
    //    date ("file before 12/03/2026") becomes the due date. No date →
    //    no due date (never fabricate a legal deadline). handleAddTask is
    //    the same pipeline TaskForm uses (offline queue, notifications).
    const handleCreateTask = async () => {
        if (!content.trim()) {
            addToast(`Please type or dictate the endorsement first to convert it to a task.`, { type: 'error' });
            return;
        }
        const dated = extractDatedMention(content);
        const title = endorsementTitleFrom(content);
        try {
            await handleAddTask({
                title,
                description: content,
                status: TaskStatus.Todo,
                dueDate: dated ? dated.date.toISOString() : null,
                assignedUsers: [currentUser.id],
                assigneeType: 'team',
                isSharedWithPortal: false,
                matterId,
                priority: TaskPriority.Medium,
            });
            await postEndorsementNote();
            closeComposer();
            if (dated) {
                addToast(`Task due ${formatDatedMention(dated)} — read from the endorsement.`, { type: 'success', duration: 6000 });
            } else if (matterTitle) {
                addToast(`Task created for ${matterTitle} (no date in the endorsement — open it in Tasks to add a due date).`, { type: 'info', duration: 6000 });
            }
        } catch (e: any) {
            addToast(e?.message || 'Could not create the task — the endorsement was not posted.', { type: 'error' });
        }
    };

    // ── ONE-CLICK CLIENT WHATSAPP UPDATE (ROUND 49, owner spec 2026-12-03):
    //    posts nothing until the user posts the endorsement — this action ONLY
    //    sends the client-safe post-court / adjournment update. STRICT
    //    RECIPIENT SAFEGUARD: the recipient is resolved EXCLUSIVELY from the
    //    matter's own client contact (matter.clientId) with a valid Nigerian
    //    WhatsApp number — opposing parties / opposing counsel are never
    //    reachable through this path. The summary is stripped of the jacket
    //    scaffolding and any internal markers (clientSafeCourtSummary); the
    //    send + its audit row (messageType "court_update", matter-linked)
    //    land on the Matter + Messages timeline.
    const handleSendClientUpdate = async () => {
        if (!content.trim()) {
            addToast(`Please type or dictate today's proceeding first — the client update is built from it.`, { type: 'error' });
            return;
        }
        const client = ((matterState as any).contacts || []).find((c: any) => c.id === (matter as any)?.clientId);
        const phone = clientWhatsAppNumber(client || {});
        if (!phone) {
            addToast(
                `No valid WhatsApp number on ${matterTitle || "the matter"}'s client contact — add a Nigerian number (e.g. 080…) to the client's contact record first.`,
                { type: 'error', duration: 7000 }
            );
            return;
        }
        const firmName = (coreState.firmDetails as any)?.name || 'PracticePro';
        const firmId = ((matter as any)?.firmId || (currentUser as any).firmId || (coreState.firmDetails as any)?.id || '').toString();
        const clientName = (client as any)?.name || 'Client';
        const text = buildPostCourtUpdateTemplate({
            matter: matter as any,
            clientName,
            summary: clientSafeCourtSummary(content),
            firmName,
        });
        addToast('Sending the client update on WhatsApp…', { type: 'info' });
        try {
            const res: any = await sendWhatsAppAction({
                to: phone,
                messageText: text,
                firmId,
                sessionToken: bearerToken ?? undefined,
            });
            const status: 'sent' | 'simulated' | 'failed' = res?.simulated ? 'simulated' : res?.success ? 'sent' : 'failed';
            if (status === 'failed') {
                addToast(res?.error || 'The WhatsApp send failed — open Messages → Sent for the reason.', { type: 'error', duration: 7000 });
            } else {
                addToast(
                    status === 'simulated'
                        ? `Client update SIMULATED (WhatsApp gateway not configured) — nothing was delivered to ${clientName}.`
                        : `Client update sent to ${clientName} on WhatsApp.`,
                    { type: 'success', duration: 6000 }
                );
            }
            // Audit row — Matter + Messages timeline (failures never flip the send outcome).
            try {
                await logAutomationAction({
                    firmId,
                    userEmail: currentUser.email,
                    sessionToken: bearerToken ?? undefined,
                    matterId,
                    matterTitle: matterTitle || 'Matter',
                    messageType: 'court_update',
                    channel: 'whatsapp',
                    recipient: `+${phone}`,
                    messagePreview: text.slice(0, 200),
                    messageContent: text,
                    direction: 'outbound',
                    senderName: currentUser.name || 'Chambers',
                    status,
                    errorMessage: status === 'failed' ? res?.error : undefined,
                    errorClass: status === 'failed' ? res?.errorClass : undefined,
                    messageId: res?.messageId,
                    triggeredBy: currentUser.id,
                });
            } catch (logErr) {
                console.warn('[TeamDiscussionTab] court_update log write failed (send already completed):', logErr);
            }
            logActivity('Sent a client update on WhatsApp', 'Matter', matterId, matterTitle || 'Matter', matterId);
        } catch (e: any) {
            addToast(e?.message || 'Could not send the client update.', { type: 'error' });
        }
    };

    // ── ONE-CLICK EVENT: posted + on the calendar immediately. A spoken
    //    date lands the event on that date (time-of-day if spoken, else
    //    09:00 — the court convention); no date → today 09:00, stated
    //    plainly in the toast so nothing happens silently.
    //    ROUND 23 (parity): the event carries the matter's court, judicial
    //    division and its team as attendees — the same wiring the Court
    //    Mode outcome flow uses, so the item shows on the main calendar
    //    AND in the court diary/date picker (shared date-key wiring).
    const handleCreateEvent = async () => {
        if (!content.trim()) {
            addToast(`Please type or dictate the endorsement first to convert it to an event.`, { type: 'error' });
            return;
        }
        const dated = extractDatedMention(content);
        const title = endorsementTitleFrom(content);
        const base = dated ? dated.date : new Date();
        const timeMinutes = dated?.timeMinutes ?? 9 * 60;
        const hours = Math.floor(timeMinutes / 60);
        const minutes = timeMinutes % 60;
        const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes, 0, 0);
        const end = new Date(start.getTime() + 60 * 60 * 1000);
        try {
            await addItem('events', {
                title,
                description: content,
                matterTitle,
                type: coerceEventType('Mention', eventTypeNames),
                date: start.toISOString(),
                endDate: end.toISOString(),
                matterId,
                status: 'Active',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                court: matter?.court,
                judicialDivision: matter?.judicialDivision,
                assignedUsers: (matter?.assignedUsers || []).length > 0 ? matter!.assignedUsers : [currentUser.id],
            }, `Event: ${title}`);
            await postEndorsementNote();
            closeComposer();
            const when = start.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
            addToast(
                dated
                    ? `Added to the diary for ${formatDatedMention(dated)} — tap it on the calendar to adjust.`
                    : `No date found in the endorsement — added for ${when}. Tap it on the calendar to move it.`,
                { type: 'success', duration: 6000 }
            );
        } catch (e: any) {
            addToast(e?.message || 'Could not create the event — the endorsement was not posted.', { type: 'error' });
        }
    };

    // ROUND 49 (owner spec, image_cddce7): "Move / Convert to Case Note" —
    //    deterministic relabel of a saved endorsement (type 'user', "Note —"
    //    title, the jacket's Endorsement: section becomes Case Notes:). The
    //    words and dates never change; the record simply moves to the matter's
    //    Notes surface so a registry-search or follow-up entry never has to be
    //    re-recorded. Audit row + toast; failures surface verbatim.
    const handleConvertToCaseNote = async (note: NotePage) => {
        try {
            await onUpdateNote({
                ...note,
                type: 'user',
                title: (note.title || '').replace(/^Endorsement\b/i, 'Note'),
                content: caseNoteFromEndorsementJacket(note.content || ''),
                updatedAt: new Date().toISOString(),
            });
            logActivity('Converted an endorsement to a case note', 'Matter', matterId, matterTitle || 'Matter', matterId);
            addToast('Converted to a case note — it now lives in the matter\u2019s Notes surface.', { type: 'success' });
        } catch (e: any) {
            addToast(e?.message || 'Could not convert the record.', { type: 'error' });
        }
    };

    // ROUND 23 — chronological order by the SITTING date (the jacket's Date
    // line), falling back to the save moment: a missed or earlier
    // endorsement posted today slots cleanly BETWEEN the existing records.
    const matterNotes = (Array.isArray(notes) ? notes : [])
        .filter(n => n.matterId === matterId && (n.type === 'endorsement' || n.type === 'user'));
    const endorsements = matterNotes
        .filter(n => filterType !== 'user' && n.type === 'endorsement')
        .sort((a, b) => endorsementOrderMs(b) - endorsementOrderMs(a) || (b.id || '').localeCompare(a.id || ''));
    const plainNotes = matterNotes
        .filter(n => filterType !== 'endorsement' && n.type === 'user')
        .sort((a, b) => new Date(b.createdAt || '').getTime() - new Date(a.createdAt || '').getTime());

    // PHASE 2.4 (matter-view audit): DATA-DRIVEN category filters for the
    // endorsement timeline. The category is structured, persisted metadata
    // (notePages.endorsementCategory, written by the canonical proceedings
    // flow) — never a title-substring guess. Rows without a category (legacy
    // endorsements and plain imports) fall under "other" honestly.
    const ENDORSEMENT_CATEGORY_LABELS: Record<string, string> = {
        appearance: 'Appearances',
        adjournment: 'Adjournments',
        order: 'Orders & directions',
        costs: 'Costs',
        substituted_service: 'Substituted service',
        further_address: 'Further addresses',
        ruling: 'Rulings',
        other: 'Other',
    };
    const [endorsementCategoryFilter, setEndorsementCategoryFilter] = useState<string>('all');
    const endorsementCategoryCounts = React.useMemo(() => {
        const counts: Record<string, number> = {};
        for (const e of endorsements) {
            const cat = (e as any).endorsementCategory || 'other';
            counts[cat] = (counts[cat] || 0) + 1;
        }
        return counts;
    }, [endorsements]);
    const filteredEndorsements = endorsementCategoryFilter === 'all'
        ? endorsements
        : endorsements.filter(e => ((e as any).endorsementCategory || 'other') === endorsementCategoryFilter);
    const lastEndorsement = filteredEndorsements[0] || null;
    const previousEndorsements = filteredEndorsements.slice(1);

    const [headerAdjournedEditing, setHeaderAdjournedEditing] = useState(false);
    const [headerAdjournedDate, setHeaderAdjournedDate] = useState(
        (matter?.nextAdjournedDate || '').slice(0, 10) || todayKey()
    );
    const [headerAdjournedPurpose, setHeaderAdjournedPurpose] = useState('');
    // Post-polish round (§3): the Endorsements | Notes switcher. On the
    // matter's Endorsements tab both surfaces live here — the segmented
    // toggle swaps between the formal record and the internal notes; each
    // surface carries its own creation trigger on the same header row.
    const [activeSurface, setActiveSurface] = useState<'endorsements' | 'notes'>('endorsements');
    const surface: 'endorsements' | 'notes' = filterType === 'all' ? activeSurface : (filterType === 'user' ? 'notes' : 'endorsements');
    // The New Note composer — heading + body, same pipeline as the
    // endorsement composer (handleAddMatterNote), posted as type 'user'.
    const [noteComposerOpen, setNoteComposerOpen] = useState(false);
    const [noteTitle, setNoteTitle] = useState('');
    const [noteContent, setNoteContent] = useState('');

    const closeNoteComposer = () => {
        setNoteComposerOpen(false);
        setNoteTitle('');
        setNoteContent('');
    };

    const handlePostNote = async () => {
        if (!noteContent.trim()) return;
        try {
            await onAddNote(
                matterId,
                noteTitle.trim() || endorsementTitleFrom(noteContent) || 'Note',
                noteContent,
                'user',
            );
            closeNoteComposer();
        } catch {
            /* addItem already surfaced the server's rejection — the
             * composer stays open with the text intact. */
        }
    };
    const headerAdjournedElapsed = useMemo(
        () => isAdjournedDateElapsed(matter?.nextAdjournedDate),
        [matter?.nextAdjournedDate]
    );

    const syncTaskCompletion = async (itemText: string, done: boolean) => {
        const matterTasks = (executionState.tasks || []).filter((t: any) => t.matterId === matterId);
        const norm = itemText.trim().toLowerCase();
        const match = matterTasks.find((t: any) => String(t.title || '').trim().toLowerCase() === norm);
        if (match) {
            await handleUpdateTaskStatus(match.id, done ? TaskStatus.Done : TaskStatus.Todo);
        }
    };

    const handleToggleFollowUp = async (note: NotePage, item: ParsedFollowUpItem) => {
        const nextDone = !item.done;
        const updatedContent = toggleFollowUpInContent(note.content || '', item.lineIndex, nextDone);
        await onUpdateNote({ ...note, content: updatedContent, updatedAt: new Date().toISOString() });
        await syncTaskCompletion(item.text, nextDone);
    };

    const handleSplitFollowUp = async (note: NotePage, item: ParsedFollowUpItem) => {
        const parts = splitFollowUpStatements(item.text);
        if (parts.length <= 1) return;
        const lines = String(note.content || '').split(/\r?\n/);
        lines[item.lineIndex] = parts.map((p) => `- [${item.done ? 'x' : ' '}] ${p}`).join('\n');
        const updatedContent = lines.join('\n');
        await onUpdateNote({ ...note, content: updatedContent, updatedAt: new Date().toISOString() });
        for (const p of parts) {
            await handleAddTask({
                title: p,
                status: item.done ? TaskStatus.Done : TaskStatus.Todo,
                matterId,
                assignedUsers: [currentUser.id],
                creatorId: currentUser.id,
                priority: TaskPriority.Medium,
            });
        }
        addToast(`Split into ${parts.length} discrete follow-up tasks.`, { type: 'success' });
    };

    const handleAddFollowUpItem = async (note: NotePage, rawText: string) => {
        const parts = splitFollowUpStatements(rawText);
        const toAdd = parts.length > 0 ? parts : [rawText];
        const additions = toAdd.map((p) => `- [ ] ${p}`).join('\n');
        const hasSection = /^FOLLOW[- ]?UP/im.test(note.content || '');
        const updatedContent = hasSection
            ? `${(note.content || '').trim()}\n${additions}`
            : `${(note.content || '').trim()}\n\nFOLLOW-UP:\n${additions}`;
        await onUpdateNote({ ...note, content: updatedContent, updatedAt: new Date().toISOString() });
        for (const p of toAdd) {
            await handleAddTask({
                title: p,
                status: TaskStatus.Todo,
                matterId,
                assignedUsers: [currentUser.id],
                creatorId: currentUser.id,
                priority: TaskPriority.Medium,
            });
        }
        addToast(`Added ${toAdd.length} follow-up task${toAdd.length === 1 ? '' : 's'} & synced to Tasks & Events.`, { type: 'success' });
    };

    const handleUpdateAdjournedDate = async (note: NotePage | null, dateISO: string, purpose?: string) => {
        if (!dateISO || !matter) return;
        handleUpdateMatter({
            ...matter,
            nextAdjournedDate: dateISO,
            ...(purpose?.trim() ? { stage: purpose.trim() } : {}),
        });
        if (note) {
            const updatedContent = updateNextAdjournedInContent(note.content || '', dateISO, purpose);
            await onUpdateNote({ ...note, content: updatedContent, updatedAt: new Date().toISOString() });
        }
        logActivity(`Updated Next Adjourned Date to ${dateISO}`, 'Matter', matterId, matterTitle || 'Matter', matterId);
        addToast('Next adjourned date updated.', { type: 'success' });
    };

    const timelineItem = (note: NotePage, isLast: boolean) => (
        <EndorsementTimelineItem
            key={note.id}
            note={note}
            users={users}
            currentUser={currentUser}
            onDelete={onDeleteNote}
            onUpdate={handleUpdateNoteWithAudit}
            onConvertToCaseNote={handleConvertToCaseNote}
            onToggleFollowUp={handleToggleFollowUp}
            onSplitFollowUp={handleSplitFollowUp}
            onAddFollowUpItem={handleAddFollowUpItem}
            onUpdateAdjournedDate={handleUpdateAdjournedDate}
            matterNextAdjournedDate={matter?.nextAdjournedDate}
            matterNextAdjournedPurpose={(matter as any)?.stage}
            isLast={isLast}
        />
    );

    return (
        <div className="max-w-3xl mx-auto py-2">
            {/* 1. Header row — §3: the Endorsements | Notes switcher, the
                NEXT ADJOURNED pill (full date + purpose, §4) and the
                surface's own creation trigger, all on ONE clean row that
                never wraps or crowds. */}
            <div className="flex items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2 min-w-0 flex-nowrap">
                    <div className="w-1 h-5 bg-primary-500 rounded-full flex-shrink-0" />
                    {filterType === 'all' ? (
                        <div
                            className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-0.5 flex-shrink-0"
                            role="tablist"
                            aria-label="Endorsements / Notes"
                        >
                            <button
                                role="tab"
                                aria-selected={surface === 'endorsements'}
                                onClick={() => setActiveSurface('endorsements')}
                                className={`px-2.5 py-1 text-2xs font-black uppercase tracking-wider rounded-md transition-all whitespace-nowrap ${
                                    surface === 'endorsements'
                                        ? 'bg-white dark:bg-zinc-700 text-slate-900 dark:text-white shadow-sm'
                                        : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'
                                }`}
                            >
                                Endorsements
                            </button>
                            <button
                                role="tab"
                                aria-selected={surface === 'notes'}
                                onClick={() => setActiveSurface('notes')}
                                className={`px-2.5 py-1 text-2xs font-black uppercase tracking-wider rounded-md transition-all whitespace-nowrap ${
                                    surface === 'notes'
                                        ? 'bg-white dark:bg-zinc-700 text-slate-900 dark:text-white shadow-sm'
                                        : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'
                                }`}
                            >
                                Notes
                            </button>
                        </div>
                    ) : (
                        <h3 className="text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                            {filterType === 'user' ? 'Notes' : 'Endorsements'}
                        </h3>
                    )}
                    {surface === 'endorsements' && matter?.nextAdjournedDate && !headerAdjournedEditing && (
                        <div className="flex items-center gap-1.5 min-w-0">
                            <Button
                                variant="bare"
                                size="sm"
                                onClick={() => {
                                    setHeaderAdjournedDate((matter.nextAdjournedDate || '').slice(0, 10) || todayKey());
                                    setHeaderAdjournedEditing(true);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-2xs font-bold bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 whitespace-nowrap min-w-0"
                                title="Click to change Next Adjourned Date"
                            >
                                <CalendarIcon className="w-3 h-3 flex-shrink-0" />
                                <span className="truncate">Next Adjourned: {formatAdjournedLabel(null, matter.nextAdjournedDate, (matter as any)?.stage)}</span>
                            </Button>
                            {headerAdjournedElapsed && (
                                <span className="px-2 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 flex-shrink-0">
                                    ELAPSED
                                </span>
                            )}
                        </div>
                    )}
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0 flex-nowrap">
                    {surface === 'endorsements' ? (
                        <Button
                            variant="secondary"
                            size="sm"
                            icon={PlusIcon}
                            onClick={() => setComposerOpen(true)}
                        >
                            New Endorsement
                        </Button>
                    ) : (
                        <Button
                            variant="secondary"
                            size="sm"
                            icon={PlusIcon}
                            onClick={() => setNoteComposerOpen(true)}
                        >
                            New Note
                        </Button>
                    )}
                </div>
            </div>
            {headerAdjournedEditing && (
                <div className="mb-4 flex flex-wrap items-end gap-2 bg-slate-50 dark:bg-zinc-900/60 p-3 rounded-lg border border-slate-200 dark:border-zinc-700">
                    <Input
                        type="date"
                        label="Next Adjourned Date"
                        value={headerAdjournedDate}
                        onChange={(e) => setHeaderAdjournedDate(e.target.value)}
                        className="w-40"
                        containerClassName="!mb-0"
                    />
                    <Input
                        type="text"
                        label="Purpose / Stage (optional)"
                        placeholder="e.g. Further Mention"
                        value={headerAdjournedPurpose}
                        onChange={(e) => setHeaderAdjournedPurpose(e.target.value)}
                        className="w-44"
                        containerClassName="!mb-0"
                    />
                    <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                            if (headerAdjournedDate) {
                                void handleUpdateAdjournedDate(null, headerAdjournedDate, headerAdjournedPurpose);
                                setHeaderAdjournedEditing(false);
                            }
                        }}
                    >
                        Save Date
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setHeaderAdjournedEditing(false)}>
                        Cancel
                    </Button>
                </div>
            )}

            {/* 2. The entry box — dropped down on demand only (the
                endorsement composer belongs to the Endorsements surface;
                the Notes surface owns its own composer below). */}
            {surface === 'endorsements' && composerOpen ? (
                <div className="mb-6 bg-white dark:bg-zinc-800 rounded-2xl shadow-md border border-slate-200 dark:border-zinc-700 overflow-hidden ring-1 ring-black/5 animate-in fade-in slide-in-from-top-1 duration-200">
                    <div className="p-1">
                        <textarea
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            placeholder="Write or dictate the endorsement… (tap the mic below to dictate)"
                            className="w-full border-none focus:ring-0 resize-none p-4 text-sm text-slate-700 dark:text-zinc-200 placeholder-slate-400 bg-transparent min-h-[120px]"
                        />
                    </div>

                    {/* Toolbar */}
                    <div className="bg-slate-50 dark:bg-zinc-900/50 px-3 py-2 flex flex-wrap gap-3 items-center justify-between border-t border-slate-100 dark:border-zinc-700">
                        <div className="flex gap-1 flex-wrap items-center">
                            {/* Sitting date — the jacket's Date line. Defaults to
                             * today; backdate a missed sitting and it slots into
                             * chronological order (owner spec §2). */}
                            <Input
                                type="date"
                                label="Sitting date"
                                value={sittingDate}
                                onChange={(e) => setSittingDate(e.target.value || todayKey())}
                                aria-label="Sitting date"
                                className="w-40"
                                containerClassName="!mb-0"
                            />
                            {/* ALOA VOX (ROUND 42) — the compact streaming trigger:
                                Dictate (words stream in live, refined on Stop)
                                + Reformat of the existing text + Raw/Retry
                                recovery chips. Never crowds the footer. */}
                            <VoxTrigger
                                vox={vox}
                                ariaLabelPrefix="Endorsement"
                                reformatAvailable={!!content.trim()}
                            />
                            <button
                                onClick={handleCreateTask}
                                title="Post endorsement & create the task immediately — a spoken date becomes the due date"
                                className="p-2 text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-white dark:hover:bg-zinc-700 rounded-lg transition-all text-xs font-semibold flex items-center gap-1.5"
                            >
                                <TasksIcon className="w-4 h-4" /> <span>+ Task</span>
                            </button>
                            <button
                                onClick={handleCreateEvent}
                                title="Post endorsement & put it on the calendar immediately — a spoken date becomes the event date"
                                className="p-2 text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-white dark:hover:bg-zinc-700 rounded-lg transition-all text-xs font-semibold flex items-center gap-1.5"
                            >
                                <CalendarIcon className="w-4 h-4" /> <span>+ Event</span>
                            </button>
                            {/* ROUND 49: one-click client-only WhatsApp update — the
                                recipient is the matter's own client contact, and the
                                text is the client-safe post-court template. */}
                            <Button
                                variant="ghost"
                                size="sm"
                                icon={ChatAltIcon}
                                title="Send the client a WhatsApp update of this proceeding (their number only — never opposing parties)"
                                onClick={() => void handleSendClientUpdate()}
                            >
                                Client Update
                            </Button>
                        </div>

                        <div className="flex items-center gap-2">
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={closeComposer}
                            >
                                Close
                            </Button>
                            <button
                                onClick={() => void handlePost()}
                                disabled={!content.trim()}
                                className="bg-slate-900 dark:bg-zinc-800 text-white dark:text-white px-5 py-2 rounded-lg text-sm font-bold shadow-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all whitespace-nowrap"
                            >
                                Post Endorsement
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 2b. §3: the New Note composer — heading + body, the same
             *    pipeline the endorsement composer posts through. */}
            {surface === 'notes' && noteComposerOpen ? (
                <div className="mb-6 bg-white dark:bg-zinc-800 rounded-2xl shadow-md border border-slate-200 dark:border-zinc-700 overflow-hidden ring-1 ring-black/5 animate-in fade-in slide-in-from-top-1 duration-200">
                    <div className="p-4 pb-2 space-y-2">
                        <Input
                            label="Heading"
                            value={noteTitle}
                            onChange={(e) => setNoteTitle(e.target.value)}
                            placeholder="e.g. New matter intake"
                            inputClassName="text-sm font-semibold"
                        />
                        <textarea
                            value={noteContent}
                            onChange={(e) => setNoteContent(e.target.value)}
                            placeholder="Write the internal note… (what the file needs to remember)"
                            className="w-full border-none focus:ring-0 resize-none text-sm text-slate-700 dark:text-zinc-200 placeholder-slate-400 bg-transparent min-h-[100px]"
                        />
                    </div>
                    <div className="bg-slate-50 dark:bg-zinc-900/50 px-3 py-2 flex items-center justify-between border-t border-slate-100 dark:border-zinc-700">
                        <p className="text-2xs text-slate-400 dark:text-zinc-500">
                            Internal note — stays on the matter&apos;s Notes surface (never an Endorsement).
                        </p>
                        <div className="flex items-center gap-2">
                            <Button variant="ghost" size="sm" onClick={closeNoteComposer}>
                                Close
                            </Button>
                            <button
                                onClick={() => void handlePostNote()}
                                disabled={!noteContent.trim()}
                                className="bg-slate-900 dark:bg-zinc-800 text-white dark:text-white px-5 py-2 rounded-lg text-sm font-bold shadow-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all whitespace-nowrap"
                            >
                                Post Note
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 3. The Endorsements timeline — LAST endorsement (with its date
             *    and Edit action alongside it), then PREVIOUS endorsements,
             *    tightly spaced, in clear chronological order. */}
            {surface === 'endorsements' ? (
                <div className="space-y-0 px-2">
                    {/* PHASE 2.4: the endorsement category pills (live counts,
                        structured metadata — the Stitch filter grammar). Only
                        rendered when categories exist on the matter's record. */}
                    {endorsements.length > 0 && (
                        <div role="group" aria-label="Endorsement category filters" className="flex items-center gap-1.5 flex-wrap pb-3">
                            {(['all', ...Object.keys(ENDORSEMENT_CATEGORY_LABELS)] as string[]).map((cat) => {
                                const count = cat === 'all' ? endorsements.length : (endorsementCategoryCounts[cat] || 0);
                                if (cat !== 'all' && count === 0) return null;
                                const active = endorsementCategoryFilter === cat;
                                return (
                                    <button
                                        key={cat}
                                        type="button"
                                        onClick={() => setEndorsementCategoryFilter(cat)}
                                        aria-pressed={active}
                                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-2xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/60 ${
                                            active
                                                ? 'bg-primary-600 text-white'
                                                : 'border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-700'
                                        }`}
                                    >
                                        {cat === 'all' ? 'All' : ENDORSEMENT_CATEGORY_LABELS[cat]}
                                        <span className={`tabular-nums ${active ? 'text-white/80' : 'text-slate-400 dark:text-zinc-500'}`}>({count})</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    {lastEndorsement ? (
                        <>
                            <div className="flex items-center justify-between gap-2 pb-2">
                                <p className="text-2xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500">
                                    Last endorsement · {sittingDateLabelOf(lastEndorsement)}
                                </p>
                            </div>
                            {timelineItem(lastEndorsement, previousEndorsements.length === 0)}
                            {previousEndorsements.length ? (
                                <>
                                    <p className="text-2xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500 pt-2 pb-2">
                                        Previous endorsements ({previousEndorsements.length})
                                    </p>
                                    {previousEndorsements.map((note, index) =>
                                        timelineItem(note, index === previousEndorsements.length - 1),
                                    )}
                                </>
                            ) : null}
                        </>
                    ) : composerOpen ? null : (
                        <div className="text-center py-12 opacity-60">
                            <div className="w-14 h-14 bg-slate-100 dark:bg-zinc-800 rounded-full flex items-center justify-center mx-auto mb-3">
                                <PlusIcon className="w-5 h-5 text-slate-400" />
                            </div>
                            <h3 className="text-slate-900 dark:text-white font-semibold">No Endorsements Yet</h3>
                            <p className="text-sm text-slate-500 mt-1">
                                Record today&apos;s outcome in Court Mode — or log a missed one here.
                            </p>
                        </div>
                    )}
                </div>
            ) : null}

            {/* 4. Plain NOTES — §3: cleanly separated on their own surface;
             *    never merged into the endorsement timeline. */}
            {surface === 'notes' ? (
                <div className="px-2">
                    {plainNotes.length ? (
                        <>
                            <p className="text-2xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500 pb-2">
                                Notes ({plainNotes.length})
                            </p>
                            {plainNotes.map((note, index) => timelineItem(note, index === plainNotes.length - 1))}
                        </>
                    ) : noteComposerOpen ? null : (
                        <div className="text-center py-12 opacity-60">
                            <div className="w-14 h-14 bg-slate-100 dark:bg-zinc-800 rounded-full flex items-center justify-center mx-auto mb-3">
                                <PlusIcon className="w-5 h-5 text-slate-400" />
                            </div>
                            <h3 className="text-slate-900 dark:text-white font-semibold">No Notes Yet</h3>
                            <p className="text-sm text-slate-500 mt-1">
                                Internal notes stay here — separate from the formal Endorsements record.
                            </p>
                        </div>
                    )}
                </div>
            ) : null}
        </div>
    );
};

export default TeamDiscussionTab;
