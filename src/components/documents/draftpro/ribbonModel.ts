/**
 * draftpro/ribbonModel.ts — the PURE model behind the corrective DraftPro
 * ribbon redesign (owner brief: "adopt a familiar desktop word processor
 * interface", Microsoft Word desktop as the primary UI/UX reference).
 *
 * Everything the ribbon renders as STRUCTURE (tab order, persona gating,
 * group sequence, style gallery) lives here as plain data so tests can pin
 * the Word-conventional contract without mounting React. The component
 * (DraftProRibbon.tsx) renders this model; the two can never drift.
 */

/** All ribbon tabs, in Microsoft Word desktop order. */
export const RIBBON_TABS = [
    'File', 'Home', 'Insert', 'Layout', 'References', 'Review', 'View', 'AI Tools',
] as const;

export type RibbonTab = (typeof RIBBON_TABS)[number];

/** Tabs that carry PracticePro's LEGAL drafting capabilities. */
const LEGAL_ONLY_TABS: ReadonlySet<RibbonTab> = new Set(['References', 'AI Tools']);

/**
 * Word-conventional tab visibility per product persona.
 * - VEGA / Komplete (unified): every tab — the full legal drafting surface.
 * - ATRIUM (property & facilities): the standard document-production tabs
 *   only. Legal-specific tabs (References, AI Tools) never leak into ATRIUM.
 */
export const visibleTabsFor = (isProperty: boolean): RibbonTab[] =>
    RIBBON_TABS.filter((t) => !(isProperty && LEGAL_ONLY_TABS.has(t)));

/** Home tab group sequence — the exact groups a Word user expects. */
export const HOME_GROUP_ORDER = ['Clipboard', 'Font', 'Paragraph', 'Styles', 'Editing'] as const;

export type StyleKind = 'normal' | 'heading';

export interface StyleGalleryItem {
    id: string;
    /** Word-conventional style name shown on the tile. */
    label: string;
    kind: StyleKind;
    /** Heading level (1–6); undefined for Normal. */
    level?: 1 | 2 | 3 | 4 | 5 | 6;
    /** Tile mini-preview typography (pt sizes mirror the document CSS). */
    preview: { fontSizePt: number; bold: boolean; italic: boolean; uppercase?: boolean };
}

/**
 * The paragraph style gallery — Normal + Heading 1–6, every entry a REAL
 * schema style (StarterKit headings, levels extended to six; the DOCX
 * exporter already carries Heading4/5/6 Word styles and the screen/print
 * CSS styles them). No fabricated Title/Subtitle styles that the document
 * model cannot honour.
 */
export const STYLE_GALLERY: StyleGalleryItem[] = [
    { id: 'normal', label: 'Normal', kind: 'normal', preview: { fontSizePt: 12, bold: false, italic: false } },
    { id: 'h1', label: 'Heading 1', kind: 'heading', level: 1, preview: { fontSizePt: 16, bold: false, italic: false, uppercase: true } },
    { id: 'h2', label: 'Heading 2', kind: 'heading', level: 2, preview: { fontSizePt: 14, bold: true, italic: false } },
    { id: 'h3', label: 'Heading 3', kind: 'heading', level: 3, preview: { fontSizePt: 12, bold: true, italic: false } },
    { id: 'h4', label: 'Heading 4', kind: 'heading', level: 4, preview: { fontSizePt: 11, bold: true, italic: false } },
    { id: 'h5', label: 'Heading 5', kind: 'heading', level: 5, preview: { fontSizePt: 11, bold: true, italic: true } },
    { id: 'h6', label: 'Heading 6', kind: 'heading', level: 6, preview: { fontSizePt: 10, bold: true, italic: true } },
];

/** Line-height choices in the Paragraph group (Word's dropdown list). */
export const LINE_SPACING_OPTIONS = ['1.0', '1.15', '1.5', '2.0'] as const;

export interface InsertBlockItem {
    id: string;
    label: string;
    /** Court/jurat blocks are legal drafting — ATRIUM never shows them. */
    legal: boolean;
}

/**
 * The document-block inserts, tagged by persona. The Insert tab renders the
 * legal subset under "Legal Structure" (VEGA/Komplete) and the shared subset
 * under "Signature & Schedule" (ATRIUM).
 */
export const INSERT_BLOCKS: InsertBlockItem[] = [
    { id: 'court_caption', label: 'Court Caption', legal: true },
    { id: 'parties', label: 'Parties', legal: true },
    { id: 'jurat', label: 'Jurat', legal: true },
    { id: 'signature', label: 'Signature', legal: false },
    { id: 'schedule', label: 'Schedule', legal: false },
];

export const legalInsertBlocks = () => INSERT_BLOCKS.filter((b) => b.legal);
export const sharedInsertBlocks = () => INSERT_BLOCKS.filter((b) => !b.legal);
