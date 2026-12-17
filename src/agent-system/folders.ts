/**
 * Folder taxonomy (classes A–F) and metadata inheritance — Layer 2.
 *
 * A folder carries metadata: product, jurisdiction, authorityFloor (minimum
 * acceptable source authority for items it may contain) and inheritanceMode.
 * A child folder inherits every parent value it does not itself set. In
 * "strict" mode (the default) a child may only TIGHTEN the authority floor
 * (raise the minimum rank) — it can never loosen it, so a permissive
 * sub-folder cannot be used to smuggle weak sources into a strict folder.
 *
 * No imports: unit-tested with Node's native TypeScript runner.
 */

export type FolderClass =
  | 'A_agent_instructions'
  | 'B_knowledge_reference'
  | 'C_templates_examples'
  | 'D_procedures_workflows'
  | 'E_approved_institutional'
  | 'F_evaluation_testing';

export interface FolderClassSpec {
  key: FolderClass;
  label: string;
  description: string;
  /** Default minimum authority for items allowed in this class (1 strongest … 8 unverified). */
  defaultAuthorityFloor: number;
}

export const FOLDER_CLASSES: readonly FolderClassSpec[] = [
  {
    key: 'A_agent_instructions',
    label: 'A — Agent Instructions',
    description: 'System instructions and protocol fragments that tell an agent how to behave. Never mixed with reference data.',
    defaultAuthorityFloor: 7,
  },
  {
    key: 'B_knowledge_reference',
    label: 'B — Knowledge & Reference',
    description: 'Legislation, rules, case law, guidance and commentary an agent may cite.',
    defaultAuthorityFloor: 6,
  },
  {
    key: 'C_templates_examples',
    label: 'C — Templates & Examples',
    description: 'Document skeletons, precedent drafts and worked examples used as formatting/structure references.',
    defaultAuthorityFloor: 7,
  },
  {
    key: 'D_procedures_workflows',
    label: 'D — Procedures & Workflows',
    description: 'Step-by-step practice procedures (filing steps, notices, timelines) an agent follows.',
    defaultAuthorityFloor: 6,
  },
  {
    key: 'E_approved_institutional',
    label: 'E — Approved Institutional Knowledge',
    description: 'Firm-specific know-how explicitly approved by a partner. Confidential — never shared across firms.',
    defaultAuthorityFloor: 7,
  },
  {
    key: 'F_evaluation_testing',
    label: 'F — Evaluation & Testing',
    description: 'Golden examples, rubrics and regression fixtures used to evaluate agent output.',
    defaultAuthorityFloor: 8,
  },
] as const;

export function isFolderClass(value: string): value is FolderClass {
  return FOLDER_CLASSES.some((c) => c.key === value);
}

export function folderClassSpec(key: string): FolderClassSpec {
  return FOLDER_CLASSES.find((c) => c.key === key) || FOLDER_CLASSES[1];
}

export type InheritanceMode = 'strict' | 'open';

export interface FolderLike {
  _id?: string;
  id?: string;
  key: string;
  name: string;
  folderClass: string;
  parentId?: string | null;
  product: string;
  jurisdiction: string;
  authorityFloor?: number | null;
  inheritanceMode?: string | null;
  description?: string | null;
  sortOrder?: number | null;
}

export interface ResolvedFolderMetadata {
  product: string;
  jurisdiction: string;
  authorityFloor: number;
  inheritanceMode: InheritanceMode;
  /** Root → leaf ids used to resolve the metadata (for audit/UI breadcrumbs). */
  pathIds: string[];
  /** Set when a child tried to loosen a strict parent's floor (the parent value is kept). */
  floorClamped: boolean;
}

export const MAX_FOLDER_DEPTH = 16;

function folderIdOf(folder: FolderLike): string {
  return String(folder._id || folder.id || folder.key);
}

/**
 * Resolve a folder's effective metadata by walking from the root to the folder.
 * Child values override parents; in strict mode the authority floor can only rise.
 * Throws on a parent cycle or excessive depth.
 */
export function resolveFolderMetadata(
  folder: FolderLike,
  foldersById: ReadonlyMap<string, FolderLike>,
): ResolvedFolderMetadata {
  // Build the chain leaf → root.
  const chain: FolderLike[] = [];
  const seen = new Set<string>();
  let current: FolderLike | undefined = folder;
  while (current) {
    const id = folderIdOf(current);
    if (seen.has(id)) throw new Error(`Folder inheritance cycle detected at "${current.key}"`);
    seen.add(id);
    chain.push(current);
    if (chain.length > MAX_FOLDER_DEPTH) throw new Error(`Folder nesting exceeds ${MAX_FOLDER_DEPTH} levels`);
    current = current.parentId ? foldersById.get(current.parentId) : undefined;
  }
  chain.reverse(); // root → leaf

  const root = chain[0];
  const spec = folderClassSpec(root.folderClass);
  let product = root.product || 'all';
  let jurisdiction = root.jurisdiction || 'all';
  let authorityFloor = root.authorityFloor ?? spec.defaultAuthorityFloor;
  let inheritanceMode: InheritanceMode = root.inheritanceMode === 'open' ? 'open' : 'strict';
  let floorClamped = false;

  for (const node of chain.slice(1)) {
    if (node.product && node.product !== 'inherit') product = node.product;
    if (node.jurisdiction && node.jurisdiction !== 'inherit') jurisdiction = node.jurisdiction;
    if (node.inheritanceMode === 'open' || node.inheritanceMode === 'strict') inheritanceMode = node.inheritanceMode;
    if (node.authorityFloor !== undefined && node.authorityFloor !== null) {
      if (inheritanceMode === 'strict' && node.authorityFloor < authorityFloor) {
        // Child tried to loosen the floor — keep the stricter parent value.
        floorClamped = true;
      } else {
        authorityFloor = node.authorityFloor;
      }
    }
  }

  return {
    product,
    jurisdiction,
    authorityFloor,
    inheritanceMode,
    pathIds: chain.map(folderIdOf),
    floorClamped,
  };
}

/** Validate an item against its folder's resolved metadata. Returns violation reasons (empty = ok). */
export function validateItemAgainstFolder(
  item: { authorityRank: number; jurisdiction: string; product: string },
  meta: ResolvedFolderMetadata,
): string[] {
  const violations: string[] = [];
  if (item.authorityRank > meta.authorityFloor) {
    violations.push(`Authority rank ${item.authorityRank} is weaker than the folder floor (${meta.authorityFloor}).`);
  }
  if (meta.product !== 'all' && item.product !== 'all' && item.product !== meta.product) {
    violations.push(`Item product "${item.product}" does not match folder product "${meta.product}".`);
  }
  return violations;
}

// ─── Default (system) taxonomy ──────────────────────────────────────────────

export interface DefaultFolderSeed {
  key: string;
  name: string;
  folderClass: FolderClass;
  parentKey?: string;
  product: string;
  jurisdiction: string;
  authorityFloor?: number;
  description: string;
}

/**
 * Global default folders seeded under firmId "system". Firms see them and can
 * add firm-scoped folders alongside them. Seeds are deliberately few: they
 * establish the taxonomy, they do not pretend to hold knowledge the firm
 * has not supplied.
 */
export const DEFAULT_FOLDER_TAXONOMY: readonly DefaultFolderSeed[] = [
  { key: 'agent-instructions', name: 'Agent Instructions', folderClass: 'A_agent_instructions', product: 'all', jurisdiction: 'all', description: 'System instruction fragments (identity guardrails, protocols). Reference data is never stored here.' },
  { key: 'knowledge-reference', name: 'Knowledge & Reference', folderClass: 'B_knowledge_reference', product: 'all', jurisdiction: 'NG', description: 'Legislation, court rules, case law, official guidance and commentary.' },
  { key: 'templates-examples', name: 'Templates & Examples', folderClass: 'C_templates_examples', product: 'all', jurisdiction: 'NG', description: 'Precedent drafts and document skeletons.' },
  { key: 'templates-vega', name: 'Vega Legal Templates', folderClass: 'C_templates_examples', parentKey: 'templates-examples', product: 'vega', jurisdiction: 'NG', description: 'Litigation and corporate precedent drafts for legal practitioners.' },
  { key: 'templates-atrium', name: 'Atrium Property Templates', folderClass: 'C_templates_examples', parentKey: 'templates-examples', product: 'atrium', jurisdiction: 'NG', description: 'Tenancy, notices and property management precedent drafts.' },
  { key: 'procedures-workflows', name: 'Procedures & Workflows', folderClass: 'D_procedures_workflows', product: 'all', jurisdiction: 'NG', description: 'Filing steps, notice timelines and practice procedures.' },
  { key: 'approved-institutional', name: 'Approved Institutional Knowledge', folderClass: 'E_approved_institutional', product: 'all', jurisdiction: 'all', authorityFloor: 7, description: 'Firm know-how approved by a partner. Confidential to the firm.' },
  { key: 'evaluation-testing', name: 'Evaluation & Testing', folderClass: 'F_evaluation_testing', product: 'all', jurisdiction: 'all', authorityFloor: 8, description: 'Golden examples and regression fixtures for quality review.' },
] as const;
