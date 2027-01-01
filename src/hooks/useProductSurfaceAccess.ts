/**
 * useProductSurfaceAccess — the client consumer of the AUTHORITATIVE
 * server-side product-access verdict (product-scoped PWA round, Phase 5,
 * 2026-12-22).
 *
 * The server function (api.sessions.resolveProductSurfaceAccess) resolves
 * the bearer session → user → firm → canonical product → trial-aware plan
 * → Sentry entitlement. NOTHING here is decided client-side while the
 * server is reachable: the hook only classifies the server's answer into
 * the states the gate renders.
 *
 * Reactivity: the query reads the session's user row and firm row, so a
 * firm switch (user.firmId changes) or an entitlement change re-runs it —
 * the "revalidate after firm switching" requirement needs no extra wiring.
 * One reactive query per session — never a per-render network call.
 *
 * OFFLINE CONTINUITY (the honest part): while the device is offline the
 * verdict cannot be re-fetched. The hook keeps the LAST RESOLVED verdict
 * for this bearer + surface in the surface-scoped auth namespace (authStorage
 * scopedAuthKey — the same namespace isolation as the session itself) and
 * serves it while pending offline. Semantics:
 *   - the cache never grants MORE than the last server verdict granted —
 *     a session the server rejected stays rejected offline;
 *   - the cache is keyed to the bearer (suffix match) and the attempted
 *     surface — a different login or a different installation never
 *     inherits it;
 *   - ONLINE, the cache is ignored: the live server verdict always wins
 *     ("a stale cached entitlement must never grant access when the server
 *     is available to reject it");
 *   - no cached verdict + offline + a cached user record → the gate falls
 *     back to the OFFLINE-CACHED USER's product (the same record the boot
 *     grace serves, whose surface consistency the authStorage migration
 *     already checked). This is the existing offline-access rule — degraded
 *     access, re-asserted by the server on reconnect.
 */
import { useEffect, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../contexts/AuthContext';
import { normalizeFirmProduct } from '../config/productSurfaces';
import { scopedAuthKey, AUTH_SURFACE } from '../utils/authStorage';
import type { SurfaceId } from '../config/productSurfaces';

/** How long an ONLINE session may wait for the verdict before the gate
 *  shows the safe retry state (transient pending never grants access). */
export const VERDICT_PENDING_GRACE_MS = 8000;

/** How long an OFFLINE boot with NO cached verdict and NO cached user may
 *  hold the gate before it escalates to the retry screen (recovery round,
 *  2026-12-27). Previously the offline pending state had NO timeout: a cold
 *  offline boot without any cache rendered "Verifying your workspace…"
 *  forever — the splash/hold dead-end the founder reported — with no retry
 *  affordance until connectivity returned. The escalation is honest: it
 *  never grants access, it offers "Try again" (reload) and the verdict
 *  resolves itself the moment the connection is back. */
export const OFFLINE_PENDING_GRACE_MS = 12_000;

const VERDICT_CACHE_BASE_KEY = 'practicepro_surface_verdict';

/** The offline-continuity cache is SURFACE-SCOPED (the semantics the cache
 *  always documented): each attempted surface keeps its own slot, so a
 *  gate resolving 'sentry' (e.g. the 2026-12-24 launcher card wiring) can
 *  never evict the workspace surface's cached verdict and vice-versa. */
function verdictCacheKey(surface: SurfaceId | 'practicepro'): string {
    return scopedAuthKey(`${VERDICT_CACHE_BASE_KEY}_${surface}`);
}

/** The verdict kinds the cache can hold (mirrors the gate's outcomes). */
export type CachedVerdictKind = 'granted' | 'mismatch' | 'invalid' | 'unresolved' | 'sentry_required';

interface CachedVerdict {
    /** Bearer suffix — binds the cache to the exact login session. */
    t: string;
    /** Attempted surface the verdict was resolved against. */
    s: SurfaceId | 'practicepro';
    k: CachedVerdictKind;
    /** Server-verified firm product ('' when unresolved). */
    p: string;
    /** Resolved-at epoch ms (informational). */
    at: number;
}

function readCachedVerdict(bearer: string | null, surface: SurfaceId | 'practicepro'): CachedVerdict | null {
    try {
        if (typeof window === 'undefined' || !bearer) return null;
        const raw = window.localStorage.getItem(verdictCacheKey(surface));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CachedVerdict;
        if (!parsed || parsed.t !== bearer.slice(-8)) return null;
        if (parsed.s !== surface) return null;
        return parsed;
    } catch {
        return null;
    }
}

function writeCachedVerdict(bearer: string | null, surface: SurfaceId | 'practicepro', kind: CachedVerdictKind, product: string | null): void {
    try {
        if (typeof window === 'undefined' || !bearer) return;
        const record: CachedVerdict = {
            t: bearer.slice(-8),
            s: surface,
            k: kind,
            p: product ?? '',
            at: Date.now(),
        };
        window.localStorage.setItem(verdictCacheKey(surface), JSON.stringify(record));
    } catch {
        /* best-effort — the cache is an offline continuity aid only */
    }
}

export function clearCachedSurfaceVerdict(): void {
    try {
        if (typeof window === 'undefined') return;
        // Clear every surface slot (the cache is surface-scoped).
        const prefixes = [`${VERDICT_CACHE_BASE_KEY}_`, VERDICT_CACHE_BASE_KEY];
        const doomed: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
            const k = window.localStorage.key(i);
            if (k && prefixes.some((p) => k.includes(p))) doomed.push(k);
        }
        doomed.forEach((k) => window.localStorage.removeItem(k));
    } catch { /* non-critical */ }
}

export type ProductSurfaceVerdict =
    /** No verdict yet — offline (without a cached verdict), or in flight. */
    | { state: 'pending'; offline: boolean }
    /**
     * A bearer-LESS session (the DEV demo user; the pre-R17 retirement
     * window of a legacy email-only session). There is no bearer to
     * resolve a verdict WITH — the R17 boot gate owns retiring those
     * sessions, and holding here would freeze the demo/dev flow forever.
     * The gate renders the workspace and the existing gates keep ruling.
     */
    | { state: 'legacy' }
    /** The server rejected the session (null verdict). */
    | { state: 'invalid' }
    /** Verified login but no usable workspace identity (pending/unverified/no role). */
    | { state: 'not_admissible'; reason: string }
    /** Full verdict resolved — the gate compares it with the surface. */
    | {
          state: 'resolved';
          role: string;
          firmId: string | null;
          firmName: string | null;
          /** Canonical server-verified firm product (null = no firm row). */
          product: 'vega' | 'atrium' | 'unified' | 'sentry' | null;
          plan: string;
          isOnTrial: boolean;
          sentry: { entitled: boolean; reason: string } | null;
          /** True when this verdict came from the offline continuity cache. */
          offlineCache: boolean;
      }
    /** The server is reachable but the verdict threw (service failure). */
    | { state: 'unavailable' };

export function useProductSurfaceAccess(surface: SurfaceId | 'practicepro'): ProductSurfaceVerdict {
    // The verdict rides the VALIDATED bearer (the same token every guarded
    // call uses). Without a bearer there is nothing server-side to resolve;
    // the R17 boot gate retires bearer-less sessions before the workspace.
    const { bearerToken, currentUser } = useAuth();
    // STAGE 1 (Offline-First Transformation, 2026-12-30): true when the auth
    // layer is serving the OFFLINE-CACHED user (boot grace elapsed, no server
    // data). The verdict logic below then applies the offline rules even if
    // the device reports online — a "connected but dead" network used to
    // escalate to 'unavailable' and lock the cached workspace behind
    // "Couldn't verify access". Clears the moment real server data arrives.
    const offlineCacheServed = !!(currentUser as any)?.isOfflineCache;
    const [pendingTooLong, setPendingTooLong] = useState(false);
    const [offlinePendingTooLong, setOfflinePendingTooLong] = useState(false);

    // Reactive connectivity (recovery round, 2026-12-27): the offline branch
    // used to read navigator.onLine once per render, so a reconnect while the
    // gate was held was invisible until an unrelated re-render. Mirroring the
    // browser's online/offline events makes the hook re-evaluate the moment
    // connectivity changes.
    const [online, setOnline] = useState(
        typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    );
    useEffect(() => {
        const up = () => setOnline(true);
        const down = () => setOnline(false);
        window.addEventListener('online', up);
        window.addEventListener('offline', down);
        return () => {
            window.removeEventListener('online', up);
            window.removeEventListener('offline', down);
        };
    }, []);

    const shouldResolve = !!bearerToken;
    const access = useQuery(
        api.sessions.resolveProductSurfaceAccess,
        shouldResolve ? { token: bearerToken as string } : 'skip',
    );

    // Escalate a stuck online pending to 'unavailable' (never a silent
    // grant). Reset when the verdict lands or the session changes.
    useEffect(() => {
        if (access !== undefined || !shouldResolve) {
            setPendingTooLong(false);
            return;
        }
        const offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || offlineCacheServed;
        if (offline) return; // offline pending is legitimate — the offline rules own it
        const timer = setTimeout(() => setPendingTooLong(true), VERDICT_PENDING_GRACE_MS);
        return () => clearTimeout(timer);
    }, [access, shouldResolve, bearerToken, offlineCacheServed]);

    // Escalate a stuck OFFLINE pending that has nothing to serve from cache
    // (recovery round, 2026-12-27). The cache paths below are synchronous —
    // mirror their check here so the timer only runs when the render path
    // would otherwise hold forever.
    useEffect(() => {
        if (access !== undefined || !shouldResolve || online) {
            setOfflinePendingTooLong(false);
            return;
        }
        const cached = readCachedVerdict(bearerToken, surface);
        if (cached) {
            setOfflinePendingTooLong(false);
            return;
        }
        try {
            const raw = window.localStorage.getItem(scopedAuthKey('practicepro_cached_user'));
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && normalizeFirmProduct(parsed?.user?.product ?? null)) {
                setOfflinePendingTooLong(false);
                return;
            }
        } catch { /* fall through — nothing resolvable offline */ }
        const timer = setTimeout(() => setOfflinePendingTooLong(true), OFFLINE_PENDING_GRACE_MS);
        return () => clearTimeout(timer);
    }, [access, shouldResolve, online, bearerToken, surface]);

    // Persist every LIVE verdict for offline continuity.
    useEffect(() => {
        if (!access || typeof access !== 'object') return;
        const v: any = access;
        if (v === null) {
            writeCachedVerdict(bearerToken, surface, 'invalid', null);
            return;
        }
        if (v.authenticated === false) {
            writeCachedVerdict(bearerToken, surface, 'unresolved', null);
            return;
        }
        const product = normalizeFirmProduct(v.productNormalized ?? v.product);
        const grantedSurface =
            product && surface !== 'practicepro'
                ? (product === 'unified'
                    ? surface === 'komplete'
                    : product === surface)
                : true;
        const kind: CachedVerdictKind =
            !product ? 'unresolved'
            : surface === 'sentry'
                ? (product === 'sentry' ? 'granted' : 'sentry_required')
            : grantedSurface ? 'granted' : 'mismatch';
        writeCachedVerdict(bearerToken, surface, kind, product);
    }, [access, bearerToken, surface]);

    // STAGE 1 (Offline-First Transformation, 2026-12-30): a "connected but dead"
    // network (the device reports online while every Convex query hangs) made
    // the auth layer engage its boot grace and serve the OFFLINE-CACHED user,
    // while THIS hook followed its online path: pending -> 'unavailable' after
    // 8s, locking the cached workspace behind "Couldn't verify access" on
    // every cold boot. When the auth layer serves the offline cache, the same
    // offline rules apply here (cached verdict -> the cached user's product,
    // role already demoted by the boot grace). The flag clears the moment real
    // server data arrives, so a live verdict always wins once Convex answers.
    const offline = !online || offlineCacheServed;

    // Offline continuity: a live-resolved verdict survives disconnects via
    // Convex's reactive cache; the localStorage cache covers cold offline
    // boots for THIS bearer + surface.
    if (offline) {
        const cached = readCachedVerdict(bearerToken, surface);
        if (cached) {
            if (cached.k === 'invalid') return { state: 'invalid' };
            if (cached.k === 'unresolved') return { state: 'not_admissible', reason: 'offline_unresolved' };
            if (cached.k === 'sentry_required') {
                return {
                    state: 'resolved',
                    role: '',
                    firmId: null,
                    firmName: null,
                    product: normalizeFirmProduct(cached.p),
                    plan: '',
                    isOnTrial: false,
                    sentry: { entitled: false, reason: 'offline_cache' },
                    offlineCache: true,
                };
            }
            // granted / mismatch — the gate re-applies the matrix against
            // the cached product (a different surface marker on the same
            // bearer still fails a mismatch, exactly as online).
            return {
                state: 'resolved',
                role: '',
                firmId: null,
                firmName: null,
                product: normalizeFirmProduct(cached.p),
                plan: '',
                isOnTrial: false,
                sentry: cached.p === 'sentry' ? { entitled: true, reason: 'offline_cache' } : null,
                offlineCache: true,
            };
        }
        // No cached verdict: fall back to the OFFLINE-CACHED USER's product
        // (the boot-grace record — the existing offline rule). Its surface
        // consistency was already enforced by the authStorage migration;
        // the server re-asserts the moment connectivity returns.
        try {
            const raw = window.localStorage.getItem(scopedAuthKey('practicepro_cached_user'));
            const parsed = raw ? JSON.parse(raw) : null;
            const product = normalizeFirmProduct(parsed?.user?.product ?? null);
            if (parsed && product) {
                return {
                    state: 'resolved',
                    role: String(parsed?.user?.role || ''),
                    firmId: parsed?.user?.firmId ?? null,
                    firmName: null,
                    product,
                    plan: '',
                    isOnTrial: false,
                    sentry: product === 'sentry' ? { entitled: true, reason: 'offline_cache_user' } : null,
                    offlineCache: true,
                };
            }
        } catch { /* fall through to pending */ }
        // Recovery round (2026-12-27): a cold offline boot with no cached
        // verdict and no cached user must not hold the gate forever. After
        // the grace period it escalates to 'unavailable' — the gate renders
        // its "Try again" screen, and the reactive query resolves the
        // verdict on its own the moment connectivity returns.
        if (offlinePendingTooLong) return { state: 'unavailable' };
        return { state: 'pending', offline: true };
    }

    if (!shouldResolve) {
        // Bearer-less sessions are the R17 boot gate's jurisdiction (it
        // retires them to the login screen when online). Holding here
        // would freeze the DEV demo user (which intentionally has no
        // bearer) and the retirement window — hand through instead.
        return { state: 'legacy' };
    }
    if (access === undefined) {
        if (pendingTooLong) return { state: 'unavailable' };
        return { state: 'pending', offline: false };
    }
    if (access === null) return { state: 'invalid' };
    const verdict: any = access;
    if (!verdict.authenticated) {
        return { state: 'not_admissible', reason: String(verdict.reason || 'unverified') };
    }
    // Normalize through the SAME tested alias map the config uses (the
    // server already sent productNormalized — this is a defensive re-map,
    // never a client-side product decision).
    const product = normalizeFirmProduct(verdict.productNormalized ?? verdict.product);
    return {
        state: 'resolved',
        role: String(verdict.role || ''),
        firmId: verdict.firmId ?? null,
        firmName: verdict.firmName ?? null,
        product,
        plan: String(verdict.plan || 'Core'),
        isOnTrial: !!verdict.isOnTrial,
        sentry: verdict.sentry
            ? { entitled: !!verdict.sentry.entitled, reason: String(verdict.sentry.reason || '') }
            : null,
        offlineCache: false,
    };
}

/** The window's auth-storage surface — surfaced for gate wiring. */
export function authWindowSurface(): SurfaceId | 'practicepro' | null {
    return AUTH_SURFACE;
}
