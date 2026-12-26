/**
 * EntityTabBar — the Modern Workspace's reusable, strongly typed
 * entity-level tab bar (Stitch `tabs-with-icon`).
 *
 * Shared by Atrium Properties (Summary · Units · Notice Board · Finance ·
 * Use Relationships · Activity & Tracking) and ready for Vega Matters
 * (Overview · Tasks & Deadlines · Documents / DraftPro · Filings & Court
 * Dates · Billing & Trust · Activity). The bar is PRODUCT-AGNOSTIC: the
 * caller supplies ids, labels, icons and optional counts; nothing about
 * units or matters lives here. Deep links, history and the active id stay
 * with the host (the tab bar is chrome — `activeId` in, `onChange` out).
 *
 * A11y: role=tablist / role=tab, roving tabindex (active tab 0, others -1),
 * Arrow keys move focus AND select (automatic activation, the WAI-ARIA tabs
 * pattern), Home/End jump, aria-selected mirrors the active id. Permission-
 * aware visibility is the caller's job (omit the tab) — a tab that must not
 * be seen is never rendered.
 *
 * Visual (Stitch): icon + label-lg, py-3, fine bottom accent border on the
 * active tab in the product accent (Atrium jade / Vega blue through the
 * --mw-accent* tokens), muted inactive tabs.
 */
import React from 'react';

export interface EntityTab {
  id: string;
  label: React.ReactNode;
  /** Leading icon (typically a 4/5-size icon component instance). */
  icon?: React.ReactNode;
  /** Optional count/badge rendered after the label. */
  count?: number;
  /** Never render this tab (product policy / permission gate). */
  hidden?: boolean;
}

export interface EntityTabBarProps {
  tabs: EntityTab[];
  activeId: string | null;
  onChange: (id: string) => void;
  ariaLabel: string;
  className?: string;
}

export const EntityTabBar: React.FC<EntityTabBarProps> = ({
  tabs,
  activeId,
  onChange,
  ariaLabel,
  className = '',
}) => {
  const visible = tabs.filter((tab) => !tab.hidden);
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const focusAndSelect = (index: number) => {
    const clamped = (index + visible.length) % visible.length;
    const el = refs.current[clamped];
    el?.focus();
    const tab = visible[clamped];
    if (tab && tab.id !== activeId) onChange(tab.id);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>, index: number) => {
    switch (e.key) {
      case 'ArrowRight': e.preventDefault(); focusAndSelect(index + 1); break;
      case 'ArrowLeft': e.preventDefault(); focusAndSelect(index - 1); break;
      case 'Home': e.preventDefault(); focusAndSelect(0); break;
      case 'End': e.preventDefault(); focusAndSelect(visible.length - 1); break;
      default: break;
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex items-center gap-6 overflow-x-auto border-b border-mw-line no-scrollbar ${className}`}
    >
      {visible.map((tab, index) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            ref={(el) => { refs.current[index] = el; }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            aria-controls={active ? `${ariaLabel.replace(/\s+/g, '-').toLowerCase()}-panel` : undefined}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={`inline-flex items-center gap-2 whitespace-nowrap border-b-2 py-3 transition-colors duration-state-change focus:outline-none focus-visible:ring-2 focus-visible:ring-mw-accent ${
              active
                ? 'border-mw-accent text-mw-accent-text'
                : 'border-transparent text-mw-fg-muted hover:text-mw-fg'
            }`}
          >
            {tab.icon && (
              <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">
                {tab.icon}
              </span>
            )}
            <span className="font-mw-body text-label-lg">{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span
                className={`rounded-full px-1.5 text-label-md tabular-nums ${
                  active ? 'bg-mw-accent-container/60 text-mw-on-accent-container' : 'bg-mw-surface-3 text-mw-fg-muted'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export default EntityTabBar;
