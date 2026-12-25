/**
 * practiceNotes.ts — the Notebook → Section → Page hierarchy for the
 * dedicated Practice Notes workspace (Research → Practice Notes).
 *
 * WHY THIS EXISTS (2026-12-17): the legacy notes model was Notebook → Page
 * only. The Practice Notes rebuild introduces noteSections as the middle
 * layer. Everything here is ADDITIVE:
 *   - Existing notePages rows keep working untouched (sectionId null until
 *     ensured into a default "General" section).
 *   - Legacy consumers (matter notes tab, ALOA saved notes, save-to-note,
 *     endorsements) read/write notebookId/parentId/matterId/propertyId and
 *     never need to know sections exist.
 *
 * MIGRATION STRATEGY — lazy, idempotent, per-notebook:
 *   ensureNotebookSections(notebookId) creates the default section and
 *   assigns ALL of the notebook's unsectioned top-level pages to it, in one
 *   bounded pass. It is safe to call on every workspace open: re-runs find
 *   existing sections and no-op. There is no destructive step and no
 *   separate "migration run" that an operator must remember.
 *
 * IDENTITY: every mutation resolves the caller from the verified bearer
 * session (requireFirmUser) and re-derives firmId server-side — a caller
 * may never assert another firm's ids (audit-identity R16). Every page/
 * section/notebook write asserts same-firm before touching a row.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";

const MAX_SECTIONS_PER_NOTEBOOK = 100;
const MAX_PAGES_PER_ENSURE_PASS = 500;

/**
 * Resolve a notebook document from EITHER its Convex _id (the common case —
 * DataProvider hydrates nb.id = _id for rows without a custom id field) or
 * the legacy client UUID stored in the undocumented `id` field (schema runs
 * with schemaValidation: false, so generic createItem rows may carry it).
 * Same-firm check happens AFTER resolution — never before.
 */
async function assertNotebookInFirm(ctx: any, notebookId: string, firmId: string) {
    let nb: any = null;
    try {
        nb = await ctx.db.get(notebookId as any);
    } catch {
        nb = null; // client UUID, not a Convex id
    }
    if (!nb) {
        const sample = await ctx.db.query("noteNotebooks").take(1000);
        nb = sample.find((n: any) => String(n.id ?? "") === String(notebookId)) || null;
    }
    if (!nb || String(nb.firmId ?? "") !== String(firmId)) {
        throw new Error("Notebook not found in your firm.");
    }
    return nb;
}

/** Same dual-id resolution for sections (defensive — sections are always
 *  created here with the Convex _id as their client id). */
async function resolveSection(ctx: any, sectionId: string) {
    try {
        const doc = await ctx.db.get(sectionId as any);
        if (doc) return doc;
    } catch {
        // fall through to the field scan
    }
    const sample = await ctx.db.query("noteSections").take(1000);
    return sample.find((s: any) => String(s.id ?? "") === String(sectionId)) || null;
}

/** Same dual-id resolution for pages (legacy pages carry a client UUID in
 *  the undocumented `id` field via the generic createItem path). */
async function resolvePage(ctx: any, pageId: string) {
    try {
        const doc = await ctx.db.get(pageId as any);
        if (doc) return doc;
    } catch {
        // fall through to the field scan
    }
    const sample = await ctx.db.query("notePages").take(2000);
    return sample.find((p: any) => String(p.id ?? "") === String(pageId)) || null;
}

export const getNotebookSections = query({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        firmId: v.string(),
        notebookId: v.string(),
    },
    handler: async (ctx, args) => {
        const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
            throw new Error("Forbidden: cross-firm section read.");
        }
        await assertNotebookInFirm(ctx, args.notebookId, String(args.firmId));
        const sections = await ctx.db
            .query("noteSections")
            .withIndex("by_notebook", (q: any) => q.eq("notebookId", args.notebookId))
            .collect();
        return sections
            .filter((s: any) => !s.archivedAt && String(s.firmId ?? "") === String(args.firmId))
            .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0) || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
    },
});

/**
 * THE IDEMPOTENT MIGRATION. Returns the notebook's sections after ensuring:
 *   1. If the notebook already has sections → return them (no-op).
 *   2. Otherwise create a default "General" section and assign the
 *      notebook's unsectioned pages to it (preserving their `order`).
 * Also self-heals partial states (e.g. sections exist but some pages still
 * null-sectioned) by sweeping unsectioned pages into the FIRST section.
 * Bounded: at most MAX_PAGES_PER_ENSURE_PASS pages are re-assigned per call
 * so a huge legacy notebook cannot blow a single transaction.
 */
export const ensureNotebookSections = mutation({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        firmId: v.string(),
        notebookId: v.string(),
    },
    handler: async (ctx, args) => {
        const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
            throw new Error("Forbidden: cross-firm ensure.");
        }
        const firmId = String(args.firmId);
        const nb = await assertNotebookInFirm(ctx, args.notebookId, firmId);

        let sections = await ctx.db
            .query("noteSections")
            .withIndex("by_notebook", (q: any) => q.eq("notebookId", args.notebookId))
            .collect();
        sections = sections.filter((s: any) => String(s.firmId ?? "") === firmId);

        const now = new Date().toISOString();
        if (sections.length === 0) {
            // No custom `id` field on sections — the Convex _id IS the client
            // id (mapped in the returns below), so every sectionId reference
            // on a page is a stable Convex document id.
            const sectionId = await ctx.db.insert("noteSections", {
                firmId,
                notebookId: args.notebookId,
                name: "General",
                color: nb.color ?? "blue",
                order: 0,
                scope: nb.scope ?? "firm",
                userId: String(auth.user?._id ?? auth.user?.id ?? ""),
                createdAt: now,
                updatedAt: now,
            });
            sections = [(await ctx.db.get(sectionId)) as any];
        }
        sections.sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));
        const firstSectionId = String(sections[0]._id);

        // Sweep unsectioned top-level pages into the first section.
        const pages = await ctx.db
            .query("notePages")
            .withIndex("by_notebook", (q: any) => q.eq("notebookId", args.notebookId))
            .collect();
        let assigned = 0;
        for (const p of pages as any[]) {
            if (assigned >= MAX_PAGES_PER_ENSURE_PASS) break;
            if (String(p.firmId ?? "") !== firmId) continue;
            if (p.sectionId) continue;
            await ctx.db.patch(p._id, { sectionId: firstSectionId, updatedAt: now });
            assigned++;
        }

        return {
            sections: sections.map((s: any) => ({
                ...s,
                id: s.id ?? s._id,
            })),
            assigned,
        };
    },
});

export const createNoteSection = mutation({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        firmId: v.string(),
        notebookId: v.string(),
        name: v.string(),
        color: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
            throw new Error("Forbidden: cross-firm section create.");
        }
        const firmId = String(args.firmId);
        await assertNotebookInFirm(ctx, args.notebookId, firmId);
        const name = args.name.trim().slice(0, 120);
        if (!name) throw new Error("Section name is required.");

        const existing = (await ctx.db
            .query("noteSections")
            .withIndex("by_notebook", (q: any) => q.eq("notebookId", args.notebookId))
            .collect()).filter((s: any) => String(s.firmId ?? "") === firmId && !s.archivedAt);
        if (existing.length >= MAX_SECTIONS_PER_NOTEBOOK) {
            throw new Error(`A notebook can hold at most ${MAX_SECTIONS_PER_NOTEBOOK} sections.`);
        }
        const maxOrder = existing.reduce((m: number, s: any) => Math.max(m, Number(s.order ?? 0)), -1);

        const now = new Date().toISOString();
        const sectionId = await ctx.db.insert("noteSections", {
            firmId,
            notebookId: args.notebookId,
            name,
            color: args.color ?? "blue",
            order: maxOrder + 1,
            scope: "firm",
            userId: String(auth.user?._id ?? auth.user?.id ?? ""),
            createdAt: now,
            updatedAt: now,
        });
        const created: any = await ctx.db.get(sectionId);
        return { ...created, id: String(created._id) };
    },
});

export const updateNoteSection = mutation({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        sectionId: v.string(),
        name: v.optional(v.string()),
        color: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        const section: any = await resolveSection(ctx, args.sectionId);
        if (!section) throw new Error("Section not found.");
        if (!auth.firmId || String(auth.firmId) !== String(section.firmId ?? "")) {
            throw new Error("Forbidden: cross-firm section update.");
        }
        const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
        if (args.name !== undefined) {
            const name = args.name.trim().slice(0, 120);
            if (!name) throw new Error("Section name is required.");
            patch.name = name;
        }
        if (args.color !== undefined) patch.color = args.color;
        await ctx.db.patch(section._id, patch);
        const updated: any = await ctx.db.get(section._id);
        return { ...updated, id: String(updated._id) };
    },
});

export const reorderNoteSections = mutation({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        orderedSectionIds: v.array(v.string()),
    },
    handler: async (ctx, args) => {
        const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        const now = new Date().toISOString();
        for (let i = 0; i < args.orderedSectionIds.length; i++) {
            const section: any = await resolveSection(ctx, args.orderedSectionIds[i]);
            if (!section) continue;
            if (!auth.firmId || String(auth.firmId) !== String(section.firmId ?? "")) {
                throw new Error("Forbidden: cross-firm section reorder.");
            }
            await ctx.db.patch(section._id, { order: i, updatedAt: now });
        }
        return { ok: true };
    },
});

/**
 * Delete a section WITHOUT orphaning its pages: every page in the section
 * moves to the first surviving sibling (created if none), preserving each
 * page's own `order` and content. Sub-pages follow their parent page.
 */
export const deleteNoteSection = mutation({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        sectionId: v.string(),
    },
    handler: async (ctx, args) => {
        const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        const section: any = await resolveSection(ctx, args.sectionId);
        if (!section) throw new Error("Section not found.");
        if (!auth.firmId || String(auth.firmId) !== String(section.firmId ?? "")) {
            throw new Error("Forbidden: cross-firm section delete.");
        }
        const firmId = String(auth.firmId);
        const now = new Date().toISOString();

        const siblings = (await ctx.db
            .query("noteSections")
            .withIndex("by_notebook", (q: any) => q.eq("notebookId", section.notebookId))
            .collect()).filter((s: any) =>
                String(s.firmId ?? "") === firmId &&
                !s.archivedAt &&
                String(s._id) !== String(section._id)
            );
        siblings.sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));

        let targetSectionId: string;
        if (siblings.length > 0) {
            targetSectionId = String(siblings[0]._id);
        } else {
            targetSectionId = await ctx.db.insert("noteSections", {
                firmId,
                notebookId: section.notebookId,
                name: "General",
                color: section.color ?? "blue",
                order: 0,
                scope: section.scope ?? "firm",
                userId: String(auth.user?._id ?? auth.user?.id ?? ""),
                createdAt: now,
                updatedAt: now,
            });
        }

        const pages = await ctx.db
            .query("notePages")
            .withIndex("by_section", (q: any) => q.eq("sectionId", args.sectionId))
            .collect();
        for (const p of pages as any[]) {
            if (String(p.firmId ?? "") !== firmId) continue;
            await ctx.db.patch(p._id, { sectionId: targetSectionId, updatedAt: now });
        }
        await ctx.db.delete(section._id);
        return { ok: true, movedPages: pages.length, targetSectionId };
    },
});

/**
 * Persistent page organisation: move/reorder pages across sections and
 * parents (including between notebooks) in one validated pass. Every
 * target must belong to the caller's firm — no rogue cross-tenant writes.
 */
export const reorderNotePages = mutation({
    args: {
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        updates: v.array(v.object({
            pageId: v.string(),
            sectionId: v.optional(v.string()),
            notebookId: v.optional(v.string()),
            parentId: v.optional(v.union(v.string(), v.null())),
            order: v.number(),
        })),
    },
    handler: async (ctx, args) => {
        const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
        const firmId = String(auth.firmId ?? "");
        const now = new Date().toISOString();

        // Pre-validate every target section/notebook in the caller's firm.
        const sectionCache = new Map<string, boolean>();
        const assertSection = async (sectionId: string) => {
            if (sectionCache.has(sectionId)) {
                if (!sectionCache.get(sectionId)) throw new Error("Forbidden: cross-firm section target.");
                return;
            }
            const s: any = await resolveSection(ctx, sectionId);
            const ok = !!s && String(s.firmId ?? "") === firmId;
            sectionCache.set(sectionId, ok);
            if (!ok) throw new Error("Forbidden: cross-firm section target.");
        };
        const notebookCache = new Map<string, boolean>();
        const assertNotebook = async (notebookId: string) => {
            if (notebookCache.has(notebookId)) {
                if (!notebookCache.get(notebookId)) throw new Error("Forbidden: cross-firm notebook target.");
                return;
            }
            let ok = false;
            try {
                // Same-firm assertion WITHOUT throwing for foreign notebooks —
                // a silent "not found" keeps the move atomic and avoids
                // leaking whether the id exists in another firm.
                const nb = await assertNotebookInFirm(ctx, notebookId, firmId);
                ok = !!nb;
            } catch {
                ok = false;
            }
            notebookCache.set(notebookId, ok);
            if (!ok) throw new Error("Forbidden: cross-firm notebook target.");
        };

        let moved = 0;
        for (const u of args.updates) {
            const page: any = await resolvePage(ctx, u.pageId);
            if (!page) continue;
            if (String(page.firmId ?? "") !== firmId) {
                throw new Error("Forbidden: cross-firm page move.");
            }
            const patch: Record<string, unknown> = { order: u.order, updatedAt: now };
            if (u.sectionId !== undefined) {
                await assertSection(u.sectionId);
                patch.sectionId = u.sectionId;
            }
            if (u.notebookId !== undefined) {
                await assertNotebook(u.notebookId);
                patch.notebookId = u.notebookId;
                // Moving to another notebook clears the section (the target
                // notebook's own ensure pass will assign a default section).
                if (u.sectionId === undefined) patch.sectionId = null;
            }
            if (u.parentId !== undefined) patch.parentId = u.parentId;
            await ctx.db.patch(page._id, patch);
            moved++;
        }
        return { ok: true, moved };
    },
});
