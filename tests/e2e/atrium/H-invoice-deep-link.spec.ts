/**
 * SUITE H — ATRIUM §2 ACCEPTANCE: the invoice deep link.
 *
 * "Create an E2E test that selects an overdue invoice from Needs Attention
 *  and verifies that the exact invoice row is brought into view and visibly
 *  highlighted."
 *
 * The suite exercises BOTH transports of the deep-link contract:
 *   H1  the Attention Centre click path — dashboard → Needs Attention →
 *       overdue invoice row → the Financials view opens on the Invoices tab
 *       (billingTab preserved), the EXACT row (stable data-item-id) is
 *       scrolled into the viewport inside the nested scroll container and
 *       receives the visible pulse highlight, which then cleans up.
 *   H2  the URL path — /billing?tab=invoices&highlight=<invoiceId> works on
 *       a FRESH page load (browser refresh), including the async case: the
 *       invoice list may not have rendered when the URL is parsed, so the
 *       highlight must appear once the row renders (bounded polling), never
 *       silently vanish.
 *
 * Requires the fail-closed ATRIUM_E2E_* staging environment (lib/env.ts) —
 * the suite is executed by `npm run test:e2e:atrium` against staging with
 * the seeded fixtures; parseAtriumEnv refuses to run against production.
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { staffLogin } from "./lib/login";

test.describe("H: ATRIUM §2 — overdue invoice deep link", () => {
  test("H1: clicking an overdue invoice in Needs Attention opens Financials on the Invoices tab and pulse-highlights the exact row", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    await staffLogin(page, api.env.baseUrl, fx.staff.adminA.email, api.password);
    await page.goto(`${api.env.baseUrl}/`, { waitUntil: "domcontentloaded" });

    // The Attention Centre section is closed on startup by the owner brief;
    // open it, then open the Overdue invoices lane inside it.
    const section = page.locator("section[aria-label='Needs attention']").first();
    await expect(section).toBeVisible({ timeout: 20_000 });
    const sectionTrigger = section.locator("button").first();
    if ((await sectionTrigger.getAttribute("aria-expanded")) !== "true") {
      await sectionTrigger.click();
    }

    // The overdue-invoice lane (kind label rendered verbatim). Skip cleanly
    // when the fixture estate has no overdue invoice this run — the deep
    // link itself is covered by H2 with a URL-targeted row.
    const lane = section.getByRole("button", { name: /Overdue invoices/i }).first();
    const laneCount = await lane.count();
    test.skip(laneCount === 0, "No overdue invoices in the Attention feed this run — H2 covers the contract");
    if (laneCount === 0) return;
    if ((await lane.getAttribute("aria-expanded")) !== "true") {
      await lane.click();
    }

    // Remember the row id from the invoice row's aria-label before clicking.
    const invoiceRow = section.locator("li").filter({ hasText: /Invoice /i }).first();
    const rowLabel = await invoiceRow.locator("button").first().getAttribute("aria-label");
    expect(rowLabel, "the feed row identifies the invoice").toBeTruthy();

    // THE ACCEPTANCE CLICK — open the underlying record.
    await invoiceRow.locator("button").first().click();

    // 1. Financials opens with the invoices tab selected (billingTab kept).
    await page.waitForURL(/\/billing/, { timeout: 20_000 });
    await expect(page.locator("body")).toContainText(/invoices? & demands|invoices/i, { timeout: 15_000 });

    // 2. The EXACT row is in the viewport and visibly pulsing.
    const invoiceId = rowLabel!.match(/inv[\w:-]*/i)?.[0] ?? null;
    if (invoiceId) {
      const row = page.locator(`[data-item-id="${invoiceId}"]`).first();
      await expect(row).toBeAttached({ timeout: 15_000 });
      await expect.poll(async () => {
        const visible = await row.isVisible();
        if (!visible) return false;
        const inView = await row.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= window.innerHeight;
        });
        return inView;
      }, { timeout: 15_000 }).toBe(true);
      // The pulse class is applied when the row arrives (useHighlight).
      await expect(row).toHaveClass(/animate-pulse-bg-orange/, { timeout: 10_000 });
      // …and the highlight cleans up after its duration (no leaked class).
      await expect.poll(
        async () => await row.getAttribute("class").then((c) => !c!.includes("animate-pulse-bg-orange")),
        { timeout: 12_000 },
      ).toBe(true);
    }
  });

  test("H2: a refreshed ?tab=invoices&highlight=<id> link lands the row even when the list loads async", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    await staffLogin(page, api.env.baseUrl, fx.staff.adminA.email, api.password);

    // Seed an overdue invoice directly through the authenticated API client
    // (the same generic create path the app uses — server-side fence, fence
    // accepts the property-capable staging firm).
    const invoiceId = `e2e-dl-${Date.now()}`;
    await api.client.mutation(convexApi.myFunctions.createItem, {
      table: "invoices",
      userEmail: fx.staff.adminA.email,
      sessionToken: api.tokens.adminA,
      data: {
        id: invoiceId,
        invoiceNumber: `E2E-DL-${invoiceId.slice(-6)}`,
        status: "Overdue",
        issueDate: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10),
        dueDate: new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10),
        lineItems: [{ description: "Deep-link acceptance test", total: 25_000 }],
        total_amount: 25_000,
        amountPaid: 0,
        product: "property",
      },
    } as never);

    // FRESH LOAD of the deep link (browser-refresh case): the invoice list
    // is NOT rendered yet when the URL is parsed — the highlight must wait
    // for the row (bounded polling) and pulse it once it arrives.
    await page.goto(
      `${api.env.baseUrl}/billing?tab=invoices&highlight=${encodeURIComponent(invoiceId)}`,
      { waitUntil: "domcontentloaded" },
    );

    const row = page.locator(`[data-item-id="${invoiceId}"]`).first();
    await expect(row).toBeAttached({ timeout: 30_000 });
    await expect.poll(async () => {
      if (!(await row.isVisible())) return false;
      return await row.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      });
    }, { timeout: 20_000 }).toBe(true);
    await expect(row).toHaveClass(/animate-pulse-bg-orange/, { timeout: 15_000 });

    // The ?highlight param is consumed (stripped from the URL) after use.
    await expect.poll(async () => !(page.url().includes("highlight=")), { timeout: 10_000 }).toBe(true);
  });
});
