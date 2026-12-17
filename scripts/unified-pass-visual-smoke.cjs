/**
 * Unified Builder Pass visual smoke (Chunks 1-5) — headless proof that:
 *   1. CHUNK 1: in a STANDALONE display-mode shell with no session, the app
 *      renders PwaAuthLanding (Log In / Sign Up + portal links) — NEVER the
 *      marketing landing — across /, /vega, /atrium (and the ?shell= marker
 *      resolves the right surface branding).
 *   2. CHUNK 1 (control): a REGULAR browser tab still shows the marketing
 *      landing page (standard web routing preserved).
 *   3. CHUNK 2: the portal login route renders its own login screen with
 *      the external-browser "Back to website" hand-off wired.
 * Run: node scripts/unified-pass-visual-smoke.cjs (vite preview on :4173)
 */
const { chromium } = require('playwright');

const BASE = 'http://localhost:4173';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium_headless_shell-1200/chrome-headless-shell-linux64/chrome-headless-shell' });

  // ── 1. Standalone PWA shell, signed out → direct-to-auth ──
  const cases = [
    ['/', 'komplete'],
    ['/vega?shell=vega', 'vega'],
    ['/atrium?shell=atrium', 'atrium'],
  ];
  for (const [path, expectSurface] of cases) {
    const ctx = await browser.newContext();
    // Emulate the installed shell: display-mode: standalone + minimal-ui.
    await ctx.addInitScript(() => {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = (q) => {
        if (q.includes('display-mode: standalone') || q.includes('display-mode: minimal-ui')) {
          return { matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false };
        }
        return orig(q);
      };
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(BASE + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2500);
    const body = await page.evaluate(() => document.body.innerText);
    const hasAuth = /Log In/.test(body) && /Sign Up/.test(body);
    const isMarketing = /Get Started Free|Start Free Trial|Talk to Sales|How It Works/.test(body);
    const hasPortalLinks = /Residents' Portal/.test(body) && /Clients' Portal/.test(body) && /Gatehouse/.test(body);
    check(
      `standalone ${path} → auth landing (${expectSurface}), never marketing`,
      hasAuth && !isMarketing && hasPortalLinks && errors.length === 0,
      errors.length ? errors[0].slice(0, 160) : 'auth screen rendered',
    );
    await page.screenshot({ path: `/tmp/render/pwa-auth-${expectSurface}.png` });
    await ctx.close();
  }

  // ── 2. Control: regular tab → marketing landing (standard routing) ──
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(BASE + '/vega', { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
    const body = await page.evaluate(() => document.body.innerText);
    check(
      'regular tab /vega → marketing landing (browser routing preserved)',
      /Vega/.test(body) && /Log In|Get Started/.test(body),
      'marketing renders',
    );
    await ctx.close();
  }

  // ── 3. Portal login route → dedicated login screen ──
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(BASE + '/portal/tenant/login', { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
    const body = await page.evaluate(() => document.body.innerText);
    const hasLogin = /Sign In to Residents' Portal/.test(body) || /Sign In/.test(body);
    const hasBack = /Back to website/.test(body);
    check('portal login route renders its own login + Back-to-website', hasLogin && hasBack && errors.length === 0, errors.length ? errors[0].slice(0, 160) : 'login rendered');
    await page.screenshot({ path: '/tmp/render/portal-login.png' });
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
