/**
 * workflowEvents — the Workflow Intelligence & Orchestration event backbone
 * (2026-12-17).
 *
 * WHAT THIS MODULE IS (and deliberately is NOT)
 * ---------------------------------------------
 * PracticePro already had real orchestration machinery: the Automation
 * Studio rule engine (convex/automationRules.ts — firm-authored event/time
 * rules), the Atrium automation engine (convex/automationEngine.ts — rent /
 * service-charge / lease ladders), the proactive intelligence scans
 * (convex/proactive.ts) and the matter lifecycle (convex/matterLifecycle.ts).
 * What it did NOT have is a single place where a lifecycle transition is
 * RECORDED and FANNED OUT — every consumer had to be wired by hand at each
 * mutation site, and several sites (close/archive/restore, task completion,
 * proceedings-created events, tenancy transitions) were never wired at all.
 *
 * This module is the connective tissue, NOT a second engine:
 *   1. recordWorkflowEvent      — appends one row to `workflow_events`
 *                                 (the execution-history ledger) inside the
 *                                 SAME transaction as the mutation that
 *                                 caused it. Deduplicated per day so a
 *                                 retried mutation cannot double-record.
 *   2. dispatchWorkflowEvent    — record + fan out to the EXISTING
 *                                 consumers: automationRules
 *                                 .dispatchRulesForEvent (firm-authored
 *                                 rules) and matterOrchestration
 *                                 (stage-entry / kickoff task generation
 *                                 from the firm's own workflow blueprint).
 *                                 Every leg is try/catch-isolated: an
 *                                 orchestration failure can NEVER fail the
 *                                 user's save (the contract every existing
 *                                 hook already honours).
 *   3. getWorkflowEvents        — staff-gated execution-history read used by
 *                                 the Automation Studio timeline and the
 *                                 ALOA/ARIA workflow-context tool.
 *
 * DETERMINISM BOUNDARY (owner brief): everything in this module is
 * deterministic — event recording, ledger dedup, rule dispatch and task
 * generation from the firm's own stored blueprint. No AI model decides
 * whether a stage advances, what a deadline is, or what a financial
 * obligation is. AI (ALOA/ARIA) only ever READS this ledger as context and
 * PROPOSES; humans and deterministic rules act.
 *
 * EVENT → RULE-TRIGGER MAP: an orchestration event maps to at most one
 * Automation Studio trigger. Events without a rule trigger (e.g.
 * tenancy_* before any firm rule uses them) are still RECORDED — the
 * ledger is the product; rule wiring is additive per trigger.
 */

import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { dispatchRulesForEvent, TASK_OPEN_STATUSES } from "./automationRules";
import { runKickoffOrchestration, runStageEntryOrchestration } from "./matterOrchestration";

/**
 * The rule-engine snapshot an emission site builds. Structurally identical
 * to automationRules.RuleEventContext but with a widened `triggerType`:
 * the event catalog may emit a trigger BEFORE the rule engine registers it
 * (the engine's isExecutableTrigger gate then simply no-ops until the
 * trigger ships). Keeps the backbone and the engine independently shippable.
 */
export interface WorkflowRuleEvent {
  triggerType: string;
  value?: string | null;
  entityId: string;
  matter?: {
    id?: string | null;
    title?: string | null;
    type?: string | null;
    stage?: string | null;
    clientId?: string | null;
    assignedUsers?: string[];
  } | null;
  lead?: { name?: string | null; email?: string | null; phone?: string | null } | null;
  event?: { title?: string | null; type?: string | null; matterId?: string | null } | null;
  document?: { title?: string | null; source?: string | null; matterId?: string | null; uploadedBy?: string | null } | null;
  invoice?: {
    invoiceNumber?: string | null;
    total?: number | null;
    dueDate?: string | null;
    matterId?: string | null;
    clientName?: string | null;
    clientEmail?: string | null;
  } | null;
  task?: { title?: string | null; priority?: string | null; dueDate?: string | null; matterId?: string | null } | null;
  tenancy?: {
    unitKey?: string | null;
    unitLabel?: string | null;
    tenantName?: string | null;
    endReason?: string | null;
    propertyName?: string | null;
  } | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. The event catalog (pure — exported for tests)
// ─────────────────────────────────────────────────────────────────────────────

/** Every lifecycle event the backbone records. */
export const WORKFLOW_EVENT_TYPES = [
  "matter_created",
  "matter_stage_change",
  "matter_closed",
  "matter_reopened",
  "matter_archived",
  "matter_restored",
  "task_completed",
  "lead_created",
  "lead_converted",
  "event_created",
  "document_uploaded",
  "invoice_issued",
  "tenancy_allocated",
  "tenancy_renewed",
  "tenancy_ended",
] as const;

export type WorkflowEventType = (typeof WORKFLOW_EVENT_TYPES)[number];

/** Entity types the ledger accepts (kept narrow on purpose). */
export const WORKFLOW_ENTITY_TYPES = [
  "matter",
  "task",
  "lead",
  "event",
  "document",
  "invoice",
  "tenancy",
] as const;

export type WorkflowEntityType = (typeof WORKFLOW_ENTITY_TYPES)[number];

/**
 * Orchestration event → Automation Studio trigger. One-to-one by design:
 * a rule author selects from RULE_TRIGGER_TYPES and the trigger semantics
 * live in ONE place (automationRules.ruleTriggerMatches). An event whose
 * trigger is null is recorded but dispatches no rules.
 */
export const EVENT_RULE_TRIGGER: Record<WorkflowEventType, string | null> = {
  matter_created: "matter_created",
  matter_stage_change: "matter_stage_change",
  matter_closed: "matter_closed",
  matter_reopened: "matter_reopened",
  matter_archived: null, // archival is an admin housekeeping act — no rules
  matter_restored: null,
  task_completed: "task_completed",
  lead_created: "lead_created",
  lead_converted: "lead_converted",
  event_created: "event_created",
  document_uploaded: "document_uploaded",
  invoice_issued: "invoice_issued",
  tenancy_allocated: "tenancy_allocated",
  tenancy_renewed: "tenancy_renewed",
  tenancy_ended: "tenancy_ended",
};

/**
 * Which orchestration events also drive stage/kickoff task generation from
 * the firm's workflow blueprint (convex/matterOrchestration.ts).
 */
export const EVENT_ORCHESTRATION = new Set<WorkflowEventType>([
  "matter_created",
  "matter_stage_change",
]);

/**
 * Day-keyed dedup: `firm|type|entityId|detail|YYYY-MM-DD`. A retried
 * mutation re-recording the same transition on the same day is a no-op; the
 * same transition on a later day (a matter genuinely reopened again next
 * week) records a new row — the ledger is a history, not a once-forever
 * lock. Rules keep their own once-per-rule-per-entity contract in
 * automation_dispatch_log; the two layers answer different questions.
 */
export function buildWorkflowEventDedupKey(
  firmId: string,
  type: string,
  entityId: string,
  detail: string | null | undefined,
  nowMs: number,
): string {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  return `${firmId}|${type}|${entityId}|${(detail || "").trim()}|${day}`;
}

export function isWorkflowEventType(t: string): t is WorkflowEventType {
  return (WORKFLOW_EVENT_TYPES as readonly string[]).includes(t);
}

export function isWorkflowEntityType(t: string): t is WorkflowEntityType {
  return (WORKFLOW_ENTITY_TYPES as readonly string[]).includes(t);
}

/**
 * Did this status write COMPLETE a task? True only on a real open→closed
 * transition (same open-status vocabulary as the rule engine's
 * TASK_OPEN_STATUSES — one definition, no drift). Re-saving "done" or a
 * reopen does not re-fire.
 */
export function isTaskCompletionEvent(
  priorStatus: string | null | undefined,
  newStatus: string | null | undefined,
): boolean {
  const norm = (v: string | null | undefined) => String(v || "").trim().toLowerCase();
  const before = norm(priorStatus);
  const after = norm(newStatus);
  if (!after || before === after) return false;
  return TASK_OPEN_STATUSES.has(before) && !TASK_OPEN_STATUSES.has(after);
}

/**
 * Emit the task_completed workflow event for a task whose status just
 * transitioned open→closed. Shared by updateTaskStatus, updateTask and the
 * generic updateItem('tasks') path so completion is recorded EXACTLY once
 * no matter which surface closed the task. Automation-created tasks are
 * deliberately skipped (the same self-loop guard the rule sweep applies to
 * task_overdue): a rule reacting to its own output must not be able to
 * chain tasks.
 */
export async function emitTaskCompletedIfClosed(
  ctx: any,
  args: { firmId: string; task: any; priorStatus?: string | null; newStatus?: string | null },
): Promise<void> {
  const task = args.task;
  if (!task) return;
  if (String(task.creatorId || "") === "automation") return;
  const prior = args.priorStatus ?? task.status ?? null;
  const next = args.newStatus ?? null;
  if (!isTaskCompletionEvent(prior, next)) return;
  const entityId = String(task.id || task._id || "");
  await dispatchWorkflowEvent(ctx, {
    firmId: args.firmId,
    type: "task_completed",
    entityType: "task",
    entityId,
    title: task.title || null,
    detail: `Status: ${String(prior || "?")} → ${String(next)}`,
    meta: { priorStatus: prior, newStatus: String(next) },
    ruleEvent: {
      triggerType: "task_completed",
      value: String(task.priority || "any"),
      entityId,
      task: {
        title: task.title || null,
        priority: task.priority || null,
        dueDate: task.dueDate || null,
        matterId: task.matterId || null,
      },
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Recording + dispatch (plain helpers — called inline by mutation hosts,
//    inside their own try/catch, so a failure can NEVER roll back the write)
// ─────────────────────────────────────────────────────────────────────────────

export interface WorkflowEventInput {
  firmId: string;
  type: WorkflowEventType;
  entityType: WorkflowEntityType;
  entityId: string;
  title?: string | null;
  detail?: string | null;
  meta?: Record<string, unknown> | null;
  actorId?: string | null;
  actorName?: string | null;
}

/** Append the execution-history row (same transaction, deduped per day). */
export async function recordWorkflowEvent(ctx: any, input: WorkflowEventInput): Promise<void> {
  if (!input.entityId) return; // nothing to anchor the event to
  const now = Date.now();
  const dedupKey = buildWorkflowEventDedupKey(
    input.firmId, input.type, input.entityId, input.detail, now,
  );
  const existing = await ctx.db
    .query("workflow_events")
    .withIndex("by_firm_dedup", (q: any) =>
      q.eq("firmId", input.firmId).eq("dedupKey", dedupKey))
    .first();
  if (existing) return;
  await ctx.db.insert("workflow_events", {
    firmId: input.firmId,
    type: input.type,
    entityType: input.entityType,
    entityId: input.entityId,
    ...(input.title ? { title: String(input.title).slice(0, 300) } : {}),
    ...(input.detail ? { detail: String(input.detail).slice(0, 300) } : {}),
    ...(input.meta ? { meta: input.meta } : {}),
    ...(input.actorId ? { actorId: input.actorId } : {}),
    ...(input.actorName ? { actorName: String(input.actorName).slice(0, 200) } : {}),
    dedupKey,
    createdAt: now,
  });
}

export interface DispatchWorkflowEventArgs extends WorkflowEventInput {
  /**
   * Rule-engine snapshot for the fan-out (same shape the existing hooks
   * already build). Required for events that map to a rule trigger;
   * ignored for trigger-less events.
   */
  ruleEvent?: WorkflowRuleEvent | null;
}

/**
 * Record the event, then fan out — in order, each leg isolated:
 *   1. execution-history ledger (workflow_events)
 *   2. firm-authored Automation Studio rules (automationRules)
 *   3. blueprint task generation (matterOrchestration) for matter
 *      kickoff / stage entry
 * The host mutation wraps the CALL in try/catch (same contract as the
 * pre-existing hooks); each internal leg additionally isolates itself so
 * one failing consumer cannot starve the others.
 */
export async function dispatchWorkflowEvent(ctx: any, args: DispatchWorkflowEventArgs): Promise<void> {
  const { firmId, type, ruleEvent } = args;

  // Leg 1 — the ledger (a ledger failure must not stop the rules either).
  try {
    await recordWorkflowEvent(ctx, args);
  } catch (err: any) {
    console.warn(`[workflowEvents] ledger write failed (${type}/${args.entityId}):`, err?.message);
  }

  // Leg 2 — firm-authored rules. The engine's isExecutableTrigger gate
  // decides whether this trigger is live yet, so a newly emitted event is
  // a safe no-op for rules until its trigger ships in automationRules.
  const trigger = EVENT_RULE_TRIGGER[type];
  if (trigger && ruleEvent) {
    try {
      await dispatchRulesForEvent(ctx, { firmId, event: ruleEvent as any });
    } catch (err: any) {
      console.warn(`[workflowEvents] rule dispatch failed (${trigger}/${args.entityId}):`, err?.message);
    }
  }

  // Leg 3 — blueprint task generation (matter kickoff / stage entry).
  if (EVENT_ORCHESTRATION.has(type)) {
    try {
      if (type === "matter_created") {
        await runKickoffOrchestration(ctx, {
          firmId,
          matter: (ruleEvent?.matter as any) || null,
        });
      } else if (type === "matter_stage_change" && ruleEvent?.matter) {
        await runStageEntryOrchestration(ctx, {
          firmId,
          matter: ruleEvent.matter as any,
          newStage: String(ruleEvent.value || ruleEvent.matter.stage || ""),
        });
      }
    } catch (err: any) {
      console.warn(`[workflowEvents] orchestration failed (${type}/${args.entityId}):`, err?.message);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Execution-history reads (staff-gated)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * getWorkflowEvents — recent orchestration history for a firm, newest
 * first. Used by the Automation Studio timeline and the ALOA/ARIA
 * workflow-context tool (get_workflow_history). Optionally narrowed to one
 * entity (e.g. a matter's full lifecycle story).
 */
export const getWorkflowEvents = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    entityType: v.optional(v.string()),
    entityId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const limit = Math.max(1, Math.min(200, args.limit ?? 50));
    if (args.entityType && args.entityId) {
      const rows: any[] = await ctx.db
        .query("workflow_events")
        .withIndex("by_firm_entity", (q: any) =>
          q.eq("firmId", args.firmId)
            .eq("entityType", args.entityType!)
            .eq("entityId", args.entityId!))
        .collect();
      return rows
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
        .slice(0, limit);
    }
    const rows: any[] = await ctx.db
      .query("workflow_events")
      .withIndex("by_firm_created", (q: any) =>
        q.eq("firmId", args.firmId).gte("createdAt", 0))
      .collect();
    return rows
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      .slice(0, limit);
  },
});
