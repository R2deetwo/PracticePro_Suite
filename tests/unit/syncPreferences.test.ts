/**
 * @vitest-environment jsdom
 * syncPreferences.test.ts — the two-mode preference contract: defaults,
 * persistence, listener notification and the absence of a destructive "off".
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
    getSyncPreference,
    setSyncPreference,
    subscribeSyncPreference,
    isManualSync,
} from '../../src/services/offline/syncPreferences';

describe('sync preferences', () => {
    beforeEach(() => {
        localStorage.clear();
        setSyncPreference('smart');
    });

    it('defaults to Smart Sync', () => {
        localStorage.clear();
        expect(getSyncPreference()).toBe('smart');
        expect(isManualSync()).toBe(false);
    });

    it('persists Manual / Low-Data and reads it back', () => {
        setSyncPreference('manual');
        expect(getSyncPreference()).toBe('manual');
        expect(isManualSync()).toBe(true);
        expect(localStorage.getItem('practicepro_sync_preference')).toBe('manual');
    });

    it('notifies subscribers and supports unsubscribe', () => {
        const seen: string[] = [];
        const unsubscribe = subscribeSyncPreference((preference) => seen.push(preference));
        expect(seen).toEqual(['smart']);
        setSyncPreference('manual');
        expect(seen).toContain('manual');
        unsubscribe();
        setSyncPreference('smart');
        expect(seen).toEqual(['smart', 'manual']);
    });

    it('falls back to Smart Sync when storage is unavailable', () => {
        const original = globalThis.localStorage;
        // Simulate a storage API that throws (private mode / quota).
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: {
                getItem: () => { throw new Error('denied'); },
                setItem: () => { throw new Error('denied'); },
            },
        });
        try {
            expect(getSyncPreference()).toBe('smart');
            expect(() => setSyncPreference('manual')).not.toThrow();
        } finally {
            Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original });
        }
    });
});
