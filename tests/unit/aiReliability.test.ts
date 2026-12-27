/**
 * aiReliability — the 2026-12-27 "reliable AI" round.
 *
 * Pins the reliability contracts that keep ALOA and the packet generator
 * from freezing on a stalled backend:
 *   1. AIRequestQueue — the 120 s deadline arms at EXECUTION start, not
 *      enqueue, so a turn queued behind another gets its full budget.
 *   2. Per-tab DraftPro UI state (draftTabUiState) — the store behind
 *      "switch tabs without losing scroll/zoom/cursor".
 *   3. Letterhead utilities — one letterhead per document, existing data
 *      only (never invented), removable blocks.
 *   4. Print/preview parity — whole paragraphs/tables no longer avoid
 *      breaking in print (rows + list items do).
 *   5. Issue lifecycle — pre-classified severities are honoured verbatim.
 */
import { describe, it, expect } from 'vitest';

import { AIRequestQueue } from '../../src/utils/aiRequestQueue';
import {
    clearDraftTabUiState,
    loadDraftTabUiState,
    saveDraftTabUiState,
} from '../../src/utils/draftTabUiState';
import {
    documentHasLetterhead,
    letterheadBlockHtml,
    letterheadToStaticHtml,
    resolveFirmLetterheadConfig,
    LETTERHEAD_BLOCK_MARKER,
} from '../../src/utils/letterhead';
import { PAGE_CSS_PRINT } from '../../src/utils/pageFormat';
import { classifySeverity, type IssueFindingInput } from '../../src/agent-system/issueLifecycle';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('AIRequestQueue — deadline arms at execution, not enqueue', () => {
    it('gives a queued task its FULL budget after the previous turn finishes', async () => {
        const queue = new AIRequestQueue(120);
        const order: string[] = [];

        // Turn 1 occupies the queue for 80 of the 120 ms budget.
        const first = queue.enqueue({
            id: 'first',
            execute: async () => { await wait(80); order.push('first-done'); return 'first'; },
            onSuccess: () => {},
            onError: () => { order.push('first-error'); },
        });
        // Turn 2 enqueues immediately: under the OLD contract its timer
        // started NOW (80 ms already consumed at start) and a 60 ms
        // execution would be aborted mid-flight. Under the new contract it
        // runs with its full 120 ms and succeeds.
        const second = queue.enqueue({
            id: 'second',
            execute: async () => { await wait(60); order.push('second-done'); return 'second'; },
            onSuccess: () => {},
            onError: () => { order.push('second-error'); },
        });

        expect(await first).toBe('first');
        expect(await second).toBe('second');
        expect(order).toEqual(['first-done', 'second-done']);
    });

    it('still aborts a task that overruns its own execution budget', async () => {
        const queue = new AIRequestQueue(60);
        await expect(queue.enqueue({
            id: 'slow',
            execute: () => new Promise<string>((resolve) => setTimeout(() => resolve('late'), 300)),
            onSuccess: () => {},
            onError: () => {},
        })).rejects.toThrow(/timed out after 0 seconds|timed out/i);
    });
});

describe('draftTabUiState — per-document workspace tab UI state', () => {
    it('stores, merges and restores view state per tab key', () => {
        clearDraftTabUiState('draftpro:doc-a');
        saveDraftTabUiState('draftpro:doc-a', { scrollTop: 815, zoom: 1.2 });
        saveDraftTabUiState('draftpro:doc-a', { focusMode: true, selection: { anchor: 42, head: 42 } });
        expect(loadDraftTabUiState('draftpro:doc-a')).toEqual({
            scrollTop: 815,
            zoom: 1.2,
            focusMode: true,
            selection: { anchor: 42, head: 42 },
        });
        // A second document is fully independent.
        saveDraftTabUiState('draftpro:doc-b', { scrollTop: 3, zoom: 0.8 });
        expect(loadDraftTabUiState('draftpro:doc-b')?.scrollTop).toBe(3);
        expect(loadDraftTabUiState('draftpro:doc-b')?.focusMode).toBeUndefined();
        clearDraftTabUiState('draftpro:doc-a');
        expect(loadDraftTabUiState('draftpro:doc-a')).toBeNull();
    });

    it('ignores empty keys and never throws', () => {
        expect(() => saveDraftTabUiState('', { scrollTop: 1 })).not.toThrow();
        expect(loadDraftTabUiState('')).toBeNull();
    });
});

describe('letterhead — insert/replace/remove building blocks', () => {
    const config = {
        firmName: { text: 'Wanton & Co. Legal', fontSize: 24, fontWeight: 'bold' as const, color: '#000000', alignment: 'left' as const },
        address: { text: '12 Marina Road, Lagos', fontSize: 12, alignment: 'left' as const },
        showOnAllPages: false,
    };

    it('detects both the inserted marker and the AST engine letterhead root', () => {
        expect(documentHasLetterhead(`<div class="letterhead" ${LETTERHEAD_BLOCK_MARKER}><p>Wanton</p></div>`)).toBe(true);
        expect(documentHasLetterhead('<div class="letterhead"><p>Wanton</p></div>')).toBe(true);
        expect(documentHasLetterhead('<p>Wanton</p>')).toBe(false);
        expect(documentHasLetterhead('')).toBe(false);
        expect(documentHasLetterhead(null)).toBe(false);
    });

    it('grafts the block marker onto the letterhead root and never emits an empty block', () => {
        const html = letterheadBlockHtml(config);
        expect(html).toContain('class="letterhead"');
        expect(html).toContain(LETTERHEAD_BLOCK_MARKER);
        expect(html).toContain('Wanton &amp; Co. Legal'); // escaped
        expect(letterheadBlockHtml(null)).toBe('');
        expect(letterheadBlockHtml({ firmName: { text: '  ', fontSize: 24, fontWeight: 'bold', color: '#000', alignment: 'left' }, address: { text: '  ', fontSize: 12, alignment: 'left' }, showOnAllPages: false })).toBe('');
    });

    it('resolves the firm letterhead from EXISTING data only — nothing invented', () => {
        // 1. The designer header wins when meaningful.
        expect(resolveFirmLetterheadConfig(config, { name: 'Other', address: 'Elsewhere' })).toBe(config);
        // 2. Falls back to the firm's own name/address fields.
        const derived = resolveFirmLetterheadConfig(null, { name: 'Wanton Chambers', address: 'Abuja' });
        expect(derived?.firmName.text).toBe('Wanton Chambers');
        expect(derived?.address?.text).toBe('Abuja');
        expect(derived?.logo).toBeUndefined(); // never invents a logo
        expect(JSON.stringify(derived)).not.toMatch(/phone|telephone|\+234/i); // never invents contact data
        // 3. Nothing on record → null (the action opens the designer instead).
        expect(resolveFirmLetterheadConfig(null, { name: '', address: '' })).toBeNull();
        expect(resolveFirmLetterheadConfig(null, null)).toBeNull();
    });

    it('print injection stays empty for an unconfigured letterhead (no fake band)', () => {
        expect(letterheadToStaticHtml(null)).toBe('');
    });
});

describe('PAGE_CSS_PRINT — print/preview parity contract', () => {
    it('no longer forces whole paragraphs or whole tables to one page', () => {
        // The old blanket rules left huge blank bands at page bottoms and
        // made print disagree with the on-screen A4 preview (which splits
        // paragraphs across pages).
        expect(PAGE_CSS_PRINT).not.toMatch(/p\s*\{[^}]*page-break-inside:\s*avoid/);
        expect(PAGE_CSS_PRINT).not.toMatch(/table\s*\{[^}]*break-inside:\s*avoid/);
        // Rows never split mid-row; table headers repeat on continuation pages.
        expect(PAGE_CSS_PRINT).toMatch(/tr\s*\{[^}]*break-inside:\s*avoid/);
        expect(PAGE_CSS_PRINT).toContain('thead { display: table-header-group; }');
        // List items stay atomic; lists may break BETWEEN items.
        expect(PAGE_CSS_PRINT).toMatch(/li\s*\{[^}]*break-inside:\s*avoid/);
        expect(PAGE_CSS_PRINT).not.toMatch(/ul,\s*ol\s*\{[^}]*break-inside:\s*avoid/);
        // Orphan/widow control remains.
        expect(PAGE_CSS_PRINT).toContain('orphans: 2');
        expect(PAGE_CSS_PRINT).toContain('widows: 2');
    });
});

describe('issue lifecycle — pre-classified severities are honoured', () => {
    it('returns exactSeverity verbatim (QC gate critical = blocker)', () => {
        const finding: IssueFindingInput = {
            severity: 'error',
            check: 'Quality gate — Presence of signature block',
            message: 'The draft has no signature block.',
            layer: 'deterministic',
            exactSeverity: 'legal_procedural_blocker',
        };
        expect(classifySeverity(finding)).toBe('legal_procedural_blocker');
    });

    it('still classifies plain findings by check area when unclassified', () => {
        expect(classifySeverity({ severity: 'error', check: 'Citations', message: 'x' })).toBe('unsupported_authority');
        expect(classifySeverity({ severity: 'error', check: 'Placeholders', message: 'x' })).toBe('missing_fact');
    });
});
