
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { AppMode } from '../../types';
import type { Document, User, FirmDetails, ModalType, View, ServiceEvent, ServiceMethod, ComputedDeadlineRef } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useUI } from '../../contexts/UIContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useProduct } from '../../contexts/ProductContext';
import { useDataActions } from '../../contexts/DataContext';
import { useMatterState } from '../../contexts/MatterContext';
import { computeServiceDeadlines, courtJurisdictionProfile, isCriminalProcess, CRIMINAL_NEXT_STEPS } from '../../legal/cprWindows';
import { v4 as uuidv4 } from 'uuid';
import { DownloadIcon, DocumentIcon, EditIcon, ShieldCheckIcon, GavelIconLarge, LockClosedIcon, CheckCircleIcon, SparklesIcon, InfoIcon, CheckBadgeIcon, ClockIcon, ScalesIcon, ChevronRightIcon, ShareIcon } from '../../constants'; // Fixed path
import { MoreVertical, Maximize2, X, Printer, RotateCcw, RotateCw, LayoutGrid } from 'lucide-react';
import MobileDetailHeader from '../layout/MobileDetailHeader';
import Tooltip from '../Tooltip';
import { Button, Input, Select, Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui';
import { usePaneWidth } from '../../hooks/usePaneWidth';
import { formatBytes, formatDateSafe, fileExtensionSafe } from '../../utils/formatting';
import { useQuery, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { sanitize } from "../../utils/sanitization";
import { buildVersionSnapshot, capVersions, chronologicalVersions } from "../../utils/documentVersions";
import { useConfirm } from "../ui/ConfirmDialog";
import ErrorBoundary from '../ErrorBoundary';
import PdfViewer, { type PdfViewerHandle, type PdfViewState } from '../documents/PdfViewer';
import HtmlPagePreview from '../documents/HtmlPagePreview';
import DocumentPreviewModal from '../documents/DocumentPreviewModal';
import {
    ViewerIconButton,
    ViewerPageNav,
    ViewerZoom,
    ViewerThumbnailsButton,
    ViewerHelpButton,
    ViewerShortcutsHelp,
} from '../documents/viewerControls';

import { Skeleton } from '../ui/Skeleton';
// ─── Resolved file URL ──────────────────────────────────────────────────────
// A document file can arrive three ways: an inline data: URL (legacy), a
// Convex storageId (the normal cloud path), or a relative demo path. The PDF
// viewer cannot open a cross-origin storage URL directly, so the blob is
// fetched ONCE here and shared by the inline preview and the expanded reader.
// Previously the expanded reader only received `file.dataUrl`, which left
// storage-backed PDFs blank in expanded mode.
const useResolvedFileUrl = (file: any, documentId?: string) => {
    const { bearerToken } = useAuth();
    const secureLink = useMutation(api.myFunctions.getSecureFileLink);
    const storageUrl = useQuery(
        api.myFunctions.getFileUrl,
        file?.storageId ? { storageId: file.storageId, sessionToken: (bearerToken ?? undefined) } : "skip"
    );
    const lastUrlRef = useRef<string | null>(null);
    const blobUrlRef = useRef<string | null>(null);
    const [blobUrl, setBlobUrl] = useState<string | null>(null);

    const activeUrl = file?.dataUrl || (storageUrl as string) || lastUrlRef.current;

    // Persist last valid URL to prevent query flicker/blank screen.
    useEffect(() => {
        if (file?.dataUrl || (storageUrl as string)) {
            lastUrlRef.current = file?.dataUrl || (storageUrl as string);
        }
    }, [file?.dataUrl, storageUrl]);

    useEffect(() => {
        if (!activeUrl || file?.type !== 'application/pdf') return;

        let cancelled = false;
        const abortController = new AbortController();

        // Revoke the previous blob URL so we don't leak memory when the
        // underlying file changes (rapid tab switches, file replacements).
        if (blobUrlRef.current) {
            try {
                URL.revokeObjectURL(blobUrlRef.current);
            } catch {
                /* noop */
            }
            blobUrlRef.current = null;
        }

        if (activeUrl.startsWith('blob:')) {
            if (!cancelled) setBlobUrl(activeUrl);
        } else if (activeUrl.startsWith('data:') || activeUrl.startsWith('http') || activeUrl.startsWith('/')) {
            // Relative same-origin paths ('/demo/…') are fetched directly.
            fetch(activeUrl, { signal: abortController.signal })
                .then(res => res.blob())
                .then(blob => {
                    if (cancelled) return; // race: a newer fetch was triggered
                    const url = URL.createObjectURL(blob);
                    blobUrlRef.current = url;
                    setBlobUrl(url);
                })
                .catch(e => {
                    if (cancelled || abortController.signal.aborted) return;
                    console.error("Error creating blob from URL", e);
                    // Fall back to the raw URL — let the PdfViewer try to load it.
                    setBlobUrl(activeUrl);
                });
        }

        return () => {
            cancelled = true;
            abortController.abort();
        };
    }, [activeUrl, file?.type]);

    // Cleanup blob URL on unmount.
    useEffect(() => {
        return () => {
            if (blobUrlRef.current) {
                try {
                    URL.revokeObjectURL(blobUrlRef.current);
                } catch {
                    /* noop */
                }
                blobUrlRef.current = null;
            }
        };
    }, []);

    const isPdf = file?.type === 'application/pdf';
    return {
        activeUrl,
        src: blobUrl || activeUrl,
        preparing: isPdf && !blobUrl && !!activeUrl,
    };
};

// ─── FileViewer — non-PDF previews (images, DOCX, fallback) ────────────────
// The PDF branch lives in DocumentDetailView now: it needs the viewer handle
// for the document header's page/zoom controls, and rendering it directly
// removes the old nested rounded card ("a window inside a window").
const FileViewer: React.FC<{ file: any; rawUrl?: string | null }> = ({ file, rawUrl }) => {
    // Per-session image rotation (0 | 90 | 180 | 270, clockwise steps) —
    // nothing persisted.
    const [imageRotation, setImageRotation] = useState(0);

    if (!file) return <div className="p-8 text-center text-slate-400 italic">No file attached.</div>;

    const isImage = file.type?.startsWith('image/');
    const isDocx = file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
                   file.type === 'application/msword' ||
                   file.name?.toLowerCase().endsWith('.docx') ||
                   file.name?.toLowerCase().endsWith('.doc');
    const activeUrl = rawUrl || file.dataUrl;

    if (activeUrl && isImage) {
        const rotated = imageRotation === 90 || imageRotation === 270;
        return (
            <div className="relative flex flex-col items-center justify-center h-full min-h-[320px] p-3 bg-slate-100/80 dark:bg-black/20">
                {/* Floating rotate cluster — no permanent toolbar, no card. */}
                <div
                    className="absolute top-2 right-2 z-10 flex items-center gap-0.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white/90 dark:bg-zinc-900/90 backdrop-blur p-1 shadow-sm"
                    role="group"
                    aria-label="Image rotation"
                >
                    <Button
                        variant="bare"
                        onClick={() => setImageRotation(r => (r + 270) % 360)}
                        className="h-7 w-7 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500 transition-colors flex items-center justify-center"
                        title="Rotate left"
                        aria-label="Rotate left"
                    >
                        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                            <path d="M3 3v5h5" />
                        </svg>
                    </Button>
                    <Button
                        variant="bare"
                        onClick={() => setImageRotation(r => (r + 90) % 360)}
                        className="h-7 w-7 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500 transition-colors flex items-center justify-center"
                        title="Rotate right"
                        aria-label="Rotate right"
                    >
                        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                            <path d="M21 3v5h-5" />
                        </svg>
                    </Button>
                </div>
                <div className={rotated ? 'max-w-full overflow-auto flex-1 min-h-0' : 'w-full flex justify-center flex-1 min-h-0'}>
                    <img
                        src={activeUrl}
                        alt={file.name}
                        className={rotated
                            ? 'max-w-[75vh] max-h-full object-contain rounded'
                            : 'max-w-full max-h-full object-contain rounded'}
                        style={{
                            transform: `rotate(${imageRotation}deg)`,
                            transition: 'transform 200ms ease',
                        }}
                    />
                </div>
            </div>
        );
    }

    if (isDocx) {
        return <DocxPreview file={file} activeUrl={activeUrl || ''} />;
    }

    return (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-slate-100/80 dark:bg-black/20">
            <div className="p-4 bg-white dark:bg-zinc-900 rounded-lg mb-4 border border-slate-200 dark:border-zinc-800">
                <DocumentIcon className="w-8 h-8 text-slate-400" />
            </div>
            <h3 className="text-base font-bold text-slate-800 dark:text-white mb-1 truncate max-w-full">{file.name}</h3>
            <p className="text-sm text-slate-500 mb-5">Preview unavailable for this format.</p>
            <a
                href={activeUrl}
                download={file.name}
                className="inline-flex items-center gap-2 px-4 h-9 rounded-md bg-primary-600 hover:bg-primary-700 text-white text-sm font-semibold shadow-sm transition-colors"
            >
                <DownloadIcon className="w-4 h-4" /> Download for Full Access
            </a>
        </div>
    );
};
// ─── DOCX Preview Component (Part 2) ─────────────────────────────────
// Uses mammoth.js to convert .docx → HTML for in-app preview.
// Renders with professional document CSS: Times New Roman, proper
// margins, page-like white sheet, and responsive width.
const DocxPreview: React.FC<{ file: any; activeUrl: string }> = ({ file, activeUrl }) => {
    const [html, setHtml] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const loadDocx = async () => {
            try {
                setLoading(true);
                setError(null);
                // Fetch the file as ArrayBuffer
                const response = await fetch(activeUrl);
                const arrayBuffer = await response.arrayBuffer();
                // Use mammoth to convert to HTML
                const mammoth = await import('mammoth');
                const result = await mammoth.convertToHtml({ arrayBuffer });
                if (!cancelled && result.value) {
                    setHtml(result.value);
                }
            } catch (e: any) {
                if (!cancelled) {
                    console.error('[DocxPreview] mammoth conversion failed:', e);
                    setError(e.message || 'Could not preview this document.');
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        if (activeUrl) loadDocx();
        return () => { cancelled = true; };
    }, [activeUrl]);

    if (loading) {
        return (
            <div className="w-full min-h-[400px] bg-white dark:bg-zinc-800 rounded-lg shadow-lg flex flex-col items-center justify-center border border-slate-200">
                <div className="relative w-12 h-12 mb-4">
                    <div className="absolute inset-0 border-4 border-slate-100 dark:border-zinc-700 rounded-full" />
                    <div className="absolute inset-0 border-4 border-primary-600 rounded-full border-t-transparent animate-spin" />
                </div>
                <p className="text-slate-500 font-medium text-sm">Converting document for preview…</p>
            </div>
        );
    }

    if (error) {
        return (
            <div className="text-center p-12 bg-white dark:bg-zinc-800 rounded-2xl border-2 border-dashed border-slate-200 shadow-sm w-full flex flex-col items-center justify-center min-h-[400px]">
                <div className="p-5 bg-slate-50 dark:bg-zinc-900 rounded-full mb-4"><DocumentIcon className="w-10 h-10 text-slate-400" /></div>
                <h3 className="text-lg font-bold text-slate-800 dark:text-white mb-2">{file.name}</h3>
                <p className="text-sm text-slate-500 mb-6">Preview unavailable: {error}</p>
                <a href={activeUrl} download={file.name} className="px-6 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-lg font-bold flex items-center gap-2 shadow-lg transition-all">
                    <DownloadIcon className="w-5 h-5" /> Download for Full Access
                </a>
            </div>
        );
    }

    return (
        <div className="flex-1 overflow-y-auto bg-slate-100 dark:bg-zinc-900/50 rounded-lg p-2 sm:p-4 custom-scrollbar">
            {/* MOBILE AUDIT (2026-11-28): the sheet REFLOWS on phones
                (max-width, not a fixed A4) — but its padding stayed at a
                hardcoded 25mm (~95px) per side, which crushed a 360px
                viewport's readable column to ~140px. Inside mammoth-converted
                DOCX layouts (court letterheads, nested tables) that squeezed
                cells to a couple of characters — titles rendered one letter
                per line. padding is now min(25mm, 5vw): full A4 margins on
                desktop, phone-appropriate margins (~18px) on narrow screens,
                and table cells keep readable multi-word lines. */}
            <div
                className="bg-white dark:bg-zinc-900 rounded-lg shadow-2xl border border-slate-200 mx-auto"
                style={{ maxWidth: '210mm', minHeight: '297mm', padding: 'min(25mm, 5vw)' }}
            >
                <style>{`
                    .docx-preview h1 { font-size: 16pt; font-weight: bold; margin: 16pt 0 8pt; }
                    .docx-preview h2 { font-size: 14pt; font-weight: bold; margin: 14pt 0 6pt; }
                    .docx-preview h3 { font-size: 12pt; font-weight: bold; margin: 12pt 0 4pt; }
                    .docx-preview p { margin: 0 0 8pt; text-align: justify; }
                    .docx-preview ul, .docx-preview ol { margin: 0 0 8pt; padding-left: 20pt; }
                    .docx-preview li { margin-bottom: 4pt; }
                    .docx-preview table { width: 100%; border-collapse: collapse; margin: 8pt 0; }
                    .docx-preview td, .docx-preview th { border: 1px solid #ccc; padding: 4pt 8pt; overflow-wrap: break-word; }
                    .docx-preview th { background: #f5f5f5; font-weight: bold; }
                    .docx-preview strong { font-weight: bold; }
                    .docx-preview em { font-style: italic; }
                    .docx-preview sup { font-size: 0.7em; vertical-align: super; }
                `}</style>
                <div
                    className="docx-preview"
                    style={{
                        fontFamily: "'Times New Roman', serif",
                        fontSize: '12pt',
                        lineHeight: '1.5',
                        color: '#1a1a1a',
                    }}
                    dangerouslySetInnerHTML={{ __html: sanitize(html) || '<p>No content.</p>' }}
                />
            </div>
        </div>
    );
};

const DocumentDetailViewContent: React.FC = () => {
    const { selectedId, openModal, navigateTo, currentHistoryEntry, goBack } = useUI();
    const { documentState, documentActions } = useDocumentState();
    const { coreState } = useCoreState();
    const { currentUser, bearerToken } = useAuth();
    const { handleRunDocumentAnalysis, addItem } = useDataActions();
    const { matterState } = useMatterState();
    const { addToast } = useUI();
    const { isProperty } = useProduct();
    const { confirm: confirmDialog } = useConfirm();

    const document = React.useMemo(() => {
        const loadedDocument = documentState.documents.find(d => d.id === selectedId);
        const routedDocument = currentHistoryEntry?.context?.document;
        return loadedDocument || (
            routedDocument && String(routedDocument.id) === String(selectedId)
                ? routedDocument as Document
                : undefined
        );
    }, [currentHistoryEntry?.context, documentState.documents, selectedId]);

    const secureLink = useMutation(api.myFunctions.getSecureFileLink);
    // ─── ALL HOOKS MUST RUN BEFORE ANY EARLY RETURN ──────────────────
    // Previously, useState was called AFTER the `if (!document) return`
    // guard, which caused a React Hooks violation ("Rendered more hooks
    // than during the previous render") when the document went from
    // undefined → defined. This crashed the /documents page on refresh
    // with a stale/deleted ID. Now all hooks run first, then the guard.
    // The old Preview/ALDIA/History tab row is gone: the preview is the
    // default surface and Analysis / History / Pipeline open in a drawer
    // from the header's overflow menu (the document stays mounted behind
    // it, so the reading position survives the round-trip).
    const [panel, setPanel] = useState<null | 'analysis' | 'history' | 'litigation'>(null);
    const [showFullScreenPreview, setShowFullScreenPreview] = useState(false);
    // The overflow menu is anchored to whichever header is visible (the
    // desktop bar or the mobile bar), so the open state names the surface.
    const [menuSurface, setMenuSurface] = useState<null | 'desktop' | 'mobile'>(null);
    const [helpOpen, setHelpOpen] = useState(false);
    const desktopMenuRef = useRef<HTMLDivElement>(null);
    const mobileMenuRef = useRef<HTMLDivElement>(null);
    const helpAnchorRef = useRef<HTMLDivElement>(null);
    const pdfRef = useRef<PdfViewerHandle>(null);
    const [viewerState, setViewerState] = useState<PdfViewState | null>(null);
    // Pane-width-driven chrome: below 640px the header drops the page/zoom
    // cluster and the viewer shows its floating toolbar instead, so the
    // header never wraps or crowds the title.
    const [detailRef, detailWidth] = usePaneWidth<HTMLDivElement>();
    const resolvedFile = useResolvedFileUrl(document?.file, document ? String((document as any)._id || document.id) : undefined);

    // ─── Litigation lifecycle capture (2026-11-22 — "how does the app know
    //     when a document was served?"): marking a court process FILED or
    //     SERVED opens a small event-capture form (date, method, proof); the
    //     recorded SERVICE date then drives the Civil Procedure Rules
    //     deadline engine (src/legal/cprWindows.ts) — computed windows with
    //     the governing rule cited on every entry, tracked as a task + a
    //     calendar event (idempotent via document.computedDeadlines). ────
    const [captureStep, setCaptureStep] = useState<'filed' | 'served' | null>(null);
    const [savingEvent, setSavingEvent] = useState(false);
    const todayIso = () => new Date().toISOString().slice(0, 10);
    const [filingForm, setFilingForm] = useState({ date: todayIso(), receiptNumber: '' });
    const [serviceForm, setServiceForm] = useState<{ date: string; method: ServiceMethod; servedOn: string; proofNote: string }>({ date: todayIso(), method: 'personal', servedOn: '', proofNote: '' });
    const [manualDeadline, setManualDeadline] = useState({ label: '', date: '' });

    // The matter this process belongs to — its COURT selects the CPR windows.
    const matter = React.useMemo(
        () => (document?.matterId ? matterState.matters.find(m => m.id === document.matterId) : undefined),
        [matterState.matters, document?.matterId]
    );
    const court = matter?.court || '';

    // Reset the drawer + expanded reader whenever the selected document
    // changes. The preview itself stays the default surface.
    useEffect(() => {
        setShowFullScreenPreview(false);
        setPanel(null);
        setMenuSurface(null);
        setHelpOpen(false);
    }, [selectedId]);

    // Escape closes the drawer first (the preview's own shortcuts still work
    // because the PDF viewer only claims Escape for thumbnails/reading).
    useEffect(() => {
        if (!panel) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) {
                e.preventDefault();
                setPanel(null);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [panel]);

    // ─── Null-state guard ─────────────────────────────────────────────
    // If no document is selected or the ID is stale/deleted, show a safe
    // empty state instead of crashing. This handles:
    //   - Direct navigation to /documents with no id
    //   - Refresh with no id
    //   - Refresh with a stale/deleted id
    if (!document || !selectedId) {
        // CRO AUDIT FIX — show loading skeleton if selectedId exists but document
        // hasn't loaded yet. Only show "No Document Selected" if there's truly no ID.
        if (selectedId) {
            return (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8">
                    <div className="w-full max-w-3xl space-y-4">
                        <Skeleton variant="text" className="h-8 w-1/4" />
                        <Skeleton variant="text" className="h-64" />
                    </div>
                    <p className="text-sm text-slate-400 mt-4">Loading document…</p>
                </div>
            );
        }
        return (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 dark:text-zinc-600 p-8 text-center">
                <svg className="w-16 h-16 mb-4 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <p className="text-lg font-medium text-slate-500 dark:text-zinc-400 mb-1">No Document Selected</p>
                <p className="text-sm text-slate-400 dark:text-zinc-500">Select a document from the list to preview its contents or open it in DraftPro.</p>
            </div>
        );
    }

    const previousViewName = (currentHistoryEntry?.previousView as string) || 'documents';
    const onGoBack = () => goBack();

    const handleRunAnalysis = async () => {
        if (currentUser?.email === 'demo@practicepro.ng') {
            openModal('demoUpsell', null, { context: 'aldia' });
            return;
        }
        await handleRunDocumentAnalysis(document.id);
        setPanel('analysis');
    };

    const isLocal = document.firmId === 'local';
    const isPdfFile = document.file?.type === 'application/pdf';
    const viewerControlsInHeader = isPdfFile && !!viewerState && detailWidth >= 640;

    // Authorized download: the app proxy (/api/file/<one-time-token>) keeps
    // the storage origin out of the browser UI and serves the clean name.
    const downloadDocument = async () => {
        if (!document.file) return;
        if (!isLocal) {
            try {
                const link: any = await secureLink({
                    documentId: String((document as any)._id || document.id),
                    sessionToken: (bearerToken ?? undefined),
                });
                const a = window.document.createElement('a');
                a.href = link.url;
                a.download = link.fileName || document.file.name;
                window.document.body.appendChild(a);
                a.click();
                window.document.body.removeChild(a);
                return;
            } catch {
                /* fall through to the direct URL */
            }
        }
        const a = window.document.createElement('a');
        a.href = resolvedFile.src || resolvedFile.activeUrl;
        a.download = document.file.name;
        window.document.body.appendChild(a);
        a.click();
        window.document.body.removeChild(a);
    };

    // ─── Litigation lifecycle: FILED / SERVED event capture + CPR deadlines ──

    const handleStepClick = (stepId: string) => {
        if (isLocal) {
            // Local (unsynced) documents keep the plain status flip — the
            // event capture + deadline engine is a firm-data flow.
            documentActions.updateDocument({ ...document, litigationStatus: stepId as any });
            return;
        }
        if (stepId === 'filed') { setCaptureStep('filed'); setFilingForm(f => ({ ...f, date: f.date || todayIso() })); return; }
        if (stepId === 'served') { setCaptureStep('served'); setServiceForm(f => ({ ...f, date: f.date || todayIso() })); return; }
        documentActions.updateDocument({ ...document, litigationStatus: stepId as any });
    };

    const saveFilingEvent = async () => {
        if (!filingForm.date) { addToast('Enter the filing date.', { type: 'error' }); return; }
        try {
            setSavingEvent(true);
            await documentActions.updateDocument({
                ...document,
                litigationStatus: 'filed',
                dateFiled: filingForm.date,
                filing: { date: filingForm.date, receiptNumber: filingForm.receiptNumber.trim() || undefined, recordedAt: new Date().toISOString() },
            });
            setCaptureStep(null);
            addToast(`Filed ${new Date(filingForm.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}${filingForm.receiptNumber.trim() ? ` — receipt ${filingForm.receiptNumber.trim()}` : ''}.`, { type: 'success' });
        } catch (e) {
            addToast('Could not save the filing event.', { type: 'error' });
        } finally {
            setSavingEvent(false);
        }
    };

    const saveServiceEvent = async () => {
        if (!serviceForm.date) { addToast('Enter the service date.', { type: 'error' }); return; }
        try {
            setSavingEvent(true);
            const event: ServiceEvent = {
                id: uuidv4(),
                date: serviceForm.date,
                method: serviceForm.method,
                servedOn: serviceForm.servedOn.trim() || undefined,
                proofNote: serviceForm.proofNote.trim() || undefined,
                recordedAt: new Date().toISOString(),
                recordedBy: currentUser?.email,
            };
            const serviceEvents = [...(document.serviceEvents || []), event];

            // Compute the CPR windows from the service date under the
            // matter's court — verified windows only, citation on each.
            // ROUND 55 (process-aware): the originating instrument decides —
            // a criminal process (Charge Sheet/FIR/arraignment) starts NO
            // civil response clock; the UI surfaces the criminal next steps
            // instead of inventing a Statement-of-Defence-style window.
            const instrument = (document as any).processType || (matter as any)?.originatingProcess || '';
            const criminal = isCriminalProcess(instrument);
            const computed = criminal
                ? []
                : computeServiceDeadlines({ court, fromDate: serviceForm.date, originatingProcess: instrument });
            const existing = document.computedDeadlines || [];
            const newWindows = computed.filter(c => !existing.some(x => x.windowId === c.window.id));
            const freshRefs: ComputedDeadlineRef[] = [];
            for (const c of newWindows) {
                // Track each NEW window as a task + a Filing Deadline calendar
                // event (idempotent: refs are stored on the document).
                let taskRef: string | undefined;
                let eventRef: string | undefined;
                try {
                    const task = await addItem('tasks', {
                        id: uuidv4(),
                        title: `${c.window.action} — ${document.title || 'court process'}`,
                        description: `${c.note} Governing rule: ${c.window.citation}. Recorded from the service of this process on ${new Date(serviceForm.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}${serviceForm.servedOn.trim() ? ` on ${serviceForm.servedOn.trim()}` : ''}. Verify before relying.`,
                        status: 'todo',
                        priority: 'High',
                        dueDate: c.dueDate,
                        assignedUsers: document.assignedUsers || matter?.assignedUsers || [],
                        matterId: document.matterId || undefined,
                        createdAt: new Date().toISOString(),
                        creatorId: currentUser?.id || currentUser?.email || 'system',
                    }, 'Deadline task');
                    taskRef = task?.id;
                    const calEvent = await addItem('events', {
                        id: uuidv4(),
                        title: `${c.window.action} (${matter?.suitNumber || matter?.title || document.title || 'matter'})`,
                        type: 'Filing Deadline',
                        status: 'Active',
                        date: c.dueDate,
                        matterId: document.matterId || undefined,
                        matterTitle: matter?.title,
                        description: `${c.note} Governing rule: ${c.window.citation}.`,
                        assignedUsers: document.assignedUsers || [],
                        reminder: { value: 7, unit: 'days' },
                    }, 'Deadline event');
                    eventRef = calEvent?.id;
                } catch (e) {
                    // The deadline entry still records even if tracking fails.
                    console.warn('[cprWindows] deadline tracking failed', e);
                }
                freshRefs.push({ windowId: c.window.id, fromDate: serviceForm.date, dueDate: c.dueDate, citation: c.window.citation, taskRef, eventRef });
            }

            const computedDeadlines = [
                ...existing.map(x => {
                    const live = computed.find(c => c.window.id === x.windowId);
                    return live && live.dueDate !== x.dueDate ? { ...x, dueDate: live.dueDate } : x;
                }),
                ...freshRefs,
            ];
            await documentActions.updateDocument({
                ...document,
                litigationStatus: 'served',
                serviceEvents,
                computedDeadlines,
            });
            setCaptureStep(null);
            if (newWindows.length > 0) {
                addToast(`Service recorded. ${newWindows.length} deadline${newWindows.length > 1 ? 's' : ''} computed under the ${courtJurisdictionProfile(court).label} rules and added to your calendar.`, { type: 'success' });
            } else if (criminal) {
                // ROUND 55: the contextual criminal guidance — no invented
                // civil clock, the real subsequent steps instead.
                addToast(`Service recorded — ${instrument} is a criminal process: no civil filing clock applies. Next steps: arraignment & plea → bail application (where a not-guilty plea is taken) → trial dates → final addresses. Schedule each sitting manually below.`, { type: 'info', duration: 9000 });
            } else if (computed.length === 0 && existing.length === 0) {
                addToast('Service recorded. No built-in rule window for this court yet — add the deadline manually below.', { type: 'info' });
            } else {
                addToast('Service recorded.', { type: 'success' });
            }
        } catch (e) {
            addToast('Could not save the service event.', { type: 'error' });
        } finally {
            setSavingEvent(false);
        }
    };

    const addManualDeadline = async () => {
        if (!manualDeadline.label.trim() || !manualDeadline.date) { addToast('Give the deadline a label and a date.', { type: 'error' }); return; }
        try {
            setSavingEvent(true);
            await addItem('tasks', {
                id: uuidv4(),
                title: `${manualDeadline.label.trim()} — ${document.title || 'court process'}`,
                status: 'todo',
                priority: 'High',
                dueDate: new Date(manualDeadline.date).toISOString(),
                assignedUsers: document.assignedUsers || matter?.assignedUsers || [],
                matterId: document.matterId || undefined,
                createdAt: new Date().toISOString(),
                creatorId: currentUser?.id || currentUser?.email || 'system',
            }, 'Deadline task');
            await addItem('events', {
                id: uuidv4(),
                title: `${manualDeadline.label.trim()} (${matter?.suitNumber || matter?.title || document.title || 'matter'})`,
                type: 'Filing Deadline',
                status: 'Active',
                date: new Date(manualDeadline.date).toISOString(),
                matterId: document.matterId || undefined,
                matterTitle: matter?.title,
                assignedUsers: document.assignedUsers || [],
            }, 'Deadline event');
            setManualDeadline({ label: '', date: '' });
            addToast('Deadline added to your tasks and calendar.', { type: 'success' });
        } catch (e) {
            addToast('Could not add the deadline.', { type: 'error' });
        } finally {
            setSavingEvent(false);
        }
    };

    // The live deadline read-out: recomputed from the latest recorded event
    // so the panel always matches the document's stored data.
    const latestServiceEvent = document.serviceEvents?.length
        ? document.serviceEvents[document.serviceEvents.length - 1]
        : null;
    const liveDeadlines = useMemo(() => {
        if (!latestServiceEvent) return [];
        const instrument = (document as any).processType || (matter as any)?.originatingProcess || '';
        if (isCriminalProcess(instrument)) return [];
        return computeServiceDeadlines({ court, fromDate: latestServiceEvent.date, originatingProcess: instrument });
    }, [latestServiceEvent?.date, court, (document as any).processType, (matter as any)?.originatingProcess]);
    const trackedWindowIds = new Set((document.computedDeadlines || []).map(d => d.windowId));
    const hasVerifiedCoverage = liveDeadlines.length > 0;

    // ─── Header content ────────────────────────────────────────────────
    const ext = (fileExtensionSafe(document.file?.name || '', document.content ? 'html' : '') || '').toUpperCase();
    const badge = ext || (document.content ? 'HTML' : 'FILE');
    const badgeClass = badge === 'PDF' ? 'bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400'
        : ['DOC', 'DOCX'].includes(badge) ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400'
        : ['JPG', 'JPEG', 'PNG', 'GIF', 'WEBP'].includes(badge) ? 'bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400'
        : ['XLS', 'XLSX', 'CSV'].includes(badge) ? 'bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400'
        : 'bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300';
    const metaLine = [
        document.file ? formatBytes(document.file.size) : null,
        document.dateFiled ? `Modified ${formatDateSafe(document.dateFiled)}` : null,
    ].filter(Boolean).join(' · ');
    const statusLabel = document.litigationStatus === 'acknowledged'
        ? 'Proof of Service'
        : document.litigationStatus === 'served'
            ? 'Served'
            : document.litigationStatus === 'filed'
                ? 'Filed'
                : 'Draft';
    const versionCount = (document.versions || []).length;
    const panelTitle = panel === 'analysis'
        ? `${isProperty ? 'Document' : 'ALDIA'} Analysis`
        : panel === 'history'
            ? 'Version History'
            : isProperty
                ? 'Operational Pipeline'
                : 'Litigation Pipeline';

    // One menu model for both headers (desktop bar + mobile bar). Navigation
    // (Analysis / History / Pipeline) sits at the top, document operations in
    // the middle, and the viewer's less-used controls live under "View".
    const renderMenuItems = (close: () => void) => (
        <>
            <MenuLabel>Analysis</MenuLabel>
            <MenuItem
                icon={<SparklesIcon className="w-4 h-4 text-primary-500" />}
                onClick={() => { close(); handleRunAnalysis(); }}
            >
                <span className="flex items-center gap-2">
                    {isProperty ? 'Document' : 'ALDIA'} Analysis
                    {document.analysisState === 'pending' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" aria-label="Analysis running" />
                    )}
                    {document.analysisState === 'complete' && (
                        <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">Ready</span>
                    )}
                </span>
            </MenuItem>
            <MenuItem
                icon={<ClockIcon className="w-4 h-4 text-slate-400" />}
                onClick={() => { close(); setPanel('history'); }}
            >
                <span className="flex items-center gap-2">
                    History
                    {versionCount > 0 && <span className="text-[10px] text-slate-400">{versionCount}</span>}
                </span>
            </MenuItem>
            {document.isCourtProcess && (
                <MenuItem
                    icon={<ScalesIcon className="w-4 h-4 text-indigo-500" />}
                    onClick={() => { close(); setPanel('litigation'); }}
                >
                    {isProperty ? 'Operational Pipeline' : 'Litigation Pipeline'}
                </MenuItem>
            )}
            <MenuSeparator />
            <MenuLabel>View</MenuLabel>
            {isPdfFile && (
                <>
                    <MenuItem
                        icon={<Maximize2 className="w-4 h-4 text-slate-400" />}
                        active={viewerState?.fitMode === 'fit-width'}
                        onClick={() => { close(); pdfRef.current?.setFitMode('fit-width'); }}
                    >
                        Fit to width
                    </MenuItem>
                    <MenuItem
                        icon={<Maximize2 className="w-4 h-4 text-slate-400" />}
                        active={viewerState?.fitMode === 'fit-page'}
                        onClick={() => { close(); pdfRef.current?.setFitMode('fit-page'); }}
                    >
                        Fit to page
                    </MenuItem>
                    <MenuItem
                        icon={<Maximize2 className="w-4 h-4 text-slate-400" />}
                        active={viewerState?.fitMode === 'actual'}
                        onClick={() => { close(); pdfRef.current?.setFitMode('actual'); }}
                    >
                        Actual size
                    </MenuItem>
                    <MenuItem
                        icon={<RotateCcw className="w-4 h-4 text-slate-400" />}
                        onClick={() => { close(); pdfRef.current?.rotateLeft(); }}
                    >
                        Rotate left
                    </MenuItem>
                    <MenuItem
                        icon={<RotateCw className="w-4 h-4 text-slate-400" />}
                        onClick={() => { close(); pdfRef.current?.rotateRight(); }}
                    >
                        Rotate right
                    </MenuItem>
                    <MenuItem
                        icon={<LayoutGrid className="w-4 h-4 text-slate-400" />}
                        active={viewerState?.thumbnailsOpen}
                        onClick={() => { close(); pdfRef.current?.toggleThumbnails(); }}
                    >
                        Thumbnails
                    </MenuItem>
                </>
            )}
            <MenuItem
                icon={<Maximize2 className="w-4 h-4 text-slate-400" />}
                onClick={() => { close(); setShowFullScreenPreview(true); }}
            >
                Expanded view
            </MenuItem>
            <MenuSeparator />
            <MenuLabel>Document</MenuLabel>
            {!isLocal && (
                <MenuItem
                    icon={<EditIcon className="w-4 h-4 text-slate-400" />}
                    onClick={() => { close(); openModal('editDocument', document.id); }}
                >
                    Edit details
                </MenuItem>
            )}
            <MenuItem
                icon={<DownloadIcon className="w-4 h-4 text-slate-400" />}
                onClick={() => { close(); downloadDocument(); }}
            >
                Download
            </MenuItem>
            {isPdfFile && (
                <MenuItem
                    icon={<Printer className="w-4 h-4 text-slate-400" />}
                    onClick={() => { close(); pdfRef.current?.print(); }}
                >
                    Print
                </MenuItem>
            )}
            {!isLocal && (
                <MenuItem
                    icon={<ShareIcon className="w-4 h-4 text-slate-400" />}
                    onClick={() => { close(); openModal('shareDocument', document.id); }}
                >
                    Share
                </MenuItem>
            )}
        </>
    );

    return (
        <div ref={detailRef} className="relative flex flex-col h-full bg-slate-50 dark:bg-zinc-900 overflow-hidden">
            {/* MOBILE AUDIT (2026-11-28): the header row is wrap-friendly on
                phones — the edit/fullscreen/Share cluster keeps shrink-0 so
                it never clips, the title column stays min-w-0 (single-line
                breadcrumb), and the row collapses to a comfortable two-line
                stack instead of squeezing anything off the right edge. */}
            {/* MOBILE (APK layout 2026-11-29, Phase 3.4 / owner report S5):
                ONE compact header — back chevron + one-line title + icon
                actions + a single chips row (px-3 py-2). Replaces the old
                mobile tower (breadcrumb full-row + stacked chips column +
                flex-col items-end action stack) that wasted the top third
                of the phone. Desktop keeps the breadcrumb header below. */}
            <MobileDetailHeader
                title={document.title || 'Untitled Document'}
                onBack={onGoBack}
                backLabel={previousViewName === 'matters' ? 'Matter' : 'Documents'}
                chips={document.isCourtProcess && !isLocal ? (
                    <button
                        type="button"
                        onClick={() => setPanel('litigation')}
                        className={`px-2 py-0.5 text-2xs font-black uppercase tracking-widest rounded-md border transition-colors ${
                            document.litigationStatus === 'acknowledged' ? 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800'
                            : document.litigationStatus === 'served' ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                            : document.litigationStatus === 'filed' ? 'bg-orange-50 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800'
                            : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-700'
                        }`}
                    >
                        {statusLabel} &rarr;
                    </button>
                ) : undefined}
                primaryAction={!isLocal ? (
                    <Button
                        variant="primary"
                        size="sm"
                        type="button"
                        icon={ShareIcon}
                        onClick={() => openModal('shareDocument', document.id)}
                        className="h-9 px-3 text-xs"
                    >
                        Share
                    </Button>
                ) : undefined}
                secondaryActions={
                    <>
                        {!isLocal && (
                            <ViewerIconButton label="Edit document metadata" onClick={() => openModal('editDocument', document.id)}>
                                <EditIcon className="w-4 h-4" />
                            </ViewerIconButton>
                        )}
                        {(document.content || document.file) && (
                            <ViewerIconButton label="Expanded view" onClick={() => setShowFullScreenPreview(true)}>
                                <Maximize2 className="w-4 h-4" />
                            </ViewerIconButton>
                        )}
                        <div ref={mobileMenuRef} className="flex-shrink-0">
                            <ViewerIconButton
                                label="More actions"
                                onClick={() => setMenuSurface(s => (s === 'mobile' ? null : 'mobile'))}
                            >
                                <MoreVertical className="w-4 h-4" />
                            </ViewerIconButton>
                        </div>
                    </>
                }
            />
            <Menu
                anchorRef={mobileMenuRef}
                open={menuSurface === 'mobile'}
                onClose={() => setMenuSurface(null)}
                align="end"
                minWidth={248}
                ariaLabel="Document actions"
            >
                {renderMenuItems(() => setMenuSurface(null))}
            </Menu>

            {/* ─── Desktop document header — ONE compact, unified row ───
                No breadcrumb: the application tab already says "Documents".
                Left: file-type badge + title + secondary metadata. Right:
                viewer controls (when there is room) + Edit / Expand / Share /
                ⋮. Every control is 28px; the row never wraps. */}
            <div className="hidden md:flex flex-shrink-0 h-12 items-center gap-2 px-3 lg:px-4 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <span className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest flex-shrink-0 ${badgeClass}`}>
                    {badge}
                </span>
                <div className="min-w-0 flex-1 flex flex-col justify-center">
                    <div className="flex items-center gap-1.5 min-w-0">
                        <h2
                            className="text-sm font-semibold text-slate-900 dark:text-white truncate"
                            title={document.title || 'Untitled Document'}
                        >
                            {document.title || 'Untitled Document'}
                        </h2>
                        {document.isCourtProcess && !isLocal && (
                            <button
                                type="button"
                                onClick={() => setPanel('litigation')}
                                className="flex-shrink-0 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-widest rounded border bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
                            >
                                {statusLabel}
                            </button>
                        )}
                    </div>
                    {metaLine && (
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate tabular-nums">{metaLine}</p>
                    )}
                </div>

                {viewerControlsInHeader && viewerState && (
                    <>
                        <ViewerPageNav
                            page={viewerState.currentPage}
                            totalPages={viewerState.numPages}
                            onPrev={() => pdfRef.current?.prevPage()}
                            onNext={() => pdfRef.current?.nextPage()}
                        />
                        <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-zinc-700" aria-hidden="true" />
                        <ViewerZoom
                            percent={viewerState.percent}
                            fitMode={viewerState.fitMode}
                            onZoomOut={() => pdfRef.current?.zoomOut()}
                            onZoomIn={() => pdfRef.current?.zoomIn()}
                            onCycleFit={() => pdfRef.current?.cycleFit()}
                        />
                        <ViewerThumbnailsButton
                            open={viewerState.thumbnailsOpen}
                            onClick={() => pdfRef.current?.toggleThumbnails()}
                            disabled={viewerState.numPages <= 1}
                        />
                        <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-zinc-700" aria-hidden="true" />
                    </>
                )}

                {!isLocal && (
                    <ViewerIconButton label="Edit document metadata" onClick={() => openModal('editDocument', document.id)}>
                        <EditIcon className="w-4 h-4" />
                    </ViewerIconButton>
                )}
                {(document.content || document.file) && (
                    <ViewerIconButton label="Expanded view" onClick={() => setShowFullScreenPreview(true)}>
                        <Maximize2 className="w-4 h-4" />
                    </ViewerIconButton>
                )}
                {!isLocal && (
                    <button
                        type="button"
                        onClick={() => openModal('shareDocument', document.id)}
                        className="h-7 px-3 rounded-md inline-flex items-center gap-1.5 bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold transition-colors flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    >
                        <ShareIcon className="w-3.5 h-3.5" />
                        Share
                    </button>
                )}
                <div ref={helpAnchorRef} className="flex-shrink-0">
                    <ViewerHelpButton onClick={() => setHelpOpen(o => !o)} />
                </div>
                <ViewerShortcutsHelp
                    anchorRef={helpAnchorRef}
                    open={helpOpen}
                    onClose={() => setHelpOpen(false)}
                />
                <div ref={desktopMenuRef} className="flex-shrink-0">
                    <ViewerIconButton
                        label="More actions"
                        onClick={() => setMenuSurface(s => (s === 'desktop' ? null : 'desktop'))}
                    >
                        <MoreVertical className="w-4 h-4" />
                    </ViewerIconButton>
                </div>
            </div>
            <Menu
                anchorRef={desktopMenuRef}
                open={menuSurface === 'desktop'}
                onClose={() => setMenuSurface(null)}
                align="end"
                minWidth={264}
                ariaLabel="Document actions"
            >
                {renderMenuItems(() => setMenuSurface(null))}
            </Menu>

            {/* ─── Preview — the default and immediate content ───
                No nested card: the viewer fills the pane edge-to-edge and the
                page sheet owns the only shadow/border. */}
            <div className="flex-1 min-h-0 overflow-hidden">
                {document.content ? (
                    <HtmlPagePreview
                        html={document.content}
                        title={document.title}
                        bare
                        onRequestFullScreen={() => setShowFullScreenPreview(true)}
                    />
                ) : isPdfFile ? (
                    resolvedFile.preparing ? (
                        <div className="h-full flex flex-col items-center justify-center bg-slate-100/80 dark:bg-black/20">
                            <div className="relative w-12 h-12 mb-4">
                                <div className="absolute inset-0 border-4 border-slate-100 dark:border-zinc-700 rounded-full"></div>
                                <div className="absolute inset-0 border-4 border-primary-600 rounded-full border-t-transparent animate-spin"></div>
                            </div>
                            <p className="text-sm text-slate-500 font-medium">Preparing document preview…</p>
                        </div>
                    ) : (
                        <PdfViewer
                            ref={pdfRef}
                            fileUrl={resolvedFile.src}
                            title={document.file?.name}
                            floatingToolbar={!viewerControlsInHeader}
                            onViewStateChange={setViewerState}
                        />
                    )
                ) : (
                    <FileViewer file={document.file} rawUrl={resolvedFile.activeUrl} />
                )}
            </div>

            {/* ─── Contextual drawer — Analysis / History / Pipeline ───
                The preview stays mounted behind it, so the page position
                survives the round-trip. Esc / backdrop / × closes it. */}
            {panel && (
                <div className="absolute inset-0 z-30 flex justify-end" onClick={() => setPanel(null)}>
                    <div className="absolute inset-0 bg-slate-950/20 dark:bg-black/50" aria-hidden="true" />
                    <div
                        className={`relative h-full w-full ${panel === 'analysis' ? 'max-w-[860px]' : panel === 'litigation' ? 'max-w-[900px]' : 'max-w-[620px]'} bg-white dark:bg-zinc-900 border-l border-slate-200 dark:border-zinc-800 shadow-2xl flex flex-col animate-in slide-in-from-right-4 duration-200`}
                        role="dialog"
                        aria-modal="true"
                        aria-label={panelTitle}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex-shrink-0 h-12 flex items-center gap-2 px-4 border-b border-slate-200 dark:border-zinc-800">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{panelTitle}</h3>
                            <span className="ml-auto text-[11px] text-slate-400 dark:text-zinc-500 truncate max-w-[50%]">{document.title}</span>
                            <button
                                type="button"
                                onClick={() => setPanel(null)}
                                aria-label="Close panel"
                                className="h-7 w-7 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors flex-shrink-0"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                {panel === 'litigation' && (
                    <div className="p-4 sm:p-6">
                        <div className="max-w-5xl mx-auto space-y-8 animate-fade-in py-6">
                            <div className="bg-white dark:bg-zinc-800 rounded-2xl p-8 border border-slate-200 dark:border-zinc-700 shadow-sm relative overflow-hidden">
                                <div className="absolute top-0 left-0 w-2 h-full bg-primary-600"></div>
                                <div className="mb-6">
                                    <h3 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                                        <ScalesIcon className="w-6 h-6 text-primary-600" /> {isProperty ? 'Operational Progress Tracker' : 'Litigation Progress Tracker'}
                                    </h3>
                                    <p className="text-sm text-slate-500">{isProperty ? 'Track and manage the official lifecycle for this document.' : 'Track and manage the official filing and service lifecycle for this process.'}</p>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
                                    {[
                                        { id: 'draft', label: '1. Preparation', desc: isProperty ? 'Drafting & review' : 'Drafting & internal review', color: 'slate' },
                                        { id: 'filed', label: isProperty ? '2. Execution' : '2. Filing', desc: isProperty ? 'Signed by parties' : 'E-filing or Court Registry', color: 'orange' },
                                        { id: 'served', label: isProperty ? '3. Exchange' : '3. Service', desc: isProperty ? 'Delivered to parties' : 'Served on Respondents', color: 'blue' },
                                        { id: 'acknowledged', label: isProperty ? '4. Finalized' : '4. Proof', desc: isProperty ? 'Record archived' : 'Proof of Service Filed', color: 'green' }
                                    ].map((step, idx) => {
                                        const isCurrent = (document.litigationStatus || 'draft') === step.id;
                                        const isPast = (() => {
                                            const order = ['draft', 'filed', 'served', 'acknowledged'];
                                            return order.indexOf(document.litigationStatus || 'draft') > idx;
                                        })();

                                        // Static Tailwind class maps — Tailwind JIT never
                                        // emits `bg-${color}-50`-style interpolated classes,
                                        // so the "current stage" styling silently didn't apply.
                                        const STAGE_STYLES: Record<string, { card: string; label: string; button: string }> = {
                                            slate: { card: 'bg-slate-50 dark:bg-zinc-900/50 border-slate-500 shadow-md', label: 'text-slate-600 dark:text-slate-400', button: 'bg-slate-600 text-white' },
                                            orange: { card: 'bg-orange-50 dark:bg-orange-900/20 border-orange-500 shadow-md', label: 'text-orange-600 dark:text-orange-400', button: 'bg-orange-600 text-white' },
                                            blue: { card: 'bg-blue-50 dark:bg-blue-900/20 border-blue-500 shadow-md', label: 'text-blue-600 dark:text-blue-400', button: 'bg-blue-600 text-white' },
                                            green: { card: 'bg-green-50 dark:bg-green-900/20 border-green-500 shadow-md', label: 'text-green-600 dark:text-green-400', button: 'bg-green-600 text-white' },
                                        };
                                        const stageStyle = STAGE_STYLES[step.color] || STAGE_STYLES.slate;
                                        return (
                                            <div key={step.id} className="relative">
                                                <div className={`p-4 rounded-lg border-2 transition-all ${isCurrent ? stageStyle.card :
                                                    isPast ? `bg-slate-50 dark:bg-zinc-900/50 border-slate-200 dark:border-zinc-700 opacity-60` :
                                                        `bg-white dark:bg-zinc-800 border-dashed border-slate-200 dark:border-zinc-700`
                                                    }`}>
                                                    <div className="flex items-center justify-between mb-2">
                                                        <span className={`text-2xs font-black uppercase tracking-widest ${isCurrent ? stageStyle.label : 'text-slate-400'}`}>Step {idx + 1}</span>
                                                        {isPast && <CheckCircleIcon className="w-5 h-5 text-green-500" />}
                                                    </div>
                                                    <h5 className={`font-bold text-sm mb-1 ${isCurrent ? 'text-slate-900 dark:text-white' : 'text-slate-400'}`}>{step.label}</h5>
                                                    <p className="text-2xs leading-tight text-slate-500">{step.desc}</p>
                                                    <button
                                                        onClick={() => handleStepClick(step.id)}
                                                        className={`mt-3 w-full py-1.5 text-2xs font-bold rounded-lg transition-all ${isCurrent ? stageStyle.button : 'bg-slate-100 dark:bg-zinc-700 text-slate-600 hover:bg-slate-200 dark:hover:bg-zinc-600'}`}
                                                    >
                                                        {isCurrent ? 'Current Stage' : isPast ? 'Revert to Stage' : (step.id === 'filed' ? 'Record Filing' : step.id === 'served' ? 'Record Service' : 'Mark as Done')}
                                                    </button>
                                                </div>
                                                {idx < 3 && (
                                                    <div className="hidden md:block absolute -right-3 top-1/2 -translate-y-1/2 z-10">
                                                        <ChevronRightIcon className={`w-6 h-6 ${isPast ? 'text-primary-500' : 'text-slate-200 dark:text-zinc-700'}`} />
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* ── Event capture forms (filed / served) ──
                                    The app can never KNOW a document was
                                    served — a human records the event; the
                                    recorded date then drives the CPR
                                    deadline engine below. */}
                                {!isProperty && captureStep === 'filed' && (
                                    <div className="mb-8 p-5 bg-white dark:bg-zinc-800 rounded-2xl border-2 border-orange-200 dark:border-orange-900/50 shadow-sm animate-fade-in">
                                        <h6 className="text-sm font-black text-slate-900 dark:text-white mb-1">Record the registry filing</h6>
                                        <p className="text-2xs text-slate-500 mb-4">When was this process filed? The date is kept with the process record.</p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                                            <label className="block">
                                                <span className="block text-2xs font-bold uppercase tracking-widest text-slate-500 mb-1.5">Filing date</span>
                                                <Input type="date" value={filingForm.date} onChange={e => setFilingForm({ ...filingForm, date: e.target.value })} inputClassName="w-full text-sm" aria-label="Filing date" />
                                            </label>
                                            <label className="block">
                                                <span className="block text-2xs font-bold uppercase tracking-widest text-slate-500 mb-1.5">Registry receipt no. (optional)</span>
                                                <Input type="text" value={filingForm.receiptNumber} onChange={e => setFilingForm({ ...filingForm, receiptNumber: e.target.value })} placeholder="e.g. F/2026/0142" inputClassName="w-full text-sm" aria-label="Registry receipt number" />
                                            </label>
                                        </div>
                                        <div className="flex gap-2 justify-end">
                                            <Button variant="ghost" size="sm" onClick={() => setCaptureStep(null)} className="text-xs font-bold">Cancel</Button>
                                            <Button variant="primary" size="sm" disabled={savingEvent} onClick={saveFilingEvent} className="text-xs font-black">{savingEvent ? 'Saving…' : 'Save Filing'}</Button>
                                        </div>
                                    </div>
                                )}
                                {!isProperty && captureStep === 'served' && (
                                    <div className="mb-8 p-5 bg-white dark:bg-zinc-800 rounded-2xl border-2 border-blue-200 dark:border-blue-900/50 shadow-sm animate-fade-in">
                                        <h6 className="text-sm font-black text-slate-900 dark:text-white mb-1">Record the service</h6>
                                        <p className="text-2xs text-slate-500 mb-4">
                                            The service date is what the response windows run from — record it as the affidavit of service / proof states.
                                            {court ? <span className="block mt-1">Deadlines will be computed under the <strong>{courtJurisdictionProfile(court).label}</strong> rules, with the governing rule cited on every entry.</span> : null}
                                        </p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                                            <label className="block">
                                                <span className="block text-2xs font-bold uppercase tracking-widest text-slate-500 mb-1.5">Date served</span>
                                                <Input type="date" value={serviceForm.date} onChange={e => setServiceForm({ ...serviceForm, date: e.target.value })} inputClassName="w-full text-sm" aria-label="Date served" />
                                            </label>
                                            <label className="block">
                                                <span className="block text-2xs font-bold uppercase tracking-widest text-slate-500 mb-1.5">Method of service</span>
                                                <Select value={serviceForm.method} onChange={e => setServiceForm({ ...serviceForm, method: e.target.value as ServiceMethod })} selectClassName="w-full text-sm" aria-label="Method of service">
                                                    <option value="personal">Personal service</option>
                                                    <option value="substituted">Substituted service</option>
                                                    <option value="registered_post">Registered post / courier</option>
                                                    <option value="electronic">Electronic (as agreed under the rules)</option>
                                                    <option value="by_counsel">Service on counsel</option>
                                                    <option value="acknowledged">Acknowledged by party</option>
                                                    <option value="other">Other</option>
                                                </Select>
                                            </label>
                                            <label className="block">
                                                <span className="block text-2xs font-bold uppercase tracking-widest text-slate-500 mb-1.5">Served on (party / counsel)</span>
                                                <Input type="text" value={serviceForm.servedOn} onChange={e => setServiceForm({ ...serviceForm, servedOn: e.target.value })} placeholder="e.g. Savannah Haulage Ltd." inputClassName="w-full text-sm" aria-label="Served on" />
                                            </label>
                                            <label className="block">
                                                <span className="block text-2xs font-bold uppercase tracking-widest text-slate-500 mb-1.5">Proof / note (optional)</span>
                                                <Input type="text" value={serviceForm.proofNote} onChange={e => setServiceForm({ ...serviceForm, proofNote: e.target.value })} placeholder="e.g. Affidavit of personal service, filed 14 Nov" inputClassName="w-full text-sm" aria-label="Proof note" />
                                            </label>
                                        </div>
                                        <div className="flex gap-2 justify-end">
                                            <Button variant="ghost" size="sm" onClick={() => setCaptureStep(null)} className="text-xs font-bold">Cancel</Button>
                                            <Button variant="primary" size="sm" disabled={savingEvent} onClick={saveServiceEvent} className="text-xs font-black">{savingEvent ? 'Saving…' : 'Save Service & Compute Deadlines'}</Button>
                                        </div>
                                    </div>
                                )}

                                {/* ── The CPR deadlines read-out ──
                                    Every entry carries the governing rule
                                    citation; only VERIFIED windows appear
                                    (nothing is guessed for uncovered
                                    courts — a manual deadline can be set
                                    instead). */}
                                {!isProperty && (
                                    <div className="mb-8 bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-sm overflow-hidden">
                                        <div className="px-6 py-4 border-b border-slate-100 dark:border-zinc-700 flex items-center gap-2">
                                            <ClockIcon className="w-4 h-4 text-primary-600" />
                                            <h6 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-slate-300">Deadlines under the matter's rules</h6>
                                        </div>
                                        <div className="p-6">
                                            {latestServiceEvent ? (
                                                <>
                                                    <p className="text-2xs text-slate-500 mb-4">
                                                        Computed from the recorded service on <strong>{new Date(latestServiceEvent.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</strong>
                                                        {latestServiceEvent.servedOn ? <> on <strong>{latestServiceEvent.servedOn}</strong></> : null}
                                                        {court ? <> — windows under the <strong>{courtJurisdictionProfile(court).label}</strong> rules</> : null}.
                                                    </p>
                                                    {liveDeadlines.map(d => (
                                                        <div key={d.window.id} className="mb-3 last:mb-0 p-4 rounded-lg bg-slate-50 dark:bg-zinc-900/50 border border-slate-100 dark:border-zinc-800">
                                                            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                                                                <span className="text-sm font-bold text-slate-900 dark:text-white">{d.window.action}</span>
                                                                <span className="font-mono text-sm font-black text-primary-700 dark:text-primary-300">
                                                                    {new Date(d.dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                                                                </span>
                                                            </div>
                                                            <p className="text-2xs text-slate-500 leading-relaxed mb-1.5">{d.note}</p>
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 text-2xs font-bold border border-indigo-100 dark:border-indigo-800/50">
                                                                    <ScalesIcon className="w-3 h-3" /> {d.window.citation}
                                                                </span>
                                                                {trackedWindowIds.has(d.window.id) && (
                                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 text-2xs font-bold border border-green-100 dark:border-green-800/50">
                                                                        <CheckCircleIcon className="w-3 h-3" /> Tracked — task & calendar
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    ))}
                                                    {(() => {
                                                        const instrument = (document as any).processType || (matter as any)?.originatingProcess || '';
                                                        if (!isCriminalProcess(instrument)) return null;
                                                        // ROUND 55: the criminal posture panel — no civil
                                                        // clock is invented; the real subsequent steps + the
                                                        // "no automatic reply cycle" honesty note instead.
                                                        return (
                                                            <div className="mb-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40">
                                                                <p className="text-2xs font-black uppercase tracking-widest text-amber-800 dark:text-amber-300 mb-2">Criminal process — no civil filing clock</p>
                                                                <p className="text-2xs text-amber-800 dark:text-amber-200 leading-relaxed mb-2.5">
                                                                    <strong>{instrument}</strong> proceeds by immediate oral steps, not a Statement-of-Defence-style response window. The contextual subsequent options:
                                                                </p>
                                                                <ol className="text-2xs text-amber-800 dark:text-amber-200 leading-relaxed list-decimal ml-4 space-y-1">
                                                                    {CRIMINAL_NEXT_STEPS.map((s, i) => <li key={i}>{s}</li>)}
                                                                </ol>
                                                                <p className="text-2xs text-amber-700 dark:text-amber-300/80 leading-relaxed mt-2.5">
                                                                    Schedule each sitting on the diary manually — no reply cycle fires automatically for any filing in a criminal cause.
                                                                </p>
                                                            </div>
                                                        );
                                                    })()}
                                                    {!hasVerifiedCoverage && !(() => {
                                                        const instrument2 = (document as any).processType || (matter as any)?.originatingProcess || '';
                                                        return isCriminalProcess(instrument2);
                                                    })() && (
                                                        <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800/40">
                                                            <p className="text-2xs text-amber-800 dark:text-amber-200 leading-relaxed">
                                                                No built-in rule window for this court yet — the built-in windows cover the High Courts of Lagos and the FCT, the Federal High Court and the appellate periods. Set this court's deadline manually below (and verify it against your division's rules).
                                                            </p>
                                                        </div>
                                                    )}
                                                </>
                                            ) : (
                                                <p className="text-2xs text-slate-500 leading-relaxed">
                                                    Record the service of this process and the response windows are computed automatically — the governing Civil Procedure Rules citation rides every entry. Built-in windows: High Court of Lagos State (Order 17 Rule 1(2), 2019 Rules), FCT High Court (2025 Rules), Federal High Court (Order 7 Rule 1, 2019 Rules) and the Court of Appeal periods.
                                                </p>
                                            )}
                                            {/* The manual row — works for ANY court */}
                                            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2 items-end">
                                                <label className="block">
                                                    <span className="block text-2xs font-bold uppercase tracking-widest text-slate-400 mb-1.5">Add a deadline manually (any court)</span>
                                                    <Input type="text" value={manualDeadline.label} onChange={e => setManualDeadline({ ...manualDeadline, label: e.target.value })} placeholder="e.g. File Notice of Intention to Defend" inputClassName="w-full text-sm" aria-label="Deadline label" />
                                                </label>
                                                <Input type="date" value={manualDeadline.date} onChange={e => setManualDeadline({ ...manualDeadline, date: e.target.value })} inputClassName="text-sm h-[38px]" aria-label="Deadline date" />
                                                <Button variant="dark" size="sm" disabled={savingEvent || !manualDeadline.label.trim() || !manualDeadline.date} onClick={addManualDeadline} className="text-xs font-black whitespace-nowrap">Add</Button>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                <div className="p-4 bg-primary-50 dark:bg-primary-900/20 rounded-lg border border-primary-100 dark:border-primary-800/50 flex items-start gap-3">
                                    <SparklesIcon className="w-5 h-5 text-primary-600 flex-shrink-0 mt-0.5" />
                                    <div>
                                        <h6 className="text-xs font-bold text-primary-900 dark:text-primary-100 mb-1">{isProperty ? 'Manager Tip' : 'Litigation Lawyer Tip'}</h6>
                                        <p className="text-xs text-primary-700 dark:text-primary-300 leading-relaxed">
                                            {isProperty
                                                ? 'Marking a document as Finalized helps PracticePro track the next steps in your portfolio workflow automatically.'
                                                : 'Record the service of an originating process and the respondent\u2019s Memorandum of Appearance and Statement of Defence windows are computed under the matter\u2019s Civil Procedure Rules — the rule cited on every entry — and tracked in your tasks and calendar automatically.'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* History tab (V4, V-DOC-13): the real version history —
                    what changed, who changed it, when; comparison and a
                    reversible restore that snapshots the current state
                    first. Pre-V4 the versions field was written by nothing. */}
                {panel === 'history' && (
                    <div className="p-4 sm:p-6">
                        <div className="max-w-3xl mx-auto space-y-4 animate-fade-in pb-20">
                            <div className="flex items-center justify-between">
                                <div>
                                    <h3 className="text-lg font-black text-slate-900 dark:text-white">Version History</h3>
                                    <p className="text-xs text-slate-500">Every committed edit preserves the prior state of this document.</p>
                                </div>
                            </div>
                            {(document.versions || []).length === 0 ? (
                                <div className="bg-white dark:bg-zinc-800 rounded-2xl p-10 text-center border border-slate-200 dark:border-zinc-700">
                                    <p className="text-sm text-slate-500">No versions yet. The first committed edit to this document's title, content or file will snapshot the prior state here.</p>
                                </div>
                            ) : (
                                chronologicalVersions(document.versions || []).slice().reverse().map((version, idx) => {
                                    const actor = (coreState.users || []).find((u: any) => u.id === version.uploadedBy || u._id === version.uploadedBy);
                                    const isLatest = idx === 0;
                                    return (
                                        <div key={version.id || idx} className={`rounded-lg border p-4 ${isLatest ? 'border-primary-200 dark:border-primary-800 bg-primary-50/50 dark:bg-primary-900/10' : 'border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800'}`}>
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <p className="text-sm font-bold text-slate-800 dark:text-zinc-100 truncate">{version.title || document.title}</p>
                                                    <p className="text-2xs text-slate-500 mt-0.5">
                                                        {new Date(version.uploadedAt).toLocaleString('en-GB')} · {actor?.name || 'Team member'} · {version.changesSummary || 'Prior state'}
                                                    </p>
                                                    <p className="text-2xs text-slate-400 mt-0.5">
                                                        {version.file?.name ? `File: ${version.file.name}` : 'Content-only version'}
                                                    </p>
                                                </div>
                                                <div className="flex flex-shrink-0 gap-2">
                                                    <button onClick={() => openModal('compareDocuments', document.id, { document, version })} className="px-3 py-1.5 text-2xs font-bold rounded-lg bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors">Compare</button>
                                                    <button onClick={async () => {
                                                        const ok = await confirmDialog({
                                                            title: 'Restore this version?',
                                                            message: `The current state will be snapshotted first, so this restore is itself reversible.`,
                                                            confirmLabel: 'Restore',
                                                        });
                                                        if (!ok) return;
                                                        const nowIso = new Date().toISOString();
                                                        const snapshot = buildVersionSnapshot(document, {
                                                            title: version.title ?? document.title,
                                                            content: version.content,
                                                            file: version.file,
                                                            categoryId: document.categoryId,
                                                            matter: document.matter,
                                                        }, currentUser?.id || 'unknown', nowIso);
                                                        documentActions.updateDocument({
                                                            ...document,
                                                            title: version.title ?? document.title,
                                                            content: version.content ?? document.content,
                                                            file: version.file ?? document.file,
                                                            versions: capVersions([snapshot, ...(document.versions || [])]),
                                                        });
                                                    }} className="px-3 py-1.5 text-2xs font-bold rounded-lg bg-primary-600 text-white hover:bg-primary-700 transition-colors">Restore</button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                )}

                {/* Analysis tab */}
                {panel === 'analysis' && (
                    <div className="p-4 sm:p-6">
                        <div className="max-w-5xl mx-auto space-y-6 animate-fade-in pb-20">
                            {/* Analysis Header State */}
                            {!document.analysisState || document.analysisState === 'failed' ? (
                                <div className="bg-white dark:bg-zinc-800 rounded-2xl p-12 text-center border border-slate-200 dark:border-zinc-700 shadow-sm">
                                    <div className="w-16 h-16 bg-primary-50 dark:bg-primary-900/30 rounded-full flex items-center justify-center mx-auto mb-6">
                                        <SparklesIcon className="w-8 h-8 text-primary-600" />
                                    </div>
                                    <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">{isProperty ? 'Advanced Property Document Intelligence' : 'Advanced Legal Document Intelligence'}</h3>
                                    <p className="text-slate-500 dark:text-zinc-400 max-w-md mx-auto mb-8">
                                        Let {isProperty ? 'ARIA' : 'ALDIA'} analyze this document for risks, extract key dates, and ensure compliance with {isProperty ? 'industry' : 'Nigerian'} regulations.
                                    </p>
                                    <button
                                        onClick={handleRunAnalysis}
                                        className="px-8 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-lg font-bold shadow-lg shadow-primary-500/20 transition-all flex items-center gap-2 mx-auto"
                                    >
                                        <SparklesIcon className="w-5 h-5" />
                                        {document.analysisState === 'failed' ? (isProperty ? 'Retry Analysis' : 'Retry ALDIA Analysis') : (isProperty ? 'Run Analysis' : 'Run ALDIA Analysis')}
                                    </button>
                                </div>
                            ) : document.analysisState === 'pending' ? (
                                <div className="bg-white dark:bg-zinc-800 rounded-2xl p-16 text-center border border-slate-200 dark:border-zinc-700 shadow-sm">
                                    <div className="relative w-20 h-20 mx-auto mb-8">
                                        <div className="absolute inset-0 border-4 border-primary-100 dark:border-zinc-700 rounded-full"></div>
                                        <div className="absolute inset-0 border-4 border-primary-600 rounded-full border-t-transparent animate-spin"></div>
                                        <div className="absolute inset-0 flex items-center justify-center">
                                            <SparklesIcon className="w-8 h-8 text-primary-600 animate-pulse" />
                                        </div>
                                    </div>
                                    <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">{isProperty ? 'AI is Analyzing...' : 'ALDIA is Analyzing...'}</h3>
                                    <p className="text-slate-500 dark:text-zinc-400">This usually takes 15-30 seconds depending on document length.</p>
                                </div>
                            ) : (
                                <div className="space-y-6">
                                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                                        {/* Left Column: Summary & Metadata */}
                                        <div className="lg:col-span-2 space-y-6">
                                            {/* Executive Summary */}
                                            <section className="bg-white dark:bg-zinc-800 rounded-2xl p-6 border border-slate-200 dark:border-zinc-700 shadow-sm">
                                                <div className="flex items-center gap-2 mb-4 text-primary-600">
                                                    <DocumentIcon className="w-5 h-5" />
                                                    <h4 className="font-bold">Executive Summary</h4>
                                                </div>
                                                <p className="text-slate-700 dark:text-zinc-300 leading-relaxed">
                                                    {document.summary}
                                                </p>
                                            </section>

                                            {/* Extracted Metadata */}
                                            <section className="bg-white dark:bg-zinc-800 rounded-2xl p-6 border border-slate-200 dark:border-zinc-700 shadow-sm">
                                                <div className="flex items-center gap-2 mb-2 text-primary-600">
                                                    <ClockIcon className="w-5 h-5" />
                                                    <h4 className="font-bold">Key Intelligence & Metadata</h4>
                                                </div>
                                                {/* V5 (evidence integrity): these fields are AI-extracted by
                                                    ALDIA and persisted unverified — they must never read as
                                                    established facts. Invented dates/parties/events must not
                                                    silently enter the verified record. */}
                                                <p className="text-2xs mb-4 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300 leading-relaxed">
                                                    AI-extracted by ALDIA — <b>unverified</b>. Every date, party and field below was inferred by the model from the document text; confirm each against the underlying document before relying on it.
                                                </p>
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    <div className="p-4 bg-slate-50 dark:bg-zinc-900/50 rounded-lg border border-slate-100 dark:border-zinc-700">
                                                        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">Contract Type</span>
                                                        <span className="text-slate-900 dark:text-white font-medium">{document.extractedMetadata?.contractType || 'Unspecified'}</span>
                                                    </div>
                                                    <div className="p-4 bg-slate-50 dark:bg-zinc-900/50 rounded-lg border border-slate-100 dark:border-zinc-700">
                                                        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">Governing Law</span>
                                                        <span className="text-slate-900 dark:text-white font-medium">{document.extractedMetadata?.governingLaw || 'Unspecified'}</span>
                                                    </div>
                                                    <div className="p-4 bg-slate-50 dark:bg-zinc-900/50 rounded-lg border border-slate-100 dark:border-zinc-700">
                                                        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">Effective Date</span>
                                                        <span className="text-slate-900 dark:text-white font-medium">{document.extractedMetadata?.effectiveDate || 'N/A'}</span>
                                                    </div>
                                                    <div className="p-4 bg-slate-50 dark:bg-zinc-900/50 rounded-lg border border-slate-100 dark:border-zinc-700">
                                                        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">Expiration Date</span>
                                                        <span className="text-slate-900 dark:text-white font-medium">{document.extractedMetadata?.expirationDate || 'N/A'}</span>
                                                    </div>
                                                </div>

                                                <div className="mt-6">
                                                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-2">Parties Involved</span>
                                                    <div className="flex flex-wrap gap-2">
                                                        {document.extractedMetadata?.partiesInvolved?.map((party, idx) => (
                                                            <span key={idx} className="px-3 py-1 bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-full text-sm font-medium text-slate-700 dark:text-zinc-300">
                                                                {party}
                                                            </span>
                                                        )) || <span className="text-xs text-slate-400 italic">None detected</span>}
                                                    </div>
                                                </div>
                                            </section>

                                            {/* High Risk Clauses */}
                                            {document.riskAnalysis?.highRiskClauses && document.riskAnalysis.highRiskClauses.length > 0 && (
                                                <section className="bg-white dark:bg-zinc-800 rounded-2xl p-6 border border-slate-200 dark:border-zinc-700 shadow-sm">
                                                    <div className="flex items-center gap-2 mb-4 text-red-600">
                                                        <InfoIcon className="w-5 h-5" />
                                                        <h4 className="font-bold">Alert: High Risk Clauses Identified</h4>
                                                    </div>
                                                    <div className="space-y-4">
                                                        {document.riskAnalysis.highRiskClauses.map((clause, idx) => (
                                                            <div key={idx} className="p-4 bg-red-50 dark:bg-red-900/10 border-l-4 border-red-500 rounded-r-xl">
                                                                <p className="text-sm font-bold text-red-900 dark:text-red-400 mb-1">Clause Segment:</p>
                                                                <p className="text-sm text-red-800 dark:text-red-300 italic mb-2">"{clause.clause}"</p>
                                                                <p className="text-sm font-bold text-red-900 dark:text-red-400 mb-1">Issue:</p>
                                                                <p className="text-sm text-red-800 dark:text-red-300">{clause.summary}</p>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </section>
                                            )}
                                        </div>

                                        {/* Right Column: Score & Compliance */}
                                        <div className="space-y-6">
                                            {/* Overall Risk Score */}
                                            <section className="bg-white dark:bg-zinc-800 rounded-2xl p-6 border border-slate-200 dark:border-zinc-700 shadow-sm text-center">
                                                <h4 className="text-sm font-bold text-slate-400 uppercase tracking-wider mb-4">Risk Profile Score</h4>
                                                <div className="inline-flex items-center justify-center p-6 rounded-full bg-slate-50 dark:bg-zinc-900 mb-4 border-4 border-slate-100 dark:border-zinc-800 relative">
                                                    <span className={`text-4xl font-black ${(document.riskAnalysis?.overallRiskScore || 0) > 7 ? 'text-red-600' :
                                                        (document.riskAnalysis?.overallRiskScore || 0) > 4 ? 'text-orange-500' : 'text-green-500'
                                                        }`}>
                                                        {document.riskAnalysis?.overallRiskScore || 0}
                                                    </span>
                                                    <span className="text-slate-400 font-bold text-xl ml-1">/10</span>
                                                </div>
                                                <p className="text-sm text-slate-500 dark:text-zinc-400 px-4">
                                                    {document.riskAnalysis?.justification}
                                                </p>
                                            </section>

                                            {/* RPC Compliance Shield */}
                                            <section className={`rounded-2xl p-6 border shadow-sm ${document.rpcReview?.status === 'approved'
                                                ? 'bg-green-50/50 dark:bg-green-900/10 border-green-200 dark:border-green-800'
                                                : 'bg-orange-50/50 dark:bg-orange-900/10 border-orange-200 dark:border-orange-800'
                                                }`}>
                                                <div className="flex items-center gap-2 mb-3">
                                                    <ShieldCheckIcon className={`w-5 h-5 ${document.rpcReview?.status === 'approved' ? 'text-green-600' : 'text-orange-600'}`} />
                                                    <h4 className={`font-bold ${document.rpcReview?.status === 'approved' ? 'text-green-800 dark:text-green-400' : 'text-orange-800 dark:text-orange-400'}`}>{isProperty ? 'Compliance Shield' : 'RPC Compliance'}</h4>
                                                </div>
                                                <p className="text-sm text-slate-700 dark:text-zinc-300 mb-2">
                                                    {document.rpcReview?.commentary || (isProperty ? 'Compliance self-review pending — no verified check has run.' : 'RPC self-review pending — no verified check has run.')}
                                                </p>
                                                {/* V5: the old badge claimed a verified agent
                                                    unconditionally, with a parse fallback that literally
                                                    passed the review. The badge now states what actually
                                                    happened: an AI self-review, and whether it passed. */}
                                                <div className={`flex items-center gap-1.5 py-1 px-3 rounded-full w-fit border ${document.rpcReview?.status === 'approved'
                                                    ? 'bg-white dark:bg-zinc-800 border-green-100 dark:border-green-900'
                                                    : 'bg-white dark:bg-zinc-800 border-orange-100 dark:border-orange-900'}`}>
                                                    <div className={`w-2 h-2 rounded-full ${document.rpcReview?.status === 'approved' ? 'bg-green-500' : 'bg-orange-400'}`} />
                                                    <span className={`text-2xs font-black uppercase tracking-tight ${document.rpcReview?.status === 'approved' ? 'text-green-600' : 'text-orange-600'}`}>
                                                        {document.rpcReview?.status === 'approved' ? 'AI self-review: passed (not externally verified)' : 'AI self-review: pending'}
                                                    </span>
                                                </div>
                                            </section>

                                            {/* Data Protection */}
                                            <section className="bg-white dark:bg-zinc-800 rounded-2xl p-6 border border-slate-200 dark:border-zinc-700 shadow-sm">
                                                <div className="flex items-center gap-2 mb-4">
                                                    <CheckBadgeIcon className="w-5 h-5 text-primary-600" />
                                                    <h4 className="font-bold">NDPA Privacy Shield</h4>
                                                </div>
                                                <div className="space-y-4">
                                                    <div className="flex justify-between items-center text-sm">
                                                        <span className="text-slate-500">Privacy Risk Level:</span>
                                                        <span className={`font-bold ${document.dataProtectionAnalysis?.overallRiskLevel === 'High' ? 'text-red-500' :
                                                            document.dataProtectionAnalysis?.overallRiskLevel === 'Medium' ? 'text-orange-500' : 'text-green-500'
                                                            }`}>
                                                            {document.dataProtectionAnalysis?.overallRiskLevel || 'Pending'}
                                                        </span>
                                                    </div>
                                                    <div>
                                                        <span className="text-xs font-bold text-slate-400 uppercase block mb-2">Detected Nigerian PII</span>
                                                        <div className="flex flex-wrap gap-1.5">
                                                            {document.dataProtectionAnalysis?.identifiedPii?.map((pii, idx) => (
                                                                <span key={idx} className="px-2 py-0.5 bg-slate-100 dark:bg-zinc-900 rounded text-2xs text-slate-600 dark:text-zinc-400 font-bold border border-slate-200 dark:border-zinc-700">
                                                                    {pii}
                                                                </span>
                                                            )) || <span className="text-xs text-slate-400 italic">None detected</span>}
                                                        </div>
                                                    </div>
                                                </div>
                                            </section>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Mentions tab removed — see tab bar note above. */}
                        </div>
                    </div>
                </div>
            )}

            {/* ─── Full-screen immersive preview overlay ─── */}
            {showFullScreenPreview && (document.content || document.file) && (
                <DocumentPreviewModal
                    html={document.content}
                    fileUrl={isPdfFile ? resolvedFile.src : undefined}
                    title={document.title}
                    onClose={() => setShowFullScreenPreview(false)}
                    onDownload={downloadDocument}
                />
            )}
        </div>
    );
};

export const DocumentDetailView: React.FC = () => (
    <ErrorBoundary>
        <DocumentDetailViewContent />
    </ErrorBoundary>
);
