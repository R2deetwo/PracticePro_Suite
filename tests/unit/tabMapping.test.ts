// @vitest-environment jsdom
/**
 * Workspace tab mapping tests (Round 3).
 *
 * buildTabDescriptor turns navigation (view + selectedId) into a stable
 * tab descriptor; detail views own their record tab, root views own the
 * app tab, and normalizeTabOrder keeps pinned tabs a stable prefix.
 */
import { describe, it, expect } from 'vitest';
import { WORKSPACE_APPS, appForView } from '../../src/workspace/appRegistry';
import {
  buildTabDescriptor,
  isRecordView,
  normalizeTabOrder,
  tabToNavigation,
  WorkspaceTab,
} from '../../src/workspace/tabMapping';

const mattersApp = WORKSPACE_APPS.find((a) => a.id === 'matters')!;
const propertiesApp = WORKSPACE_APPS.find((a) => a.id === 'properties')!;

describe('isRecordView', () => {
  it('is true only for detail views carrying a selectedId', () => {
    expect(isRecordView('matterDetail', 'm1')).toBe(true);
    expect(isRecordView('propertyDetail', 'p1')).toBe(true);
    expect(isRecordView('matterDetail', null)).toBe(false);
    expect(isRecordView('matters', 'm1')).toBe(false);
    expect(isRecordView('dashboard', null)).toBe(false);
  });
});

describe('buildTabDescriptor', () => {
  it('builds a root tab for a list view', () => {
    const tab = buildTabDescriptor(mattersApp, 'matters', null, 'Matters');
    expect(tab).not.toBeNull();
    expect(tab!.key).toBe('matters:root');
    expect(tab!.view).toBe('matters');
    expect(tab!.recordId).toBeNull();
    expect(tab!.isPinned).toBe(false);
  });

  it('builds a record tab for a detail view with its detail navigation', () => {
    const tab = buildTabDescriptor(mattersApp, 'matterDetail', 'm1', 'Chukwu v. Ade');
    expect(tab!.key).toBe('matters:m1');
    expect(tab!.view).toBe('matterDetail');
    expect(tab!.recordId).toBe('m1');
    expect(tab!.title).toBe('Chukwu v. Ade');
  });

  it('keeps list and record tabs separate keys', () => {
    const root = buildTabDescriptor(mattersApp, 'matters', null, 'Matters')!;
    const record = buildTabDescriptor(mattersApp, 'matterDetail', 'm1', 'Chukwu v. Ade')!;
    expect(root.key).not.toBe(record.key);
  });

  it('maps unknown detail views to the app root view', () => {
    // properties has a detail mapping; force a gap by building via appForView
    // on a view whose app lacks a DETAIL_VIEW_BY_APP entry — archive.
    const archive = appForView('archive')!;
    const tab = buildTabDescriptor(archive, 'archive', null, 'Archive')!;
    expect(tab!.view).toBe('archive');
    expect(tab!.key).toBe('archive:root');
  });

  it('round-trips through tabToNavigation', () => {
    const record = buildTabDescriptor(propertiesApp, 'propertyDetail', 'p9', 'Ikorodu Gardens')!;
    const nav = tabToNavigation(record);
    expect(nav.view).toBe('propertyDetail');
    expect(nav.selectedId).toBe('p9');
    const root = buildTabDescriptor(propertiesApp, 'properties', null, 'Properties')!;
    expect(tabToNavigation(root)).toEqual({ view: 'properties', selectedId: null });
  });
});

describe('normalizeTabOrder', () => {
  const tab = (key: string, isPinned: boolean): WorkspaceTab => ({
    key, appId: 'matters', view: 'matters', recordId: null, title: key, isPinned,
  });

  it('moves pinned tabs to the front without disturbing relative order', () => {
    const tabs = [tab('a', false), tab('b', true), tab('c', false), tab('d', true)];
    expect(normalizeTabOrder(tabs).map((t) => t.key)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('is a no-op for an all-unpinned strip', () => {
    const tabs = [tab('a', false), tab('b', false)];
    expect(normalizeTabOrder(tabs).map((t) => t.key)).toEqual(['a', 'b']);
  });
});
