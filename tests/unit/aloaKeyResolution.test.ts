/**
 * aloaKeyResolution — the Gemini key lifecycle contract (2026-12-23 repair).
 *
 * THE DISCREPANCY ("Settings says Key active, ARIA says API Key Required"):
 * the chat pre-flight resolved `firmKey || personalKey` — a MASKED/redacted
 * firm value (••••) or a short stale firm setting shadowed a healthy personal
 * key. Settings probed the personal key (healthy), chat rejected the firm
 * value (required). Pinned here:
 *   1. Masked firm values are treated as ABSENT (fall through to personal).
 *   2. "missing" and "malformed" are distinct, with the resolving source named.
 *   3. The server-side firm proxy flag passes without any local material.
 *   4. A fresh Settings save/clear cannot be downgraded by a stale server
 *      emission within the settle window (getGeminiApiKey precedence stays).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    getGeminiApiKey,
    getCustomApiKey,
    setCustomApiKey,
    setInMemoryApiKey,
    peekInMemoryApiKey,
    inMemoryKeyRecentlyExplicit,
    IN_MEMORY_KEY_SETTLE_MS,
} from '../../src/utils/aiUtils';
import { validateAPIKey, isMaskedKeyMaterial } from '../../src/utils/aiRequestQueue';

const LONG_KEY = 'AIzaSyA1234567890abcdefghijklmnopqrstuv'; // 39 chars, realistic shape

// Node test environment has no localStorage — stub a live in-memory map so
// the LEGACY storage path (getCustomApiKey/setCustomApiKey) behaves exactly
// as it does in the browser.
const localStorageMap = new Map<string, string>();
beforeEach(() => {
    localStorageMap.clear();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => localStorageMap.get(k) ?? null,
        setItem: (k: string, v: string) => { localStorageMap.set(k, v); },
        removeItem: (k: string) => { localStorageMap.delete(k); },
    });
    // Reset the module-level key state between tests.
    setInMemoryApiKey(null, 'clear');
    setCustomApiKey(null);
});

describe('validateAPIKey — masked firm values never shadow a healthy personal key', () => {
    it('a masked firm setting (••••) falls through to the personal key', () => {
        setInMemoryApiKey(LONG_KEY, 'settings');
        const r = validateAPIKey('••••••••••••••••');
        expect(r.valid).toBe(true);
        expect(r.source).toBe('personal');
    });

    it('a dot/asterisk masked firm setting falls through too', () => {
        setInMemoryApiKey(LONG_KEY, 'settings');
        expect(validateAPIKey('..............').valid).toBe(true);
        expect(validateAPIKey('****').valid).toBe(true);
    });

    it('with NO personal key and only a masked firm value, the reason is missing (not malformed)', () => {
        const r = validateAPIKey('••••••••••••••••');
        expect(r.valid).toBe(false);
        expect(r.reason).toBe('missing');
        expect(r.error).toMatch(/No Gemini API key configured/);
    });

    it('isMaskedKeyMaterial classifies placeholders, not real keys', () => {
        expect(isMaskedKeyMaterial('••••••••••••••••')).toBe(true);
        expect(isMaskedKeyMaterial('........')).toBe(true);
        expect(isMaskedKeyMaterial('****')).toBe(true);
        expect(isMaskedKeyMaterial('')).toBe(false);
        expect(isMaskedKeyMaterial(undefined)).toBe(false);
        expect(isMaskedKeyMaterial(LONG_KEY)).toBe(false);
        expect(isMaskedKeyMaterial('AIzaSy•••')).toBe(false); // mixed content is NOT a mask
    });

    it('a real (long) firm key still wins over the personal key', () => {
        setInMemoryApiKey('AIzaSyPersonalKeyaaaaaaaaaaaaaaaaaaaa', 'hydration');
        const r = validateAPIKey(LONG_KEY);
        expect(r.valid).toBe(true);
        expect(r.source).toBe('firm');
    });
});

describe('validateAPIKey — missing vs malformed are distinct states', () => {
    it('no key anywhere → missing, with the get-a-key instruction', () => {
        const r = validateAPIKey(undefined);
        expect(r.valid).toBe(false);
        expect(r.reason).toBe('missing');
        expect(r.error).toMatch(/No Gemini API key configured/);
    });

    it('a too-short personal key → malformed, naming the source', () => {
        setInMemoryApiKey('AIzaShort', 'settings');
        const r = validateAPIKey(undefined);
        expect(r.valid).toBe(false);
        expect(r.reason).toBe('malformed');
        expect(r.source).toBe('personal');
        expect(r.error).toMatch(/incomplete/);
    });

    it('a too-short FIRM key → malformed, naming the workspace key', () => {
        const r = validateAPIKey('short-firm-key');
        expect(r.valid).toBe(false);
        expect(r.reason).toBe('malformed');
        expect(r.source).toBe('firm');
        expect(r.error).toMatch(/workspace AI key/);
    });
});

describe('validateAPIKey — the server-side firm proxy flag', () => {
    it('firmKeySet passes with NO local key material (platform proxy route)', () => {
        const r = validateAPIKey(undefined, { firmKeySet: true });
        expect(r.valid).toBe(true);
        expect(r.source).toBe('firm');
    });
});

describe('key precedence — in-memory > legacy localStorage > env', () => {
    it('in-memory wins when present', () => {
        setInMemoryApiKey(LONG_KEY, 'hydration');
        expect(getGeminiApiKey()).toBe(LONG_KEY);
    });

    it('legacy localStorage is used only when memory is empty', () => {
        setCustomApiKey('AIzaSyLegacyKey1111111111111111111111');
        expect(getCustomApiKey()).toBe('AIzaSyLegacyKey1111111111111111111111');
        expect(getGeminiApiKey()).toBe('AIzaSyLegacyKey1111111111111111111111');
        setInMemoryApiKey(LONG_KEY, 'hydration');
        expect(getGeminiApiKey()).toBe(LONG_KEY);
    });

    it('peekInMemoryApiKey reads without mutating', () => {
        setInMemoryApiKey(LONG_KEY, 'settings');
        expect(peekInMemoryApiKey()).toBe(LONG_KEY);
        expect(getCustomApiKey()).toBeNull();
    });

    it('clearing removes the usable copy (memory + localStorage)', () => {
        setCustomApiKey('AIzaSyLegacyKey1111111111111111111111');
        setInMemoryApiKey(null, 'settings');
        setCustomApiKey(null);
        expect(getGeminiApiKey()).toBeUndefined();
        expect(getCustomApiKey()).toBeNull();
    });
});

describe('stale-emission guard — a fresh explicit save cannot be downgraded', () => {
    it('settings-source counts as recently-explicit; hydration does not', () => {
        setInMemoryApiKey('AIzaSyNewSavedKey1111111111111111111', 'settings');
        expect(inMemoryKeyRecentlyExplicit()).toBe(true);
        setInMemoryApiKey('AIzaSyHydratedKey111111111111111111', 'hydration');
        expect(inMemoryKeyRecentlyExplicit()).toBe(false);
    });

    it('the window expires (call with a zero window)', () => {
        setInMemoryApiKey('AIzaSyNewSavedKey1111111111111111111', 'settings');
        expect(inMemoryKeyRecentlyExplicit(0)).toBe(false);
    });

    it('the settle window is 10 seconds', () => {
        expect(IN_MEMORY_KEY_SETTLE_MS).toBe(10_000);
    });
});
