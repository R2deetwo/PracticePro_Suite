/**
 * DraftPro in-tab navigation + Compare pane contract.
 *
 * Pins the routing decision that keeps DraftPro INSIDE the Modern Workspace:
 *   - 'editor' resolves to the DraftPro workspace app (so navigation to the
 *     editor creates a workspace tab, not a window),
 *   - openDraftProNewTab hands the draft to the registered tab host when the
 *     Modern shell is mounted and NEVER calls window.open,
 *   - in Classic it raises the launch notice instead of spawning a window.
 *
 * Run: npx vitest run tests/unit/draftProInTab.test.ts
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { appForView, resolveWorkspaceApps, WORKSPACE_APPS } from '../../src/workspace/appRegistry';
import {
  hasWorkspaceTabHost,
  openInWorkspaceTab,
  registerWorkspaceTabOpener,
  setWorkspaceTabDirty,
  isWorkspaceTabDirty,
  DRAFTPRO_CLASSIC_LAUNCH_EVENT,
} from '../../src/workspace/workspaceTabHost';
import { openDraftProNewTab, buildDraftProContext } from '../../src/utils/tabNavigation';

describe('DraftPro is a workspace app', () => {
  it('the editor view maps to the DraftPro app', () => {
    const app = appForView('editor');
    expect(app?.id).toBe('draftpro');
    expect(app?.label).toBe('DraftPro');
    expect(app?.view).toBe('editor');
  });

  it('DraftPro is in the registry and visible for every product', () => {
    const app = WORKSPACE_APPS.find((a) => a.id === 'draftpro');
    expect(app).toBeTruthy();
    expect(app?.product).toBe('shared');
    const resolved = resolveWorkspaceApps({ isLegal: false, hasPropertyFeatures: false } as any);
    const draftpro = resolved.find((a) => a.id === 'draftpro');
    expect(draftpro?.hidden).toBe(false);
    expect(draftpro?.locked).toBe(false);
  });
});

describe('openDraftProNewTab — one launch path, no surprise windows', () => {
  const windowOpen = vi.spyOn(window, 'open');

  beforeEach(() => { windowOpen.mockClear(); });
  afterEach(() => { windowOpen.mockRestore(); vi.restoreAllMocks(); });

  it('hands the draft to the workspace tab host when Modern is mounted', () => {
    const opened: any[] = [];
    const unregister = registerWorkspaceTabOpener((target) => opened.push(target));
    expect(hasWorkspaceTabHost()).toBe(true);

    const result = openDraftProNewTab('draft:doc:abc', 'Affidavit', 'Draft an affidavit', { matterId: 'm1' });

    expect(result).toBe('new-tab');
    expect(opened).toHaveLength(1);
    expect(opened[0].view).toBe('editor');
    // The context carries the exact draft key so the tab resolves the SAME
    // session the /editor route would have.
    expect(opened[0].context).toMatchObject({
      draftKey: 'draft:doc:abc',
      draftTitle: 'Affidavit',
      draftPrompt: 'Draft an affidavit',
      matterId: 'm1',
    });
    expect(windowOpen).not.toHaveBeenCalled();

    unregister();
    expect(hasWorkspaceTabHost()).toBe(false);
  });

  it('raises the Classic launch notice instead of opening a window', () => {
    expect(hasWorkspaceTabHost()).toBe(false);
    const seen: any[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(DRAFTPRO_CLASSIC_LAUNCH_EVENT, listener);

    const result = openDraftProNewTab('draft:general:x', 'New Document');
    window.removeEventListener(DRAFTPRO_CLASSIC_LAUNCH_EVENT, listener);

    expect(result).toBe('notice');
    expect(windowOpen).not.toHaveBeenCalled();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ draftKey: 'draft:general:x', title: 'New Document' });
  });

  it('buildDraftProContext preserves caller context and adds the draft identity', () => {
    const ctx = buildDraftProContext('k', 'Title', 'Prompt', { matterId: 'm9', citations: [1] });
    expect(ctx).toMatchObject({ draftKey: 'k', draftTitle: 'Title', draftPrompt: 'Prompt', matterId: 'm9', citations: [1] });
  });
});

describe('workspace tab dirty flags', () => {
  it('tracks unsaved work per tab key', () => {
    expect(isWorkspaceTabDirty('draftpro:root')).toBe(false);
    setWorkspaceTabDirty('draftpro:root', true);
    expect(isWorkspaceTabDirty('draftpro:root')).toBe(true);
    setWorkspaceTabDirty('draftpro:root', false);
    expect(isWorkspaceTabDirty('draftpro:root')).toBe(false);
  });

  it('openInWorkspaceTab reports false without a host', () => {
    expect(openInWorkspaceTab({ view: 'editor' })).toBe(false);
  });
});
