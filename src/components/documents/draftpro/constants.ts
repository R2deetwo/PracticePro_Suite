/**
 * draftpro/constants.ts — shared toolbar constants for the DraftPro ribbon
 * surfaces (the rebuilt tabbed ribbon and the Classic toolbar both import
 * from here, so the two modes can never drift apart).
 */

export const FONTS = [
    { label: 'Times New Roman', value: "'Times New Roman', serif" },
    { label: 'Arial', value: 'Arial, sans-serif' },
    { label: 'Calibri', value: 'Calibri, sans-serif' },
    { label: 'Georgia', value: 'Georgia, serif' },
    { label: 'Courier New', value: "'Courier New', monospace" },
    { label: 'Verdana', value: 'Verdana, sans-serif' },
];

export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 36, 48, 72];

export type PageNumberConfig = {
    enabled: boolean;
    position: 'bottom-center' | 'bottom-right' | 'bottom-left' | 'none';
    format: 'page-of' | 'page-only' | 'dash' | 'number-only';
    startFrom: number;
};

export const PAGE_NUMBER_POSITIONS = [
    { val: 'bottom-center', label: 'Bottom Center' },
    { val: 'bottom-right', label: 'Bottom Right' },
    { val: 'bottom-left', label: 'Bottom Left' },
    { val: 'none', label: 'Hidden' },
] as const;

export const PAGE_NUMBER_FORMATS = [
    { val: 'page-of', label: 'Page 1 of 5' },
    { val: 'page-only', label: 'Page 1' },
    { val: 'dash', label: '- 1 -' },
    { val: 'number-only', label: '1' },
] as const;
