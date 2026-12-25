/**
 * Workspace mode contract tests (Round 2 foundation).
 *
 * Classic must stay the default and the preference must be per-user so a
 * shared device can never show one account's Modern choice to another.
 */
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import {
  loadWorkspaceMode,
  saveWorkspaceMode,
  canUseModernWorkspace,
  isModernDefaultProduct,
  WORKSPACE_MODE_LABEL,
} from '../../src/workspace/workspaceMode';
import {
  loadSplitRatio,
  saveSplitRatio,
  MIN_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
} from '../../src/workspace/workspacePreferences';

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('workspace mode storage', () => {
  it('defaults to classic for a new user', () => {
    expect(loadWorkspaceMode('user_a')).toBe('classic');
  });

  it('round-trips the modern preference per user', () => {
    saveWorkspaceMode('user_a', 'modern');
    expect(loadWorkspaceMode('user_a')).toBe('modern');
    // Another account on the same device keeps its own preference.
    expect(loadWorkspaceMode('user_b')).toBe('classic');
  });

  it('ignores unknown stored values', () => {
    window.localStorage.setItem('practicepro_workspace_mode_user_a', 'holographic');
    expect(loadWorkspaceMode('user_a')).toBe('classic');
  });

  it('falls back to classic when storage throws', () => {
    const spy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(loadWorkspaceMode('user_a')).toBe('classic');
    spy.mockRestore();
  });

  it('saving never throws when storage is unavailable', () => {
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => saveWorkspaceMode('user_a', 'modern')).not.toThrow();
    spy.mockRestore();
  });

  it('labels both modes for the account menu', () => {
    expect(WORKSPACE_MODE_LABEL.classic).toBe('Classic workspace');
    expect(WORKSPACE_MODE_LABEL.modern).toBe('Modern workspace');
  });
});

describe('ATRIUM §8 — product-aware Modern default', () => {
  it('a brand-new Atrium user defaults to MODERN (no stored key)', () => {
    expect(loadWorkspaceMode('new_atrium_user', { defaultForProduct: 'property' })).toBe('modern');
  });

  it('a brand-new Vega/Komplete/Sentry user still defaults to CLASSIC', () => {
    expect(loadWorkspaceMode('new_vega_user', { defaultForProduct: 'legal' })).toBe('classic');
    expect(loadWorkspaceMode('new_komplete_user', { defaultForProduct: 'unified' })).toBe('classic');
    expect(loadWorkspaceMode('new_sentry_user', { defaultForProduct: 'sentry' })).toBe('classic');
    expect(loadWorkspaceMode('new_unknown_user', { defaultForProduct: null })).toBe('classic');
  });

  it('a STORED preference ALWAYS wins — explicit Classic on an Atrium user is sticky', () => {
    saveWorkspaceMode('atrium_classic_user', 'classic');
    expect(loadWorkspaceMode('atrium_classic_user', { defaultForProduct: 'property' })).toBe('classic');
    saveWorkspaceMode('vega_modern_user', 'modern');
    expect(loadWorkspaceMode('vega_modern_user', { defaultForProduct: 'legal' })).toBe('modern');
  });

  it('isModernDefaultProduct covers atrium/property/shortlet only', () => {
    expect(isModernDefaultProduct('atrium')).toBe(true);
    expect(isModernDefaultProduct('property')).toBe(true);
    expect(isModernDefaultProduct('shortlet')).toBe(true);
    expect(isModernDefaultProduct('vega')).toBe(false);
    expect(isModernDefaultProduct('komplete')).toBe(false);
    expect(isModernDefaultProduct('sentry')).toBe(false);
    expect(isModernDefaultProduct('unified')).toBe(false);
    expect(isModernDefaultProduct(null)).toBe(false);
  });

  it('the provider supplies the resolved product (hydration-safe default)', () => {
    const ctx = __read('src/workspace/WorkspaceModeContext.tsx');
    expect(ctx).toContain('isProductResolved ? product : null');
  });
});

describe('split pane ratio persistence (Round 4)', () => {
  it('defaults to 32% and clamps to the governed band', () => {
    expect(loadSplitRatio('user_a')).toBe(32);
    saveSplitRatio('user_a', 5);
    expect(loadSplitRatio('user_a')).toBe(MIN_SPLIT_RATIO);
    saveSplitRatio('user_a', 90);
    expect(loadSplitRatio('user_a')).toBe(MAX_SPLIT_RATIO);
    saveSplitRatio('user_a', 41.6);
    expect(loadSplitRatio('user_a')).toBe(42);
  });

  it('ignores corrupt stored values', () => {
    window.localStorage.setItem('practicepro_workspace_split_user_a', 'half');
    expect(loadSplitRatio('user_a')).toBe(32);
    saveSplitRatio('user_a', NaN);
    expect(loadSplitRatio('user_a')).toBe(32);
  });
});

describe('modern workspace eligibility', () => {
  it('is available on every viewport (Round 6 mobile cutover — the shell is responsive)', () => {
    expect(canUseModernWorkspace(false)).toBe(true);
    expect(canUseModernWorkspace(true)).toBe(true);
  });
});

const __read = (p: string) => readFileSync(resolvePath(__dirname, '../..', p), 'utf-8');
