/**
 * usePwaInstallPrompt — the interactive half of the Add-to-Home-Screen
 * prompt (pure logic in src/utils/pwaInstall.ts, the card UI in
 * src/components/InstallPromptCard.tsx).
 *
 * Contract (owner spec, 2026-12-13):
 *   1. Auth-gated: the CARD only shows for signed-in users (the card
 *      component enforces this) — but the EVENT LISTENERS run from boot,
 *      because Chromium fires `beforeinstallprompt` on first load, long
 *      before anyone signs in. Capturing early means the prompt is ready
 *      the moment the user is.
 *   2. Never inside the Capacitor APK (isNativePlatform) and never when
 *      already installed (standalone display-mode / appinstalled).
 *   3. Chromium-class browsers prompt natively via the captured event;
 *      iOS/iPadOS get a Share → Add to Home Screen hint; desktop Safari
 *      a File → Add to Dock hint; everything else suppresses cleanly —
 *      no dead buttons.
 *   4. "Not now" records a 21-day cooldown in localStorage; a completed
 *      install suppresses the prompt permanently.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isNativePlatform } from '../utils/capacitor';
import {
  LS_DISMISSED_AT,
  LS_INSTALLED,
  cooldownActive,
  isStandaloneDisplay,
  classifyInstallPlatform,
  type InstallPlatform,
} from '../utils/pwaInstall';
/** The vendor event Chromium fires when the app is installable. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaInstallState {
  /** 'chromium' | 'ios' | 'safari-desktop' | 'unsupported' */
  platform: InstallPlatform;
  /** True when the card should be visible (all gates + delay passed). */
  canPrompt: boolean;
  /** True once install completed (drives permanent suppression). */
  isInstalled: boolean;
  /** Open the native install dialog (Chromium only; no-op elsewhere). */
  promptInstall: () => Promise<void>;
  /** "Not now" — hides the card and starts the cooldown. */
  dismiss: () => void;
}

const readDismissedAt = (key: string): number | null => {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null; // private mode etc. — behave like "never dismissed"
  }
};

const readInstalled = (): boolean => {
  try {
    return window.localStorage.getItem(LS_INSTALLED) === '1';
  } catch {
    return false;
  }
};

/**
 * @param authed true once the user is signed in — OR, since the Portal PWA
 *        round (CSO brief, Chunk 6.2), when an ANONYMOUS visitor is ON one
 *        of the two portal login routes (the card resolves that context
 *        itself and passes it here).
 * @param variantResolved true once the product/portal context resolved —
 *        the card must not flash the wrong product name during hydration.
 * @param showDelayMs grace period after the gates pass before the card
 *        appears (default 8s) so it never clashes with the splash or the
 *        first paint of a workspace/portal.
 * @param dismissKey the per-variant dismissal key (portals remember
 *        dismissal SEPARATELY — dismissing on the Residents' Portal never
 *        suppresses the Clients' Portal prompt).
 */
export function usePwaInstallPrompt(
  authed: boolean,
  variantResolved: boolean,
  showDelayMs = 8000,
  dismissKey: string = LS_DISMISSED_AT,
): PwaInstallState {
  // Native shell: the APK is already the installed app. Freeze the whole
  // hook (listeners included) — nothing about a web install applies.
  const native = isNativePlatform();

  const deferredRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [hasPrompt, setHasPrompt] = useState(false);
  const [installed, setInstalled] = useState(() => !native && isStandaloneDisplay() || readInstalled());
  const [dismissedAt, setDismissedAt] = useState<number | null>(() => (native ? 0 : readDismissedAt(dismissKey)));
  const [sessionHidden, setSessionHidden] = useState(false);
  const [delayElapsed, setDelayElapsed] = useState(false);

  // Variant changes swap the dismissal key (per-portal memory) — re-read
  // once so the cooldown state follows the active context.
  useEffect(() => {
    if (native) return;
    setDismissedAt(readDismissedAt(dismissKey));
  }, [dismissKey, native]);

  // ── Event capture (from boot, pre-auth) ──────────────────────────────
  useEffect(() => {
    if (native) return;

    const onBeforeInstall = (e: Event) => {
      // Keep the browser's own mini-infobar out of the picture; OUR card
      // is the only install UI.
      e.preventDefault();
      deferredRef.current = e as BeforeInstallPromptEvent;
      setHasPrompt(true);
    };
    const onInstalled = () => {
      setInstalled(true);
      try {
        window.localStorage.setItem(LS_INSTALLED, '1');
      } catch { /* best-effort persistence */ }
      // The deferred event is spent after a successful install.
      deferredRef.current = null;
      setHasPrompt(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    // A display-mode change to standalone (user installed via browser
    // menu while our card was up) is the same outcome.
    const mql = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) onInstalled();
    };
    mql?.addEventListener?.('change', onDisplayChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      mql?.removeEventListener?.('change', onDisplayChange);
    };
  }, [native]);

  // Re-check standalone on visibility changes (iOS "Add to Home Screen"
  // from the share menu returns to a foreground tab that is now installed).
  useEffect(() => {
    if (native) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && isStandaloneDisplay()) {
        setInstalled(true);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [native]);

  // ── The appearance delay ─────────────────────────────────────────────
  useEffect(() => {
    if (!authed || !variantResolved || installed) {
      setDelayElapsed(false);
      return;
    }
    const t = window.setTimeout(() => setDelayElapsed(true), showDelayMs);
    return () => window.clearTimeout(t);
  }, [authed, variantResolved, installed, showDelayMs]);

  const platform = classifyInstallPlatform(hasPrompt);

  const canPrompt =
    !native &&
    !installed &&
    !sessionHidden &&
    authed &&
    variantResolved &&
    delayElapsed &&
    !cooldownActive(Date.now(), dismissedAt) &&
    (platform === 'chromium' || platform === 'ios' || platform === 'safari-desktop');

  const promptInstall = useCallback(async () => {
    const ev = deferredRef.current;
    if (!ev) return;
    try {
      await ev.prompt();
      const choice = await ev.userChoice;
      if (choice.outcome === 'accepted') {
        // appinstalled will fire; hide immediately either way — the user
        // has answered the question, don't re-ask this session.
        setSessionHidden(true);
      } else {
        // Declined the NATIVE dialog — treat as a dismissal (cooldown,
        // remembered per variant via dismissKey).
        setSessionHidden(true);
        const now = Date.now();
        try {
          window.localStorage.setItem(dismissKey, String(now));
        } catch { /* best-effort */ }
        setDismissedAt(now);
      }
    } catch {
      setSessionHidden(true);
    }
  }, [dismissKey]);

  const dismiss = useCallback(() => {
    setSessionHidden(true);
    const now = Date.now();
    try {
      window.localStorage.setItem(dismissKey, String(now));
    } catch { /* best-effort */ }
    setDismissedAt(now);
  }, [dismissKey]);

  return { platform, canPrompt, isInstalled: installed, promptInstall, dismiss };
}
