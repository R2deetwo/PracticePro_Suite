/**
 * progressTasks.test.ts — the keyed task registry behind the unified pill.
 * Node environment: the onboarding auto-clear uses window only when present.
 */
import { describe, expect, it } from 'vitest';
import {
    startProgressTask,
    subscribeProgressTasks,
    getProgressTasks,
    dismissProgressTask,
    retryProgressTask,
} from '../../src/utils/setupProgress';

describe('progress task registry', () => {
    it('starts, updates and completes a task', () => {
        const handle = startProgressTask('task-1', 'Importing records');
        let active = getProgressTasks().find((task) => task.id === 'task-1')!;
        expect(active.status).toBe('active');
        expect(active.label).toBe('Importing records');

        handle.update(4, 10, 'Importing contacts');
        active = getProgressTasks().find((task) => task.id === 'task-1')!;
        expect(active.done).toBe(4);
        expect(active.total).toBe(10);
        expect(active.label).toBe('Importing contacts');

        handle.complete('Import complete');
        const done = getProgressTasks().find((task) => task.id === 'task-1')!;
        expect(done.status).toBe('done');
        expect(done.label).toBe('Import complete');
    });

    it('fails with an error and offers a working retry', () => {
        let retried = false;
        const handle = startProgressTask('task-2', 'Local backup', () => { retried = true; });
        handle.fail('disk full');
        const failed = getProgressTasks().find((task) => task.id === 'task-2')!;
        expect(failed.status).toBe('failed');
        expect(failed.error).toBe('disk full');
        expect(retryProgressTask('task-2')).toBe(true);
        expect(retried).toBe(true);
        expect(retryProgressTask('missing')).toBe(false);
    });

    it('notifies subscribers with a snapshot and supports dismissal', () => {
        const snapshots: number[] = [];
        const unsubscribe = subscribeProgressTasks((tasks) => snapshots.push(tasks.length));
        expect(snapshots.length).toBeGreaterThan(0);
        startProgressTask('task-3', 'Exporting');
        expect(getProgressTasks().some((task) => task.id === 'task-3')).toBe(true);
        dismissProgressTask('task-3');
        expect(getProgressTasks().some((task) => task.id === 'task-3')).toBe(false);
        unsubscribe();
    });

    it('ignores updates after completion and never resurrects a dismissed task', () => {
        const handle = startProgressTask('task-4', 'Syncing');
        handle.complete('Synced');
        handle.update(5, 10, 'Too late');
        const task = getProgressTasks().find((item) => item.id === 'task-4')!;
        expect(task.status).toBe('done');
        expect(task.done).toBe(0);
        dismissProgressTask('task-4');
        handle.fail('should not apply');
        expect(getProgressTasks().some((item) => item.id === 'task-4')).toBe(false);
    });
});
