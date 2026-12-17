/**
 * ─── Legal WhatsApp Client Templates (ROUND 49, owner spec 2026-12-03) ──────
 *
 * Structured, professional, CLIENT-SAFE WhatsApp text for legal matters —
 * the manual / one-click quick-send companions to the automated 7/3/1-day
 * court reminder pipeline (convex/legalCourtReminderLogic.ts):
 *
 *   1. buildCourtDateReminderTemplate  — upcoming court date reminder
 *      (matter title/suit no., court/courtroom, date & time, chambers).
 *   2. buildPostCourtUpdateTemplate    — post-court / adjournment update:
 *      a clean client-facing summary of today's proceeding + the next
 *      adjourned date, stripped of internal strategy / chamber notes.
 *   3. buildMilestoneUpdateTemplate    — document / filing / fee milestone.
 *
 * GROUND RULE (strict client confidentiality): these builders accept ONLY
 * matter facts (title, suit number, court, room, dates) and a
 * pre-sanitised summary — they never receive and never append internal
 * notes, strategy, task lists or endorsements verbatim.
 *
 * Pure module: no React/Convex imports — pinned by unit tests.
 */

import { normaliseNgPhone } from './ngPhone';

export interface LegalTemplateMatter {
  title?: string | null;
  suitNumber?: string | null;
  court?: string | null;
  courtRoom?: string | null;
  presidingJudge?: string | null;
  nextAdjournedDate?: string | null;
}

export interface LegalTemplateClient {
  name?: string | null;
  phone?: string | null;
}

/** E.164 digits (no leading +) when the client has a valid NG number. */
export function clientWhatsAppNumber(client: LegalTemplateClient): string | null {
  const raw = (client.phone || '').toString().trim();
  if (!raw) return null;
  return normaliseNgPhone(raw) || null;
}

const dayLabel = (iso?: string | null): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso || '').trim());
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

const matterBlock = (matter: LegalTemplateMatter): string => {
  const lines: string[] = [];
  const suit = (matter.suitNumber || '').toString().trim();
  lines.push(`Matter: ${matter.title || 'your matter'}${suit ? ` (Suit No. ${suit})` : ''}`);
  const court = (matter.court || '').toString().trim();
  const room = (matter.courtRoom || '').toString().trim();
  if (court) lines.push(`Court: ${court}${room ? `, ${room}` : ''}`);
  const judge = (matter.presidingJudge || '').toString().trim();
  if (judge) lines.push(`Presiding: ${judge}`);
  return lines.join('\n');
};

/**
 * 1. Upcoming Court Date Reminder — one-click manual send from a matter.
 * Client-safe: matter facts + chambers contact only.
 */
export function buildCourtDateReminderTemplate(args: {
  matter: LegalTemplateMatter;
  clientName: string;
  hearingDateIso: string;
  firmName: string;
}): string {
  const when = dayLabel(args.hearingDateIso);
  return [
    'COURT DATE REMINDER',
    '',
    `Dear ${args.clientName},`,
    '',
    matterBlock(args.matter),
    `Hearing date: ${when}`,
    '',
    'Please keep the date free and arrive early. Contact our chambers if anything changes.',
    `— ${args.firmName}`,
  ].join('\n');
}

/**
 * 2. Post-Court / Adjournment Update — a clean client-facing summary of
 * today's proceeding plus the next adjourned date. `summary` must already be
 * client-sanitised (callers strip internal notes / strategy — see
 * clientSafeCourtSummary).
 */
export function buildPostCourtUpdateTemplate(args: {
  matter: LegalTemplateMatter;
  clientName: string;
  summary: string;
  firmName: string;
}): string {
  const next = dayLabel(args.matter.nextAdjournedDate);
  return [
    'UPDATE ON YOUR MATTER',
    '',
    `Dear ${args.clientName},`,
    '',
    matterBlock(args.matter),
    '',
    args.summary.trim(),
    next ? `Next adjourned date: ${next}` : '',
    '',
    'We will continue to keep you updated. Please contact our chambers with any questions.',
    `— ${args.firmName}`,
  ].join('\n');
}

/**
 * 3. Document / Filing / Fee Milestone Update — quick-send from Matter /
 * Messages.
 */
export function buildMilestoneUpdateTemplate(args: {
  matter: LegalTemplateMatter;
  clientName: string;
  milestone: string;
  detail?: string;
  firmName: string;
}): string {
  return [
    'MATTER UPDATE',
    '',
    `Dear ${args.clientName},`,
    '',
    matterBlock(args.matter),
    `Milestone: ${args.milestone.trim()}`,
    args.detail && args.detail.trim() ? args.detail.trim() : '',
    '',
    'Please contact our chambers with any questions.',
    `— ${args.firmName}`,
  ].join('\n');
}

/**
 * Client-safe proceeding summary: strips the internal Endorsement jacket
 * scaffolding (Date/Appearances/Endorsement/Next Adjourned Date labels,
 * internal markers) and collapses the body to a short, clean paragraph the
 * client may read. Deterministic — never re-writes the facts, only removes
 * internal structure.
 */
export function clientSafeCourtSummary(endorsementBody: string): string {
  const text = (endorsementBody || '').replace(/<!--[\s\S]*?-->/g, '').trim();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(date|appearances|endorsement|next adjourned date|action items|case notes|parties|court|presiding)\s*[::]/i.test(l))
    .map((l) => l.replace(/^[-•]\s+/, ''))
    .filter(Boolean);
  const joined = lines.join(' ').replace(/\s{2,}/g, ' ').trim();
  // Keep it readable — one compact paragraph of at most ~600 chars.
  return joined.length > 600 ? `${joined.slice(0, 597)}…` : joined;
}
