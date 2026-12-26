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

describe('Round 6 — mobile Modern shell (responsive cutover)', () => {
  it('the shell gate no longer excludes mobile viewports', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain(
      'const useModernShell = isModern && !!currentUser && !isPortalUser && !isQuickCapture;'
    );
    // The desktop-only restriction is gone; the first-paint sync check stays.
    expect(app).not.toContain('isModern && !isMobileViewport');
  });

  it('the shell renders a phone app bar on the BottomNav geometry contract', () => {
    const shell = read('src/workspace/ModernWorkspaceShell.tsx');
    expect(shell).toContain('aria-label="Workspace app bar"');
    expect(shell).toContain('md:hidden');
    // Same z rung and same safe-area discipline as the Classic bottom nav —
    // the shared content node's mobile padding contract stays exact.
    expect(shell).toContain('Z_CLASS.bottomNav');
    expect(shell).toContain('pb-safe');
    // Locked apps never take a bar slot — the launcher owns the upgrade.
    expect(shell).toContain('!app.locked');
    // Master-detail standardisation (Phase 2): the 56px icon rail is RETIRED —
    // the horizontal top bar carries the workspace switcher + App Tray, and the
    // shell hands the header its pinned shortcuts through the chrome context.
    // The shell root is the Modern Workspace token scope.
    expect(shell).not.toContain('w-14 shrink-0');
    expect(shell).not.toContain('Browse all applications');
    expect(shell).toContain('WorkspaceChromeContext.Provider');
    expect(shell).toContain('data-mw');
  });

  it('hover-revealed controls stay reachable on touch devices', () => {
    expect(read('src/workspace/WorkspaceTabBar.tsx')).toContain('[@media(hover:none)]:opacity-100');
    expect(read('src/workspace/AppLauncher.tsx')).toContain('[@media(hover:none)]:opacity-100');
  });

  it('the split-pane toggle is hidden where the pane cannot render', () => {
    // Stitch strip: the split control is a compact 28px square, hidden below lg.
    expect(read('src/workspace/WorkspaceTabBar.tsx')).toMatch(/hidden h-7[\s\S]{0,320}lg:flex/);
    expect(read('src/workspace/SplitViewPane.tsx')).toContain('hidden lg:flex');
  });

  it('the launcher names the touch gesture, not just Esc', () => {
    const launcher = read('src/workspace/AppLauncher.tsx');
    expect(launcher).toContain('Tap outside to close');
    expect(launcher).toContain('hidden sm:inline');
  });
});
