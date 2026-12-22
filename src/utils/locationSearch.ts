/**
 * locationSearch — ranked search over the seeded Nigerian location directory.
 *
 * Builds a flat DirectoryEntry index from src/data/nigeriaLocations.ts
 * (COD-AB states + LGAs/Area Councils, curated locality seeds and the Lagos
 * LCDA list) and exposes:
 *
 *   • normalizeLocationText   — lowercase / strip punctuation / collapse spaces
 *   • searchSeededDirectory   — ranked search (exact > prefix > substring) over
 *                               names AND aliases, both alias directions,
 *                               LGA/Area Council above localities on equal
 *                               score, optional stateKey filter, limit (12)
 *   • findAdminArea           — case-insensitive COD-AB LGA/Area Council lookup
 *   • findPotentialDuplicates — normalized equality + prefix matches for
 *                               duplicate warnings in the governed submission
 *                               flow
 *   • entryLabel              — 'Victoria Island — Eti-Osa, Lagos' style labels
 *
 * Classification is inherited from the generated module: the FCT is a
 * territory whose six units are kind 'area_council' (never 'lga') and Lagos
 * LCDAs are kind 'lcda' (never 'lga').
 */
import { NIGERIA_STATES, ALL_ADMIN_AREAS, LAGOS_LCDAS } from '../data/nigeriaLocations';
import type { FlatAdminArea } from '../data/nigeriaLocations';

export type DirectoryKind = 'state' | 'lga' | 'area_council' | 'locality' | 'lcda';

export interface DirectoryEntry {
  /** COD-AB pcode, or a `seed:<stateKey>:<name>` id for seeded entries. */
  id: string;
  name: string;
  normalizedName: string;
  kind: DirectoryKind;
  stateKey: string;
  stateName: string;
  /** Parent LGA/Area Council for locality entries. */
  areaName?: string;
  verified: boolean;
  /** 'cod-ab-seed' | 'lagos-lcda-list' | 'locality-seed' | ... */
  source: string;
  aliases?: string[];
}

/** Lowercase, trim, collapse whitespace, strip punctuation (kept: a-z 0-9). */
export function normalizeLocationText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Normalized alias → canonical expansions (owner brief). The graph is
 * consulted in BOTH directions: a typed alias expands to its canonical
 * targets, and a canonical query matches entries tagged with the alias.
 */
const ALIAS_MAP: Readonly<Record<string, readonly string[]>> = {
  // — required by the owner brief —
  'victoria island': ['vi'],
  'vi': ['victoria island'],
  'lekki phase 1': ['lekki'],
  'abuja': ['fct', 'abuja municipal', 'amac'],
  'fct': ['abuja', 'federal capital territory'],
  'amac': ['abuja municipal'],
  'festac': ['festac town'],
  'ikeja gra': ['ikeja gra'],
  'ph': ['port harcourt'],
  'portharcourt': ['port harcourt'],
  'ibadan': ['ibadan north', 'ibadan south-west', 'ibadan north-east'],
  'wuse': ['wuse', 'wuse ii'],
  'garki': ['garki'],
  // — additional common Nigerian shorthands —
  'gra': ['ikeja gra', 'gra port harcourt'],
  'obalende': ['ikoyi obalende'],
  'bodija': ['ibadan north'],
  'gwarinpa': ['abuja municipal'],
  'trans amadi': ['port harcourt'],
  'sango ota': ['ado-odo/ota', 'ota'],
  'ajah': ['lekki', 'eti-osa'],
  'yaba': ['lagos mainland', 'yaba lcda'],
  'surulere': ['lagos'],
  'kubwa': ['bwari'],
  'nyanya': ['abuja municipal'],
  'wuse 2': ['wuse ii'],
  'maitama': ['abuja municipal'],
  'asokoro': ['abuja municipal'],
  'jabi': ['abuja municipal'],
  'lugbe': ['abuja municipal'],
  'karu': ['abuja municipal'],
  'warri': ['warri south'],
  'effurun': ['uvwie'],
  'asaba': ['oshimili south'],
  'abeokuta': ['abeokuta south'],
  'ogbomosho': ['ogbomosho south'],
  'kano': ['kano municipal'],
  'oshodi': ['oshodi-isolo'],
  'isolo': ['oshodi-isolo'],
  'ojota': ['kosofe'],
  'maryland': ['kosofe'],
  'ogba': ['ifako-ijaye', 'ifako-ijaiye'],
  'iba': ['ojo'],
};

/**
 * Bidirectional equivalence graph: normalized token → equivalent tokens
 * (self excluded, sorted for deterministic alias lists).
 */
const EQUIV: ReadonlyMap<string, readonly string[]> = (() => {
  const graph = new Map<string, Set<string>>();
  const link = (a: string, b: string): void => {
    if (a === b) return;
    if (!graph.has(a)) graph.set(a, new Set());
    if (!graph.has(b)) graph.set(b, new Set());
    graph.get(a)?.add(b);
    graph.get(b)?.add(a);
  };
  for (const [alias, expansions] of Object.entries(ALIAS_MAP)) {
    const from = normalizeLocationText(alias);
    for (const expansion of expansions) link(from, normalizeLocationText(expansion));
  }
  const out = new Map<string, readonly string[]>();
  for (const [token, set] of graph) out.set(token, [...set].sort());
  return out;
})();

/** Rank tiers — LGAs/Area Councils outrank localities on equal score. */
const KIND_TIER: Record<DirectoryKind, number> = {
  state: 0,
  lga: 0,
  area_council: 0,
  lcda: 1,
  locality: 2,
};

const SCORE_EXACT_NAME = 0; // query equals the entry's own name
const SCORE_EXACT_ALIAS = 1; // query (or its expansion) equals a tagged alias
const SCORE_PREFIX = 2;
const SCORE_SUBSTRING = 3;
const SCORE_NO_MATCH = 4;

function buildDirectory(): DirectoryEntry[] {
  const entries: DirectoryEntry[] = [];

  // States (36 states + the FCT territory).
  for (const state of NIGERIA_STATES) {
    entries.push({
      id: state.pcode,
      name: state.name,
      normalizedName: normalizeLocationText(state.name),
      kind: 'state',
      stateKey: state.key,
      stateName: state.name,
      verified: true,
      source: 'cod-ab-seed',
    });
  }

  // LGAs + FCT Area Councils (774 COD-AB admin2 units).
  for (const area of ALL_ADMIN_AREAS) {
    entries.push({
      id: area.pcode,
      name: area.name,
      normalizedName: normalizeLocationText(area.name),
      kind: area.kind,
      stateKey: area.stateKey,
      stateName: area.stateName,
      verified: true,
      source: 'cod-ab-seed',
    });
  }

  // Curated locality seeds under a verified parent area.
  for (const state of NIGERIA_STATES) {
    for (const locality of state.localities ?? []) {
      entries.push({
        id: `seed:${state.key}:${locality.name}`,
        name: locality.name,
        normalizedName: normalizeLocationText(locality.name),
        kind: 'locality',
        stateKey: state.key,
        stateName: state.name,
        areaName: locality.parent,
        verified: false,
        source: 'locality-seed',
      });
    }
  }

  // Lagos LCDAs — a subordinate classification, never kind 'lga'.
  const lagos = NIGERIA_STATES.find(s => s.key === 'Lagos');
  const lagosStateName = lagos ? lagos.name : 'Lagos State';
  for (const lcda of LAGOS_LCDAS) {
    entries.push({
      id: `seed:Lagos:lcda:${lcda}`,
      name: lcda,
      normalizedName: normalizeLocationText(lcda),
      kind: 'lcda',
      stateKey: 'Lagos',
      stateName: lagosStateName,
      verified: true,
      source: 'lagos-lcda-list',
    });
  }

  // Tag entries with the aliases registered for their own names.
  for (const entry of entries) {
    const aliases = EQUIV.get(entry.normalizedName);
    if (aliases && aliases.length > 0) entry.aliases = [...aliases];
  }

  return entries;
}

const DIRECTORY: readonly DirectoryEntry[] = buildDirectory();

function compareEntries(a: DirectoryEntry, b: DirectoryEntry): number {
  return (
    KIND_TIER[a.kind] - KIND_TIER[b.kind] ||
    a.normalizedName.localeCompare(b.normalizedName) ||
    a.kind.localeCompare(b.kind) ||
    a.id.localeCompare(b.id)
  );
}

/** Best match score for one entry against the query + its alias expansions. */
function bestMatchScore(
  normalizedQuery: string,
  queryTokens: readonly string[],
  entry: DirectoryEntry,
): number {
  let best = SCORE_NO_MATCH;
  for (const token of queryTokens) {
    if (token === entry.normalizedName) {
      best = Math.min(best, token === normalizedQuery ? SCORE_EXACT_NAME : SCORE_EXACT_ALIAS);
    } else if (entry.normalizedName.startsWith(token) || entry.normalizedName.includes(token)) {
      best = Math.min(
        best,
        entry.normalizedName.startsWith(token) ? SCORE_PREFIX : SCORE_SUBSTRING,
      );
    } else if (token.startsWith(entry.normalizedName) && entry.normalizedName.length >= 3) {
      // Query is a longer form of a short entry name (e.g. 'ikeja gra' → Ikeja).
      best = Math.min(best, SCORE_PREFIX);
    }
    for (const alias of entry.aliases ?? []) {
      if (alias === token) best = Math.min(best, SCORE_EXACT_ALIAS);
      else if (alias.startsWith(token)) best = Math.min(best, SCORE_PREFIX);
      else if (alias.includes(token)) best = Math.min(best, SCORE_SUBSTRING);
    }
    if (best === SCORE_EXACT_NAME) break;
  }
  return best;
}

/**
 * Ranked search over the seeded directory.
 * Ranking: exact normalized match > prefix > substring, over name AND
 * aliases; alias-expansion exacts sit between name exacts and prefixes;
 * LGA/Area Council entries rank above localities on equal score; optional
 * stateKey filter; `limit` defaults to 12.
 */
export function searchSeededDirectory(
  query: string,
  opts?: { stateKey?: string; limit?: number },
): DirectoryEntry[] {
  const normalizedQuery = normalizeLocationText(query);
  if (!normalizedQuery) return [];
  const limit = opts?.limit ?? 12;
  if (limit <= 0) return [];
  const stateFilter = opts?.stateKey ? normalizeLocationText(opts.stateKey) : undefined;
  const queryTokens = [normalizedQuery, ...(EQUIV.get(normalizedQuery) ?? [])];

  const scored: { entry: DirectoryEntry; score: number }[] = [];
  for (const entry of DIRECTORY) {
    if (stateFilter !== undefined && normalizeLocationText(entry.stateKey) !== stateFilter) {
      continue;
    }
    const score = bestMatchScore(normalizedQuery, queryTokens, entry);
    if (score < SCORE_NO_MATCH) scored.push({ entry, score });
  }

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      compareEntries(a.entry, b.entry),
  );
  return scored.slice(0, limit).map(hit => hit.entry);
}

/** Case-insensitive COD-AB lookup of an LGA/Area Council within a state. */
export function findAdminArea(stateKey: string, areaName: string): FlatAdminArea | undefined {
  const wantedState = normalizeLocationText(stateKey);
  const wantedArea = normalizeLocationText(areaName);
  if (!wantedState || !wantedArea) return undefined;
  return ALL_ADMIN_AREAS.find(
    area =>
      normalizeLocationText(area.stateKey) === wantedState &&
      normalizeLocationText(area.name) === wantedArea,
  );
}

/**
 * Duplicate warnings for the governed submission flow: normalized equality
 * plus prefix matches (both directions, short-name guarded). Optionally
 * scoped to one state.
 */
export function findPotentialDuplicates(name: string, stateKey?: string): DirectoryEntry[] {
  const query = normalizeLocationText(name);
  if (!query) return [];
  const pool = stateKey
    ? DIRECTORY.filter(entry => normalizeLocationText(entry.stateKey) === normalizeLocationText(stateKey))
    : DIRECTORY;
  const hits: { entry: DirectoryEntry; rank: number }[] = [];
  for (const entry of pool) {
    if (entry.normalizedName === query) {
      hits.push({ entry, rank: 0 });
    } else if (
      entry.normalizedName.startsWith(query) ||
      (query.startsWith(entry.normalizedName) && entry.normalizedName.length >= 3)
    ) {
      hits.push({ entry, rank: 1 });
    }
  }
  hits.sort((a, b) => a.rank - b.rank || compareEntries(a.entry, b.entry));
  return hits.map(hit => hit.entry);
}

/** 'Victoria Island — Eti-Osa, Lagos' style label with parent context. */
export function entryLabel(entry: DirectoryEntry): string {
  const shortState = entry.stateName.replace(/ State$/, '');
  if (entry.areaName) return `${entry.name} — ${entry.areaName}, ${shortState}`;
  if (entry.kind === 'state') return entry.name;
  return `${entry.name}, ${shortState}`;
}
