/**
 * errorSanitizer — COMPONENT test (jsdom, the house harness).
 *
 * Renders the REAL GlobalErrorBoundary with a child that throws the EXACT
 * incident error from 2026-12-21 (the disabled Convex deployment message
 * with free-plan billing language, vendor support address and request ID)
 * and asserts, against the rendered DOM:
 *
 *   1. Production mode: NONE of the protected infrastructure detail appears
 *      anywhere in the DOM — the diagnostics panel shows only the
 *      deterministic code + safe reference.
 *   2. The friendly copy stays calm and correct.
 *   3. Development mode: the raw log remains available to the developer
 *      console audience (that is its purpose).
 *
 * React Testing Library is not a dependency of this repo — this follows the
 * sentryPhase2Render pattern (createRoot + act).
 */
// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import GlobalErrorBoundary from '../../src/components/GlobalErrorBoundary';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

// The EXACT incident error (probed live against the disabled deployment on
// 2026-12-21), as the browser client surfaces it.
const INCIDENT_ERROR = new Error(
  '[CONVEX Q(myFunctions:verifyLogin)] Convex server error: You have exceeded the free plan limits, so your deployments have been disabled. Please upgrade to a Pro plan or reach out to us at support@convex.dev for help. (Request ID: 8f3a1c2b4d5e6f70).'
);

const PROTECTED_FRAGMENTS = [
  '[CONVEX',
  'myFunctions:verifyLogin',
  'Request ID',
  '8f3a1c2b4d5e6f70',
  'free plan',
  'Pro plan',
  'support@convex.dev',
  'deployments have been disabled',
];

const ThrowingChild: React.FC = () => {
  throw INCIDENT_ERROR;
};

describe('GlobalErrorBoundary diagnostics (rendered DOM)', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    // React logs caught errors via console.error — silence for a clean run.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    if (root) {
      act(() => { root!.unmount(); });
      root = null;
    }
    container?.remove();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const renderBoundary = () => {
    root = createRoot(container!);
    act(() => {
      root!.render(
        React.createElement(GlobalErrorBoundary, null, React.createElement(ThrowingChild))
      );
    });
  };

  const openDiagnostics = () => {
    const buttons = Array.from(container.querySelectorAll('button'));
    const btn = buttons.find(b => (b.textContent || '').includes('Technical Diagnostics'));
    expect(btn, 'Technical Diagnostics toggle').toBeTruthy();
    act(() => { btn!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  };

  it('production mode: protected infrastructure detail NEVER appears in the DOM', () => {
    vi.stubEnv('DEV', false as unknown as boolean);
    vi.stubEnv('PROD', true as unknown as boolean);

    renderBoundary();
    expect(container.textContent).toContain("We've hit a slight operational bump");

    openDiagnostics();

    const html = container.innerHTML.toLowerCase();
    for (const frag of PROTECTED_FRAGMENTS) {
      expect(html, `must not contain "${frag}"`).not.toContain(frag.toLowerCase());
    }
    // …but it DOES show the safe, correlatable diagnostics.
    expect(container.textContent).toContain('Diagnostic code: ERR-SVC-503');
    expect(container.textContent).toMatch(/Reference: EP-[0-9a-f]{8}/);
  });

  it('development mode: the raw log stays available to the developer audience', () => {
    vi.stubEnv('DEV', true as unknown as boolean);

    renderBoundary();
    openDiagnostics();

    const text = container.textContent || '';
    expect(text).toContain('free plan'); // dev-only: the raw payload is the point
    expect(text).toContain('support@convex.dev');
  });
});
