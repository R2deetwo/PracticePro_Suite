root = '/home/z/my-project/tmp/pprepo/'
p = root + 'src/components/documents/HtmlPagePreview.tsx'
s = open(p).read()

def rep(old, new, label):
    global s
    assert old in s, f'{label}: anchor missing'
    s = s.replace(old, new, 1)

# 1. contract imports + measured pagination
rep("""const MIN_ZOOM = 25;
const MAX_ZOOM = 400;
const ZOOM_STEP = 25;
// Pixels-per-mm approximation for fit calculations (96 DPI = 25.4 mm/inch)
const MM_PER_PX = 25.4 / 96;
// Approximate character count that fits a single A4 page with 25mm margins
const CHARS_PER_PAGE = 3000;
""", """import { A4, PAGE_MARGIN, PAGE_TYPOGRAPHY } from '../../utils/pageFormat';
import { paginateHtml } from './documents/draftpro/pagination/measure';

const MIN_ZOOM = 25;
const MAX_ZOOM = 400;
const ZOOM_STEP = 25;
// Pixels-per-mm approximation for fit calculations (96 DPI = 25.4 mm/inch)
const MM_PER_PX = 25.4 / 96;
// Rebuild audit B-2: page geometry and typography come from the shared A4
// contract (utils/pageFormat.ts); pagination is MEASURED with the pure flow
// engine (draftpro/pagination) instead of a private character count.
const SHEET_WIDTH_MM = A4.widthMm;
const SHEET_HEIGHT_MM = A4.heightMm;
const SHEET_MARGIN_MM = PAGE_MARGIN.mm;
""", 'constants')

# 2. sheet CSS from the contract
rep("""    .html-page-sheet {
        font-family: 'Times New Roman', serif;
        font-size: 12pt;
        line-height: 1.5;
        color: #1a1a1a;
        padding: 25mm;
        white-space: normal;
        word-wrap: break-word;
    }""", """    .html-page-sheet {
        font-family: ${PAGE_TYPOGRAPHY.fontFamily};
        font-size: ${PAGE_TYPOGRAPHY.fontSizePt}pt;
        line-height: ${PAGE_TYPOGRAPHY.lineHeight};
        color: ${PAGE_TYPOGRAPHY.color};
        padding: ${SHEET_MARGIN_MM}mm;
        white-space: normal;
        word-wrap: break-word;
    }""", 'sheet css')
rep("const pageSheetCss = `\n", "const pageSheetCss = `\n", 'css start')

# 3. replace the private paginate() with the shared measured paginator
start = s.index("// ─── Pagination ─────────────────────────────────────────────────────")
end = s.index("// ─── PageSheet: outer div has scaled pixel dimensions")
s = s[:start] + """// ─── Pagination ─────────────────────────────────────────────────────
// Explicit page breaks always start a page; everything else is assigned by
// the measured flow engine (draftpro/pagination/measure.ts), so a stored
// document previews with the same page breaks the editor and print show.
const paginate = (rawHtml: string): string[] => paginateHtml(rawHtml, sanitize);

""" + s[end:]

# 4. PageSheet dimensions from the contract
rep("""    // A4 dimensions in mm
    const widthMm = 210 * scale;
    const heightMm = 297 * scale;""", """    // A4 dimensions from the shared page contract
    const widthMm = SHEET_WIDTH_MM * scale;
    const heightMm = SHEET_HEIGHT_MM * scale;""", 'sheet dims')
rep("""                style={{
                    width: '210mm',
                    height: '297mm',
                    transform: `scale(${scale})`,""", """                style={{
                    width: `${SHEET_WIDTH_MM}mm`,
                    height: `${SHEET_HEIGHT_MM}mm`,
                    transform: `scale(${scale})`,""", 'inner dims')
rep("""                    bottom: `${10 * scale}mm`,
                    right: `${25 * scale}mm`,""", """                    bottom: `${10 * scale}mm`,
                    right: `${SHEET_MARGIN_MM * scale}mm`,""", 'label pos')
s = s.replace("@page { size: A4; margin: 25mm; }", "@page { size: A4; margin: ${SHEET_MARGIN_MM}mm; }")
open(p, 'w').write(s)
print('ok')
