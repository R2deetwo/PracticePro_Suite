# APK Layout Audit — Phase 0 Findings (2026-11-29)

Scope: the owner's symptoms S1–S6 (top blank band above the app header on
every view, ALOA/Court panel spacing, Document Preview chrome, phone-width
layout across all views). Suspected causes H1–H7 from the build brief were
each verified against the code at v1.0.931 (build 1347). Evidence is
file:line + computed numbers. Device-side confirmation of the H1 numbers
awaits the owner's diagnostics-overlay output from the next APK build
(acceptance rule 7 of the brief).

---

## H1 — UNIT BUG in the native inset bridge: VERIFIED (root cause of the top gap)

**Old code** (`android/app/src/main/java/com/practicepro/app/MainActivity.java`,
`bridgeSystemBarInsetsToWebView()`, pre-fix):

```java
final int top = bars.top;      // PHYSICAL pixels
final int bottom = bars.bottom;
...
"document.documentElement.style.setProperty('--native-safe-top','" + top + "px');"
```

`WindowInsetsCompat.getInsets()` returns **physical** pixels. The property is
consumed by CSS as **CSS px**, where 1 CSS px = `density` physical px. No
division by `DisplayMetrics.density` existed — the physical value was
published verbatim.

**Consumption chain** (the padded band above the `< > … CU` app header):

- `src/index.css:1360` — `--safe-area-top: max(env(safe-area-inset-top, 0px), var(--native-safe-top, 0px))`
- `src/index.css:1383` — `.pt-safe { padding-top: var(--safe-area-top) }`
- `src/components/App.tsx:714` — the app shell `div` carries `pt-safe` for
  every view except Quick Capture
- `src/components/Header.tsx:366` — the header itself has NO safe padding
  (`h-16 … sticky top-0`), so the shell padding is the entire band.

**Unit evidence (computed):** on a 2.625×-density device (420 dpi —
Infinix/Tecno/Samsung mid-range), a 24 dp status bar is
24 × 2.625 = **63 physical px**, published as `--native-safe-top: 63px` →
the web layer pads 63 **CSS px** — 2.625× the real ~24 CSS px bar. On a
2.75× device a 25 dp bar (69 physical px) becomes a 69 CSS px band. This is
exactly the reported 60–90 CSS px dead strip between the Android status bar
and the top of the app header (S1/S4), appearing on **every** view, and the
oversized bottom insets (dock sitting too high, S2). Because the window is
edge-to-edge, the status bar is drawn OVER the app's white shell background —
the visible blank strip = published inset − real bar height (≈ 63−24 = 39 to
84−24 = 60 CSS px depending on density).

**Pixel 7 profile (acceptance rule 2):** density 2.625, status bar 24 dp =
63 physical px. Old publish: `--native-safe-top: 63px` (buggy). New publish:
`--native-safe-top: 24.00px`.

**Fix shipped (this round):** `toCssPx()` divides by
`getResources().getDisplayMetrics().density`, publishes with two decimals
(`"24.00px"`); republish scheduled at 0.3 s/1 s/2.5 s/5 s after every insets
change and on every `onResume` (first dispatch can fire before the page
exists). Web-side belt-and-braces: `src/utils/nativeSafeAreaGuard.ts`
(installed in `src/main.tsx`) clamps `--native-safe-top` > 64 → 48 and
`--native-safe-bottom` > 56 → 34 and logs once. A new APK build is REQUIRED
for the Java change to reach installed devices (web-only deploys cannot
change native code).

**Config audit (no other inset source stacks on top):**
`capacitor.config.ts` — Capacitor's own SystemBars insets handling is
DISABLED (`insetsHandling: 'disable'`), so the plugin never pads the WebView
parent; `android/app/src/main/res/values/styles.xml` — no
`fitsSystemWindows`/window padding; `index.html:30-31` — viewport is
`viewport-fit=cover, interactive-widget=resizes-content`; no `padding-top`
on `html`/`body`/`#root` in `src/index.css`.

---

## H2 — Double top inset (shell + overlay): REFUTED for the header gap; single-owner rule already holds

The app header receives exactly ONE top inset: the shell's `pt-safe`
(`App.tsx:714`). `Header.tsx:366` has no safe padding, no banner sits above
it (`App.tsx:729` mounts `<Header />` directly inside the flex column;
the old CriticalLeaseBanner slot is retired, `App.tsx:730-736`).

The ALOA panel (`AloaPanel.tsx:167`) is `fixed top-0 bottom-0 right-0` with
its own `pt-[max(env(...), var(--native-safe-top,0px))]` — **fixed
positioning is viewport-relative, so the shell's padding does not and cannot
offset it**; the panel owns exactly one inset. The Quick Capture / Vox shell
owns its own inset (`QuickCaptureView.tsx:849`) and the shell correctly
drops `pt-safe` for it (`App.tsx:714`, `isQuickCapture ? '' : 'pt-safe'`).

Conclusion: no double inset exists anywhere in the chain above the header —
the reported gap is entirely H1. The panel's excessive top padding (S1) is
its own (single) inset inflated by H1.

---

## H3 — Raw `env()` in Court Mode / Quick Capture: VERIFIED (secondary)

Surfaces that use raw `env(safe-area-inset-*)` WITHOUT the
`--native-safe-*` floor (on WebViews < 140 `env()` resolves to 0, so these
ignore the native floor the rest of the app uses):

- `src/components/aloa/court/MatterBriefing.tsx:125` — `pb-[max(0.75rem, env(safe-area-inset-bottom))]`
- `src/components/aloa/court/MatterBriefing.tsx:240` — Record-outcome dock bottom padding
- `src/components/aloa/court/DiaryView.tsx:139` — `pb-[max(1rem, env(safe-area-inset-bottom))]`
- `src/components/aloa/court/OutcomeComposer.tsx:211` — dock bottom padding
- `src/components/quickcapture/SessionCaptureView.tsx:632,650` — `pb-[calc(...+env(...))]`
- `src/components/quickcapture/LegalPadView.tsx:234` — `pb-[calc(0.75rem+env(...))]`

(`QuickCaptureView.tsx:849,1629` and `AloaPanel.tsx:167` already use the
correct `max(env, var(--native-safe-*))` form.) Fix belongs to Phase 1.3.

---

## H4 — Sticky dock inside the Court scroller: VERIFIED

`MatterBriefing.tsx:124` — the matter body is the scroller
(`min-h-0 flex-1 overflow-y-auto overscroll-contain`), and the
"Record outcome" dock (`sticky bottom-0`, line ~240) is a child INSIDE that
scroller, with the endorsement content scrolling beneath it (S2's
content-below-the-dock symptom). `OutcomeComposer.tsx:211` already does it
correctly: the dock is a `flex-shrink-0` sibling AFTER the scroller. Fix
belongs to Phase 2.2 (PaneLayout).

---

## H5 — Height source disagreements: NOTED, not the top-gap cause

`AloaPanel.tsx:167` uses `h-[100dvh]` + `fixed top-0 bottom-0`;
`AndroidManifest.xml:69` — `windowSoftInputMode="adjustResize"`; viewport
carries `interactive-widget=resizes-content`. These are mutually consistent
and cannot produce the top gap. Phase 1.2 adds the `--app-height`
(`visualViewport.height`) fallback for keyboard-open layouts. To be
validated with the harness + overlay.

---

## H6 — PDF toolbar title squeeze: RESOLVED in the current build (no action)

The owner confirms the "Motion on Notice" vertical wrap is fixed in
build 3:33 ("The PDF toolbar title now renders correctly, so keep that").
Current code: `PdfViewer.tsx:507` — the title container is `min-w-0 flex-1`
(one line, truncates); control groups sit in a second row (`:758`,
`overflow-x-auto` strip). Keep as is; re-verify in the Phase 4 sweep.

---

## H7 — Floating lock-in-circle badge: identified; no longer overlapping in current build

The only floating lock-in-circle affordance in the code is the ALOA FAB's
amber Vox-tier lock (`AloaFAB.tsx:207-208`, an `absolute -top-1 -right-1`
badge on the FAB circle). The FAB itself is `fixed bottom-20 right-6`
(`AloaFAB.tsx:176`) — bottom-right, NOT the top band. In the owner's
earlier screenshots the badge floated inside the inflated top band of the
ALOA panel (S1); that band shrank with the H1 fix and the mobile top-bar
mic button was already removed per the owner's latest report. The
diagnostics overlay (`?layoutdebug=1`, or 5 taps on the latest changelog
version chip — founder only) prints live `--native-safe-*` + element rects
so the owner can confirm on the real device; if any badge still overlaps
chrome after the H1 fix lands, it will be relocated inside the in-flow
header per Phase 2.4.

---

## Owner device numbers

Pending: after the next APK build, paste the overlay output here (Copy
button) — specifically `--native-safe-top`, `env() resolved top`, and the
`shell` / `app-header` rect y-coordinates, which will confirm the
published CSS-px values and the ≤ 4 px residual gap acceptance rule.

## Diagnostics overlay (Phase 0.1) — shipped in this round

`src/components/layout/LayoutDebugOverlay.tsx` — activates via
`?layoutdebug=1` or 5 rapid taps on the latest "v{version}" chip in
Settings → What's New (founder role only). Prints live:
`window.innerWidth/innerHeight`, `visualViewport.width/height/offsetTop`,
`documentElement.clientHeight`, `devicePixelRatio`, raw
`--native-safe-top/bottom`, resolved `env()` (probe element), resolved
safe floor (`pt-safe/pb-safe` probe), and rects of shell / app-header /
main-content / bottom-nav / aloa-panel / aloa-top-row / court-scroller /
court-dock (probes wired with `data-layoutdbg` attributes). Copy-to-
clipboard included. Renders nothing unless activated.

## Playwright harness (Phase 0.2)

`tests/e2e/layout-viewport.spec.ts` — scheduled with Phase 1 (the harness
must assert the fixed pipeline, not the buggy one; before/after screenshot
directories land with the Phase 1 commit).
