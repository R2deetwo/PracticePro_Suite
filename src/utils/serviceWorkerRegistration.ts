/**
 * serviceWorkerRegistration — registers the offline application shell.
 *
 * POLICY
 *   - Production/staging builds only: dev servers reload constantly and a
 *     shell cache would fight HMR.
 *   - WEB ONLY: the Capacitor Android APK already ships its shell inside
 *     the WebView (webDir: dist/) — a service worker there would double-
 *     cache and complicate the update path for zero benefit. Registration
 *     is skipped on native.
 *   - Fire-and-forget: a failed registration must NEVER break boot — the
 *     app keeps the pre-worker behaviour (online shell, offline cache from
 *     practicepro_local).
 *   - NO skipWaiting, NO forced reload: a waiting worker activates on the
 *     next natural reload so a deploy can never yank the running page's
 *     assets out from under it or destroy pending offline work.
 */

import { isNativePlatform } from './capacitor';

export function registerServiceWorker(): void {
    try {
        // Dev mode: skip (HMR + shell cache do not mix).
        if (!import.meta.env.PROD) return;
        // Native APK: the shell is already packaged locally.
        if (isNativePlatform()) return;
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
        if (typeof window === 'undefined') return;

        window.addEventListener('load', () => {
            navigator.serviceWorker
                .register('/sw.js', { scope: '/' })
                .then((registration) => {
                    // A waiting worker means a new deployment is ready — it
                    // activates on the next reload. No forced reload here:
                    // the user may have unsent drafts or queued work on
                    // screen (Part B1: updates never destroy pending work).
                    registration.addEventListener('updatefound', () => {
                        const installing = registration.installing;
                        if (!installing) return;
                        installing.addEventListener('statechange', () => {
                            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                                // New version ready; it takes over on the
                                // next reload. Nothing intrusive is shown —
                                // the app is fully usable meanwhile.
                            }
                        });
                    });
                })
                .catch(() => {
                    // Offline shell unavailable — non-fatal, honest fallback
                    // is the existing localStorage/IndexedDB data cache.
                });
        });
    } catch {
        // Registration must never break boot.
    }
}
