/**
 * draftproSaveIntegrity.test.ts — WAVE-2 save-integrity round (2026-12-26)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Pins the two document-integrity contracts the acceptance programme
 * surfaced:
 *
 *   1. VERSION DEDUPE — a committed save with NO material change must not
 *      push another snapshot of the same state (repeated saves previously
 *      appended duplicate version entries). Any real change still
 *      snapshots exactly as before.
 *
 *   2. THE DIRTY-CLOSE TRIAD — the tab-close dialog offers Save & close /
 *      Discard / Keep editing; "Save & close" vets the close, requests the
 *      save through the tab host, and the shell completes the deferred
 *      close ONLY on the editor's commit report (never on a UI state flip).
 *      The decision applies to the exact tab captured at dialog-open time.
 *
 *   3. OPTIMISTIC CONCURRENCY WIRING — the document save path supplies
 *      expectedUpdatedAt so the server's CONFLICT guard engages (a newer
 *      server version is never silently overwritten).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

import { shouldSnapshotVersion, summarizeChanges } from '../../src/utils/documentVersions';

const baseDoc = { title: 'Draft', content: '<p>v1</p>', categoryId: 'f1', matter: undefined, file: undefined };

describe('version dedupe (no-snapshot on no material change)', () => {
  it('a save that changed nothing snapshots NOTHING', () => {
    expect(shouldSnapshotVersion(baseDoc, { ...baseDoc })).toBe(false);
    expect(summarizeChanges(baseDoc, { ...baseDoc })).toBe('No material change');
  });

  it('any material change still snapshots — title, content, file, folder, matter link', () => {
    expect(shouldSnapshotVersion(baseDoc, { ...baseDoc, title: 'Draft v2' })).toBe(true);
    expect(shouldSnapshotVersion(baseDoc, { ...baseDoc, content: '<p>v2</p>' })).toBe(true);
    expect(shouldSnapshotVersion(baseDoc, { ...baseDoc, file: { storageId: 'srv2' } as any })).toBe(true);
    expect(shouldSnapshotVersion(baseDoc, { ...baseDoc, categoryId: 'f2' })).toBe(true);
    expect(shouldSnapshotVersion(baseDoc, { ...baseDoc, matter: { id: 'm1', title: 'M' } })).toBe(true);
  });

  it('DocumentForm uses the decision before building the snapshot', () => {
    const src = read('src/components/forms/DocumentForm.tsx');
    expect(src).toContain('shouldSnapshotVersion(documentToEdit, nextShape)');
    // the no-change path keeps the prior history verbatim (no re-cap churn)
    expect(src).toContain('capVersions(priorVersions)');
  });
});

describe('the dirty-close triad (Save & close / Discard / Keep editing)', () => {
  it('the shell dialog offers the three choices', () => {
    const shell = read('src/workspace/ModernWorkspaceShell.tsx');
    expect(shell).toContain("tertiaryLabel: 'Save & close'");
    expect(shell).toContain("confirmLabel: 'Discard changes'");
    expect(shell).toContain("cancelLabel: 'Keep editing'");
    // the decision is bound to the tab captured at dialog-open time
    expect(shell).toContain('pendingSaveCloseKeyRef.current = tab.key;');
    expect(shell).toContain('requestWorkspaceTabSave(tab.key)');
  });

  it('the deferred close completes ONLY on the editor\u2019s commit report', () => {
    const shell = read('src/workspace/ModernWorkspaceShell.tsx');
    expect(shell).toContain('WORKSPACE_TAB_SAVED_EVENT');
    expect(shell).toContain('pendingSaveCloseKeyRef.current !== tabKey');
    // a genuine commit clears the flag before the close (the fast path)
    expect(shell).toContain('clearWorkspaceTabDirty(tabKey)');
    expect(shell).toContain('closeTabRef.current?.(tabKey)');
  });

  it('the editor answers the save request and reports the commit', () => {
    const editor = read('src/components/documents/tiptap/DraftProEditor.tsx');
    expect(editor).toContain('WORKSPACE_TAB_SAVE_REQUEST_EVENT');
    expect(editor).toContain('if (tabKey !== DRAFTPRO_TAB_KEY) return;');
    expect(editor).toContain('notifyWorkspaceTabSaved(DRAFTPRO_TAB_KEY)');
  });

  it('ConfirmDialog renders the tertiary action and resolves FALSE on it', () => {
    const src = read('src/components/ui/ConfirmDialog.tsx');
    expect(src).toContain('tertiaryLabel?: string');
    expect(src).toContain('onTertiary?: () => void');
    expect(src).toContain('data-testid="confirm-dialog-tertiary"');
    // tertiary = the caller keeps control (veto) after running its action
    expect(src).toMatch(/onClick=\{\(\) => \{ onTertiary\(\); onCancel\(\); \}\}/);
  });
});

describe('optimistic concurrency wiring (no silent overwrite)', () => {
  it('the document save passes expectedUpdatedAt; the server refuses conflicts', () => {
    const form = read('src/components/forms/DocumentForm.tsx');
    expect(form).toContain('expectedUpdatedAt');
    const provider = read('src/contexts/DataProvider.tsx');
    expect(provider).toMatch(/opts \?&& typeof opts\.expectedUpdatedAt === 'number'/.source.replace('\\?&&', '? &&'));
    const server = read('convex/myFunctions.ts');
    expect(server).toContain('CONFLICT: this record changed on the server after your edit');
  });

  it('the actions interface carries the optional opts (other callers unaffected)', () => {
    const types = read('src/types.ts');
    expect(types).toMatch(/updateItem: \(key: keyof AppState, item: any, itemName: string, opts\?: \{ expectedUpdatedAt\?: number \}\) => Promise<void>;/);
  });
});

describe('tab-host save events (module contract)', () => {
  it('the event names are stable and the dispatchers are node-safe', async () => {
    const host = await import('../../src/workspace/workspaceTabHost');
    expect(host.WORKSPACE_TAB_SAVE_REQUEST_EVENT).toBe('practicepro:workspace-tab-save-request');
    expect(host.WORKSPACE_TAB_SAVED_EVENT).toBe('practicepro:workspace-tab-saved');
    // In the node test environment there is no window — the dispatchers
    // must degrade silently (the try/catch contract), never throw.
    expect(() => host.requestWorkspaceTabSave('draftpro:root')).not.toThrow();
    expect(() => host.notifyWorkspaceTabSaved('draftpro:root')).not.toThrow();
  });
});
