/**
 * WorkspaceTabBar — the Modern Workspace's persistent tabs (Round 3).
 *
 * One tab per open context (app root or record). The bar is chrome only:
 * activating navigates via the shell's `navigateToTab`, closing/pinning/
 * reordering mutate the model in useWorkspaceTabs. Pinned tabs render as
 * a stable prefix. HTML5 drag-and-drop reorders within the strip; the
 * drop target is the bar's own indices and the model normalizes pinned
 * tabs to the front on commit.
 *
 * Recently-closed restore rides the shared ui/Menu primitive (ADR-0004).
 * Round 3: the bar derives nothing from its own click state — the active
 * tab always comes from `activeKey`, so in-app navigation and the strip
 * can never disagree.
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
    <div
      role="tablist"
      aria-label="Open applications"
      className="flex h-10 items-stretch gap-1 overflow-x-auto border-b border-slate-200/70 dark:border-zinc-800/80 bg-white/60 dark:bg-zinc-900/60 px-2 custom-scrollbar"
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
            className={`group flex items-center gap-1.5 rounded-t-lg border-b-2 px-3 text-xs font-semibold transition-colors ${
              isActive
                ? 'border-primary-600 text-primary-700 dark:text-primary-300 bg-primary-50/60 dark:bg-primary-950/20'
                : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-slate-100/70 dark:hover:bg-zinc-800/60'
            } ${isDragOver ? 'ring-1 ring-primary-400' : ''} ${dragIndex.current === index ? 'opacity-40' : ''}`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-label={`Open ${label}`}
              title={label}
              onClick={() => onActivate(tab)}
              className="flex h-full max-w-[220px] items-center gap-1.5 focus:outline-none"
            >
              <span className="truncate">{label}</span>
              {isWorkspaceTabDirty(tab.key) && (
                <span
                  aria-hidden="true"
                  title="Unsaved changes"
                  data-testid={`tab-dirty-${tab.key}`}
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                />
              )}
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onTogglePin(tab.key); }}
              aria-label={tab.isPinned ? `Unpin ${label}` : `Pin ${label}`}
              aria-pressed={tab.isPinned}
              className={`flex h-5 w-5 items-center justify-center rounded-md transition-opacity ${
                tab.isPinned
                  ? 'text-primary-600 dark:text-primary-400 opacity-100'
                  : 'text-slate-400 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-slate-200/70 dark:hover:bg-zinc-700 [@media(hover:none)]:opacity-100'
              }`}
            >
              {tab.isPinned ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={() => onClose(tab.key)}
              aria-label={`Close ${label} tab`}
              className={`flex h-5 w-5 items-center justify-center rounded-md transition-colors [@media(hover:none)]:h-6 [@media(hover:none)]:w-6 ${
                isActive
                  ? 'text-primary-500 hover:bg-primary-100 dark:hover:bg-primary-900/40'
                  : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-zinc-700 hover:text-slate-600 dark:hover:text-zinc-300'
              }`}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}

      <div className="ml-auto flex items-center pr-1">
        {onToggleSplit && (
          <button
            type="button"
            onClick={onToggleSplit}
            aria-label={splitOpen ? 'Close split pane' : 'Open split pane'}
            aria-pressed={splitOpen}
            title={splitOpen ? 'Close compare pane' : 'Compare another open record side-by-side'}
            className="hidden lg:flex h-7 items-center gap-1 rounded-md px-2 text-2xs font-bold text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-600 dark:hover:text-zinc-300 data-[open=true]:bg-primary-50 data-[open=true]:text-primary-700 dark:data-[open=true]:bg-primary-950/30 dark:data-[open=true]:text-primary-300"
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
            className="flex h-7 items-center gap-1 rounded-md px-2 text-2xs font-bold text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-600 dark:hover:text-zinc-300"
          >
            <History className="h-3.5 w-3.5" />
            {closedTabs.length}
          </button>
        )}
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
      </div>
    </div>
  );
};

export default WorkspaceTabBar;
