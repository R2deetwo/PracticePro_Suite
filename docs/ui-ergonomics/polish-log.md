# UI Ergonomics Polish Log — Round R89

**Date:** 2026-12-12 · **Scope:** single-pass polish + ergonomics upgrade across the operational app (Atrium / Vega / Komplete workspaces), driven by the owner's four Document Viewer defects plus a full-app inventory (see `app-page-inventory.md`). Business logic, data integrity and working workflows untouched; no marketing flair added; product separation (Atrium property register vs Vega legal register) preserved throughout.

**Verification basis for every entry below:** `tsc --noEmit` 0 errors (root + convex), `vitest` 5292 passed / 0 failed, identity audit passed, ADR-0004 ratchet held at 2156 (no new raw elements), production `vite build` green (30.3s), Playwright verification `scripts/dv-verify.cjs` 15/15 and app sweep 0px horizontal overflow + 0 blank icon buttons on every captured route (1440px + 390px, both skins). Sandbox note: the verification harness polyfills `Map/WeakMap.prototype.getOrInsertComputed` (Map Upsert) because the sandbox Chromium predates the API that pdfjs-dist 6.5 requires; current user browsers ship it.

---

## 1. Document Viewer — `KOZY – THE KEEP TENANCY AGREEMENT` (the four owner defects)

### 1.1 Blank buttons between Zoom In (+) and the Thumbnails/Grid controls — FIXED
`src/components/documents/PdfViewer.tsx`
- **Defect:** the two rotate controls rendered as blank gray pills. Root cause: the ADR-0004 migration (b2539cda) converted them to `ui/Button variant="bare"` but left the default `size="md"`, which injects `px-4 py-2 text-sm` — 32px of padding inside the caller's pinned 28px (`w-7 h-7`) box leaves a negative content box, and the icon (a flex item without `shrink-0`) squeezed to **width 0** (measured: `svgRect w:0`). No other blank-icon instance exists (sweep: 0 blank icon buttons anywhere).
- **Fix:** `iconOnly size="sm"` (28px square hit box, zero padding) + the icon via the primitive's `icon` prop; `aria-label`/`title` preserved; pill styling verbatim otherwise.
- **Verified:** svg paints 16×16 in both inline and immersive modes and on 390px; buttons exactly 28×28 like their zoom neighbors.

### 1.2 Thumbnail strip top-edge clipping — FIXED
`src/components/documents/PdfViewer.tsx` (strip + `PdfThumbnail`)
- **Defect:** the strip row was a fixed `h-[150px]` holding 160px-tall thumbnail buttons, so every frame's top 10px poked above the scroll container and the selected page's `ring-2` clipped against the strip's top boundary (measured clearance −1px). Hovered frames had no outline at all (background tint only).
- **Fix:** row auto-sizes to the buttons (~164px) with `pt-2.5` ring clearance; dropped the redundant inline `maxHeight: 180px` (row height bounds the strip); inactive thumbnails gain a hairline `hover:ring-1` frame that mirrors the selected one. Bottom/page-number styling unchanged, as directed.
- **Verified:** selected ring clearance 11px top / 8px bottom (both modes), hovered frame 11px; 6/6 thumbnails painted; page numbers visible (hit-test).

### 1.3 Tile mode bottom clipping outside immersive view — FIXED
`src/components/details/DocumentDetailView.tsx`
- **Defect:** the inline viewer lived in an `overflow-hidden` Preview pane (viewport minus detail header + tab bar ≈ 630px) while its wrapper demanded `h-[80vh] min-h-[600px]` (720px) — the tile/thumbnail strip and bottom hint bar were cut off with no scroll path (viewer bottom at 970px > 900px viewport).
- **Fix:** the PDF wrapper, the "Preparing document preview…" state, and the image branch now fill the pane (`h-full` + `min-h-[420px]`, `max-h-full` for images) instead of an arbitrary 80vh.
- **Verified:** with tile mode open, viewer bottom 883px ≤ 900px viewport; continuous (grid) mode likewise; no horizontal overflow at 390px.

### 1.4 Mixed blue/green accents across modes — FIXED
`src/components/documents/DocumentPreviewModal.tsx` + `src/contexts/AccentThemeContext.tsx`
- **Defect:** the immersive overlay renders via `createPortal` to `document.body` — outside the `.app-container` that carries the accent skin — so it resolved the corporate **green** `:root` register while the inline viewer wore the workspace **blue** (Vega/Komplete) register. The same document viewer answered in two accents depending on mode.
- **Fix:** the overlay root re-applies the resolved `skinClass` (`useAccentSkinClass`, new null-safe accessor), codified as the R89 portal-skin rule in the context's doc block. Every active/selected state (mode toggle, thumbnails ring, download, focus rings) now answers in ONE palette per workspace.
- **Verified:** overlay `app-skin-vega` ≡ app container; `--color-primary-600` resolves `30 78 216` (the Vega blue) in immersive; thumbnail ring shadow `rgb(30, 78, 216)`.

## 2. Same-class fixes discovered by the audit

### 2.1 "What's New" pill covered the immersive viewer's thumbnails — FIXED
`src/overlays/constants.ts`, `src/components/WhatsNew.tsx`
- **Defect:** the persistent announcement floater rode the `toastSub` tier (z-9998) and sat ON TOP of the document preview overlay (z-5000), covering the strip's first page numbers (owner-visible while reading a tenancy agreement).
- **Fix:** new governed rung `whatsNew` (z-2900, between docked panels and the terms bar): visible while browsing, below every modal; re-emerges when the overlay closes. Z_CLASS ≡ Z_TIERS unit test kept green.
- **Verified by hit-test:** page numbers 1–2 now paint uncovered in immersive mode.

### 2.2 Viewer toolbar clipped at 390px — FIXED
`src/components/documents/PdfViewer.tsx` — the three toolbar clusters (file info / page nav / view-zoom-rotate-print) exceed one row at 390px; the rightmost controls were cut by the viewer's `overflow-hidden` frame. Toolbar now `flex-wrap` (controls flow to a second row instead of being clipped). No horizontal overflow (measured delta 0px).

### 2.3 Demo documents never previewed (CSP) — FIXED
`src/utils/demoData.ts`, `public/demo/kozy-tenancy-agreement.pdf`, `DocumentDetailView.tsx`
- **Defect:** demo fixtures pointed at an external `w3.org` dummy.pdf that the app's own CSP `connect-src` blocks in dev AND production — the demo document preview was broken everywhere, and `FileViewer` only fetched `blob:`/`data:`/`http*` URLs, so relative paths silently never loaded (stuck on "Preparing document preview…").
- **Fix:** demo PDFs served same-origin from `/demo/` (6-page sample shipped in `public/demo/`); `FileViewer` accepts relative `'/…'` file URLs.

### 2.4 Portal-skin standard applied to the remaining portaled accent surfaces — FIXED
`src/components/ui/Menu.tsx`, `src/components/modals/TeamMessageModal.tsx`, `src/components/modals/OnboardUnitLedgerModal.tsx`
- The shared dropdown `Menu` (checked items' `text-primary-600`), TeamMessageModal (accent bar, send CTA) and the unit-ledger onboarding modal (apply CTA) all render portaled to `document.body` and had the same green-fallback mismatch in Vega/Komplete workspaces. Each portal root now re-applies the resolved skin class (§1.4 rule).
- `ui/ChatMessageBubble.tsx`: its context menu carried a raw inline `zIndex: 99999` — above the crash-screen tier, outside the UX-18 z-ladder governance; normalized to the `systemAlert` rung (z-9999) like every other context menu.

## 3. Audit notes — observed, deliberately NOT changed

- **Demo-mode Convex rejections:** Financials (Atrium), Analytics, Archive surface the generic ErrorBoundary in the demo workspace (demo session has no real Convex auth; `getFinancialOverview` rejects "Unauthenticated"). Production sessions are authenticated; auth behavior untouched by design. If the public demo should be fully walkable, a demo-auth bypass for those read queries is the follow-up.
- **Renderer crashes in the sweep harness:** sporadic Chromium renderer deaths on heavy routes in this sandbox (environment-class; not app regressions — production users unaffected).
- **Density watch-points (no change):** Financials' 11-tab row (unified money console — purposeful) and the Dashboard fixed-position stack (banner/checklist/FAB/pill) — both monitored; the only collision in that stack was the pill (fixed §2.1).
- **Marketing surfaces untouched:** no hero banners, buzzword cards or decorative scroll animations added anywhere (per brief); `/vega`, `/atrium`, hub follow `DESIGN.md` R38 and were not in this pass's blast radius.
- **Token consistency:** status colors already converge on the UX-02 semantic `--status-*` vocabulary across the audited views; no stray literal status hues found. Detail tab bars (Matter tab row is the reference) and Settings' sectioned model are consistent — kept as-is.

## 4. Gates (all green on the final tree)

`tsc --noEmit` 0/0 · `tsc -p convex` 0/0 · `vitest run` 5292 passed (1 skipped) · `audit-identity.py` passed · `check-ui-primitives.mjs` ratchet held at 2156 · `vite build` 30.3s green · Playwright: viewer 15/15, app sweep overflowX 0px / 0 blank icon buttons on every route (1440px both skins + 390px).
