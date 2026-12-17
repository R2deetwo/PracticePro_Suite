import { useSyncExternalStore, useCallback } from 'react';

/**
 * useSettingsMode — the Simple / Advanced settings mode (owner spec
 * 2026-13-12, the settings-chunk brief): everyday users and admins should
 * not be overwhelmed by dense or granular technical options; SIMPLE is the
 * default. Advanced reveals the full granular surface.
 *
 * Storage contract:
 *  - Per USER (not per firm): settings mode is a personal preference, so
 *    it rides localStorage keyed by the user's id — the same discipline as
 *    the Getting Started checklist keys (per-firm) but personal.
 *  - A shared in-memory store + useSyncExternalStore so every mounted
 *    consumer re-renders when the toggle flips anywhere in the app.
 */

const KEY_PREFIX = 'practicepro_settings_mode_';

type Mode = 'simple' | 'advanced';

const listeners = new Set<() => void>();
let cache: { userKey: string; mode: Mode } | null = null;

const emit = () => listeners.forEach((l) => l());

function readMode(userId: string): Mode {
    try {
        const raw = localStorage.getItem(KEY_PREFIX + userId);
        return raw === 'advanced' ? 'advanced' : 'simple';
    } catch {
        return 'simple';
    }
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function getSnapshot(): string {
    return cache?.mode ?? 'simple';
}

function getServerSnapshot(): string {
    return 'simple';
}

/** React hook: [mode, isAdvanced, setMode, setUserId]. Call setUserId on
 *  mount (or rely on the convenience `useSettingsModeFor(user)` below) so
 *  the cache follows the signed-in user. */
export function useSettingsMode() {
    const mode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) as Mode;

    const setUserId = useCallback((userId: string | null | undefined) => {
        const userKey = userId || 'anon';
        if (cache && cache.userKey === userKey) return;
        cache = { userKey, mode: userId ? readMode(userId) : 'simple' };
        emit();
    }, []);

    const setMode = useCallback((next: Mode) => {
        const userKey = cache?.userKey || 'anon';
        try {
            if (userKey !== 'anon') {
                if (next === 'advanced') localStorage.setItem(KEY_PREFIX + userKey, 'advanced');
                else localStorage.removeItem(KEY_PREFIX + userKey);
            }
        } catch {
            /* storage unavailable — in-memory only this session */
        }
        cache = { userKey, mode: next };
        emit();
    }, []);

    const toggle = useCallback(() => {
        setMode(cache?.mode === 'advanced' ? 'simple' : 'advanced');
    }, [setMode]);

    return { mode, isAdvanced: mode === 'advanced', setMode, setUserId, toggle };
}
