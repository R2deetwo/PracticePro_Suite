/**
 * Round 2 — Workstream D2: workstream closure for applications — the static
 * sole-writer guard + the surface contracts (the C5 battery applied to
 * applications).
 *
 * The battery pins:
 *   1. the guard is GREEN from a clean invocation (the register is
 *      truthful in both directions — no unregistered toucher, no stale
 *      entry);
 *   2. npm run lint wires it after checkCourtOrderWriters (CI-enforced);
 *   3. the register is complete — the found sets equal the listed sets;
 *   4. chain coherence, source-wide: convex/applications.ts is the ONLY
 *      inserter into matter_applications / application_events across ALL
 *      of convex/ (the sole-writer invariant); the client family consumes
 *      exactly the three sanctioned functions;
 *   5. the writer discipline holds in source: births 'pending' only,
 *      transitions patch status via toStatus, exactly ONE ctx.db.patch
 *      (the status pointer — the chain rows are insert-only);
 *   6. the surfaces read through the sanctioned family only — the composer
 *      capture rides the save (proceedingId linkage, the honest
 *      failure-reporting toast, the application suffix) and the matter
 *      card renders the chain with the mandatory-reason transitions.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

/** Length-preserving comment strip (the guard's own discipline). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

describe("D2: the static sole-writer guard", () => {
  it("runs GREEN from a clean invocation (the register is truthful)", () => {
    const out = execFileSync("node", ["scripts/checkApplicationWriters.mjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(out).toContain("applicationWriters: sole-writer guard green");
    expect(out).toContain("3 convex + 2 src files"); // 3 = applications.ts + schema.ts + demoVegaLitigation.ts (the demo seeder, routed through the canonical cores)
  });

  // Offline-First Part D3 (2027-01-02): the lint chain gained a NINTH gate (the
  // mutation coverage matrix — no unclassified write site). The meaning of this
  // pin is unchanged: the writer guard runs inside `npm run lint`, in order.
  it("npm run lint wires it after checkCourtOrderWriters (CI-enforced)", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts.lint).toBe(
      "eslint . && node scripts/check-ui-primitives.mjs && node scripts/checkMatterVisibilityAllowlist.mjs && node scripts/checkProceedingsWriters.mjs && node scripts/checkCourtOrderWriters.mjs && node scripts/checkApplicationWriters.mjs && node scripts/checkFeeWriters.mjs && node scripts/checkPartiesWriters.mjs && node scripts/checkConvexFallbacks.mjs && python3 scripts/offline_audit.py --fail-unclassified --json > /dev/null"
    );
  });

  it("the register is complete in BOTH directions (found == listed)", () => {
    // the guard's own scan, re-run here: any drift between source and the
    // register fails this test even if the guard itself were bypassed.
    const tokens = ["matter_applications", "application_events", "./applications"];
    const convexFound: string[] = [];
    for (const f of readdirSync(resolvePath(repoRoot, "convex"))) {
      if (!f.endsWith(".ts") || f === "_generated") continue;
      const src = stripComments(read(`convex/${f}`));
      if (tokens.some((t) => src.includes(t))) convexFound.push(f.replace(/\.ts$/, ""));
    }
    const srcFound: string[] = [];
    const walk = (dir: string, rel: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(resolvePath(dir, entry.name), `${rel}/${entry.name}`);
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          const src = stripComments(readFileSync(resolvePath(dir, entry.name), "utf8"));
          if (src.includes("api.applications")) srcFound.push(`${rel}/${entry.name}`.replace(/^\//, ""));
        }
      }
    };
    walk(resolvePath(repoRoot, "src"), "");
    const allowlist = JSON.parse(read("convex/applicationWriters.allowlist.json"));
    expect(convexFound.sort()).toEqual(Object.keys(allowlist.convex || {}).sort());
    expect(srcFound.sort()).toEqual(Object.keys(allowlist.src || {}).sort());
  });

  it("chain coherence, source-wide: convex/applications.ts is the ONLY inserter into either table", () => {
    const offenders: string[] = [];
    for (const f of readdirSync(resolvePath(repoRoot, "convex"))) {
      if (!f.endsWith(".ts") || f === "_generated") continue;
      if (f === "applications.ts") continue;
      const src = stripComments(read(`convex/${f}`));
      if (src.includes('insert("matter_applications"') || src.includes('insert("application_events"')) {
        offenders.push(f);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the writer discipline holds in source", () => {
    const src = stripComments(read("convex/applications.ts"));
    expect(src).toContain("status: APPLICATION_BIRTH_STATUS");
    expect(src).toContain("status: toStatus");
    expect((src.match(/ctx\.db\.patch\(/g) ?? []).length).toBe(1);
    expect(src).toContain('insert("application_events"');
    // the MANDATORY reason + the stale-state guard + the sanctioned set
    expect(src).toContain("The reason is required");
    expect(src).toContain("not a sanctioned transition");
    expect(src).toContain("reload the application and retry the change");
  });

  it("the client family consumes exactly the three sanctioned functions", () => {
    const hooks = stripComments(read("src/hooks/useApplications.ts"));
    for (const fn of ["getApplicationsForMatter", "recordApplication", "updateApplicationStatus"]) {
      expect(hooks).toContain(`api.applications.${fn}`);
    }
    // the ONLY api.applications consumer in src/
    const offenders: string[] = [];
    const walk = (dir: string, rel: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(resolvePath(dir, entry.name), `${rel}/${entry.name}`);
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          const src = stripComments(readFileSync(resolvePath(dir, entry.name), "utf8"));
          // Offline-First (2027-01-02): hooks/useOfflineQueue.ts is the REGISTERED replay executor of the writes
          // this hook queued (already composed by the hook); it composes nothing itself.
          const sanctioned = `${rel}/${entry.name}`.replace(/^\//, "") === "hooks/useApplications.ts" || `${rel}/${entry.name}`.replace(/^\//, "") === "hooks/useOfflineQueue.ts";
          if (src.includes("api.applications") && !sanctioned) {
            offenders.push(`${rel}/${entry.name}`);
          }
        }
      }
    };
    walk(resolvePath(repoRoot, "src"), "");
    expect(offenders).toEqual([]);
  });
});

describe("D2: the surfaces", () => {
  it("the composer capture rides the save — proceedingId linkage, honest failure, the suffix", () => {
    const save = read("src/components/aloa/court/useOutcomeSave.ts");
    expect(save).toContain("useRecordApplication");
    expect(save).toContain("SittingApplicationCapture");
    expect(save).toContain("proceedingId: String(result.proceedingId)");
    // ALOA OVERHAUL (2026-12-21): a backdated sitting's application was
    // filed/moved on THAT date — lagosToday() is only the same-day default.
    expect(save).toContain("filedOn: args.sittingDateISO || lagosToday()");
    expect(save).toContain("the application did not");
    expect(save).toContain("· application recorded");
    expect(save).toContain("onApplicationCleared");
    // The sitting IS saved even when the linked record fails — the draft
    // clears (no duplicate sitting), the capture stays for a card retry.
    expect(save).toContain("if (applicationRecorded) args.onApplicationCleared?.();");
  });

  it("the composer's capture block is the opt-in toggle + verbatim text + the court's own return date", () => {
    const composer = read("src/components/aloa/court/OutcomeComposer.tsx");
    expect(composer).toContain("An application was filed at this sitting");
    expect(composer).toContain("The application — verbatim");
    expect(composer).toContain("Return date the court gave (optional)");
    expect(composer).toContain("applicationCapture");
    expect(composer).toContain("clearApplicationCapture");
    // never a computed deadline — the return date is the court's own
    expect(composer).not.toContain("computeApplicationDeadline");
  });

  it("the matter card reads through the sanctioned family and renders the chain", () => {
    const card = read("src/components/details/ApplicationsCard.tsx");
    expect(card).toContain("useApplications(");
    expect(card).toContain("useRecordApplication(");
    expect(card).toContain("useUpdateApplicationStatus(");
    expect(card).toContain("fromStatus: String(application.status || \"pending\")");
    expect(card).toContain("overflow");
    // every control on the ui primitives
    expect(card).toContain("from \"../ui\"");
  });

  it("the card is mounted on the matter detail beside the orders card (the Applications & Orders tab, 2026-12-12)", () => {
    const view = read("src/components/details/MatterDetailView.tsx");
    expect(view).toContain("import { ApplicationsCard } from './ApplicationsCard';");
    // The four-chunk brief: the applications card rides the view's dedicated
    // Applications & Orders tab (moved out of Endorsements), carrying the
    // matter record for the DraftPro response prefill.
    expect(view).toContain("<ApplicationsCard matterId={matterData.id} matter={matterData} documents={documents} />");
    expect(view).toContain("activeTab === 'applications_orders' ?");
  });
});
