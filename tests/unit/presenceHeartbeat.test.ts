/**
 * presenceHeartbeat.test.ts — the heartbeat scheduler contract:
 *   • 60-second cadence (not 20s) — one pulse per minute per active tab;
 *   • an immediate pulse on start, only from a visible tab;
 *   • hidden tabs never pulse; becoming visible pulses immediately;
 *   • a tab that heard another tab pulse within the dedupe window stays quiet;
 *   • stop() clears the timer, the visibility subscription and the channel —
 *     no duplicate timers when the owning effect re-runs.
 */
import { describe, it, expect, vi } from 'vitest';
import {
    startPresenceHeartbeat,
    PRESENCE_HEARTBEAT_INTERVAL_MS,
    PRESENCE_CROSS_TAB_DEDUPE_MS,
} from '../../src/utils/presenceHeartbeat';

interface Fixture {
    pulses: number;
    time: number;
    hidden: boolean;
    tick: () => void;
    visibilityHandler: (() => void) | null;
    channel: { postMessage: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; onmessage: ((ev: { data?: unknown }) => void) | null } | null;
    intervalCleared: number;
    intervalMs: number;
}

function makeFixture(opts: { hidden?: boolean; withChannel?: boolean } = {}): Fixture & { deps: any; start: () => any } {
    const f: Fixture = {
        pulses: 0,
        time: 1_000_000,
        hidden: opts.hidden ?? false,
        tick: () => { },
        visibilityHandler: null,
        channel: opts.withChannel === false
            ? null
            : { postMessage: vi.fn(), close: vi.fn(), onmessage: null },
        intervalCleared: 0,
        intervalMs: 0,
    };
    let intervalHandler: () => void = () => { };
    const deps = {
        now: () => f.time,
        isHidden: () => f.hidden,
        onVisibilityChange: (h: () => void) => { f.visibilityHandler = h; return () => { f.visibilityHandler = null; }; },
        channel: f.channel,
        setInterval: (handler: () => void, ms: number) => { intervalHandler = handler; f.intervalMs = ms; return 42; },
        clearInterval: () => { f.intervalCleared += 1; },
    };
    f.tick = () => intervalHandler();
    // The returned object IS f (not a copy) — the pulse closure mutates f's
    // counters, so the test must read the same object.
    const start = () => startPresenceHeartbeat(() => { f.pulses += 1; }, deps as any);
    return Object.assign(f, { deps, start });
}

describe('presence heartbeat — cadence and visibility', () => {
    it('the cadence is 60 seconds, not the old 20', () => {
        expect(PRESENCE_HEARTBEAT_INTERVAL_MS).toBe(60_000);
    });

    it('pulses immediately on start from a visible tab, registered at the 60s cadence', () => {
        const f = makeFixture();
        const handle = f.start();
        expect(f.pulses).toBe(1); // immediate pulse from a visible tab
        // The scheduler registers the interval at the 60s cadence — timing is
        // setInterval's job; the scheduler pulses on each registered tick.
        expect(f.intervalMs).toBe(PRESENCE_HEARTBEAT_INTERVAL_MS);
        f.tick();
        expect(f.pulses).toBe(2);
        handle.stop();
    });

    it('a HIDDEN tab never pulses — not on start, not on ticks', () => {
        const f = makeFixture({ hidden: true });
        const handle = f.start();
        f.time += 120_000;
        f.tick();
        expect(f.pulses).toBe(0);
        handle.stop();
    });

    it('becoming visible pulses immediately (the visibility kick)', () => {
        const f = makeFixture({ hidden: true });
        const handle = f.start();
        expect(f.pulses).toBe(0);
        f.hidden = false;
        f.visibilityHandler!();
        expect(f.pulses).toBe(1);
        handle.stop();
    });
});

describe('presence heartbeat — multi-tab dedupe and cleanup', () => {
    it('a tab that heard another tab pulse stays quiet for the dedupe window', () => {
        const f = makeFixture();
        const handle = f.start();
        expect(f.pulses).toBe(1);
        // Another tab (two visible windows) pulses at t+10s.
        f.time += 10_000;
        f.channel!.onmessage!({ data: { t: f.time } });
        f.time += 20_000; // 30s after our own pulse, 20s after theirs
        f.tick();
        expect(f.pulses).toBe(1); // still quiet
        f.time += PRESENCE_CROSS_TAB_DEDUPE_MS; // beyond the window
        f.tick();
        expect(f.pulses).toBe(2);
        handle.stop();
    });

    it('stop() clears the timer, the subscription and the channel — no duplicates', () => {
        const f = makeFixture();
        const handle = f.start();
        expect(f.pulses).toBe(1);
        handle.stop();
        expect(f.intervalCleared).toBe(1);
        expect(f.visibilityHandler).toBeNull();
        expect(f.channel!.close).toHaveBeenCalled();
        expect(f.channel!.onmessage).toBeNull();
        // Ticks after stop are inert.
        f.time += 120_000;
        f.tick();
        expect(f.pulses).toBe(1);
        // Double stop is safe.
        handle.stop();
        expect(f.intervalCleared).toBe(1);
    });

    it('works without a BroadcastChannel (old browsers, SSR stubs)', () => {
        const f = makeFixture({ withChannel: false });
        const handle = f.start();
        expect(f.pulses).toBe(1);
        f.time += PRESENCE_HEARTBEAT_INTERVAL_MS;
        f.tick();
        expect(f.pulses).toBe(2);
        handle.stop();
    });
});
