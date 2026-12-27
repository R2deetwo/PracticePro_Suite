/**
 * offlineBoot — shared helpers for the offline-first APK experience (Task 62).
 *
 * WHY THIS EXISTS
 * The APKs were reported as "not opening without internet". The app already
 * had an offline path (cached user + cached appState in localStorage), but it
 * only engaged when `navigator.onLine === false`. That flag reflects network
 * INTERFACES, not reachability — on an exhausted data plan or a dead cell
 * zone the Android WebView still reports "online" while every Convex query
 * hangs forever. In that state the auth layer ran its full 20s → retry → 15s
 * safety chain, WIPED the session, and bounced the user to the login screen.
 * Result: ~35 seconds of splash, then a login page they couldn't use —
 * indistinguishable from "the app does not open".
 *
 * THE FIX (three layers, all in this module's callers):
 *   1. AuthContext — BOOT GRACE: if the server hasn't produced user data
 *      within `bootGraceMs()` AND a cached user exists for this session,
 *      engage the offline cache and KEEP the session (never wipe).
 *   2. DataProvider — when the auth layer is serving the offline cache
 *      (`currentUser.isOfflineCache === true`), hydrate appState from the
 *      cached snapshot instead of waiting for queries that will never land.
 *   3. DataProvider write path — generic CRUD (addItem/updateItem/deleteItem,
 *      which is also how notes and notebooks save) is queued to the existing
 *      offline mutation queue with optimistic UI, and every state change is
 *      written through to the cache so offline edits survive app restarts.
 *
 * SECURITY (unchanged from the original inline implementation)
 * The cached user object is NEVER trusted for privileged access: Admin and
 * Founder roles are demoted to Lawyer in `buildOfflineFallbackUser`, and the
 * server-side session validation still retires dead bearers the moment
 * connectivity returns.
 */

import { isNativePlatform } from './capacitor';
import { cachedUserStorageKey } from './authStorage';
// Durable snapshot layer (IndexedDB) — see the DURABLE section below.
import { putSnapshot, getSnapshot, localDatabaseBackend } from '../services/offline/localDatabase';
import { OFFLINE_ACCESS_MAX_AGE_MS } from '../services/offline/syncPolicy';

// ─── Boot grace ────────────────────────────────────────────────────────────
// How long we hold the splash for the server before engaging the offline
// cache on "connected but dead" networks. Native gets the shorter window:
// the APK experience is the priority, and Convex answers in well under a
// second on any working connection.
export const BOOT_GRACE_MS_NATIVE = 8000;
export const BOOT_GRACE_MS_WEB = 14000;

export function bootGraceMs(): number {
    return isNativePlatform() ? BOOT_GRACE_MS_NATIVE : BOOT_GRACE_MS_WEB;
}

// ─── Storage keys (single source of truth) ─────────────────────────────────
export const CACHED_USER_KEY = cachedUserStorageKey();
export const CACHED_APPSTATE_KEY = 'practicepro_cached_appstate';

// ─── Cached user ───────────────────────────────────────────────────────────

export interface OfflineCachedUserRecord {
    token: string;
    user: any;
    cachedAt: number;
}

/**
 * Read and validate the cached-user record for a session token.
 * Returns null for: missing token, no cache, malformed JSON, or a token
 * mismatch (a different account's cache must never be served).
 */
export function readCachedUserRecord(token: string | null | undefined): OfflineCachedUserRecord | null {
    if (!token) return null;
    try {
        const raw = localStorage.getItem(CACHED_USER_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.token !== token || !parsed.user) return null;
        return parsed as OfflineCachedUserRecord;
    } catch {
        return null;
    }
}

/**
 * Build the fallback user object served while offline. Admin/Founder roles
 * are demoted to Lawyer — the cached role is never trusted for admin access
 * (the server re-asserts the real role the moment connectivity returns).
 * The result is flagged `isOfflineCache: true` so the rest of the app can
 * surface the offline state (banner, queue-aware saves).
 */
export function buildOfflineFallbackUser(token: string | null | undefined): any | null {
    const record = readCachedUserRecord(token);
    if (!record) return null;
    const cachedUser = { ...record.user };
    if (cachedUser.role === 'Admin' || cachedUser.role === 'Founder') {
        cachedUser.role = 'Lawyer';
    }
    cachedUser.isOfflineCache = true;
    return cachedUser;
}

// ─── Cached appState ───────────────────────────────────────────────────────

export interface OfflineCachedAppState {
    firmId: string | null;
    state: any;
    cachedAt: number;
}

/**
 * Read and validate the cached appState snapshot for a firm.
 * Returns null unless the snapshot exists, parses, and belongs to the same
 * firm as the current user (a mismatched firm snapshot is never served).
 */
export function readCachedAppState(firmId: string | null | undefined): OfflineCachedAppState | null {
    if (!firmId) return null;
    try {
        const raw = localStorage.getItem(CACHED_APPSTATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.firmId !== firmId || !parsed.state) return null;
        return parsed as OfflineCachedAppState;
    } catch {
        return null;
    }
}

/**
 * Persist a snapshot of appState for offline boots. Large/volatile
 * collections are stripped to keep localStorage usage bounded — the same
 * policy the original inline DataProvider cache write used.
 *
 * STARTUP-SCALE GUARD (2026-12-27, white-screen/slow-boot round): the cache
 * previously serialized `documents` and `notePages` WITH their full content —
 * a substantial firm produced a multi-MB JSON string that (a) threw quota
 * errors that were silently swallowed (stale cache from then on) and (b)
 * forced a multi-megabyte JSON.parse on EVERY boot while the splash held.
 * Content is now truncated per record (metadata + a bounded preview) — the
 * durable IndexedDB snapshot (practicepro_local) still carries full content
 * for real offline work.
 */
const OFFLINE_PREVIEW_CHARS = 2_000;
const OFFLINE_MAX_CACHE_CHARS = 2_500_000; // hard ceiling; trim again if exceeded

function stripContentForCache(list: any, previewChars = OFFLINE_PREVIEW_CHARS): any {
    if (!Array.isArray(list)) return list;
    return list.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const out: any = { ...item };
        for (const field of ['content', 'body', 'html', 'text', 'bodyHtml', 'bodyText']) {
            const v = out[field];
            if (typeof v === 'string' && v.length > previewChars) {
                out[field] = v.slice(0, previewChars);
                out[fieldTruncatedFlag(field)] = true;
            }
        }
        return out;
    });
}

function fieldTruncatedFlag(field: string): string {
    return `${field}TruncatedOffline`;
}

export function writeAppStateCache(state: any, firmId: string | null | undefined): void {
    try {
        const toCache: any = { ...state };
        delete toCache.chatMessages;
        delete toCache.firmActivity;
        if (Array.isArray(toCache.documents)) toCache.documents = stripContentForCache(toCache.documents);
        if (Array.isArray(toCache.notePages)) toCache.notePages = stripContentForCache(toCache.notePages);
        const payload = JSON.stringify({
            firmId: firmId ?? null,
            state: toCache,
            cachedAt: Date.now(),
        });
        // Last-resort ceiling: if even the trimmed snapshot is oversized, drop
        // the document previews entirely rather than failing the write.
        let finalPayload = payload;
        if (finalPayload.length > OFFLINE_MAX_CACHE_CHARS) {
            toCache.documents = Array.isArray(toCache.documents)
                ? toCache.documents.map((d: any) => ({ ...d, content: '', contentTruncatedOffline: true }))
                : toCache.documents;
            finalPayload = JSON.stringify({ firmId: firmId ?? null, state: toCache, cachedAt: Date.now() });
        }
        localStorage.setItem(CACHED_APPSTATE_KEY, finalPayload);
    } catch {
        // localStorage might be full or unavailable — non-critical.
    }
}

// ─── Durable appState snapshot (IndexedDB) ─────────────────────────────────
// The localStorage snapshot above stays as the synchronous fallback, but it
// is NOT the durable foundation: it is a ~5MB store that throws
// QuotaExceededError on substantial firms and silently swallows the write.
// The durable copy lives in `practicepro_local` (localDatabase.ts) — same
// strip policy, real capacity, transactional writes. DataProvider writes
// BOTH (IDB authoritative, localStorage legacy fallback + instant sync
// reads); the offline hydration path prefers the FRESHER of the two.

/** Same volatile-collection strip policy as the localStorage snapshot. */
function stripVolatileCollections(state: any): any {
    const toCache = { ...state };
    delete (toCache as any).chatMessages;
    delete (toCache as any).firmActivity;
    return toCache;
}

/**
 * Write the appState snapshot to IndexedDB (durable). Fire-and-forget safe:
 * resolves on success, resolves (not rejects) on any failure — a failed
 * cache write must never break the save flow; the localStorage mirror and
 * the live Convex subscription are the sources of truth while online.
 */
export async function writeAppStateCacheDurable(state: any, firmId: string | null | undefined): Promise<void> {
    if (localDatabaseBackend() !== 'indexeddb') return;
    try {
        await putSnapshot({
            firmId: firmId ?? 'none',
            state: stripVolatileCollections(state) as Record<string, unknown>,
            cachedAt: Date.now(),
        });
    } catch {
        // Quota / private mode / interrupted upgrade — localStorage mirror
        // above remains; nothing here may throw into the caller.
    }
}

/**
 * Read the cached appState for a firm from the DURABLE store, falling back
 * to the localStorage snapshot. When both exist, the FRESHER copy wins —
 * localStorage can lag (quota failures) and IDB can lag (write in flight
 * when the app was killed); freshness is the only honest tiebreaker.
 * A snapshot belonging to a different firm is never served.
 */
export async function readCachedAppStateDurable(firmId: string | null | undefined): Promise<OfflineCachedAppState | null> {
    const local = readCachedAppState(firmId);
    try {
        if (localDatabaseBackend() === 'indexeddb') {
            const rec = await getSnapshot(firmId);
            if (rec && rec.firmId === (firmId ?? 'none') && rec.state) {
                const idbState: OfflineCachedAppState = { firmId: rec.firmId === 'none' ? null : rec.firmId, state: rec.state, cachedAt: rec.cachedAt };
                if (!local) return idbState;
                return (idbState.cachedAt >= local.cachedAt) ? idbState : local;
            }
        }
    } catch {
        // IDB read failed — the localStorage snapshot (if any) still serves.
    }
    return local;
}

/**
 * Offline-access freshness policy: how stale a data snapshot may be while
 * still being served on boot. The threshold lives in syncPolicy (14 days)
 * and is enforced as a NOTICE — expired snapshots boot into a read-only
 * "reconnect required" state rather than silently disappearing.
 */
export function isOfflineSnapshotStale(cachedAt: number | undefined | null, now: number = Date.now()): boolean {
    if (!cachedAt || cachedAt <= 0) return true;
    return now - cachedAt > OFFLINE_ACCESS_MAX_AGE_MS;
}
