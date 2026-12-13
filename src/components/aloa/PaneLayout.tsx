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
 */

import React from 'react';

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
}

const PaneLayout: React.FC<PaneLayoutProps> = ({
  header,
  children,
  dock,
  bodyClassName,
  scrollerClassName,
  dockClassName,
  scrollerProbe,
  dockProbe,
}) => (
  <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
    {header ? <div className="flex-shrink-0">{header}</div> : null}
    <div
      data-layoutdbg={scrollerProbe}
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

export default PaneLayout;
