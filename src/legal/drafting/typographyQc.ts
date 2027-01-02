/**
 * legal/drafting/typographyQc.ts — deterministic typography quality checks.
 *
 * The drafting QC layer flags layout defects that make a generated document
 * read as amateur: a heading stranded at a page foot, a signature or jurat
 * split across pages, blank paragraphs used as spacing, more than one font
 * family, and missing widow/orphan control. Every check is a pure function of
 * the HTML — no model call, no court-rule claim.
 *
 * Severity is `drafting_defect`: these are presentation defects, not legal
 * errors, and they never block a save. Court-mandated values are deliberately
 * NOT checked here (there is no verified spacing rule pack in this repo —
 * see the DEFERRED-OWNER note in the typography round report).
 */

export type TypographyQcSeverity = 'drafting_defect';

export interface TypographyQcIssue {
  id: string;
  severity: TypographyQcSeverity;
  message: string;
  /** 1-based index of the offending block, when known. */
  blockIndex?: number;
}

export interface TypographyQcResult {
  ok: boolean;
  issues: TypographyQcIssue[];
}

const BLOCK_RE = /<(p|h[1-6]|div|blockquote)((?:\s[^>]*)?)>([\s\S]*?)<\/\1>/gi;

interface QcBlock {
  tag: string;
  attrs: string;
  inner: string;
  text: string;
  index: number;
}

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim();
}

function roleOf(attrs: string): string | null {
  const m = /data-role\s*=\s*"([^"]*)"/i.exec(attrs);
  return m ? m[1] : null;
}

function hasStyle(attrs: string, re: RegExp): boolean {
  const style = /style\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] || '';
  return re.test(style);
}

/**
 * Run the typography QC over a rendered document. `css` is the stylesheet the
 * document will be printed with (PAGE_CSS_PRINT); it is checked for
 * widow/orphan control because those properties cannot be set per paragraph
 * inline in a way the paginator honours.
 */
export function typographyQc(html: string, css = ''): TypographyQcResult {
  const issues: TypographyQcIssue[] = [];
  if (!html) return { ok: true, issues };

  const blocks: QcBlock[] = [];
  let m: RegExpExecArray | null;
  BLOCK_RE.lastIndex = 0;
  while ((m = BLOCK_RE.exec(html)) !== null) {
    blocks.push({
      tag: m[1].toLowerCase(),
      attrs: m[2] || '',
      inner: m[3] || '',
      text: textOf(m[3] || ''),
      index: blocks.length + 1,
    });
  }

  // 1. Blank paragraphs used as spacing. The pipeline strips them, but a
  //    manual paste or a model regression can reintroduce them.
  let consecutiveBlank = 0;
  for (const b of blocks) {
    const blank = b.tag === 'p' && b.text === '' && !/<img/i.test(b.inner);
    if (blank) {
      consecutiveBlank++;
      if (consecutiveBlank === 2) {
        issues.push({
          id: 'blank-paragraph-spacing',
          severity: 'drafting_defect',
          message: 'Two consecutive blank paragraphs — spacing must come from the paragraph role, not empty lines.',
          blockIndex: b.index,
        });
      }
    } else {
      consecutiveBlank = 0;
    }
  }

  // 2. Headings must keep with the next block and never be the last block.
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const role = roleOf(b.attrs);
    const isHeading = /^h[1-6]$/.test(b.tag) || role === 'heading' || role === 'processTitle';
    if (!isHeading) continue;
    const keeps = hasStyle(b.attrs, /break-after\s*:\s*avoid/i) || hasStyle(b.attrs, /keep-with-next/i);
    if (!keeps) {
      issues.push({
        id: 'heading-not-kept',
        severity: 'drafting_defect',
        message: 'Heading has no keep-with-next — it can be stranded at a page foot.',
        blockIndex: b.index,
      });
    }
    if (i === blocks.length - 1) {
      issues.push({
        id: 'heading-at-end',
        severity: 'drafting_defect',
        message: 'Document ends with a heading — the section it introduces is missing.',
        blockIndex: b.index,
      });
    }
  }

  // 3. Signature, franking, service and jurat blocks must stay together, and
  //    the paragraph before a signature/jurat must keep with it so the block
  //    is not orphaned from the text it signs.
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const role = roleOf(b.attrs);
    if (role !== 'signature' && role !== 'franking' && role !== 'service' && role !== 'jurat') continue;
    if (!hasStyle(b.attrs, /break-inside\s*:\s*avoid/i)) {
      issues.push({
        id: `${role}-split`,
        severity: 'drafting_defect',
        message: `${role} block has no keep-together — it can split across pages.`,
        blockIndex: b.index,
      });
    }
    const prev = blocks[i - 1];
    if (prev && prev.tag === 'p') {
      const prevKeeps = hasStyle(prev.attrs, /break-after\s*:\s*avoid/i);
      if (!prevKeeps) {
        issues.push({
          id: `${role}-orphaned`,
          severity: 'drafting_defect',
          message: `Paragraph before the ${role} block has no keep-with-next — the block can be separated from the text it signs.`,
          blockIndex: prev.index,
        });
      }
    }
  }

  // 4. One font family. Inline font-family declarations are a manual override
  //    that silently breaks the house style; flag more than one distinct value.
  const fonts = new Set<string>();
  const fontRe = /font-family\s*:\s*([^;"]+)/gi;
  let fm: RegExpExecArray | null;
  while ((fm = fontRe.exec(html)) !== null) {
    fonts.add(fm[1].trim().toLowerCase().replace(/['"]/g, ''));
  }
  if (fonts.size > 1) {
    issues.push({
      id: 'multiple-font-families',
      severity: 'drafting_defect',
      message: `Document uses ${fonts.size} font families (${[...fonts].join(', ')}); a legal instrument uses one.`,
    });
  }

  // 5. Widow/orphan control must exist in the print stylesheet.
  if (css && !/orphans\s*:\s*2/i.test(css) && !/widows\s*:\s*2/i.test(css)) {
    issues.push({
      id: 'missing-widow-orphan-control',
      severity: 'drafting_defect',
      message: 'Print stylesheet has no orphans/widows control — single lines can be stranded at page breaks.',
    });
  }

  return { ok: issues.length === 0, issues };
}
