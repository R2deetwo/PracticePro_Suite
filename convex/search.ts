import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { loadVisibility, filterByMatter, filterByMatterRefs } from "./matterVisibility";

/**
 * UNIFIED SERVER-SIDE SEARCH — Phase 4 (Performance & Database)
 * ─────────────────────────────────────────────────────────────────────────────
 * Replaces the client-side Fuse.js search in FullScreenSearch, which loaded
 * ALL matters/contacts/documents/tasks into browser memory and rebuilt the
 * index on every data change. This query uses Convex searchIndexes
 * (matters.search_title / search_suit, contacts.search_name,
 * documents.search_title, tasks.search_title, properties.search_address)
 * and returns a slim projection per category, firm-scoped via the caller's
 * authenticated firm.
 *
 * Search indexes rank by relevance; the firmId filter is applied
 * server-side after the search. Each category is capped (default 10) so
 * the payload stays small regardless of firm size.
 *
 * K-1 (KOMPLETE unified-product integrity):
 *   - PROPERTIES are searchable (by address) — but ONLY for firms whose
 *     product is property-capable (Atrium / unified-Komplete). The
 *     product-scope rule is enforced SERVER-SIDE from the firm record,
 *     never from caller input, so a Vega-only firm cannot surface property
 *     rows by manipulating the request. Mobile and desktop search now
 *     cover the same categories.
 *   - Cross-firm isolation is absolute: firmId comes from the caller's
 *     verified session (requireFirmUser), and every category filters on it.
 *   - The `properties` key is ALWAYS present in the result (an empty array
 *     for legal-only firms) so clients can rely on a stable shape.
 */

const MIN_TERM_LENGTH = 2;

/** Server-side product-capability check — mirrors the frontend
 *  entitlements rule (property surfaces need a property-capable product).
 *  Accepted spellings: the backend validators write 'legal' | 'property' |
 *  'unified' | 'vega' | 'atrium' | 'komplete' (fixProductMode's valid list)
 *  and legacy rows may store 'sentry'. */
function isPropertyCapableProduct(product?: string | null): boolean {
  const p = String(product || "").toLowerCase().trim();
  return p === "property" || p === "atrium" || p === "unified" || p === "komplete" || p === "sentry";
}

/** D4.4 (owner decision 2026-12-18, doc 04 §4.1 action 4): NOTES are a
 *  legal-side surface (Research workspace) — the search category is
 *  server-gated to legal-capable firms from the FIRM RECORD, mirroring the
 *  property gate above. Atrium-only firms never search notes (their
 *  Research workspace does not exist); Vega and unified firms do. */
function isLegalCapableProduct(product?: string | null): boolean {
  const p = String(product || "").toLowerCase().trim();
  return p === "legal" || p === "vega" || p === "unified" || p === "komplete" || p === "sentry";
}

/** Resolve the firm record for a firmId (custom id first, Convex id
 *  fallback — the same pattern as convex/estateCommunity.ts). */
async function resolveFirm(ctx: any, firmId: string): Promise<any | null> {
  let firm: any = await ctx.db
    .query("firms")
    .filter((q: any) => q.eq(q.field("id"), firmId))
    .first();
  if (!firm) {
    try { firm = await ctx.db.get(firmId as any); } catch { /* not a valid Convex id */ }
  }
  return firm || null;
}

export const searchAll = query({
  args: {
    userEmail: v.string(),
    sessionToken: v.optional(v.string()),
    query: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const firmId = auth.firmId;
    const term = args.query.trim();
    const perTypeLimit = Math.min(Math.max(args.limit ?? 10, 1), 25);

    // ROUND 1-A2 (private-matter visibility): search must not surface
    // private matters hidden from this caller — titles/suit numbers of
    // hidden matters never match, and matter-linked rows (documents,
    // tasks, contacts, properties) referencing hidden matters drop.
    const scope = await loadVisibility(ctx, auth.user, firmId);

    if (!firmId || term.length < MIN_TERM_LENGTH) {
      return { matters: [], contacts: [], documents: [], tasks: [], notes: [], properties: [] };
    }

    // K-1: product scoping is derived from the FIRM RECORD server-side.
    const firm = await resolveFirm(ctx, firmId);
    const propertySearchEnabled = isPropertyCapableProduct(firm?.product);
    // D4.4: notes search is legal-capable only (same server-side derivation).
    const notesSearchEnabled = isLegalCapableProduct(firm?.product);

    const [mattersByTitle, mattersBySuit, contacts, documents, tasks, rawNotes, properties] =
      await Promise.all([
        ctx.db
          .query("matters")
          .withSearchIndex("search_title", (q) => q.search("title", term))
          .filter((q) => q.eq(q.field("firmId"), firmId))
          .take(perTypeLimit),
        ctx.db
          .query("matters")
          .withSearchIndex("search_suit", (q) => q.search("suitNumber", term))
          .filter((q) => q.eq(q.field("firmId"), firmId))
          .take(perTypeLimit),
        ctx.db
          .query("contacts")
          .withSearchIndex("search_name", (q) => q.search("name", term))
          .filter((q) => q.eq(q.field("firmId"), firmId))
          .take(perTypeLimit),
        ctx.db
          .query("documents")
          .withSearchIndex("search_title", (q) => q.search("title", term))
          .filter((q) => q.eq(q.field("firmId"), firmId))
          .take(perTypeLimit),
        ctx.db
          .query("tasks")
          .withSearchIndex("search_title", (q) => q.search("title", term))
          .filter((q) => q.eq(q.field("firmId"), firmId))
          .take(perTypeLimit),
        // D4.4: notes search — only queried when the firm is legal-capable
        // (the promise still resolves so the destructuring shape stays
        // uniform). Scoping happens below: the parent notebook's privacy
        // scope decides visibility, exactly as the hydrated snapshot does.
        notesSearchEnabled
          ? ctx.db
              .query("notePages")
              .withSearchIndex("search_title", (q) => q.search("title", term))
              .filter((q) => q.eq(q.field("firmId"), firmId))
              .take(perTypeLimit * 2)
          : Promise.resolve([] as any[]),
        // K-1: property search — only queried when the firm is
        // property-capable (the promise still resolves so the destructuring
        // shape stays uniform).
        propertySearchEnabled
          ? ctx.db
              .query("properties")
              .withSearchIndex("search_address", (q) => q.search("address", term))
              .filter((q) => q.eq(q.field("firmId"), firmId))
              .take(perTypeLimit)
          : Promise.resolve([] as any[]),
      ]);

    // Merge the two matter searches (title + suitNumber), dedupe by _id
    // (A2: private matters the caller cannot see are dropped first —
    // they must not match by title or suit number).
    const matterMap = new Map<
      string,
      { id: string; title: string; suitNumber?: string }
    >();
    for (const m of [...mattersByTitle, ...mattersBySuit].filter((m: any) => scope.canSee(m))) {
      const id = String(m._id);
      if (!matterMap.has(id)) {
        matterMap.set(id, {
          id,
          title: m.title || "",
          suitNumber: m.suitNumber || undefined,
        });
      }
    }

    // D4.4: notes scoping — privacy is inherited from the parent notebook
    // (the same rule getFirmData applies to the hydrated snapshot):
    //   - pages whose parent notebook is scope:'private' are visible ONLY
    //     to the notebook owner;
    //   - matter-linked notes honour the private-matter visibility rules;
    //   - archived pages never surface.
    const visibleNotes = [] as any[];
    if (rawNotes.length > 0) {
      const notebookIds = new Set(
        rawNotes.map((n: any) => String(n.notebookId ?? "")).filter(Boolean)
      );
      const notebooks = notebookIds.size > 0
        ? await ctx.db
            .query("noteNotebooks")
            .filter((q: any) => q.eq(q.field("firmId"), firmId))
            .take(500)
        : [];
      const notebookById = new Map<string, any>(
        notebooks.map((nb: any) => [String(nb.id ?? nb._id), nb])
      );
      const callerId = String((auth.user as any)?._id ?? (auth.user as any)?.id ?? "");
      for (const n of rawNotes) {
        if (n.archivedAt) continue;
        const parent = notebookById.get(String(n.notebookId ?? ""));
        if (parent && parent.scope === "private" && String(parent.userId ?? "") !== callerId) continue;
        if (!filterByMatter([n], scope, (row: any) => row.matterId).length) continue;
        visibleNotes.push(n);
        if (visibleNotes.length >= perTypeLimit) break;
      }
    }

    return {
      matters: Array.from(matterMap.values()).slice(0, perTypeLimit),
      // A2: matter-linked rows referencing hidden private matters drop —
      // either id convention (canonical matterId / legacy matter snapshot).
      contacts: filterByMatterRefs(contacts, scope, (c: any) => [...(Array.isArray(c.matterIds) ? c.matterIds : []), c.matterId]).map((c) => ({
        id: String(c._id),
        name: c.name || "",
        email: c.email || undefined,
      })),
      documents: filterByMatter(documents, scope, (d: any) => d.matterId || (d.matter ? (typeof d.matter === "object" ? d.matter.id : d.matter) : null)).map((d) => ({
        id: String(d._id),
        title: d.title || "",
      })),
      tasks: filterByMatter(tasks, scope, (t: any) => t.matterId).map((t) => ({
        id: String(t._id),
        title: t.title || "",
      })),
      notes: visibleNotes.map((n: any) => ({
        id: String(n._id),
        title: n.title || "Untitled note",
        updatedAt: n.updatedAt || undefined,
      })),
      properties: filterByMatter(properties, scope, (p: any) => p.matterId).map((p) => ({
        id: String(p._id),
        address: p.address || "",
        status: p.status || undefined,
      })),
    };
  },
});
