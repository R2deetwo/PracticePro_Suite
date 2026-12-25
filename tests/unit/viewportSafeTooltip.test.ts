// @vitest-environment jsdom
/**
 * viewportSafeTooltip.test.ts — ROUND 43 pins (2026-12-01).
 *
 * The owner reported the Immersive tooltip clipping off the right viewport
 * edge (image_8ad733 / 8ad74c) and asked for ONE reusable viewport-safe
 * tooltip standard so edge clipping stops recurring screen by screen. The
 * shared Tooltip (29 importing files) is that standard; this file pins the
 * contract:
 *
 *   - portal: the popover renders on document.body — NO ancestor
 *     overflow-hidden / overflow-x-auto container can ever clip it;
 *   - box classes: viewport-safe width ceiling (min(280px, 100vw−24px)),
 *     whitespace-normal + break-words (long copy wraps instead of forcing a
 *     single line off-screen), and the tooltip z-tier (above the document
 *     preview overlay, below system chrome);
 *   - measured clamping: anchor near the right edge → the box clamps inside
 *     the 12px collision padding; no room above → flips below; flip-below
 *     past the bottom edge → clamped to the bottom;
 *   - mouse-hover-only (no focus), so it never gets stuck on touch.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

import Tooltip from '../../src/components/Tooltip';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const rectStub = (r: Partial<DOMRect>): DOMRect =>
  ({
    x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0,
    toJSON: () => ({}),
    ...r,
  }) as DOMRect;

const setViewport = (w: number, h: number) => {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
};

function mountTooltip(text: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      React.createElement(Tooltip, {
        text,
        children: React.createElement('button', { 'data-testid': 'anchor' }, 'expand'),
      })
    );
  });
  const anchor = container.querySelector('div.relative.inline-block') as HTMLDivElement;
  expect(anchor).toBeTruthy();
  return anchor as HTMLDivElement;
}

/** Hover the anchor so the portal popover mounts. */
const hover = (anchor: HTMLElement) => {
  act(() => {
    anchor.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
};

/** The mounted portal popover (rendered on document.body). */
const findPortal = (): HTMLDivElement => {
  const portal = [...document.body.querySelectorAll('div')].find(
    (d) => (d.className || '').includes('z-[5100]')
  ) as HTMLDivElement;
  expect(portal).toBeTruthy();
  return portal;
};

/** Re-run placement with mocked measurements (resize re-clamp path). */
const reclampWith = (anchorRect: Partial<DOMRect>, portalRect: Partial<DOMRect>, vw: number, vh: number) => {
  const anchor = (container as HTMLDivElement).querySelector('div.relative.inline-block') as HTMLDivElement;
  anchor.getBoundingClientRect = () => rectStub(anchorRect);
  setViewport(vw, vh);
  const portal = findPortal();
  portal.getBoundingClientRect = () => rectStub(portalRect);
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  return portal;
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setViewport(1024, 768);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  setViewport(1024, 768);
  vi.unstubAllGlobals();
});

describe('portal + box standard', () => {
  it('renders the popover on document.body, outside any overflow container', () => {
    const anchor = mountTooltip('Immersive Mode');
    hover(anchor);
    const portal = findPortal();
    expect(portal.parentElement).toBe(document.body);
    expect((container as HTMLDivElement).contains(portal)).toBe(false);
  });

  it('uses the viewport-safe width ceiling with wrapping + word-breaking', () => {
    const anchor = mountTooltip('Some longer tooltip copy that should wrap instead of running off-screen');
    hover(anchor);
    const portal = findPortal();
    expect(portal.className).toContain('max-w-[min(280px,calc(100vw-24px))]');
    expect(portal.className).toContain('whitespace-normal');
    expect(portal.className).toContain('break-words');
    expect(portal.className).toContain('z-[5100]');
  });

  it('is hover-only — focus never pins it open (touch safety)', () => {
    const anchor = mountTooltip('Immersive Mode');
    act(() => {
      anchor.querySelector('button')?.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
    });
    const portal = [...document.body.querySelectorAll('div')].find(
      (d) => (d.className || '').includes('z-[5100]')
    );
    expect(portal).toBeUndefined();
  });
});

describe('measured viewport clamping (12px collision padding)', () => {
  it('clamps an edge-anchor tooltip inside the right edge', () => {
    // Anchor 16px wide at x=380 on a 400px viewport; tooltip 240px wide.
    // Centered left would be 380+8−120 = 268 → clamped to 400−12−240 = 148.
    const anchor = mountTooltip('Immersive Mode');
    hover(anchor);
    const portal = reclampWith(
      { left: 380, right: 396, top: 100, bottom: 116, width: 16, height: 16 },
      { width: 240, height: 30 },
      400, 768
    );
    expect(portal.style.left).toBe('148px');
    expect(portal.style.left).not.toBe('268px'); // un-clamped center would clip
    // Enough room above → stays above with the 8px gap.
    expect(portal.style.top).toBe('62px'); // 100 − 30 − 8
  });

  it('clamps the left edge symmetrically', () => {
    // Anchor at x=4 on 400px; centered left would be 4+8−120 = −108 → 12.
    const anchor = mountTooltip('Immersive Mode');
    hover(anchor);
    const portal = reclampWith(
      { left: 4, right: 20, top: 100, bottom: 116, width: 16, height: 16 },
      { width: 240, height: 30 },
      400, 768
    );
    expect(portal.style.left).toBe('12px');
  });

  it('flips below the anchor when there is no room above', () => {
    // Anchor top=5 → no room above a 30px box + 12px padding → below.
    const anchor = mountTooltip('Immersive Mode');
    hover(anchor);
    const portal = reclampWith(
      { left: 180, right: 196, top: 5, bottom: 21, width: 16, height: 16 },
      { width: 240, height: 30 },
      400, 768
    );
    expect(portal.style.top).toBe('29px'); // 21 (bottom) + 8 gap
  });

  it('never passes the bottom edge when flipped below on a short viewport', () => {
    // Anchor at bottom=760 of a 768px viewport → flipped-below top would be
    // 768+8 → clamped to 768−12−30 = 726.
    const anchor = mountTooltip('Immersive Mode');
    hover(anchor);
    const portal = reclampWith(
      { left: 180, right: 196, top: 4, bottom: 760, width: 16, height: 16 },
      { width: 240, height: 30 },
      400, 768
    );
    expect(portal.style.top).toBe('726px');
    expect(Number.parseFloat(portal.style.top)).toBeLessThanOrEqual(768 - 12 - 30);
  });
});

describe('the anti-clipping sweep', () => {
  it('the documents-page expand entry points label as Expanded view', () => {
    // Source contract (jsdom has no pdfjs): the rename shipped everywhere.
    const read = (p: string) => readFileSync(resolvePath(process.cwd(), p), 'utf-8');
    const detail = read('src/components/details/DocumentDetailView.tsx');
    // The document header (desktop) + the mobile header both expose the
    // same expand affordance through the shared ViewerIconButton label.
    expect((detail.match(/label="Expanded view"/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(detail).not.toContain('Open in immersive full-screen reader');
  });
});
