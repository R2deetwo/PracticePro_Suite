/**
 * WorkspaceTabBar — the Modern Workspace's persistent tabs (Round 3),
 * restyled to the Stitch browser-style tab strip (master-detail
 * standardisation, Phase 2.3).
 *
 * One tab per open context (app root or record). The bar is chrome only:
 * activating navigates via the shell's `navigateToTab`, closing/pinning/
 * reordering mutate the model in useWorkspaceTabs. Pinned tabs render as a
 * stable prefix. HTML5 drag-and-drop reorders within the strip; the drop
 * target is the bar's own indices and the model normalizes pinned tabs to
 * the front on commit.
 *
 * Recently-closed restore rides the shared ui/Menu primitive (ADR-0004).
 * The bar derives nothing from its own click state — the active tab always
 * comes from `activeKey`, so in-app navigation and the strip can never
 * disagree. Unsaved-work protection, deep links and entity restore are the
 * host's; nothing about them changed in the restyle.
 *
 * Visual (Stitch): compact 36px strip on surface-1, hairline top border,
 * restrained inactive tabs separated by hairline `border-r`, the active tab
 * carrying an accent-container wash, the accent text colour and a fine
 * bottom accent border. Accent = the product skin (Atrium jade / Vega blue)
 * through the --mw-accent* tokens — never a hardcoded colour.
 */
import React, { useRef, useState, useSyncExternalStore } from 'react';
import { Pin, PinOff, X, History, PanelRight } from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from '../components/ui';
import type { ClosedTab, WorkspaceTab } from './tabMapping';
import type { WorkspaceAppId } from './appRegistry';
import {
  getWorkspaceTabDirtySnapshot,
  isWorkspaceTabDirty,
  subscribeWorkspaceTabDirty,
} from './workspaceTabHost';

interface WorkspaceTabBarProps {
  tabs: WorkspaceTab[];
  activeKey: string | null;
  closedTabs: ClosedTab[];
  labelOverrides?: Partial<Record<WorkspaceAppId, string>>;
  onActivate: (tab: WorkspaceTab) => void;
  onClose: (key: string) => void;
  onTogglePin: (key: string) => void;
  onMove: (fromIndex: number, toIndex: number) => void;
  onReopen: (index: number) => void;
  /** Round 4: the compare-pane toggle. */
  splitOpen?: boolean;
  onToggleSplit?: () => void;
}

export const WorkspaceTabBar: React.FC<WorkspaceTabBarProps> = ({
  tabs, activeKey, closedTabs, labelOverrides = {}, onActivate, onClose, onTogglePin, onMove, onReopen, splitOpen = false, onToggleSplit,
}) => {
  const dragIndex = useRef<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [isReopenOpen, setIsReopenOpen] = useState(false);
  const reopenAnchorRef = useRef<HTMLButtonElement>(null);
  // Unsaved-work indicator: the tab host publishes dirty flags (DraftPro
  // publishes on every edit); the snapshot subscription re-renders the strip
  // the moment a tab becomes dirty or clean. Previously the only visible
  // unsaved signal was the editor's disabled Save button (2026-12-25 defect).
  useSyncExternalStore(subscribeWorkspaceTabDirty, getWorkspaceTabDirtySnapshot, getWorkspaceTabDirtySnapshot);

  if (tabs.length === 0) return null;

  const labelFor = (tab: WorkspaceTab) => labelOverrides[tab.appId] ?? tab.title;

  const handleDrop = (targetIndex: number) => {
    const from = dragIndex.current;
    dragIndex.current = null;
    setDragOverIndex(null);
    if (from === null || from === targetIndex) return;
    onMove(from, targetIndex);
  };

  return (
    <div className="flex h-9 items-stretch border-b border-mw-line bg-mw-surface-1">
      {/* The scrollable strip carries ONLY tabs (role=tablist); the split
          and reopen controls live OUTSIDE it so they never scroll away and
          assistive tech sees a clean tab list. */}
      <div
        role="tablist"
        aria-label="Open applications"
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto px-2 custom-scrollbar"
      >
      {tabs.map((tab, index) => {
        const isActive = tab.key === activeKey;
        const label = labelFor(tab);
        const isDragOver = dragOverIndex === index && dragIndex.current !== null && dragIndex.current !== index;
        return (
          <div
            key={tab.key}
            draggable
            onDragStart={(e) => {
              dragIndex.current = index;
              // Required for Firefox to initiate the drag.
              e.dataTransfer.effectAllowed = 'move';
              try { e.dataTransfer.setData('text/plain', tab.key); } catch { /* jsdom / older engines */ }
            }}
            onDragOver={(e) => { e.preventDefault(); setDragOverIndex(index); }}
            onDrop={(e) => { e.preventDefault(); handleDrop(index); }}
            onDragEnd={() => { dragIndex.current = null; setDragOverIndex(null); }}
            className={`group flex items-center gap-1.5 border-b-2 border-r border-r-mw-line px-3 transition-colors duration-state-change focus-within:bg-mw-surface-2 ${
              isActive
                ? 'border-b-mw-accent bg-mw-accent-container/60 text-mw-accent-text focus-within:bg-mw-accent-container/60'
                : 'border-b-transparent text-mw-fg-muted hover:bg-mw-surface-2 hover:text-mw-fg'
            } ${isDragOver ? 'ring-1 ring-inset ring-mw-accent' : ''} ${dragIndex.current === index ? 'opacity-40' : ''}`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-label={`Open ${label}`}
              title={label}
              onClick={() => onActivate(tab)}
              className="flex h-full min-w-0 max-w-[220px] items-center gap-1.5 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/60"
            >
              <span className={`truncate font-mw-body ${isActive ? 'text-label-lg' : 'text-body-sm'}`}>{label}</span>
              {isWorkspaceTabDirty(tab.key) && (
                <span
                  aria-hidden="true"
                  title="Unsaved changes"
                  data-testid={`tab-dirty-${tab.key}`}
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-mw-warning"
                />
              )}
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onTogglePin(tab.key); }}
              aria-label={tab.isPinned ? `Unpin ${label}` : `Pin ${label}`}
              aria-pressed={tab.isPinned}
              className={`flex h-5 w-5 items-center justify-center rounded-mw transition-opacity ${
                tab.isPinned
                  ? 'text-mw-accent-text opacity-100'
                  : 'text-mw-fg-subtle opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-mw-surface-3 [@media(hover:none)]:opacity-100'
              }`}
            >
              {tab.isPinned ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={() => onClose(tab.key)}
              aria-label={`Close ${label} tab`}
              className={`flex h-5 w-5 items-center justify-center rounded-mw transition-colors [@media(hover:none)]:h-6 [@media(hover:none)]:w-6 ${
                isActive
                  ? 'text-mw-accent-text hover:bg-mw-accent-container'
                  : 'text-mw-fg-subtle hover:bg-mw-surface-3 hover:text-mw-fg'
              }`}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
      </div>

      <div className="ml-auto flex items-center gap-1 pr-1">
        {onToggleSplit && (
          <button
            type="button"
            onClick={onToggleSplit}
            aria-label={splitOpen ? 'Close split pane' : 'Open split pane'}
            aria-pressed={splitOpen}
            title={splitOpen ? 'Close compare pane' : 'Compare another open record side-by-side'}
            className="hidden h-7 w-7 items-center justify-center rounded-mw text-mw-fg-muted transition-colors hover:bg-mw-surface-3 hover:text-mw-fg data-[open=true]:bg-mw-accent-container data-[open=true]:text-mw-accent-text lg:flex"
            data-open={splitOpen ? 'true' : 'false'}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        )}
        {closedTabs.length > 0 && (
          <button
            ref={reopenAnchorRef}
            type="button"
            onClick={() => setIsReopenOpen((open) => !open)}
            aria-label={`Reopen closed tab (${closedTabs.length} closed)`}
            aria-haspopup="menu"
            aria-expanded={isReopenOpen}
            className="flex h-7 items-center gap-1 rounded-mw px-1.5 font-mw-body text-label-md text-mw-fg-muted tabular-nums transition-colors hover:bg-mw-surface-3 hover:text-mw-fg"
          >
            <History className="h-3.5 w-3.5" />
            {closedTabs.length}
          </button>
        )}
        {closedTabs.length > 0 && (
        <Menu
            anchorRef={reopenAnchorRef}
            open={isReopenOpen}
            onClose={() => setIsReopenOpen(false)}
            align="end"
            minWidth={200}
            maxWidth={280}
            ariaLabel="Recently closed tabs"
          >
            <p className="px-3 py-2 text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">
              Reopen closed tab
            </p>
            {closedTabs.slice(0, 6).map((entry, index) => (
              <MenuItem
                key={`${entry.tab.key}-${entry.closedAt}`}
                onClick={() => { setIsReopenOpen(false); onReopen(index); }}
              >
                <span className="truncate">{labelOverrides[entry.tab.appId] ?? entry.tab.title}</span>
              </MenuItem>
            ))}
            <MenuSeparator />
            <p className="px-3 pb-2 text-2xs text-slate-400 dark:text-zinc-500">
              Most recent first · older entries clear automatically
            </p>
          </Menu>
        )}
      </div>
    </div>
  );
};

export default WorkspaceTabBar;
