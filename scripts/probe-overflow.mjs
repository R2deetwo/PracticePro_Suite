// Probe: find the widest overflowing element on /portal/tenant/login at 390px.
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:4173";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.addInitScript(() => {
  try {
    localStorage.setItem("practicepro_cookie_consent", "true");
    localStorage.setItem("practicepro_terms_accepted_version", "2026-07-27-v4");
  } catch {}
});
await page.goto(`${BASE}/portal/tenant/login`, { waitUntil: "domcontentloaded" });
await page.locator(".splash-screen").waitFor({ state: "detached", timeout: 25000 }).catch(() => {});
await page.waitForTimeout(1500);
const report = await page.evaluate(() => {
  const vw = window.innerWidth;
  const doc = document.documentElement;
  const wide = [];
  for (const el of document.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 || r.width > vw + 1) {
      wide.push({
        tag: el.tagName.toLowerCase(),
        cls: String(el.className || "").slice(0, 80),
        w: Math.round(r.width),
        right: Math.round(r.right),
      });
    }
  }
  return { vw, scrollW: doc.scrollWidth, overflow: doc.scrollWidth - vw, wide: wide.slice(0, 12) };
});
console.log(JSON.stringify(report, null, 2));
await browser.close();
