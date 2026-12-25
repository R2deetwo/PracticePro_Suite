/**
 * estateCadenceWorkflows — the 2026-12-16 owner brief §1 + §2 logic:
 *
 *   §1.1 custom recurring templates (estate-scoped, validated, active-only)
 *   §1.2 date-stamped cadence tasks (window in title/description/due date)
 *   §1.3 internal-only assignment (no client/resident noise)
 *   §1.4 the dispatch model — an item with an open task leaves the due
 *        queue; a completed task satisfies its period; the next occurrence
 *        appears with fresh dates (the period clock drives everything).
 *   §2   the estate operational role block + the Residents' Portal Estate
 *        Directory projection (residency-guarded, role-block only).
 *
 * The pure logic (period clock, row states) is IMPORTED and tested with real
 * dates; the guarded backend surfaces are pinned by string, following the
 * repo's suite conventions.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CADENCE,
  cadenceProgressKey,
  cadenceRowState,
  cycleStart,
  currentPeriodStarts,
  periodWindow,
  type CadenceDispatch,
} from '../../src/utils/operationsCadence';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// A Wednesday, 2026-12-16 10:00 local; that week runs Mon 14 → Sun 20 Dec.
const NOW = new Date(2026, 11, 16, 10, 0, 0).getTime();

describe('§1.2 — the period window is concrete, never vague', () => {
  it('the weekly window is Monday→Sunday with a human label and a real due date', () => {
    const w = periodWindow('weekly', NOW);
    expect(w.start).toBe(cycleStart('weekly', NOW));
    expect(w.label).toBe('Week of 14–20 Dec');
    expect(w.dueDate).toBe('2026-12-20');
    expect(w.sentence).toContain('week beginning Monday 14 Dec 2026');
    expect(w.sentence).toContain('by Sunday 20 Dec 2026');
  });

  it('a week that crosses a month boundary says so', () => {
    // Mon 29 Dec 2025 → Sun 4 Jan 2026.
    const w = periodWindow('weekly', new Date(2025, 11, 30).getTime());
    expect(w.label).toBe('Week of 29 Dec – 4 Jan');
    expect(w.dueDate).toBe('2026-01-04');
  });

  it('the monthly, quarterly and annual windows name their span', () => {
    expect(periodWindow('monthly', NOW).label).toBe('December 2026');
    expect(periodWindow('monthly', NOW).dueDate).toBe('2026-12-31');
    expect(periodWindow('quarterly', NOW).label).toBe('Q4 2026 (Oct–Dec)');
    expect(periodWindow('quarterly', NOW).dueDate).toBe('2026-12-31');
    expect(periodWindow('annual', NOW).label).toBe('2026');
    expect(periodWindow('annual', NOW).dueDate).toBe('2026-12-31');
  });

  it('every cadence task carries the window in title, description AND due date', () => {
    const view = read('src/components/atrium/OperationsCadenceView.tsx');
    expect(view).toContain('title: `[${period.label}] ${item.title}`');
    expect(view).toContain('Period: ${period.sentence}');
    expect(view).toContain('dueDate: period.dueDate');
    // and the task form actually applies a prefilled due date
    const form = read('src/components/forms/TaskForm.tsx');
    expect(form).toContain('if (context.dueDate) setDueDate(context.dueDate);');
  });
});

describe('§1.4 — the due queue and the next occurrence in the sequence', () => {
  const item = CADENCE.weekly.items[0];
  const dispatchFor = (over: Partial<CadenceDispatch>): CadenceDispatch => ({
    key: cadenceProgressKey('weekly', item.title),
    cycle: 'weekly',
    itemKey: item.title,
    periodStart: cycleStart('weekly', NOW),
    source: 'builtin',
    templateId: null,
    taskId: 'task_1',
    taskStatus: 'todo',
    taskTitle: `[Week of 14–20 Dec] ${item.title}`,
    ...over,
  });

  it('a due item with no task reads due', () => {
    expect(cadenceRowState('weekly', item, [], [], NOW)).toEqual({
      state: 'due', taskId: null, taskStatus: null, taskTitle: null,
    });
  });

  it('an OPEN task for this period clears the item from the due queue', () => {
    for (const status of ['todo', 'in_progress', 'pending_verification']) {
      const state = cadenceRowState('weekly', item, [], [dispatchFor({ taskStatus: status })], NOW);
      expect(state.state).toBe('active');
      expect(state.taskId).toBe('task_1');
    }
  });

  it('a COMPLETED task satisfies the period — and only that period', () => {
    const state = cadenceRowState('weekly', item, [], [dispatchFor({ taskStatus: 'done' })], NOW);
    expect(state.state).toBe('done');
    // Next week the same stored dispatch means nothing: a fresh window, due again.
    const nextWeek = new Date(2026, 11, 23, 9, 0).getTime();
    const rolled = cadenceRowState('weekly', item, [], [dispatchFor({ taskStatus: 'done' })], nextWeek);
    expect(rolled.state).toBe('due');
  });

  it('a dispatch whose task was DELETED reads as due again (relink on next create)', () => {
    const state = cadenceRowState('weekly', item, [], [dispatchFor({ taskStatus: null, taskTitle: null })], NOW);
    expect(state.state).toBe('due');
    expect(state.taskStatus).toBeNull();
  });

  it('a manual tick still satisfies the period without any task', () => {
    const tick = { key: cadenceProgressKey('weekly', item.title), cycle: 'weekly' as const, itemKey: item.title, doneAt: NOW - 1000 };
    expect(cadenceRowState('weekly', item, [tick], [], NOW).state).toBe('done');
  });

  it('the period starts come from ONE clock, keyed for the workspace read', () => {
    const starts = currentPeriodStarts(NOW);
    expect(starts.weekly).toBe(cycleStart('weekly', NOW));
    expect(starts.monthly).toBe(cycleStart('monthly', NOW));
    expect(starts.quarterly).toBe(cycleStart('quarterly', NOW));
    expect(starts.annual).toBe(cycleStart('annual', NOW));
  });

  it('task + dispatch are born in the SAME transaction (createTask links them)', () => {
    const myFunctions = read('convex/myFunctions.ts');
    expect(myFunctions).toContain('cadenceDispatch: v.optional(v.object({');
    expect(myFunctions).toContain('const taskDocId = await ctx.db.insert("tasks", taskDoc);');
    // The dispatch failure must never fail the task itself.
    expect(myFunctions).toContain('cadence dispatch link failed');
    const ops = read('convex/estateOperations.ts');
    // Re-creating for the same period RELINKS the dispatch (no row stacking).
    expect(ops).toContain('relinks the dispatch instead of stacking rows');
    const schema = read('convex/schema.ts');
    expect(schema).toContain('.index("by_occurrence", ["propertyId", "cycle", "itemKey", "periodStart"])');
  });
});

describe('§1.1 — custom recurring templates are estate-scoped and validated', () => {
  const mod = read('convex/estateOperations.ts');

  it('create + edit ride one guarded mutation with plain-word validation', () => {
    expect(mod).toContain('export const saveEstateCadenceTemplate = mutation({');
    expect(mod).toContain('await assertEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));');
    expect(mod).toContain('Give the template a name — what has to happen?');
    expect(mod).toContain('MAX_TEMPLATE_TITLE = 140');
  });

  it('a template from another estate cannot be edited or deleted', () => {
    expect(mod).toContain('Not authorized: this template belongs to another estate.');
  });

  it('only ACTIVE templates reach the cadence', () => {
    expect(mod).toContain('.filter((t) => t.active !== false)');
  });

  it('custom items join the built-in cadence and honour the lens', () => {
    const view = read('src/components/atrium/OperationsCadenceView.tsx');
    expect(view).toContain('const cycleWork = useCallback((cycle: CadenceKey): CadenceItem[] => {');
    // Custom items are marked on the row so operators can tell them apart.
    expect(view).toContain('{item.templateId && <span>Custom</span>}');
  });
});

describe('§2 — estate operational roles and the Residents\' Portal directory', () => {
  it('the schema declares the role block with an estate-scoped index', () => {
    const schema = read('convex/schema.ts');
    expect(schema).toContain("v.literal('pm'),");
    expect(schema).toContain("v.literal('fm'),");
    expect(schema).toContain("v.literal('cso'),");
    expect(schema).toContain("v.literal('gatehouse'),");
    expect(schema).toContain("v.literal('maintenance'),");
    expect(schema).toContain('operationalEstateId: nullableString,');
    expect(schema).toContain('showInResidentDirectory: v.optional(v.boolean()),');
    expect(schema).toMatch(/contacts[\s\S]*?\.index\("by_operational_estate", \["firmId", "operationalEstateId"\]\)/);
  });

  it('clearing the role clears the estate binding and the directory flag', () => {
    const form = read('src/components/forms/ContactForm.tsx');
    expect(form).toContain('operationalRole: operationalRole || undefined,');
    expect(form).toContain('operationalEstateId: operationalRole ? (operationalEstateId || undefined) : undefined,');
    expect(form).toContain('showInResidentDirectory: operationalRole ? showInResidentDirectory : false,');
  });

  it('the internal operations page shows the role-holders with one-tap call/WhatsApp', () => {
    const view = read('src/components/atrium/OperationsCadenceView.tsx');
    expect(view).toContain('Your people on this estate');
    expect(view).toContain("OPERATIONAL_ROLE_LABELS[c.role]");
  });

  it('the resident directory is residency-guarded and publishes ONLY the role block', () => {
    const portal = read('convex/portals.ts');
    expect(portal).toContain('export const getResidentEstateDirectory = query({');
    expect(portal).toContain('await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail })');
    expect(portal).toContain('assertSameFirm(caller, args.firmId);');
    // RESIDENCY: a resident of estate A can never enumerate estate B's staff.
    expect(portal).toContain('you are not a resident of this estate.');
    // PROJECTION: the public role block only — notes/matters/account fields
    // are never selected, and unpublished rows are filtered out.
    expect(portal).toContain('c.showInResidentDirectory === true');
    expect(portal).toContain('dutyHours: c.dutyHours ? String(c.dutyHours) : null,');
    expect(portal).not.toContain('c.notes');
    const tab = read('src/components/tenant/TenantPortal/DirectoryTab.tsx');
    expect(tab).toContain('Estate Directory');
    // The WhatsApp handoff routes through the ONE shared builder (the
    // wa.me handoff audit bans inline builders — including here).
    expect(tab).toContain("whatsappShareUrl(phone, '')");
  });

  it('the ContactForm hides the directory switch until a role is chosen', () => {
    const form = read('src/components/forms/ContactForm.tsx');
    expect(form).toContain('{operationalRole && (');
    expect(form).toContain('Estate operations role');
    expect(form).toContain('hasPropertyFeatures && (');
  });
});
