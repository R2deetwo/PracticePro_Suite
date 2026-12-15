/**
 * atriumOperations suite — the 2026-12-15 owner brief, Chunks 2 + retention:
 *
 *   - The unified PM/FM/CSO cadence workspace: ONE workspace (never separate
 *     PM/FM pages), role-filtered lens pills defaulting to the user's
 *     operational role, per-estate shared/merged operating model (audited),
 *     real one-click task creation, the CSO reporting line, and honest
 *     notification-routing guidance.
 *   - 90-day gate-log retention: per-estate setting (30–180, default 90),
 *     a daily purge cron with per-batch audit rows, and resident personal
 *     history clearing that NEVER touches the estate audit chain.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("Chunk 2 — the unified cadence workspace exists as ONE workspace", () => {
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

  it("the workspace carries the lens pills (All/PM/FM/Shared) with live counts", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("<FilterChipBar<Lens>");
    expect(view).toMatch(/\{ key: 'all', label: 'All', count: lensCounts\.all \}/);
    expect(view).toMatch(/\{ key: 'pm', label: 'PM', count: lensCounts\.pm \}/);
    expect(view).toMatch(/\{ key: 'fm', label: 'FM', count: lensCounts\.fm \}/);
    expect(view).toMatch(/\{ key: 'shared', label: 'Shared', count: lensCounts\.shared \}/);
  });

  it("the lens defaults to the signed-in user's primary operational role", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("const storedRole = (currentUser as any)?.operationalRole;");
    expect(view).toContain("storedRole === 'pm' ? 'pm' : storedRole === 'fm' ? 'fm' : 'all'");
    // Choosing a lens persists it as the user's default (self-service).
    expect(view).toContain("saveRole({ role: role ?? undefined, userEmail, sessionToken })");
  });

  it("the per-estate operating model supports shared peers AND merged (audited save)", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("const operatingModel: 'shared' | 'merged'");
    expect(view).toContain("api.estateOperations.getEstateOperationsSettings");
    expect(view).toContain("api.estateOperations.saveEstateOperatingModel");
    // Both operating models get honest copy (co-equal peers vs one operator).
    expect(view).toContain("PM and FM are co-equal domain leads");
    expect(view).toContain("one operator / team holds both PM and FM");
  });

  it("one-click cadence tasks are REAL tasks (newTask modal, prefilled + assignee)", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("openModal('newTask', null, {");
    expect(view).toContain("title: `[${CADENCE[cadence].label}] ${item.title}`");
    expect(view).toContain("assignedUsers: currentUser?.id ? [currentUser.id] : undefined");
    // TaskForm's prefill contract (initialContext) is what consumes these.
    const form = read("src/components/forms/TaskForm.tsx");
    expect(form).toContain("if (context.title) setTitle(context.title);");
    expect(form).toContain("if (context.assignedUsers) {");
  });

  it("the CSO security reporting line + PM/FM duty matrix are in the workspace", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Security reporting line (CSO)");
    expect(view).toContain("or directly to the");
    expect(view).toContain("Both PM and FM receive urgent security and");
    expect(view).toContain("emergency alerts.");
    expect(view).toContain("Property Manager (PM)");
    expect(view).toContain("Facilities Manager (FM)");
    expect(view).toContain("Lagos State Tenancy Law 2011");
    expect(view).toContain("generators/diesel plants, transformers/inverters, elevators, HVAC");
  });

  it("the cadence carries the owner's weekly/monthly/quarterly/annual items", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Generator runtime & diesel/power reconciliation");
    expect(view).toContain("Service charge & utility collection / arrears audit");
    expect(view).toContain("Fire safety & HSE / security readiness audit");
    expect(view).toContain("Lease expiry & renewal pipeline (90-day lookahead)");
    expect(view).toContain("Annual estate service-charge budget & tariff review");
    expect(view).toContain("Annual owner / estate general meeting operational report");
    expect(view).toContain("Security / gatehouse incident log review");
  });

  it("notification-routing guidance is honest (per-user channels — no fake role engine)", () => {
    const view = read("src/components/atrium/OperationsCadenceView.tsx");
    expect(view).toContain("Notification routing — who hears what");
    expect(view).toContain("Delivery rides each user's own channels");
    expect(view).toContain("Settings → Notifications");
  });
});

describe("Chunk 2 backend — estateOperations module (guarded + audited)", () => {
  const mod = read("convex/estateOperations.ts");

  it("every public function resolves a strict staff caller (bearer session)", () => {
    const uses = mod.split("requireStaffCaller(ctx").length - 1;
    expect(uses).toBeGreaterThanOrEqual(3); // settings read, model save, role set
  });

  it("the operating-model save writes an audit row (actor, timestamp, estate scope)", () => {
    expect(mod).toContain('resource: "estate_operations_settings"');
    expect(mod).toContain("metadata: { propertyId: args.propertyId, operatingModel: model, previousModel }");
    expect(mod).toContain("previousModel");
  });

  it("setOperationalRole is SELF-SERVICE only (own record, pm|fm|clear)", () => {
    expect(mod).toContain("const role = args.role === \"pm\" || args.role === \"fm\" ? args.role : null;");
    expect(mod).toContain("await ctx.db.patch(user._id, { operationalRole: role ?? undefined });");
  });

  it("the retention purge never deletes live passes and ignores resident view flags", () => {
    expect(mod).toContain("if (t.status === \"active\") return false; // never purge a live pass");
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
