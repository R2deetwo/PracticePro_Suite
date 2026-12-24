// Dynamic reproduction of the H1 user-switch flow with instrumentation.
// Portal login R1 → logoutIfPossible → portal login R2 → Maintenance tab →
// dump storage + ticket subjects + identity markers. Never prints passwords.
import { chromium } from "playwright";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

const BASE = process.env.BASE_URL || "http://localhost:4173";
const CONVEX_URL = process.env.CONVEX_URL || "https://sincere-avocet-927.convex.cloud";
const SITE = CONVEX_URL.replace(".convex.cloud", ".convex.site");
const RUN = process.env.RUN_ID || "atrium-20261224-r4";
const PW = process.env.ATRIUM_PW || "AtriumQaStaging2026!Px";

// Seed + fixture emails
const seedRes = await fetch(`${SITE}/qa/seed`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-qa-seed-key": process.env.ATRIUM_QA_KEY || "" },
  body: JSON.stringify({ runId: RUN, testPassword: PW }),
});
const fx = (await seedRes.json()).fixtures;
const client = new ConvexHttpClient(CONVEX_URL);
async function login(email) {
  const r = await client.action(api.myFunctions.verifyLogin, { email, passwordHash: "", rawPassword: PW, portalType: "tenant" });
  if (!r?.success) throw new Error(`login failed for ${email}`);
  return r.sessionToken;
}
const r1t = await login(fx.residents.r1.email);
const ti1 = await client.query(api.portals.getTenantInfo, { firmId: fx.firmAId, userId: String(fx.residents.r1.userId), email: fx.residents.r1.email, sessionToken: r1t });
console.log("R1 tenantId:", ti1.tenantId, "| R1 tickets:", (await client.query(api.portals.getMaintenanceTicketsByTenant, { tenantId: String(ti1.tenantId), sessionToken: r1t })).length);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

async function portalLogin(email) {
  await page.goto(`${BASE}/portal/tenant/login`, { waitUntil: "domcontentloaded" });
  await page.locator(".splash-screen").waitFor({ state: "detached", timeout: 25000 }).catch(() => {});
  const emailInput = page.locator('input[type="email"]').first();
  await emailInput.waitFor({ state: "visible", timeout: 30000 });
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(PW);
  await page.getByRole("button", { name: /sign\s?in|log\s?in/i }).first().click();
  await page.waitForURL(/\/portal\/tenant/, { timeout: 30000 });
}
async function dumpState(tag) {
  const state = await page.evaluate(() => ({
    url: location.href,
    userKeys: Object.keys(localStorage).filter(k => !k.startsWith('draft_')).map(k => `${k}=${(localStorage.getItem(k)||'').slice(0,60)}`),
    sessionKeys: Object.keys(sessionStorage).map(k => `${k}=${(sessionStorage.getItem(k)||'').slice(0,60)}`),
  }));
  console.log(`--- ${tag} ---`);
  console.log("url:", state.url);
  for (const k of state.userKeys) console.log(" localStorage:", k);
  for (const k of state.sessionKeys) console.log(" sessionStorage:", k);
  const body = (await page.locator("body").innerText()).toLowerCase();
  console.log(" body-has-qah1:", body.includes(`qa-h1 lifecycle ${RUN}`.toLowerCase()));
}
async function signOut() {
  await page.goto(`${BASE}/?view=settings`, { waitUntil: "domcontentloaded" }).catch(() => {});
  await page.waitForTimeout(1200);
  const portalSignOut = page.getByRole("button", { name: /sign\s?out/i }).first();
  const vis = await portalSignOut.isVisible().catch(() => false);
  console.log("signOut button visible at /?view=settings:", vis, "| url now:", page.url());
  if (vis) await portalSignOut.click();
  await page.waitForTimeout(1500);
  await dumpState("after signOut");
}

// R1 login → visit Maintenance ( establishes subscriptions )
await portalLogin(fx.residents.r1.email);
await dumpState("R1 logged in");
await page.getByRole("button", { name: /^Maintenance/ }).first().click().catch(e => console.log("maint click err:", String(e).slice(0,80)));
await page.waitForTimeout(1500);
await dumpState("R1 maintenance");

// R1 → sign out → R2 login → Maintenance
await signOut();
await portalLogin(fx.residents.r2.email);
await dumpState("R2 logged in");
await page.getByRole("button", { name: /^Maintenance/ }).first().click().catch(e => console.log("maint click err:", String(e).slice(0,80)));
await page.waitForTimeout(2000);
await dumpState("R2 maintenance");
const body = (await page.locator("body").innerText()).toLowerCase();
console.log("FINAL: R2 body contains R1 H1 ticket:", body.includes(`qa-h1 lifecycle ${RUN}`.toLowerCase()));
await browser.close();
process.exit(0);
