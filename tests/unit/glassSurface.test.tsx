// @vitest-environment jsdom
/**
 * glassSurface.test.tsx — the GlassSurface primitive contract.
 *
 * GlassSurface (src/components/ui/GlassSurface.tsx) is the React face of
 * the GLASS MATERIAL SYSTEM: ONE element carrying the semantic material
 * class for the requested strength. This pins:
 *
 *   - DEFAULT: strength 'standard' (navigation chrome is the default
 *     consumer) rendered as a <div class="surface-glass-standard">;
 *   - STRENGTH: every semantic strength maps to its material class;
 *   - TAG: the `as` union (div/aside/nav/header/section) renders the real
 *     element so nav chrome stays semantic (aside for the icon rail);
 *   - PASSTHROUGH: className merges after the material class (component
 *     utilities can compose), aria / data / event handlers forward, and
 *     refs land on the rendered element (portal consumers measure it);
 *   - TOKENS: the designTokens constants alias the same class strings.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GlassSurface } from '../../src/components/ui/GlassSurface';
import {
  GLASS_ELEVATED,
  GLASS_FLOATING,
  GLASS_MODAL,
  GLASS_NAV,
  GLASS_STANDARD,
  GLASS_SUBTLE,
} from '../../src/utils/designTokens';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

type DataAttrs = { [key: `data-${string}`]: string };

function render(props: React.ComponentProps<typeof GlassSurface> & DataAttrs) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const ref = React.createRef<HTMLElement>();
  act(() => {
    root!.render(<GlassSurface {...props} ref={ref} />);
  });
  const el = container.firstElementChild as HTMLElement;
  return { el, ref };
}

describe('GlassSurface — strength mapping', () => {
  it('defaults to the standard material on a div (navigation chrome)', () => {
    const { el } = render({ 'data-testid': 'g' });
    expect(el.tagName).toBe('DIV');
    expect(el.className).toBe('surface-glass-standard');
  });

  it('maps every semantic strength to its material class', () => {
    expect(render({ strength: 'subtle' }).el.className).toBe('surface-glass-subtle');
    expect(render({ strength: 'standard' }).el.className).toBe('surface-glass-standard');
    expect(render({ strength: 'elevated' }).el.className).toBe('surface-glass-elevated');
    expect(render({ strength: 'modal' }).el.className).toBe('surface-glass-modal');
  });
});

describe('GlassSurface — semantic element', () => {
  it('renders the requested tag (the icon rail is a real <aside>)', () => {
    const { el } = render({ as: 'aside', 'aria-label': 'Primary navigation rail' });
    expect(el.tagName).toBe('ASIDE');
    expect(el.getAttribute('aria-label')).toBe('Primary navigation rail');
  });

  it('renders nav / header / section variants', () => {
    expect(render({ as: 'nav' }).el.tagName).toBe('NAV');
    expect(render({ as: 'header' }).el.tagName).toBe('HEADER');
    expect(render({ as: 'section' }).el.tagName).toBe('SECTION');
  });
});

describe('GlassSurface — passthrough behaviour', () => {
  it('merges caller className AFTER the material class', () => {
    const { el } = render({ className: 'hidden md:flex w-14 flex-col' });
    expect(el.className).toBe('surface-glass-standard hidden md:flex w-14 flex-col');
  });

  it('forwards refs (portal consumers measure the panel)', () => {
    const { ref, el } = render({ as: 'div' });
    expect(ref.current).toBe(el);
  });

  it('forwards event handlers and data attributes', () => {
    const onClick = vi.fn();
    const { el } = render({ onClick, 'data-material-surface': 'rail' });
    expect(el.getAttribute('data-material-surface')).toBe('rail');
    act(() => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders children inside the material', () => {
    const { el } = render({ children: <span id="kid">content</span> });
    expect(el.querySelector('#kid')?.textContent).toBe('content');
  });
});

describe('GlassSurface — token constants', () => {
  it('the designTokens constants alias the material classes', () => {
    expect(GLASS_SUBTLE).toBe('surface-glass-subtle');
    expect(GLASS_STANDARD).toBe('surface-glass-standard');
    expect(GLASS_ELEVATED).toBe('surface-glass-elevated');
    expect(GLASS_MODAL).toBe('surface-glass-modal');
    // Semantic aliases (the spelling used at call sites).
    expect(GLASS_NAV).toBe(GLASS_STANDARD);
    expect(GLASS_FLOATING).toBe(GLASS_ELEVATED);
  });
});
