/**
 * PaneLayout — the standard mobile-pane scaffold (APK layout program,
 * Phase 2.2, 2026-11-29).
 *
 * Every ALOA pane (chat, Vox, Court diary/briefing/composer) is a flex
 * column with EXACTLY three regions:
 *
 *   header  (flex-shrink-0)      — pane chrome, never scrolls
 *   scroller (flex-1 min-h-0 overflow-y-auto overscroll-contain)
 *   dock    (flex-shrink-0, padding-bottom floor max(0.75rem, var(--safe-bottom)))
 *
 * RULES (docs/ui-audit/apk-layout/FINDINGS.md, H4):
 *   - NO `sticky bottom-0` docks inside a scroller: sticky-in-scroller is
 *     fragile on Android WebViews (resize, keyboard, overscroll) and lets
 *     content paint beneath the dock. The dock is a SIBLING after the
 *     scroller (this component enforces it — tests/unit/noRawSafeArea.test.ts
 *     lints against sticky-in-scroller in the Court folder).
 *   - The dock's bottom padding carries the gesture-bar floor
 *     (var(--safe-bottom)) so the pane footer sits flush to the edge —
 *     the PANEL no longer pads the bottom (AloaPanel owns only the top
 *     inset; each pane owns its bottom).
 *   - `min-h-0` on the scroller is what lets it actually shrink (a flex
 *     child's min-height:auto would blow out the column).
 *   - Keyboard-open: with adjustResize + interactive-widget=resizes-content
 *     + the --app-height publisher, the column shrinks and the dock stays
 *     above the keyboard; the focused textarea is inside the scroller.
 *
 * Optional data-layoutdbg probes feed the hidden diagnostics overlay
 * (src/components/layout/LayoutDebugOverlay.tsx).
 *
 * ROUND 54 (owner spec 2026-12-07, APK gesture round): OPT-IN pull-to-
 * refresh on the scroller — the APK's native gesture convention. Pass
 * `onPullToRefresh` and the pane gains it: touch-drag past the top of the
 * scroller rubber-bands the indicator, release past the threshold runs the
 * handler (spinner until it settles), desktop stays untouched.
 */

import React from "react";

export interface PaneLayoutProps {
  /** pane chrome above the scroller (flex-shrink-0); omitted when absent */
  header?: React.ReactNode;
  /** scrollable body; wrapped in bodyClassName when provided */
  children: React.ReactNode;
  /** the pane's footer/dock — ALWAYS a sibling after the scroller, never sticky inside it */
  dock?: React.ReactNode;
  /** classes for the scroller's inner content wrapper (e.g. "space-y-4 px-3 pt-3") */
  bodyClassName?: string;
  /** extra classes on the scroller itself (e.g. its own padding) */
  scrollerClassName?: string;
  /** extra dock classes (e.g. "space-y-2"); the inset floor stays */
  dockClassName?: string;
  /** LayoutDebugOverlay probe names for the scroller / dock */
  scrollerProbe?: string;
  dockProbe?: string;
  /**
   * ROUND 54: the pull-to-refresh handler — opt in per pane. Only touch
   * drags starting at the very top of the scroller arm the gesture; the
   * indicator rubber-bands with the drag and the refresh runs on release
   * past ~64px. The handler resolves when the pane may settle (the caller
   * revalidates its own data).
   */
  onPullToRefresh?: () => Promise<void> | void;
}

/** Drag distance (px) that commits the refresh on release. */
const PULL_THRESHOLD = 64;
/** The rubber-band ceiling for the visible indicator (px). */
const PULL_MAX = 96;

const PaneLayout: React.FC<PaneLayoutProps> = ({
  header,
  children,
  dock,
  bodyClassName,
  scrollerClassName,
  dockClassName,
  scrollerProbe,
  dockProbe,
  onPullToRefresh,
}) => {
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  const [pull, setPull] = React.useState(0);
  const [refreshing, setRefreshing] = React.useState(false);
  const gesture = React.useRef<{ startY: number; active: boolean } | null>(null);

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!onPullToRefresh || refreshing) return;
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollTop > 0) {
      gesture.current = null;
      return;
    }
    gesture.current = { startY: e.touches[0]?.clientY ?? 0, active: true };
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g?.active || refreshing) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    // Mid-gesture scroll-away (the user flicked up instead) cancels the pull.
    if (scroller.scrollTop > 0) {
      gesture.current = null;
      setPull(0);
      return;
    }
    const delta = (e.touches[0]?.clientY ?? 0) - g.startY;
    if (delta <= 0) {
      setPull(0);
      return;
    }
    // Rubber-band: diminishing visible travel past the first screen inch.
    const band = Math.min(PULL_MAX, delta * 0.55);
    setPull(band);
  };

  const onTouchEnd = async () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.active || refreshing || !onPullToRefresh) {
      setPull(0);
      return;
    }
    if (pull < PULL_THRESHOLD) {
      setPull(0);
      return;
    }
    setRefreshing(true);
    setPull(0);
    try {
      await onPullToRefresh();
    } catch {
      // The handler's own surfaces report failure; the pane still settles.
    } finally {
      setRefreshing(false);
    }
  };

  const showIndicator = (pull > 0 || refreshing) && Boolean(onPullToRefresh);
  const progress = Math.min(1, pull / PULL_THRESHOLD);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {header ? <div className="flex-shrink-0">{header}</div> : null}
      {/* ROUND 54: the pull-to-refresh indicator — a sibling ABOVE the
          scroller (same H4 discipline as the dock: never sticky inside it).
          It occupies its rubber-band height so the scroller never shifts
          visually while content stays put. */}
      {showIndicator ? (
        <div
          className="flex-shrink-0 overflow-hidden"
          style={{ height: refreshing ? 34 : pull }}
          data-testid="pane-pull-indicator"
        >
          <div className="flex h-full items-center justify-center">
            {refreshing ? (
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" aria-hidden="true" />
            ) : (
              <span
                className="h-4 w-4 rounded-full border-2 border-primary-400/60"
                style={{ transform: `rotate(${progress * 270}deg)` }}
                aria-hidden="true"
              />
            )}
          </div>
        </div>
      ) : null}
      <div
        ref={scrollerRef}
        data-layoutdbg={scrollerProbe}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={() => void onTouchEnd()}
        onTouchCancel={() => {
          gesture.current = null;
          setPull(0);
        }}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${scrollerClassName ?? ''}`}
      >
        {bodyClassName ? <div className={bodyClassName}>{children}</div> : children}
      </div>
      {dock ? (
        <div
          data-layoutdbg={dockProbe}
          className={`flex-shrink-0 border-t border-hairline bg-white p-3 pb-[max(0.75rem,var(--safe-bottom))] dark:border-zinc-800 dark:bg-zinc-950 ${dockClassName ?? ''}`}
        >
          {dock}
        </div>
      ) : null}
    </div>
  );
};

export default PaneLayout;
