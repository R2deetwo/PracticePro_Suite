/**
 * packetActivityBridge — the presentation bridge between the VEGA litigation
 * packet surfaces and the PracticePro Activity Island (live-activity upgrade,
 * 2026-12-26).
 *
 * NOT A PACKET ENGINE. It holds no planner, no drafting state and no legal
 * rules — the owning surfaces keep all of that:
 *   - DocumentPacketCard publishes the LIVE DRAFTING view (its per-document
 *     DocStatus machine: idle/opening/queued/drafting/ready/opened/error).
 *   - BundleWorkflowPanel publishes the PERSISTED view (the server's
 *     procedural_bundle_documents lifecycle, getBundle subscription).
 * The island renders the snapshots as a live window into the process. It
 * never mutates a bundle and never invents a document: everything shown
 * here was handed over by an owner surface.
 *
 * Guarantees (owner brief, non-negotiable):
 *   - Stable identities: `packet:<bundleId>` for persisted work,
 *     `packet:local:<key>` for the transient card — updates replace, not stack.
 *   - Clearing on unmount is the owner's job (the bridge prunes nothing on
 *     its own — a persisted bundle must survive a refresh through its owner).
 *   - Proposed / conditional documents keep their planner requirement level;
 *     the bridge never upgrades a lawyer's request into a "required" filing.
 */

export type PacketRequirement = 'required' | 'conditional' | 'optional';

export interface PacketActivityDocument {
  /** Stable plan key (docKey in the persisted schema, `key` in the planner). */
  docKey: string;
  title: string;
  requirement: PacketRequirement;
  /** The owner's own status string (card DocStatus or persisted lifecycle). */
  status: string;
  /** Procedural positions — production order and filing order are DISTINCT. */
  productionPosition?: number;
  filingPosition?: number;
}

export interface PacketActivitySnapshot {
  /** Stable identity — `packet:<bundleId>` or `packet:local:<key>`. */
  id: string;
  title: string;
  status: 'active' | 'completed' | 'failed';
  /** The document manifest, in the owner's own order. */
  documents: PacketActivityDocument[];
  /** Honest aggregate counts derived from the manifest — never fabricated. */
  counts: { total: number; ready: number; drafting: number; queued: number; failed: number };
  /** The persisted bundle this packet belongs to, once saved to a matter. */
  savedBundleId?: string | null;
  /** Server-side QC staleness (the panel's getBundle subscription). */
  qcStale?: boolean;
  /** Which surface published this snapshot ('card' = live drafting, 'workflow' = persisted review). */
  source: 'card' | 'workflow';
  /** The packet turn's REAL recorded skills (key + catalogue name + version),
   *  only when the publishing surface actually has them. Never inferred. */
  skills?: Array<{ key: string; name: string; version: number }>;
  /** The owner's own open-the-workflow action, when available. */
  onOpenWorkflow?: () => void;
  /** Presentation updatedAt (bridge-managed — replaces, never stacks). */
  updatedAt: number;
}

const snapshots = new Map<string, PacketActivitySnapshot>();
const listeners = new Set<(list: PacketActivitySnapshot[]) => void>();

/** Newest first — the island's packet row picks the freshest snapshot. */
function emit(): void {
  const list = Array.from(snapshots.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const listener of listeners) {
    try { listener(list); } catch { /* a broken listener never breaks drafting */ }
  }
}

/** Publish (or replace) a packet snapshot. A plain object swap — the owners
 *  keep all real state; repeated publishes update the existing entry. */
export function publishPacketActivity(snapshot: Omit<PacketActivitySnapshot, 'updatedAt'>): void {
  snapshots.set(snapshot.id, { ...snapshot, updatedAt: Date.now() });
  emit();
}

/** Clear one snapshot (owner unmounted / packet retired). */
export function clearPacketActivity(id: string): void {
  if (!snapshots.delete(id)) return;
  emit();
}

/** Current snapshots, newest first. */
export function getPacketActivities(): PacketActivitySnapshot[] {
  return Array.from(snapshots.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function subscribePacketActivities(listener: (list: PacketActivitySnapshot[]) => void): () => void {
  listeners.add(listener);
  listener(getPacketActivities());
  return () => { listeners.delete(listener); };
}

/** Test/reset helper — clears every snapshot without touching any owner. */
export function resetPacketActivities(): void {
  snapshots.clear();
  emit();
}

/** Aggregate honest counts from a manifest. Only real statuses count:
 *  'ready' | 'opened' | 'generated' | 'approved' | 'awaiting_review' → ready;
 *  'drafting' | 'generating' → drafting; 'queued' | 'opening' → queued;
 *  'error' | 'failed' → failed. Everything else waits (pending). */
export function packetCounts(documents: PacketActivitySnapshot['documents']): PacketActivitySnapshot['counts'] {
  const counts = { total: documents.length, ready: 0, drafting: 0, queued: 0, failed: 0 };
  for (const doc of documents) {
    const s = doc.status;
    if (s === 'ready' || s === 'opened' || s === 'generated' || s === 'approved' || s === 'awaiting_review') counts.ready += 1;
    else if (s === 'drafting' || s === 'generating' || s === 'in_progress') counts.drafting += 1;
    else if (s === 'queued' || s === 'opening') counts.queued += 1;
    else if (s === 'error' || s === 'failed') counts.failed += 1;
  }
  return counts;
}
