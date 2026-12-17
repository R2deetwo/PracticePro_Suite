/**
 * atriumOperations suite — the Estate Operations workspace, rebuilt
 * 2026-12-16 (owner direction) plus the gate-log retention chunk.
 *
 * THE REBUILT PAGE (2026-12-16):
 *   - The work comes FIRST. The recurring duties are the page's body; the
 *     reference material (who does what, notification routing) sits below
 *     them, collapsed, in plain words.
 *   - The old "explanation wall" is gone. The page must not open with the
 *     "Who's lens is this?" explainer, the operating-model essay, the CSO
 *     paragraph or the PM/FM duty matrix.
 *   - The checklists are a WORKING checklist: each item is tickable for the
 *     current period, and the tick clears itself when the period rolls over
 *     (a pure clock in src/utils/operationsCadence.ts, tested below with
 *     real dates rather than string matching).
 *   - Plain language: "Who runs this estate" (two leads / one operator)
 *     replaces the shared-peers/merged essay, and every cadence item says
 *     what to do in words an estate manager uses.
 *
 * STILL PINNED FROM THE 2026-12-15 BRIEF (do not regress):
 *   - ONE workspace, never separate PM/FM pages, property-scoped.
 *   - Lens pills All/PM/FM/Shared with live counts, defaulting to the
 *     signed-in user's operational role and persisted self-service.
 *   - Per-estate shared/merged operating model, audited.
 *   - One-click cadence tasks are REAL tasks (newTask modal, prefilled).
 *   - The CSO security reporting line and the PM/FM duties stay available.
 *   - Notification routing stays honest (per-user channels, no role engine).
 *   - 90-day gate-log retention: per-estate setting (30–180, default 90),
 *     a daily purge cron with per-batch audit rows, and resident personal
 *     history clearing that NEVER touches the estate audit chain.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CADENCE,
  CYCLE_ORDER,
  cadenceProgressKey,
  cycleItems,
  cycleProgress,
  cycleStart,
  isDoneInCycle,
  itemVisible,
  lensCounts,
  type CadenceProgressEntry,
} from "../../src/utils/operationsCadence";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("Rebuilt page — the work comes first, the explanation does not", () => {
  it("the view is routed + product-scoped (Atrium + Komplete bridge; never standalone Vega)", () => {
    const types = read("src/types.ts");
    expect(types).toContain("'operations'");
    const app = read("src/components/App.tsx");
    expect(app).toContain("case 'operations':");
    // The guard is the SAME matrix the property surfaces use.
    expect(app).toMatch(/case 'operations':[\s\S]*?FeatureGuard requiredProduct="property"/);
    const sidebar = read("src/components/Sidebar.tsx");
    expect(sidebar).toMatch(/\{hasPropertyFeatures && \(\s*\n\s*<NavItemLink\s*\n\s*item=\{\{ view: 'operations', text: 'Operations'/);
  });

  it("the old explanation wall is gone from the top of the page", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    // 2026-12-16 (owner direction): "why do we have to have all that
    // explanation at the top of the page… very redundant and not very
    // useful." None of these headings may come back.
    expect(view).not.toContain("Who's lens is this?");
    expect(view).not.toContain("Operating model —");
    expect(view).not.toContain("Notification routing — who hears what");
    // No essay-sized paragraphs above the checklists: the first block inside
    // the page body is the filter card, the second is the cadence itself.
    expect(view).toContain("{/* ── The work: recurring duties, shortest cycle first ── */}");
    const bodyStart = view.indexOf("flex-grow overflow-y-auto");
    const cadenceStart = view.indexOf("{/* ── The work: recurring duties");
    const referenceStart = view.indexOf('title="Who does what on this estate"');
    expect(bodyStart).toBeGreaterThan(-1);
    expect(cadenceStart).toBeGreaterThan(bodyStart);
    expect(referenceStart).toBeGreaterThan(cadenceStart);
  });

  it("the reference material is collapsed, not occupying the page", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toMatch(/title="Who does what on this estate"[\s\S]{0,200}?defaultOpen=\{false\}/);
    expect(view).toMatch(/title="Notification routing"[\s\S]{0,200}?defaultOpen=\{false\}/);
  });

  it("the page is written in plain words (no governance vocabulary)", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Who runs this estate");
    expect(view).toContain("Two leads");
    expect(view).toContain("One operator");
    expect(view).toContain("The property manager and the facilities manager each own their area, with equal standing.");
    expect(view).toContain("One person or team covers both roles — common on smaller estates.");
    // The jargon the owner could not parse is retired.
    expect(view).not.toContain("co-equal domain leads");
    expect(view).not.toContain("domain-scoped permissions and authenticated audit rows");
  });
});

describe("Rebuilt page — the checklists are a working checklist", () => {
  it("every cadence item is tickable, and the tick is per period", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("role=\"checkbox\"");
    expect(view).toContain("aria-checked={info.state === 'active' ? 'mixed' : doneState}");
    expect(view).toContain("handleToggle(cycle, item)");
    expect(view).toContain("api.estateOperations.setCadenceItemDone");
    // Optimistic: the checkbox answers on the tap, the server confirms it.
    expect(view).toContain("const [pendingTicks, setPendingTicks]");
    // The page says what a tick means.
    expect(view).toContain("ticks clear when the next period starts");
  });

  it("the backend tick mutation is guarded, bounded and keyed per item", () => {
    const mod = read("convex/estateOperations.ts");
    expect(mod).toContain("export const setCadenceItemDone = mutation({");
    expect(mod).toContain('const key = `${cycle}::${args.itemKey}`;');
    // Guarded: strict staff caller + estate-in-firm assertion.
    expect(mod).toMatch(/setCadenceItemDone = mutation\(\{[\s\S]*?requireStaffCaller/);
    expect(mod).toMatch(/setCadenceItemDone = mutation\(\{[\s\S]*?assertEstateInFirm/);
    // Bounded: un-ticking removes the key, re-ticking overwrites it.
    expect(mod).toContain("const next = progress.filter((p: any) => p?.key !== key);");
    expect(mod).toContain("if (args.done) {");
    // The unknown-cycle / empty-item paths are rejected.
    expect(mod).toContain('throw new Error("Unknown checklist cycle.")');
    expect(mod).toContain('throw new Error("Unknown checklist item.")');
  });

  it("the schema declares the tick store and the query returns it", () => {
    const schema = read("convex/schema.ts");
    expect(schema).toContain("cadenceProgress: v.optional(v.array(v.object({");
    expect(schema).toContain("key: v.string(),               // `${cycle}::${itemKey}`");
    expect(schema).toContain("doneAt: v.number()");
    const mod = read("convex/estateOperations.ts");
    expect(mod).toContain("cadenceProgress: Array.isArray(row?.cadenceProgress) ? row.cadenceProgress : []");
  });
});

describe("The cadence clock — pure logic, real dates", () => {
  // A Wednesday, 2026-12-16 10:00 local time.
  const WEDNESDAY = new Date(2026, 11, 16, 10, 0, 0).getTime();
  // The Monday that week started: 2026-12-14 00:00.
  const MONDAY = new Date(2026, 11, 14, 0, 0, 0).getTime();

  it("the weekly window starts on Monday, not Sunday", () => {
    expect(cycleStart("weekly", WEDNESDAY)).toBe(MONDAY);
    // Sunday 2026-12-20 still belongs to the week that began on the 14th.
    const sunday = new Date(2026, 11, 20, 23, 30).getTime();
    expect(cycleStart("weekly", sunday)).toBe(MONDAY);
    // The following Monday starts a new window.
    const nextMonday = new Date(2026, 11, 21, 0, 0, 1).getTime();
    expect(cycleStart("weekly", nextMonday)).toBe(new Date(2026, 11, 21).getTime());
  });

  it("the monthly, quarterly and annual windows start on their first day", () => {
    expect(cycleStart("monthly", WEDNESDAY)).toBe(new Date(2026, 11, 1).getTime());
    expect(cycleStart("quarterly", WEDNESDAY)).toBe(new Date(2026, 9, 1).getTime()); // Q4 = October
    expect(cycleStart("quarterly", new Date(2026, 1, 11).getTime())).toBe(new Date(2026, 0, 1).getTime()); // Q1
    expect(cycleStart("quarterly", new Date(2026, 5, 11).getTime())).toBe(new Date(2026, 3, 1).getTime()); // Q2
    expect(cycleStart("quarterly", new Date(2026, 8, 11).getTime())).toBe(new Date(2026, 6, 1).getTime()); // Q3
    expect(cycleStart("annual", WEDNESDAY)).toBe(new Date(2026, 0, 1).getTime());
  });

  it("a tick counts only inside its own period — and clears on rollover", () => {
    const entry: CadenceProgressEntry = {
      key: cadenceProgressKey("weekly", CADENCE.weekly.items[0].title),
      cycle: "weekly",
      itemKey: CADENCE.weekly.items[0].title,
      doneAt: new Date(2026, 11, 15, 9, 0).getTime(), // Tuesday
    };
    // Same week → done.
    expect(isDoneInCycle(entry, "weekly", WEDNESDAY)).toBe(true);
    // The tick belongs to another cycle → not done there.
    expect(isDoneInCycle(entry, "monthly", WEDNESDAY)).toBe(false);
    // Next week, the same stored tick no longer counts.
    const nextWeek = new Date(2026, 11, 23, 9, 0).getTime();
    expect(isDoneInCycle(entry, "weekly", nextWeek)).toBe(false);
    // But it still counts for December's monthly checklist.
    expect(isDoneInCycle({ ...entry, cycle: "monthly" }, "monthly", nextWeek)).toBe(true);
    // No entry at all → not done.
    expect(isDoneInCycle(undefined, "weekly", WEDNESDAY)).toBe(false);
  });

  it("cycle progress counts only ticks that are still current", () => {
    const items = CADENCE.weekly.items;
    const key = (i: number) => cadenceProgressKey("weekly", items[i].title);
    const progress: CadenceProgressEntry[] = [
      { key: key(0), cycle: "weekly", itemKey: items[0].title, doneAt: new Date(2026, 11, 15).getTime() },
      { key: key(1), cycle: "weekly", itemKey: items[1].title, doneAt: new Date(2026, 11, 8).getTime() }, // last week
      { key: key(2), cycle: "monthly", itemKey: "unrelated", doneAt: new Date(2026, 11, 15).getTime() },
    ];
    expect(cycleProgress("weekly", items, progress, WEDNESDAY)).toEqual({ done: 1, total: 4 });
    expect(cycleProgress("weekly", items, undefined, WEDNESDAY)).toEqual({ done: 0, total: 4 });
    expect(cycleProgress("weekly", [], progress, WEDNESDAY)).toEqual({ done: 0, total: 0 });
  });
});

describe("The cadence content — the owner's duties, in plain words", () => {
  it("carries the weekly/monthly/quarterly/annual items", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    const content = read("src/utils/operationsCadence.ts");
    for (const title of [
      "Generator runtime & diesel/power reconciliation",
      "Service charge & utility collection / arrears audit",
      "Fire safety & HSE / security readiness audit",
      "Lease expiry & renewal pipeline (90-day lookahead)",
      "Annual estate service-charge budget & tariff review",
      "Annual owner / estate general meeting operational report",
      "Security / gatehouse incident log review",
    ]) {
      expect(content).toContain(title);
      expect(view).not.toContain(title); // content lives in the util, not inline JSX
    }
    expect(CYCLE_ORDER).toEqual(["weekly", "monthly", "quarterly", "annual"]);
    expect(Object.keys(CADENCE)).toEqual(["weekly", "monthly", "quarterly", "annual"]);
  });

  it("every item explains itself in a full sentence, not a fragment of jargon", () => {
    for (const cycle of CYCLE_ORDER) {
      for (const item of CADENCE[cycle].items) {
        expect(item.detail.length).toBeGreaterThan(40);
        expect(item.detail).toMatch(/[a-z]/); // plain words, not an all-caps code
        expect(item.title.length).toBeGreaterThan(8);
      }
    }
  });

  it("each cycle has a plain one-line purpose", () => {
    expect(CADENCE.weekly.blurb).toBe("The checks that keep the estate running.");
    expect(CADENCE.monthly.blurb).toBe("Money, vendors and the plant.");
    expect(CADENCE.quarterly.blurb).toContain("Readiness");
    expect(CADENCE.annual.blurb).toContain("Budget");
  });
});

describe("Lens — one workspace, four views of the same duties", () => {
  it("the lens pills carry live counts for every view", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("<FilterChipBar<Lens>");
    expect(view).toMatch(/\{ key: 'all', label: 'Everyone', count: counts\.all \}/);
    expect(view).toMatch(/\{ key: 'pm', label: 'PM', count: counts\.pm \}/);
    expect(view).toMatch(/\{ key: 'fm', label: 'FM', count: counts\.fm \}/);
    expect(view).toMatch(/\{ key: 'shared', label: 'Shared', count: counts\.shared \}/);
    // The counts come from the cadence itself, not a hand-written table.
    const counts = lensCounts("all");
    expect(counts.all).toBe(16);
    expect(counts.pm).toBe(8);
    expect(counts.fm).toBe(11);
    expect(counts.shared).toBe(3);
  });

  it("shared and security duties appear under both PM and FM, and only under Shared", () => {
    const weekly = CADENCE.weekly.items;
    const gateLog = weekly.find(i => i.title === "Security / gatehouse incident log review");
    const generator = weekly.find(i => i.title === "Generator runtime & diesel/power reconciliation");
    const arrears = CADENCE.monthly.items.find(i => i.title.includes("arrears"));
    expect(gateLog?.domain).toBe("cso");
    expect(itemVisible(gateLog!, "pm")).toBe(true);
    expect(itemVisible(gateLog!, "fm")).toBe(true);
    expect(itemVisible(gateLog!, "shared")).toBe(true);
    expect(generator?.domain).toBe("fm");
    expect(itemVisible(generator!, "pm")).toBe(false);
    expect(itemVisible(generator!, "fm")).toBe(true);
    expect(itemVisible(generator!, "shared")).toBe(false);
    expect(arrears?.domain).toBe("pm");
    expect(itemVisible(arrears!, "fm")).toBe(false);
    expect(cycleItems("weekly", "shared")).toHaveLength(1);
    // PM keeps the cross-domain handoffs (the gate-log review) but not the
    // FM-only plant checks; FM keeps both.
    expect(cycleItems("weekly", "pm")).toHaveLength(1);
    expect(cycleItems("weekly", "fm")).toHaveLength(4);
  });

  it("the lens defaults to the signed-in user's primary operational role", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("const storedRole = (currentUser as any)?.operationalRole;");
    // COMMAND CENTRE PHASE 2 (2026-12-17, audit §7.4): the lens map now
    // covers all FOUR role defaults — cso lands the Security lens;
    // estate_admin and everything else read as All.
    expect(view).toContain("storedRole === 'pm' ? 'pm'");
    expect(view).toContain(": storedRole === 'fm' ? 'fm'");
    expect(view).toContain(": storedRole === 'cso' ? 'cso'");
    expect(view).toContain(": 'all',");
    // Choosing a lens persists it as the user's default (self-service).
    expect(view).toContain("saveRole({ role: role ?? undefined, userEmail, sessionToken })");
  });
});

describe("Still pinned from the 2026-12-15 brief", () => {
  it("the per-estate operating model supports two leads AND one operator (audited save)", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("const operatingModel: 'shared' | 'merged'");
    expect(view).toContain("api.estateOperations.getEstateOperationsSettings");
    expect(view).toContain("api.estateOperations.saveEstateOperatingModel");
    // Both models get honest, plain copy.
    expect(view).toContain("The property manager and the facilities manager each own their area, with equal standing.");
    expect(view).toContain("One person or team covers both roles — common on smaller estates.");
  });

  it("one-click cadence tasks are REAL tasks (newTask modal, prefilled + assignee)", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("openModal('newTask', null, {");
    // 2026-12-16 (owner brief §1.2): the task title carries the EXACT period
    // window, never a bare "[Week]" that looks identical every week.
    expect(view).toContain("title: `[${period.label}] ${item.title}`");
    expect(view).toContain("assignedUsers: currentUser?.id ? [currentUser.id] : undefined");
    // TaskForm's prefill contract (initialContext) is what consumes these.
    const form = read("src/components/forms/TaskForm.tsx");
    expect(form).toContain("if (context.title) setTitle(context.title);");
    expect(form).toContain("if (context.assignedUsers) {");
  });

  it("cadence tasks are DATE-STAMPED: window in title, description AND due date", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    // The exact period window rides in all three places.
    expect(view).toContain("dueDate: period.dueDate");
    expect(view).toContain("Period: ${period.sentence}");
    const util = read("src/utils/operationsCadence.ts");
    expect(util).toContain("export function periodWindow(");
    // Concrete labels: a week range, a month, a quarter, a year.
    expect(util).toContain("`Week of ${range}`");
    expect(util).toContain("MONTHS_LONG[startDate.getMonth()]} ${year}");
    expect(util).toContain("Q${Math.floor(startDate.getMonth() / 3) + 1} ${year}");
  });

  it("operations assignments are scoped to INTERNAL operators (no client/resident noise)", () => {
    // 2026-12-16 (owner brief §1.3).
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("assigneeType: 'team'");
    expect(view).toContain("internalOnly: true");
    const form = read("src/components/forms/TaskForm.tsx");
    expect(form).toContain("if (context.internalOnly === true) setInternalOnly(true);");
    expect(form).toContain("{!internalOnly && (");
  });

  it("a converted item leaves the DUE queue and its completion advances the sequence", () => {
    // 2026-12-16 (owner brief §1.4).
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Task active");
    expect(view).toContain("Done via task");
    expect(view).toContain("cadenceRowState(cycle, item, savedProgress, dispatches)");
    const util = read("src/utils/operationsCadence.ts");
    // The state machine: due → active (task open) → done (tick or completed task).
    expect(util).toContain("export type CadenceRowState = 'due' | 'active' | 'done';");
    // The dispatch rides into createTask — task and dispatch are born together.
    expect(view).toContain("cadenceDispatch: activeEstateId");
    const hooks = read("src/hooks/useTasks.ts");
    expect(hooks).toContain("if (t.cadenceDispatch) args.cadenceDispatch = t.cadenceDispatch;");
    const myFunctions = read("convex/myFunctions.ts");
    expect(myFunctions).toContain("cadenceDispatch: v.optional(v.object({");
    expect(myFunctions).toContain("await upsertCadenceDispatch(ctx, {");
  });

  it("custom recurring templates: create, edit, remove — and they join the cadence", () => {
    // 2026-12-16 (owner brief §1.1).
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Custom checklist templates");
    expect(view).toContain("api.estateOperations.saveEstateCadenceTemplate");
    expect(view).toContain("api.estateOperations.deleteEstateCadenceTemplate");
    expect(view).toContain("const cycleWork = useCallback((cycle: CadenceKey): CadenceItem[] => {");
    const mod = read("convex/estateOperations.ts");
    expect(mod).toContain("export const saveEstateCadenceTemplate = mutation({");
    expect(mod).toContain("export const deleteEstateCadenceTemplate = mutation({");
    expect(mod).toContain('throw new Error("Pick who owns it: PM, FM, CSO or Shared.");');
    expect(mod).toContain('throw new Error("Pick a cycle: weekly, monthly, quarterly or annual.");');
    const schema = read("convex/schema.ts");
    expect(schema).toContain("estate_cadence_templates: defineTable({");
    expect(schema).toMatch(/estate_cadence_templates[\s\S]*?\.index\("by_property", \["propertyId"\]\)/);
  });

  it("the estate's assigned PM/FM/CSO contacts are one tap away on the page", () => {
    // 2026-12-16 (owner brief §2.2, internal side).
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Your people on this estate");
    expect(view).toContain("api.estateOperations.getEstateOperationalContacts");
    expect(view).toContain("waLink(c.whatsapp || c.phone)");
    expect(view).toContain("telLink(c.phone || c.whatsapp)");
  });

  it("the CSO security reporting line + PM/FM duties stay available, in plain words", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Security reporting line (CSO)");
    expect(view).toContain("or directly to the");
    expect(view).toContain("Both PM and FM receive urgent security and");
    expect(view).toContain("emergency alerts.");
    expect(view).toContain("Property Manager (PM)");
    expect(view).toContain("Facilities Manager (FM)");
    expect(view).toContain("Lagos State Tenancy Law 2011");
    expect(view).toContain("generators, transformers");
    expect(view).toContain("lifts, HVAC, plumbing and water treatment");
  });

  it("notification-routing guidance is honest (per-user channels — no fake role engine)", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Notification routing");
    expect(view).toContain("Delivery rides each user's own channels");
    expect(view).toContain("Settings → Notifications");
  });

  it("the operating-model save writes an audit row (actor, timestamp, estate scope)", () => {
    const mod = read("convex/estateOperations.ts");
    expect(mod).toContain('resource: "estate_operations_settings"');
    expect(mod).toContain("metadata: { propertyId: args.propertyId, operatingModel: model, previousModel }");
    expect(mod).toContain("previousModel");
    // The rebuilt page still says so, in one line instead of a paragraph.
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("timestamp and estate scope");
  });
});

describe("Chunk 2 backend — estateOperations module (guarded + audited)", () => {
  const mod = read("convex/estateOperations.ts");

  it("every public function resolves a strict staff caller (bearer session)", () => {
    const uses = mod.split("requireStaffCaller(ctx").length - 1;
    expect(uses).toBeGreaterThanOrEqual(4); // settings read, model save, role set, checklist tick
  });

  it("setOperationalRole is SELF-SERVICE only (own record, pm|fm|cso|estate_admin|clear)", () => {
    expect(mod).toContain('const OPERATIONAL_ROLE_LENS_VALUES = ["pm", "fm", "cso", "estate_admin"] as const;');
    expect(mod).toContain("await ctx.db.patch(user._id, { operationalRole: role ?? undefined });");
  });

  it("the retention purge never deletes live passes and ignores resident view flags", () => {
    expect(mod).toContain('if (t.status === "active") return false; // never purge a live pass');
    expect(mod).toContain("const concludedAt = t.checkedOutAt ?? t.expiresAt ?? t.createdAt;");
    expect(mod).toContain("residentClearedAt flags NEVER affect this clock");
    // Every non-empty batch is audit-logged.
    expect(mod).toContain('action: "purge"');
    expect(mod).toContain("purged: due.length");
  });

  it("the schema declares the new surface", () => {
    const schema = read("convex/schema.ts");
    expect(schema).toContain("operationalRole: v.optional(v.string())");
    expect(schema).toContain("residentClearedAt: v.optional(v.number())");
    expect(schema).toContain("logRetentionDays: v.optional(v.number())");
    expect(schema).toContain("estate_operations_settings: defineTable({");
    expect(schema).toMatch(/estate_operations_settings[\s\S]*?\.index\("by_property", \["propertyId"\]\)/);
  });
});

describe("Chunk 10 — 90-day retention + resident history clearing", () => {
  it("a daily cron purges past the retention window (30–180, default 90)", () => {
    const crons = read("convex/crons.ts");
    expect(crons).toContain('"purgeExpiredGateLogsPastRetention"');
    expect(crons).toContain("internal.estateOperations.purgeExpiredGateLogsInternal");
    const mod = read("convex/estateOperations.ts");
    expect(mod).toContain("export const DEFAULT_LOG_RETENTION_DAYS = 90;");
    expect(mod).toContain("MIN_LOG_RETENTION_DAYS = 30");
    expect(mod).toContain("MAX_LOG_RETENTION_DAYS = 180");
    expect(mod).toContain("Math.min(MAX_LOG_RETENTION_DAYS, Math.max(MIN_LOG_RETENTION_DAYS, d))");
  });

  it("the estate settings save + admin read carry the retention field", () => {
    const portal = read("convex/sentryPortal.ts");
    expect(portal).toContain("logRetentionDays: v.optional(v.number()),");
    expect(portal).toContain("Math.min(180, Math.max(30, Math.round(args.logRetentionDays)));");
    expect(portal).toContain("logRetentionDays: r.logRetentionDays ?? null,");
    expect(portal).toContain("logRetentionDays: retentionDays ?? undefined,");
    const panel = read("src/components/settings/SentryCsoPanel.tsx");
    expect(panel).toContain('label="Gate log retention (days)"');
    expect(panel).toContain("logRetentionDays: retentionDays,");
    expect(panel).toContain("30–180 · default 90");
  });

  it("residents clear their OWN history view — the audit chain keeps the records", () => {
    const vm = read("convex/visitorManagement.ts");
    expect(vm).toContain("export const clearMyVisitorPassHistory = mutation({");
    expect(vm).toContain("if (String(user._id) !== args.residentId) {");
    expect(vm).toContain("if (t.residentClearedAt) continue;");
    expect(vm).toContain("await ctx.db.patch(t._id, { residentClearedAt: now });");
    expect(vm).toContain("viewOnly: true");
    // The resident list hides cleared rows…
    expect(vm).toContain("const visible = tokens.filter((t: any) => !t.residentClearedAt);");
    // …while the estate gate log view never filters on it.
    const sp = read("convex/sentryPortal.ts");
    expect(sp).not.toMatch(/getEstateGateLogs[\s\S]{0,900}residentClearedAt/);
  });

  it("the portal offers the clear action with the honest scope note", () => {
    const vp = read("src/components/portal/VisitorPortal.tsx");
    expect(vp).toContain("useMutation(api.visitorManagement.clearMyVisitorPassHistory)");
    expect(vp).toContain("Clear history");
    expect(vp).toContain("security log is unaffected");
  });
});

describe("Product boundaries — Vega-only features never leak into standalone Atrium", () => {
  it("ALOA's Vega-only surfaces are gated off for property products", () => {
    const fab = read("src/components/aloa/AloaFAB.tsx");
    expect(fab).toContain("if (isProperty) return;");
    const panel = read("src/components/aloa/AloaPanel.tsx");
    expect(panel).toContain("legalPanesAllowed = !isProperty");
  });

  it("Research (AI Notes / Contract Analyzer) stays legal-scoped in the sidebar", () => {
    const sidebar = read("src/components/Sidebar.tsx");
    // The existing gate: Research is isLegal-only (pinned by navParity) —
    // assert the item is conditional, not unconditional.
    expect(sidebar).toMatch(/\{isLegal && \(\s*\n\s*<NavItemLink\s*\n\s*item=\{\{ view: 'research'/);
  });

  it("the cadence workspace itself is property-scoped (deep estate ops stay in Atrium)", () => {
    const app = read("src/components/App.tsx");
    expect(app).toContain("case 'operations':");
    expect(app).toContain("FeatureGuard requiredProduct=\"property\"");
    const sidebar = read("src/components/Sidebar.tsx");
    expect(sidebar).toContain("hasPropertyFeatures && (");
    expect(sidebar).toContain("standalone Vega never sees it");
  });
});

describe("2026-12-16 owner brief — bug fixes + analytics (reconciled on top of the dispatch architecture)", () => {
  it("BUG FIX: the done checkbox renders ONE check — no duplicate icon prop", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    // ui/Button renders its `icon` prop AND its children (documented iconOnly
    // contract), so `icon={doneState ? Check : undefined}` + the child <Check>
    // drew two overlapping ticks (owner screenshot). The child stays — its
    // transparent→white class flip is the tick — and the prop must never
    // return in either spelling.
    expect(view).not.toContain("icon={doneState ? Check : undefined}");
    expect(view).not.toContain("icon={ticked ? Check : undefined}");
    expect(view).toContain('<Check className="w-3.5 h-3.5" aria-hidden="true" />');
    expect(view).toMatch(/doneState\s*\?\s*'border-emerald-400 bg-emerald-500 text-white[\s\S]*?:\s*'text-transparent'/);
  });

  it("BUG FIX: the New Task modal passes the bearer session token to createTask", () => {
    // 2026-12-16 (owner report): `[CONVEX M(myFunctions:createTask)]
    // Unauthenticated: a verified session is required` while signed in —
    // handleAddTask was the only task handler that never attached the token
    // (requireFirmUser is bearer-only: convex/authHelpers.ts).
    const hook = read("src/hooks/useTasks.ts");
    expect(hook).toContain("if (bearerToken) args.sessionToken = bearerToken;");
    // …and the callback depends on it (no stale closure).
    expect(hook).toContain("[createTaskMutation, currentUser, bearerToken, addToast, isOnline, queueMutation]");
  });

  it("Part 4: Property Analytics surfaces the estate-operations pulse", () => {
    const reports = read("src/components/reports/PropertyReports.tsx");
    expect(reports).toContain("import EstateOperationsAnalytics from './EstateOperationsAnalytics'");
    expect(reports).toContain("<EstateOperationsAnalytics />");
    const analytics = read("src/components/reports/EstateOperationsAnalytics.tsx");
    // The pulse: open checklist items, duties running via tasks, satisfied periods.
    expect(analytics).toContain("Estate operations pulse");
    expect(analytics).toContain("Running via tasks");
    expect(analytics).toContain("Satisfied this period");
    // Cadence completion per estate through the SAME clock the workspace uses.
    expect(analytics).toContain("Cadence completion");
    expect(analytics).toContain("api.estateOperations.getEstateCadenceState");
    expect(analytics).toContain("api.estateOperations.getEstateOperationsSettings");
    expect(analytics).toContain("cycleProgress(");
    // Custom template items join the duty book per cycle, like the page renders them.
    expect(analytics).toContain("t.cycle === cycle");
  });
});
