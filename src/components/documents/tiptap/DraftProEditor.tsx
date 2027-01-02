/**
 * DraftPro 2.0 — Production-Grade Legal Word Processor
 * 
 * Features:
 *  - High-fidelity Ribbon Toolbar (Microsoft Word style)
 *  - TipTap editor with full extension suite (Tables, Images, Links, etc.)
 *  - Multi-page pagination (visual page breaks + sheet layout)
 *  - Letterhead support (Integrated HeaderRenderer)
 *  - In-app modals for all complex insertion tools
 *  - Responsive design with manual zooming/scaling for mobile
 *  - Auto-save and status indicators
 *  - Word/Character tracking
 */

import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
    useMemo,
} from 'react';
import { useEditor, EditorContent, Editor } from '@tiptap/react';
import { createPortal } from 'react-dom';

/** Owner brief 2026-12-29 §3.4: the build identity baked by vite.config.ts
 *  (`VITE_BUILD_SHA`), shown in the status bar so a deployed build can be
 *  matched to its commit (supports the D1 deployment check). */
const BUILD_SHA: string | undefined = (import.meta as any).env?.VITE_BUILD_SHA;
import { DOMSerializer } from 'prosemirror-model';
import { StarterKit } from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extension-placeholder';
import { TextAlign } from '@tiptap/extension-text-align';
import { Underline } from '@tiptap/extension-underline';
import { TextStyle } from '@tiptap/extension-text-style';
import { FontFamily } from '@tiptap/extension-font-family';
import { Color } from '@tiptap/extension-color';
import { Highlight } from '@tiptap/extension-highlight';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { CharacterCount } from '@tiptap/extension-character-count';
import { Image as TiptapImage } from '@tiptap/extension-image';
import { Link } from '@tiptap/extension-link';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import LegalPlaceholder, { resolveCategory } from './extensions/LegalPlaceholder';
import { PartyRow } from './extensions/PartyRow';
import { getPlaceholderDef, resolveAutoFill, PlaceholderCategory, PLACEHOLDER_REGISTRY } from '../../../constants/placeholderRegistry';
import { getAssistantName } from '../../../utils/assistantIdentity';
// Shared AI-draft HTML post-processing (fences, markdown bold, <br> pairs,
// empty-paragraph gaps, [PLACEHOLDER] → spans). One pipeline for the
// in-editor stream, the final pass, abort recovery AND ALOA's background
// packet drafting — previously four slightly-different inline copies, and
// none of them stripped the "weird gaps" (2026-09-24 user report).
import { cleanDraftHtml, finalizeDraftHtml } from '../../../utils/draftHtml';
import { guessDocumentProfile } from '../draftpro/documentProfiles';
import { safeGetHTML, isEditorLive } from '../../../utils/editorHtml';
import GenerationOverlay from './GenerationOverlay';
import { LegalPartiesGroup } from './extensions/LegalPartiesGroup';
import { PageBreak } from './extensions/PageBreak';
import LetterheadBlock from '../draftpro/extensions/LetterheadBlock';
import Citation from './extensions/Citation';
import { CitationRegistry } from '../../../utils/citationRegistry';
import { FontSize } from './extensions/FontSize';
import { LineHeight } from './extensions/LineHeight';
import { ParagraphSpacing } from './extensions/ParagraphSpacing';
import { exportHtmlToDocxBlob } from '../../../utils/docxExport';
import { runCourtProcessPreflight } from '../../../legal/preflight';
import { PAGE_CSS_PRINT, A4, A4_SHEET_PX, PAGE_MARGIN as PAGE_MARGIN_CONTRACT, PAGE_HEADER_RESERVE_PX, PAGE_FOOTER_RESERVE_PX, PAGE_SHEET_GAP_PX } from '../../../utils/pageFormat';
import { AutoPagination } from '../draftpro/extensions/AutoPagination';
import { buildPrintBody } from '../draftpro/print/buildPrintBody';
import { PartyCaptionPanel } from '../draftpro/components/PartyCaptionPanel';
import { FONTS, FONT_SIZES } from '../draftpro/constants';
import { DraftProRibbon } from '../draftpro/components/DraftProRibbon';
import { ToolbarGroup, ToolbarBtn } from '../draftpro/components/ToolbarPrimitives';
import { DocumentOutline } from '../draftpro/components/DocumentOutline';
import { TrackChanges, TrackInsert, TrackDelete, listTrackedChanges } from '../draftpro/review/tracking/TrackChanges';
import { Comments, CommentMark, CommentsStore, getThreads } from '../draftpro/review/comments/Comments';
import { SearchHighlight } from '../draftpro/review/search/SearchHighlight';
import { Footnote } from '../draftpro/footnotes/Footnote';
import { AloaProposalPanel, ALOA_MODE_LABEL, type AloaProposalMode } from '../draftpro/components/AloaProposalPanel';
import { newChangeAttrs } from '../draftpro/review/tracking/engine';
import { footnotesBlockHtml, footnotesFromHtml } from '../../../utils/docxFootnotes';
import { DocumentReviewPanel, type ReviewView } from '../draftpro/components/DocumentReviewPanel';
import { reviewDocument } from '../draftpro/review/prefinalisation';
import { letterheadToStaticHtml, letterheadBlockHtml, documentHasLetterhead, resolveFirmLetterheadConfig } from '../../../utils/letterhead';
import { uploadBlobToConvex } from '../../../utils/convexUpload';
import { useProduct, useSignerContext } from '../../../contexts/ProductContext';
import { useUI } from '../../../contexts/UIContext';
import { useDataState, useDataActions } from '../../../contexts/DataContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useConfirm } from '../../ui/ConfirmDialog';
import { useMutation, useAction } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { buildDraftProTask, describePipelineResult } from '../../../agent-system/client';
import { useAloa } from '../../../contexts/AloaProvider';
import { HeaderRenderer } from '../HeaderRenderer';
import { HeaderDesigner } from '../HeaderDesigner';
import PrintPreviewDrawer from './PrintPreviewDrawer';
import { HeaderConfiguration } from '../../../types';
import Tooltip from '../../Tooltip';
import { classifyAndCheckCitation } from '../../../utils/citationClassifier';
import {
    reconcileIssues,
    overrideIssue,
    markNotApplicable,
    reopenIssue,
    activeIssues,
    activeIssueCount,
    historyIssues,
    severityLabel,
    serializeIssues,
    deserializeIssues,
    type ReviewIssue,
    type IssueSeverity,
    type IssueFindingInput,
} from '../../../agent-system/issueLifecycle';
// ── VOICE → DRAFTPRO PIPELINE (owner spec 2026-11-19, §7 Phase 4) ──────────
import type { DraftBundle } from '../../../legal/drafting/types';
import { DOCUMENT_TYPE_LABELS } from '../../../legal/drafting/documentTypes';
import { astToHtml } from '../../../legal/drafting/astToHtml';
import { findPlaceholders, fillSlot, insertNumberedItem } from '../../../legal/drafting/assemble';
import { VoiceRecorder, recorderSupported } from '../../../services/voice/audioRecorder';
import { transcribeBatch, blobToBase64, draftVoiceEdit } from '../../../services/voice/voiceCaptureService';
import { convertBlobToWav } from '../../../utils/webmToWav';
import { BundleTabs, PlaceholderNav, CounselReviewBanner, VoiceEditPanel } from './BundleMode';
import { voiceEditRefusalReason } from '../../../legal/drafting/voiceEditGuards';
import { MicrophoneIcon } from '../../../constants';

// ─── Inline SVG Toolbar Icons (Heroicons 1.5px stroke — unified with constants.tsx) ───
const Sparkles: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" /></svg>;
const Bold: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3.744h-.753v8.25h7.125a4.125 4.125 0 000-8.25H6.75zm0 0H6v8.25h.75m0-8.25h.75M6.75 12H5.25v8.25H14a4.25 4.25 0 000-8.25H6.75zm0 0v8.25" /></svg>;
const Italic: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M10.5 5.25h3m-6 13.5h3m1.5-13.5l-3 13.5" /></svg>;
const UnderlineIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M7.5 6v6a4.5 4.5 0 009 0V6M5.25 19.5h13.5" /></svg>;
const AlignLeft: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h10.5M3.75 17.25h16.5" /></svg>;
const AlignCenter: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M6.75 12h10.5M3.75 17.25h16.5" /></svg>;
const AlignRight: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M9.75 12h10.5M3.75 17.25h16.5" /></svg>;
const AlignJustify: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5M3.75 17.25h16.5" /></svg>;
const List: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm0 5.25h.008v.008H3.75V12zm0 5.25h.008v.008H3.75v-.008z" /></svg>;
const ListOrdered: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M4.125 8.25h-.75m.75 0a.375.375 0 11-.75 0m.75 0h.75m-.75 4.5h-.75m.75 0a.375.375 0 11-.75 0m.75 0h.75" /></svg>;
const Indent: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h7.5m-7.5 5.25h16.5M10.5 9l3 3-3 3" /></svg>;
const Outdent: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h7.5m-7.5 5.25h16.5M13.5 9l-3 3 3 3" /></svg>;
const LinkIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" /></svg>;
const ImageIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>;
const TableIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 01-1.125-1.125m18.375 1.125a1.125 1.125 0 001.125-1.125M3.375 4.5h17.25m-17.25 0a1.125 1.125 0 00-1.125 1.125m18.375-1.125a1.125 1.125 0 011.125 1.125m-18.375 0v13.5m18.375-13.5v13.5" /></svg>;
const Plus: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>;
const Undo: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" /></svg>;
const Redo: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15 15l6-6m0 0l-6-6m6 6H9a6 6 0 000 12h3" /></svg>;
const Printer: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" /></svg>;
const Save: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>;
const Type: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 5h12M9 3v12M11 11L7 15M13 11l4 4m0-10h5m-2.5-2.5v5" /></svg>;
const Scissors: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path strokeLinecap="round" strokeLinejoin="round" d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12" /></svg>;
const Eraser: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9.75 9.75l4.5 4.5m0-4.5l-4.5 4.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
const Minus: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 12h-15" /></svg>;
const LineSpacingIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 4.5v15M6 19.5l-2.25-2.25M6 19.5l2.25-2.25M10.5 6h9M10.5 10.5h9M10.5 15h9M10.5 19.5h9" /></svg>;
const ArrowUpIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 19.5V5.25m0 0L6.75 10.5M12 5.25l5.25 5.25" /></svg>;
const ArrowDownIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v14.25m0 0l-5.25-5.25m5.25 5.25l5.25-5.25" /></svg>;
const ResetIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>;

/** Line-spacing presets applied to the CURRENT selection (never selectAll). */
const LINE_SPACING_PRESETS: Array<{ value: string; label: string }> = [
    { value: '1.0', label: 'Single' },
    { value: '1.15', label: '1.15' },
    { value: '1.5', label: '1.5' },
    { value: '2.0', label: 'Double' },
];
const Settings: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>;
const Maximize2: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" /></svg>;
const Minimize2: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25" /></svg>;
const ChevronDown: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" /></svg>;
const Wand: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9.53 16.122a3 3 0 00-5.78 1.128 2.25 2.25 0 01-2.4 2.245 4.5 4.5 0 008.4-2.245c0-.399-.078-.78-.22-1.128zm0 0a15.998 15.998 0 003.388-1.62m-5.043-.025a15.994 15.994 0 011.622-3.395m3.42 3.42a15.995 15.995 0 004.764-4.648l3.876-5.814a1.151 1.151 0 00-1.597-1.597L14.146 6.32a15.996 15.996 0 00-4.649 4.763m3.42 3.42a6.776 6.776 0 00-3.42-3.42" /></svg>;
const Shield: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 01-1.043 3.296 3.745 3.745 0 01-3.296 1.043A3.745 3.745 0 0112 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 01-3.296-1.043 3.745 3.745 0 01-1.043-3.296A3.745 3.745 0 013 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 011.043-3.296 3.746 3.746 0 013.296-1.043A3.746 3.746 0 0112 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 013.296 1.043 3.746 3.746 0 011.043 3.296A3.745 3.745 0 0121 12z" /></svg>;
const HashIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M5.25 8.25h15m-16.5 7.5h15m-1.8-13.5l-3.9 19.5m-2.1-19.5l-3.9 19.5" /></svg>;
const DownloadIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" /></svg>;
const Eye: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>;
const SubscriptIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 5.25L9.75 12l-6 6.75m9-13.5L12.75 12l6 6.75" /><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 18.75h-3v-1.5l1.5-1.5c.75-.75 1.5-1.125 1.5-1.875 0-.75-.375-1.125-1.125-1.125S17.25 13.5 17.25 14.25" strokeWidth={1.2} /></svg>;
const SuperscriptIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 5.25L9.75 12l-6 6.75m9-13.5L12.75 12l6 6.75" /><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 7.5h-3V6l1.5-1.5c.75-.75 1.5-1.125 1.5-1.875 0-.75-.375-1.125-1.125-1.125S17.25 2.25 17.25 3" strokeWidth={1.2} /></svg>;
const StrikethroughIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 12h16.5M6.75 6.75c0-1.257.933-2.25 2.25-2.25 1.257 0 2.25.933 2.25 2.25 0 1.257-.933 2.25-2.25 2.25M17.25 6.75c0-1.257-.933-2.25-2.25-2.25-1.257 0-2.25.933-2.25 2.25 0 1.257.933 2.25 2.25 2.25M6.75 17.25c0 1.257.933 2.25 2.25 2.25 1.257 0 2.25-.933 2.25-2.25 0-1.257-.933-2.25-2.25-2.25M17.25 17.25c0 1.257-.933 2.25-2.25 2.25-1.257 0-2.25-.933-2.25-2.25 0-1.257.933-2.25 2.25-2.25" /></svg>;
const PageBreakIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><rect x="3" y="3" width="18" height="18" rx="2" strokeWidth={1.2} /><line x1="3" y1="12" x2="21" y2="12" strokeDasharray="3 3" /><path strokeLinecap="round" strokeLinejoin="round" d="M8 9l-2 3 2 3M16 9l2 3-2 3" /></svg>;

// Document Header icon — a page with a highlighted top section (represents
// letterhead / page header, NOT a settings gear)
const DocumentHeaderIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-4.5a2.25 2.25 0 00-2.25-2.25H6.75A2.25 2.25 0 004.5 9.75v4.5m15 0v3a2.25 2.25 0 01-2.25 2.25H6.75A2.25 2.25 0 014.5 17.25v-3m15 0H4.5" /><rect x="6.5" y="6" width="11" height="3.5" rx="0.5" fill="currentColor" fillOpacity="0.18" stroke="none" /><path strokeLinecap="round" strokeLinejoin="round" d="M8 16h8M8 18.5h5" strokeWidth={1} /></svg>;

// New Document icon — a clean blank page with a folded corner (standard
// "new document" affordance, like Word/Google Docs)
const KeyboardIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><rect x="3" y="6" width="18" height="12" rx="2" strokeWidth={1.2} /><path strokeLinecap="round" strokeLinejoin="round" d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" /></svg>;
const NewDocumentIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 2h8l6 6v12a2 2 0 01-2 2H6a2 2 0 01-2-2V4a2 2 0 012-2z" /><path strokeLinecap="round" strokeLinejoin="round" d="M14 2v6h6" /><line x1="8" y1="13" x2="16" y2="13" strokeWidth={1} /><line x1="8" y1="17" x2="13" y2="17" strokeWidth={1} /></svg>;

// Redraft / AI Sparkle icon — stands out as an AI feature
const RedraftIcon: React.FC<{className?:string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M15.5 3.5L9 9l-3-1.5L3 10.5l3 1.5L9 18l6.5-6.5L21 9l-3-1.5L15.5 3.5z" /><path strokeLinecap="round" strokeLinejoin="round" d="M9 9l6.5 6.5" strokeWidth={1.2} /><circle cx="18" cy="6" r="1.5" fill="currentColor" stroke="none" /></svg>;



// ─── A4 Page Dimensions at 96 dpi — DERIVED from the shared layout contract
// (utils/pageFormat.ts, V-DOC-11 + rebuild Phase 3). Never redefine page
// geometry locally: canvas, print preview, PDF and DOCX all derive from the
// same contract. The canvas margin is now the true 25 mm (≈94 px) instead
// of the old 96 px (1 inch) — the canvas/print mismatch is gone. ───────────
const PAGE_WIDTH_PX = A4_SHEET_PX.width;                    // 794  (210 mm)
const PAGE_HEIGHT_PX = A4_SHEET_PX.height;                  // 1123 (297 mm)
const PAGE_MARGIN_PX = Math.round(PAGE_MARGIN_CONTRACT.px); // 94   (25 mm @ 96 dpi)
// The painted sheet is 794 px wide (A4 rounded); print uses the exact A4
// content width (160 mm ≈ 604.72 px). Derive the editor padding so the screen
// text column is exactly as wide as the print column — line breaks then land
// on the same words on both surfaces.
const PAGE_CONTENT_WIDTH_PX = (A4.widthMm - 2 * PAGE_MARGIN_CONTRACT.mm) / 25.4 * 96;
const PAGE_CONTENT_PADDING_PX = (PAGE_WIDTH_PX - PAGE_CONTENT_WIDTH_PX) / 2;
const PAGE_GAP_PX = PAGE_SHEET_GAP_PX;                      // 40   gap between sheets
const HEADER_HEIGHT_PX = PAGE_HEADER_RESERVE_PX;             // 80   letterhead reserve
const FOOTER_HEIGHT_PX = PAGE_FOOTER_RESERVE_PX;             // 40   page-number reserve
// Usable body height per page (content area between header and footer)
const USABLE_CONTENT_HEIGHT = PAGE_HEIGHT_PX - (PAGE_MARGIN_PX * 2) - HEADER_HEIGHT_PX - FOOTER_HEIGHT_PX;

/** R80 (owner, 2026-11-22 — "the typing of the words should be shifted
 * upwards; there's so much of a gap at the top of that page"): a
 * letterhead band only exists when something is actually configured
 * (the same honesty rule as letterheadToStaticHtml — nothing configured
 * → nothing rendered, no fake empty header band eating the top of the
 * first page). */
const hasLetterheadContent = (config?: import('../../../types').HeaderConfiguration | null): boolean =>
    !!config && (
        !!(config.logo && config.logo.url) ||
        !!(config.firmName && typeof config.firmName.text === 'string' && config.firmName.text.trim() !== '') ||
        !!(config.address && typeof config.address.text === 'string' && config.address.text.trim() !== '')
    );

// ─── Clipboard HTML Cleaner ──────────────────────────────────────────────────
// Strips background colours, dark-mode artifacts, and DraftPro-specific
// attributes from copied HTML so that pasting into Word / Google Docs
// produces clean text with bold / italic / underline preserved and
// NO dark-rectangle background.
const CLEAN_PRESERVE_STYLES = new Set([
    'font-weight', 'font-style', 'font-family', 'font-size',
    'text-decoration', 'text-decoration-line', 'text-align',
    'text-indent', 'line-height', 'list-style-type',
    'margin-left', 'margin-right', 'text-transform',
]);

function cleanForClipboard(html: string): string {
    const doc = new DOMParser().parseFromString(html, 'text/html');

    // 1. Convert DraftPro placeholder / context atoms to readable plain text
    doc.querySelectorAll('span[data-type="legal-placeholder"]').forEach(el => {
        const label = el.getAttribute('data-label') || 'PLACEHOLDER';
        el.replaceWith(doc.createTextNode(`[${label}]`));
    });
    doc.querySelectorAll('span[data-type="legal-context"]').forEach(el => {
        const label = el.getAttribute('data-label') || '';
        el.replaceWith(doc.createTextNode(label));
    });

    // 2. Walk every element — strip classes, data-attrs, and non-essential styles
    doc.body.querySelectorAll('*').forEach(el => {
        // Remove Tailwind class attrs (meaningless outside the app)
        el.removeAttribute('class');

        // Remove DraftPro data-* attributes
        Array.from(el.attributes).forEach(attr => {
            if (attr.name.startsWith('data-')) el.removeAttribute(attr.name);
        });

        // Keep only formatting styles; drop background-color, background, color: white, etc.
        if (el.hasAttribute('style')) {
            const raw = el.getAttribute('style') || '';
            const kept: string[] = [];

            raw.split(';').forEach(decl => {
                const trimmed = decl.trim();
                if (!trimmed) return;
                const colonIdx = trimmed.indexOf(':');
                if (colonIdx === -1) return;
                const prop = trimmed.substring(0, colonIdx).trim().toLowerCase();
                const val   = trimmed.substring(colonIdx + 1).trim().toLowerCase();

                // Always drop background and background-color
                if (prop === 'background' || prop === 'background-color') return;

                // Drop colour styles that would be invisible on a white page
                if (prop === 'color') {
                    const invisible = ['#fff', '#ffffff', 'white', 'rgb(255, 255, 255)', 'rgba(255,255,255'];
                    if (invisible.some(c => val.includes(c))) return;
                }

                if (CLEAN_PRESERVE_STYLES.has(prop)) kept.push(trimmed);
            });

            if (kept.length > 0) {
                el.setAttribute('style', kept.join('; ') + ';');
            } else {
                el.removeAttribute('style');
            }
        }
    });

    // 3. Remove empty <span> wrappers left after attribute stripping
    doc.body.querySelectorAll('span').forEach(el => {
        if (!el.attributes.length && !el.children.length && el.textContent === '') {
            el.remove();
        }
    });

    return doc.body.innerHTML;
}

const COLORS = [
    '#000000', '#374151', '#6B7280', '#D1D5DB', '#EF4444', '#F97316',
    '#F59E0B', '#10B981', '#3B82F6', '#6366F1', '#8B5CF6', '#EC4899'
];

const HIGHLIGHTS = [
    '#FEF08A', '#BBF7D0', '#BAE6FD', '#FBCFE8', '#FED7AA', '#E9D5FF', '#F1F5F9'
];

// ─── Shared toolbar primitives ───────────────────────────────────────────────
// ToolbarGroup/ToolbarBtn now live in draftpro/components/ToolbarPrimitives
// (shared with the rebuilt tabbed ribbon) — imported below.

// ─── Auto Pagination ────────────────────────────────────────────────────────
// The pagination extension now lives in draftpro/extensions/AutoPagination.ts
// (rebuild Phase 1 extraction) with its rules in the pure, testable
// draftpro/pagination/flow.ts (Phase 3: keep-with-next for headings,
// keep-together for the jurat, explicit page breaks respected on canvas).
// All page geometry derives from utils/pageFormat.ts — no local constants.

// ─── Main Editor Component ───────────────────────────────────────────────────

import * as aiService from '../../../services/aiService';
import { installBeforeUnloadGuard, shouldBlockNavigation, openInNewTab, buildRouteUrlWithHashContext } from '../../../utils/tabNavigation';
import { hasWorkspaceTabHost, setWorkspaceTabDirty, isWorkspaceTabDirty, notifyWorkspaceTabSaved, WORKSPACE_TAB_SAVE_REQUEST_EVENT } from '../../../workspace/workspaceTabHost';
import { loadDraftTabUiState, saveDraftTabUiState } from '../../../utils/draftTabUiState';
import { toggleEditorFullscreen, useEditorFullscreen } from '../../../workspace/editorFullscreen';
import { Button, Textarea } from '../../ui';
import { Menu } from '../../ui/Menu';

import { Z_CLASS } from '../../../overlays/constants';
export interface DraftProEditorProps {
    initialContent?: string;
    /** The original prompt used to generate (or last redraft of) this document.
     *  Always passed by WordProcessor so the Redraft button has access even when
     *  auto-drafting is disabled. */
    draftPrompt?: string;
    /** Structured DraftPro document type from ALOA's start_drafting tool
     *  (owner brief 2026-12-29 §1.1). Valid values win over alias resolution. */
    draftDocumentType?: string;
    /** VEGA multi-document tabs (2026-12-27): the draft session key this
     *  editor is editing. Gives each document tab its own dirty/save/close
     *  identity instead of the shared `draftpro:root` tab key. */
    draftSessionKey?: string;
    /** When false, opening the editor will NOT auto-start drafting even if
     *  draftPrompt is set. Used when reopening a persisted draft. */
    autoStartDrafting?: boolean;
    onSave?: (html: string, ctl?: SaveControl) => void;
    title?: string;
    onTitleChange?: (title: string) => void;
    onContentChange?: (html: string) => void;
    disableAloaAutoOpen?: boolean;
    onBack?: () => void;
    /** 2026-09-23 UX fix — dedicated close affordance. In a dedicated
     *  DraftPro tab this closes the browser tab; in-place it mirrors
     *  onBack. Wired through the dirty-state guard either way. */
    onClose?: () => void;
    /** 2026-09-23 UX fix — "file it and get out": triggers the vault save
     *  flow; WordProcessor closes the editor when that flow completes. */
    onSaveAndClose?: (html: string, ctl?: SaveControl) => void;
    linkedMatterId?: string;
    /** Citations from ALOA research mode. When present, the editor
     *  displays a Sources panel and passes the citations to the drafting
     *  AI so it can cite them inline. */
    citations?: { citations: any[] };
    /** 2026-09-23 phantom-document fix — true when the incoming draft
     *  prompt carried no substantive instruction (greeting/empty), so
     *  auto-drafting was suppressed and a hint should be shown. */
    promptWasTrivial?: boolean;
    /** VOICE → DRAFTPRO PIPELINE (owner spec 2026-11-19, §7): the assembled
     *  bundle behind this draft — enables bundle document tabs, placeholder
     *  navigation, the non-printing counsel-review banner, AST-first exports
     *  and Edit Selection by Voice. Free-form drafts simply omit it. */
    draftBundle?: DraftBundle | null;
}

/**
 * SaveControl (V4, V-DOC-4): the reliable-commit protocol.
 *
 * The pre-V4 save flow opened a dialog and IMMEDIATELY declared success
 * ("Document saved successfully" + isSaved=true) while nothing had been
 * persisted — cancelling the dialog or a failed commit left the user with
 * a false "saved" state and, in WordProcessor, a cleared draft session.
 *
 * onSave now optionally receives a control object. The host (WordProcessor)
 * resolves it when the document save actually COMMITS or is CANCELLED, so
 * the editor only ever reports saved after persistence is confirmed.
 */
export interface SaveControl {
    onCommitted?: () => void;
    onCancelled?: () => void;
}

export type DocumentEditorProps = DraftProEditorProps;

/** Severity-class chip colouring for the issue lifecycle card — the six
 *  classes stay visually distinguishable at a glance (owner spec). */
const severityChipClass = (severity: IssueSeverity): string => {
    switch (severity) {
        case 'legal_procedural_blocker':
            return 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300';
        case 'unsupported_authority':
            return 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300';
        case 'missing_fact':
            return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300';
        case 'drafting_defect':
            return 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300';
        case 'stylistic_suggestion':
            return 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300';
        default:
            return 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400';
    }
};

export const DraftProEditor: React.FC<DraftProEditorProps> = ({
    initialContent,
    draftPrompt,
    draftDocumentType,
    draftSessionKey,
    autoStartDrafting = true,
    onSave,
    title,
    onTitleChange,
    onContentChange,
    onBack,
    onClose,
    onSaveAndClose,
    linkedMatterId,
    citations,
    /* promptWasTrivial stays part of the host contract (WordProcessor keeps
       passing it) but DraftPro no longer renders a banner from it — owner
       decision 2026-12-20: a blank open is a normal, clean editor state.
       The LOAD-BEARING trivial-prompt SUPPRESSION GUARD lives upstream in
       WordProcessor (shouldSuppress → disableAutoDraft) and is untouched. */
    draftBundle,
}) => {
    const { addToast, navigateTo } = useUI();
    const { confirm: confirmDialog, ConfirmDialog: ConfirmDialogEl } = useConfirm();
    const { appState } = useDataState();
    const { handleUpdateFirmDetails, addItem, handleAddDocumentAndAnalyze } = useDataActions();
    const { currentUser, bearerToken } = useAuth();
    const { isProperty, isUnified } = useProduct();
    const signerContext = useSignerContext();
    const { openWithContext, openPanel } = useAloa();
    const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);
    // DRAFTPRO → SHARED SEVEN-STAGE PIPELINE (2026-12-17 integration): in-editor
    // drafting and Redraft submit through the SAME server pipeline the agent
    // system uses (classification → knowledge retrieval → planning → AST
    // blueprint / free-prose generation → quality review → finalisation), with
    // the execution recorded in the agentExecutions ledger. No second engine.
    const runDraftingPipelineAction = useAction(api.agentExecution.runDraftingPipeline);
    // VOICE → DRAFTPRO (spec §7.3): the generic updateItem mutation, used for
    // the Save-to-matter offer when a suit-number placeholder is filled.
    const updateMatterMutation = useMutation(api.myFunctions.updateItem);

    // ─── New-tab detection ──────────────────────────────────────────────
    // DraftPro can be opened in two ways:
    //   1. In a NEW browser tab via window.open() (from ALOA "start drafting"
    //      or from the DocumentList). In this case the parent app shell is
    //      still open in another tab, so the user doesn't need a Back button
    //      — closing the tab returns them to the app.
    //   2. In the SAME tab via in-app navigation (mobile, or desktop when
    //      pop-ups are blocked). Here the user DOES need a Back button to
    //      return to the app shell, because there's no other tab to fall
    //      back to.
    //
    // Detection signals:
    //   - URL contains ?draftKey= (always set when opened via draftTabs)
    //   - window.opener is non-null (set by window.open() in same-origin)
    //   - window.name starts with "draftpro-" (set by registerDraftTab)
    //
    // We compute this ONCE on mount — it doesn't change during the lifetime
    // of the component.
    const isInNewTab = useMemo(() => {
        if (typeof window === 'undefined') return false;
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const hasDraftKey = !!urlParams.get('draftKey');
            if (!hasDraftKey) return false; // in-app navigation, no draftKey
            // window.opener is null when the tab wasn't opened via window.open
            // (e.g. popup was blocked and we fell back to window.location.href).
            // It's also null on refresh, but a refresh preserves window.name,
            // so we check both signals.
            const hasOpener = window.opener !== null && window.opener !== undefined;
            const hasDraftTabName = !!(window.name && window.name.startsWith('draftpro-'));
            return hasOpener || hasDraftTabName;
        } catch {
            return false;
        }
    }, []);

    // ─── VOICE → DRAFTPRO PIPELINE (owner spec 2026-11-19, §7 Phase 4) ──────
    // The bundle behind this draft: one document per tab (dependency order),
    // placeholder navigation, the NON-PRINTING counsel-review banner, and
    // AST-first exports. htmlByDoc holds each document's current rendered
    // state — seeded from the AST (the single renderer, astToHtml) and then
    // carrying accepted placeholder fills and voice edits.
    const bundle = draftBundle || null;
    const bundleRef = useRef<DraftBundle | null>(null);
    const [bundleDocIndex, setBundleDocIndex] = useState(0);
    const [bundleHtml, setBundleHtml] = useState<string[]>([]);
    const [noticePeriodConflict, setNoticePeriodConflict] = useState(false);

    useEffect(() => {
        if (!draftBundle) { bundleRef.current = null; setBundleHtml([]); setNoticePeriodConflict(false); return; }
        bundleRef.current = draftBundle;
        setBundleHtml(draftBundle.documents.map((d) => astToHtml(d)));
        setBundleDocIndex(0);
        // The conflict flag rides on the first document's metadata via the
        // generation service; conservatively default to false here.
        setNoticePeriodConflict(false);
    }, [draftBundle]);

    /** Per-document placeholder counts for the tabs (current rendered state). */
    const bundleTabs = React.useMemo(() => {
        if (!bundle) return [];
        return bundle.documents.map((d, i) => ({
            id: d.id,
            label: DOCUMENT_TYPE_LABELS[d.documentType] || d.documentType,
            placeholderCount: (bundleHtml[i] || '').split('data-type="legal-placeholder"').length - 1,
        }));
    }, [bundle, bundleHtml]);

    /** Switch bundle tabs: persist the outgoing document's HTML first. */
    const switchBundleDoc = (index: number) => {
        if (!editor || !bundle || index === bundleDocIndex || index < 0 || index >= bundle.documents.length) return;
        setBundleHtml((prev) => {
            if (!prev.length) return prev;
            const next = [...prev];
            next[bundleDocIndex] = safeGetHTML(editor);
            return next;
        });
        setBundleDocIndex(index);
        editor.commands.setContent(bundleHtml[index] || astToHtml(bundle.documents[index]));
    };

    /** Placeholder navigation (spec §7.3): jump to the next/previous pill
     *  and open the targeted fill modal. Alt+N / Alt+P are the shortcuts.
     *  (Declared after the editor — see below.) */

    /** AST-side fill sync (spec §7.3): after the modal fills pills, update
     *  the bundle AST so programmatic state stays authoritative, and offer
     *  Save-to-profile for matter/firm fields. */
    const syncBundleFills = (values: Record<string, string>) => {
        const b = bundleRef.current;
        if (!b || !editor) return;
        let updated = b;
        const refs = findPlaceholders(b);
        for (const [label, value] of Object.entries(values)) {
            if (!value?.trim()) continue;
            const ref = refs.find((r) => r.label === label);
            if (!ref) continue;
            updated = fillSlot(updated, ref.documentIndex, ref.slotKey, value, 'manual');
        }
        bundleRef.current = updated;
        setDraftBundleState(updated);
        // Save-to-profile offer: suit number + firm contact fields.
        const suitValue = Object.entries(values).find(([l]) => /^SUIT NO/i.test(l))?.[1];
        if (suitValue?.trim() && linkedMatterId) {
            confirmDialog({
                title: 'Save to the matter record?',
                message: `Update the linked matter's suit number to “${suitValue.trim()}”?`,
                confirmLabel: 'Save to matter',
                cancelLabel: 'Not now',
            }).then((ok) => {
                if (ok) void updateLinkedMatterSuitNumber(suitValue.trim());
            }).catch(() => undefined);
        }
    };

    /** Save-to-matter (spec §7.3): updates the linked matter's suit number
     *  through the generic updateItem mutation (same surface DataContext
     *  uses), with the session bearer gate it already enforces. */
    const updateLinkedMatterSuitNumber = async (suitNumber: string) => {
        try {
            await updateMatterMutation({
                table: "matters",
                id: linkedMatterId!,
                data: { suitNumber, updatedAt: new Date().toISOString() },
            });
            addToast('Suit number saved to the matter record.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not update the matter record.', { type: 'error' });
        }
    };

    // The AST state mirror for re-renders (kept in sync by syncBundleFills).
    const [draftBundleState, setDraftBundleState] = useState<DraftBundle | null>(null);
    useEffect(() => { setDraftBundleState(draftBundle || null); }, [draftBundle]);

    /** EXPORT PRECEDENCE (spec §7.2): DOCX and PDF render the AST — when a
     *  bundle is active, exports join every document's current rendered
     *  state (AST-rendered + accepted edits) with page breaks; the live
     *  editor HTML of the ACTIVE document is captured first so the latest
     *  keystrokes are included. */
    const bundleExportHtml = (): string | null => {
        if (!bundleRef.current || !editor) return null;
        const parts = [...(bundleHtml.length ? bundleHtml : bundleRef.current.documents.map((d) => astToHtml(d)))];
        parts[bundleDocIndex] = safeGetHTML(editor);
        return parts.filter(Boolean).join('<div class="page-break" data-type="page-break"></div>');
    };

    // ─── EDIT SELECTION BY VOICE (owner spec §7.4) ───────────────────────────
    const [voiceEditState, setVoiceEditState] = useState<'idle' | 'recording' | 'reviewing' | 'applying'>('idle');
    const [voiceEditProposal, setVoiceEditProposal] = useState<{ instruction: string; before: string; after: string } | null>(null);
    const [voiceEditIntent, setVoiceEditIntent] = useState<'add' | 'delete' | 'rewrite'>('rewrite');
    const voiceRecorderRef = useRef<VoiceRecorder | null>(null);
    const voiceSegmentsRef = useRef<Blob[]>([]);
    const voiceSelectionRef = useRef<{ from: number; to: number; text: string } | null>(null);

    /** Structural guard (AC4.4): court furniture (aligned caption/case-number/
     *  signature lines) and hydrated record data are never voice-editable.
     *  The refusal rules live in voiceEditGuards.ts (pure, unit-tested). */
    const voiceEditGuarded = (from: number, to: number, text: string): string | null => {
        const alignments: Array<string | undefined> = [];
        editor?.state.doc.nodesBetween(from, to, (node) => {
            alignments.push((node.attrs as any)?.textAlign);
        });
        return voiceEditRefusalReason({ selectedText: text, instruction: '', alignments });
    };

    const startVoiceEdit = async () => {
        if (!editor) return;
        if (voiceEditState === 'recording') { void stopVoiceEdit(); return; }
        const { from, to } = editor.state.selection;
        const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
        if (!selectedText) { addToast('Select the passage you want to edit first.', { type: 'info' }); return; }
        const guard = voiceEditGuarded(from, to, selectedText);
        if (guard) { addToast(guard, { type: 'error' }); return; }
        if (!recorderSupported()) { addToast('Voice edit needs a microphone-enabled browser.', { type: 'error' }); return; }
        voiceSelectionRef.current = { from, to, text: selectedText };
        voiceSegmentsRef.current = [];
        try {
            const rec = new VoiceRecorder({ onSegment: (seg) => { voiceSegmentsRef.current.push(seg.blob); } });
            voiceRecorderRef.current = rec;
            await rec.start();
            setVoiceEditState('recording');
        } catch (err: any) {
            addToast(err?.userMessage || err?.message || 'Could not start recording.', { type: 'error' });
        }
    };

    const stopVoiceEdit = async () => {
        const rec = voiceRecorderRef.current;
        if (!rec) return;
        setVoiceEditState('applying');
        try {
            await rec.stop();
            rec.destroy();
            voiceRecorderRef.current = null;
            const segs = voiceSegmentsRef.current;
            if (segs.length === 0) { setVoiceEditState('idle'); addToast('Nothing was recorded — try again.', { type: 'info' }); return; }
            const wav = await convertBlobToWav(segs[segs.length - 1]);
            const audioBase64 = await blobToBase64(wav);
            const { text: instruction } = await transcribeBatch({ audioBase64 });
            if (!instruction.trim()) { setVoiceEditState('idle'); addToast('Could not hear the instruction — try again.', { type: 'info' }); return; }
            const sel = voiceSelectionRef.current!;
            // AC4.4: instructions targeting the suit/case number are refused
            // (deterministic rules in voiceEditGuards.ts).
            const refusal = voiceEditRefusalReason({
                selectedText: sel.text,
                instruction,
                alignments: [],
            });
            if (refusal) {
                setVoiceEditState('idle');
                addToast(refusal, { type: 'error' });
                return;
            }
            const surrounding = editor!.state.doc.textBetween(
                Math.max(0, sel.from - 400),
                Math.min(editor!.state.doc.content.size, sel.to + 400),
                ' '
            );
            const result = await draftVoiceEdit({
                selectedText: sel.text,
                instruction,
                documentType: bundleRef.current?.documents[bundleDocIndex]?.documentType,
                surroundingText: surrounding,
            });
            if (result.intent === 'rewrite' && result.text.trim() === sel.text.trim()) {
                setVoiceEditState('idle');
                addToast('The instruction did not change the passage — try rephrasing.', { type: 'info' });
                return;
            }
            setVoiceEditIntent(result.intent);
            setVoiceEditProposal({
                instruction: instruction.trim().slice(0, 160),
                before: sel.text,
                after: result.intent === 'delete' ? '' : result.text,
            });
            setVoiceEditState('reviewing');
        } catch (err: any) {
            setVoiceEditState('idle');
            addToast(err?.userMessage || err?.message || 'Voice edit failed.', { type: 'error' });
        }
    };

    const acceptVoiceEdit = () => {
        const p = voiceEditProposal;
        const sel = voiceSelectionRef.current;
        if (!p || !sel || !editor) return;
        setVoiceEditState('applying');
        try {
            if (voiceEditIntent === 'delete') {
                editor.chain().focus().deleteRange({ from: sel.from, to: sel.to }).run();
            } else if (voiceEditIntent === 'add') {
                // AC4.3: exactly one new numbered relief/item, inserted as a
                // SIBLING list item when the selection is inside a list —
                // every other block stays byte-identical.
                const $to = editor.state.doc.resolve(sel.to);
                if ($to.parent.type.name === 'listItem') {
                    const itemEnd = $to.after($to.depth);
                    editor.chain().focus().insertContentAt(itemEnd, {
                        type: 'listItem',
                        content: [{ type: 'paragraph', content: p.after ? [{ type: 'text', text: p.after }] : [] }],
                    }).run();
                } else {
                    editor.chain().focus().insertContentAt(sel.to, {
                        type: 'paragraph',
                        content: p.after ? [{ type: 'text', text: p.after }] : [],
                    }).run();
                }
            } else {
                editor.chain().focus().insertContentAt({ from: sel.from, to: sel.to }, p.after).run();
            }
            addToast('Passage updated. Ctrl/Cmd+Z undoes it.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not apply the edit.', { type: 'error' });
        } finally {
            setVoiceEditProposal(null);
            setVoiceEditState('idle');
            voiceSelectionRef.current = null;
        }
    };

    const rejectVoiceEdit = () => { setVoiceEditProposal(null); setVoiceEditState('idle'); voiceSelectionRef.current = null; };
    const retryVoiceEdit = async () => { setVoiceEditProposal(null); setVoiceEditState('idle'); await startVoiceEdit(); };

    // ─── ALOA contextual editing — CONTROLLED application (rebuild Phase 6 §14) ──
    // ALOA works on the SELECTED passage with surrounding context. Its output is
    // a proposal the lawyer applies explicitly (Replace · Insert below · Copy ·
    // Reject · Retry) — never a silent overwrite. With Track Changes on, a
    // replacement is recorded as a real revision (new text inserted, old text
    // struck). Refusal rules for protected passages reuse voiceEditGuards.
    const [aloaProposal, setAloaProposal] = useState<{ mode: AloaProposalMode; before: string; after: string } | null>(null);
    const [aloaBusyMode, setAloaBusyMode] = useState<AloaProposalMode | null>(null);
    const aloaSelectionRef = useRef<{ from: number; to: number; text: string; mode: AloaProposalMode } | null>(null);
    const aloaAbortRef = useRef<AbortController | null>(null);

    const runAloaOnSelection = async (mode: AloaProposalMode) => {
        if (!editor || aloaBusyMode) return;
        const { from, to } = editor.state.selection;
        if (from === to) { addToast('Select the passage first — ALOA edits only what you select.', { type: 'info' }); return; }
        const selectedText = editor.state.doc.textBetween(from, to, ' ');
        const refusal = voiceEditGuarded(from, to, selectedText);
        if (refusal) { addToast(refusal, { type: 'error' }); return; }
        const contextBefore = editor.state.doc.textBetween(Math.max(0, from - 600), from, ' ').slice(-600);
        const contextAfter = editor.state.doc.textBetween(to, Math.min(editor.state.doc.content.size, to + 400), ' ');
        const instructions: Record<AloaProposalMode, string> = {
            improve: 'Improve the selected passage: clearer, more precise legal prose. Preserve every placeholder written in [BRACKETS], every number, date, name and citation exactly. Do not add facts, authorities or citations that are not in the selected text.',
            expand: 'Expand the selected passage into fuller legal prose. Preserve every [BRACKETED] placeholder, number, date and name exactly. Do not invent facts, statutes, cases or citations.',
            summarise: 'Summarise the selected passage concisely without losing any operative term, number, date or [BRACKETED] placeholder.',
            explain: 'Explain in plain language what the selected passage means for a client. Do not rewrite it.',
        };
        const prompt = [
            instructions[mode],
            '',
            `Return ONLY the ${mode === 'explain' ? 'explanation' : 'replacement text'} — no preamble, no headings, no quotation marks, no commentary.`,
            '',
            'Context before the passage (do not rewrite):',
            contextBefore,
            '',
            'Selected passage:',
            selectedText,
            '',
            'Context after the passage (do not rewrite):',
            contextAfter,
        ].join('\n');
        aloaSelectionRef.current = { from, to, text: selectedText, mode };
        setAloaProposal(null);
        setAloaBusyMode(mode);
        const controller = new AbortController();
        aloaAbortRef.current = controller;
        let buffer = '';
        try {
            await aiService.streamDraft(
                [{ role: 'user', content: prompt }],
                { appState, currentUser: currentUser!, signerContext },
                (chunk) => { buffer += chunk; },
                controller.signal,
            );
            const after = buffer.trim().replace(/^["“]|["”]$/g, '').trim();
            if (!after) {
                addToast('ALOA returned no suggestion — try Retry.', { type: 'info' });
            } else if (mode !== 'explain' && after === selectedText.trim()) {
                addToast('ALOA suggests no change to this passage.', { type: 'info' });
            } else {
                setAloaProposal({ mode, before: selectedText, after });
            }
        } catch (err: any) {
            if (err?.name !== 'AbortError') addToast(err?.message || 'ALOA could not process the selection.', { type: 'error' });
        } finally {
            setAloaBusyMode(null);
            aloaAbortRef.current = null;
        }
    };

    /** Apply a replacement; with tracking on, record it as a revision. */
    const applyAloaReplace = () => {
        const p = aloaProposal;
        const sel = aloaSelectionRef.current;
        if (!p || !sel || !editor) return;
        const trackingOn = !!(editor.storage.trackChanges as any)?.enabled;
        try {
            if (trackingOn) {
                const now = Date.now();
                const insAttrs = newChangeAttrs(currentUser?.name || 'DraftPro', now, 1);
                const delAttrs = newChangeAttrs(currentUser?.name || 'DraftPro', now, 2);
                const schema = editor.schema as any;
                const tr = editor.state.tr;
                // Old text stays, struck; new text precedes it — exactly as Word records a replacement.
                tr.insertText(p.after, sel.from, sel.from);
                tr.addMark(sel.from, sel.from + p.after.length, schema.marks.trackInsert.create(insAttrs));
                tr.addMark(sel.from + p.after.length, sel.to + p.after.length, schema.marks.trackDelete.create(delAttrs));
                tr.setMeta('draftpro:trackSkip', true);
                editor.view.dispatch(tr);
            } else {
                editor.chain().focus().insertContentAt({ from: sel.from, to: sel.to }, p.after).run();
            }
            addToast(trackingOn ? 'Suggestion applied as a tracked change.' : 'Passage updated. Ctrl/Cmd+Z undoes it.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not apply the suggestion.', { type: 'error' });
        } finally {
            setAloaProposal(null);
            aloaSelectionRef.current = null;
        }
    };

    const applyAloaInsertBelow = () => {
        const p = aloaProposal;
        const sel = aloaSelectionRef.current;
        if (!p || !sel || !editor) return;
        try {
            editor.chain().focus().insertContentAt(sel.to, { type: 'paragraph', content: [{ type: 'text', text: p.after }] }).run();
            addToast('Suggestion inserted below the passage.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not insert the suggestion.', { type: 'error' });
        } finally {
            setAloaProposal(null);
            aloaSelectionRef.current = null;
        }
    };

    const rejectAloaProposal = () => {
        aloaAbortRef.current?.abort();
        setAloaProposal(null);
        setAloaBusyMode(null);
        aloaSelectionRef.current = null;
    };
    const retryAloaProposal = () => {
        const mode = aloaSelectionRef.current?.mode;
        setAloaProposal(null);
        if (mode) void runAloaOnSelection(mode);
    };


    // Cleanup the recorder on unmount.
    useEffect(() => () => { try { voiceRecorderRef.current?.destroy(); } catch { /* recorder already gone */ } }, []);

    // States
    // Number of explicit pageBreak nodes currently in the document
    const [pageBreakCount, setPageBreakCount] = useState(0);
    // ─── MULTI-TAB UI STATE (2026-12-27) ─────────────────────────────
    // Each document tab owns its view preferences. A keyed editor instance
    // remounts on tab switch, so zoom/focus/outline are seeded from the
    // per-tab store, and the scroll/cursor state is restored after the
    // content lays out (effect below). Content itself persists per draftKey
    // in the draft-session store — switching tabs never loses edits.
    const tabUiKey = draftSessionKey ? `draftpro:${draftSessionKey}` : 'draftpro:root';
    const savedTabUi = useMemo(() => loadDraftTabUiState(tabUiKey), [tabUiKey]);
    // FULL-SCREEN (reactive): the shell hides the outer chrome when true.
    const editorFullscreenActive = useEditorFullscreen();
    const [zoom, setZoom] = useState(savedTabUi?.zoom ?? 1);
    const [focusMode, setFocusMode] = useState(savedTabUi?.focusMode ?? false);
    // ─── Rebuilt workspace UI (rebuild Phase 2) ──────────────────────────
    // The tabbed ribbon + outline are the NEW DraftPro workspace; the old
    // single-strip toolbar stays one toggle away as "Classic Toolbar" for
    // the whole rebuild (same reversibility rule as the Classic Workspace
    // during the navigation redesign). Preference is persisted per user.
    const [workspaceMode, setWorkspaceMode] = useState<'new' | 'classic'>(() => {
        try {
            return localStorage.getItem('draftpro:workspace') === 'classic' ? 'classic' : 'new';
        } catch { return 'new'; }
    });
    const [outlineOpen, setOutlineOpen] = useState(savedTabUi?.outlineOpen ?? false);
    // ─── Review workspace (rebuild Phase 5/6) ─────────────────────────────
    // Tracked changes, comments, pre-finalisation review, find & compare
    // live in one right-hand panel; the gate mode is set when the panel is
    // opened BY print/export so the lawyer can resolve blockers in place.
    const [reviewView, setReviewView] = useState<ReviewView | null>(null);
    const [reviewGateMode, setReviewGateMode] = useState(false);
    const [tracking, setTracking] = useState(false);
    const [changeCount, setChangeCount] = useState(0);
    const [commentCount, setCommentCount] = useState(0);
    const [hasSelection, setHasSelection] = useState(false);
    const [focusFootnotePos, setFocusFootnotePos] = useState(0);
    const [initialPlaceholderCount] = useState(() => {
        const n = (initialContent || '').split('data-type="legal-placeholder"').length - 1;
        return Math.max(0, n);
    });
    const baselineHtmlRef = useRef<string | null>(null);
    const pendingFinalActionRef = useRef<(() => void) | null>(null);
    const gateBypassRef = useRef(false);

    const setWorkspaceModePersisted = (mode: 'new' | 'classic') => {
        setWorkspaceMode(mode);
        try { localStorage.setItem('draftpro:workspace', mode); } catch { /* private mode */ }
    };
    const [watermark, setWatermark] = useState<string | null>(null);
    const [showPrintPreview, setShowPrintPreview] = useState(false);
    // Page numbering configuration — gives the user control over whether
    // page numbers appear, where, and in what format. Previously this was
    // hardcoded to "Page X of Y" at bottom-center with no toggle.
    const [pageNumberConfig, setPageNumberConfig] = useState<{
        enabled: boolean;
        position: 'bottom-center' | 'bottom-right' | 'bottom-left' | 'none';
        format: 'page-of' | 'page-only' | 'dash' | 'number-only';
        startFrom: number;
    }>({
        // DEFAULT OFF (DraftPro document-processor upgrade, 2026-12-21): a
        // printed page-number stamp is DOCUMENT CONTENT and must be opt-in.
        // Documents without page-number metadata must never acquire page
        // numbers merely by being opened — the status bar still shows the
        // editor's own page position (that is UI state, not content).
        enabled: false,
        position: 'bottom-center',
        format: 'page-of',
        startFrom: 1,
    });
    const [isDrafting, setIsDrafting] = useState(false);
    const draftingPromptRef = useRef<string | null>(null);
    const persistDraftRef = useRef<((content: string, title: string, prompt?: string) => void) | null>(null);

    // ─── R28 — SELF-REVIEW PASS ───────────────────────────────────────────
    // Owner direction: "can we have a deeper thing that allows itself to see
    // what it has thought of produced and whether there are changes
    // necessary". After every ALOA draft completes, ALOA re-reads its own
    // output (deterministic checks + a model pass) and the result surfaces
    // in the Self-Review card in the editor — the assistant visibly checks
    // its own work: structure, citations (against the researched set —
    // claims-audit V-1), spacing and placeholders.
    const [draftReview, setDraftReview] = useState<{
        status: 'clean' | 'issues' | 'unavailable';
        findings: { severity: string; check: string; message: string }[];
        summary: string;
    } | null>(null);
    const [draftReviewOpen, setDraftReviewOpen] = useState(false);
    const [draftReviewRunning, setDraftReviewRunning] = useState(false);

    // ─── R28.2 — SELF-REVIEW ISSUE LIFECYCLE (2026-12-27) ──────────────────
    // The review result is no longer a frozen snapshot: its findings live as
    // ISSUES with a lifecycle (active / resolved / overridden with note /
    // reopened / not applicable) driven by re-evaluation on every edit.
    // An issue leaves the active list ONLY when the deterministic check that
    // raised it now passes on the UPDATED document (reconcileIssues) — never
    // because the user clicked it, dismissed it, or edited an unrelated
    // paragraph. Model-layer findings await a full re-review. Counsel can
    // override (reason required, user + timestamp recorded) or reopen.
    // The original finding text and the full history trail are preserved.
    const [reviewIssues, setReviewIssues] = useState<ReviewIssue[]>(() => {
        try {
            const t = (title || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
            return deserializeIssues(globalThis.localStorage?.getItem(`draftpro-review-issues:v1:${t}`) || null);
        } catch { return []; }
    });
    const reviewIssuesRef = useRef<ReviewIssue[]>([]);
    useEffect(() => { reviewIssuesRef.current = reviewIssues; }, [reviewIssues]);
    const isDraftingRef = useRef(false);
    useEffect(() => { isDraftingRef.current = isDrafting; }, [isDrafting]);
    const reEvalDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reEvalTriggerRef = useRef<(() => void) | null>(null);
    // The persisted issue set is keyed by the document's STABLE identity:
    // the draft session key when one exists (`draft:<matter>:<type>` /
    // `draft:doc:<id>` / packet keys) — a document RENAME or a retitle no
    // longer orphans its resolution history. The title-slug key remains the
    // fallback for bare editor opens without a session.
    const reviewIssuesStorageKey = (draftSessionKey || `${(title || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`).replace(/[^a-zA-Z0-9:_-]/g, '-').slice(0, 90) + (linkedMatterId && !draftSessionKey ? `:${linkedMatterId.slice(0, 12)}` : '');
    // Owner brief 2026-12-29 §3.1: the self-review surface is a DOCKED, dismissible
    // panel — a status-bar chip opens it; X / Escape / outside click close it; the
    // chip can be snoozed per draft. It never overlays the page.
    const [reviewHost, setReviewHost] = useState<HTMLElement | null>(null);
    const [reviewSnoozed, setReviewSnoozed] = useState(() => {
        try { return globalThis.localStorage?.getItem(`draftpro-review-snooze:v1:${reviewIssuesStorageKey}`) === '1'; } catch { return false; }
    });
    const reviewPanelRef = useRef<HTMLElement>(null);
    const reviewChipRef = useRef<HTMLButtonElement>(null);
    useEffect(() => { setReviewHost(document.getElementById('draftpro-review-panel-host')); }, []);
    useEffect(() => {
        try { globalThis.localStorage?.setItem(`draftpro-review-snooze:v1:${reviewIssuesStorageKey}`, reviewSnoozed ? '1' : '0'); } catch { /* storage unavailable */ }
    }, [reviewSnoozed, reviewIssuesStorageKey]);
    useEffect(() => {
        if (!draftReviewOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            setDraftReviewOpen(false);
            reviewChipRef.current?.focus();
        };
        const onPointer = (e: PointerEvent) => {
            const t = e.target as Node | null;
            if (t && reviewPanelRef.current?.contains(t)) return;
            if (t && reviewChipRef.current?.contains(t)) return;
            setDraftReviewOpen(false);
        };
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('pointerdown', onPointer, true);
        return () => {
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onPointer, true);
        };
    }, [draftReviewOpen]);
    useEffect(() => {
        try {
            setReviewIssues(deserializeIssues(globalThis.localStorage?.getItem(`draftpro-review-issues:v1:${reviewIssuesStorageKey}`) || null));
        } catch { /* storage unavailable — lifecycle still works in memory */ }
    }, [reviewIssuesStorageKey]);
    useEffect(() => {
        try {
            globalThis.localStorage?.setItem(`draftpro-review-issues:v1:${reviewIssuesStorageKey}`, serializeIssues(reviewIssues));
        } catch { /* storage unavailable */ }
    }, [reviewIssues, reviewIssuesStorageKey]);
    // Override / not-applicable flow state — an explicit counsel action with
    // a REQUIRED reason (an override without a recorded reason is rejected
    // by the lifecycle and surfaces its error here).
    const [overrideTarget, setOverrideTarget] = useState<{ issueId: string; mode: 'overridden' | 'not_applicable' } | null>(null);
    const [overrideReason, setOverrideReason] = useState('');
    const [overrideError, setOverrideError] = useState<string | null>(null);

    // ─── Citation Registry ──────────────────────────────────────────────
    // Hydrated from the `citations` prop (passed from ALOA when sending
    // content from research mode to DraftPro). When the drafting AI runs,
    // the source list is prepended to the prompt so the AI can cite them
    // inline as [1], [2], etc.
    //
    // IMPORTANT: This is now a SETTABLE state so that citations parsed
    // from the AI's draft output (## Sources block) can update the
    // registry AFTER the draft completes. Previously it was a fixed
    // useState initializer — citations produced during drafting never
    // appeared in the floater.
    const [citationRegistry, setCitationRegistry] = useState<CitationRegistry>(() => {
        if (citations && citations.citations && citations.citations.length > 0) {
            return CitationRegistry.fromJSON(citations as any);
        }
        return new CitationRegistry();
    });
    // Force re-render trigger — the CitationRegistry mutates in place,
    // so React doesn't see the change. We bump this counter to trigger
    // a re-render after citations are added.
    const [citationVersion, setCitationVersion] = useState(0);
    const [showCitationPanel, setShowCitationPanel] = useState(false);
    // CAUTION PANEL: the procedural caption/party composition surface
    // (legal/procedural/*) — cause titles, joinder motion captions, third-party
    // notices, substitution and estate captions, with the event/transition engine.
    const [showCaptionPanel, setShowCaptionPanel] = useState(false);
    // Prompt-First Research Pipeline: when the user clicks "Research" on a
    // citation, we generate a search query via AI and show a loading state
    // on the button. Once generated, we open Research in a new tab with the
    // query PRE-FILLED (not auto-sent) — the user reviews and presses Enter.
    const [generatingQueryForCite, setGeneratingQueryForCite] = useState<string | null>(null);

    // ─── AI Feature Pulse ────────────────────────────────────────────────
    // After a draft completes, briefly pulse the Redraft and Auto-Format
    // buttons to draw the user's attention to the fact that they can
    // continue editing with AI. The pulse is subtle (a gentle ring glow
    // that fades in/out 3 times over ~2.4s) and only triggers once per
    // draft completion — not on every edit.
    const [showAiPulse, setShowAiPulse] = useState(false);
    const aiPulseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const triggerAiPulse = useCallback(() => {
        // Clear any previous pulse timer so we don't overlap
        if (aiPulseTimeoutRef.current) clearTimeout(aiPulseTimeoutRef.current);
        setShowAiPulse(true);
        // Auto-clear after 3 pulse cycles (~2.5s)
        aiPulseTimeoutRef.current = setTimeout(() => {
            setShowAiPulse(false);
            aiPulseTimeoutRef.current = null;
        }, 2500);
    }, []);

    // Clean up the pulse timeout on unmount to prevent setState on
    // an unmounted component (React warning + potential memory leak).
    useEffect(() => {
        return () => {
            if (aiPulseTimeoutRef.current) {
                clearTimeout(aiPulseTimeoutRef.current);
                aiPulseTimeoutRef.current = null;
            }
        };
    }, []);

    // The prompt currently being drafted against. Synced from the `draftPrompt`
    // prop ONLY when autoStartDrafting is true. Redraft updates this state to
    // trigger a new drafting cycle (with optional additional context).
    const [activeDraftPrompt, setActiveDraftPrompt] = useState<string | undefined>(undefined);
    // Persist the original prompt so the Redraft button can reuse it even
    // after the first draft completes (at which point draftPrompt may be
    // cleared by WordProcessor).
    const originalDraftPromptRef = useRef<string | undefined>(undefined);
    if (draftPrompt && !originalDraftPromptRef.current) {
        originalDraftPromptRef.current = draftPrompt;
    }

    // Sync prop → activeDraftPrompt, but only when auto-start is allowed.
    // This way reopening a persisted draft (autoStartDrafting=false) does NOT
    // re-trigger drafting, while Redraft can still set activeDraftPrompt itself.
    //
    // DELAY: We add a 500ms delay before syncing. The DraftProEditor mounts
    // inside WordProcessor, which sets draftPrompt via useState. On the first
    // render, draftPrompt may be undefined (state hasn't been set yet from
    // the useEffect that reads URL params + localStorage). By the second
    // render (after the useEffect runs), draftPrompt is set. The 500ms delay
    // ensures the editor (TipTap) is fully initialized before we trigger
    // the drafting engine — without it, the effect can fire before
    // `editor` is ready, and the drafting silently never starts.
    useEffect(() => {
        if (!autoStartDrafting || !draftPrompt) return;
        if (draftingPromptRef.current === draftPrompt) return;

        const timer = setTimeout(() => {
            if (autoStartDrafting && draftPrompt && draftingPromptRef.current !== draftPrompt) {
                setActiveDraftPrompt(draftPrompt);
            }
        }, 500);

        return () => clearTimeout(timer);
    }, [draftPrompt, autoStartDrafting]);



    // Keep persistDraftRef updated with the latest onContentChange handler
    // so the AI drafting completion can persist content even if the user
    // hasn't triggered onUpdate yet.
    useEffect(() => {
        if (onContentChange) {
            persistDraftRef.current = (content: string, title: string, _prompt?: string) => {
                onContentChange(content);
            };
        }
    }, [onContentChange]);

    // ─── Pinch-to-Zoom Support ──────────────────────────────────────────
    // Tracks two-finger pinch gestures on the editor canvas so users can
    // zoom in/out with their fingers (like Google Docs mobile). The gesture
    // listener is attached to the scroll area div below.
    const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);
    // ZOOM ISOLATION (2026-12-20): set by every EXPLICIT user zoom gesture
    // (wheel/pinch/shortcut). The auto-fit effect reads it so a desktop
    // window resize never silently resets the user's chosen zoom.
    const userZoomedRef = useRef(false);
    const handleTouchStart = (e: React.TouchEvent) => {
        if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchRef.current = {
                startDist: Math.hypot(dx, dy),
                startZoom: zoom,
            };
        }
    };
    const handleTouchMove = (e: React.TouchEvent) => {
        if (e.touches.length === 2 && pinchRef.current) {
            e.preventDefault();
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            const ratio = dist / pinchRef.current.startDist;
            const newZoom = Math.max(0.3, Math.min(2.5, pinchRef.current.startZoom * ratio));
            userZoomedRef.current = true;
            setZoom(newZoom);
        }
    };
    const handleTouchEnd = () => { pinchRef.current = null; };

    const [isHeaderDesignerOpen, setIsHeaderDesignerOpen] = useState(false);

/** This editor's workspace tab key — the dirty flag + the triad events
 *  address exactly this tab.
 *  VEGA MULTI-DOCUMENT TABS (2026-12-27): keyed PER DRAFT when the host
 *  supplied the session key (`draftpro:<draftKey>`), so 4–5 packet documents
 *  each get their own tab with independent dirty/save/close state. Falls
 *  back to the legacy generic key for a bare editor open. */
const DRAFTPRO_TAB_KEY = draftSessionKey
    ? `draftpro:${draftSessionKey}`
    : 'draftpro:root';
    // MULTI-TAB SAVE STATUS (2026-12-27): a keyed editor instance remounts
    // when the user switches document tabs — a fresh instance must not claim
    // "saved" while its tab still holds unsaved work. Seed from the tab
    // host's live dirty flag (which survives the switch).
    const [isSaved, setIsSaved] = useState(() => !isWorkspaceTabDirty(DRAFTPRO_TAB_KEY));
    // (2026-12-20) The trivial-prompt hint banner was REMOVED (owner brief:
    // "no banner, no full-width hint strip" — a blank open is a normal editor
    // state). Its dismissal state is gone with it. The upstream trivial-prompt
    // suppression guard in WordProcessor — which stops ALOA inventing a
    // phantom court-captioned document from a stray "hello" — is load-bearing
    // and remains untouched.
    const [placeholderCount, setPlaceholderCount] = useState(0);

    // ─── Unsaved-changes Navigation Guardrail ──────────────────────────
    // When the user has unsaved edits (`!isSaved`) and tries to:
    //   (a) close the tab / refresh — `beforeunload` intercepts (browser native dialog)
    //   (b) click the Back button / navigate in-app — custom modal intercepts
    //       with [Save & Leave] [Leave Without Saving] [Stay on Page]
    //
    // `pendingNavTarget` is non-null while the modal is open. It holds the
    // original navigation callback so we can fire it after the user chooses.
    const [pendingNav, setPendingNav] = useState<{
        kind: 'back' | 'close' | 'research' | 'custom';
        onConfirm: () => void;
    } | null>(null);

    // Install / uninstall the beforeunload listener based on dirty state.
    // Modern browsers ignore the custom message — they show a generic
    // "Changes you made may not be saved" dialog. We can't customise it.
    useEffect(() => {
        const cleanup = installBeforeUnloadGuard(!isSaved);
        return cleanup;
    }, [isSaved]);

    // Publish the dirty flag to the Modern Workspace tab model so closing or
    // leaving the DraftPro tab goes through the same unsaved-changes flow.
    // VEGA MULTI-DOCUMENT TABS (2026-12-27): the key is PER DRAFT now — the
    // deps include it so switching documents remaps the flag to the right tab.
    // MULTI-TAB FIX: the unmount cleanup no longer CLEARS the flag. Each
    // document has its own editor instance; switching tabs unmounts this one
    // while its tab keeps unsaved work (the unmount flush persists content to
    // the draft session, but the vault save has NOT happened) — clearing here
    // erased the amber dot on every switch and the tab could then close with
    // no confirmation. The flag is cleared by the paths that genuinely settle
    // it: a committed vault save (notifyWorkspaceTabSaved) and the shell's
    // close path (closeTab).
    useEffect(() => {
        setWorkspaceTabDirty(DRAFTPRO_TAB_KEY, !isSaved);
        // MULTI-TAB (2026-12-27): deliberately NO clear on unmount — see the
        // comment above. Switching tabs must keep the amber dot.
    }, [isSaved, DRAFTPRO_TAB_KEY]);

    // ─── MULTI-TAB UI STATE: SAVE ON LEAVE, RESTORE ON RETURN ─────────────
    // Requirement: each document tab keeps its own scroll position and
    // editing state. Switching tabs remounts this instance (WordProcessor
    // keys the editor by session), so the CURRENT view state is written to
    // the per-tab store on unmount (or tab-key change) and re-applied after
    // the content lays out on the next mount. Unsaved content itself is
    // never stored here — it persists continuously to the draft session.
    const saveTabUiState = () => {
        saveDraftTabUiState(tabUiKey, {
            scrollTop: scrollAreaRef.current?.scrollTop,
            zoom,
            selection: (() => {
                try { if (!editor || editor.isDestroyed) return undefined; const sel = editor.state.selection; return { anchor: sel.anchor, head: sel.head }; } catch { return undefined; }
            })(),
            focusMode,
            outlineOpen,
        });
    };
    // Save whenever the instance goes away (tab switch = remount) and when
    // the view state changes, so an unexpected teardown still restores.
    useEffect(() => {
        saveTabUiState();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zoom, focusMode, outlineOpen, tabUiKey]);
    // The unmount save must capture the LATEST view state, not the mount
    // snapshot — keep the ref current and call through it.
    const saveTabUiStateRef = useRef(saveTabUiState);
    saveTabUiStateRef.current = saveTabUiState;
    useEffect(() => () => { saveTabUiStateRef.current(); }, []);

    // RESTORE (after mount): scroll + cursor once the content has laid out.
    // Deferred twice (rAF + timeout) so the pagination pass has measured the
    // sheets and the scroll area has its real height.
    useEffect(() => {
        if (!savedTabUi) return;
        let cancelled = false;
        const restore = () => {
            if (cancelled) return;
            try {
                const el = scrollAreaRef.current;
                if (el && typeof savedTabUi.scrollTop === 'number') {
                    // A saved offset captured at a different zoom scales with
                    // the zoom change (the canvas is one transformed column).
                    const zPrev = typeof savedTabUi.zoom === 'number' && savedTabUi.zoom > 0 ? savedTabUi.zoom : zoom;
                    el.scrollTop = zPrev === zoom ? savedTabUi.scrollTop : savedTabUi.scrollTop * (zoom / zPrev);
                }
                if (editor && !editor.isDestroyed && savedTabUi.selection) {
                    const { anchor, head } = savedTabUi.selection;
                    const size = editor.state.doc.content.size;
                    if (anchor >= 0 && anchor <= size && head >= 0 && head <= size) {
                        // Cursor position is restored "where practical" — an
                        // offset past the (possibly shorter) doc is skipped.
                        editor.commands.setTextSelection(anchor === head ? anchor : ({ from: Math.min(anchor, head), to: Math.max(anchor, head) } as any));
                    }
                }
            } catch { /* a stale offset/selection is never fatal */ }
        };
        const raf = requestAnimationFrame(() => setTimeout(restore, 220));
        return () => { cancelled = true; cancelAnimationFrame(raf); };
        // Runs ONCE per mounted instance (per tab) — savedTabUi is captured
        // at mount by design.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tabUiKey]);

    // The dirty-close triad's "Save & close": the shell asks THIS editor to
    // open its save flow; only a mounted, live editor answers.
    useEffect(() => {
        const onSaveRequest = (e: Event) => {
            const tabKey = (e as CustomEvent<{ tabKey?: string }>).detail?.tabKey;
            if (tabKey !== DRAFTPRO_TAB_KEY) return;
            handleManualSaveRef.current?.();
        };
        window.addEventListener(WORKSPACE_TAB_SAVE_REQUEST_EVENT, onSaveRequest);
        return () => window.removeEventListener(WORKSPACE_TAB_SAVE_REQUEST_EVENT, onSaveRequest);
    }, []);

    // DraftPro opened as a Modern Workspace tab: the "open in new tab"
    // affordance is redundant (the draft already lives in the tab strip).
    // Resolved after mount so the shell has registered its tab host.
    const [workspaceHosted, setWorkspaceHosted] = useState(false);
    useEffect(() => { setWorkspaceHosted(hasWorkspaceTabHost()); }, []);

    // Modals
    const [activeModal, setActiveModal] = useState<'placeholder' | 'link' | 'image' | 'table' | 'fill_placeholders' | 'save_template' | 'auto_format_rules' | 'redraft' | 'shortcuts' | null>(null);

    // ─── Placeholder save-gate preference (Round 10 user request) ────────
    // DraftPro hard-blocks printing / PDF / DOCX saving while [PLACEHOLDER]
    // chips remain unfilled — by design for final documents, but frustrating
    // for users who draft iteratively and want to save a work-in-progress.
    // This per-user preference (localStorage, practicepro_* key convention)
    // turns the hard block into a heads-up reminder instead.
    const ALLOW_UNFILLED_PLACEHOLDERS_KEY = 'practicepro_draftpro_allow_unfilled_placeholders';
    const [allowUnfilledPlaceholders, setAllowUnfilledPlaceholders] = useState<boolean>(() => {
        try { return window.localStorage.getItem(ALLOW_UNFILLED_PLACEHOLDERS_KEY) === 'true'; } catch { return false; }
    });
    const toggleAllowUnfilledPlaceholders = useCallback((on: boolean) => {
        setAllowUnfilledPlaceholders(on);
        try { window.localStorage.setItem(ALLOW_UNFILLED_PLACEHOLDERS_KEY, String(on)); } catch { /* private mode */ }
        addToast(
            on
                ? 'DraftPro will no longer block saving with unfilled placeholders.'
                : 'DraftPro will again block saving until placeholders are filled.',
            { type: 'info' }
        );
    }, [addToast]);
    // Track which ribbon dropdown is open (click-to-toggle, not hover).
    // Fixes the "two tooltips" issue: hover dropdowns appeared as broken
    // in-app tooltips clipped by the ribbon's overflow-x-auto container.
    // Now dropdowns only open on click, and the native title attribute
    // provides the hover tooltip.
    // ROUND 47 (APK audit 2026-12-03): the ribbon panels themselves were
    // `absolute` inside the ribbon's overflow-x-auto strip — the comment
    // below claimed "fixed positioning via portal" but the markup never
    // did it. They are now the shared Menu primitive: portaled to body,
    // measured + clamped on all four sides — no container can clip them on
    // the Android WebView, and the systemAlert tier keeps them above every
    // overlay. Each anchors to its toolbar wrapper below.
    const [openDropdown, setOpenDropdown] = useState<'watermark' | 'pageNumber' | 'zoom' | null>(null);
    const watermarkAnchorRef = useRef<HTMLDivElement | null>(null);
    const pageNumberAnchorRef = useRef<HTMLDivElement | null>(null);
    const zoomAnchorRef = useRef<HTMLDivElement | null>(null);
    const [modalInput, setModalInput] = useState('');
    const [targetPlaceholderLabel, setTargetPlaceholderLabel] = useState<string | null>(null);
    const [aiHelpLabel, setAiHelpLabel] = useState<string | null>(null);
    const [aiHelpLoading, setAiHelpLoading] = useState(false);
    const [aiHelpResult, setAiHelpResult] = useState<Record<string, string>>({});
    const [redraftContext, setRedraftContext] = useState('');
    const isFillingRef = useRef(false);
    // Race-condition guard for handleAiHelpForPlaceholder: each invocation
    // gets a unique ID. After every await, we check whether we're still the
    // "current" request before applying state — older requests are abandoned.
    const aiHelpRequestIdRef = useRef(0);
    // Debounce timer + latest content for the onUpdate → onContentChange
    // pipeline. Each keystroke resets the timer; onContentChange only fires
    // after 500ms of inactivity (or on unmount flush). latestContentRef
    // always holds the most recent HTML so the unmount flush can fire it.
    const contentChangeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latestContentRef = useRef<string>('');
    const [formatRules, setFormatRules] = useState({
        suitTitleFormat: true,
        doubleSpacing: false,
        justifyBody: true,
        numberParagraphs: false,
        uppercaseHeadings: true,
        nairaFormatting: true,
        dateFormatting: true,
        indentParagraphs: true,
    });
    const modalRef = useRef<HTMLInputElement>(null);

    const editorWrapRef = useRef<HTMLDivElement>(null);
    const pageSheetsContainerRef = useRef<HTMLDivElement>(null);
    const contentLoadedRef = useRef(false);
    
    // Dynamic height tracking to automatically expand the page background
    const [contentHeight, setContentHeight] = useState(PAGE_HEIGHT_PX);
    // LETTERHEAD DEDUPE: true while the document content itself carries a
    // letterhead block (inserted or generated) — see onUpdate above.
    const [docHasLetterheadBlock, setDocHasLetterheadBlock] = useState(false);
    // The pagination engine is the source of truth for the number of painted
    // sheets. The old scrollHeight approximation undercounted when spacer
    // widgets pushed content across sheet gaps; the engine dispatches the
    // real last page after every pass.
    const [enginePageCount, setEnginePageCount] = useState(1);

    // Global placeholder fill modal trigger
    useEffect(() => {
        const handleOpenTarget = (e: any) => {
            const label = e?.detail?.label || null;
            setTargetPlaceholderLabel(label);
            setActiveModal('fill_placeholders');
        };
        window.addEventListener('open-placeholder-modal', handleOpenTarget);
        return () => window.removeEventListener('open-placeholder-modal', handleOpenTarget);
    }, []);


    // Editor Implementation
    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                // Levels 1-6: the ribbon's Word-style paragraph-style gallery
                // exposes the full familiar set (Normal + Heading 1-6); the DOCX
                // exporter already carries Heading4/5/6 Word styles.
                heading: { levels: [1, 2, 3, 4, 5, 6] },
            }),
            Placeholder.configure({
                placeholder: 'Enter text here...',
            }),
            TextAlign.configure({
                types: ['heading', 'paragraph'],
                alignments: ['left', 'center', 'right', 'justify'],
            }),
            Underline,
            TextStyle,
            FontSize,
            LineHeight,
            ParagraphSpacing,
            FontFamily.configure({ types: ['textStyle'] }),
            Color,
            Highlight.configure({ multicolor: true }),
            Subscript,
            Superscript,
            CharacterCount,
            TiptapImage.configure({ inline: false, allowBase64: true }),
            Link.configure({ openOnClick: false, HTMLAttributes: { class: 'text-blue-600 underline cursor-pointer' } }),
            TaskList,
            TaskItem.configure({ nested: true }),
            Table.configure({ resizable: true }),
            TableRow,
            TableCell,
            TableHeader,
            LegalPlaceholder,
            LegalPartiesGroup,
            PartyRow,
            PageBreak,
            LetterheadBlock,
            Citation,
            AutoPagination,
            TrackInsert,
            TrackDelete,
            TrackChanges.configure({ author: () => currentUser?.name || 'DraftPro' }),
            CommentMark,
            CommentsStore,
            Comments.configure({ author: () => currentUser?.name || 'DraftPro' }),
            SearchHighlight,
            Footnote,
        ],
        content: initialContent || '',
        editorProps: {
            attributes: {
                class: 'draftpro-editor-content focus:outline-none min-h-full w-full',
                style: 'font-family: "Times New Roman", serif; font-size: 12pt; line-height: 1.5; color: #111827; background: transparent;',
            },
            handleKeyDown: (view, event) => {
                const mod = event.ctrlKey || event.metaKey;
                if (mod && event.key === 's') {
                    event.preventDefault();
                    if (!isDrafting) handleManualSave();
                    return true;
                }
                if (mod && event.altKey && event.key.toLowerCase() === 'f') {
                    event.preventDefault();
                    editor.commands.setFootnote('');
                    setReviewView('notes');
                    return true;
                }
                // Rebuild Phase 6 — review shortcuts (also listed in the Shortcuts dialog)
                if (mod && event.altKey && event.key.toLowerCase() === 't') {
                    event.preventDefault();
                    view.dispatch(view.state.tr.setMeta('draftpro:toggleTracking', true));
                    return true;
                }
                if (mod && event.altKey && event.key.toLowerCase() === 'm') {
                    event.preventDefault();
                    setReviewView('comments');
                    return true;
                }
                if (mod && !event.altKey && event.key.toLowerCase() === 'f') {
                    event.preventDefault();
                    setReviewView('find');
                    return true;
                }
                // DraftPro upgrade — legal typography shortcuts (Word's own):
                //   Ctrl/Cmd + Shift + =  → superscript
                //   Ctrl/Cmd + =          → subscript
                // They toggle the REAL marks (document-model attributes), so the
                // formatting persists, exports and undoes like any other mark.
                if (mod && event.shiftKey && (event.key === '=' || event.key === '+')) {
                    event.preventDefault();
                    editor?.chain().focus().toggleSuperscript().run();
                    return true;
                }
                if (mod && !event.shiftKey && event.key === '=') {
                    event.preventDefault();
                    editor?.chain().focus().toggleSubscript().run();
                    return true;
                }
                return false;
            },
            // ── Clean Copy Handler ────────────────────────────────────────────
            // Intercepts copy to strip dark-mode backgrounds and DraftPro-specific
            // attributes from the clipboard HTML so that pasting into Word, Google
            // Docs, etc. produces clean text with bold/italic/underline preserved
            // and NO dark-rectangle background.
            handleDOMEvents: {
                copy: (view, event) => {
                    const { empty } = view.state.selection;
                    if (empty) return false; // let default handle empty selection

                    event.preventDefault();

                    const slice = view.state.selection.content();
                    // TS-only shims: view.state carries the nested prosemirror-model
                    // types (via prosemirror-transform) while DOMSerializer is
                    // imported from the top-level copy — same shapes at runtime.
                    const serializer = DOMSerializer.fromSchema(view.state.schema as never);
                    const fragment = serializer.serializeFragment(slice.content as never);

                    const tempDiv = document.createElement('div');
                    tempDiv.appendChild(fragment);

                    const html = cleanForClipboard(tempDiv.innerHTML);

                    // Derive plain text from the cleaned HTML
                    const textDiv = document.createElement('div');
                    textDiv.innerHTML = html;
                    const plainText = textDiv.textContent || '';

                    const clipboardData = event.clipboardData;
                    if (clipboardData) {
                        clipboardData.setData('text/html', html);
                        clipboardData.setData('text/plain', plainText);
                    }

                    return true;
                },
            },
        },
        onUpdate: ({ editor: e }) => {
            setIsSaved(false);
            // Wrap getHTML in try/catch — if any custom node extension has
            // a serialization issue (e.g., the content-hole-on-atom bug
            // that crashed DraftPro), we don't want it to take down the
            // entire editor. Fall back to empty string and log the error.
            //
            // DEBOUNCE: We stash the latest HTML in `latestContentRef` and
            // arm a 500ms timer instead of calling onContentChange on every
            // keystroke. Each keystroke clears the prior timer, so onContentChange
            // only fires once typing pauses — this avoids re-rendering the
            // parent (which re-persists the draft to localStorage / Convex)
            // on every character. The unmount cleanup useEffect below
            // flushes any pending content so we never lose the final edit.
            try {
                latestContentRef.current = safeGetHTML(e);
                if (contentChangeDebounceRef.current) {
                    clearTimeout(contentChangeDebounceRef.current);
                }
                contentChangeDebounceRef.current = setTimeout(() => {
                    contentChangeDebounceRef.current = null;
                    try {
                        onContentChange?.(latestContentRef.current);
                        // VOICE → DRAFTPRO: keep the active bundle document's
                        // rendered state current (exports join these).
                        if (bundleRef.current && bundleHtml.length) {
                            setBundleHtml((prev) => {
                                if (!prev.length) return prev;
                                const next = [...prev];
                                next[bundleDocIndex] = latestContentRef.current;
                                return next;
                            });
                        }
                        // ─── R28.2 — ISSUE RE-EVALUATION on edit ──────────
                        // Every settled edit re-checks the active issues
                        // against the UPDATED document (see the scheduler
                        // defined after the editor). Debounced again so a
                        // burst of keystrokes runs one re-evaluation.
                        reEvalTriggerRef.current?.();
                    } catch (htmlErr) {
                        console.error('[DraftPro] getHTML failed in debounced onContentChange:', htmlErr);
                    }
                }, 500);
            } catch (htmlErr) {
                console.error('[DraftPro] getHTML failed in onUpdate:', htmlErr);
            }

            // Count pageBreak nodes for pagination (structural, not scroll-based)
            let breaks = 0;
            let placeholders = 0;
            let letterheads = 0;
            e.state.doc.descendants(node => {
                if (node.type.name === 'pageBreak') breaks++;
                if (node.type.name === 'legalPlaceholder') placeholders++;
                if (node.type.name === 'letterheadBlock') letterheads++;
            });
            setPageBreakCount(breaks);
            setPlaceholderCount(placeholders);
            // LETTERHEAD DEDUPE (2026-12-27): the canvas band and the print
            // injection hide themselves when the document already carries an
            // in-content letterhead — one letterhead per document, never two.
            setDocHasLetterheadBlock(letterheads > 0);
        },
    });

    /** Toggle tracking from the keyboard shortcut meta (dispatched in handleKeyDown). */
    useEffect(() => {
        if (!editor) return;
        const onTransaction = ({ transaction }: { transaction: any }) => {
            if (transaction.getMeta('draftpro:toggleTracking')) {
                editor.chain().focus().toggleTrackChanges().run();
            }
        };
        editor.on('transaction', onTransaction);
        return () => { editor.off('transaction', onTransaction); };
    }, [editor]);

    // ─── R28.2 — ISSUE LIFECYCLE HANDLERS ─────────────────────────────────────
    // Re-evaluation scheduler: every settled edit re-runs the DETERMINISTIC
    // checks on the UPDATED document and reconciles the issue set. An issue
    // leaves the active list ONLY when the check that raised it now passes
    // on the updated document; model-layer issues are flagged awaiting a
    // full re-review (the local layer cannot settle them honestly).
    const scheduleIssueReEvaluation = useCallback(() => {
        if (reEvalDebounceRef.current) clearTimeout(reEvalDebounceRef.current);
        reEvalDebounceRef.current = setTimeout(() => {
            reEvalDebounceRef.current = null;
            (async () => {
                if (isDraftingRef.current || !editor || editor.isDestroyed) return;
                if (reviewIssuesRef.current.length === 0) return; // no lifecycle on an un-reviewed document
                try {
                    const { reviewDraftDeterministic } = await import('../../../services/geminiService');
                    const verifiedSet = (citationRegistry.getAll() || []).map((c: any) => String(c.text || c.rawText || '')).filter(Boolean);
                    const html = safeGetHTML(editor);
                    if (!html || html.trim().length < 40) return;
                    const result = reviewDraftDeterministic(html, verifiedSet.length > 0 ? verifiedSet : undefined);
                    // DEPENDENT CHECK: the QC gate re-runs on the UPDATED
                    // document too, so a structural issue it raised resolves
                    // the moment the structure is fixed — and stays active
                    // while it is not (an unrelated edit resolves nothing).
                    const qcFindings = await runQcGateFindings(html);
                    const outcome = reconcileIssues(
                        reviewIssuesRef.current,
                        [...result.findings, ...qcFindings],
                        { actor: 're-evaluation', at: Date.now() },
                        'deterministic_only'
                    );
                    if (outcome.changed) setReviewIssues(outcome.issues);
                } catch (e) {
                    console.warn('[DraftPro] Issue re-evaluation failed (non-fatal):', e);
                }
            })();
        }, 900);
    }, [editor, citationRegistry]);
    useEffect(() => {
        reEvalTriggerRef.current = scheduleIssueReEvaluation;
        return () => {
            if (reEvalDebounceRef.current) {
                clearTimeout(reEvalDebounceRef.current);
                reEvalDebounceRef.current = null;
            }
        };
    }, [scheduleIssueReEvaluation]);

    /** Override / not-applicable — explicit counsel actions, reason REQUIRED. */
    const applyCounselAction = (issue: ReviewIssue, mode: 'overridden' | 'not_applicable') => {
        const who = { actor: currentUser?.name || 'counsel', at: Date.now() };
        const outcome = mode === 'overridden' ? overrideIssue(issue, overrideReason, who) : markNotApplicable(issue, overrideReason, who);
        if (!outcome.ok) {
            setOverrideError(outcome.error);
            return;
        }
        const updated = outcome.issue;
        setReviewIssues(prev => prev.map(i => (i.id === issue.id ? updated : i)));
        setOverrideTarget(null);
        setOverrideReason('');
        setOverrideError(null);
    };

    /** Reopen a resolved / overridden / not-applicable issue. */
    const handleReopen = (issue: ReviewIssue) => {
        const outcome = reopenIssue(issue, { actor: currentUser?.name || 'counsel', at: Date.now() });
        if (!outcome.ok) return;
        const updated = outcome.issue;
        setReviewIssues(prev => prev.map(i => (i.id === issue.id ? updated : i)));
    };

    // ─── ISSUE LIFECYCLE × QC GATE (2026-12-27) ───────────────────────────
    // The pipeline's deterministic quality gate (evaluateDraft against the
    // category's QC profile) previously surfaced ONLY as a toast — its
    // findings never joined the self-review issue set, so blockers it found
    // (missing signature block, split-date placeholders…) could sit outside
    // the lifecycle. Now: "Re-run dependent checks where necessary" — the QC
    // gate is a DEPENDENT CHECK that re-runs with every edit-time re-eval and
    // every full re-review, so its issues reconcile exactly like the rest:
    // genuinely addressed → out of the active list; reintroduced → reopened.
    const runQcGateFindings = async (html: string): Promise<IssueFindingInput[]> => {
        try {
            const [{ evaluateDraft }, { resolveDocumentTypeByAlias, DOCUMENT_TYPE_CATEGORIES }] = await Promise.all([
                import('../../../agent-system/qualityReview'),
                import('../../../legal/drafting/documentTypes'),
            ]);
            const spoken = `${title || ''} ${activeDraftPrompt || draftPrompt || ''}`;
            const docType = resolveDocumentTypeByAlias(spoken);
            const category = (docType && (DOCUMENT_TYPE_CATEGORIES as any)[docType]) || 'general';
            const evaluation = evaluateDraft(html, category as any);
            const findings: IssueFindingInput[] = evaluation.findings
                .filter((f: any) => f.status === 'failed')
                .map((f: any) => ({
                    severity: f.severity === 'critical' ? 'error' : f.severity === 'major' ? 'warning' : 'info',
                    check: `Quality gate — ${f.label}`,
                    message: f.message,
                    layer: 'deterministic' as const,
                    exactSeverity: f.severity === 'critical' ? 'legal_procedural_blocker' : f.severity === 'major' ? 'drafting_defect' : 'stylistic_suggestion',
                }));
            // Owner brief 2026-12-29 §2.4: placeholders are for MISSING FACTS —
            // an instruction-style placeholder ("E.G.", "describe", >6 words) is
            // a drafting defect the counsel must see, never silent body text.
            const { findInstructionStylePlaceholders } = await import('../../../utils/draftHtml');
            for (const label of findInstructionStylePlaceholders(html).slice(0, 5)) {
                findings.push({
                    severity: 'warning',
                    check: 'Placeholder discipline',
                    message: `Instruction-style placeholder "[${label}]" — replace it with a short noun placeholder for the missing fact.`,
                    layer: 'deterministic',
                    exactSeverity: 'drafting_defect',
                });
            }
            return findings;
        } catch (e) {
            console.warn('[DraftPro] QC gate re-check skipped (non-fatal):', e);
            return [];
        }
    };

    /** Full re-review (deterministic + model + the QC gate) — the only path
     *  that settles model-layer issues; deterministic issues reconcile by
     *  fingerprint. The finding set is the UNION of every dependent check so
     *  an issue only settles when ITS check now passes. */
    const runFullReReview = async () => {
        if (draftReviewRunning || !editor || editor.isDestroyed) return;
        setDraftReviewRunning(true);
        try {
            const { reviewDraft } = await import('../../../services/geminiService');
            const verifiedSet = (citationRegistry.getAll() || []).map((c: any) => String(c.text || c.rawText || '')).filter(Boolean);
            const html = safeGetHTML(editor);
            const [result, qcFindings] = await Promise.all([
                reviewDraft(html, {
                    documentTitle: title || 'Untitled Draft',
                    verifiedCitations: verifiedSet.length > 0 ? verifiedSet : undefined,
                    isProperty: (appState.firmDetails as any)?.product === 'property' || (appState.firmDetails as any)?.product === 'atrium',
                }),
                runQcGateFindings(html),
            ]);
            setDraftReview(result);
            setReviewIssues(prev =>
                reconcileIssues(prev, [...result.findings, ...qcFindings], { actor: currentUser?.name || 'counsel', at: Date.now() }, 'full_review').issues
            );
        } catch (e) {
            console.warn('[DraftPro] Full re-review failed (non-fatal):', e);
        } finally {
            setDraftReviewRunning(false);
        }
    };
    /** Footnote markers open the Notes view for editing (Footnote node view event). */
    useEffect(() => {
        const open = (e: Event) => {
            const pos = (e as CustomEvent<{ pos: number }>).detail?.pos ?? 0;
            setFocusFootnotePos(pos);
            setReviewGateMode(false);
            setReviewView('notes');
        };
        window.addEventListener('draftpro:edit-footnote', open);
        return () => window.removeEventListener('draftpro:edit-footnote', open);
    }, []);
    /** Mirror the review model into React state (only when a count changes). */
    useEffect(() => {
        if (!editor || !isEditorLive(editor)) return;
        const sync = () => {
            // A transaction can fire during teardown (Tiptap destroys the
            // instance one tick after unmount). Never touch a dead editor here:
            // that was the Komplete "reading 'cached'" crash.
            if (!isEditorLive(editor)) return;
            try {
                if (baselineHtmlRef.current === null) baselineHtmlRef.current = safeGetHTML(editor);
                const storage = editor.storage.trackChanges as { enabled: boolean; changes: unknown[] } | undefined;
                const enabled = !!storage?.enabled;
                const changes = storage?.changes?.length ?? 0;
                const comments = getThreads(editor.state.doc).filter((t) => !t.resolved).length;
                setTracking((prev) => (prev === enabled ? prev : enabled));
                setChangeCount((prev) => (prev === changes ? prev : changes));
                setCommentCount((prev) => (prev === comments ? prev : comments));
                setHasSelection(!editor.state.selection.empty);
            } catch {
                /* editor torn down mid-sync — nothing to mirror */
            }
        };
        sync();
        editor.on('transaction', sync);
        return () => { editor.off('transaction', sync); };
    }, [editor]);

    // ─── Placeholder navigation (owner spec 2026-11-19, §7.3) ────────────────
    // Jump to the next/previous placeholder pill and open the targeted fill
    // modal. Alt+N / Alt+P are the keyboard shortcuts. Declared here (after
    // the editor) because the deps array needs the editor instance.
    const focusNextPlaceholder = React.useCallback((dir: 1 | -1) => {
        if (!editor) return;
        const positions: { pos: number; label: string }[] = [];
        editor.state.doc.descendants((node, pos) => {
            if (node.type.name === 'legalPlaceholder') positions.push({ pos, label: node.attrs.label });
        });
        if (positions.length === 0) {
            addToast('All fields are filled.', { type: 'success' });
            return;
        }
        const selPos = editor.state.selection.from;
        const target =
            dir === 1
                ? positions.find((p) => p.pos > selPos) || positions[0]
                : [...positions].reverse().find((p) => p.pos < selPos) || positions[positions.length - 1];
        editor.chain().focus().setTextSelection(Math.max(0, target.pos - 1)).run();
        setTargetPlaceholderLabel(target.label);
        setActiveModal('fill_placeholders');
    }, [editor, addToast]);

    // Alt+N / Alt+P — placeholder navigation shortcuts (spec §7.3).
    useEffect(() => {
        if (!bundle) return;
        const onKey = (e: KeyboardEvent) => {
            if (!e.altKey) return;
            if (e.key === 'n' || e.key === 'N') { e.preventDefault(); focusNextPlaceholder(1); }
            if (e.key === 'p' || e.key === 'P') { e.preventDefault(); focusNextPlaceholder(-1); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [bundle, focusNextPlaceholder]);

    // Unmount flush: if the user navigates away mid-debounce, fire the
    // pending onContentChange immediately so the last edits aren't lost.
    // Without this, typing "Hello" and immediately clicking Back would
    // leave the parent with whatever content was there 500ms ago.
    useEffect(() => {
        return () => {
            if (contentChangeDebounceRef.current) {
                clearTimeout(contentChangeDebounceRef.current);
                contentChangeDebounceRef.current = null;
                try {
                    onContentChange?.(latestContentRef.current);
                } catch (e) {
                    // Best-effort flush during teardown — don't let a
                    // serialization error here mask the unmount.
                    console.error('[DraftPro] getHTML failed during unmount flush:', e);
                }
            }
        };
    // We intentionally depend only on onContentChange; the refs are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [onContentChange]);

    // ─── LETTERHEAD GEOMETRY SYNC (2026-12-27, document-gaps round) ──────
    // The AutoPagination engine derives its page geometry from THIS editor's
    // real canvas: with no letterhead band rendering, the content column
    // starts at the bare 25mm margin (94px); with one, below the 80px header
    // band. The old engine hardcoded 174px — every letterhead-less document
    // paginated against a band that did not exist (80px-early pushes +
    // continuation lines landing 80px low). Sync the storage + force a
    // re-pass on change. An IN-CONTENT letterhead (docHasLetterheadBlock)
    // suppresses the canvas band, so it also frees the 80px reserve.
    const canvasHasLetterheadBand = hasLetterheadContent(appState.firmDetails?.settings?.headerConfig) && !docHasLetterheadBlock;
    useEffect(() => {
        if (!editor) return;
        const top = PAGE_MARGIN_PX + (canvasHasLetterheadBand ? HEADER_HEIGHT_PX : 0);
        try {
            const storage = (editor.storage as any)?.autoPagination;
            if (storage && typeof storage.firstContentTop === 'number' && storage.firstContentTop !== top) {
                storage.firstContentTop = top;
                editor.view.dispatch(editor.state.tr.setMeta('forcePagination', true));
            }
        } catch { /* editor torn down mid-sync */ }
    }, [editor, canvasHasLetterheadBand]);

    // Observe Editor height
    // ─── REAL CONTENT BOTTOM (2026-12-27, document-gaps round) ───────────
    // The page count used to derive from the padded overlay's scrollHeight,
    // which double-counts the column's own tail paddings (the 134px
    // bottom-margin reserve PLUS the editor's 120px typing tail). A document
    // whose last line ended anywhere in the bottom 120px band of its final
    // page then computed one page MORE than it needed — a fully blank
    // phantom sheet after the document (the "unexpectedly large vertical
    // gap"). We now measure the rendered bottom of the LAST visible top-level
    // block in sheet space: exactly where content stops, nothing else.
    useEffect(() => {
        if (!editorWrapRef.current) return;
        const host = editorWrapRef.current;
        const target = host.firstChild as Element;
        if (!target) return;

        /** Sheet-space y of the last RENDERED content pixel. offsetTop/offsetHeight
         *  are relative to the shared positioned ancestor (the scale wrapper,
         *  whose top IS sheet 1's top) and are zoom-independent (transform does
         *  not affect layout). Invisible trailing nodes (the hidden comments
         *  store) are skipped so they cannot zero the measurement. */
        const measureContentBottom = (): number => {
            const pm = host.querySelector('.draftpro-editor-content') as HTMLElement | null;
            const kids = pm?.children;
            if (pm && kids && kids.length > 0) {
                for (let i = kids.length - 1; i >= 0; i--) {
                    const el = kids[i] as HTMLElement;
                    if (!el || el.offsetHeight <= 0) continue; // hidden (e.g. comments store)
                    return el.offsetTop + el.offsetHeight;
                }
            }
            // Fallback (editor not mounted / exotic layout): the old behaviour,
            // minus the two tail paddings we know are never content.
            const fallback = target.scrollHeight
                - (PAGE_MARGIN_PX + FOOTER_HEIGHT_PX)
                - 120; // .draftpro-editor-content typing tail
            return Math.max(fallback, PAGE_HEIGHT_PX);
        };

        const resizeObserver = new ResizeObserver(() => {
            // Keep the background at least as tall as the content
            setContentHeight(measureContentBottom());
        });
        resizeObserver.observe(target);
        // Measure once on mount (the observer only fires on RESIZE).
        setContentHeight(measureContentBottom());
        return () => resizeObserver.disconnect();
    }, [editor]);

    // ─── Pagination engine events ────────────────────────────────────────
    // AutoPagination dispatches a DOM CustomEvent after every pass with the
    // page count it actually produced. The painted sheets follow that number
    // (not a scrollHeight approximation) so content can never run past the
    // last sheet. In dev, expose the editor and print-body builder for the
    // Playwright geometry tests.
    useEffect(() => {
        if (!editor) return;
        let cancelled = false;
        let dom: HTMLElement | null = null;
        let onPagination: EventListener | null = null;
        const attach = () => {
            if (cancelled || editor.isDestroyed) return;
            try {
                dom = (editor.view?.dom as HTMLElement | null) ?? null;
            } catch {
                dom = null;
            }
            if (!dom) {
                requestAnimationFrame(attach);
                return;
            }
            onPagination = (event: Event) => {
                const detail = (event as CustomEvent).detail;
                const count = Number(detail?.pageCount);
                if (Number.isFinite(count) && count > 0) setEnginePageCount(Math.max(1, Math.round(count)));
            };
            dom.addEventListener('draftpro:pagination', onPagination as EventListener);
            if (import.meta.env.DEV) {
                (window as any).__DRAFTPRO_EDITOR__ = editor;
                (window as any).__DRAFTPRO_PRINT_BODY__ = () => buildPrintBody(editor);
            }
        };
        attach();
        return () => {
            cancelled = true;
            if (dom && onPagination) dom.removeEventListener('draftpro:pagination', onPagination);
            if (import.meta.env.DEV && (window as any).__DRAFTPRO_EDITOR__ === editor) {
                delete (window as any).__DRAFTPRO_EDITOR__;
                delete (window as any).__DRAFTPRO_PRINT_BODY__;
            }
        };
    }, [editor]);

    // Run placeholder count on init as well
    useEffect(() => {
        if (!editor) return;
        let count = 0;
        editor.state.doc.descendants(node => {
            if (node.type.name === 'legalPlaceholder') count++;
        });
        setPlaceholderCount(count);
    }, [editor]);

    // AI Drafting Engine — triggers whenever activeDraftPrompt changes (initial draft OR redraft)
    //
    // SHARED SEVEN-STAGE PIPELINE (2026-12-17 integration): the request is
    // submitted to convex/agentExecution.runDraftingPipeline — the SAME
    // pipeline the agent system uses (task understanding → classification →
    // knowledge retrieval → planning → AST blueprint / free-prose generation
    // → quality review → finalisation). The pipeline returns a COMPLETED
    // result, so the page is filled once on completion — no chunk streaming,
    // no simulated progress. The slim GenerationOverlay stays unchanged
    // (time-based cancel after 30s; cancel discards the local result — the
    // server-side execution still completes and is recorded in the ledger,
    // and nothing is written into the editor or the draft session).
    useEffect(() => {
        if (editor && activeDraftPrompt && draftingPromptRef.current !== activeDraftPrompt) {
            draftingPromptRef.current = activeDraftPrompt;
            setIsDrafting(true);
            setIsSaved(false);

            // SAFETY NET: If the editor is already destroyed or null, bail out.
            if (editor.isDestroyed) {
                setIsDrafting(false);
                return;
            }

            // Disable the editor during drafting so the user can't type
            // while the pipeline is working.
            editor.setEditable(false);

            // Force-clear: 185s — independent of the pipeline race below,
            // ensures the overlay never stays forever.
            const forceClearTimeout = setTimeout(() => {
                console.warn('[DraftPro] Force-clearing isDrafting after 305s (independent of abort)');
                setIsDrafting(false);
                if (editor && !editor.isDestroyed) {
                    try { editor.setEditable(true); } catch {}
                }
            }, 305000);

            let isCancelled = false;

            // Cancel: the overlay's Cancel button. Discard the result — the
            // server execution still finishes and is recorded honestly, but
            // nothing is written into the editor or the draft session.
            (window as any).stopDrafting = () => {
                isCancelled = true;
                setIsDrafting(false);
                if (editor && !editor.isDestroyed) {
                    try { editor.setEditable(true); } catch {}
                }
                addToast('Drafting cancelled. Click Redraft to try again.', { type: 'info' });
            };

            // ─── TIMEOUT STRATEGY (generous, not aggressive) ────────────────
            //
            // Safety timeout: 180s (3 minutes) — outer bound for the pipeline
            // call. Complex legal documents with knowledge retrieval can take
            // 90-120s. Force-clear at 185s guarantees the overlay never stays
            // forever. No chunk-based inactivity timer: the pipeline returns
            // one completed result, not a stream.
            // The cancel button still appears at 30s (GenerationOverlay), and
            // no "stalled" warnings — the user finds them anxiety-inducing.

            // Clear editor content — canvas stays white
            // PART 1 FIX: Explicit DOM-clearing phase. Before the draft is
            // rendered, completely purge the stale DOM nodes. This prevents
            // text-over-text overlap during Redraft where the old content
            // wasn't fully removed before the new draft was set.
            try {
                editor.commands.setContent('<p></p>');
                // Force a sync re-render of the ProseMirror view so the DOM
                // is fully cleared before the result arrives.
                if (!editor.isDestroyed) {
                    editor.view.updateState(editor.view.state);
                }
            } catch (e) {
                console.error('[DraftPro] setContent failed on clear:', e);
            }

            // ─── Build the pipeline task ────────────────────────────────
            // The lawyer's instruction stays the AUTHORITATIVE request; the
            // firm's procedural blueprint track and citation sources travel
            // as clearly-labelled context. buildDraftProTask keeps the
            // separation the pipeline's prompt contract expects (and the
            // server sanitises reference data against instruction injection).
            let draftingInstructions = activeDraftPrompt;
            let blueprintTrack: string | null = null;
            const linkedMatter = (() => {
                try {
                    return appState.matters?.find((m: any) => m.id === linkedMatterId) || null;
                } catch { return null; }
            })();

            // ─── PRACTICE-BLUEPRINT SUB-CATEGORY FEED (Backlog #5) ──────
            // When the draft is linked to a matter whose sub-category exists
            // in the firm's workflow blueprint, feed the firm's OWN curated
            // stages + kickoff processes for that track as REFERENCE DATA.
            // The AI drafts in step with the firm's procedural roadmap
            // (e.g. a "Debt Recovery (Undefended List)" matter gets an
            // affidavit-in-support draft that matches the firm's
            // Demand Letter → Writ → Judgment track) instead of guessing a
            // generic procedure. Purely additive; never overrides explicit
            // user instructions (the pipeline labels this as reference data).
            try {
                if (linkedMatter?.subCategory && linkedMatter?.type) {
                    const wf = (appState as any).workflows?.find(
                        (w: any) => String(w.type || '').trim().toLowerCase() === String(linkedMatter.type || '').trim().toLowerCase()
                    );
                    const sub = wf?.subCategories?.[linkedMatter.subCategory];
                    const stages: string[] = Array.isArray(sub?.stages) ? sub.stages : [];
                    const processes: string[] = Array.isArray(sub?.suggestions?.processes) ? sub.suggestions.processes : [];
                    if (wf && (stages.length > 0 || processes.length > 0)) {
                        const stageLine = stages.length > 0 ? ` Procedural track (the firm's stages for this matter type): ${stages.join(' → ')}.` : '';
                        const processLine = processes.length > 0 ? ` Standard documents/processes for this track: ${processes.join('; ')}.` : '';
                        blueprintTrack = `The firm runs the matter "${linkedMatter.title}" (type: ${linkedMatter.type}) on its "${linkedMatter.subCategory}" track.${stageLine}${processLine} Align the draft with this track — produce the document expected at the matter's current stage ("${linkedMatter.stage || stages[0] || 'Intake'}") and reference the track's standard processes where relevant. If the lawyer's instructions conflict with this context, the instructions win.`;
                    }
                }
            } catch { /* blueprint context is best-effort — never block drafting */ }

            const allCitations = citationRegistry.getAll();
            if (allCitations.length > 0) {
                const sourceList = citationRegistry.renderReferenceList('nigerian');
                draftingInstructions = `${activeDraftPrompt}

--- CITATION INSTRUCTIONS ---
You have access to the following researched sources (assembled by the AI during research — they are NOT externally verified against any legal authority). Cite them inline as [n] where n matches the source number. Do NOT invent new citations — only use the sources listed below. If you need a citation that isn't listed, leave an uncited assertion instead.

${sourceList}
--- END CITATION INSTRUCTIONS ---`;
            }

            // ─── Submit to the shared seven-stage pipeline ──────────────
            // No local model client: the server action reuses the firm's
            // knowledge folders, the AST blueprint engine, the central model
            // registry and the agentExecutions ledger. The pipeline returns
            // one COMPLETED result — the page is filled once, without
            // pretending a completed result streamed in.
            (async () => {
                let safetyTimer: ReturnType<typeof setTimeout> | null = null;
                try {
                    const result = await Promise.race([
                        runDraftingPipelineAction({
                            task: buildDraftProTask({
                                instructions: draftingInstructions,
                                product: (appState.firmDetails as any)?.product,
                                matter: linkedMatter ? {
                                    title: linkedMatter.title,
                                    type: linkedMatter.type,
                                    subCategory: linkedMatter.subCategory,
                                    court: linkedMatter.court,
                                    judicialDivision: linkedMatter.judicialDivision,
                                    suitNumber: linkedMatter.suitNumber,
                                    stage: linkedMatter.stage,
                                } : null,
                                blueprintTrack,
                                signer: signerContext ? { name: signerContext.signerName, title: signerContext.signerTitle } : null,
                                documentType: draftDocumentType || null,
                            }),
                            matterId: linkedMatterId || undefined,
                            userEmail: currentUser?.email || undefined,
                            sessionToken: bearerToken ?? undefined,
                        }),
                        new Promise<never>((_, reject) => {
                            safetyTimer = setTimeout(() => reject(new Error('Drafting timed out after 180s — the drafting pipeline did not return in time. Click Redraft to try again.')), 180000);
                        }),
                    ]);
                    if (safetyTimer) clearTimeout(safetyTimer);
                    // Cancelled or unmounted — discard the result. The server
                    // execution still completed and is recorded honestly; no
                    // orphaned or falsely-complete document is written.
                    if (isCancelled || !editor || editor.isDestroyed) return;
                    if (result.status === 'failed') {
                        throw new Error(result.error || 'The drafting pipeline failed.');
                    }
                    setIsDrafting(false);
                    editor.setEditable(true);
                    // Full shared pipeline: cleanup + [PLACEHOLDER] conversion
                    // (utils/draftHtml.ts). The pipeline's finalisation already
                    // stripped fences and filler; this pass is the editor's
                    // placeholder-atom ingestion contract.
                    const processedDraft = finalizeDraftHtml(
                        String(result.draft || ''),
                        guessDocumentProfile(title || '').id,
                    );
                    if (processedDraft.trim()) {
                        try {
                            editor.commands.setContent(processedDraft);
                        } catch (e) {
                            console.error('[DraftPro] setContent failed on final:', e);
                        }
                        // QC summary — category, score and knowledge conflicts
                        // in one line (the pipeline's own describer).
                        addToast(describePipelineResult(result), { type: 'success' });
                        // Phase 5: failed checks are NEVER silently discarded —
                        // requiresRevision surfaces with the concrete findings.
                        // ISSUE LIFECYCLE (2026-12-27): the SAME failed QC checks
                        // are mapped into the self-review issue set (union below)
                        // — a blocker the pipeline found can no longer sit outside
                        // the lifecycle with an accurate active count.
                        const pipelineQcFindings: IssueFindingInput[] = (result.evaluation?.findings ?? [])
                            .filter((f: any) => f.passed === false)
                            .map((f: any) => ({
                                severity: f.severity === 'critical' ? 'error' : f.severity === 'major' ? 'warning' : 'info',
                                check: `Quality gate — ${f.label || f.checkId}`,
                                message: String(f.message || ''),
                                layer: 'deterministic' as const,
                                exactSeverity: (f.severity === 'critical' ? 'legal_procedural_blocker' : f.severity === 'major' ? 'drafting_defect' : 'stylistic_suggestion') as any,
                            }));
                        // §1.3 TITLE–TYPE CONSISTENCY INVARIANT (owner brief 2026-12-29):
                        // if the tab title implies a different instrument than the
                        // pipeline produced, raise a BLOCKER — never ship it silently.
                        try {
                            const { resolveDocumentTypeByAlias, DOCUMENT_TYPE_LABELS } = await import('../../../legal/drafting/documentTypes');
                            const titleType = resolveDocumentTypeByAlias(title || '');
                            const producedType = (result.plan?.upstreamDocumentType as string | null) || null;
                            if (titleType && producedType && titleType !== producedType) {
                                pipelineQcFindings.push({
                                    severity: 'error',
                                    check: 'Document type mismatch',
                                    message: `Document type mismatch: requested ${DOCUMENT_TYPE_LABELS[titleType]}, produced ${DOCUMENT_TYPE_LABELS[producedType as keyof typeof DOCUMENT_TYPE_LABELS] || producedType}.`,
                                    layer: 'deterministic' as const,
                                    exactSeverity: 'legal_procedural_blocker' as any,
                                });
                            }
                        } catch { /* consistency probe is non-fatal */ }
                        if (result.requiresRevision && result.evaluation?.findings?.length) {
                            const failedFindings = result.evaluation.findings
                                .filter((f: any) => f.passed === false)
                                .slice(0, 3)
                                .map((f: any) => `${f.label} — ${f.message}`)
                                .join(' | ');
                            if (failedFindings) addToast(`Quality review needs revision: ${failedFindings}`, { type: 'info' });
                        }

                        persistDraftRef.current?.(processedDraft, title || 'Untitled Draft', activeDraftPrompt);

                        // ─── R28 — SELF-REVIEW PASS ──────────────────────
                        // ALOA re-reads its own finished draft: deterministic
                        // checks (citation cross-check vs the researched set,
                        // spacing, date placement, placeholder hygiene) plus
                        // a best-effort model re-read. Non-blocking — the
                        // draft is already on the page; the Self-Review card
                        // fills in when the pass returns.
                        setDraftReview(null);
                        setDraftReviewOpen(false);
                        setDraftReviewRunning(true);
                        (async () => {
                            try {
                                const { reviewDraft } = await import('../../../services/geminiService');
                                const verifiedSet = (citationRegistry.getAll() || []).map((c: any) =>
                                    String(c.text || c.rawText || '')
                                ).filter(Boolean);
                                const review = await reviewDraft(processedDraft, {
                                    documentTitle: title || 'Untitled Draft',
                                    verifiedCitations: verifiedSet.length > 0 ? verifiedSet : undefined,
                                    isProperty: (appState.firmDetails as any)?.product === 'property' || (appState.firmDetails as any)?.product === 'atrium',
                                });
                                if (!isCancelled) {
                                    setDraftReview(review);
                                    setDraftReviewOpen(true);
                                    // ─── R28.2 — reconcile the ISSUE LIFECYCLE ──
                                    // A full review settles deterministic AND
                                    // model-layer issues: still-failing findings
                                    // keep their issue identity (dedupe by
                                    // fingerprint); resolved issues whose check
                                    // fails again are REOPENED as reintroduced.
                                    // UNION (2026-12-27): the pipeline's QC gate
                                    // findings for THIS run reconcile in the SAME
                                    // pass — one complete check set, no second
                                    // reconcile that would wrongly settle the
                                    // other layer's issues.
                                    setReviewIssues(prev =>
                                        reconcileIssues(
                                            prev,
                                            [...review.findings, ...pipelineQcFindings],
                                            { actor: currentUser?.name || 'ALOA self-review', at: Date.now() },
                                            'full_review'
                                        ).issues
                                    );
                                }
                            } catch (revErr) {
                                console.warn('[DraftPro] Self-review pass failed (non-fatal):', revErr);
                                // FALLBACK (2026-12-27): the pipeline's QC findings
                                // still join the lifecycle even when the model
                                // re-read is unavailable — the deterministic gate
                                // never silently disappears.
                                if (!isCancelled && pipelineQcFindings.length) {
                                    setReviewIssues(prev =>
                                        reconcileIssues(prev, pipelineQcFindings, { actor: currentUser?.name || 'ALOA quality gate', at: Date.now() }, 'full_review').issues
                                    );
                                }
                            } finally {
                                if (!isCancelled) setDraftReviewRunning(false);
                            }
                        })();

                        // ─── Parse citations from the draft output ──────
                        // The AI may include a "## Sources" block at the end
                        // of the draft with inline [1], [2] citation markers.
                        // Parse these and populate the citation registry so
                        // the Sources floater appears with the cited sources.
                        try {
                            const { parseAIResponseForCitations } = await import('../../../utils/citationParser');
                            const parsed = parseAIResponseForCitations(result.draft || '', citationRegistry);
                            if (parsed.hasSources && parsed.citations.length > 0) {
                                // Bump the version counter to trigger a re-render
                                // so the Sources floater appears.
                                setCitationVersion(v => v + 1);
                            }
                        } catch (citeErr) {
                            console.warn('[DraftPro] Citation parsing failed (non-fatal):', citeErr);
                        }

                        // ─── Pulse the AI feature buttons ──────────────────
                        // After the draft appears, briefly pulse the Redraft
                        // and Auto-Format buttons so the user notices they
                        // can continue editing with AI. Subtle and non-blocking.
                        triggerAiPulse();
                    } else {
                        const currentContent = safeGetHTML(editor);
                        if (currentContent === '<p></p>' || !currentContent) {
                            try {
                                editor?.commands.setContent('<p style="color:#94a3b8; text-align:center; padding:24px;"><i>The AI returned an empty response. Please try again with a more specific prompt.</i></p>');
                            } catch (e) {
                                console.error('[DraftPro] setContent failed on empty:', e);
                            }
                            addToast('Drafting returned empty. Try a more specific prompt.', { type: 'info' });
                        }
                    }
                } catch (e: any) {
                    if (safetyTimer) clearTimeout(safetyTimer);
                    if (isCancelled) return;
                    console.error('Drafting error:', e);
                    setIsDrafting(false);
                    if (editor && !editor.isDestroyed) {
                        editor.setEditable(true);
                    }
                    // Honest failure — no apparently-complete document is
                    // fabricated behind the error. The pipeline's error message
                    // (including the agent-disabled refusal) travels to the user.
                    const msg = e?.message || 'Unknown error';
                    try {
                        editor?.commands.setContent(`<p style="color:#ef4444; text-align:center; padding:24px;"><i>Drafting failed: ${msg}</i></p>`);
                    } catch (err) {
                        console.error('[DraftPro] setContent failed on error display:', err);
                    }
                    addToast(`Drafting failed: ${msg}`, { type: 'error' });
                }
            })();

            return () => {
                isCancelled = true;
                clearTimeout(forceClearTimeout);
                (window as any).stopDrafting = undefined;
                if (editor && !editor.isDestroyed) {
                    editor.setEditable(true);
                }
            };
        }
    }, [editor, activeDraftPrompt, appState]);

    // Load/Sync content when it changes (especially from AI Drafting)
    useEffect(() => {
        if (editor && !editor.isDestroyed && initialContent !== undefined) {
            try {
                const currentHTML = safeGetHTML(editor);
                if (currentHTML !== initialContent && (currentHTML === '<p></p>' || initialContent.length > currentHTML.length || !contentLoadedRef.current)) {
                    editor.commands.setContent(initialContent);
                    contentLoadedRef.current = true;
                    setIsSaved(true);
                }
            } catch (err) {
                // Editor schema not ready yet — skip this sync cycle
                console.warn('[DraftPro] Content sync skipped — editor not ready:', err);
            }
        }
    }, [editor, initialContent]);

    // Auto-zoom for mobile / Fit to width — REFINED (2026-12-20 zoom
    // isolation): desktop no longer re-fits on EVERY window resize (that
    // silently reset a user's chosen zoom). Fit runs ONCE on mount; after
    // that only WIDTH-CONSTRAINED (narrow) viewports keep auto-fit on
    // resize, and any explicit user zoom (wheel/pinch/shortcut) is respected
    // via userZoomedRef. Fit reserves a balanced ≥24px gutter each side (−48).
    useEffect(() => {
        const fitToWidth = () => {
            if (userZoomedRef.current) return;
            const scrollArea = document.getElementById('draftpro-scroll-area');
            if (scrollArea) {
                const availableWidth = scrollArea.clientWidth - 48;
                if (availableWidth > 0) {
                    if (availableWidth < PAGE_WIDTH_PX) {
                        setZoom(Math.max(0.1, availableWidth / PAGE_WIDTH_PX));
                    } else {
                        setZoom(1);
                    }
                }
            }
        };

        const timer = setTimeout(fitToWidth, 100);
        const onResize = () => {
            // Width-constrained conditions keep auto-fit (phones / split
            // panes); a desktop window resize never overrides the user's zoom.
            if (window.innerWidth < 1024) fitToWidth();
        };
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            clearTimeout(timer);
        };
    }, [editor]); // Re-run when editor is ready

    // ─── Manual save (toolbar button / Ctrl+S) ───────────────────────
    // V4 (V-DOC-4): this OPENS the save form — it is not a commit. The
    // pre-V4 code toasted "Document saved successfully" and set
    // isSaved=true right here, before anything was persisted; cancelling
    // the form then stranded the user in a false "saved" state. Now the
    // honest message is "opening the save form", and isSaved only flips
    // when the host reports the commit back through SaveControl.
    // Latest save handler for the tab-host save request (the listener above
    // is subscribed once; the handler identity changes with the editor).
    const handleManualSaveRef = useRef<() => void>(() => {});

    const handleManualSave = useCallback(() => {
        if (editor && !editor.isDestroyed) {
            try {
                onSave?.(safeGetHTML(editor), {
                    // The commit callback is the SINGLE source of "saved":
                    // it reports the tab-saved event to the workspace shell
                    // so a deferred "Save & close" from the dirty-close
                    // triad completes exactly here — after the vault write
                    // actually settled, never before.
                    onCommitted: () => {
                        setIsSaved(true);
                        addToast('Document saved.', { type: 'success' });
                        notifyWorkspaceTabSaved(DRAFTPRO_TAB_KEY);
                    },
                    onCancelled: () => {
                        setIsSaved(false);
                        addToast('Save cancelled — your draft is preserved and will be recovered if you leave.', { type: 'info' });
                    },
                });
                addToast('Opening the save form — your draft stays protected until the document is saved.', { type: 'info' });
            } catch (e) {
                console.error('[DraftPro] getHTML failed on save:', e);
                addToast('Could not save — document has an internal error. Please try editing and saving again.', { type: 'error' });
            }
        }
    }, [editor, onSave, addToast]);
    handleManualSaveRef.current = handleManualSave;

    // ─── Close handlers (2026-09-23 UX fix) ────────────────────────────
    // The editor previously had NO close affordance — only Save — so users
    // reached for the browser back button (user report). Two flows:
    //
    // handleCloseEditor: leaves the editor. Dedicated DraftPro tab → close
    //   the tab (window.close works for script-opened tabs); in-place →
    //   onBack. The draft session is already persisted on every edit, so
    //   nothing is lost either way.
    // handleSaveAndClose: triggers the save-to-vault flow via onSaveAndClose
    //   (WordProcessor opens the newDocument modal and closes the editor
    //   when that flow completes). Falls back to onSave + close when the
    //   prop isn't provided (e.g. other DraftProEditor consumers).
    const handleCloseEditor = useCallback(() => {
        if (onClose) { onClose(); return; }
        if (onBack) { onBack(); return; }
        if (typeof window !== 'undefined') window.location.href = '/';
    }, [onClose, onBack]);

    const handleSaveAndClose = useCallback(() => {
        try {
            if (editor && !editor.isDestroyed) {
                if (onSaveAndClose) {
                    // Delegated flow: WordProcessor completes the vault save
                    // (modal) and closes the editor when it finishes. Do not
                    // close here — the user is mid-modal. V4: pass a ctl so
                    // isSaved flips on the real commit, not on dialog open.
                    onSaveAndClose(safeGetHTML(editor), {
                        onCommitted: () => setIsSaved(true),
                    });
                    return;
                }
                // No delegated host: best-effort onSave, then close. The
                // draft is still persisted per-edit, so nothing is lost.
                onSave?.(safeGetHTML(editor), { onCommitted: () => setIsSaved(true) });
                setIsSaved(true);
            }
        } catch (e) {
            console.error('[DraftPro] save before close failed:', e);
            addToast('Could not save — your draft is still auto-preserved in this tab.', { type: 'warning' });
        }
        handleCloseEditor();
    }, [editor, onSave, onSaveAndClose, handleCloseEditor, addToast]);

    // ─── Navigation guard helpers ──────────────────────────────────────
    // `attemptNavigation` checks the dirty state. If dirty, it opens the
    // custom guard modal and stashes the navigation callback. If clean,
    // it just fires the callback immediately.
    const attemptNavigation = useCallback((kind: 'back' | 'close' | 'research' | 'custom', onConfirm: () => void) => {
        if (shouldBlockNavigation(!isSaved)) {
            setPendingNav({ kind, onConfirm });
        } else {
            onConfirm();
        }
    }, [isSaved]);

    // User clicked "Save & Leave" in the guard modal — open the SAME
    // reliable save form (V4, V-DOC-4). The pre-V4 code called onSave,
    // faked isSaved=true and navigated away in the same tick — the save
    // form was never completed and the draft session was cleared. Now:
    // the form opens, the user stays on the page, and the navigation only
    // fires when the host confirms the COMMIT; a cancel keeps the user
    // (and the draft) exactly where they were.
    const confirmNavWithSave = useCallback(() => {
        const cb = pendingNav?.onConfirm;
        setPendingNav(null);
        if (!editor) {
            // No editor — just navigate
            cb?.();
            return;
        }
        try {
            onSave?.(safeGetHTML(editor), {
                onCommitted: () => {
                    setIsSaved(true);
                    addToast('Saved. Navigating…', { type: 'success' });
                    cb?.();
                },
                onCancelled: () => {
                    setIsSaved(false);
                    addToast('Save cancelled — you are still in the editor and your draft is preserved.', { type: 'info' });
                },
            });
            addToast('Opening the save form — finish it to leave with your work saved.', { type: 'info' });
        } catch (e) {
            console.error('[DraftPro] save before leave failed:', e);
            addToast('Could not open the save form. Your draft is still auto-preserved — try Save, then leave.', { type: 'warning' });
        }
    }, [editor, onSave, pendingNav, addToast]);

    // User clicked "Leave Without Saving" — just navigate.
    const confirmNavWithoutSave = useCallback(() => {
        const cb = pendingNav?.onConfirm;
        setPendingNav(null);
        cb?.();
    }, [pendingNav]);

    // User clicked "Stay on Page" — close modal, do nothing.
    const cancelPendingNav = useCallback(() => {
        setPendingNav(null);
    }, []);

    // ─── Prompt-First Research Pipeline ────────────────────────────────
    // When the user clicks "Research" on a citation (or "Verify All"),
    // we DON'T auto-start a research chat. Instead:
    //   1. Generate an optimal web search query via Gemini
    //   2. Open Research in a NEW tab with the query PRE-FILLED in the
    //      chat input box (NOT auto-sent)
    //   3. The user reviews, edits if needed, and presses Enter to run
    //
    // This keeps the lawyer in control — they curate the query before
    // burning tokens on a wrong search.
    const handleResearchCitation = useCallback(async (cite: any, allCitations?: any[]) => {
        // Show loading state on this specific citation
        setGeneratingQueryForCite(cite.id);
        try {
            // Persist draft before leaving (so user can come back)
            try {
                let html = '';
                html = safeGetHTML(editor);
                if (html && html !== '<p></p>' && persistDraftRef.current) {
                    persistDraftRef.current(html, title || 'Untitled Draft', draftPrompt);
                }
            } catch { /* ignore getHTML errors */ }

            // Build the context for the AI: the citation text + surrounding citations
            const contextCitations = allCitations && allCitations.length > 0 ? allCitations : [cite];
            const contextStr = contextCitations.map((c: any) =>
                `[${c.number}] ${c.text}${c.url ? ` (${c.url})` : ''}${c.jurisdiction ? ` [${c.jurisdiction}]` : ''}`
            ).join('\n');

            // Generate the search query via Gemini (firm API key)
            const { generateResearchQuery } = await import('../../../services/geminiService');
            const query = await generateResearchQuery(
                contextStr,
                {
                    hint: 'verify and find authoritative legal sources for this citation',
                    jurisdiction: cite.jurisdiction || 'Nigeria',
                    documentTitle: title || 'Untitled Document',
                },
                // firmDetails is in appState — pass it for the API key
                (appState as any)?.firmDetails,
            );

            // Open Research in a new tab with the query PRE-FILLED
            // (prefilledQuery flag tells ResearchChat to populate input
            //  but NOT auto-send — user must press Enter)
            const ctx = {
                autoStartResearch: false,             // ← key change: do NOT auto-send
                prefillQuery: query,                   // ← pre-fill the input
                prefillContext: contextStr,            // ← context shown to user
                documentTitle: title || 'Untitled Document',
                sources: contextCitations,             // ← still create the notebook + sources
                promptFirstMode: true,                 // ← enable the curated UI
            };

            const url = buildRouteUrlWithHashContext('research', ctx);
            const opened = openInNewTab(url);
            if (opened) {
                addToast(`Generated search query — review & press Enter in the new tab.`, { type: 'success' });
            } else {
                // Fall back to in-place nav (mobile / popup blocked)
                navigateTo('research', null, ctx);
                addToast(`Generated search query — review & press Enter.`, { type: 'success' });
            }
        } catch (e: any) {
            console.error('[Prompt-First Research] failed:', e);
            addToast('Could not generate search query. Please try again.', { type: 'error' });
        } finally {
            setGeneratingQueryForCite(null);
        }
    }, [editor, title, draftPrompt, appState, addToast, navigateTo]);

    // ─── Insert Citations into Document Footer ─────────────────────────
    // Appends a "TABLE OF AUTHORITIES / AUTHORITIES CITED" section at the
    // end of the document, listing all citations from the sidebar in a
    // professional legal format. The section uses a page break + bold
    // heading, matching the canvas's existing formatting.
    //
    // This is the "Insert into Canvas Footer" action from Part 3 spec.
    const handleInsertCitationsToFooter = useCallback(() => {
        if (!editor) {
            addToast('Editor not ready.', { type: 'error' });
            return;
        }
        const allCites = citationRegistry.getAll();
        if (allCites.length === 0) {
            addToast('No citations to insert.', { type: 'info' });
            return;
        }

        try {
            // ─── Nigerian footnote convention ──────────────────────────
            // Replace the old "TABLE OF AUTHORITIES" bottom table with:
            //   1. Inline superscript markers (¹, ², ³...) at the point of
            //      each [n] citation in the document body
            //   2. A standard footnote block at the bottom of the canvas
            //      (not a table) with the full citation text
            //
            // This matches Nigerian legal practice: numbered footnotes at
            // the page margin, not a separate table of authorities page.
            //
            // The superscript markers replace the inline [1], [2] etc.
            // citation markers that the AI inserts during drafting.

            // ─── Step 1: Replace inline [n] markers with superscript ──
            // Walk the document and replace [1], [2], etc. with <sup>¹</sup>
            const currentHtml = safeGetHTML(editor);
            let updatedHtml = currentHtml;

            // Map citation numbers to Unicode superscripts
            const superscripts = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹', '¹⁰',
                                  '¹¹', '¹²', '¹³', '¹⁴', '¹⁵', '¹⁶', '¹⁷', '¹⁸', '¹⁹', '²⁰'];

            allCites.forEach((cite: any) => {
                const num = cite.number;
                const superscript = num < superscripts.length ? superscripts[num] : `<sup>${num}</sup>`;
                // Replace [n] with the superscript — but only if it looks
                // like a citation marker, not a placeholder
                const marker = `[${num}]`;
                // Don't replace if it's inside a legal-placeholder span
                updatedHtml = updatedHtml.split(marker).join(`<sup>${superscript}</sup>`);
            });

            // ─── Step 2: Build the footnote block ─────────────────────
            // Standard footnote block format (not a table):
            //   ____________________
            //   ¹ Citation text
            //   ² Citation text
            const footnoteBlock = `
<div style="page-break-before: always;"></div>
<div style="border-top: 1px solid #333; margin-top: 2rem; padding-top: 0.5rem;">
<p style="font-weight: bold; font-size: 0.9em; margin-bottom: 0.5rem;">Footnotes</p>
${allCites.map((c: any) => {
    const num = c.number;
    const superscript = num < superscripts.length ? superscripts[num] : `${num}`;
    const pinpoint = classifyAndCheckCitation(c.text)?.pinpoint;
    const citationText = `${c.text}${pinpoint ? ` (at ${pinpoint})` : ''}${c.url ? ` Available at ${c.url}` : ''}`;
    return `<p style="font-size: 0.85em; line-height: 1.6; margin-bottom: 0.4rem; padding-left: 1.5rem; text-indent: -1.5rem;"><sup>${superscript}</sup> ${citationText}</p>`;
}).join('\n')}
</div>
`;

            // Set the updated HTML (with superscripts) + append footnote block
            editor.chain().focus().setContent(updatedHtml).run();
            editor.chain().focus().insertContent(footnoteBlock).run();

            // Mark as unsaved (the user just added content)
            setIsSaved(false);
            addToast(`Inserted ${allCites.length} footnote${allCites.length > 1 ? 's' : ''} (Nigerian convention).`, { type: 'success' });
        } catch (e: any) {
            console.error('[Insert Citations to Footer] failed:', e);
            addToast('Could not insert citations — please try again.', { type: 'error' });
        }
    }, [editor, citationRegistry, addToast]);

    // ─── Save as DOCX/PDF and add to Documents section ──────────────────
    // Generates a DOCX or PDF file, uploads it to Convex storage, and
    // creates a Document record so it appears in the Documents section.
    // The user can then download, preview, or share the file from there.
    const [isSavingFile, setIsSavingFile] = useState(false);
        // Returns true when the print pipeline actually ran, false when the
    // placeholder gate (or an error) blocked it — callers use this to avoid
    // falsely marking the document saved / leaving with unsaved content.
    /** Pre-finalisation review (rebuild Phase 5 §12.4): print and DOCX export
     *  are the moments a document leaves DraftPro, so they run the
     *  deterministic review first. Ready → proceed. Anything pending → the
     *  Finalise panel opens in gate mode with the blocked action attached;
     *  "Continue anyway" runs it explicitly. The legacy "allow unfilled
     *  placeholders" preference is honoured by the review itself. */
    const runFinalisationGate = useCallback((action: () => void, label: string): boolean => {
        if (!editor || editor.isDestroyed) return false;
        if (gateBypassRef.current) {
            gateBypassRef.current = false;
            return true;
        }
        const html = bundleExportHtml() || safeGetHTML(editor);
        const changes = listTrackedChanges(editor.state.doc);
        const linkedMatter = appState.matters?.find((m: any) => m.id === linkedMatterId);
        const review = reviewDocument({
            html,
            resolveAutoFill: (label: string) => resolveAutoFill(label, linkedMatter, undefined, undefined, appState.firmDetails),
            filledThisSession: Math.max(0, initialPlaceholderCount - placeholderCount),
            threads: getThreads(editor.state.doc),
            trackedChanges: {
                insertions: changes.filter((c) => c.type === 'insert').length,
                deletions: changes.filter((c) => c.type === 'delete').length,
            },
            allowUnfilledPlaceholders,
        });
        if (review.status === 'ready') return true;
        pendingFinalActionRef.current = action;
        setReviewGateMode(true);
        setReviewView('finalise');
        addToast(`${label} paused — ${review.blockers[0] || review.warnings[0]}`, { type: 'warning' });
        return false;
    }, [editor, appState.matters, appState.firmDetails, linkedMatterId, initialPlaceholderCount, placeholderCount, allowUnfilledPlaceholders]);

    /** Keep the affidavit jurat together in print: wrap SWORN TO …
     *  COMMISSIONER FOR OATHS in a print-only break-inside: avoid div.
     *  The saved document is unchanged. */
    const wrapJuratForPrint = (html: string): string => {
        try {
            const container = document.createElement('div');
            container.innerHTML = html;
            const ps = Array.from(container.querySelectorAll('p'));
            const start = ps.findIndex((p) => /^sworn to/i.test((p.textContent || '').trim()));
            const end = ps.findIndex((p, i) => i >= start && /commissioner for oaths/i.test((p.textContent || '').trim()));
            if (start >= 0 && end > start) {
                const wrapper = document.createElement('div');
                wrapper.className = 'dp-jurat-keep';
                ps[start].parentNode?.insertBefore(wrapper, ps[start]);
                for (let i = start; i <= end; i++) wrapper.appendChild(ps[i]);
            }
            return container.innerHTML;
        } catch {
            return html;
        }
    };

    const handlePrint = useCallback((): boolean => {
        if (!editor || editor.isDestroyed) return false;
        if (!runFinalisationGate(handlePrint, 'Print')) return false;
        const hasPlaceholders = placeholderCount > 0;
        // Preference on: warn, but let the user save their work-in-progress.
        if (hasPlaceholders) {
            addToast('Printing with unfilled placeholders — remember to fill them before filing.', { type: 'info' });
        }

        // ─── Iframe-based print pipeline ──────────────────────────────
        // Creates a hidden iframe with the document HTML, applies the exact
        // same print CSS (A4, margins, Times New Roman, page breaks),
        // and calls iframe.contentWindow.print().
        //
        // This produces a VECTOR PDF (text is selectable, sharp at any zoom)
        // via the browser's native print engine — NOT a rasterized screenshot
        // like html2canvas. The zoom level of the editor does NOT affect the
        // output because the iframe renders at 100% scale independently.
        //
        // The user gets the browser's "Save as PDF" dialog which is the most
        // reliable PDF generator available.
        try {
            // VOICE → DRAFTPRO (spec §7.2): PDF renders the AST — when a
            // bundle is active, print the joined per-document rendered
            // state (all bundle documents, page-break separated) instead of
            // the single live editor surface.
            const html = wrapJuratForPrint(bundleExportHtml() || buildPrintBody(editor));
            // Deterministic court-process checks (signature block, citation
            // completeness, evidential-closure disclosure) surface before
            // print. Advisory only — the lawyer decides (V5 philosophy:
            // advisory, cause-aware, never silently blocking).
            try {
                const pre = runCourtProcessPreflight(html, { title });
                if (pre.outcome === 'WARN') {
                    addToast(`Pre-flight advisory (${pre.findings.length}): ${pre.findings[0].message}`, { type: 'warning' });
                    console.info('[DraftPro][preflight]', pre.findings);
                }
            } catch { /* best-effort — print proceeds regardless */ }

            // V4 (V-DOC-12): print the firm's REAL letterhead (logo/name/
            // address) instead of the pre-V4 empty placeholder div.
            // DEDUPE (2026-12-27): when the document CONTENT already carries
            // a letterhead block (Insert Letterhead / AST-generated), the
            // injection is skipped — one letterhead per document, and the
            // printed page shows exactly what the preview shows.
            const letterheadHtml = documentHasLetterhead(html)
                ? ''
                : letterheadToStaticHtml(appState.firmDetails?.settings?.headerConfig);
            // Match the screen content top: the letterhead reserve is a fixed
            // 80px band, so print line breaks land on the same lines.
            const letterheadBlock = letterheadHtml
                ? `<div class="dp-print-letterhead" style="height:${HEADER_HEIGHT_PX}px;overflow:hidden;">${letterheadHtml}</div>`
                : '';

            const printDoc = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${title || 'Document'}</title>
<style>
${PAGE_CSS_PRINT}
  /* V4: legal-placeholder chips have no text of their own (atom nodes) —
     print their label as bracketed text so a printed draft shows what is
     still outstanding, instead of an invisible empty span. */
  span[data-type="legal-placeholder"]::after { content: "[" attr(data-label) "]"; font-weight: bold; }
</style>
</head>
<body>
  ${watermark ? `<div class="watermark">${watermark}</div>` : ''}
  ${letterheadBlock}
  ${html}
  ${footnotesBlockHtml(footnotesFromHtml(html))}
</body>
</html>`;

            // Create hidden iframe
            const iframe = document.createElement('iframe');
            iframe.style.position = 'fixed';
            iframe.style.right = '0';
            iframe.style.bottom = '0';
            iframe.style.width = '0';
            iframe.style.height = '0';
            iframe.style.border = 'none';
            iframe.style.opacity = '0';
            iframe.style.pointerEvents = 'none';
            document.body.appendChild(iframe);

            // Write content and print
            const doc = iframe.contentWindow?.document;
            if (doc) {
                doc.open();
                doc.write(printDoc);
                doc.close();
                // Wait for content to render before printing
                setTimeout(() => {
                    try {
                        iframe.contentWindow?.focus();
                        iframe.contentWindow?.print();
                    } catch (e) {
                        console.error('[DraftPro] Print failed:', e);
                        addToast('Could not open print dialog. Try the Print/PDF button instead.', { type: 'error' });
                    }
                    // Remove iframe after print dialog closes
                    setTimeout(() => {
                        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
                    }, 1000);
                }, 500);
            }
        } catch (e) {
            console.error('[DraftPro] Print setup failed:', e);
            addToast('Could not prepare document for printing.', { type: 'error' });
            return false;
        }
        return true;
    }, [editor, addToast, title, appState.firmDetails, watermark, allowUnfilledPlaceholders, runFinalisationGate, placeholderCount]);

const saveAsFile = useCallback(async (format: 'docx' | 'pdf'): Promise<boolean> => {
        if (!editor) return false;

        // ─── PDF: Use iframe print pipeline (NOT html2canvas) ────────
        // The browser's native print engine produces a vector PDF with
        // proper page breaks, margins, and selectable text. html2canvas
        // produces a rasterized screenshot that has gaps, orphan headings,
        // and is affected by zoom level.
        //
        // For PDF: we open the print dialog — the user saves as PDF via
        // the browser. This is the most reliable approach and produces a
        // TRUE representation of what appears on the DraftPro canvas.
        if (format === 'pdf') {
            const printed = handlePrint();
            if (printed) {
                addToast('Opening print dialog — choose "Save as PDF" to save.', { type: 'info' });
                setIsSaved(true);
            }
            // Round 10 fix: previously setIsSaved(true) ran even when the
            // placeholder gate blocked the print — the editor then believed
            // it was saved (Save button re-greyed, guard modal treated the
            // doc as persisted) while NOTHING had been saved. Only mark
            // saved when the print pipeline actually ran.
            return printed;
        }

        // ─── DOCX: Use the OOXML export pipeline ─────────────────────
        if (!runFinalisationGate(() => { void saveAsFile('docx'); }, 'DOCX export')) return false;
        const startTime = Date.now();
        try {
            setIsSavingFile(true);
            // VOICE → DRAFTPRO (spec §7.2): DOCX renders the AST — when a
            // bundle is active, export the joined per-document rendered
            // state (all bundle documents, page-break separated).
            const html = bundleExportHtml() || safeGetHTML(editor);

            // ─── PRE-FLIGHT COMPLIANCE (advisory) ─────────────────────────
            // Same deterministic checks as the print path — signature block,
            // citation completeness, evidential closure. Advisory only.
            try {
                const pre = runCourtProcessPreflight(html, { title });
                if (pre.outcome === 'WARN') {
                    addToast(`Pre-flight advisory (${pre.findings.length}): ${pre.findings[0].message}`, { type: 'warning' });
                    console.info('[DraftPro][preflight]', pre.findings);
                }
            } catch { /* best-effort — export proceeds regardless */ }

            const safeTitle = (title || 'document').replace(/[^a-zA-Z0-9-_]/g, '_');
            const filename = `${safeTitle}.docx`;
            const mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

            // ─── DIAGNOSTIC LOG ──────────────────────────────────────
            // Logs the payload size and format so we can diagnose failures.
            // (console.log removed in production cleanup)

            addToast(`Generating ${format.toUpperCase()}…`, { type: 'info' });

            // Generate the Blob with a timeout (V4: the dead `else` branch
            // that called the retired html2canvas "PDF" export is removed —
            // the pdf format returns early via the print pipeline above.)
            let blob: Blob;
            const generateTimeout = 30000; // DOCX: 30s
            const generatePromise = exportHtmlToDocxBlob(html, {
                // Rebuild Phase 5: pending tracked changes travel to Word as REAL
                // revisions (w:ins / w:del) so the reviewer can accept/reject there.
                trackedChanges: 'keep',
                title: title || 'Document',
                author: currentUser?.name || 'PracticePro',
                firmName: appState?.firmDetails?.name || '',
                // PART C (C6): the document's family drives Word's spacing so
                // the DOCX matches the editor/print composition. Conservative
                // title-based guess; unknown → the registry's 'general'.
                documentProfile: guessDocumentProfile(title).id,
            });

            // Race the generation against a timeout
            const timeoutPromise = new Promise<never>((_, reject) => {
                setTimeout(() => reject(new Error('timeout')), generateTimeout);
            });

            try {
                blob = await Promise.race([generatePromise, timeoutPromise]);
            } catch (genErr: any) {
                console.error(`[saveAsFile] ${format.toUpperCase()} generation failed:`, genErr);
                if (genErr.message === 'timeout') {
                    addToast(`${format.toUpperCase()} generation timed out after ${generateTimeout / 1000}s. The document may be too large — try splitting it.`, { type: 'error' });
                } else {
                    addToast(`${format.toUpperCase()} generation failed: ${genErr.message}. Try again or use Print/PDF instead.`, { type: 'error' });
                }
                return false;
            }

            // (diagnostic console.log removed in production cleanup)

            // Upload to Convex storage with a timeout
            addToast(`Uploading ${format.toUpperCase()} to documents…`, { type: 'info' });
            const uploadStartTime = Date.now();

            try {
                const uploadTimeout = 120000; // 2 minutes for upload
                const storageId = await Promise.race([
                    uploadBlobToConvex(blob, () => generateUploadUrl({})),
                    new Promise<never>((_, reject) => {
                        setTimeout(() => reject(new Error('upload-timeout')), uploadTimeout);
                    }),
                ]);

                // (diagnostic console.log removed in production cleanup)

                // Create a Document record so it appears in the Documents section
                // PROCEDURAL BUNDLE PERSISTENCE (2026-12-24): the draft key rides
                // along so the generic documents writer can link the produced
                // documents row into its procedural bundle (when this draft IS a
                // bundle draft — an ordinary save is untouched server-side).
                const bundleDraftKey = (() => {
                    try { return new URLSearchParams(window.location.search).get('draftKey'); } catch { return null; }
                })();
                await handleAddDocumentAndAnalyze({
                    title: title || 'Untitled Document',
                    firmId: appState?.firmDetails?.id || currentUser?.firmId || '',
                    categoryId: 'drafts',
                    dateFiled: new Date().toISOString(),
                    source: 'generated',
                    uploadedBy: currentUser?.id,
                    ...(bundleDraftKey ? { draftKey: bundleDraftKey } : {}),
                    content: html, // Keep HTML for in-app editing
                    file: {
                        name: filename,
                        type: mimeType,
                        size: blob.size,
                        filePath: '',
                        storageId, // The Convex storage ID — this is the key
                    },
                });

                // Also trigger a browser download
                const blobUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = blobUrl;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(blobUrl);

                addToast(`${format.toUpperCase()} saved to Documents and downloaded.`, { type: 'success' });
                setIsSaved(true);
                return true;
            } catch (uploadErr: any) {
                console.error(`[saveAsFile] Upload failed:`, uploadErr);
                if (uploadErr.message === 'upload-timeout') {
                    addToast(`Upload timed out after 2 minutes. The file (${Math.round(blob.size / 1024)}KB) may be too large. Try a smaller document.`, { type: 'error' });
                } else if (uploadErr.message?.includes('Failed to fetch')) {
                    addToast(`Network error during upload. Check your internet connection and try again.`, { type: 'error' });
                } else {
                    addToast(`Upload failed: ${uploadErr.message}. The file was generated but could not be saved to Documents.`, { type: 'error' });
                }
                return false;
            }
        } catch (err: any) {
            console.error(`[saveAsFile] Unexpected error:`, err);
            addToast(`Unexpected error saving ${format.toUpperCase()}: ${err.message}`, { type: 'error' });
            return false;
        } finally {
            setIsSavingFile(false);
        }
    }, [editor, title, currentUser, appState, addToast, generateUploadUrl, handleAddDocumentAndAnalyze, handlePrint, runFinalisationGate]);

    // Clears the editor and resets the title for a fresh start.
    const handleNewDocument = useCallback(async () => {
        if (!editor) return;
        // Confirm if there's unsaved content
        const hasContent = safeGetHTML(editor).replace(/<[^>]*>/g, '').trim().length > 0;
        if (hasContent && !isSaved) {
            const ok = await confirmDialog({
                title: 'Start New Document',
                message: 'Start a new document? Unsaved changes will be lost.',
                confirmLabel: 'Start New',
                danger: true,
            });
            if (!ok) return;
        }
        editor.commands.clearContent();
        editor.commands.setContent('<p></p>');
        onTitleChange?.('Untitled Document');
        setIsSaved(true);
        originalDraftPromptRef.current = undefined;
        setActiveDraftPrompt(undefined);
        addToast('New document created', { type: 'success' });
    }, [editor, isSaved, onTitleChange, addToast]);

    // ─── Redraft Handler ──────────────────────────────────────────────────
    // Re-triggers the AI drafting engine using the original prompt plus any
    // additional context the user supplies in the Redraft modal. The current
    // editor content is cleared and replaced with the new draft when it
    // completes. We force the trigger by resetting draftingPromptRef so the
    // useEffect detects a change even if the new prompt happens to match the
    // last one (e.g. user clicks Redraft with no extra context).
    const handleRedraft = useCallback(() => {
        const ctx = redraftContext.trim();
        const base = (originalDraftPromptRef.current || activeDraftPrompt || draftPrompt || `Draft a ${title || 'legal'} document.`).trim();
        const newPrompt = ctx
            ? `${base}\n\n---\nADDITIONAL CONTEXT FOR IMPROVEMENT:\n${ctx}\n\nPlease generate a complete, improved version of the document incorporating the above.`
            : `${base}\n\n---\nPlease generate a complete, improved version of the document. Refine the structure, tone, and clarity.`;

        setActiveModal(null);
        setRedraftContext('');
        // Force the drafting useEffect to fire even if newPrompt matches the
        // previously drafted one.
        draftingPromptRef.current = null;
        setActiveDraftPrompt(newPrompt);
        addToast('Redrafting your document...', { type: 'info' });
    }, [redraftContext, activeDraftPrompt, draftPrompt, title, addToast]);

    // ─── INSERT LETTERHEAD (2026-12-27, letterhead round) ─────────────────
    // The letterhead becomes REAL DOCUMENT CONTENT (the letterheadBlock
    // node): it exports, prints, reopens and redrafts with the document —
    // not an editor-only overlay. Three honesty rules:
    //   • EXISTING DATA ONLY — built from the firm's configured header
    //     (Letterhead Designer) or the firm's own name/address fields. No
    //     logo, phone number or address line is ever invented; with nothing
    //     on record the action opens the designer instead.
    //   • ONE PER DOCUMENT — an existing letterhead block (inserted or
    //     AST-generated) is REPLACED in place, never duplicated.
    //   • NO COLLATERAL DAMAGE — replacement deletes exactly the marked
    //     block; every other paragraph, its numbering and the pagination
    //     are untouched (AutoPagination re-flows automatically).
    const escapeLetterheadText = (t: string): string =>
        t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const buildLetterheadInsertHtml = useCallback((): string | null => {
        const firm: any = appState.firmDetails;
        const config = resolveFirmLetterheadConfig(firm?.settings?.headerConfig, firm);
        if (!config) return null;
        // Schema-native markup: the image is a block node, sizing/alignment
        // ride the TextStyle/FontSize/Color/TextAlign marks, and the rule is
        // a horizontalRule — so the block survives getHTML/setContent and
        // every export path sees the real letterhead.
        const parts: string[] = [];
        if (config.logo?.url) {
            const h = Math.round(Number(config.logo.height) || 80);
            parts.push(`<p><img src="${config.logo.url}" alt="Firm logo" style="height:${h}px;width:auto;object-fit:contain;" /></p>`);
        }
        const name = (config.firmName?.text || '').trim();
        if (name) {
            const align = config.firmName?.alignment === 'center' ? 'center' : config.firmName?.alignment === 'right' ? 'right' : 'left';
            parts.push(
                `<p style="text-align:${align};"><strong><span style="font-size:${Math.round(Number(config.firmName?.fontSize) || 24)}px;color:${config.firmName?.color || '#000000'};">${escapeLetterheadText(name)}</span></strong></p>`
            );
        }
        const address = (config.address?.text || '').trim();
        if (address) {
            const align = config.address?.alignment === 'center' ? 'center' : config.address?.alignment === 'right' ? 'right' : 'left';
            parts.push(
                `<p style="text-align:${align};"><span style="font-size:${Math.round(Number(config.address?.fontSize) || 12)}px;color:#666666;">${escapeLetterheadText(address).replace(/\n/g, '<br>')}</span></p>`
            );
        }
        parts.push('<hr />');
        return `<div class="letterhead" data-letterhead="firm">${parts.join('')}</div>`;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [appState.firmDetails]);

    /** Delete every letterhead block in the doc (one transaction). Returns
     *  the number removed. A letter stays fully usable without one. */
    const removeLetterheadBlocks = useCallback((): number => {
        if (!editor || editor.isDestroyed) return 0;
        let removed = 0;
        const tr = editor.state.tr;
        // Collect first, delete after — positions shift on each delete.
        const targets: Array<{ from: number; to: number }> = [];
        editor.state.doc.descendants((node: any, pos: number) => {
            if (node.type.name === 'letterheadBlock') {
                targets.push({ from: pos, to: pos + node.nodeSize });
                return false;
            }
            return true;
        });
        for (const t of targets) {
            tr.delete(t.from, t.to);
            removed += 1;
        }
        if (removed > 0) editor.view.dispatch(tr);
        return removed;
    }, [editor]);

    const handleInsertLetterhead = useCallback(() => {
        if (!editor || editor.isDestroyed) return;
        const html = buildLetterheadInsertHtml();
        if (!html) {
            // Nothing is invented: with no firm name/address or designer
            // header on record, the honest answer is the designer, not a
            // made-up letterhead.
            addToast('No firm letterhead is configured yet. Design one from the firm\u2019s own details in the Letterhead Designer first.', { type: 'warning' });
            setIsHeaderDesignerOpen(true);
            return;
        }
        // REPLACE, never duplicate: drop any existing letterhead block(s)
        // first (in place), then insert the fresh one at the top.
        const had = removeLetterheadBlocks();
        editor.chain().focus().insertContentAt(1, html).run();
        setIsSaved(false);
        addToast(had > 0
            ? `Letterhead replaced (${had} duplicate${had > 1 ? 's' : ''} removed).`
            : 'Letterhead inserted at the top of the document.', { type: 'success' });
    }, [editor, buildLetterheadInsertHtml, removeLetterheadBlocks, addToast]);

    const handleRemoveLetterhead = useCallback(() => {
        const removed = removeLetterheadBlocks();
        if (removed > 0) {
            setIsSaved(false);
            addToast('Letterhead removed — the document content is unchanged.', { type: 'success' });
        } else {
            addToast('This document has no letterhead block.', { type: 'info' });
        }
    }, [removeLetterheadBlocks, addToast]);

    // Initial letterhead count (programmatic setContent does not fire
    // onUpdate, so a saved/generated letterhead must be counted on load —
    // otherwise the canvas band would double it after a reload).
    useEffect(() => {
        if (!editor) return;
        try {
            let letterheads = 0;
            editor.state.doc.descendants((node: any) => {
                if (node.type.name === 'letterheadBlock') letterheads++;
            });
            setDocHasLetterheadBlock(letterheads > 0);
        } catch { /* editor torn down */ }
    }, [editor, initialContent]);

    // Page count derived from structural pageBreak nodes OR dynamic content
    // height. 2026-09-24 fix: the old formula (`ceil(contentHeight /
    // PAGE_HEIGHT_PX)`) ignored the PAGE_GAP between sheets and the header/
    // footer reserves — it undercounted pages, so content ran past the last
    // painted sheet. Correct math for content flowing over sheets of
    // PAGE_HEIGHT with PAGE_GAP spacing, starting at the first content top:
    // a full page of content ends at contentHeight = PAGE_HEIGHT, and
    // (PAGE_HEIGHT + PAGE_GAP) / (PAGE_HEIGHT + PAGE_GAP) = exactly 1 page.
    const calculatedPages = Math.max(
        pageBreakCount + 1,
        enginePageCount,
        Math.ceil((contentHeight + PAGE_GAP_PX) / (PAGE_HEIGHT_PX + PAGE_GAP_PX)),
        1,
    );
    const pageCount = calculatedPages;

    // ─── Forced re-pagination on LAYOUT-only changes ────────────────────
    // The AutoPagination plugin re-measures on every doc change, but zoom,
    // webfont loading and window resizes change layout WITHOUT changing the
    // doc. Stale decorations at stale metrics were a second overlap source
    // (content measured at zoom=1, displayed at zoom=1.5). Force a pass —
    // twice: immediately, and again after the reflow settles.
    useEffect(() => {
        if (!editor) return;
        let cancelled = false;
        const force = () => {
            if (cancelled || editor.isDestroyed) return;
            try {
                editor.view.dispatch(editor.state.tr.setMeta('forcePagination', true));
            } catch { /* editor torn down mid-force */ }
        };
        force();
        const t1 = setTimeout(force, 300);
        const t2 = setTimeout(force, 800);
        return () => { cancelled = true; clearTimeout(t1); clearTimeout(t2); };
    }, [editor, zoom]);

    useEffect(() => {
        if (!editor) return;
        let cancelled = false;
        const force = () => {
            if (cancelled || editor.isDestroyed) return;
            try {
                editor.view.dispatch(editor.state.tr.setMeta('forcePagination', true));
            } catch { /* ignore */ }
        };
        // Webfonts change text metrics once loaded — re-measure after.
        (document as any).fonts?.ready?.then?.(() => force()).catch?.(() => {});
        // Window resizes can reflow the content column.
        let resizeTimer: ReturnType<typeof setTimeout> | null = null;
        const onResize = () => {
            if (resizeTimer) clearTimeout(resizeTimer);
            resizeTimer = setTimeout(force, 250);
        };
        window.addEventListener('resize', onResize);
        return () => {
            cancelled = true;
            window.removeEventListener('resize', onResize);
            if (resizeTimer) clearTimeout(resizeTimer);
        };
    }, [editor]);

    // Track the current page based on the scroll position of the editor canvas.
    // Previously this was hardcoded to "Page 1 of N" — now it reflects where
    // the user's scroll position is.
    const [currentPage, setCurrentPage] = useState(1);
    const scrollAreaRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const el = scrollAreaRef.current;
        if (!el) return;
        const onScroll = () => {
            const scrollTop = el.scrollTop;
            const pageHeightWithGap = (PAGE_HEIGHT_PX + PAGE_GAP_PX) * zoom;
            const page = Math.min(pageCount, Math.max(1, Math.floor(scrollTop / pageHeightWithGap) + 1));
            setCurrentPage(page);
        };
        el.addEventListener('scroll', onScroll, { passive: true });
        return () => el.removeEventListener('scroll', onScroll);
    }, [zoom, pageCount]);

    // Global keyboard shortcuts for zoom (Ctrl+=, Ctrl+-, Ctrl+0)
    // and focus mode toggle (F11). These are window-level so they work
    // even when the editor isn't focused.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
                e.preventDefault();
                userZoomedRef.current = true;
                setZoom(z => Math.min(3.0, z + 0.1));
            } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
                e.preventDefault();
                userZoomedRef.current = true;
                setZoom(z => Math.max(0.3, z - 0.1));
            } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
                e.preventDefault();
                setZoom(1);
            } else if (e.key === 'F11') {
                e.preventDefault();
                setFocusMode(f => !f);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // ─── Zoom Isolation: Ctrl+wheel / trackpad pinch zoom the DOCUMENT ───
    // (2026-12-20 owner brief). Browsers deliver trackpad pinch as a
    // ctrlKey-modified wheel event. Without a handler here, Ctrl+wheel over
    // the page fell through to the BROWSER's page zoom and scaled the entire
    // application shell — ribbon, tab bar, action bar, everything.
    // The handler lives ONLY on the document scroll area, attached as a
    // native listener with `{ passive: false }` (React's onWheel is passive
    // and a preventDefault inside it would never stick). Plain wheel is
    // untouched — it scrolls the document exactly as before, and the shell
    // keeps native browser behaviour everywhere outside this element. The
    // footer % and View-tab zoom controls read the SAME zoom state, so they
    // stay in sync automatically.
    useEffect(() => {
        const el = document.getElementById('draftpro-scroll-area');
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            if (!(e.ctrlKey || e.metaKey)) return; // plain wheel scrolls natively
            e.preventDefault();
            // Mouse notches fire deltaY ≈ ±100; trackpad pinch sends small
            // deltas. Scale the step to the delta (≈10%/notch, 2–4% per
            // trackpad tick), clamped to the editor's 0.3–3.0 zoom ladder.
            const magnitude = Math.min(0.1, Math.max(0.02, Math.abs(e.deltaY) * 0.004));
            const direction = e.deltaY < 0 ? 1 : -1;
            userZoomedRef.current = true;
            setZoom(z => Math.min(3.0, Math.max(0.3, z + direction * magnitude)));
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, []);

    // Insertion Handlers
    const insertPlaceholder = () => {
        const val = modalInput.trim().toUpperCase();
        if (val && editor) {
            const cat = resolveCategory(val);
            editor.chain().focus().insertContent([{
                type: 'legalPlaceholder',
                attrs: { label: val, category: cat }
            }]).run();
            setActiveModal(null);
            setModalInput('');
        }
    };

    const insertLink = () => {
        if (editor) {
            if (modalInput === '') {
                editor.chain().focus().extendMarkRange('link').unsetLink().run();
            } else {
                editor.chain().focus().extendMarkRange('link').setLink({ href: modalInput }).run();
            }
            setActiveModal(null);
            setModalInput('');
        }
    };

    const handleSaveAsTemplate = () => {
        if (!editor) return;
        const name = modalInput.trim();
        if (!name) {
            addToast('Please enter a template name', { type: 'error' });
            return;
        }

        const placeholders: string[] = [];
        editor.state.doc.descendants(node => {
            if (node.type.name === 'legalPlaceholder') {
                placeholders.push(node.attrs.label);
            }
        });

        const newTemplate: any = {
            id: `temp-${Date.now()}`,
            firmId: appState.firmDetails.id,
            name,
            content: safeGetHTML(editor),
            createdAt: new Date().toISOString(),
            placeholders: Array.from(new Set(placeholders))
        };

        // Use the React context action (not the non-existent window.dataActions)
        if (addItem) {
            addItem('documentTemplates', newTemplate, 'Document Template');
            addToast(`Template "${name}" saved — you can reuse it via ALOA/ARIA or the Templates section in Settings.`, { type: 'success' });
            setActiveModal(null);
            setModalInput('');
        } else {
            addToast('Storage service unavailable. Please try again.', { type: 'error' });
        }
    };

    const insertTable = () => {
        if (editor) {
            editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
            setActiveModal(null);
        }
    };

    // ── AI Help for Placeholders ────────────────────────────────────────────
    // Opens ALOA/ARIA with context about the current document and the
    // specific placeholder the user needs help with.
    const handleAiHelpForPlaceholder = (label: string) => {
        if (!editor || editor.isDestroyed) return;
        // Assign this invocation a unique ID. After every await below, we
        // check whether `myRequestId` still matches `aiHelpRequestIdRef.current`.
        // If the user clicked another placeholder (or re-clicked this one) in
        // the meantime, the older request short-circuits instead of stomping
        // state set by the newer one.
        const myRequestId = ++aiHelpRequestIdRef.current;

        setAiHelpLabel(label);
        setAiHelpLoading(true);

        // Build a snippet of the document context (first 500 chars of plain text)
        let docContext = '';
        editor?.state.doc.descendants((node) => {
            if (node.isText && docContext.length < 500) {
                docContext += node.text || '';
            }
        });
        const truncatedContext = docContext.slice(0, 500);

        // Open ALOA/ARIA with context about this placeholder
        openWithContext({
            entityType: 'matter',
            entityId: 'draftpro-placeholder-help',
            entityName: title || 'Draft Document',
            payload: {
                placeholderLabel: label,
                documentContext: truncatedContext,
                signerContext: signerContext ? { signerName: signerContext.signerName, signerTitle: signerContext.signerTitle } : null,
            },
        });

        // Also try a quick inline AI suggestion
        (async () => {
            try {
                const { streamMessage } = await import('../../../services/aiService');
                if (myRequestId !== aiHelpRequestIdRef.current) return;
                const aiContext = {
                    appState,
                    currentUser: currentUser!,
                    currentHistoryEntry: null as any,
                    localFiles: [],
                    aloaXLibrary: [],
                    isFirmSearchEnabled: false,
                    searchBrain: undefined as any,
                };
                const prompt = `I'm drafting a document and need to fill the placeholder [${label}]. Based on the document context below, suggest a concise value for this placeholder. Reply with ONLY the suggested value, nothing else. If you can't determine a specific value, reply with a brief description of what should go there.\n\nDocument context: "${truncatedContext}"${signerContext ? `\nUser: ${signerContext.signerName}, ${signerContext.signerTitle}` : ''}`;

                let suggestion = '';
                await streamMessage(
                    [{ role: 'user' as const, content: prompt, id: 'ai-help' }],
                    aiContext,
                    (chunk) => {
                        // Capture chunks even if a newer request is in flight —
                        // we'll discard them via the post-await check below.
                        suggestion += chunk;
                    },
                    'flash'
                );
                if (myRequestId !== aiHelpRequestIdRef.current) return;

                if (suggestion.trim()) {
                    setAiHelpResult(prev => ({ ...prev, [label]: suggestion.trim() }));
                    addToast(`AI suggestion for [${label}] ready`, { type: 'info' });
                }
            } catch (err: any) {
                if (myRequestId !== aiHelpRequestIdRef.current) return;
                console.warn('AI help failed for placeholder:', err.message);
            } finally {
                // Only clear loading state if this is still the active request —
                // otherwise a newer placeholder request has its own loading flag
                // set, and clearing it here would prematurely hide its spinner.
                if (myRequestId === aiHelpRequestIdRef.current) {
                    setAiHelpLoading(false);
                    setAiHelpLabel(null);
                }
            }
        })();
    };

    // ─── Paragraph spacing / line spacing state (DraftPro upgrade) ────────
    // Read from the block the selection sits in, so the ribbon shows the real
    // document state (never a stale default) and applies changes to that block
    // only — the old buttons called selectAll() and reformatted everything.
    const activeBlockType = editor?.isActive('heading') ? 'heading' : 'paragraph';
    const activeBlockAttrs: any = editor?.getAttributes(activeBlockType) || {};
    const currentLineHeight: string = String(activeBlockAttrs.lineHeight || '1.0');
    const spacingPreset = LINE_SPACING_PRESETS.find((p) => p.value === currentLineHeight);
    const lineSpacingLabel = spacingPreset ? spacingPreset.label : currentLineHeight;
    const spaceBeforeLabel = String(activeBlockAttrs.spaceBefore || '0');
    const spaceAfterLabel = String(activeBlockAttrs.spaceAfter || '0');
    const adjustParagraphSpace = (side: 'before' | 'after') => {
        const current = parseInt(String(side === 'before' ? activeBlockAttrs.spaceBefore : activeBlockAttrs.spaceAfter || '0'), 10) || 0;
        const next = current >= 24 ? 0 : current + 6;   // 0 → 6 → 12 → 18 → 24 → 0 pt
        const value = next === 0 ? null : `${next}pt`;
        if (side === 'before') (editor?.chain().focus() as any).setSpaceBefore(value).run();
        else (editor?.chain().focus() as any).setSpaceAfter(value).run();
    };

    // if (!editor) return null; // Removed to prevent "black screen" during init

    return (
        <div className="flex flex-col h-full bg-slate-100 dark:bg-zinc-950 overflow-hidden font-sans">

            {/* ── Top bar (Title + Meta) — h-11 so the action bar + slimmed
                two-row ribbon read as one compact stack ── */}
            <div className={`flex-shrink-0 bg-white dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800 px-4 h-11 flex items-center justify-between ${Z_CLASS.panelRaise} no-print`}>
                <div className="flex items-center gap-3 min-w-0">
                    {/* ── Back button ─────────────────────────────────────────
                        Only shown when DraftPro is NOT in a dedicated new tab.
                        When a draft opens via window.open() (detected via
                        ?draftKey= + window.opener / window.name="draftpro-*"),
                        the parent app shell is still alive in another tab, so
                        a Back button here is redundant — the user just closes
                        this tab to return. Showing one would imply in-app
                        navigation that doesn't exist (this tab has no history).
                        When popup-blocked or on mobile, DraftPro opens in-place
                        and the Back button is essential to return to the app. */}
                    {!isInNewTab && (
                        <>
                            <button
                                onClick={() => {
                                    // Wrap the back navigation in the dirty-state guard.
                                    // If unsaved changes exist, the guard modal opens with
                                    // [Save & Leave] [Leave Without Saving] [Stay on Page].
                                    attemptNavigation('back', () => {
                                        if (onBack) { onBack(); return; }
                                        if (window.history.length > 1 && document.referrer && document.referrer.includes(window.location.origin)) {
                                            window.history.back();
                                        } else {
                                            window.location.href = '/';
                                        }
                                    });
                                }}
                                className="flex items-center gap-1 text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-white text-xs font-bold transition-colors"
                            >
                                <ChevronDown className="w-4 h-4 rotate-90" />
                                <span className="hidden sm:inline">Back</span>
                            </button>

                            <div className="w-px h-4 bg-slate-200 dark:bg-zinc-800" />
                        </>
                    )}

                    <input autoComplete="off" data-lpignore="true" 
                        value={title || ''}
                        onChange={e => onTitleChange?.(e.target.value)}
                        className="bg-transparent border-none outline-none text-sm font-bold text-slate-900 dark:text-white focus:ring-0 min-w-0 truncate max-w-[300px]"
                        placeholder="Untitled Document"
                    />

                    {!isSaved && (
                        <div className="flex items-center gap-1 text-3xs text-amber-500 font-bold uppercase tracking-widest bg-amber-50 dark:bg-amber-900/20 px-1.5 py-0.5 rounded">
                            <span className="w-1 h-1 bg-amber-500 rounded-full animate-pulse" />
                            Unsaved
                        </div>
                    )}

                    {/* ── Quick-access Undo/Redo (Word puts these in the title bar
                        Quick Access Toolbar — always visible, one glance away) ── */}
                    <div className="w-px h-5 bg-slate-200 dark:bg-zinc-800" />
                    <ToolbarBtn icon={Undo} onClick={() => editor?.chain().focus().undo().run()} disabled={!editor?.can().undo()} size="sm" label="Undo" />
                    <ToolbarBtn icon={Redo} onClick={() => editor?.chain().focus().redo().run()} disabled={!editor?.can().redo()} size="sm" label="Redo" />
                </div>

                <div className="flex items-center gap-2">
                    {/* Open in new tab — only relevant when not already in a new tab.
                        When DraftPro is already in its own dedicated tab (via
                        draftTabs), this button is redundant and confusing —
                        clicking it would just open another copy of the same draft.

                        PERSISTENCE: Before opening the new tab, we save the
                        current draft content to localStorage so the new tab
                        can load it. Without this, the new tab opens with an
                        empty editor because the draft content only exists in
                        this tab's in-memory state. */}
                    {!isInNewTab && !workspaceHosted && (
                        <button
                            onClick={() => {
                                // Save the current draft to localStorage so
                                // the new tab can pick it up.
                                let currentContent = '';
                                try { currentContent = safeGetHTML(editor); }
                                catch (e) { console.error('[DraftPro] getHTML failed on open-in-new-tab:', e); }
                                if (currentContent && currentContent !== '<p></p>' && persistDraftRef.current) {
                                    persistDraftRef.current(currentContent, title || 'Untitled Draft', draftPrompt);
                                }
                                // Build the URL with the draftKey so the new
                                // tab loads the saved draft (not a fresh one).
                                const url = new URL(window.location.href);
                                // If there's no draftKey in the URL yet, add one
                                // so the new tab knows to load from localStorage.
                                if (!url.searchParams.get('draftKey') && title) {
                                    // We need a stable key — use a hash of the title
                                    // + timestamp so it doesn't collide with other drafts.
                                    const key = `draft:general:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`;
                                    url.searchParams.set('draftKey', key);
                                    url.searchParams.set('title', encodeURIComponent(title));
                                }
                                // NAMED WINDOW (2026-09-23): a named tab lets
                                // the new tab detect it is a dedicated
                                // DraftPro tab (window.name check) so it can
                                // hide the Back button and offer Close
                                // instead. '_blank' tabs have no name and the
                                // detection used to misfire.
                                const tabName = `draftpro-${(url.searchParams.get('draftKey') || title || 'draft').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`;
                                window.open(url.toString(), tabName);
                            }}
                            className="flex items-center justify-center p-1.5 rounded-lg text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                            title="Open in new tab"
                            aria-label="Open in new tab"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                            </svg>
                        </button>
                    )}
                    {/* Print/PDF opens the PREVIEW DRAWER (owner acceptance
                        row 4: "Print/PDF (opens preview drawer)") — the real
                        print pipeline stays one click deeper, inside the
                        drawer's Print / PDF button. */}
                    <button
                        onClick={() => setShowPrintPreview(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 text-xs font-bold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all shadow-sm active:scale-95"
                        title="Print / PDF"
                    >
                        <Printer className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Print/PDF</span>
                    </button>
                    <button
                        onClick={handleManualSave}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 transition-all shadow-md active:scale-95"
                        title="Save"
                    >
                        <Save className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Save</span>
                    </button>
                    {/* ── Save & Close (2026-09-23 UX fix) ─────────────────────
                        The user's #1 editor complaint: after saving there was
                        no way out except the browser back button. This saves
                        (persistDraft runs on every edit anyway — this triggers
                        the vault save flow) and then closes: dedicated tab →
                        window.close(); in-place → go back to the app.
                        ui/ Button (variant='bare') per ADR-0004; className is
                        the verbatim design-token styling. */}
                    <Button
                        variant="bare"
                        onClick={() => attemptNavigation('close', handleCloseEditor)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-all shadow-md active:scale-95"
                        title="Save and close the editor"
                    >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span className="hidden sm:inline">Save &amp; Close</span>
                        <span className="sm:hidden">Done</span>
                    </Button>
                    {/* ── Close (X) — always visible, wired through the dirty guard */}
                    <Button
                        variant="bare"
                        onClick={() => attemptNavigation('close', handleCloseEditor)}
                        className="flex items-center justify-center p-1.5 rounded-lg text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                        title="Close editor"
                        aria-label="Close editor"
                    >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </Button>
                </div>
            </div>

            {/* ── (2026-12-20) The trivial-prompt hint banner was REMOVED.
                A blank open is a normal, clean editor state — no banner, no
                full-width hint strip. The upstream trivial-prompt suppression
                guard (WordProcessor shouldSuppress, the 2026-09-23
                phantom-document fix) is untouched and still prevents ALOA
                from inventing a document from a stray "hello". */}

            {/* ── VOICE → DRAFTPRO BUNDLE STRIP (owner spec 2026-11-19, §7) ──
                Bundle tabs (documents in dependency order), the non-printing
                counsel-review banner, placeholder navigation and the voice-edit
                diff panel. Everything here renders OUTSIDE the TipTap content
                tree, so none of it can leak into exports (AC6.2). */}
            {bundle && bundleTabs.length > 0 ? (
                <div className="flex-shrink-0">
                    {bundleTabs.length > 1 ? (
                        <BundleTabs tabs={bundleTabs} activeIndex={bundleDocIndex} onSelect={switchBundleDoc} />
                    ) : null}
                    <CounselReviewBanner noticePeriodConflict={noticePeriodConflict} />
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-white dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800">
                        <PlaceholderNav remaining={placeholderCount} onPrev={() => focusNextPlaceholder(-1)} onNext={() => focusNextPlaceholder(1)} />
                        <ToolbarBtn
                            icon={MicrophoneIcon}
                            label={voiceEditState === 'recording' ? 'Stop & Edit' : 'Voice Edit'}
                            onClick={() => void startVoiceEdit()}
                            size="lg"
                            className={voiceEditState === 'recording' ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-violet-600 dark:text-violet-400'}
                            disabled={!editor || voiceEditState === 'applying' || voiceEditState === 'reviewing'}
                        />
                    </div>
                    <VoiceEditPanel
                        proposal={voiceEditProposal}
                        busy={voiceEditState === 'applying'}
                        onAccept={acceptVoiceEdit}
                        onReject={rejectVoiceEdit}
                        onRetry={() => void retryVoiceEdit()}
                    />
                </div>
            ) : null}
            <AloaProposalPanel
                proposal={aloaProposal}
                busy={aloaBusyMode !== null}
                busyLabel={aloaBusyMode ? `${ALOA_MODE_LABEL[aloaBusyMode]}ing` : 'Processing'}
                tracking={tracking}
                onReplace={applyAloaReplace}
                onInsertBelow={applyAloaInsertBelow}
                onCopy={() => { /* copy is handled inside the panel */ }}
                onReject={rejectAloaProposal}
                onRetry={retryAloaProposal}
            />

            {/* ── Ribbon Toolbar (hidden in Focus Mode — press F11 to toggle) ──
                Organized into clear functional groups with visual dividers:
                File | Font | Paragraph | Insert | Tools | AI | Zoom
                Each group is separated by a thin vertical divider for
                better visual scannability. */}
            {!focusMode && workspaceMode === 'new' && (
                <DraftProRibbon
                    editor={editor}
                    title={title || 'Untitled Document'}
                    documentProfile={guessDocumentProfile(title).id}
                    isSaved={isSaved}
                    isDrafting={isDrafting}
                    isSavingFile={isSavingFile}
                    isProperty={isProperty}
                    showAiPulse={showAiPulse}
                    placeholderCount={placeholderCount}
                    hasCitations={!!citations}
                    hasBundle={!!bundle}
                    watermark={watermark}
                    setWatermark={setWatermark}
                    pageNumberConfig={pageNumberConfig}
                    setPageNumberConfig={setPageNumberConfig}
                    zoom={zoom}
                    setZoom={setZoom}
                    setFocusMode={setFocusMode}
                    outlineOpen={outlineOpen}
                    setOutlineOpen={setOutlineOpen}
                    onClassicMode={() => setWorkspaceModePersisted('classic')}
                    tracking={tracking}
                    changeCount={changeCount}
                    commentCount={commentCount}
                    hasSelection={hasSelection}
                    actions={{
                        toggleTracking: () => editor?.chain().focus().toggleTrackChanges().run(),
                        acceptAllChanges: () => editor?.chain().focus().acceptChange().run(),
                        rejectAllChanges: () => editor?.chain().focus().rejectChange().run(),
                        openReview: (view) => { setReviewGateMode(false); setReviewView(view); },
                        newComment: () => setReviewView('comments'),
                        insertFootnote: () => { editor?.chain().focus().setFootnote('').run(); setFocusFootnotePos(0); setReviewView('notes'); },
                        insertLetterhead: handleInsertLetterhead,
                        removeLetterhead: handleRemoveLetterhead,
                        aloaOnSelection: (mode) => { void runAloaOnSelection(mode); },
                        newDoc: handleNewDocument,
                        save: handleManualSave,
                        print: handlePrint,
                        preview: () => setShowPrintPreview(true),
                        exportFile: (format) => { void saveAsFile(format); },
                        redraft: () => { setRedraftContext(''); setActiveModal('redraft'); },
                        autoFormat: () => setActiveModal('auto_format_rules'),
                        fillPlaceholders: () => setActiveModal('fill_placeholders'),
                        navigatePlaceholder: (dir) => focusNextPlaceholder(dir),
                        insertCitationsToFooter: handleInsertCitationsToFooter,
                        voiceEdit: () => void startVoiceEdit(),
                        openHeaderDesigner: () => setIsHeaderDesignerOpen(true),
                        notify: (message, kind) => addToast(message, { type: kind === 'error' ? 'error' : kind === 'success' ? 'success' : 'info' }),
                        openDraftModal: (modal, prefillInput) => {
                            if (prefillInput !== undefined) setModalInput(prefillInput);
                            setActiveModal(modal);
                            if (modal === 'link') setTimeout(() => modalRef.current?.focus(), 50);
                        },
                    }}
                />
            )}
            {!focusMode && workspaceMode === 'classic' && (
            <div className="flex-shrink-0 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-md border-b border-slate-200 dark:border-zinc-800 shadow-sm z-50">
                {/* Ribbon — ONE LINE, compact. Uses overflow-x-auto as a
                    fallback for very narrow screens, but the compact
                    sizing should fit everything on one line on desktop. */}
                <div className="flex items-stretch gap-0 px-0.5 py-0.5 overflow-x-auto custom-scrollbar no-scrollbar">

                    <ToolbarGroup label="File">
                        <ToolbarBtn icon={NewDocumentIcon} label="New" onClick={handleNewDocument} size="lg" disabled={!editor || isDrafting} />
                        <ToolbarBtn icon={Save} label="Save" onClick={handleManualSave} size="lg" disabled={isSaved || !editor || isDrafting} />
                        <div className="flex flex-col gap-0.5">
                            <ToolbarBtn icon={Undo} onClick={() => editor?.chain().focus().undo().run()} disabled={!editor?.can().undo()} size="sm" label="Undo" />
                            <ToolbarBtn icon={Redo} onClick={() => editor?.chain().focus().redo().run()} disabled={!editor?.can().redo()} size="sm" label="Redo" />
                        </div>
                        <ToolbarBtn icon={Printer} onClick={handlePrint} size="sm" label="Print" />
                        {/* Print Preview — slide-in drawer with live A4 preview */}
                        <ToolbarBtn
                            icon={Eye}
                            label="Preview"
                            onClick={() => setShowPrintPreview(true)}
                            size="lg"
                            disabled={!editor}
                        />
                        {/* DOCX Export — saves to Documents section AND downloads */}
                        <ToolbarBtn
                            icon={DownloadIcon}
                            label={isSavingFile ? "…" : "DOCX"}
                            onClick={() => saveAsFile('docx')}
                            size="lg"
                            disabled={!editor || isDrafting || isSavingFile}
                        />
                        {/* PDF Export — saves to Documents section AND downloads */}
                        <ToolbarBtn
                            icon={DownloadIcon}
                            label={isSavingFile ? "…" : "PDF"}
                            onClick={() => saveAsFile('pdf')}
                            size="lg"
                            disabled={!editor || isDrafting || isSavingFile}
                        />
                        <ToolbarBtn
                            icon={PageBreakIcon}
                            label="Page Break"
                            onClick={() => editor?.chain().focus().setPageBreak().run()}
                            size="lg"
                            disabled={!editor}
                        />
                        {/* Watermark dropdown — click-to-toggle (not hover).
                            ROUND 47: the shared Menu primitive — portaled to
                            body, measured + clamped — the ribbon's
                            overflow-x-auto strip can never clip it. */}
                        <div ref={watermarkAnchorRef} className="relative">
                            <ToolbarBtn
                                icon={Shield}
                                label="Watermark"
                                onClick={() => setOpenDropdown(openDropdown === 'watermark' ? null : 'watermark')}
                                size="lg"
                                className={watermark ? 'text-red-500' : ''}
                                disabled={!editor}
                            />
                            <Menu
                                anchorRef={watermarkAnchorRef}
                                open={openDropdown === 'watermark'}
                                onClose={() => setOpenDropdown(null)}
                                minWidth={140}
                                ariaLabel="Watermark"
                            >
                                {['DRAFT', 'CONFIDENTIAL', 'WITHOUT PREJUDICE', 'PRIVATE & CONFIDENTIAL'].map(wm => (
                                    <button
                                        key={wm}
                                        onClick={() => { setWatermark(watermark === wm ? null : wm); setOpenDropdown(null); }}
                                        className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${watermark === wm ? 'font-bold text-red-500' : 'text-slate-600 dark:text-zinc-400'}`}
                                    >
                                        {wm}
                                    </button>
                                ))}
                                {watermark && (
                                    <>
                                        <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />
                                        <button
                                            onClick={() => { setWatermark(null); setOpenDropdown(null); }}
                                            className="block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500"
                                        >
                                            Remove Watermark
                                        </button>
                                    </>
                                )}
                            </Menu>
                        </div>

                        {/* Page Number dropdown — click-to-toggle (not hover).
                            ROUND 47: shared Menu primitive (portal + clamp). */}
                        <div ref={pageNumberAnchorRef} className="relative">
                            <ToolbarBtn
                                icon={HashIcon}
                                label="Page #"
                                onClick={() => setOpenDropdown(openDropdown === 'pageNumber' ? null : 'pageNumber')}
                                size="lg"
                                className={pageNumberConfig.enabled ? 'text-blue-600 dark:text-blue-400' : ''}
                                disabled={!editor}
                            />
                            <Menu
                                anchorRef={pageNumberAnchorRef}
                                open={openDropdown === 'pageNumber'}
                                onClose={() => setOpenDropdown(null)}
                                minWidth={200}
                                ariaLabel="Page numbers"
                            >
                                {/* Toggle on/off */}
                                <label className="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={pageNumberConfig.enabled}
                                        onChange={(e) => setPageNumberConfig(prev => ({ ...prev, enabled: e.target.checked }))}
                                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                    />
                                    <span className="font-semibold text-slate-700 dark:text-zinc-300">Show page numbers</span>
                                </label>

                                <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />

                                {/* Position */}
                                <p className="px-3 py-1 text-2xs uppercase font-bold text-slate-400">Position</p>
                                {([
                                    { val: 'bottom-center', label: 'Bottom Center' },
                                    { val: 'bottom-right', label: 'Bottom Right' },
                                    { val: 'bottom-left', label: 'Bottom Left' },
                                    { val: 'none', label: 'Hidden' },
                                ] as const).map(pos => (
                                    <button
                                        key={pos.val}
                                        onClick={() => setPageNumberConfig(prev => ({ ...prev, position: pos.val, enabled: pos.val !== 'none' }))}
                                        className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${pageNumberConfig.position === pos.val ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-zinc-400'}`}
                                    >
                                        {pos.label}
                                    </button>
                                ))}

                                <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />

                                {/* Format */}
                                <p className="px-3 py-1 text-2xs uppercase font-bold text-slate-400">Format</p>
                                {([
                                    { val: 'page-of', label: 'Page 1 of 5' },
                                    { val: 'page-only', label: 'Page 1' },
                                    { val: 'dash', label: '- 1 -' },
                                    { val: 'number-only', label: '1' },
                                ] as const).map(fmt => (
                                    <button
                                        key={fmt.val}
                                        onClick={() => setPageNumberConfig(prev => ({ ...prev, format: fmt.val }))}
                                        className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${pageNumberConfig.format === fmt.val ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-zinc-400'}`}
                                    >
                                        {fmt.label}
                                    </button>
                                ))}

                                <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />

                                {/* Start from */}
                                <p className="px-3 py-1 text-2xs uppercase font-bold text-slate-400">Start from</p>
                                <div className="flex items-center gap-2 px-3 py-1.5">
                                    <button
                                        onClick={() => setPageNumberConfig(prev => ({ ...prev, startFrom: Math.max(1, prev.startFrom - 1) }))}
                                        className="w-6 h-6 rounded bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-600 flex items-center justify-center text-xs font-bold"
                                    >
                                        −
                                    </button>
                                    <span className="text-xs font-semibold text-slate-700 dark:text-zinc-300 w-6 text-center">{pageNumberConfig.startFrom}</span>
                                    <button
                                        onClick={() => setPageNumberConfig(prev => ({ ...prev, startFrom: prev.startFrom + 1 }))}
                                        className="w-6 h-6 rounded bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-600 flex items-center justify-center text-xs font-bold"
                                    >
                                        +
                                    </button>
                                </div>
                            </Menu>
                        </div>
                    </ToolbarGroup>

                    <ToolbarGroup label="Font">
                        <div className="flex flex-col gap-1 min-w-[140px]">
                            {/* Font Family Selector */}
                            <div className="relative group">
                                <select
                                    className="w-full text-2xs h-6 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none pr-4"
                                    onChange={(e) => editor?.chain().focus().setFontFamily(e.target.value).run()}
                                    value={editor?.getAttributes('textStyle').fontFamily || "'Times New Roman', serif"}
                                    disabled={!editor}
                                >
                                    {FONTS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                                </select>
                                <ChevronDown className="absolute right-1 top-1.5 w-3 h-3 text-slate-400 pointer-events-none" />
                            </div>

                            <div className="flex items-center gap-1">
                                {/* Font Size Selector */}
                                <div className="relative">
                                    <select
                                        className="w-14 text-2xs h-6 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none pr-4"
                                        onChange={(e) => (editor?.chain().focus() as any).setFontSize(`${e.target.value}pt`).run()}
                                        value={(editor?.getAttributes('textStyle').fontSize || '12pt').replace('pt', '')}
                                        disabled={!editor}
                                    >
                                        {FONT_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
                                    </select>
                                    <ChevronDown className="absolute right-1 top-1.5 w-3 h-3 text-slate-400 pointer-events-none" />
                                </div>

                                <ToolbarBtn icon={Eraser} onClick={() => editor?.chain().focus().unsetAllMarks().run()} size="sm" label="Clear Format" disabled={!editor} />

                                {/* Color Picker (Simplified) */}
                                <input autoComplete="off" data-lpignore="true" 
                                    type="color"
                                    className="w-6 h-6 p-0 border-0 bg-transparent cursor-pointer rounded overflow-hidden"
                                    onChange={(e) => editor?.chain().focus().setColor(e.target.value).run()}
                                    title="Text Color"
                                    disabled={!editor}
                                />
                            </div>
                        </div>

                        <div className="flex flex-wrap gap-0.5 w-[126px] ml-1">
                            <ToolbarBtn icon={Bold} label="Bold" onClick={() => editor?.chain().focus().toggleBold().run()} active={editor?.isActive('bold')} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={Italic} label="Italic" onClick={() => editor?.chain().focus().toggleItalic().run()} active={editor?.isActive('italic')} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={UnderlineIcon} label="Underline" onClick={() => editor?.chain().focus().toggleUnderline().run()} active={editor?.isActive('underline')} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={StrikethroughIcon} label="Strikethrough" onClick={() => editor?.chain().focus().toggleStrike().run()} active={editor?.isActive('strike')} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={SubscriptIcon} label="Subscript" onClick={() => editor?.chain().focus().toggleSubscript().run()} active={editor?.isActive('subscript')} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={SuperscriptIcon} label="Superscript" onClick={() => editor?.chain().focus().toggleSuperscript().run()} active={editor?.isActive('superscript')} size="sm" disabled={!editor} />
                        </div>

                        {/* Highlight / Background Color Picker */}
                        <div className="flex flex-col items-center gap-0.5 ml-1">
                            <div className="relative group">
                                <input autoComplete="off" data-lpignore="true"
                                    type="color"
                                    className="w-6 h-6 p-0 border border-slate-200 dark:border-zinc-700 bg-transparent cursor-pointer rounded overflow-hidden"
                                    onChange={(e) => editor?.chain().focus().toggleHighlight({ color: e.target.value }).run()}
                                    title="Highlight Color"
                                    disabled={!editor}
                                />
                            </div>
                            <button
                                onMouseDown={e => { e.preventDefault(); editor?.chain().focus().unsetHighlight().run(); }}
                                className="text-3xs text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 font-medium"
                                title="Remove Highlight"
                                disabled={!editor}
                            >
                                Clear
                            </button>
                        </div>
                    </ToolbarGroup>

                    <ToolbarGroup label="Paragraph">
                        <div className="grid grid-cols-4 gap-0.5">
                            <ToolbarBtn icon={AlignLeft} label="Align Left" onClick={() => editor?.chain().focus().setTextAlign('left').run()} active={editor?.isActive({ textAlign: 'left' })} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={AlignCenter} label="Align Center" onClick={() => editor?.chain().focus().setTextAlign('center').run()} active={editor?.isActive({ textAlign: 'center' })} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={AlignRight} label="Align Right" onClick={() => editor?.chain().focus().setTextAlign('right').run()} active={editor?.isActive({ textAlign: 'right' })} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={AlignJustify} label="Align Justify" onClick={() => editor?.chain().focus().setTextAlign('justify').run()} active={editor?.isActive({ textAlign: 'justify' })} size="sm" disabled={!editor} />

                            <ToolbarBtn icon={List} label="Bullet List" onClick={() => editor?.chain().focus().toggleBulletList().run()} active={editor?.isActive('bulletList')} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={ListOrdered} label="Numbered List" onClick={() => editor?.chain().focus().toggleOrderedList().run()} active={editor?.isActive('orderedList')} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={Outdent} label="Outdent" onClick={() => editor?.chain().focus().liftListItem('listItem').run()} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={Indent} label="Indent" onClick={() => editor?.chain().focus().sinkListItem('listItem').run()} size="sm" disabled={!editor} />
                        </div>

                        <div className="flex flex-col gap-1 ml-1 h-full">
                            {/* ── Line spacing (selection-aware) ──────────────────
                                DraftPro upgrade: the old three buttons called
                                selectAll(), so they reformatted the WHOLE document
                                whatever the selection. These apply to the current
                                selection's blocks only (no selection = the caret's
                                paragraph), the current value is shown on the button,
                                and paragraph space before/after are real document
                                attributes (extensions/ParagraphSpacing) so they
                                persist, paginate, export and undo. */}
                            <div className="flex gap-0.5 items-center">
                                <ToolbarBtn
                                    icon={LineSpacingIcon}
                                    label={`Line spacing: ${lineSpacingLabel} (click to change)`}
                                    onClick={() => {
                                        const next = LINE_SPACING_PRESETS[(LINE_SPACING_PRESETS.findIndex((p) => p.value === currentLineHeight) + 1) % LINE_SPACING_PRESETS.length];
                                        (editor?.chain().focus() as any).setLineHeight(next.value).run();
                                    }}
                                    size="sm"
                                    disabled={!editor}
                                    className="!w-auto !px-1"
                                >
                                    <span className="ml-0.5 text-2xs font-semibold whitespace-nowrap">{lineSpacingLabel}</span>
                                </ToolbarBtn>
                                <ToolbarBtn
                                    icon={ArrowUpIcon}
                                    label={`Paragraph space before: ${spaceBeforeLabel} (click to increase)`}
                                    onClick={() => adjustParagraphSpace('before')}
                                    size="sm"
                                    disabled={!editor}
                                />
                                <ToolbarBtn
                                    icon={ArrowDownIcon}
                                    label={`Paragraph space after: ${spaceAfterLabel} (click to increase)`}
                                    onClick={() => adjustParagraphSpace('after')}
                                    size="sm"
                                    disabled={!editor}
                                />
                                <ToolbarBtn
                                    icon={ResetIcon}
                                    label="Reset paragraph spacing and line spacing"
                                    onClick={() => (editor?.chain().focus() as any).unsetParagraphSpacing().unsetLineHeight().run()}
                                    size="sm"
                                    disabled={!editor}
                                />
                            </div>
                            <div className="relative group mt-auto">
                                <select
                                    className="w-28 text-2xs h-6 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none"
                                    onChange={(e) => {
                                        const level = parseInt(e.target.value);
                                        if (level === 0) editor?.chain().focus().setParagraph().run();
                                        else editor?.chain().focus().toggleHeading({ level: level as any }).run();
                                    }}
                                    value={
                                        editor?.isActive('heading', { level: 1 }) ? 1 :
                                            editor?.isActive('heading', { level: 2 }) ? 2 :
                                                editor?.isActive('heading', { level: 3 }) ? 3 : 0
                                    }
                                    disabled={!editor}
                                >
                                    <option value="0">Normal</option>
                                    <option value="1">Heading 1</option>
                                    <option value="2">Heading 2</option>
                                    <option value="3">Heading 3</option>
                                </select>
                            </div>
                        </div>
                    </ToolbarGroup>

                    <ToolbarGroup label={isProperty ? 'Portfolio' : 'Insert'}>
                        <ToolbarBtn icon={LinkIcon} label="Link" onClick={() => { setModalInput(editor?.getAttributes('link').href || ''); setActiveModal('link'); setTimeout(() => modalRef.current?.focus(), 50); }} size="lg" active={editor?.isActive('link')} disabled={!editor} />
                        <ToolbarBtn icon={ImageIcon} label="Image" onClick={() => setActiveModal('image')} size="lg" disabled={!editor} />
                        <ToolbarBtn icon={TableIcon} label="Table" onClick={() => setActiveModal('table')} size="lg" disabled={!editor} />
                        <ToolbarBtn icon={Type} label="Placeholder" onClick={() => setActiveModal('placeholder')} size="lg" className="text-amber-600 dark:text-amber-400" disabled={!editor} />
                    </ToolbarGroup>

                    <ToolbarGroup label={isProperty ? 'Drafting' : 'Legal Tools'}>
                        <ToolbarBtn icon={DocumentHeaderIcon} label="Header" onClick={() => setIsHeaderDesignerOpen(true)} size="lg" />
                        <ToolbarBtn icon={DocumentHeaderIcon} label="Caption & Parties" onClick={() => setShowCaptionPanel(true)} size="lg" />
                        <ToolbarBtn icon={Scissors} label={`Fill (${placeholderCount})`} onClick={() => setActiveModal('fill_placeholders')} size="lg" className="text-amber-600 dark:text-amber-400" />
                        <ToolbarBtn
                            icon={Plus}
                            label="Parties"
                            onClick={() => {
                                if (!editor) return;
                                // Detect if this is a court process (litigation) or a letter/notice
                                const docTitle = (title || '').toLowerCase();
                                const html = safeGetHTML(editor).toLowerCase();
                                const isCourtProcess = /suit|motion|affidavit|pleading|originating|summons|petition|court|in the high court|in the magistrate|in the federal high court/.test(docTitle + html);

                                if (isCourtProcess) {
                                    // For court processes: insert a parties group (CLAIMANTS/DEFENDANTS bracket)
                                    editor.chain().focus().insertContent('<div data-type="legal-parties-group"><p>Party Name</p></div>').run();
                                } else {
                                    // For letters/notices: insert a signature block
                                    editor.chain().focus().insertContent(
                                        '<p style="text-align: right;"><br></p>' +
                                        '<p style="text-align: right;"><strong>Yours faithfully,</strong></p>' +
                                        '<p style="text-align: right;"><br></p>' +
                                        '<p style="text-align: right;">_______________________________</p>' +
                                        '<p style="text-align: right;"><strong>[SIGNATORY NAME]</strong></p>' +
                                        '<p style="text-align: right;">[SIGNATORY TITLE]</p>' +
                                        '<p style="text-align: right;">[FIRM NAME]</p>'
                                    ).run();
                                }
                            }}
                            size="lg" className="text-indigo-600" />
                        <ToolbarBtn icon={Save} label="Template" onClick={() => { setModalInput(title || ''); setActiveModal('save_template'); }} size="lg" className="text-primary-600" />
                    </ToolbarGroup>

                    {/* ── DraftPro AI — Redraft + Auto-Format grouped together ──
                        Both AI features use the SAME ToolbarBtn component with
                        size="lg" so they have identical shape, size, and styling.
                        Only the icon color differs (blue for Redraft, emerald for
                        Auto-Format) — matching the pattern used in other groups
                        (e.g. amber for Placeholder/Fill in Insert/Legal Tools). */}
                    <ToolbarGroup label="DraftPro AI" variant="ai">
                        <div className={showAiPulse ? 'draftpro-ai-pulse' : ''}>
                            <ToolbarBtn
                                icon={RedraftIcon}
                                label="Redraft"
                                onClick={() => { setRedraftContext(''); setActiveModal('redraft'); }}
                                size="lg"
                                disabled={!editor || isDrafting}
                                className="text-blue-600 dark:text-blue-400"
                            />
                        </div>
                        {!isProperty && (
                            <div className={showAiPulse ? 'draftpro-ai-pulse' : ''}>
                                <ToolbarBtn
                                    icon={Wand}
                                    label="Auto-Format"
                                    onClick={() => setActiveModal('auto_format_rules')}
                                    size="lg"
                                    className="text-emerald-600 dark:text-emerald-400"
                                />
                            </div>
                        )}
                    </ToolbarGroup>

                    <div className="flex-1" />

                </div>
            </div>
            )}

            {/* ══ Editor Canvas — True Page Sheet Rendering ══
                The canvas has a darker gray background (#e2e8f0) so the white
                page sheets appear to float on it like a document on a desk.
                The page is detached from the ribbon via pt-32 (128px) — a
                generous gap that makes it clear the page is NOT glued to
                the toolbar but floats independently in center stage. */}
            <div className="flex flex-1 min-h-0">
            {!focusMode && workspaceMode === 'new' && outlineOpen && (
                <DocumentOutline editor={editor} onClose={() => setOutlineOpen(false)} />
            )}
            {!focusMode && reviewView && (
                <DocumentReviewPanel
                    editor={editor}
                    view={reviewView}
                    onViewChange={(v) => { setReviewView(v); }}
                    onClose={() => { setReviewView(null); setReviewGateMode(false); }}
                    baselineHtml={baselineHtmlRef.current ?? ''}
                    onRebaseline={() => { if (editor) baselineHtmlRef.current = safeGetHTML(editor); addToast('Comparison baseline reset to the current text.', { type: 'info' }); }}
                    resolveAutoFill={(label) => resolveAutoFill(label, appState.matters?.find((m: any) => m.id === linkedMatterId), undefined, undefined, appState.firmDetails)}
                    filledThisSession={Math.max(0, initialPlaceholderCount - placeholderCount)}
                    allowUnfilledPlaceholders={allowUnfilledPlaceholders}
                    onFillPlaceholders={() => setActiveModal('fill_placeholders')}
                    onContinue={() => {
                        // Explicit user decision: run the gated print/export once.
                        gateBypassRef.current = true;
                        setReviewGateMode(false);
                        const action = pendingFinalActionRef.current;
                        pendingFinalActionRef.current = null;
                        action?.();
                    }}
                    gateMode={reviewGateMode}
                    focusFootnotePos={focusFootnotePos}
                />
            )}
            {/* §3.1 host for the docked self-review panel (portaled from below so
                the panel sits IN-FLOW beside the page — it can never cover it). */}
            <div id="draftpro-review-panel-host" className="contents" />
            <div
                className="flex-1 overflow-y-auto overflow-x-auto custom-scrollbar bg-slate-200 dark:bg-zinc-800"
                id="draftpro-scroll-area"
                ref={scrollAreaRef}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
            >
                {/*
                 * Layout space holder: its size is the scaled total height of all pages.
                 * The scale() transform on the inner div doesn't affect layout flow,
                 * so we must manually reserve the correct scaled height here.
                 *
                 * R80: the top padding is pt-6 (was pt-32/128px) — the old
                 * "premium detach" read, on the landing capture and in the
                 * app, as a dead gap above the document (owner: "the typing
                 * of the words should be shifted upwards"). The page keeps a
                 * small breath under the ribbon instead of floating.
                 */}
                <div
                    className="flex justify-center mb-6 shrink-0 pt-6"
                    style={{
                        // BALANCED GUTTERS (2026-12-20): ≈24px above AND ≈32px
                        // below. The scale wrapper is absolutely positioned, so
                        // its top offset (not padding) creates the visible top
                        // gap — +24 here and +24 in the reserved height below.
                        width: `${PAGE_WIDTH_PX * zoom}px`,
                        minHeight: `${(PAGE_HEIGHT_PX * pageCount + PAGE_GAP_PX * Math.max(0, pageCount - 1)) * zoom + 24}px`,
                        // Inline shorthand (centring) overrides the mb-6 class —
                        // the 24px bottom margin must live HERE to actually apply.
                        margin: '0 auto 24px',
                        position: 'relative',
                        paddingBottom: `${8 * zoom}px`,
                    }}
                >
                    {/* Scale wrapper — everything inside scales uniformly */}
                    <div
                        data-dp-scale="true"
                        className="origin-top shrink-0"
                        style={{
                            width: `${PAGE_WIDTH_PX}px`,
                            transform: `scale(${zoom})`,
                            transformOrigin: 'top center',
                            position: 'absolute',
                            // 24px top gutter: an absolute child anchors at the
                            // padding EDGE, so the holder's pt-6 alone never
                            // showed — the offset must live HERE.
                            top: 24,
                            left: '50%',
                            marginLeft: `${-(PAGE_WIDTH_PX / 2)}px`,
                        }}
                    >
                        {/* ── True Page Sheets (structural, not decorative) ── */}
                        <div ref={pageSheetsContainerRef} className="flex flex-col" data-dp-page-sheets="true" style={{ gap: `${PAGE_GAP_PX}px` }}>
                            {Array.from({ length: pageCount }).map((_, i) => (
                                <div
                                    key={i}
                                    /* Paper is paper in EVERY theme — literal white
                                       (Word dark mode shows white pages). The old
                                       bg-white utility resolves through the theme
                                       engine (--color-white flips dark), which
                                       turned the sheet into a transparent/dark
                                       slab — the "coloured panel" the owner saw. */
                                    data-dp-page-sheet="true"
                                    data-dp-page-index={i}
                                    className="draftpro-page-sheet paper-surface border border-slate-200 relative shrink-0 overflow-hidden print:shadow-none"
                                    style={{
                                        width: `${PAGE_WIDTH_PX}px`,
                                        height: `${PAGE_HEIGHT_PX}px`,
                                        backgroundColor: '#ffffff',
                                        boxShadow: '0 1px 3px rgba(15,23,42,0.12), 0 10px 28px rgba(15,23,42,0.14)',
                                    }}
                                >
                                    {/* ── Letterhead / Header ──
                                        DEDUPE (2026-12-27): the band hides
                                        itself when the document content already
                                        carries an in-content letterhead block
                                        (Insert Letterhead / AST-generated) — one
                                        letterhead per document, never two. */}
                                    {canvasHasLetterheadBand && (i === 0 || appState.firmDetails.settings?.headerConfig?.showOnAllPages) && (
                                        <div
                                            className="absolute left-0 right-0 top-0 z-10 pointer-events-none"
                                            style={{ height: `${PAGE_CONTENT_PADDING_PX + HEADER_HEIGHT_PX}px` }}
                                        >
                                            <HeaderRenderer config={appState.firmDetails.settings?.headerConfig} />
                                        </div>
                                    )}

                                    {/* ── Watermark (DRAFT, CONFIDENTIAL, etc.) ──
                                        Renders a large, semi-transparent, rotated
                                        text overlay on every page. Jurisdiction-neutral. */}
                                    {watermark && (
                                        <div
                                            className="absolute inset-0 z-5 flex items-center justify-center pointer-events-none select-none"
                                            style={{ zIndex: 5 }}
                                        >
                                            <span
                                                style={{
                                                    fontSize: '120px',
                                                    fontWeight: '900',
                                                    color: 'rgba(220, 38, 38, 0.12)',
                                                    transform: 'rotate(-35deg)',
                                                    whiteSpace: 'nowrap',
                                                    letterSpacing: '0.1em',
                                                }}
                                            >
                                                {watermark}
                                            </span>
                                        </div>
                                    )}

                                    {/* ── Page Number Footer ──
                                        Opt-in only (DraftPro upgrade): the stamp
                                        is document content and must never be
                                        injected into a document that did not ask
                                        for it. It renders BELOW the body layer
                                        (z-15 < the editor's z-20) and with NO
                                        opaque background, so it can never paint
                                        over body text and “slice” a line. */}
                                    {pageNumberConfig.enabled && pageNumberConfig.position !== 'none' && (
                                        <div
                                            className={`absolute ${Z_CLASS.pageStamp} pointer-events-none print:hidden ${
                                                pageNumberConfig.position === 'bottom-center' ? 'left-0 right-0 text-center' :
                                                pageNumberConfig.position === 'bottom-right' ? 'right-0 text-right pr-8' :
                                                pageNumberConfig.position === 'bottom-left' ? 'left-0 text-left pl-8' : ''
                                            }`}
                                            style={{
                                                // Inside the bottom margin reserve, never over the printable body.
                                                bottom: `${Math.max(4, PAGE_MARGIN_PX / 3)}px`,
                                                fontSize: '10px',
                                                color: '#94a3b8',
                                                fontWeight: '700',
                                                letterSpacing: '0.15em',
                                                textTransform: 'uppercase',
                                                // No background: text must never be covered by a stamp.
                                                backgroundColor: 'transparent',
                                                padding: '0 8px',
                                            }}
                                        >
                                            {(() => {
                                                const num = i + pageNumberConfig.startFrom;
                                                switch (pageNumberConfig.format) {
                                                    case 'page-of': return `Page ${num} of ${pageCount + pageNumberConfig.startFrom - 1}`;
                                                    case 'page-only': return `Page ${num}`;
                                                    case 'dash': return `- ${num} -`;
                                                    case 'number-only': return `${num}`;
                                                    default: return `Page ${num} of ${pageCount}`;
                                                }
                                            })()}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>

                        {/* ── Editor Content Overlay ──
                         * The single TipTap editor flows over all page sheets.
                         * Padding pushes content into the correct margin zones.
                         * pageBreak nodes use CSS break-after so content visually
                         * respects page boundaries.
                         */}
                        <div
                            ref={editorWrapRef}
                            className="absolute inset-0 z-20 pointer-events-none"
                            data-dp-editor-overlay="true"
                            style={{
                                top: 0,
                                left: 0,
                                right: 0,
                            }}
                        >
                            <div
                                className="pointer-events-auto"
                                data-dp-editor-padding="true"
                                style={{
                                    paddingLeft:  `${PAGE_CONTENT_PADDING_PX}px`,
                                    paddingRight: `${PAGE_CONTENT_PADDING_PX}px`,
                                    // First page: push content below the letterhead —
                                    // but only the real 1-inch print margin when no
                                    // letterhead is configured (R80: no fake empty
                                    // header band; the typing starts higher).
                                    paddingTop: `${PAGE_CONTENT_PADDING_PX + (canvasHasLetterheadBand ? HEADER_HEIGHT_PX : 0)}px`,
                                    // Bottom padding so last page has room
                                    paddingBottom: `${PAGE_CONTENT_PADDING_PX + FOOTER_HEIGHT_PX}px`,
                                }}
                            >
                                {!editor && (
                                    <div className="flex items-center justify-center h-40">
                                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
                                    </div>
                                )}
                                <EditorContent editor={editor} />
                                {isDrafting && (
                                    <GenerationOverlay
                                        label="Preparing your document..."
                                        onCancel={() => {
                                            // Just cancel — stop the draft.
                                            // The user can click Redraft in the toolbar
                                            // if they want to try again.
                                            (window as any).stopDrafting?.();
                                        }}
                                    />
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            </div>

            {/* ── Bottom Status Bar ──────────────────────────────────────────
                Slim status bar with word/char count + zoom controls.
                Keeps the ribbon thin by moving these readouts here. */}
            <div className="flex-shrink-0 h-7 bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 flex items-center justify-between px-4 text-2xs text-slate-500 dark:text-zinc-500 no-print">
                <div className="flex items-center gap-4">
                    <span className="font-medium">
                        {editor?.storage.characterCount.words() || 0} words
                    </span>
                    <span className="text-slate-300 dark:text-zinc-700">·</span>
                    <span className="font-medium">
                        {editor?.storage.characterCount.characters() || 0} chars
                    </span>
                    {placeholderCount > 0 && (
                        <>
                            <span className="text-slate-300 dark:text-zinc-700">·</span>
                            {/* §3.3: a clickable "Fill details (N)" that jumps to the next
                                placeholder, replacing the inert "N placeholders" count. */}
                            <Button
                                variant="bare"
                                className="!px-1.5 !py-0 !rounded-full text-2xs font-bold text-amber-600 dark:text-amber-400 hover:!bg-amber-50 dark:hover:!bg-amber-900/20"
                                aria-label={`Fill details: ${placeholderCount} placeholder${placeholderCount !== 1 ? 's' : ''} remaining. Jumps to the next placeholder.`}
                                onClick={() => {
                                    if (!editor) return;
                                    let target: number | null = null;
                                    editor.state.doc.descendants((node, pos) => {
                                        if (target !== null) return false;
                                        if (node.type.name === 'legalPlaceholder') { target = pos + 1; return false; }
                                        return true;
                                    });
                                    if (target !== null) editor.chain().focus().setTextSelection(target).scrollIntoView().run();
                                }}
                            >
                                Fill details ({placeholderCount})
                            </Button>
                        </>
                    )}
                    {(draftReviewRunning || draftReview || reviewIssues.length > 0) && (
                        <>
                            <span className="text-slate-300 dark:text-zinc-700">·</span>
                            {/* §3.1: the self-review status lives in the status bar as a
                                chip that opens the docked review panel (snoozed ⇒ dot). */}
                            <Button
                                ref={reviewChipRef}
                                variant="bare"
                                aria-expanded={draftReviewOpen}
                                aria-controls="draftpro-review-panel"
                                aria-label={draftReviewRunning ? 'Self-review in progress' : `Self-review: ${activeIssueCount(reviewIssues)} active issue${activeIssueCount(reviewIssues) === 1 ? '' : 's'}. Opens the review panel.`}
                                onClick={() => { setReviewSnoozed(false); if (draftReview || reviewIssues.length > 0) setDraftReviewOpen(!draftReviewOpen); }}
                                className={`!px-2 !py-0.5 !rounded-full text-2xs font-bold ${
                                    draftReviewRunning
                                        ? 'bg-slate-700 text-white'
                                        : activeIssueCount(reviewIssues) > 0
                                        ? 'bg-amber-600 text-white hover:!bg-amber-700'
                                        : reviewIssues.length > 0 || draftReview?.status === 'clean'
                                        ? 'bg-emerald-600 text-white hover:!bg-emerald-700'
                                        : 'bg-slate-500 text-white'
                                }`}
                            >
                                {draftReviewRunning ? 'Reviewing…' : reviewSnoozed ? '●' : `Review: ${activeIssueCount(reviewIssues)}`}
                            </Button>
                        </>
                    )}
                </div>
                <div className="flex items-center gap-3">
                    {/* §3.4 build identity */}
                    <span className="hidden sm:inline text-2xs text-slate-400 dark:text-zinc-500 no-print" title={BUILD_SHA ? `Build ${BUILD_SHA}` : 'Development build (no commit sha baked)'}>{BUILD_SHA ? BUILD_SHA.slice(0, 7) : 'dev'}</span>
                    <span className="font-medium">Page {currentPage} of {pageCount}</span>
                    <span className="text-slate-300 dark:text-zinc-700">·</span>
                    <div className="flex items-center gap-1">
                        <button onClick={() => setZoom(Math.max(0.3, zoom - 0.1))} className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300" aria-label="Zoom Out (Ctrl+-)" title="Zoom Out (Ctrl+-)">
                            <Minimize2 className="w-3 h-3" />
                        </button>
                        <div ref={zoomAnchorRef} className="relative">
                            <button
                                onClick={() => setOpenDropdown(openDropdown === 'zoom' ? null : 'zoom')}
                                className="font-bold w-12 text-center hover:text-blue-600"
                                title="Zoom presets (click to open)"
                            >
                                {Math.round(zoom * 100)}%
                            </button>
                            {/* Zoom presets dropdown — click-to-toggle.
                                ROUND 47: shared Menu primitive (portal +
                                measured clamp) — the status bar can never
                                clip it at the screen edges. */}
                            <Menu
                                anchorRef={zoomAnchorRef}
                                open={openDropdown === 'zoom'}
                                onClose={() => setOpenDropdown(null)}
                                minWidth={100}
                                ariaLabel="Zoom presets"
                            >
                                {[
                                    { label: '50%', value: 0.5 },
                                    { label: '75%', value: 0.75 },
                                    { label: '100%', value: 1.0 },
                                    { label: '125%', value: 1.25 },
                                    { label: '150%', value: 1.5 },
                                    { label: '200%', value: 2.0 },
                                ].map(preset => (
                                    <button
                                        key={preset.value}
                                        onClick={() => { setZoom(preset.value); setOpenDropdown(null); }}
                                        className={`block w-full text-left px-3 py-1 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${Math.abs(zoom - preset.value) < 0.01 ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-zinc-400'}`}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                                <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />
                                <button
                                    onClick={() => {
                                        const scrollArea = document.getElementById('draftpro-scroll-area');
                                        // −48 = balanced ≥24px gutter on each side at fit.
                                        if (scrollArea) setZoom((scrollArea.clientWidth - 48) / PAGE_WIDTH_PX);
                                        setOpenDropdown(null);
                                    }}
                                    className="block w-full text-left px-3 py-1 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-400"
                                >
                                    Fit Width
                                </button>
                            </Menu>
                        </div>
                        <button onClick={() => setZoom(Math.min(3.0, zoom + 0.1))} className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300" aria-label="Zoom In (Ctrl+=)" title="Zoom In (Ctrl+=)">
                            <Maximize2 className="w-3 h-3" />
                        </button>
                    </div>
                    <span className="text-slate-300 dark:text-zinc-700">·</span>
                    <button
                        onClick={() => setFocusMode(f => !f)}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 text-xs font-medium"
                        title={focusMode ? "Exit Focus Mode (F11)" : "Focus Mode (F11)"}
                    >
                        {focusMode ? "Exit Focus" : "Focus"}
                    </button>
                    {/* ── FULL-SCREEN (2026-12-27) ── hides the outer app chrome
                        (header + mobile nav) while keeping the editing surface,
                        the workspace tabs and the save status. Escape exits; the
                        tab strip shows the obvious Exit control while active. */}
                    <span className="text-slate-300 dark:text-zinc-700">·</span>
                    <Button
                        variant="bare"
                        onClick={() => toggleEditorFullscreen()}
                        className={`text-xs font-medium px-0 ${editorFullscreenActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300'}`}
                        title={editorFullscreenActive ? "Exit Full Screen (Esc)" : "Full Screen — hide the app chrome (Esc exits)"}
                        aria-pressed={editorFullscreenActive}
                    >
                        {editorFullscreenActive ? "Exit Full Screen" : "Full Screen"}
                    </Button>
                </div>
            </div>

            {/* ── Print Preview Drawer ──
                Slide-in panel showing a live print-ready preview of the
                document. User can see margins, typography, page breaks,
                and headers before printing or exporting. */}
            <PrintPreviewDrawer
                isOpen={showPrintPreview}
                onClose={() => setShowPrintPreview(false)}
                html={(() => {
                    try { return safeGetHTML(editor); }
                    catch { return '<p style="color:#ef4444;text-align:center;padding:24px;"><i>Preview unavailable — document has an internal error.</i></p>'; }
                })()}
                title={title || 'Untitled Document'}
                // V-DOC-12 completion (2026-12-27): the preview now shows the
                // SAME letterhead the print pipeline injects — and the SAME
                // dedupe gate (skipped when the content already carries one),
                // so preview = print exactly.
                letterheadHtml={(() => {
                    let previewHtml = '';
                    try { previewHtml = safeGetHTML(editor); } catch { /* fallback above */ }
                    if (documentHasLetterhead(previewHtml)) return undefined;
                    const lh = letterheadToStaticHtml(appState.firmDetails?.settings?.headerConfig);
                    return lh || undefined;
                })()}
                authorName={currentUser?.name}
                firmName={appState?.firmDetails?.name}
                onPrint={handlePrint}
            />

            {/* ── Sources Panel (Citations) ──
                Shows when the document has citations (from ALOA research mode).
                Renders as a slide-in sidebar listing all sources.

                Each citation is CLICKABLE — clicking expands it to show:
                - Full citation text
                - Type, jurisdiction, URL
                - Fetched web content (if URL available) — real insight
                - "Open URL" button
                - "Send to Research" button — opens the Research Center
                  with this source pre-loaded for deeper analysis
                */}
            {/* citationVersion is referenced here so React re-renders when
                citations are parsed from the draft output after completion.
                Without this, the floater wouldn't appear until a full remount. */}

            {/* ─── R28.2 — SELF-REVIEW ISSUE LIFECYCLE CARD ────────────
                ALOA re-read its own draft; the findings live as ISSUES with
                a lifecycle. The active count updates immediately as the
                user edits (re-evaluation), and counsel can override (with
                a recorded reason), mark not applicable, or reopen. Mirrors
                the Sources floater (bottom-right) from the left so the two
                draft-quality surfaces never collide. */}
            {/* Owner brief 2026-12-29 §3.1: the floating pill is GONE. The status
                chip lives in the status bar; this is the DOCKED panel (in-flow on
                md+, bottom sheet on mobile) rendered through a portal into the
                canvas-row host so it can never overlay the page. X / Escape /
                outside click close it; the chip can be snoozed per draft. */}
            {reviewHost && draftReviewOpen && (draftReviewRunning || draftReview || reviewIssues.length > 0) && createPortal(
                <aside
                    ref={reviewPanelRef}
                    id="draftpro-review-panel"
                    role="dialog"
                    aria-label="ALOA self-review issues"
                    className={`fixed inset-x-0 bottom-0 ${Z_CLASS.panelOverlay} max-h-[60vh] md:static md:inset-auto md:z-auto md:order-last md:max-h-none md:w-[360px] md:shrink-0 md:self-stretch flex flex-col bg-white dark:bg-zinc-950 border-t md:border-t-0 md:border-l border-slate-200 dark:border-zinc-800 shadow-2xl md:shadow-none no-print`}
                >
                    <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-zinc-800">
                        <p className="text-xs font-bold text-slate-900 dark:text-white">Self-review</p>
                        {draftReviewRunning && <span className="text-2xs text-slate-500 dark:text-zinc-400">reviewing…</span>}
                        <span className="ml-auto flex items-center gap-1">
                            <Button variant="bare" className="!px-2 !py-1 !rounded-lg text-2xs font-bold text-slate-600 dark:text-zinc-300 hover:!bg-slate-100 dark:hover:!bg-zinc-800" onClick={() => { setReviewSnoozed(true); setDraftReviewOpen(false); reviewChipRef.current?.focus(); }} title="Hide the review chip for this draft (shows only a dot)">
                                Snooze
                            </Button>
                            <Button variant="bare" className="!px-2 !py-1 !rounded-lg text-2xs font-bold text-slate-600 dark:text-zinc-300 hover:!bg-slate-100 dark:hover:!bg-zinc-800" onClick={() => { setDraftReviewOpen(false); reviewChipRef.current?.focus(); }} aria-label="Close review panel">
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                            </Button>
                        </span>
                    </div>
                    {draftReviewOpen && (draftReview || reviewIssues.length > 0) && (
                        <div className="mt-2 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden">
                            <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-800/50">
                                <p className="text-xs font-bold text-slate-900 dark:text-white">ALOA Self-Review — Issues</p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-snug">
                                    {activeIssueCount(reviewIssues) > 0
                                        ? `${activeIssueCount(reviewIssues)} active issue${activeIssueCount(reviewIssues) === 1 ? '' : 's'} — re-checked automatically every time you edit; an issue leaves the active list only when the check that raised it now passes on the updated document.`
                                        : draftReview?.summary || 'No active issues — the checks that raised issues now pass on the updated document.'}
                                </p>
                            </div>

                            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800">
                                {activeIssues(reviewIssues).length === 0 ? (
                                    <p className="px-4 py-3 text-2xs text-slate-500 dark:text-zinc-400">
                                        No active issues. Everything raised so far is resolved, overridden or marked not applicable — see the review history below.
                                    </p>
                                ) : (
                                    activeIssues(reviewIssues).map((issue) => {
                                        const isOverrideTarget = overrideTarget?.issueId === issue.id;
                                        return (
                                            <div key={issue.id} className="px-4 py-2.5">
                                                <div className="flex gap-2.5">
                                                    <span className="mt-0.5 w-1.5 h-1.5 rounded-full flex-shrink-0 bg-rose-500" />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <span className={`text-2xs font-bold rounded-full px-2 py-0.5 ${severityChipClass(issue.severity)}`}>
                                                                {severityLabel(issue.severity)}
                                                            </span>
                                                            {issue.status === 'reopened' && (
                                                                <span className="text-2xs font-bold rounded-full px-2 py-0.5 bg-rose-600 text-white">Reopened</span>
                                                            )}
                                                            <span className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500">{issue.check}</span>
                                                        </div>
                                                        <p className="text-xs text-slate-700 dark:text-zinc-300 leading-snug mt-1">{issue.message}</p>
                                                        {issue.awaitingFullReview && (
                                                            <p className="text-2xs text-amber-600 dark:text-amber-400 mt-1">
                                                                Awaiting a full re-review — the local re-check cannot settle a model-layer issue.
                                                            </p>
                                                        )}
                                                        {isOverrideTarget ? (
                                                            <div className="mt-2 rounded-lg border border-slate-200 dark:border-zinc-700 p-2">
                                                                <label className="block text-2xs font-bold text-slate-600 dark:text-zinc-300 mb-1">
                                                                    {overrideTarget.mode === 'overridden' ? 'Override reason (required)' : 'Why this does not apply (required)'}
                                                                </label>
                                                                <Textarea
                                                                    value={overrideReason}
                                                                    onChange={(e: any) => { setOverrideReason(e.target.value); setOverrideError(null); }}
                                                                    rows={2}
                                                                    className="text-xs"
                                                                    placeholder="Record why counsel is not following this recommendation…"
                                                                />
                                                                {overrideError && (
                                                                    <p className="text-2xs text-rose-600 dark:text-rose-400 mt-1">{overrideError}</p>
                                                                )}
                                                                <div className="flex gap-2 mt-2">
                                                                    <Button
                                                                        variant="bare"
                                                                        onClick={() => overrideTarget && applyCounselAction(issue, overrideTarget.mode)}
                                                                        className="text-2xs font-bold px-2.5 py-1 rounded-full bg-slate-800 text-white hover:bg-slate-700"
                                                                    >
                                                                        Confirm {overrideTarget.mode === 'overridden' ? 'override' : 'not applicable'}
                                                                    </Button>
                                                                    <Button
                                                                        variant="bare"
                                                                        onClick={() => { setOverrideTarget(null); setOverrideReason(''); setOverrideError(null); }}
                                                                        className="text-2xs font-bold px-2.5 py-1 rounded-full text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                                                                    >
                                                                        Cancel
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <div className="flex gap-2 mt-1.5">
                                                                <Button
                                                                    variant="bare"
                                                                    onClick={() => { setOverrideTarget({ issueId: issue.id, mode: 'overridden' }); setOverrideReason(''); setOverrideError(null); }}
                                                                    className="text-2xs font-bold px-2 py-0.5 rounded-full text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                                                                    title="Counsel is not following this recommendation — requires a recorded reason"
                                                                >
                                                                    Override
                                                                </Button>
                                                                <Button
                                                                    variant="bare"
                                                                    onClick={() => { setOverrideTarget({ issueId: issue.id, mode: 'not_applicable' }); setOverrideReason(''); setOverrideError(null); }}
                                                                    className="text-2xs font-bold px-2 py-0.5 rounded-full text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                                                                    title="This check does not bear on this document — requires a recorded note"
                                                                >
                                                                    Not applicable
                                                                </Button>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}

                                {historyIssues(reviewIssues).length > 0 && (
                                    <div className="px-4 py-2.5">
                                        <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-1.5">Review history</p>
                                        <div className="space-y-2">
                                            {historyIssues(reviewIssues).map((issue) => {
                                                const last = issue.history[issue.history.length - 1];
                                                const when = last ? new Date(last.at).toLocaleString() : '';
                                                return (
                                                    <div key={issue.id} className="rounded-lg border border-slate-200 dark:border-zinc-800 px-2.5 py-2">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            {issue.status === 'resolved' && (
                                                                <span className="text-2xs font-bold rounded-full px-2 py-0.5 bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">Resolved</span>
                                                            )}
                                                            {issue.status === 'overridden' && (
                                                                <span className="text-2xs font-bold rounded-full px-2 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">Overridden with note</span>
                                                            )}
                                                            {issue.status === 'not_applicable' && (
                                                                <span className="text-2xs font-bold rounded-full px-2 py-0.5 bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">Not applicable</span>
                                                            )}
                                                            <span className="text-2xs text-slate-400 dark:text-zinc-500">{when}</span>
                                                        </div>
                                                        <p className="text-2xs text-slate-700 dark:text-zinc-300 leading-snug mt-1">{issue.message}</p>
                                                        {issue.status === 'overridden' && (
                                                            <>
                                                                <p className="text-2xs text-amber-700 dark:text-amber-300 mt-1">
                                                                    Reason: {issue.overrideNote} — recorded by {issue.overriddenBy ?? 'counsel'}.
                                                                </p>
                                                                <p className="text-2xs text-amber-600 dark:text-amber-400 mt-0.5">
                                                                    An override does not mean the underlying legal risk has disappeared.
                                                                </p>
                                                            </>
                                                        )}
                                                        {issue.status === 'not_applicable' && issue.overrideNote && (
                                                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1">Note: {issue.overrideNote}</p>
                                                        )}
                                                        {issue.status === 'resolved' && issue.resolvedBy && (
                                                            <p className="text-2xs text-emerald-600 dark:text-emerald-400 mt-1">Resolved by {issue.resolvedBy}.</p>
                                                        )}
                                                        <div className="mt-1.5">
                                                            <Button
                                                                variant="bare"
                                                                onClick={() => handleReopen(issue)}
                                                                className="text-2xs font-bold px-2 py-0.5 rounded-full text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                                                                title="Return this issue to the active list"
                                                            >
                                                                Reopen
                                                            </Button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="px-4 py-2 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-800/50 flex items-center gap-2">
                                <Button
                                    variant="bare"
                                    onClick={runFullReReview}
                                    disabled={draftReviewRunning}
                                    className="text-2xs font-bold px-2.5 py-1 rounded-full bg-slate-800 text-white hover:bg-slate-700 disabled:opacity-50"
                                >
                                    {draftReviewRunning ? 'Reviewing…' : 'Re-review with ALOA'}
                                </Button>
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 leading-tight">
                                    Full re-read settles model-layer issues; deterministic issues re-check on every edit.
                                </p>
                            </div>
                        </div>
                    )}
                </aside>,
                reviewHost
            )}

            {/* ── Caption & parties panel (procedural composition) ── */}
            {showCaptionPanel && (
                <div className={`fixed top-0 right-0 h-full w-96 bg-white dark:bg-zinc-900 shadow-2xl ${Z_CLASS.panelDock} flex flex-col border-l border-slate-200 dark:border-zinc-800 no-print`}>
                    <PartyCaptionPanel editor={editor} onClose={() => setShowCaptionPanel(false)} />
                </div>
            )}

            {citationVersion >= 0 && citationRegistry.getAll().length > 0 && (
                <>
                    {/* Floating "Sources" button — always visible when citations exist.
                        Seated clear of the global ALOA FAB (bottom-right z-1001):
                        right-24 keeps the two affordances side by side instead of
                        the FAB covering this one (2026-12-25 acceptance defect). */}
                    <button
                        onClick={() => setShowCitationPanel(!showCitationPanel)}
                        className={`fixed bottom-20 right-24 ${Z_CLASS.panelFloat} flex items-center gap-1.5 px-3 py-2 bg-emerald-600 text-white rounded-full shadow-lg hover:bg-emerald-700 transition-colors text-xs font-bold no-print`}
                        title="View sources"
                    >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
                        </svg>
                        Sources ({citationRegistry.getAll().length})
                    </button>

                    {/* Slide-in panel */}
                    {showCitationPanel && (
                        <div className={`fixed top-0 right-0 h-full w-96 bg-white dark:bg-zinc-900 shadow-2xl ${Z_CLASS.panelDock} flex flex-col border-l border-slate-200 dark:border-zinc-800 no-print animate-in slide-in-from-right duration-200`}>
                            <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-zinc-800">
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                    <svg className="w-4 h-4 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
                                    </svg>
                                    Sources & Citations
                                </h3>
                                <button
                                    onClick={() => setShowCitationPanel(false)}
                                    className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800"
                                >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>

                            {/* ─── Prompt-First Research Pipeline button ──────
                                Generates an AI search query from ALL citations,
                                opens Research in a new tab with the query
                                PRE-FILLED (not auto-sent). User reviews & Enter. */}
                            <div className="p-3 border-b border-slate-200 dark:border-zinc-800 bg-emerald-50/50 dark:bg-emerald-900/10">
                                <button
                                    onClick={() => {
                                        const allCites = citationRegistry.getAll();
                                        if (allCites.length === 0) return;
                                        attemptNavigation('research', () => {
                                            // Use the first citation as the primary anchor,
                                            // but pass all citations as context.
                                            handleResearchCitation(allCites[0], allCites);
                                        });
                                    }}
                                    disabled={generatingQueryForCite !== null}
                                    className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors shadow-sm disabled:opacity-60 disabled:cursor-wait"
                                >
                                    {generatingQueryForCite !== null ? (
                                        <>
                                            <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                            </svg>
                                            Generating search query…
                                        </>
                                    ) : (
                                        <>
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
                                            </svg>
                                            Research All Citations
                                        </>
                                    )}
                                </button>
                            </div>

                            <div className="flex-1 overflow-y-auto p-4 space-y-3">
                                {citationRegistry.getAll().map((cite: any) => (
                                    <CitationCard
                                        key={cite.id}
                                        cite={cite}
                                        isGeneratingQuery={generatingQueryForCite === cite.id}
                                        onSendToResearch={(c) => {
                                            attemptNavigation('research', () => {
                                                handleResearchCitation(c);
                                            });
                                        }}
                                    />
                                ))}
                            </div>
                            <div className="p-3 border-t border-slate-200 dark:border-zinc-800 space-y-2">
                                {/* "Insert Citations into Document Footer" — polished footer button.
                                    Per Part 3 spec: highly polished, prominent placement. */}
                                <button
                                    onClick={handleInsertCitationsToFooter}
                                    disabled={!editor}
                                    className="w-full flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 rounded-lg text-xs font-bold transition-all shadow-sm hover:shadow-md active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed"
                                    title="Insert all citations as a Table of Authorities at the end of your document"
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
                                    </svg>
                                    Insert Citations into Document Footer
                                </button>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 text-center">
                                    Hover a source for actions · Citations referenced as [{citationRegistry.getAll().map((c: any) => c.number).join('], [')}]
                                </p>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* ── Unsaved-changes Navigation Guardrail Modal ──
                Opens when the user tries to leave DraftPro (Back button,
                navigation to Research, etc.) with unsaved edits.
                Three options: Save & Leave, Leave Without Saving, Stay on Page. */}
            {pendingNav && (
                <div className={`fixed inset-0 ${Z_CLASS.sidePanel} flex items-center justify-center p-4 animate-in fade-in duration-150`}>
                    <div
                        className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
                        onClick={() => {
                            // RACE CONDITION FIX: Don't allow dismissal while a save is in-flight.
                            // Show a warning instead of silently navigating away.
                            if (isSavingFile) {
                                addToast('Save in progress — please wait for it to complete before leaving.', { type: 'info' });
                                return;
                            }
                            cancelPendingNav();
                        }}
                    />
                    <div className="relative z-10 bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-zinc-700 w-full max-w-md p-6 animate-in zoom-in-95 duration-200">
                        {/* Warning icon */}
                        <div className="flex items-start gap-3 mb-4">
                            <div className="flex-shrink-0 w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center">
                                <svg className="w-5 h-5 text-amber-600 dark:text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                                </svg>
                            </div>
                            <div className="flex-1 min-w-0">
                                <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                                    Unsaved Changes
                                </h3>
                                <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                                    You have unsaved edits on this draft. Save your document before leaving to prevent data loss.
                                </p>
                            </div>
                        </div>

                        {/* ─── Race condition warning ──────────────────────────
                            If a save is in-flight, show a warning and disable
                            the leave buttons until the save completes. */}
                        {isSavingFile && (
                            <div className="mb-4 p-2.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 rounded-lg flex items-center gap-2">
                                <svg className="w-4 h-4 text-amber-600 animate-spin flex-shrink-0" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                </svg>
                                <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                                    Save in progress — please wait for it to complete before leaving.
                                </p>
                            </div>
                        )}

                        {/* Action buttons — PDF/DOCX save are the primary CTAs */}
                        <div className="flex flex-col gap-2 mt-5">
                            {/* Save as PDF & Leave — PRIMARY (highlighted) */}
                            <button
                                onClick={async () => {
                                    if (isSavingFile) return; // Block during save
                                    // Save as PDF, then leave ONLY if the save actually
                                    // ran. Round 10 fix: when the placeholder gate
                                    // blocked the print, this still left the editor —
                                    // the user believed they'd saved and lost the
                                    // draft. Now the guard stays open and the
                                    // fill-placeholders modal opens on top instead.
                                    const saved = await saveAsFile('pdf');
                                    if (saved) confirmNavWithoutSave();
                                }}
                                disabled={isSavingFile}
                                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-bold transition-all shadow-sm active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 21a3 3 0 003-3v-4.5a3 3 0 00-3-3h-15a3 3 0 00-3 3V18a3 3 0 003 3h15zM1.5 10.5a3 3 0 013-3h15a3 3 0 013 3M1.5 10.5V18a3 3 0 003 3h15a3 3 0 003-3v-7.5M1.5 10.5V6a3 3 0 013-3h15a3 3 0 013 3v4.5" />
                                </svg>
                                {isSavingFile ? 'Saving…' : 'Save as PDF & Leave'}
                            </button>
                            {/* Save as DOCX & Leave — SECONDARY */}
                            <button
                                onClick={async () => {
                                    if (isSavingFile) return; // Block during save
                                    // Leave only when the DOCX save actually completed
                                    // (generation failure / upload failure → the guard
                                    // stays open so nothing is lost).
                                    const saved = await saveAsFile('docx');
                                    if (saved) confirmNavWithoutSave();
                                }}
                                disabled={isSavingFile}
                                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-bold transition-all shadow-sm active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 21a3 3 0 003-3v-4.5a3 3 0 00-3-3h-15a3 3 0 00-3 3V18a3 3 0 003 3h15zM1.5 10.5a3 3 0 013-3h15a3 3 0 013 3M1.5 10.5V18a3 3 0 003 3h15a3 3 0 003-3v-7.5M1.5 10.5V6a3 3 0 013-3h15a3 3 0 013 3v4.5" />
                                </svg>
                                {isSavingFile ? 'Saving…' : 'Save as DOCX & Leave'}
                            </button>
                            {/* Save text only & Leave — TERTIARY (visually subordinate) */}
                            <button
                                onClick={confirmNavWithSave}
                                disabled={isSavingFile}
                                className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 rounded-lg text-xs font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Save text only &amp; Leave
                            </button>
                            {/* Leave Without Saving */}
                            <button
                                onClick={confirmNavWithoutSave}
                                disabled={isSavingFile}
                                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-white dark:bg-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 rounded-lg text-sm font-bold border border-slate-200 dark:border-zinc-700 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Leave Without Saving
                            </button>
                            {/* Stay on Page */}
                            <button
                                onClick={cancelPendingNav}
                                disabled={isSavingFile}
                                className="w-full px-4 py-2 text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
                            >
                                Stay on Page
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── In-App Modals ── */}
            {
                activeModal && (
                    <div
                        className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center`}
                        onKeyDown={(e) => { if (e.key === 'Escape') setActiveModal(null); }}
                        tabIndex={-1}
                    >
                        <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setActiveModal(null)} />
                        <div className={`relative z-10 bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-zinc-800 p-6 w-full ${activeModal === 'fill_placeholders' ? 'max-w-lg' : activeModal === 'auto_format_rules' ? 'max-w-lg' : activeModal === 'redraft' ? 'max-w-lg' : activeModal === 'table' ? 'max-w-md' : 'max-w-md'} mx-4 animate-in zoom-in-95 duration-200`}>
                            <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
                                {activeModal === 'placeholder' && <><Type className="w-5 h-5 text-amber-500" /> Insert Placeholder</>}
                                {activeModal === 'fill_placeholders' && <><Scissors className="w-5 h-5 text-amber-500" /> Smart Fill Placeholders</>}
                                {activeModal === 'link' && <><LinkIcon className="w-5 h-5 text-blue-500" /> Insert Link</>}
                                {activeModal === 'image' && <><ImageIcon className="w-5 h-5 text-emerald-500" /> Insert Image</>}
                                {activeModal === 'table' && <><TableIcon className="w-5 h-5 text-slate-500" /> Create Table</>}
                                {activeModal === 'auto_format_rules' && <><Wand className="w-5 h-5 text-emerald-500" /> Auto-Format Rules</>}
                                {activeModal === 'redraft' && <><Redo className="w-5 h-5 text-blue-500" /> Redraft with {getAssistantName(isProperty)}</>}
                                {activeModal === 'shortcuts' && <><KeyboardIcon className="w-5 h-5 text-slate-500" /> Keyboard shortcuts</>}
                            </h3>

                            {activeModal === 'shortcuts' && (
                                <div className="text-sm">
                                    <div className="flex flex-col">
                                        {[
                                            ['Ctrl / Cmd + S', 'Save'],
                                            ['Ctrl / Cmd + F', 'Find in document'],
                                            ['Ctrl / Cmd + Enter', 'Page break'],
                                            ['Ctrl / Cmd + Alt + T', 'Track changes on / off'],
                                            ['Ctrl / Cmd + Alt + M', 'Comment on the selection'],
                                            ['Ctrl / Cmd + Alt + F', 'Insert footnote'],
                                            ['F11', 'Focus mode'],
                                            ['Enter / Shift + Enter in Find', 'Next / previous match'],
                                        ].map(([keys, what]) => (
                                            <div key={keys} className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 last:border-0">
                                                <span className="text-slate-700 dark:text-zinc-200">{what}</span>
                                                <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-3xs font-mono">{keys}</kbd>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="flex justify-end mt-4">
                                        <Button variant="secondary" onClick={() => setActiveModal(null)}>Close</Button>
                                    </div>
                                </div>
                            )}

                            {activeModal === 'placeholder' && (
                                <div className="space-y-4">
                                    <input autoComplete="off" data-lpignore="true" 
                                        ref={modalRef}
                                        className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-amber-500"
                                        placeholder="e.g. TENANT NAME"
                                        value={modalInput}
                                        onChange={e => setModalInput(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && insertPlaceholder()}
                                    />
                                    <button onClick={insertPlaceholder} className="w-full bg-amber-500 text-white dark:text-zinc-900 font-bold py-2 rounded-lg hover:bg-amber-600 transition-colors">Insert</button>
                                </div>
                            )}

                            {activeModal === 'fill_placeholders' && (() => {
                                // Collect unique labels with category for the form UI
                                const nodesForUI: { label: string; category: PlaceholderCategory }[] = [];
                                editor?.state.doc.descendants((node) => {
                                    if (node.type.name === 'legalPlaceholder') {
                                        const def = getPlaceholderDef(node.attrs.label);
                                        const cat = resolveCategory(node.attrs.label, node.attrs.category);
                                        nodesForUI.push({ label: node.attrs.label, category: cat });
                                    }
                                });
                                const uniqueLabels = Array.from(new Map(nodesForUI.map(n => [n.label, n])).values());
                                // Group by category
                                const grouped = uniqueLabels.reduce((acc, item) => {
                                    if (!acc[item.category]) acc[item.category] = [];
                                    acc[item.category].push(item.label);
                                    return acc;
                                }, {} as Record<PlaceholderCategory, string[]>);
                                const categoryOrder: PlaceholderCategory[] = ['parties', 'dates', 'financial', 'location', 'court', 'firm', 'freetext'];
                                const categoryMeta: Record<PlaceholderCategory, { name: string; color: string; border: string; bg: string; ring: string }> = {
                                    parties:   { name: 'Parties',   color: 'text-blue-500',   border: 'border-l-blue-500',   bg: 'bg-blue-50/30 dark:bg-blue-900/10',   ring: 'focus:ring-blue-500' },
                                    dates:     { name: 'Dates',     color: 'text-purple-500', border: 'border-l-purple-500', bg: 'bg-purple-50/30 dark:bg-purple-900/10', ring: 'focus:ring-purple-500' },
                                    financial: { name: 'Financial', color: 'text-green-500',  border: 'border-l-green-500',  bg: 'bg-green-50/30 dark:bg-green-900/10',  ring: 'focus:ring-green-500' },
                                    location:  { name: 'Location',  color: 'text-teal-500',   border: 'border-l-teal-500',   bg: 'bg-teal-50/30 dark:bg-teal-900/10',   ring: 'focus:ring-teal-500' },
                                    court:     { name: 'Court',     color: 'text-rose-500',   border: 'border-l-rose-500',   bg: 'bg-rose-50/30 dark:bg-rose-900/10',   ring: 'focus:ring-rose-500' },
                                    firm:      { name: 'Firm',      color: 'text-indigo-500', border: 'border-l-indigo-500', bg: 'bg-indigo-50/30 dark:bg-indigo-900/10', ring: 'focus:ring-indigo-500' },
                                    freetext:  { name: 'Free Text', color: 'text-amber-500',  border: 'border-l-amber-500',  bg: 'bg-amber-50/30 dark:bg-amber-900/10',  ring: 'focus:ring-amber-500' },
                                };

                                const handleAutoFill = () => {
                                    const linkedMatter = appState.matters?.find((m: any) => m.id === linkedMatterId);
                                    const firm = appState.firmDetails;
                                    uniqueLabels.forEach(({ label }) => {
                                        const val = resolveAutoFill(label, linkedMatter, undefined, undefined, firm);
                                        if (val) {
                                            const input = document.querySelector(`input[name="${label}"]`) as HTMLInputElement;
                                            if (input) { input.value = val; input.dispatchEvent(new Event('input')); }
                                        }
                                    });
                                    addToast('Auto-filled from matter/firm data.', { type: 'success' });
                                };

                                const processFill = () => {
                                    // Guard against duplicate submissions
                                    if (isFillingRef.current) return;
                                    if (!editor) return;

                                    const form = document.getElementById('fill-placeholders-form') as HTMLFormElement;
                                    if (!form) return;
                                    const formData = new FormData(form);
                                    const values: Record<string, string> = {};
                                    formData.forEach((val, key) => { values[key] = val as string; });

                                    // Check if there's anything to fill
                                    const hasValues = Object.values(values).some(v => v.trim().length > 0);
                                    if (!hasValues) {
                                        setActiveModal(null);
                                        setTargetPlaceholderLabel(null);
                                        return;
                                    }

                                    isFillingRef.current = true;

                                    try {
                                        // Re-fetch positions from the CURRENT document state (fresh, not stale)
                                        const { tr, schema } = editor.state;
                                        const currentNodes: { pos: number; size: number; label: string }[] = [];
                                        editor.state.doc.descendants((node, pos) => {
                                            if (node.type.name === 'legalPlaceholder') {
                                                currentNodes.push({ pos, size: node.nodeSize, label: node.attrs.label });
                                            }
                                        });

                                        // Sort bottom-up so that replacing higher positions doesn't shift lower ones
                                        currentNodes.sort((a, b) => b.pos - a.pos);

                                        // Apply all replacements in a single ProseMirror transaction
                                        for (const n of currentNodes) {
                                            const val = values[n.label];
                                            if (val !== undefined && val.trim().length > 0) {
                                                tr.replaceWith(n.pos, n.pos + n.size, schema.text(val));
                                            }
                                        }

                                        editor.view.dispatch(tr);
                                        // VOICE → DRAFTPRO (spec §7.3): sync the AST-side
                                        // fills + per-document HTML so exports stay
                                        // AST-derived, then offer Save-to-matter.
                                        syncBundleFills(values);
                                        addToast('Placeholders filled.', { type: 'success' });
                                    } catch (err) {
                                        console.error('Error filling placeholders:', err);
                                        addToast('Error filling placeholders. Please try again.', { type: 'error' });
                                    } finally {
                                        isFillingRef.current = false;
                                        setActiveModal(null);
                                        setTargetPlaceholderLabel(null);
                                    }
                                };

                                const closeFillModal = () => {
                                    setTargetPlaceholderLabel(null);
                                    setActiveModal(null);
                                };

                                if (uniqueLabels.length === 0) {
                                    return (
                                        <div className="space-y-4">
                                            <p className="text-sm text-slate-500">No placeholders found in this document.</p>
                                            <button onClick={closeFillModal} className="w-full bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 font-bold py-2 rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors">Close</button>
                                        </div>
                                    );
                                }

                                return (
                                    <form id="fill-placeholders-form" className="space-y-4" onSubmit={e => { e.preventDefault(); processFill(); }}>
                                        <div className="flex items-center justify-between mb-2">
                                            <span className="text-2xs text-slate-400">{uniqueLabels.length} placeholder{uniqueLabels.length !== 1 ? 's' : ''}</span>
                                            <button type="button" onClick={handleAutoFill} className="text-2xs font-bold px-2 py-1 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition-colors">
                                                Auto-fill from matter
                                            </button>
                                        </div>
                                        <div className="max-h-[55vh] overflow-y-auto space-y-4 custom-scrollbar pr-2">
                                            {categoryOrder.map(cat => {
                                                const labels = grouped[cat];
                                                if (!labels || labels.length === 0) return null;
                                                const meta = categoryMeta[cat];
                                                return (
                                                    <div key={cat}>
                                                        <div className="flex items-center gap-1.5 mb-2">
                                                            <span className={`w-2 h-2 rounded-full ${meta.color.replace('text-', 'bg-')}`}></span>
                                                            <span className="text-2xs font-bold text-slate-400 uppercase tracking-wider">{meta.name}</span>
                                                            <span className="text-2xs text-slate-300">({labels.length})</span>
                                                        </div>
                                                        <div className="space-y-2">
                                                            {labels.map(label => {
                                                                // Only show date picker for actual calendar dates — NOT for
                                                                // durations like "number of days", "weeks", "lease term in years"
                                                                const n = label.toUpperCase();
                                                                const isDuration = /\b(NUMBER|COUNT|QUANTITY|DURATION|PERIOD|TERM|LENGTH)\b/.test(n)
                                                                    || /\b(DAYS|WEEKS|MONTHS|YEARS|HOURS|MINUTES)\b/.test(n);
                                                                const isDatePlaceholder = cat === 'dates' && !isDuration;
                                                                const todayStr = new Date().toISOString().split('T')[0];
                                                                const def = getPlaceholderDef(label);
                                                                const tooltip = def?.description || `${meta.name} — ${label.replace(/[\[\]]/g, '')}`;
                                                                return (
                                                                <div key={label} className={`flex flex-col gap-1 ${meta.bg} rounded-lg p-2 border-l-2 ${meta.border}`} title={tooltip}>
                                                                    <label className="text-xs font-bold text-slate-600 dark:text-zinc-400">
                                                                        {label}
                                                                    </label>
                                                                    {isDatePlaceholder ? (
                                                                        <input
                                                                            type="date"
                                                                            autoComplete="off"
                                                                            data-lpignore="true"
                                                                            name={label}
                                                                            autoFocus={targetPlaceholderLabel === label}
                                                                            defaultValue={aiHelpResult[label] || todayStr}
                                                                            className={`w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 ${meta.ring}`}
                                                                        />
                                                                    ) : (
                                                                        <input autoComplete="off" data-lpignore="true"
                                                                            name={label}
                                                                            autoFocus={targetPlaceholderLabel === label}
                                                                            className={`w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 ${meta.ring}`}
                                                                            placeholder={aiHelpResult[label] || `Enter ${label.toLowerCase().replace(/[\[\]]/g, '')}...`}
                                                                            defaultValue={aiHelpResult[label] || ''}
                                                                        />
                                                                    )}
                                                                    {aiHelpResult[label] && (
                                                                        <p className="text-2xs text-violet-500 dark:text-violet-400">AI suggested — edit or accept</p>
                                                                    )}
                                                                </div>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                        {/* Round 10: user-facing escape hatch for the placeholder save-gate.
                                            Toggling this ON lets the user save/print with unfilled
                                            placeholders (reminder toast instead of a hard block). */}
                                        <label className="flex items-start gap-2 pt-2 pb-1 cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                className="mt-0.5 w-3.5 h-3.5 accent-amber-500 shrink-0"
                                                checked={allowUnfilledPlaceholders}
                                                onChange={(e) => toggleAllowUnfilledPlaceholders(e.target.checked)}
                                            />
                                            <span className="text-2xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                                Don't block saving or printing while placeholders are unfilled — I'll
                                                fill them in myself before filing. DraftPro will show a reminder
                                                instead of stopping me.
                                            </span>
                                        </label>
                                        <div className="flex gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                                            <button type="button" onClick={closeFillModal} className="flex-1 bg-slate-100 dark:bg-zinc-800 text-slate-600 font-bold py-2 rounded-lg hover:bg-slate-200 transition-colors">Cancel</button>
                                            <button type="submit" className="flex-1 bg-amber-500 text-white dark:text-zinc-900 font-bold py-2 rounded-lg hover:bg-amber-600 transition-colors">Apply All</button>
                                        </div>
                                    </form>
                                );
                            })()}

                            {activeModal === 'save_template' && (
                                <div className="space-y-4">
                                    <div className="bg-primary-50 dark:bg-primary-900/20 p-3 rounded-lg border border-primary-100 dark:border-primary-800 mb-2">
                                        <p className="text-2xs text-primary-700 dark:text-primary-300 leading-relaxed">
                                            Save this document as a reusable template. The content, formatting, and all <strong>[PLACEHOLDER]</strong> fields will be preserved. Next time you need a similar document, {getAssistantName(isProperty)} can start from this template instead of drafting from scratch — just ask "{getAssistantName(isProperty)}, draft a document using my [template name] template."
                                        </p>
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-slate-500 mb-1 block">Template Name</label>
                                        <input autoComplete="off" data-lpignore="true" 
                                            ref={modalRef}
                                            className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-primary-500"
                                            placeholder="e.g. Standard Tenancy Agreement"
                                            value={modalInput}
                                            onChange={e => setModalInput(e.target.value)}
                                            onKeyDown={e => e.key === 'Enter' && handleSaveAsTemplate()}
                                        />
                                    </div>
                                    <button onClick={handleSaveAsTemplate} className="w-full bg-primary-600 text-white font-bold py-2 rounded-lg hover:bg-primary-700 transition-colors shadow-lg">Save Template</button>
                                </div>
                            )}

                            {activeModal === 'link' && (
                                <div className="space-y-4">
                                    <input autoComplete="off" data-lpignore="true" 
                                        ref={modalRef}
                                        className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                                        placeholder="https://..."
                                        value={modalInput}
                                        onChange={e => setModalInput(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && insertLink()}
                                    />
                                    <div className="flex gap-2">
                                        <button onClick={() => { setModalInput(''); insertLink(); }} className="flex-1 bg-slate-100 dark:bg-zinc-800 text-slate-600 font-bold py-2 rounded-lg hover:bg-slate-200 transition-colors">Clear Link</button>
                                        <button onClick={insertLink} className="flex-1 bg-blue-600 text-white font-bold py-2 rounded-lg hover:bg-blue-700 transition-colors">Apply</button>
                                    </div>
                                </div>
                            )}

                            {activeModal === 'image' && (
                                <div className="space-y-4 text-center">
                                    <p className="text-sm text-slate-500">Pick an image from your computer to insert.</p>
                                    <input autoComplete="off" data-lpignore="true" 
                                        type="file"
                                        accept="image/*"
                                        className="hidden"
                                        id="editor-image-upload"
                                        onChange={e => {
                                            const file = e.target.files?.[0];
                                            if (file) {
                                                const reader = new FileReader();
                                                reader.onload = () => {
                                                    editor.chain().focus().setImage({ src: reader.result as string }).run();
                                                    setActiveModal(null);
                                                };
                                                reader.readAsDataURL(file);
                                            }
                                        }}
                                    />
                                    <label htmlFor="editor-image-upload" className="block w-full bg-emerald-600 text-white font-bold py-2 rounded-lg hover:bg-emerald-700 cursor-pointer transition-colors">Choose File</label>
                                </div>
                            )}

                            {activeModal === 'table' && (
                                <div className="space-y-4">
                                    <p className="text-sm text-slate-500">This will insert a 3x3 table with a header row.</p>
                                    <button onClick={insertTable} className="w-full bg-slate-800 text-white font-bold py-2 rounded-lg hover:bg-black transition-colors">Insert Table</button>
                                </div>
                            )}

                            {activeModal === 'redraft' && (
                                <div className="space-y-4">
                                    <div className="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-lg border border-blue-100 dark:border-blue-800">
                                        <p className="text-2xs text-blue-700 dark:text-blue-300 leading-relaxed">
                                            {getAssistantName(isProperty)} will regenerate the entire document from scratch using the original prompt. Your current content will be replaced. Add specific instructions below to guide the improvement — e.g. <em>"make it more formal", "add a termination clause", "shorten the recitals"</em>.
                                        </p>
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-slate-500 mb-1 block">Additional context (optional)</label>
                                        <textarea
                                            className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 min-h-[120px] resize-y"
                                            placeholder="e.g. Make the tone more formal. Add a clause about late-payment penalties. Use Lagos State tenancy law formatting."
                                            value={redraftContext}
                                            onChange={e => setRedraftContext(e.target.value)}
                                            autoFocus
                                        />
                                    </div>
                                    <div className="flex gap-2">
                                        <button onClick={() => { setActiveModal(null); setRedraftContext(''); }} className="px-4 py-2 text-slate-600 font-medium hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg transition-colors">Cancel</button>
                                        <button onClick={handleRedraft} className="flex-1 bg-blue-600 text-white font-bold py-2 rounded-lg hover:bg-blue-700 transition-colors shadow-lg flex items-center justify-center gap-2">
                                            <Redo className="w-4 h-4" />
                                            Redraft with {getAssistantName(isProperty)}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {activeModal === 'auto_format_rules' && (
                                <div className="space-y-4">
                                    <p className="text-sm text-slate-500 dark:text-zinc-400 mb-4">Select the Nigerian legal formatting rules you want to enforce across the entire document.</p>
                                    <div className="space-y-2 max-h-[40vh] overflow-y-auto pr-2 custom-scrollbar">
                                        <label className="flex items-center gap-2 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-800 p-2 rounded">
                                            <input
                                                type="checkbox"
                                                checked={formatRules.uppercaseHeadings}
                                                onChange={(e) => setFormatRules(prev => ({ ...prev, uppercaseHeadings: e.target.checked }))}
                                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                            />
                                            <span>Uppercase Headings</span>
                                        </label>
                                        <label className="flex items-center gap-2 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-800 p-2 rounded">
                                            <input
                                                type="checkbox"
                                                checked={formatRules.numberParagraphs}
                                                onChange={(e) => setFormatRules(prev => ({ ...prev, numberParagraphs: e.target.checked }))}
                                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                            />
                                            <span>Number Paragraphs</span>
                                        </label>
                                    </div>
                                    <p className="text-2xs text-slate-400 dark:text-zinc-500">More formatting rules (suit title format, double spacing, justification, naira formatting, date formatting, paragraph indentation) coming soon.</p>
                                    <div className="flex gap-2 pt-4 border-t border-slate-200 dark:border-zinc-800">
                                        <button onClick={() => setActiveModal(null)} className="px-4 py-2 text-slate-600 font-medium hover:bg-slate-100 rounded-lg transition-colors">Cancel</button>
                                        <button onClick={() => {
                                            if (!editor) return;

                                            // Apply uppercase headings logic
                                            if (formatRules.uppercaseHeadings) {
                                                const { from, to } = editor.state.selection;
                                                let tr = editor.state.tr;
                                                let modified = false;
                                                editor.state.doc.descendants((node, pos) => {
                                                    if (node.type.name === 'heading' && node.content.size > 0) {
                                                        node.content.forEach((inline, offset) => {
                                                            if (inline.type.name === 'text' && inline.text && inline.text !== inline.text.toUpperCase()) {
                                                                tr = tr.insertText(inline.text.toUpperCase(), pos + 1 + offset, pos + 1 + offset + inline.text.length);
                                                                modified = true;
                                                            }
                                                        });
                                                    }
                                                });
                                                if (modified) editor.view.dispatch(tr);
                                            }

                                            // Apply paragraph numbering logic
                                            if (formatRules.numberParagraphs) {
                                                let paraPositions: { pos: number; node: any }[] = [];
                                                editor.state.doc.descendants((node, pos) => {
                                                    if (node.type.name === 'paragraph' && node.content.size > 0) {
                                                        paraPositions.push({ pos, node });
                                                    }
                                                });
                                                for (let i = paraPositions.length - 1; i >= 0; i--) {
                                                    const { pos, node } = paraPositions[i];
                                                    editor.chain().focus().setNodeSelection(pos).toggleOrderedList().run();
                                                }
                                            }

                                            addToast('Auto-format rules applied successfully', { type: 'success' });
                                            setActiveModal(null);
                                        }} className="flex-1 bg-emerald-600 text-white font-bold py-2 rounded-lg hover:bg-emerald-700 transition-colors shadow-lg">Apply Rules</button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )
            }

            {/* ── Letterhead Designer Modal ── */}
            {
                isHeaderDesignerOpen && (
                    <HeaderDesigner
                        config={appState.firmDetails.settings?.headerConfig || {
                            firmName: { text: appState.firmDetails.name, fontSize: 32, fontWeight: 'bold', color: '#000000', alignment: 'center', x: 250, y: 40 },
                            address: { text: appState.firmDetails.address, fontSize: 14, alignment: 'center', x: 250, y: 90 },
                            showOnAllPages: true
                        }}
                        onChange={(newConfig) => handleUpdateFirmDetails({
                            ...appState.firmDetails,
                            settings: { ...appState.firmDetails.settings, headerConfig: newConfig }
                        })}
                        onClose={() => setIsHeaderDesignerOpen(false)}
                    />
                )
            }

            {/* ── Styles ── */}
            <style>{`
        /* ── DraftPro Content Typography ──
           2026-09-24 tightening (user: "sharpen the drafting skills so the
           formatting is even tighter in terms of quality and output and
           professional linespacing"): paragraph spacing reduced from a full
           1em to 0.7em (≈8pt at 12pt body — Word's standard "6-8pt after"),
           heading margins rebalanced so a heading reads as attached to the
           text it introduces (generous above, tight below), and the dated
           h3 underline removed — Nigerian court-process headings are bold,
           not underlined. Line spacing stays at a professional 1.5. */
        .draftpro-editor-content { padding-bottom: 120px; }
        /* ── Review markup (rebuild Phase 5/6): tracked changes, comments, search ──
           The marks carry the model (data attributes); these rules only paint it. */
        .dp-track-insert { color: #1d4ed8; background: rgba(219, 234, 254, 0.55); text-decoration: underline; text-decoration-color: #93c5fd; }
        .dp-track-delete { color: #b91c1c; background: rgba(254, 226, 226, 0.6); text-decoration: line-through; }
        .dp-comment-mark { background: rgba(253, 230, 138, 0.55); border-bottom: 1px dotted #d97706; }
        .dp-search-hit { background: rgba(250, 204, 21, 0.45); border-radius: 2px; }
        .dp-search-hit-active { background: rgba(245, 158, 11, 0.8); border-radius: 2px; }
        [data-comments-store] { display: none !important; }
        .dp-compare-output p { margin: 0 0 0.5em; }
        .dp-compare-output ins { background: rgba(187, 247, 208, 0.7); text-decoration: none; color: #065f46; }
        .dp-compare-output del { background: rgba(254, 202, 202, 0.7); color: #991b1b; }
        .draftpro-editor-content h1 { font-size: 16pt; font-weight: bold; text-transform: uppercase; text-align: center; margin: 1.1em 0 0.5em; break-after: avoid; letter-spacing: 0.02em; }
        .draftpro-editor-content h2 { font-size: 14pt; font-weight: bold; margin: 1em 0 0.45em; break-after: avoid; }
        .draftpro-editor-content h3 { font-size: 12pt; font-weight: bold; margin: 0.9em 0 0.4em; break-after: avoid; }
        /* Heading 4-6 (style gallery extension): the schema exposes six levels
           and the DOCX exporter already carries Heading4/5/6 Word styles —
           the screen now styles them to match. */
        .draftpro-editor-content h4 { font-size: 11pt; font-weight: bold; margin: 0.9em 0 0.4em; break-after: avoid; }
        .draftpro-editor-content h5 { font-size: 11pt; font-weight: bold; font-style: italic; margin: 0.85em 0 0.35em; break-after: avoid; }
        .draftpro-editor-content h6 { font-size: 10pt; font-weight: bold; font-style: italic; letter-spacing: 0.03em; margin: 0.8em 0 0.3em; break-after: avoid; }
        .draftpro-editor-content h1 + p, .draftpro-editor-content h2 + p, .draftpro-editor-content h3 + p, .draftpro-editor-content h4 + p, .draftpro-editor-content h5 + p, .draftpro-editor-content h6 + p { margin-top: 0; }
        .draftpro-editor-content p  { margin: 0 0 0.7em 0; orphans: 2; widows: 2; }
        .draftpro-editor-content p:first-child { margin-top: 0; }
        .draftpro-editor-content ul, .draftpro-editor-content ol { padding-left: 1.5em; margin: 0 0 0.7em 0; }
        .draftpro-editor-content li { margin-bottom: 0.25em; break-inside: avoid; }
        .draftpro-editor-content table { border-collapse: collapse; width: 100%; margin-bottom: 1.2em; }
        .draftpro-editor-content th, .draftpro-editor-content td { border: 1px solid #cbd5e1; padding: 8px 12px; min-width: 1em; position: relative; }
        .draftpro-editor-content th { background: #f8fafc; font-weight: bold; text-align: left; }
        .draftpro-editor-content img { max-width: 100%; height: auto; border-radius: 4px; margin: 1em 0; }
        
        /* Nigerian Legal Structure — prevent bad splits */
        .draftpro-editor-content table { break-inside: avoid; border-collapse: collapse; width: 100%; }
        .draftpro-editor-content tr { break-inside: avoid; }
        .draftpro-editor-content [data-type="legal-parties-group"] { break-inside: avoid; }
        .draftpro-editor-content .signature-block { break-inside: avoid; }

        /* Golden court-caption layout (partyCaption.ts): names | brace | designation. */
        .connector { text-align: center; line-height: 1.15; margin: 12pt 0; }
        .connector.first { margin-top: 0; }
        .party { break-inside: avoid; margin: 0 0 4pt; }
        .party .name { font-weight: 700; text-transform: uppercase; line-height: 1.15; }
        .party .addr, .party .desc { font-size: 11pt; line-height: 1.15; }
        .party .role { text-align: right; font-variant: all-small-caps; letter-spacing: .06em; font-weight: 700; line-height: 1.15; margin-top: 2pt; }
        .side { display: grid; grid-template-columns: fit-content(62%) 16px minmax(0, 1fr); column-gap: 6px; }
        .group { display: grid; grid-template-columns: subgrid; grid-column: 1/-1; align-items: stretch; break-inside: avoid; margin: 0 0 8pt; }
        .names { margin: 0; padding: 0; list-style: none; line-height: 1.15; }
        .names li { display: flex; gap: .6em; padding: 2pt 0; font-weight: 700; text-transform: uppercase; }
        .names .n { flex: none; min-width: 1.6em; }
        .names .a, .names .d { display: block; font-weight: 400; text-transform: none; font-size: 11pt; line-height: 1.15; }
        .names .d { font-style: italic; }
        .brace { display: flex; flex-direction: column; width: 16px; }
        .brace svg { display: block; flex: none; }
        .brace .stem { flex: 1 1 0; min-height: 0; background: linear-gradient(currentColor, currentColor) 7.5px 0/1px 100% no-repeat; }
        .glabel { align-self: center; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; font-size: 11pt; line-height: 1.15; }
        .glabel small, .glabel .sub { display: block; font-weight: 400; font-size: 10pt; letter-spacing: .02em; text-transform: none; font-style: italic; }
        .section { text-align: center; font-weight: 700; text-transform: uppercase; line-height: 1.15; margin: 12pt 0 6pt; font-size: 11pt; letter-spacing: .04em; }

        /* ── True Page Break Node ── */
        .page-break-node {
          break-after: page;
          page-break-after: always;
          display: block;
          width: 100%;
          height: 0 !important;
          margin: 16px 0 !important;
          padding: 0 !important;
          border: none;
          border-top: 2px dashed #cbd5e1;
          position: relative;
          pointer-events: none;
          user-select: none;
        }
        .page-break-node::after {
          content: '— Page Break —';
          position: absolute;
          top: -10px;
          left: 50%;
          transform: translateX(-50%);
          background: #f1f5f9;
          color: #64748b;
          font-size: 11px;
          padding: 0 8px;
          font-family: Inter, system-ui, sans-serif;
          pointer-events: none;
          white-space: nowrap;
        }
        /* Selected state for the page break node */
        .ProseMirror .page-break-node.ProseMirror-selectednode {
          outline: 2px solid #6366f1;
          outline-offset: 2px;
        }

        .draftpro-editor-content .is-editor-empty:first-child::before {
          content: attr(data-placeholder);
          float: left;
          color: #adb5bd;
          pointer-events: none;
          height: 0;
        }
        /* ── In-content letterhead block (Insert Letterhead, 2026-12-27) ──
           The block is REAL document content (letterheadBlock node); these
           rules only paint it — the sizing/alignment rides the schema marks. */
        .draftpro-editor-content .letterhead { margin-bottom: 16pt; }
        .draftpro-editor-content .letterhead p { margin: 0 0 4px; }
        .draftpro-editor-content .letterhead hr { border: none; border-top: 1px solid #d4d4d4; margin-top: 10px; }
        .draftpro-editor-content .letterhead img { margin: 0; border-radius: 0; }
        /* Custom scrollbar for toolbar */
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }

        /* ── Print Styles (PART 4: High-fidelity PDF matching) ── */
        @page { size: A4; margin: 25mm 25mm 25mm 25mm; }
        @media print {
          body * { visibility: hidden; }
          #draftpro-scroll-area, #draftpro-scroll-area * { visibility: visible; }
          #draftpro-scroll-area {
            position: absolute; left: 0; top: 0; width: 100%;
            padding: 0 !important; margin: 0 !important;
            background: white !important; overflow: visible !important;
            transform: none !important;
          }
          /* Enforce editor font and line-height in print output */
          .draftpro-editor-content, .ProseMirror {
            font-family: 'Times New Roman', serif !important;
            font-size: 12pt !important;
            line-height: 1.5 !important;
            color: #111827 !important;
          }
          /* Show only the editor overlay, hide page sheet decorations */
          .draftpro-page-sheet { box-shadow: none !important; border: none !important; }
          /* Real page breaks in print */
          .page-break-node {
            break-after: page !important;
            page-break-after: always !important;
            border: none !important;
            margin: 0 !important;
          }
          .page-break-node::after { display: none !important; }
          /* Hide visual-only chrome */
          .print\:hidden { display: none !important; }
          .draftpro-editor-content { padding-bottom: 0 !important; }
          /* Anti-orphan headings: keep headings with following content */
          h1, h2, h3, h4 { break-after: avoid !important; page-break-after: avoid !important; break-inside: avoid !important; }
          /* Keep heading + first paragraph together */
          h1 + p, h2 + p, h3 + p, h4 + p { break-before: avoid !important; page-break-before: avoid !important; }
          /* ── PRINT/PREVIEW PARITY (2026-12-27, document-gaps round) ──
             The blanket p/table/ul break-inside: avoid rule forced WHOLE
             paragraphs and WHOLE tables to the next page. A paragraph or
             long table near a page bottom left a huge blank band on the
             printed page — and print DISAGREED with the on-screen A4
             preview, which splits paragraphs across pages (the continuation
             engine). Print now breaks exactly where the screen breaks:
             orphans/widows keep lines honest, rows never split mid-row, and
             table headers repeat on continuation pages. */
          p { orphans: 2; widows: 2; }
          /* Table rows never split mid-row; the table itself may continue
             onto the next page (headers repeat — matches Word's behaviour). */
          tr { break-inside: avoid !important; page-break-inside: avoid !important; }
          thead { display: table-header-group; }
          tfoot { display: table-footer-group; }
          /* Keep list ITEMS whole — lists may break BETWEEN items. */
          li { break-inside: avoid !important; page-break-inside: avoid !important; }
          /* Atomic blocks: images and placeholder pills never split. */
          img, [data-type="legal-placeholder"] { break-inside: avoid !important; page-break-inside: avoid !important; }
        }
      `}</style>
        {ConfirmDialogEl}
        </div >
    );
};

// ─── Citation Completeness Checker ─────────────────────────────────────
// Parses a citation string and checks for missing metadata that a
// professional legal citation should contain. Returns a list of
// missing fields with descriptions.
//
// Supports three citation styles:
//   1. Bluebook (US): <Party v. Party>, <Volume> <Reporter> <Page> (<Court> <Year>)
//   2. OSCOLA (UK): <Party v Party> [<Year>] <Volume> <Reporter> <Page>
//   3. Nigerian NWLR: <Party v. Party> (<Year>) <Volume> NWLR (Pt. <N>) <Page>
//   4. LPELR format: <Party v. Party> (<Year>) LPELR-<N> (<Court>)
//
// Returns [] if no issues, or an array of {field, message} objects.

interface CitationIssue {
    field: string;
    message: string;
}

// ─── Citation Completeness Checker (uses new 6-class taxonomy) ──────
// Replaced the old binary statute/case-law checker with the full
// citationClassifier that supports 6 classes: Statute, Case Law,
// Constitutional, Contract, Direct Quote, Secondary Source.
// Each class has its own completeness rules — no more flagging valid
// statute citations as incomplete for lacking a reporter/volume.
function checkCitationCompleteness(text: string): CitationIssue[] {
    const result = classifyAndCheckCitation(text);
    return result.issues;
}

// ─── CitationCard ──────────────────────────────────────────────────────────
// A clickable citation card that expands to show deeper insight.
// When clicked, it fetches the source URL (if available) and shows
// the actual web content — giving the user real insight into the source.
//
// Slimline design per Part 3 spec:
//   - Subtle borders, muted colours
//   - Hover-reveal action buttons (no persistent "Research" button)
//   - Citation completeness checker with muted orange dot warning
//   - Expanded view shows the insight + actions

interface CitationCardProps {
    cite: {
        id: string;
        number: number;
        type: string;
        text: string;
        url?: string;
        jurisdiction?: string;
    };
    onSendToResearch: (cite: any) => void;
    /** When true, shows a "Generating query…" spinner on the Research button. */
    isGeneratingQuery?: boolean;
}

const CitationCard: React.FC<CitationCardProps> = ({ cite, onSendToResearch, isGeneratingQuery }) => {
    const [expanded, setExpanded] = useState(false);
    const [loading, setLoading] = useState(false);
    const [insight, setInsight] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    // Run the completeness check ONCE on mount (memoised) — it doesn't
    // change unless the citation text changes.
    const classification = useMemo(() => classifyAndCheckCitation(cite.text), [cite.text]);
    const issues = classification.issues;

    const handleClick = async () => {
        if (!expanded && !insight && cite.url) {
            // Fetch the source URL for deeper insight
            setExpanded(true);
            setLoading(true);
            setError(null);
            try {
                const { fetchUrlContentClient } = await import('../../../utils/webFetchClient');
                const result = await fetchUrlContentClient(cite.url);
                if (result.success && result.content) {
                    // Show the first 1000 chars of the fetched content as insight
                    setInsight(result.content.substring(0, 1000) + (result.content.length > 1000 ? '...' : ''));
                } else {
                    setError(result.message || 'Could not fetch source content.');
                }
            } catch (err: any) {
                setError(err.message || 'Failed to fetch source.');
            } finally {
                setLoading(false);
            }
        } else {
            setExpanded(!expanded);
        }
    };

    return (
        <div
            className={`group relative rounded-md border transition-all cursor-pointer
                ${expanded
                    ? 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-600 shadow-sm'
                    : 'bg-white dark:bg-zinc-800/60 border-slate-200 dark:border-zinc-700/60 hover:border-slate-300 dark:hover:border-zinc-600 hover:shadow-sm'
                }`}
            onClick={handleClick}
        >
            <div className="p-2.5">
                <div className="flex items-start gap-2">
                    {/* Citation number badge — slimmer, more muted */}
                    <span className="flex-shrink-0 w-5 h-5 bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 rounded text-2xs font-bold flex items-center justify-center mt-0.5">
                        {cite.number}
                    </span>

                    <div className="flex-1 min-w-0">
                        {/* Citation text — slightly smaller, more readable */}
                        <p className="text-2xs font-medium text-slate-800 dark:text-zinc-100 leading-relaxed pr-1">{cite.text}</p>

                        {/* Metadata row — compact */}
                        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                            {/* Classification badge — shows the citation class */}
                            <span className={`text-3xs font-bold uppercase tracking-wider px-1 py-0.5 rounded ${
                                classification.citationClass === 'statute' ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300' :
                                classification.citationClass === 'case_law' ? 'bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-300' :
                                classification.citationClass === 'constitutional' ? 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300' :
                                classification.citationClass === 'unclassified' ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-300' :
                                'bg-slate-100 dark:bg-zinc-700/80 text-slate-500 dark:text-zinc-400'
                            }`}>
                                {classification.className}
                            </span>
                            {/* Pinpoint — shows the specific section/clause if extracted */}
                            {classification.pinpoint && (
                                <span className="text-3xs font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-1 py-0.5 rounded">
                                    {classification.pinpoint}
                                </span>
                            )}
                            {cite.jurisdiction && (
                                <span className="text-3xs font-medium text-slate-400 dark:text-zinc-500">
                                    {cite.jurisdiction}
                                </span>
                            )}

                            {/* Citation Completeness Indicator — muted orange dot */}
                            {issues.length > 0 && (
                                <Tooltip text={issues.map(i => `${i.message}`).join('\n')}>
                                    <span
                                        className="inline-flex items-center justify-center w-3 h-3 cursor-help"
                                        title={issues.map(i => i.message).join('\n')}
                                        aria-label={`Citation has ${issues.length} completeness issue${issues.length > 1 ? 's' : ''}`}
                                    >
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 dark:bg-amber-500 animate-pulse" />
                                    </span>
                                </Tooltip>
                            )}

                            {/* Expand chevron — auto-pushed to right */}
                            <svg className={`w-3 h-3 text-slate-300 dark:text-zinc-600 transition-transform ml-auto ${expanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                            </svg>
                        </div>

                        {/* Hover-reveal action buttons — appear on hover OR when expanded.
                            Per Part 3 spec: no persistent buttons. */}
                        {(expanded) && (
                            <div className="flex gap-1.5 mt-2 animate-in fade-in slide-in-from-top-1 duration-150">
                                {cite.url && (
                                    <a
                                        href={cite.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        className="flex-1 flex items-center justify-center gap-1 px-1.5 py-1 bg-slate-50 dark:bg-zinc-700/50 text-slate-600 dark:text-zinc-300 rounded text-3xs font-bold hover:bg-slate-100 dark:hover:bg-zinc-700 transition-colors border border-slate-200 dark:border-zinc-700"
                                        title="Open source URL in a new tab"
                                    >
                                        <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                                        </svg>
                                        Open
                                    </a>
                                )}
                                <button
                                    onClick={(e) => { e.stopPropagation(); onSendToResearch(cite); }}
                                    disabled={isGeneratingQuery}
                                    className="flex-1 flex items-center justify-center gap-1 px-1.5 py-1 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300 rounded text-3xs font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition-colors border border-emerald-200 dark:border-emerald-800/50 disabled:opacity-60 disabled:cursor-wait"
                                    title="Generate a research query and open Research in a new tab"
                                >
                                    {isGeneratingQuery ? (
                                        <>
                                            <svg className="w-2.5 h-2.5 animate-spin" fill="none" viewBox="0 0 24 24">
                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                            </svg>
                                            Generating…
                                        </>
                                    ) : (
                                        <>
                                            <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                                            </svg>
                                            Research
                                        </>
                                    )}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Expanded insight panel — slimmer, more refined */}
            {expanded && (
                <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-100 dark:border-zinc-700/60 space-y-2">
                    {/* Completeness warnings — show in expanded view */}
                    {issues.length > 0 && (
                        <div className="bg-amber-50 dark:bg-amber-900/10 border border-amber-100 dark:border-amber-900/30 rounded p-1.5">
                            <p className="text-3xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1">Citation Completeness</p>
                            <ul className="space-y-0.5">
                                {issues.map((issue, i) => (
                                    <li key={i} className="text-3xs text-amber-700 dark:text-amber-300 flex items-start gap-1">
                                        <span className="text-amber-500 mt-0.5">⚠</span>
                                        <span className="flex-1">{issue.message}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {loading && (
                        <div className="flex items-center gap-2 text-2xs text-slate-500 dark:text-zinc-400 py-1">
                            <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                            </svg>
                            Fetching source content…
                        </div>
                    )}

                    {error && (
                        <p className="text-2xs text-amber-600 dark:text-amber-400 py-1">{error}</p>
                    )}

                    {insight && (
                        <div className="bg-slate-50 dark:bg-zinc-900/50 rounded p-2 max-h-40 overflow-y-auto custom-scrollbar">
                            <p className="text-3xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1">Source Content</p>
                            <p className="text-2xs text-slate-600 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">{insight}</p>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
