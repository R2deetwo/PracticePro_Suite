import { requireFirmUser } from "./authHelpers";
import { normaliseJurisdiction } from "../src/agent-system/authority.ts";

/**
 * Shared helpers for the Agent & Knowledge System modules.
 *
 * TENANT ISOLATION: every function here derives the firm from the verified
 * session (requireFirmUser) and treats caller-supplied ids as untrusted. A
 * caller that asks for another firm's data gets a SECURITY ALERT log and a
 * rejection — never a silent empty result that could be mistaken for "no data".
 *
 * "system" is the only shared scope: it holds the default folder taxonomy and
 * the agent registry. Firms read system rows but never write them.
 */

export const SYSTEM_FIRM_ID = "system";

export interface FirmContext {
  firmId: string;
  userId: string;
  user: any;
}

export async function requireFirmContext(
  ctx: any,
  sessionToken: string | null | undefined,
  requestedFirmId?: string,
): Promise<FirmContext> {
  // R16 auth model: the bearer sessionToken is the only accepted proof —
  // caller-supplied emails are ignored by requireFirmUser.
  const auth = await requireFirmUser(ctx, undefined, sessionToken);
  if (!auth.firmId || !auth.user) {
    throw new Error("Unauthenticated: a verified firm user is required for the agent & knowledge system.");
  }
  if (requestedFirmId && requestedFirmId !== auth.firmId) {
    console.warn(`SECURITY ALERT: agent-system caller from firm ${auth.firmId} requested firm ${requestedFirmId}`);
    throw new Error("Forbidden: cross-firm access denied.");
  }
  return { firmId: auth.firmId, userId: auth.userId, user: auth.user };
}

/** Firm practice jurisdictions as normalised codes ("NG-LA"…). Falls back to federal. */
export async function resolveFirmJurisdictions(ctx: any, firmId: string): Promise<string[]> {
  let firm: any = null;
  try {
    firm = await ctx.db.get(firmId);
  } catch (_e) {
    firm = null;
  }
  if (!firm) return ["NG"];
  const raw: unknown[] = [];
  if (firm.defaultStateOfPractice) raw.push(firm.defaultStateOfPractice);
  if (Array.isArray(firm.statesOfPractice)) raw.push(...firm.statesOfPractice);
  if (Array.isArray(firm.practiceJurisdictions)) raw.push(...firm.practiceJurisdictions);
  else if (typeof firm.practiceJurisdictions === "string") raw.push(firm.practiceJurisdictions);
  const codes = Array.from(new Set(raw.map((r) => normaliseJurisdiction(String(r))).filter((c) => c.startsWith("NG-"))));
  return codes.length ? codes : ["NG"];
}

/** All folders visible to a firm: the system taxonomy plus the firm's own folders. */
export async function loadFoldersForFirm(ctx: any, firmId: string): Promise<any[]> {
  const systemFolders = await ctx.db
    .query("knowledgeFolders")
    .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
    .collect();
  const firmFolders = await ctx.db
    .query("knowledgeFolders")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .collect();
  return [...systemFolders, ...firmFolders];
}

export function folderIdSet(folders: any[]): Set<string> {
  return new Set(folders.map((f) => f._id));
}

/**
 * Folder ids assigned to an agent for a firm: system assignments plus the
 * firm's own assignments. An agent with no assignments sees only folders
 * whose class is A (instructions) — never the firm's knowledge by default.
 */
export async function loadAssignedFolderIds(ctx: any, firmId: string, agentKey: string): Promise<string[]> {
  const systemAssignments = await ctx.db
    .query("agentFolderAssignments")
    .withIndex("by_agent", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID).eq("agentKey", agentKey))
    .collect();
  const firmAssignments = await ctx.db
    .query("agentFolderAssignments")
    .withIndex("by_agent", (q: any) => q.eq("firmId", firmId).eq("agentKey", agentKey))
    .collect();
  return Array.from(new Set([...systemAssignments, ...firmAssignments].map((a) => a.folderId)));
}

export interface KnowledgeCandidateRow {
  id: string;
  title: string;
  topicKey?: string | null;
  summary?: string | null;
  content: string;
  authorityRank: number;
  authorityLabel?: string | null;
  citation?: string | null;
  jurisdiction: string;
  product: string;
  status: string;
  version: number;
  verifiedAt?: number | null;
  createdAt: number;
  folderId?: string | null;
  folderClass?: string | null;
  isSystem: boolean;
}

export function itemToCandidate(item: any, foldersById: Map<string, any>): KnowledgeCandidateRow {
  const folder = item.folderId ? foldersById.get(item.folderId) : undefined;
  return {
    id: item._id,
    title: item.title,
    topicKey: item.topicKey,
    summary: item.summary,
    content: item.content,
    authorityRank: item.authorityRank,
    authorityLabel: item.authorityLabel,
    citation: item.citation,
    jurisdiction: item.jurisdiction,
    product: item.product,
    status: item.status,
    version: item.version,
    verifiedAt: item.verifiedAt,
    createdAt: item.createdAt,
    folderId: item.folderId,
    folderClass: folder?.folderClass,
    isSystem: item.firmId === SYSTEM_FIRM_ID,
  };
}

/** Approved + draft items in the given folders that belong to the firm or to the system scope. */
export async function loadCandidatesInFolders(
  ctx: any,
  firmId: string,
  folderIds: string[],
  foldersById: Map<string, any>,
): Promise<KnowledgeCandidateRow[]> {
  const out: KnowledgeCandidateRow[] = [];
  for (const folderId of folderIds) {
    const items = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_folder", (q: any) => q.eq("folderId", folderId))
      .collect();
    for (const item of items) {
      if (item.firmId !== firmId && item.firmId !== SYSTEM_FIRM_ID) continue; // tenant isolation
      out.push(itemToCandidate(item, foldersById));
    }
  }
  return out;
}

export function normaliseTopic(input: string | null | undefined): string {
  return String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
