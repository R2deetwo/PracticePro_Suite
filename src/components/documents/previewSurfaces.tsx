import React, { useState, useEffect } from 'react';
import { DocumentIcon, DownloadIcon } from '../../constants';
import { sanitize } from '../../utils/sanitization';
import { Button } from '../ui';

// ─── Shared file-preview surfaces ──────────────────────────────────────────
// The inline detail pane and the expanded reader must show the SAME thing
// for non-PDF files — previously the expanded reader only understood PDFs
// and HTML content, so expanding an image or a DOCX opened a blank sheet.
// These surfaces are the single implementation both contexts render.

const DOCX_MIME =
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const isImageFile = (file: any): boolean =>
    !!file?.type?.startsWith('image/');

export const isDocxFile = (file: any): boolean =>
    file?.type === DOCX_MIME ||
    file?.type === 'application/msword' ||
    file?.name?.toLowerCase().endsWith('.docx') ||
    file?.name?.toLowerCase().endsWith('.doc');

// ─── Image viewer (rotate cluster + contained image) ───────────────────────
// Per-session image rotation (0 | 90 | 180 | 270, clockwise steps) —
// nothing persisted.
export const ImageViewerSurface: React.FC<{ file: any; activeUrl: string }> = ({ file, activeUrl }) => {
    const [imageRotation, setImageRotation] = useState(0);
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
};

// ─── DOCX Preview ──────────────────────────────────────────────────────────
// Uses mammoth.js to convert .docx → HTML for in-app preview.
// Renders with professional document CSS: Times New Roman, proper
// margins, page-like white sheet, and responsive width.
export const DocxPreview: React.FC<{ file: any; activeUrl: string }> = ({ file, activeUrl }) => {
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
                className="paper-surface rounded-lg shadow-2xl border border-slate-200 dark:ring-1 dark:ring-white/10 mx-auto"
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

// ─── Honest fallback for formats without an in-app preview ────────────────
export const UnpreviewableFileSurface: React.FC<{
    file: any;
    activeUrl: string;
    onDownload?: () => void;
}> = ({ file, activeUrl, onDownload }) => (
    <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-slate-100/80 dark:bg-black/20">
        <div className="p-4 bg-white dark:bg-zinc-900 rounded-lg mb-4 border border-slate-200 dark:border-zinc-800">
            <DocumentIcon className="w-8 h-8 text-slate-400" />
        </div>
        <h3 className="text-base font-bold text-slate-800 dark:text-white mb-1 truncate max-w-full">{file.name}</h3>
        <p className="text-sm text-slate-500 mb-5">Preview unavailable for this format.</p>
        {onDownload ? (
            /* ui/ primitive — ADR-0004: no raw form elements in src/components. */
            <Button
                variant="primary"
                onClick={onDownload}
                className="inline-flex items-center gap-2 px-4 h-9 rounded-md text-sm font-semibold shadow-sm transition-colors"
            >
                <DownloadIcon className="w-4 h-4" /> Download for Full Access
            </Button>
        ) : (
            <a
                href={activeUrl}
                download={file.name}
                className="inline-flex items-center gap-2 px-4 h-9 rounded-md bg-primary-600 hover:bg-primary-700 text-white text-sm font-semibold shadow-sm transition-colors"
            >
                <DownloadIcon className="w-4 h-4" /> Download for Full Access
            </a>
        )}
    </div>
);
