/**
 * notesConsolidation.test.ts — the D4 notes contract (owner decisions
 * approved 2026-12-18, doc 04 §4.1 actions 1/3/4).
 *
 *   D4.1 — the legacy NotesView UI is retired: /notes redirects to Practice
 *          Notes for one release (the /analyzer precedent); the component
 *          file stays for one release, then is deleted.
 *   D4.3 — a property-notes reader exists, strictly contextual inside
 *          PropertyDetailView, read-only, no new data model.
 *   D4.4 — notes are a global-search category, server-gated to
 *          legal-capable firms from the FIRM RECORD, honouring the
 *          private-notebook + private-matter visibility rules.
 *   (D4.2 — the ALOA quick-notes drawer removal stays DEFERRED; its
 *    markers are pinned by aloaFabPanelFrame.test.ts and untouched here.)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groupServerResults, searchResultDestination, type ServerSearchResult } from '../../src/utils/searchGrouping';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../src'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

describe('D4.1: the /notes route redirects to Practice Notes', () => {
    const app = read('src/components/App.tsx');

    it('the notes case renders ResearchView with the Practice Notes tab preselected (the /analyzer pattern)', () => {
        expect(app).toContain("case 'notes': return <ViewWrapper><FeatureGuard requiredProduct=\"legal\"><React.Suspense fallback={<GenericSkeleton />}><ResearchView initialTab=\"notes\" /></React.Suspense></FeatureGuard></ViewWrapper>;");
    });

    it('the legacy NotesView chunk is out of the runtime (retired, one release from deletion)', () => {
        expect(app).not.toContain("const NotesView = lazyWithReload(");
        // the legacy component file still exists for its contract tests
        expect(existsSync(resolve(repoRoot, 'src/components/NotesView.tsx'))).toBe(true);
    });

    it('[[note]] backlinks still land on the redirect (linkParser untouched)', () => {
        const lp = read('src/utils/linkParser.ts');
        expect(lp).toContain("case 'note': return { view: 'notes', id: link.id };");
    });
});

describe('D4.4: notes are a server-gated global-search category', () => {
    it('notePages carries the search index the query needs', () => {
        const schema = read('convex/schema.ts');
        expect(schema).toContain('.searchIndex("search_title", { searchField: "title" })');
    });

    it('searchAll gates the notes category SERVER-SIDE from the firm record', () => {
        const search = read('convex/search.ts');
        expect(search).toContain('function isLegalCapableProduct');
        expect(search).toContain('const notesSearchEnabled = isLegalCapableProduct(firm?.product);');
        expect(search).toContain('.query("notePages")');
        expect(search).toContain('.withSearchIndex("search_title"');
        // the caller can never force the category on (no args.product, no args.firmId)
        expect(search).not.toContain('args.firmId');
        expect(search).not.toContain('args.product');
    });

    it('the empty shape keeps notes BEFORE properties (the stable-shape pin holds)', () => {
        const search = read('convex/search.ts');
        expect(search).toContain('return { matters: [], contacts: [], documents: [], tasks: [], notes: [], properties: [] };');
    });

    it('private-notebook pages stay invisible to non-owners; archived pages never match', () => {
        const search = read('convex/search.ts');
        expect(search).toContain("parent.scope === \"private\"");
        expect(search).toContain('if (n.archivedAt) continue;');
        expect(search).toContain('filterByMatter([n], scope, (row: any) => row.matterId)');
    });

    it('the projection groups and routes note results', () => {
        const grouped = groupServerResults({
            matters: [],
            contacts: [],
            documents: [],
            tasks: [],
            properties: [],
            notes: [{ id: 'n1', title: 'Lease negotiation call notes', updatedAt: '2026-12-18' }],
        });
        expect(grouped?.grouped.Note).toHaveLength(1);
        expect(grouped?.grouped.Note![0]).toMatchObject({ id: 'n1', label: 'Lease negotiation call notes' });
        expect(searchResultDestination('Note', 'n1')).toEqual({ view: 'notes', id: null });
        // legacy responses without the key still group (nothing dropped)
        const legacy = groupServerResults({ matters: [], contacts: [], documents: [], tasks: [], properties: [] } as ServerSearchResult);
        expect(legacy?.grouped.Note).toEqual([]);
        expect(legacy?.totalCount).toBe(0);
    });

    it('both search surfaces render the Note category (mobile + desktop palette)', () => {
        const fss = read('src/components/FullScreenSearch.tsx');
        expect(fss).toContain('Note: { icon: ResearchIcon');
        const palette = read('src/components/CommandPalette.tsx');
        expect(palette).toContain("push(data.notes, 'Note'");
        expect(palette).toContain('if (isLegalFirm) {');
    });
});

describe('D4.3: the property-notes reader is strictly contextual and read-only', () => {
    const block = read('src/components/details/PropertyNotesBlock.tsx');
    const pdv = read('src/components/details/PropertyDetailView.tsx');

    it('the block exists and reads ONLY propertyId-linked notePages rows', () => {
        expect(block).toContain('p.propertyId');
        expect(block).toContain('!p.archivedAt');
    });

    it('it is mounted inside PropertyDetailView (Summary tab), not as a top-level destination', () => {
        expect(pdv).toContain('<PropertyNotesBlock');
        expect(pdv).toContain('notePages={documentState.notePages}');
        expect(pdv).toContain("onOpenNotes={() => navigateTo('research', null, { researchTab: 'notes' })}");
    });

    it('the reader is read-only — no write calls anywhere in the block', () => {
        for (const bannedCall of ['addItem', 'updateItem', 'deleteItem', 'useMutation']) {
            expect(block).not.toContain(bannedCall);
        }
    });
});
