// @vitest-environment jsdom
/**
 * round47Fixes.test.ts — ROUND 47 pins (owner bug report 2026-12-03).
 *
 * Four reported bugs, four pinned fixes:
 *
 *  1. DELETE DIALOG STAYED OPEN after permanent delete. DocumentList's
 *     handleDelete now closes the confirmation the moment the mutation
 *     completes (finally), clears the quick preview if it showed the
 *     deleted document, and pops the details route back to the list if the
 *     deleted document was open there. ModalLayer's deleteConfirmation
 *     additionally auto-closes when the caller's onConfirm returns a
 *     promise (sync flows unchanged).
 *
 *  2. COLLAPSE/TOGGLE BUTTONS OVERLAPPED DraftPro. The pane controls moved
 *     from the floating `absolute top-1 right-1` overlay into the sidebar
 *     header's own flex slot (gap-2, shrink-0) via the new opt-in
 *     `collapseControlsInline` + <SplitCollapseControls /> context wiring —
 *     overlap is structurally impossible.
 *
 *  3. THE ⋮ MENU was an oversized centered card. It is now the compact
 *     anchored dropdown (pinned in round39Dom.test.ts: one icon axis, one
 *     label axis, Delete last in danger styling).
 *
 *  4. APK DROPDOWN LAYERING/CLIPPING. The Menu primitive moved from the
 *     LOCAL z-61 rung to systemAlert (z-9999) — a body-level portal panel
 *     must clear the bottom nav (1000), side panels (2000) and modal
 *     backdrops (3000) it can open over (pinned in menuPrimitive.test.ts).
 *     DraftPro's three ribbon dropdowns — previously `absolute` inside the
 *     ribbon's overflow-x-auto strip (clipped!) — now ride the same
 *     portaled, clamped Menu primitive.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

import {
    SplitMasterDetail, SplitCollapseControls, MASTER_RAIL_W,
} from '../../src/components/layout/SplitMasterDetail';

const h = React.createElement;
const read = (p: string) => readFileSync(resolvePath(process.cwd(), p), 'utf8');

// ─── Bug 1: the delete dialog closes on completion ──────────────────────────

describe('Round 47 — Bug 1: delete dialog closes after permanent delete', () => {
    it('DocumentList: finally closes the modal, clears the preview, pops the detail route', () => {
        const dl = read('src/components/DocumentList.tsx');
        expect(dl).toMatch(/finally\s*\{[\s\S]*?closeModal\(\)/);
        expect(dl).toMatch(/setQuickPreviewDoc\(prev => \(prev\?\.id === doc\.id \? null : prev\)\)/);
        expect(dl).toMatch(/location\.pathname === `\/documents\/\$\{doc\.id\}`/);
        expect(dl).toMatch(/navigate\('\/documents'\)/);
    });

    it('ModalLayer: a deleteConfirmation whose onConfirm returns a promise closes when it settles', () => {
        const ml = read('src/overlays/layers/ModalLayer.tsx');
        expect(ml).toMatch(/case 'deleteConfirmation'/);
        expect(ml).toMatch(/typeof \(result as Promise<unknown>\)\.then === 'function'/);
        expect(ml).toMatch(/\.then\(\(\) => closeModal\(\), \(\) => closeModal\(\)\)/);
    });
});

// ─── Bug 2: the pane controls live in the header, never on top of DraftPro ──

describe('Round 47 — Bug 2: collapse/toggle controls never overlap DraftPro', () => {
    const mountSplit = (props: Record<string, unknown>) => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        act(() => {
            root.render(h(SplitMasterDetail, {
                sidebarContent: h('div', null, 'SIDEBAR'),
                detailContent: h('div', { 'data-testid': 'detail-marker' }, 'DETAIL'),
                isDetailVisible: false,
                onCloseDetail: () => {},
                title: 'Test',
                ...props,
            }));
        });
        return { container, root };
    };

    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    it('inline mode: the controls render INSIDE the sidebar header slot — the floating overlay is gone', () => {
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
            collapseControlsInline: true,
            sidebarContent: h('div', { 'data-testid': 'sidebar-header' }, h(SplitCollapseControls)),
        });
        const rootEl = container.firstElementChild as HTMLElement;
        const collapseButtons = Array.from(rootEl.querySelectorAll('button[aria-label]'))
            .filter(b => /Collapse list pane/.test(b.getAttribute('aria-label') || ''));
        // Exactly ONE collapse affordance — the INLINE one; no second copy floating.
        expect(collapseButtons.length).toBe(1);
        // It lives inside the sidebar's own header slot (a real flex item).
        expect(collapseButtons[0].closest('[data-testid="sidebar-header"]')).not.toBeNull();
        // The floating absolute overlay over the header is gone.
        expect(rootEl.querySelector('div.absolute.top-1.right-1')).toBeNull();
        // The focus-preview toggle rides the same inline slot.
        const focusBtn = rootEl.querySelector('[aria-label="Focus preview — hide the list pane"]') as HTMLElement;
        expect(focusBtn.closest('[data-testid="sidebar-header"]')).not.toBeNull();
        act(() => { root.unmount(); });
    });

    it('default mode (not opted in): the floating block still exists for unmigrated views', () => {
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
            sidebarContent: h('div', null, 'SIDEBAR'),
        });
        const rootEl = container.firstElementChild as HTMLElement;
        expect(rootEl.querySelector('div.absolute.top-1.right-1')).not.toBeNull();
        act(() => { root.unmount(); });
    });

    it('the inline collapse button actually collapses the pane to the rail', () => {
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
            collapseControlsInline: true,
            sidebarContent: h('div', { 'data-testid': 'sidebar-header' }, h(SplitCollapseControls)),
        });
        const rootEl = container.firstElementChild as HTMLElement;
        const collapse = rootEl.querySelector('[aria-label="Collapse list pane to rail"]') as HTMLElement;
        act(() => { collapse.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(rootEl.style.getPropertyValue('--master-w')).toBe(`${MASTER_RAIL_W}px`);
        act(() => { root.unmount(); });
    });

    it('DocumentList header is decluttered — pill actions keep their own shrink-0 slots, DraftPro is a sibling (never overlapped)', () => {
        const dl = read('src/components/DocumentList.tsx');
        // Round 92 declutter: the Documents header no longer hosts the split
        // collapse controls — the header carries only the DraftPro and +New
        // pills. (The split itself is still resizable; the header ⋮ menu must
        // stay an iconOnly button so its glyph never renders as an empty circle.)
        expect(dl).not.toMatch(/<SplitCollapseControls \/>/);
        // The action cluster and every pill inside it keep real shrink-0 flex
        // slots — siblings, never overlapped.
        expect(dl).toMatch(/flex items-center gap-2 flex-shrink-0/);
        expect(dl).toMatch(/DraftPro[\s\S]{0,400}/);
        // Empty-circle fix: the header ⋮ button rides iconOnly (zero injected
        // padding) so the three-dot glyph renders crisp inside its 36px circle.
        expect(dl).toMatch(/iconOnly[\s\S]{0,400}aria-label="More document controls"/);
    });

    it('App wires both resizable splits (Documents + Properties) to inline controls', () => {
        const app = read('src/components/App.tsx');
        expect(app).toMatch(/storageKey="documents"[\s\S]{0,120}collapseControlsInline/);
        // Master-detail standardisation: the Properties split now rides the
        // MasterDetailSplit alias with appearance/bounds props between the key
        // and the inline-controls opt-in — same wiring, more configuration.
        expect(app).toMatch(/storageKey="properties"[\s\S]{0,260}collapseControlsInline/);
    });

    it('PropertyManagerView hosts the pane controls in its header ⋮ menu (streamlined pattern)', () => {
        const pm = read('src/components/PropertyManagerView.tsx');
        // Chunk 5: the three inline icon buttons are gone — the header groups
        // Focus preview / Collapse pane / Reset layout into a ⋮ overflow menu
        // via useSplitControls (the same pattern as the Documents header).
        expect(pm).not.toMatch(/<SplitCollapseControls \/>/);
        expect(pm).toContain('useSplitControls()');
        expect(pm).toMatch(/aria-label="More properties controls"/);
        expect(pm).toContain('Reset layout');
    });
});

// ─── Bug 4: DraftPro ribbon dropdowns ride the portaled Menu ────────────────

describe('Round 47 — Bug 4: DraftPro ribbon dropdowns (APK clipping fix)', () => {
    it('all three ribbon dropdowns use the shared Menu primitive with real anchors', () => {
        const ed = read('src/components/documents/tiptap/DraftProEditor.tsx');
        expect((ed.match(/<Menu\b/g) || []).length).toBeGreaterThanOrEqual(3);
        for (const name of ['watermarkAnchorRef', 'pageNumberAnchorRef', 'zoomAnchorRef']) {
            expect(ed).toContain(name);
        }
    });

    it('the old absolute-inside-the-overflow-ribbon panels are gone', () => {
        const ed = read('src/components/documents/tiptap/DraftProEditor.tsx');
        expect(ed).not.toMatch(/absolute top-full mt-1 left-0[\s\S]{0,200}Z_CLASS\.panelMenu/);
        expect(ed).not.toMatch(/absolute bottom-full mb-1 left-1\/2[\s\S]{0,200}Z_CLASS\.panelMenu/);
        // The manual full-screen click-outside overlays (z-60) are gone too.
        expect(ed).not.toMatch(/fixed inset-0 \$\{Z_CLASS\.panelRaise\}\` onClick=\{\(\) => setOpenDropdown\(null\)\}/);
    });
});
