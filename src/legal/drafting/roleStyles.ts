/**
 * legal/drafting/roleStyles.ts — deterministic role classification for
 * free-form HTML drafts.
 *
 * The AST path tags roles explicitly (types.ts `role`). The model's free-form
 * HTML does not, so `applyRoleStyles` classifies each block by what it IS —
 * a caption line, a party connector, a numbered paragraph, a block quote, a
 * jurat, a signature block — and stamps `data-role` plus the role's inline
 * style. No model call, no heuristics that depend on wording beyond the
 * structural patterns of Nigerian legal documents.
 *
 * Idempotent: a block that already carries `data-role` is left untouched, so
 * running the pipeline twice (editor load, save, export) cannot drift.
 */

import type { DocumentProfileId } from '../../components/documents/draftpro/documentProfiles';
import { getRoleStyle, roleStyleToInline, type SpacingRole } from './typography';

export interface ApplyRoleOptions {
  profile?: DocumentProfileId;
  /** Re-classify blocks that already carry data-role (default: keep them). */
  force?: boolean;
}

interface BlockMatch {
  full: string;
  tag: string;
  attrs: string;
  inner: string;
  index: number;
}

const BLOCK_RE = /<(p|h[1-6]|div|blockquote)((?:\s[^>]*)?)>([\s\S]*?)<\/\1>/gi;

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function attrValue(attrs: string, name: string): string | null {
  const re = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i');
  const m = re.exec(attrs);
  return m ? m[1] : null;
}

function styleValue(attrs: string, prop: string): string | null {
  const style = attrValue(attrs, 'style');
  if (!style) return null;
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i').exec(style);
  return m ? m[1].trim() : null;
}

/** Strip the properties this engine owns so a role refresh cannot duplicate
 *  them. Manual text-align survives (it is re-appended after the role style). */
function stripOwnedStyle(style: string): string {
  return style
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !/^(line-height|margin-top|margin-bottom|margin-left|text-indent|break-after|break-inside|font-weight|font-style|text-transform|text-decoration|font-size)\s*:/i.test(s))
    .join(';');
}

const CAPTION_RE = /^(IN THE\b|HOLDEN AT\b|IN THE .*JUDICIAL DIVISION\b|SUIT NO\b|CASE NO\b|ORIGINAL JURISDICTION\b)/i;
const PARTY_CONNECTOR_RE = /^(BETWEEN|AND)$/i;
const PROCESS_TITLE_RE = /^(WRIT OF SUMMONS|STATEMENT OF CLAIM|STATEMENT OF DEFENCE|STATEMENT OF DEFENSE|NOTICE OF .+|MOTION .+|AFFIDAVIT\b|MEMORANDUM OF .+|ORIGINATING .+|PETITION\b)/i;
const JURAT_RE = /^(SWORN TO\b|BEFORE ME\b|COMMISSIONER FOR OATHS\b)/i;
const SERVICE_RE = /^FOR SERVICE ON\b/i;
const FRANKING_RE = /^FRANKING\b/i;
const SUBPARA_RE = /^\(?([a-z]{1,3}|[ivx]{1,5}|\d{1,2})\)\s*/i;
const SALUTATION_RE = /^(Dear\b|To whom it may concern\b)/i;
const SIGNATURE_RE = /^(Yours faithfully|Yours sincerely|Yours truly|Signed|For and on behalf of|________________)/i;
const DATE_LINE_RE = /^(\d{1,2}(st|nd|rd|th)?\s+(day of\s+)?[A-Za-z]+,?\s+\d{4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4})$/i;
const DATED_RE = /^DATED\b/i;

function classify(b: BlockMatch, total: number): SpacingRole {
  const text = textOf(b.inner);
  const align = (attrValue(b.attrs, 'data-align') || styleValue(b.attrs, 'text-align') || '').toLowerCase();
  const isRight = align === 'right';
  const isCenter = align === 'center';
  const nearTop = b.index < Math.min(8, total);
  const nearTitle = b.index < Math.min(12, total);
  const nearBottom = b.index > total * 0.7;
  const letters = text.replace(/[^A-Za-z]/g, '');
  const isAllCaps = letters.length > 0 && letters === letters.toUpperCase() && text.length <= 160;

  if (b.tag === 'blockquote') return 'blockQuote';
  if (b.tag === 'div') {
    if (attrValue(b.attrs, 'data-type') === 'party-row') return 'party';
    return 'body';
  }
  if (/^h[1-6]$/i.test(b.tag)) return 'heading';

  if (CAPTION_RE.test(text) && nearTop) return 'caption';
  if (PARTY_CONNECTOR_RE.test(text) && nearTop) return 'party';
  if (JURAT_RE.test(text)) return 'jurat';
  if (SERVICE_RE.test(text)) return 'service';
  if (FRANKING_RE.test(text)) return 'franking';
  if (nearTitle && isAllCaps && PROCESS_TITLE_RE.test(text)) return 'processTitle';
  if (nearTop && isAllCaps && text.length <= 120 && !isCenter) return 'caption';
  if (nearTop && isAllCaps && text.length <= 120 && isCenter) return 'caption';
  if (SUBPARA_RE.test(text)) return 'subparagraph';
  if (SALUTATION_RE.test(text)) return 'letterAddress';
  if (DATE_LINE_RE.test(text) || DATED_RE.test(text)) return 'dateLine';
  if (nearBottom && (SIGNATURE_RE.test(text) || /_{4,}/.test(text))) return 'signature';
  if (nearBottom && isRight) return 'franking';
  if (isRight && text.length <= 80) return 'dateLine';
  if (nearTop && text.length <= 90 && !/[.!?]$/.test(text) && (isCenter || isRight)) return 'caption';
  return 'body';
}

function withRole(b: BlockMatch, role: SpacingRole, profile: DocumentProfileId): string {
  const style = getRoleStyle(profile, role);
  const alignAttr = attrValue(b.attrs, 'data-align');
  const existingAlign = alignAttr || styleValue(b.attrs, 'text-align');
  const kept = stripOwnedStyle(attrValue(b.attrs, 'style') || '');
  const extra: Record<string, string | undefined> = {};
  if (existingAlign) extra['text-align'] = existingAlign;
  const inline = roleStyleToInline(style, extra);
  const newStyle = kept ? `${kept};${inline}` : inline;
  const attrs = b.attrs
    .replace(/\sstyle\s*=\s*"[^"]*"/i, '')
    .replace(/\sdata-role\s*=\s*"[^"]*"/i, '');
  return `<${b.tag}${attrs} style="${newStyle}" data-role="${role}">${b.inner}</${b.tag}>`;
}

/**
 * Stamp every block of a free-form draft with its role and the role's inline
 * style. Blocks that already carry `data-role` are preserved (idempotent)
 * unless `force` is set.
 */
export function applyRoleStyles(html: string, opts: ApplyRoleOptions = {}): string {
  if (!html) return '';
  const profile = opts.profile ?? 'general';
  const blocks: BlockMatch[] = [];
  let m: RegExpExecArray | null;
  BLOCK_RE.lastIndex = 0;
  while ((m = BLOCK_RE.exec(html)) !== null) {
    blocks.push({ full: m[0], tag: m[1].toLowerCase(), attrs: m[2] || '', inner: m[3] || '', index: blocks.length });
  }
  if (blocks.length === 0) return html;

  let out = html;
  for (const b of blocks) {
    const hasRole = /data-role\s*=\s*"[^"]*"/i.test(b.attrs);
    if (hasRole && !opts.force) continue;
    const role = classify(b, blocks.length);
    const replacement = withRole(b, role, profile);
    out = out.replace(b.full, replacement);
  }
  return out;
}

/** The role of a block element, from data-role or a fresh classification. */
export function blockRole(html: string, opts: ApplyRoleOptions = {}): SpacingRole {
  const m = /<(p|h[1-6]|div|blockquote)((?:\s[^>]*)?)>/i.exec(html);
  if (!m) return 'body';
  const attrs = m[2] || '';
  const existing = attrValue(attrs, 'data-role');
  if (existing && !opts.force) return existing as SpacingRole;
  const close = new RegExp(`</${m[1].toLowerCase()}>`, 'i');
  const end = close.exec(html);
  const inner = end ? html.slice(m.index + m[0].length, end.index) : '';
  return classify({ full: m[0], tag: m[1].toLowerCase(), attrs, inner, index: 0 }, 1);
}
