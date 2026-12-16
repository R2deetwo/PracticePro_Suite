/**
 * Workspace shell source contract (Round 2).
 *
 * The Classic shell must remain the default render path and the Modern
 * shell must be a branch around the SAME view content — never a second
 * copy of the product views. These assertions keep the integration honest
 * as the workspace rounds evolve.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('Modern Workspace integration contract', () => {
  it('App branches between Modern and Classic around one shared content node', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain('useModernShell ? (');
    expect(app).toContain('<ModernWorkspaceShell');
    // Classic path is intact.
    expect(app).toContain('<Sidebar currentView={view} setView={navigateTo} currentUser={currentUser} />');
    expect(app).toContain('<BottomNav currentView={view} setView={navigateTo} />');
    // One shared content node, rendered by both branches.
    expect(app).toContain('const workspaceContent = currentUser ? (');
    expect(app.match(/\{workspaceContent\}/g)?.length).toBe(2);
  });

  it('the workspace mode provider is mounted inside AppProvider', () => {
    const provider = read('src/contexts/AppProvider.tsx');
    expect(provider).toContain('<WorkspaceModeProvider />');
  });

  it('the account menu exposes the Classic / Modern switch', () => {
    const header = read('src/components/Header.tsx');
    expect(header).toContain("Switch to Classic workspace");
    expect(header).toContain("Switch to Modern workspace");
  });

  it('the launcher hides apps the firm cannot see and keeps locked ones visible', () => {
    const launcher = read('src/workspace/AppLauncher.tsx');
    expect(launcher).toContain('.filter((app) => !app.hidden)');
    expect(launcher).toContain('upgrade required');
  });

  it('Round 1 overlay governance: no raw z-index literals outside the tier file', () => {
    const offenders = [
      'src/components/WhatsNew.tsx',
      'src/components/SplashScreen.tsx',
      'src/admin/FounderSplashScreen.tsx',
    ].filter((p) => /zIndex:\s*9999/.test(read(p)));
    expect(offenders).toEqual([]);
    expect(read('src/overlays/constants.ts')).toContain('splash: 10002');
    expect(read('src/components/modals/VoidInvoiceModal.tsx')).toContain('Z_CLASS.modal');
  });

  it('Round 4: the split compare pane is wired to the shell and App', () => {
    const shell = read('src/workspace/ModernWorkspaceShell.tsx');
    // The pane previews the most recent RECORD tab that is NOT active.
    expect(shell).toContain('candidate.recordId && candidate.key !== activeKey');
    // It renders ONLY with the toggle on and inside the content row.
    expect(shell).toContain('{splitOpen && (');
    const app = read('src/components/App.tsx');
    expect(app).toContain('describeRecord={describeRecord}');
    // Pane data comes from EXISTING context subscriptions (no new queries).
    expect(app).toContain('financeState.invoices.find');
  });

  it('Round 5: the command centre carries the workspace commands', () => {
    const palette = read('src/components/CommandPalette.tsx');
    expect(palette).toContain("sys-workspace-mode");
    expect(palette).toContain("'Open Application Launcher'");
    expect(palette).toContain('LAUNCHER_OPEN_EVENT');
    const shell = read('src/workspace/ModernWorkspaceShell.tsx');
    expect(shell).toContain('LAUNCHER_OPEN_EVENT');
  });

  it('standalone dialogs share the overlay behaviour hook', () => {
    for (const p of [
      'src/components/modals/SoftGateModal.tsx',
      'src/components/modals/TeamMessageModal.tsx',
      'src/components/modals/ConflictReviewDialog.tsx',
    ]) {
      expect(read(p)).toContain('useOverlayBehavior');
      expect(read(p)).toContain('aria-modal="true"');
    }
  });
});
