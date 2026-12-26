// @vitest-environment jsdom
/**
 * menuPrimitive.test.ts — ROUND 45 pins (2026-12-02).
 *
 * The owner reported menus still clipped (the AUTO model menu inside the
 * ALOA side panel; the Documents toolbar menu behind `overflow-x-auto`)
 * and asked for ONE consistent dropdown standard. The shared Menu
 * (src/components/ui/Menu.tsx) is that standard; this file pins:
 *
 *   - PORTAL: the panel renders on document.body — no ancestor
 *     overflow-hidden / overflow-x-auto container can ever clip it;
 *   - ONE VISUAL GRAMMAR: rounded-lg GLASS-ELEVATED panel on the
 *     systemAlert z-tier (Round 47 APK audit: body-level menus must clear
 *     the bottom nav / side panels / modal backdrops — z-61 painted BEHIND
 *     them on the Android WebView), height-capped so a long menu never
 *     runs off-screen. The surface itself is the shared glass material
 *     (.surface-glass-elevated — src/index.css GLASS MATERIAL SYSTEM;
 *     docs/design/TOKENS.md §8): the panel no longer carries its own
 *     bg/border/shadow utilities.
 *   - ROW LAW (Round 44): MenuItem rows are w-full justify-start text-left —
 *     Button's BASE justify-center can never leak into a menu row again;
 *   - MEASURED placement: below-preferred, flip-above when there is no room
 *     below, clamped on all four sides by the 12px collision padding;
 *   - CLOSE: outside click closes, Escape closes, and a click on the
 *     ANCHOR ITSELF does NOT close (the trigger toggles on its own — a
 *     menu-level close there would race and instantly reopen).
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Menu, MenuItem } from '../../src/components/ui/Menu';
import { Z_TIERS } from '../../src/overlays/constants';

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

function mountMenu(props: Partial<Parameters<typeof Menu>[0]> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const anchorRef = React.createRef<HTMLDivElement>();
  const onClose = vi.fn();
  root = createRoot(container);
  act(() => {
    root!.render(
      React.createElement(
        () => {
          const [open, setOpen] = React.useState(true);
          return React.createElement(
            'div',
            null,
            React.createElement('div', { ref: anchorRef, 'data-testid': 'anchor' }, 'trigger'),
            React.createElement(
              Menu,
              {
                anchorRef,
                open,
                onClose: () => { onClose(); setOpen(false); },
                ariaLabel: 'test menu',
                ...props,
              } as Parameters<typeof Menu>[0],
              React.createElement(MenuItem, { active: true, children: 'Newest first' }),
              React.createElement(MenuItem, { children: 'Oldest first' }),
            ),
          );
        }
      )
    );
  });
  const anchor = container.querySelector('[data-testid="anchor"]') as HTMLDivElement;
  expect(anchor).toBeTruthy();
  return { anchor, onClose };
}

/** The mounted portal panel (rendered on document.body). */
const findPanel = (): HTMLDivElement => {
  const panel = [...document.body.querySelectorAll('div')].find(
    (d) => (d.className || '').includes('z-[9999]')
  ) as HTMLDivElement;
  expect(panel).toBeTruthy();
  return panel;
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

describe('Menu — portal + one visual grammar', () => {
  it('renders the panel on document.body, outside any overflow container', () => {
    const { anchor } = mountMenu();
    expect(findPanel().parentElement).toBe(document.body);
    expect((container as HTMLDivElement).contains(findPanel())).toBe(false);
    expect(anchor).toBeTruthy();
  });

  it('carries the standard panel classes + height cap on the systemAlert tier', () => {
    mountMenu();
    const panel = findPanel();
    expect(panel.getAttribute('role')).toBe('menu');
    expect(panel.className).toContain('rounded-lg');
    // The ONE visual grammar is the shared glass material — the panel
    // consumes the token-driven surface-glass-elevated class and carries
    // NO hand-rolled bg/border/shadow utilities of its own.
    expect(panel.className).toContain('surface-glass-elevated');
    expect(panel.className).not.toContain('bg-white');
    expect(panel.className).not.toContain('dark:bg-zinc-');
    expect(panel.className).not.toContain('shadow-xl');
    expect(panel.className).not.toContain('border-slate-');
    expect(panel.className).toContain('z-[9999]');
    // jsdom normalizes calc(100vh - 24px) → calc(-24px + 100vh).
    expect(panel.style.maxHeight.replace(/\s/g, '')).toContain('calc(-24px+100vh)');
  });

  it('ROUND 47 (APK layering): the body-level panel tier clears every overlay rung it can open over', () => {
    // The tier must sit ABOVE the modal ladder (menus opened from inside a
    // modal / side panel / above the mobile bottom nav) yet stay a named
    // rung — the same tier the classic ContextMenu rides.
    expect(Z_TIERS.systemAlert).toBeGreaterThan(Z_TIERS.modal);
    expect(Z_TIERS.systemAlert).toBeGreaterThan(Z_TIERS.sidePanel);
    expect(Z_TIERS.systemAlert).toBeGreaterThan(Z_TIERS.bottomNav);
    // And it stays BELOW toasts/refresh chrome by rung or DOM order.
    expect(Z_TIERS.systemAlert).toBeLessThanOrEqual(Z_TIERS.toast);
  });

  it('MenuItem rows follow the Round 44 left-alignment law', () => {
    mountMenu();
    const panel = findPanel();
    const rows = [...panel.querySelectorAll('button')];
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.className).toContain('justify-start');
      expect(row.className).toContain('text-left');
      expect(row.className).toContain('w-full');
      // NOTE: Button's BASE always carries justify-center (correct for
      // action buttons); the row's justify-start override WINS via
      // Tailwind's lexicographic emission order — the documented
      // CONFLICT RESOLUTION mechanism in Button.tsx. So both classes appear
      // in the string; the pin is that justify-start is present.
    }
    // Active row carries the ✓ affordance; inactive does not.
    expect(rows[0].querySelector('svg')).toBeTruthy();
    expect(rows[1].querySelector('svg')).toBeNull();
  });
});

describe('Menu — measured placement laws', () => {
  it('places BELOW the anchor when there is room (6px gap)', () => {
    const { anchor } = mountMenu();
    anchor.getBoundingClientRect = () => rectStub({ top: 100, bottom: 120, left: 300, right: 360, width: 60, height: 20 });
    const panel = findPanel();
    panel.getBoundingClientRect = () => rectStub({ width: 200, height: 80, left: 0, top: 0, right: 200, bottom: 80 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(panel.style.top).toBe('126px');
    expect(panel.style.left).toBe('300px');
  });

  it('flips ABOVE the anchor when there is no room below', () => {
    setViewport(1024, 300);
    const { anchor } = mountMenu();
    anchor.getBoundingClientRect = () => rectStub({ top: 200, bottom: 220, left: 300, right: 360, width: 60, height: 20 });
    const panel = findPanel();
    panel.getBoundingClientRect = () => rectStub({ width: 200, height: 80, left: 0, top: 0, right: 200, bottom: 80 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    // 200 − 80 − 6 = 114.
    expect(panel.style.top).toBe('114px');
  });

  it('clamps to the 12px left collision padding when the anchor hugs the left edge', () => {
    const { anchor } = mountMenu();
    anchor.getBoundingClientRect = () => rectStub({ top: 100, bottom: 120, left: 0, right: 40, width: 40, height: 20 });
    const panel = findPanel();
    panel.getBoundingClientRect = () => rectStub({ width: 240, height: 80, left: 0, top: 0, right: 240, bottom: 80 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(panel.style.left).toBe('12px');
  });

  it('clamps to the right edge with align="end" (never off-screen)', () => {
    const { anchor } = mountMenu({ align: 'end' });
    anchor.getBoundingClientRect = () => rectStub({ top: 100, bottom: 120, left: 984, right: 1024, width: 40, height: 20 });
    const panel = findPanel();
    panel.getBoundingClientRect = () => rectStub({ width: 240, height: 80, left: 0, top: 0, right: 240, bottom: 80 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    // 1024 − 240 − 12 = 772.
    expect(panel.style.left).toBe('772px');
  });
});

describe('Menu — close semantics', () => {
  it('an outside mousedown closes the menu', () => {
    const { onClose } = mountMenu();
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('a mousedown on the ANCHOR does NOT close (the trigger toggles itself)', () => {
    const { anchor, onClose } = mountMenu();
    act(() => {
      anchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Escape closes the menu', () => {
    const { onClose } = mountMenu();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('a mousedown inside the panel does NOT close', () => {
    mountMenu();
    const panel = findPanel();
    const before = panel.querySelectorAll('button').length;
    act(() => {
      panel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    // Still open (panel still in the DOM with its rows).
    expect(findPanel().querySelectorAll('button').length).toBe(before);
  });
});
