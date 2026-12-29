/**
 * ConversationList — the user's ALOA thread history, grouped and searchable.
 *
 * PHASE 1 (matter-bound threads, 2026-12-29). Before this rewrite the list
 * was a flat 100-row dump with a single hover-only delete: no search, no
 * grouping, no rename, no pin, no archive, and a thread bound to a matter was
 * indistinguishable from any other. It now renders the sections
 * `groupConversations` produces:
 *
 *   Pinned → one section per matter (live title, or the stored copy marked
 *   unavailable) → General in Africa/Lagos day buckets.
 *
 * Search is a case-insensitive substring over the thread title, the stored
 * matter title and the creation preview. Groups collapse, and their state is
 * remembered in localStorage (inside try/catch — private mode must not throw).
 *
 * Rows are 44 px touch targets; every action sits behind a 44 px overflow
 * button (Rename, Pin/Unpin, Archive/Restore, Delete — Delete keeps the
 * caller's existing confirm). Archived threads are reachable through the
 * "Archived" toggle rather than being deleted into silence.
 *
 * Styling is semantic-token only (`text-strong`/`text-subtle`, `bg-surface`,
 * `border-hairline`) plus the brand `primary` accent for the selected row —
 * this file adds nothing to the raw slate/zinc counts.
 *
 * The reactive `useQuery` subscription is the reason the sidebar is kept
 * MOUNTED while closed (see AloaChat): the list is already current when the
 * drawer reopens.
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { useAuth } from '../../contexts/AuthContext';
import { api } from '../../../convex/_generated/api';
import { Button, Input, SkeletonList } from '../ui';
import {
    MessagingIcon as MessageSquareIcon,
    TrashIcon,
    PencilIcon,
    ChevronDownIcon,
    ChevronRightIcon,
    MagnifyingGlassIcon,
    PlusIcon,
} from '../../constants';
import { groupConversations } from './conversationGrouping';

/** `practicepro_aloa_thread_groups` → `{ "<sectionId>": true }` when collapsed. */
const COLLAPSE_STORAGE_KEY = 'practicepro_aloa_thread_groups';

function loadCollapsed(): Record<string, boolean> {
    try {
        const raw = localStorage.getItem(COLLAPSE_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {}; // private mode / disabled storage
    }
}

function saveCollapsed(next: Record<string, boolean>): void {
    try {
        localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(next));
    } catch {
        /* private mode — a remembered collapse is a nicety, never a requirement */
    }
}

export interface ConversationListProps {
    activeId: string | null;
    onSelect: (id: string) => void;
    onDelete: (id: string) => void;
    /** Rename to a trimmed title (1–120 chars, enforced server-side). */
    onRename?: (id: string, title: string) => void;
    onPin?: (id: string, pinned: boolean) => void;
    onArchive?: (id: string, archived: boolean) => void;
    /** Live matter titles by id, from the caller's VISIBLE matter set. */
    matterTitleById?: Record<string, string | null | undefined>;
    /** Start a fresh thread that binds to this matter on its first send. */
    onNewThreadForMatter?: (matterId: string) => void;
}

export const ConversationList: React.FC<ConversationListProps> = ({
    activeId,
    onSelect,
    onDelete,
    onRename,
    onPin,
    onArchive,
    matterTitleById,
    onNewThreadForMatter,
}) => {
    const { currentUser, bearerToken } = useAuth();

    const [query, setQuery] = useState('');
    const [showArchived, setShowArchived] = useState(false);
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsed);
    const [openActionsId, setOpenActionsId] = useState<string | null>(null);
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [draftTitle, setDraftTitle] = useState('');

    // IMPORTANT: `currentUser.firmId`, not `coreState.firmDetails.id` — the
    // `firms` Convex table has `_id` but no `id`, so `firmDetails.id` is
    // undefined for real staff and would skip the query forever.
    const isDemoUser = currentUser?.email === 'demo@demo.invalid';
    const rows = useQuery(
        api.myFunctions.getAloaConversations,
        !isDemoUser && currentUser?.id && currentUser?.firmId
            ? {
                  userId: currentUser.id,
                  firmId: currentUser.firmId,
                  includeArchived: showArchived,
                  sessionToken: (bearerToken ?? undefined) || undefined,
              }
            : 'skip',
    );

    const sections = useMemo(
        () => groupConversations((rows || []) as any[], Date.now(), { query, matterTitleById }),
        [rows, query, matterTitleById],
    );

    const archivedRows = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return (rows || [])
            .filter((r: any) => !!r.archivedAt)
            .filter((r: any) => {
                if (!needle) return true;
                return [r.title, r.matterTitle, r.preview]
                    .map((v: any) => String(v || '').toLowerCase())
                    .join('\n')
                    .includes(needle);
            })
            .sort((a: any, b: any) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    }, [rows, query]);

    const toggleSection = (id: string) => {
        setCollapsed((prev) => {
            const next = { ...prev, [id]: !prev[id] };
            saveCollapsed(next);
            return next;
        });
    };

    const startRename = (row: any) => {
        setOpenActionsId(null);
        setRenamingId(row._id);
        setDraftTitle(String(row.title || ''));
    };

    const commitRename = (row: any) => {
        const next = draftTitle.trim();
        setRenamingId(null);
        if (!next || next === String(row.title || '')) return;
        onRename?.(row._id, next);
    };

    const sectionCount = sections.reduce((n, s) => n + s.rows.length, 0);
    const isSearching = query.trim().length > 0;
    const nothingMatches = isSearching && sectionCount === 0 && archivedRows.length === 0;

    // Loading renders skeleton rows — never a bare "Loading…" string that looks
    // like an empty history.
    if (rows === undefined) {
        return <SkeletonList count={5} className="p-3" />;
    }

    const renderRow = (row: any) => {
        const isActive = activeId === row._id;
        const isRenaming = renamingId === row._id;
        const actionsOpen = openActionsId === row._id;
        return (
            <div key={row._id}>
                <div
                    role="button"
                    tabIndex={0}
                    onClick={() => { if (!isRenaming) onSelect(row._id); }}
                    onKeyDown={(e) => {
                        if (isRenaming) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelect(row._id);
                        }
                    }}
                    aria-current={isActive ? 'true' : undefined}
                    className={`touch-target relative flex min-h-[44px] w-full items-center gap-2 rounded-lg pl-3 pr-1 text-left transition-colors motion-safe:duration-150 ${
                        isActive ? 'bg-surface-2 text-strong' : 'text-body hover:bg-surface-2'
                    }`}
                >
                    {isActive ? <span aria-hidden className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-primary-500" /> : null}
                    <MessageSquareIcon className="w-4 h-4 flex-shrink-0 text-subtle" />
                    {isRenaming ? (
                        <Input
                            autoFocus
                            value={draftTitle}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') { e.preventDefault(); commitRename(row); }
                                if (e.key === 'Escape') { e.preventDefault(); setRenamingId(null); }
                            }}
                            onBlur={() => commitRename(row)}
                            aria-label="Rename thread"
                            styleVariant="bare"
                            inputClassName="min-h-[36px] w-full rounded-md border border-edge bg-surface px-2 text-xs text-strong focus:outline-none focus:ring-1 focus:ring-primary-500"
                            containerClassName="flex-1 min-w-0"
                        />
                    ) : (
                        <>
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-bold">{row.title || 'Untitled thread'}</div>
                                <div className="truncate text-2xs text-subtle">
                                    {row.matterId && !row.matterTitle ? 'Matter unavailable' : null}
                                    {row.matterTitle ? row.matterTitle : null}
                                    {row.pinned ? ' · Pinned' : ''}
                                    {` · ${new Date(row.updatedAt).toLocaleDateString('en-GB')}`}
                                </div>
                            </div>
                            <Button
                                variant="ghost"
                                iconOnly
                                minTouchTarget
                                icon={ChevronDownIcon}
                                aria-label={`Actions for ${row.title || 'this thread'}`}
                                aria-expanded={actionsOpen}
                                onClick={(e) => { e.stopPropagation(); setOpenActionsId(actionsOpen ? null : row._id); }}
                            />
                        </>
                    )}
                </div>

                {actionsOpen ? (
                    <div className="mb-1 flex flex-wrap items-center gap-1 pl-8 pr-1 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150">
                        <Button size="sm" variant="ghost" icon={PencilIcon} onClick={() => startRename(row)}>Rename</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setOpenActionsId(null); onPin?.(row._id, !row.pinned); }}>
                            {row.pinned ? 'Unpin' : 'Pin'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => { setOpenActionsId(null); onArchive?.(row._id, !row.archivedAt); }}>
                            {row.archivedAt ? 'Restore' : 'Archive'}
                        </Button>
                        <Button size="sm" variant="ghost" icon={TrashIcon} onClick={() => { setOpenActionsId(null); onDelete(row._id); }}>
                            Delete
                        </Button>
                    </div>
                ) : null}
            </div>
        );
    };

    const renderSection = (section: any) => {
        const isCollapsed = !!collapsed[section.id];
        return (
            <section key={section.id} className="mb-4">
                <header className="mb-1 flex items-center gap-1">
                    <Button
                        variant="ghost"
                        iconOnly
                        minTouchTarget
                        icon={isCollapsed ? ChevronRightIcon : ChevronDownIcon}
                        aria-expanded={!isCollapsed}
                        aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${section.title}`}
                        onClick={() => toggleSection(section.id)}
                    />
                    <h3 className={`min-w-0 flex-1 truncate text-2xs font-black uppercase tracking-widest ${section.matterUnavailable ? 'text-subtle' : 'text-muted'}`}>
                        {section.title}
                    </h3>
                    {section.kind === 'matter' && onNewThreadForMatter ? (
                        <Button
                            variant="ghost"
                            iconOnly
                            minTouchTarget
                            icon={PlusIcon}
                            aria-label="New thread for this matter"
                            onClick={() => onNewThreadForMatter(section.matterId as string)}
                        />
                    ) : null}
                </header>
                {isCollapsed ? null : <div className="space-y-0.5">{section.rows.map(renderRow)}</div>}
            </section>
        );
    };

    return (
        <div className="p-3">
            <div className="mb-3 flex items-center gap-2 rounded-md border border-hairline bg-surface pl-2.5 pr-2">
                <MagnifyingGlassIcon className="w-4 h-4 flex-shrink-0 text-subtle" />
                <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search threads"
                    aria-label="Search threads"
                    styleVariant="bare"
                    containerClassName="flex-1 min-w-0"
                    inputClassName="min-h-[40px] w-full bg-transparent text-xs text-strong placeholder:text-subtle focus:outline-none"
                />
            </div>

            <div className="mb-2 flex items-center justify-between">
                <Button
                    size="sm"
                    variant={showArchived ? 'secondary' : 'ghost'}
                    onClick={() => setShowArchived((v) => !v)}
                >
                    {showArchived ? 'Back to threads' : 'Archived'}
                </Button>
            </div>

            {showArchived ? (
                archivedRows.length === 0 ? (
                    <p className="p-3 text-center text-2xs text-subtle">No archived threads</p>
                ) : (
                    <div className="space-y-0.5">{archivedRows.map(renderRow)}</div>
                )
            ) : nothingMatches ? (
                <div className="p-3 text-center">
                    <p className="text-2xs text-subtle">No threads match “{query.trim()}”</p>
                    <Button size="sm" variant="ghost" className="mt-2" onClick={() => setQuery('')}>Clear search</Button>
                </div>
            ) : sections.length === 0 ? (
                <p className="p-3 text-center text-2xs text-subtle">No history yet</p>
            ) : (
                sections.map(renderSection)
            )}
        </div>
    );
};
