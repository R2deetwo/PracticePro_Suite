import React, { useState, useEffect, useRef, useMemo, useCallback, forwardRef, useImperativeHandle } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { X, Loader2 } from 'lucide-react';
import {
    ViewerPageNav,
    ViewerZoom,
    ViewerThumbnailsButton,
    type ViewerFitMode,
} from './viewerControls';

// Configure pdf.js worker. Using the URL constructor ensures Vite bundles
// the worker file correctly during build.
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
).href;

type ViewMode = 'single' | 'continuous' | 'reading';

type ZoomState =
    | { mode: 'fit-page' }
    | { mode: 'fit-width' }
    | { mode: 'custom'; percent: number };

/** Everything the document header / expanded reader needs to render the
 *  viewer controls. Emitted through `onViewStateChange`. */
export interface PdfViewState {
    currentPage: number;
    numPages: number;
    percent: number;
    fitMode: ViewerFitMode;
    rotation: number;
    viewMode: ViewMode;
    thumbnailsOpen: boolean;
    canZoomIn: boolean;
    canZoomOut: boolean;
}

export interface PdfViewerHandle {
    nextPage: () => void;
    prevPage: () => void;
    goToPage: (page: number) => void;
    zoomIn: () => void;
    zoomOut: () => void;
    /** fit-width → fit-page → actual size → fit-width. */
    cycleFit: () => void;
    setFitMode: (mode: 'fit-width' | 'fit-page' | 'actual') => void;
    rotateLeft: () => void;
    rotateRight: () => void;
    toggleThumbnails: () => void;
    setReadingMode: (on: boolean) => void;
    print: () => void;
    download: () => void;
    getViewState: () => PdfViewState;
}

export interface PdfViewerProps {
    fileUrl?: string;
    /** Kept for callers that still pass it; the page area itself never
     *  renders a title row — the owning header shows the document name. */
    title?: string;
    isFullScreen?: boolean;
    onClose?: () => void;
    onDownload?: () => void;
    /** Render a compact floating toolbar inside the page area. Used on
     *  phones / very narrow panes where the parent header has no room for
     *  the page + zoom cluster. */
    floatingToolbar?: boolean;
    /** Report page / zoom / fit / rotation to the owning header. */
    onViewStateChange?: (state: PdfViewState) => void;
    /** Listen on window (default) so shortcuts work without clicking the
     *  viewer first. Typing guards always apply. */
    captureKeys?: boolean;
    /** Upper bound for the fit-width scale so an A4 page never balloons on
     *  an ultra-wide pane. The expanded reader gets a more aggressive cap. */
    maxFitScale?: number;
}

const MIN_ZOOM = 25;
const MAX_ZOOM = 400;
const ZOOM_STEP = 25;
/** Breathing room around the page sheet (12px per side). */
const PAGE_PAD = 24;

const PdfViewer = forwardRef<PdfViewerHandle, PdfViewerProps>(function PdfViewer(
    {
        fileUrl,
        title,
        isFullScreen,
        onClose,
        onDownload,
        floatingToolbar = false,
        onViewStateChange,
        captureKeys = true,
        maxFitScale,
    },
    ref
) {
    // ─── Core PDF state ───────────────────────────────────────────────
    const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
    const [numPages, setNumPages] = useState(0);
    const [currentPage, setCurrentPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // ─── UI state ─────────────────────────────────────────────────────
    const [viewMode, setViewMode] = useState<ViewMode>('single');
    // fit-width is the document-workspace default: the page uses the pane's
    // width, so the sheet is materially larger than the old fit-page default
    // (which shrank it to the viewport height and left wide empty margins).
    const [zoom, setZoom] = useState<ZoomState>({ mode: 'fit-width' });
    const [rotation, setRotation] = useState(0);
    const [showThumbnails, setShowThumbnails] = useState(false);

    // Bumped by the ResizeObserver so continuous-mode canvases (which memo
    // their render effect on props) refit when the pane is resized.
    const [resizeKey, setResizeKey] = useState(0);

    const effectiveMaxFit = maxFitScale ?? (isFullScreen ? 2 : 1.5);

    // ─── Refs ─────────────────────────────────────────────────────────
    const containerRef = useRef<HTMLDivElement>(null);
    const pageAreaRef = useRef<HTMLDivElement>(null);
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const pageWrapperRef = useRef<HTMLDivElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const currentRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
    const currentTextLayerRef = useRef<pdfjsLib.TextLayer | null>(null);
    const renderIdRef = useRef(0);
    // Actual rendered scale on the canvas — read by zoom in/out buttons so
    // they always operate on the live value rather than the stale `percent`.
    const actualScaleRef = useRef(1);
    const [actualScale, setActualScale] = useState(1);
    const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
    // For touch swipe navigation
    const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
    // Smooth pinch: the gesture is applied as a CSS transform on the
    // ALREADY-RENDERED page (no React state, no canvas re-render) and
    // committed to the pdf.js render pipeline exactly ONCE when the last
    // finger lifts.
    const pinchRef = useRef<{ initialDistance: number; initialScale: number } | null>(null);
    const pinchActiveRef = useRef(false);
    const pinchPercentRef = useRef<number | null>(null);
    const continuousContentRef = useRef<HTMLDivElement | null>(null);

    // ─── Load the PDF document ────────────────────────────────────────
    useEffect(() => {
        if (!fileUrl) {
            setError('No file URL provided.');
            setLoading(false);
            return;
        }

        let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
        let cancelled = false;

        const loadPdf = async () => {
            setLoading(true);
            setError(null);
            try {
                loadingTask = pdfjsLib.getDocument({ url: fileUrl });
                const doc = await loadingTask.promise;
                if (cancelled) return;
                setPdfDoc(doc);
                setNumPages(doc.numPages);
                setCurrentPage(1);
                // A new document starts from a clean viewing state — a
                // rotation or custom zoom carried over from the previous
                // file is never what the user expects.
                setZoom({ mode: 'fit-width' });
                setRotation(0);
                setShowThumbnails(false);
                setViewMode('single');
                setLoading(false);
            } catch (e: any) {
                if (cancelled) return;
                console.error('[PdfViewer] Failed to load PDF:', e);
                setError(e?.message || 'Could not open this PDF file.');
                setLoading(false);
            }
        };

        loadPdf();

        return () => {
            cancelled = true;
            if (loadingTask) {
                try {
                    loadingTask.destroy();
                } catch {
                    /* noop */
                }
            }
            if (currentRenderTaskRef.current) {
                try {
                    currentRenderTaskRef.current.cancel();
                } catch {
                    /* noop */
                }
            }
            currentTextLayerRef.current?.cancel();
            currentTextLayerRef.current = null;
        };
    }, [fileUrl]);

    // ─── Compute the target scale for a given page based on zoom state ─
    // The base viewport carries the viewer rotation on top of the page's own
    // rotate, so fit-page/fit-width math uses the rotated box (the width and
    // height swap at 90°/270°).
    const computeScale = useCallback(
        (page: pdfjsLib.PDFPageProxy): number => {
            const area = pageAreaRef.current ?? containerRef.current;
            if (!area) return 1;

            const areaWidth = Math.max(80, area.clientWidth - PAGE_PAD);
            const areaHeight = Math.max(80, area.clientHeight - PAGE_PAD);
            const baseViewport = page.getViewport({
                scale: 1,
                rotation: (page.rotate + rotation) % 360,
            });

            if (zoom.mode === 'fit-width') {
                // Fit the pane width, but never blow the page up past a
                // readable cap — the sheet is centred in the remaining space.
                return Math.max(0.1, Math.min(effectiveMaxFit, areaWidth / baseViewport.width));
            }
            if (zoom.mode === 'fit-page') {
                return Math.max(0.1, Math.min(areaWidth / baseViewport.width, areaHeight / baseViewport.height));
            }
            return zoom.percent / 100;
        },
        [zoom, rotation, effectiveMaxFit]
    );

    // ─── Render a single page to the canvas (single/reading modes) ────
    const renderPage = useCallback(
        async (pageNum: number) => {
            if (!pdfDoc) return;
            const myRenderId = ++renderIdRef.current;

            // Cancel any in-flight render
            if (currentRenderTaskRef.current) {
                try {
                    currentRenderTaskRef.current.cancel();
                } catch {
                    /* noop */
                }
                currentRenderTaskRef.current = null;
            }
            currentTextLayerRef.current?.cancel();
            currentTextLayerRef.current = null;
            textLayerRef.current?.replaceChildren();

            try {
                const page = await pdfDoc.getPage(pageNum);
                if (myRenderId !== renderIdRef.current) return; // superseded

                const canvas = canvasRef.current;
                const pageWrapper = pageWrapperRef.current;
                const textLayerDiv = textLayerRef.current;
                if (!canvas || !pageWrapper) return;

                const scale = computeScale(page);
                const viewport = page.getViewport({
                    scale,
                    rotation: (page.rotate + rotation) % 360,
                });
                const dpr = window.devicePixelRatio || 1;

                // Crisp rendering: canvas backing store multiplied by DPR
                canvas.width = Math.floor(viewport.width * dpr);
                canvas.height = Math.floor(viewport.height * dpr);
                canvas.style.width = `${Math.floor(viewport.width)}px`;
                canvas.style.height = `${Math.floor(viewport.height)}px`;
                pageWrapper.style.width = canvas.style.width;
                pageWrapper.style.height = canvas.style.height;
                // Kill any leftover pinch visual transform — the canvas is
                // now rendered AT the committed scale.
                pageWrapper.style.transform = '';

                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

                const renderTask = page.render({
                    canvas: ctx.canvas,
                    canvasContext: ctx,
                    viewport,
                });
                currentRenderTaskRef.current = renderTask;

                const textLayerPromise = isFullScreen && textLayerDiv
                    ? page.getTextContent().then((textContent) => {
                        if (myRenderId !== renderIdRef.current) return;
                        textLayerDiv.style.setProperty('--total-scale-factor', String(scale));
                        const textLayer = new pdfjsLib.TextLayer({
                            textContentSource: textContent,
                            container: textLayerDiv,
                            viewport,
                        });
                        currentTextLayerRef.current = textLayer;
                        return textLayer.render();
                    })
                    : Promise.resolve();

                await Promise.all([renderTask.promise, textLayerPromise]);
                if (myRenderId !== renderIdRef.current) return; // superseded

                actualScaleRef.current = scale;
                setActualScale(scale);
            } catch (e: any) {
                if (e?.name === 'RenderingCancelledException') return;
                if (myRenderId !== renderIdRef.current) return;
                console.error('[PdfViewer] renderPage failed:', e);
            }
        },
        [pdfDoc, computeScale, isFullScreen, rotation]
    );

    // ─── Render the current page whenever inputs change ───────────────
    useEffect(() => {
        if (!pdfDoc || loading || viewMode === 'continuous') return;
        renderPage(currentPage);
    }, [pdfDoc, currentPage, viewMode, loading, renderPage, rotation, resizeKey]);

    // ─── Stage 2B: single/reading view — the pdf.js text layer sits over
    // the freshly painted canvas so PDF text is selectable; when a query is
    // active its occurrences are highlighted on the layer. Runs after the
    // canvas render settles (actualScale), and again on every query change —
    // repainting the canvas per keystroke would be wasteful.
    useEffect(() => {
        if (!pdfDoc || loading || viewMode === 'continuous') return;
        let cancelled = false;
        (async () => {
            const host = textLayerRef.current;
            if (!host) return;
            try {
                const page = await pdfDoc.getPage(currentPage);
                if (cancelled) return;
                const scale = actualScaleRef.current || 1;
                const viewport = page.getViewport({ scale });
                await renderPdfTextLayer(page, viewport, host, scale);
                if (cancelled) return;
                if (findQuery.trim()) highlightTextLayerMatches(host, findQuery);
            } catch (e) {
                console.error('[PdfViewer] text layer render failed:', e);
            }
        })();
        return () => { cancelled = true; };
    }, [pdfDoc, loading, viewMode, currentPage, actualScale, findQuery]);

    // ─── Continuous mode: render ALL pages into their own canvases ────
    useEffect(() => {
        pageRefs.current = {};
    }, [pdfDoc, viewMode]);

    // ─── ResizeObserver: recompute fit when the page area resizes ─────
    useEffect(() => {
        const area = pageAreaRef.current;
        if (!area || typeof ResizeObserver === 'undefined') return;
        let raf = 0;
        const ro = new ResizeObserver(() => {
            if (raf) cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => {
                // Continuous pages refit through `resizeKey`; single/reading
                // pages re-render directly. Custom zoom is user-controlled
                // and must never be silently recomputed.
                if (zoom.mode !== 'custom') {
                    setResizeKey(k => k + 1);
                }
            });
        });
        ro.observe(area);
        return () => {
            if (raf) cancelAnimationFrame(raf);
            ro.disconnect();
        };
    }, [zoom.mode]);

    // ─── Navigation helpers ───────────────────────────────────────────
    const goToPage = useCallback(
        (page: number) => {
            if (!numPages) return;
            const target = Math.max(1, Math.min(numPages, page));
            setCurrentPage(target);
            if (viewMode === 'continuous') {
                const el = pageRefs.current[target];
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }
        },
        [numPages, viewMode]
    );

    const nextPage = useCallback(() => {
        if (viewMode === 'continuous') {
            const scroller = scrollAreaRef.current;
            if (!scroller) return;
            const scrollTop = scroller.scrollTop;
            let bestPage = currentPage;
            let bestDist = Infinity;
            for (let p = 1; p <= numPages; p++) {
                const el = pageRefs.current[p];
                if (!el) continue;
                const dist = Math.abs(el.offsetTop - scroller.offsetTop - scrollTop);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestPage = p;
                }
            }
            const target = Math.min(numPages, bestPage + 1);
            setCurrentPage(target);
            pageRefs.current[target]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            setCurrentPage(p => Math.min(numPages, p + 1));
        }
    }, [numPages, viewMode, currentPage]);

    const prevPage = useCallback(() => {
        if (viewMode === 'continuous') {
            const scroller = scrollAreaRef.current;
            if (!scroller) return;
            const scrollTop = scroller.scrollTop;
            let bestPage = currentPage;
            let bestDist = Infinity;
            for (let p = 1; p <= numPages; p++) {
                const el = pageRefs.current[p];
                if (!el) continue;
                const dist = Math.abs(el.offsetTop - scroller.offsetTop - scrollTop);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestPage = p;
                }
            }
            const target = Math.max(1, bestPage - 1);
            setCurrentPage(target);
            pageRefs.current[target]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            setCurrentPage(p => Math.max(1, p - 1));
        }
    }, [numPages, viewMode, currentPage]);

    // ─── Zoom helpers (read actual scale from ref, not stale percent) ─
    const zoomIn = useCallback(() => {
        const currentPercent = Math.round(actualScaleRef.current * 100);
        setZoom({ mode: 'custom', percent: Math.min(MAX_ZOOM, currentPercent + ZOOM_STEP) });
    }, []);

    const zoomOut = useCallback(() => {
        const currentPercent = Math.round(actualScaleRef.current * 100);
        setZoom({ mode: 'custom', percent: Math.max(MIN_ZOOM, currentPercent - ZOOM_STEP) });
    }, []);

    const cycleFit = useCallback(() => {
        setZoom(z => {
            if (z.mode === 'fit-width') return { mode: 'fit-page' };
            if (z.mode === 'fit-page') return { mode: 'custom', percent: 100 };
            return { mode: 'fit-width' };
        });
    }, []);

    const setFitMode = useCallback((mode: 'fit-width' | 'fit-page' | 'actual') => {
        if (mode === 'actual') setZoom({ mode: 'custom', percent: 100 });
        else setZoom({ mode });
    }, []);

    // ─── Rotation helpers (90° steps, clockwise positive) ─────────────
    const rotateLeft = useCallback(() => setRotation(r => (r + 270) % 360), []);
    const rotateRight = useCallback(() => setRotation(r => (r + 90) % 360), []);

    // ─── Keyboard shortcuts ───────────────────────────────────────────
    useEffect(() => {
        if (!captureKeys) return;
        const handleKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (
                target instanceof HTMLInputElement ||
                target instanceof HTMLTextAreaElement ||
                target.isContentEditable
            ) {
                return;
            }
            if (e.defaultPrevented || e.altKey) return;

            const isArrowKey = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key);
            if (isFullScreen && isArrowKey && (e.shiftKey || window.getSelection()?.toString())) return;

            // Stage 2B: Ctrl/Cmd+F opens the in-document find bar.
            if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
                e.preventDefault();
                setFindOpen(true);
                window.setTimeout(() => findInputRef.current?.focus(), 30);
                return;
            }

            if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') {
                e.preventDefault();
                nextPage();
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
                e.preventDefault();
                prevPage();
            } else if (e.key === 'Home') {
                e.preventDefault();
                goToPage(1);
            } else if (e.key === 'End') {
                e.preventDefault();
                goToPage(numPages);
            } else if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
                e.preventDefault();
                zoomIn();
            } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
                e.preventDefault();
                zoomOut();
            } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
                e.preventDefault();
                setFitMode('fit-width');
            } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                setShowThumbnails(v => !v);
            } else if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                setViewMode(m => (m === 'reading' ? 'single' : 'reading'));
            } else if (e.key === 'Escape') {
                if (showThumbnails) {
                    e.preventDefault();
                    setShowThumbnails(false);
                } else if (viewMode === 'reading') {
                    e.preventDefault();
                    setViewMode('single');
                } else if (isFullScreen && onClose) {
                    e.preventDefault();
                    onClose();
                }
            }
        };

        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [nextPage, prevPage, goToPage, numPages, zoomIn, zoomOut, setFitMode, viewMode, isFullScreen, onClose, showThumbnails, captureKeys]);

    // ─── Touch handlers: swipe (horizontal) + pinch-to-zoom ───────────
    const visualZoomRoot = useCallback(
        () => (viewMode === 'continuous' ? continuousContentRef.current : pageWrapperRef.current),
        [viewMode]
    );

    const clearVisualZoom = useCallback(() => {
        const root = visualZoomRoot();
        if (root) root.style.transform = '';
        const wrapper = pageWrapperRef.current;
        if (wrapper && wrapper !== root) wrapper.style.transform = '';
    }, [visualZoomRoot]);

    const handleTouchStart = useCallback((e: React.TouchEvent) => {
        if (e.touches.length === 1) {
            touchStartRef.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
                time: Date.now(),
            };
        } else if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchRef.current = {
                initialDistance: Math.hypot(dx, dy),
                initialScale: actualScaleRef.current,
            };
            pinchActiveRef.current = true;
            pinchPercentRef.current = null;
            const el = containerRef.current;
            if (el) el.style.touchAction = 'none';
        }
    }, []);

    const handleTouchMove = useCallback((e: React.TouchEvent) => {
        const state = pinchRef.current;
        if (e.touches.length === 2 && state) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            if (state.initialDistance > 0) {
                const ratio = dist / state.initialDistance;
                const percent = Math.round(
                    Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.initialScale * ratio * 100))
                );
                pinchPercentRef.current = percent;
                const root = visualZoomRoot();
                if (root) {
                    const rendered = actualScaleRef.current || 1;
                    root.style.transformOrigin = 'center center';
                    root.style.transform = `scale(${(percent / 100) / rendered})`;
                }
            }
        }
    }, [visualZoomRoot]);

    const handleTouchEnd = useCallback(
        (e: React.TouchEvent) => {
            if (pinchActiveRef.current) {
                if (e.touches.length === 0) {
                    pinchActiveRef.current = false;
                    pinchRef.current = null;
                    const el = containerRef.current;
                    if (el) el.style.touchAction = '';
                    clearVisualZoom();
                    const percent = pinchPercentRef.current;
                    pinchPercentRef.current = null;
                    touchStartRef.current = null;
                    if (percent != null && percent !== Math.round(actualScaleRef.current * 100)) {
                        setZoom({ mode: 'custom', percent });
                    }
                }
                return;
            }
            const start = touchStartRef.current;
            touchStartRef.current = null;
            if (!start || viewMode === 'continuous') return;
            if (isFullScreen && window.getSelection()?.toString()) return;
            if (e.changedTouches.length === 1 && e.touches.length === 0) {
                const dx = e.changedTouches[0].clientX - start.x;
                const dy = e.changedTouches[0].clientY - start.y;
                const elapsed = Date.now() - start.time;
                if (elapsed < 600 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                    if (dx < 0) nextPage();
                    else prevPage();
                }
            }
        },
        [nextPage, prevPage, viewMode, isFullScreen, clearVisualZoom]
    );

    // ─── Print + download ─────────────────────────────────────────────
    const handlePrint = useCallback(() => {
        if (fileUrl) window.open(fileUrl, '_blank', 'noopener');
    }, [fileUrl]);

    const handleDownload = useCallback(() => {
        onDownload?.();
    }, [onDownload]);

    // ─── Derived display values ───────────────────────────────────────
    const isDark = viewMode === 'reading';
    const displayPercent = useMemo(() => {
        if (zoom.mode === 'custom') return zoom.percent;
        return Math.round(actualScale * 100);
    }, [zoom, actualScale]);

    const fitMode: ViewerFitMode = zoom.mode === 'custom'
        ? (zoom.percent === 100 ? 'actual' : 'custom')
        : zoom.mode;

    // ─── Report the view state to the owning header ───────────────────
    useEffect(() => {
        if (!onViewStateChange) return;
        onViewStateChange({
            currentPage,
            numPages,
            percent: displayPercent,
            fitMode,
            rotation,
            viewMode,
            thumbnailsOpen: showThumbnails,
            canZoomIn: displayPercent < MAX_ZOOM,
            canZoomOut: displayPercent > MIN_ZOOM,
        });
    }, [currentPage, numPages, displayPercent, fitMode, rotation, viewMode, showThumbnails, onViewStateChange]);

    // ─── Imperative handle (header controls drive the viewer) ─────────
    useImperativeHandle(ref, () => ({
        nextPage,
        prevPage,
        goToPage,
        zoomIn,
        zoomOut,
        cycleFit,
        setFitMode,
        rotateLeft,
        rotateRight,
        toggleThumbnails: () => setShowThumbnails(v => !v),
        setReadingMode: (on: boolean) => setViewMode(on ? 'reading' : 'single'),
        print: handlePrint,
        download: handleDownload,
        getViewState: () => ({
            currentPage,
            numPages,
            percent: displayPercent,
            fitMode,
            rotation,
            viewMode,
            thumbnailsOpen: showThumbnails,
            canZoomIn: displayPercent < MAX_ZOOM,
            canZoomOut: displayPercent > MIN_ZOOM,
        }),
    }), [
        nextPage, prevPage, goToPage, zoomIn, zoomOut, cycleFit, setFitMode,
        rotateLeft, rotateRight, handlePrint, handleDownload, currentPage,
        numPages, displayPercent, fitMode, rotation, viewMode, showThumbnails,
    ]);

    const pageAreaBg = isDark
        ? 'bg-zinc-950'
        : 'bg-slate-100/80 dark:bg-black/30';

    return (
        <div
            ref={containerRef}
            data-document-viewer-root
            tabIndex={0}
            className="relative flex flex-col h-full w-full overflow-hidden outline-none"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
        >
            {/* ─── Body: optional thumbnail rail + page area ─── */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
                {showThumbnails && pdfDoc && !loading && !error && (
                    <PdfThumbnailRail
                        pdfDoc={pdfDoc}
                        currentPage={currentPage}
                        onGo={goToPage}
                        isDark={isDark}
                        onClose={() => setShowThumbnails(false)}
                    />
                )}

                <div ref={pageAreaRef} className="flex-1 min-w-0 min-h-0 relative flex flex-col overflow-hidden">
                    {loading ? (
                        <div className={`flex-1 flex flex-col items-center justify-center ${pageAreaBg}`}>
                            <Loader2 className="w-8 h-8 text-primary-600 animate-spin mb-3" />
                            <p className={`text-sm font-medium ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                                Loading PDF…
                            </p>
                        </div>
                    ) : error ? (
                        <div className={`flex-1 flex flex-col items-center justify-center p-8 text-center ${pageAreaBg}`}>
                            <div className="p-4 bg-red-50 dark:bg-red-900/20 rounded-full mb-4">
                                <X className="w-8 h-8 text-red-500" />
                            </div>
                            <p className={`font-bold mb-1 ${isDark ? 'text-zinc-200' : 'text-slate-700 dark:text-zinc-200'}`}>
                                Couldn&apos;t open PDF
                            </p>
                            <p className={`text-sm mb-4 ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}>{error}</p>
                            {fileUrl && (
                                <a
                                    href={fileUrl}
                                    download={title || 'document.pdf'}
                                    className="px-5 py-2 bg-primary-600 text-white rounded-lg font-bold text-sm hover:bg-primary-700 transition-colors"
                                >
                                    Download instead
                                </a>
                            )}
                        </div>
                    ) : !pdfDoc ? null : viewMode === 'continuous' ? (
                        <div
                            ref={scrollAreaRef}
                            className={`flex-1 overflow-auto custom-scrollbar ${pageAreaBg}`}
                        >
                            <div className="flex flex-col items-center gap-4 py-4 px-3" ref={continuousContentRef}>
                                {Array.from({ length: numPages }, (_, i) => i + 1).map(pageNum => (
                                    <PdfPageCanvas
                                        key={`${(pdfDoc as any)?.docId || 'doc'}-${pageNum}`}
                                        pdfDoc={pdfDoc}
                                        pageNum={pageNum}
                                        zoom={zoom}
                                        rotation={rotation}
                                        container={pageAreaRef.current}
                                        enableTextSelection={!!isFullScreen}
                                        resizeKey={resizeKey}
                                        onRefChange={(el) => {
                                            pageRefs.current[pageNum] = el;
                                        }}
                                        onVisible={(p) => {
                                            setCurrentPage(prev => (prev !== p ? p : prev));
                                        }}
                                    />
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div className={`flex-1 overflow-auto custom-scrollbar ${pageAreaBg}`}>
                            <div className="min-h-full w-full flex items-center justify-center py-4 px-3">
                                <div
                                    ref={pageWrapperRef}
                                    className="relative flex-shrink-0 bg-white dark:bg-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_10px_28px_rgba(0,0,0,0.10)] ring-1 ring-black/5 dark:ring-white/10 overflow-hidden"
                                >
                                    <canvas ref={canvasRef} className="block" />
                                    {isFullScreen && (
                                        <div ref={textLayerRef} className="pdfjs-text-layer selectable" />
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* ─── Floating toolbar (phones / narrow panes) ─── */}
            {floatingToolbar && pdfDoc && !loading && !error && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-0.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white/95 dark:bg-zinc-900/95 backdrop-blur px-1.5 py-1 shadow-lg">
                    <ViewerPageNav
                        page={currentPage}
                        totalPages={numPages}
                        onPrev={prevPage}
                        onNext={nextPage}
                        hideIndicator
                    />
                    <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-zinc-700" aria-hidden="true" />
                    <ViewerZoom
                        percent={displayPercent}
                        fitMode={fitMode}
                        onZoomOut={zoomOut}
                        onZoomIn={zoomIn}
                        onCycleFit={cycleFit}
                    />
                    <ViewerThumbnailsButton
                        open={showThumbnails}
                        onClick={() => setShowThumbnails(v => !v)}
                        disabled={numPages <= 1}
                    />
                </div>
            )}
        </div>
    );
});

export default PdfViewer;

// ─── Inner component: renders a single PDF page to its own canvas ────
const PdfPageCanvas: React.FC<{
    pdfDoc: pdfjsLib.PDFDocumentProxy;
    pageNum: number;
    zoom: ZoomState;
    rotation: number;
    container: HTMLDivElement | null;
    enableTextSelection: boolean;
    /** Changes when the page area resizes so the canvas refits. */
    resizeKey: number;
    onRefChange: (el: HTMLDivElement | null) => void;
    onVisible: (pageNum: number) => void;
}> = ({ pdfDoc, pageNum, zoom, rotation, container, enableTextSelection, resizeKey, onRefChange, onVisible }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const pageWrapperRef = useRef<HTMLDivElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
    const textLayerInstanceRef = useRef<pdfjsLib.TextLayer | null>(null);
    const renderIdRef = useRef(0);

    const computeScale = useCallback(
        (page: pdfjsLib.PDFPageProxy): number => {
            if (!container) return 1;
            const areaWidth = Math.max(80, container.clientWidth - PAGE_PAD);
            const baseViewport = page.getViewport({
                scale: 1,
                rotation: (page.rotate + rotation) % 360,
            });
            if (zoom.mode === 'fit-width' || zoom.mode === 'fit-page') {
                // Continuous scroll reads at the pane width; fit-page makes
                // every page tiny in a tall column.
                return Math.max(0.1, Math.min(1.5, areaWidth / baseViewport.width));
            }
            return zoom.percent / 100;
        },
        [container, zoom, rotation]
    );

    useEffect(() => {
        let mounted = true;
        const myRenderId = ++renderIdRef.current;

        const render = async () => {
            try {
                const page = await pdfDoc.getPage(pageNum);
                if (!mounted || myRenderId !== renderIdRef.current) return;
                const canvas = canvasRef.current;
                const pageWrapper = pageWrapperRef.current;
                const textLayerDiv = textLayerRef.current;
                if (!canvas || !pageWrapper) return;

                if (renderTaskRef.current) {
                    try {
                        renderTaskRef.current.cancel();
                    } catch {
                        /* noop */
                    }
                }
                textLayerInstanceRef.current?.cancel();
                textLayerInstanceRef.current = null;
                textLayerDiv?.replaceChildren();

                const scale = computeScale(page);
                const viewport = page.getViewport({
                    scale,
                    rotation: (page.rotate + rotation) % 360,
                });
                const dpr = window.devicePixelRatio || 1;

                canvas.width = Math.floor(viewport.width * dpr);
                canvas.height = Math.floor(viewport.height * dpr);
                canvas.style.width = `${Math.floor(viewport.width)}px`;
                canvas.style.height = `${Math.floor(viewport.height)}px`;
                pageWrapper.style.width = canvas.style.width;
                pageWrapper.style.height = canvas.style.height;
                pageWrapper.style.transform = '';

                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

                const task = page.render({ canvas: ctx.canvas, canvasContext: ctx, viewport });
                renderTaskRef.current = task;
                const textLayerPromise = enableTextSelection && textLayerDiv
                    ? page.getTextContent().then((textContent) => {
                        if (!mounted || myRenderId !== renderIdRef.current) return;
                        textLayerDiv.style.setProperty('--total-scale-factor', String(scale));
                        const textLayer = new pdfjsLib.TextLayer({
                            textContentSource: textContent,
                            container: textLayerDiv,
                            viewport,
                        });
                        textLayerInstanceRef.current = textLayer;
                        return textLayer.render();
                    })
                    : Promise.resolve();
                await Promise.all([task.promise, textLayerPromise]);
            } catch (e: any) {
                if (e?.name === 'RenderingCancelledException') return;
                if (myRenderId !== renderIdRef.current) return;
                console.error('[PdfPageCanvas] render failed:', e);
            }
        };

        render();

        return () => {
            mounted = false;
            if (renderTaskRef.current) {
                try {
                    renderTaskRef.current.cancel();
                } catch {
                    /* noop */
                }
            }
            textLayerInstanceRef.current?.cancel();
        };
    }, [pdfDoc, pageNum, computeScale, enableTextSelection, rotation, resizeKey]);

    // ── Stage 2B: this page's pdf.js text layer — selectable text plus the
    // visible find highlights. Re-rendered independently of the canvas so a
    // query keystroke never repaints the page bitmap.
    useEffect(() => {
        let cancelled = false;
        (async () => {
            const host = textLayerRef.current;
            if (!host) return;
            try {
                const page = await pdfDoc.getPage(pageNum);
                if (cancelled) return;
                const scale = computeScale(page);
                const viewport = page.getViewport({ scale });
                await renderPdfTextLayer(page, viewport, host, scale);
                if (cancelled) return;
                if (findQuery && findQuery.trim()) highlightTextLayerMatches(host, findQuery);
            } catch (e) {
                if (cancelled) return;
                console.error('[PdfPageCanvas] text layer render failed:', e);
            }
        })();
        return () => { cancelled = true; };
    }, [pdfDoc, pageNum, computeScale, findQuery]);

    // Observe visibility to update the current page indicator
    useEffect(() => {
        const el = wrapRef.current;
        if (!el) return;
        const observer = new IntersectionObserver(
            entries => {
                entries.forEach(entry => {
                    if (entry.isIntersecting && entry.intersectionRatio > 0.5) {
                        onVisible(pageNum);
                    }
                });
            },
            { threshold: [0.5] }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [pageNum, onVisible]);

    return (
        <div
            ref={(el) => {
                wrapRef.current = el;
                onRefChange(el);
            }}
            className="flex-shrink-0 relative"
        >
            <div
                ref={pageWrapperRef}
                className="relative bg-white dark:bg-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_10px_28px_rgba(0,0,0,0.10)] ring-1 ring-black/5 dark:ring-white/10"
            >
                <canvas ref={canvasRef} className="block" />
                {enableTextSelection && (
                    <div ref={textLayerRef} className="pdfjs-text-layer selectable" />
                )}
            </div>
            <div className="absolute bottom-2 right-2 text-2xs font-bold text-slate-600 bg-white/80 px-2 py-0.5 rounded">
                {pageNum}
            </div>
        </div>
    );
};

// ─── Thumbnail rail (lazy, low resolution) ─────────────────────────────
const PdfThumbnailRail: React.FC<{
    pdfDoc: pdfjsLib.PDFDocumentProxy;
    currentPage: number;
    onGo: (page: number) => void;
    isDark: boolean;
    onClose: () => void;
}> = ({ pdfDoc, currentPage, onGo, isDark, onClose }) => (
    <aside
        className="w-[128px] sm:w-[148px] flex-shrink-0 flex flex-col min-h-0 border-r border-slate-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-950/60"
        aria-label="Page thumbnails"
    >
        <div className="flex items-center justify-between pl-2.5 pr-1 py-1.5 border-b border-slate-200 dark:border-zinc-800 flex-shrink-0">
            <span className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">Pages</span>
            <button
                type="button"
                onClick={onClose}
                aria-label="Hide thumbnails"
                className="h-6 w-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
            >
                <X className="w-3.5 h-3.5" />
            </button>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar p-1.5 flex flex-col items-center gap-1.5">
            {Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1).map(pageNum => (
                <PdfThumbnail
                    key={`thumb-${pageNum}`}
                    pdfDoc={pdfDoc}
                    pageNum={pageNum}
                    isActive={pageNum === currentPage}
                    onClick={() => onGo(pageNum)}
                    isDark={isDark}
                />
            ))}
        </div>
    </aside>
);

// ─── Lazy-loaded thumbnail (renders at low resolution) ───────────────
const PdfThumbnail: React.FC<{
    pdfDoc: pdfjsLib.PDFDocumentProxy;
    pageNum: number;
    isActive: boolean;
    onClick: () => void;
    isDark: boolean;
}> = ({ pdfDoc, pageNum, isActive, onClick, isDark }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
    const [loaded, setLoaded] = useState(false);
    const wrapRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        const wrap = wrapRef.current;
        if (!wrap) return;
        let cancelled = false;

        const observer = new IntersectionObserver(
            entries => {
                entries.forEach(entry => {
                    if (entry.isIntersecting && !loaded) {
                        observer.disconnect();
                        renderThumb();
                    }
                });
            },
            { root: wrap.parentElement, rootMargin: '50px' }
        );
        observer.observe(wrap);

        const renderThumb = async () => {
            try {
                const page = await pdfDoc.getPage(pageNum);
                if (cancelled) return;
                const canvas = canvasRef.current;
                if (!canvas) return;
                const baseViewport = page.getViewport({ scale: 1 });
                const targetHeight = 130;
                const scale = targetHeight / baseViewport.height;
                const viewport = page.getViewport({ scale });
                canvas.width = Math.floor(viewport.width);
                canvas.height = Math.floor(viewport.height);
                canvas.style.width = `${Math.floor(viewport.width)}px`;
                canvas.style.height = `${Math.floor(viewport.height)}px`;
                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                if (renderTaskRef.current) {
                    try {
                        renderTaskRef.current.cancel();
                    } catch {
                        /* noop */
                    }
                }
                const task = page.render({ canvas: ctx.canvas, canvasContext: ctx, viewport });
                renderTaskRef.current = task;
                await task.promise;
                if (!cancelled) setLoaded(true);
            } catch (e: any) {
                if (e?.name === 'RenderingCancelledException') return;
                // swallow
            }
        };

        return () => {
            cancelled = true;
            observer.disconnect();
            if (renderTaskRef.current) {
                try {
                    renderTaskRef.current.cancel();
                } catch {
                    /* noop */
                }
            }
        };
    }, [pdfDoc, pageNum, loaded]);

    return (
        <button
            ref={wrapRef}
            type="button"
            onClick={onClick}
            className={`flex-shrink-0 flex flex-col items-center gap-1 px-1 py-1 rounded-md transition-all ${
                isActive
                    ? 'bg-primary-50 dark:bg-primary-900/30 ring-2 ring-primary-500'
                    : isDark
                    ? 'hover:bg-zinc-800 hover:ring-1 hover:ring-zinc-600'
                    : 'hover:bg-slate-100 dark:hover:bg-zinc-800 hover:ring-1 hover:ring-slate-300 dark:hover:ring-zinc-600'
            }`}
            title={`Page ${pageNum}`}
            aria-label={`Go to page ${pageNum}`}
            aria-current={isActive ? 'page' : undefined}
        >
            <div
                className={`flex-1 flex items-center justify-center bg-white dark:bg-zinc-900 ${
                    loaded ? '' : 'w-[96px]'
                }`}
                style={{ minHeight: '130px' }}
            >
                {!loaded && (
                    <Loader2 className="w-4 h-4 text-slate-400 animate-spin" />
                )}
                <canvas
                    ref={canvasRef}
                    className={loaded ? 'block' : 'hidden'}
                    style={{ maxHeight: '130px', boxShadow: '0 1px 4px rgba(0,0,0,0.15)' }}
                />
            </div>
            <span
                className={`text-3xs font-bold ${
                    isActive ? 'text-primary-700 dark:text-primary-300' : isDark ? 'text-zinc-400' : 'text-slate-500'
                }`}
            >
                {pageNum}
            </span>
        </button>
    );
};

