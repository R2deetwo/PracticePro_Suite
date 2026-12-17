import React, { useState, useEffect, useRef } from 'react';
import { CalendarEvent, Matter, CustomEventType, EventTypeString, View, User, CourtType, EventStatus, AppMode } from '../../types';
import { SettingsIcon, CalendarIcon, ClockIcon, MapPinIcon, OfficeBuildingIcon, PlusIcon, XIcon, SaveIcon, UserCircleIcon, BellIcon, RepeatIcon, GavelIconLarge, InfoIcon, UserIcon } from '../../constants';
import { inputModern } from '../../utils/formStyles';
import Tooltip from '../Tooltip';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { UserAssignment } from './UserAssignment';
import { useProduct } from '../../contexts/ProductContext';
import { useStreamingVox } from '../../hooks/useStreamingVox';
import { VoxTrigger } from '../vox/VoxTrigger';
// Vox provenance round (owner spec 2026-12-03): events dictated through the
// form's Vox trigger carry their transcript + surface forward — Event
// Details can trace them back to Vox — and court appearances are stamped
// Court Mode-eligible.
import { courtModeEligibility } from '../../utils/courtEventLabels';
// §6 (post-polish round 2026-12-16): a dictated/typed Description derives a
// concise, EDITABLE Event Title — never clobbering a title the user set.
import { deriveTitleFromDescription } from '../../utils/titleAutofill';
// ROUND 54 (owner spec 2026-12-07, unified dates): the EventForm composes
// its instants on the LAGOS wall clock, guards against a duplicate court
// sitting for the same matter+day, and keeps matters.nextAdjournedDate in
// step when an edited hearing moves.
import { composeLagosEventDate, lagosDayKeyOf, lagosToday } from '../../utils/lagosDate';
import { findActiveCourtEventOnDay } from '../../utils/courtDateSync';
import { buildRefixArgs } from '../../utils/proceedingRefix';
import { useRecordProceeding } from '../../hooks/useRecordProceeding';
import { useDataActions } from '../../contexts/DataContext';
import { useExecutionState } from '../../contexts/ExecutionContext';

const commonInputClass = inputModern;

interface EventFormProps {
    matters: Matter[];
    users: User[];
    appMode: AppMode;
    eventTypes: CustomEventType[];
    onSave: (eventData: Omit<CalendarEvent, 'id'>) => void;
    onUpdateEvent?: (updatedEvent: CalendarEvent) => void;
    onClose: () => void;
    onNavigate?: (view: View, targetId?: string | null, context?: any) => void;
    currentUser: User;
    eventToEdit?: CalendarEvent;
    initialContext?: { matterId?: string; fromNoteContent?: string; date?: Date; title?: string; type?: EventTypeString, openedFrom?: string; addMeetLink?: boolean };
    isCompact?: boolean;
}

const toDatetimeLocalString = (date: Date): string => {
    if (!date || isNaN(date.getTime())) return '';
    const year = date.getFullYear();
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
};

export const EventForm: React.FC<EventFormProps> = ({ matters, users, appMode, eventTypes, onSave, onUpdateEvent, onClose, onNavigate, currentUser, eventToEdit, initialContext, isCompact }) => {
    const { coreState, isDataLoaded } = useCoreState();
    const { addToast } = useUI();
    const { isProperty } = useProduct();
    // ROUND 54 (unified dates): the firm's events (duplicate guard pool) and
    // the write action that keeps the matter's next date in step.
    const dataActions = useDataActions();
    const recordProceeding = useRecordProceeding();
    const { executionState } = useExecutionState();
    const executionStateEvents = (executionState.events as CalendarEvent[]) || [];
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [matterId, setMatterId] = useState<string>('');
    const [type, setType] = useState<EventTypeString>(eventTypes[0]?.name || '');

    const [date, setDate] = useState(() => {
        const d = new Date();
        d.setSeconds(0, 0);
        return d;
    });
    const [endDate, setEndDate] = useState(() => {
        const d = new Date();
        d.setHours(d.getHours() + 1);
        d.setSeconds(0, 0);
        return d;
    });

    const [addMeetLink, setAddMeetLink] = useState(false);
    const [assignedUsers, setAssignedUsers] = useState<Set<string>>(new Set());

    const [reminderEnabled, setReminderEnabled] = useState(false);
    // Use a STRING for the input so the user can freely delete and retype
    // digits without the controlled-input bug where `parseInt('') || 1`
    // immediately resets the field to "1". The number is parsed at submit
    // time with a sane fallback. The stepper buttons (+/-) provide an even
    // smoother touch UX.
    // REMINDER PREFERENCES (2026-11-22): the initial lead time comes from the
    // user's Notification Settings (default 30 minutes) so what the reminder
    // engine fires matches what the user asked for.
    const defaultLead = currentUser?.notificationSettings?.defaultReminderLead ?? 30;
    const defaultLeadUnit = currentUser?.notificationSettings?.defaultReminderLeadUnit ?? 'minutes';
    const [reminderValueStr, setReminderValueStr] = useState(String(defaultLead));
    const [reminderUnit, setReminderUnit] = useState<'minutes' | 'hours' | 'days'>(defaultLeadUnit as 'minutes' | 'hours' | 'days');

    const [recurrenceEnabled, setRecurrenceEnabled] = useState(false);
    // Calendar round: the union matches CalendarEvent['recurrence']['frequency']
    // — 'quarterly'/'biannually' arrive on virtual rent-due events (they render
    // read-only, but the state must type-accept the full persisted union).
    const [recurrenceFrequency, setRecurrenceFrequency] = useState<'daily' | 'weekly' | 'monthly' | 'quarterly' | 'biannually' | 'yearly'>('weekly');
    const [recurrenceEndDate, setRecurrenceEndDate] = useState<string>('');

    const [court, setCourt] = useState<CourtType | undefined>(undefined);
    const [judicialDivision, setJudicialDivision] = useState('');

    const isEditing = !!eventToEdit;

    // ── ALOA VOX (ROUND 42 — context-aware dictation into the event/diary
    //    form): dictate "mention before Justice Okafor on Thursday 10am in
    //    the Ikeja property matter, Ade and I attending" — the words stream
    //    into the Description live, and on Stop the calendar-aware pass
    //    resolves the date/time, classifies the category and extracts the
    //    fields. NO-CLOBBER: extracted values land only in fields the user
    //    has not touched; nothing saves without their review.
    const descriptionRef = useRef(description);
    useEffect(() => { descriptionRef.current = description; }, [description]);
    // §6: smart description→title autofill. titleTouchedRef flips the first
    // time the user types in the title field — from then on the derivation
    // never runs again (their wording is final). An EMPTY title (cleared by
    // hand, or never filled) may always be re-derived.
    const titleTouchedRef = useRef(false);
    const syncTitleFromDescription = (text: string) => {
        if (isEditing) return; // an existing event keeps its own title
        if (titleTouchedRef.current && title.trim()) return;
        const derived = deriveTitleFromDescription(text);
        if (derived) setTitle(derived);
    };
    // Whether the user has edited the date themselves — a default-initialized
    // date is NOT user-filled, so an extracted date may still land in it.
    const dateTouchedRef = useRef(false);
    const fromCalendar = initialContext?.openedFrom === 'calendar';
    const activeCalendarDate = initialContext?.date instanceof Date
        ? toDatetimeLocalString(initialContext.date).slice(0, 10)
        : typeof initialContext?.date === 'string'
            ? String(initialContext.date).slice(0, 10)
            : '';
    const voxSurface = fromCalendar ? 'calendar' : 'event';
    const matterForVox = matters.find(m => m.id === matterId);
    const applyVoxFields = (fields: Record<string, string>) => {
        if (fields.title && !title.trim()) setTitle(fields.title.slice(0, 160));
        else if (fields.description) syncTitleFromDescription(fields.description);
        const spokenDate = (fields.date || fields.start || '').trim();
        if (spokenDate && !dateTouchedRef.current && !isEditing) {
            // Backend F.3: "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" (24h).
            const m = spokenDate.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
            if (m) {
                const hh = m[4] ? parseInt(m[4], 10) : date.getHours();
                const mm = m[5] ? parseInt(m[5], 10) : date.getMinutes();
                const parsed = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hh, mm, 0, 0);
                if (!isNaN(parsed.getTime())) {
                    setDate(parsed);
                    const newEnd = new Date(parsed.getTime() + 60 * 60 * 1000);
                    setEndDate(prev => (prev <= parsed ? newEnd : prev));
                }
            }
        }
        const spokenCourt = (fields.court || fields.location || '').trim().toLowerCase();
        if (spokenCourt && !court && !isEditing) {
            const matched = Object.values(CourtType).find(ct =>
                ct.toLowerCase() === spokenCourt || ct.toLowerCase().includes(spokenCourt)
            );
            if (matched) setCourt(matched);
        }
        const spokenAttendees = (fields.attendees || '').trim();
        if (spokenAttendees) {
            const spokenNames = spokenAttendees.split(/,|\band\b/i).map(x => x.trim().toLowerCase()).filter(Boolean);
            for (const spoken of spokenNames) {
                const spokenFirst = spoken.split(/\s+/)[0];
                const match = users.find(u => {
                    const name = (u.name || '').toLowerCase();
                    return name === spoken || name.split(/\s+/)[0] === spokenFirst;
                });
                if (match) setAssignedUsers(prev => new Set(prev).add(match.id));
            }
        }
    };
    const eventVox = useStreamingVox({
        surface: voxSurface,
        entityContext: [
            { key: 'Matter', value: matterForVox?.title || '(none selected)' },
            ...(fromCalendar ? [{ key: 'ACTIVE DATE', value: activeCalendarDate || '(none)' }] : []),
        ],
        formFields: [
            { key: 'title', label: 'Event title', type: 'text', currentValue: title },
            { key: 'description', label: 'Description / notes', type: 'longtext', currentValue: description },
            { key: 'date', label: 'Event date & time', type: 'datetime', currentValue: dateTouchedRef.current ? toDatetimeLocalString(date) : '' },
            { key: 'court', label: 'Court / location', type: 'text', currentValue: court || '' },
            { key: 'attendees', label: 'Attendees', type: 'text', currentValue: '' },
        ],
        getText: () => descriptionRef.current,
        onText: (text) => { setDescription(text); syncTitleFromDescription(text); },
        onFields: applyVoxFields,
        onError: (message, opts) => addToast(message, opts),
    });
    const isCourtEventType = type === 'Court Hearing' || type === 'Mention';

    useEffect(() => {
        if (isEditing && eventToEdit) {
            setTitle(eventToEdit.title);
            setDescription(eventToEdit.description || '');
            setMatterId(eventToEdit.matterId || '');
            setType(eventToEdit.type);
            setDate(new Date(eventToEdit.date));
            setEndDate(eventToEdit.endDate ? new Date(eventToEdit.endDate) : new Date(new Date(eventToEdit.date).getTime() + 60 * 60 * 1000));
            setCourt(eventToEdit.court as CourtType);
            setJudicialDivision(eventToEdit.judicialDivision || '');
            setAssignedUsers(new Set(eventToEdit.assignedUsers || []));
            setReminderEnabled(!!eventToEdit.reminder);
            setReminderValueStr(String(eventToEdit.reminder?.value ?? 30));
            setReminderUnit(eventToEdit.reminder?.unit || 'minutes');
            setRecurrenceEnabled(!!eventToEdit.recurrence);
            setRecurrenceFrequency(eventToEdit.recurrence?.frequency || 'weekly');
            setRecurrenceEndDate(eventToEdit.recurrence?.endDate?.split('T')[0] || '');
        } else if (initialContext) {
            const context = initialContext;
            if (context.matterId) setMatterId(context.matterId || '');
            if (context.fromNoteContent) setDescription(context.fromNoteContent.replace(/<[^>]*>/g, ''));
            if (context.title) setTitle(context.title);
            if (context.type) setType(context.type);
            if (context.addMeetLink) setAddMeetLink(true);

            const inputDate = context.date || (context as any).startDate || (context as any).when;
            if (inputDate) {
                const selectedDay = new Date(inputDate);
                if (!isNaN(selectedDay.getTime())) {
                    const isMidnight = selectedDay.getHours() === 0 && selectedDay.getMinutes() === 0;
                    if (isMidnight) selectedDay.setHours(9, 0, 0, 0);
                    setDate(selectedDay);
                    const end = new Date(selectedDay);
                    end.setHours(selectedDay.getHours() + 1);
                    setEndDate(end);
                }
            }
        } else {
            // Check for saved draft in localStorage
            const savedDraft = localStorage.getItem('draft_newEvent');
            if (savedDraft) {
                try {
                    const draft = JSON.parse(savedDraft);
                    if (draft.title) setTitle(draft.title);
                    if (draft.description) setDescription(draft.description);
                    if (draft.matterId) setMatterId(draft.matterId);
                    if (draft.type) setType(draft.type);
                    if (draft.date) setDate(new Date(draft.date));
                    if (draft.endDate) setEndDate(new Date(draft.endDate));
                } catch (e) {
                    console.error("Failed to parse event draft", e);
                }
            } else {
                setMatterId(matters[0]?.id || '');
            }
        }
    }, [isEditing, eventToEdit, initialContext, matters]);

    // --- EFFECT: Save Draft ---
    useEffect(() => {
        if (!isEditing && title) {
            const draft = {
                title, description, matterId, type,
                date: date.toISOString(),
                endDate: endDate.toISOString(),
                lastSaved: new Date().toISOString()
            };
            localStorage.setItem('draft_newEvent', JSON.stringify(draft));
        }
    }, [title, description, matterId, type, date, endDate, isEditing]);

    useEffect(() => {
        if (!isEditing && matterId) {
            const selectedMatter = matters.find(m => m.id === matterId);
            if (selectedMatter) {
                if (isCourtEventType) {
                    setCourt(selectedMatter.court as CourtType);
                    setJudicialDivision(selectedMatter.judicialDivision);
                }
                setAssignedUsers(new Set(selectedMatter.assignedUsers || []));
            }
        }
    }, [matterId, isCourtEventType, isEditing, matters]);

    const handleStartDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        if (!val) return;
        dateTouchedRef.current = true;
        const newDate = new Date(val);
        if (!isNaN(newDate.getTime())) {
            setDate(newDate);
            if (endDate <= newDate) {
                const newEnd = new Date(newDate);
                newEnd.setHours(newDate.getHours() + 1);
                setEndDate(newEnd);
            }
        }
    };

    const handleEndDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        if (!val) return;
        const newDate = new Date(val);
        if (!isNaN(newDate.getTime())) setEndDate(newDate);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmitting) return;
        if (!title) {
            addToast("Please provide an event title.", { type: 'info' });
            return;
        }
        if (endDate < date) {
            addToast('Event end time cannot be before the start time.', { type: 'info' });
            return;
        }
        // Vox provenance (owner spec 2026-12-03): pull the raw transcript when
        // this event's details were dictated through the Vox trigger.
        const voxProv = eventVox.voxProvenance();
        const voxProvenanceFields = voxProv
            ? {
                  rawTranscript: voxProv.rawTranscript,
                  voxSurface: voxProv.surface,
                  voxMode: voxProv.mode,
              }
            : {};
        const selectedMatter = matters.find(m => m.id === matterId);

        // ── ROUND 54 (unified dates) ──────────────────────────────────────
        // (a) The typed wall clock is the LAGOS wall clock — composed at
        //     +01:00: the same instant on every device, zero drift.
        // (b) NO DUPLICATE SITTINGS: a court-type event for a matter on a day
        //     an active court event already occupies is refused with that
        //     row named (one sitting per matter per day — the same guard
        //     Court Mode's outcome plan applies).
        // (c) NO STALE FIELD: editing a court hearing moves
        //     matters.nextAdjournedDate with it when the field pointed at
        //     the OLD date.
        const localParts = (d: Date) => ({
            dayKey: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
            timeHHmm: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
        });
        const startParts = localParts(date);
        const endParts = localParts(endDate);
        const lagosStartISO = composeLagosEventDate(startParts.dayKey, startParts.timeHHmm);
        const lagosEndISO = composeLagosEventDate(endParts.dayKey, endParts.timeHHmm);
        // ROUND 1 (B2): the date-follow context, captured BEFORE the row save
        // (the event row moves to its new day below; the proceedings
        // transaction then LINKS it and moves the matter's field).
        let eventFormDateFollow: {
            matter: Matter;
            oldDayKey: string;
            newDayKey: string;
        } | null = null;

        if (isCourtEventType && matterId) {
            const existing = findActiveCourtEventOnDay(executionStateEvents, matterId, startParts.dayKey);
            if (!isEditing && existing) {
                addToast(
                    `A court event for this matter is already on ${startParts.dayKey} ("${existing.title}") — this form would create a duplicate sitting. Edit that entry instead.`,
                    { type: 'info', duration: 7000 },
                );
                return;
            }
            if (isEditing && eventToEdit && selectedMatter) {
                const oldDayKey = lagosDayKeyOf(eventToEdit.date);
                const newDayKey = lagosDayKeyOf(lagosStartISO);
                eventFormDateFollow = {
                    matter: selectedMatter,
                    oldDayKey,
                    newDayKey,
                };
            }
        }

        let finalDescription = description;
        if (addMeetLink) {
            finalDescription = `Google Meet Link: https://meet.google.com/lookup/simulated-meet-id\n\n${description}`;
        }

        const eventData: Omit<CalendarEvent, 'id'> = {
            firmId: coreState.firmDetails.id,
            title,
            description: finalDescription,
            matterTitle: selectedMatter?.title,
            type,
            date: lagosStartISO,
            endDate: lagosEndISO,
            matterId: selectedMatter?.id,
            status: 'Active',
            court: isCourtEventType ? court : undefined,
            judicialDivision: isCourtEventType ? judicialDivision : undefined,
            assignedUsers: Array.from(assignedUsers),
            // ROUND 48 (owner spec 2026-12-03, CHECK DATES §1): the creator
            // stamp — My-diary ownership keys on it (the server re-stamps
            // on createItem; this keeps the optimistic row correct too).
            created_by: currentUser?.id,
            // Parse the reminder value at submit time. Empty / invalid → fallback to 1.
            reminder: reminderEnabled ? {
                value: Math.max(1, parseInt(reminderValueStr, 10) || 1),
                unit: reminderUnit
            } : undefined,
            recurrence: recurrenceEnabled ? { frequency: recurrenceFrequency, endDate: recurrenceEndDate || undefined } : undefined,
            // Vox provenance (owner spec 2026-12-03): when the event was
            // dictated/reformatted through the form's Vox trigger, the raw
            // transcript + surface + mode ride along — Event Details renders
            // them for traceability back to Vox. A court appearance is
            // stamped Court Mode-eligible either way (matter link or not).
            ...voxProvenanceFields,
            courtModeEligible: courtModeEligibility(type, title, isCourtEventType ? court : undefined),
        };

        setIsSubmitting(true);
        try {
            if (isEditing && onUpdateEvent) {
                await onUpdateEvent({ ...eventData, id: eventToEdit!.id } as CalendarEvent);
            } else {
                await onSave(eventData);
                localStorage.removeItem('draft_newEvent');
            }
            // ── ROUND 1 (Workstream B2): the field-follow runs AFTER the row
            // save — the diary row is already on its new day, so the server
            // transaction LINKS it (never a duplicate) and moves the
            // matter's next date, writing the proceedings row + the audit
            // trail with it. The old write (a bare field patch through the
            // generic update) is retired.
            if (
                eventFormDateFollow &&
                eventFormDateFollow.newDayKey &&
                eventFormDateFollow.oldDayKey &&
                eventFormDateFollow.newDayKey !== eventFormDateFollow.oldDayKey &&
                eventFormDateFollow.matter.nextAdjournedDate &&
                lagosDayKeyOf(eventFormDateFollow.matter.nextAdjournedDate) === eventFormDateFollow.oldDayKey
            ) {
                try {
                    await recordProceeding(
                        buildRefixArgs(
                            { matter: eventFormDateFollow.matter, newDayKey: eventFormDateFollow.newDayKey, source: 'event_form' },
                            lagosToday(),
                        ),
                    );
                } catch {
                    addToast('The hearing moved, but the matter\'s next date could not be updated.', { type: 'warning' });
                }
            }
            onClose();
        } catch (e: any) {
            addToast(e?.message || 'Failed to save event.', { type: 'error' });
        } finally {
            setIsSubmitting(false);
        }
    };

    const commonInputClass = inputModern;
    const labelClass = "block text-xs font-semibold text-slate-500 dark:text-zinc-400 mb-1.5 ml-0.5";
    const gridClass = isCompact ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2";

    return (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4 -m-2">
            <div className="space-y-2 sm:space-y-3 pb-32">
                {/* Core Event Info */}
                <div className="p-3 sm:p-4 bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 shadow-sm space-y-2 sm:space-y-3">
                    <div className="flex items-center gap-4 mb-2 px-1">
                        <div className="p-1.5 bg-primary-600 text-white rounded-lg shadow-sm ring-2 ring-primary-500/10">
                            <CalendarIcon className="w-3.5 h-3.5" />
                        </div>
                        <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">Matter association</h3>
                    </div>

                    <div className="space-y-2 group">
                        <label htmlFor="title" className={labelClass}>Event Title</label>
                        <input autoComplete="off" data-lpignore="true"  type="text" id="title" value={title} onChange={e => { titleTouchedRef.current = true; setTitle(e.target.value); }} className={commonInputClass} placeholder="e.g. Strategy Meeting with Lead Counsel" required autoFocus />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div className="space-y-2 group">
                            <div className="flex justify-between items-center mb-0.5">
                                <label htmlFor="type" className={labelClass}>Activity Type</label>
                                {onNavigate && (
                                    <button type="button" onClick={() => { onNavigate('settings', null, { settingsTargetId: 'event-type-management' }); onClose(); }} className="text-3xs font-black text-primary-600 dark:text-primary-300 uppercase tracking-widest hover:underline">Customize</button>
                                )}
                            </div>
                            <select id="type" value={type} onChange={e => setType(e.target.value)} className={commonInputClass} required>
                                {eventTypes.map(et => <option key={et.id} value={et.name}>{et.name}</option>)}
                            </select>
                        </div>
                        <div className="space-y-2 group">
                            <label htmlFor="matterId" className={labelClass}>{isProperty ? 'Property Association' : 'Case Association'}</label>
                            <div className="relative">
                                <OfficeBuildingIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                                <select id="matterId" value={matterId} onChange={e => setMatterId(e.target.value)} className={`${commonInputClass} pl-11`}>
                                    <option value="">-- No Matter Association --</option>
                                    {matters.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
                                </select>
                            </div>
                        </div>
                    </div>

                    <div className="space-y-2 group">
                        <div className="flex items-center">
                            <label htmlFor="description" className={labelClass}>Description</label>
                            <div className="ml-auto flex items-center gap-2">
                                <VoxTrigger vox={eventVox} ariaLabelPrefix="Event details" reformatAvailable={!!description.trim()} />
                            </div>
                        </div>
                        <textarea id="description" value={description} onChange={e => { setDescription(e.target.value); syncTitleFromDescription(e.target.value); }} rows={3} className={`${commonInputClass} resize-none`} placeholder="Additional context or meeting agenda..." />
                    </div>
                </div>

                {/* Scheduling Section */}
                <div className="p-3 sm:p-4 bg-slate-50/50 dark:bg-zinc-800/30 rounded-lg border border-slate-100 dark:border-zinc-700/50 shadow-sm space-y-2 sm:space-y-3">
                    <div className="flex items-center gap-4 px-1">
                        <div className="p-1.5 bg-indigo-600 text-white rounded-lg shadow-sm ring-2 ring-indigo-500/10">
                            <ClockIcon className="w-3.5 h-3.5" />
                        </div>
                        <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">Time & dates</h3>
                    </div>

                    <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
                        <div className="space-y-2 group">
                            <label htmlFor="startDate" className={labelClass}>Start</label>
                            <input autoComplete="off" data-lpignore="true"  type="datetime-local" id="startDate" value={toDatetimeLocalString(date)} onChange={handleStartDateChange} className={commonInputClass} required />
                        </div>
                        <div className="space-y-2 group">
                            <label htmlFor="endDate" className={labelClass}>End</label>
                            <input autoComplete="off" data-lpignore="true"  type="datetime-local" id="endDate" value={toDatetimeLocalString(endDate)} onChange={handleEndDateChange} className={commonInputClass} required />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div className={`flex items-center gap-4 p-4 bg-white dark:bg-zinc-900 rounded-lg border border-slate-100 dark:border-zinc-800 shadow-sm transition-all ${reminderEnabled ? 'ring-2 ring-primary-500' : ''}`}>
                             <div className={`p-2 rounded-lg transition-colors ${reminderEnabled ? 'bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300 dark:bg-primary-900/30' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:bg-zinc-800 dark:text-zinc-600'}`}>
                                <BellIcon className="w-5 h-5" />
                             </div>
                             <div className="flex-grow">
                                <label htmlFor="reminderEnabled" className="text-xs font-black text-slate-700 dark:text-zinc-200 uppercase tracking-widest cursor-pointer block mb-1">Notifications</label>
                                {/* REMINDER ENGINE (2026-11-22): a short hint that the
                                    reminder now actually FIRES — Notification Center row
                                    with quick actions + device notification — instead of
                                    being silently stored. */}
                                <p className="text-3xs text-slate-400 dark:text-zinc-500 mb-1.5">Alerts you in the Notification Center and on your device{reminderEnabled ? ' before this event starts' : ''}.</p>
                                <div className="flex items-center gap-3">
                                    <input autoComplete="off" data-lpignore="true"  type="checkbox" id="reminderEnabled" checked={reminderEnabled} onChange={e => setReminderEnabled(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-primary-600 dark:text-primary-300 focus:ring-primary-500 cursor-pointer" />
                                    {reminderEnabled && (
                                        <div className="flex items-center gap-2 animate-in slide-in-from-left-2 duration-300">
                                            {/* Stepper UI — touch-friendly +/- buttons + free-text input.
                                                The input is a STRING so users can delete and retype freely.
                                                parseInt('') || 1 no longer clobbers their typing. */}
                                            <div className="flex items-center bg-slate-50 dark:bg-zinc-800 ring-1 ring-slate-200 dark:ring-zinc-700 rounded-lg overflow-hidden">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const current = parseInt(reminderValueStr, 10) || 1;
                                                        setReminderValueStr(String(Math.max(1, current - 1)));
                                                    }}
                                                    className="px-2.5 py-1.5 text-xs font-black text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 dark:hover:bg-zinc-700 active:scale-95 transition-all min-h-[32px] min-w-[32px] flex items-center justify-center"
                                                    aria-label="Decrease reminder value"
                                                >
                                                    −
                                                </button>
                                                <input
                                                    autoComplete="off"
                                                    data-lpignore="true"
                                                    type="text"
                                                    inputMode="numeric"
                                                    pattern="[0-9]*"
                                                    value={reminderValueStr}
                                                    onChange={e => {
                                                        // Allow only digits and empty string. No more forced "1".
                                                        const cleaned = e.target.value.replace(/[^\d]/g, '');
                                                        setReminderValueStr(cleaned);
                                                    }}
                                                    onBlur={() => {
                                                        // On blur, if empty or 0, fall back to 1.
                                                        const num = parseInt(reminderValueStr, 10);
                                                        if (isNaN(num) || num < 1) setReminderValueStr('1');
                                                    }}
                                                    className="w-12 py-1.5 text-center text-xs font-black bg-transparent outline-none border-0"
                                                    placeholder="1"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const current = parseInt(reminderValueStr, 10) || 1;
                                                        setReminderValueStr(String(Math.min(999, current + 1)));
                                                    }}
                                                    className="px-2.5 py-1.5 text-xs font-black text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 dark:hover:bg-zinc-700 active:scale-95 transition-all min-h-[32px] min-w-[32px] flex items-center justify-center"
                                                    aria-label="Increase reminder value"
                                                >
                                                    +
                                                </button>
                                            </div>
                                            <select value={reminderUnit} onChange={e => setReminderUnit(e.target.value as any)} className="py-1.5 px-2 text-3xs font-black uppercase bg-slate-50 dark:bg-zinc-800 ring-1 ring-slate-200 dark:ring-zinc-700 rounded-lg outline-none">
                                                <option value="minutes">Min</option>
                                                <option value="hours">Hrs</option>
                                                <option value="days">Day</option>
                                            </select>
                                            <span className="text-2xs text-slate-400 dark:text-zinc-500 font-medium">before</span>
                                        </div>
                                    )}
                                </div>
                             </div>
                        </div>

                        <div className={`flex items-center gap-4 p-4 bg-white dark:bg-zinc-900 rounded-lg border border-slate-100 dark:border-zinc-800 shadow-sm transition-all ${recurrenceEnabled ? 'ring-2 ring-indigo-500' : ''}`}>
                             <div className={`p-2 rounded-lg transition-colors ${recurrenceEnabled ? 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 dark:bg-indigo-900/30' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:bg-zinc-800 dark:text-zinc-600'}`}>
                                <RepeatIcon className="w-5 h-5" />
                             </div>
                             <div className="flex-grow">
                                <label htmlFor="recurrenceEnabled" className="text-xs font-black text-slate-700 dark:text-zinc-200 uppercase tracking-widest cursor-pointer block mb-1">Recurrence</label>
                                <div className="flex items-center gap-3">
                                    <input autoComplete="off" data-lpignore="true"  type="checkbox" id="recurrenceEnabled" checked={recurrenceEnabled} onChange={e => setRecurrenceEnabled(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-600 dark:text-indigo-300 focus:ring-indigo-500 cursor-pointer" />
                                    {recurrenceEnabled && (
                                        <div className="flex items-center gap-1.5 animate-in slide-in-from-left-2 duration-300">
                                            <select value={recurrenceFrequency} onChange={e => setRecurrenceFrequency(e.target.value as any)} className="py-1 px-2 text-3xs font-black uppercase bg-slate-50 dark:bg-zinc-800 ring-1 ring-slate-200 dark:ring-zinc-700 rounded-lg outline-none">
                                                <option value="daily">Daily</option>
                                                <option value="weekly">Weekly</option>
                                                <option value="monthly">Monthly</option>
                                            </select>
                                        </div>
                                    )}
                                </div>
                             </div>
                        </div>
                    </div>
                </div>

                {isCourtEventType && (
                    <div className="p-3 sm:p-4 bg-amber-50 dark:bg-amber-950/40/50 dark:bg-amber-900/10 rounded-lg border border-amber-100 dark:border-amber-900/30 space-y-2 sm:space-y-3">
                        <div className="flex items-center gap-4 px-1">
                            <div className="p-1.5 bg-amber-600 text-white rounded-lg shadow-sm ring-2 ring-amber-500/10">
                                <MapPinIcon className="w-3.5 h-3.5" />
                            </div>
                            <h3 className="text-base font-black text-amber-900 dark:text-amber-200 tracking-tight">Court details</h3>
                        </div>
                        <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
                            <div className="space-y-2 group">
                                <label htmlFor="court" className={labelClass}>Tribunal / Court</label>
                                <select id="court" value={court} onChange={e => setCourt(e.target.value as CourtType)} className={commonInputClass}>
                                    {Object.values(CourtType).map(ct => <option key={ct} value={ct}>{ct}</option>)}
                                </select>
                            </div>
                            <div className="space-y-2 group">
                                <label htmlFor="judicialDivision" className={labelClass}>Division</label>
                                <input autoComplete="off" data-lpignore="true"  type="text" id="judicialDivision" value={judicialDivision} onChange={e => setJudicialDivision(e.target.value)} className={commonInputClass} placeholder="e.g. Lagos Island" />
                            </div>
                        </div>
                    </div>
                )}

                <div className="px-1">
                    <UserAssignment allUsers={users} assignedUserIds={assignedUsers} onToggle={(id) => setAssignedUsers(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; })} appMode={appMode} />
                </div>
            </div>

            <div className="sticky bottom-0 left-0 right-0 pt-4 sm:pt-8 bg-white dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap-reverse sm:justify-end gap-2 sm:gap-3 z-20 pb-safe-extra">
                <button type="button" onClick={onClose} className="flex-1 sm:flex-none px-6 sm:px-10 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 text-xs font-semibold rounded-lg sm:rounded-2xl hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all flex items-center justify-center gap-2">
                    <XIcon className="w-4 h-4" /> Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="flex-1 sm:flex-none px-8 sm:px-12 py-2.5 bg-primary-600 text-white text-xs font-semibold rounded-lg sm:rounded-2xl shadow-2xl shadow-primary-500/30 hover:bg-primary-700 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50">
                    <SaveIcon className="w-4 h-4" /> {isEditing ? 'Save Changes' : 'Create Event'}
                </button>
            </div>
        </form>
    );
};
