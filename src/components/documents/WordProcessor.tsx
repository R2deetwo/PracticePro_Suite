import React, { useState, useEffect, useRef } from 'react';
import { useUI } from '../../contexts/UIContext';
import { useLocation } from 'react-router-dom';
import { DraftProEditor, SaveControl } from './tiptap/DraftProEditor';
import { ChevronLeftIcon as BackIcon, CheckIcon as SaveIcon } from '../../constants';
import { useCoreState } from '../../contexts/CoreContext';
import { draftSessionKey, loadDraftSession, saveDraftSession, clearDraftSession, resolveDraftSessionContent } from '../../utils/draftSession';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import type { DraftBundle } from '../../legal/drafting/types';
import { registerDraftTab } from '../../utils/draftTabs';
import { readHashContext } from '../../utils/tabNavigation';
import { getAndClearPendingDraft } from '../../utils/draftContentStore';
import { isTrivialDraftPrompt } from '../../utils/intentGate';

/** Helper: extract context from ContextResult */
function extractCtx(result: ReturnType<typeof readHashContext>): Record<string, any> {
    if (result.status === 'ok') return result.context;
    if (result.status === 'error') console.warn('[WordProcessor] Hash context error:', result.reason);
    return {};
}

export const WordProcessor: React.FC = () => {
    const { currentHistoryEntry, openModal, goBack, modal: activeModal, addToast } = useUI();
    const { bearerToken } = useAuth();
    const location = useLocation();
    const { coreState } = useCoreState();

    const [documentTitle, setDocumentTitle] = useState('Untitled Draft');
    const [initialContent, setInitialContent] = useState('');
    const [draftPrompt, setDraftPrompt] = useState<string | undefined>(undefined);
    const [draftDocumentType, setDraftDocumentType] = useState<string | undefined>(undefined);
    const [disableAutoDraft, setDisableAutoDraft] = useState(false);
    const [promptWasTrivial, setPromptWasTrivial] = useState(false);
    const [isSaved, setIsSaved] = useState(false);
    const [sessionKey, setSessionKey] = useState('');
    const [resolvedCitations, setResolvedCitations] = useState<any[] | undefined>(undefined);
    const [resolvedMatterId, setResolvedMatterId] = useState<string | undefined>(undefined);
    // VOICE → DRAFTPRO PIPELINE: the assembled bundle carried by the draft
    // session (owner spec 2026-11-19, §7) — enables tabs, placeholder
    // navigation and AST-first exports in the editor.
    const [resolvedDraftBundle, setResolvedDraftBundle] = useState<DraftBundle | undefined>(undefined);
    // "Save & Close" (2026-09-23): armed by handleSaveForClose, consumed when
    // the save-to-vault modal (newDocument) finishes — by SAVE or CANCEL — so
    // the editor closes right after the user completes the save flow instead
    // of stranding them on the editor with only the browser back button.
    const [closeAfterSave, setCloseAfterSave] = useState(false);
    const prevModalRef = useRef<string | null>(activeModal ?? null);
    // V4 (V-DOC-4): the id of the vault document this session edits, when
    // the session key is `draft:doc:<id>` (an EXISTING document reopened in
    // DraftPro). Committed saves then UPDATE that document (versioned)
    // instead of silently creating a duplicate vault record.
    const [resolvedDocumentId, setResolvedDocumentId] = useState<string | undefined>(undefined);
    // V4 (V-DOC-4): the SaveControl for the in-flight save form. The draft
    // session is cleared and "saved" is reported ONLY when the document
    // save actually commits. Cancelling the form preserves the draft.
    const pendingSaveCtlRef = useRef<SaveControl | null>(null);
    const lastSaveCommittedRef = useRef(false);

    const firmId = coreState.firmDetails?.id || '';

    // Rebuild audit B-8 (§15.3): the vault row of the document this session
    // edits, so a stale localStorage session can never resurrect over a newer
    // repository save. Only SESSION-sourced content is ever replaced — content
    // handed over by the carrier (ALOA / hash / memory) always wins.
    const contentSourceRef = useRef<'context' | 'session' | 'vault' | 'none'>('none');
    const [sessionKeyForGuard, setSessionKeyForGuard] = useState<string | null>(null);
    const vaultQuery = useQuery(
        api.myFunctions.getDocumentContent,
        resolvedDocumentId && firmId
            ? { documentId: resolvedDocumentId, firmId, sessionToken: (bearerToken ?? undefined) }
            : 'skip',
    );
    useEffect(() => {
        if (!vaultQuery || !firmId || !sessionKeyForGuard || contentSourceRef.current !== 'session') return;
        const stored = loadDraftSession(firmId, sessionKeyForGuard);
        const resolution = resolveDraftSessionContent({ stored, vault: { content: (vaultQuery as any).content ?? null, updatedAt: (vaultQuery as any).updatedAt ?? null } });
        if (resolution.staleSession) {
            contentSourceRef.current = 'vault';
            setInitialContent(resolution.content);
            setIsSaved(true);
            addToast('A newer version of this document was saved to the repository — showing the saved version.', { type: 'info' });
        }
    }, [vaultQuery, firmId, sessionKeyForGuard, addToast]);

    useEffect(() => {
        // FIX 4: Canonical carrier read order:
        // 1. URL query params (scalar values: draftKey, title, prompt)
        // 2. Hash context / ctxRef (structured payloads: citations, matterId, etc.)
        // 3. currentHistoryEntry.context (in-memory — same-tab fast path)
        // 4. localStorage draft session (recovery path)

        // 1. URL params
        const searchParams = new URLSearchParams(location.search);
        const urlDraftKey = searchParams.get('draftKey');
        const urlTitle = searchParams.get('title');
        const urlPrompt = searchParams.get('prompt');
        // §1.1 structured document type (ALOA start_drafting → URL fallback).
        const urlDocumentType = searchParams.get('documentType');

        // 2. Hash context (new-tab path for structured data)
        const hashCtx = extractCtx(readHashContext());

        // 3. In-memory context (in-place path)
        // In Capacitor's webview, location.state can be null even when
        // navigate() was called with state. As a fallback, check the
        // module-level pending draft store (set by ALOA's "Draft in
        // DraftPro" handler before navigating).
        const pendingDraft = getAndClearPendingDraft();
        const memCtx = (location.state as any) || currentHistoryEntry?.context || pendingDraft || {};

        // Merge: URL params > hash > memory (memory is fallback for same-tab)
        const ctx = { ...memCtx, ...hashCtx };

        // Determine the draft key. ctx.draftKey carries the exact key when
        // DraftPro opens INSIDE the Modern Workspace tab strip (in-app
        // navigation has no ?draftKey= URL param to read).
        const key = urlDraftKey || ctx.draftKey || draftSessionKey({
            matterId: ctx.matterId,
            title: ctx.draftTitle || urlTitle,
            documentId: ctx.documentId,
        });
        setSessionKey(key);

        // 4. localStorage draft session (recovery path). Carrier content
        //    (ALOA / hash / memory) wins; a stored session is kept unless the
        //    repository holds a NEWER save of the same document (guard above).
        const stored = firmId ? loadDraftSession(firmId, key) : null;
        const content = ctx.draftContent || stored?.content || '';
        contentSourceRef.current = ctx.draftContent ? 'context' : stored?.content ? 'session' : 'none';
        setSessionKeyForGuard(key.startsWith('draft:doc:') ? key : null);
        if (content) {
            setInitialContent(content);
            setIsSaved(false);
        }

        // Auto-draft suppression logic:
        // - If ctx explicitly says disableAutoDraft, suppress.
        // - If stored session has non-empty content, suppress (don't re-draft over existing work).
        // - Otherwise: ALLOW auto-drafting (this is the ALOA → DraftPro path where
        //   ALOA saves an empty-content session with a draftPrompt, and DraftPro
        //   should auto-generate the document on open).
        // - 2026-09-23 phantom-document fix: a TRIVIAL draftPrompt (empty,
        //   "hello", a lone document-type word) must NEVER auto-draft — that
        //   is how a greeting once produced a phantom court-captioned
        //   "advisory". The editor opens blank instead, and the user is
        //   prompted to say what they actually need.
        const resolvedPromptForGate = urlPrompt || ctx.draftPrompt || stored?.draftPrompt || '';
        const promptIsTrivial = isTrivialDraftPrompt(resolvedPromptForGate);
        const shouldSuppress = ctx.disableAutoDraft || (!!stored?.content && stored.content.trim().length > 0) || promptIsTrivial;
        setDisableAutoDraft(shouldSuppress);
        setPromptWasTrivial(promptIsTrivial);

        const resolvedPrompt = urlPrompt || ctx.draftPrompt || stored?.draftPrompt || undefined;
        setDraftPrompt(resolvedPrompt || undefined);

        const resolvedTitle = urlTitle || ctx.draftTitle || stored?.title || 'Untitled Draft';
        setDocumentTitle(resolvedTitle);
        // §1.1: URL param > hash/memory context > stored session (recovery).
        setDraftDocumentType(urlDocumentType || ctx.documentType || stored?.draftDocumentType || undefined);

        // FIX 5a: matterId — read from hash context → memory → localStorage
        const mId = ctx.matterId || hashCtx.matterId || stored?.matterId || undefined;
        setResolvedMatterId(mId);

        // V4 (V-DOC-4): the documentId when this session edits an existing
        // vault document (draft:doc:<id> sessions from DocumentList/Detail).
        setResolvedDocumentId(ctx.documentId || stored?.documentId || undefined);

        // FIX 5b: citations — read from hash context → memory → localStorage
        const cites = ctx.citations || hashCtx.citations || stored?.citations || undefined;
        setResolvedCitations(cites);
        setResolvedDraftBundle(stored?.draftBundle || undefined);
    }, [location.state, location.search, currentHistoryEntry, firmId]);

    // ─── Register with the tab manager (desktop only) ────────────────────
    // This lets ALOA's "Open Item" button focus this tab instead of spawning
    // a duplicate. On mobile it's a no-op.
    useEffect(() => {
        if (!sessionKey) return;
        const cleanup = registerDraftTab({
            key: sessionKey,
            title: documentTitle,
        });
        return cleanup;
    }, [sessionKey, documentTitle]);

    // ─── RESOURCE-CONTROL ROUND (2026-12-27): debounced persistence ────────
    // persistDraft used to JSON.stringify the ENTIRE document on every TipTap
    // transaction (per keystroke on large packets) — quota churn + editor
    // jank. Now: leading write immediately (first change always lands), then
    // a trailing write after 400ms of quiet; flush on unmount + on
    // visibilitychange/blur (tab switch / app background must never lose the
    // tail of a draft).
    const pendingPersistRef = useRef<{ content: string; title: string; prompt?: string } | null>(null);
    const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const persistDraftNow = (content: string, title: string, prompt?: string) => {
        if (!firmId || !sessionKey) return;
        saveDraftSession(firmId, sessionKey, {
            title,
            content,
            draftPrompt: prompt,
            matterId: resolvedMatterId,  // FIX 5a: now always available
            citations: resolvedCitations, // FIX 5b: now persisted
            updatedAt: new Date().toISOString(),
            savedAt: Date.now(),
        });
    };

    const persistDraft = (content: string, title: string, prompt?: string) => {
        if (!firmId || !sessionKey) return;
        const hasPending = !!persistTimerRef.current;
        pendingPersistRef.current = { content, title, prompt };
        if (!hasPending) {
            // Leading write: the FIRST transaction persists immediately, so an
            // editor killed moments later still has the change on disk.
            persistDraftNow(content, title, prompt);
            persistTimerRef.current = setTimeout(() => {
                persistTimerRef.current = null;
                const pending = pendingPersistRef.current;
                pendingPersistRef.current = null;
                if (pending) persistDraftNow(pending.content, pending.title, pending.prompt);
            }, 400);
        }
    };

    const flushPersistedDraft = () => {
        if (persistTimerRef.current) {
            clearTimeout(persistTimerRef.current);
            persistTimerRef.current = null;
        }
        const pending = pendingPersistRef.current;
        pendingPersistRef.current = null;
        if (pending) persistDraftNow(pending.content, pending.title, pending.prompt);
    };

    useEffect(() => {
        const onHidden = () => { if (document.visibilityState === 'hidden') flushPersistedDraft(); };
        document.addEventListener('visibilitychange', onHidden);
        window.addEventListener('blur', flushPersistedDraft);
        return () => {
            document.removeEventListener('visibilitychange', onHidden);
            window.removeEventListener('blur', flushPersistedDraft);
            // Unmount flush: switching DraftPro tabs must never lose edits.
            flushPersistedDraft();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ─── Dynamic tab title ──────────────────────────────────────────────
    // Sets the browser tab title to "DraftPro — <draft name>" so users can
    // identify their draft tabs at a glance. Restores the original title
    // when the component unmounts.
    useEffect(() => {
        const previousTitle = document.title;
        // Derive a short draft name from the title:
        // "Tenancy Agreement - Lagos Property" → "Tenancy Agreement"
        const shortName = documentTitle
            .replace(/^Draft\s+/i, '')
            .replace(/\s*[-–—]\s*.*$/, '') // strip anything after a dash
            .trim()
            || 'Untitled';
        document.title = `DraftPro — ${shortName}`;
        return () => { document.title = previousTitle; };
    }, [documentTitle]);

    // V4 (V-DOC-4): reliable-commit orchestration.
    //
    // The pre-V4 flow opened the newDocument modal and IMMEDIATELY cleared
    // the draft session + set isSaved=true — before the user had even seen
    // the form. Cancelling the form (or a failed commit) then destroyed the
    // recovery path: the session was gone, the editor claimed "saved",
    // and a refresh lost the work.
    //
    // Now: handleSave only OPENS the form (no clear, no "saved" claim).
    // The form calls ctx.onDraftCommitted after the vault write succeeds ->
    // the draft session is cleared, isSaved flips, the editor's SaveControl
    // resolves, and an armed close-after-save fires. ctx.onDraftCancelled
    // (the X button) keeps the draft session intact so refresh/navigation
    // recovery still works; ctx.onDraftSaveError does the same for a
    // failed commit.
    const resolveSaveCommitted = () => {
        lastSaveCommittedRef.current = true;
        if (firmId && sessionKey) clearDraftSession(firmId, sessionKey);
        setIsSaved(true);
        pendingSaveCtlRef.current?.onCommitted?.();
        pendingSaveCtlRef.current = null;
    };

    const resolveSaveCancelled = (reason: 'user' | 'error') => {
        lastSaveCommittedRef.current = false;
        setIsSaved(false);
        pendingSaveCtlRef.current?.onCancelled?.();
        pendingSaveCtlRef.current = null;
        void reason; // both paths keep the draft session; the form surfaces the error itself
    };

    const handleSave = (content: string, ctl?: SaveControl) => {
        pendingSaveCtlRef.current = ctl ?? null;
        lastSaveCommittedRef.current = false;
        const litigationKeywords = [
            'suit', 'motion', 'affidavit', 'brief', 'pleading',
            'origination', 'summons', 'petition', 'notice of appeal',
        ];
        const isPotentialCourtProcess = litigationKeywords.some(kw =>
            documentTitle.toLowerCase().includes(kw)
        );

        // ─── Convert HTML to clean plain text ────────────────────────
        // The DocumentForm shows content in a <textarea>. If we pass raw
        // HTML, the user sees <p>, <strong>, <span> tags — "weird text".
        // Convert to clean plain text that preserves line breaks and
        // structure but strips all HTML tags.
        const cleanText = htmlToPlainText(content);

        openModal('newDocument', null, {
            draftTitle: documentTitle,
            draftContent: cleanText,
            matterId: resolvedMatterId,
            openedByAloa: false,
            isCourtProcess: isPotentialCourtProcess,
            // Also pass the original HTML so the document is stored with
            // full formatting (the form can use this for the actual save)
            draftHtml: content,
            // V4 (V-DOC-4): editing an existing vault document updates THAT
            // record (versioned) instead of creating a duplicate.
            documentId: resolvedDocumentId,
            // V4 (V-DOC-4): the reliable-commit callbacks. The form invokes
            // them after the vault write settles — one way or the other.
            onDraftCommitted: resolveSaveCommitted,
            onDraftCancelled: () => resolveSaveCancelled('user'),
            onDraftSaveError: () => resolveSaveCancelled('error'),
        });
        // V4 (V-DOC-4): NO clearDraftSession and NO setIsSaved here — the
        // pre-V4 code did both the moment the dialog opened, so a cancelled
        // dialog destroyed the recovery session and the editor claimed
        // "saved" while nothing had been persisted. The commit callbacks
        // above are the only place that flips state.
    };

    /**
     * Close the DraftPro surface.
     * - In a DEDICATED tab (opened via window.open): close the tab. The
     *   draft session is already persisted to localStorage on every edit,
     *   so nothing is lost even without an explicit save.
     * - In-place (same tab as the app): go back to the previous view.
     */
    const handleClose = () => {
        try {
            // A tab opened by script can close itself; a user-created tab
            // cannot. Try window.close() first and fall back to navigation.
            const urlParams = new URLSearchParams(window.location.search);
            const inDedicatedTab =
                !!urlParams.get('draftKey') &&
                ((window.opener !== null && window.opener !== undefined) ||
                    !!(window.name && window.name.startsWith('draftpro-')));
            if (inDedicatedTab) {
                window.close();
                // window.close() is asynchronous and silently fails for
                // non-script tabs — if we're still here shortly after,
                // navigate to the app home instead of leaving the user
                // stranded on a dead editor.
                window.setTimeout(() => {
                    if (!document.hidden) window.location.href = '/';
                }, 180);
                return;
            }
        } catch { /* fall through to goBack */ }
        goBack();
    };

    /** "Save & Close" — trigger the vault save flow (opens the newDocument
     * modal) and arm the auto-close. The effect below closes the editor as
     * soon as that modal is dismissed, so the user lands back in the app
     * (or the tab closes) exactly when the save flow is finished. */
    const handleSaveForClose = (content: string, ctl?: SaveControl) => {
        setCloseAfterSave(true);
        lastSaveCommittedRef.current = false;
        handleSave(content, ctl);
    };

    // Consume the armed close when the save-to-vault modal finishes. We
    // track the PREVIOUS modal value so we only fire on a genuine
    // newDocument → null transition (not on unrelated renders).
    useEffect(() => {
        const wasNewDocumentModal = prevModalRef.current === 'newDocument';
        prevModalRef.current = activeModal ?? null;
        if (closeAfterSave && wasNewDocumentModal && activeModal == null) {
            setCloseAfterSave(false);
            // V4: only close on a COMMITTED save. A cancelled form cancels
            // the armed close — the pre-V4 code closed the editor even when
            // the user cancelled, abandoning the unsaved work in a closed tab.
            if (lastSaveCommittedRef.current) {
                // Slight delay lets the modal's own close animation/toasts settle.
                window.setTimeout(() => handleClose(), 120);
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeModal, closeAfterSave]);

    /**
     * Convert HTML to clean plain text — preserves line breaks, lists,
     * and headings, but strips all HTML tags. The result is readable
     * text (not "<p>Hello</p>" but "Hello").
     */
    const htmlToPlainText = (html: string): string => {
        const temp = document.createElement('div');
        temp.innerHTML = html;
        // Replace block elements with newlines
        temp.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, li, tr, br').forEach(el => {
            el.appendChild(document.createTextNode('\n'));
        });
        // Get text content
        let text = temp.textContent || '';
        // Clean up extra whitespace
        text = text.replace(/\n{3,}/g, '\n\n').trim();
        return text;
    };

    return (
        // h-full: fills App shell without creating its own h-screen overflow
        <div className="flex flex-col h-full overflow-hidden">

            {/* ── Editor (takes all remaining height) ── */}
            <div className="flex-1 overflow-hidden">
                {/* MULTI-TAB WORKSPACE (2026-12-27): the editor instance is
                    keyed PER DRAFT SESSION. Switching workspace tabs remounts
                    a fresh editor for that document — independent content,
                    undo history, review state and view preferences per tab,
                    no cross-document bleed from the shared-instance sync
                    heuristics (the old single instance could refuse to load a
                    shorter document over a longer one). Content, cursor,
                    scroll and save status travel per tab: content persists
                    continuously to the draft session, the view state via
                    utils/draftTabUiState, and the amber dot survives the
                    switch (the dirty flag is keyed per tab and no longer
                    cleared on instance unmount). */}
                <DraftProEditor
                    key={sessionKey || 'editor-root'}
                    initialContent={initialContent}
                    draftPrompt={draftPrompt}
                    draftDocumentType={draftDocumentType}
                    autoStartDrafting={!disableAutoDraft}
                    onSave={handleSave}
                    title={documentTitle}
                    draftSessionKey={sessionKey || undefined}
                    promptWasTrivial={promptWasTrivial}
                    onTitleChange={(t) => {
                        setDocumentTitle(t);
                        persistDraft(initialContent, t, draftPrompt);
                    }}
                    onContentChange={(html) => persistDraft(html, documentTitle, draftPrompt)}
                    disableAloaAutoOpen={disableAutoDraft || !currentHistoryEntry?.context?.autoStartDrafting}
                    onBack={goBack}
                    onClose={handleClose}
                    onSaveAndClose={handleSaveForClose}
                    linkedMatterId={resolvedMatterId}
                    citations={resolvedCitations ? { citations: resolvedCitations } : undefined}
                    draftBundle={resolvedDraftBundle || null}
                />
            </div>
        </div>
    );
};
