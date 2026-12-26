/**
 * Activity Island visual harness — mounts the REAL component under the real
 * providers' contracts and feeds the REAL stores. See index.html for the
 * URL contract. Dev-only (scripts/ is excluded from tsc); screenshots are
 * produced by scripts/island-harness/island_shots.mjs.
 *
 * LIVE-ACTIVITY (2026-12-26): the island consumes contexts/
 * ActivityIslandProvider (useActivityIsland). The harness reproduces the
 * provider's contract faithfully — same buildIslandItems call, same store
 * subscriptions, same bridge subscription — and injects the LIVE-ACTIVITY
 * scenarios (web/APK update, sync, ALOA stage, packet manifest) through the
 * same presentation snapshots the real producers publish. No mock component;
 * only the provider's data plumbing is stand-in.
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import '../../src/styles/foreground-overrides.css';
import { UIContext } from '../../src/contexts/UIContext';
import { ActivityIslandContext } from '../../src/contexts/ActivityIslandProvider';
import ActivityIsland from '../../src/components/ActivityIsland';
import type { Toast } from '../../src/types';
import { runSetupInBackground, startProgressTask, subscribeProgressTasks, subscribeSetupProgress, type ProgressTask, type SetupProgressState } from '../../src/utils/setupProgress';
import { publishDictation, subscribeDictation, subscribeDictationCompletion, type DictationCompletion, type DictationPresence } from '../../src/utils/dictationPresence';
import { publishPacketActivity, subscribePacketActivities, type PacketActivityDocument, type PacketActivitySnapshot } from '../../src/utils/packetActivityBridge';
import { buildIslandItems, type IslandAloaActivity, type IslandItem, type IslandSyncActivity, type IslandUpdateActivity } from '../../src/utils/activityIslandModel';

const params = new URLSearchParams(window.location.search);
const scenario = params.get('scenario') ?? 'success';
const theme = params.get('theme') ?? 'light';
const skin = params.get('skin') ?? 'none';

const HOLD = 600_000; // harness keeps transient feedback on screen for the screenshot
const noop = () => {};

function initialToasts(): Toast[] {
  switch (scenario) {
    case 'success':
      return [{ id: 1, message: 'Invoice successfully recorded', type: 'success', duration: HOLD }];
    case 'error':
      return [{
        id: 1,
        message: 'Export failed — 3 of 48 documents were unreadable.',
        type: 'error',
        link: { text: 'Retry export', onClick: noop },
        duration: HOLD,
      }];
    case 'warning':
      return [{ id: 1, message: 'Payment is 14 days overdue — a late fee now applies.', type: 'warning', duration: HOLD }];
    case 'mixed':
      return [
        { id: 1, message: 'Invoice successfully recorded', type: 'success', duration: HOLD },
        {
          id: 2,
          message: 'Export failed — 3 of 48 documents were unreadable.',
          type: 'error',
          link: { text: 'Retry export', onClick: noop },
          duration: HOLD,
        },
      ];
    case 'complete':
      return [{ id: 1, message: 'Document saved', type: 'success', duration: HOLD }];
    default:
      return [];
  }
}

function seedStores(): void {
  switch (scenario) {
    case 'progress': {
      const h = startProgressTask('export', 'Exporting documents', noop);
      h.update(82, 128);
      break;
    }
    case 'indeterminate':
      startProgressTask('index', 'Indexing 1,204 documents', noop);
      break;
    case 'failed': {
      const h = startProgressTask('backup', 'Backing up workspace', noop);
      h.fail('Storage almost full — free space, then retry');
      break;
    }
    case 'mixed': {
      const h = startProgressTask('export', 'Exporting documents', noop);
      h.update(82, 128);
      break;
    }
    case 'setup':
      runSetupInBackground(async (report) => {
        report('Contact types', 3, 9);
        await new Promise((resolve) => setTimeout(resolve, 120_000));
      });
      break;
    case 'dictation':
    case 'dictation-low':
    case 'refining':
      publishDictation({
        source: 'vox',
        phase: scenario === 'refining' ? 'transcribing' : 'recording',
        label: 'Vox dictation',
        elapsedMs: 18_000,
        energy: scenario === 'dictation-low' ? 6 : 62,
        stop: scenario === 'refining' ? null : noop,
        queuedReason: null,
      });
      break;
    default:
      break;
  }
}

/** The LIVE-ACTIVITY scenarios — the same presentation snapshots the real
 *  producers hand to the provider (updates from the version-check hooks,
 *  sync from the offline-queue getters, ALOA from AloaProvider, the packet
 *  through the REAL bridge module). */
function liveActivityInputs(): {
  updates: IslandUpdateActivity[];
  sync: IslandSyncActivity | null;
  aloa: IslandAloaActivity | null;
} {
  const updates: IslandUpdateActivity[] = [];
  let sync: IslandSyncActivity | null = null;
  let aloa: IslandAloaActivity | null = null;
  switch (scenario) {
    case 'web-update':
      updates.push({
        id: 'web-update', channel: 'web', title: 'Update available',
        summary: 'A new version of PracticePro was deployed 14:32. Refresh to pick it up — your saved work and preferences are kept.',
        onPrimary: noop, primaryLabel: 'Refresh Now', onDismiss: noop, detectedAt: Date.now(),
      });
      break;
    case 'apk-update':
      updates.push({
        id: 'apk-update', channel: 'apk', title: 'App update 1.0.1232 available',
        summary: 'Download the new PracticePro app (26.4 MB) from the Play Store download page. Interrupted downloads may fail to install.',
        onPrimary: noop, primaryLabel: 'Download Update', onDismiss: noop, detectedAt: Date.now(),
      });
      break;
    case 'sync-offline':
      sync = {
        id: 'sync:offline-queue', online: false,
        stats: { pending: 4, requiresAuth: 0, dead: 0, conflicts: 0 },
        lastSyncedAt: Date.now() - 10 * 60_000,
        review: { dead: [], conflicts: [] },
        actions: {},
      };
      break;
    case 'sync-attention':
      sync = {
        id: 'sync:offline-queue', online: true,
        stats: { pending: 2, requiresAuth: 1, dead: 2, conflicts: 1 },
        lastSyncedAt: Date.now() - 26 * 60_000,
        review: {
          dead: [
            { id: 'd1', label: 'Invoice INV-0142 update', lastError: 'Server rejected the change after 8 attempts' },
            { id: 'd2', label: 'Contact note edit', lastError: 'Session expired — sign in to resume' },
          ],
          conflicts: [{ id: 'c1', label: 'Property record — rent amount' }],
        },
        actions: { syncNow: noop, retryDead: noop, discard: noop, applyMine: noop, keepTheirs: noop },
      };
      break;
    case 'aloa':
      aloa = {
        activity: { id: 'tool:start_drafting', type: 'preparing_draft', label: 'Preparing “Statement of claim” in DraftPro', status: 'active', startedAt: Date.now(), detail: 'Statement of claim' },
        skills: [
          { key: 'procedural_bundle_planning', name: 'Procedural Bundle Planning', version: 3 },
          { key: 'legal_research', name: 'Legal Research', version: 5 },
        ],
      };
      break;
    default:
      break;
  }
  return { updates, sync, aloa };
}

/** Publish the packet scenario through the REAL bridge module. */
function seedPacketScenario(): void {
  if (scenario !== 'packet') return;
  const documents: PacketActivityDocument[] = [
    { docKey: 'writ', title: 'Writ of summons', requirement: 'required', status: 'ready' },
    { docKey: 'soc', title: 'Statement of claim', requirement: 'required', status: 'drafting' },
    { docKey: 'witnesses', title: 'List of witnesses', requirement: 'optional', status: 'queued' },
    { docKey: 'injunction', title: 'Motion for injunction', requirement: 'optional', status: 'pending_generation' },
    { docKey: 'lodgement', title: 'List of documents to be relied on', requirement: 'required', status: 'pending_generation' },
  ];
  const counts = { total: documents.length, ready: 1, drafting: 1, queued: 1, failed: 0 };
  publishPacketActivity({
    id: 'packet:bundle-42',
    title: 'Originating process — Johnson v. Adeyemi',
    status: 'active',
    documents,
    counts,
    savedBundleId: 'bundle-42',
    qcStale: false,
    source: 'workflow',
    onOpenWorkflow: noop,
    skills: [
      { key: 'procedural_bundle_planning', name: 'Procedural Bundle Planning', version: 3 },
      { key: 'legal_research', name: 'Legal Research', version: 5 },
    ],
  });
}

document.documentElement.classList.toggle('dark', theme === 'dark');
const skinClass = skin === 'none' ? '' : `app-skin-${skin}`;

/** The harness's stand-in for ActivityIslandProvider: the SAME arbitration
 *  call and the SAME store subscriptions — no mock island component. */
const HarnessIslandBridge: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { toasts, removeToast } = (React.useContext as any)(UIContext);
  const [tasks, setTasks] = React.useState<ProgressTask[]>([]);
  const [setup, setSetup] = React.useState<SetupProgressState | null>(null);
  const [dictation, setDictation] = React.useState<DictationPresence | null>(null);
  const [completion, setCompletion] = React.useState<DictationCompletion | null>(null);
  const [packets, setPackets] = React.useState<PacketActivitySnapshot[]>([]);
  const [expanded, setExpanded] = React.useState(params.get('expand') === '1');
  const live = React.useMemo(liveActivityInputs, [scenario]);

  React.useEffect(() => subscribeProgressTasks(setTasks), []);
  React.useEffect(() => subscribeSetupProgress(setSetup), []);
  React.useEffect(() => subscribeDictation(setDictation), []);
  React.useEffect(() => subscribeDictationCompletion(setCompletion), []);
  // the REAL bridge subscription — the packet scenario publishes through
  // publishPacketActivity outside React, exactly like the real surfaces do
  React.useEffect(() => subscribePacketActivities(setPackets), []);
  React.useEffect(() => { seedPacketScenario(); }, [scenario]);

  const items = React.useMemo<IslandItem[]>(
    () => buildIslandItems({
      toasts,
      tasks,
      setup,
      dictation,
      dictationCompletion: completion,
      updates: live.updates,
      sync: live.sync,
      aloa: live.aloa,
      packets,
      banners: [],
      activeScope: 'vega',
    }),
    [toasts, tasks, setup, dictation, completion, live, packets],
  );

  const value = React.useMemo(() => ({ items, expanded, setExpanded, removeToast }), [items, expanded, removeToast]);
  return <ActivityIslandContext.Provider value={value as any}>{children}</ActivityIslandContext.Provider>;
};

const Harness: React.FC = () => {
  const [toasts, setToasts] = React.useState<Toast[]>(() => initialToasts());
  const removeToast = React.useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const value = React.useMemo(() => ({ toasts, removeToast }), [toasts, removeToast]) as unknown as React.ContextType<typeof UIContext>;

  React.useEffect(() => {
    seedStores();
  }, []);

  return (
    <>
      <div className={`canvas ${theme}`}>workspace canvas — Activity Island harness ({scenario})</div>
      <div className={`app-root ${skinClass}`}>
        <UIContext.Provider value={value}>
          <HarnessIslandBridge>
            <ActivityIsland />
          </HarnessIslandBridge>
        </UIContext.Provider>
      </div>
    </>
  );
};

createRoot(document.getElementById('root')!).render(<Harness />);
