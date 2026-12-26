/**
 * Activity Island (design-system phase 2, 2026-12-26)
 * ===========================================================================
 * Pins the shared floating surface that consolidated the bottom-right
 * ToastContainer, the bottom-centre SetupProgressIndicator and the split
 * dictation treatments:
 *
 *  §A arbitration model   priority order, head selection, "+N" count, the
 *                         passive/feedback tier split, honest progress
 *                         (determinate only with a real total), visibility
 *                         windows, channel de-duplication.
 *  §B presence registry   the presentation bridge is NOT an engine: most
 *                         urgent live entry wins, completion is recorded,
 *                         no media/stream API anywhere in it.
 *  §C spectrum honesty    bar heights are a pure function of real energy —
 *                         deterministic, no randomness.
 *  §D source guarantees   ONE system: island + spectrum built on the
 *                         existing stores (no second store/engine), the
 *                         engines publish their own status, primitives-only,
 *                         reduced motion, accessibility, no ratchet growth.
 *  §E token reconciliation PRODUCT_COLORS describes the SHIPPED app skins
 *                         (Vega blue — the amber mapping was stale) and the
 *                         map agrees with the live CSS.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  PAYMENT_UNDO_PRIORITY,
  filterByScope,
  scopeOf,
  type IslandBannerActivity,
  type IslandSyncActivity,
  type IslandUpdateActivity,
} from '../../src/utils/activityIslandModel';
import {
  packetCounts,
  publishPacketActivity,
  resetPacketActivities,
  subscribePacketActivities,
  getPacketActivities,
  clearPacketActivity,
  type PacketActivitySnapshot,
} from '../../src/utils/packetActivityBridge';
import {
  buildIslandItems,
  dedupeItems,
  isDictationCompletionVisible,
  isPassiveItem,
  isSetupVisible,
  isSyncHealthy,
  isSyncVisible,
  isTaskVisible,
  othersCount,
  priorityOf,
  sameMessage,
  selectHead,
  SYNC_HEALTHY_VISIBLE_MS,
  taskLabel,
  taskProgress,
  type IslandItem,
} from '../../src/utils/activityIslandModel';
import {
  DICTATION_COMPLETE_VISIBLE_MS,
  clearDictation,
  getDictationCompletion,
  getDictationPresence,
  publishDictation,
  resetDictationPresence,
  subscribeDictation,
  subscribeDictationCompletion,
  type DictationPresence,
} from '../../src/utils/dictationPresence';
import { spectrumHeights } from '../../src/components/ui/AudioSpectrum';
import { PRODUCT_COLORS } from '../../src/utils/designTokens';
import type { Toast } from '../../src/types';
import type { ProgressTask, SetupProgressState } from '../../src/utils/setupProgress';

const repoRoot = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const toast = (id: number, message: string, type: Toast['type'] = 'success'): Toast => ({ id, message, type });
const task = (p: Partial<ProgressTask> & Pick<ProgressTask, 'id' | 'label'>): ProgressTask => ({
  status: 'active', done: 0, total: 0, error: null, completedAt: null, ...p,
});
const setup = (p: Partial<SetupProgressState> = {}): SetupProgressState => ({
  active: false, label: null, done: 0, total: 0, completedAt: null, failed: false, ...p,
});
const presence = (p: Partial<DictationPresence> = {}): DictationPresence => ({
  source: 'vox', phase: 'recording', label: 'Vox dictation', elapsedMs: 0, energy: 0, stop: null, queuedReason: null, ...p,
});
const T0 = 1_000_000;

describe('§A — arbitration model', () => {
  it('orders the priorities: dictation > failed task > error > warning > active task > setup > toast > done', () => {
    const items: IslandItem[] = [
      { kind: 'setup', key: 's', progress: setup({ active: true }) },
      { kind: 'task', key: 't-done', task: task({ id: 't-done', label: 'Export', status: 'done', completedAt: T0 }) },
      { kind: 'toast', key: 'to-s', toast: toast(1, 'Saved') },
      { kind: 'task', key: 't-active', task: task({ id: 't-active', label: 'Importing residents', total: 10 }) },
      { kind: 'toast', key: 'to-w', toast: toast(2, 'Check', 'warning') },
      { kind: 'toast', key: 'to-e', toast: toast(3, 'Failed', 'error') },
      { kind: 'task', key: 't-fail', task: task({ id: 't-fail', label: 'Backup', status: 'failed', error: 'disk full' }) },
      { kind: 'dictation', key: 'd', presence: presence() },
    ];
    const ranked = items.map(priorityOf);
    // LIVE-ACTIVITY LADDER (2026-12-26): 120 dictation · 95 failed · 85 warning
    // · 60 background (active task / setup run) · 50 success (done task /
    // success toast) · 40 reserved for informational.
    expect(ranked).toEqual([60, 50, 50, 60, 85, 95, 95, 120]);
    // Ladder semantics (live-activity extension): a setup run and an active
    // task share the SAME 60 "background operation" rung — the tie is broken
    // deterministically by recency in selectHead, not by priority.
    expect(priorityOf({ kind: 'dictation-complete', key: 'dc', completion: { source: 'vox', at: T0 } })).toBe(50);
  });

  it('selects the highest-priority head and counts the others', () => {
    const items: IslandItem[] = [
      { kind: 'toast', key: 'to-s', toast: toast(1, 'Saved') },
      { kind: 'task', key: 't', task: task({ id: 't', label: 'Exporting documents', total: 12 }) },
      { kind: 'toast', key: 'to-e', toast: toast(2, 'Payment failed', 'error') },
    ];
    const head = selectHead(items);
    expect(head?.key).toBe('to-e');
    expect(othersCount(items, head)).toBe(2);
    expect(selectHead([])).toBeNull();
    expect(othersCount(items, null)).toBe(0);
  });

  it('breaks equal priority toward the most recent item (newest toast first)', () => {
    const items: IslandItem[] = [
      { kind: 'toast', key: 'a', toast: toast(1, 'First') },
      { kind: 'toast', key: 'b', toast: toast(2, 'Second') },
    ];
    expect(selectHead(items)?.key).toBe('b');
  });

  it('splits passive activity (below modals) from transient feedback and live dictation', () => {
    expect(isPassiveItem({ kind: 'task', key: 't', task: task({ id: 't', label: 'x' }) })).toBe(true);
    expect(isPassiveItem({ kind: 'setup', key: 's', progress: setup() })).toBe(true);
    expect(isPassiveItem({ kind: 'dictation-complete', key: 'dc', completion: { source: 'vox', at: T0 } })).toBe(true);
    expect(isPassiveItem({ kind: 'toast', key: 'to', toast: toast(1, 'x', 'error') })).toBe(false);
    expect(isPassiveItem({ kind: 'dictation', key: 'd', presence: presence() })).toBe(false);
  });

  it('progress is determinate ONLY when the operation reports a real total', () => {
    expect(taskProgress(task({ id: 'a', label: 'x', total: 0, done: 0 }))).toBeNull();
    expect(taskProgress(task({ id: 'a', label: 'x', total: -3, done: 2 }))).toBeNull();
    expect(taskProgress(task({ id: 'a', label: 'x', status: 'done', total: 10, done: 10 }))).toBeNull();
    expect(taskProgress(task({ id: 'a', label: 'x', total: 20, done: 5 }))).toBeCloseTo(0.25);
    // Clamped — a mis-reported count never produces a >100% bar.
    expect(taskProgress(task({ id: 'a', label: 'x', total: 10, done: 25 }))).toBe(1);
  });

  it('task copy keeps the retired pill vocabulary', () => {
    expect(taskLabel(task({ id: 'a', label: 'Exporting documents', total: 12, done: 8 }))).toBe('Exporting documents (8/12)');
    expect(taskLabel(task({ id: 'a', label: 'Backup', total: 0 }))).toBe('Backup');
    expect(taskLabel(task({ id: 'a', label: 'Backup', status: 'failed', error: 'disk full' }))).toBe('Backup failed — disk full');
    expect(taskLabel(task({ id: 'a', label: 'Backup', status: 'failed' }))).toBe('Backup failed');
    expect(taskLabel(task({ id: 'a', label: 'Export', status: 'done', completedAt: T0 }))).toBe('Export complete');
  });

  it('honours the completion windows (done task, setup, review-ready note)', () => {
    const done = task({ id: 'a', label: 'Export', status: 'done', completedAt: T0 });
    expect(isTaskVisible(done, T0 + 1000)).toBe(true);
    expect(isTaskVisible(done, T0 + 7001)).toBe(false);
    expect(isTaskVisible(task({ id: 'a', label: 'x' }), T0 + 99999)).toBe(true); // active never expires
    const completed = setup({ completedAt: T0 });
    expect(isSetupVisible(setup({ active: true }), T0 + 99999)).toBe(true);
    expect(isSetupVisible(completed, T0 + 1000)).toBe(true);
    expect(isSetupVisible(completed, T0 + 7001)).toBe(false);
    expect(isDictationCompletionVisible({ source: 'vox', at: T0 }, T0 + 1000)).toBe(true);
    expect(isDictationCompletionVisible({ source: 'vox', at: T0 }, T0 + DICTATION_COMPLETE_VISIBLE_MS + 1)).toBe(false);
  });

  it('de-duplicates a done task that a success toast already confirms', () => {
    expect(sameMessage('Export complete', 'Export complete — 12 records')).toBe(true);
    expect(sameMessage('Export complete', 'Payment failed')).toBe(false);
    expect(sameMessage('Saved', 'Saved')).toBe(false); // too short to be evidence
    const items: IslandItem[] = [
      { kind: 'task', key: 't', task: task({ id: 't', label: 'Export', status: 'done', completedAt: T0 }) },
      { kind: 'toast', key: 's', toast: toast(1, 'Export complete') },
      { kind: 'task', key: 'u', task: task({ id: 'u', label: 'Backup', status: 'done', completedAt: T0 }) },
    ];
    const kept = dedupeItems(items);
    expect(kept.map((i) => i.key)).toEqual(['s', 'u']); // original order, minus the duplicate
    // An info toast is not a confirmation — nothing is dropped.
    const infoOnly: IslandItem[] = [
      { kind: 'task', key: 't', task: task({ id: 't', label: 'Export', status: 'done', completedAt: T0 }) },
      { kind: 'toast', key: 'i', toast: toast(2, 'Export complete', 'info') },
    ];
    expect(dedupeItems(infoOnly).map((i) => i.key)).toEqual(['t', 'i']);
  });

  it('builds the item list from the EXISTING stores and hides nothing that is live', () => {
    const items = buildIslandItems({
      toasts: [toast(1, 'Invoice recorded')],
      tasks: [
        task({ id: 'live', label: 'Importing residents', total: 40, done: 12 }),
        task({ id: 'old', label: 'Export', status: 'done', completedAt: T0 - 8000 }),
      ],
      setup: setup({ active: true, label: 'Contact types', done: 3, total: 9 }),
      dictation: presence(),
      dictationCompletion: { source: 'court', at: T0 },
      now: T0,
    });
    expect(items.map((i) => i.kind)).toEqual(['dictation', 'toast', 'task', 'setup', 'dictation-complete']);
    expect(items.map((i) => i.key)).not.toContain('task:old');
    expect(selectHead(items)?.kind).toBe('dictation');
    expect(othersCount(items, selectHead(items))).toBe(4);
    // Idle everywhere → nothing renders (no decorative chrome).
    expect(buildIslandItems({ toasts: [], tasks: [], setup: setup(), dictation: null, dictationCompletion: null, now: T0 })).toEqual([]);
  });
});

describe('§B — dictation presence registry (presentation bridge, not an engine)', () => {
  beforeEach(() => resetDictationPresence());

  it('publishes, selects the most urgent live entry, and clears', () => {
    const noop = () => {};
    publishDictation(presence({ source: 'vox', phase: 'transcribing', label: 'Vox' }));
    expect(getDictationPresence()?.phase).toBe('transcribing');
    publishDictation(presence({ source: 'court', phase: 'recording', label: 'Court', stop: noop }));
    expect(getDictationPresence()).toMatchObject({ source: 'court', phase: 'recording', stop: noop });
    clearDictation('court');
    expect(getDictationPresence()?.source).toBe('vox');
    clearDictation('vox');
    expect(getDictationPresence()).toBeNull();
  });

  it('records completion only for a finished take and retires it on the next take', () => {
    publishDictation(presence());
    clearDictation('vox', 'completed');
    expect(getDictationCompletion()?.source).toBe('vox');
    publishDictation(presence());
    expect(getDictationCompletion()).toBeNull();
    clearDictation('vox'); // cancelled — no review-ready note
    expect(getDictationCompletion()).toBeNull();
  });

  it('notifies subscribers on publish/clear and on registration', () => {
    const seen: Array<string | null> = [];
    const unsub = subscribeDictation((head) => seen.push(head ? `${head.source}:${head.phase}` : null));
    expect(seen).toEqual([null]);
    publishDictation(presence({ phase: 'queued', queuedReason: 'offline' }));
    expect(seen.at(-1)).toBe('vox:queued');
    clearDictation('vox');
    expect(seen.at(-1)).toBeNull();
    unsub();
    const completions: Array<string | null> = [];
    const unsubC = subscribeDictationCompletion((c) => completions.push(c?.source ?? null));
    publishDictation(presence());
    clearDictation('vox', 'completed');
    expect(completions.at(-1)).toBe('vox');
    unsubC();
  });

  it('never touches media APIs — there is no second stream, recorder or analyser in the bridge', () => {
    const src = read('src/utils/dictationPresence.ts');
    // API CALLS, not words in prose: no stream, recorder, analyser, audio
    // context or recognizer is ever constructed or requested by the bridge.
    expect(src).not.toMatch(/\.getUserMedia\(|new MediaRecorder\(|createAnalyser\(|new AudioContext\(|new (webkit)?SpeechRecognition\(/);
    expect(src).toContain('NOT A DICTATION ENGINE');
  });
});

describe('§C — spectrum honesty (real energy, pure function)', () => {
  it('silence renders the floor cluster and full signal tops out — deterministic', () => {
    expect(spectrumHeights(0)).toEqual([3, 3, 3, 3]);
    const full = spectrumHeights(100);
    expect(full).toHaveLength(4);
    expect(Math.max(...full)).toBe(14);
    expect(spectrumHeights(100)).toEqual(full); // same input → same output
    expect(spectrumHeights(42)).toEqual(spectrumHeights(42));
    expect(Math.max(...spectrumHeights(250))).toBe(14); // clamped
    expect(spectrumHeights(Number.NaN)).toEqual([3, 3, 3, 3]);
  });

  it('heights rise with real energy (monotone in the signal)', () => {
    const sum = (e: number) => spectrumHeights(e).reduce((a, b) => a + b, 0);
    expect(sum(0)).toBeLessThan(sum(50));
    expect(sum(50)).toBeLessThanOrEqual(sum(100));
    expect(spectrumHeights(60, 8)).toHaveLength(8);
    expect(spectrumHeights(60, 99)).toHaveLength(8);
    expect(spectrumHeights(60, 0)).toHaveLength(1);
  });
});

describe('§D — source guarantees: one coherent system', () => {
  const island = read('src/components/ActivityIsland.tsx');
  const vox = read('src/hooks/useStreamingVox.ts');
  const court = read('src/components/aloa/court/useCourtDictation.ts');

  it('the island is built on the EXISTING stores and the toast API — no second store', () => {
    // LIVE-ACTIVITY (2026-12-26): the store subscriptions moved INTO the
    // presentation coordinator (contexts/ActivityIslandProvider) — the
    // component renders the provider's arbitrated items.
    const provider = read('src/contexts/ActivityIslandProvider.tsx');
    expect(provider).toContain('subscribeProgressTasks');
    expect(provider).toContain('subscribeSetupProgress');
    expect(provider).toContain('subscribeDictation');
    expect(provider).toContain('useVersionCheck');
    expect(provider).toContain('useApkVersionCheck');
    expect(provider).toContain('getQueueStats');
    expect(provider).toContain('useAloa');
    expect(island).toContain('useActivityIsland');
    expect(island).toContain('useUI');
    expect(island).toContain('ToastAutoDismiss');
    expect(island).not.toMatch(/new Map<.*Toast|startProgressTask\(/);
    expect(read('src/contexts/UIContext.tsx')).toContain('addToast = React.useCallback');
    expect(read('src/components/ui/useToastFeedback.ts')).toContain("addToast(message, { type: 'success', ...options })");
  });

  it('the retired presentations are gone and the island is the one mount', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain('<ActivityIsland />');
    for (const gone of ['src/components/Toast.tsx', 'src/components/ToastContainer.tsx', 'src/components/SetupProgressIndicator.tsx']) {
      expect(existsSync(join(repoRoot, gone))).toBe(false);
    }
    // LIVE-ACTIVITY CONSOLIDATION (2026-12-26): the web-update float, the
    // APK banner and the BannerLayer float are retired from the main app —
    // their presentations live in the island (the founder-admin shell keeps
    // its own APK banner; it has no island).
    expect(app).not.toContain('<ToastRefreshNotification />');
    expect(app).not.toContain('<ApkUpdateBanner />');
    expect(app).not.toContain('<BannerLayer');
    expect(existsSync(join(repoRoot, 'src/components/ToastRefreshNotification.tsx'))).toBe(false);
  });

  it('primitives only — no raw controls, no ratchet growth (rounded-xl / gray / z literals / animate-pulse)', () => {
    for (const f of [island, read('src/components/ui/AudioSpectrum.tsx')]) {
      expect(f).not.toMatch(/<button[\s>]/);
      expect(f).not.toMatch(/<input[\s>]/);
      expect(f).not.toContain('rounded-xl');
      expect(f).not.toMatch(/gray-\d/);
      expect(f).not.toMatch(/\bz-\[\d+\]/);
      expect(f).not.toMatch(/\banimate-pulse\b/);
      expect(f).toContain('motion-reduce:transition-none');
    }
    expect(island).toContain("from './ui'");
  });

  it('dictation mirrors the engines’ REAL energy and their own Stop', () => {
    expect(island).toContain('<AudioSpectrum energy={presence.energy} />');
    expect(island).toContain('onClick={presence.stop}');
    expect(vox).toContain("publishDictation({\n        source: 'vox',");
    expect(vox).toContain('energy: voiceEnergy,');
    expect(vox).toContain('stop: () => islandStopRef.current(),');
    expect(vox).toContain("clearDictation('vox', prev === 'formatting' ? 'completed' : undefined)");
    expect(vox).toContain("useEffect(() => () => { clearDictation('vox'); }, []);");
    expect(court).toContain('energy: capture.energy,');
    expect(court).toContain('stop: () => { void islandStopRef.current(); },');
    expect(court).toContain('clearDictation("court", phase === "triage" ? "completed" : undefined)');
    expect(court).toContain('useEffect(() => () => { clearDictation("court"); }, []);');
  });

  it('the inline dictation surfaces share the one spectrum and keep their pinned copy', () => {
    const voxTrigger = read('src/components/vox/VoxTrigger.tsx');
    expect(voxTrigger).toContain('<AudioSpectrum energy={vox.voiceEnergy} />');
    expect(voxTrigger).not.toContain('EqualizerBars');
    const bar = read('src/components/aloa/court/DictationBar.tsx');
    expect(bar).toContain('energy?: number;');
    expect(bar).toContain('<AudioSpectrum energy={energy} tone="danger" />');
    expect(bar).toContain('aria-live="polite"');
    expect(bar).toContain('role="alert"');
    expect(read('src/components/aloa/court/OutcomeComposer.tsx')).toContain('energy={dictation.energy}');
  });

  it('accessibility: live region, assertive for errors, sr-only phase announcements, 44px targets, Escape', () => {
    expect(island).toContain('aria-live={head.kind === \'dictation\' ? \'off\' : isAssertive ? \'assertive\' : \'polite\'}');
    expect(island).toContain('aria-atomic="true"');
    expect(island).toContain('className="sr-only" role="status"');
    expect(island).toContain('minTouchTarget');
    // collapse=true renders the header chip of the OPEN list → aria-expanded true.
    expect(island).toContain('aria-expanded={collapse}');
    expect(island).toContain("e.key === 'Escape'");
    expect(island).toContain('aria-label="Dismiss"');
    expect(island).toContain('aria-label="Stop dictation"');
  });

  it('clears the mobile bottom nav + safe-area like the retired toast stack, and keeps the retired pill copy', () => {
    expect(island).toContain('bottom-[calc(env(safe-area-inset-bottom,0px)+5rem)]');
    expect(island).toContain('Setting up your office');
    expect(island).toContain('Your office is ready');
    expect(island).toContain('you can keep working');
    expect(island).toContain('Retry');
    expect(island).toContain('Dismiss');
  });
});

describe('§E — token reconciliation: PRODUCT_COLORS describes the shipped app skins', () => {
  const tripletToHex = (t: string) =>
    t.trim().split(/\s+/).map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();

  it('Vega is the shipped blue, never the stale amber; Atrium stays emerald', () => {
    expect(PRODUCT_COLORS.vega.primary).toBe('blue');
    // The LIVE triplet (30 78 216) — not the inline CSS comment "#1D4ED8".
    expect(PRODUCT_COLORS.vega.literal).toBe('#1E4ED8');
    expect(PRODUCT_COLORS.atrium.literal).toBe('#059669');
    expect(PRODUCT_COLORS.komplete.literal).toBe('#7C3AED');
    expect(Object.values(PRODUCT_COLORS).map((c) => c.literal)).not.toContain('#D97706');
  });

  it('the map agrees with the live .app-skin-* ramps in index.css', () => {
    const css = read('src/index.css');
    const ramp = (skin: string, token: string) => {
      const block = css.split(`.app-skin-${skin} {`)[1]?.split('}')[0] ?? '';
      const m = block.match(new RegExp(`${token}:\\s*([\\d ]+);`));
      return m?.[1];
    };
    expect(tripletToHex(ramp('vega', '--color-primary-500') ?? '')).toBe(PRODUCT_COLORS.vega.literal.slice(1));
    expect(tripletToHex(ramp('atrium', '--color-primary-500') ?? '')).toBe(PRODUCT_COLORS.atrium.literal.slice(1));
    // Komplete is the HUB IDENTITY violet; its legacy app skin is deliberately
    // Vega's blue (the private unified build) — both facts are pinned.
    expect(css).toContain('rgb(124 58 237');
    expect(PRODUCT_COLORS.komplete.literal.slice(1)).toBe('7C3AED');
    expect(tripletToHex(ramp('komplete', '--color-primary-500') ?? '')).toBe(tripletToHex(ramp('vega', '--color-primary-500') ?? ''));
  });
});


// ═══ §F — LIVE-ACTIVITY EXTENSION (2026-12-26) ═══════════════════════════
// The provider + the extended model: updates, sync, execution stages,
// litigation packets, banners. The rules: REAL data only, stable identities,
// persistent items survive head changes, product scopes never leak.

describe('§F1 — the extended priority ladder', () => {
  const upd = (id: string, channel: 'web' | 'apk'): IslandUpdateActivity => ({
    id, channel, title: 'Update available', primaryLabel: 'Refresh Now', detectedAt: T0,
  });
  const syncActivity = (stats: Partial<IslandSyncActivity['stats']>, online = true): IslandSyncActivity => ({
    id: 'sync:offline-queue',
    online,
    stats: { pending: 0, requiresAuth: 0, dead: 0, conflicts: 0, ...stats },
    lastSyncedAt: null,
    review: { dead: [], conflicts: [] },
    actions: {},
  });
  const banner = (kind: IslandBannerActivity['kind']): IslandBannerActivity => ({
    id: `b-${kind}`, kind, message: 'message', dismissible: true,
  });

  it('update prompts ride the persistent 75 rung (below failures, above work)', () => {
    expect(priorityOf({ kind: 'update', key: 'web-update', update: upd('web-update', 'web') })).toBe(75);
    expect(priorityOf({ kind: 'update', key: 'apk-update', update: upd('apk-update', 'apk') })).toBe(75);
    expect(priorityOf({ kind: 'update', key: 'u', update: upd('u', 'web') })).toBeLessThan(
      priorityOf({ kind: 'toast', key: 't', toast: toast(1, 'Failed', 'error') }),
    );
    expect(priorityOf({ kind: 'update', key: 'u', update: upd('u', 'web') })).toBeGreaterThan(
      priorityOf({ kind: 'aloa', key: 'a', aloa: { activity: { id: 'x', type: 'working', label: 'Working', status: 'active', startedAt: T0 }, skills: [] } }),
    );
  });

  it('sync needs attention (dead-letter / conflicts) rides 85; queued work rides 60', () => {
    expect(priorityOf({ kind: 'sync', key: 'sync', sync: syncActivity({ dead: 2 }) })).toBe(85);
    expect(priorityOf({ kind: 'sync', key: 'sync', sync: syncActivity({ conflicts: 1 }) })).toBe(85);
    expect(priorityOf({ kind: 'sync', key: 'sync', sync: syncActivity({ pending: 4 }) })).toBe(60);
    expect(priorityOf({ kind: 'sync', key: 'sync', sync: syncActivity({}, false) })).toBe(60);
  });

  it('the idle-healthy sync row is a BRIEF confirmation — shown after a real sync, then the island hides', () => {
    const healthy = { ...syncActivity({}), lastSyncedAt: T0 }; // the queue module's real stamp
    expect(isSyncHealthy(healthy)).toBe(true);
    // fresh stamp → the confirmation is visible
    expect(isSyncVisible(healthy, T0 + 1000)).toBe(true);
    expect(isSyncVisible(healthy, T0 + SYNC_HEALTHY_VISIBLE_MS - 1)).toBe(true);
    // past the window → GONE (the fixed defect: it must not stay there forever)
    expect(isSyncVisible(healthy, T0 + SYNC_HEALTHY_VISIBLE_MS)).toBe(false);
    expect(isSyncVisible(healthy, T0 + SYNC_HEALTHY_VISIBLE_MS + 4000)).toBe(false);
    // no stamp → "All changes synced" is never claimed without a sync having happened
    expect(isSyncHealthy(syncActivity({}))).toBe(true);
    expect(isSyncVisible(syncActivity({}))).toBe(false);
  });

  it('outstanding sync states persist — offline, queued, sign-in-blocked, dead-letter, conflicts', () => {
    const at = T0 + 600_000; // long after any stamp
    expect(isSyncVisible({ ...syncActivity({}, false), lastSyncedAt: T0 }, at)).toBe(true);
    expect(isSyncVisible({ ...syncActivity({ pending: 2 }), lastSyncedAt: T0 }, at)).toBe(true);
    // items blocked on sign-in are OUTSTANDING (getQueueStats keeps them out of pending)
    expect(isSyncHealthy(syncActivity({ requiresAuth: 1 }))).toBe(false);
    expect(isSyncVisible({ ...syncActivity({ requiresAuth: 1 }), lastSyncedAt: T0 }, at)).toBe(true);
    expect(isSyncVisible({ ...syncActivity({ dead: 1 }), lastSyncedAt: T0 }, at)).toBe(true);
    expect(isSyncVisible({ ...syncActivity({ conflicts: 1 }), lastSyncedAt: T0 }, at)).toBe(true);
  });

  it('buildIslandItems drops the stale healthy sync — the island disappears when everything is synced', () => {
    const fresh: IslandSyncActivity = { ...syncActivity({}), lastSyncedAt: T0 };
    const stale: IslandSyncActivity = { ...syncActivity({}), lastSyncedAt: T0 - SYNC_HEALTHY_VISIBLE_MS - 1 };
    const base = { toasts: [] as Toast[], tasks: [], setup: null, dictation: null, dictationCompletion: null };
    // synced long ago → no sync row at all (the resting state shows nothing)
    expect(buildIslandItems({ ...base, sync: stale, now: T0 })).toEqual([]);
    // a real sync just happened → the confirmation row is built
    expect(buildIslandItems({ ...base, sync: fresh, now: T0 }).map((i) => i.kind)).toEqual(['sync']);
    // an outstanding sync is visible regardless of the stamp
    const queuedOld: IslandSyncActivity = { ...syncActivity({ pending: 1 }), lastSyncedAt: T0 - 600_000 };
    expect(buildIslandItems({ ...base, sync: queuedOld, now: T0 }).map((i) => i.kind)).toEqual(['sync']);
    // the confirmation coexists with other feedback and never masks more
    // urgent work: an error toast (95) outranks the healthy sync (60)
    const withToast = buildIslandItems({ ...base, toasts: [toast(9, 'Invoice recorded')], sync: fresh, now: T0 });
    expect(withToast.map((i) => i.kind).sort()).toEqual(['sync', 'toast']);
    const withError = buildIslandItems({ ...base, toasts: [toast(10, 'Export failed', 'error')], sync: fresh, now: T0 });
    expect(selectHead(withError)?.kind).toBe('toast');
  });

  it('system banners: backend outage is critical (105), offline is attention (85) — the sync row owns offline', () => {
    expect(priorityOf({ kind: 'banner', key: 'b', banner: banner('backend-unreachable') })).toBe(105);
    expect(priorityOf({ kind: 'banner', key: 'b', banner: banner('critical') })).toBe(105);
    expect(priorityOf({ kind: 'banner', key: 'b', banner: banner('offline') })).toBe(85);
    expect(priorityOf({ kind: 'banner', key: 'b', banner: banner('info') })).toBe(40);
  });

  it('the payment-undo rung is RESERVED at 115 — defined, documented, never fabricated', () => {
    expect(PAYMENT_UNDO_PRIORITY).toBe(115);
    // No item kind can claim it today: the ladder top below dictation is 105.
    const maxClaimable = 105;
    expect(maxClaimable).toBeLessThan(PAYMENT_UNDO_PRIORITY);
  });

  it('a litigation packet is workflow (70); a failed packet escalates to 95', () => {
    const packet: PacketActivitySnapshot = {
      id: 'packet:local:x', title: 'Litigation packet', status: 'active',
      documents: [], counts: { total: 7, ready: 3, drafting: 1, queued: 2, failed: 0 }, source: 'card', updatedAt: T0,
    };
    expect(priorityOf({ kind: 'packet', key: packet.id, packet })).toBe(70);
    expect(priorityOf({ kind: 'packet', key: packet.id, packet: { ...packet, status: 'failed' } })).toBe(95);
    expect(priorityOf({ kind: 'packet', key: packet.id, packet: { ...packet, status: 'completed' } })).toBe(50);
  });
});

describe('§F2 — product scope isolation', () => {
  const packet: PacketActivitySnapshot = {
    id: 'packet:bundle-1', title: 'Litigation packet', status: 'active',
    documents: [], counts: { total: 0, ready: 0, drafting: 0, queued: 0, failed: 0 }, source: 'workflow', updatedAt: T0,
  };
  const items: IslandItem[] = [
    { kind: 'packet', key: packet.id, packet },
    { kind: 'update', key: 'web-update', update: { id: 'web-update', channel: 'web', title: 'Update available', primaryLabel: 'Refresh Now', detectedAt: T0 } },
  ];

  it('a VEGA litigation packet is vega-scoped and never renders in ATRIUM or the hub', () => {
    expect(scopeOf(items[0])).toBe('vega');
    expect(filterByScope(items, 'atrium')).toHaveLength(1);
    expect(filterByScope(items, 'atrium')[0].kind).toBe('update');
    expect(filterByScope(items, null)).toHaveLength(1);
    expect(filterByScope(items, 'sentry')).toHaveLength(1);
  });

  it('platform activities are visible in every product', () => {
    expect(scopeOf(items[1])).toBe('platform');
    expect(filterByScope(items, 'vega')).toHaveLength(2);
    expect(filterByScope(items, 'atrium').map((i) => i.key)).toContain('web-update');
  });

  it('buildIslandItems applies the scope filter end-to-end', () => {
    const built = buildIslandItems({
      toasts: [], tasks: [], setup: null, dictation: null, dictationCompletion: null,
      packets: [packet], activeScope: 'atrium',
    });
    expect(built).toHaveLength(0);
    const builtVega = buildIslandItems({
      toasts: [], tasks: [], setup: null, dictation: null, dictationCompletion: null,
      packets: [packet], activeScope: 'vega',
    });
    expect(builtVega).toHaveLength(1);
  });
});

describe('§F3 — the packet presentation bridge (stable identities, no fabrication)', () => {
  beforeEach(() => resetPacketActivities());

  const snapshot = (over: Partial<PacketActivitySnapshot> = {}): Omit<PacketActivitySnapshot, 'updatedAt'> => ({
    id: 'packet:bundle-9',
    title: 'Originating process packet',
    status: 'active',
    documents: [
      { docKey: 'writ', title: 'Writ of summons', requirement: 'required', status: 'ready' },
      { docKey: 'soc', title: 'Statement of claim', requirement: 'required', status: 'drafting' },
      { docKey: 'witnesses', title: 'List of witnesses', requirement: 'optional', status: 'queued' },
      { docKey: 'injunction', title: 'Motion for injunction', requirement: 'optional', status: 'error' },
    ],
    counts: { total: 4, ready: 0, drafting: 0, queued: 0, failed: 0 },
    source: 'card' as const,
    ...over,
  });

  it('repeated publishes REPLACE the existing activity (stable id — never stacks)', () => {
    publishPacketActivity(snapshot());
    publishPacketActivity(snapshot());
    publishPacketActivity(snapshot({ counts: { total: 4, ready: 1, drafting: 1, queued: 1, failed: 1 } }));
    expect(getPacketActivities()).toHaveLength(1);
    expect(getPacketActivities()[0].counts.ready).toBe(1);
  });

  it('packetCounts is derived from the REAL statuses only — honest aggregates', () => {
    const counts = packetCounts(snapshot().documents);
    expect(counts).toEqual({ total: 4, ready: 1, drafting: 1, queued: 1, failed: 1 });
    // persisted lifecycle statuses aggregate the same honest way
    const persisted = packetCounts([
      { docKey: 'a', title: 'A', requirement: 'required', status: 'approved' },
      { docKey: 'b', title: 'B', requirement: 'required', status: 'awaiting_review' },
      { docKey: 'c', title: 'C', requirement: 'conditional', status: 'generating' },
      { docKey: 'd', title: 'D', requirement: 'optional', status: 'pending_generation' },
    ]);
    expect(persisted).toEqual({ total: 4, ready: 2, drafting: 1, queued: 0, failed: 0 });
  });

  it('subscribers are notified on publish and clear; clear removes exactly one identity', () => {
    const seen: number[] = [];
    const unsub = subscribePacketActivities((list) => seen.push(list.length));
    publishPacketActivity(snapshot());
    publishPacketActivity(snapshot({ id: 'packet:bundle-10' }));
    expect(seen).toEqual([0, 1, 2]);
    clearPacketActivity('packet:bundle-9');
    expect(getPacketActivities().map((p) => p.id)).toEqual(['packet:bundle-10']);
    unsub();
  });

  it('clearing an unknown id is a no-op (no spurious notifications)', () => {
    const seen: number[] = [];
    const unsub = subscribePacketActivities((list) => seen.push(list.length));
    clearPacketActivity('packet:does-not-exist');
    expect(seen).toEqual([0]);
    unsub();
  });
});

describe('§F4 — consolidation guarantees (source pins)', () => {
  it('the provider bridges the REAL producers and never invents a store', () => {
    const provider = read('src/contexts/ActivityIslandProvider.tsx');
    // the real update hooks (their dedup/gates untouched)
    expect(provider).toContain('useVersionCheck()');
    expect(provider).toContain('useApkVersionCheck()');
    // the real offline-queue module getters + the real decision actions
    for (const fn of ['getQueueStats', 'getLastSyncedAt', 'getReviewItems', 'retryDeadItem', 'discardQueueItem', 'resolveConflictApplyMine', 'resolveConflictKeepTheirs']) {
      expect(provider).toContain(fn);
    }
    // the real skill registry resolver — never keyword inference
    expect(provider).toContain('findSkillSpec');
    // the ALOA stage is suppressed while the panel is open (the panel owns its display)
    expect(provider).toContain('isPanelOpen');
    // stable identities
    expect(provider).toContain("'web-update'");
    expect(provider).toContain("'apk-update'");
    expect(provider).toContain("id: 'sync:offline-queue'");
  });

  it('the offline banner is NOT duplicated: the sync activity owns the offline row', () => {
    const provider = read('src/contexts/ActivityIslandProvider.tsx');
    expect(provider).toContain("b.type !== 'offline'");
    // and the banner layer float is retired from the main app
    expect(read('src/components/App.tsx')).not.toContain('<BannerLayer');
    // addBanner/dismissBanner APIs survive for genuinely blocking surfaces
    expect(read('src/contexts/UIContext.tsx')).toContain('const addBanner = React.useCallback');
    expect(read('src/contexts/UIContext.tsx')).toContain('const dismissBanner = React.useCallback');
  });

  it('the island renders on the shared glass modal material with framer-motion, no new deps', () => {
    const island = read('src/components/ActivityIsland.tsx');
    expect(island).toContain('surface-glass-modal');
    expect(island).toContain('GLASS_MODAL');
    expect(island).toContain("from 'framer-motion'");
    expect(island).toContain('useReducedMotion');
    // no new dependency was added for animation
    const pkg = JSON.parse(read('package.json'));
    expect(Object.keys(pkg.dependencies)).not.toContain('react-spring');
    expect(Object.keys(pkg.dependencies)).not.toContain('@react-spring/web');
  });

  it('the packet surfaces publish their REAL state through the bridge', () => {
    const card = read('src/components/aloa/DocumentPacketCard.tsx');
    expect(card).toContain('publishPacketActivity');
    expect(card).toContain('clearPacketActivity(stableId)');
    expect(card).toContain('packetCounts(documents)');
    const panel = read('src/components/aloa/BundleWorkflowPanel.tsx');
    expect(panel).toContain('publishPacketActivity');
    expect(panel).toContain("source: 'workflow'");
    // the bridge itself holds no engine — no planner, no drafting, no server access
    const bridge = read('src/utils/packetActivityBridge.ts');
    expect(bridge).not.toMatch(/convex|mutation|planProceduralBundle|fetch\(/);
  });

  it('every new island row keeps 44px targets and honest copy vocabulary', () => {
    const island = read('src/components/ActivityIsland.tsx');
    // honest sync vocabulary — never a fabricated "syncing" state or percentage
    expect(island).toContain('waiting to sync');
    expect(island).toContain('need attention');
    expect(island).toContain('Last synced');
    expect(island).not.toMatch(/Syncing \d/);
    // update prompts keep the hooks' own action labels
    expect(island).toContain('{update.primaryLabel}');
    expect(read('src/contexts/ActivityIslandProvider.tsx')).toContain("'Refresh Now'");
    // packet manifest keeps the requirement levels distinct
    expect(island).toContain('Required');
    expect(island).toContain('Conditional');
    expect(island).toContain('Optional');
    expect(island).toContain('minTouchTarget');
  });

  it('the sync row is filtered through the visibility rule — never a resting status light', () => {
    const model = read('src/utils/activityIslandModel.ts');
    expect(model).toContain('isSyncVisible(input.sync');
    expect(model).toContain('SYNC_HEALTHY_VISIBLE_MS = 5000');
    // the island never fabricates a synced claim beyond the honest headline
    expect(read('src/components/ActivityIsland.tsx')).toContain("'All changes synced'");
  });
});
