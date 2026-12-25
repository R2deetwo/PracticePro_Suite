/**
 * ROUND 58 (owner spec 2026-12-09) — menu action wiring regression contract.
 *
 * Owner report: clicking My Profile / Settings / Lock Workspace / Sign out in
 * the top-right account dropdown dismissed the menu WITHOUT running the
 * action; audit every dropdown migrated onto the unified ui/Menu styling for
 * the same class of regression.
 *
 * ROOT CAUSE this test locks out: the ui/Menu panel is PORTALED to
 * document.body — OUTSIDE the container refs that legacy document-level
 * `mousedown` outside-click handlers test against. A mousedown on a portal
 * item hit the racing handler, unmounted the menu before the `click` event
 * dispatched, and swallowed the item's onClick (menu closed, nothing ran).
 * The account menu (Header) and the per-row task status menu
 * (TasksAndEventsTab) both carried that race; both now delegate dismissal
 * to the Menu primitive's own outside-mousedown + Escape handling.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { execSync } from 'child_process';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

/**
 * Depth-aware opening-tag extractor: returns the full `<MenuItem …>` opening
 * tag (the naive regex stops at the first `>`, which is inside the icon JSX).
 * Used to prove every rendered MenuItem carries an onClick.
 */
const menuItemOpenTag = (src: string, from: number): string => {
  let i = from + '<MenuItem'.length, depth = 0, inStr: string | null = null;
  for (; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === inStr && src[i - 1] !== '\\') inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') depth--;
    else if (c === '>' && depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from, from + '<MenuItem'.length);
};

describe('ROUND 58 — the account menu (CU avatar) runs its real actions', () => {
  it('My Profile / Settings / Lock Workspace / Sign out are each wired to their real handler', () => {
    const header = read('src/components/Header.tsx');
    // My Profile → Settings view targeted at the my-profile section.
    expect(header).toContain("navigateTo('settings', null, { settingsTargetId: 'my-profile' })");
    // Settings → the Settings view.
    expect(header).toContain("navigateTo('settings')");
    // Lock Workspace → the workspace lock flow.
    expect(header).toContain('setIsSessionLocked(true)');
    // Sign out → the auth sign-out flow (no confirm dialog by design).
    expect(header).toContain('logout()');
    // Demo exit keeps its own branch (Sign Up / Exit Demo).
    expect(header).toContain("openModal('signup')");
  });

  it('no document-level mousedown handler races the portaled account menu closed', () => {
    const header = read('src/components/Header.tsx');
    // The exact racing clause (a portal item is never inside userMenuRef) is
    // GONE — the account menu's dismissal is owned by the Menu primitive.
    expect(header).not.toContain('userMenuRef.current && !userMenuRef.current.contains');
    // The shared outside-click effect now dismisses ONLY the inline
    // notifications panel (a valid containment target — it is not portaled).
    expect(header).toContain('notificationsRef.current && !notificationsRef.current.contains');
    // And the account menu still dismisses via the Menu primitive.
    expect(header).toContain('onClose={() => setUserMenuOpen(false)}');
  });

  it('the Menu primitive owns dismissal: portaled panel + outside-mousedown excluding panel and anchor', () => {
    const menu = read('src/components/ui/Menu.tsx');
    expect(menu).toContain('createPortal');
    expect(menu).toContain('document.addEventListener(\'mousedown\', onDown)');
    // Outside clicks INSIDE the panel are ignored…
    expect(menu).toContain('if (panelRef.current?.contains(target)) return;');
    // …and so are clicks on the anchor (the trigger toggles by itself).
    expect(menu).toContain('if (anchorRef.current?.contains(target)) return;');
    // Escape closes.
    expect(menu).toContain("e.key === 'Escape'");
  });

  it('the portaled per-row task status menu no longer has a racing document-level closer', () => {
    const tab = read('src/components/details/TasksAndEventsTab.tsx');
    // The racing outside-click effect is removed…
    expect(tab).not.toContain("document.addEventListener('mousedown'");
    // …while the status change still runs its real handler and closes after.
    expect(tab).toContain('const handleStatusChange = (taskId: string, newStatus: TaskStatus) => {');
    expect(tab).toContain('onUpdateTaskStatus(taskId, newStatus);');
    expect(tab).toContain('setOpenDropdownId(null);');
    // The dropdown rides the Menu primitive (portaled + self-closing).
    expect(tab).toContain('anchorRef={getDropdownTriggerRef(task.id)}');
    expect(tab).toContain('onClose={() => setOpenDropdownId(null)}');
  });
});

describe('ROUND 58 — audit: every unified-menu item across the app is wired', () => {
  it('every rendered <MenuItem> opening tag carries an onClick handler', () => {
    const grep = execSync(
      'grep -rl "<MenuItem" src --include=*.tsx',
      { cwd: process.cwd(), encoding: 'utf8' }
    ).trim().split('\n');
    expect(grep.length).toBeGreaterThanOrEqual(15);

    let scanned = 0;
    const unwired: string[] = [];
    for (const file of grep) {
      const src = read(file);
      let idx = 0;
      while ((idx = src.indexOf('<MenuItem', idx)) !== -1) {
        const tag = menuItemOpenTag(src, idx);
        const line = src.slice(0, idx).split('\n').length;
        // The type-side generic in Menu.tsx itself is not a rendered item.
        if (file.endsWith('ui/Menu.tsx') && tag.startsWith('<MenuItemProps>')) {
          idx += '<MenuItem'.length;
          continue;
        }
        scanned++;
        if (!/onClick=/.test(tag)) unwired.push(`${file}:${line}`);
        idx += '<MenuItem'.length;
      }
    }
    // 66 rendered items across the app at the time of the audit — a net NEW
    // unwired item fails here; a net-new wired item keeps this green.
    expect(scanned).toBeGreaterThanOrEqual(60);
    expect(unwired, `menu items without onClick: ${unwired.join(', ')}`).toEqual([]);
  });

  it('the previously-fixed portal-aware exclusion pattern stays in TaskList (precedent guard)', () => {
    // TaskCard's portaled status menu dismisses the swipe reveal via the
    // .task-status-menu class check — the portal is on document.body, so a
    // plain containment check would race the menu closed. Keep the guard.
    const taskList = read('src/components/TaskList.tsx');
    expect(taskList).toContain(".task-status-menu");
    expect(taskList).toContain('className="task-status-menu"');
    // Menu clicks stop at the wrapper so they never reach the card's
    // navigate/dismiss onClick (React portals propagate through the React
    // tree, not the DOM tree).
    expect(taskList).toContain('onClick={(e) => e.stopPropagation()}');
  });
});
