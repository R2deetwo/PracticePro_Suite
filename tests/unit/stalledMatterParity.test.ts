/**
 * Workflow Intelligence & Orchestration — proactive-intelligence unification
 * parity tests (2026-12-17).
 *
 * THE GAPS THESE PIN CLOSED (audit D):
 *   1. THREE stalled-matter definitions (detector 30d, briefing 14d, two
 *      client widgets 21d/30d) — the briefing could cite "stalled" matters
 *      the detector never flagged. Both server scans now consume the ONE
 *      exported constant.
 *   2. TWO lease-expiry ladders (insights 60/30/expired vs notifications
 *      90/60/30 + expired) with no shared definition — both now derive from
 *      LEASE_EXPIRY_WINDOW_DAYS (channels stay distinct by design).
 *   3. Task-overdue double-bell (scanDeadlines 6h + halfway scan 30min,
 *      independent dedup) — both attach the SAME shared notification link
 *      and check for it, so one overdue task = one bell per recipient/day.
 *   4. The morning briefing's orphaned chat copy (userId "proactive_engine"
 *      could never pass the ownership gate) — removed; the insight leg is
 *      the surface.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../convex/proactive.ts'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

import {
    STALLED_MATTER_DAYS,
    STALLED_MATTER_THRESHOLD_MS,
    LEASE_EXPIRY_WINDOW_DAYS,
    leaseExpiryWindow,
    taskOverdueNotificationLink,
} from '../../convex/proactive';
import { stageDurationStats } from '../../convex/matterLifecycle';

describe('the one stalled-matter definition', () => {
    it('is 30 days and its ms form matches', () => {
        expect(STALLED_MATTER_DAYS).toBe(30);
        expect(STALLED_MATTER_THRESHOLD_MS).toBe(30 * 86400000);
    });

    it('both the detector and the briefing consume it (no private thresholds)', () => {
        const src = read('convex/proactive.ts');
        expect(src).toContain('const STALE_THRESHOLD = STALLED_MATTER_THRESHOLD_MS');
        expect(src).toContain('now - lastUpdate > STALLED_MATTER_THRESHOLD_MS');
        // The 14-day briefing divergence is gone.
        expect(src).not.toMatch(/> 14 \* 86400000/);
        expect(src).not.toMatch(/14 \* 86400000;/);
    });
});

describe('the one lease-expiry ladder', () => {
    it('carries the 30/60/90 day boundaries', () => {
        expect(LEASE_EXPIRY_WINDOW_DAYS).toEqual({ critical30: 30, warning60: 60, notice90: 90 });
    });

    it('leaseExpiryWindow classifies against the shared constants', () => {
        const now = Date.UTC(2026, 11, 17);
        const day = 86400000;
        expect(leaseExpiryWindow(new Date(now - 2 * day).toISOString(), now)).toBe('expired');
        expect(leaseExpiryWindow(new Date(now + 15 * day).toISOString(), now)).toBe('critical30');
        expect(leaseExpiryWindow(new Date(now + 45 * day).toISOString(), now)).toBe('warning60');
        expect(leaseExpiryWindow(new Date(now + 85 * day).toISOString(), now)).toBeNull();
        expect(leaseExpiryWindow('not-a-date', now)).toBeNull();
        expect(leaseExpiryWindow(undefined, now)).toBeNull();
    });

    it('the notification scanner derives its ladder from the same constant', () => {
        const src = read('convex/myFunctions.ts');
        expect(src).toContain('LEASE_EXPIRY_WINDOW_DAYS');
        expect(src).not.toContain('const thresholds = [30, 60, 90]'); // the private ladder is gone
    });
});

describe('the shared task-overdue notification dedup', () => {
    it('keys by task + UTC day and is attached by BOTH scanners', () => {
        const link = taskOverdueNotificationLink('task-1', '2026-12-17');
        expect(link).toEqual({ view: 'tasks', id: 'task-1', context: { dedup: 'task-overdue|task-1|2026-12-17' } });
        expect(link).toEqual(taskOverdueNotificationLink('task-1', '2026-12-17'));

        const proactive = read('convex/proactive.ts');
        const myFunctions = read('convex/myFunctions.ts');
        expect(proactive).toContain('taskOverdueNotificationLink(String(task._id), todayStr)');
        expect(myFunctions).toContain('taskOverdueNotificationLink(String(task.id || task._id), overdueDayKey)');
        // Both check before inserting (the halfway pass skips when already notified).
        expect(myFunctions).toContain('if (!alreadyNotified)');
    });
});

describe('the briefing surface', () => {
    it('no longer writes the orphaned proactive_engine chat copy', () => {
        const src = read('convex/proactive.ts');
        expect(src).not.toContain('userId: "proactive_engine"');
        // The insight leg is intact.
        expect(src).toContain('category: "briefing"');
    });

    it('insights honour the real snooze (snoozedUntil)', () => {
        const src = read('convex/proactive.ts');
        expect(src).toContain('snoozedUntil');
        expect(src).toContain('snoozeMinutes');
        expect(src).toContain('!(r as any).snoozedUntil || (r as any).snoozedUntil <= nowMs');
    });
});

describe('stage-duration analytics (the stalled-signal groundwork)', () => {
    it('computes completed visits and the current open visit', async () => {
        const { stageDurationStats } = await import('../../convex/matterLifecycle');
        const rows = [
            { fromStage: null, toStage: 'Intake', changedAt: '2026-12-01T00:00:00.000Z' },
            { fromStage: 'Intake', toStage: 'Trial', changedAt: '2026-12-11T00:00:00.000Z' },
        ];
        const now = Date.parse('2026-12-17T00:00:00.000Z');
        const visits = stageDurationStats(rows, now);
        expect(visits).toHaveLength(2);
        expect(visits[0]).toEqual({ stage: 'Intake', enteredAt: '2026-12-01T00:00:00.000Z', exitedAt: '2026-12-11T00:00:00.000Z', days: 10, current: false });
        expect(visits[1]).toEqual({ stage: 'Trial', enteredAt: '2026-12-11T00:00:00.000Z', exitedAt: null, days: null, current: true });
    });

    it('tolerates missing timestamps and junk', () => {
        expect(stageDurationStats([], Date.now())).toEqual([]);
        expect(stageDurationStats([{ toStage: '', changedAt: null }], Date.now())).toEqual([]);
        const visits = stageDurationStats([{ toStage: 'Intake', changedAt: 'garbage' }], Date.now());
        expect(visits).toHaveLength(1);
        expect(visits[0].enteredAt).toBeNull();
    });
});
