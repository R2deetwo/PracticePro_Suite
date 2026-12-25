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

    it('names the expand affordance "Expanded view" everywhere', () => {
        const detail = read('src/components/details/DocumentDetailView.tsx');
        const htmlPreview = read('src/components/documents/HtmlPagePreview.tsx');

        expect(detail).toContain('label="Expanded view"');
        expect(detail).not.toContain('Open Immersive Mode');
        expect(htmlPreview).toContain('title="Expanded view"');
        expect(htmlPreview).toContain('aria-label="Open expanded view"');
    });

    it('expanded reader: one bar with the title, page controls and an always-visible Exit', () => {
        const pdfViewer = read('src/components/documents/PdfViewer.tsx');
        const modal = read('src/components/documents/DocumentPreviewModal.tsx');

        // The exit is in the reader bar, top-right, with an explicit name.
        expect(modal).toContain('aria-label="Exit expanded view"');
        expect(modal).toContain('title="Exit expanded view (Esc)"');
        expect(modal).toContain('ViewerPageNav');
        expect(modal).toContain('ViewerZoom');
        expect(modal).toContain('ViewerThumbnailsButton');

        // The viewer itself renders no duplicate title row or Close pill —
        // the owning bar is the one control surface.
        expect(pdfViewer).not.toContain('title="Close viewer (Esc)"');
        expect(pdfViewer).not.toContain('Left: file info ONLY');
        expect(pdfViewer).not.toContain('aria-label="Close document viewer"');
    });

    it('mobile viewer ergonomics: back-button exit, floating toolbar, transform-based pinch', () => {
        const pdfViewer = read('src/components/documents/PdfViewer.tsx');
        const modal = read('src/components/documents/DocumentPreviewModal.tsx');

        // Back-button support: Android back closes the reader via a sentinel
        // history entry, balanced on unmount.
        expect(modal).toContain('practiceProDocPreview');
        expect(modal).toContain("window.addEventListener('popstate', handlePop)");

        // Narrow panes get the compact floating toolbar instead of a
        // permanently expanded tools strip.
        expect(pdfViewer).toContain('floatingToolbar');
        expect(pdfViewer).toContain('bottom-3 left-1/2 -translate-x-1/2');

        // Pinch-to-zoom is a CSS transform during the gesture (no re-render
        // per touchmove) committed ONCE on release.
        expect(pdfViewer).toContain('root.style.transformOrigin');
        expect(pdfViewer).toContain("root.style.transform = `scale(");
        expect(pdfViewer).toContain("el.style.touchAction = 'none'");
    });

    it('wraps long document titles and keeps status pills readable in dark mode', () => {
        const parts = read('src/components/documents/fileManagerParts.tsx');

        expect(parts).toContain('line-clamp-2 break-words');
        expect(parts).toContain('flex flex-wrap items-center gap-1.5');
        expect(parts).toContain('dark:text-green-300');
        expect(parts).toContain('dark:text-blue-300');
        expect(parts).toContain('dark:text-orange-300');
    });
});

describe('documents workspace', () => {
    it('removes the redundant Documents breadcrumb and the Preview/ALDIA/History tab row', () => {
        const detail = read('src/components/details/DocumentDetailView.tsx');

        expect(detail).not.toContain('<Breadcrumbs');
        expect(detail).not.toContain('activeTab');
        expect(detail).toContain('label="More actions"');
        expect(detail).toContain('role="dialog"');
        expect(detail).toContain('Close panel');
    });

    it('keeps ALDIA Analysis, History and the pipeline one click away in the overflow menu', () => {
        const detail = read('src/components/details/DocumentDetailView.tsx');

        expect(detail).toMatch(/MenuLabel>Analysis[\s\S]*?ALDIA/);
        expect(detail).toMatch(/History[\s\S]*?setPanel\('history'\)/);
        expect(detail).toMatch(/setPanel\('litigation'\)/);
        expect(detail).toContain('Fit to width');
        expect(detail).toContain('Actual size');
    });

    it('expands image and DOCX file documents with the SAME surfaces the inline pane uses', () => {
        const modal = read('src/components/documents/DocumentPreviewModal.tsx');
        const surfaces = read('src/components/documents/previewSurfaces.tsx');
        const detail = read('src/components/details/DocumentDetailView.tsx');

        // The reader bar tells the truth about WHAT is expanded.
        expect(modal).toContain("isPdf ? 'PDF' : isDocx ? 'DOCX' : isImage ? 'IMG'");
        // The surfaces live in ONE place shared by the inline pane and the
        // expanded reader — no divergence, no blank sheet on expand.
        expect(surfaces).toContain('export const ImageViewerSurface');
        expect(surfaces).toContain('export const DocxPreview');
        expect(surfaces).toContain('export const UnpreviewableFileSurface');
        expect(surfaces).toContain('aria-label="Rotate left"');
        expect(surfaces).toContain('aria-label="Rotate right"');
        expect(surfaces).toContain("await import('mammoth')");
        // The detail pane renders the shared surfaces and passes the raw
        // file to the expanded reader.
        expect(detail).toContain("from '../documents/previewSurfaces'");
        expect(detail).toContain('<ImageViewerSurface file={file} activeUrl={activeUrl} />');
        expect(detail).toMatch(/file=\{document\.file\}[\s\S]*?rawUrl=\{resolvedFile\.activeUrl\}/);
        // The modal body switches on the resolved kind.
        expect(modal).toContain('<ImageViewerSurface file={file} activeUrl={fileActiveUrl} />');
        expect(modal).toContain('<DocxPreview file={file} activeUrl={fileActiveUrl} />');
        expect(modal).toContain('<UnpreviewableFileSurface file={file} activeUrl={fileActiveUrl} onDownload={onDownload} />');
    });

    it('renders the PDF directly in the pane with no nested viewer card', () => {
        const detail = read('src/components/details/DocumentDetailView.tsx');
        const fileViewer = detail.slice(
            detail.indexOf('const FileViewer'),
            detail.indexOf('const DocumentDetailViewContent'),
        );

        expect(fileViewer).not.toContain('<PdfViewer');
        expect(detail).toContain('floatingToolbar={!viewerControlsInHeader}');
        expect(detail).toContain('onViewStateChange={setViewerState}');
        expect(detail).toContain('resolvedFile.src');
    });

    it('defaults the PDF to fit-width so the page uses the pane width', () => {
        const pdfViewer = read('src/components/documents/PdfViewer.tsx');

        expect(pdfViewer).toContain("useState<ZoomState>({ mode: 'fit-width' })");
        expect(pdfViewer).toContain("if (z.mode === 'fit-width') return { mode: 'fit-page' }");
        expect(pdfViewer).toContain('maxFitScale');
        expect(pdfViewer).toContain('setResizeKey');
    });

    it('gives the documents split a larger detail floor and a narrower default list', () => {
        const app = read('src/components/App.tsx');
        const split = read('src/components/layout/SplitMasterDetail.tsx');

        expect(app).toContain('defaultMaster={380}');
        expect(app).toContain('detailFloor={480}');
        expect(split).toContain('detailFloor = 360');
        expect(split).toContain('containerW - detailFloor');
    });

    it('syncs the list selection with the routed document and scrolls it into view', () => {
        const manager = read('src/components/documents/DocumentsFileManager.tsx');
        const parts = read('src/components/documents/fileManagerParts.tsx');

        expect(manager).toContain('selectedId');
        expect(manager).toContain('scrollIntoView');
        expect(parts).toContain('aria-selected={selected}');
        expect(parts).toContain('id={`doc-row-${doc.id}`}');
        expect(parts).toContain('DocumentsEmptyState');
    });
});
