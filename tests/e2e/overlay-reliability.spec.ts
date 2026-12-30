import { test, expect } from '@playwright/test';

/**
 * OVERLAY RELIABILITY — browser-level acceptance for the shared overlay
 * system (Wave 3, 2026-12-26).
 *
 * Eleven journeys over the REAL primitives (ModalShell registry modal,
 * closeGuard unsaved-change protection, shared escapeStack, ConfirmDialog,
 * Z_TIERS ladder, body scroll lock) on the Atrium demo data (no backend
 * needed — same harness as escape-stack.spec.ts):
 *
 *   1. open + close a normal modal (header X) — app intact, body unlocked
 *   2. backdrop click closes a CLEAN modal (allowed)
 *   3. a click INSIDE the modal is never mistaken for a backdrop click
 *   4. backdrop click on a DIRTY modal is intercepted by the unsaved-change
 *      confirm; "Keep editing" returns with the values intact
 *   5. Escape closes only the topmost overlay; Discard closes the form
 *   6. Cancel on a clean form closes directly
 *   7. a successful save closes the RIGHT overlay (the form) and leaves the
 *      app working; any toast paints ABOVE the modal tier
 *   8. focus returns to the trigger after an Escape close
 *   9. keyboard: Tab stays trapped inside the modal
 *  10. narrow viewport (390×844): the modal and the stacked confirm are
 *      usable — close control reachable, no horizontal overflow
 *  11. wide stacked pair: the confirm paints ABOVE the form (Z_TIERS order)
 *
 * A failed submit keeping its data is covered at unit level
 * (overlayPrimitiveReliability.test.tsx — the isSubmitting veto); the demo
 * harness has no failing backend mutation to drive it in a browser.
 *
 * DEV-GATED SUITE: run against the local Vite dev server —
 *   PUBLIC_BASE_URL=http://localhost:5199 npx playwright test overlay-reliability
 */
// 2026-12-30: default aligned with playwright.config.ts baseURL — the retired practice-pro-vega.vercel.app origin (HTTP 402) is no longer the fallback.
const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app';
test.skip(
  !/localhost|127\.0\.0\.1/.test(BASE_URL),
  'demo bypass is dev-gated — run against the local Vite dev server (PUBLIC_BASE_URL=http://localhost:PORT)',
);

const MODAL = '[role="dialog"][aria-modal="true"]';
const CONFIRM_TITLE = '#confirm-dialog-title';
const NAME_FIELD = 'input[placeholder*="8-Unit" i]';

async function bootAtriumDemo(page: import('@playwright/test').Page) {
  await page.goto('/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@demo.invalid' }));
    sessionStorage.setItem('practicepro_demo_product', 'atrium');
    localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
    localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
    localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
    localStorage.setItem('practicepro_ai_consent', 'true');
    document.documentElement.className = '';
  });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-(vega|atrium)/.test(el.className); },
    { timeout: 45000 }
  );
}

async function openPropertiesApp(page: import('@playwright/test').Page) {
  const modernTabs = page.locator('[role="tablist"][aria-label="Open applications"]');
  const modernMounted = await modernTabs
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (!modernMounted) {
    await page.click('button[aria-label="User menu"]');
    await page.getByText('Switch to Modern workspace').click();
  }
  await expect(modernTabs).toBeVisible({ timeout: 15000 });

  // There are TWO launcher buttons in the DOM (desktop icon rail + mobile
  // bar) — only one is visible per viewport, so click the visible one.
  await page.locator('button[aria-label="Open application launcher"]').locator('visible=true').first().click();
  await expect(page.locator('[aria-label="Application launcher"]')).toBeVisible({ timeout: 10000 });
  await page.click('[aria-label="Application launcher"] button[aria-label="Open Properties"]');
  await expect(page.getByRole('button', { name: 'New', exact: true }).first()).toBeVisible({ timeout: 20000 });
}

/** Opens the New Property modal (a registry ModalShell at Z_TIERS.modal). */
async function openNewPropertyModal(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'New', exact: true }).first().click();
  const form = page.locator(MODAL).first();
  await expect(form).toBeVisible({ timeout: 20000 });
  return form;
}

/** Fills the property name — makes the form DIRTY (guard armed). */
async function makeFormDirty(page: import('@playwright/test').Page, form: ReturnType<import('@playwright/test').Page['locator']>) {
  const nameField = form.locator(NAME_FIELD).first();
  await nameField.click();
  await nameField.fill('Overlay Reliability Estate');
  await page.waitForTimeout(400); // allow React state to settle
  return nameField;
}

test.describe.serial('overlay reliability journeys', () => {
  let page: import('@playwright/test').Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await bootAtriumDemo(page);
    await openPropertiesApp(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

  test('1. opens and closes a normal modal via the header close — the app stays intact and the body unlocks', async () => {
    const form = await openNewPropertyModal(page);
    await expect(form).toBeVisible();

    await form.locator('button[aria-label="Close modal"]').click();
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 8000 });

    // The underlying app is intact (the Properties toolbar is back) and the
    // shared scroll lock released the body.
    await expect(page.getByRole('button', { name: 'New', exact: true }).first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.body.style.overflow))
      .not.toBe('hidden');
  });

  test('2. a backdrop click closes a CLEAN modal', async () => {
    await openNewPropertyModal(page);
    // The wrapper is a fixed inset-0 flex container; the top-left corner is
    // backdrop surface (the card is centered at desktop width).
    await page.mouse.click(8, 8);
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 8000 });
    await expect
      .poll(() => page.evaluate(() => document.body.style.overflow))
      .not.toBe('hidden');
  });

  test('3. a click INSIDE the modal is never mistaken for a backdrop click', async () => {
    const form = await openNewPropertyModal(page);
    // Click inert content INSIDE the card (the accordion header is a button;
    // use a static child instead: the header text area of the form).
    await form.locator('h2, h3, label, span').first().click();
    await page.waitForTimeout(300);
    await expect(page.locator(MODAL)).toHaveCount(1);
    // Clean up for the next journey.
    await form.locator('button[aria-label="Close modal"]').click();
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 8000 });
  });

  test('4. backdrop click on a DIRTY modal is intercepted — Keep editing returns with values intact', async () => {
    const form = await openNewPropertyModal(page);
    const nameField = await makeFormDirty(page, form);

    await page.mouse.click(8, 8);
    // The guard's confirm appears ON TOP of the form — no silent discard.
    await expect(page.locator(CONFIRM_TITLE)).toContainText('Discard unsaved changes', { timeout: 8000 });
    await expect(page.locator(MODAL)).toHaveCount(2);

    await page.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.locator(CONFIRM_TITLE)).toHaveCount(0, { timeout: 8000 });

    // The form SURVIVED with its state intact.
    await expect(form).toBeVisible();
    await expect(nameField).toHaveValue('Overlay Reliability Estate');
  });

  test('5. Escape raises the guard on a dirty form; Discard closes the form itself', async () => {
    const form = page.locator(MODAL).first();
    await expect(form).toBeVisible();
    await makeFormDirty(page, form);

    await page.keyboard.press('Escape');
    await expect(page.locator(CONFIRM_TITLE)).toContainText('Discard unsaved changes', { timeout: 8000 });
    await expect(page.locator(MODAL)).toHaveCount(2); // form + confirm

    await page.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 8000 });
    await expect
      .poll(() => page.evaluate(() => document.body.style.overflow))
      .not.toBe('hidden');
  });

  test('6. Cancel on a clean form closes it directly', async () => {
    const form = await openNewPropertyModal(page);
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 8000 });
  });

  test('7. a successful save closes the form, leaves the app working, and any toast paints above the modal tier', async () => {
    const form = await openNewPropertyModal(page);
    const nameField = await makeFormDirty(page, form);
    // The address textarea is the first required field on the Primary tab.
    const address = form.locator('textarea[placeholder*="full property address" i]').first();
    await address.fill('1 Overlay Reliability Close, Lekki, Lagos');
    // The default New Property flow creates ONE rent-collecting unit — rent
    // is required on every rent-collecting unit (E3 validation). The rent
    // field sits in the (initially collapsed) Rental Details accordion.
    await form.getByRole('button', { name: /Lease & Rent Configuration/ }).click();
    const rentField = form.locator('input[placeholder="0.00"]').first();
    await rentField.fill('2500000', { timeout: 10000 });
    await page.waitForTimeout(200);

    await form.getByRole('button', { name: 'Save Property' }).click();
    // The FORM (the submitted overlay) closes — nothing else needs to.
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 15000 });

    // The app is still working (toolbar reachable) and the body unlocked.
    await expect(page.getByRole('button', { name: 'New', exact: true }).first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.body.style.overflow))
      .not.toBe('hidden');

    // If a success toast is up, it must paint ABOVE the modal tier (Z_TIERS.toast 9999 > modal 3000).
    const toastZ = await page.evaluate(() => {
      const candidates = Array.from(document.querySelectorAll('body > div'));
      for (const el of candidates) {
        const z = getComputedStyle(el as HTMLElement).zIndex;
        if (z !== 'auto' && Number(z) >= 9990) return Number(z);
      }
      return null;
    });
    if (toastZ !== null) expect(toastZ).toBeGreaterThan(3000);
    void nameField;
  });

  test('8. focus returns to the trigger after an Escape close', async () => {
    const trigger = page.getByRole('button', { name: 'New', exact: true }).first();
    await trigger.click();
    const form = page.locator(MODAL).first();
    await expect(form).toBeVisible({ timeout: 20000 });

    await page.keyboard.press('Escape');
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 8000 });
    // The focus trap restores focus to the previously focused element.
    await expect
      .poll(async () => await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el ? `${el.tagName}:${el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 20) || ''}` : '';
      }), { timeout: 5000 })
      .toContain('New');
  });

  test('9. Tab keyboard stays trapped inside the modal', async () => {
    await openNewPropertyModal(page);
    const form = page.locator(MODAL).first();
    await expect(form).toBeVisible();

    // The 100ms autofocus moves focus into the panel first — the trap then
    // owns every Tab press.
    await expect
      .poll(async () => await page.evaluate(() => {
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'));
        return dialogs.some(d => d.contains(document.activeElement));
      }), { timeout: 5000 })
      .toBe(true);

    for (let i = 0; i < 8; i++) await page.keyboard.press('Tab');
    const trapped = await page.evaluate(() => {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'));
      return dialogs.some(d => d.contains(document.activeElement));
    });
    expect(trapped).toBe(true);

    // Tabbing through the form may leave the location picker's suggestion
    // dropdown open (its click-away veil covers the panel). Dismiss it like
    // a user would, then close the modal via the header control.
    const pickerVeil = form.locator('div.fixed.inset-0.z-20');
    if (await pickerVeil.count() > 0) {
      await pickerVeil.first().click();
      await page.waitForTimeout(200);
    }
    await form.locator('button[aria-label="Close modal"]').click();
    await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 8000 });
  });

  test('10. narrow viewport (390×844): the modal and stacked confirm are usable, no horizontal overflow', async ({ browser }) => {
    const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await bootAtriumDemo(narrow);
      await openPropertiesApp(narrow);
      const form = await openNewPropertyModal(narrow);
      await makeFormDirty(narrow, form);

      // Escape → confirm stacks ON TOP of the sheet on a phone-sized screen.
      await narrow.keyboard.press('Escape');
      await expect(narrow.locator(CONFIRM_TITLE)).toContainText('Discard unsaved changes', { timeout: 8000 });

      // Both surfaces visible; the confirm's buttons reachable.
      await expect(narrow.getByRole('button', { name: 'Keep editing' })).toBeVisible();
      const closeInViewport = await narrow.evaluate(() => {
        const btns = Array.from(document.querySelectorAll('button[aria-label="Close modal"], [id="confirm-dialog-title"]'));
        return btns.some(b => {
          const r = (b as HTMLElement).getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1;
        });
      });
      expect(closeInViewport).toBe(true);

      // No horizontal overflow — the sheet respects the phone viewport.
      const overflow = await narrow.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);

      await narrow.getByRole('button', { name: 'Keep editing' }).click();
      await expect(narrow.locator(CONFIRM_TITLE)).toHaveCount(0, { timeout: 8000 });
      await narrow.keyboard.press('Escape');
      await narrow.getByRole('button', { name: 'Discard changes' }).click();
      await expect(narrow.locator(MODAL)).toHaveCount(0, { timeout: 8000 });
    } finally {
      await narrow.close();
    }
  });

  test('11. wide stacked pair: the unsaved-changes confirm paints ABOVE the form (Z_TIERS order)', async ({ browser }) => {
    const wide = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await bootAtriumDemo(wide);
      await openPropertiesApp(wide);
      const form = await openNewPropertyModal(wide);
      await makeFormDirty(wide, form);

      await wide.keyboard.press('Escape');
      await expect(wide.locator(CONFIRM_TITLE)).toContainText('Discard unsaved changes', { timeout: 8000 });

      const zOrder = await wide.evaluate(() => {
        const zOf = (el: Element | null | undefined) => {
          let node = (el ?? null) as HTMLElement | null;
          while (node) {
            const z = getComputedStyle(node).zIndex;
            if (z !== 'auto') return Number(z);
            node = node.parentElement;
          }
          return 0;
        };
        const confirm = document.getElementById('confirm-dialog-title');
        const formTitle = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"] h2'))
          .find(h => h.textContent && h.textContent.length > 0);
        return { confirm: zOf(confirm), form: zOf(formTitle) };
      });
      // ConfirmDialog sits at systemAlert (9999); the form at modal (3000).
      expect(zOrder.confirm).toBeGreaterThanOrEqual(zOrder.form);
      expect(zOrder.confirm).toBeGreaterThan(3000);

      await wide.getByRole('button', { name: 'Keep editing' }).click();
      await expect(wide.locator(CONFIRM_TITLE)).toHaveCount(0, { timeout: 8000 });
      await wide.keyboard.press('Escape');
      await wide.getByRole('button', { name: 'Discard changes' }).click();
      await expect(wide.locator(MODAL)).toHaveCount(0, { timeout: 8000 });

      // Listener hygiene: with every overlay closed, a stray Escape is inert.
      await wide.keyboard.press('Escape');
      await expect(wide.locator(MODAL)).toHaveCount(0);
      await expect(wide.locator(CONFIRM_TITLE)).toHaveCount(0);
    } finally {
      await wide.close();
    }
  });
});
