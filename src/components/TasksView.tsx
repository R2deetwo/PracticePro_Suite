
import React, { useState, useMemo, useCallback, useRef } from 'react';
import { Task, User, Matter, TaskStatus } from '../types';
import TaskList from './TaskList';
import BulkActionBar from './BulkActionBar';
import UserTaskSummaryPanel from './UserTaskSummaryPanel';
import { useUI } from '../contexts/UIContext';
import { useCoreState } from '../contexts/CoreContext';
import { useMatterState } from '../contexts/MatterContext';
import { useExecutionState } from '../contexts/ExecutionContext';
import { useAuth } from '../contexts/AuthContext';
import { useProduct } from '../contexts/ProductContext';
import { SearchIcon, PlusIcon, TrashIcon } from '../constants';

export const TasksView: React.FC = () => {
    // Domain Hooks
    const { coreState, coreActions } = useCoreState();
    const { matterState } = useMatterState();
    const { executionState, executionActions } = useExecutionState();
    const { currentUser } = useAuth();
    const { openModal, closeModal, navigateTo, currentHistoryEntry, updateCurrentHistoryEntry, highlightTarget } = useUI();
    const { appMode } = useAuth();
    const { isProperty } = useProduct();

    // Data Mapping
    const allTasks = executionState.tasks;
    const users = coreState.users;
    const matters = matterState.matters;

    // Actions
    const onUpdateTaskStatus = executionActions.handleUpdateTaskStatus;
    const onUpdateChecklist = executionActions.handleUpdateChecklistItem;
    const onBulkArchiveTasks = executionActions.handleBulkArchiveTasks;
    const onBulkUpdateTaskStatus = executionActions.handleBulkUpdateTaskStatus;
    const onBulkDeleteTasks = executionActions.handleBulkDeleteTasks;

    const onClearDoneTasks = useCallback(() => {
        openModal('deleteConfirmation', null, {
            title: 'Archive or Delete Done Tasks?',
            message: <p>You can either archive all completed tasks or permanently delete them.</p>,
            onConfirm: () => { executionActions.handleDeleteAllDoneTasks(); closeModal(); },
            onConfirmArchive: () => { executionActions.handleArchiveAllDoneTasks(); closeModal(); }
        });
    }, [openModal, executionActions, closeModal]);

    const onUpdateUser = useCallback((data: Partial<User>) => {
        if (!currentUser) return;
        coreActions.handleUpdateUser(currentUser.id, data);
    }, [coreActions, currentUser]);

    // View mode state.
    // Board view was RETIRED in this session due to recurring drag-and-drop
    // reliability issues across multiple fix attempts. The List view (with
    // mobile cards, swipe gestures, and collapsible status sections) is now
    // the only Tasks view. defaultViewModes.tasks is no longer read or written
    // for the Tasks view — the persisted value is dead data, harmless to leave
    // in place for existing users (it'll simply be ignored).
    //
    // If we ever bring back a second view (e.g. calendar/timeline), we can
    // reintroduce the toggle and reuse the defaultViewModes.tasks field.

    const [selectedTasks, setSelectedTasks] = useState<Set<string>>(new Set());
    const containerRef = useRef<HTMLDivElement>(null);
    const [localFilterText, setLocalFilterText] = useState('');


    const activeUserFilter = useMemo(() => {
        if (currentHistoryEntry.taskUserFilter) {
            return currentHistoryEntry.taskUserFilter;
        }
        return (currentUser?.role || 'User') === 'Admin' ? '__all__' : '__currentUser__';
    }, [currentHistoryEntry.taskUserFilter, currentUser?.role]);

    const handleFilterChange = useCallback((newFilter: string) => {
        updateCurrentHistoryEntry({ taskUserFilter: newFilter });
    }, [updateCurrentHistoryEntry]);

    const filteredTasks = useMemo(() => {
        // APP-10 (2026-12-10 audit): one malformed row (a legacy import with a
        // missing title or assignedUsers) used to crash the whole Tasks view
        // on .includes/.toLowerCase. Drop malformed rows once, up front —
        // every downstream filter and the list render see only valid tasks.
        let tasks = allTasks.filter(task =>
            !!task &&
            typeof task.id === 'string' && task.id.length > 0 &&
            typeof task.title === 'string' &&
            Array.isArray(task.assignedUsers)
        );
        if (activeUserFilter === '__currentUser__') {
            tasks = tasks.filter(task => task.assignedUsers.includes(currentUser?.id || ''));
        } else if (activeUserFilter !== '__all__') {
            tasks = tasks.filter(task => task.assignedUsers.includes(activeUserFilter));
        }
        if (localFilterText.trim()) {
            const lowerText = localFilterText.toLowerCase();
            tasks = tasks.filter(t => t.title.toLowerCase().includes(lowerText));
        }
        return tasks;
    }, [allTasks, activeUserFilter, currentUser?.id, localFilterText]);

    const handleToggleSelection = (taskId: string) => {
        setSelectedTasks(prev => {
            const newSet = new Set(prev);
            if (taskId === '__ALL_CLEAR__') {
                newSet.clear();
            } else if (taskId.startsWith('__ALL_SELECT__:')) {
                const ids = taskId.split(':')[1].split(',');
                ids.forEach(id => newSet.add(id));
            } else {
                if (newSet.has(taskId)) {
                    newSet.delete(taskId);
                } else {
                    newSet.add(taskId);
                }
            }
            return newSet;
        });
    };

    const handleBulkArchive = () => {
        onBulkArchiveTasks(Array.from(selectedTasks));
        setSelectedTasks(new Set());
    };

    const handleBulkDelete = () => {
        openModal('deleteConfirmation', null, {
            title: `Delete ${selectedTasks.size} Tasks?`,
            message: "Are you sure you want to permanently delete these tasks? This action cannot be undone.",
            onConfirm: () => {
                onBulkDeleteTasks(Array.from(selectedTasks));
                setSelectedTasks(new Set());
                closeModal();
            },
            confirmText: 'Delete',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700'
        });
    };

    const handleBulkStatusUpdate = (status: TaskStatus) => {
        onBulkUpdateTaskStatus(Array.from(selectedTasks), status);
        setSelectedTasks(new Set());
    };

    // View handler — opens TaskDetailModal via ModalManager, matching every
    // other task entry point in the app (DailyFocusView, CommandPalette,
    // ContextMenu, MatterBrief…). Previously this called
    // navigateTo('tasks', id), which only changed the URL to /tasks/:id —
    // a route no component consumes, so the click visibly did nothing.
    const handleViewDetails = useCallback((id: string, context?: any) => {
        openModal('viewTask', id, { ...context, openedFrom: 'tasks' });
    }, [openModal]);

    // Edit handler — opens TaskForm in edit mode (same modal as 'newTask',
    // but with the second arg carrying the task id → becomes editingId).
    const handleEditTask = useCallback((taskId: string) => {
        openModal('newTask', taskId);
    }, [openModal]);

    // Delete handler — opens deleteConfirmation modal, then calls the
    // dedicated deleteTask mutation (NOT the generic deleteItem path
    // that was silently failing for tasks without a custom id field).
    const handleDeleteTask = useCallback((task: Task) => {
        openModal('deleteConfirmation', null, {
            title: 'Delete Task?',
            message: (
                <p>
                    Are you sure you want to permanently delete
                    <span className="font-semibold"> "{task.title}"</span>?
                    This action cannot be undone.
                </p>
            ),
            onConfirm: () => {
                executionActions.deleteTask(task.id, task.title)
                    .then(() => closeModal())
                    .catch((e: any) => {
                        // Surface the error — the underlying mutation already
                        // shows a toast, but we also want to keep the modal open
                        // so the user can retry.
                        console.error('[TasksView.handleDeleteTask] failed:', e);
                    });
            },
            confirmText: 'Delete',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700'
        });
    }, [openModal, closeModal, executionActions]);

    // Check if there are any completed tasks to clear
    const hasCompletedTasks = useMemo(() => allTasks.some(t => t.status === TaskStatus.Done), [allTasks]);


    // Default groupBy to 'status' — this gives users the collapsible
    // "To Do / In Progress / Pending Verification / Done" sections that
    // replace the visual grouping value Kanban's columns provided.
    // Users can switch to None (flat list), Priority, or Matter.
    const [groupBy, setGroupBy] = useState<'none' | 'status' | 'matter' | 'priority'>('status');

    return (
        <div ref={containerRef} className="flex flex-col h-full overflow-hidden bg-surface dark:bg-zinc-900">
            <div className="sticky top-0 z-30 glass flex-shrink-0 py-2.5 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-hairline dark:border-zinc-700 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 flex-grow">
                    <h2 className="text-xl sm:text-3xl font-bold text-strong dark:text-white tracking-tight">Tasks</h2>

                    <div className="relative flex-grow max-w-sm hidden sm:block">
                        <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-subtle" />
                        <input autoComplete="off" data-lpignore="true" 
                            type="text"
                            placeholder="Filter tasks..."
                            value={localFilterText}
                            onChange={(e) => setLocalFilterText(e.target.value)}
                            className="w-full pl-9 pr-3 py-1.5 text-sm bg-surface-2/50 dark:bg-zinc-900 border border-hairline dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 transition-shadow"
                        />
                    </div>
                </div>

                <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
                    {/* Inline Filter for Mobile */}
                    <div className="relative flex-grow sm:hidden">
                        <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-subtle" />
                        <input autoComplete="off" data-lpignore="true" 
                            type="text"
                            placeholder="Filter..."
                            value={localFilterText}
                            onChange={(e) => setLocalFilterText(e.target.value)}
                            className="w-full pl-9 pr-3 py-1.5 text-sm bg-surface-2/50 dark:bg-zinc-900 border border-hairline dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 transition-shadow"
                        />
                    </div>

                    <div className="flex items-center gap-2">
                        {/* Grouping Toggle — now includes 'Status' (the new default)
                            which gives collapsible status sections that replace the
                            visual grouping value Kanban's columns provided. */}
                        <div className="flex items-center bg-slate-200/50 dark:bg-zinc-800 p-1 rounded-lg border border-hairline dark:border-zinc-700 mr-2">
                            <button
                                onClick={() => setGroupBy('none')}
                                className={`px-2 py-1 text-3xs font-black uppercase tracking-tight rounded-lg transition-all ${groupBy === 'none' ? 'bg-white dark:bg-zinc-700 text-strong dark:text-white shadow-sm' : 'text-subtle hover:text-slate-600'}`}
                            >
                                None
                            </button>
                            <button
                                onClick={() => setGroupBy('status')}
                                className={`px-2 py-1 text-3xs font-black uppercase tracking-tight rounded-lg transition-all ${groupBy === 'status' ? 'bg-white dark:bg-zinc-700 text-strong dark:text-white shadow-sm' : 'text-subtle hover:text-slate-600'}`}
                            >
                                Status
                            </button>
                            <button
                                onClick={() => setGroupBy('priority')}
                                className={`px-2 py-1 text-3xs font-black uppercase tracking-tight rounded-lg transition-all ${groupBy === 'priority' ? 'bg-white dark:bg-zinc-700 text-strong dark:text-white shadow-sm' : 'text-subtle hover:text-slate-600'}`}
                            >
                                Priority
                            </button>
                            <button
                                onClick={() => setGroupBy('matter')}
                                className={`px-2 py-1 text-3xs font-black uppercase tracking-tight rounded-lg transition-all ${groupBy === 'matter' ? 'bg-white dark:bg-zinc-700 text-strong dark:text-white shadow-sm' : 'text-subtle hover:text-slate-600'}`}
                            >
                                {isProperty ? 'Property' : 'Matter'}
                            </button>
                        </div>

                        {hasCompletedTasks && (
                            <button
                                onClick={onClearDoneTasks}
                                className="flex-shrink-0 p-1.5 text-subtle hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                                title="Clear Completed Tasks"
                            >
                                <TrashIcon className="w-5 h-5" />
                            </button>
                        )}
                        <button
                            onClick={() => openModal('newTask')}
                            className="flex-shrink-0 px-4 py-1.5 bg-primary-600 text-white rounded-lg font-semibold text-sm hover:bg-primary-700 transition-colors shadow-sm flex items-center gap-2"
                        >
                            <PlusIcon className="w-4 h-4" />
                            <span>New</span>
                        </button>
                    </div>
                </div>
            </div>

            {appMode === 'multi' && (
                <div className="flex-shrink-0 px-4 sm:px-6 pt-4">
                    <UserTaskSummaryPanel
                        allTasks={allTasks}
                        users={users}
                        currentUser={currentUser as User}
                        activeFilter={activeUserFilter}
                        onFilterChange={handleFilterChange}
                    />
                </div>
            )}

            <div className="px-2 pb-2 sm:px-6 sm:pb-6 sm:pt-0 flex flex-col flex-grow min-h-0 overflow-hidden">
                <div className="flex flex-col flex-grow min-h-0">
                    <TaskList
                        tasks={filteredTasks}
                        users={users}
                        matters={matters}
                        onViewDetails={handleViewDetails}
                        onUpdateTaskStatus={onUpdateTaskStatus}
                        selectedTasks={selectedTasks}
                        onToggleSelection={handleToggleSelection}
                        appMode={appMode}
                        onCreateTask={() => openModal('newTask')}
                        onEditTask={handleEditTask}
                        onDeleteTask={handleDeleteTask}
                        filterText={localFilterText}
                        groupBy={groupBy}
                        currentUser={currentUser}
                    />
                </div>
            </div>

            {selectedTasks.size > 0 && (
                <BulkActionBar
                    selectedCount={selectedTasks.size}
                    onBulkArchive={handleBulkArchive}
                    onBulkDelete={handleBulkDelete}
                    onBulkUpdateStatus={handleBulkStatusUpdate}
                    onClearSelection={() => setSelectedTasks(new Set())}
                />
            )}
        </div>
    );
};
