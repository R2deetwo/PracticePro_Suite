/**
 * DraftProRibbon.tsx — the REBUILT DraftPro workspace toolbar (master brief
 * §7.2, rebuild Phase 2): a contextual, tabbed ribbon —
 *   File | Home | Insert | Layout | References | Review | View | AI Tools
 * — replacing the single overflow-x strip. Every visible control is
 * functional (house rule: no dead buttons); anything not yet built is
 * simply not shown. The Classic toolbar remains one toggle away (View →
 * "Classic Toolbar") for the whole rebuild, exactly like the Classic
 * Workspace during the navigation redesign.
 */
import React, { useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
    Save, Printer, Eye, FileDown, Shield, Hash, Link2, Image as ImageIcon, Table as TableIcon,
    Type, Scissors, Mic, Wand2, Bold, Italic, Underline, Strikethrough, Subscript, Superscript,
    AlignLeft, AlignCenter, AlignRight, AlignJustify, List, ListOrdered, Indent, Outdent, Eraser, Undo2, Redo2, ChevronDown, FilePlus, PanelLeft, Maximize2,
    ZoomIn, ZoomOut, Landmark, ScrollText, PenLine, Minus, Plus, Keyboard,
    Check, CheckCheck, X, MessageSquarePlus, GitCompare, Search, ShieldCheck,
} from 'lucide-react';
import { Menu } from '../../../ui/Menu';
import { Button } from '../../../ui/Button';
import { Select } from '../../../ui/Select';
import { Input } from '../../../ui/Input';
import { ToolbarBtn, ToolbarGroup } from './ToolbarPrimitives';
import { FONTS, FONT_SIZES, PAGE_NUMBER_POSITIONS, PAGE_NUMBER_FORMATS, type PageNumberConfig } from '../constants';
import {
    courtCaptionHtml, signatureBlockHtml, juratBlockHtml, scheduleHtml,
} from '../documentProfiles';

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
    /** Contextual ALOA editing on the selected passage (controlled application). */
    aloaOnSelection: (mode: 'improve' | 'expand' | 'summarise' | 'explain') => void;
}

const TABS = ['File', 'Home', 'Insert', 'Layout', 'References', 'Review', 'View', 'AI Tools'] as const;
type Tab = (typeof TABS)[number];

const WATERMARKS = ['DRAFT', 'CONFIDENTIAL', 'WITHOUT PREJUDICE', 'PRIVATE & CONFIDENTIAL'];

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
}> = ({
    editor, title, isSaved, isDrafting, isSavingFile, isProperty, showAiPulse, placeholderCount,
    hasCitations, hasBundle, watermark, setWatermark, pageNumberConfig, setPageNumberConfig,
    zoom, setZoom, setFocusMode, outlineOpen, setOutlineOpen, onClassicMode, actions,
    tracking = false, changeCount = 0, commentCount = 0, hasSelection = false,
}) => {
    const [tab, setTab] = useState<Tab>('Home');
    const [menu, setMenu] = useState<'watermark' | 'pagenum' | null>(null);
    const watermarkAnchor = useRef<HTMLDivElement | null>(null);
    const pagenumAnchor = useRef<HTMLDivElement | null>(null);

    const ch = () => (editor ? editor.chain().focus() : null) as any;
    const insert = (html: string) => ch()?.insertContent(html).run();
    const fitWidth = () => {
        const scrollArea = document.getElementById('draftpro-scroll-area');
        if (scrollArea) setZoom(Math.max(0.1, (scrollArea.clientWidth - 40) / 794));
    };

    const insertPartiesOrSignature = () => {
        const docTitle = (title || '').toLowerCase();
        const html = (editor?.getHTML() || '').toLowerCase();
        const isCourtProcess = /suit|motion|affidavit|pleading|originating|summons|petition|court|in the high court|in the magistrate|in the federal high court/.test(docTitle + html);
        if (isCourtProcess) insert('<div data-type="legal-parties-group"><p>Party Name</p></div>');
        else insert(signatureBlockHtml());
    };

    return (
        <div className="flex-shrink-0 bg-white dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800 shadow-sm z-50 select-none">
            {/* ── Tab strip ── */}
            <div className="flex items-stretch gap-0 px-1 pt-0.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="DraftPro ribbon">
                {TABS.map((t) => (
                    <Button
                        key={t}
                        variant="bare"
                        role="tab"
                        aria-selected={tab === t}
                        onClick={() => setTab(t)}
                        className={`px-3 py-1 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors ${
                            tab === t
                                ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                                : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'
                        }`}
                    >
                        {t}
                    </Button>
                ))}
                <div className="flex-1" />
                <span className="hidden md:flex items-center px-2 text-2xs text-slate-400 dark:text-zinc-500">
                    A4 · 25mm margins · Times New Roman 12pt
                </span>
            </div>

            {/* ── Tab content ── */}
            <div className="flex items-stretch gap-0 px-0.5 py-0.5 overflow-x-auto custom-scrollbar no-scrollbar" style={{ minHeight: 58 }}>

                {tab === 'File' && (
                    <>
                        <ToolbarGroup label="File">
                            <ToolbarBtn icon={FilePlus} label="New" onClick={actions.newDoc} size="lg" disabled={!editor || isDrafting} />
                            <ToolbarBtn icon={Save} label="Save" onClick={actions.save} size="lg" disabled={isSaved || !editor || isDrafting} />
                            <div className="flex flex-col gap-0.5">
                                <ToolbarBtn icon={Undo2} onClick={() => ch()?.undo().run()} disabled={!editor?.can().undo()} size="sm" label="Undo" />
                                <ToolbarBtn icon={Redo2} onClick={() => ch()?.redo().run()} disabled={!editor?.can().redo()} size="sm" label="Redo" />
                            </div>
                        </ToolbarGroup>
                        <ToolbarGroup label="Output">
                            <ToolbarBtn icon={Printer} onClick={actions.print} size="lg" label="Print" disabled={!editor} />
                            <ToolbarBtn icon={Eye} label="Preview" onClick={actions.preview} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={FileDown} label={isSavingFile ? '…' : 'DOCX'} onClick={() => actions.exportFile('docx')} size="lg" disabled={!editor || isDrafting || isSavingFile} />
                            <ToolbarBtn icon={FileDown} label={isSavingFile ? '…' : 'PDF'} onClick={() => actions.exportFile('pdf')} size="lg" disabled={!editor || isDrafting || isSavingFile} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Document">
                            <ToolbarBtn icon={Save} label="Template" onClick={() => actions.openDraftModal('save_template', title || '')} size="lg" />
                            <ToolbarBtn icon={Type} label="Header" onClick={actions.openHeaderDesigner} size="lg" />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Home' && (
                    <>
                        <ToolbarGroup label="Font">
                            <div className="flex flex-col gap-1 min-w-[140px]">
                                <div className="relative">
                                    <Select
                                        styleVariant="bare"
                                        selectClassName="w-full text-2xs h-6 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none pr-4"
                                        onChange={(e) => ch()?.setFontFamily(e.target.value).run()}
                                        value={editor?.getAttributes('textStyle').fontFamily || "'Times New Roman', serif"}
                                        disabled={!editor}
                                    >
                                        {FONTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                                    </Select>
                                    <ChevronDown className="absolute right-1 top-1.5 w-3 h-3 text-slate-400 pointer-events-none" />
                                </div>
                                <div className="flex items-center gap-1">
                                    <div className="relative">
                                        <Select
                                            styleVariant="bare"
                                            selectClassName="w-14 text-2xs h-6 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none pr-4"
                                            onChange={(e) => ch()?.setFontSize(`${e.target.value}pt`).run()}
                                            value={(editor?.getAttributes('textStyle').fontSize || '12pt').replace('pt', '')}
                                            disabled={!editor}
                                        >
                                            {FONT_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
                                        </Select>
                                        <ChevronDown className="absolute right-1 top-1.5 w-3 h-3 text-slate-400 pointer-events-none" />
                                    </div>
                                    <ToolbarBtn icon={Eraser} onClick={() => ch()?.unsetAllMarks().run()} size="sm" label="Clear Format" disabled={!editor} />
                                    <Input
                                        type="color" styleVariant="bare" autoComplete="off" data-lpignore="true"
                                        className="w-6 h-6 p-0 border-0 bg-transparent cursor-pointer rounded overflow-hidden"
                                        onChange={(e) => ch()?.setColor(e.target.value).run()}
                                        title="Text Color" disabled={!editor}
                                    />
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-0.5 w-[126px] ml-1">
                                <ToolbarBtn icon={Bold} label="Bold" onClick={() => ch()?.toggleBold().run()} active={editor?.isActive('bold')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Italic} label="Italic" onClick={() => ch()?.toggleItalic().run()} active={editor?.isActive('italic')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Underline} label="Underline" onClick={() => ch()?.toggleUnderline().run()} active={editor?.isActive('underline')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Strikethrough} label="Strikethrough" onClick={() => ch()?.toggleStrike().run()} active={editor?.isActive('strike')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Subscript} label="Subscript" onClick={() => ch()?.toggleSubscript().run()} active={editor?.isActive('subscript')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Superscript} label="Superscript" onClick={() => ch()?.toggleSuperscript().run()} active={editor?.isActive('superscript')} size="sm" disabled={!editor} />
                            </div>
                            <div className="flex flex-col items-center gap-0.5 ml-1">
                                <Input
                                    type="color" styleVariant="bare" autoComplete="off" data-lpignore="true"
                                    className="w-6 h-6 p-0 border border-slate-200 dark:border-zinc-700 bg-transparent cursor-pointer rounded overflow-hidden"
                                    onChange={(e) => ch()?.toggleHighlight({ color: e.target.value }).run()}
                                    title="Highlight Color" disabled={!editor}
                                />
                                <Button
                                    variant="bare"
                                    onMouseDown={(e) => { e.preventDefault(); ch()?.unsetHighlight().run(); }}
                                    className="text-3xs text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 font-medium"
                                    title="Remove Highlight" disabled={!editor}
                                >
                                    Clear
                                </Button>
                            </div>
                        </ToolbarGroup>

                        <ToolbarGroup label="Paragraph">
                            <div className="grid grid-cols-4 gap-0.5">
                                <ToolbarBtn icon={AlignLeft} label="Align Left" onClick={() => ch()?.setTextAlign('left').run()} active={editor?.isActive({ textAlign: 'left' })} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={AlignCenter} label="Align Center" onClick={() => ch()?.setTextAlign('center').run()} active={editor?.isActive({ textAlign: 'center' })} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={AlignRight} label="Align Right" onClick={() => ch()?.setTextAlign('right').run()} active={editor?.isActive({ textAlign: 'right' })} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={AlignJustify} label="Justify" onClick={() => ch()?.setTextAlign('justify').run()} active={editor?.isActive({ textAlign: 'justify' })} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={List} label="Bullet List" onClick={() => ch()?.toggleBulletList().run()} active={editor?.isActive('bulletList')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={ListOrdered} label="Numbered List" onClick={() => ch()?.toggleOrderedList().run()} active={editor?.isActive('orderedList')} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Outdent} label="Outdent" onClick={() => ch()?.liftListItem('listItem').run()} size="sm" disabled={!editor} />
                                <ToolbarBtn icon={Indent} label="Indent" onClick={() => ch()?.sinkListItem('listItem').run()} size="sm" disabled={!editor} />
                            </div>
                            <div className="flex flex-col gap-1 ml-1 h-full">
                                <div className="flex gap-1">
                                    <ToolbarBtn icon={Minus} onClick={() => ch()?.selectAll().setLineHeight('1.0').run()} size="sm" label="Single Space" disabled={!editor} />
                                    <ToolbarBtn icon={Plus} onClick={() => ch()?.selectAll().setLineHeight('1.5').run()} size="sm" label="1.5 Space" disabled={!editor} />
                                    <ToolbarBtn icon={Plus} onClick={() => ch()?.selectAll().setLineHeight('2.0').run()} size="sm" label="Double Space" disabled={!editor} />
                                </div>
                                <div className="relative">
                                    <Select
                                        styleVariant="bare"
                                        selectClassName="w-24 text-2xs h-6 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-1 outline-none appearance-none"
                                        onChange={(e) => {
                                            const level = parseInt(e.target.value);
                                            if (level === 0) ch()?.setParagraph().run();
                                            else ch()?.toggleHeading({ level: level as any }).run();
                                        }}
                                        value={
                                            editor?.isActive('heading', { level: 1 }) ? 1 :
                                                editor?.isActive('heading', { level: 2 }) ? 2 :
                                                    editor?.isActive('heading', { level: 3 }) ? 3 : 0
                                        }
                                        disabled={!editor}
                                    >
                                        <option value={0}>Normal Text</option>
                                        <option value={1}>Heading 1</option>
                                        <option value={2}>Heading 2</option>
                                        <option value={3}>Heading 3</option>
                                    </Select>
                                </div>
                            </div>
                        </ToolbarGroup>

                        <ToolbarGroup label="Clipboard">
                            <div className="flex flex-col gap-0.5">
                                <ToolbarBtn icon={Undo2} onClick={() => ch()?.undo().run()} disabled={!editor?.can().undo()} size="sm" label="Undo" />
                                <ToolbarBtn icon={Redo2} onClick={() => ch()?.redo().run()} disabled={!editor?.can().redo()} size="sm" label="Redo" />
                            </div>
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Insert' && (
                    <>
                        <ToolbarGroup label="Content">
                            <ToolbarBtn icon={Link2} label="Link" onClick={() => actions.openDraftModal('link', editor?.getAttributes('link').href || '')} size="lg" active={editor?.isActive('link')} disabled={!editor} />
                            <ToolbarBtn icon={ImageIcon} label="Image" onClick={() => actions.openDraftModal('image')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={TableIcon} label="Table" onClick={() => actions.openDraftModal('table')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={Type} label="Placeholder" onClick={() => actions.openDraftModal('placeholder')} size="lg" className="text-amber-600 dark:text-amber-400" disabled={!editor} />
                            <ToolbarBtn icon={ScrollText} label="Footnote" onClick={actions.insertFootnote} size="lg" className="text-indigo-600 dark:text-indigo-400" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label={isProperty ? 'Portfolio' : 'Legal Structure'}>
                            <ToolbarBtn icon={Landmark} label="Court Caption" onClick={() => insert(courtCaptionHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                            <ToolbarBtn icon={Scissors} label={isProperty ? 'Sign' : 'Parties'} onClick={insertPartiesOrSignature} size="lg" className="text-indigo-600" disabled={!editor} />
                            <ToolbarBtn icon={PenLine} label="Signature" onClick={() => insert(signatureBlockHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                            <ToolbarBtn icon={ScrollText} label="Jurat" onClick={() => insert(juratBlockHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                            <ToolbarBtn icon={Plus} label="Schedule" onClick={() => insert(scheduleHtml())} size="lg" className="text-indigo-600" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Page">
                            <ToolbarBtn icon={Minus} label="Page Break" onClick={() => ch()?.setPageBreak().run()} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Layout' && (
                    <>
                        <ToolbarGroup label="Page Setup">
                            <span className="text-2xs text-slate-500 dark:text-zinc-400 px-1 self-center leading-tight">
                                A4 portrait<br />25mm margins
                            </span>
                        </ToolbarGroup>
                        <ToolbarGroup label="Watermark">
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
                        <ToolbarGroup label="Page Numbers">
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
                        <ToolbarGroup label="Breaks">
                            <ToolbarBtn icon={Minus} label="Page Break" onClick={() => ch()?.setPageBreak().run()} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'References' && (
                    <>
                        <ToolbarGroup label="Citations">
                            {hasCitations ? (
                                <ToolbarBtn icon={ScrollText} label="Citations → Footer" onClick={actions.insertCitationsToFooter} size="lg" className="text-emerald-600 dark:text-emerald-400" />
                            ) : (
                                <span className="text-2xs text-slate-400 dark:text-zinc-500 px-1 self-center leading-tight max-w-[150px]">
                                    Citations appear here when the draft was generated with ALOA research.
                                </span>
                            )}
                        </ToolbarGroup>
                        <ToolbarGroup label="Fields">
                            <ToolbarBtn icon={Scissors} label={`Fill (${placeholderCount})`} onClick={actions.fillPlaceholders} size="lg" className="text-amber-600 dark:text-amber-400" />
                            <ToolbarBtn icon={ChevronDown} label="Next Field" onClick={() => actions.navigatePlaceholder(1)} size="sm" disabled={!editor} />
                            <ToolbarBtn icon={ChevronDown} label="Prev Field" onClick={() => actions.navigatePlaceholder(-1)} size="sm" className="rotate-180" disabled={!editor} />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'Review' && (
                    <>
                        <ToolbarGroup label="Tracking">
                            <ToolbarBtn icon={PenLine} label={tracking ? 'Tracking On' : 'Track Changes'} onClick={actions.toggleTracking} size="lg" active={tracking} disabled={!editor} />
                            <ToolbarBtn icon={Check} label={`Accept (${changeCount})`} onClick={actions.acceptAllChanges} size="lg" disabled={!editor || !changeCount} className="text-emerald-600 dark:text-emerald-400" />
                            <ToolbarBtn icon={X} label={`Reject (${changeCount})`} onClick={actions.rejectAllChanges} size="lg" disabled={!editor || !changeCount} className="text-rose-600 dark:text-rose-400" />
                        </ToolbarGroup>
                        <ToolbarGroup label="Comments">
                            <ToolbarBtn icon={MessageSquarePlus} label={hasSelection ? 'New Comment' : 'Comments'} onClick={hasSelection ? actions.newComment : () => actions.openReview('comments')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={ScrollText} label={`Threads (${commentCount})`} onClick={() => actions.openReview('comments')} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Finalise">
                            <ToolbarBtn icon={ShieldCheck} label="Review" onClick={() => actions.openReview('finalise')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={GitCompare} label="Compare" onClick={() => actions.openReview('compare')} size="lg" disabled={!editor} />
                            <ToolbarBtn icon={Search} label="Find" onClick={() => actions.openReview('find')} size="lg" disabled={!editor} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Fields & Format">
                            <ToolbarBtn icon={Scissors} label={`Fill (${placeholderCount})`} onClick={actions.fillPlaceholders} size="lg" className="text-amber-600 dark:text-amber-400" />
                            {!isProperty && (
                                <ToolbarBtn icon={Wand2} label="Auto-Format" onClick={actions.autoFormat} size="lg" className="text-emerald-600 dark:text-emerald-400" />
                            )}
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'View' && (
                    <>
                        <ToolbarGroup label="Panes">
                            <ToolbarBtn icon={PanelLeft} label={outlineOpen ? 'Hide Outline' : 'Outline'} onClick={() => setOutlineOpen((v) => !v)} size="lg" active={outlineOpen} />
                            <ToolbarBtn icon={Maximize2} label="Focus" onClick={() => setFocusMode((f) => !f)} size="lg" active={false} />
                        </ToolbarGroup>
                        <ToolbarGroup label="Zoom">
                            <ToolbarBtn icon={ZoomOut} label="Zoom Out" onClick={() => setZoom((z) => Math.max(0.3, z - 0.1))} size="sm" />
                            <span className="text-xs font-semibold w-10 text-center self-center">{Math.round(zoom * 100)}%</span>
                            <ToolbarBtn icon={ZoomIn} label="Zoom In" onClick={() => setZoom((z) => Math.min(3.0, z + 0.1))} size="sm" />
                            <Button variant="bare" onClick={fitWidth} className="text-2xs px-1.5 text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 font-medium whitespace-nowrap" title="Fit width">
                                Fit
                            </Button>
                        </ToolbarGroup>
                        <ToolbarGroup label="Workspace">
                            <ToolbarBtn icon={Undo2} label="Classic Toolbar" onClick={onClassicMode} size="lg" />
                            <ToolbarBtn icon={Keyboard} label="Shortcuts" onClick={() => actions.openDraftModal('shortcuts')} size="lg" />
                        </ToolbarGroup>
                    </>
                )}

                {tab === 'AI Tools' && (
                    <>
                        <ToolbarGroup label="DraftPro AI" variant="ai">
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
                        <ToolbarGroup label={hasSelection ? 'Selected text' : 'Select text'} variant="ai">
                            <ToolbarBtn icon={Wand2} label="Improve" onClick={() => actions.aloaOnSelection('improve')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                            <ToolbarBtn icon={Wand2} label="Expand" onClick={() => actions.aloaOnSelection('expand')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                            <ToolbarBtn icon={Wand2} label="Summarise" onClick={() => actions.aloaOnSelection('summarise')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                            <ToolbarBtn icon={Wand2} label="Explain" onClick={() => actions.aloaOnSelection('explain')} size="lg" disabled={!editor || !hasSelection || isDrafting} className="text-sky-600 dark:text-sky-400" />
                        </ToolbarGroup>
                        <ToolbarGroup label="Voice" variant="ai">
                            {hasBundle ? (
                                <ToolbarBtn icon={Mic} label="Voice Edit" onClick={actions.voiceEdit} size="lg" className="text-violet-600 dark:text-violet-400" disabled={!editor} />
                            ) : (
                                <span className="text-2xs text-slate-400 dark:text-zinc-500 px-1 self-center leading-tight max-w-[160px]">
                                    Voice editing is available for structured litigation bundles.
                                </span>
                            )}
                        </ToolbarGroup>
                        <ToolbarGroup label="Fields" variant="ai">
                            <ToolbarBtn icon={Scissors} label={`Fill (${placeholderCount})`} onClick={actions.fillPlaceholders} size="lg" className="text-amber-600 dark:text-amber-400" />
                        </ToolbarGroup>
                    </>
                )}

                <div className="flex-1" />
            </div>
        </div>
    );
};

export default DraftProRibbon;
