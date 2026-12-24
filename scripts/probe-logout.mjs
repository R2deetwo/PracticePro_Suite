// Probe: staff UI logout — does the menu open, does the bearer clear, does
// the server session revoke?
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
const email = fx.staff.adminA.email;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on("console", m => { if (m.type() === "error") console.log("[console.error]", m.text().slice(0, 150)); });
await page.addInitScript(() => {
  try {
    localStorage.setItem("practicepro_cookie_consent", "true");
    localStorage.setItem("practicepro_terms_accepted_version", "2026-07-27-v4");
  } catch {}
});
await page.goto(`${BASE}/atrium`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /log\s?in/i }).first().click();
const dialog = page.getByRole("dialog", { name: /sign\s?in/i });
await dialog.locator("#email").fill(email);
await dialog.locator("#password_login").fill(PW);
await dialog.locator('button[type="submit"]').click();
await page.waitForFunction(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].some(k => k.includes("session_bearer")), undefined, { timeout: 30000 });
const bearerBefore = await page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.includes("session_bearer")) || "") || localStorage.getItem(Object.keys(localStorage).find(k => k.includes("session_bearer")) || ""));
console.log("bearer before logout:", String(bearerBefore).slice(0, 20) + "...");

await page.goto(`${BASE}/?view=settings`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2500);
const menuBtn = page.getByRole("button", { name: "User menu" });
console.log("user menu visible:", await menuBtn.isVisible().catch(() => false));
await menuBtn.click();
await page.waitForTimeout(600);
const item = page.getByRole("menuitem", { name: /sign\s?out|exit\s?demo/i }).first();
console.log("signout menuitem visible:", await item.isVisible().catch(() => false));
await item.click().catch(async (e) => { console.log("menuitem click failed:", String(e).slice(0, 120)); });
await page.waitForTimeout(2500);
const bearerAfter = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter(k => k.includes("session_bearer")).length);
console.log("bearer keys after logout:", bearerAfter);
if (bearerBefore) {
  const still = await client.query(api.sessions.validateSessionToken, { token: String(bearerBefore) }).catch(e => "query-error: " + String(e).slice(0, 120));
  console.log("validateSessionToken after logout:", JSON.stringify(still).slice(0, 200));
}
await browser.close();
