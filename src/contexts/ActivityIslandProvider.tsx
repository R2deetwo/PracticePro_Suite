/**
 * ActivityIslandProvider — the PRESENTATION COORDINATOR of the PracticePro
 * Activity Island (live-activity upgrade, 2026-12-26).
 *
 * NOT AN AUTHORITATIVE STORE. Every operation stays owned by its originating
 * system; this provider only converts the existing producers' published
 * state into the island's consistent presentation format:
 *
 *   toasts          UIContext.toasts (unchanged callers, unchanged contract)
 *   progress        utils/setupProgress subscriptions (unchanged)
 *   dictation       utils/dictationPresence subscriptions (unchanged)
 *   web updates     hooks/useVersionCheck (this provider is the ONE caller
 *                   in the main app — the retired ToastRefreshNotification
 *                   float is gone; the hook's dedup/refresh/dismiss contract
 *                   is preserved verbatim)
 *   APK updates     hooks/useApkVersionCheck (the retired ApkUpdateBanner is
 *                   gone from the main app; healthy-build gates untouched;
 *                   auth-gated here exactly like the old mount)
 *   sync/outbox     the offline-queue module getters, polled (there is no
 *                   reactive subscription — 4s, the same cadence the header
 *                   pill has always used) + the module's real decision actions
 *   execution       AloaProvider activity (the live turn stage; SUPPRESSED
 *                   while the ALOA panel is open — the panel owns its own
 *                   status display, the island covers the closed-panel case)
 *   skills          the current turn's recorded skill context
 *                   (aloaMessages.metadata.skills), resolved through the
 *                   registered catalogue — never inferred from keywords
 *   packet          utils/packetActivityBridge (DocumentPacketCard live
 *                   drafting + BundleWorkflowPanel persisted manifest)
 *   banners         UIContext.banners (offline / backend-unreachable render
 *                   HERE — the BannerLayer float is retired; addBanner /
 *                   dismissBanner stay for genuinely blocking surfaces)
 *
 * Stable identities: every producer reports under a stable id, so repeated
 * updates replace the existing activity instead of stacking duplicates.
 *
 * PRODUCT SCOPE: the provider resolves the active product from the URL
 * (resolveRecoveryAccent — 'vega' | 'atrium' | hub) and scopes items
 * accordingly. Platform activities are globally visible; a VEGA litigation
 * packet never appears inside ATRIUM or Komplete.
 */
import * as React from 'react';
import { useUI } from './UIContext';
import { useAloa } from './AloaProvider';
import { useAuth } from './AuthContext';
import { useOfflineQueue } from '../hooks/useOfflineQueue';
import { useVersionCheck } from '../hooks/useVersionCheck';
import { useApkVersionCheck } from '../hooks/useApkVersionCheck';
import {
  subscribeProgressTasks,
  subscribeSetupProgress,
  type ProgressTask,
  type SetupProgressState,
} from '../utils/setupProgress';
import {
  subscribeDictation,
  subscribeDictationCompletion,
  type DictationCompletion,
  type DictationPresence,
} from '../utils/dictationPresence';
import { subscribePacketActivities, type PacketActivitySnapshot } from '../utils/packetActivityBridge';
import {
  getQueueStats,
  getLastSyncedAt,
  getReviewItems,
  retryDeadItem,
  discardQueueItem,
  resolveConflictApplyMine,
  resolveConflictKeepTheirs,
} from '../hooks/useOfflineQueue';
import { findSkillSpec } from '../agent-system/skillCatalogue';
import { resolveRecoveryAccent } from '../components/ConvexErrorBoundary';
import {
  buildIslandItems,
  type IslandBannerActivity,
  type IslandItem,
  type IslandSyncActivity,
  type IslandUpdateActivity,
  type ProductScope,
} from '../utils/activityIslandModel';

/** Same cadence the header ConnectionStatus pill has always used — there is
 *  no reactive subscription to the offline queue (module-level mirror). */
const SYNC_POLL_MS = 4000;

interface ActivityIslandContextValue {
  items: IslandItem[];
  expanded: boolean;
  setExpanded: React.Dispatch<React.SetStateAction<boolean>>;
}

interface ActivityIslandContextType extends ActivityIslandContextValue {}

/** Exported for the visual harness (scripts/island-harness) — it mounts the
 *  REAL island component under the REAL context contract with URL-driven
 *  scenarios. Application code should use useActivityIsland()/the provider. */
export const ActivityIslandContext = React.createContext<ActivityIslandContextType | undefined>(undefined);

export const useActivityIsland = (): ActivityIslandContextType => {
  const ctx = React.useContext(ActivityIslandContext);
  if (!ctx) throw new Error('useActivityIsland must be used within an ActivityIslandProvider');
  return ctx;
};

export const ActivityIslandProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { toasts, banners, dismissBanner, isOnline } = useUI();
  const aloa = useAloa();
  const { currentUser } = useAuth();
  const { replayQueue } = useOfflineQueue();
  const version = useVersionCheck();
  const apk = useApkVersionCheck();

  // ── Existing store subscriptions (verbatim from the previous island) ─────
  const [tasks, setTasks] = React.useState<ProgressTask[]>([]);
  const [setup, setSetup] = React.useState<SetupProgressState | null>(null);
  const [dictation, setDictation] = React.useState<DictationPresence | null>(null);
  const [completion, setCompletion] = React.useState<DictationCompletion | null>(null);
  const [packets, setPackets] = React.useState<PacketActivitySnapshot[]>([]);
  const [sync, setSync] = React.useState<IslandSyncActivity | null>(null);
  const [expanded, setExpanded] = React.useState(false);

  React.useEffect(() => subscribeProgressTasks(setTasks), []);
  React.useEffect(() => subscribeSetupProgress(setSetup), []);
  React.useEffect(() => subscribeDictation(setDictation), []);
  React.useEffect(() => subscribeDictationCompletion(setCompletion), []);
  React.useEffect(() => subscribePacketActivities(setPackets), []);

  // ── Sync / outbox presentation (REAL module getters, honest values) ──────
  React.useEffect(() => {
    let alive = true;
    const read = () => {
      if (!alive) return;
      const stats = getQueueStats();
      const lastSyncedAt = getLastSyncedAt();
      const needsReview = stats.dead > 0 || stats.conflicts > 0;
      if (needsReview) {
        void getReviewItems()
          .then((items) => {
            if (!alive) return;
            setSync({
              id: 'sync:offline-queue',
              online: isOnline,
              stats,
              lastSyncedAt,
              review: {
                dead: items.dead.slice(0, 5).map((d) => ({ id: d.id, label: d.label, lastError: d.lastError ?? null })),
                conflicts: items.conflicts.slice(0, 5).map((c) => ({ id: c.id, label: c.label })),
              },
              actions: {
                syncNow: () => void replayQueue({ force: true }),
                retryDead: (id) => void retryDeadItem(id),
                discard: (id) => void discardQueueItem(id),
                applyMine: (id) => void resolveConflictApplyMine(id),
                keepTheirs: (id) => void resolveConflictKeepTheirs(id),
              },
            });
          })
          .catch(() => { /* review detail is best-effort; stats still drive the row */ });
      } else {
        setSync({
          id: 'sync:offline-queue',
          online: isOnline,
          stats,
          lastSyncedAt,
          review: { dead: [], conflicts: [] },
          actions: { syncNow: () => void replayQueue({ force: true }) },
        });
      }
    };
    read();
    const t = window.setInterval(read, SYNC_POLL_MS);
    return () => { alive = false; window.clearInterval(t); };
  }, [isOnline, replayQueue]);

  // ── Web + APK update activities (the hooks keep their own contracts) ─────
  const updates = React.useMemo<IslandUpdateActivity[]>(() => {
    const list: IslandUpdateActivity[] = [];
    if (version.updateAvailable) {
      list.push({
        id: 'web-update',
        channel: 'web',
        title: 'Update available',
        summary: version.remoteTimestamp
          ? `A new version of PracticePro was deployed ${new Date(version.remoteTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Refresh to pick it up — your saved work and preferences are kept.`
          : 'A new version of PracticePro is available. Refresh to pick it up — your saved work and preferences are kept.',
        onPrimary: version.refresh,
        primaryLabel: 'Refresh Now',
        onDismiss: version.dismiss,
        detectedAt: Date.now(),
      });
    }
    if (apk.updateAvailable && currentUser) {
      const sizeMB = apk.apkSizeBytes ? ` · ${(apk.apkSizeBytes / (1024 * 1024)).toFixed(1)} MB` : '';
      list.push({
        id: 'apk-update',
        channel: 'apk',
        title: `App update ${apk.remoteVersion ?? ''} available`,
        summary: sizeMB
          ? `Download the new PracticePro app (${sizeMB.replace(' · ', '')}) from the Play Store download page. Interrupted downloads may fail to install.`
          : 'Download the new PracticePro app from the Play Store download page.',
        onPrimary: apk.downloadUpdate,
        primaryLabel: 'Download Update',
        onDismiss: apk.dismiss,
        detectedAt: Date.now(),
      });
    }
    return list;
  }, [version.updateAvailable, version.remoteTimestamp, version.refresh, version.dismiss,
      apk.updateAvailable, apk.remoteVersion, apk.apkSizeBytes, apk.downloadUpdate, apk.dismiss, currentUser]);

  // ── ALOA execution stage + real skill context ────────────────────────────
  const aloaItem = React.useMemo(() => {
    // The panel owns its own status display while it is open; the island
    // covers the closed-panel case (panel closed mid-generation).
    if (aloa.isPanelOpen) return null;
    const activity = aloa.activity;
    if (!activity) return null;
    // The current turn's recorded skills — the LAST assistant message that
    // carries skill metadata in this conversation. Only REAL recorded
    // context counts; a keyword match or an unselected skill is never a skill.
    const skills: Array<{ key: string; name: string; version: number }> = [];
    for (let i = aloa.messages.length - 1; i >= 0 && skills.length === 0; i--) {
      const meta = (aloa.messages[i] as any)?.metadata;
      const list = meta?.skills;
      if (Array.isArray(list)) {
        for (const entry of list) {
          const key = entry?.skillKey;
          if (!key) continue;
          const spec = findSkillSpec(String(key));
          skills.push({ key: String(key), name: spec?.name ?? String(key), version: Number(entry.version ?? spec?.version ?? 0) });
        }
      }
    }
    return { activity, skills };
  }, [aloa.isPanelOpen, aloa.activity, aloa.messages]);

  // ── Banners → island activities (BannerLayer float retired) ──────────────
  // The 'offline' banner does NOT become an island banner row — the sync
  // activity owns the offline presentation ("Offline · N changes queued"),
  // so the same state is never rendered twice. Backend-unreachable and any
  // future system banners render here.
  const bannerItems = React.useMemo<IslandBannerActivity[]>(() => {
    return banners
      .filter((b) => b.type !== 'offline')
      .map((b) => ({
        id: b.id,
        kind: b.type === 'backend-unreachable' ? 'backend-unreachable' : (b.type as IslandBannerActivity['kind']) ?? 'info',
        message: b.message,
        dismissible: b.dismissible !== false,
        onDismiss: () => dismissBanner(b.id),
      }));
  }, [banners, dismissBanner]);

  // ── Active product scope (URL-resolved; hub/komplete = platform only) ────
  // resolveRecoveryAccent reads the live URL. The provider re-renders on every
  // route-driven context change (viewState/navigation push context updates),
  // so a plain read inside the items memo stays correct without a location
  // listener.
  const items = React.useMemo(() => {
    const accent = resolveRecoveryAccent();
    const activeScope: ProductScope | null = accent === 'vega' ? 'vega' : accent === 'atrium' ? 'atrium' : null;
    return buildIslandItems({
      toasts,
      tasks,
      setup,
      dictation,
      dictationCompletion: completion,
      updates,
      sync,
      aloa: aloaItem,
      packets,
      banners: bannerItems,
      activeScope,
    });
  }, [toasts, tasks, setup, dictation, completion, updates, sync, aloaItem, packets, bannerItems]);

  // Nothing to show → collapse (no decorative chrome, no dead panel).
  React.useEffect(() => {
    if (items.length === 0 && expanded) setExpanded(false);
  }, [items.length, expanded]);

  const value = React.useMemo<ActivityIslandContextType>(
    () => ({ items, expanded, setExpanded }),
    [items, expanded],
  );

  return <ActivityIslandContext.Provider value={value}>{children}</ActivityIslandContext.Provider>;
};

export default ActivityIslandProvider;
