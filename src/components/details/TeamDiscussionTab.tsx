import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { NotePage, User, ModalType, UserRole, TaskStatus, TaskPriority } from '../../types';
import { getInitials, getUserColor } from '../../utils/colorUtils';
import { CalendarIcon, TasksIcon, TrashIcon, PlusIcon, EditIcon, CheckIcon, XIcon, DocumentIcon, ChatAltIcon } from '../../constants';
import { useUI } from '../../contexts/UIContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useExecutionState } from '../../contexts/ExecutionContext';
// ROUND 54 (owner spec 2026-12-07, unified dates): Lagos-anchored composition
// + the duplicate-sitting guard for the one-click endorsement→event path.
import { composeLagosEventDate, formatLagosDayKeyLong, lagosDayKeyOf, lagosToday } from '../../utils/lagosDate';
import { findActiveCourtEventOnDay, isCourtTypeLike } from '../../utils/courtDateSync';
import { useAuth } from '../../contexts/AuthContext';
import { sanitize } from '../../utils/sanitization';
import { useStreamingVox } from '../../hooks/useStreamingVox';
import { useEndorsementNotify } from '../../hooks/useEndorsementNotify';
import { extractDatedMention, formatDatedMention, endorsementTitleFrom } from '../../utils/endorsementDateParser';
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
// ROUND 53 (owner spec 2026-12-06): the court-presentable READ of a dictated/
// typed endorsement — jacket sections parsed, spoken filler/throat-clearing
// stripped, follow-up actions pulled out — while the raw record stays one
// click away and remains what the edit box edits.
import { courtPresentableEndorsement, nextAdjournedDayKey } from '../../utils/courtPresentableEndorsement';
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
    isLast: boolean;
}> = ({ note, users, currentUser, onDelete, onUpdate, onConvertToCaseNote, isLast }) => {

    const [isEditing, setIsEditing] = useState(false);
    const [editContent, setEditContent] = useState(note.content);
    // ROUND 53: court-presentable view by default; the raw dictated record
    // stays one toggle away (and remains what Edit edits, byte-for-byte).
    const [showRawEndorsement, setShowRawEndorsement] = useState(false);
    // CHUNK 4 (owner spec 2026-12-08): deleting an ENDORSEMENT — a court
    // record — is never a one-click act anymore. The trash button opens the
    // app's deleteConfirmation modal showing the endorsement date, the
    // appearances and the opening of the summary, with a permanent-record
    // warning (same grammar as bulk-close/delete everywhere else).
    const { openModal, closeModal, addToast } = useUI();
    const [updatingActionIndex, setUpdatingActionIndex] = useState<number | null>(null);
    const canManage = currentUser.id === note.authorId || currentUser.role === UserRole.Admin;

    const handleDeleteWithConfirm = () => {
        const presentable = courtPresentableEndorsement(String(note.content || ''));
        const summarySource = presentable.body || String(note.content || '');
        const summary = summarySource.length > 180 ? `${summarySource.slice(0, 180).trimEnd()}…` : summarySource;
        openModal('deleteConfirmation', note.id, {
            title: 'Delete this endorsement?',
            message: (
                <div className="space-y-3">
                    {note.type === 'endorsement' && (presentable.dateLabel || presentable.appearances.length > 0) ? (
                        <div className="rounded-lg border border-slate-100 dark:border-zinc-700/60 bg-slate-50/70 dark:bg-zinc-900/40 px-3 py-2 space-y-1">
                            {presentable.dateLabel && (
                                <p className="text-xs text-slate-600 dark:text-zinc-300"><span className="font-black uppercase text-2xs text-slate-400 mr-2">Date</span>{presentable.dateLabel}</p>
                            )}
                            {presentable.appearances.length > 0 && (
                                <p className="text-xs text-slate-600 dark:text-zinc-300"><span className="font-black uppercase text-2xs text-slate-400 mr-2">Appearances</span>{presentable.appearances.join('; ')}</p>
                            )}
                        </div>
                    ) : note.title ? (
                        <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">“{note.title}”</p>
                    ) : null}
                    {summary && (
                        <p className="text-xs text-slate-500 dark:text-zinc-400 italic leading-relaxed">{summary}</p>
                    )}
                    <p className="text-xs font-bold text-red-600 dark:text-red-400">
                        This is a permanent court record — deleting it removes it from the firm's history for this matter. This cannot be undone.
                    </p>
                </div>
            ),
            confirmText: 'Delete permanently',
            onConfirm: async () => {
                closeModal();
                onDelete(note.id, note.title);
            },
        });
    };

    const authorName = authorNameOf(note, users);
    // The institutional record marks its own edit history: an updatedAt
    // meaningfully after the create is an edit (existing schema fields only).
    const wasEdited =
        new Date(note.updatedAt || note.createdAt || '').getTime() - new Date(note.createdAt || '').getTime() >
        60_000;

    const handleSave = async () => {
        if (!editContent.trim()) return;
        await onUpdate({ ...note, content: editContent, updatedAt: new Date().toISOString() });
        setIsEditing(false);
    };

    const handleCancel = () => {
        setEditContent(note.content);
        setIsEditing(false);
    };

    const handleToggleFollowUp = async (actionText: string, actionIndex: number) => {
        if (updatingActionIndex !== null) return;
        const existing = (note.followUpActionStates || []).find(
            (state) => state.actionIndex === actionIndex && state.actionText === actionText,
        );
        const completed = !existing?.completed;
        const actionState = {
            actionIndex,
            actionText,
            completed,
            completedAt: null,
            completedBy: null,
        };
        const followUpActionStates = [
            ...(note.followUpActionStates || []).filter(
                (state) => state.actionIndex !== actionIndex || state.actionText !== actionText,
            ),
            actionState,
        ];
        setUpdatingActionIndex(actionIndex);
        try {
            await onUpdate({ ...note, followUpActionStates, updatedAt: new Date().toISOString() });
        } catch {
            addToast("Could not update this follow-up action.", { type: "error" });
        } finally {
            setUpdatingActionIndex(null);
        }
    };

    return (
        <div className="flex gap-3 relative group">
            {/* Timeline Line — tighter between cards (ROUND 23) */}
            {!isLast && (
                <div className="absolute left-[17px] top-9 bottom-0 w-px bg-slate-200 dark:bg-zinc-700 z-0"></div>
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
                                    onClick={handleDeleteWithConfirm}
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
                    ) : looksLikeHtml(note.content) ? (
                        /* Rich notes (DraftPro/ALOA-authored) render as sanitized
                         * HTML — headings and lists read as written, never as
                         * a wall of tags. */
                        <div
                            className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed break-words prose prose-sm dark:prose-invert max-w-none prose-p:my-1.5 prose-headings:mb-2 prose-headings:mt-3 prose-li:my-0.5"
                            dangerouslySetInnerHTML={{ __html: sanitize(note.content) }}
                        />
                    ) : note.type === 'endorsement' ? (
                        /* ROUND 53 — the COURT-PRESENTABLE read for endorsements:
                         * jacket sections parsed into labelled rows, the body
                         * stripped of spoken filler/throat-clearing/repetition,
                         * first-person obligations pulled into a follow-up
                         * actions list. Raw (the record itself) is one toggle
                         * away and is what Edit edits — nothing is rewritten
                         * on disk, only presented. */
                        <EndorsementCourtView
                            note={note}
                            showRaw={showRawEndorsement}
                            onToggleRaw={() => setShowRawEndorsement((v) => !v)}
                            onToggleAction={handleToggleFollowUp}
                            updatingActionIndex={updatingActionIndex}
                        />
                    ) : (
                        <div className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
                            {note.content}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

/** ROUND 53 (owner spec 2026-12-06): the COURT-PRESENTABLE endorsement read.
 *  Pure presentation over the parsed jacket — the record on disk is never
 *  rewritten; Edit keeps editing the raw text. */
const EndorsementCourtView: React.FC<{
    note: NotePage;
    showRaw: boolean;
    onToggleRaw: () => void;
    onToggleAction: (actionText: string, actionIndex: number) => void;
    updatingActionIndex: number | null;
}> = ({ note, showRaw, onToggleRaw, onToggleAction, updatingActionIndex }) => {
    const content = note.content;
    const presentable = useMemo(() => courtPresentableEndorsement(content), [content]);
    const nextHearingDay = nextAdjournedDayKey(presentable.nextAdjourned);
    const isElapsed = Boolean(nextHearingDay && nextHearingDay < lagosToday());

    if (showRaw) {
        return (
            <div className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
                {content}
            </div>
        );
    }

    return (
        <div className="space-y-2.5">
            {/* Sitting date + appearances — the formal record header. */}
            {presentable.isStructured && (presentable.dateLabel || presentable.appearances.length > 0) && (
                <div className="rounded-lg border border-slate-100 dark:border-zinc-700/60 bg-slate-50/70 dark:bg-zinc-900/40 px-3 py-2 space-y-1">
                    {presentable.dateLabel && (
                        <div className="flex gap-2 items-baseline">
                            <span className="text-2xs font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500 flex-shrink-0">Date</span>
                            <span className="text-xs font-semibold text-slate-700 dark:text-zinc-300">{presentable.dateLabel}</span>
                        </div>
                    )}
                    {presentable.appearances.length > 0 && (
                        <div className="flex gap-2 items-baseline">
                            <span className="text-2xs font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500 flex-shrink-0">Appearances</span>
                            <span className="text-xs text-slate-600 dark:text-zinc-400 min-w-0">
                                {presentable.appearances.join(' · ')}
                            </span>
                        </div>
                    )}
                </div>
            )}

            {/* The endorsement body — what transpired, in formal order. */}
            <div className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
                {presentable.body || <span className="italic text-slate-400 dark:text-zinc-500">No endorsement text recorded.</span>}
            </div>

            {/* Follow-up actions — first-person obligations pulled out of the
                body so the record reads as what happened, the actions as
                actions. */}
            {presentable.actionItems.length > 0 && (
                <div className="rounded-lg border border-amber-100 dark:border-amber-900/30 bg-amber-50/70 dark:bg-amber-900/10 px-3 py-2">
                    <p className="text-2xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1">Follow-up actions</p>
                    <ul className="space-y-0.5">
                        {presentable.actionItems.map((item, i) => {
                            const state = note.followUpActionStates?.find(
                                (candidate) => candidate.actionIndex === i && candidate.actionText === item,
                            );
                            const completed = Boolean(state?.completed);
                            return (
                            <li key={`${i}:${item}`} className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed flex items-start gap-1.5">
                                <Button
                                    variant="bare"
                                    aria-label={`${completed ? "Mark incomplete" : "Mark completed"}: ${item}`}
                                    aria-pressed={completed}
                                    disabled={updatingActionIndex !== null}
                                    onClick={() => onToggleAction(item, i)}
                                    className="mt-0.5 flex-shrink-0 rounded-sm p-0.5 text-amber-800 dark:text-amber-200"
                                >
                                    <span className={`flex h-4 w-4 items-center justify-center rounded border ${completed ? "border-emerald-600 bg-emerald-600 text-white" : "border-amber-700 dark:border-amber-300"}`}>
                                        {completed ? <CheckIcon className="h-3 w-3" /> : null}
                                    </span>
                                </Button>
                                <span className={`min-w-0 ${completed ? "text-slate-500 line-through dark:text-zinc-400" : ""}`}>{item}</span>
                                {completed && state?.completedAt ? (
                                    <span className="flex-shrink-0 text-2xs text-slate-500 dark:text-zinc-400">
                                        Completed{state.completedBy ? ` by ${state.completedBy}` : ""} · {formatLagosDayKeyLong(lagosDayKeyOf(state.completedAt))}
                                    </span>
                                ) : null}
                            </li>
                            );
                        })}
                    </ul>
                </div>
            )}

            {/* Next adjourned date — the diary fact, highlighted. */}
            {presentable.nextAdjourned && (
                <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${isElapsed ? "border-rose-200 bg-rose-50/70 dark:border-rose-900/40 dark:bg-rose-950/20" : "border-primary-100 bg-primary-50/60 dark:border-primary-900/30 dark:bg-primary-900/10"}`}>
                    <span className="text-2xs font-black uppercase tracking-wider text-primary-700 dark:text-primary-400 flex-shrink-0">Next Adjourned Date</span>
                    <span className={`text-xs font-semibold ${isElapsed ? "text-rose-800 dark:text-rose-300" : "text-primary-800 dark:text-primary-300"}`}>{presentable.nextAdjourned}</span>
                    {isElapsed ? <span className="flex-shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-2xs font-black uppercase text-rose-800 dark:bg-rose-900/50 dark:text-rose-200">Elapsed</span> : null}
                </div>
            )}

            {/* Raw toggle + the disclosure that the court view is cleaned. */}
            <div className="flex items-center gap-2 flex-wrap pt-0.5">
                <Button
                    variant="bare"
                    onClick={onToggleRaw}
                    className="text-2xs font-bold text-slate-400 dark:text-zinc-500 hover:text-primary-600 dark:hover:text-primary-400 underline underline-offset-2"
                    title="Show the exact recorded text (what the edit box edits)"
                >
                    {showRaw ? 'Show cleaned view' : 'View raw record'}
                </Button>
                {presentable.hadStrippedFiller && !showRaw && (
                    <span className="text-2xs text-slate-400 dark:text-zinc-500">
                        Court view — conversational filler removed from the presentation; the raw record is preserved above.
                    </span>
                )}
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
    const { matterState } = useMatterState();
    const { addItem, handleAddTask, logActivity } = useDataActions();
    // ROUND 54 (unified dates): the firm's events — the duplicate-sitting guard
    // pool for the one-click endorsement→event conversion.
    const { executionState } = useExecutionState();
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
        // ROUND 54 (unified dates): the entry's day + time compose on the LAGOS
        // wall clock (+01:00) — the typed/spoken clock is WAT, the same instant
        // on every device.
        const dayKey = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`;
        const timeHHmm = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        const startISO = composeLagosEventDate(dayKey, timeHHmm);
        const endISO = new Date(new Date(startISO).getTime() + 60 * 60 * 1000).toISOString();
        const coercedMentionType = coerceEventType('Mention', eventTypeNames);
        // ROUND 54 (unified dates): NO DUPLICATE SITTINGS — a court-type entry
        // for this matter on a day an active court event already occupies is
        // refused with that row named (the same guard Court Mode applies).
        if (isCourtTypeLike(coercedMentionType) && matterId) {
            const existing = findActiveCourtEventOnDay(
                (executionState.events as any[]) || [],
                matterId,
                dayKey,
            );
            if (existing) {
                addToast(
                    `A court event for this matter is already on ${dayKey} ("${existing.title}") — not adding a duplicate sitting.`,
                    { type: 'info', duration: 7000 }
                );
                return;
            }
        }
        try {
            await addItem('events', {
                title,
                description: content,
                matterTitle,
                type: coercedMentionType,
                date: startISO,
                endDate: endISO,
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
            const when = new Date(startISO).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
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

    const lastEndorsement = endorsements[0] || null;
    const previousEndorsements = endorsements.slice(1);

    const timelineItem = (note: NotePage, isLast: boolean) => (
        <EndorsementTimelineItem
            key={note.id}
            note={note}
            users={users}
            currentUser={currentUser}
            onDelete={onDeleteNote}
            onUpdate={handleUpdateNoteWithAudit}
            onConvertToCaseNote={handleConvertToCaseNote}
            isLast={isLast}
        />
    );

    return (
        <div className="max-w-3xl mx-auto py-2">
            {/* 1. Header row — the section label + the NEW ENDORSEMENT trigger
             *    (owner spec §2: the entry box is never permanently open). */}
            <div className="flex items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2">
                    <div className="w-1 h-5 bg-primary-500 rounded-full" />
                    <h3 className="text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-zinc-400">
                        {filterType === 'user' ? 'Notes' : 'Endorsements'}
                    </h3>
                </div>
                {filterType !== 'user' ? (
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={PlusIcon}
                        onClick={() => setComposerOpen(true)}
                    >
                        New Endorsement
                    </Button>
                ) : null}
            </div>

            {/* 2. The entry box — dropped down on demand only. */}
            {composerOpen ? (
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
                                title="Post endorsement & put it on the calendar immediately — a spoken date becomes the event date. Adds a NEW calendar entry; it never edits or replaces an existing diary event."
                                className="p-2 text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-white dark:hover:bg-zinc-700 rounded-lg transition-all text-xs font-semibold flex items-center gap-1.5"
                            >
                                <CalendarIcon className="w-4 h-4" /> <span>+ Event</span>
                                {/* ROUND 53: keep endorsement-vs-event creation
                                    visually distinct — this button adds a
                                    separate calendar entry alongside the
                                    endorsement; plain "Post Endorsement" (the
                                    primary action) never touches the diary. */}
                                <span className="hidden lg:inline text-2xs font-normal text-slate-400 dark:text-zinc-500">(new calendar entry)</span>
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

            {/* 3. The Endorsements timeline — LAST endorsement (with its date
             *    and Edit action alongside it), then PREVIOUS endorsements,
             *    tightly spaced, in clear chronological order. */}
            {filterType !== 'user' ? (
                <div className="space-y-1.5 px-2">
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

            {/* 4. Plain NOTES — kept distinct from endorsements (never lumped
             *    into an awkward "and notes" label). */}
            {filterType !== 'endorsement' && plainNotes.length ? (
                <div className="mt-4 px-2">
                    <p className="text-2xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500 pb-2">
                        Notes ({plainNotes.length})
                    </p>
                    {plainNotes.map((note, index) => timelineItem(note, index === plainNotes.length - 1))}
                </div>
            ) : null}
        </div>
    );
};

export default TeamDiscussionTab;
