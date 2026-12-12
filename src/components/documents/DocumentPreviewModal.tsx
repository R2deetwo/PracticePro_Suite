import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import PdfViewer from './PdfViewer';
import HtmlPagePreview from './HtmlPagePreview';

import { Z_CLASS } from '../../overlays/constants';
import { useAccentSkinClass } from '../../contexts/AccentThemeContext';
export interface DocumentPreviewModalProps {
    html?: string;
    fileUrl?: string;
    title: string;
    onClose: () => void;
    onDownload?: () => void;
}

const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
    html,
    fileUrl,
    title,
    onClose,
    onDownload,
}) => {
    const containerRef = useRef<HTMLDivElement>(null);
    // The overlay renders via createPortal to document.body — OUTSIDE the
    // .app-container that carries the accent skin class. Without re-applying
    // it here the immersive viewer fell back to the corporate-green :root
    // register while the inline viewer wore the workspace accent (Vega/
    // Komplete blue, Atrium jade) — the same document viewer answered in
    // two different accents depending on the mode. Re-applying the resolved
    // skin class to the portal root keeps every active/selected state
    // (mode toggle, thumbnails ring, buttons, focus rings) in ONE palette.
    const skinClass = useAccentSkinClass();

    // Lock body scroll on mount, restore on unmount. Focus the container so
    // keyboard shortcuts work immediately without an extra click.
    useEffect(() => {
        const prevOverflow = document.body.style.overflow;
        const prevPaddingRight = document.body.style.paddingRight;
        document.body.style.overflow = 'hidden';
        // Prevent layout shift when scrollbar disappears
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        if (scrollbarWidth > 0) {
            document.body.style.paddingRight = `${scrollbarWidth}px`;
        }
        // Focus the container for keyboard nav
        const t = window.setTimeout(() => containerRef.current?.focus(), 50);

        return () => {
            document.body.style.overflow = prevOverflow;
            document.body.style.paddingRight = prevPaddingRight;
            window.clearTimeout(t);
        };
    }, []);

    return createPortal(
        <div
            data-document-preview-overlay
            className={`fixed inset-0 ${skinClass} ${Z_CLASS.modalPeak} flex flex-col bg-black/80 backdrop-blur-sm animate-in fade-in duration-200`}
            role="dialog"
            aria-modal="true"
            aria-label={title}
        >
            {/* NOTE (2026-12-01 immersive-bar cleanup): no floating close
                button here anymore — it sat on top of the viewer toolbar
                and overlapped the Print cluster (owner image_8ad74f). The
                ONE × exit now lives INSIDE the viewer's right toolbar,
                beside Print, matching the toolbar button styling exactly;
                Esc still exits from anywhere in the overlay. */}
            <div
                ref={containerRef}
                tabIndex={-1}
                className="flex-1 min-h-0 outline-none flex flex-col"
            >
                <div className="flex-1 min-h-0 p-3 sm:p-4">
                    {fileUrl ? (
                        <PdfViewer
                            fileUrl={fileUrl}
                            title={title}
                            isFullScreen
                            onClose={onClose}
                            onDownload={onDownload}
                        />
                    ) : (
                        <HtmlPagePreview
                            html={html || ''}
                            title={title}
                            isFullScreen
                            onRequestClose={onClose}
                        />
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default DocumentPreviewModal;
