import { describe, it, expect } from 'vitest';
import { geminiModelPath, geminiStreamUrl } from '../../src/utils/geminiModelTag';

// ─── DEB-01 (2026-12-26): the /ai/stream `models/models/...` 404 ────────────
// The browser's providerStreamGenerateContent posts a modelTag that already
// carries `models/`; the proxy prefixed it again, so every drafting-ladder
// entry 404'd at Google and DraftPro drafting failed for firm-key (proxy)
// firms. Both sides now go through this normaliser — these tests pin it.

describe('geminiModelPath — one normaliser for Gemini model ids on URL paths', () => {
    it('leaves a bare model id untouched', () => {
        expect(geminiModelPath('gemini-2.5-flash')).toBe('gemini-2.5-flash');
    });

    it('strips the models/ prefix the browser modelTag carries', () => {
        expect(geminiModelPath('models/gemini-2.5-flash')).toBe('gemini-2.5-flash');
        expect(geminiModelPath('models/gemini-4-hydrogen')).toBe('gemini-4-hydrogen');
    });

    it('is idempotent — normalising twice never changes the result', () => {
        const once = geminiModelPath('models/gemini-3.5-flash-lite');
        expect(geminiModelPath(once)).toBe(once);
    });

    it('tolerates whitespace, leading slashes, case and null/undefined', () => {
        expect(geminiModelPath('  models/gemini-2.5-flash  ')).toBe('gemini-2.5-flash');
        expect(geminiModelPath('/models/gemini-2.5-flash')).toBe('gemini-2.5-flash');
        expect(geminiModelPath('Models/gemini-2.5-flash')).toBe('gemini-2.5-flash');
        expect(geminiModelPath(null)).toBe('');
        expect(geminiModelPath(undefined)).toBe('');
        expect(geminiModelPath('')).toBe('');
    });
});

describe('geminiStreamUrl — the v1beta stream URL never double-prefixes', () => {
    it('builds the same URL from a bare id and from a models/ id', () => {
        const bare = geminiStreamUrl('gemini-2.5-flash');
        const prefixed = geminiStreamUrl('models/gemini-2.5-flash');
        expect(bare).toBe(prefixed);
        expect(bare).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    });

    it('never contains models/models/', () => {
        for (const m of ['gemini-2.5-flash', 'models/gemini-2.5-flash', ' models/gemini-4-hydrogen']) {
            expect(geminiStreamUrl(m)).not.toContain('models/models/');
        }
    });
});
