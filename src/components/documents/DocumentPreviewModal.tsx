import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import PdfViewer, { type PdfViewState, type PdfViewerHandle } from './PdfViewer';
import HtmlPagePreview from './HtmlPagePreview';
import { DocxPreview, ImageViewerSurface, UnpreviewableFileSurface, isImageFile, isDocxFile } from './previewSurfaces';
import {
    ViewerPageNav,
    ViewerZoom,
    ViewerThumbnailsButton,
    ViewerHelpButton,
    ViewerShortcutsHelp,
} from './viewerControls';

import { Z_CLASS } from '../../overlays/constants';
import { useAccentSkinClass } from '../../contexts/AccentThemeContext';

export interface DocumentPreviewModalProps {
    html?: string;
    /** PDF documents: the resolved (blob-backed) URL for pdfjs. */
    fileUrl?: string;
    /** Non-PDF file documents: the raw File object (image / DOCX / other). */
    file?: any;
    /** Resolved URL for `file` (data: URL or fetched storage URL). */
    rawUrl?: string | null;
    title: string;
    onClose: () => void;
    onDownload?: () => void;
}

const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
    html,
    fileUrl,
    file,
    rawUrl,
    title,
    onClose,
    onDownload,
}) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const pdfRef = useRef<PdfViewerHandle>(null);
    const [pdfState, setPdfState] = useState<PdfViewState | null>(null);
    const [helpOpen, setHelpOpen] = useState(false);
    const helpAnchorRef = useRef<HTMLDivElement>(null);
    const isPdf = !!fileUrl;
    const fileActiveUrl = rawUrl || file?.dataUrl || '';
    const isImage = !isPdf && !html && !!file && isImageFile(file);
    const isDocx = !isPdf && !html && !!file && isDocxFile(file);
    const isOtherFile = !isPdf && !html && !!file && !isImage && !isDocx;
    // The reader-bar badge tells the truth about WHAT is expanded.
    const badge = isPdf ? 'PDF' : isDocx ? 'DOCX' : isImage ? 'IMG' : isOtherFile ? 'FILE' : 'HTML';

    // The overlay renders via createPortal to document.body — OUTSIDE the
    // .app-container that carries the accent skin class. Without re-applying
    // it here the immersive viewer fell back to the corporate-green :root
    // register while the inline viewer wore the workspace accent.
    const skinClass = useAccentSkinClass();

    // Lock body scroll on mount, restore on unmount. Focus the container so
    // keyboard shortcuts work immediately without an extra click, and return
    // focus to the element that opened the reader on exit.
    useEffect(() => {
        const prevOverflow = document.body.style.overflow;
        const prevPaddingRight = document.body.style.paddingRight;
        const previouslyFocused = document.activeElement as HTMLElement | null;
        document.body.style.overflow = 'hidden';
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        if (scrollbarWidth > 0) {
            document.body.style.paddingRight = `${scrollbarWidth}px`;
        }
        const t = window.setTimeout(() => containerRef.current?.focus(), 50);

        return () => {
            document.body.style.overflow = prevOverflow;
            document.body.style.paddingRight = prevPaddingRight;
            window.clearTimeout(t);
            previouslyFocused?.focus?.();
        };
    }, []);

    // Back-button support: Android back / browser back closes the reader
    // instead of leaving the app. A sentinel history entry is pushed on
    // mount; popstate closes; closing via the Close button / Esc consumes
    // the sentinel so history stays balanced.
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    useEffect(() => {
        let closedViaPop = false;
        let sentinelPushed = false;

        // Push AFTER the mount settles. React 18 StrictMode (dev) runs
        // mount → cleanup → mount inside one commit: a synchronous push
        // here would be immediately followed by the first cleanup's
        // history.back(), which pops the SECOND push's entry and fires a
        // popstate that closed the reader the instant it opened. Deferring
        // by a frame makes the double-invoked lifecycle cancel its own
        // pending push, and production behaviour stays identical.
        const pushTimer = window.setTimeout(() => {
            try {
                window.history.pushState({ practiceProDocPreview: true }, '');
                sentinelPushed = true;
            } catch { /* noop */ }
        }, 0);

        const handlePop = () => {
            if (closedViaPop || !sentinelPushed) return;
            // Guard: a REAL back press pops the session to the PREVIOUS
            // entry, so the live history state no longer carries our
            // sentinel. A popstate that still reports it means the session
            // never left our entry — ignore it, the reader stays open.
            const live = window.history.state as { practiceProDocPreview?: boolean } | null;
            if (live && live.practiceProDocPreview) return;
            closedViaPop = true;
            onCloseRef.current();
        };
        window.addEventListener('popstate', handlePop);
        return () => {
            window.clearTimeout(pushTimer);
            window.removeEventListener('popstate', handlePop);
            if (sentinelPushed && !closedViaPop) {
                // Closed via the Close pill / Esc — consume the sentinel
                // entry. The popstate listener is already gone, so this
                // cannot re-trigger onClose.
                try { window.history.back(); } catch { /* noop */ }
            }
        };
    }, []);

    // The readers handle Escape themselves when the event passes through
    // the viewer container (reading mode exits FIRST, then a second Escape
    // closes — see PdfViewer/HtmlPagePreview). This window-level listener
    // is the safety net for every OTHER focus position (the reader wrapper,
    // the header bar, body). It deliberately does NOT honour
    // e.defaultPrevented: a reader-level handler has already had its say
    // for viewer-scoped events, and unrelated document-scoped handlers that
    // cancel the default for their own purposes must not swallow the exit.
    // (Menus are unaffected: the shared Menu primitive stops propagation on
    // Escape at the document capture phase, so an open menu closes and the
    // reader stays.)
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            const target = e.target as HTMLElement | null;
            if (target?.closest('[data-document-viewer-root]')) return;
            e.preventDefault();
            onCloseRef.current();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    return createPortal(
        <div
            data-document-preview-overlay
            className={`fixed inset-0 ${skinClass} ${Z_CLASS.modalPeak} flex flex-col bg-white dark:bg-zinc-950 animate-in fade-in duration-200`}
            role="dialog"
            aria-modal="true"
            aria-label={title}
        >
            {/* ─── Expanded reader bar — ONE compact header ─── */}
            <header className="flex-shrink-0 h-12 flex items-center gap-2 px-3 sm:px-4 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest flex-shrink-0 bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400">
                    {badge}
                </span>
                <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate" title={title}>
                        {title}
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate tabular-nums">
                        {isPdf
                            ? pdfState?.numPages ? `${pdfState.numPages} page${pdfState.numPages === 1 ? '' : 's'}` : 'Expanded view'
                            : isDocx ? 'Word document — expanded view'
                            : isImage ? 'Image — expanded view'
                            : isOtherFile ? file?.name || 'Expanded view'
                            : 'Expanded view'}
                    </p>
                </div>

                {isPdf && pdfState && (
                    <div className="hidden sm:flex items-center gap-1 flex-shrink-0">
                        <ViewerPageNav
                            page={pdfState.currentPage}
                            totalPages={pdfState.numPages}
                            onPrev={() => pdfRef.current?.prevPage()}
                            onNext={() => pdfRef.current?.nextPage()}
                        />
                        <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-zinc-700" aria-hidden="true" />
                        <ViewerZoom
                            percent={pdfState.percent}
                            fitMode={pdfState.fitMode}
                            onZoomOut={() => pdfRef.current?.zoomOut()}
                            onZoomIn={() => pdfRef.current?.zoomIn()}
                            onCycleFit={() => pdfRef.current?.cycleFit()}
                        />
                        <ViewerThumbnailsButton
                            open={pdfState.thumbnailsOpen}
                            onClick={() => pdfRef.current?.toggleThumbnails()}
                            disabled={pdfState.numPages <= 1}
                        />
                    </div>
                )}

                <div ref={helpAnchorRef} className="flex-shrink-0">
                    <ViewerHelpButton onClick={() => setHelpOpen(o => !o)} />
                </div>
                <ViewerShortcutsHelp
                    anchorRef={helpAnchorRef}
                    open={helpOpen}
                    onClose={() => setHelpOpen(false)}
                />

                {/* THE exit affordance — always visible, top-right, with an
                    explicit accessible name and a generous hit box. */}
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Exit expanded view"
                    title="Exit expanded view (Esc)"
                    className="h-8 px-3 rounded-md inline-flex items-center gap-1.5 text-xs font-semibold flex-shrink-0 bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                    <X className="w-4 h-4" />
                    <span className="hidden sm:inline">Close</span>
                </button>
            </header>

            {/* ─── Document surface — no nested card, no padding frame. ───
                Every previewable kind renders here: PDF (pdfjs), paginated
                HTML content, and — the gap this closes — image and DOCX
                file documents, which previously expanded to a blank sheet. */}
            <div ref={containerRef} tabIndex={-1} className="flex-1 min-h-0 outline-none flex flex-col">
                {isPdf ? (
                    <PdfViewer
                        ref={pdfRef}
                        fileUrl={fileUrl}
                        title={title}
                        isFullScreen
                        onClose={onClose}
                        onDownload={onDownload}
                        floatingToolbar
                        maxFitScale={1.8}
                        onViewStateChange={setPdfState}
                    />
                ) : html ? (
                    <HtmlPagePreview
                        html={html}
                        title={title}
                        isFullScreen
                        bare
                        onRequestClose={onClose}
                    />
                ) : isImage && fileActiveUrl ? (
                    <ImageViewerSurface file={file} activeUrl={fileActiveUrl} />
                ) : isDocx && fileActiveUrl ? (
                    <DocxPreview file={file} activeUrl={fileActiveUrl} />
                ) : file ? (
                    <UnpreviewableFileSurface file={file} activeUrl={fileActiveUrl} onDownload={onDownload} />
                ) : null}
            </div>
        </div>,
        document.body
    );
};

export default DocumentPreviewModal;
