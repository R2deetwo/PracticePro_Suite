/**
 * leadConversion — the Lead → Matter pipeline the UI always pretended
 * existed (Workflow Intelligence & Orchestration, 2026-12-17).
 *
 * THE GAP THIS CLOSES (audit C §4): converting a lead was client-side copy
 * work — useMatters.handleActivateLead created a contact, created a matter,
 * then DELETED the lead row. Three consequences:
 *   1. `leads.convertedMatterId` (schema) had ZERO writers — no audit chain
 *      from intake to matter ever existed;
 *   2. the conversion was 3 sequential client round-trips — a failure
 *      halfway left a contact without a matter (or vice versa);
 *   3. the contact was created blind — an existing client with the same
 *      email was duplicated instead of reused.
 *
 * This module makes conversion ONE atomic, firm-scoped mutation:
 *   - reuse the existing contact with the same normalized email (the same
 *     identity rule contactIntegrity/myFunctions enforce for every other
 *     contact write) or create exactly one new Client contact;
 *   - create the matter with the caller-provided details, validated through
 *     the shared matterLifecycle fences (status machine + stage shape);
 *   - mark the lead Converted (never deleted) and stamp convertedMatterId;
 *   - emit BOTH workflow events (lead_converted + matter_created) through
 *     the backbone so Automation Studio rules and blueprint kickoff
 *     orchestration treat a converted lead exactly like a hand-created
 *     matter.
 */

import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { validateMatterStage, insertFirmActivity, appendStageHistory } from "./matterLifecycle";
import { normalizeLitigationPartiesLenient } from "./litigationPartyContract";
import { dispatchWorkflowEvent } from "./workflowEvents";

function newUuid(): string {
  // Same provenance bar as the portal security helpers: crypto.randomUUID,
  // never Math.random (predictable PRNG).
  return crypto.randomUUID();
}

function normalizeEmail(v: unknown): string {
  return String(v ?? "").trim().toLowerCase();
}

export const convertLeadToMatter = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    leadId: v.string(),
    /** Matter form payload — the same shape the client already assembled. */
    matterData: v.any(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const firmId = auth.firmId;
    const nowIso = new Date().toISOString();

    // ── 1. Load the lead (dual id convention, firm-scoped) ─────────────
    let lead: any = null;
    try {
      const direct = await ctx.db.get(args.leadId as any) as any;
      if (direct && String(direct.firmId || "") === firmId) lead = direct;
    } catch {
      lead = null;
    }
    if (!lead) {
      const firmLeads: any[] = await ctx.db
        .query("leads")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(2000);
      lead =
        firmLeads.find((l) => String(l.id || "") === String(args.leadId)) ||
        firmLeads.find((l) => String(l._id) === String(args.leadId)) ||
        null;
    }
    if (!lead) throw new Error("Lead not found.");
    if (lead.convertedMatterId) {
      throw new Error("This lead has already been converted to a matter.");
    }

    // ── 2. Resolve or create the client contact (email identity rule) ──
    const leadEmail = normalizeEmail(lead.email);
    let contact: any = null;
    if (leadEmail) {
      const firmContacts: any[] = await ctx.db
        .query("contacts")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(2000);
      contact = firmContacts.find((c) => {
        if (String(c.mergedIntoId || "") || c.isArchived === true) return false; // tombstones are not identities
        return normalizeEmail(c.email) === leadEmail;
      }) || null;
    }
    let contactCreated = false;
    const contactId = contact ? String(contact.id || contact._id) : newUuid();
    if (!contact) {
      await ctx.db.insert("contacts", {
        firmId,
        id: contactId,
        name: String(lead.name || "").trim() || "New Client",
        email: leadEmail || null,
        phone: String(lead.phone || "").trim() || null,
        category: "Client",
        contactType: "Individual",
        createdAt: nowIso,
        updatedAt: nowIso,
      } as any);
      contactCreated = true;
    }

    // ── 3. Create the matter through the shared fences ─────────────────
    const matterData: any = { ...(args.matterData || {}) };
    const matterCustomId = String(matterData.id || "") || newUuid();
    const stage = matterData.stage ? validateMatterStage(matterData.stage) : { ok: true as const, stage: "" };
    if (!stage.ok) throw new Error(stage.error);

    // The client payload carries UI-only keys that must not reach the row.
    delete matterData.id; // re-stamped below (client id honoured when provided)
    // Parties parity with the createItem fence: the lenient normalizer is
    // what the restore path uses for old payloads — junk is coerced or
    // dropped-and-counted, never invented, and a conversion is never
    // blocked by the age of its intake data.
    if (Array.isArray(matterData.parties)) {
      const lenient = normalizeLitigationPartiesLenient(matterData.parties);
      matterData.parties = lenient.parties;
    }
    const matterRow: Record<string, unknown> = {
      ...matterData,
      firmId,
      id: matterCustomId,
      clientId: contactId,
      status: "Active",
      createdAt: nowIso,
      updatedAt: nowIso,
      ...(stage.ok && stage.stage ? { stage: stage.stage } : {}),
    };
    const matterDocId = await ctx.db.insert("matters", matterRow as any);

    if (stage.ok && stage.stage) {
      await appendStageHistory(ctx, {
        firmId,
        matterId: matterCustomId,
        matterTitle: String(matterRow.title || ""),
        fromStage: null,
        toStage: stage.stage,
        changedById: String(auth.user._id),
        changedByName: auth.user.name || "",
        source: "created",
      });
    }
    await insertFirmActivity(ctx, {
      firmId,
      userId: String(auth.user._id),
      userName: auth.user.name || "",
      action: contactCreated
        ? "Matter created (lead conversion — new client contact)"
        : "Matter created (lead conversion — existing client reused)",
      targetType: "Matter",
      targetId: matterCustomId,
      targetName: String(matterRow.title || ""),
      matterId: matterCustomId,
      metadata: { leadId: String(lead.id || lead._id), contactId, contactCreated },
    });

    // ── 4. Mark the lead Converted (NEVER deleted — the audit chain) ───
    await ctx.db.patch(lead._id, {
      convertedMatterId: matterCustomId,
      status: "Converted",
      updatedAt: nowIso,
    });

    // Link the contact to the matter (the contacts.matterIds convention).
    if (contact && Array.isArray(contact.matterIds) && !contact.matterIds.includes(matterCustomId)) {
      await ctx.db.patch(contact._id, {
        matterIds: [...contact.matterIds, matterCustomId],
        updatedAt: nowIso,
      });
    }

    // ── 5. Emit the lifecycle events through the backbone ──────────────
    // matter_created first (blueprint kickoff + rules parity with a
    // hand-created matter), then lead_converted (intake analytics).
    try {
      await dispatchWorkflowEvent(ctx, {
        firmId,
        type: "matter_created",
        entityType: "matter",
        entityId: matterCustomId,
        title: String(matterRow.title || ""),
        detail: "Matter created via lead conversion",
        meta: { leadId: String(lead.id || lead._id), contactId, contactCreated },
        actorId: String(auth.user._id),
        actorName: auth.user.name || null,
        ruleEvent: {
          triggerType: "matter_created",
          value: "any",
          entityId: matterCustomId,
          matter: {
            id: matterCustomId,
            title: String(matterRow.title || "") || null,
            type: (matterRow.type as string) || null,
            stage: (matterRow.stage as string) || null,
            clientId: contactId,
            assignedUsers: Array.isArray(matterRow.assignedUsers) ? (matterRow.assignedUsers as string[]) : [],
          },
        },
      });
    } catch (evtErr: any) {
      console.warn("[leadConversion] matter_created dispatch failed (non-blocking):", evtErr?.message);
    }
    try {
      await dispatchWorkflowEvent(ctx, {
        firmId,
        type: "lead_converted",
        entityType: "lead",
        entityId: String(lead.id || lead._id),
        title: String(lead.name || ""),
        detail: "Lead converted to matter",
        meta: { matterId: matterCustomId, contactId, contactCreated },
        actorId: String(auth.user._id),
        actorName: auth.user.name || null,
        ruleEvent: {
          triggerType: "lead_converted",
          value: "any",
          entityId: String(lead.id || lead._id),
          lead: { name: String(lead.name || "") || null, email: leadEmail || null },
          matter: {
            id: matterCustomId,
            title: String(matterRow.title || "") || null,
            type: (matterRow.type as string) || null,
            stage: (matterRow.stage as string) || null,
            clientId: contactId,
            assignedUsers: Array.isArray(matterRow.assignedUsers) ? (matterRow.assignedUsers as string[]) : [],
          },
        },
      });
    } catch (evtErr: any) {
      console.warn("[leadConversion] lead_converted dispatch failed (non-blocking):", evtErr?.message);
    }

    return { success: true, matterId: matterCustomId, contactId, contactCreated, leadId: String(lead.id || lead._id) };
  },
});
