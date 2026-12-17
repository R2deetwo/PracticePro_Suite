import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { NoteNotebook, NotePage, NoteSection } from '../../types';
import { MATTERS_NOTEBOOK_ID } from '../../constants';
import { useCoreState } from '../../contexts/CoreContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useAuth } from '../../contexts/AuthContext';
import { useDataActions } from '../../contexts/DataContext';
import { useUI } from '../../contexts/UIContext';
import { useProduct } from '../../contexts/ProductContext';
import MatterPageReadOnly from '../notes/MatterPageReadOnly';
import PracticeNotesSidebar, { NoteSearchResult } from './PracticeNotesSidebar';
import SectionBar from './SectionBar';
import PageTree from './PageTree';
import { PracticeNotesEditor, PracticeNotesMode } from './PracticeNotesEditor';
import NoteSaveIndicator from './NoteSaveIndicator';
import { useNoteAutosave, readNoteDraft, draftIsNewerThanPage, NoteDraft, clearNoteDraft } from './useNoteAutosave';
import { templatesForProduct, NoteTemplate } from './noteTemplates';
import { Button, Input, MenuLabel } from '../ui';

/**
 * PracticeNotesWorkspace — the dedicated Practice Notes workspace
 * (Research → Practice Notes), rebuilt 2026-12-17 from the ground up:
 *
 *   Notebook → Section → Page → Sub-page, one autosave engine, honest save
 *   states, crash-recovery drafts, pinned/recent pages, tags, templates,
 *   search and the preserved dictation + [[entity-linking]] editors.
 *
 * INTEGRATION CONTRACTS honoured here:
 *  - All persistence rides the generic, offline-capable createItem/
 *    updateItem path (DataProvider) and the dedicated practiceNotes module
 *    — the legacy notes flows (matter notes tab, ALOA saved notes,
 *    save-to-note, endorsements) keep writing the same notePages records.
 *  - Private notebooks stay private: pages/sections of private notebooks
 *    are filtered server-side AND client-side.
 *  - The Matter Notes notebook stays READ-ONLY with one jump affordance
 *    (UX-27) — the matter's own Notes tab remains the canonical surface.
 */

const RECENTS_KEY = (userId: string) => `pp-pn-recent-${userId}`;
const NAV_KEY = (userId: string) => `pp-pn-nav-${userId}`;
const MAX_RECENTS = 12;

interface RecentEntry { pageId: string; at: number; }

const PanelCollapseIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <rect x="3" y="4" width="18" height="16" rx="2" /><line x1="15" y1="4" x2="15" y2="20" />
    </svg>
);

const PanelOpenIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <rect x="3" y="4" width="18" height="16" rx="2" /><line x1="9" y1="4" x2="9" y2="20" />
    </svg>
);

const InfoIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <circle cx="12" cy="12" r="9" /><line x1="12" y1="10" x2="12" y2="16" /><circle cx="12" cy="7.5" r="0.5" fill="currentColor" />
    </svg>
);

export const PracticeNotesWorkspace: React.FC<{ noBox?: boolean; deepLinkPageId?: string | null }> = ({ noBox, deepLinkPageId }) => {
    const { coreState } = useCoreState();
    const { documentState, documentActions } = useDocumentState();
    const { matterState } = useMatterState();
    const { currentUser, bearerToken } = useAuth() as any;
    const { openModal, closeModal, navigateTo, currentHistoryEntry } = useUI();
    const { isLegal, isProperty, isUnified } = useProduct();

    // The bearer session token — every dedicated mutation below resolves
    // identity server-side from it (audit-identity R16).
    const bearerRef = useRef<string | null>(null);
    bearerRef.current = bearerToken ?? null;

    // ─── Dedicated Convex mutations (declared before the callbacks use them) ──
    const ensureSectionsMut = useMutation(api.practiceNotes.ensureNotebookSections) as any;
    const createSectionMut = useMutation(api.practiceNotes.createNoteSection) as any;
    const updateSectionMut = useMutation(api.practiceNotes.updateNoteSection) as any;
    const deleteSectionMut = useMutation(api.practiceNotes.deleteNoteSection) as any;
    const reorderSectionsMut = useMutation(api.practiceNotes.reorderNoteSections) as any;
    const reorderPagesMut = useMutation(api.practiceNotes.reorderNotePages) as any;
    const reorderPagesRef = useRef(reorderPagesMut);
    reorderPagesRef.current = reorderPagesMut;

    const notebooks = coreState.noteNotebooks;
    const sectionsFromState = coreState.noteSections as NoteSection[];
    const notePages = documentState.notePages;
    const matters = matterState.matters;
    const { handleUpdatePageContent, handleUpdatePageMeta, handleDeleteNotebook, onDeletePage, addItem } = documentActions;

    // ─── Navigation state (remembered per user) ──────────────────────
    const userId = currentUser?.id || 'anon';
    const savedNav = useMemo(() => {
        try { return JSON.parse(localStorage.getItem(NAV_KEY(userId)) || '{}'); } catch { return {}; }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId]);
    const [selectedNotebookId, setSelectedNotebookId] = useState<string | null>(savedNav.notebookId ?? null);
    const [selectedSectionId, setSelectedSectionId] = useState<string | null>(savedNav.sectionId ?? null);
    const [selectedPageId, setSelectedPageId] = useState<string | null>(savedNav.pageId ?? null);
    const [selectedMatterId, setSelectedMatterId] = useState<string | null>(null);
    const [expandedPages, setExpandedPages] = useState<Set<string>>(new Set());
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [pagesCollapsed, setPagesCollapsed] = useState(false);
    const [infoOpen, setInfoOpen] = useState(false);
    const [mode, setMode] = useState<PracticeNotesMode>('edit');
    const [focusMode, setFocusMode] = useState(false);
    const [searchValue, setSearchValue] = useState('');
    const [tagFilter, setTagFilter] = useState<string | null>(null);
    const [recoverDraft, setRecoverDraft] = useState<NoteDraft | null>(null);
    const [deepLinked, setDeepLinked] = useState(false);

    // ─── Section ensure (idempotent migration, §18) ──────────────────
    const [ensuredSections, setEnsuredSections] = useState<Record<string, NoteSection[]>>({});
    const [ensuring, setEnsuring] = useState<string | null>(null);
    const ensureForNotebook = useCallback(async (notebookId: string) => {
        if (ensuredSections[notebookId] || ensuring === notebookId) return;
        setEnsuring(notebookId);
        try {
            const res = await ensureSectionsMut({
                firmId: currentUser?.firmId || '',
                notebookId,
                userEmail: currentUser?.email,
                sessionToken: (bearerRef.current ?? undefined),
            });
            const sections: NoteSection[] = (res?.sections || []).map((s: any) => ({ ...s, id: String(s.id ?? s._id) }));
            setEnsuredSections(prev => ({ ...prev, [notebookId]: sections }));
        } catch {
            // The workspace still renders — pages fall back to the
            // un-sectioned view and the server sweep lands on next open.
            setEnsuredSections(prev => ({ ...prev, [notebookId]: [] }));
        } finally {
            setEnsuring(null);
        }
    }, [ensuredSections, ensuring, currentUser?.firmId, currentUser?.email, ensureSectionsMut]);

    // ─── Organise the data ────────────────────────────────────────────
    const userNotebooks = useMemo(() => notebooks.filter(nb =>
        nb.scope === 'firm' || (nb.scope === 'private' && nb.userId === currentUser?.id)
    ).sort((a, b) => (b.isCore ? 1 : 0) - (a.isCore ? 1 : 0) || a.name.localeCompare(b.name)), [notebooks, currentUser?.id]);

    // ORPHAN RESCUE (carried over from NotesView): a page whose parent was
    // deleted must never become invisible — promote it to top level.
    const pagesForNotebook = useCallback((nbId: string): NotePage[] => {
        const inNotebook = notePages.filter(p => p.notebookId === nbId && !p.archivedAt);
        const isOrphan = (p: NotePage) => p.parentId !== null && !inNotebook.some(pp => pp.id === p.parentId);
        return inNotebook.filter(p => p.parentId === null || isOrphan(p)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }, [notePages]);

    const selectedNotebook = userNotebooks.find(nb => nb.id === selectedNotebookId) || null;
    const isMatterNotebook = selectedNotebookId === MATTERS_NOTEBOOK_ID;

    // Sections of the selected notebook — merge ensured (optimistic) with
    // the server-pushed state, de-duplicating by id.
    const notebookSections: NoteSection[] = useMemo(() => {
        if (!selectedNotebook) return [];
        const fromServer = sectionsFromState.filter(s => s.notebookId === selectedNotebook.id);
        const ensured = ensuredSections[selectedNotebook.id] || [];
        const merged = [...ensured];
        for (const s of fromServer) if (!merged.some(m => m.id === s.id)) merged.push(s);
        return merged.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }, [selectedNotebook, sectionsFromState, ensuredSections]);

    const notebookPages = useMemo(
        () => selectedNotebook ? pagesForNotebook(selectedNotebook.id) : [],
        [selectedNotebook, pagesForNotebook]
    );

    // Pages narrowed by the section strip + tag filter (§7/§8).
    const visiblePages = useMemo(() => {
        let list = notebookPages;
        if (selectedSectionId) list = list.filter(p => p.sectionId === selectedSectionId);
        if (tagFilter) list = list.filter(p => Array.isArray(p.tags) && p.tags.includes(tagFilter));
        return list;
    }, [notebookPages, selectedSectionId, tagFilter]);

    const selectedPage = useMemo(
        () => notePages.find(p => p.id === selectedPageId) || null,
        [notePages, selectedPageId]
    );

    // ─── Autosave engine (PHASE 3 — the release gate) ─────────────────
    const contentRef = useRef<string | null>(null);
    const currentPageIdRef = useRef<string | null>(selectedPageId);
    currentPageIdRef.current = selectedPageId;

    const autosave = useNoteAutosave({
        pageId: selectedPage?.id || '',
        loadTitle: () => {
            const el = document.getElementById(`note-title-input-${currentPageIdRef.current}`) as HTMLInputElement | null;
            return el?.value ?? selectedPage?.title ?? '';
        },
        loadContent: () => contentRef.current ?? selectedPage?.content ?? '',
        save: (id, title, content) => handleUpdatePageContent(id, title, content),
        enabled: !!selectedPage && currentUser?.email !== 'demo@practicepro.ng',
    });

    // Draft recovery probe (§6.5): a newer local draft than the server copy
    // means the last session crashed/refreshed before the save landed.
    useEffect(() => {
        if (!selectedPage) { setRecoverDraft(null); return; }
        const draft = readNoteDraft(selectedPage.id);
        if (draft && draftIsNewerThanPage(draft, selectedPage.updatedAt) && draft.content !== (selectedPage.content || '')) {
            setRecoverDraft(draft);
        } else {
            setRecoverDraft(null);
        }
    }, [selectedPage?.id, selectedPage?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

    // Flush on unmount — the hook ALSO flushes on tab-hide; this covers
    // navigating away from the Research tab entirely.
    useEffect(() => {
        return () => { void autosaveRef.current?.flush(); };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const autosaveRef = useRef(autosave);
    autosaveRef.current = autosave;

    // Persist the navigation memory (per user, §3.4: switch notebooks
    // without losing your place).
    useEffect(() => {
        try {
            localStorage.setItem(NAV_KEY(userId), JSON.stringify({
                notebookId: selectedNotebookId, sectionId: selectedSectionId, pageId: selectedPageId,
            }));
        } catch { /* storage disabled */ }
    }, [userId, selectedNotebookId, selectedSectionId, selectedPageId]);

    // ─── Recents (user-scoped, §9) ────────────────────────────────────
    const [recentIds, setRecentIds] = useState<RecentEntry[]>(() => {
        try { return JSON.parse(localStorage.getItem(RECENTS_KEY(userId)) || '[]'); } catch { return []; }
    });
    const pushRecent = useCallback((pageId: string) => {
        setRecentIds(prev => {
            const next = [{ pageId, at: Date.now() }, ...prev.filter(r => r.pageId !== pageId)].slice(0, MAX_RECENTS);
            try { localStorage.setItem(RECENTS_KEY(userId), JSON.stringify(next)); } catch { /* ignore */ }
            return next;
        });
    }, [userId]);

    // ─── Selection handlers (flush-before-switch, §6.2) ───────────────
    const selectPage = useCallback(async (pageId: string) => {
        if (pageId === currentPageIdRef.current) return;
        await autosaveRef.current.flush();   // never lose the previous page's tail
        contentRef.current = null;
        setSelectedPageId(pageId);
        pushRecent(pageId);
        const page = notePages.find(p => p.id === pageId);
        if (page) {
            if (page.notebookId !== selectedNotebookId) setSelectedNotebookId(page.notebookId);
            if (page.sectionId && page.sectionId !== selectedSectionId) setSelectedSectionId(page.sectionId);
        }
    }, [notePages, selectedNotebookId, selectedSectionId, pushRecent]);

    const selectNotebook = useCallback(async (nbId: string) => {
        if (nbId === selectedNotebookId) return;
        await autosaveRef.current.flush();
        contentRef.current = null;
        setSelectedNotebookId(nbId);
        setSelectedSectionId(null);
        setSelectedPageId(null);
        setSelectedMatterId(null);
        if (nbId !== MATTERS_NOTEBOOK_ID) void ensureForNotebook(nbId);
    }, [selectedNotebookId, ensureForNotebook]);

    const selectSection = useCallback(async (sectionId: string | null) => {
        await autosaveRef.current.flush();
        setSelectedSectionId(sectionId);
        // If the open page is not in this section, land on the first page.
        if (sectionId && selectedPage && selectedPage.sectionId !== sectionId) {
            const first = notebookPages.filter(p => p.sectionId === sectionId).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0];
            contentRef.current = null;
            if (first) setSelectedPageId(first.id); else setSelectedPageId(null);
        }
    }, [selectedPage, notebookPages]);

    // ─── Ensure on first open of each notebook (lazy migration) ──────
    useEffect(() => {
        if (selectedNotebook && !ensuredSections[selectedNotebook.id]) {
            void ensureForNotebook(selectedNotebook.id);
        }
    }, [selectedNotebook?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    // ─── Deep link (§19): [[note]] links land on the exact page ──────
    useEffect(() => {
        if (deepLinked) return;
        const linkId = deepLinkPageId || (currentHistoryEntry as any)?.id || null;
        if (!linkId) return;
        const page = notePages.find(p => p.id === linkId || (p as any)._id === linkId);
        if (page) {
            setSelectedNotebookId(page.notebookId);
            setSelectedSectionId(page.sectionId || null);
            setSelectedPageId(page.id);
            pushRecent(page.id);
            setDeepLinked(true);
        }
    }, [deepLinkPageId, currentHistoryEntry, notePages, deepLinked, pushRecent]);

    // ─── CRUD helpers ─────────────────────────────────────────────────
    const nextOrder = (list: NotePage[]) => list.reduce((m, p) => Math.max(m, Number(p.order ?? 0)), -1) + 1;

    const createPage = useCallback(async (template?: NoteTemplate, parentId: string | null = null) => {
        if (!selectedNotebook) return;
        await autosaveRef.current.flush();
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const siblings = parentId
            ? notebookPages.filter(p => p.parentId === parentId)
            : notebookPages.filter(p => p.sectionId === selectedSectionId || (!selectedSectionId && !p.sectionId));
        const page: Partial<NotePage> & { id: string } = {
            id,
            firmId: currentUser?.firmId || '',
            title: template ? template.name : 'Untitled Page',
            content: template?.content || '',
            notebookId: selectedNotebook.id,
            sectionId: selectedSectionId || notebookSections[0]?.id || null,
            parentId,
            authorId: currentUser?.id || '',
            createdAt: now,
            updatedAt: now,
            order: nextOrder(siblings),
            type: 'user',
        };
        await addItem('notePages', page, 'Page');
        contentRef.current = null;
        setSelectedPageId(id);
        pushRecent(id);
        if (parentId) setExpandedPages(prev => new Set(prev).add(parentId));
    }, [selectedNotebook, selectedSectionId, notebookSections, notebookPages, currentUser, addItem, pushRecent]);

    const duplicatePage = useCallback(async (source: NotePage) => {
        await autosaveRef.current.flush();
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const copy: Partial<NotePage> & { id: string } = {
            id,
            firmId: source.firmId,
            title: `${source.title || 'Untitled'} (copy)`,
            content: source.content || '',
            notebookId: source.notebookId,
            sectionId: source.sectionId ?? null,
            parentId: source.parentId,
            authorId: currentUser?.id || '',
            createdAt: now,
            updatedAt: now,
            order: nextOrder(notebookPages),
            type: 'user',
        };
        await addItem('notePages', copy, 'Page');
        setSelectedPageId(id);
        pushRecent(id);
    }, [notebookPages, currentUser, addItem, pushRecent]);

    const reorderPage = useCallback(async (page: NotePage, direction: -1 | 1) => {
        const siblings = notebookPages
            .filter(p => (p.parentId ?? null) === (page.parentId ?? null) && (p.sectionId ?? null) === (page.sectionId ?? null))
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        const idx = siblings.findIndex(p => p.id === page.id);
        const swapIdx = idx + direction;
        if (idx === -1 || swapIdx < 0 || swapIdx >= siblings.length) return;
        const reordered = [...siblings];
        const [moved] = reordered.splice(idx, 1);
        reordered.splice(swapIdx, 0, moved);
        await (reorderPagesRef.current as any)({
            sessionToken: (bearerRef.current ?? undefined),
            userEmail: currentUser?.email,
            updates: reordered.map((p, i) => ({ pageId: p.id, order: i, sectionId: p.sectionId ?? undefined, parentId: p.parentId })),
        });
    }, [notebookPages, currentUser]);

    const movePageToSection = useCallback(async (page: NotePage, sectionId: string) => {
        // Dedicated mutation: the generic updateItem path cannot CLEAR a
        // sectionId (its Null Sanitizer skips nulls), and moves must be
        // same-firm validated server-side anyway.
        await (reorderPagesRef.current as any)({
            sessionToken: (bearerRef.current ?? undefined),
            userEmail: currentUser?.email,
            updates: [{ pageId: page.id, sectionId, order: page.order ?? 0, parentId: page.parentId }],
        });
    }, [currentUser]);

    const movePageToNotebook = useCallback(async (page: NotePage, notebookId: string) => {
        // Notebook change clears sectionId server-side (target notebook's
        // ensure pass assigns a default section on next open).
        await (reorderPagesRef.current as any)({
            sessionToken: (bearerRef.current ?? undefined),
            userEmail: currentUser?.email,
            updates: [{ pageId: page.id, notebookId, order: page.order ?? 0, parentId: page.parentId }],
        });
        if (selectedPageId === page.id) setSelectedPageId(null);
        void ensureForNotebook(notebookId);
    }, [currentUser, selectedPageId, ensureForNotebook]);

    const togglePin = useCallback(async (page: NotePage) => {
        // pinnedAt: 0 (not null) — the generic updateItem Null Sanitizer skips
        // null patches, so 0 is the unpin sentinel (falsy ⇒ unpinned).
        await handleUpdatePageMeta(page.id, { pinnedAt: page.pinnedAt ? 0 : Date.now() } as any);
    }, [handleUpdatePageMeta]);

    const setTags = useCallback(async (page: NotePage, tags: string[]) => {
        await handleUpdatePageMeta(page.id, { tags } as any);
    }, [handleUpdatePageMeta]);

    const confirmDeletePage = useCallback((page: NotePage) => {
        openModal('deleteConfirmation', page.id, {
            title: 'Delete Page?',
            message: `Delete "${page.title || 'Untitled'}"? Child pages are promoted so nothing becomes hidden. This cannot be undone.`,
            onConfirm: async () => {
                if (selectedPageId === page.id) {
                    await autosaveRef.current.flush().catch(() => {});
                    contentRef.current = null;
                    setSelectedPageId(null);
                }
                onDeletePage(page.id);
                closeModal();
            },
        });
    }, [openModal, closeModal, onDeletePage, selectedPageId]);

    const confirmDeleteNotebook = useCallback((nb: NoteNotebook) => {
        openModal('deleteConfirmation', nb.id, {
            title: 'Delete Notebook?',
            message: `Are you sure you want to delete "${nb.name}"? All of its pages will be deleted with it.`,
            onConfirm: async () => {
                if (selectedNotebookId === nb.id) {
                    setSelectedNotebookId(null); setSelectedSectionId(null); setSelectedPageId(null);
                }
                await handleDeleteNotebook(nb.id, nb.name);
                closeModal();
            },
        });
    }, [openModal, closeModal, handleDeleteNotebook, selectedNotebookId]);

    const createSection = useCallback(async (name: string, color: string) => {
        if (!selectedNotebook) return;
        const created = await createSectionMut({
            sessionToken: (bearerRef.current ?? undefined),
            userEmail: currentUser?.email,
            firmId: currentUser?.firmId || '',
            notebookId: selectedNotebook.id,
            name, color,
        });
        if (created) {
            setEnsuredSections(prev => ({
                ...prev,
                [selectedNotebook.id]: [...(prev[selectedNotebook.id] || notebookSections), { ...created, id: String(created.id ?? created._id) }],
            }));
            setSelectedSectionId(String(created.id ?? created._id));
        }
    }, [selectedNotebook, notebookSections, createSectionMut, currentUser]);

    const renameSection = useCallback(async (section: NoteSection, name: string) => {
        await updateSectionMut({ sessionToken: (bearerRef.current ?? undefined), userEmail: currentUser?.email, sectionId: section.id, name });
    }, [updateSectionMut, currentUser]);

    const colorSection = useCallback(async (section: NoteSection, color: string) => {
        await updateSectionMut({ sessionToken: (bearerRef.current ?? undefined), userEmail: currentUser?.email, sectionId: section.id, color });
    }, [updateSectionMut, currentUser]);

    const deleteSection = useCallback((section: NoteSection) => {
        openModal('deleteConfirmation', section.id, {
            title: 'Delete Section?',
            message: `Delete "${section.name}"? Its pages move to the next section — nothing is lost.`,
            onConfirm: async () => {
                await deleteSectionMut({ sessionToken: (bearerRef.current ?? undefined), userEmail: currentUser?.email, sectionId: section.id });
                if (selectedSectionId === section.id) setSelectedSectionId(null);
                if (selectedNotebook) {
                    const nbId = selectedNotebook.id;
                    setEnsuredSections(prev => ({ ...prev, [nbId]: (prev[nbId] || []).filter(s => s.id !== section.id) }));
                }
                closeModal();
            },
        });
    }, [openModal, closeModal, deleteSectionMut, selectedSectionId, selectedNotebook]);

    const moveSection = useCallback(async (section: NoteSection, direction: -1 | 1) => {
        const ordered = notebookSections.map(s => s.id);
        const idx = ordered.indexOf(section.id);
        const swapIdx = idx + direction;
        if (idx === -1 || swapIdx < 0 || swapIdx >= ordered.length) return;
        const next = [...ordered];
        next.splice(idx, 1);
        next.splice(swapIdx, 0, section.id);
        await reorderSectionsMut({ sessionToken: (bearerRef.current ?? undefined), userEmail: currentUser?.email, orderedSectionIds: next });
        setEnsuredSections(prev => {
            const nbId = selectedNotebook?.id || '';
            const list = (prev[nbId] || notebookSections).slice().sort((a, b) => next.indexOf(a.id) - next.indexOf(b.id));
            return { ...prev, [nbId]: list };
        });
    }, [notebookSections, reorderSectionsMut, currentUser, selectedNotebook]);

    // ─── Search (§7) — client-side over the visible corpus ────────────
    const searchResults: NoteSearchResult[] = useMemo(() => {
        const q = searchValue.trim().toLowerCase();
        if (!q) return [];
        const notebookName = (id: string) => userNotebooks.find(n => n.id === id)?.name || 'Matter Notes';
        const sectionName = (id: string | null | undefined) => {
            if (!id) return '';
            const all = Object.values(ensuredSections).flat().concat(sectionsFromState);
            return all.find(s => s.id === id)?.name || '';
        };
        const snippetFor = (p: NotePage) => {
            const text = (p.content || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
            const at = text.toLowerCase().indexOf(q);
            if (at === -1) return '';
            return (at > 30 ? '…' : '') + text.slice(Math.max(0, at - 30), at + 90).trim() + '…';
        };
        return notePages
            .filter(p => !p.archivedAt)
            .filter(p => {
                const nb = notebooks.find(n => n.id === p.notebookId);
                if (nb && nb.scope === 'private' && nb.userId !== currentUser?.id) return false;
                const haystack = `${p.title || ''} ${(p.content || '').replace(/<[^>]*>/g, ' ')} ${(Array.isArray(p.tags) ? p.tags.join(' ') : '')} ${sectionName(p.sectionId)}`.toLowerCase();
                return haystack.includes(q);
            })
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
            .slice(0, 24)
            .map(p => ({ page: p, notebookName: notebookName(p.notebookId), sectionName: sectionName(p.sectionId), snippet: snippetFor(p) }));
    }, [searchValue, notePages, userNotebooks, notebooks, currentUser?.id, sectionsFromState, ensuredSections]);

    // ─── Pinned + recent (resolved against live pages) ────────────────
    const pinnedPages = useMemo(() =>
        notePages.filter(p => !!p.pinnedAt && !p.archivedAt).sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0))
            .slice(0, 8)
            .map(p => ({ page: p, notebookName: userNotebooks.find(n => n.id === p.notebookId)?.name || 'Matter Notes' })),
        [notePages, userNotebooks]);
    const recentPages = useMemo(() =>
        recentIds.map(r => notePages.find(p => p.id === r.pageId && !p.archivedAt)).filter(Boolean).map(p => ({
            page: p as NotePage,
            notebookName: userNotebooks.find(n => n.id === (p as NotePage).notebookId)?.name || 'Matter Notes',
        })),
        [recentIds, notePages, userNotebooks]);

    // ─── Matter notebook (read-only browser, UX-27) ───────────────────
    const selectedMatter = selectedMatterId ? matters.find(m => m.id === selectedMatterId) : null;
    const matterTopPages = useMemo(() =>
        selectedMatter
            ? notePages.filter(p => p.matterId === selectedMatter.id && !p.archivedAt && (p.parentId === null || !notePages.some(pp => pp.id === p.parentId)))
                .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            : [],
        [selectedMatter, notePages]);

    // ─── Keyboard shortcuts (scoped, §15) ─────────────────────────────
    const rootRef = useRef<HTMLDivElement | null>(null);
    const searchInputFocusRef = useRef<(() => void) | null>(null);
    const onKeyDown = useCallback((e: React.KeyboardEvent) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        if (e.altKey && (e.key === 'n' || e.key === 'N')) {
            if (isMatterNotebook) return; // the matter browser is read-only
            e.preventDefault();
            void createPage();
        } else if (e.altKey && (e.key === 'f' || e.key === 'F')) {
            e.preventDefault();
            setSidebarCollapsed(false);
            searchInputFocusRef.current?.();
        } else if ((e.key === 's' || e.key === 'S') && !e.altKey) {
            e.preventDefault();
            void autosaveRef.current.flush();
        } else if (e.key === 'Escape' && focusMode) {
            setFocusMode(false);
        }
    }, [isMatterNotebook, createPage, focusMode]);

    // ─── Breadcrumbs ──────────────────────────────────────────────────
    const breadcrumbItems = useMemo(() => {
        const items: { name: string; path: string[] }[] = [];
        if (!selectedPage) return items;
        if (selectedNotebook) items.push({ name: selectedNotebook.name, path: [] });
        const section = notebookSections.find(s => s.id === selectedPage.sectionId);
        if (section) items.push({ name: section.name, path: [] });
        items.push({ name: selectedPage.title || 'Untitled', path: [] });
        return items;
    }, [selectedPage, selectedNotebook, notebookSections]);

    const templates = useMemo(() => templatesForProduct(!!isLegal, !!isProperty), [isLegal, isProperty]);

    // ─── Tag set across visible pages (filter chip list) ──────────────
    const allTags = useMemo(() => {
        const set = new Set<string>();
        for (const p of notebookPages) for (const t of (Array.isArray(p.tags) ? p.tags : [])) set.add(t);
        return Array.from(set).sort().slice(0, 12);
    }, [notebookPages]);

    // ═════════════════════════════════ RENDER ═════════════════════════
    return (
        <div
            ref={rootRef}
            onKeyDown={onKeyDown}
            className={`h-full flex bg-slate-50 dark:bg-zinc-900 overflow-hidden ${noBox ? '' : 'md:rounded-2xl md:shadow-md md:border border-black/5 dark:border-white/5'}`}
        >
            {/* A. LEFT NAVIGATION SIDEBAR */}
            <PracticeNotesSidebar
                notebooks={userNotebooks}
                selectedNotebookId={selectedNotebookId}
                onSelectNotebook={(id) => void selectNotebook(id)}
                onNewNotebook={() => openModal('newNotebook')}
                onRenameNotebook={(nb) => openModal('editNotebook', nb.id)}
                onDeleteNotebook={confirmDeleteNotebook}
                searchValue={searchValue}
                onSearchChange={setSearchValue}
                searchResults={searchResults}
                pinnedPages={pinnedPages}
                recentPages={recentPages}
                onOpenPage={(page) => void selectPage(page.id)}
                collapsed={sidebarCollapsed}
                onToggleCollapse={() => setSidebarCollapsed(v => !v)}
            />

            {/* B/C. MAIN COLUMN: section bar + page tree + editor */}
            <div className="flex-1 min-w-0 flex flex-col">
                {/* Section strip — only for real notebooks with sections */}
                {selectedNotebook && !isMatterNotebook && notebookSections.length > 0 && !focusMode && (
                    <SectionBar
                        sections={notebookSections}
                        selectedSectionId={selectedSectionId}
                        onSelectSection={(id) => void selectSection(id)}
                        onCreateSection={(name, color) => void createSection(name, color)}
                        onRenameSection={(s, name) => void renameSection(s, name)}
                        onColorSection={(s, c) => void colorSection(s, c)}
                        onDeleteSection={deleteSection}
                        onMoveSection={(s, d) => void moveSection(s, d)}
                    />
                )}

                {/* Tag filter chips (§8) */}
                {selectedNotebook && !isMatterNotebook && allTags.length > 0 && !focusMode && (
                    <div className="flex items-center gap-1 px-3 py-1 border-b border-slate-200 dark:border-dim-700 overflow-x-auto custom-scrollbar flex-shrink-0">
                        <span className="text-3xs font-bold uppercase tracking-wider text-slate-400 flex-shrink-0">Tags</span>
                        {tagFilter && (
                            <Button variant="ghost" size="sm" onClick={() => setTagFilter(null)} className="!px-2 !py-0.5 h-6 text-3xs font-bold text-primary-600">
                                Clear filter ×
                            </Button>
                        )}
                        {allTags.map(tag => (
                            <Button
                                key={tag}
                                variant="ghost" size="sm"
                                onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                                className={`!px-2 !py-0.5 h-6 text-3xs font-semibold rounded-full flex-shrink-0 ${tagFilter === tag ? 'bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300' : 'text-slate-500 dark:text-zinc-400'}`}
                            >
                                {tag}
                            </Button>
                        ))}
                    </div>
                )}

                <div className="flex-1 min-h-0 flex">
                    {/* C. Page navigation panel — collapsible (§4.1 C) */}
                    {selectedNotebook && !isMatterNotebook && (
                        <div className={`hidden md:flex h-full ${pagesCollapsed ? 'w-0 overflow-hidden' : ''}`}>
                            <PageTree
                                pages={visiblePages}
                                allNotebookPages={notebookPages}
                                selectedPageId={selectedPageId}
                                onSelectPage={(id) => selectPage(id)}
                                onNewPage={() => void createPage()}
                                onNewSubpage={(parent) => void createPage(undefined, parent.id)}
                                onRenamePage={(page, title) => void handleUpdatePageMeta(page.id, { title } as any)}
                                onDuplicatePage={(page) => void duplicatePage(page)}
                                onPinPage={(page) => void togglePin(page)}
                                onDeletePage={confirmDeletePage}
                                onMovePageToSection={(page, sectionId) => void movePageToSection(page, sectionId)}
                                onMovePageToNotebook={(page, notebookId) => void movePageToNotebook(page, notebookId)}
                                onReorderPage={(page, d) => void reorderPage(page, d)}
                                sections={notebookSections}
                                otherNotebooks={userNotebooks.filter(n => n.id !== selectedNotebook.id).map(n => ({ id: n.id, name: n.name }))}
                                collapsed={pagesCollapsed}
                                onToggleCollapse={() => setPagesCollapsed(v => !v)}
                                title={`Pages · ${selectedNotebook.name}`}
                            />
                        </div>
                    )}

                    {/* Pages panel collapse strip (carried over from the
                        legacy drawer — one quiet edge control) */}
                    {selectedNotebook && !isMatterNotebook && (
                        <Button
                            variant="bare" iconOnly
                            onClick={() => setPagesCollapsed(v => !v)}
                            aria-label={pagesCollapsed ? 'Show pages panel' : 'Hide pages panel for full-width reading'}
                            aria-expanded={!pagesCollapsed}
                            title={pagesCollapsed ? 'Show pages panel' : 'Hide pages panel — read and edit at full width'}
                            className="hidden md:flex w-6 h-full flex-shrink-0 items-center justify-center rounded-none border-l border-slate-200 dark:border-dim-700 text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200"
                            icon={pagesCollapsed ? PanelOpenIcon : PanelCollapseIcon}
                        />
                    )}

                    {/* D. Main editor workspace */}
                    <div className="flex-1 min-w-0 flex flex-col">
                        {!selectedNotebook ? (
                            <div className="flex-1 flex flex-col items-center justify-center text-center text-slate-400 dark:text-zinc-500 p-8">
                                <p className="text-lg font-semibold text-slate-600 dark:text-zinc-300">Welcome to Practice Notes</p>
                                <p className="mt-1 text-sm max-w-md">Pick a notebook on the left — or create one. Organise with sections, write without fear: every keystroke autosaves.</p>
                                <Button variant="primary" size="md" onClick={() => openModal('newNotebook')} className="mt-4">Create your first notebook</Button>
                            </div>
                        ) : isMatterNotebook ? (
                            /* MATTER NOTEBOOK — read-only browser (UX-27) */
                            <div className="flex-1 min-w-0 flex h-full">
                                <nav className="w-full md:w-72 flex-shrink-0 h-full border-r border-slate-200 dark:border-dim-700 bg-white dark:bg-zinc-800/50 overflow-y-auto custom-scrollbar p-2" aria-label="Matters with notes">
                                    <p className="px-2 py-1 text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Browse by Matter</p>
                                    {[...matters].sort((a, b) => a.title.localeCompare(b.title)).map(m => (
                                        <Button
                                            key={m.id}
                                            variant="bare"
                                            onClick={() => setSelectedMatterId(m.id)}
                                            className={`w-full flex-col items-stretch justify-start text-left !px-2 !py-1.5 !text-xs rounded-lg font-medium truncate transition-colors ${
                                                selectedMatterId === m.id ? 'bg-primary-100 dark:bg-primary-900/40 text-primary-900 dark:text-primary-100' : 'text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-700/60'
                                            }`}
                                        >
                                            {m.title}
                                        </Button>
                                    ))}
                                </nav>
                                <div className="flex-1 min-w-0 h-full">
                                    {selectedMatter ? (
                                        <div className="h-full overflow-y-auto custom-scrollbar p-4 md:p-8">
                                            <p className="text-2xs font-bold uppercase tracking-wider text-slate-400 mb-3">Notes for {selectedMatter.title}</p>
                                            {matterTopPages.length === 0 && <p className="text-sm text-slate-400 dark:text-zinc-500">No notes on this matter yet. Notes are written in the matter's own Notes tab.</p>}
                                            <div className="space-y-2">
                                                {matterTopPages.map(p => {
                                                    const matter = matters.find(mm => mm.id === p.matterId);
                                                    return (
                                                        <div key={p.id} className="border border-slate-200 dark:border-dim-700 rounded-2xl p-3 bg-white dark:bg-zinc-800">
                                                            <MatterPageReadOnly
                                                                page={p}
                                                                matter={matter || null}
                                                                onOpenInMatter={() => navigateTo('matterDetail', selectedMatter.id, { initialTab: 'notes' })}
                                                            />
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="h-full hidden md:flex items-center justify-center text-sm text-slate-400 dark:text-zinc-500">Select a matter to browse its notes.</div>
                                    )}
                                </div>
                            </div>
                        ) : selectedPage ? (
                            <>
                                {recoverDraft && (
                                    <div className="flex-shrink-0 mx-3 mt-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 flex items-center justify-between gap-2">
                                        <p className="text-xs text-amber-800 dark:text-amber-300">
                                            A newer unsaved draft from {new Date(recoverDraft.savedAt).toLocaleTimeString()} was found for this page.
                                        </p>
                                        <span className="flex items-center gap-1.5 flex-shrink-0">
                                            <Button variant="primary" size="sm" onClick={() => {
                                                void (async () => {
                                                    await handleUpdatePageContent(selectedPage.id, recoverDraft.title, recoverDraft.content);
                                                    clearNoteDraft(selectedPage.id);
                                                    setRecoverDraft(null);
                                                })();
                                            }} className="!py-1 h-7 text-2xs">Restore draft</Button>
                                            <Button variant="ghost" size="sm" onClick={() => { clearNoteDraft(selectedPage.id); setRecoverDraft(null); }} className="!py-1 h-7 text-2xs">Discard</Button>
                                        </span>
                                    </div>
                                )}
                                <PracticeNotesEditor
                                    key={`pn-editor-${selectedPage.id}`}
                                    page={selectedPage}
                                    matter={matters.find(m => m.id === selectedPage.matterId) || undefined}
                                    autosave={autosave}
                                    contentRef={contentRef}
                                    onDelete={(pageId) => {
                                        const pg = notePages.find(x => x.id === pageId);
                                        if (pg) confirmDeletePage(pg);
                                    }}
                                    onCopy={(pageId) => {
                                        const src = notePages.find(p => p.id === pageId);
                                        if (src) void duplicatePage(src);
                                    }}
                                    onNavigateToMatter={(matterId) => navigateTo('matterDetail', matterId, { initialTab: 'endorsements' })}
                                    breadcrumbItems={breadcrumbItems}
                                    showBackButton={false}
                                    mode={mode}
                                    focusMode={focusMode}
                                    onToggleMode={() => setMode(m => (m === 'edit' ? 'read' : 'edit'))}
                                    onToggleFocus={() => setFocusMode(v => !v)}
                                    saveIndicator={<NoteSaveIndicator status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />}
                                />
                            </>
                        ) : (
                            <div className="flex-1 hidden md:flex flex-col items-center justify-center text-center text-slate-400 dark:text-zinc-500 p-8">
                                <p className="text-sm font-semibold text-slate-500 dark:text-zinc-400">Select a page to read or write</p>
                                <p className="mt-1 text-xs">Or create a new page{notebookSections.length === 0 ? '' : ' in one of the sections'}.</p>
                            </div>
                        )}
                    </div>

                    {/* E. Optional right information panel (§4.1 E) */}
                    {selectedPage && !isMatterNotebook && infoOpen && (
                        <aside className="hidden lg:flex w-72 flex-shrink-0 h-full border-l border-slate-200 dark:border-dim-700 bg-white dark:bg-zinc-800 flex-col overflow-y-auto custom-scrollbar">
                            <div className="px-3 py-2 border-b border-slate-100 dark:border-dim-700 flex items-center justify-between">
                                <p className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Page info</p>
                                <Button variant="bare" size="sm" iconOnly onClick={() => setInfoOpen(false)} aria-label="Close info panel" title="Close" className="text-slate-400" icon={PanelCollapseIcon} />
                            </div>
                            <div className="p-3 space-y-4 text-xs">
                                <div>
                                    <MenuLabel>Tags</MenuLabel>
                                    <div className="flex flex-wrap gap-1.5 px-1 mt-1">
                                        {(Array.isArray(selectedPage.tags) ? selectedPage.tags : []).map(t => (
                                            <Button
                                                key={t}
                                                variant="bare"
                                                onClick={() => void setTags(selectedPage, (selectedPage.tags || []).filter(x => x !== t))}
                                                className="!px-2 !py-0.5 !text-xs rounded-full bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 font-semibold hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30 transition-colors"
                                                title="Remove tag"
                                            >
                                                {t} ×
                                            </Button>
                                        ))}
                                        <Input
                                            styleVariant="bare"
                                            placeholder="+ add tag"
                                            aria-label="Add tag"
                                            onKeyDown={(e) => {
                                                const target = e.target as HTMLInputElement;
                                                if (e.key === 'Enter' && target.value.trim()) {
                                                    const t = target.value.trim();
                                                    void setTags(selectedPage, Array.from(new Set([...(selectedPage.tags || []), t])));
                                                    target.value = '';
                                                }
                                            }}
                                            className="px-2 py-0.5 w-24 rounded-full border border-dashed border-slate-300 dark:border-zinc-600 bg-transparent text-slate-500 dark:text-zinc-400 focus:outline-none focus-visible:ring-0 shadow-none"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-1 px-1">
                                    <p className="text-slate-500 dark:text-zinc-400"><span className="font-semibold text-slate-600 dark:text-zinc-300">Notebook:</span> {selectedNotebook?.name}</p>
                                    <p className="text-slate-500 dark:text-zinc-400"><span className="font-semibold text-slate-600 dark:text-zinc-300">Section:</span> {notebookSections.find(s => s.id === selectedPage.sectionId)?.name || '—'}</p>
                                    <p className="text-slate-500 dark:text-zinc-400"><span className="font-semibold text-slate-600 dark:text-zinc-300">Created:</span> {selectedPage.createdAt ? new Date(selectedPage.createdAt).toLocaleDateString() : '—'}</p>
                                    <p className="text-slate-500 dark:text-zinc-400"><span className="font-semibold text-slate-600 dark:text-zinc-300">Last edited:</span> {new Date(selectedPage.updatedAt).toLocaleString()}</p>
                                </div>
                                {selectedPage.matterId && (
                                    <div className="px-1">
                                        <Button variant="secondary" size="sm" onClick={() => navigateTo('matterDetail', selectedPage.matterId!, { initialTab: 'endorsements' })} className="w-full justify-center">
                                            Open linked matter
                                        </Button>
                                    </div>
                                )}
                                {selectedPage.rawTranscript && (
                                    <div className="px-1">
                                        <p className="text-3xs font-bold uppercase tracking-wider text-violet-500 dark:text-violet-400 mb-1">Dictation preserved</p>
                                        <p className="text-3xs text-slate-400 dark:text-zinc-500 leading-relaxed">This page carries a verbatim raw transcript. Toggle “Raw ⇄” in the editor toolbar to compare it with the cleaned version — the original is never overwritten.</p>
                                    </div>
                                )}
                            </div>
                        </aside>
                    )}
                </div>
            </div>

            {/* Info panel toggle (when closed) */}
            {selectedPage && !isMatterNotebook && !infoOpen && (
                <Button
                    variant="bare" iconOnly
                    onClick={() => setInfoOpen(true)}
                    aria-label="Show page information panel"
                    title="Page info — tags, links, history"
                    className="hidden lg:flex w-8 h-full flex-shrink-0 items-center justify-center rounded-none border-l border-slate-200 dark:border-dim-700 text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200"
                    icon={InfoIcon}
                />
            )}
        </div>
    );
};

export default PracticeNotesWorkspace;
