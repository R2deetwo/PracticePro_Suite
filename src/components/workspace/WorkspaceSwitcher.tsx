/**
 * WorkspaceSwitcher — the ONE workspace identity control.
 *
 * History: the Classic Sidebar carried the switcher inline; the Modern
 * Workspace shell rendered a static monogram with no click handler, no
 * dropdown state and no switcher component, so Modern users could not
 * switch workspaces at all (functional parity bug, 2026-12-20 owner
 * brief). This component is now the single implementation both surfaces
 * render — there is deliberately no second workspace retrieval or
 * switching path.
 *
 * Preserved behaviour (identical to the Classic switcher it replaces):
 *  - `diagnoseConnectivity` retrieval, with the bearer session attached
 *    (R16 strict identity rejects email-only calls).
 *  - `repairAccountConnection` switching — NOW also carrying the bearer
 *    session: the old Classic call omitted it, so under strict mode the
 *    switch always failed with "Unauthenticated" before the reload.
 *  - Current workspace first, then oldest-created first.
 *  - Active checkmark, loading and empty states, visible error toast.
 *  - "Connect New Workspace" opens the existing joinFirm modal.
 *
 * Accessibility (added with the extraction): real button trigger with
 * aria-expanded/haspopup, Escape to close, click-outside to close, focus
 * restored to the trigger, arrow-key movement through the menu.
 *
 * Theme: every colour is a theme token (`bg-white dark:bg-zinc-800`,
 * `border-slate-200 dark:border-zinc-700`, …) so the same markup holds in
 * Light, Dark, OLED Black and the custom skins — no theme-specific branch.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { ChevronDown } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { useAuth } from '../../contexts/AuthContext';
import { useProduct } from '../../contexts/ProductContext';
import { CheckCircleIcon, ChevronDownIcon, PlusIcon } from '../../constants';
import { formatFirmLegalName } from '../../utils/professionalIdentity';

export type WorkspaceSwitcherVariant = 'classic' | 'rail' | 'mobile';

interface WorkspaceItem {
  id: string;
  name: string;
  status: string;
  createdAt?: number;
}

export interface WorkspaceSwitcherProps {
  /** Which surface is rendering the control (trigger + menu placement). */
  variant: WorkspaceSwitcherVariant;
  currentUser: any;
  /** Classic only: the sidebar is collapsed to its icon rail. */
  retracted?: boolean;
  /**
   * No switching affordance at all (no multi-workspace entitlement).
   * Defaults to enabled — parity with the Classic switcher, which every
   * signed-in user could open.
   */
  disabled?: boolean;
  /** Show the "Connect New Workspace" row. Defaults to true. */
  showConnectAction?: boolean;
}

export const WorkspaceSwitcher: React.FC<WorkspaceSwitcherProps> = ({
  variant,
  currentUser,
  retracted = false,
  disabled = false,
  showConnectAction = true,
}) => {
  const { coreState } = useCoreState();
  const { openModal, addToast } = useUI();
  const { bearerToken } = useAuth();
  const { isProperty, isUnified } = useProduct();

  const [open, setOpen] = useState(false);
  const [availableWorkspaces, setAvailableWorkspaces] = useState<WorkspaceItem[]>([]);
  const [isLoadingWorkspaces, setIsLoadingWorkspaces] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const diagnoseMutation = useMutation(api.myFunctions.diagnoseConnectivity);
  const repairMutation = useMutation(api.myFunctions.repairAccountConnection);

  const firmName = formatFirmLegalName({
    name: coreState.firmDetails.name || (isProperty ? 'My Agency' : 'My Firm'),
    legalEntityType: (coreState.firmDetails as any).legalEntityType,
    legalEntityCustom: (coreState.firmDetails as any).legalEntityCustom,
  });
  const firmInitials = (coreState.firmDetails.name || 'F').substring(0, 2).toUpperCase();
  const logoUrl = coreState.firmDetails.logoUrl;
  const subtitle = isUnified ? 'Komplete ● Unified' : isProperty ? 'Atrium OS' : 'Vega OS';
  const currentFirmId = coreState.firmDetails?.id;

  // ── Retrieve the available workspaces when the menu opens ──────────
  // Same call as the Classic switcher: the bearer session rides along
  // (resolveCaller is strict — an email-only request is rejected, which is
  // what once made this list empty for everyone).
  useEffect(() => {
    if (!open || disabled || !currentUser?.email) return;
    let cancelled = false;
    setIsLoadingWorkspaces(true);
    diagnoseMutation({
      email: currentUser.email,
      sessionToken: bearerToken ?? undefined,
      userEmail: currentUser.email,
    })
      .then((result) => {
        if (cancelled) return;
        if (result.availableFirms) {
          // Stable order: the linked (current) firm first, then the others
          // oldest-created first — same ordering as ConnectionStatus.
          const sorted = [...result.availableFirms].sort((a: any, b: any) => {
            const aLinked = a.status === 'Linked' ? 0 : 1;
            const bLinked = b.status === 'Linked' ? 0 : 1;
            if (aLinked !== bLinked) return aLinked - bLinked;
            return (a.createdAt || 0) - (b.createdAt || 0);
          });
          setAvailableWorkspaces(sorted as WorkspaceItem[]);
        }
      })
      .catch(() => {
        if (!cancelled) setAvailableWorkspaces([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingWorkspaces(false);
      });
    return () => { cancelled = true; };
  }, [open, disabled, currentUser?.email, diagnoseMutation, bearerToken]);

  // ── Close: Escape / click outside ────────────────────────────────────
  const close = useCallback(() => {
    setOpen(false);
    // Restore focus to the trigger only when focus is inside the menu
    // (clicking outside already moved focus elsewhere).
    if (menuRef.current && menuRef.current.contains(document.activeElement)) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    const onPointer = (e: MouseEvent | TouchEvent) => {
      if (!rootRef.current || !e.target) return;
      if (!rootRef.current.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer, { passive: true });
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
    };
  }, [open, close]);

  // ── Keyboard movement inside the menu ────────────────────────────────
  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[data-ws-item]') ?? []
    ).filter((el) => !el.disabled);
    if (items.length === 0) return;
    e.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'ArrowDown'
        ? items[(currentIndex + 1) % items.length]
        : items[(currentIndex - 1 + items.length) % items.length];
    next?.focus();
  };

  // ── Switch workspace ─────────────────────────────────────────────────
  const handleSwitchWorkspace = async (targetFirmId: string) => {
    if (disabled || isSwitching) return;
    if (targetFirmId === currentFirmId) return;

    setIsSwitching(true);
    try {
      // The bearer session must ride along: resolveCaller is strict, and the
      // pre-extraction call omitted it (the switch silently failed).
      const result: any = await repairMutation({
        email: currentUser.email,
        targetFirmId,
        sessionToken: bearerToken ?? undefined,
      });
      if (result && result.success === false) {
        setIsSwitching(false);
        addToast(
          result.message || 'Could not switch workspace. Please try again — you remain in your current workspace.',
          { type: 'error', duration: 6000 }
        );
        return;
      }
      window.location.reload();
    } catch (e: any) {
      setIsSwitching(false);
      // UX-49 (Phase 1): silent failure made the switcher look broken —
      // users retried blind with no idea anything had failed. The error is
      // surfaced; the user stays in the current workspace and can retry.
      addToast(
        e?.message || 'Could not switch workspace. Please try again — you remain in your current workspace.',
        { type: 'error', duration: 6000 }
      );
    }
  };

  // ── Shared trigger bits ──────────────────────────────────────────────
  const monogram = (
    logoUrl ? (
      <img src={logoUrl} alt="Logo" className="h-full w-full object-cover" />
    ) : (
      firmInitials
    )
  );

  const commonTriggerProps = {
    ref: triggerRef,
    type: 'button' as const,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    'aria-controls': menuId,
    'aria-disabled': disabled || undefined,
  };

  return (
    <div
      ref={rootRef}
      className={`relative ${variant === 'mobile' ? 'flex items-center justify-center px-1' : ''}`}
    >
      {/* ONE trigger element for every surface: the variant decides the
          chrome (full Classic header vs compact monogram), the semantics
          (aria-haspopup/expanded/controls) stay identical. */}
      <button
        {...commonTriggerProps}
        onClick={() => !retracted && !disabled && setOpen((prev) => !prev)}
        title={variant === 'classic' ? (retracted ? firmName : undefined) : firmName}
        aria-label={variant === 'classic' ? undefined : `${firmName} — switch workspace`}
        className={
          variant === 'classic'
            ? `
              w-full h-16 flex items-center ${retracted ? 'justify-center' : 'px-4'}
              border-b border-slate-200 dark:border-zinc-800
              ${!retracted && !disabled ? 'hover:bg-slate-50 dark:hover:bg-zinc-800/50 cursor-pointer' : 'cursor-default'}
              transition-colors focus:outline-none
            `
            : `
              relative flex items-center justify-center overflow-hidden rounded-lg bg-primary-600 text-xs font-bold text-white shadow-sm
              focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1
              dark:focus-visible:ring-offset-zinc-900
              ${disabled ? 'cursor-default' : 'cursor-pointer hover:ring-2 hover:ring-primary-300 dark:hover:ring-primary-700'}
              ${variant === 'mobile' ? 'h-8 w-8' : 'mb-1 h-9 w-9'}
            `
        }
      >
        {variant === 'classic' ? (
          !retracted ? (
            <div className="flex-1 min-w-0 flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-primary-600 flex items-center justify-center text-white font-bold text-xs overflow-hidden flex-shrink-0 shadow-sm">
                {monogram}
              </div>
              <div className="flex-1 min-w-0 text-left">
                <h1 className="font-bold text-sm text-slate-800 dark:text-zinc-100 truncate leading-tight flex items-center gap-1.5">
                  <span className="truncate">{firmName}</span>
                  {!disabled && (
                    <ChevronDownIcon className={`w-3.5 h-3.5 flex-shrink-0 text-slate-400 dark:text-zinc-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
                  )}
                </h1>
                <p className="text-2xs text-slate-500 dark:text-zinc-500 font-medium uppercase tracking-wider mt-0.5">{subtitle}</p>
              </div>
            </div>
          ) : (
            <div className="mx-auto w-9 h-9 bg-primary-600 rounded-lg flex items-center justify-center text-white font-bold overflow-hidden shadow-sm">
              {monogram}
            </div>
          )
        ) : (
          <>
            {monogram}
            {!disabled && (
              <ChevronDown
                className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-white text-slate-500 dark:bg-zinc-800 dark:text-zinc-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
                strokeWidth={3}
                aria-hidden="true"
              />
            )}
          </>
        )}
      </button>

      {/* ── Workspace menu (shared) ────────────────────────────────── */}
      {open && !disabled && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Switch workspace"
          onKeyDown={onMenuKeyDown}
          className={`
            absolute z-50 overflow-hidden bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 shadow-xl rounded-lg
            animate-in fade-in duration-200
            ${variant === 'classic'
              ? 'top-full left-2 right-2 mt-1 slide-in-from-top-2'
              : variant === 'mobile'
                ? 'bottom-full left-0 mb-2 w-64 slide-in-from-bottom-2'
                : 'left-full top-0 ml-2 w-64 slide-in-from-left-2'}
          `}
        >
          <div className="p-1 space-y-0.5 max-h-[60vh] overflow-y-auto custom-scrollbar">
            <p className="px-3 py-2 text-2xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wider">Switch Workspace</p>

            {isLoadingWorkspaces ? (
              <div className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">Loading...</div>
            ) : availableWorkspaces.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">No other workspaces found.</p>
            ) : (
              availableWorkspaces.map((firm) => {
                const isActive = firm.id === currentFirmId;
                return (
                  <button
                    key={firm.id}
                    data-ws-item
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => handleSwitchWorkspace(firm.id)}
                    disabled={isActive || isSwitching}
                    title={isActive ? 'This is your current workspace' : `Switch to ${firm.name}`}
                    className={`
                      w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors
                      ${isActive
                        ? 'bg-primary-50 text-primary-700 dark:bg-primary-950/30 dark:text-primary-400 cursor-default'
                        : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-700'}
                    `}
                  >
                    <span className="truncate">{firm.name}</span>
                    {isActive ? (
                      <span className="flex shrink-0 items-center gap-1 text-2xs font-bold text-primary-600 dark:text-primary-400">
                        <CheckCircleIcon className="w-3.5 h-3.5" /> Active
                      </span>
                    ) : (
                      <span className="shrink-0 text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                        {isSwitching ? 'Switching…' : 'Switch'}
                      </span>
                    )}
                  </button>
                );
              })
            )}

            {showConnectAction && (
              <>
                <div className="h-px bg-slate-100 dark:bg-zinc-700 my-1 mx-2"></div>
                <button
                  data-ws-item
                  role="menuitem"
                  onClick={() => { setOpen(false); openModal('joinFirm'); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-zinc-700 rounded-lg transition-colors"
                >
                  <PlusIcon className="w-3.5 h-3.5" /> Connect New Workspace
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default WorkspaceSwitcher;
