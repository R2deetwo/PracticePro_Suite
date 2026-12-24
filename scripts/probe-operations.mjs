// Probe: staff workspace ?view=operations as FM — dump body + estate selector.
import { chromium } from "playwright";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

const BASE = process.env.BASE_URL || "http://localhost:4173";
const CONVEX_URL = process.env.CONVEX_URL || "https://sincere-avocet-927.convex.cloud";
const RUN = process.env.RUN_ID || "atrium-20261224-r3";
const PW = process.env.ATRIUM_PW || "AtriumQaStaging2026!Px";

const client = new ConvexHttpClient(CONVEX_URL);
const seedRes = await fetch(CONVEX_URL.replace(".convex.cloud", ".convex.site") + "/qa/seed", {
  method: "POST", headers: { "content-type": "application/json", "x-qa-seed-key": process.env.ATRIUM_QA_KEY || "" },
  body: JSON.stringify({ runId: RUN, testPassword: PW }),
});
const fx = (await seedRes.json()).fixtures;
const fmEmail = fx.staff.fmA.email;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.addInitScript(() => {
  try {
    localStorage.setItem("practicepro_cookie_consent", "true");
    localStorage.setItem("practicepro_terms_accepted_version", "2026-07-27-v4");
  } catch {}
});
await page.goto(`${BASE}/atrium`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /log\s?in/i }).first().click();
const dialog = page.getByRole("dialog", { name: /sign\s?in/i });
await dialog.locator("#email").fill(fmEmail);
await dialog.locator("#password_login").fill(PW);
await dialog.locator('button[type="submit"]').click();
await page.waitForFunction(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].some(k => k.includes("session_bearer")), undefined, { timeout: 30000 });
await page.goto(`${BASE}/?view=operations`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(4000);
const body = (await page.locator("body").innerText()).slice(0, 200);
const boxes = await page.getByRole("checkbox").count();
const combo = page.getByRole("combobox", { name: "Estate" });
const comboVisible = await combo.isVisible().catch(() => false);
console.log("=== BODY head ===");
console.log(body);
const full = await page.locator("body").innerText();
console.log("has Generator item:", full.includes("Generator runtime"));
console.log("has Security cadence:", /security|gatehouse|incident/i.test(full));
console.log("has operations text:", /operations|cadence/i.test(full));
console.log("=== checkboxes:", boxes, "| estate combobox visible:", comboVisible);

const main = await page.locator("main").innerText().catch(() => "(no main)");
console.log("=== MAIN ===");
console.log(main.slice(0, 900));

await browser.close();
