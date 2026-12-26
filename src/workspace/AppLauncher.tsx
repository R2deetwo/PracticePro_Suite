/**
 * AppLauncher — the Modern Workspace's universal application launcher.
 *
 * Odoo-style: one overlay, instant search, pinned and recently used apps,
 * and the full permitted application grid. It is a navigation surface
 * only — every card calls back into the same `navigateTo` the Classic
 * Sidebar uses, so views, entitlements and Convex subscriptions are
 * untouched (guardrails 2, 3 and 6).
 *
 * Stacking: Z_CLASS.modal — a full-screen launcher must cover the
 * header, the ALOA FAB and the install prompt, not float beneath them.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LockClosedIcon } from '../constants';
import { Pin, PinOff, Search, X } from 'lucide-react';
import { APP_ICONS } from './appIcons';
import { Z_CLASS } from '../overlays/constants';
import { useOverlayBehavior } from '../overlays/primitives/useOverlayBehavior';
import {
  ResolvedWorkspaceApp,
  WorkspaceAppId,
  searchWorkspaceApps,
} from './appRegistry';


interface AppLauncherProps {
  isOpen: boolean;
  onClose: () => void;
  apps: ResolvedWorkspaceApp[];
  pinnedIds: WorkspaceAppId[];
  recentIds: WorkspaceAppId[];
  onTogglePin: (id: WorkspaceAppId) => void;
  onOpen: (app: ResolvedWorkspaceApp) => void;
  /** Optional label overrides (e.g. Contacts → the product's terminology). */
  labelOverrides?: Partial<Record<WorkspaceAppId, string>>;
}

const AppCard: React.FC<{
  app: ResolvedWorkspaceApp;
  pinned: boolean;
  label: string;
  onOpen: () => void;
  onTogglePin: () => void;
}> = ({ app, pinned, label, onOpen, onTogglePin }) => (
  <div className="group relative">
    <button
      type="button"
      onClick={onOpen}
      aria-label={app.locked ? `${label} — upgrade required` : `Open ${label}`}
      className={`w-full text-left rounded-lg border p-3 transition-colors ${
        app.locked
          ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 cursor-not-allowed'
          : 'border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/60 hover:border-primary-300 dark:hover:border-primary-700 hover:bg-primary-50/40 dark:hover:bg-primary-950/20'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
          app.locked
            ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
            : 'bg-primary-50 text-primary-700 dark:bg-primary-950/40 dark:text-primary-300'
        }`}>
          {APP_ICONS[app.id]}
        </span>
        {app.locked && <LockClosedIcon className="w-4 h-4 text-amber-500" />}
      </div>
      <p className="mt-2 text-sm font-bold text-slate-900 dark:text-zinc-100 truncate">{label}</p>
      <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-snug line-clamp-2">{app.description}</p>
    </button>
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onTogglePin(); }}
      aria-label={pinned ? `Unpin ${label}` : `Pin ${label}`}
      aria-pressed={pinned}
      className={`absolute -top-2 -right-2 flex h-6 w-6 items-center justify-center rounded-full border shadow-sm transition-opacity ${
        pinned
          ? 'opacity-100 bg-primary-600 border-primary-600 text-white'
          : 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-400 dark:text-zinc-500 hover:text-primary-600 [@media(hover:none)]:opacity-100'
      }`}
    >
      {pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
    </button>
  </div>
);

export const AppLauncher: React.FC<AppLauncherProps> = ({
  isOpen, onClose, apps, pinnedIds, recentIds, onTogglePin, onOpen, labelOverrides = {},
}) => {
  const [query, setQuery] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useOverlayBehavior({ isOpen, onClose, panelRef, lockScroll: true });

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      // Owner polish round (2026-12-16): tapping "Apps" must open the tray
      // in its normal BROWSE state — auto-focusing the search input popped
      // the on-screen keyboard immediately and skipped straight into search
      // mode. Only fine-pointer (mouse/trackpad) devices keep the instant
      // search focus; touch devices start un-focused on the app grid.
      const isFinePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
      if (!isFinePointer) return;
      const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  const labelFor = (app: ResolvedWorkspaceApp) => labelOverrides[app.id] ?? app.label;

  // Hidden apps (wrong product / missing role) never reach the grid; locked
  // apps stay visible with an upgrade affordance.
  const filtered = useMemo(() => searchWorkspaceApps(apps, query).filter((app) => !app.hidden), [apps, query]);
  const pinned = filtered.filter((app) => pinnedIds.includes(app.id));
  const recent = filtered.filter((app) => recentIds.includes(app.id) && !pinnedIds.includes(app.id));
  // Owner round 2026-12-18 ("can we just have some consistency?"): All
  // applications is the COMPLETE visible set in sidebar order — an app that
  // is also pinned or recent appears in those shortcut sections AND here,
  // so nothing can ever look missing from the tray. Pinned/Recent stay as
  // quick shortcuts above; no group headers are drawn inside the tray (the
  // registry order IS the sidebar grouping).
  const rest = filtered;

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 ${Z_CLASS.modal} flex items-start justify-center px-3 pt-[5vh] pb-4 sm:px-4 sm:pt-[8vh] sm:pb-8 bg-slate-900/40 backdrop-blur-sm animate-fade-in`}
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Application launcher"
        // GLASS MATERIAL SYSTEM adopter (docs/design/TOKENS.md §8): the
        // launcher is the app drawer / application-switching surface — a
        // glass-appropriate floating shell → GLASS_ELEVATED. The old solid
        // bg/border/shadow utilities are retired; the material class owns
        // the surface from the shared tokens. The app cards INSIDE stay
        // solid (cards-on-glass stays readable; data entry never floats).
        className="w-full max-w-3xl rounded-2xl surface-glass-elevated overflow-hidden"
      >
        {/* Search header */}
        <div className="flex items-center gap-3 border-b border-slate-200 dark:border-zinc-800 px-4 py-3">
          <Search className="w-5 h-5 text-slate-400 dark:text-zinc-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search applications…"
            aria-label="Search applications"
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none rounded-md focus-visible:ring-2 focus-visible:ring-primary-500/60 py-1"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close launcher"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-600 dark:hover:text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[62vh] overflow-y-auto p-4">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500 dark:text-zinc-400">
              No applications match “{query}”.
            </p>
          ) : (
            <div className="space-y-5">
              {pinned.length > 0 && (
                <section aria-label="Pinned applications">
                  <h3 className="mb-2 text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">Pinned</h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                    {pinned.map((app) => (
                      <AppCard key={app.id} app={app} pinned label={labelFor(app)} onOpen={() => onOpen(app)} onTogglePin={() => onTogglePin(app.id)} />
                    ))}
                  </div>
                </section>
              )}

              {recent.length > 0 && (
                <section aria-label="Recently used applications">
                  <h3 className="mb-2 text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">Recent</h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                    {recent.map((app) => (
                      <AppCard key={app.id} app={app} pinned={false} label={labelFor(app)} onOpen={() => onOpen(app)} onTogglePin={() => onTogglePin(app.id)} />
                    ))}
                  </div>
                </section>
              )}

              <section aria-label="All applications">
                <h3 className="mb-2 text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">All applications</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                  {rest.map((app) => (
                    <AppCard key={app.id} app={app} pinned={pinnedIds.includes(app.id)} label={labelFor(app)} onOpen={() => onOpen(app)} onTogglePin={() => onTogglePin(app.id)} />
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 dark:border-zinc-800 px-4 py-2 text-2xs text-slate-400 dark:text-zinc-500">
          {/* ROUND 6: touch devices have no Esc — the hint names the real gesture. */}
          <span className="hidden sm:inline">Esc to close · Type to search</span>
          <span className="sm:hidden">Tap outside to close · Type to search</span>
        </div>
      </div>
    </div>
  );
};

export default AppLauncher;
