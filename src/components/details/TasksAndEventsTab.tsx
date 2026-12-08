import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Task, CalendarEvent, ModalType, TaskStatus, TaskStatusValues, User, Matter, Document } from '../../types';
import { ChevronDownIcon, CalendarIcon, ListBulletIcon, EditIcon, ClockIcon } from '../../constants';

import { useUI } from '../../contexts/UIContext';
import { expandRecurringEvents } from '../../utils/calendarUtils';
// ROUND 54 (owner spec 2026-12-07, unified dates): Events ALWAYS before
// Tasks — pill order, default sub-view and the calendar deep-link day key.
import { formatLagosDayKeyShort, lagosDayKeyOf } from '../../utils/lagosDate';
import Tooltip from '../Tooltip';
import { Button, Menu, MenuItem } from '../ui';
import { StatutoryTaskTimeline } from './StatutoryTaskTimeline';
import { ENTERPRISE_WORKFLOWS } from '../../utils/enterpriseWorkflows';

import { Z_CLASS } from '../../overlays/constants';
// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

const getStatusBadgeClass = (status: TaskStatus) => {
    switch (status) {
        case TaskStatus.Done:
            return 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300 border-green-200 dark:border-green-800';
        case TaskStatus.InProgress:
            return 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300 border-blue-200 dark:border-blue-800';
        case TaskStatus.Todo:
        default:
            return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border-amber-200 dark:border-amber-800';
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// PROPS
// ─────────────────────────────────────────────────────────────────────────────

interface TasksAndEventsTabProps {
    tasks: Task[];
    events: CalendarEvent[];
    matterId: string;
    matter?: Matter;
    documents: Document[];
    openModal: (type: ModalType, id: string | null, context?: any) => void;
    onUpdateTaskStatus: (taskId: string, newStatus: TaskStatus) => void;
    lastViewedAt: number;
    currentUser: User;
    navigateTo: (view: any, id?: string | null, context?: any) => void;
    // Delete handler — passed from MatterDetailView via useDataActions().deleteItem
    // Type is loose (string) to avoid importing AppState type — the runtime
    // check in deleteItem validates the table name.
    onDeleteItem?: (table: string, id: string, name: string) => Promise<void> | void;
    // TASK 64 — deep-link sub-view. The Getting Started "Add a court date"
    // step navigates here with initialSubView:'events', but the tab never
    // consumed it — users landed on TASKS (the default) and found no Events
    // form, with no highlight showing where to click.
    initialSubView?: 'timeline' | 'list' | 'events';
    // TASK 64 — true when a checklist deep-link opened this tab; drives the
    // guiding banner + shimmer highlight on the Events pill.
    checklistAction?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────────────────

export const TasksAndEventsTab: React.FC<TasksAndEventsTabProps> = ({
    tasks, events, matterId, matter, documents, openModal, onUpdateTaskStatus, lastViewedAt, currentUser, navigateTo, onDeleteItem, initialSubView, checklistAction
}) => {
    const { setHighlightTarget, closeModal } = useUI();
    const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
    // CHUNK 5: the per-row status dropdown rides the shared ui/Menu primitive.
    const dropdownTriggerRefs = useRef<Record<string, React.RefObject<HTMLButtonElement>>>({});
    const getDropdownTriggerRef = (id: string): React.RefObject<HTMLButtonElement> => {
        if (!dropdownTriggerRefs.current[id]) dropdownTriggerRefs.current[id] = React.createRef<HTMLButtonElement>();
        return dropdownTriggerRefs.current[id];
    };

    // Detect enterprise workflow
    const hasStatutoryWorkflow = useMemo(() => {
        if (!matter?.type || !matter?.subCategory) return false;
        const wf = ENTERPRISE_WORKFLOWS[matter.type as keyof typeof ENTERPRISE_WORKFLOWS];
        if (!wf) return false;
        return !!(wf.subCategories as any)[matter.subCategory];
    }, [matter?.type, matter?.subCategory]);

    // TASK 64 + ROUND 54 (owner spec 2026-12-07): EVENTS before TASKS —
    // the default sub-view AND the pill order both put Events first (the
    // matter's court dates are the practice's heartbeat; the Getting Started
    // "Add a court date" step also lands here).
    const [subView, setSubView] = useState<'timeline' | 'list' | 'events'>(
        initialSubView || (hasStatutoryWorkflow ? 'timeline' : 'events')
    );

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (
                openDropdownId &&
                dropdownTriggerRefs.current[openDropdownId]?.current &&
                !dropdownTriggerRefs.current[openDropdownId]!.current!.contains(event.target as Node)
            ) {
                setOpenDropdownId(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [openDropdownId]);

    const handleStatusChange = (taskId: string, newStatus: TaskStatus) => {
        onUpdateTaskStatus(taskId, newStatus);
        setOpenDropdownId(null);
    };

    const isNew = (createdStr?: string, creatorId?: string) => {
        if (!createdStr) return false;
        if (creatorId === currentUser.id) return false;
        return new Date(createdStr).getTime() > lastViewedAt;
    };

    const handleViewInCalendar = (event: CalendarEvent) => {
        setHighlightTarget({ view: 'calendar', filter: { id: event.id }, color: 'blue' });
        // ROUND 54 (unified dates): the target day is the event's LAGOS day —
        // never the UTC projection of its instant (which could open the
        // diary on the wrong day off-Lagos).
        navigateTo('calendar', null, {
            date: lagosDayKeyOf(event.date),
            calendarViewMode: 'diary',
        });
    };

    const displayEvents = useMemo(() => {
        const start = new Date();
        start.setMonth(start.getMonth() - 3);
        const end = new Date();
        end.setMonth(end.getMonth() + 3);

        const expanded = expandRecurringEvents(events, start, end).sort(
            (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
        );

        const groups = new Map<string, CalendarEvent[]>();
        expanded.forEach(ev => {
            const gid = ev.originalId || ev.id;
            if (!groups.has(gid)) groups.set(gid, []);
            groups.get(gid)!.push(ev);
        });

        const now = new Date();
        const collapsed: (CalendarEvent & { occurrenceCount: number })[] = [];
        groups.forEach(instances => {
            const futureInstances = instances.filter(i => new Date(i.date).getTime() >= now.getTime());
            const displayInstance = futureInstances.length > 0
                ? futureInstances[0]
                : instances[instances.length - 1];
            collapsed.push({ ...displayInstance, occurrenceCount: instances.length });
        });

        return collapsed.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    }, [events]);

    // ─── Sub-view tab pill ────────────────────────────────────────────────────
    // TASK 64: optional `highlight` — the court-date deep-link pulses the
    // Events pill so the user knows exactly where the new-event form lives.
    const TabPill: React.FC<{ id: string; label: string; active: boolean; onClick: () => void; highlight?: boolean }> = ({ id, label, active, onClick, highlight }) => (
        <button
            key={id}
            onClick={onClick}
            className={`px-3 py-1.5 text-2xs font-bold uppercase tracking-wider rounded-lg transition-all ${
                active
                    ? 'bg-white dark:bg-zinc-700 shadow-sm text-slate-700 dark:text-zinc-100'
                    : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'
            } ${highlight ? 'ring-2 ring-primary-400 animate-pulse' : ''}`}
        >
            {label}
        </button>
    );

    // ─── Task list ────────────────────────────────────────────────────────────
    const TaskListView = () => (
        <div className="flex flex-col">
            <div className="flex justify-between items-center mb-3">
                <h4 className="font-bold text-slate-800 dark:text-white flex items-center gap-2">
                    Tasks
                    <span className="bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 text-xs px-2 py-0.5 rounded-full">{tasks.length}</span>
                </h4>
                <button
                    onClick={() => openModal('newTask', null, { matterId, openedFrom: 'matterDetail' })}
                    className="text-xs font-bold text-primary-600 hover:text-primary-700 transition-colors"
                >
                    + Add Task
                </button>
            </div>
            <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 overflow-hidden shadow-sm min-h-[200px]">
                {tasks.length > 0 ? (
                    <ul className="overflow-y-auto p-2 space-y-2 custom-scrollbar max-h-[500px]">
                        {tasks.map(task => {
                            const isTaskNew = isNew(task.createdAt, task.creatorId);
                            return (
                                <li key={task.id} className="group p-3 rounded-lg bg-slate-50 dark:bg-zinc-700/30 border border-slate-100 dark:border-zinc-700/50 hover:border-primary-200 dark:hover:border-primary-800 transition-all halo-hover">
                                    <div className="flex justify-between items-start mb-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                            {isTaskNew && <span className="w-1.5 h-1.5 rounded-full bg-primary-500 shrink-0" />}
                                            <p
                                                className="text-sm font-bold text-slate-800 dark:text-zinc-100 truncate cursor-pointer hover:text-primary-600 transition-colors"
                                                onClick={() => openModal('viewTask', task.id, { openedFrom: 'matterDetail' })}
                                            >
                                                {task.title}
                                            </p>
                                        </div>
                                        <div className="relative shrink-0">
                                            <button
                                                ref={getDropdownTriggerRef(task.id)}
                                                onClick={e => { e.stopPropagation(); setOpenDropdownId(openDropdownId === task.id ? null : task.id); }}
                                                className={`px-2 py-1 text-2xs font-bold uppercase tracking-wider rounded border transition-colors flex items-center gap-1.5 ${getStatusBadgeClass(task.status)}`}
                                                aria-haspopup="menu"
                                                aria-expanded={openDropdownId === task.id}
                                            >
                                                {task.status.replace('_', ' ')}
                                                <ChevronDownIcon className="w-2.5 h-2.5" />
                                            </button>
                                            <Menu
                                                anchorRef={getDropdownTriggerRef(task.id)}
                                                open={openDropdownId === task.id}
                                                onClose={() => setOpenDropdownId(null)}
                                                align="end"
                                                minWidth={180}
                                                maxWidth={220}
                                                ariaLabel="Task status"
                                            >
                                                {TaskStatusValues.map(status => (
                                                    <MenuItem
                                                        key={status}
                                                        active={status === task.status}
                                                        onClick={() => handleStatusChange(task.id, status)}
                                                    >
                                                        {status.replace('_', ' ')}
                                                    </MenuItem>
                                                ))}
                                            </Menu>
                                        </div>
                                    </div>
                                        <div className="flex justify-between items-center text-2xs text-slate-500 dark:text-zinc-400 font-medium">
                                        <div className="flex items-center gap-1.5">
                                            <CalendarIcon className="w-3.5 h-3.5" />
                                            {task.dueDate ? new Date(task.dueDate).toLocaleDateString('en-GB') : 'No due date'}
                                        </div>
                                        <div className="flex gap-1">
                                            <Tooltip text="Edit">
                                                <button onClick={(e) => { e.stopPropagation(); openModal('editTask', task.id); }} className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-zinc-600 text-slate-400 hover:text-primary-600 transition-colors">
                                                    <EditIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </Tooltip>
                                            <Tooltip text="Delete">
                                                <button onClick={(e) => { e.stopPropagation(); openModal('deleteConfirmation', task.id, { title: `Delete "${task.title}"?`, message: 'This task will be permanently removed.', onConfirm: () => { if (onDeleteItem) onDeleteItem('tasks', task.id, task.title); closeModal(); } }); }} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 text-slate-400 hover:text-red-500 transition-colors">
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" /></svg>
                                                </button>
                                            </Tooltip>
                                        </div>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <div className="flex flex-col items-center justify-center h-full p-8 text-center min-h-[200px]">
                        <div className="w-12 h-12 bg-slate-50 dark:bg-zinc-700/50 rounded-full flex items-center justify-center mb-3">
                            <ListBulletIcon className="w-6 h-6 text-slate-400" />
                        </div>
                        <p className="text-sm font-bold text-slate-500 tracking-tight uppercase">Task list empty</p>
                    </div>
                )}
            </div>
        </div>
    );

    // ─── Events list ──────────────────────────────────────────────────────────
    const EventsView = () => (
        <div className="flex flex-col">
            <div className="flex justify-between items-center mb-3">
                <h4 className="font-bold text-slate-800 dark:text-white flex items-center gap-2">
                    Events
                    <span className="bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 text-xs px-2 py-0.5 rounded-full">{displayEvents.length}</span>
                </h4>
                <button
                    data-item-id="checklist-cta-hasCourtDateOnMatter"
                    data-tour-id="new-event-button"
                    onClick={() => openModal('newEvent', null, { matterId })}
                    className="text-xs font-bold text-primary-600 hover:text-primary-700 transition-colors"
                >
                    + New Event
                </button>
            </div>
            <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 overflow-hidden shadow-sm min-h-[200px]">
                {displayEvents.length > 0 ? (
                    <ul className="overflow-y-auto p-2 space-y-2 custom-scrollbar max-h-[500px]">
                        {displayEvents.map(event => {
                            const isRecurring = !!event.recurrence || event.occurrenceCount > 1;
                            return (
                                <li
                                    key={event.id}
                                    className="group p-3 rounded-lg bg-slate-50 dark:bg-zinc-700/30 border border-slate-100 dark:border-zinc-700/50 hover:border-primary-200 dark:hover:border-primary-800 transition-all cursor-pointer halo-hover"
                                    onClick={() => openModal('viewEvent', event.id)}
                                >
                                    <div className="flex justify-between items-start mb-2">
                                        <div className="min-w-0">
                                            <p className="text-sm font-bold text-slate-800 dark:text-zinc-100 truncate">{event.title}</p>
                                            <div className="flex items-center gap-1.5 text-2xs text-slate-500 dark:text-zinc-400 font-medium mt-0.5">
                                                <CalendarIcon className="w-3.5 h-3.5" />
                                                {formatLagosDayKeyShort(lagosDayKeyOf(event.date)) || new Date(event.date).toLocaleDateString('en-GB')}
                                                {isRecurring && <span className="text-3xs bg-primary-50 dark:bg-primary-900/40 text-primary-600 dark:text-primary-400 px-1 rounded">RECURRING</span>}
                                            </div>
                                        </div>
                                        <button
                                            onClick={e => { e.stopPropagation(); handleViewInCalendar(event); }}
                                            className="text-2xs font-bold text-primary-600 hover:underline"
                                        >
                                            Calendar View
                                        </button>
                                    </div>
                                    <div className="flex justify-between items-center text-2xs text-slate-400 font-medium italic">
                                        <span className="truncate">{event.court || 'No location set'}</span>
                                        <div className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 flex gap-1 transition-opacity">
                                            <Tooltip text="Edit">
                                                <button
                                                    onClick={e => { e.stopPropagation(); openModal('editEvent', event.id); }}
                                                    className="p-1 rounded hover:bg-white dark:hover:bg-zinc-600 text-slate-400 hover:text-primary-600 transition-colors"
                                                >
                                                    <EditIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </Tooltip>
                                            <Tooltip text="Delete">
                                                <button
                                                    onClick={e => { e.stopPropagation(); openModal('deleteConfirmation', event.id, { title: `Delete "${event.title}"?`, message: 'This event will be permanently removed from the calendar.', onConfirm: () => { if (onDeleteItem) onDeleteItem('events', event.id, event.title); closeModal(); } }); }}
                                                    className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-slate-400 hover:text-red-500 transition-colors"
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" /></svg>
                                                </button>
                                            </Tooltip>
                                        </div>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <div className="flex flex-col items-center justify-center h-full p-8 text-center min-h-[200px]">
                        <div className="w-12 h-12 bg-slate-50 dark:bg-zinc-700/50 rounded-full flex items-center justify-center mb-3">
                            <ClockIcon className="w-6 h-6 text-slate-400" />
                        </div>
                        <p className="text-sm font-bold text-slate-500 tracking-tight uppercase">No events scheduled</p>
                    </div>
                )}
            </div>
        </div>
    );

    // ─── Render ───────────────────────────────────────────────────────────────
    // TASK 64 — court-date guidance: when the Getting Started "Add a court
    // date" step deep-links here, show a short explanatory banner (WHAT a
    // court-date event is, WHY it matters) and a one-click CTA that opens the
    // New Event form pre-set to a Court Hearing.
    const isCourtDateGuide = checklistAction === 'hasCourtDateOnMatter';
    return (
        <div className="py-2 space-y-4">
            {isCourtDateGuide && (
                <div data-item-id="checklist-cta-hasCourtDateOnMatter-guide" className="rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50 dark:bg-primary-900/20 px-3 py-2.5 flex items-start gap-2.5">
                    <CalendarIcon className="w-4 h-4 text-primary-600 dark:text-primary-400 mt-0.5 flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-primary-800 dark:text-primary-200">Add this matter's court dates</p>
                        <p className="text-2xs text-primary-700/80 dark:text-primary-300/80 mt-0.5 leading-relaxed">
                            Court hearings, mentions and trials live here on the Events tab. Adding them means you get reminders, the dates appear on your calendar, and the matter timeline stays accurate — never miss an appearance.
                        </p>
                        {/* TASK 64: ui/ Button primitive (ADR-0004 ratchet). */}
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openModal('newEvent', null, { matterId, openedFrom: 'matterDetail', type: 'Court Hearing' })}
                            className="mt-1.5 font-black uppercase tracking-widest text-primary-600 dark:text-primary-300 hover:underline"
                        >
                            + Add court date
                        </Button>
                    </div>
                </div>
            )}

            {/* Sub-view Tab Pills — ROUND 54: Events ALWAYS before Tasks. */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-zinc-800 rounded-lg w-fit">
                {hasStatutoryWorkflow && (
                    <TabPill id="timeline" label="Timeline" active={subView === 'timeline'} onClick={() => setSubView('timeline')} />
                )}
                <TabPill id="events" label="Events" active={subView === 'events'} onClick={() => setSubView('events')} highlight={isCourtDateGuide && subView !== 'events'} />
                <TabPill id="list" label="Tasks" active={subView === 'list'} onClick={() => setSubView('list')} />
            </div>

            {/* Timeline */}
            {subView === 'timeline' && matter && (
                <StatutoryTaskTimeline
                    tasks={tasks}
                    matterType={matter.type}
                    subCategory={matter.subCategory}
                    matterId={matterId}
                    matter={matter}
                    documents={documents}
                    onUpdateStatus={onUpdateTaskStatus}
                    openModal={openModal as any}
                />
            )}

            {/* Task List */}
            {subView === 'list' && <TaskListView />}

            {/* Events */}
            {subView === 'events' && <EventsView />}

        </div>
    );
};
