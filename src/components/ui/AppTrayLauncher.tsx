/**
 * AppTrayLauncher — the Modern Workspace's four-square application-tray
 * trigger (Stitch: a compact grid glyph beside the workspace moniker).
 *
 * It is a TRIGGER only: the real AppLauncher overlay (Recent / Pinned / All
 * Applications, product + permission filtering, keyboard focus) stays mounted
 * by ModernWorkspaceShell. This primitive is product-agnostic — the caller
 * supplies `open` and `onToggle` — so nothing about applications, the
 * workspace registry or Convex lives here. Rides the ui/Button primitive
 * (type default, focus ring, 44px touch floor on coarse pointers) so the
 * ADR-0004 ratchet never grows.
 *
 * Visual contract (Stitch): 32px square, rounded-mw (8px), muted glyph at
 * rest, surface-3 tile + foreground glyph while the tray is open.
 */
import React from 'react';
import { LayoutGrid } from 'lucide-react';
import { Button } from './Button';

export interface AppTrayLauncherProps {
  open: boolean;
  onToggle: () => void;
  /** Accessible name; defaults to the launcher's purpose. */
  label?: string;
  className?: string;
}

export const AppTrayLauncher: React.FC<AppTrayLauncherProps> = ({
  open,
  onToggle,
  label = 'Open application launcher',
  className = '',
}) => (
  <Button
    variant="bare"
    size="sm"
    iconOnly
    icon={LayoutGrid}
    onClick={onToggle}
    aria-label={open ? `Close application launcher` : label}
    aria-expanded={open}
    aria-haspopup="dialog"
    title="Applications"
    className={`h-8 w-8 rounded-mw text-mw-fg-muted transition-colors duration-state-change hover:text-mw-fg hover:bg-mw-surface-3 focus-visible:ring-2 focus-visible:ring-mw-accent ${
      open ? 'bg-mw-surface-3 text-mw-fg' : 'bg-transparent'
    } ${className}`}
  />
);

export default AppTrayLauncher;
