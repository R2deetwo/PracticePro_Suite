import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../contexts/AuthContext';
import { useProduct } from '../contexts/ProductContext';
import { resolvePwaSurfaceLive } from '../utils/pwaInstall';
import { Button } from './ui';
import { Z_CLASS } from '../overlays/constants';

const DISMISS_UNTIL_KEY = 'practicepro_pwa_install_dismissed_until';
const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const PWA_INSTALL_VISIBILITY_EVENT = 'practicepro:pwa-install-visible';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as any)?.standalone === true
  );
}

function isInCooldown(): boolean {
  try {
    const raw = localStorage.getItem(DISMISS_UNTIL_KEY);
    if (!raw) return false;
    const until = Number(raw);
    return Number.isFinite(until) && Date.now() < until;
  } catch {
    return false;
  }
}

function notifyFabVisibility(visible: boolean) {
  try {
    window.dispatchEvent(new CustomEvent(PWA_INSTALL_VISIBILITY_EVENT, { detail: { visible } }));
  } catch {
    // ignore
  }
}

export const PwaInstallPrompt: React.FC<{ isAppActive?: boolean }> = ({ isAppActive = true }) => {
  const { currentUser } = useAuth();
  const { isProperty, isUnified, isSentry } = useProduct();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  const isEligibleEnv =
    Boolean(currentUser) &&
    isAppActive &&
    !Capacitor.isNativePlatform() &&
    !isStandaloneMode() &&
    !isInCooldown();

  useEffect(() => {
    if (!isEligibleEnv) {
      setVisible(false);
      notifyFabVisibility(false);
      return;
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setVisible(true);
      notifyFabVisibility(true);
    };

    const onAppInstalled = () => {
      setVisible(false);
      setDeferredPrompt(null);
      notifyFabVisibility(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
      notifyFabVisibility(false);
    };
  }, [isEligibleEnv]);

  if (!isEligibleEnv || !visible) return null;

  // SENTRY STANDALONE PHASE 1: the install prompt names the real product.
  // VEGA TITLE ISOLATION (owner directive §8, 2026-12-27): a unified firm
  // browsing the VEGA surface installs the VEGA PWA — the surface, not the
  // product record, decides what the prompt advertises. Komplete copy stays
  // for the Komplete shell (start /?shell=komplete).
  const pwaSurface = resolvePwaSurfaceLive(window.location.pathname, window.location.search, isUnified ? 'unified' : undefined);
  const productTitle = pwaSurface === 'vega'
    ? 'Add PracticePro Vega to Home Screen'
    : pwaSurface === 'atrium'
    ? 'Add PracticePro Atrium to Home Screen'
    : pwaSurface === 'sentry'
    ? 'Add PracticePro Sentry to Home Screen'
    : isUnified
    ? 'Add PracticePro Komplete to Home Screen'
    : isSentry
    ? 'Add PracticePro Sentry to Home Screen'
    : isProperty
    ? 'Add PracticePro Atrium to Home Screen'
    : 'Add PracticePro Vega to Home Screen';

  const handleDismiss = () => {
    try {
      localStorage.setItem(DISMISS_UNTIL_KEY, String(Date.now() + COOLDOWN_MS));
    } catch {
      // ignore
    }
    setVisible(false);
    notifyFabVisibility(false);
  };

  const handleInstall = async () => {
    if (!deferredPrompt) {
      handleDismiss();
      return;
    }
    try {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice;
    } catch {
      // ignore prompt cancellation
    } finally {
      setDeferredPrompt(null);
      setVisible(false);
      notifyFabVisibility(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label={productTitle}
      style={{ bottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      className={`fixed right-4 md:right-6 ${Z_CLASS.installPrompt} w-[min(22rem,calc(100vw-2rem))] rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 shadow-2xl p-4 transition-all duration-300 ease-out`}
    >
      <div className="flex items-start gap-3">
        <img
          src="/icon-192.png"
          alt="PracticePro"
          className="w-12 h-12 rounded-lg object-contain flex-shrink-0 border border-slate-100 dark:border-zinc-800 bg-white"
        />
        <div className="flex-1 min-w-0">
          <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
            {productTitle}
          </h4>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
            Launch faster from your home screen with offline-ready quick access.
          </p>
          <div className="flex items-center justify-end gap-2 mt-3">
            <Button variant="ghost" size="sm" onClick={handleDismiss}>
              Not now
            </Button>
            <Button variant="primary" size="sm" onClick={() => void handleInstall()}>
              Install
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PwaInstallPrompt;
