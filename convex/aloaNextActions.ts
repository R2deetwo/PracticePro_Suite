/**
 * convex/aloaNextActions.ts — PHASE 3: feature results flow back to the matter.
 *
 * Before this module a saved bundle, a recorded outcome or a completed Vox
 * synthesis simply vanished from the conversation: the handoff carried data INTO
 * a mode and nothing came BACK. This table holds what a feature just produced
 * on a matter, and `NextActionsStrip` renders up to four follow-ups for it.
 *
 * Security, on every function:
 *   • identity is resolved from the session caller (requireStaffCaller first,
 *     before any ctx.db read) — never from a client-supplied id;
 *   • the matter must belong to the caller's firm AND be visible to them
 *     (the private-matter helper) — a same-firm caller can still be barred;
 *   • the artifact row is loaded server-side and must reference THIS matter;
 *     its display title comes from the row, never from the client;
 *   • actions are clamped to 4 and labels to 60 chars, and `kind` must be one
 *     of the six known kinds.
 *
 * `recordFeatureResult` upserts on (firmId, artifactId) so a producer's retry
 * can never duplicate a result.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { loadVisibility } from "./matterVisibility";

/** The six action kinds the strip can render. Anything else is rejected. */
const ACTION_KINDS = new Set([
    "start_ask", "create_tasks", "create_event", "open_matter", "open_bundle", "open_schedule",
]);
const MAX_ACTIONS = 4;
const MAX_LABEL = 60;

/** The artifact tables a feature result may point at, and their matter field. */
const ARTIFACT_TABLES: Record<string, string> = {
    vox_session: "voxSessions",
    proceeding: "proceedings",
    bundle: "procedural_bundles",
    matter: "matters",
};

/**
 * Resolve an artifact row and require that it belongs to the caller's firm and
 * references the given matter. Returns the row (for its title) or throws.
 */
async function requireArtifactForMatter(
    ctx: any,
    caller: any,
    artifactType: string,
    artifactId: string,
    matterId: string,
): Promise<{ title: string }> {
    const table = ARTIFACT_TABLES[String(artifactType || "")];
    if (!table) throw new Error(`Unknown artifact type "${artifactType}".`);
    const row: any = await ctx.db.get(artifactId as any);
    if (!row) throw new Error("Artifact not found.");
    if (String(row.firmId || "") !== String(caller.firmId || "")) {
        throw new Error("Artifact not found in your firm.");
    }
    if (String(row.matterId || "") !== String(matterId)) {
        throw new Error("Artifact belongs to a different matter.");
    }
    const title = String(row.title || "").trim().slice(0, 200)
        || (artifactType === "matter" ? "Matter" : artifactType.replace(/_/g, " "));
    return { title };
}

/** Clamp + validate the action list; anything malformed is dropped, never stored. */
function sanitizeActions(raw: any): Array<{ id: string; kind: string; label: string; payload?: any; status: string }> {
    if (!Array.isArray(raw)) return [];
    const out: Array<{ id: string; kind: string; label: string; payload?: any; status: string }> = [];
    for (const a of raw) {
        const kind = String(a?.kind || "");
        const label = String(a?.label || "").trim().slice(0, MAX_LABEL);
        const id = String(a?.id || "").trim();
        if (!kind || !label || !id) continue;
        if (!ACTION_KINDS.has(kind)) continue;
        out.push({ id, kind, label, ...(a?.payload ? { payload: a.payload } : {}), status: "open" });
        if (out.length >= MAX_ACTIONS) break;
    }
    return out;
}

/**
 * Record what a feature produced on a matter. `requireStaffCaller` runs before
 * any ctx.db read. The artifact title is taken from the artifact ROW.
 */
export const recordFeatureResult = mutation({
    args: {
        matterId: v.string(),
        source: v.string(),
        artifactType: v.string(),
        artifactId: v.string(),
        artifactTitle: v.optional(v.string()),
        actions: v.any(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });

        const matter: any = await ctx.db.get(args.matterId as any);
        if (!matter) throw new Error("Matter not found.");
        if (String(matter.firmId || "") !== String(caller.firmId || "")) {
            throw new Error("Matter not found in your firm.");
        }
        const scope = await loadVisibility(ctx, caller, String(caller.firmId));
        if (!scope.canSee(matter)) throw new Error("This matter is not available to you.");

        const { title } = await requireArtifactForMatter(ctx, caller, args.artifactType, args.artifactId, args.matterId);
        const actions = sanitizeActions(args.actions);
        if (actions.length === 0) throw new Error("No valid actions to record.");

        const existing = await ctx.db
            .query("aloaNextActions")
            .withIndex("by_artifact", (q: any) => q.eq("firmId", String(caller.firmId)).eq("artifactId", args.artifactId))
            .first();

        const now = Date.now();
        if (existing) {
            // Upsert: a retry reuses the row, so a result is never duplicated.
            await ctx.db.patch(existing._id as any, {
                source: String(args.source || existing.source),
                matterId: args.matterId,
                artifactType: args.artifactType,
                artifactTitle: title,
                actions,
                userId: String(caller._id),
                updatedAt: now,
            });
            return { id: existing._id as string, updated: true };
        }

        const id = await ctx.db.insert("aloaNextActions", {
            firmId: String(caller.firmId),
            userId: String(caller._id),
            matterId: args.matterId,
            source: String(args.source || ""),
            artifactType: String(args.artifactType),
            artifactId: String(args.artifactId),
            artifactTitle: title,
            actions,
            createdAt: now,
            updatedAt: now,
        });
        return { id: id as string, updated: false };
    },
});

/** How long a feature result stays actionable. */
const OPEN_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_OPEN_RESULTS = 5;

/** The caller's own open results for one matter, newest first. */
export const getOpenNextActions = query({
    args: { matterId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
    handler: async (ctx, args) => {
        const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
        const rows = await ctx.db
            .query("aloaNextActions")
            .withIndex("by_user_matter", (q: any) => q.eq("userId", String(caller._id)).eq("matterId", args.matterId))
            .order("desc")
            .take(MAX_OPEN_RESULTS * 4);
        const cutoff = Date.now() - OPEN_WINDOW_MS;
        return rows
            .filter((r: any) => Number(r.createdAt) >= cutoff)
            .filter((r: any) => (r.actions || []).some((a: any) => a.status === "open"))
            .slice(0, MAX_OPEN_RESULTS);
    },
});

/** Allowed transitions: an action can only be closed, never reopened. */
const TRANSITIONS: Record<string, string[]> = { open: ["done", "dismissed"] };

export const setNextActionStatus = mutation({
    args: {
        id: v.string(),
        actionId: v.string(),
        status: v.string(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
        const row: any = await ctx.db.get(args.id as any);
        if (!row) throw new Error("Next-action row not found.");
        // Ownership by session: only the user whose result it is may close it.
        if (String(row.userId) !== String(caller._id)) {
            throw new Error("This next-action row is not yours.");
        }
        if (String(row.firmId || "") !== String(caller.firmId || "")) {
            throw new Error("This next-action row is not in your firm.");
        }

        const actions: any[] = Array.isArray(row.actions) ? row.actions : [];
        const target = actions.find((a: any) => String(a?.id) === String(args.actionId));
        if (!target) throw new Error("Next action not found.");

        const from = String(target.status);
        const allowed = TRANSITIONS[from] || [];
        if (!allowed.includes(String(args.status))) {
            throw new Error(`Illegal transition ${from} -> ${args.status}.`);
        }
        const next = actions.map((a: any) =>
            String(a?.id) === String(args.actionId) ? { ...a, status: String(args.status) } : a,
        );
        await ctx.db.patch(row._id as any, { actions: next, updatedAt: Date.now() });
        return { id: args.id, actionId: args.actionId, status: args.status };
    },
});
