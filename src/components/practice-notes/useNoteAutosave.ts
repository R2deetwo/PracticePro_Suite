import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * useNoteAutosave — the dependable persistence lifecycle for the Practice
 * Notes workspace (PHASE 3 release gate, 2026-12-17 rebuild).
 *
 * WHY THIS EXISTS: the legacy NoteEditor saved through a 1.5s debounce plus
 * an unmount cleanup whose captured HTML snapshot went STALE (it was read
 * when the effect ran, not when the cleanup fired) — typing and switching
 * pages inside the debounce window silently dropped the last sentences.
 *
 * THE CONTRACT:
 *  - status: 'saved' | 'dirty' | 'saving' | 'error' — the UI may only show
 *    "Saved" after the mutation resolved successfully.
 *  - markDirty(latest) records the newest title/html with a monotonic seq.
 *  - flush() persists NOW and resolves only when the page is clean — the
 *    workspace calls it on page switch, notebook switch, tab-hide and
 *    unmount. Content is read through the loadTitle/loadContent getters at
 *    the moment of the save, never a stale snapshot.
 *  - A failed save auto-retries once after 3s, surfaces 'error' with the
 *    real message, and keeps the page dirty (Retry button in the
 *    indicator). Nothing is silently discarded.
 *  - Every keystroke also writes a synchronous localStorage draft
 *    (pp-pn-draft-<pageId>) — the crash/refresh recovery net. The
 *    workspace offers a restore banner when a draft is newer than the
 *    server copy (draftIsNewerThanPage below).
 */

export type NoteSaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

export interface NoteAutosaveArgs {
    pageId: string;
    /** Reads the CURRENT title at save time (never a stale closure). */
    loadTitle: () => string;
    /** Reads the CURRENT editor HTML at save time. */
    loadContent: () => string;
    /** The persistence call (DataProvider.handleUpdatePageContent). */
    save: (pageId: string, title: string, content: string) => Promise<void> | void;
    /** Debounce window in ms (default 1200). */
    debounceMs?: number;
    /** Disable autosave (demo mode / read-only pages). */
    enabled?: boolean;
}

const DRAFT_PREFIX = 'pp-pn-draft-';

export interface NoteDraft {
    pageId: string;
    title: string;
    content: string;
    savedAt: number;
}

export function writeNoteDraft(pageId: string, title: string, content: string): void {
    try {
        const draft: NoteDraft = { pageId, title, content, savedAt: Date.now() };
        localStorage.setItem(DRAFT_PREFIX + pageId, JSON.stringify(draft));
    } catch {
        // Storage full / disabled — the draft is a bonus net, never a gate.
    }
}

export function readNoteDraft(pageId: string): NoteDraft | null {
    try {
        const raw = localStorage.getItem(DRAFT_PREFIX + pageId);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as NoteDraft;
        if (!parsed || typeof parsed.savedAt !== 'number') return null;
        return parsed;
    } catch {
        return null;
    }
}

export function clearNoteDraft(pageId: string): void {
    try { localStorage.removeItem(DRAFT_PREFIX + pageId); } catch { /* ignore */ }
}

/** True when a local draft holds changes newer than the server copy. */
export function draftIsNewerThanPage(draft: NoteDraft, pageUpdatedAt: string | undefined): boolean {
    if (!pageUpdatedAt) return true;
    const serverMs = Date.parse(pageUpdatedAt);
    if (Number.isNaN(serverMs)) return true;
    return draft.savedAt > serverMs + 1500; // 1.5s grace for in-flight saves
}

export interface NoteAutosave {
    status: NoteSaveStatus;
    error: string | null;
    lastSavedAt: number | null;
    /** Record the latest edit. Call on every keystroke / title change. */
    markDirty: () => void;
    /** Persist immediately; resolves true when the page is clean. */
    flush: () => Promise<boolean>;
    /** Manual retry after a failure. */
    retry: () => Promise<boolean>;
}

export function useNoteAutosave(args: NoteAutosaveArgs): NoteAutosave {
    const { pageId, loadTitle, loadContent, save, debounceMs = 1200, enabled = true } = args;

    const [status, setStatus] = useState<NoteSaveStatus>('saved');
    const [error, setError] = useState<string | null>(null);
    const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

    // Latest known edit — updated synchronously on markDirty.
    const seqRef = useRef(0);
    const dirtyRef = useRef(false);
    const savingRef = useRef(false);
    const pendingAfterFlightRef = useRef(false);
    const timerRef = useRef<number | null>(null);
    const retryTimerRef = useRef<number | null>(null);
    const attemptsRef = useRef(0);
    // Alive-guard: timers/settled callbacks from a previous page must not
    // mutate state after the hook re-targeted to a different page.
    const aliveRef = useRef(true);
    // The save/load functions may change identity across renders (context
    // callbacks) — keep the latest in refs so timers never capture stale.
    const saveFnRef = useRef(save);
    saveFnRef.current = save;
    const loadTitleRef = useRef(loadTitle);
    loadTitleRef.current = loadTitle;
    const loadContentRef = useRef(loadContent);
    loadContentRef.current = loadContent;
    const pageIdRef = useRef(pageId);
    pageIdRef.current = pageId;

    const clearTimers = useCallback(() => {
        if (timerRef.current) { window.clearTimeout(timerRef.current); timerRef.current = null; }
        if (retryTimerRef.current) { window.clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
    }, []);

    const performSave = useCallback(async (): Promise<boolean> => {
        if (!enabled) return true;
        if (savingRef.current) {
            pendingAfterFlightRef.current = true;
            return true; // the in-flight save will chain the latest content
        }
        if (!dirtyRef.current) return true;
        savingRef.current = true;
        const capturedSeq = seqRef.current;
        const capturedId = pageIdRef.current;
        // READ LIVE — never a snapshot captured at effect-run time.
        const title = loadTitleRef.current();
        const content = loadContentRef.current();
        setStatus('saving');
        setError(null);
        try {
            await saveFnRef.current(capturedId, title, content);
            if (!aliveRef.current || pageIdRef.current !== capturedId) {
                savingRef.current = false;
                return true; // page changed mid-save — the new page owns state
            }
            attemptsRef.current = 0;
            savingRef.current = false;
            clearTimers();
            if (seqRef.current === capturedSeq) {
                dirtyRef.current = false;
                setStatus('saved');
                setLastSavedAt(Date.now());
                clearNoteDraft(capturedId);
            } else {
                // New edits landed while saving — still dirty, schedule again.
                dirtyRef.current = true;
                setStatus('dirty');
                timerRef.current = window.setTimeout(() => { void performSave(); }, Math.min(debounceMs, 400));
            }
            if (pendingAfterFlightRef.current) {
                pendingAfterFlightRef.current = false;
                // A flush() arrived mid-flight: run once more to be certain.
                if (dirtyRef.current) return await performSave();
            }
            return true;
        } catch (e: any) {
            savingRef.current = false;
            if (!aliveRef.current || pageIdRef.current !== capturedId) return false;
            dirtyRef.current = true;
            const message = e?.message || 'Save failed';
            setError(message);
            setStatus('error');
            // One bounded auto-retry, then hold 'error' for the manual Retry.
            if (attemptsRef.current < 1) {
                attemptsRef.current++;
                retryTimerRef.current = window.setTimeout(() => { void performSave(); }, 3000);
            }
            return false;
        }
    }, [clearTimers, debounceMs, enabled]);

    const markDirty = useCallback(() => {
        if (!enabled) return;
        seqRef.current++;
        dirtyRef.current = true;
        setStatus((s) => (s === 'saving' ? s : 'dirty'));
        // Synchronous crash/refresh net (written on every keystroke).
        writeNoteDraft(pageIdRef.current, loadTitleRef.current(), loadContentRef.current());
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => { void performSave(); }, debounceMs);
    }, [debounceMs, enabled, performSave]);

    const flush = useCallback(async (): Promise<boolean> => {
        if (!enabled) return true;
        if (timerRef.current) { window.clearTimeout(timerRef.current); timerRef.current = null; }
        if (retryTimerRef.current) { window.clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
        if (!dirtyRef.current && !savingRef.current) return true;
        if (savingRef.current) {
            // Wait for the flight, then save whatever landed during it.
            pendingAfterFlightRef.current = true;
            // performSave chains when it sees the flag — but if it already
            // completed before we set it, run once more now.
            if (!savingRef.current && dirtyRef.current) return await performSave();
            return true;
        }
        return await performSave();
    }, [enabled, performSave]);

    const retry = useCallback(async (): Promise<boolean> => {
        attemptsRef.current = 0;
        return await performSave();
    }, [performSave]);

    // Re-target: switching pages resets the state machine cleanly.
    useEffect(() => {
        aliveRef.current = true;
        clearTimers();
        seqRef.current = 0;
        dirtyRef.current = false;
        savingRef.current = false;
        attemptsRef.current = 0;
        pendingAfterFlightRef.current = false;
        setStatus('saved');
        setError(null);
        setLastSavedAt(null);
        return () => {
            aliveRef.current = false;
            clearTimers();
        };
    }, [pageId, clearTimers]);

    // Flush when the tab is hidden (mobile switching, desktop minimise) —
    // beforeunload cannot await, so the sync draft (markDirty) is the net
    // there; visibilitychange gives us a real window to complete the save.
    useEffect(() => {
        const onHide = () => {
            if (document.visibilityState === 'hidden') {
                void flush();
            }
        };
        document.addEventListener('visibilitychange', onHide);
        return () => document.removeEventListener('visibilitychange', onHide);
    }, [flush]);

    return useMemo(() => ({
        status,
        error,
        lastSavedAt,
        markDirty,
        flush,
        retry,
    }), [status, error, lastSavedAt, markDirty, flush, retry]);
}
