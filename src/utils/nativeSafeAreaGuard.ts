/**
 * nativeSafeAreaGuard — belt-and-braces clamp for the native safe-area
 * bridge (APK layout fix, 2026-11-29).
 *
 * MainActivity (Android) bridges the REAL system-bar insets to the web
 * layer as CSS custom properties on <html>:
 *   --native-safe-top / --native-safe-bottom
 * The CSS consumes them as a floor: max(env(safe-area-inset-*), var(--native-safe-*)).
 *
 * WHY A GUARD: APK build 1.0.931 and older published PHYSICAL pixels as
 * CSS px (no density division), so a ~24dp status bar arrived as a
 * 63-72px value and every pt-safe surface padded 2-3x too tall — the
 * giant blank band between the Android status bar and the app header on
 * every view. MainActivity now divides by the display density; this
 * guard catches any future regression of that class (or an exotic OEM
 * reporting garbage) on the WEB side, where it ships without a new APK
 * for browsers and protects every future APK build.
 *
 * RULES (modern phone reality: top 24-48 CSS px, bottom 0-34 CSS px):
 *   - top   > 64 CSS px  -> invalid -> clamp to 48
 *   - bottom > 56 CSS px -> invalid -> clamp to 34
 *   - absent/NaN/<=0     -> untouched (plain browsers never set these)
 * Logs once per invalid value so diagnostics can see the raw value.
 *
 * The guard runs at boot and re-runs whenever the native side re-assigns
 * the properties (MutationObserver on <html>'s style attribute) — the
 * Java side re-publishes on every insets change, so we must re-clamp.
 */

const TOP_INVALID_ABOVE = 64;
const BOTTOM_INVALID_ABOVE = 56;
const TOP_CEILING = 48;
const BOTTOM_CEILING = 34;

let warnedTop = false;
let warnedBottom = false;

function warnOnce(message: string) {
  // eslint-disable-next-line no-console
  console.warn('[nativeSafeAreaGuard]', message);
}

function readPx(el: HTMLElement, prop: string): number {
  const raw = el.style.getPropertyValue(prop);
  if (!raw) return NaN;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function clampNativeSafeArea(): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;

  const top = readPx(el, '--native-safe-top');
  if (!Number.isNaN(top) && top > TOP_INVALID_ABOVE) {
    el.style.setProperty('--native-safe-top', `${TOP_CEILING}px`);
    if (!warnedTop) {
      warnedTop = true;
      warnOnce(
        `--native-safe-top ${top}px exceeds ${TOP_INVALID_ABOVE}px — physical-px bug? Clamped to ${TOP_CEILING}px.`
      );
    }
  }

  const bottom = readPx(el, '--native-safe-bottom');
  if (!Number.isNaN(bottom) && bottom > BOTTOM_INVALID_ABOVE) {
    el.style.setProperty('--native-safe-bottom', `${BOTTOM_CEILING}px`);
    if (!warnedBottom) {
      warnedBottom = true;
      warnOnce(
        `--native-safe-bottom ${bottom}px exceeds ${BOTTOM_INVALID_ABOVE}px — physical-px bug? Clamped to ${BOTTOM_CEILING}px.`
      );
    }
  }
}

export function installNativeSafeAreaGuard(): void {
  if (typeof document === 'undefined') return;
  try {
    clampNativeSafeArea();
    // Re-clamp whenever the native bridge re-assigns the properties
    // (insets change, rotation, keyboard, onResume republish).
    const observer = new MutationObserver(() => clampNativeSafeArea());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
    });
  } catch {
    // Never block boot on a diagnostics-grade guard.
  }
}
