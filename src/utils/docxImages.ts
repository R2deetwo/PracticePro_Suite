/**
 * DOCX image embedding (DraftPro rebuild, Phase 4 output fidelity —
 * "images preserved"). Pure helpers: data-URL decoding, dimension probing
 * from the image header (PNG / JPEG / GIF / BMP), EMU sizing and the
 * WordprocessingML drawing fragment. The package assembly lives in
 * utils/docxExport.ts.
 */

export type ImageKind = 'png' | 'jpeg' | 'gif' | 'bmp';

export interface DocxImage {
    /** Relationship id, e.g. rIdImg1. */
    rid: string;
    /** Media part path inside the package, e.g. word/media/image1.png. */
    part: string;
    kind: ImageKind;
    bytes: Uint8Array;
    /** Content type for [Content_Types].xml. */
    contentType: string;
    widthPx: number;
    heightPx: number;
}

export interface ImageRef {
    id: string;
    src: string;
    width?: number;
    height?: number;
}

/** Text width of an A4 page with 25 mm margins in EMU (6.3 in × 914,400). */
export const TEXT_WIDTH_EMU = 5760480;
/** 1 CSS pixel at 96 dpi in EMU. */
export const PX_TO_EMU = 9525;

const CONTENT_TYPES: Record<ImageKind, string> = {
    png: 'image/png',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
};

export function imageKindFromMime(mime: string): ImageKind | null {
    const m = mime.toLowerCase();
    if (m === 'image/png' || m === 'image/x-png') return 'png';
    if (m === 'image/jpeg' || m === 'image/jpg' || m === 'image/pjpeg') return 'jpeg';
    if (m === 'image/gif') return 'gif';
    if (m === 'image/bmp') return 'bmp';
    return null;
}

export function imageKindFromBytes(bytes: Uint8Array): ImageKind | null {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
    if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'gif';
    if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp';
    return null;
}

/** Decode a data: URL into bytes (no network, works in jsdom and the browser). */
export function decodeDataUrl(src: string): { bytes: Uint8Array; mime: string } | null {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/i.exec(src);
    if (!m) return null;
    const mime = (m[1] || '').toLowerCase();
    const data = m[3] || '';
    try {
        if (m[2]) {
            const bin = atob(data);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return { bytes: out, mime };
        }
        const text = decodeURIComponent(data);
        const out = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
        return { bytes: out, mime };
    } catch {
        return null;
    }
}

/** Pixel dimensions from the image header (PNG, JPEG, GIF, BMP). */
export function probeDimensions(bytes: Uint8Array, kind: ImageKind): { width: number; height: number } | null {
    const u32be = (o: number) => ((bytes[o] << 24) >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
    const u16le = (o: number) => bytes[o] | (bytes[o + 1] << 8);
    const u16be = (o: number) => (bytes[o] << 8) | bytes[o + 1];
    try {
        if (kind === 'png' && bytes.length >= 24) {
            return { width: u32be(16), height: u32be(20) };
        }
        if (kind === 'gif' && bytes.length >= 10) {
            return { width: u16le(6), height: u16le(8) };
        }
        if (kind === 'bmp' && bytes.length >= 26) {
            const w = bytes[18] | (bytes[19] << 8) | (bytes[20] << 16) | (bytes[21] << 24);
            const h = bytes[22] | (bytes[23] << 8) | (bytes[24] << 16) | (bytes[25] << 24);
            return { width: Math.abs(w), height: Math.abs(h) };
        }
        if (kind === 'jpeg') {
            let o = 2;
            while (o + 9 < bytes.length) {
                if (bytes[o] !== 0xff) { o++; continue; }
                const marker = bytes[o + 1];
                if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
                const len = u16be(o + 2);
                if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
                    return { height: u16be(o + 5), width: u16be(o + 7) };
                }
                o += 2 + len;
            }
        }
    } catch {
        /* fall through */
    }
    return null;
}

/** Fit an image inside the text width, honouring explicit width/height when given. */
export function sizeEmu(ref: { width?: number; height?: number }, natural: { width: number; height: number } | null): { cx: number; cy: number } {
    const nw = natural?.width || 800;
    const nh = natural?.height || 600;
    let w = ref.width && ref.width > 0 ? ref.width : nw;
    let h = ref.height && ref.height > 0 ? ref.height : (ref.width && ref.width > 0 ? (ref.width * nh) / nw : nh);
    const maxPx = TEXT_WIDTH_EMU / PX_TO_EMU;
    if (w > maxPx) {
        h = (h * maxPx) / w;
        w = maxPx;
    }
    return { cx: Math.round(w * PX_TO_EMU), cy: Math.round(h * PX_TO_EMU) };
}

export function imageToken(id: string): string {
    return `[[DPIMG:${id}]]`;
}

export function imageTokenRegex(id: string): RegExp {
    return new RegExp(`\\[\\[DPIMG:${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\]`, 'g');
}

/** WordprocessingML inline drawing for an embedded picture. */
export function drawingXml(img: DocxImage, id: number): string {
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${img.widthPx}" cy="${img.heightPx}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${img.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${img.widthPx}" cy="${img.heightPx}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

export function contentTypeFor(kind: ImageKind): string {
    return CONTENT_TYPES[kind];
}
