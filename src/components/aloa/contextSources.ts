/**
 * contextSources — PHASE 4.1: the pure describer behind "What ALOA can see".
 *
 * Before this module the composer gave the user no way to see, BEFORE sending,
 * which matter a thread is grounded in or which sources ALOA would read. The
 * context bar (ComposerContextBar) lists exactly that — and every line it
 * shows is DERIVED from a flag the caller passes in. Nothing here invents a
 * claim: a source whose flag is false produces no line at all, and a line
 * that says "included" exists only because the caller said it is.
 *
 * Plain words a non-lawyer can read ("Matter record: Okafor v Nwosu", "Your
 * firm's saved notes", "Nigerian rules and forms library (Lagos)", "2 attached
 * documents", "Not included: no matter selected"). No React, no Convex imports
 * — unit-testable under Node.
 */

import { JURISDICTION_REGISTRY } from '../../utils/jurisdictionConfig';

export interface ContextSourceState {
  /** The matter a thread is bound to, resolved from the caller's VISIBLE set. */
  matter?: { id: string; title: string; court?: string } | null;
  /** The thread is bound to a matter the caller cannot see — nothing is injected. */
  matterUnavailable?: boolean;
  attachments: { name: string }[];
  firmMemoryOn: boolean;
  /** Only when the retrieval gate will run for the matter's court or state. */
  corpusJurisdiction?: string | null;
  /** The skills actually matched on the last turn (real activations only). */
  activeSkills?: { skillKey: string; name: string }[];
}

export type ContextSourceKind = 'included' | 'not_included' | 'unavailable';

export type ContextSourceId = 'matter' | 'firm_notes' | 'corpus' | 'attachments' | 'skills';

export interface ContextSourceLine {
  id: ContextSourceId;
  label: string;
  detail?: string;
  kind: ContextSourceKind;
}

/** Attachment names longer than this are shortened in the detail line. */
const ATTACHMENT_NAME_MAX = 40;
/** At most this many attachment names are listed; the rest become "+N more". */
const ATTACHMENT_NAMES_SHOWN = 3;

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s);

/**
 * Describe what ALOA can see for this turn, in a stable order: matter, firm
 * notes, rules & forms corpus, attachments, last turn's skills. A source whose
 * flag is false yields NO line (nothing is claimed that is not in play).
 */
export function describeContextSources(state: ContextSourceState): ContextSourceLine[] {
  const lines: ContextSourceLine[] = [];

  if (state.matterUnavailable) {
    lines.push({ id: 'matter', label: 'Matter unavailable to you', kind: 'unavailable' });
  } else if (state.matter) {
    lines.push({
      id: 'matter',
      label: `Matter record: ${state.matter.title}`,
      detail: state.matter.court ? `Court: ${state.matter.court}` : undefined,
      kind: 'included',
    });
  } else {
    lines.push({ id: 'matter', label: 'Not included: no matter selected', kind: 'not_included' });
  }

  if (state.firmMemoryOn) {
    lines.push({ id: 'firm_notes', label: 'Your firm’s saved notes', kind: 'included' });
  }

  if (state.corpusJurisdiction) {
    lines.push({
      id: 'corpus',
      label: `Nigerian rules and forms library (${state.corpusJurisdiction})`,
      kind: 'included',
    });
  }

  const attachments = Array.isArray(state.attachments) ? state.attachments : [];
  if (attachments.length > 0) {
    const shown = attachments.slice(0, ATTACHMENT_NAMES_SHOWN).map((a) => clip(String(a?.name || 'file'), ATTACHMENT_NAME_MAX));
    const rest = attachments.length - shown.length;
    lines.push({
      id: 'attachments',
      label: `${attachments.length} attached document${attachments.length === 1 ? '' : 's'}`,
      detail: rest > 0 ? `${shown.join(', ')} +${rest} more` : shown.join(', '),
      kind: 'included',
    });
  }

  const skills = Array.isArray(state.activeSkills) ? state.activeSkills.filter((s) => s && s.skillKey) : [];
  if (skills.length > 0) {
    lines.push({
      id: 'skills',
      label: 'Skills used in the last turn',
      detail: skills.map((s) => s.name || s.skillKey).join(' · '),
      kind: 'included',
    });
  }

  return lines;
}

/**
 * The corpus jurisdiction key for a matter: the Nigerian state named in the
 * matter's court ("High Court of Lagos State" → "Lagos"), else the firm's own
 * state of practice. Never a guess beyond the registry — unknown returns the
 * fallback (which may itself be absent, hence nullable).
 */
export function matterJurisdiction(
  matter: { court?: string } | null | undefined,
  fallbackState?: string | null,
): string | null {
  const text = String(matter?.court || '').toLowerCase();
  if (text) {
    for (const key of Object.keys(JURISDICTION_REGISTRY)) {
      if (text.includes(key.toLowerCase())) return key;
    }
  }
  const fallback = String(fallbackState || '').trim();
  return fallback || null;
}
