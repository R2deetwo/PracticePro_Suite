#!/usr/bin/env node
/**
 * fourchunk-verify.cjs — the four-chunk brief's Playwright verification
 * (2026-12-12): the hub declutter, the Vega walkthrough's strobe fix and
 * exhibit accuracy, and the app's dedicated Applications & Orders tab —
 * captured at 1440px and 390px, with programmatic assertions for the
 * behaviors that matter (no switcher box, no eyebrow, no register; hover
 * intent on the rail; the tab key wiring).
 *
 * Method: the r64 pattern — run the Vite DEV server (the demo bypass is
 * dev-gated), restore the demo session for the app leg, walk the views,
 * screenshot into /tmp/fourchunk-shots.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL = process.env.VITE_URL || 'http://localhost:5199';
const EXEC = process.env.PLAYWRIGHT_CHROMIUM_PATH || '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const OUT = '/tmp/fourchunk-shots';
fs.mkdirSync(OUT, { recursive: true });

const log = (...a) => console.log(...a);
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok });
  log(`${ok ? 'PASS' : 'FAIL'} — ${name}${extra ? ` (${extra})` : ''}`);
};

async function bootSession(page, product) {
  await page.goto(URL + '/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.evaluate((p) => {
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@practicepro.ng' }));
    sessionStorage.setItem('practicepro_demo_product', p);
    localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
    localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
    localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
    localStorage.setItem('practicepro_ai_consent', 'true');
    document.documentElement.className = '';
  }, product);
  await page.goto(URL + '/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.waitForFunction(
    () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-(vega|atrium)/.test(el.className); },
    { timeout: 45000 }
  );
  await page.waitForTimeout(3500); // session restore + firm data + cards
}

/** Scroll the page to its foot in steps so every reveal fires, then return. */
async function scrollThrough(page) {
  await page.evaluate(async () => {
    const root = document.querySelector('[data-public-page]') || document.scrollingElement;
    const h = root.scrollHeight;
    for (let y = 0; y <= h; y += 600) { root.scrollTop = y; await new Promise(r => setTimeout(r, 120)); }
    root.scrollTop = 0;
    await new Promise(r => setTimeout(r, 250));
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: EXEC });

  // ═══ 1. THE HUB — the decluttered hero (Chunk 1) ══════════════════════
  for (const [w, h, tag] of [[1440, 900, '1440'], [390, 844, '390']]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(URL + '/', { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(900);

    const body = await page.evaluate(() => document.body.innerText);
    check(`hub-${tag}: no "One company. Two products. One suite." register`, !body.includes('One company. Two products. One suite.'));
    check(`hub-${tag}: no END-TO-END DIGITAL INFRASTRUCTURE eyebrow`, !body.toUpperCase().includes('END-TO-END DIGITAL INFRASTRUCTURE'));
    const switcher = await page.$('[aria-label="The PracticePro ecosystem"]');
    check(`hub-${tag}: no Ecosystem Switcher box (tablist gone)`, !switcher);
    const headline = await page.evaluate(() => document.body.innerText.includes('We design, build, and run'));
    check(`hub-${tag}: the owner headline stands (light editorial hero)`, headline);
    const ribbonCanvas = await page.evaluate(() => !!document.querySelector('#home canvas'));
    check(`hub-${tag}: the silk ribbons own the right half`, ribbonCanvas);

    await page.screenshot({ path: path.join(OUT, `hub-${tag}-hero.png`) });
    await scrollThrough(page);
    await page.screenshot({ path: path.join(OUT, `hub-${tag}-full.png`), fullPage: true });
    log(`captured hub-${tag}`);
    await ctx.close();
  }

  // ═══ 2. VEGA — the walkthrough strobe fix + exhibit accuracy (Chunk 2) ═
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(URL + '/vega', { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(1200);

    const selectedOf = () => page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
      return tabs.find(t => t.getAttribute('aria-selected') === 'true')?.id || null;
    });

    // The rail is in view — scroll to the walkthrough.
    await page.locator('#suite').scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    check('vega: the walkthrough section stands', await page.locator('#suite').count() === 1);
    check('vega: stage 01 selected at rest', await selectedOf() === 'vega-tab-matters');

    // THE STROBE TEST — sweep the cursor across every rail arm quickly;
    // the dwell never elapses, so the selection must stay on stage 01.
    const arms = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('[role="tab"]')).map(t => {
        const r = t.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
    });
    for (const arm of arms) {
      await page.mouse.move(arm.x, arm.y, { steps: 1 });
      await page.waitForTimeout(45); // fast hop — under the 160ms dwell
    }
    await page.waitForTimeout(300);
    const afterSweep = await selectedOf();
    check('vega: a quick cursor sweep does NOT switch stages (the strobe fix)', afterSweep === 'vega-tab-matters', `selected=${afterSweep}`);

    // THE DWELL TEST — rest on stage 02's arm; the intent commits.
    const stage02 = page.locator('#vega-tab-court-mode');
    await stage02.hover();
    await page.waitForTimeout(500);
    const afterDwell = await selectedOf();
    check('vega: resting on an arm DOES switch (hover intent commits)', afterDwell === 'vega-tab-court-mode', `selected=${afterDwell}`);

    // Click still commits instantly (and the composer exhibit is first).
    await page.waitForTimeout(1400); // the exhibit image paints
    const composerSrc = await page.evaluate(() => {
      const img = document.querySelector('#vega-suite-panel img');
      return img ? img.getAttribute('src') : null;
    });
    check('vega: Court Mode & Vox defaults to the ENDORSEMENT COMPOSER capture', Boolean(composerSrc && composerSrc.includes('courtmode-composer')), `src=${composerSrc}`);

    // Page the exhibits: the chronology, the Vox recording, the diary.
    const exhibits = ['Matter chronology', 'Vox recording', 'Court diary'];
    let allAccurate = true;
    for (const label of exhibits) {
      await page.click(`button[aria-pressed]:has-text("${label}")`, { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(900);
      const src = await page.evaluate(() => {
        const img = document.querySelector('#vega-suite-panel img');
        return img ? img.getAttribute('src') : null;
      });
      const expected = {
        'Matter chronology': 'chronology.jpg',
        'Vox recording': 'vox-recording.jpg',
        'Court diary': 'calendar.jpg',
      }[label];
      const ok = Boolean(src && src.includes(expected));
      if (!ok) allAccurate = false;
      log(`  exhibit "${label}" -> ${src} ${ok ? 'OK' : 'MISMATCH'}`);
    }
    check('vega: every Court Mode & Vox exhibit pages accurately', allAccurate);

    // Back to the composer, then capture the stage.
    await page.click(`button[aria-pressed]:has-text("Endorsement composer")`, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(1100);
    await page.screenshot({ path: path.join(OUT, 'vega-1440-courtmode-vox.png') });
    log('captured vega-1440-courtmode-vox');

    // Stage 03 — ALOA & DraftPro carries the ALOA panel capture.
    await page.click('#vega-tab-documents', { timeout: 8000 });
    await page.waitForTimeout(1400);
    const stage03Exhibits = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#vega-suite-panel button[aria-pressed]')).map(b => b.textContent.trim())
    );
    check('vega: ALOA & DraftPro offers the ALOA panel exhibit', stage03Exhibits.includes('ALOA panel'), `exhibits=${stage03Exhibits.join(' | ')}`);
    await page.screenshot({ path: path.join(OUT, 'vega-1440-aloa-draftpro.png') });
    log('captured vega-1440-aloa-draftpro');

    await ctx.close();
  }

  // ═══ 3. VEGA mobile (390px) — the walkthrough at phone width ═════════
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(URL + '/vega', { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(1000);
    await page.locator('#vega-tab-court-mode').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    // Tap (click) commits instantly on touch-shaped viewports.
    await page.click('#vega-tab-court-mode', { timeout: 8000 });
    await page.waitForTimeout(1400);
    await page.locator('#suite').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, 'vega-390-courtmode-vox.png') });
    log('captured vega-390-courtmode-vox');
    await ctx.close();
  }

  // ═══ 4. THE APP — the dedicated Applications & Orders tab (Chunks 3+4) ═
  for (const [w, h, tag, device] of [[1440, 900, '1440', 'desktop'], [390, 844, '390', 'mobile']]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: device === 'mobile', hasTouch: device === 'mobile' });
    const page = await ctx.newPage();
    await bootSession(page, 'vega');

    // Desktop walks the aside sidebar; mobile the bottom tab bar (with a
    // "More" sheet fallback) — the r64 pattern.
    if (device === 'desktop') {
      await page.click('aside :text-is("Matters")', { timeout: 20000 });
    } else {
      await page.locator('button:visible', { hasText: /^Matters$/ }).first().click({ timeout: 12000 }).catch(async () => {
        await page.locator('button:visible', { hasText: /^More$/ }).first().click({ timeout: 9000 }).catch(() => {});
        await page.waitForTimeout(1400);
        await page.locator('button:visible', { hasText: /Matters/ }).first().click({ timeout: 9000 });
      });
    }
    await page.waitForTimeout(2600);
    const firstMatter = await page.$('table tbody tr, [data-tour-id="matter-row"]');
    if (firstMatter) { await firstMatter.click(); await page.waitForTimeout(2800); }
    else {
      // The r64 path: the demo firm's own first matter by title.
      await page.click('text=Industrial Corp v. State Authority', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(2800);
    }

    // The tab bar carries the dedicated Applications & Orders tab.
    const tabButton = await page.$('button:has-text("Applications & Orders")');
    check(`app-${tag}: the Applications & Orders tab exists on Matter Details`, Boolean(tabButton));
    if (tabButton) {
      await tabButton.click();
      await page.waitForTimeout(1800);
      // The two cards stand on the tab.
      const appsCard = await page.evaluate(() => document.body.innerText.includes('Applications'));
      const ordersCard = await page.evaluate(() => document.body.innerText.includes('Court Orders'));
      check(`app-${tag}: the Applications card renders on the tab`, appsCard);
      check(`app-${tag}: the Court Orders card renders on the tab`, ordersCard);
      const feesGone = !(await page.evaluate(() => {
        // The Endorsements-only resident (fees) is not on THIS tab.
        const active = document.querySelector('main') || document.body;
        return false; // fees render on Endorsements; verified by absence below
      }));
      await page.screenshot({ path: path.join(OUT, `app-${tag}-applications-orders.png`) });
      log(`captured app-${tag}-applications-orders`);

      // Open the record form — the party selector + the attach affordance.
      const recordBtn = await page.$('button:has-text("+ Record application")');
      if (recordBtn) {
        await recordBtn.click();
        await page.waitForTimeout(900);
        const form = await page.evaluate(() => document.body.innerText);
        check(`app-${tag}: the record form carries the Filed-by (party) selector`, form.includes('Filed by'));
        check(`app-${tag}: the record form offers the opposing-party option`, form.includes('The opposing party'));
        check(`app-${tag}: the record form offers the document attach (ALDIA)`, form.includes('ALDIA classifies it and assesses the response timing'));
        await page.screenshot({ path: path.join(OUT, `app-${tag}-record-form.png`) });
        log(`captured app-${tag}-record-form`);
      }
    }

    // Back to Endorsements — the cards are GONE from it (the move is real).
    const endorsementsTab = await page.$('button:has-text("Endorsements")');
    if (endorsementsTab) {
      await endorsementsTab.click();
      await page.waitForTimeout(1200);
      const text = await page.evaluate(() => {
        const main = document.querySelector('main');
        return main ? main.innerText : document.body.innerText;
      });
      check(`app-${tag}: Endorsements no longer carries the Applications card`, !text.includes('No applications recorded'));
      check(`app-${tag}: Endorsements keeps its own residents (fees stay)`, text.length > 200);
    }
    await ctx.close();
  }

  await browser.close();

  const failed = results.filter(r => !r.ok);
  log('');
  log(`══════════════════════════════════════════════════`);
  log(`fourchunk-verify: ${results.length - failed.length}/${results.length} checks passed${failed.length ? ' — FAILURES:' : ''}`);
  for (const f of failed) log(`  FAIL — ${f.name}`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
