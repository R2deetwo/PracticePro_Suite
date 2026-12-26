import { expect, test } from '@playwright/test';

/**
 * LAYOUT VIEWPORT SPEC — APK layout program Phase 0.2/4.1 (2026-11-29).
 *
 * Device-width layout invariants for every PUBLIC page (the same
 * production-safe scope as public-smoke.spec.ts — read-only, no accounts;
 * authenticated views need the seeded staging environment, tracked as
 * DEFERRED in docs/ui-audit/apk-layout/ROUTE_MATRIX.md).
 *
 * Three profiles:
 *  - Pixel 7   (412x915, DPR 2.625 — the owner's Nigerian-market class:
 *    Transsion/Tecno/Samsung mid-range, WebView env() often unsupported)
 *  - iPhone 13 (390x844, DPR 3, env() supported)
 *  - native-inset (Pixel 7 metrics + --native-safe-top: 25px /
 *    --native-safe-bottom: 24px published on :root, simulating the
 *    MainActivity bridge on a correct build)
 *
 * Invariants (per profile, per page):
 *  (a) no element's bounding box extends beyond the viewport width
 *  (b) no horizontal scroll on <html> (documentElement.scrollWidth <= innerWidth)
 *  (c) the inset pipeline resolves to sane values (native floor never
 *      exceeds 48px top / 34px bottom — the physical-px bug class)
 *  (d) the page renders real content (not a blank shell)
 */

const PROFILES = [
  { name: 'pixel-7', viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, nativeInsets: null as null | { top: number; bottom: number } },
  { name: 'iphone-13', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, nativeInsets: null },
  { name: 'pixel-7-native-inset', viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, nativeInsets: { top: 25, bottom: 24 } },
];

const PAGES = ['/', '/vega', '/atrium'];

test.describe('layout viewport invariants', () => {
  for (const profile of PROFILES) {
    test.describe(profile.name, () => {
      test.use({
        viewport: profile.viewport,
        deviceScaleFactor: profile.deviceScaleFactor,
        isMobile: profile.isMobile,
        hasTouch: profile.hasTouch,
      });

      for (const path of PAGES) {
        test(`${path} — no horizontal overflow, nothing wider than the viewport, sane insets`, async ({ page }) => {
          await page.goto(path, { waitUntil: 'domcontentloaded' });

          // (d-first) DETERMINISTIC content wait — never a fixed sleep. The
          // landing mounts behind a lazy chunk (the Suspense fallback is a
          // blank white full-viewport div), so "splash/loader settle" as a
          // 1.5s sleep raced the chunk on slow runners and produced the
          // reported "Pixel 7 /vega empty page body" (the empty-page
          // failure was the sleep, not the product). The landing must
          // resolve REAL content; if it stays blank, THAT is a defect this
          // test still catches — through the explicit timeout below.
          await page.locator('h1').first().waitFor({ state: 'visible', timeout: 30_000 });

          if (profile.nativeInsets) {
            await page.addStyleTag({
              content: `:root { --native-safe-top: ${profile.nativeInsets.top}px; --native-safe-bottom: ${profile.nativeInsets.bottom}px; }`,
            });
            await page.waitForTimeout(200);
          }

          // (d) real content, not a blank shell (kept — the h1 above can
          // be a skeleton heading on a broken build; the body must carry
          // the actual page content)
          const bodyText = await page.locator('body').innerText({ timeout: 15_000 });
          expect(bodyText.trim().length).toBeGreaterThan(50);

          // (b) no horizontal scroll on the document
          const noHScroll = await page.evaluate(() =>
            document.documentElement.scrollWidth <= window.innerWidth + 1
          );
          expect(noHScroll, `html scrolls horizontally (${profile.name} ${path})`).toBe(true);

          // (a) no element paints beyond the viewport without a clipping
          // ancestor. Intentionally-wide children INSIDE an overflow
          // hidden/clip container (the hub's marquee ticker, carousels,
          // scroller strips) are fine — they are clipped; only unclipped
          // overflow is a real bug.
          const offenders = await page.evaluate(() => {
            const vw = window.innerWidth;
            const out: string[] = [];
            const clippedByAncestor = (el: HTMLElement): boolean => {
              let node = el.parentElement;
              while (node && node !== document.body) {
                const ox = getComputedStyle(node).overflowX;
                if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') return true;
                node = node.parentElement;
              }
              return false;
            };
            for (const el of Array.from(document.body.querySelectorAll('*')) as HTMLElement[]) {
              const rect = el.getBoundingClientRect();
              if (rect.width > 0 && (rect.right > vw + 1 || rect.left < -1)) {
                if (clippedByAncestor(el)) continue;
                const tag = el.tagName.toLowerCase();
                const cls = (el.className || '').toString().slice(0, 60);
                out.push(`${tag}.${cls} right=${Math.round(rect.right)} left=${Math.round(rect.left)}`);
                if (out.length >= 5) break;
              }
            }
            return out;
          });
          expect(offenders, `unclipped elements beyond the viewport: ${offenders.join(' | ')}`).toEqual([]);

          // (c) the inset pipeline stays sane — a published native floor of
          // >48px top / >34px bottom is the physical-px bug class (H1).
          const insets = await page.evaluate(() => {
            const el = document.createElement('div');
            el.className = 'pt-safe pb-safe';
            el.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;';
            document.body.appendChild(el);
            const cs = getComputedStyle(el);
            const out = { top: cs.paddingTop, bottom: cs.paddingBottom };
            el.remove();
            return out;
          });
          const topPx = parseFloat(insets.top) || 0;
          const bottomPx = parseFloat(insets.bottom) || 0;
          expect(topPx, `--safe-top resolved ${insets.top} (${profile.name} ${path})`).toBeLessThanOrEqual(49);
          expect(bottomPx, `--safe-bottom resolved ${insets.bottom} (${profile.name} ${path})`).toBeLessThanOrEqual(35);
        });
      }
    });
  }
});
