// @vitest-environment jsdom
/**
 * round41Dom.test.ts — Round 41 "Stitch craft" DOM pins (2026-12-01).
 *
 * The owner brought Google Stitch mockups of the Documents middle panel and
 * asked for that craft on the rows/cards WITHOUT touching the viewport.
 * This file mounts the presentational layer (fileManagerParts.tsx, same
 * minimal react-dom harness as round39Dom.test.ts) and pins what the
 * mockup promised:
 *
 *   - folder rows: icon-in-tile + right chevron + "empty matter" state for
 *     zero-doc matters + the right-aligned "auto-organized by matter" hint;
 *   - file rows: badge → bold title → gray PARTIES subtitle → hairline
 *     divider → "size · EXT" + date footer, plus the left blue accent on
 *     the selected row;
 *   - search results: file matches GROUP under their parent folder
 *     ("Matches in <folder>" header) with a View-folder link that jumps
 *     straight into that folder.
 */
import { describe, it, expect, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { buildFolderTree, FolderNode } from '../../src/utils/documentFolderTree';
import { Document, Matter, MatterType, MatterStatus, BillingModel } from '../../src/types';
import {
    FolderRowsContent, FolderGridContent, SearchResults,
} from '../../src/components/documents/fileManagerParts';

const h = React.createElement;

// ─── Fixtures ────────────────────────────────────────────────────────────────

const matter1: Matter = {
    id: 'm1', firmId: 'f1', referenceNumber: 'PP-0001', suitNumber: 'LSD/54321/2026',
    title: 'Chinedu & Sons', type: MatterType.CivilLitigation, clientId: 'c1',
    court: 'Lagos', judicialDivision: 'Ikeja', stage: 'Pleadings', stageLastUpdated: '2026-11-01',
    createdAt: '2026-10-01', hourlyRate: 0, billingModel: BillingModel.FixedFee,
    status: MatterStatus.Active, assignedUsers: ['u1'],
};
const matter2: Matter = {
    id: 'm2', firmId: 'f1', referenceNumber: 'PP-0002', suitNumber: 'LSD/99999/2026',
    title: 'Pretaught Nigeria Limited', type: MatterType.CorporateCommercial, clientId: 'c2',
    court: 'Lagos', judicialDivision: 'Ikeja', stage: 'Incorporation', stageLastUpdated: '2026-11-01',
    createdAt: '2026-11-01', hourlyRate: 0, billingModel: BillingModel.FixedFee,
    status: MatterStatus.Active, assignedUsers: ['u1'],
};

const kozy: Document = {
    id: 'k1', firmId: 'f1', title: 'KOZY - THE KEEP TENANCY AGREEMENT', categoryId: 'doc_agreements',
    dateFiled: '2026-09-23', assignedUsers: ['u1'], signedAt: '2026-09-23T12:00:00Z',
    file: { name: 'KOZY - THE KEEP TENANCY AGREEMENT.pdf', type: 'application/pdf', size: 2516582, filePath: 'kozy.pdf' },
    extractedMetadata: {
        contractType: 'Tenancy', partiesInvolved: ['KOZY APARTMENTS', 'MR. OWOLAWI IFEOLUWA VICTOR'],
        effectiveDate: null, expirationDate: null, autoRenewalDate: null,
        governingLaw: 'Nigeria', jurisdiction: 'Lagos',
    },
};
const precedent: Document = {
    id: 'a1', firmId: 'f1', title: 'Statement of Claim', categoryId: 'doc_pleadings',
    dateFiled: '2026-11-20', assignedUsers: ['u1'], matterId: 'm1', isCourtProcess: true, litigationStatus: 'draft',
};

const CATS = [
    { id: 'doc_pleadings', name: 'Pleadings' },
    { id: 'doc_agreements', name: 'Agreements' },
];

const tree = buildFolderTree({
    documents: [kozy, precedent],
    matters: [matter1, matter2],
    customFolders: [],
});
const rootFolder = tree;
const matterNode = tree.children.find(n => n.id === 'matter:m1')! as FolderNode;
const generalNode = tree.children.find(n => n.id === 'general')! as FolderNode;

const noop = () => { };

// ─── Harness (repo-standard minimal react-dom) ──────────────────────────────

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mount = (el: React.ReactElement) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(el); });
    return container;
};

afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
});

const textOf = () => (container?.textContent || '');

// ─── Folder rows: tile + chevron + empty state + right-aligned hint ─────────

describe('Round 41 DOM — folder row craft', () => {
    const rootProps = () => ({
        current: rootFolder, visibleFolders: tree.children, docFiles: [],
        selectedDocId: null, isTouch: false, dragDocId: null, dropTargetId: null,
        categoryName: (id?: string) => CATS.find(c => c.id === id)?.name,
        matterLabel: 'Matter',
        onOpenFolder: noop, onSelect: noop, onOpen: noop, onMenu: noop, onFolderMenu: noop,
        onDragStart: noop, onDropOnFolder: noop, setDropTargetId: noop, onAssignToMatter: noop,
    });

    it('paints the right-aligned auto-organized hint, and an empty matter shows its empty state', () => {
        mount(h(FolderRowsContent, rootProps()));
        // Root-level section hint (right-aligned in the section header).
        expect(textOf()).toContain('auto-organized by matter');
        // A matter with zero documents says so — the Stitch "Empty matter" row
        // (Round 92 restyle capitalizes the hint: "Empty matter").
        expect(textOf()).toContain('0 items');
        expect(textOf()).toContain('Empty matter');
        // Populated matter still paints its suit pill + count.
        expect(textOf()).toContain('LSD/54321/2026');
        expect(textOf()).toContain('1 item');
    });

    it('gives every folder row a chevron affordance (the mockup\'s ">" at the row end)', () => {
        mount(h(FolderRowsContent, rootProps()));
        const pretaughtRow = container!.querySelector('[title="Pretaught Nigeria Limited — Corporate & Commercial"]') as HTMLElement;
        expect(pretaughtRow).toBeTruthy();
        // The chevron wrapper is the only aria-hidden decoration in the row.
        expect(pretaughtRow.querySelector('span[aria-hidden="true"]')).toBeTruthy();
    });
});

// ─── File rows: badge → title → parties subtitle → divider → footer ─────────

describe('Round 41 DOM — file row craft', () => {
    const rowsProps = (extra: Record<string, unknown> = {}) => ({
        current: generalNode, visibleFolders: [], docFiles: generalNode.docs,
        selectedDocId: null, isTouch: false, dragDocId: null, dropTargetId: null,
        categoryName: (id?: string) => CATS.find(c => c.id === id)?.name,
        matterLabel: 'Matter',
        onOpenFolder: noop, onSelect: noop, onOpen: noop, onMenu: noop, onFolderMenu: noop,
        onDragStart: noop, onDropOnFolder: noop, setDropTargetId: noop, onAssignToMatter: noop,
        ...extra,
    });

    it('paints the parties subtitle and the size·EXT + date meta footer below the divider', () => {
        mount(h(FolderRowsContent, rowsProps()));
        // Signed-original badge (the mockup's green pill wording).
        expect(textOf()).toContain('Signed Original');
        // Title in full.
        expect(textOf()).toContain('KOZY - THE KEEP TENANCY AGREEMENT');
        // Gray subtitle: the parties the analysis extracted.
        expect(textOf()).toContain('KOZY APARTMENTS & MR. OWOLAWI IFEOLUWA VICTOR');
        // Footer meta: 2516582 bytes → "2.4 MB · PDF".
        expect(textOf()).toContain('2.4 MB · PDF');
        // The divider footer keeps the hairline styling (Drive-style).
        expect(container!.innerHTML).toContain('border-t border-slate-100');
    });

    it('paints the same craft on wide grid cards', () => {
        mount(h(FolderGridContent, rowsProps()));
        expect(textOf()).toContain('Signed Original');
        expect(textOf()).toContain('KOZY APARTMENTS & MR. OWOLAWI IFEOLUWA VICTOR');
        expect(textOf()).toContain('2.4 MB · PDF');
    });

    it('marks the selected row with the left accent edge (ring + accent bar)', () => {
        mount(h(FolderRowsContent, rowsProps({ selectedDocId: kozy.id })));
        const row = container!.querySelector('[title="KOZY - THE KEEP TENANCY AGREEMENT"]') as HTMLElement;
        expect(row).toBeTruthy();
        // Selection ring + the mockup's left blue accent bar.
        expect(row.className).toContain('ring-primary-300');
        expect(row.className).toContain('bg-primary-50/70');
        expect(row.innerHTML).toContain('bg-primary-500');
    });
});

// ─── Search results grouped under their parent folder ───────────────────────

describe('Round 41 DOM — grouped search results', () => {
    it('groups file matches under their parent folder with a View-folder link that jumps in', () => {
        const opened: string[] = [];
        const parentOf = (d: Document): FolderNode | undefined => {
            if (d.matterId === 'm1') return matterNode;
            if (!d.matterId) return generalNode;
            return undefined;
        };
        // Hits order: the matter match first, the General match second —
        // so the FIRST group header + View-folder link belong to matter:m1.
        mount(h(SearchResults, {
            hits: [
                { doc: precedent, field: 'matter' },
                { doc: kozy, field: 'title' },
            ],
            folderHits: [], docs: [precedent, kozy], view: 'rows',
            selectedDocId: null, isTouch: false,
            categoryName: (id?: string) => CATS.find(c => c.id === id)?.name,
            parentOf,
            onOpenFolder: (n: FolderNode) => opened.push(n.id),
            onSelect: noop, onOpen: noop, onMenu: noop,
        }));
        // Two groups, each headed by the folder the matches live in.
        const headers = Array.from(container!.querySelectorAll('h4')).map(e => e.textContent || '');
        expect(headers).toContain('Matches in Chinedu & Sons — Civil Litigation');
        expect(headers).toContain('Matches in General / Unassigned');
        // The View-folder link jumps into the first group's parent.
        const viewBtn = Array.from(container!.querySelectorAll('button')).find(
            b => (b.textContent || '').trim() === 'View folder'
        ) as HTMLElement;
        expect(viewBtn).toBeTruthy();
        act(() => { viewBtn.click(); });
        expect(opened).toEqual(['matter:m1']);
    });

    it('keeps the no-matches empty state when nothing matched', () => {
        mount(h(SearchResults, {
            hits: [], folderHits: [], docs: [], view: 'rows',
            selectedDocId: null, isTouch: false,
            categoryName: (id?: string) => CATS.find(c => c.id === id)?.name,
            onOpenFolder: noop, onSelect: noop, onOpen: noop, onMenu: noop,
        }));
        expect(textOf()).toContain('No matches');
    });
});
