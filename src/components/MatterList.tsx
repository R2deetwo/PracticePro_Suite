
import * as React from 'react';
import { useMemo, useState, useCallback } from 'react';
import { Matter, MatterStatus, TaskStatus, View, SelectedId, WorkflowDefinition } from '../types';
import { useMatterState } from '../contexts/MatterContext';
import { useExecutionState } from '../contexts/ExecutionContext';
import { useDocumentState } from '../contexts/DocumentContext';
import { useCoreState } from '../contexts/CoreContext';
import { useDataActions } from '../contexts/DataContext';
import { useUI } from '../contexts/UIContext';
import { useFinanceState } from '../contexts/FinanceContext';
import { useHighlight } from '../hooks/useHighlight';
import { useAuth } from '../contexts/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { getInitials, getUserColor, formatDueDate, getDueDateColor } from '../utils/colorUtils';
import { Button, Menu, MenuItem } from './ui';
import { ShieldCheckIcon, TrashIcon, PlusIcon, CloudArrowUpIcon, SearchIcon, MattersIcon, CalendarIcon } from '../constants';
import InlineMatterReview from './InlineMatterReview';
import EmptyState from './EmptyState';
import { MattersSkeleton } from './ui/Skeleton';
import MatterBoardView from './MatterBoardView';
import { resolveContactById } from '../utils/resolveContact';

// ─── Icons (inline so no new imports needed) ────────────────────────────────
const ListIcon = ({ className }: { className?: string }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
    </svg>
);
const BoardIcon = ({ className }: { className?: string }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" />
    </svg>
);
const DownloadIcon = ({ className }: { className?: string }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
    </svg>
);
const XIcon = ({ className }: { className?: string }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
);

// ─── CSV Export ──────────────────────────────────────────────────────────────
function exportMattersToCSV(matters: Matter[], contacts: any[], notePages: any[]) {
    const headers = ['Reference', 'Title', 'Client', 'Type', 'Stage', 'Status', 'Court', 'Created', 'Latest Endorsements'];
    const rows = matters.map(m => {
        const client = resolveContactById(contacts, m.clientId);
        
        // Find endorsements for this matter
        const matterNotes = notePages
            .filter((n: any) => n.matterId === m.id && n.type === 'endorsement')
            .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            
        // Combine up to 3 latest endorsements into a single string
        const endorsementsText = matterNotes.slice(0, 3)
            .map((n: any) => `[${new Date(n.createdAt).toLocaleDateString('en-GB')}] ${n.title}: ${n.content.replace(/<[^>]*>?/gm, '').substring(0, 100)}...`)
            .join(' | ');

        return [
            m.referenceNumber || '',
            `"${m.title.replace(/"/g, '""')}"`,
            `"${(client?.name || 'Unknown').replace(/"/g, '""')}"`,
            m.type || '',
            m.stage || '',
            m.status || '',
            `"${(m.court || '').replace(/"/g, '""')}"`,
            m.createdAt ? new Date(m.createdAt).toLocaleDateString('en-GB') : '',
            `"${endorsementsText.replace(/"/g, '""')}"`
        ].join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `matters_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

// ─── Filter Presets ──────────────────────────────────────────────────────────
type Preset = 'all' | 'my-active' | 'overdue' | 'this-month';

const PRESETS: { id: Preset; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'my-active', label: 'My Active' },
    { id: 'overdue', label: 'Overdue' },
    { id: 'this-month', label: 'This Month' },
];

// ─── Matter Card Item ────────────────────────────────────────────────────────
// ─── CHUNK 4 (owner spec 2026-12-08): inline stage switcher ────────────────
// The INTAKE/REVIEW stage pill on each matter card is now CLICKABLE: a
// compact popover of the matter's workflow stages updates progress straight
// from the Matters list (full edits stay inside the matter view). Propagation
// is stopped so the card's navigation is never hijacked.
const StageSwitcherPill: React.FC<{
    matter: Matter;
    workflows: WorkflowDefinition[];
    onUpdateStage?: (matterId: string, stage: string) => void;
}> = ({ matter, workflows, onUpdateStage }) => {
    const [open, setOpen] = useState(false);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    // Same resolution grammar as the board view: the matter's type → its
    // workflow → the subCategory variant (or default) → stages; the matter's
    // own current stage always appears even if it is off-workflow.
    const stages = React.useMemo(() => {
        const workflow = workflows.find(w => w.type === (matter as any).type);
        const variant: any = workflow
            ? ((matter as any).subCategory && (workflow as any).subCategories?.[(matter as any).subCategory]) || (workflow as any).default
            : undefined;
        const set = new Set<string>(Array.isArray(variant?.stages) ? variant.stages : []);
        if ((matter as any).stage) set.add((matter as any).stage);
        return Array.from(set);
    }, [workflows, (matter as any).type, (matter as any).subCategory, (matter as any).stage]);

    const pillClass = 'px-1.5 py-0.5 text-3xs font-bold uppercase rounded whitespace-nowrap transition-colors';
    if (!onUpdateStage || stages.length === 0) {
        return <span className={`${pillClass} bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300`}>{(matter as any).stage}</span>;
    }
    return (
        <span className="inline-flex" onClick={e => e.stopPropagation()}>
            <button
                ref={triggerRef}
                type="button"
                onClick={(e) => { e.stopPropagation(); setOpen(v => !v); }}
                className={`${pillClass} bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-primary-100 hover:text-primary-700 dark:hover:bg-primary-900/40 dark:hover:text-primary-300 cursor-pointer flex items-center gap-1`}
                title="Switch workflow stage"
                aria-haspopup="menu"
                aria-expanded={open}
            >
                {(matter as any).stage}
                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
            </button>
            <Menu
                anchorRef={triggerRef}
                open={open}
                onClose={() => setOpen(false)}
                align="start"
                minWidth={200}
                maxWidth={260}
                ariaLabel="Workflow stages"
            >
                {stages.map(s => (
                    <MenuItem
                        key={s}
                        active={s === (matter as any).stage}
                        onClick={() => { setOpen(false); if (s !== (matter as any).stage) onUpdateStage(matter.id, s); }}
                    >
                        {s}
                    </MenuItem>
                ))}
            </Menu>
        </span>
    );
};

const MatterCardItem: React.FC<{
    matter: Matter;
    isActive?: boolean;
    isSelected?: boolean;
    onSelect?: (id: string, checked: boolean) => void;
    selectionMode?: boolean;
    onUpdateStage?: (matterId: string, stage: string) => void;
}> = ({ matter, isActive, isSelected, onSelect, selectionMode, onUpdateStage }) => {
    const { matterState } = useMatterState();
    const { executionState } = useExecutionState();
    const { documentState } = useDocumentState();
    const { coreState } = useCoreState();
    const { handleDeleteMatter, archiveItem, handleCloseMatter, handleReopenMatter } = useDataActions();
    const { openModal, closeModal, navigateTo, addToast } = useUI();
    const { canArchiveMatters } = usePermissions();

    const client = resolveContactById(matterState.contacts, matter.clientId);
    const matterTasks = executionState.tasks.filter(t => t.matterId === matter.id);
    const assignedUsers = (matter.assignedUsers || []).map(id => coreState.users.find(u => u.id === id)).filter(Boolean) as any[];
    const pendingTasks = matterTasks.filter(t => t.status !== TaskStatus.Done);
    const overdueTasks = pendingTasks.filter(t => t.dueDate && new Date(t.dueDate) < new Date());
    const isClosed = matter.status === MatterStatus.Closed;

    // V3 (V-MATTER-13): documents link via EITHER convention (matterId or
    // the legacy matter-snapshot) — the old count missed snapshot-only docs.
    const matterDocCount = documentState.documents.filter(d =>
        d.matterId === matter.id || (d as any).matter?.id === matter.id
    ).length;

    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!canArchiveMatters) {
            // V3 (V-MATTER-8): destructive controls COMMUNICATE the role
            // restriction instead of failing after the click.
            addToast('Deleting and archiving matters requires an Administrator role. Ask your admin, or use Close instead.', { type: 'info', duration: 6000 });
            return;
        }
        const docCount = matterDocCount;
        const taskCount = matterTasks.length;
        openModal('deleteConfirmation', matter.id, {
            title: `Delete Matter "${matter.title}"?`,
            message: (
                <div className="space-y-3">
                    <p>Are you sure you want to <strong>permanently delete</strong> this matter?</p>
                    {(taskCount > 0 || docCount > 0) && (
                        <div className="p-3 bg-red-50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/30 rounded-lg space-y-1">
                            <p className="text-red-700 dark:text-red-400 font-bold text-2xs uppercase tracking-wider">Will also delete:</p>
                            {taskCount > 0 && <p className="text-xs text-red-600 dark:text-red-400">• {taskCount} Tasks</p>}
                            {docCount > 0 && <p className="text-xs text-red-600 dark:text-red-400">• {docCount} Documents</p>}
                        </div>
                    )}
                    <p className="text-xs text-slate-500">Matters with invoices, trust money or billed time are never deleted — archive those instead.</p>
                </div>
            ),
            onConfirm: async () => {
                try {
                    await handleDeleteMatter(matter.id, matter.title);
                    closeModal();
                } catch (err: any) {
                    console.error('[MatterList] Delete failed:', err);
                }
            },
            onConfirmArchive: () => {
                archiveItem('matters', matter.id, matter.title, matter);
                closeModal();
            },
            archiveText: 'Archive Instead',
            confirmText: 'Delete Everything'
        });
    };

// ─── CHUNK 4 (owner spec 2026-12-08): inline stage switcher ────────────────
// The INTAKE/REVIEW stage pill on each matter card is now CLICKABLE: a
// compact popover of the matter's workflow stages updates progress straight
// from the Matters list (full edits stay inside the matter view). Propagation
// is stopped so the card's navigation is never hijacked.

    return (
        <div
            onClick={() => selectionMode && onSelect ? onSelect(matter.id, !isSelected) : navigateTo('matterDetail', matter.id)}
            className={`group relative p-3 mb-2 rounded-lg border-l-4 cursor-pointer transition-all duration-300 hover:shadow-lg hover:bg-slate-50 dark:hover:bg-zinc-800 overflow-hidden ${
                // UNIFORM SELECTION (owner brief 2026-11-24): selected rows
                // share the Documents-list treatment (primary highlight +
                // primary border) — previously Matters used indigo.
                isActive ? 'border-l-primary-600 bg-primary-50 dark:bg-primary-950/30'
                : isSelected ? 'border-l-primary-500 bg-primary-50 dark:bg-primary-950/30 ring-1 ring-primary-400/40 dark:ring-primary-700/60'
                : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 shadow-sm'
            }`}
        >
            {/* CHUNK 4 (owner spec 2026-12-08) — layout rework:
                1. The multi-select checkbox is centered on the card
                   (items-center / self-center) instead of top-anchored.
                2. The matter TITLE owns its own top row with full horizontal
                   priority (flex-1 min-w-0) — right-side icon actions are a
                   shrink-0 cluster and can never squeeze the title into
                   "Femi Owolabi …".
                3. ALL metadata pills (client, stage switcher, 22 JAN,
                   Review in 1 day, overdue, avatars) ride ONE wrapping
                   flex-wrap items-center gap-1.5 row with whitespace-nowrap
                   per pill — tight panes wrap to a second line instead of
                   crushing anything. */}
            <div className="flex items-center">
                {/* Checkbox — a DEDICATED FLEX SLOT, not an overlay.
                    SLIM-ROW HOVER FIX (owner report 2026-11-22): the checkbox
                    used to float absolutely over the card's top-left corner and
                    covered the first letters of the matter title on hover.
                    It owns a real flex column so the title is never overlapped
                    or clipped — the text column keeps min-w-0 + truncate.
                    TOUCH-VISIBILITY FIX (2026-11-29): the slot used to collapse
                    to w-0/opacity-0 outside hover — but "touch devices" get the
                    desktop classes at ≥768px CSS width with NO hover, so the
                    checkbox vanished on tablets/landscape WebViews. The slot is
                    now always open at every breakpoint.
                    Keyboard: the input is the real control (24px WCAG 2.2 AA). */}
                <div
                    className="shrink-0 self-center overflow-hidden transition-all duration-200 ease-in-out w-6 mr-2"
                >
                    <input autoComplete="off" data-lpignore="true"
                        type="checkbox"
                        checked={!!isSelected}
                        onChange={() => { onSelect?.(matter.id, !isSelected); }}
                        onClick={e => e.stopPropagation()}
                        aria-label={`Select ${matter.title}`}
                        className="shrink-0 w-6 h-6 rounded border-dim-300 text-primary-600 focus:ring-primary-500 focus:ring-2 cursor-pointer"
                    />
                </div>
                <div className="flex-1 min-w-0">
                    {/* ROW 1 — the title, with nothing but the icon actions beside it. */}
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                        <h3 className="flex-1 min-w-0 text-sm font-bold text-slate-800 dark:text-white truncate group-hover:text-primary-600 transition-colors leading-tight">{matter.title}</h3>
                        <div className="flex items-center gap-1 shrink-0">
                            {isClosed ? (
                                <Button
                                    variant="bare"
                                    iconOnly
                                    aria-label="Reopen this closed matter"
                                    onClick={(e) => { e.stopPropagation(); handleReopenMatter(matter.id).catch(() => {}); }}
                                    title="Reopen this closed matter"
                                    className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-emerald-500 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-md transition-colors"
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                                </Button>
                            ) : (
                                <Button
                                    variant="bare"
                                    iconOnly
                                    aria-label="Close this matter (checks for unbilled work first)"
                                    onClick={(e) => { e.stopPropagation(); openModal('closeMatter', matter.id); }}
                                    title="Close this matter (checks for unbilled work first)"
                                    className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-md transition-colors"
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                                </Button>
                            )}
                            <button
                                onClick={handleDelete}
                                title={canArchiveMatters ? 'Delete / archive matter' : 'Requires Administrator role'}
                                aria-label={canArchiveMatters ? `Delete or archive matter: ${matter.title}` : 'Requires Administrator role'}
                                className={`p-1.5 transition-colors rounded-md ${canArchiveMatters ? 'text-slate-500 dark:text-zinc-400 hover:text-red-500 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-zinc-800' : 'text-slate-200 dark:text-zinc-700 cursor-not-allowed'}`}
                            >
                                <TrashIcon className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    </div>
                    {/* ROW 2 — the metadata pills row: wraps cleanly, every pill
                        keeps whitespace-nowrap so labels never break mid-word. */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-2xs text-slate-500 dark:text-zinc-400 font-medium truncate max-w-[140px] whitespace-nowrap">
                            {/* TASK 64: clearer copy than the old "Deleted Client" —
                            an unresolvable id can also mean a legacy link (pre stable-id
                            era) or an offline-created matter whose client hasn't synced
                            yet; the Orphaned chip below carries the actionable hint. */}
                        {client?.name || 'Client not linked'}
                        </span>
                        {client?.isArchived && (
                            <span className="px-1.5 py-0.5 text-3xs font-bold uppercase rounded bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 whitespace-nowrap" title="This client has been archived — restore from Contacts to reactivate.">
                                Archived
                            </span>
                        )}
                        {!client && matter.clientId && (
                            <span className="px-1.5 py-0.5 text-3xs font-bold uppercase rounded bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400 whitespace-nowrap" title="The client record was deleted. Use the 'Link Client' action on the matter detail page to reassign.">
                                Orphaned
                            </span>
                        )}
                        <StageSwitcherPill matter={matter} workflows={executionState.workflows || []} onUpdateStage={onUpdateStage} />
                        {matter.nextAdjournedDate && (
                            <span className="px-1.5 py-0.5 text-3xs font-bold uppercase rounded bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 flex items-center gap-1 whitespace-nowrap">
                                <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                                {new Date(matter.nextAdjournedDate).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}
                            </span>
                        )}
                        {overdueTasks.length > 0 && (
                            <span className="px-1.5 py-0.5 text-3xs font-bold uppercase rounded bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 whitespace-nowrap">{overdueTasks.length} overdue</span>
                        )}
                        {/* CHUNK 4: the review reminder ("Review in 1 day") rides the
                            pills row — it can no longer squeeze the title off its row. */}
                        <InlineMatterReview matter={matter} />
                        {/* SLIM: assignee avatars ride INLINE in the meta
                            row (Properties grammar) instead of a third
                            footer row with a border divider. */}
                        {assignedUsers.length > 0 && (
                            <span className="flex -space-x-1" aria-label={`${assignedUsers.length} assigned`}>
                                {assignedUsers.slice(0, 4).map((user: any) => (
                                    <div key={user.id} className={`w-4 h-4 rounded-full border border-white dark:border-zinc-800 flex items-center justify-center text-[7px] text-white font-bold ${getUserColor(user.name)}`}>{getInitials(user.name)}</div>
                                ))}
                            </span>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

// ─── Main MatterList ─────────────────────────────────────────────────────────
interface MatterListProps {
    viewMode?: 'list' | 'board';
    onViewModeChange?: (mode: 'list' | 'board') => void;
    onNavigate?: (view: View, id?: string | null, context?: any) => void;
    isCompact?: boolean;
}

export const MatterList: React.FC<MatterListProps> = ({ viewMode: propViewMode, onViewModeChange, onNavigate, isCompact }) => {
    const { matterState } = useMatterState();
    const { coreState, isDataLoaded } = useCoreState();
    const { executionState } = useExecutionState();
    const { documentState } = useDocumentState();
    const { openModal, closeModal, selectedId, navigateTo: uiNavigateTo } = useUI();
    const { handleUpdateMatterStage, handleUpdateMatter, handleCloseMatter } = useDataActions();
    const { currentUser } = useAuth();
    const navigateTo = onNavigate || uiNavigateTo;

    // BRIEF #1a: Interactive Target Highlighting — highlights the "New" button
    // when the user clicks "Create your first matter" in the checklist.
    const mattersContainerRef = React.useRef<HTMLDivElement>(null);
    useHighlight(mattersContainerRef, 'matters', 'ring');

    const [searchTerm, setSearchTerm] = useState('');
    const [preset, setPreset] = useState<Preset>('all');
    const [typeFilter, setTypeFilter] = useState<string>('all');
    const [localViewMode, setLocalViewMode] = useState<'list' | 'board'>(propViewMode || 'list');
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

    const viewMode = propViewMode ?? localViewMode;

    const handleViewModeChange = (mode: 'list' | 'board') => {
        setLocalViewMode(mode);
        onViewModeChange?.(mode);
        setSelectedIds(new Set());
    };

    // V3 (V-MATTER-4): archived matters are hidden from the working list —
    // they live in the Archive page (restorable) and no longer pollute
    // every filter preset. (Previously "archived" matters were hard-DELETED
    // from the table, so 'All' implicitly excluded them.)
    const validMatters = useMemo(
        () => matterState.matters.filter((m: any) => m.title && m.id && m.status !== MatterStatus.Archived),
        [matterState.matters]
    );
    
    const uniqueTypes = useMemo(() => Array.from(new Set(validMatters.map((m: any) => m.type).filter(Boolean))), [validMatters]);

    // Filter by preset
    const presetFiltered = useMemo(() => {
        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        return validMatters.filter((m: any) => {
            if (preset === 'my-active') return m.status === MatterStatus.Active && m.assignedUsers?.includes(currentUser?.id);
            if (preset === 'overdue') {
                return executionState.tasks.some(t => t.matterId === m.id && t.status !== TaskStatus.Done && t.dueDate && new Date(t.dueDate) < now);
            }
            if (preset === 'this-month') return new Date(m.createdAt) >= startOfMonth;
            return true;
        });
    }, [validMatters, preset, currentUser, executionState.tasks]);

    const filteredMatters = useMemo(() => {
        let result = presetFiltered;
        if (typeFilter !== 'all') {
            result = result.filter(m => m.type === typeFilter);
        }
        if (!searchTerm) return result;
        const lower = searchTerm.toLowerCase();
        return result.filter((m: any) =>
            m.title.toLowerCase().includes(lower) ||
            m.referenceNumber?.toLowerCase().includes(lower) ||
            resolveContactById(matterState.contacts, m.clientId)?.name.toLowerCase().includes(lower)
        );
    }, [presetFiltered, searchTerm, typeFilter, matterState.contacts]);

    // Bulk actions
    const selectionMode = selectedIds.size > 0;
    const allSelected = filteredMatters.length > 0 && filteredMatters.every(m => selectedIds.has(m.id));

    const toggleSelect = useCallback((id: string, checked: boolean) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            checked ? next.add(id) : next.delete(id);
            return next;
        });
    }, []);

    const toggleSelectAll = () => {
        if (allSelected) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(filteredMatters.map(m => m.id)));
        }
    };

    // V3 (V-MATTER-3): bulk close now CONFIRMS with an unbilled-work summary
    // per matter (the old loop flipped status on every selected matter with
    // no warning, no note, no confirmation) and runs the validated lifecycle
    // mutation per matter.
    const { financeState } = useFinanceState();
    const bulkClose = () => {
        const selected = filteredMatters.filter(m => selectedIds.has(m.id));
        if (selected.length === 0) return;
        const unbilled = selected.filter(m =>
            financeState.timeEntries.some(t => t.matterId === m.id && t.billable && !t.billedInInvoiceId) ||
            financeState.expenses.some(e => e.matterId === m.id && e.isBillable && !e.billedInInvoiceId)
        );
        openModal('deleteConfirmation', null, {
            title: `Close ${selected.length} matter${selected.length === 1 ? '' : 's'}?`,
            message: (
                <div className="space-y-3">
                    <p>Closed matters leave the active lists but stay fully restorable (Reopen).</p>
                    {unbilled.length > 0 && (
                        <div className="p-3 bg-yellow-50 dark:bg-yellow-900/10 border-l-4 border-yellow-400 text-yellow-800 dark:text-yellow-400 rounded">
                            <p className="font-bold text-xs uppercase tracking-wider">Warning: unbilled work found</p>
                            <ul className="text-xs list-disc list-inside mt-1">
                                {unbilled.slice(0, 5).map(m => <li key={m.id}>"{m.title}" has unbilled time or expenses.</li>)}
                                {unbilled.length > 5 && <li>…and {unbilled.length - 5} more</li>}
                            </ul>
                            <p className="text-2xs mt-1">Unbilled items are NOT invoiced automatically. Close only if this is intended.</p>
                        </div>
                    )}
                </div>
            ),
            confirmText: `Close ${selected.length} Matter${selected.length === 1 ? '' : 's'}`,
            onConfirm: async () => {
                closeModal();
                setSelectedIds(new Set());
                // `selected` is closure-captured — clearing the selection
                // above cannot empty this list mid-loop.
                for (const m of selected) {
                    // Sequential on purpose — each close is a validated
                    // server transaction with its own activity record.
                    try {
                        await handleCloseMatter(m.id);
                    } catch { /* per-matter toast already shown */ }
                }
            },
        });
    };

    const bulkExportCSV = () => {
        const selected = filteredMatters.filter(m => selectedIds.has(m.id));
        exportMattersToCSV(selected, matterState.contacts, documentState.notePages);
    };

    // Enriched matters for board view
    const enrichedMatters = useMemo(() => filteredMatters.map((m: any) => {
        const matterTasks = executionState.tasks.filter(t => t.matterId === m.id && t.status !== TaskStatus.Done && t.dueDate);
        const nextTask = [...matterTasks].sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime())[0];
        return {
            ...m,
            hasExternalAccess: m.hasExternalAccess || false,
            nextDeadline: nextTask ? { date: nextTask.dueDate!, title: nextTask.title } : null,
        };
    }), [filteredMatters, executionState.tasks]);

    if (!isDataLoaded) return <MattersSkeleton />;

    return (
        <div ref={mattersContainerRef} className="flex flex-col h-full bg-slate-50/50 dark:bg-zinc-950 border-r border-slate-200 dark:border-zinc-800">

            {/* ── Header ── */}
            <div className="sticky top-0 z-30 flex-shrink-0 py-2.5 px-4 glass border-b border-slate-100 dark:border-zinc-800 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Matters</h2>
                    <div className="flex items-center gap-1.5">

                        {/* View toggle */}
                        <div className="flex items-center bg-slate-100 dark:bg-zinc-800 rounded-lg p-0.5">
                            <button
                                onClick={() => handleViewModeChange('list')}
                                title="List View"
                                className={`p-1.5 rounded-md transition-all ${viewMode === 'list' ? 'bg-white dark:bg-zinc-700 shadow text-primary-600' : 'text-slate-400 hover:text-slate-600'}`}
                            >
                                <ListIcon className="w-4 h-4" />
                            </button>
                            <button
                                onClick={() => handleViewModeChange('board')}
                                title="Board View"
                                className={`p-1.5 rounded-md transition-all ${viewMode === 'board' ? 'bg-white dark:bg-zinc-700 shadow text-primary-600' : 'text-slate-400 hover:text-slate-600'}`}
                            >
                                <BoardIcon className="w-4 h-4" />
                            </button>
                        </div>

                        {/* UX-26 (reachability): Timeline (Case Roadmap) was a
                            fully built view with NO navigation entry anywhere —
                            palette-only. It belongs with the matters it
                            visualises: one click from the master list toolbar. */}
                        <button
                            onClick={() => navigateTo('timeline')}
                            title="Timeline (Case Roadmap)"
                            aria-label="Open Timeline (Case Roadmap)"
                            className="p-1.5 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 transition-all"
                        >
                            <CalendarIcon className="w-4 h-4" />
                        </button>

                        {/* Ingest button REMOVED per user request — the New
                            button is sufficient for creating matters. The
                            ingestion wizard is still accessible via the
                            modal system if needed elsewhere. */}
                        <button id="new-matter-button" data-item-id="checklist-cta-hasMatter" onClick={() => openModal('newMatter')} className="p-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-all shadow-sm flex items-center gap-2 text-xs font-bold">
                            <PlusIcon className="w-4 h-4" /> New
                        </button>
                    </div>
                </div>

                {/* ── Consolidated Filter Row ── */}
                {/* Filter pills (All / My Active / Overdue / This Month) have been
                    consolidated into a single dropdown next to the Practice Areas
                    dropdown for a cleaner, more scannable layout. */}
                <div className="flex gap-2 flex-wrap items-center">
                    {/* Status preset filter (was a row of pills) */}
                    <select
                        value={preset}
                        onChange={(e) => setPreset(e.target.value as Preset)}
                        className="bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-3 py-1.5 text-xs text-slate-700 dark:text-zinc-300 font-medium focus:outline-none focus:ring-2 focus:ring-primary-500 cursor-pointer"
                    >
                        {PRESETS.map(p => (
                            <option key={p.id} value={p.id}>{p.label}</option>
                        ))}
                    </select>

                    {uniqueTypes.length > 0 && (
                        <select
                            value={typeFilter}
                            onChange={(e) => setTypeFilter(e.target.value)}
                            className="bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-3 py-1.5 text-xs text-slate-700 dark:text-zinc-300 font-medium focus:outline-none focus:ring-2 focus:ring-primary-500 cursor-pointer"
                        >
                            <option value="all">All Practice Areas</option>
                            {uniqueTypes.map((type: any) => (
                                <option key={type} value={type}>{type}</option>
                            ))}
                        </select>
                    )}
                    
                    {viewMode === 'board' && (
                        <button
                            onClick={() => navigateTo('settings', null, { settingsTargetId: 'workflow-management' })}
                            className="ml-auto flex items-center gap-1.5 px-3 py-1.5 text-2xs font-bold text-slate-600 dark:text-zinc-300 bg-white dark:bg-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-700 rounded-lg transition-colors border border-slate-200 dark:border-zinc-700 shadow-sm"
                        >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg> Edit Case Stages
                        </button>
                    )}
                </div>

                {/* ── Search ── */}
                <div className="relative">
                    <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input autoComplete="off" data-lpignore="true" 
                        type="text"
                        placeholder="Search matters..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all"
                    />
                </div>
            </div>

            {/* ── Bulk Actions Bar ── */}
            {selectionMode && (
                <div className="flex-shrink-0 flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white text-sm font-semibold animate-fade-in z-20">
                    <button onClick={() => setSelectedIds(new Set())} className="p-1 rounded hover:bg-indigo-700"><XIcon className="w-4 h-4" /></button>
                    <span className="flex-1">{selectedIds.size} selected</span>
                    <button
                        onClick={() => openModal('assignUsers', null, { matterIds: Array.from(selectedIds) })}
                        className="px-3 py-1 bg-white/20 rounded-lg hover:bg-white/30 transition-all text-xs"
                    >
                        Assign
                    </button>
                    <button
                        onClick={bulkClose}
                        className="px-3 py-1 bg-white/20 rounded-lg hover:bg-white/30 transition-all text-xs"
                    >
                        Close
                    </button>
                    <button
                        onClick={bulkExportCSV}
                        className="px-3 py-1 bg-white/20 rounded-lg hover:bg-white/30 transition-all text-xs flex items-center gap-1"
                    >
                        <DownloadIcon className="w-3.5 h-3.5" /> Export CSV
                    </button>
                </div>
            )}

            {/* ── Content ── */}
            {viewMode === 'board' ? (
                <div className="flex-1 overflow-hidden">
                    <MatterBoardView
                        matters={enrichedMatters}
                        workflows={executionState.workflows || []}
                        contacts={matterState.contacts}
                        users={coreState.users}
                        onUpdateStage={(matterId, stage) => handleUpdateMatterStage(matterId, stage)}
                        onViewDetails={(id) => navigateTo('matterDetail', id)}
                        openModal={openModal}
                    />
                </div>
            ) : (
                <>
                {/* Select all row — unified with Properties page:
                    sticky header OUTSIDE the scroll container, same padding/border. */}
                {filteredMatters.length > 0 && (
                    <div className="bg-slate-50 dark:bg-zinc-900/50 px-4 py-2 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                        {/* UX-50: Select-all is a REAL checkbox input — the old
                            div+onClick was not focusable, so keyboard users could
                            select individual matters but never all of them
                            (V7 hardened the per-row inputs; this was the gap). */}
                        <label
                            className="flex items-center gap-2 cursor-pointer group"
                        >
                            <input
                                type="checkbox"
                                checked={allSelected}
                                onChange={toggleSelectAll}
                                aria-label="Select all matters"
                                className={`appearance-none shrink-0 w-5 h-5 rounded border-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${allSelected ? 'bg-primary-600 border-primary-600' : 'border-slate-300 dark:border-zinc-700 group-hover:border-primary-400'}`}
                            />
                            <span className="relative -ml-5 pointer-events-none w-5 h-5 flex items-center justify-center" aria-hidden="true">
                                {allSelected && <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M5 13l4 4L19 7" /></svg>}
                                {!allSelected && selectedIds.size > 0 && <div className="w-2.5 h-0.5 bg-primary-600 rounded"></div>}
                            </span>
                            <span className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest group-hover:text-primary-600 transition-colors">Select all</span>
                        </label>
                        <span className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest">{filteredMatters.length} Total Matters</span>
                    </div>
                )}
                <div className="flex-grow overflow-y-auto custom-scrollbar p-2 pb-16 md:pb-2">
                    {filteredMatters.length > 0 ? (
                        filteredMatters.map(m => (
                            <MatterCardItem
                                key={m.id}
                                matter={m}
                                isActive={selectedId === m.id}
                                isSelected={selectedIds.has(m.id)}
                                onSelect={toggleSelect}
                                selectionMode={selectionMode}
                                onUpdateStage={(matterId, stage) => handleUpdateMatterStage(matterId, stage)}
                            />
                        ))
                    ) : (
                        <EmptyState
                            title={searchTerm ? 'No Matters Found' : 'No Matters Yet'}
                            description={searchTerm ? 'No matters match your search. Try a different term or clear the search.' : 'Create your first matter to start tracking cases, deadlines and billing.'}
                            icon={<MattersIcon className="text-slate-300 dark:text-zinc-600" />}
                            actionLabel={searchTerm ? undefined : 'New Matter'}
                            onAction={searchTerm ? undefined : () => openModal('newMatter')}
                        />
                    )}
                </div>
                </>
            )}
        </div>
    );
};
