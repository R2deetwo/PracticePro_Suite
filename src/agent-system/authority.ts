/**
 * Source authority hierarchy — Agent & Knowledge System, Layer 2.
 *
 * Every knowledge item carries an authority rank. Lower rank = stronger
 * authority. When two approved items conflict, the stronger authority wins
 * and the conflict is REPORTED, never silently resolved.
 *
 * Hierarchy (per redevelopment brief):
 *   1 primary legislation  > 2 subsidiary legislation > 3 court rules
 *   > 4 case law > 5 official guidance > 6 secondary commentary
 *   > 7 internal precedent > 8 unverified material
 *
 * Nigeria is the default jurisdiction. Items are tagged with "NG" (federal),
 * a state code ("NG-LA"), or "all". This module has no imports so it can be
 * unit-tested with Node's native TypeScript runner.
 */

export type AuthorityKey =
  | 'primary_legislation'
  | 'subsidiary_legislation'
  | 'court_rules'
  | 'case_law'
  | 'official_guidance'
  | 'secondary_commentary'
  | 'internal_precedent'
  | 'unverified';

export interface AuthorityLevel {
  rank: number;
  key: AuthorityKey;
  label: string;
}

export const SOURCE_AUTHORITY_LEVELS: readonly AuthorityLevel[] = [
  { rank: 1, key: 'primary_legislation', label: 'Primary legislation (Constitution, Acts of the National Assembly)' },
  { rank: 2, key: 'subsidiary_legislation', label: 'Subsidiary legislation (Regulations, Orders, Rules, Bye-laws)' },
  { rank: 3, key: 'court_rules', label: 'Court rules of procedure (e.g. High Court Civil Procedure Rules)' },
  { rank: 4, key: 'case_law', label: 'Case law (judgments of Nigerian courts)' },
  { rank: 5, key: 'official_guidance', label: 'Official guidance (court notices, CAC/FIRS/NB publications)' },
  { rank: 6, key: 'secondary_commentary', label: 'Secondary commentary (textbooks, journals, practice notes)' },
  { rank: 7, key: 'internal_precedent', label: 'Internal precedent (the firm\u2019s own approved drafts and know-how)' },
  { rank: 8, key: 'unverified', label: 'Unverified material (uploads, drafts, unattributed notes)' },
] as const;

export const DEFAULT_AUTHORITY_RANK = 8;

/** Resolve an authority key (or raw rank) to its numeric rank. Unknown → 8 (unverified). */
export function authorityRank(keyOrRank: AuthorityKey | number | string | null | undefined): number {
  if (typeof keyOrRank === 'number') {
    return Number.isInteger(keyOrRank) && keyOrRank >= 1 && keyOrRank <= 8 ? keyOrRank : DEFAULT_AUTHORITY_RANK;
  }
  if (!keyOrRank) return DEFAULT_AUTHORITY_RANK;
  const found = SOURCE_AUTHORITY_LEVELS.find((l) => l.key === keyOrRank);
  return found ? found.rank : DEFAULT_AUTHORITY_RANK;
}

export function authorityLabel(rank: number): string {
  const found = SOURCE_AUTHORITY_LEVELS.find((l) => l.rank === rank);
  return found ? found.label : SOURCE_AUTHORITY_LEVELS[7].label;
}

/** True when the item's authority is at least as strong as the floor (rank <= floor). */
export function meetsAuthorityFloor(itemRank: number, floor: number | null | undefined): boolean {
  if (floor === null || floor === undefined) return true;
  return itemRank <= floor;
}

// ─── Jurisdiction ───────────────────────────────────────────────────────────

/** All 36 Nigerian states + FCT as ISO-style sub-division codes. */
export const NIGERIAN_JURISDICTIONS: readonly string[] = [
  'NG-AB', 'NG-AD', 'NG-AK', 'NG-AN', 'NG-BA', 'NG-BY', 'NG-BE', 'NG-BO', 'NG-CR', 'NG-DE',
  'NG-EB', 'NG-ED', 'NG-EK', 'NG-EN', 'NG-FC', 'NG-GO', 'NG-IM', 'NG-JI', 'NG-KD', 'NG-KE',
  'NG-KN', 'NG-KO', 'NG-KT', 'NG-KW', 'NG-LA', 'NG-NA', 'NG-NI', 'NG-OG', 'NG-ON', 'NG-OS',
  'NG-OY', 'NG-PL', 'NG-RI', 'NG-SO', 'NG-TA', 'NG-YO', 'NG-ZA',
] as const;

const STATE_NAME_TO_CODE: Record<string, string> = {
  abia: 'NG-AB', adamawa: 'NG-AD', 'akwa ibom': 'NG-AK', anambra: 'NG-AN', bauchi: 'NG-BA',
  bayelsa: 'NG-BY', benue: 'NG-BE', borno: 'NG-BO', 'cross river': 'NG-CR', delta: 'NG-DE',
  ebonyi: 'NG-EB', edo: 'NG-ED', ekiti: 'NG-EK', enugu: 'NG-EN', abuja: 'NG-FC', fct: 'NG-FC',
  'federal capital territory': 'NG-FC', gombe: 'NG-GO', imo: 'NG-IM', jigawa: 'NG-JI',
  kaduna: 'NG-KD', kebbi: 'NG-KE', kano: 'NG-KN', kogi: 'NG-KO', katsina: 'NG-KT',
  kwara: 'NG-KW', lagos: 'NG-LA', nassarawa: 'NG-NA', nasarawa: 'NG-NA', niger: 'NG-NI',
  ogun: 'NG-OG', ondo: 'NG-ON', osun: 'NG-OS', oyo: 'NG-OY', plateau: 'NG-PL', rivers: 'NG-RI',
  sokoto: 'NG-SO', taraba: 'NG-TA', yobe: 'NG-YO', zamfara: 'NG-ZA',
};

/**
 * Normalise a free-text jurisdiction ("Lagos", "lagos state", "NG-LA", "FCT",
 * "Nigeria") to a code: "NG", a state code, or "all". Unknown → "NG".
 */
export function normaliseJurisdiction(input: string | null | undefined): string {
  if (!input) return 'NG';
  const trimmed = String(input).trim();
  if (!trimmed) return 'NG';
  const lower = trimmed.toLowerCase().replace(/\s+state$/, '').replace(/\s+/g, ' ');
  if (lower === 'all' || lower === 'any') return 'all';
  if (lower === 'nigeria' || lower === 'ng' || lower === 'federal') return 'NG';
  if (/^ng-[a-z]{2}$/.test(lower)) return lower.toUpperCase();
  return STATE_NAME_TO_CODE[lower] || 'NG';
}

/**
 * Does an item's jurisdiction apply to a firm's practice jurisdictions?
 *  - item "all"            → always applies
 *  - item "NG" (federal)   → applies to every Nigerian firm
 *  - item state code       → applies only if the firm practices in that state
 */
export function jurisdictionMatches(itemJurisdiction: string, firmJurisdictions: readonly string[]): boolean {
  const item = normaliseJurisdiction(itemJurisdiction);
  if (item === 'all' || item === 'NG') return true;
  return firmJurisdictions.map(normaliseJurisdiction).includes(item);
}

// ─── Conflict detection ─────────────────────────────────────────────────────

export interface ConflictCandidate {
  id: string;
  topicKey?: string | null;
  status: string;
  authorityRank: number;
  jurisdiction: string;
  content: string;
  createdAt: number;
  verifiedAt?: number | null;
  version?: number;
}

export type ConflictResolution = 'authority' | 'recency' | 'manual_review';

export interface KnowledgeConflict {
  topicKey: string;
  itemIds: [string, string];
  /** Item preferred by the hierarchy (null when a human must decide). */
  preferredItemId: string | null;
  otherItemId: string | null;
  resolution: ConflictResolution;
  reason: string;
}

/** Normalised "what the item says" so superficial edits don't register as conflicts. */
function contentSignature(content: string): string {
  return String(content || '')
    .toLowerCase()
    .replace(/<[^>]+>/g, ' ')
    .replace(/[^a-z0-9\s₦%]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Find explicit conflicts: approved items sharing a topicKey whose content
 * differs. Resolution rule: lower authority rank wins; equal rank → the more
 * recently verified/created item wins; if that cannot be determined → manual
 * review. Conflicts are always surfaced — never silently dropped.
 */
export function detectConflicts(items: readonly ConflictCandidate[]): KnowledgeConflict[] {
  const approved = items.filter((i) => i.status === 'approved' && i.topicKey);
  const byTopic = new Map<string, ConflictCandidate[]>();
  for (const item of approved) {
    const key = String(item.topicKey).toLowerCase().trim();
    const list = byTopic.get(key) || [];
    list.push(item);
    byTopic.set(key, list);
  }

  const conflicts: KnowledgeConflict[] = [];
  for (const [topic, group] of byTopic) {
    if (group.length < 2) continue;
    // Compare every pair; only differing content is a conflict.
    for (let a = 0; a < group.length; a++) {
      for (let b = a + 1; b < group.length; b++) {
        const left = group[a];
        const right = group[b];
        if (contentSignature(left.content) === contentSignature(right.content)) continue;

        let preferred: ConflictCandidate | null = null;
        let resolution: ConflictResolution = 'manual_review';
        let reason = 'Equal authority and no verification date — a lawyer must decide.';

        if (left.authorityRank !== right.authorityRank) {
          preferred = left.authorityRank < right.authorityRank ? left : right;
          resolution = 'authority';
          reason = `Authority rank ${preferred.authorityRank} prevails over rank ${Math.max(left.authorityRank, right.authorityRank)}.`;
        } else {
          const lTime = left.verifiedAt ?? left.createdAt ?? 0;
          const rTime = right.verifiedAt ?? right.createdAt ?? 0;
          if (lTime !== rTime) {
            preferred = lTime > rTime ? left : right;
            resolution = 'recency';
            reason = 'Equal authority — the more recently verified item prevails.';
          }
        }

        conflicts.push({
          topicKey: topic,
          itemIds: [left.id, right.id],
          preferredItemId: preferred ? preferred.id : null,
          otherItemId: preferred ? (preferred === left ? right.id : left.id) : null,
          resolution,
          reason,
        });
      }
    }
  }
  return conflicts;
}

/** Build the stable topic key used for conflict detection ("Lagos Tenancy — notice period" → "lagos tenancy notice period"). */
export function normaliseTopicKey(input: string | null | undefined): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
