/**
 * appHeight — publishes the real visual-viewport height as a CSS custom
 * property (APK layout program, Phase 1.2, 2026-11-29).
 *
 * `100dvh` is the right height source on modern engines, but edge cases
 * remain (old Android WebViews without dvh, keyboard-open layouts where
 * the small viewport disagrees, OEM browsers). This publisher writes
 * `--app-height: <h>px` on <html> from `visualViewport.height` on every
 * resize / orientationchange, so `.h-app` (index.css) has a live,
 * accurate fallback:
 *
 *   .h-app { height: var(--app-height, 100vh); }
 *   @supports (height: 100dvh) { .h-app { height: 100dvh; } }
 *
 * With the soft keyboard open (viewport meta interactive-widget=
 * resizes-content + manifest adjustResize), visualViewport.height is the
 * REAL visible area — docks and focused inputs stay on screen.
 *
 * No-op where visualViewport is unsupported (falls back to innerHeight
 * once); never throws.
 */

export function installAppHeightPublisher(): void {
  if (typeof window === 'undefined') return;
  try {
    const doc = document.documentElement;
    const publish = () => {
      const height = window.visualViewport?.height ?? window.innerHeight;
      if (height > 0) {
        doc.style.setProperty('--app-height', `${Math.round(height)}px`);
      }
    };
    publish();
    window.addEventListener('resize', publish);
    window.addEventListener('orientationchange', publish);
    window.visualViewport?.addEventListener('resize', publish);
    // Republish after load + font settle (layout shifts can change the
    // viewport height report on some engines).
    window.addEventListener('load', publish);
  } catch {
    // Never block boot on a layout nicety.
  }
}
