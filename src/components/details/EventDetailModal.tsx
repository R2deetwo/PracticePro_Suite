import React from 'react';
// FIX: Corrected relative import path for types.
import { CalendarEvent, CustomEventType, Matter, User } from '../../types';
import { getEventTypeBadgeClass, getInitials, getUserColor } from '../../utils/colorUtils';
import { PlusIcon, CalendarIcon, ClockIcon, WarningIcon, MicrophoneIcon, BriefcaseIcon } from '../../constants';
import { Button } from '../ui';
// Round 19 — Court Mode entry point (court-type events on a matter).
import { isCourtCalendarEvent } from '../aloa/courtModeUtils';
import { useAloa } from '../../contexts/AloaProvider';
import { useProduct } from '../../contexts/ProductContext';
// CHUNK 3 (owner spec 2026-12-08): Open in Court Mode must DISMISS this
// Event Details modal first — Court Mode opens in the foreground, never
// stranded behind a blurred modal backdrop.
import { useUI } from '../../contexts/UIContext';
import { ScalesIcon } from '../../constants';
// Vox provenance round (owner spec 2026-12-03): canonical COURT HEARING label,
// traceability back to the dictated transcript / Vox, and one-click Create
// Matter for events dictated before a matter file was opened.
import { canonicalEventTypeName } from '../../utils/courtEventLabels';

interface EventDetailModalProps {
  event: CalendarEvent;
  matters: Matter[];
  users: User[];
  eventTypes: CustomEventType[];
  onEdit: () => void;
  onDelete: () => void;
  onAssign: () => void;
  onNavigateToMatter?: (matterId: string, eventId: string) => void;
  onNavigateToCalendar?: (date: string, eventId: string) => void;
  openedFrom?: 'calendar' | 'matterDetail';
  hasConflict?: boolean;
  /** Vox provenance round (owner spec 2026-12-03): one-click Create Matter
   * for a court event dictated on the fly before a matter file was opened —
   * the layer that owns the modal opens the New Matter form pre-populated
   * from this event and links the created matter back to it. */
  onCreateMatter?: (event: CalendarEvent) => void;
  /** Read-only mode for auto-generated events (Atrium lease/rent virtual
   * events): hides Edit/Delete/Assign, which would otherwise write phantom
   * rows to the events table for data that actually lives on the property
   * record. (Calendar round.) */
  readOnly?: boolean;
  /** HIDE the auto-generated reminder from every calendar surface (owner
   * brief 2026-11-24: "one of the lease expiry… I can't get rid of it").
   * Only meaningful in readOnly mode — wired by ModalLayer/DockedModal to
   * virtualEventDismissals (anchor-aware: a renewed lease re-surfaces the
   * reminder with its new dates). */
  onDismissVirtual?: () => void;
  /** True when the read-only event is a recurring rent-due series — the
   * confirm copy hides the WHOLE series, not one instance. */
  isRecurringVirtual?: boolean;
}

const DetailItem: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
    <div>
      <p className="text-sm font-medium text-slate-500 dark:text-dim-400">{label}</p>
      <div className="mt-1 text-md text-slate-900 dark:text-white">{value}</div>
    </div>
);

const formatRecurrence = (recurrence?: CalendarEvent['recurrence']) => {
  if (!recurrence) return 'None';
  let text = `Repeats ${recurrence.frequency}`;
  if (recurrence.endDate) {
    text += ` until ${new Date(recurrence.endDate).toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' })}`;
  }
  return text;
};

const formatReminder = (reminder?: CalendarEvent['reminder']) => {
  if (!reminder) return 'None';
  return `${reminder.value} ${reminder.unit} before`;
};

const safeFormatDate = (date: string | Date, options: Intl.DateTimeFormatOptions) => {
    const d = new Date(date);
    if (isNaN(d.getTime())) return "Invalid Date";
    return d.toLocaleDateString('en-GB', options);
};

const safeFormatTime = (date: string | Date, options: Intl.DateTimeFormatOptions) => {
    const d = new Date(date);
    if (isNaN(d.getTime())) return "Invalid Time";
    return d.toLocaleTimeString('en-US', options);
}

// CHUNK 3 (owner spec 2026-12-08): NOTES must read like notes. Vox-extracted
// events often carry a metadata header streamed into the description
// ("Title: … Attendees: … Notes: …") BEFORE the field extraction split the
// values into their dedicated slots — the modal dumps those labels into the
// body. cleanEventNotes lifts the actual note body out of that header and
// keeps any residual metadata as a compact muted tail (nothing is lost —
// fields like attendees/court already have their own sections above).
const NOTE_META_RE = /(?:^|\s)(title|attendees?|notes?|date|time|court|division|location|matter)\s*:/gi;
const cleanEventNotes = (raw: string): { body: string; metaTail: string; changed: boolean } => {
    const text = String(raw || '').trim();
    if (!text) return { body: '', metaTail: '', changed: false };
    const hits = [...text.matchAll(NOTE_META_RE)];
    if (hits.length < 2) return { body: text, metaTail: '', changed: false };
    const vals: Record<string, string> = {};
    hits.forEach((h, i) => {
        const label = h[1].toLowerCase().replace(/s$/, '');
        const start = (h.index ?? 0) + h[0].length;
        const end = i + 1 < hits.length ? (hits[i + 1].index ?? text.length) : text.length;
        const v = text.slice(start, end).replace(/\s+/g, ' ').trim().replace(/[\s·]+$/, '');
        if (v) vals[label] = v;
    });
    const body = vals['notes'] || vals['note'] || '';
    const metaTail = Object.entries(vals)
        .filter(([k]) => k !== 'notes' && k !== 'note')
        .map(([k, v]) => `${k === 'attendee' ? 'attendees' : k}: ${v}`)
        .join('  ·  ');
    const changed = Boolean(body && body !== text);
    return { body: body || text, metaTail, changed };
};

export const EventDetailModal: React.FC<EventDetailModalProps> = ({ event, matters, users, eventTypes, onEdit, onDelete, onAssign, onNavigateToMatter, onNavigateToCalendar, openedFrom, hasConflict, readOnly, onDismissVirtual, isRecurringVirtual, onCreateMatter }) => {
    
  const getColorForEventType = (typeName: string) => {
    return eventTypes.find(et => et.name === typeName)?.color || 'gray';
  };

  // Owner spec 2026-12-03: ONE canonical court label — the badge never mixes
  // "COURT" and "COURT HEARING" across views. A legacy "Court" row (or an
  // LLM-extracted alias) renders as the firm's "Court Hearing" type.
  const displayType = canonicalEventTypeName(event.type, eventTypes);
  const eventTypeColor = getColorForEventType(displayType);
  const isCourtEvent = displayType === 'Court Hearing' || displayType === 'Mention' || /court|hearing|mention|trial|arraignment|ruling|adjourn/i.test(displayType);
  // Round 19 — open this matter in ALOA Court Mode (Vega only, court-type
  // events that belong to a matter).
  const { openPanel } = useAloa();
  const { closeModal } = useUI();
  const { isProperty } = useProduct();
  const canOpenCourtMode = !isProperty && Boolean(event.matterId) && isCourtCalendarEvent(event);
  // Vox provenance (owner spec 2026-12-03): this event came out of a dictated
  // capture (quick capture or an inline Vox surface) — Event Details can
  // trace it back to the raw transcript and re-run Vox for anything the
  // extraction missed.
  const voxProvenance = Boolean(event.rawTranscript || event.voxSurface);
  // CHUNK 3: the cleaned-notes view + the collapsed-by-default raw toggle.
  const [showRawNotes, setShowRawNotes] = React.useState(false);
  const notes = cleanEventNotes(event.description || '');
  const rawNotes = event.rawTranscript || (notes.changed ? String(event.description || '').trim() : '');
  // CHUNK 3: Court Mode opens in the FOREGROUND — the owning modal stack is
  // dismissed first (same close-then-open tick the modal managers use).
  const openInCourtMode = () => {
      closeModal();
      setTimeout(() => openPanel('court', { matterId: event.matterId as string }), 120);
  };
  // An event with no linked matter (e.g. an arraignment dictated on the fly
  // for parties before a matter file was opened) gets the one-click Create
  // Matter action — Vega only; virtual/property rows are excluded (readOnly).
  const canCreateMatter = !isProperty && !readOnly && !event.matterId && Boolean(onCreateMatter);
  
  const timeOptions: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
  const startTime = safeFormatTime(event.date, timeOptions);
  const endTime = event.endDate ? safeFormatTime(event.endDate, timeOptions) : '';
  const timeString = endTime && startTime !== endTime ? `${startTime} - ${endTime}` : startTime;
  
  const assignedUsers = React.useMemo(() => {
    let userIds = event.assignedUsers || [];
    if (userIds.length === 0 && event.matterId) {
        const matter = matters.find(m => m.id === event.matterId);
        userIds = matter?.assignedUsers || [];
    }
    return userIds.map(id => users.find(u => u.id === id)).filter(Boolean) as User[];
  }, [event, users, matters]);
    
  return (
    <div className="space-y-6 pb-2">
        {hasConflict && (
            <div className="p-4 bg-orange-50 dark:bg-orange-900/20 border-l-4 border-orange-500 text-orange-800 dark:text-orange-200 rounded-r-xl animate-fade-in shadow-sm">
                <p className="font-black text-xs uppercase tracking-widest flex items-center gap-1.5"><WarningIcon className="w-4 h-4" /> Scheduling Conflict Detected</p>
                <p className="text-sm mt-1 opacity-90">This event overlaps with another scheduled item for at least one team member. Consider rescheduling.</p>
            </div>
        )}

        <div className="flex flex-col gap-1 border-b border-slate-100 dark:border-zinc-700/50 pb-4">
             <div className="flex items-center gap-2 mb-1">
                <span className={`px-2 py-0.5 text-2xs font-black uppercase tracking-widest rounded-md ${getEventTypeBadgeClass(eventTypeColor)}`}>
                    {displayType}
                </span>
                {event.recurrence && (
                    <span className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 text-2xs font-black uppercase tracking-widest rounded-md">
                        RECURRING
                    </span>
                )}
             </div>
             <h3 className="text-xl font-bold text-slate-800 dark:text-white tracking-tight leading-tight">
                {event.title}
             </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 bg-slate-50/50 dark:bg-zinc-800/20 p-4 rounded-2xl border border-slate-100 dark:border-zinc-700/30">
             <div className="flex items-start gap-3">
                <div className="p-2 bg-white dark:bg-zinc-700 rounded-lg shadow-sm text-primary-600">
                    <CalendarIcon className="w-5 h-5" />
                </div>
                <div>
                   <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-wide-label mb-0.5">DATE</p>
                   <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                        {safeFormatDate(event.date, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                   </p>
                </div>
             </div>
             <div className="flex items-start gap-3">
                <div className="p-2 bg-white dark:bg-zinc-700 rounded-lg shadow-sm text-primary-600">
                    <ClockIcon className="w-5 h-5" />
                </div>
                <div>
                   <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-wide-label mb-0.5">TIME</p>
                   <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{timeString}</p>
                </div>
             </div>
        </div>

        {(event.description || notes.body) && (
            <div className="space-y-2">
                <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-wide-label px-1">NOTES</p>
                <div className="p-4 bg-white dark:bg-zinc-900 border border-slate-100 dark:border-zinc-800 rounded-2xl text-sm text-slate-700 dark:text-slate-300 shadow-sm leading-relaxed">
                    {notes.body
                        ? <p className="italic whitespace-pre-line">{notes.body}</p>
                        : <p className="text-slate-400 italic">No notes recorded.</p>
                    }
                    {notes.metaTail && (
                        <p className="mt-2 text-2xs text-slate-400 dark:text-zinc-500 not-italic tracking-wide">{notes.metaTail}</p>
                    )}
                </div>
                {/* CHUNK 3 (owner spec 2026-12-08): the standalone
                    "VOX — CAPTURED VIA …" box is GONE from the default view —
                    the raw dictation now lives behind this compact,
                    collapsed-by-default toggle so provenance stays one click
                    away without cluttering the modal. */}
                {rawNotes && (
                    <div className="px-1">
                        <Button
                            variant="bare"
                            size="sm"
                            type="button"
                            onClick={() => setShowRawNotes(v => !v)}
                            aria-expanded={showRawNotes}
                            className="inline-flex items-center gap-1.5 px-2 py-1 text-2xs font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600 dark:text-zinc-500 dark:hover:text-zinc-300 transition-colors"
                        >
                            <MicrophoneIcon className="w-3 h-3" />
                            {showRawNotes ? 'Hide raw notes' : 'View raw notes'}
                        </Button>
                        {showRawNotes && (
                            <div className="mt-2 p-4 bg-primary-50/40 dark:bg-primary-900/10 border border-primary-100 dark:border-primary-900/30 rounded-2xl">
                                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed italic whitespace-pre-line max-h-40 overflow-y-auto">{rawNotes}</p>
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-2 not-italic">
                                    The dictated transcript this entry was captured from — re-run Vox if details were missed or need refinement.
                                </p>
                            </div>
                        )}
                    </div>
                )}
            </div>
        )}

        {event.matterTitle && (
            <div className="p-4 glass-premium rounded-2xl flex items-center justify-between border-l-4 border-l-primary-500">
                <div className="min-w-0">
                    <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-wide-label mb-1">ASSOCIATED MATTER</p>
                    <p className="text-sm font-bold text-slate-800 dark:text-white truncate pr-4">{event.matterTitle}</p>
                </div>
                {openedFrom === 'calendar' && event.matterId && onNavigateToMatter && (
                     <button type="button" onClick={() => onNavigateToMatter(event.matterId!, event.id)} className="px-3 py-1 bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 rounded-lg text-3xs font-black uppercase tracking-widest hover:bg-primary-600 hover:text-white transition-all">
                        OPEN
                    </button>
                )}
            </div>
        )}

        {/* ── UNLINKED EVENT → ONE-CLICK CREATE MATTER (owner spec 2026-12-03):
            a hearing dictated on the fly (e.g. an arraignment for parties
            before a matter file was opened) shows a clear Create Matter
            affordance right where the matter link would sit. */}
        {canCreateMatter && (
            <div className="p-4 glass-premium rounded-2xl border-l-4 border-l-primary-500">
                <div className="min-w-0">
                    <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-wide-label mb-1">NO MATTER LINKED</p>
                    <p className="text-sm font-bold text-slate-800 dark:text-white pr-4">
                        {isCourtEvent ? 'This hearing was dictated on the fly — no matter file is open for it yet.' : 'This event is not linked to a matter yet.'}
                    </p>
                    <p className="text-xs text-slate-400 dark:text-zinc-500 mt-1 leading-snug">
                        Create the matter now: we pre-fill it from this event and link it back automatically.
                    </p>
                </div>
                <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    icon={BriefcaseIcon}
                    onClick={() => onCreateMatter!(event)}
                    className="mt-3"
                >
                    Create Matter
                </Button>
            </div>
        )}

        <div className="space-y-3">
            <div className="flex justify-between items-center px-1">
                <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-wide-label">ASSIGNED TEAM</p>
                {!readOnly && (
                    <button onClick={onAssign} className="text-2xs font-black text-primary-600 hover:underline uppercase tracking-widest">ASSIGN NEW</button>
                )}
            </div>
            <div className="p-4 bg-white dark:bg-zinc-900 border border-slate-100 dark:border-zinc-800 rounded-2xl flex items-center justify-between">
                {assignedUsers.length > 0 ? (
                    <div className="flex items-center gap-3">
                        <div className="flex items-center -space-x-2">
                            {assignedUsers.slice(0, 5).map(user => (
                                <div key={user.id} title={user.name} className={`h-8 w-8 rounded-full ring-4 ring-white dark:ring-zinc-900 flex items-center justify-center text-white font-bold text-xs shadow-sm ${getUserColor(user.name)}`}>
                                    {getInitials(user.name)}
                                </div>
                            ))}
                        </div>
                        <span className="text-xs font-bold text-slate-600 dark:text-zinc-400">
                            {assignedUsers.length === 1 ? '1 Lead assigned' : `${assignedUsers.length} Members assigned`}
                        </span>
                    </div>
                ) : (
                    <p className="text-xs text-slate-400 italic">No team members assigned yet.</p>
                )}
            </div>
        </div>

        {isCourtEvent && (
            <div className="grid grid-cols-2 gap-4 p-4 bg-slate-50/50 dark:bg-zinc-800/20 rounded-2xl border border-dashed border-slate-200 dark:border-zinc-700">
                <div>
                     <p className="text-3xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest mb-1">COURT</p>
                     <p className="text-xs font-bold text-slate-700 dark:text-slate-200">{event.court || 'N/A'}</p>
                </div>
                <div>
                     <p className="text-3xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest mb-1">DIVISION</p>
                     <p className="text-xs font-bold text-slate-700 dark:text-slate-200">{event.judicialDivision || 'N/A'}</p>
                </div>
            </div>
        )}

        <div className="flex justify-between items-center py-2 px-1">
            <div className="flex gap-4">
               <div>
                  <p className="text-3xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest mb-1">REMINDER</p>
                  <p className="text-2xs font-bold text-slate-600 dark:text-zinc-400">{formatReminder(event.reminder)}</p>
               </div>
               <div>
                  <p className="text-3xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest mb-1">RECURRENCE</p>
                  <p className="text-2xs font-bold text-slate-600 dark:text-zinc-400 capitalize">{event.recurrence ? `${event.recurrence.frequency} pattern` : 'Single instance'}</p>
               </div>
            </div>
        </div>
       
        {/* ── FOOTER ACTIONS (owner fix 2026-12-07: "delete button is being
            overlapped — ensure we do not have this happening and we have all
            the buttons neat"). The old footer put Delete in the SAME nowrap
            row as up to four right-side action buttons; on a phone-width
            modal the right group overflowed and rode over Delete. Now:
            (1) secondary actions live in their own WRAPPING row (they stack
            onto as many lines as needed, each button keeps its natural
            width — nothing is ever squeezed or overlapped);
            (2) Delete is physically separated from the primary CTA in its
            own row: desktop keeps Delete-left / Edit-right, mobile stacks
            Edit above a clearly separated full-width Delete. */}
        <div className="pt-4 border-t border-slate-100 dark:border-zinc-800 space-y-3">
            {readOnly ? (
                <div className="min-w-0">
                    <p className="text-2xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-widest">
                        Auto-generated from lease data — manage it on the property record.
                    </p>
                    <p className="text-xs text-slate-400 dark:text-zinc-500 mt-1 leading-snug">
                        Renew or edit the lease and this reminder re-computes to the new dates automatically.
                    </p>
                    {onDismissVirtual && (
                        <Button
                            variant="bare"
                            size="sm"
                            onClick={onDismissVirtual}
                            aria-label={isRecurringVirtual ? 'Hide this rent-due series from the calendar' : 'Hide this auto-generated reminder from the calendar'}
                            className="mt-2.5 px-3 py-2 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 rounded-lg font-black text-2xs uppercase tracking-widest hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all shadow-sm"
                        >
                            {isRecurringVirtual ? 'Hide rent series from calendar' : 'Hide from calendar'}
                        </Button>
                    )}
                </div>
            ) : (
                <>
                    {/* Secondary actions — wrapping row, right-aligned, each
                        button whitespace-nowrap so labels never break. */}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        {canCreateMatter && (
                            <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                icon={BriefcaseIcon}
                                onClick={() => onCreateMatter!(event)}
                                className="whitespace-nowrap shrink-0"
                            >
                                Create Matter
                            </Button>
                        )}
                        {voxProvenance && (
                            <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                icon={MicrophoneIcon}
                                onClick={() => openPanel('capture')}
                                className="whitespace-nowrap shrink-0"
                            >
                                Re-run in Vox
                            </Button>
                        )}
                        {canOpenCourtMode && (
                            <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                icon={ScalesIcon}
                                onClick={openInCourtMode}
                                className="whitespace-nowrap shrink-0"
                            >
                                Open in Court Mode
                            </Button>
                        )}
                        {event.date && openedFrom !== 'calendar' && onNavigateToCalendar && (
                            <button type="button" onClick={() => onNavigateToCalendar(new Date(event.date).toISOString().split('T')[0], event.id)} className="px-4 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg font-black text-2xs uppercase tracking-widest hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all shadow-sm whitespace-nowrap shrink-0">
                                View in Calendar
                            </button>
                        )}
                    </div>
                    {/* Primary row — Delete and Edit can NEVER collide: they
                        are separate flex items in a wrapping container with a
                        gap; mobile stacks them (Edit above Delete via
                        flex-col-reverse), desktop is Delete-left / Edit-right. */}
                    <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <button type="button" onClick={onDelete} className="w-full sm:w-auto px-6 py-2.5 bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400 rounded-lg font-black text-2xs uppercase tracking-widest hover:bg-red-600 hover:text-white transition-all shadow-sm whitespace-nowrap">Delete</button>
                        <button type="button" onClick={onEdit} className="w-full sm:w-auto px-6 py-2.5 bg-primary-600 text-white rounded-lg font-black text-2xs uppercase tracking-widest hover:bg-primary-700 transition-all shadow-lg hover:shadow-primary-500/20 active:scale-[0.98] whitespace-nowrap">Edit Event Details</button>
                    </div>
                </>
            )}
        </div>
    </div>
  );
};
