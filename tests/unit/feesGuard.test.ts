/**
 * Round 2 — Workstream D3: the fee guard + the surface contracts.
 *
 * The battery pins:
 *   1. the guard runs GREEN from a clean invocation (the register is
 *      truthful in both directions);
 *   2. npm run lint wires it after checkApplicationWriters (CI-enforced —
 *      the chain is now SIX gates);
 *   3. the register is complete (found == listed, re-scanned in-test);
 *   4. chain coherence source-wide: convex/fees.ts is the ONLY inserter
 *      into fee_templates / fee_entries across ALL of convex/;
 *   5. the client family is the ONE api.fees consumer and every naira
 *      amount converts with toKobo BEFORE submit;
 *   6. the surfaces: the FeesCard reads through the sanctioned family,
 *      formats kobo through fromKobo + formatNaira (never a float), rolls
 *      up totals in INTEGER kobo, and is mounted on the matter detail
 *      beside the applications card.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

describe("D3: the static sole-writer guard (the money domain's teeth)", () => {
  it("runs GREEN from a clean invocation (the register is truthful)", () => {
    const out = execFileSync("node", ["scripts/checkFeeWriters.mjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(out).toContain("feeWriters: sole-writer guard green");
    // Offline-First (2027-01-02): +1 src = hooks/useOfflineQueue.ts, the registered replay executor.
    expect(out).toContain("3 convex + 2 src files"); // 3 = fees.ts + schema.ts + demoVegaLitigation.ts (routed through the insertFeeEntryCore)
  });

  // Offline-First Part D3 (2027-01-02): the lint chain gained a NINTH gate (the
  // mutation coverage matrix — no unclassified write site). The meaning of this
  // pin is unchanged: the writer guard runs inside `npm run lint`, in order.
  it("npm run lint wires it after checkApplicationWriters (CI-enforced)", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts.lint).toBe(
      "eslint . && node scripts/check-ui-primitives.mjs && node scripts/checkMatterVisibilityAllowlist.mjs && node scripts/checkProceedingsWriters.mjs && node scripts/checkCourtOrderWriters.mjs && node scripts/checkApplicationWriters.mjs && node scripts/checkFeeWriters.mjs && node scripts/checkPartiesWriters.mjs && node scripts/checkConvexFallbacks.mjs && python3 scripts/offline_audit.py --fail-unclassified --json > /dev/null"
    );
  });

  it("the register is complete in BOTH directions (found == listed)", () => {
    const tokens = ["fee_templates", "fee_entries", "./fees"];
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
          if (src.includes("api.fees")) srcFound.push(`${rel}/${entry.name}`.replace(/^\//, ""));
        }
      }
    };
    walk(resolvePath(repoRoot, "src"), "");
    const allowlist = JSON.parse(read("convex/feeWriters.allowlist.json"));
    expect(convexFound.sort()).toEqual(Object.keys(allowlist.convex || {}).sort());
    expect(srcFound.sort()).toEqual(Object.keys(allowlist.src || {}).sort());
  });

  it("chain coherence, source-wide: convex/fees.ts is the ONLY inserter into either table", () => {
    const offenders: string[] = [];
    for (const f of readdirSync(resolvePath(repoRoot, "convex"))) {
      if (!f.endsWith(".ts") || f === "_generated") continue;
      if (f === "fees.ts") continue;
      const src = stripComments(read(`convex/${f}`));
      if (src.includes('insert("fee_templates"') || src.includes('insert("fee_entries"')) {
        offenders.push(f);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the client family is the ONE api.fees consumer with the toKobo discipline", () => {
    const hooks = stripComments(read("src/hooks/useFees.ts"));
    // 2 online paths + 1 offline queue path (Offline-First 2027-01-02) — naira → kobo BEFORE it is queued, as online
    expect((hooks.match(/toKobo\(args\.amountNaira\)/g) ?? []).length).toBe(3);
    const offenders: string[] = [];
    const walk = (dir: string, rel: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(resolvePath(dir, entry.name), `${rel}/${entry.name}`);
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          const src = stripComments(readFileSync(resolvePath(dir, entry.name), "utf8"));
          // Offline-First (2027-01-02): the offline queue is the replay executor of the
          // writes useFees QUEUED (already in kobo from the hook); it converts nothing.
          const sanctioned = `${rel}/${entry.name}`.replace(/^\//, "") === "hooks/useFees.ts" || `${rel}/${entry.name}`.replace(/^\//, "") === "hooks/useOfflineQueue.ts";
          if (src.includes("api.fees") && !sanctioned) {
            offenders.push(`${rel}/${entry.name}`);
          }
        }
      }
    };
    walk(resolvePath(repoRoot, "src"), "");
    expect(offenders).toEqual([]);
  });
});

describe("D3: the surfaces", () => {
  it("the FeesCard reads through the sanctioned family and mounts on the matter detail", () => {
    const card = read("src/components/details/FeesCard.tsx");
    expect(card).toContain("useFeeEntriesForMatter(");
    expect(card).toContain("useFeeTemplates(");
    expect(card).toContain("useRecordFeeEntry(");
    expect(card).toContain('from "../ui"');
    const view = read("src/components/details/MatterDetailView.tsx");
    expect(view).toContain("import { FeesCard } from './FeesCard';");
    expect(view).toContain("<FeesCard matterId={matterData.id} matter={matterData} />");
  });

  it("the card never formats money without the kobo converters", () => {
    const card = read("src/components/details/FeesCard.tsx");
    expect(card).toContain('from "../../utils/money"');
    expect(card).toContain("fromKobo(");
    expect(card).toContain("formatNaira(");
    // the rollups are integer sums of kobo — never a float path
    expect(card).toContain("incurred += k");
    expect(card).toContain("outstanding: incurred - paid");
    // the naira input is converted before submit — the wire carries kobo.
    // 2026-12-23 (Part B): the input is the shared MoneyInput, so the state
    // carries the grouped display string and conversion goes through the
    // exact comma-safe parser (never Number() on "50,000" → NaN).
    expect(card).toContain('from "../../utils/moneyInput"');
    expect(card).toContain("amountNaira: parseMoneyValue(form.amountNaira) ?? 0");
    expect(card).toContain("amountNaira: parseMoneyValue(templateForm.amountNaira) ?? 0");
  });

  it("the schedule is authored, never preset — the card states it and the picker carries no invented fees", () => {
    const card = read("src/components/details/FeesCard.tsx");
    expect(card).toContain("nothing is preset");
    expect(card).toContain('placeholder="Filing fee / Service fee / Registry search"');
  });

  it("offers standard fee labels, exclusive modes, and the portal-first reminder", () => {
    const card = read("src/components/details/FeesCard.tsx");
    for (const label of [
      "Appearance Fee",
      "Filing Fee",
      "Service / Bailiff Fee",
      "Registry Search",
      "Drafting / Motion Fee",
      "Consultation / Retainer Fee",
    ]) {
      expect(card).toContain(label);
    }
    expect(card).toContain("setShowRecordForm(false)");
    expect(card).toContain("setShowTemplates(false)");
    // 2026-12-16 (owner brief §4.2): the reminder is SERVER-COMPOSED and
    // delivered portal-first — the old client-side composeEmail handoff is
    // retired. The card pins the sanctioned hooks for reminder, settlement
    // and proof review.
    expect(card).toContain("useSendFeePaymentReminder(");
    expect(card).toContain("useMarkFeeEntryPaid(");
    expect(card).toContain("useValidateFeePaymentProof(");
    expect(card).toContain("Send payment reminder");
    expect(card).toContain("Mark as paid");
    expect(card).not.toContain('openModal("composeEmail"');
    expect(card).toContain('billingTiming: "pre_appearance"');
  });

  it("the client portal sees due fees + paid records and can submit payment proof", () => {
    const hooks = read("src/hooks/useFees.ts");
    expect(hooks).toContain("useClientPortalFees");
    expect(hooks).toContain("useSubmitFeePaymentProof");
    const dashboard = read("src/components/client/ClientDashboard.tsx");
    expect(dashboard).toContain("useClientPortalFees(clientContactId)");
    expect(dashboard).toContain("Upload payment proof");
    // the portal Financials section exists with its due-fees rollup
    expect(dashboard).toContain("Fees &amp; Charges");
  });
});
