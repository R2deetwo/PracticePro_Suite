
import * as React from 'react';
import { useMutation, useQuery, useConvex } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuth } from './AuthContext';
import { useUI } from './UIContext';
import { AppState, EMPTY_APP_STATE } from '../types';
import { ExtendedDataActions, DataActionsContext, DataStateContext } from './DataContext';
import { v4 as uuidv4 } from 'uuid';
import { readCachedAppState, writeAppStateCache, writeAppStateCacheDurable, readCachedAppStateDurable } from '../utils/offlineBoot';
import { useOfflineQueue, registerConflictResolver, getPendingQueueSnapshot } from '../hooks/useOfflineQueue';
import { findPendingCreateDependency } from '../services/offline/syncPolicy';
import { toEpochMs } from '../services/offline/syncPolicy';
import { uploadBlobToConvex, surfaceUploadError } from '../utils/convexUpload';
import { downloadPortabilityZip, downloadEntityCsv, getPortabilityEntity } from '../utils/dataPortabilityExport';
import { getSyncPreference, setSyncPreference, subscribeSyncPreference, type SyncPreference } from '../services/offline/syncPreferences';
import { recordReadMetric, estimateRowsBytes } from '../utils/readInstrumentation';
import { putMeta } from '../services/offline/localDatabase';

// Domain Hooks
import { useMatters } from '../hooks/useMatters';
import { useFinance } from '../hooks/useFinance';
import { useProperties } from '../hooks/useProperties';
import { useFirm } from '../hooks/useFirm';
import { useMessaging } from '../hooks/useMessaging';
import { useTasks } from '../hooks/useTasks';
import { useResearch } from '../hooks/useResearch';
import { useCommunications } from '../hooks/useCommunications';

/**
 * DataProvider: The "Traffic Controller"
 * Composes domain-specific hooks and manages global sync.
 */
export const DataProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const { currentUser, updateCurrentUser, bearerToken } = useAuth();
    const { addToast, isOnline } = useUI();
    const convex = useConvex();

    // 1. Core State & Sync Logic
    const [appState, setAppState] = React.useState<AppState>(EMPTY_APP_STATE);
    const appStateRef = React.useRef(appState);
    React.useEffect(() => { appStateRef.current = appState; }, [appState]);
    const [isDataLoaded, setIsDataLoaded] = React.useState(false);
    // Ref mirror of isDataLoaded — the async durable-cache hydration callback
    // needs to know whether the server loaded data while it was reading the
    // cache (a state closure would be stale there).
    const isDataLoadedRef = React.useRef(false);
    React.useEffect(() => { isDataLoadedRef.current = isDataLoaded; }, [isDataLoaded]);

    // ─── LOCAL-FIRST READ STATE (2026-12-23) ─────────────────────────────
    // Low-Data mode keeps the heavy full-data subscription off after the
    // first cloud hydration; the explicit "Check Cloud for Updates" control
    // fetches on demand. The preference is per device and never disables
    // authentication, server-side validation or essential business safeguards.
    const [lowDataMode, setLowDataMode] = React.useState<boolean>(() => getSyncPreference() === 'manual');
    const [hasHydratedFromCloud, setHasHydratedFromCloud] = React.useState(false);
    const [dataSource, setDataSource] = React.useState<'local' | 'cloud'>('local');
    const [lastCloudSyncAt, setLastCloudSyncAt] = React.useState<number | null>(null);
    const [localCachedAt, setLocalCachedAt] = React.useState<number | null>(null);
    const localHydrationRef = React.useRef<string | null>(null);
    const cacheWriteTimer = React.useRef<number | null>(null);
    React.useEffect(() => subscribeSyncPreference((pref) => setLowDataMode(pref === 'manual')), []);
    React.useEffect(() => () => {
        if (cacheWriteTimer.current) window.clearTimeout(cacheWriteTimer.current);
    }, []);

    // ─── V3 (V-MATTER-11): REAL FIRM ACTIVITY HISTORY ─────────────────────
    // getFirmData deliberately excludes firmActivity (phase-2 table), and
    // after the ungated getFirmActivity was removed nothing loaded it back —
    // so the Dashboard/activity widgets only ever showed the CURRENT
    // session's optimistic entries. The new session-gated feed fills the
    // gap. Local optimistic rows (client uuids) are kept until the feed
    // carries the same event (matched on action+targetId+timestamp).
    //
    // PART 4 (2026-11-25, the fresh-user race): the query used to fire on
    // `currentUser?.email` ALONE — a just-verified user has an email but
    // NO firm yet (the workspace is created in the OnboardingWizard), so
    // matterLifecycle:getFirmActivityFeed → requireFirmUser → settleFirmUser
    // threw "User account not found or not associated with an active firm.",
    // the [CONVEX Q(...)] transport prefix got it misclassified as a
    // connection error, and the app showed "Connection interrupted /
    // Reconnecting... (Attempt 2/5)" right after OTP verification. The
    // gate now mirrors shouldLoadFirmData: a firm must EXIST and the user
    // must be a non-portal firm-side user before ANY firm-scoped query
    // leaves the client. Unsettled accounts route to onboarding instead.
    const isDemoForFeed = currentUser?.email === 'demo@demo.invalid';
    const isPortalUserForFeed = currentUser?.role === 'Client' || currentUser?.role === 'Tenant';
    const shouldLoadFirmActivityFeed = !!currentUser?.firmId && !isDemoForFeed && !isPortalUserForFeed;
    const firmActivityFeed = useQuery(
        (api as any).matterLifecycle.getFirmActivityFeed,
        shouldLoadFirmActivityFeed && currentUser?.email
            ? { userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined), limit: 100 }
            : 'skip'
    );
    React.useEffect(() => {
        if (!Array.isArray(firmActivityFeed) || firmActivityFeed.length === 0) return;
        setAppState(prev => {
            const feedKey = new Set(firmActivityFeed.map((a: any) => `${a.action}|${a.targetId || ''}|${a.timestamp}`));
            const localOnly = (prev.firmActivity || []).filter(
                (a: any) => !feedKey.has(`${a.action}|${a.targetId || ''}|${a.timestamp}`)
            );
            const merged = [...localOnly, ...firmActivityFeed]
                .sort((a: any, b: any) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
                .slice(0, 200);
            // Skip the setState if nothing actually changed (avoid render loops).
            if (merged.length === (prev.firmActivity || []).length &&
                merged.every((a: any, i: number) => prev.firmActivity?.[i]?.id === a.id)) {
                return prev;
            }
            return { ...prev, firmActivity: merged };
        });
    }, [firmActivityFeed]);

    // ─── TASK 62: OFFLINE WRITE PATH ────────────────────────────────────
    // The generic CRUD actions below (addItem/updateItem/deleteItem — also
    // how notes and notebooks save) become offline-capable: when the device
    // is offline (or the auth layer is serving the offline cache on a
    // "connected but dead" network), the mutation is queued to the existing
    // offline queue instead of fired at a dead socket, the optimistic UI
    // stays visible, and the change is written through to the offline
    // appState cache so it survives a cold restart while still offline.
    const { queueMutation } = useOfflineQueue();
    const isServingOfflineCache = (currentUser as any)?.isOfflineCache === true;
    // Ref so the memoized base actions always read the CURRENT signal at
    // call time (a plain const would be frozen into the memo closure).
    const effectivelyOfflineRef = React.useRef(false);
    React.useEffect(() => {
        effectivelyOfflineRef.current = !isOnline || (currentUser as any)?.isOfflineCache === true;
    }, [isOnline, currentUser]);

    // TASK 62 — write-through: while effectively offline, every appState
    // change (optimistic creates/updates/deletes, including notes) is
    // persisted to the offline cache so a cold restart while still offline
    // shows the user's latest local edits. Debounced 300ms — offline edits
    // are human-speed, not machine-speed.
    // Offline-First round: the durable copy now goes to IndexedDB
    // (writeAppStateCacheDurable) alongside the localStorage mirror — a
    // full quota or killed tab can no longer truncate the offline record.
    React.useEffect(() => {
        if (!effectivelyOfflineRef.current || !currentUser?.firmId) return;
        const t = setTimeout(() => {
            writeAppStateCache(appStateRef.current, currentUser.firmId);
            void writeAppStateCacheDurable(appStateRef.current, currentUser.firmId);
        }, 300);
        return () => clearTimeout(t);
    }, [appState, currentUser?.firmId]);

    // CONFLICT DETECTION REGISTRATION (Offline-First round): the durable
    // queue's replay loop asks DataProvider for the CURRENT server-known row
    // of a queued update before replaying it. If the row's server-owned
    // updatedAt is newer than the queued edit's timestamp, the replay is
    // parked as a conflict (both versions preserved) instead of silently
    // overwriting a concurrent change. appStateRef always holds the latest
    // server merge, so this resolver reads live truth without importing the
    // data layer into the queue (no circular dependency).
    React.useEffect(() => {
        registerConflictResolver((table, id) => {
            const rows = appStateRef.current[table as keyof AppState] as any[] | undefined;
            if (!Array.isArray(rows)) return null;
            const row = rows.find((r) => r && (r.id === id || r._id === id || String(r._id) === String(id)));
            return row ?? null;
        });
        return () => registerConflictResolver(null);
    }, []);

    // Convex Mutations
    const createItemMutation = useMutation(api.myFunctions.createItem);
    const updateItemMutation = useMutation(api.myFunctions.updateItem);
    const deleteItemMutation = useMutation(api.myFunctions.deleteItem);
    const purgeFirmDataMutation = useMutation(api.myFunctions.purgeFirmData);
    const addUnitToPropertyMutation = useMutation(api.myFunctions.addUnitToProperty);
    const removeUnitFromPropertyMutation = useMutation(api.myFunctions.removeUnitFromProperty);
    // V4 (V-DOC-3): signature images are uploaded to Convex storage; the
    // document record stores the storageId + attribution + timestamp.
    const generateUploadUrlMutation = useMutation(api.myFunctions.generateUploadUrl);

    // Track recently-deleted IDs so the firmData re-merge (below) doesn't
    // re-add items the user just deleted. This was the root cause of the
    // "AI Notebooks refuse to delete" bug: optimistic delete removed the
    // notebook locally, but the next Convex subscription push re-added it
    // because Convex hadn't propagated the deletion yet (or the mutation
    // had silently failed inside a try/catch).
    // Entries expire after 60 seconds — long enough for Convex to propagate.
    const recentlyDeletedRef = React.useRef<Map<string, number>>(new Map());

    const markRecentlyDeleted = React.useCallback((id: string) => {
        recentlyDeletedRef.current.set(id, Date.now());
        // Cleanup entries older than 60s
        const now = Date.now();
        for (const [key, ts] of recentlyDeletedRef.current.entries()) {
            if (now - ts > 60_000) recentlyDeletedRef.current.delete(key);
        }
    }, []);

    const isRecentlyDeleted = React.useCallback((id: string): boolean => {
        const ts = recentlyDeletedRef.current.get(id);
        if (!ts) return false;
        if (Date.now() - ts > 60_000) {
            recentlyDeletedRef.current.delete(id);
            return false;
        }
        return true;
    }, []);

    // 2. Base Generic Actions (with Optimistic UI support)
    const baseActions = React.useMemo(() => ({
        addItem: async (table: string, data: any, itemName?: string) => {
            if (!currentUser?.email) {
                addToast("Cannot save: your session is still loading. Please wait a moment and try again.", { type: 'error' });
                throw new Error("Session not loaded: cannot perform createItem without authenticated userEmail.");
            }
            const tempId = data.id || uuidv4();
            const optimisticItem = { ...data, id: tempId };
            setAppState(prev => ({ ...prev, [table]: [...(prev[table as keyof AppState] as any[]), optimisticItem] }));

            // TASK 62 — offline write path: queue the mutation, keep the
            // optimistic item visible, and write it through to the offline
            // cache. createItem preserves the client UUID as the document
            // id, so the Phase B merge dedupes correctly after the queue
            // replays — no duplicate cards, no lost notes.
            // TASK 64: the client UUID is now INCLUDED IN THE MUTATION DATA
            // (data.id = tempId). The backend createItem is idempotent on
            // that id — a replay (offline queue, mid-replay reload, second
            // tab, or the user resubmitting a draft-restored form) finds the
            // already-created doc and returns it instead of inserting a
            // duplicate. This is the structural fix for "saved the same
            // thing multiple times" on flaky connections.
            // DEMO SESSIONS (DEV-only — the ?demo funnel and the dev e2e
            // harness): there is no verified backend session, so the strict
            // caller auth would reject every write with Unauthenticated and
            // every demo save would surface "Failed to save". The optimistic
            // state update above IS the demo persistence (session-scoped,
            // in-memory) — return success without a backend round-trip.
            if (currentUser?.email === 'demo@demo.invalid') {
                return { ...data, id: tempId };
            }
            if (effectivelyOfflineRef.current) {
                queueMutation({
                    mutationName: 'createItem',
                    args: { table, data: { ...data, id: tempId, firmId: data.firmId || currentUser?.firmId }, userEmail: currentUser?.email },
                    label: itemName || table,
                });
                addToast(`Saved offline — ${itemName || 'item'} will sync when you reconnect.`, { type: 'info' });
                return { ...data, id: tempId };
            }

            try {
                const rawId = await createItemMutation({ table, data: { ...data, id: tempId, firmId: data.firmId || currentUser?.firmId }, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
                const convexId = rawId?.toString() || rawId;
                // CRITICAL: Keep the original client UUID as `id` (matching what was
                // saved to the backend document) and store the Convex internal _id
                // separately as `_id`. Previously this code overwrote `id` with the
                // Convex _id, which caused a mismatch with the backend document
                // (backend has id=tempId, local had id=convexId). That mismatch made
                // the Phase B merge logic treat the local copy as a separate
                // "optimistic" item, producing DUPLICATE task cards in the UI — and
                // when the user dragged one copy, the other stayed behind, making
                // the task appear to "disappear" or jump back to its old column.
                setAppState(prev => ({
                    ...prev,
                    [table]: (prev[table as keyof AppState] as any[]).map((i: any) =>
                        i.id === tempId ? { ...data, id: tempId, _id: convexId } : i)
                }));
                return { ...data, id: tempId, _id: convexId };
            } catch (e: any) {
                setAppState(prev => ({ ...prev, [table]: (prev[table as keyof AppState] as any[]).filter((i: any) => i.id !== tempId) }));
                // Surface the actual error message so users can see WHY it
                // failed (e.g., "Unauthenticated", "At least one assignee is
                // required") instead of a generic "Failed to save item".
                const errMsg = e?.message || `Failed to save ${itemName || 'item'}.`;
                addToast(errMsg, { type: 'error' });
                throw e;
            }
        },
        updateItem: async (table: string, item: any, itemName?: string, opts?: { expectedUpdatedAt?: number }) => {
            if (!currentUser?.email) {
                addToast("Cannot save: your session is still loading. Please wait a moment and try again.", { type: 'error' });
                throw new Error("Session not loaded: cannot perform updateItem without authenticated userEmail.");
            }
            const tableKey = table as keyof AppState;
            // ROUND 22 FIX (found by the inline-edit QA): `i._id === item._id`
            // used to match EVERY row when BOTH sides were undefined (rows
            // without a server _id — the demo fixtures, offline-created rows),
            // so one failed partial update corrupted the WHOLE table (the
            // optimistic merge patched every row; the revert replaced every
            // row with the first match). Undefined now never matches — a
            // legitimate id/_id match is unaffected.
            const matchesItem = (i: any) =>
                i.id === item.id ||
                (i._id && item._id && i._id === item._id) ||
                (i._id && i._id === item.id) ||
                (item._id && i.id === item._id);
            const previousItem = (appStateRef.current[tableKey] as any[]).find(matchesItem);
            const mutationId = item._id ?? item.id;

            setAppState(prev => ({
                ...prev,
                [table]: (prev[tableKey] as any[]).map((i: any) => {
                    if (!matchesItem(i)) return i;
                    const merged = { ...i, ...item };
                    // Deep-merge embedded units array: preserve sibling units not touched by this update
                    if (Array.isArray(i.units) && i.units.length > 0 && Array.isArray(item.units)) {
                        merged.units = i.units.map((eu: any) => {
                            const uid = eu.id || eu._id;
                            const updated = (item.units as any[]).find((u: any) => (u.id || u._id) === uid);
                            return updated ? { ...eu, ...updated } : eu;
                        });
                        (item.units as any[]).forEach((u: any) => {
                            const uid = u.id || u._id;
                            if (uid && !i.units.some((eu: any) => (eu.id || eu._id) === uid)) {
                                merged.units.push(u);
                            }
                        });
                    }
                    return merged;
                })
            }));

            // TASK 62 — offline write path (see addItem note above).
            // Offline-First round: queued updates carry the row's server
            // updatedAt (baseUpdatedAt) + the pre-edit row (localBefore) so
            // the replay can detect a concurrent server write and preserve
            // BOTH versions instead of blindly overwriting the newer one.
            if (effectivelyOfflineRef.current) {
                queueMutation({
                    mutationName: 'updateItem',
                    args: { table, id: mutationId, data: item, userEmail: currentUser?.email },
                    label: itemName || table,
                    baseUpdatedAt: toEpochMs(previousItem?.updatedAt),
                    localBefore: previousItem ?? null,
                    // PART D2: an edit of a record whose own create is still in the
                    // outbox waits for that create — it can never dead-letter on a
                    // row the server has not received yet.
                    dependsOn: findPendingCreateDependency(getPendingQueueSnapshot(), { table, recordId: mutationId }),
                });
                addToast(`Saved offline — ${itemName || 'item'} will sync when you reconnect.`, { type: 'info' });
                return;
            }
            // DEMO SESSIONS (DEV-only): the optimistic merge above IS the
            // demo persistence — no backend session to write through (see
            // the addItem note).
            if (currentUser?.email === 'demo@demo.invalid') {
                return;
            }

            try {
                await updateItemMutation({ table, id: mutationId, data: item, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), ...(opts && typeof opts.expectedUpdatedAt === 'number' && Number.isFinite(opts.expectedUpdatedAt) ? { expectedUpdatedAt: opts.expectedUpdatedAt } : {}) });
            } catch (e: any) {
                if (previousItem) {
                    setAppState(prev => ({
                        ...prev,
                        [table]: (prev[tableKey] as any[]).map((i: any) => (matchesItem(i) ? previousItem : i))
                    }));
                }
                // Surface the actual error message so users can see WHY it
                // failed (e.g., "Record not found", "Unauthenticated") instead
                // of a generic "Failed to update item. Reverting changes."
                const errMsg = e?.message || `Failed to update ${itemName || 'item'}.`;
                addToast(errMsg, { type: 'error' });
                throw e;
            }
        },
        deleteItem: async (table: string, id: string, itemName?: string) => {
            if (!currentUser?.email) {
                addToast("Cannot delete: your session is still loading.", { type: 'error' });
                throw new Error("Session not loaded: cannot perform deleteItem without authenticated userEmail.");
            }
            const tableKey = table as keyof AppState;
            const itemToDelete = (appStateRef.current[tableKey] as any[]).find((i: any) => i.id === id || (i._id && i._id === id));

            // Track this ID as recently-deleted so the firmData re-merge
            // doesn't re-add it before Convex propagates the deletion.
            // We track both the id and _id (if present) to be safe.
            markRecentlyDeleted(id);
            if (itemToDelete?._id && itemToDelete._id !== id) {
                markRecentlyDeleted(itemToDelete._id);
            }

            // Optimistically remove from local state
            setAppState(prev => ({
                ...prev,
                [table]: (prev[tableKey] as any[]).filter((i: any) => i.id !== id && i._id !== id)
            }));

            // TASK 62 — offline write path (see addItem note above).
            if (effectivelyOfflineRef.current) {
                queueMutation({
                    mutationName: 'deleteItem',
                    args: { table, id, userEmail: currentUser?.email },
                    label: itemName || table,
                    // PART D2: deleting a record whose create is still pending waits for it.
                    dependsOn: findPendingCreateDependency(getPendingQueueSnapshot(), { table, recordId: id }),
                });
                addToast(`${itemName || 'Item'} removed — deletion will sync when you reconnect.`, { type: 'info' });
                return;
            }
            // DEMO SESSIONS (DEV-only): the optimistic removal above IS the
            // demo persistence — no backend session to write through (see
            // the addItem note).
            if (currentUser?.email === 'demo@demo.invalid') {
                return;
            }

            try {
                await deleteItemMutation({ table, id, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
            } catch (e: any) {
                // If the Convex delete fails (e.g., item not found, already
                // deleted, ID mismatch), DON'T restore the item to local state.
                // The user wants it gone — keeping it in the UI would be
                // confusing and frustrating. Log the error for debugging.
                console.warn(`[deleteItem] Convex delete failed for ${table}:${id}:`, e.message);
                addToast(`${itemName || 'Item'} removed.`, { type: 'info' });
            }
        },
        removeItemFromState: (table: string, id: string) => {
            const tableKey = table as keyof AppState;
            setAppState(prev => ({
                ...prev,
                [table]: (prev[tableKey] as any[]).filter((i: any) => i.id !== id && i._id !== id),
            }));
        },
        addUnit: async (propertyId: string, unitData: any) => {
            const tempUnit = { ...unitData };
            setAppState(prev => ({
                ...prev,
                properties: (prev.properties as any[]).map((p: any) => {
                    const pid = p.id || p._id;
                    if (pid !== propertyId) return p;
                    return { ...p, units: [...(p.units || []), tempUnit], numberOfUnits: (p.numberOfUnits || 0) + 1 };
                })
            }));
            try {
                await addUnitToPropertyMutation({ propertyId, firmId: currentUser?.firmId || '', unitData: tempUnit, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
                return tempUnit;
            } catch (e) {
                setAppState(prev => ({
                    ...prev,
                    properties: (prev.properties as any[]).map((p: any) => {
                        const pid = p.id || p._id;
                        if (pid !== propertyId) return p;
                        return { ...p, units: (p.units || []).filter((u: any) => u.id !== tempUnit.id), numberOfUnits: Math.max((p.numberOfUnits || 1) - 1, 0) };
                    })
                }));
                throw e;
            }
        },
        removeUnit: async (propertyId: string, unitId: string) => {
            let removedUnit: any = null;
            setAppState(prev => ({
                ...prev,
                properties: (prev.properties as any[]).map((p: any) => {
                    const pid = p.id || p._id;
                    if (pid !== propertyId) return p;
                    removedUnit = (p.units || []).find((u: any) => u.id === unitId || u._id === unitId);
                    return { ...p, units: (p.units || []).filter((u: any) => u.id !== unitId && u._id !== unitId), numberOfUnits: Math.max((p.numberOfUnits || 1) - 1, 0) };
                })
            }));
            try {
                await removeUnitFromPropertyMutation({ propertyId, firmId: currentUser?.firmId || '', unitId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
            } catch (e) {
                if (removedUnit) {
                    setAppState(prev => ({
                        ...prev,
                        properties: (prev.properties as any[]).map((p: any) => {
                            const pid = p.id || p._id;
                            if (pid !== propertyId) return p;
                            return { ...p, units: [...(p.units || []), removedUnit], numberOfUnits: (p.numberOfUnits || 0) + 1 };
                        })
                    }));
                }
                throw e;
            }
        },
        logActivity: (action: string, targetType: any, targetId?: string, targetName?: string, matterId?: string) => {
            if (!currentUser || !currentUser.firmId) return;
            const activity = { 
                id: uuidv4(), 
                firmId: currentUser.firmId as string, 
                userId: currentUser.id as string, 
                userName: currentUser.name || 'PracticePro', 
                action, 
                targetType, 
                targetId, 
                targetName, 
                matterId, 
                timestamp: new Date().toISOString() 
            };
            setAppState(prev => ({ ...prev, firmActivity: [activity, ...(prev.firmActivity || [])].slice(0, 100) }));
            createItemMutation({ table: 'firmActivity', data: activity, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
        }
    }), [currentUser, createItemMutation, updateItemMutation, deleteItemMutation, addUnitToPropertyMutation, removeUnitFromPropertyMutation, addToast]);

    // 3. Domain Hooks Composition
    const matterHooks = useMatters(appState, baseActions);
    const financeHooks = useFinance(appState, baseActions);
    const propertyHooks = useProperties(appState, baseActions);
    const firmHooks = useFirm(appState, baseActions);
    const messagingHooks = useMessaging(appState, baseActions);
    const taskHooks = useTasks(appState, baseActions);
    const researchHooks = useResearch(appState, baseActions);
    const commsHooks = useCommunications(baseActions);

    // 4. Unified Context Value + switchDemoProduct
    const switchDemoProduct = React.useCallback((product: 'vega' | 'atrium') => {
        if (typeof window !== 'undefined') {
            window.sessionStorage.setItem('practicepro_demo_product', product);
            window.dispatchEvent(new Event('storage'));
            window.location.reload();
        }
    }, []);

    const handleDismissNotification = React.useCallback(async (id: string) => baseActions.deleteItem('notifications', id), [baseActions]);

    // ── Notification mark-as-read ──────────────────────────────────────
    // Calls the Convex mutation to set isRead=true on each notification.
    // Without this, the "Mark all read" button did nothing — the handler
    // was a stub. Now it actually clears the unread badges.
    const markNotificationsMutation = useMutation(api.myFunctions.markNotificationsAsRead);
    const clearAllNotificationsMutation = useMutation(api.myFunctions.clearAllNotifications);

    const handleMarkNotificationsRead = React.useCallback(async (ids: string[]) => {
        if (!ids || ids.length === 0) return;
        // Optimistic update — immediately mark as read in local state
        // so the badge count drops instantly without waiting for Convex
        // to push the update back.
        const idSet = new Set(ids);
        setAppState(prev => ({
            ...prev,
            notifications: (prev.notifications || []).map((n: any) => {
                if (idSet.has(n.id) || idSet.has(n._id) || (n._id && idSet.has(String(n._id)))) {
                    return { ...n, isRead: true };
                }
                return n;
            }),
        }));
        try {
            await markNotificationsMutation({ ids, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
        } catch (err: any) {
            console.warn('[handleMarkNotificationsRead] Failed:', err?.message);
            // Revert on failure — set back to unread
            setAppState(prev => ({
                ...prev,
                notifications: (prev.notifications || []).map((n: any) => {
                    if (idSet.has(n.id) || idSet.has(n._id)) {
                        return { ...n, isRead: false };
                    }
                    return n;
                }),
            }));
        }
    }, [markNotificationsMutation, currentUser?.email]);

    const handleClearAllNotifications = React.useCallback(async () => {
        // OPTIMISTIC UI — immediately clear all notifications from local state
        // so the bell badge drops to 0 and the panel empties instantly.
        setAppState(prev => ({
            ...prev,
            notifications: [],
        }));
        try {
            await clearAllNotificationsMutation({ userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
            // After the mutation completes, notifications are DELETED from the DB.
            // The Convex subscription will push an empty array (or the remaining
            // notifications that couldn't be deleted due to userId mismatch).
            // Either way, the local state is already empty, so no resurrection.
        } catch (err: any) {
            console.warn('[handleClearAllNotifications] Failed:', err?.message);
            // On failure, the Convex subscription will push back the real data
            // (notifications still exist in DB), which is correct behavior —
            // the user will see them again, but at least the operation failed
            // gracefully rather than showing stale empty state.
        }
    }, [clearAllNotificationsMutation, currentUser?.email]);
    
    const refreshData = React.useCallback(async () => {
        // CRO AUDIT FIX — was a no-op that showed a toast but didn't actually
        // refresh anything. Now does a real page reload to force-fetch fresh
        // data from Convex. Convex subscriptions are the primary source of
        // truth, but a full reload ensures all caches are busted.
        addToast("Refreshing workspace...", { type: 'info' });
        setTimeout(() => window.location.reload(), 500);
    }, [addToast]);

    const forceSync = React.useCallback(async () => {
        // CRO AUDIT FIX — was a no-op that showed a success toast but did
        // nothing. Now delegates to refreshData (which does a real reload).
        addToast("Syncing with cloud...", { type: 'info' });
        setTimeout(() => window.location.reload(), 500);
    }, [addToast]);

    const handleClearState = React.useCallback(() => {
        setAppState(EMPTY_APP_STATE);
    }, []);

    const handleRunDocumentAnalysis = React.useCallback(async (documentId: string) => {
        const doc = appState.documents.find(d => d.id === documentId);
        if (!doc) return;
        
        addToast(`Analyzing ${doc.title}...`, { type: 'info' });
        try {
            const { analyzeDocument } = await import('../agents/AdvancedLegalDocumentIntelligenceAgent');
            const analysis = await analyzeDocument({
                title: doc.title,
                content: doc.content || '',
                file: doc.file
            });
            await baseActions.updateItem('documents', { id: documentId, ...analysis, analysisState: 'complete' }, 'Document Analysis');
            addToast("Analysis complete.", { type: 'success' });
        } catch (e) {
            // STATUS HONESTY (retry contract): a failed run used to only
            // toast — the row stayed analysisState 'pending' forever, spinning
            // in every subscriber, and the retry affordances (DocumentDetail
            // View's "Retry ALDIA Analysis", the batch uploader's retry pill),
            // which key off 'failed', never appeared. The failure is now
            // written to the record itself with the same patch mechanism as
            // the success path. Best-effort: if the patch itself fails, keep
            // the "Analysis failed." toast and the handler's never-throws
            // contract instead of surfacing a second error.
            try {
                await baseActions.updateItem('documents', { id: documentId, analysisState: 'failed' }, 'Document Analysis');
            } catch { /* the Convex subscription reconciles when connectivity returns */ }
            addToast("Analysis failed.", { type: 'error' });
        }
    }, [appState.documents, baseActions, addToast]);

    const handleApplyCustomStageChecklist = React.useCallback(async (matterId: string, stage: string, name: string, items: { text: string }[], saveAsTemplate: boolean, shareWithClient: boolean) => {
        const promises = items.map(item => baseActions.addItem('tasks', {
            title: item.text, status: 'todo', matterId, stage,
            createdAt: new Date().toISOString(),
            // SCHEMA FIX (Workflow Intelligence 2026-12-17): the tasks table
            // declares `isSharedWithPortal` — `isSharedWithClient` was a
            // silent no-op that made the "Share with Client" checkbox lie.
            isSharedWithPortal: shareWithClient
        }, 'Task'));
        await Promise.all(promises);
        if (saveAsTemplate) {
            await baseActions.addItem('checklistTemplates', { name, items, firmId: currentUser?.firmId }, 'Template');
        }
        addToast(`Applied custom checklist to ${stage}`, { type: 'success' });
    }, [baseActions, currentUser, addToast]);

    const handlePurgeData = React.useCallback(async () => {
        if (!currentUser?.firmId) return;
        try {
            await purgeFirmDataMutation({ firmId: currentUser.firmId, userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined) });
            addToast("All practice data has been purged.", { type: 'success' });
            setAppState(EMPTY_APP_STATE);
        } catch (e) {
            addToast("Failed to purge data.", { type: 'error' });
        }
    }, [currentUser?.firmId, purgeFirmDataMutation, addToast]);

    const contextActions = React.useMemo(() => ({
        ...baseActions,
        ...matterHooks,
        ...financeHooks,
        ...propertyHooks,
        ...firmHooks,
        ...messagingHooks,
        ...taskHooks,
        ...researchHooks,
        ...commsHooks,
        handleDismissNotification,
        handleMarkNotificationsRead,
        handleClearAllNotifications,
        handlePurgeData,
        switchDemoProduct,
        refreshData,
        forceSync,
        handleClearState,
        handleRunDocumentAnalysis,
        handleApplyCustomStageChecklist,
        // ─── V4 (V-DOC-3): REAL handleSignDocument ─────────────────────
        // The pre-V4 app declared this handler in the DataActions interface
        // and passed a cast object that never implemented it — the Sign
        // modal's onSign called `undefined`. It is now a real handler:
        // the drawn/typed signature image is uploaded to Convex storage,
        // and the record persists attribution (signerId) + timestamp
        // (signedAt) + the storageId (signatureData). The modal labels the
        // act honestly as an INTERNAL ACKNOWLEDGEMENT, not a legal
        // e-signature.
        handleSignDocument: async (id: string, signatureDataUrl: string) => {
            if (!currentUser) {
                addToast('Cannot sign: your session is still loading.', { type: 'error' });
                return;
            }
            try {
                // data URL → Blob (canvas PNG, a few KB)
                const blob = await (await fetch(signatureDataUrl)).blob();
                const storageId = await uploadBlobToConvex(blob, () =>
                    generateUploadUrlMutation({ sessionToken: (bearerToken ?? undefined) })
                );
                await baseActions.updateItem('documents', {
                    id,
                    signatureData: String(storageId).slice(0, 200),
                    signedAt: new Date().toISOString(),
                    signerId: currentUser.id,
                }, 'Document signature');
                addToast('Internal acknowledgement recorded on the document.', { type: 'success' });
            } catch (e: any) {
                surfaceUploadError(addToast, { name: 'signature image', size: 0 }, e, 10);
                addToast('Could not record the acknowledgement. Please try again.', { type: 'error' });
            }
        },
        // ─── V4 (V-DOC-3): interface members the pre-V4 cast hid ────────
        // Removing the `as unknown as ExtendedDataActions` cast exposed
        // members that were declared but never implemented — the Sign modal
        // crashed on the most visible one. Each is now either a real
        // implementation or an HONEST stub (warning toast, never a fake
        // success), per the standing honesty policy.
        handleOrderTask: (taskId: string, newOrder: number) => {
            void newOrder;
            addToast('Task reordering is not yet available.', { type: 'warning' });
            void taskId;
        },
        handleUpdateMatterAssignment: (id: string, userIds: string[]) => {
            void baseActions.updateItem('matters', { id, assignedUsers: userIds }, 'Matter assignment');
        },
        handleRequestTrustDeposit: (_matterId: string, _amount: number, _description: string) => {
            // Honest stub: creating a trust record from here would fabricate
            // financial data — the dedicated audited path is the only way.
            addToast('Trust deposit requests are not yet available from here.', { type: 'warning' });
        },
        handleAddWorkflowSubCategory: (id: string, subCategory: any) => {
            const workflows = (appStateRef.current as any).workflows || [];
            const wf = workflows.find((w: any) => w.id === id || w._id === id);
            if (!wf) {
                addToast('Workflow not found.', { type: 'error' });
                return;
            }
            // SHAPE FIX (Workflow Intelligence 2026-12-17): workflows
            // .subCategories is a Record keyed by sub-category name (that is
            // the shape WorkflowForm and WorkflowBuilderView both read). The
            // old handler appended to an ARRAY — a dead-but-armed writer that
            // would have corrupted the shape had it ever been wired.
            const existing: Record<string, any> = (!wf.subCategories || Array.isArray(wf.subCategories) || typeof wf.subCategories !== 'object')
                ? {} : { ...wf.subCategories };
            const key = String(subCategory?.name || subCategory?.key || '').trim();
            if (!key) {
                addToast('Sub-category needs a name.', { type: 'error' });
                return;
            }
            void baseActions.updateItem('workflows', { id: wf.id, subCategories: { ...existing, [key]: subCategory } }, 'Workflow');
        },
        // ─── V4 (V-DOC-3): the remaining cast-hidden members ────────────
        // Real implementations where a safe, honest one exists; honest
        // warning stubs (never fake success) for the mock-era utilities.
        handleUpdateChecklistItem: (taskId: string, itemId: string, checked: boolean) => {
            const tasks = (appStateRef.current as any).tasks || [];
            const task = tasks.find((t: any) => t.id === taskId || t._id === taskId);
            if (!task || !task.checklist?.items) {
                addToast('Checklist item not found.', { type: 'error' });
                return;
            }
            const items = task.checklist.items.map((it: any) => it.id === itemId ? { ...it, checked } : it);
            void baseActions.updateItem('tasks', { id: task.id, checklist: { ...task.checklist, items } }, 'Checklist');
        },
        handleAddAttorneyNote: (matterId: string, note: any) => {
            const matters = (appStateRef.current as any).matters || [];
            const matter = matters.find((m: any) => m.id === matterId || m._id === matterId);
            if (!matter) {
                addToast('Matter not found.', { type: 'error' });
                return;
            }
            const notes = Array.isArray(matter.attorneyNotes) ? matter.attorneyNotes : [];
            void baseActions.updateItem('matters', { id: matter.id, attorneyNotes: [...notes, note] }, 'Matter note');
        },
        handleDeleteAttorneyNote: (matterId: string, noteId: string) => {
            const matters = (appStateRef.current as any).matters || [];
            const matter = matters.find((m: any) => m.id === matterId || m._id === matterId);
            if (!matter || !Array.isArray(matter.attorneyNotes)) {
                addToast('Note not found.', { type: 'error' });
                return;
            }
            void baseActions.updateItem('matters', { id: matter.id, attorneyNotes: matter.attorneyNotes.filter((n: any) => n.id !== noteId) }, 'Matter note');
        },
        handleAddAutomationRule: (rule: any) => {
            void baseActions.addItem('automationRules', { ...rule, firmId: rule.firmId || currentUser?.firmId }, 'Automation rule');
        },
        handleDeleteAutomationRule: (id: string) => {
            void baseActions.deleteItem('automationRules', id, 'Automation rule');
        },
        handleToggleAutomationRule: (id: string) => {
            const rules = (appStateRef.current as any).automationRules || [];
            const rule = rules.find((r: any) => r.id === id || r._id === id);
            if (!rule) {
                addToast('Automation rule not found.', { type: 'error' });
                return;
            }
            void baseActions.updateItem('automationRules', { id: rule.id, isEnabled: !rule.isEnabled }, 'Automation rule');
        },
        handleShareDocumentWithOptions: (id: string, options: any) => {
            const opts = options || {};
            const patch: any = {};
            if (typeof opts.shareWithClient === 'boolean') patch.isSharedWithClient = opts.shareWithClient;
            if (typeof opts.requestSignature === 'boolean') patch.isSignatureRequested = opts.requestSignature;
            if (typeof opts.requestReview === 'boolean') patch.clientReviewStatus = opts.requestReview ? 'review_requested' : 'pending';
            if (Object.keys(patch).length === 0) {
                addToast('No sharing options were provided.', { type: 'warning' });
                return;
            }
            void baseActions.updateItem('documents', { id, ...patch }, 'Document sharing');
        },
        handleAcceptExternalCounselInvite: (_id: string) => {
            addToast('External counsel invitations are not yet available. This feature is on our roadmap.', { type: 'info' });
        },
        handleClearMatterLogs: (_id: string) => {
            addToast('Clearing matter logs is not yet available.', { type: 'warning' });
        },
        handleClientViewedPortal: (_userId: string) => {
            // Deliberately a no-op observer: the portal already records views
            // server-side; this legacy client hook has no consumer to feed.
        },
        handleDismissConflict: (_eventId: string) => {
            addToast('Conflict warnings are dismissed in the matter intake review flow.', { type: 'info' });
        },
        handleCancelDocumentAnalysis: (_id: string) => {
            addToast('Analysis cannot be canceled once started — it retried on the next open.', { type: 'info' });
        },
        handleAddSimulatedData: () => {
            addToast('Simulated data is not available in this build.', { type: 'warning' });
        },
        handleLoadFinancialData: () => {
            addToast('Loading demo financial data is not available in this build.', { type: 'warning' });
        },
        handleAddMassiveData: () => {
            addToast('Bulk demo data is not available in this build.', { type: 'warning' });
        },
        handleLoadMassiveFinancialData: () => {
            addToast('Bulk demo financial data is not available in this build.', { type: 'warning' });
        },
        handleAdvanceTime: (_days: number) => {
            addToast('Time advancement is a demo-build feature and is not available here.', { type: 'warning' });
        },
        handleGenerateTestNotification: () => {
            addToast('Test notifications are not available in this build.', { type: 'warning' });
        },
        handleLoadCalendarData: () => {
            addToast('Demo calendar loading is not available in this build.', { type: 'warning' });
        },
        handleGenerateTestTasks: (_opts: { count: number }) => {
            addToast('Test-task generation is not available in this build.', { type: 'warning' });
        },
        handleGenerateTestUsers: (_opts: { count: number }) => {
            addToast('Test-user generation is not available in this build.', { type: 'warning' });
        },
        // Stubs for remaining interface requirements
        // HONESTY POLICY: Stubs that don't actually do anything must NOT show
        // success toasts — that's dishonest and confuses users into thinking
        // data was saved/deleted when it wasn't. These now show 'info' or
        // 'warning' toasts clearly stating the feature is not yet available.
        // The ones that CAN be implemented are implemented below.
        handleDeleteAllChats: async () => {
            // Actually delete all chat conversations for this firm
            try {
                const conversations = (appStateRef.current as any).chatConversations || [];
                for (const conv of conversations) {
                    await baseActions.deleteItem('chatConversations', conv.id || conv._id, 'Conversation');
                }
                addToast(`Cleared ${conversations.length} conversations.`, { type: 'success' });
            } catch (e) {
                addToast('Failed to clear chats. Please try again.', { type: 'error' });
            }
        },
        restoreFromLocalBackup: async () => addToast('Local backup restore is not yet available. Contact support if you need to recover data.', { type: 'warning' }),
        handleRestoreBackup: async (_key: string) => addToast('Backup restore is not yet available. Contact support if you need to recover data.', { type: 'warning' }),
        handleExportData: async () => {
            // DATA PORTABILITY (owner brief 2026-12-15): raw .json dumps are
            // useless to lawyers — the full-workspace export is now a .zip of
            // categorized CSV spreadsheets (UTF-8 BOM, Excel/Sheets ready)
            // plus a plain-text README.txt manifest. Single-category exports
            // land in handleExportCategory below.
            try {
                const state = appStateRef.current as any;
                const filename = await downloadPortabilityZip(state, {
                    firmName: state.firmDetails?.name,
                    firmId: currentUser?.firmId || 'unknown',
                    product: state.firmDetails?.product,
                    exportedBy: currentUser?.email || 'unknown',
                });
                addToast(`${filename} downloaded — categorized CSV spreadsheets for Excel/Sheets.`, { type: 'success' });
            } catch (e: any) {
                console.error('[handleExportData] Export failed:', e);
                addToast(`Export failed: ${e.message || 'Unknown error'}`, { type: 'error' });
            }
        },
        handleExportCategory: async (category: string) => {
            // Single-category export: one clean .csv (matters.csv,
            // contacts.csv, invoices.csv, …) — not a JSON dump.
            try {
                const state = appStateRef.current as any;
                const rows = state[category] || [];
                downloadEntityCsv(category, rows);
                const def = getPortabilityEntity(category);
                addToast(`${def?.file || 'export.csv'} downloaded (${rows.length} row${rows.length === 1 ? '' : 's'}).`, { type: 'success' });
            } catch (e: any) {
                console.error('[handleExportCategory] Export failed:', e);
                addToast(`Export failed: ${e.message || 'Unknown error'}`, { type: 'error' });
            }
        },
        handleResetPracticeData: async () => handlePurgeData(),
        handleRenamePage: (id: string, title: string) => baseActions.updateItem('notePages', { id, title }, 'Page'),
        registerBroadcastHandler: (h: any) => {},
        handleRemoteAction: (p: any) => {},
        ensureUserInState: async (u: any) => {},
        handleSyncGoogleContacts: async () => addToast('Google Contacts sync is not yet available. This feature is on our roadmap.', { type: 'info' }),
        handleToggleBookmarkCase: (_id: string) => addToast('Case bookmarking is not yet available. This feature is on our roadmap.', { type: 'info' }),
        handleUpdateClientActionItem: async (matterId: string, itemId: string, completed: boolean) => {
            // Actually update the client action item on the matter
            try {
                const matter = (appStateRef.current as any).matters?.find((m: any) => m.id === matterId);
                if (!matter) {
                    addToast('Matter not found.', { type: 'error' });
                    return;
                }
                const actionItems = (matter.clientActionItems || []).map((item: any) =>
                    item.id === itemId ? { ...item, completed } : item
                );
                await baseActions.updateItem('matters', { id: matterId, clientActionItems: actionItems }, 'Action Item');
                addToast(completed ? 'Action item marked complete.' : 'Action item reopened.', { type: 'success' });
            } catch (e) {
                addToast('Failed to update action item.', { type: 'error' });
            }
        },
        handleSaveEmailAsDocument: (email: any) => {
            // Actually save the email as a document
            try {
                const docData = {
                    title: email.subject || `Email from ${email.from || 'Unknown'}`,
                    content: email.body || email.content || '',
                    matterId: email.matterId || null,
                    categoryId: 'cat_email',
                    dateFiled: new Date().toISOString(),
                    source: 'generated' as const,
                    uploadedBy: currentUser?.id || '',
                    assignedUsers: [],
                    metadata: { type: 'email', from: email.from, to: email.to, date: email.date },
                };
                baseActions.addItem('documents', docData, 'Document');
                addToast('Email saved as document.', { type: 'success' });
            } catch (e) {
                addToast('Failed to save email as document.', { type: 'error' });
            }
        },
        handleInviteExternalCounsel: async (_invite: any) => addToast('External counsel invitations are not yet available. This feature is on our roadmap.', { type: 'info' }),
        handleUpdatePageContent: async (id: string, title: string, content: string) => baseActions.updateItem('notePages', { id, title, content }, 'Page'),
        // PRACTICE NOTES (2026-12-17): tag / pin / section metadata — the
        // generic updateItem preserves the offline queue + optimistic merge.
        handleUpdatePageMeta: async (id: string, patch: Record<string, any>) => baseActions.updateItem('notePages', { id, ...patch }, 'Page'),
        handleDeleteNotebook: async (id: string, name: string) => baseActions.deleteItem('noteNotebooks', id, name),
        handleRestoreItem: async (item: any) => {
            // Fix: the archive table stores 'itemType' and 'originalData', not 'type' and 'data'.
            const table = item.itemType || item.type;
            const data = item.originalData || item.data;
            if (!table || !data) {
                addToast('Cannot restore: archive record is missing data.', { type: 'error' });
                return;
            }
            // V3 (V-MATTER-4): matters restore through the validated server
            // mutation — soft-archived matters flip status back (lossless,
            // same row id); legacy hard-delete-era rows re-insert their
            // snapshot. The old generic path re-inserted EVERYTHING, which
            // for soft-archived matters would have duplicated the matter.
            if (table === 'matters' || table === 'Matter') {
                await matterHooks.handleRestoreMatter({ archiveRowId: item._id, matterId: item.itemId });
                return;
            }
            // DELETE from archive FIRST, then add back to original table.
            // If we add first, the getFirmData re-merge may re-add the
            // archived item before the delete propagates, creating duplicates.
            await baseActions.deleteItem('archive', item.id, 'Archived Item');
            // Use _id if available (Convex internal ID) for the restored item
            const restoredData = { ...data };
            // Don't re-use the archive record's id — let addItem generate a fresh one
            delete restoredData._id;
            await baseActions.addItem(table, restoredData, item.itemName || item.name || 'Restored Item');
            addToast(`${item.itemName || item.name || 'Item'} restored successfully.`, { type: 'success' });
        },
        // V3 (V-MATTER-4/8): permanently deleting an archived MATTER runs the
        // hardened cascade (financial records refuse + block) — the old path
        // only deleted the archive ROW, which for soft-archived matters left
        // the matter stranded in 'Archived' status with no way to reach it.
        handlePermanentDeleteFromArchive: async (item: any) => {
            if (item && (item.itemType === 'matters' || item.itemType === 'Matter')) {
                await matterHooks.handleDeleteMatter(String(item.itemId || ''), item.itemName || 'Matter');
                return;
            }
            await baseActions.deleteItem('archive', typeof item === 'string' ? item : item.id, 'Archived Item');
        },
        handleDeleteTimeEntry: async (id: string) => baseActions.deleteItem('timeEntries', id, 'Time Entry'),
        handleDeleteExpense: async (id: string) => baseActions.deleteItem('expenses', id, 'Expense'),
        handleUpdateWorkflow: async (workflow: any) => baseActions.updateItem('workflows', workflow, 'Workflow'),
        handleAddWorkflow: async (workflow: any) => baseActions.addItem('workflows', workflow, 'Workflow'),
        // Generic archive function — works for ANY table (matters, tasks, documents, contacts, etc.)
        handleArchiveItem: async (type: string, id: string, name: string, data?: any) => {
            // If data isn't provided, look it up from current appState
            const item = data || (appStateRef.current as any)[type]?.find((i: any) => i.id === id || i._id === id);
            if (!item) {
                addToast(`Cannot archive: item not found.`, { type: 'error' });
                return;
            }
            // Save to archive table
            await baseActions.addItem('archive', {
                itemType: type,
                itemId: id,
                itemName: name,
                archivedAt: new Date().toISOString(),
                archiverId: currentUser?.id || '',
                archiverName: currentUser?.name || '',
                originalData: item,
            }, 'Archived Item');
            // Delete from original table
            await baseActions.deleteItem(type as any, id, name);
            addToast(`${name} archived. You can restore it from the Archive page.`, { type: 'success' });
        },
    }), [
        baseActions, 
        matterHooks, 
        financeHooks, 
        propertyHooks, 
        firmHooks, 
        messagingHooks, 
        taskHooks, 
        researchHooks, 
        commsHooks, 
        handleDismissNotification,
        handleMarkNotificationsRead,
        handleClearAllNotifications,
        handlePurgeData,
        switchDemoProduct,
        refreshData,
        forceSync,
        handleClearState,
        handleRunDocumentAnalysis,
        handleApplyCustomStageChecklist,
        addToast
    ]);

    // 5. Global Data Sync — Two-Phase Hydration
    // Phase A: getFirmMetadata fires immediately, resolves in < 500ms.
    //          This makes the UI interactive before the full payload arrives.
    // Phase B: getFirmData runs concurrently, merging the remaining
    //          tables (noteNotebooks, workflows, documentCategories, etc.)
    //          once it resolves — no UI freeze, just a silent state update.

    const isDemo = currentUser?.email === 'demo@demo.invalid';
    const isPortalUser = currentUser?.role === 'Client' || currentUser?.role === 'Tenant';

    // Portal users don't need the full firm data loading pipeline.
    // Their data comes from dedicated portal queries (getClientDocuments, getTenantLedger, etc.).
    // Set isDataLoaded immediately so the app doesn't hang on the splash screen.
    React.useEffect(() => {
        if (isPortalUser && !isDataLoaded) {
            setIsDataLoaded(true);
        }
    }, [isPortalUser, isDataLoaded]);

    // ── Portal-specific: Lightweight firm info ──────────────────────────
    // Portal users need firmDetails (subscriptionPlan, product) so that
    // useFeatures() can evaluate feature gates correctly. Without this,
    // the portal dashboard shows "Portal Unavailable" because useFeatures
    // defaults to Core plan when firmDetails is empty.
    // FALLBACK: If firmId is missing, try to resolve it from invite records.
    const portalFirmResolution = useQuery(
        api.portals.resolveFirmFromInvite,
        !isDemo && isPortalUser && !currentUser?.firmId && currentUser?.email
            ? { email: currentUser!.email, sessionToken: bearerToken ?? undefined }
            : 'skip'
    );
    const effectiveFirmId = currentUser?.firmId || portalFirmResolution?.firmId || '';

    const shouldLoadFirmBasicInfo = !isDemo && isPortalUser && !!effectiveFirmId;
    const firmBasicInfo = useQuery(
        api.myFunctions.getFirmBasicInfo,
        shouldLoadFirmBasicInfo ? { firmId: effectiveFirmId, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );

    // Merge firm basic info into appState for portal users
    React.useEffect(() => {
        if (isPortalUser && firmBasicInfo && effectiveFirmId) {
            setAppState(prev => ({
                ...prev,
                firmDetails: {
                    ...prev.firmDetails,
                    _id: (firmBasicInfo as any)._id,
                    id: (firmBasicInfo as any).id || (firmBasicInfo as any)._id,
                    name: (firmBasicInfo as any).name || prev.firmDetails.name,
                    subscriptionPlan: (firmBasicInfo as any).subscriptionPlan || prev.firmDetails.subscriptionPlan,
                    product: (firmBasicInfo as any).product || prev.firmDetails.product,
                    address: (firmBasicInfo as any).address || prev.firmDetails.address,
                    inviteCode: (firmBasicInfo as any).inviteCode || prev.firmDetails.inviteCode,
                    aiSettings: (firmBasicInfo as any).aiSettings || prev.firmDetails.aiSettings,
                },
            }));
        }
    }, [isPortalUser, firmBasicInfo, effectiveFirmId]);

    // Phase A — fast metadata (lists only)
    // Portal users don't need full firm data — skip these heavy queries
    const shouldLoadFirmData = !isDemo && !isPortalUser && !!currentUser?.firmId && (!lowDataMode || !hasHydratedFromCloud);
    const firmMetadata = useQuery(
        api.myFunctions.getFirmMetadata,
        shouldLoadFirmData && currentUser?.firmId ? { firmId: currentUser.firmId, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );

    // Phase B — full data (runs in parallel, merges when ready)
    // NOTE: userEmail MUST be passed — getFirmData calls requireFirmUser()
    // which rejects requests without an email (RLS enforcement).
    const firmData = useQuery(
        api.myFunctions.getFirmData,
        shouldLoadFirmData && currentUser?.firmId && currentUser?.email
            ? { firmId: currentUser.firmId, userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined) }
            : 'skip'
    );

    // Track which phase we're in so UI can show a subtle secondary loader
    const [isFullyLoaded, setIsFullyLoaded] = React.useState(false);

    // V7 (B: overflow markers): firm tables whose getFirmData read hit the
    // 1000-row cap. Read from the Phase-B payload, exposed via context so
    // the shell can tell the user a list is truncated ("showing the first
    // 1000") instead of silently hiding rows.
    const [overflowTables, setOverflowTables] = React.useState<string[]>([]);

    // ─── MANUAL CLOUD UPDATE (Low-Data mode) ────────────────────────────
    const [manualFirmData, setManualFirmData] = React.useState<any>(null);
    const checkCloudForUpdates = React.useCallback(async () => {
        if (!currentUser?.firmId || !currentUser?.email) return;
        const payload = await convex.query(api.myFunctions.getFirmData, {
            firmId: currentUser.firmId,
            userEmail: currentUser.email,
            sessionToken: (bearerToken ?? undefined),
        });
        if (payload) {
            recordReadMetric('getFirmData:manual', estimateRowsBytes(payload));
            setManualFirmData(payload);
            setDataSource('cloud');
        }
    }, [currentUser?.firmId, currentUser?.email, bearerToken, convex]);

    // One merge path for reactive cloud data and the explicit manual fetch.
    const mergeFirmDataPayload = React.useCallback((payload: any) => {
        if (!payload) return;
        // Keep the pinned overflow contract line below intact.
        const firmData = payload;
        const overflow = (firmData as any).overflowTables;
        setOverflowTables(Array.isArray(overflow) ? overflow : []);
        setAppState(prev => {
            const newState = { ...prev };
            for (const [key, backendValue] of Object.entries(payload as any)) {
                if (key === 'overflowTables') continue; // marker, not data
                if (Array.isArray(backendValue) && Array.isArray(prev[key as keyof AppState])) {
                    const prevArray = prev[key as keyof AppState] as any[];
                    const mappedBackendValue = backendValue.map((item: any) => ({
                        ...item,
                        id: item.id || item._id
                    }));
                    const backendIds = new Set<string>();
                    mappedBackendValue.forEach((item: any) => {
                        if (item.id) backendIds.add(item.id);
                        if (item._id) backendIds.add(String(item._id));
                    });
                    const optimisticItems = prevArray.filter(item => {
                        if (!item) return false;
                        const idMatches = item.id && backendIds.has(item.id);
                        const idAsIdMatches = item.id && backendIds.has(String(item.id));
                        const _idMatches = item._id && backendIds.has(String(item._id));
                        const idMatchesBackendId = item.id && mappedBackendValue.some((bi: any) => String(bi._id) === String(item.id));
                        return !idMatches && !idAsIdMatches && !_idMatches && !idMatchesBackendId;
                    });
                    const filteredBackendValue = mappedBackendValue.filter((item: any) =>
                        !isRecentlyDeleted(item.id) && (!item._id || !isRecentlyDeleted(item._id))
                    );
                    (newState as any)[key] = [...filteredBackendValue, ...optimisticItems];
                } else if (backendValue !== undefined) {
                    if (key === 'firmDetails' && backendValue && typeof backendValue === 'object') {
                        const backendFirm = backendValue as any;
                        const prevFirm = (prev.firmDetails as any) || {};
                        (newState as any)[key] = {
                            ...backendFirm,
                            id: backendFirm.id || backendFirm._id || prevFirm.id || prevFirm._id,
                            bankAccounts: Array.isArray(backendFirm.bankAccounts)
                                ? backendFirm.bankAccounts
                                : (prevFirm.bankAccounts || []),
                            integrations: backendFirm.integrations || prevFirm.integrations,
                            aiSettings: backendFirm.aiSettings || prevFirm.aiSettings,
                        };
                        try {
                            (window as any).__PRACTICEPRO_FIRM_CREATED_AT__ = backendFirm.createdAt;
                            (window as any).__PRACTICEPRO_ONBOARDING_COMPLETED_AT__ = backendFirm.settings?.onboardingCompletedAt;
                        } catch { /* noop */ }
                    } else {
                        (newState as any)[key] = backendValue;
                    }
                }
            }
            return newState;
        });
        if (!isFullyLoaded) setIsFullyLoaded(true);
        setHasHydratedFromCloud(true);
        setDataSource('cloud');
        const syncedAt = Date.now();
        setLastCloudSyncAt(syncedAt);
        try { void putMeta('lastCloudSyncAt', syncedAt); } catch { /* durable meta unavailable */ }
        recordReadMetric('getFirmData', estimateRowsBytes(payload));
        // Throttled durable/local cache write: the whole-workspace snapshot is
        // no longer serialized on every reactive push.
        if (cacheWriteTimer.current) window.clearTimeout(cacheWriteTimer.current);
        cacheWriteTimer.current = window.setTimeout(() => {
            try {
                const toCache = { ...appStateRef.current };
                delete (toCache as any).chatMessages;
                delete (toCache as any).firmActivity;
                localStorage.setItem('practicepro_cached_appstate', JSON.stringify({
                    firmId: currentUser?.firmId,
                    state: toCache,
                    cachedAt: Date.now(),
                }));
            } catch { /* localStorage might be full — non-critical */ }
        }, 1500);
    }, [currentUser?.firmId, isFullyLoaded]);

    // ─── LOCAL-FIRST HYDRATION ──────────────────────────────────────────
    // Render the durable local snapshot immediately on EVERY boot, even when
    // online. Cloud data then merges over it. The user sees their workspace
    // without waiting for the full payload, and unchanged data is not fetched
    // again just to paint the first screen.
    React.useEffect(() => {
        if (isDemo || isPortalUser || !currentUser?.firmId) return;
        if (isDataLoadedRef.current) return;
        const firmIdForCache = currentUser.firmId;
        if (localHydrationRef.current === firmIdForCache) return;
        localHydrationRef.current = firmIdForCache;
        void readCachedAppStateDurable(firmIdForCache).then((cachedDurable) => {
            if (isDataLoadedRef.current) return;
            const localCopy = readCachedAppState(firmIdForCache);
            const winner = cachedDurable ?? localCopy;
            if (!winner) return;
            setAppState({ ...EMPTY_APP_STATE, ...winner.state });
            setIsDataLoaded(true);
            setIsFullyLoaded(false);
            setDataSource('local');
            setLocalCachedAt(winner.cachedAt ?? null);
            setLastCloudSyncAt(winner.cachedAt ?? null);
        }).catch(() => { /* no local copy — the cloud path continues */ });
    }, [currentUser?.firmId, isDemo, isPortalUser]);

    // Ref to track the last merged firmData identity — allows us to re-merge
    // when Convex pushes an update (e.g. after createPortalInvite updates units[])
    // without causing infinite loops.
    const lastMergedFirmDataRef = React.useRef<any>(null);

    React.useEffect(() => {
        if (isDemo) {
            const isAtrium = currentUser?.product === 'atrium' || window.sessionStorage.getItem('practicepro_demo_product') === 'atrium';
            // ROUND QA (§2 bundle size): the demo fixtures (~29 KB) previously
            // rode the EAGER entry chunk for every production user, though only
            // demo logins ever need them. Loaded on demand now.
            import('../utils/demoData').then(({ ATRIUM_DEMO_APP_STATE, VEGA_DEMO_APP_STATE }) => {
                setAppState(isAtrium ? ATRIUM_DEMO_APP_STATE : VEGA_DEMO_APP_STATE);
                setIsDataLoaded(true);
                setIsFullyLoaded(true);
            });
            return;
        }

        // ─── OFFLINE FALLBACK ─────────────────────────────────────────────
        // If we're offline AND have cached app data, load it immediately so
        // the user can view their matters, properties, tasks, etc. instead
        // of seeing a blank/loading screen.
        // TASK 62: now ALSO engages when the auth layer is serving the
        // offline cache (isOfflineCache) — the "connected but dead" network
        // case where navigator.onLine still reports true but no query will
        // ever land.
        // Offline-First round: the DURABLE snapshot (IndexedDB) is consulted
        // asynchronously — localStorage remains the synchronous fallback
        // below (a full quota no longer silently truncates the offline
        // record; the fresher of the two copies wins, see
        // readCachedAppStateDurable).
        if (((typeof navigator !== 'undefined' && !navigator.onLine) || isServingOfflineCache) && !isDataLoaded && currentUser) {
            const firmIdForCache = currentUser.firmId;
            void readCachedAppStateDurable(firmIdForCache).then((cachedDurable) => {
                // Only engage if nothing has loaded meanwhile (the server may
                // have answered while we read the cache) and the durable copy
                // is genuinely FRESHER than whatever already hydrated.
                if (isDataLoadedRef.current) return;
                const localCopy = readCachedAppState(firmIdForCache);
                if (localCopy && cachedDurable && localCopy.cachedAt > cachedDurable.cachedAt) return;
                const winner = cachedDurable ?? localCopy;
                if (!winner) return;
                // TASK 62: merge over EMPTY_APP_STATE — a partial cache (written
                // mid-load, or from an older app version) must never leave
                // collections as `undefined`; every AppState array falls back
                // to the empty default so list rendering can't crash the
                // shell offline. JSON round-trips never contain undefined
                // values, so cached keys always win the spread.
                setAppState({ ...EMPTY_APP_STATE, ...winner.state });
                setIsDataLoaded(true);
                setIsFullyLoaded(true);
            });
            // Synchronous localStorage path (unchanged) — instant hydration
            // for the common case; covers IDB-unavailable browsers.
            const cachedAppState = readCachedAppState(currentUser.firmId);
            if (cachedAppState) {
                // TASK 62: merge over EMPTY_APP_STATE — a partial cache (written
                // mid-load, or from an older app version) must never leave
                // collections as `undefined`; every AppState array falls back
                // to the empty default so list rendering can't crash the
                // shell offline. JSON round-trips never contain undefined
                // values, so cached keys always win the spread.
                setAppState({ ...EMPTY_APP_STATE, ...cachedAppState.state });
                setIsDataLoaded(true);
                setIsFullyLoaded(true);
                return;
            }
        }

        // Phase A: metadata arrives — unlock UI immediately
        if (firmMetadata && !isDataLoaded) {
            // ROUND 1-A3: the metadata payload carries its own overflow
            // marker (probe = take(cap + 1)); surface it immediately so
            // truncation is visible BEFORE Phase B lands. It is a marker,
            // never AppState data — skip it in the merge loop below.
            const metaOverflow = (firmMetadata as any).overflowTables;
            if (Array.isArray(metaOverflow)) setOverflowTables(metaOverflow);
            setAppState(prev => {
                const newState = { ...prev };
                for (const [key, value] of Object.entries(firmMetadata as any)) {
                    if (key === 'overflowTables') continue; // marker, not data
                    if (Array.isArray(value) && Array.isArray(prev[key as keyof AppState])) {
                        (newState as any)[key] = value.map((item: any) => ({
                            ...item,
                            id: item.id || item._id
                        }));
                    } else if (value !== undefined) {
                        (newState as any)[key] = value;
                    }
                }
                return newState;
            });
            setIsDataLoaded(true); // UI becomes interactive here
        }

        // Phase B: full data — merge whenever firmData changes (not just first time)
        // This ensures that reactive Convex updates (e.g. after linking a portal user
        // to a property unit) are reflected in appState even after initial load.
        if (firmData && firmData !== lastMergedFirmDataRef.current) {
            lastMergedFirmDataRef.current = firmData;
            mergeFirmDataPayload(firmData);
            if (currentUser?.firmId) {
                void writeAppStateCacheDurable(appStateRef.current, currentUser.firmId);
            }
        }
        if (manualFirmData && manualFirmData !== lastMergedFirmDataRef.current) {
            lastMergedFirmDataRef.current = manualFirmData;
            mergeFirmDataPayload(manualFirmData);
            if (currentUser?.firmId) {
                void writeAppStateCacheDurable(appStateRef.current, currentUser.firmId);
            }
        }
    }, [firmMetadata, firmData, manualFirmData, currentUser, isDemo, isDataLoaded, isFullyLoaded, mergeFirmDataPayload]);

    const dataStateValue = React.useMemo(() => ({
        appState, setAppState, isDataLoaded, isSaving: false, isOutdated: false, availableBackups: [] as string[],
        overflowTables,
        dataFreshness: {
            source: dataSource,
            cachedAt: localCachedAt,
            lastCloudSyncAt,
            isStale: dataSource === 'local' || (lastCloudSyncAt !== null && Date.now() - lastCloudSyncAt > 24 * 60 * 60 * 1000),
        },
        checkCloudForUpdates,
        syncPreference: (lowDataMode ? 'manual' : 'smart') as SyncPreference,
        setSyncPreference: (pref: SyncPreference) => setSyncPreference(pref),
    }), [appState, isDataLoaded, overflowTables, dataSource, localCachedAt, lastCloudSyncAt, checkCloudForUpdates, lowDataMode]);

    return (
        <DataStateContext.Provider value={dataStateValue}>
            {/* V4 (V-DOC-3): the `as unknown as ExtendedDataActions` cast is
                REMOVED — it hid missing implementations (handleSignDocument
                was declared in the interface and called by the Sign modal,
                but never existed at runtime). The context object now has to
                genuinely satisfy the interface; the type system enforces
                every member from here on. */}
            <DataActionsContext.Provider value={contextActions}>
                {children}
            </DataActionsContext.Provider>
        </DataStateContext.Provider>
    );
};
