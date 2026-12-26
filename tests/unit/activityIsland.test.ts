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
  buildIslandItems,
  dedupeItems,
  isDictationCompletionVisible,
  isPassiveItem,
  isSetupVisible,
  isTaskVisible,
  othersCount,
  priorityOf,
  sameMessage,
  selectHead,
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
    expect(ranked).toEqual([55, 45, 50, 60, 70, 80, 90, 100]);
    expect(priorityOf(items[0])).toBeLessThan(priorityOf(items[3]));
    expect(priorityOf({ kind: 'dictation-complete', key: 'dc', completion: { source: 'vox', at: T0 } })).toBe(46);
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
    expect(island).toContain('subscribeProgressTasks');
    expect(island).toContain('subscribeSetupProgress');
    expect(island).toContain('subscribeDictation');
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
