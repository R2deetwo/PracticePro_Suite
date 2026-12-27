// @vitest-environment node
/**
 * RESOURCE-CONTROL ROUND (2026-12-27):
 *   1. tabMapping — VEGA multi-document internal tabs. Every packet document
 *      gets its OWN tab (`draftpro:<draftKey>`), duplicate-safe by identity;
 *      the old single `draftpro:root` key collapsed all documents into one
 *      tab ("Draft all opens only the first document").
 *   2. offlineBoot cache — the boot snapshot may no longer serialize full
 *      document content (multi-MB localStorage writes + boot parse churn).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { buildTabDescriptor, tabToNavigation } from '../../src/workspace/tabMapping';
import { writeAppStateCache, readCachedAppState } from '../../src/utils/offlineBoot';

const editorApp = {
    id: 'draftpro' as any,
    label: 'DraftPro',
    view: 'editor' as any,
    icon: null,
    hidden: false,
} as any;

function localStore() {
    const map = new Map<string, string>();
    return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => map.set(k, v),
        removeItem: (k: string) => map.delete(k),
        key: (i: number) => [...map.keys()][i] ?? null,
        get length() { return map.size; },
    };
}

describe('VEGA internal tabs — per-draft identity', () => {
    it('gives each draft its own tab key and document title', () => {
        const a = buildTabDescriptor(editorApp, 'editor', null, 'DraftPro', {
            draftKey: 'draft:pkt-abc:notice-of-ownership',
            draftTitle: 'Notice of Ownership',
        });
        const b = buildTabDescriptor(editorApp, 'editor', null, 'DraftPro', {
            draftKey: 'draft:pkt-abc:tenancy-agreement',
            draftTitle: 'Tenancy Agreement',
        });
        expect(a).not.toBeNull();
        expect(b).not.toBeNull();
        expect(a!.key).toBe('draftpro:draft:pkt-abc:notice-of-ownership');
        expect(b!.key).toBe('draftpro:draft:pkt-abc:tenancy-agreement');
        expect(a!.key).not.toBe(b!.key); // 4–5 documents = 4–5 distinct tabs
        expect(a!.title).toBe('Notice of Ownership');
        expect(b!.title).toBe('Tenancy Agreement');
    });

    it('is duplicate-safe: the same draftKey always maps to the SAME tab', () => {
        const ctx = { draftKey: 'draft:pkt-x:doc', draftTitle: 'Doc' };
        const t1 = buildTabDescriptor(editorApp, 'editor', null, 'DraftPro', ctx);
        const t2 = buildTabDescriptor(editorApp, 'editor', null, 'DraftPro', { ...ctx });
        expect(t1!.key).toBe(t2!.key);
    });

    it('round-trips the draft context through tabToNavigation', () => {
        const ctx = { draftKey: 'draft:pkt-x:doc', draftTitle: 'Doc', matterId: 'm1' };
        const tab = buildTabDescriptor(editorApp, 'editor', null, 'DraftPro', ctx)!;
        const nav = tabToNavigation(tab);
        expect(nav.view).toBe('editor');
        expect(nav.context?.draftKey).toBe('draft:pkt-x:doc');
        expect(nav.context?.matterId).toBe('m1');
    });

    it('keeps the legacy generic tab for a bare editor open (no draftKey)', () => {
        const tab = buildTabDescriptor(editorApp, 'editor', null, 'DraftPro', null);
        expect(tab!.key).toBe('draftpro:root');
        const tab2 = buildTabDescriptor(editorApp, 'editor', null, 'DraftPro', { draftKey: '   ' });
        expect(tab2!.key).toBe('draftpro:root');
    });
});

describe('offline boot cache — bounded startup', () => {
    beforeEach(() => {
        (globalThis as any).localStorage = localStore();
    });

    it('truncates oversized document content with an honest flag', () => {
        const big = 'x'.repeat(50_000);
        writeAppStateCache({
            documents: [{ id: 'd1', title: 'Big doc', content: big }],
            notePages: [],
        } as any, 'firm-1');
        const read = readCachedAppState('firm-1');
        const doc = (read as any)?.state?.documents?.[0];
        expect(doc).toBeTruthy();
        expect(doc.content.length).toBeLessThan(3_000);
        expect(doc.contentTruncatedOffline).toBe(true);
    });

    it('keeps small content intact', () => {
        writeAppStateCache({
            documents: [{ id: 'd2', title: 'Small', content: 'tiny draft' }],
        } as any, 'firm-1');
        const read = readCachedAppState('firm-1');
        expect((read as any).state.documents[0].content).toBe('tiny draft');
        expect((read as any).state.documents[0].contentTruncatedOffline).toBeUndefined();
    });

    it('never writes a cache larger than the ceiling (documents dropped, not quota-failed)', () => {
        // Force the last-resort ceiling: many medium docs whose previews sum
        // past 2.5MB — the writer must degrade instead of throwing.
        const docs = Array.from({ length: 3000 }, (_, i) => ({
            id: `d${i}`,
            title: `Doc ${i}`,
            content: 'y'.repeat(2_000),
        }));
        expect(() => writeAppStateCache({ documents: docs } as any, 'firm-1')).not.toThrow();
        const raw = (globalThis as any).localStorage.getItem(
            'practicepro_cached_appstate',
        ) ?? '';
        // The payload exists and the ceiling path blanked the content previews.
        expect(raw.length).toBeGreaterThan(0);
        expect(raw.length).toBeLessThanOrEqual(2_600_000);
        expect(raw).toContain('"content":""');
    });
});
