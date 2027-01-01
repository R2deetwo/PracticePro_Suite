
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DismissIcon, RevertIcon, OfficeBuildingIcon, TrashIcon } from '../../constants';
import { useAuth } from '../../contexts/AuthContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
// PASS 2 §5 (top-bar ONLINE pill = real connection & sync status): the pill
// now reports the offline-queue state — Online / Synced, Syncing… (with a
// pending count) while items replay, and Offline (queued locally) when the
// device has no network. Its popover shows last-synced time and a Sync Now
// button when items are queued. Workspace switching is OUT of the pill on
// desktop/web — the left-sidebar workspace dropdown under the firm name is
// the single switcher surface (its diagnose call now carries the bearer
// session, so it actually lists workspaces).
import { useOfflineQueue, getOfflineQueueLength, getLastSyncedAt, getQueueStats, getReviewItems, retryDeadItem, discardQueueItem, resolveConflictApplyMine, resolveConflictKeepTheirs, type QueueStats } from '../../hooks/useOfflineQueue';
import { Button } from '../ui';

import { Z_CLASS } from '../../overlays/constants';
// Pass 2 §5: the popover sits above the header's local chrome — the
// panelRaise tier (z-60), not a raw literal (UX-18 z-index governance).
const POPOVER_Z = Z_CLASS.panelRaise;

/** Format the last-synced timestamp for the popover (device locale). */
function formatLastSynced(at: number | null): string {
    if (!at) return 'Not synced yet';
    const d = new Date(at);
    const now = Date.now();
    const diffMin = Math.floor((now - at) / 60000);
    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? '' : 's'} ago`;
    const sameDay = new Date(now).toDateString() === d.toDateString();
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return sameDay ? `Today at ${time}` : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`;
}

const ConnectionStatus: React.FC = () => {
  const { currentUser, refreshUser, bearerToken } = useAuth();
  const { matterState } = useMatterState();
  const { coreState, isDataLoaded } = useCoreState();
  const { addToast, isOnline: deviceOnline } = useUI();
  const diagnoseMutation = useMutation(api.myFunctions.diagnoseConnectivity);
  const repairMutation = useMutation(api.myFunctions.repairAccountConnection);
  const deleteFirmMutation = useMutation(api.myFunctions.deleteFirm);
  const { replayQueue } = useOfflineQueue();

  // Status now includes 'network-offline' — distinct from 'offline' (offline MODE)
  // 'connected' = account is linked AND device has network
  // 'network-offline' = device has no network (green dot turns grey)
  // 'offline' = user is in offline MODE (account-level)
  // 'orphaned' = account has no firm
  const [status, setStatus] = useState<'connected' | 'network-offline' | 'offline' | 'orphaned'>('connected');

  // ── Sync status (Pass 2 §5, upgraded by the Offline-First round) ──
  // The pill now reports the DURABLE queue's operation states: pending,
  // sign-in-blocked, dead-letter (needs attention) and conflicts (concurrent
  // server writes preserved for review). getQueueStats is a cheap synchronous
  // read of the in-memory mirror.
  const [pendingCount, setPendingCount] = useState(() =>
    typeof window === 'undefined' ? 0 : getOfflineQueueLength()
  );
  const [stats, setStats] = useState<QueueStats>(() =>
    typeof window === 'undefined' ? { pending: 0, requiresAuth: 0, dead: 0, conflicts: 0 } : getQueueStats()
  );
  const [lastSynced, setLastSynced] = useState<number | null>(() =>
    typeof window === 'undefined' ? null : getLastSyncedAt()
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [showStatusPopover, setShowStatusPopover] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Poll the offline queue + last-synced stamp (cheap mirror reads —
  // the pill needs to reflect queue activity from anywhere in the app).
  useEffect(() => {
    const refresh = () => {
      setPendingCount(getOfflineQueueLength());
      setStats(getQueueStats());
      setLastSynced(getLastSyncedAt());
    };
    refresh();
    const interval = setInterval(refresh, 4000);
    return () => clearInterval(interval);
  }, []);

  // Close the popover on click-outside / Escape.
  useEffect(() => {
    if (!showStatusPopover) return;
    const onPointer = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowStatusPopover(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowStatusPopover(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [showStatusPopover]);

  // Diagnostic Modal State (orphaned / offline-mode recovery only — the
  // connected pill no longer opens workspace diagnostics; the sidebar's
  // workspace dropdown is the switcher surface).
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanResult, setScanResult] = useState<any>(null);

  // Deletion State
  const [firmToDelete, setFirmToDelete] = useState<any>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  const isOfflineMode = currentUser?.id?.startsWith('offline_');
  const isOrphaned = currentUser && !currentUser.firmId && !isOfflineMode;

  useEffect(() => {
    if (isOfflineMode) {
      setStatus('offline');
    } else if (isOrphaned) {
      setStatus('orphaned');
    } else if (!deviceOnline) {
      // Device has no network — show grey "Offline" indicator.
      setStatus('network-offline');
    } else if (isDataLoaded && matterState.matters) {
      setStatus('connected');
    } else {
      setStatus('connected');
    }
  }, [isDataLoaded, currentUser, isOfflineMode, isOrphaned, matterState.matters, deviceOnline]);

  // Auto-Scan whenever the modal is opened (orphaned/offline-mode recovery)
  useEffect(() => {
    if (showDiagnostics && currentUser?.email) {
      runScan();
    } else {
      // Reset states when closed
      setFirmToDelete(null);
      setDeleteConfirmation("");
    }
  }, [showDiagnostics]);

  // RETRY-SCAN FIX (2026-09-14, round 2): diagnoseConnectivity /
  // repairAccountConnection / deleteFirm all enforce the R16 strict bearer
  // session server-side (resolveCaller throws "Unauthenticated" without a
  // valid sessionToken). The calls below previously passed ONLY the email —
  // every scan threw, scanResult stayed null, and the modal forever showed
  // the "Retry Scan" button (the user's "it keeps saying retry scan"
  // complaint). Pass the bearer from AuthContext like every other mutation.
  const runScan = async () => {
    if (!currentUser?.email) {
      window.location.reload();
      return;
    }
    setIsScanning(true);
    setScanResult(null);
    try {
      const result = await diagnoseMutation({
        email: currentUser.email,
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser.email,
      });
      setScanResult(result);
    } catch (e: any) {
      console.error("Scan failed", e);
      addToast("Scan failed: " + (e?.message || "please try again."), { type: 'error' });
    } finally {
      setIsScanning(false);
    }
  };

  const handleConnectFirm = async (firmId: string) => {
    if (!currentUser?.email) return;
    setIsScanning(true);
    try {
      await repairMutation({
        email: currentUser.email,
        targetFirmId: firmId,
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser.email,
      });
      await refreshUser();
      setTimeout(() => {
        setShowDiagnostics(false);
        window.location.reload();
      }, 1000);
    } catch (e) {
      addToast("Failed to connect. Please try again.", { type: 'error' });
      setIsScanning(false);
    }
  };

  const handleDeleteFirm = async () => {
    if (!firmToDelete || !currentUser?.email) return;

    setIsDeleting(true);
    try {
      await deleteFirmMutation({
        firmId: firmToDelete.id,
        confirmed: true,
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser.email,
      });
      setFirmToDelete(null);
      setDeleteConfirmation("");
      // Re-scan to update list
      await runScan();
    } catch (e) {
      addToast("Failed to delete workspace.", { type: 'error' });
    } finally {
      setIsDeleting(false);
    }
  };

  // Prepare list with visual disambiguation for duplicates
  const displayFirms = useMemo(() => {
    if (!scanResult?.availableFirms) return [];

    const firms = [...scanResult.availableFirms];
    const nameCounts: Record<string, number> = {};

    // Sort by creation time if available (oldest first)
    firms.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    return firms.map(firm => {
      const baseName = firm.name;
      if (!nameCounts[baseName]) {
        nameCounts[baseName] = 1;
        return { ...firm, displayName: baseName }; // First one keeps original name
      } else {
        const count = nameCounts[baseName];
        nameCounts[baseName]++;
        return { ...firm, displayName: `${baseName} (${count})` }; // Subsequent get numbered
      }
    });
  }, [scanResult]);

  // ── Review items (dead-letter + conflicts) — loaded when the popover opens
  const [reviewItems, setReviewItems] = useState<{ dead: any[]; conflicts: any[] }>({ dead: [], conflicts: [] });
  useEffect(() => {
    if (!showStatusPopover) return;
    void getReviewItems().then(setReviewItems).catch(() => {});
  }, [showStatusPopover, stats.dead, stats.conflicts]);

  const handleRetryDead = async (id: string) => {
    await retryDeadItem(id);
    setReviewItems(await getReviewItems().catch(() => ({ dead: [], conflicts: [] })));
  };
  const handleDiscardDead = async (id: string) => {
    await discardQueueItem(id);
    setReviewItems(await getReviewItems().catch(() => ({ dead: [], conflicts: [] })));
  };
  const handleConflictMine = async (id: string) => {
    await resolveConflictApplyMine(id);
    setReviewItems(await getReviewItems().catch(() => ({ dead: [], conflicts: [] })));
  };
  const handleConflictTheirs = async (id: string) => {
    await resolveConflictKeepTheirs(id);
    setReviewItems(await getReviewItems().catch(() => ({ dead: [], conflicts: [] })));
  };

  const handleSyncNow = async () => {
    setIsSyncing(true);
    try {
      await replayQueue({ force: true });
    } finally {
      setIsSyncing(false);
      setPendingCount(getOfflineQueueLength());
      setLastSynced(getLastSyncedAt());
    }
  };

  // ── The connected / network-offline pill: real connection & sync state ──
  const isSyncingState = status === 'connected' && pendingCount > 0 && stats.dead === 0 && stats.conflicts === 0;
  const attentionCount = stats.dead + stats.conflicts;

  const renderSyncBadge = () => {
    if (isSyncingState) {
      // Online with queued items — the replay loop is flushing them.
      return (
        <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-sm hover:bg-slate-100 transition-colors dark:hover:bg-zinc-800/60">
          <div className="w-3 h-3 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-2xs font-black text-primary-600 dark:text-primary-400 uppercase tracking-widest hidden sm:inline">
            Syncing… ({pendingCount})
          </span>
        </div>
      );
    }
    if (status === 'connected') {
      return (
        <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-sm hover:bg-slate-100 transition-colors dark:hover:bg-zinc-800/60">
          {attentionCount > 0 || stats.requiresAuth > 0 ? (
            <>
              <div className="w-2 h-2 bg-amber-500 rounded-full shadow-[0_0_8px_rgba(245,158,11,0.5)]"></div>
              <span className="text-2xs font-black text-amber-600 dark:text-amber-400 uppercase tracking-widest hidden sm:inline">
                {attentionCount > 0 ? `${attentionCount} need attention` : `${stats.requiresAuth} awaiting sign-in`}
              </span>
            </>
          ) : (
            <>
              <div className="w-2 h-2 bg-emerald-500 rounded-full shadow-[0_0_8px_rgba(16,185,129,0.5)]"></div>
              <span className="text-2xs font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest hidden sm:inline">Online</span>
            </>
          )}
        </div>
      );
    }
    // network-offline — grey indicator; queued changes (if any) live in the
    // popover ("queued locally"). Attention counts surface too: the user
    // should learn about failed/conflicted work BEFORE reconnecting.
    // Offline-First Part I1 (2026-12-30): ONE subtle pulse on the dot while
    // offline — nothing intrusive (no banner, no modal, no second status
    // component) and none at all under prefers-reduced-motion.
    return (
      <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-sm bg-slate-100 border border-slate-200 hover:bg-slate-200 transition-colors dark:bg-zinc-800/60 dark:border-zinc-700 dark:hover:bg-zinc-800">
        <div data-testid="connection-offline-dot" className="w-2 h-2 bg-slate-400 rounded-full motion-safe:animate-pulse"></div>
        <span className="text-2xs font-black text-slate-500 dark:text-zinc-400 uppercase tracking-widest hidden sm:inline">
          Offline{pendingCount > 0 ? ` · ${pendingCount} queued` : ''}{attentionCount > 0 ? ` · ${attentionCount} need attention` : ''}
        </span>
      </div>
    );
  };

  // ── The sync status popover (compact; no workspace switching here) ──
  const renderStatusPopover = () => (
    <div
      ref={popoverRef}
      className={`absolute right-0 top-full mt-2 ${POPOVER_Z} w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-xl dark:border-zinc-700 dark:bg-zinc-900`}
      role="dialog"
      aria-label="Connection and sync status"
    >
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-2xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Connection &amp; Sync</h3>
        <button
          onClick={() => setShowStatusPopover(false)}
          className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
          aria-label="Close status"
        >
          <DismissIcon className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-slate-500 dark:text-zinc-400">Connection</span>
          {status === 'connected' ? (
            <span className="flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Online
            </span>
          ) : (
            <span className="flex items-center gap-1.5 font-bold text-slate-500 dark:text-zinc-400">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-400" /> Offline
            </span>
          )}
        </div>

        <div className="flex items-center justify-between">
          <span className="text-slate-500 dark:text-zinc-400">Last synced</span>
          <span className="font-semibold text-slate-700 dark:text-zinc-200">{formatLastSynced(lastSynced)}</span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-slate-500 dark:text-zinc-400">Pending changes</span>
          {pendingCount === 0 ? (
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">All synced</span>
          ) : (
            <span className="font-semibold text-amber-600 dark:text-amber-400">
              {pendingCount} queued locally
            </span>
          )}
        </div>

        {/* Needs sign-in — expired session parked items, never dropped */}
        {stats.requiresAuth > 0 && (
          <div className="rounded-md border border-slate-200 dark:border-zinc-700 p-2">
            <p className="text-2xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400 mb-1">
              {stats.requiresAuth} change{stats.requiresAuth > 1 ? 's' : ''} waiting for sign-in
            </p>
            <p className="text-2xs text-slate-400 dark:text-zinc-500">Your session expired while offline. Sign in again and these will sync automatically.</p>
          </div>
        )}

        {/* Conflicts — concurrent server writes preserved for a human decision */}
        {reviewItems.conflicts.length > 0 && (
          <div className="rounded-md border border-amber-200 dark:border-amber-700/50 bg-amber-50/60 dark:bg-amber-900/20 p-2">
            <p className="text-2xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400 mb-1.5">
              {reviewItems.conflicts.length} conflict{reviewItems.conflicts.length > 1 ? 's' : ''} need review
            </p>
            <div className="space-y-2">
              {reviewItems.conflicts.slice(0, 5).map((c) => (
                <div key={c.id} className="text-2xs">
                  <p className="font-semibold text-slate-700 dark:text-zinc-200 truncate">{c.label || c.table}</p>
                  <p className="text-slate-400 dark:text-zinc-500 mb-1">The server copy changed while you were offline. Both versions are preserved.</p>
                  <div className="flex gap-1.5">
                    <Button variant="primary" size="sm" onClick={() => void handleConflictMine(c.id)}>Apply mine</Button>
                    <Button variant="secondary" size="sm" onClick={() => void handleConflictTheirs(c.id)}>Keep theirs</Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Dead-letter — failed changes parked for explicit review (never silently dropped) */}
        {reviewItems.dead.length > 0 && (
          <div className="rounded-md border border-red-200 dark:border-red-700/50 bg-red-50/60 dark:bg-red-900/20 p-2">
            <p className="text-2xs font-bold uppercase tracking-wide text-red-700 dark:text-red-400 mb-1.5">
              {reviewItems.dead.length} change{reviewItems.dead.length > 1 ? 's' : ''} could not be saved
            </p>
            <div className="space-y-2">
              {reviewItems.dead.slice(0, 5).map((d) => (
                <div key={d.id} className="text-2xs">
                  <p className="font-semibold text-slate-700 dark:text-zinc-200 truncate">{d.label || d.mutationName}</p>
                  <p className="text-slate-400 dark:text-zinc-500 mb-1 truncate" title={d.lastError}>{d.lastError || 'The server rejected this change.'}</p>
                  <div className="flex gap-1.5">
                    <Button variant="danger" size="sm" onClick={() => void handleRetryDead(d.id)}>Retry</Button>
                    <Button variant="secondary" size="sm" onClick={() => void handleDiscardDead(d.id)}>Discard</Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {pendingCount > 0 && status === 'connected' && (
          <Button
            variant="primary"
            size="sm"
            className="w-full !mt-3"
            disabled={isSyncing}
            onClick={() => void handleSyncNow()}
          >
            {isSyncing ? 'Syncing…' : `Sync Now (${pendingCount})`}
          </Button>
        )}

        <p className="pt-1 text-2xs leading-relaxed text-slate-400 dark:text-zinc-500">
          {status === 'connected'
            ? 'Your workspace stays live over a secure connection. Changes made offline sync automatically the moment you reconnect.'
            : 'You are offline — changes you make are saved on this device and sync automatically when you reconnect.'}
        </p>
      </div>
    </div>
  );

  // The orphaned / offline-mode recovery trigger label
  const triggerLabel = status === 'offline' ? "Reconnect" : "Find Office";
  const triggerIcon = status === 'offline' ? <RevertIcon className="w-3 h-3 text-amber-600" /> : <OfficeBuildingIcon className="w-3 h-3 text-primary-700" />;
  const triggerColor = status === 'offline' ? 'bg-amber-50 border-amber-200' : 'bg-primary-100 border-primary-300';

  // The Modal Content (orphaned / offline-mode recovery diagnostics)
  const modalContent = showDiagnostics ? (
    <div className={`fixed inset-0 ${Z_CLASS.systemAlert} flex justify-center items-start pt-24 animate-fade-in pointer-events-auto`}>
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={() => !firmToDelete && setShowDiagnostics(false)}
      />

      {/* Modal Card — dark mode compliant per spec:
          bg-slate-900 border border-slate-800 in dark mode,
          bg-white border-slate-200 in light mode. */}
      <div className="relative bg-white dark:bg-slate-900 rounded-md shadow-md border border-slate-200 dark:border-slate-800 w-72 overflow-hidden flex flex-col z-10 max-h-[80vh]">
        <div className="p-3 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-800/60">
          <h3 className="font-bold text-xs text-slate-800 dark:text-slate-100 uppercase tracking-wide">
            {firmToDelete ? "Delete Workspace" : "System Status"}
          </h3>
          {!firmToDelete && (
            <button onClick={() => setShowDiagnostics(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
              <DismissIcon className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-4 overflow-y-auto custom-scrollbar">
          {/* DELETION CONFIRMATION VIEW */}
          {firmToDelete ? (
            <div className="space-y-4 animate-fade-in">
              <div className="p-3 bg-red-50 dark:bg-red-900/30 border border-red-100 dark:border-red-800/50 rounded-lg">
                <p className="text-xs text-red-800 dark:text-red-200 font-medium">
                  Are you sure you want to delete <strong>{firmToDelete.displayName}</strong>? This action cannot be undone.
                </p>
              </div>

              <div>
                <label className="block text-2xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Type "{firmToDelete.displayName}" to confirm:
                </label>
                <input autoComplete="off" data-lpignore="true"
                  type="text"
                  value={deleteConfirmation}
                  onChange={(e) => setDeleteConfirmation(e.target.value)}
                  className="w-full p-2 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  placeholder={firmToDelete.displayName}
                  autoFocus
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  onClick={() => { setFirmToDelete(null); setDeleteConfirmation(""); }}
                  className="px-3 py-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded"
                  disabled={isDeleting}
                >
                  Cancel
                </button>
                <button
                  onClick={handleDeleteFirm}
                  disabled={deleteConfirmation !== firmToDelete.displayName || isDeleting}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                >
                  {isDeleting && <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"></div>}
                  Delete Forever
                </button>
              </div>
            </div>
          ) : (
            /* NORMAL LIST VIEW */
            <>
              {isScanning ? (
                <div className="flex flex-col items-center py-4">
                  <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mb-2"></div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Scanning database...</p>
                </div>
              ) : scanResult ? (
                <div className="space-y-3">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-slate-500 dark:text-slate-400">User Account</span>
                    <span className={scanResult.userFound ? "text-green-600 dark:text-green-400 font-bold" : "text-red-500 dark:text-red-400 font-bold"}>
                      {scanResult.userFound ? "Verified" : "Missing"}
                    </span>
                  </div>

                  <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                    <p className="text-2xs font-bold text-slate-400 dark:text-slate-500 uppercase mb-2">Workspaces</p>
                    {displayFirms.length > 0 ? (
                      <div className="space-y-2">
                        {displayFirms.map((firm: any) => (
                          <div key={firm.id} className="group relative flex justify-between items-center bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/50 rounded-lg p-3 hover:border-slate-300 dark:hover:border-slate-600 transition-colors">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate max-w-[140px]" title={firm.name}>{firm.displayName}</span>

                            {firm.status === 'Linked' ? (
                              <span className="text-2xs text-green-600 dark:text-green-400 font-bold bg-green-50 dark:bg-green-900/30 px-1.5 py-0.5 rounded">Active</span>
                            ) : (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => handleConnectFirm(firm.id)}
                                  className="text-2xs bg-primary-600 hover:bg-primary-700 text-white font-semibold px-3 py-1.5 rounded-sm"
                                >
                                  Connect
                                </button>
                                {/* Delete Button (Visible on Hover) */}
                                <button
                                  onClick={(e) => { e.stopPropagation(); setFirmToDelete(firm); }}
                                  className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                                  title="Delete Workspace"
                                >
                                  <TrashIcon className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400 italic text-center">No workspaces found.</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-center py-6">
                  <button
                    onClick={runScan}
                    className="text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 px-6 py-2.5 rounded-lg shadow-sm transition-all"
                  >
                    {!currentUser?.email ? "Reload to Reconnect" : "Retry Scan"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  ) : null;

  // CONNECTED / NETWORK-OFFLINE: the sync pill + compact status popover.
  // Workspace switching deliberately does NOT live here (Pass 2 §5) — the
  // sidebar workspace dropdown is the one switcher surface.
  if (!showDiagnostics && (status === 'connected' || status === 'network-offline')) {
    return (
      <div className="relative">
        <button
          onClick={() => setShowStatusPopover((o) => !o)}
          title={
            isSyncingState
              ? `Syncing ${pendingCount} change${pendingCount === 1 ? '' : 's'}…`
              : status === 'network-offline'
                ? 'Offline — changes are queued on this device'
                : 'Online — all changes synced'
          }
          aria-expanded={showStatusPopover}
          aria-haspopup="dialog"
          className="focus:outline-none"
        >
          {renderSyncBadge()}
        </button>
        {showStatusPopover && renderStatusPopover()}
      </div>
    );
  }

  return (
    <>
      {/* Trigger Button (orphaned / offline-mode recovery) */}
      <button
        className={`flex flex-col items-center justify-center px-3 py-1 rounded leading-none cursor-pointer border ${triggerColor} shadow-sm transition-all hover:scale-105 active:scale-95`}
        onClick={() => setShowDiagnostics(true)}
        title="Click to troubleshoot connection"
      >
        <div className="relative mb-0.5">{triggerIcon}</div>
        <span className={`text-3xs font-bold uppercase tracking-tight ${status === 'offline' ? 'text-amber-700' : 'text-primary-800'}`}>
          {triggerLabel}
        </span>
      </button>

      {/* Portal the Modal to Body to prevent cropping */}
      {showDiagnostics && createPortal(modalContent, document.body)}
    </>
  );
};

export default ConnectionStatus;
