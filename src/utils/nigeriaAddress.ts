/**
 * Structured Nigerian address — the ONE address contract for contact records.
 * ═══════════════════════════════════════════════════════════════════════
 *
 * WHY (2026-12-23, Part A): the New/Edit Contact form collected the whole
 * address in a single free-text box. That made State/LGA unusable (no way to
 * pick the correct LGA, no way to report by state) and produced addresses like
 * "12 Marina Road, Ikoyi, Lagos" that no downstream consumer could parse.
 *
 * STORAGE CONTRACT — deliberately backward compatible:
 * The `contacts.address` column stays a single string (Convex schema and the
 * resident-portal / invoice / report readers all consume it; the governed
 * `contacts.location` directory row rides alongside). A structured address is
 * serialised as EXACTLY SEVEN newline-separated lines, in a fixed order, so it
 * round-trips losslessly:
 *
 *   1 street
 *   2 area / estate / district
 *   3 city / town
 *   4 state (canonical Nigerian state name, or FCT)
 *   5 LGA (must belong to the state)
 *   6 postal code
 *   7 country
 *
 * Blank fields still occupy their line, so positions never shift. A legacy
 * free-text address simply does not match the contract (wrong line count, or
 * an unknown state/LGA), and parseStructuredAddress returns null — the caller
 * then preserves the original string untouched.
 *
 * No comma-joining is used for storage: commas occur inside real street lines
 * ("Plot 10, Block A"), and positional parsing on commas is exactly the
 * ambiguity that made the old field unusable.
 */

import { NIGERIA_STATES, NigeriaState } from '../data/nigeriaLocations';

export interface StructuredAddress {
  street: string;
  area: string;
  city: string;
  state: string;
  lga: string;
  postalCode: string;
  country: string;
}

export const ADDRESS_LINE_COUNT = 7;

export const EMPTY_STRUCTURED_ADDRESS: StructuredAddress = {
  street: '',
  area: '',
  city: '',
  state: '',
  lga: '',
  postalCode: '',
  country: '',
};

/** Country default for Nigerian practice management. */
export const DEFAULT_COUNTRY = 'Nigeria';

/** All 37 states + FCT, ordered alphabetically with FCT first (as in the app). */
export const NIGERIAN_STATE_OPTIONS: { value: string; label: string }[] = [
  { value: 'FCT', label: 'Federal Capital Territory (Abuja)' },
  ...NIGERIA_STATES.filter(s => s.key !== 'FCT')
    .map(s => ({ value: s.key, label: s.name }))
    .sort((a, b) => a.label.localeCompare(b.label)),
];

/** Extra spellings that resolve to the canonical state key. */
const STATE_ALIASES: Record<string, string> = {
  'fct': 'FCT',
  'abuja': 'FCT',
  'federal capital territory': 'FCT',
  'federal capital territory (abuja)': 'FCT',
  'fct abuja': 'FCT',
  'nassarawa': 'Nasarawa',
  'nassarawa state': 'Nasarawa',
};

const normalizeKey = (value?: string | null): string =>
  (value || '')
    .toLowerCase()
    .replace(/[._\-/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Resolve a state from a dropdown value, a stored name, or free text such as
 * "Lagos State", "FCT", "Abuja", "Nassarawa". Case and punctuation are
 * forgiving; the returned object is the canonical record.
 */
export function resolveNigerianState(value?: string | null): NigeriaState | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  const exact = NIGERIA_STATES.find(s => s.key === raw || s.name === raw);
  if (exact) return exact;

  const key = normalizeKey(raw);
  const alias = STATE_ALIASES[key];
  if (alias) return NIGERIA_STATES.find(s => s.key === alias) || null;

  const noState = key.replace(/\s+state$/, '').replace(/\s+state$/, '');
  return (
    NIGERIA_STATES.find(s => normalizeKey(s.name) === key) ||
    NIGERIA_STATES.find(s => normalizeKey(s.name) === noState) ||
    NIGERIA_STATES.find(s => normalizeKey(s.key) === key) ||
    null
  );
}

/** LGAs for a state input (empty array when the state is unknown). */
export function lgasForState(value?: string | null): string[] {
  const resolved = resolveNigerianState(value);
  return resolved ? resolved.areas.map((a) => a.name) : [];
}

/** True when `lga` is one of the LGAs of `state`. */
export function isLgaOfState(state?: string | null, lga?: string | null): boolean {
  const wanted = (lga || '').trim().toLowerCase();
  if (!wanted) return false;
  return lgasForState(state).some(x => x.toLowerCase() === wanted);
}

const cleanLine = (value: unknown): string =>
  String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Serialise a structured address to the seven-line storage contract.
 * Returns '' when every field is blank — an empty address must never be
 * written as six blank lines.
 */
export function serializeStructuredAddress(address: Partial<StructuredAddress>): string {
  const lines = [
    address.street,
    address.area,
    address.city,
    address.state,
    address.lga,
    address.postalCode,
    address.country,
  ].map(cleanLine);
  if (lines.every(line => line === '')) return '';
  return lines.join('\n');
}

/**
 * Parse the stored seven-line contract. Returns null for anything that is not
 * a valid structured address — legacy free text, wrong line count, an unknown
 * state, or an LGA that does not belong to the state.
 */
export function parseStructuredAddress(raw?: string | null): StructuredAddress | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parts = raw.split('\n');
  if (parts.length !== ADDRESS_LINE_COUNT) return null;

  const [street, area, city, rawState, rawLga, postalCode, country] = parts.map(cleanLine);
  if (rawState) {
    const resolved = resolveNigerianState(rawState);
    if (!resolved) return null;
    // Canonicalise aliases ("Lagos State" / "Nassarawa") to the dropdown keys.
    const canonicalLga = rawLga
      ? (resolved.areas.map((a) => a.name).find(areaName => areaName.toLowerCase() === rawLga.toLowerCase()) || '')
      : '';
    if (rawLga && !canonicalLga) return null;
    return {
      street,
      area,
      city,
      state: resolved.key,
      lga: canonicalLga,
      postalCode,
      country,
    };
  }
  if (rawLga) {
    // An LGA without a state cannot be validated — treat the record as legacy.
    return null;
  }
  return { street, area, city, state: '', lga: '', postalCode, country };
}

/** True when a stored address string already follows the structured contract. */
export function isStructuredAddress(raw?: string | null): boolean {
  return parseStructuredAddress(raw) !== null;
}

/**
 * Human-readable one-line rendering for non-pre-line surfaces (tables,
 * previews). Structured addresses become "street, area, city, LGA, state,
 * postal, country" with blanks skipped; legacy text is returned unchanged so
 * nothing is lost.
 */
export function formatAddressDisplay(raw?: string | null): string {
  const parsed = parseStructuredAddress(raw);
  if (!parsed) return (raw || '').trim();
  return [
    parsed.street,
    parsed.area,
    parsed.city,
    parsed.lga,
    parsed.state,
    parsed.postalCode,
    parsed.country,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The text to render inside a `whitespace-pre-line`/`pre-wrap` block.
 * A structured address becomes a clean postal block (blank lines removed);
 * legacy text is returned exactly as written, preserving its own breaks.
 */
export function addressDisplayLines(raw?: string | null): string {
  const parsed = parseStructuredAddress(raw);
  if (parsed) {
    return [
      parsed.street,
      parsed.area,
      parsed.city,
      parsed.lga,
      parsed.state,
      parsed.postalCode,
      parsed.country,
    ]
      .filter(Boolean)
      .join('\n');
  }
  return (raw || '').trim();
}

/** True when at least one structured field has been filled. */
export function hasStructuredAddressFields(address: Partial<StructuredAddress>): boolean {
  return Object.values(address || {}).some(v => cleanLine(v) !== '');
}
