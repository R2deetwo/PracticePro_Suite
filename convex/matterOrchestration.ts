/**
 * matterOrchestration — deterministic task generation from the firm's OWN
 * workflow blueprint (Workflow Intelligence & Orchestration, 2026-12-17).
 *
 * THE GAP THIS CLOSES (audit A §2): the `workflows` table — the
 * firm-authored stage pipelines, starter tasks and per-stage checklists the
 * Workflow Builder, Workflow Form and Stage Checklist UI all write — was
 * UI-only configuration. No server code ever consumed it: matter creation
 * never generated the blueprint's starter tasks, entering a stage never
 * materialised the stage's checklist, and the per-stage template binding
 * the board UI reads (`suggestions[stage].checklistTemplateIds`) had no
 * writer. Firms configured workflows; nothing executed them.
 *
 * WHAT THIS MODULE DOES (all deterministic — no AI anywhere):
 *   runKickoffOrchestration     — on matter_created, materialise the firm
 *                                 blueprint's starter tasks
 *                                 (`suggestions.tasks`: ProfileTaskSuggestion
 *                                 — title/priority/dueInDays/description —
 *                                 exactly the shape
 *                                 src/config/practiceProfileLibrary.ts seeds
 *                                 and WorkflowSuggestions declares).
 *   runStageEntryOrchestration  — on matter_stage_change, materialise the
 *                                 stage's configured checklist
 *                                 (`suggestions[stage].checklistTemplateIds`
 *                                 → checklistTemplates rows → one task per
 *                                 item, the SAME expansion StageChecklistForm
 *                                 performs manually) plus any literal
 *                                 `suggestions[stage].tasks` strings.
 *
 * IDEMPOTENCY (the hard contract, same ledger as both engines):
 *   Every run is gated on an `automation_dispatch_log` row keyed
 *   firmId | workflowKey="orchestration" | stepKey="kickoff" | "stage:<name>"
 *   | tenantKey=<matterId> | periodKey="once" — a matter can never receive
 *   its starter tasks twice, and re-entering a stage cannot re-flood the
 *   task list. Task inserts additionally carry tasks.idempotencyKey
 *   (tasks.by_idempotency) as belt-and-braces.
 *
 * NO-SURPRISE GUARANTEE: if the firm has no workflow row for the matter's
 * type, or the blueprint defines nothing for the stage, this module is a
 * complete no-op — task generation only ever happens from data the firm
 * itself authored. Nothing is invented.
 */

// ─────────────────────────────────────────────────────────────────────────────
// 1. Pure blueprint readers (exported for unit tests)
// ─────────────────────────────────────────────────────────────────────────────

export interface OrchestrationTaskPlan {
  title: string;
  description?: string;
  priority: string; // "High" | "Medium" | "Low"
  dueInDays: number;
  /** checklistTemplates row the task items expand from (stage entry only). */
  checklistTemplateId?: string;
  /** True when the task came from a firm checklist template item. */
  fromTemplate?: boolean;
}

const MAX_PLAN_TASKS = 20;

function normPriority(p: unknown): string {
  const s = String(p || "").trim();
  return ["High", "Medium", "Low"].includes(s) ? s : "Medium";
}

function cleanText(v: unknown): string {
  return String(v ?? "").replace(/\s+/g, " ").trim();
}

/** Stable slug for idempotency keys. */
export function orchestrationSlug(title: string): string {
  return cleanText(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "task";
}

export function orchestrationIdempotencyKey(
  firmId: string,
  matterId: string,
  step: string,
  title: string,
): string {
  return `${firmId}|orchestration|${matterId}|${step}|${orchestrationSlug(title)}`;
}

export function orchestrationLedgerKey(
  firmId: string,
  matterId: string,
  step: string,
): { firmId: string; workflowKey: string; stepKey: string; tenantKey: string; periodKey: string } {
  return { firmId, workflowKey: "orchestration", stepKey: step, tenantKey: matterId, periodKey: "once" };
}

/**
 * Read the firm blueprint's per-stage suggestion buckets defensively.
 * The `workflows.default` field is v.any() and carries two real shapes:
 *   legacy:  a bare array of stage names
 *   current: { stages: string[], suggestions: { processes?, tasks?,
 *              [stageName]: { checklistTemplateIds?, tasks? } } }
 * Stage buckets must NOT be confused with the library's own `processes`
 * / `tasks` kickoff keys.
 */
export function readStageSuggestions(defaultField: any): Record<string, { checklistTemplateIds: string[]; tasks: string[] }> {
  const out: Record<string, { checklistTemplateIds: string[]; tasks: string[] }> = {};
  if (!defaultField || typeof defaultField !== "object" || Array.isArray(defaultField)) return out;
  const suggestions = (defaultField as any).suggestions;
  if (!suggestions || typeof suggestions !== "object") return out;
  for (const [key, value] of Object.entries(suggestions as Record<string, any>)) {
    if (key === "processes" || key === "tasks") continue; // kickoff keys, not stage buckets
    if (!value || typeof value !== "object") continue;
    const ids = Array.isArray(value.checklistTemplateIds)
      ? value.checklistTemplateIds.map((v: any) => cleanText(v)).filter(Boolean).slice(0, 5)
      : [];
    const tasks = Array.isArray(value.tasks)
      ? value.tasks.map((v: any) => cleanText(typeof v === "string" ? v : v?.title)).filter(Boolean).slice(0, MAX_PLAN_TASKS)
      : [];
    if (ids.length || tasks.length) out[key] = { checklistTemplateIds: ids, tasks };
  }
  return out;
}

/** Read the kickoff starter tasks (`ProfileTaskSuggestion[]`). */
export function buildKickoffTaskPlan(suggestions: any): OrchestrationTaskPlan[] {
  if (!suggestions || typeof suggestions !== "object") return [];
  const raw = Array.isArray(suggestions.tasks) ? suggestions.tasks : [];
  const plan: OrchestrationTaskPlan[] = [];
  for (const t of raw) {
    const title = cleanText(typeof t === "string" ? t : t?.title);
    if (!title) continue;
    const dueInDaysRaw = Number(typeof t === "object" ? t?.dueInDays : NaN);
    const description = cleanText(typeof t === "object" ? t?.description : "");
    plan.push({
      title: title.slice(0, 200),
      ...(description ? { description: description.slice(0, 1000) } : {}),
      priority: normPriority(typeof t === "object" ? t?.priority : undefined),
      dueInDays: Number.isFinite(dueInDaysRaw) && dueInDaysRaw >= 0 && dueInDaysRaw <= 365
        ? Math.round(dueInDaysRaw)
        : 7,
    });
    if (plan.length >= MAX_PLAN_TASKS) break;
  }
  return plan;
}

/**
 * Stage-entry plan: the stage's bound checklist templates (expanded later,
 * impurely) + literal stage task strings.
 */
export function buildStageEntryTaskPlan(
  stageSuggestions: { checklistTemplateIds: string[]; tasks: string[] } | undefined,
): OrchestrationTaskPlan[] {
  const plan: OrchestrationTaskPlan[] = [];
  if (!stageSuggestions) return plan;
  for (const id of stageSuggestions.checklistTemplateIds) {
    plan.push({
      title: `Stage checklist (${id})`, // placeholder title; replaced by template items on expansion
      priority: "Medium",
      dueInDays: 7,
      checklistTemplateId: id,
      fromTemplate: true,
    });
  }
  for (const t of stageSuggestions.tasks) {
    if (plan.length >= MAX_PLAN_TASKS) break;
    plan.push({ title: t.slice(0, 200), priority: "Medium", dueInDays: 7 });
  }
  return plan.slice(0, MAX_PLAN_TASKS);
}

/** The plan fingerprint recorded in the ledger detail (auditability). */
export function describePlan(plan: OrchestrationTaskPlan[]): string {
  return plan.map((p) => (p.fromTemplate ? `template:${p.checklistTemplateId}` : orchestrationSlug(p.title))).join(",");
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Server-side runners (plain helpers — called from workflowEvents inside
//    the host mutation's transaction; failures are caught upstream)
// ─────────────────────────────────────────────────────────────────────────────

async function hasOrchestrationRun(ctx: any, ledger: ReturnType<typeof orchestrationLedgerKey>): Promise<boolean> {
  const existing = await ctx.db
    .query("automation_dispatch_log")
    .withIndex("by_dedup", (q: any) =>
      q.eq("firmId", ledger.firmId)
        .eq("workflowKey", ledger.workflowKey)
        .eq("stepKey", ledger.stepKey)
        .eq("tenantKey", ledger.tenantKey)
        .eq("periodKey", ledger.periodKey))
    .first();
  return Boolean(existing);
}

async function recordOrchestrationRun(ctx: any, ledger: ReturnType<typeof orchestrationLedgerKey>, outcome: string, detail?: string): Promise<void> {
  await ctx.db.insert("automation_dispatch_log", {
    ...ledger,
    outcome,
    ...(detail ? { detail: detail.slice(0, 300) } : {}),
    createdAt: Date.now(),
  });
}

/** Firm team fallback for unassigned matters (same policy as rule tasks). */
async function resolveTeamAssignees(ctx: any, firmId: string): Promise<string[]> {
  const users: any[] = await ctx.db
    .query("users")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .take(200);
  const roles = new Set(["Admin", "Lawyer", "Paralegal"]);
  return users.filter((u) => roles.has(u.role)).slice(0, 5).map((u) => String(u._id));
}

/** Resolve the firm's workflow blueprint row for a matter type (any case). */
async function resolveWorkflowForMatter(ctx: any, firmId: string, matterType: string | null | undefined): Promise<any | null> {
  if (!matterType) return null;
  const rows: any[] = await ctx.db
    .query("workflows")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .take(500);
  const want = String(matterType).trim().toLowerCase();
  return rows.find((w) => String(w.type || "").trim().toLowerCase() === want) || null;
}

/** Expand a checklist template into per-item tasks (same shape the manual StageChecklistForm path creates). */
async function expandChecklistTemplate(ctx: any, firmId: string, templateId: string): Promise<{ text: string }[]> {
  const rows: any[] = await ctx.db
    .query("checklistTemplates")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .take(500);
  const tpl = rows.find((r) => String(r.id || r._id || "") === templateId || String(r._id) === templateId);
  const items = Array.isArray(tpl?.items) ? tpl.items : [];
  return items
    .map((item: any) => ({ text: cleanText(typeof item === "string" ? item : item?.text || item?.title) }))
    .filter((i: { text: string }) => i.text)
    .slice(0, MAX_PLAN_TASKS);
}

async function createOrchestrationTasks(
  ctx: any,
  args: {
    firmId: string;
    matterId: string;
    step: string;
    plan: OrchestrationTaskPlan[];
    assignedUsers: string[];
  },
): Promise<number> {
  const nowIso = new Date().toISOString();
  let created = 0;
  for (const item of args.plan) {
    const titles = item.fromTemplate
      ? (await expandChecklistTemplate(ctx, args.firmId, item.checklistTemplateId!)).map((i) => i.text)
      : [item.title];
    for (const title of titles) {
      if (!title) continue;
      const dueMs = Date.now() + item.dueInDays * 86_400_000;
      try {
        await ctx.db.insert("tasks", {
          firmId: args.firmId,
          title,
          description: item.fromTemplate
            ? `Stage checklist item (auto-generated when the matter entered this stage).`
            : item.description || `Auto-generated from the firm workflow blueprint (${args.step}).`,
          status: "todo",
          dueDate: new Date(dueMs).toISOString(),
          assignedUsers: args.assignedUsers,
          assigneeType: "team",
          matterId: args.matterId,
          creatorId: "orchestration",
          priority: item.priority.toLowerCase(),
          isSystem: true,
          idempotencyKey: orchestrationIdempotencyKey(args.firmId, args.matterId, args.step, title),
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        created++;
      } catch (err: any) {
        // A duplicate idempotency key (by_idempotency would not throw —
        // Convex indexes are non-unique) or a transient failure: log and
        // continue with the remaining plan items.
        console.warn(`[matterOrchestration] task insert failed (${args.step}/${title}):`, err?.message);
      }
    }
  }
  return created;
}

/**
 * runKickoffOrchestration — materialise the blueprint's starter tasks when
 * a matter is created. No-op unless the firm has a workflow row for the
 * matter's type AND that blueprint defines starter tasks.
 */
export async function runKickoffOrchestration(
  ctx: any,
  args: { firmId: string; matter: { id?: string | null; title?: string | null; type?: string | null; assignedUsers?: string[] } | null },
): Promise<{ created: number; skipped: boolean }> {
  const matter = args.matter;
  const matterId = String(matter?.id || "");
  if (!matterId) return { created: 0, skipped: true };
  const ledger = orchestrationLedgerKey(args.firmId, matterId, "kickoff");
  if (await hasOrchestrationRun(ctx, ledger)) return { created: 0, skipped: true };

  const workflow = await resolveWorkflowForMatter(ctx, args.firmId, matter?.type);
  if (!workflow) return { created: 0, skipped: true };

  const plan = buildKickoffTaskPlan(workflow?.default?.suggestions ?? workflow?.default);
  if (plan.length === 0) return { created: 0, skipped: true };

  const assignees = Array.isArray(matter?.assignedUsers) && matter!.assignedUsers!.length > 0
    ? matter!.assignedUsers!
    : await resolveTeamAssignees(ctx, args.firmId);
  const created = await createOrchestrationTasks(ctx, {
    firmId: args.firmId, matterId, step: "kickoff", plan, assignedUsers: assignees,
  });
  await recordOrchestrationRun(ctx, ledger, created > 0 ? "enqueued_task" : "skipped_empty", `plan=[${describePlan(plan)}] created=${created}`);
  return { created, skipped: false };
}

/**
 * runStageEntryOrchestration — materialise the stage's bound checklist /
 * tasks when a matter ENTERS a stage. No-op unless the firm's blueprint
 * defines something for that exact stage name.
 */
export async function runStageEntryOrchestration(
  ctx: any,
  args: { firmId: string; matter: { id?: string | null; title?: string | null; type?: string | null; assignedUsers?: string[] }; newStage: string },
): Promise<{ created: number; skipped: boolean }> {
  const matter = args.matter;
  const matterId = String(matter?.id || "");
  const newStage = String(args.newStage || "").trim();
  if (!matterId || !newStage) return { created: 0, skipped: true };
  const step = `stage:${newStage}`;
  const ledger = orchestrationLedgerKey(args.firmId, matterId, step);
  if (await hasOrchestrationRun(ctx, ledger)) return { created: 0, skipped: true };

  const workflow = await resolveWorkflowForMatter(ctx, args.firmId, matter?.type);
  if (!workflow) return { created: 0, skipped: true };

  const stageMap = readStageSuggestions(workflow?.default);
  const plan = buildStageEntryTaskPlan(stageMap[newStage]);
  if (plan.length === 0) return { created: 0, skipped: true };

  const assignees = Array.isArray(matter?.assignedUsers) && matter!.assignedUsers!.length > 0
    ? matter!.assignedUsers!
    : await resolveTeamAssignees(ctx, args.firmId);
  const created = await createOrchestrationTasks(ctx, {
    firmId: args.firmId, matterId, step, plan, assignedUsers: assignees,
  });
  await recordOrchestrationRun(ctx, ledger, created > 0 ? "enqueued_task" : "skipped_empty", `plan=[${describePlan(plan)}] created=${created}`);
  return { created, skipped: false };
}
