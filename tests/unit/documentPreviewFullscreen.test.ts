// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../src/components/documents/PdfViewer', () => ({ default: () => null }));
vi.mock('../../src/components/documents/HtmlPagePreview', () => ({ default: () => null }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

import DocumentPreviewModal from '../../src/components/documents/DocumentPreviewModal';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const read = (path: string) => readFileSync(resolvePath(repoRoot, path), 'utf-8');
const roots: Array<ReturnType<typeof createRoot>> = [];

afterEach(() => {
    for (const root of roots.splice(0)) {
        act(() => root.unmount());
    }
    document.body.innerHTML = '';
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
});

describe('full-screen document reader', () => {
    it('portals the preview above split-pane and app-shell stacking contexts', async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        roots.push(root);

        await act(async () => {
            root.render(React.createElement(DocumentPreviewModal, {
                html: '<p>Selectable text</p>',
                title: 'Document preview',
                onClose: vi.fn(),
            }));
        });

        const overlay = document.body.querySelector('[data-document-preview-overlay]');
        expect(overlay?.parentElement).toBe(document.body);
        expect(host.contains(overlay)).toBe(false);
    });

    it('exposes selectable PDF and HTML text without consuming native find shortcuts', () => {
        const pdfViewer = read('src/components/documents/PdfViewer.tsx');
        const htmlPreview = read('src/components/documents/HtmlPagePreview.tsx');
        const globalStyles = read('src/index.css');

        expect(pdfViewer).toContain('new pdfjsLib.TextLayer');
        expect(pdfViewer).toContain('className="pdfjs-text-layer selectable"');
        expect(pdfViewer).toContain('enableTextSelection={!!isFullScreen}');
        expect(pdfViewer).toMatch(/e\.key === 'f'[\s\S]*?!e\.ctrlKey && !e\.metaKey/);
        expect(htmlPreview).toContain('selectable={isFullScreen}');
        expect(htmlPreview).toMatch(/e\.key === 'f'[\s\S]*?!e\.ctrlKey && !e\.metaKey/);
        expect(globalStyles).toContain('.pdfjs-text-layer ::selection');
        expect(globalStyles).toMatch(/\.selectable,\s*\.selectable \*[\s\S]*user-select: text !important/);
    });

    // ─── ROUND 43 (2026-12-01): immersive-bar + tooltip naming pins ───
    //     (owner report image_8ad733/8ad74c/8ad74f + "asked 3 times")
    it('labels the immersive entry point "Immersive Mode" everywhere', () => {
        const detail = read('src/components/details/DocumentDetailView.tsx');
        const htmlPreview = read('src/components/documents/HtmlPagePreview.tsx');

        // The expand control's tooltip/title/aria-label is Immersive Mode
        // (twice in the detail view: mobile header + desktop toolbar).
        expect(detail.match(/Tooltip text="Immersive Mode"/g)?.length).toBe(2);
        expect(detail).toContain('aria-label="Open Immersive Mode"');
        expect(detail).not.toContain('Open in immersive full-screen reader');
        expect(detail).not.toContain('aria-label="Full screen preview"');
        // The in-page expand toggle too.
        expect(htmlPreview).toContain('title="Immersive Mode"');
        expect(htmlPreview).toContain('aria-label="Open Immersive Mode"');
    });

    it('immersive bar: left side is ONLY file type + name; the one × sits beside Print', () => {
        const pdfViewer = read('src/components/documents/PdfViewer.tsx');
        const htmlPreview = read('src/components/documents/HtmlPagePreview.tsx');
        const modal = read('src/components/documents/DocumentPreviewModal.tsx');

        for (const [name, src] of [['PdfViewer', pdfViewer], ['HtmlPagePreview', htmlPreview]] as const) {
            // No close button on the left side anymore.
            expect(src).not.toContain('Left: file info + close');
            expect(src).toContain('Left: file info ONLY');
            // The single × beside Print, exact toolbar styling + Exit label.
            expect(src).toContain('title="Exit Immersive Mode (Esc)"');
            expect(src).toContain('aria-label="Exit Immersive Mode"');
            // The × uses the same toolbar button classes as Print (w-7 h-7
            // slate-100/zinc-700 pill), not the old 40px floating circle.
            expect(src).toMatch(
                /Exit Immersive Mode[\s\S]{0,600}?className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-zinc-700/
            );
        }

        // The floating overlapping close (top-3 right-3 circle) is GONE —
        // it sat on top of the Print cluster (image_8ad74f).
        expect(modal).not.toContain('absolute top-3 right-3');
        expect(modal).not.toContain('aria-label="Close preview"');
        // Esc still exits from anywhere (both viewers).
        expect(pdfViewer).toMatch(/e\.key === 'Escape'[\s\S]{0,400}?onClose\(\)/);
        expect(htmlPreview).toMatch(/e\.key === 'Escape'[\s\S]{0,400}?onRequestClose\(\)/);
    });

    it('wraps long document titles and keeps status pills readable in dark mode', () => {
        // Round 39: the middle panel became the Drive-style file manager
        // (documents/DocumentsFileManager + fileManagerParts) — the title-wrap
        // and dark-mode status-pill contracts live in the card/row markup now.
        const parts = read('src/components/documents/fileManagerParts.tsx');

        // Long titles wrap across two lines (line-clamp-2 + break-words),
        // never a single-line ellipsis that eats party names.
        expect(parts).toContain('line-clamp-2 break-words');
        // Card metadata rows keep wrapping (status badge + date + size).
        expect(parts).toContain('flex flex-wrap items-center gap-1.5');
        // Dark-mode pill contrast preserved for the litigation lifecycle.
        expect(parts).toContain('dark:text-green-300');
        expect(parts).toContain('dark:text-blue-300');
        expect(parts).toContain('dark:text-orange-300');
    });
});
