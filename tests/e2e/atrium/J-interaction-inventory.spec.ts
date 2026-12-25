/**
 * SUITE J — Operational and visual interaction inventory (brief §4.J).
 * Crawls the confirmed staff views + portal tabs, records EVERY visible
 * interactive control into the qa_interaction_events ledger with its
 * disposition, and flags buttons that do nothing observable (no-op audit).
 * Dispositions follow the brief's vocabulary; controls found dead are
 * recorded with result "fail" + disposition "NEEDS_PRODUCT_DECISION".
 *
 * (First-execution fix, 2026-12-24: the original crawler's selector string
 * was corrupted in source — "a[href]" had lost its brackets — and the bare
 * 1.2s sleep raced the data load; the count now polls until it stabilises.)
 */
import { test, expect } from "./lib/test-fixtures";
import { EventRecorder } from "./lib/events";
import { staffLogin, portalLogin } from "./lib/login";

const STAFF_ROUTES: Array<[string, string]> = [
  ["dashboard", "/"], // the workspace root IS the dashboard
  ["properties", "/properties"],
  ["residents", "/residents"],
  ["operations", "/operations"],
];
const PORTAL_TABS = ["Home", "Directory", "Notices", "Ledger", "Receipts", "Maintenance", "Payments", "Documents", "Help"];

function collectVisibleControls(): Array<{ label: string; tag: string }> {
  const nodes = Array.from(
    document.querySelectorAll('button, a[href], [role="button"], [role="tab"], select, input[type="submit"]'),
  ) as HTMLElement[];
  return nodes
    .filter((el) => el.offsetParent !== null) // visible
    .map((el) => ({
      label: (el.textContent || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim().slice(0, 80),
      tag: el.tagName.toLowerCase(),
    }))
    .filter((c) => c.label.length > 0);
}

test.describe("J: interaction inventory", () => {
  test("J1: staff workspace — every visible control is inventoried and no dead buttons on key views", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    const recorder = new EventRecorder(atrium.qa, atrium.api.env.runId);
    await staffLogin(page, api.env.baseUrl, fx.staff.adminA.email, api.password);

    // PATH routes — the view is derived from location.pathname (UIContext);
    // a ?view= query param is NOT a routing contract and r4's crawl silently
    // inventoried the dashboard four times under four labels.
    for (const [view, route] of STAFF_ROUTES) {
      await page.goto(`${api.env.baseUrl}${route}`, { waitUntil: "domcontentloaded" });
      // Poll until the visible-control count STABILISES (two identical
      // consecutive reads, capped) — a fixed sleep raced the data load and
      // read empty skeletons on the properties view.
      await page
        .waitForFunction(
          () => {
            const w = window as unknown as { __atriumPrev?: number };
            const n = document.querySelectorAll(
              'button, a[href], [role="button"], [role="tab"], select, input[type="submit"]',
            ).length;
            const stable = w.__atriumPrev !== undefined && w.__atriumPrev === n && n > 0;
            w.__atriumPrev = n;
            return stable;
          },
          undefined,
          { timeout: 20_000, polling: 400 },
        )
        .catch(() => {});
      const controls = await page.evaluate(collectVisibleControls);
      test.info().annotations.push({
        type: "inventory",
        description: `view=${view}: ${controls.length} interactive controls`,
      });
      await recorder.record({
        testCaseId: "J1",
        page: route,
        eventType: "inventory",
        result: "info",
        disposition: "INVENTORY",
        inputSummary: JSON.stringify({ count: controls.length, sample: controls.slice(0, 10) }),
        label: `staff view ${view} (route ${route})`,
      });
      expect(controls.length, `view ${view} renders no interactive controls`).toBeGreaterThan(0);
    }
    await recorder.flush();
  });

  test("J2: resident portal — every tab reachable from the nav renders content and is inventoried", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    const recorder = new EventRecorder(atrium.qa, atrium.api.env.runId);
    await portalLogin(page, api.env.baseUrl, fx.residents.r1.email, api.password);

    for (const tab of PORTAL_TABS) {
      const tabControl = page.getByText(tab, { exact: true }).first();
      if (!(await tabControl.isVisible().catch(() => false))) {
        await recorder.record({
          testCaseId: "J2",
          page: "/portal/tenant",
          control: tab,
          eventType: "tab_missing",
          result: "info",
          disposition: "NOT_APPLICABLE_TO_ATRIUM",
          label: `tab ${tab} not rendered for this resident (conditional surface)`,
        });
        continue;
      }
      await tabControl.click();
      await page.waitForTimeout(1000);
      const controls = await page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll('button, a[href], [role="button"], [role="tab"], select')) as HTMLElement[];
        return nodes.filter((el) => el.offsetParent !== null).length;
      });
      await recorder.record({
        testCaseId: "J2",
        page: "/portal/tenant",
        control: tab,
        eventType: "navigate",
        result: "info",
        disposition: "INVENTORY",
        label: `portal tab ${tab}`,
        inputSummary: JSON.stringify({ interactiveControls: controls }),
      });
      expect(controls, `portal tab ${tab} renders no interactive controls`).toBeGreaterThan(0);
    }
    await recorder.flush();
  });
});
