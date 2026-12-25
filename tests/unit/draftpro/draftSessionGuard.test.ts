/**
 * draftSessionGuard.test.ts — rebuild audit B-8 / §15.3: a stale localStorage
 * draft session must never overwrite (or resurrect over) a newer vault save.
 */
import { describe, it, expect } from 'vitest';
import { resolveDraftSessionContent } from '../../../src/utils/draftSession';

const session = (content: string, savedAt: number) => ({ title: 'T', content, updatedAt: new Date(savedAt).toISOString(), savedAt });

describe('resolveDraftSessionContent', () => {
    it('prefers explicit carrier content (ALOA / hash / memory)', () => {
        const r = resolveDraftSessionContent({ contextContent: '<p>From ALOA</p>', stored: session('<p>old</p>', 1), vault: { content: '<p>vault</p>', updatedAt: new Date(3).toISOString() } });
        expect(r).toEqual({ content: '<p>From ALOA</p>', source: 'context', staleSession: false });
    });

    it('uses the session when it is at least as new as the vault save', () => {
        const vault = { content: '<p>vault</p>', updatedAt: new Date(1000).toISOString() };
        expect(resolveDraftSessionContent({ stored: session('<p>session</p>', 1000), vault })).toEqual({ content: '<p>session</p>', source: 'session', staleSession: false });
        expect(resolveDraftSessionContent({ stored: session('<p>session</p>', 2000), vault })).toEqual({ content: '<p>session</p>', source: 'session', staleSession: false });
    });

    it('shows the newer vault version when the session is stale — and reports it', () => {
        const r = resolveDraftSessionContent({ stored: session('<p>stale session</p>', 1000), vault: { content: '<p>newer vault</p>', updatedAt: new Date(5000).toISOString() } });
        expect(r).toEqual({ content: '<p>newer vault</p>', source: 'vault', staleSession: true });
    });

    it('never invents a winner without comparable timestamps', () => {
        expect(resolveDraftSessionContent({ stored: session('<p>session</p>', 1000), vault: { content: '<p>vault</p>', updatedAt: null } })).toEqual({ content: '<p>session</p>', source: 'session', staleSession: false });
        expect(resolveDraftSessionContent({ stored: session('<p>session</p>', 1000), vault: { content: '<p>vault</p>', updatedAt: 'not a date' } }).source).toBe('session');
    });

    it('falls back to the vault, then to empty', () => {
        expect(resolveDraftSessionContent({ vault: { content: '<p>vault only</p>', updatedAt: new Date().toISOString() } })).toEqual({ content: '<p>vault only</p>', source: 'vault', staleSession: false });
        expect(resolveDraftSessionContent({})).toEqual({ content: '', source: 'none', staleSession: false });
        expect(resolveDraftSessionContent({ stored: { ...session('', 1) }, vault: { content: '   ' } }).content).toBe('');
    });
});
