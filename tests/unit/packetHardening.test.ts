// @vitest-environment node
/**
 * PACKET HARDENING REGRESSIONS (multi-tab + bounded-registry round, 2026-12-27).
 *
 * Covers the four live defects the founder reported plus the resource bounds:
 *   1. "Draft all" opens every READY document as its own INTERNAL VEGA tab —
 *      the ready list comes from the worker OUTCOMES, not from a ref that
 *      only commits after React flushes (the last completions of a run
 *      silently missed the open step before).
 *   2. Retry after an explicit cancellation actually retries (the engine's
 *      cancellation registry is re-armed per deliberate retry).
 *   3. The Classic launch notice QUEUES launches (the old single `request`
 *      state meant a 5-document packet overwrote itself down to one).
 *   4. The gate's offline hold can no longer hold forever (bounded grace).
 *   5. Bounded registry: job rows capped (never evicting completed outputs),
 *      recent-job reads bounded, cancellation registry capped.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  cancelPacketJobLocal,
  isPacketJobCancelled,
  restorePacketJob,
  PACKET_CONCURRENCY,
} from '../../src/utils/packetJobEngine';
// Importing a Convex module in vitest follows the existing pattern
// (aloxWatchdog.test.ts, applications.test.ts import convex/ modules).
import { pruneRowsToCap, MAX_JOB_ROWS } from '../../convex/packetJobs';

const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('engine: 2-worker budget stays the app-wide constant', () => {
  it('exposes PACKET_CONCURRENCY = 2', () => {
    expect(PACKET_CONCURRENCY).toBe(2);
  });
});

describe('engine: cancellation registry is re-armable and bounded', () => {
  it('a cancelled job rejects work until restorePacketJob re-arms it', async () => {
    cancelPacketJobLocal('job-rearm');
    expect(isPacketJobCancelled('job-rearm')).toBe(true);
    restorePacketJob('job-rearm');
    expect(isPacketJobCancelled('job-rearm')).toBe(false);
  });

  it('never grows past the FIFO cap (oldest cancel marks evicted first)', () => {
    // Cancel 220 jobs: the first 20 must be evicted, the last 200 retained.
    for (let i = 0; i < 220; i++) cancelPacketJobLocal(`job-cap-${i}`);
    expect(isPacketJobCancelled('job-cap-0')).toBe(false);
    expect(isPacketJobCancelled('job-cap-19')).toBe(false);
    expect(isPacketJobCancelled('job-cap-20')).toBe(true);
    expect(isPacketJobCancelled('job-cap-219')).toBe(true);
    for (let i = 20; i < 220; i++) restorePacketJob(`job-cap-${i}`);
    expect(isPacketJobCancelled('job-cap-100')).toBe(false);
  });
});

describe('ledger: bounded job rows (pruneRowsToCap)', () => {
  const row = (docKey: string, status: string) => ({ docKey, name: docKey, status });

  it('keeps everything under the cap untouched', () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(`d${i}`, 'ready'));
    const { rows: out, pruned } = pruneRowsToCap(rows as any);
    expect(pruned).toBe(0);
    expect(out).toHaveLength(10);
  });

  it('prunes down to MAX_JOB_ROWS without ever dropping a READY (completed) row', () => {
    const rows = [
      ...Array.from({ length: 20 }, (_, i) => row(`done-${i}`, 'ready')),
      ...Array.from({ length: 10 }, (_, i) => row(`cancelled-${i}`, 'cancelled')),
      ...Array.from({ length: 10 }, (_, i) => row(`failed-${i}`, 'failed')),
    ];
    expect(rows.length).toBeGreaterThan(MAX_JOB_ROWS);
    const { rows: out, pruned } = pruneRowsToCap(rows as any);
    expect(out.length).toBe(MAX_JOB_ROWS);
    expect(pruned).toBe(rows.length - MAX_JOB_ROWS);
    // Every completed output survived.
    for (let i = 0; i < 20; i++) {
      expect(out.some((r) => r.docKey === `done-${i}`)).toBe(true);
    }
    // Cancelled rows go first — the whole cancelled cohort is gone.
    expect(out.some((r) => r.docKey.startsWith('cancelled-'))).toBe(false);
  });

  it('prefers evicting cancelled, then failed, then queued rows', () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) => row(`cancelled-${i}`, 'cancelled')),
      ...Array.from({ length: 12 }, (_, i) => row(`failed-${i}`, 'failed')),
      ...Array.from({ length: 12 }, (_, i) => row(`queued-${i}`, 'queued')),
    ];
    const { rows: out } = pruneRowsToCap(rows as any);
    expect(out.length).toBe(MAX_JOB_ROWS);
    expect(out.some((r) => r.docKey.startsWith('cancelled-'))).toBe(false);
    expect(out.filter((r) => r.docKey.startsWith('failed-')).length).toBe(12);
    expect(out.filter((r) => r.docKey.startsWith('queued-')).length).toBe(12);
  });
});

describe('source contracts: the multi-tab + recovery fixes stay in place', () => {
  it('DocumentPacketCard builds the ready list from worker OUTCOMES (no statusesRef read)', () => {
    const card = read('src/components/aloa/DocumentPacketCard.tsx');
    expect(card).toContain('outcomeByIndex');
    expect(card).toMatch(/outcomeByIndex[\s\S]{0,400}readyIndexes/);
    // The stale ref-mirror must not be consulted for the open step anymore.
    expect(card).not.toMatch(/statusesRef\.current\s*\n?\s*\.map/);
    // A doc skipped by a late cancel can no longer stay stuck at 'queued'.
    expect(card).toContain("cancelRequestedRef.current) {\n                        // FIX (2026-12-27)");
  });

  it('AloaChat re-arms the cancellation registry on per-document retry', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).toMatch(/restorePacketJob\(serverJobId\)/);
    expect(chat).toMatch(/handleRetryPacketDoc[\s\S]{0,400}restorePacketJob/);
  });

  it('AloaChat reports skipped documents instead of silently dropping them', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).toMatch(/skipped\.push\(doc\.name\)/);
    expect(chat).toMatch(/handleOpenReadyDocs[\s\S]{0,2000}addToast/);
    // The pending-open path must use the workspace tab host, never a bare window.
    expect(chat).toMatch(/hasWorkspaceTabHost\(\) && cfg\.__draftKey\)/);
  });

  it('DraftProLaunchNotice queues launches (dedup by draftKey) instead of overwriting', () => {
    const notice = read('src/components/documents/DraftProLaunchNotice.tsx');
    expect(notice).toMatch(/useState<DraftProLaunchRequest\[\]>/);
    expect(notice).toMatch(/withoutSameKey/);
    expect(notice).toContain('Skip remaining');
  });

  it('useProductSurfaceAccess bounds the offline hold and reacts to connectivity', () => {
    const hook = read('src/hooks/useProductSurfaceAccess.ts');
    expect(hook).toContain('OFFLINE_PENDING_GRACE_MS');
    expect(hook).toMatch(/offlinePendingTooLong\) return \{ state: 'unavailable' \}/);
    expect(hook).toMatch(/addEventListener\('online'/);
    expect(hook).toMatch(/addEventListener\('offline'/);
  });

  it('main.tsx scopes unhandledrejection preventDefault to dev', () => {
    const main = read('src/main.tsx');
    expect(main).toMatch(/if \(import\.meta\.env\.DEV\) event\.preventDefault/);
  });

  it('listRecentPacketJobs reads a bounded window (no bare collect)', () => {
    const ledger = read('convex/packetJobs.ts');
    expect(ledger).toMatch(/\.take\(scan\)/);
    expect(ledger).not.toMatch(/withIndex\("by_firm"[\s\S]{0,120}\.collect\(\)/);
    expect(ledger).toContain('MAX_JOB_ROWS');
  });
});
