/**
 * DraftProRibbon.tsx — the DraftPro workspace ribbon, CORRECTIVELY REDESIGNED
 * (owner brief: "adopt a familiar desktop word processor interface" — the
 * Microsoft Word desktop application is the primary UI/UX reference).
 *
 * Structure mirrors the Word desktop ribbon exactly:
 *   File | Home | Insert | Layout | References | Review | View | AI Tools
 * (References + AI Tools are the LEGAL capability tabs — they never render
 * for a pure ATRIUM persona; see ribbonModel.visibleTabsFor.)
 *
 * TWO-ROW COMPACTION (owner brief 2026-12-20): the ribbon is exactly TWO
 * rows — the tab strip and ONE content row. Every group renders a single
 * horizontal control row (no stacked sub-rows, no grids that wrap): the
 * Clipboard is one line, the Font controls one line, the Paragraph controls
 * one line, and the Styles gallery shows the FIVE primary styles (Normal,
 * Heading 1–4) with the remaining styles (Heading 5–6) in a compact `More`
 * menu built on the ONE Menu primitive. The model (ribbonModel.ts) still
 * owns the full 7-entry gallery as data; only the render splits
 * primary/overflow. The Layout tab's static "Page Setup" text label is gone
 * (the A4 · 25mm · Times readout already lives at the right end of the tab
 * strip) and the duplicate Page Break (Layout "Breaks") is gone — Page
 * Break lives once, in Insert → Pages.
 *
 * The Home tab carries the Word group sequence:
 *   Clipboard | Font | Paragraph | Styles | Editing
 * Every group flexes to share the full ribbon width (grow), separated by
 * subtle vertical dividers with fixed-height captions.
 *
 * House rules kept: every visible control is functional (no dead buttons);
 * anything not yet built is simply not shown. The Classic toolbar remains
 * one toggle away (View → "Classic Toolbar"). The underlying TipTap editor,
 * persistence, pagination, export, review and ALOA flows are untouched.
 */
import React, { useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { safeGetHTML } from '../../../../utils/editorHtml';
import {
    Save, Printer, Eye, FileDown, Shield, Hash, Link2, Image as ImageIcon, Table as TableIcon,
    Type, Scissors, Mic, Wand2, Bold, Italic, Underline, Strikethrough, Subscript, Superscript,
    AlignLeft, AlignCenter, AlignRight, AlignJustify, List, ListOrdered, Indent, Outdent, Eraser, ChevronDown, FilePlus, PanelLeft, Maximize2,
    ZoomIn, ZoomOut, Landmark, ScrollText, PenLine, Minus, Plus, Keyboard,
    Check, X, MessageSquarePlus, GitCompare, Search, ShieldCheck,
    ClipboardPaste, Copy, Replace, TextSelect, Expand,
} from 'lucide-react';
import { Menu } from '../../../ui/Menu';
import { Button } from '../../../ui/Button';
import { toggleEditorFullscreen, useEditorFullscreen } from '../../../../workspace/editorFullscreen';
import { Select } from '../../../ui/Select';
import { Input } from '../../../ui/Input';
import { ToolbarBtn, ToolbarGroup } from './ToolbarPrimitives';
import { FONTS, FONT_SIZES, PAGE_NUMBER_POSITIONS, PAGE_NUMBER_FORMATS, type PageNumberConfig } from '../constants';
import {
    courtCaptionHtml, signatureBlockHtml, juratBlockHtml, scheduleHtml,
} from '../documentProfiles';
import {
    visibleTabsFor, HOME_GROUP_ORDER, STYLE_GALLERY, LINE_SPACING_OPTIONS,
    type RibbonTab, type StyleGalleryItem,
} from '../ribbonModel';
import type { DocumentProfileId } from '../documentProfiles';
import {
    applyPreset, resolveProfile, getRoleStyle, BODY_CLASS_ROLES, SPACING_PRESETS,
    type SpacingPreset, type SpacingRole,
} from '../../../../legal/drafting/typography';

export type RibbonModal =
    | 'placeholder' | 'link' | 'image' | 'table'
    | 'fill_placeholders' | 'save_template' | 'auto_format_rules' | 'redraft' | 'shortcuts';

export interface DraftProRibbonActions {
    newDoc: () => void;
    save: () => void;
    print: () => void;
    preview: () => void;
    exportFile: (format: 'docx' | 'pdf') => void;
    redraft: () => void;
    autoFormat: () => void;
    fillPlaceholders: () => void;
    navigatePlaceholder: (dir: 1 | -1) => void;
    insertCitationsToFooter: () => void;
    voiceEdit: () => void;
    openHeaderDesigner: () => void;
    openDraftModal: (modal: RibbonModal, prefillInput?: string) => void;
    /** Review (rebuild Phase 5/6) */
    toggleTracking: () => void;
    acceptAllChanges: () => void;
    rejectAllChanges: () => void;
    openReview: (view: 'changes' | 'comments' | 'finalise' | 'find' | 'compare') => void;
    newComment: () => void;
    /** Insert a footnote at the cursor and open the Notes editor. */
    insertFootnote: () => void;
    /** Insert (or replace) the firm's letterhead as real document content
     *  (2026-12-27). Uses existing firm data only; never invents. */
    insertLetterhead: () => void;
    /** Remove the in-content letterhead block — content otherwise untouched. */
    removeLetterhead: () => void;
    /** Contextual ALOA editing on the selected passage (controlled application). */
    aloaOnSelection: (mode: 'improve' | 'expand' | 'summarise' | 'explain') => void;
    /** Toast channel (clipboard fallbacks and similar honest notices). */
    notify?: (message: string, kind?: 'info' | 'error' | 'success') => void;
}

const WATERMARKS = ['DRAFT', 'CONFIDENTIAL', 'WITHOUT PREJUDICE', 'PRIVATE & CONFIDENTIAL'];

/** Mini-preview typography for a style-gallery tile (Times, like the document). */
const styleTileStyle = (item: StyleGalleryItem): React.CSSProperties => ({
    fontFamily: '"Times New Roman", serif',
    // Uppercase tiles (Heading 1) read wider — cap them so the label never truncates.
    fontSize: item.preview.uppercase ? '9px' : `${Math.max(9, Math.round(item.preview.fontSizePt * 0.62))}px`,
    fontWeight: item.preview.bold ? 700 : 400,
    fontStyle: item.preview.italic ? 'italic' : 'normal',
    textTransform: item.preview.uppercase ? 'uppercase' : 'none',
    letterSpacing: item.preview.uppercase ? '0.04em' : undefined,
});

export const DraftProRibbon: React.FC<{
    editor: Editor | null;
    title: string;
    isSaved: boolean;
    isDrafting: boolean;
    isSavingFile: boolean;
    isProperty: boolean;
    showAiPulse: boolean;
    placeholderCount: number;
    hasCitations: boolean;
    hasBundle: boolean;
    watermark: string | null;
    setWatermark: (v: string | null) => void;
    pageNumberConfig: PageNumberConfig;
    setPageNumberConfig: React.Dispatch<React.SetStateAction<PageNumberConfig>>;
    zoom: number;
    setZoom: React.Dispatch<React.SetStateAction<number>>;
    setFocusMode: React.Dispatch<React.SetStateAction<boolean>>;
    outlineOpen: boolean;
    setOutlineOpen: React.Dispatch<React.SetStateAction<boolean>>;
    onClassicMode: () => void;
    actions: DraftProRibbonActions;
    tracking?: boolean;
    changeCount?: number;
    commentCount?: number;
    hasSelection?: boolean;
    /** Document profile whose role defaults the spacing controls display. */
    documentProfile?: DocumentProfileId;
}> = ({
    editor, title, isSaved, isDrafting, isSavingFile, isProperty, showAiPulse, placeholderCount,
    hasCitations, hasBundle, watermark, setWatermark, pageNumberConfig, setPageNumberConfig,
    zoom, setZoom, setFocusMode, outlineOpen, setOutlineOpen, onClassicMode, actions,
    tracking = false, changeCount = 0, commentCount = 0, hasSelection = false,
    documentProfile = 'general',
}) => {
    const [tab, setTab] = useState<RibbonTab>('Home');
    // Owner brief 2026-12-29 §3.2: compact by default — the tab strip is the one
    // persistent row (~30px). Clicking a tab expands its control row; clicking
    // the active tab again (or the chevron) collapses it; the choice persists.
    const [expanded, setExpanded] = useState<boolean>(() => {
        try { return globalThis.localStorage?.getItem('draftpro-ribbon-expanded:v1') === '1'; } catch { return false; }
    });
    React.useEffect(() => {
        try { globalThis.localStorage?.setItem('draftpro-ribbon-expanded:v1', expanded ? '1' : '0'); } catch { /* storage unavailable */ }
    }, [expanded]);
    const [menu, setMenu] = useState<'watermark' | 'pagenum' | 'moreStyles' | null>(null);
    const watermarkAnchor = useRef<HTMLDivElement | null>(null);
    const pagenumAnchor = useRef<HTMLDivElement | null>(null);
    const moreStylesAnchor = useRef<HTMLDivElement | null>(null);

    const ch = () => (editor ? editor.chain().focus() : null) as any;
    // ── Role-aware spacing (DraftPro typography round) ──────────────────
    // The line-spacing control shows the EFFECTIVE spacing of the selected
    // paragraph's role (a manual override wins; otherwise the role default).
    // "Reset to style" restores the role default; the preset switch scales
    // body-class roles only — captions, signatures and jurats are structural
    // and never scale.
    const [spacingPreset, setSpacingPreset] = useState<SpacingPreset>('standard');
    const selectedParagraphAttrs = (editor?.getAttributes('paragraph') ?? {}) as { role?: string; lineHeight?: string };
    const selectedRole = ((selectedParagraphAttrs.role as string) || 'body') as SpacingRole;
    const roleDefaultLineHeight = getRoleStyle(documentProfile, selectedRole).lineHeight;
    const effectiveLineHeight = String(selectedParagraphAttrs.lineHeight || roleDefaultLineHeight);
    const resetToStyle = () => { editor?.chain().focus().unsetLineHeight().run(); };
    const applyPresetToDocument = (preset: SpacingPreset) => {
        setSpacingPreset(preset);
        if (!editor) return;
        const scaled = applyPreset(resolveProfile(documentProfile), preset);
        editor.chain().focus().command(({ tr }: { tr: any }) => {
            tr.doc.descendants((node: any, pos: number) => {
                if (node.type.name !== 'paragraph' && node.type.name !== 'heading') return;
                const role = ((node.attrs.role as string) || 'body') as SpacingRole;
                if (!BODY_CLASS_ROLES.includes(role)) return;
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, lineHeight: String(scaled[role].lineHeight) });
            });
            return true;
        }).run();
    };
    const insert = (html: string) => ch()?.insertContent(html).run();
    // FULL-SCREEN (reactive) — the View tab toggle + active state.
    const editorFullscreenActive = useEditorFullscreen();
    const fitWidth = () => {
        const scrollArea = document.getElementById('draftpro-scroll-area');
        // −48px reserves a balanced ≥24px gutter on EACH side at fit (Word's
        // page never touches the scroll-area edge).
        if (scrollArea) setZoom(Math.max(0.1, (scrollArea.clientWidth - 48) / 794));
    };

    // ── Clipboard (Word's Clipboard group — real, guarded implementations) ──
    const copySelection = () => {
        if (!editor) return;
        editor.commands.focus();
        const ok = document.execCommand('copy');
        if (!ok) actions.notify?.('Copy failed — select the text and press Ctrl+C.', 'info');
    };
    const cutSelection = () => {
        if (!editor) return;
        editor.commands.focus();
        const ok = document.execCommand('cut');
        if (!ok) actions.notify?.('Cut failed — select the text and press Ctrl+X.', 'info');
    };
    const pasteFromClipboard = () => {
        if (!editor) return;
        const clipboard = navigator.clipboard;
        if (!clipboard?.readText) {
            actions.notify?.('Your browser blocked clipboard access — use Ctrl+V to paste.', 'info');
            return;
        }
        clipboard.readText()
            .then((text) => { if (text) editor.chain().focus().insertContent(text).run(); })
            .catch(() => actions.notify?.('Your browser blocked clipboard access — use Ctrl+V to paste.', 'info'));
    };

    // ── Styles (the paragraph style gallery) ──
    const applyStyle = (item: StyleGalleryItem) => {
        if (!editor) return;
        if (item.kind === 'normal') editor.chain().focus().setParagraph().run();
        else editor.chain().focus().toggleHeading({ level: item.level as any }).run();
    };
    const isStyleActive = (item: StyleGalleryItem): boolean => {
        if (!editor) return false;
        if (item.kind === 'normal') return editor.isActive('paragraph') && !editor.isActive('heading');
        return editor.isActive('heading', { level: item.level });
    };

    const insertPartiesOrSignature = () => {
        const docTitle = (title || '').toLowerCase();
        const html = safeGetHTML(editor).toLowerCase();
        const isCourtProcess = /suit|motion|affidavit|pleading|originating|summons|petition|court|in the high court|in the magistrate|in the federal high court/.test(docTitle + html);
        if (isCourtProcess) insert('<div data-type="legal-parties-group"><p>Party Name</p></div>');
        else insert(signatureBlockHtml());
    };

    const tabs = visibleTabsFor(isProperty);

    return (
        <div className="flex-shrink-0 bg-white dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800 shadow-sm z-50 select-none">
            {/* ── Tab strip — File-tab height, Word order, persona-filtered ── */}
            <div className="flex items-stretch gap-0 px-2 pt-1 overflow-x-auto no-scrollbar" role="tablist" aria-label="DraftPro ribbon">
                {tabs.map((t) => (
                    <Button
                        key={t}
                        variant="bare"
                        role="tab"
                        aria-selected={tab === t}
                        aria-expanded={expanded && tab === t}
                        onClick={() => { if (tab === t) setExpanded((e) => !e); else { setTab(t); setExpanded(true); } }}
                        onDoubleClick={() => setExpanded(true)}
                        className={`px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors ${
                            tab === t
                                ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                                : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'
                        }`}
                    >
                        {t}
                    </Button>
                ))}
                <div className="flex-1" />
                <Button
                    variant="bare"
                    aria-label={expanded ? 'Collapse ribbon' : 'Expand ribbon'}
                    aria-expanded={expanded}
                    onClick={() => setExpanded((e) => !e)}
                    className="!px-2 !py-1 text-2xs font-bold text-slate-500 dark:text-zinc-400 hover:!text-slate-800 dark:hover:!text-zinc-100"
                >
                    {expanded ? '▴' : '▾'}
                </Button>
                <span className="hidden md:flex items-center px-2 text-2xs text-slate-400 dark:text-zinc-500">
                    A4 · 25mm margins · Times New Roman 12pt
                </span>
            </div>

            {/* ── Tab content — groups share the FULL width (grow); overflow
                    scrolls on narrow screens rather than crushing controls.
                    TWO-ROW COMPACTION: one control row — 40px controls +
                    py-0.5 + 13px caption + pt/pb-0.5 = 61px floor. ── */}
            <div className={`${expanded ? 'flex' : 'hidden'} items-stretch gap-0 px-1 py-0.5 overflow-x-auto custom-scrollbar no-scrollbar`} style={{ minHeight: 61 }}>

                {tab === 'File' && (
                    <>
                        <ToolbarGroup label="Actions" grow>
                            <ToolbarBtn icon={FilePlus} label="New" onClick={actions.newDoc} size="lg" disabled={!editor || isDrafting} />
                            <ToolbarBtn icon={Save} label="Save" onClick={actions.save} size="lg" disabled={isSaved || !editor || isDrafting} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Output" grow>
                            <ToolbarBtn icon={Printer} onClick={actions.print} size="lg" label="Print" disabled={!editor} />
                            <ToolbarBtn icon={Eye} label="Preview" onClick={actions.preview} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={FileDown} label={isSavingFile ? '…' : 'DOCX'} onClick={() => actions.exportFile('docx')} size="lg" disabled={!editor || isDrafting || isSavingFile} />
                            <ToolbarBtn icon={FileDown} label={isSavingFile ? '…' : 'PDF'} onClick={() => actions.exportFile('pdf')} size="lg" disabled={!editor || isDrafting || isSavingFile} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Document Assets" grow>
                            <ToolbarBtn icon={Save} label="Save Template" onClick={() => actions.openDraftModal('save_template', title || '')} size="lg" />
                            <ToolbarBtn icon={Type} label="Letterhead" onClick={actions.openHeaderDesigner} size="lg" />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Home' && (
                    <>
                        {/* ── Clipboard — ONE row (two-row compaction) ── */}
                        <ToolbarGroup label="Clipboard" grow className="min-w-[118px]">
                            <ToolbarBtn icon={ClipboardPaste} label="Paste" onClick={pasteFromClipboard} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={Scissors} onClick={cutSelection} size="sm" label="Cut" disabled={!editor} />
                            <ToolbarBtn icon={Copy} onClick={copySelection} size="sm" label="Copy" disabled={!editor} />
                        </ToolbarGroup>

                        {/* ── Font — family, size, B/I/U/S, sub/sup, colour, highlight — ONE row ── */}
                        <ToolbarGroup label="Font" grow className="min-w-[300px]">
                            <div className="flex items-center gap-1 w-full">
                                <div className="relative flex-1 min-w-[80px]">
                                    <Select
                                        styleVariant="bare"
                                        selectClassName="w-full text-xs h-7 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1.5 outline-none appearance-none pr-6"
                                        onChange={(e) => ch()?.setFontFamily(e.target.value).run()}
                                        value={editor?.getAttributes('textStyle').fontFamily || "'Times New Roman', serif"}
                                        disabled={!editor}
                                    >
                                        {FONTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                                    </Select>
                                    <ChevronDown className="absolute right-1 top-2 w-3 h-3 text-slate-400 pointer-events-none" />
                                </div>
                                <div className="relative w-11 shrink-0">
                                    <Select
                                        styleVariant="bare"
                                        selectClassName="w-full text-xs h-7 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none pr-4"
                                        onChange={(e) => ch()?.setFontSize(`${e.target.value}pt`).run()}
                                        value={(editor?.getAttributes('textStyle').fontSize || '12pt').replace('pt', '')}
                                        disabled={!editor}
                                    >
                                        {FONT_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
                                    </Select>
                                    <ChevronDown className="absolute right-0.5 top-2 w-3 h-3 text-slate-400 pointer-events-none" />
                                </div>
                                <ToolbarBtn icon={Bold} label="Bold" onClick={() => ch()?.toggleBold().run()} active={editor?.isActive('bold')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Italic} label="Italic" onClick={() => ch()?.toggleItalic().run()} active={editor?.isActive('italic')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Underline} label="Underline" onClick={() => ch()?.toggleUnderline().run()} active={editor?.isActive('underline')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Strikethrough} label="Strikethrough" onClick={() => ch()?.toggleStrike().run()} active={editor?.isActive('strike')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Subscript} label="Subscript" onClick={() => ch()?.toggleSubscript().run()} active={editor?.isActive('subscript')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Superscript} label="Superscript" onClick={() => ch()?.toggleSuperscript().run()} active={editor?.isActive('superscript')} size="sm" disabled={!editor} />
                                <Input
                                    type="color" styleVariant="bare" autoComplete="off" data-lpignore="true"
                                    className="w-7 h-7 p-0 border-0 bg-transparent cursor-pointer rounded overflow-hidden shrink-0"
                                    onChange={(e) => ch()?.setColor(e.target.value).run()}
                                    title="Text Color" disabled={!editor}
                                />
                                <Input
                                    type="color" styleVariant="bare" autoComplete="off" data-lpignore="true"
                                    className="w-7 h-7 p-0 border border-slate-200 dark:border-zinc-700 bg-transparent cursor-pointer rounded overflow-hidden shrink-0"
                                    onChange={(e) => ch()?.toggleHighlight({ color: e.target.value }).run()}
                                    title="Highlight Color" disabled={!editor}
                                />
                                <ToolbarBtn icon={Eraser} onClick={() => ch()?.unsetAllMarks().run()} size="sm" label="Clear Formatting" disabled={!editor} />
                            </div>
                        </ToolbarGroup>

                        {/* ── Paragraph — lists, indent, alignment, spacing — ONE row ── */}
                        <ToolbarGroup label="Paragraph" grow className="min-w-[300px]">
                            <div className="flex items-center gap-0.5 w-full">
                                <ToolbarBtn icon={List} label="Bullets" onClick={() => ch()?.toggleBulletList().run()} active={editor?.isActive('bulletList')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={ListOrdered} label="Numbering" onClick={() => ch()?.toggleOrderedList().run()} active={editor?.isActive('orderedList')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Outdent} label="Decrease Indent" onClick={() => ch()?.liftListItem('listItem').run()} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Indent} label="Increase Indent" onClick={() => ch()?.sinkListItem('listItem').run()} size="sm" disabled={!editor} />
                                <span className="w-px h-5 bg-slate-200 dark:bg-zinc-700 mx-0.5 shrink-0" />
                                <ToolbarBtn icon={AlignLeft} label="Align Left" onClick={() => ch()?.setTextAlign('left').run()} active={editor?.isActive({ textAlign: 'left' })} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={AlignCenter} label="Align Center" onClick={() => ch()?.setTextAlign('center').run()} active={editor?.isActive({ textAlign: 'center' })} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={AlignRight} label="Align Right" onClick={() => ch()?.setTextAlign('right').run()} active={editor?.isActive({ textAlign: 'right' })} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={AlignJustify} label="Justify" onClick={() => ch()?.setTextAlign('justify').run()} active={editor?.isActive({ textAlign: 'justify' })} size="sm" disabled={!editor} />
                                <Select
                                    styleVariant="bare"
                                    selectClassName="w-[60px] text-xs h-7 ml-1 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none shrink-0"
                                    onChange={(e) => ch()?.setLineHeight(e.target.value).run()}
                                    value={effectiveLineHeight}
                                    disabled={!editor}
                                    title={`Line spacing — ${selectedRole} role (default ${roleDefaultLineHeight})`}
                                >
                                    {LINE_SPACING_OPTIONS.map((lh) => <option key={lh} value={lh}>{lh}</option>)}
                                </Select>
                                <Button
                                    variant="bare"
                                    size="sm"
                                    onClick={resetToStyle}
                                    disabled={!editor}
                                    title={`Reset to style (${selectedRole} default ${roleDefaultLineHeight})`}
                                    className="h-7 px-1.5 text-xs shrink-0"
                                >
                                    Reset
                                </Button>
                                <Select
                                    styleVariant="bare"
                                    selectClassName="w-[76px] text-xs h-7 ml-1 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none shrink-0"
                                    onChange={(e) => applyPresetToDocument(e.target.value as SpacingPreset)}
                                    value={spacingPreset}
                                    disabled={!editor}
                                    title="Spacing preset — scales body text only, never captions or signature blocks"
                                >
                                    {(Object.keys(SPACING_PRESETS) as SpacingPreset[]).map((id) => (
                                        <option key={id} value={id}>{SPACING_PRESETS[id].label}</option>
                                    ))}
                                </Select>
                            </div>
                        </ToolbarGroup>

                        {/* ── Styles — FIVE primary tiles + More ▾ (H5/H6 live in
                            the overflow menu; the model still owns all seven) ── */}
                        <ToolbarGroup label="Styles" grow className="min-w-[250px]">
                            <div className="flex items-center gap-1 w-full">
                                {STYLE_GALLERY.slice(0, 5).map((item) => (
                                    <Button
                                        key={item.id}
                                        variant="bare"
                                        onMouseDown={(e) => { e.preventDefault(); applyStyle(item); }}
                                        disabled={!editor}
                                        title={item.label}
                                        className={`h-8 px-1.5 rounded border overflow-hidden whitespace-nowrap text-left flex-1 min-w-[48px] ${
                                            isStyleActive(item)
                                                ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/30'
                                                : 'border-slate-200 dark:border-zinc-700 hover:border-slate-300 dark:hover:border-zinc-600'
                                        }`}
                                    >
                                        <span className="text-slate-700 dark:text-zinc-200 truncate" style={styleTileStyle(item)}>
                                            {item.label}
                                        </span>
                                    </Button>
                                ))}
                                <div ref={moreStylesAnchor} className="relative shrink-0">
                                    <Button
                                        variant="bare"
                                        onMouseDown={(e) => { e.preventDefault(); setMenu(menu === 'moreStyles' ? null : 'moreStyles'); }}
                                        disabled={!editor}
                                        title="More styles — Heading 5, Heading 6"
                                        aria-label="More styles"
                                        className="h-8 px-2 rounded border border-slate-200 dark:border-zinc-700 hover:border-slate-300 dark:hover:border-zinc-600 flex items-center gap-1 text-slate-600 dark:text-zinc-300"
                                    >
                                        <span className="text-xs font-medium">More</span>
                                        <ChevronDown className="w-3 h-3 text-slate-400" />
                                    </Button>
                                    <Menu
                                        anchorRef={moreStylesAnchor}
                                        open={menu === 'moreStyles'}
                                        onClose={() => setMenu(null)}
                                        minWidth={150}
                                        ariaLabel="More styles"
                                    >
                                        {STYLE_GALLERY.slice(5).map((item) => (
                                            <Button
                                                key={item.id}
                                                variant="bare"
                                                onMouseDown={(e) => { e.preventDefault(); applyStyle(item); setMenu(null); }}
                                                title={item.label}
                                                className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${
                                                    isStyleActive(item) ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-zinc-400'
                                                }`}
                                            >
                                                <span style={styleTileStyle(item)}>{item.label}</span>
                                            </Button>
                                        ))}
                                    </Menu>
                                </div>
                            </div>
                        </ToolbarGroup>

                        {/* ── Editing ── */}
                        <ToolbarGroup label="Editing" grow className="min-w-[118px]">
                            <ToolbarBtn icon={Search} label="Find" onClick={() => actions.openReview('find')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={Replace} label="Replace" onClick={() => actions.openReview('find')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={TextSelect} onClick={() => ch()?.selectAll().run()} size="sm" label="Select All" disabled={!editor} />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Insert' && (
                    <>
                        <ToolbarGroup label="Links" grow>
                            <ToolbarBtn icon={Link2} label="Link" onClick={() => actions.openDraftModal('link', editor?.getAttributes('link').href || '')} size="lg" active={editor?.isActive('link')} disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Illustrations" grow>
                            <ToolbarBtn icon={ImageIcon} label="Image" onClick={() => actions.openDraftModal('image')} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Tables" grow>
                            <ToolbarBtn icon={TableIcon} label="Table" onClick={() => actions.openDraftModal('table')} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Text" grow>
                            <ToolbarBtn icon={Type} label="Placeholder" onClick={() => actions.openDraftModal('placeholder')} size="lg" className="text-amber-600 dark:text-amber-400" disabled={!editor} />
                            <ToolbarBtn icon={ScrollText} label="Footnote" onClick={actions.insertFootnote} size="lg" className="text-indigo-600 dark:text-indigo-400" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Pages" grow>
                            <ToolbarBtn icon={Minus} label="Page Break" onClick={() => ch()?.setPageBreak().run()} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Letterhead" grow>
                            {/* Insert/replace the firm's own letterhead as real
                                document content (one per document — an existing
                                block is replaced, never duplicated). */}
                            <ToolbarBtn icon={ImageIcon} label="Letterhead" onClick={actions.insertLetterhead} size="lg" className="text-indigo-600" disabled={!editor} />
                            <ToolbarBtn icon={Scissors} label="Remove" onClick={actions.removeLetterhead} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label={isProperty ? 'Signature & Schedule' : 'Legal Structure'} grow>
                            {!isProperty && (
                                <>
                                    <ToolbarBtn icon={Landmark} label="Court Caption" onClick={() => insert(courtCaptionHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                                    <ToolbarBtn icon={Scissors} label="Parties" onClick={insertPartiesOrSignature} size="lg" className="text-indigo-600" disabled={!editor} />
                                    <ToolbarBtn icon={ScrollText} label="Jurat" onClick={() => insert(juratBlockHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                                </>
                            )}
                            <ToolbarBtn icon={PenLine} label="Signature" onClick={() => insert(signatureBlockHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                            <ToolbarBtn icon={Plus} label="Schedule" onClick={() => insert(scheduleHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Layout' && (
                    <>
                        {/* Layout "Page Setup" used to be a static two-line text
                            label occupying a full group; the SAME facts live as
                            the tab-strip caption (A4 · 25mm margins · Times New
                            Roman 12pt), so the group is gone. "Breaks" was the
                            duplicate Page Break — Page Break lives ONCE, in
                            Insert → Pages. Remaining groups are the real
                            controls: watermark + page numbers. */}
                        <ToolbarGroup label="Page Background" grow>
                            <div ref={watermarkAnchor} className="relative">
                                <ToolbarBtn
                                    icon={Shield}
                                    label="Watermark"
                                    onClick={() => setMenu(menu === 'watermark' ? null : 'watermark')}
                                    size="lg"
                                    className={watermark ? 'text-red-500' : ''}
                                    disabled={!editor}
                                />
                                <Menu
                                    anchorRef={watermarkAnchor}
                                    open={menu === 'watermark'}
                                    onClose={() => setMenu(null)}
                                    minWidth={140}
                                    ariaLabel="Watermark"
                                >
                                    {WATERMARKS.map((wm) => (
                                        <Button
                                            key={wm}
                                            variant="bare"
                                            onClick={() => { setWatermark(watermark === wm ? null : wm); setMenu(null); }}
                                            className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${watermark === wm ? 'font-bold text-red-500' : 'text-slate-600 dark:text-zinc-400'}`}
                                        >
                                            {wm}
                                        </Button>
                                    ))}
                                    {watermark && (
                                        <>
                                            <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />
                                            <Button variant="bare" onClick={() => { setWatermark(null); setMenu(null); }} className="block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500">
                                                Remove Watermark
                                            </Button>
                                        </>
                                    )}
                                </Menu>
                            </div>
                        </ToolbarGroup>
                        <ToolbarGroup label="Page Numbers" grow>
                            <div ref={pagenumAnchor} className="relative">
                                <ToolbarBtn
                                    icon={Hash}
                                    label="Page #"
                                    onClick={() => setMenu(menu === 'pagenum' ? null : 'pagenum')}
                                    size="lg"
                                    className={pageNumberConfig.enabled ? 'text-blue-600 dark:text-blue-400' : ''}
                                    disabled={!editor}
                                />
                                <Menu
                                    anchorRef={pagenumAnchor}
                                    open={menu === 'pagenum'}
                                    onClose={() => setMenu(null)}
                                    minWidth={200}
                                    ariaLabel="Page numbers"
                                >
                                    <label className="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 cursor-pointer">
                                        <Input
                                            type="checkbox" styleVariant="bare"
                                            checked={pageNumberConfig.enabled}
                                            onChange={(e) => setPageNumberConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
                                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                        />
                                        <span className="font-semibold text-slate-700 dark:text-zinc-300">Show page numbers</span>
                                    </label>
                                    <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />
                                    <p className="px-3 py-1 text-2xs uppercase font-bold text-slate-400">Position</p>
                                    {PAGE_NUMBER_POSITIONS.map((pos) => (
                                        <Button
                                            key={pos.val}
                                            variant="bare"
                                            onClick={() => setPageNumberConfig((prev) => ({ ...prev, position: pos.val, enabled: pos.val !== 'none' }))}
                                            className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${pageNumberConfig.position === pos.val ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-zinc-400'}`}
                                        >
                                            {pos.label}
                                        </Button>
                                    ))}
                                    <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />
                                    <p className="px-3 py-1 text-2xs uppercase font-bold text-slate-400">Format</p>
                                    {PAGE_NUMBER_FORMATS.map((fmt) => (
                                        <Button
                                            key={fmt.val}
                                            variant="bare"
                                            onClick={() => setPageNumberConfig((prev) => ({ ...prev, format: fmt.val }))}
                                            className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-zinc-700 ${pageNumberConfig.format === fmt.val ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-zinc-400'}`}
                                        >
                                            {fmt.label}
                                        </Button>
                                    ))}
                                    <div className="border-t border-slate-200 dark:border-zinc-700 my-1" />
                                    <p className="px-3 py-1 text-2xs uppercase font-bold text-slate-400">Start from</p>
                                    <div className="flex items-center gap-2 px-3 py-1.5">
                                        <Button
                                            variant="bare"
                                            onClick={() => setPageNumberConfig((prev) => ({ ...prev, startFrom: Math.max(1, prev.startFrom - 1) }))}
                                            className="w-6 h-6 rounded bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-600 flex items-center justify-center text-xs font-bold"
                                        >
                                            −
                                        </Button>
                                        <span className="text-xs font-semibold text-slate-700 dark:text-zinc-300 w-6 text-center">{pageNumberConfig.startFrom}</span>
                                        <Button
                                            variant="bare"
                                            onClick={() => setPageNumberConfig((prev) => ({ ...prev, startFrom: prev.startFrom + 1 }))}
                                            className="w-6 h-6 rounded bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-600 flex items-center justify-center text-xs font-bold"
                                        >
                                            +
                                        </Button>
                                    </div>
                                </Menu>
                            </div>
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'References' && (
                    <>
                        <ToolbarGroup label="Citations" grow>
                            {hasCitations ? (
                                <ToolbarBtn icon={ScrollText} label="Citations → Footer" onClick={actions.insertCitationsToFooter} size="lg" className="text-emerald-600 dark:text-emerald-400" />
                            ) : (
                                <span className="text-2xs text-slate-400 dark:text-zinc-500 px-1 self-center leading-tight max-w-[150px]">
                                    Citations appear here when the draft was generated with ALOA research.
                                </span>
                            )}
                        </ToolbarGroup>
                        <ToolbarGroup label="Fields" grow>
                            <ToolbarBtn icon={Scissors} label={`Fill (${placeholderCount})`} onClick={actions.fillPlaceholders} size="lg" className="text-amber-600 dark:text-amber-400" />
                            <ToolbarBtn icon={ChevronDown} label="Next Field" onClick={() => actions.navigatePlaceholder(1)} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={ChevronDown} label="Prev Field" onClick={() => actions.navigatePlaceholder(-1)} size="sm" className="rotate-180" disabled={!editor} />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Review' && (
                    <>
                        <ToolbarGroup label="Proofing" grow>
                            <ToolbarBtn icon={Search} label="Find" onClick={() => actions.openReview('find')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={Replace} label="Replace" onClick={() => actions.openReview('find')} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Tracking" grow>
                            <ToolbarBtn icon={PenLine} label={tracking ? 'Tracking On' : 'Track Changes'} onClick={actions.toggleTracking} size="lg" active={tracking} disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Changes" grow>
                            <ToolbarBtn icon={Check} label={`Accept (${changeCount})`} onClick={actions.acceptAllChanges} size="lg" disabled={!editor || !changeCount} className="text-emerald-600 dark:text-emerald-400" />
                            <ToolbarBtn icon={X} label={`Reject (${changeCount})`} onClick={actions.rejectAllChanges} size="lg" disabled={!editor || !changeCount} className="text-rose-600 dark:text-rose-400" />
                        </ToolbarGroup>
                        <ToolbarGroup label="Comments" grow>
                            <ToolbarBtn icon={MessageSquarePlus} label={hasSelection ? 'New Comment' : 'Comments'} onClick={hasSelection ? actions.newComment : () => actions.openReview('comments')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={ScrollText} label={`Threads (${commentCount})`} onClick={() => actions.openReview('comments')} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Compare" grow>
                            <ToolbarBtn icon={GitCompare} label="Compare" onClick={() => actions.openReview('compare')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={ShieldCheck} label="Finalise" onClick={() => actions.openReview('finalise')} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Fields & Format" grow>
                            <ToolbarBtn icon={Scissors} label={`Fill (${placeholderCount})`} onClick={actions.fillPlaceholders} size="lg" className="text-amber-600 dark:text-amber-400" />
                            {!isProperty && (
                                <ToolbarBtn icon={Wand2} label="Auto-Format" onClick={actions.autoFormat} size="lg" className="text-emerald-600 dark:text-emerald-400" />
                            )}
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'View' && (
                    <>
                        <ToolbarGroup label="Document Views" grow>
                            <ToolbarBtn icon={Maximize2} label="Focus" onClick={() => setFocusMode((f) => !f)} size="lg" active={false} />
                            {/* FULL-SCREEN (2026-12-27): hides the outer app chrome
                                (header + mobile nav); Escape exits; the workspace
                                tab strip stays for multi-document navigation. */}
                            <ToolbarBtn icon={Expand} label={editorFullscreenActive ? 'Exit Full Screen' : 'Full Screen'} onClick={() => toggleEditorFullscreen()} size="lg" active={editorFullscreenActive} />
                            <ToolbarBtn icon={PanelLeft} label="Classic Toolbar" onClick={onClassicMode} size="lg" />
                        </ToolbarGroup>
                        <ToolbarGroup label="Show" grow>
                            <ToolbarBtn icon={PanelLeft} label={outlineOpen ? 'Hide Outline' : 'Outline'} onClick={() => setOutlineOpen((v) => !v)} size="lg" active={outlineOpen} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Zoom" grow className="min-w-[150px]">
                            <ToolbarBtn icon={ZoomOut} label="Zoom Out" onClick={() => setZoom((z) => Math.max(0.3, z - 0.1))} size="sm" />
                            <span className="text-xs font-semibold w-10 text-center">{Math.round(zoom * 100)}%</span>
                            <ToolbarBtn icon={ZoomIn} label="Zoom In" onClick={() => setZoom((z) => Math.min(3.0, z + 0.1))} size="sm" />
                            <Button variant="bare" onClick={fitWidth} className="text-2xs px-1.5 py-1 rounded text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 font-medium whitespace-nowrap" title="Fit width">
                                Fit
                            </Button>
                        </ToolbarGroup>
                        <ToolbarGroup label="Shortcuts" grow>
                            <ToolbarBtn icon={Keyboard} label="Shortcuts" onClick={() => actions.openDraftModal('shortcuts')} size="lg" />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'AI Tools' && (
                    <>
                        <ToolbarGroup label="DraftPro AI" variant="ai" grow>
                            <div className={showAiPulse ? 'draftpro-ai-pulse' : ''}>
                                <ToolbarBtn
                                    icon={Wand2}
                                    label="Redraft"
                                    onClick={actions.redraft}
                                    size="lg"
                                    disabled={!editor || isDrafting}
                                    className="text-blue-600 dark:text-blue-400"
                                />
                            </div>
                            {!isProperty && (
                                <div className={showAiPulse ? 'draftpro-ai-pulse' : ''}>
                                    <ToolbarBtn
                                        icon={Wand2}
                                        label="Auto-Format"
                                        onClick={actions.autoFormat}
                                        size="lg"
                                        className="text-emerald-600 dark:text-emerald-400"
                                    />
                                </div>
                            )}
                        </ToolbarGroup>
                        <ToolbarGroup label={hasSelection ? 'Selected text' : 'Select text'} variant="ai" grow>
                            <ToolbarBtn icon={Wand2} label="Improve" onClick={() => actions.aloaOnSelection('improve')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                            <ToolbarBtn icon={Wand2} label="Expand" onClick={() => actions.aloaOnSelection('expand')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                            <ToolbarBtn icon={Wand2} label="Summarise" onClick={() => actions.aloaOnSelection('summarise')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                            <ToolbarBtn icon={Wand2} label="Explain" onClick={() => actions.aloaOnSelection('explain')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                        </ToolbarGroup>
                        <ToolbarGroup label="Voice" variant="ai" grow>
                            {hasBundle ? (
                                <ToolbarBtn icon={Mic} label="Voice Edit" onClick={actions.voiceEdit} size="lg" className="text-violet-600 dark:text-violet-400" disabled={!editor} />
                            ) : (
                                <span className="text-2xs text-slate-400 dark:text-zinc-500 px-1 self-center leading-tight max-w-[160px]">
                                    Voice editing is available for structured litigation bundles.
                                </span>
                            )}
                        </ToolbarGroup>
                        <ToolbarGroup label="Fields" variant="ai" grow>
                            <ToolbarBtn icon={Scissors} label={`Fill (${placeholderCount})`} onClick={actions.fillPlaceholders} size="lg" className="text-amber-600 dark:text-amber-400" />
                        </ToolbarGroup>
                    </>
                )}
            </div>
        </div>
    );
};

export default DraftProRibbon;
