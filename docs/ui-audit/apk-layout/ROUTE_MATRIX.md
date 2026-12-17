# APK Layout — Route Matrix & Sweep Status (2026-11-29)

Program: "EVERY page, sub-page, modal, drawer, tab and feature must render
correctly on the APK at 360–430px wide, with and without a gesture bar,
with the keyboard open, in light and dark, and stay correct after future
changes" (owner requirement S6).

Phases 0–2 and the S5 target of Phase 3 shipped in rounds 31–32 (commits
`1a46edc2`, `f03134e6`, this round). This file is the per-surface matrix
and the DEFERRED ledger — nothing is silently skipped.

## Fixed this round (PASS — by construction + unit gates)

| Surface | Fix | Gate |
| --- | --- | --- |
| EVERY view — top gap above app header (S1/S4) | MainActivity publishes CSS px (density-divided, 2 decimals) instead of physical px; web-side clamp guard | `git diff MainActivity.java`; owner overlay confirmation PENDING (see below) |
| EVERY view — bottom insets | one `--safe-top/--safe-bottom` pipeline; all raw `env()` in aloa/, quickcapture/, PdfViewer eliminated | `tests/unit/noRawSafeArea.test.ts` (fails on any raw env() / sticky dock) |
| Court matter briefing (S2) | Record-outcome dock moved out of the scroller into a `PaneLayout` dock slot — content can no longer paint below it | `rg "sticky bottom-0" src/components/aloa/court/*` → no output |
| Court diary / outcome composer | refactored onto the same `PaneLayout` scaffold (header → scroller → dock, min-h-0, inset floors) | aloaFabPanelFrame + aloaCourtModeEntry suites green |
| ALOA panel (S1) | `h-app`; panel owns ONLY the top inset; each pane's footer/dock owns the gesture-bar floor (chat footer, Vox bottom bar, Court docks) | aloaFabPanelFrame.test.ts (updated architecture guard) |
| Document Preview page header (S5) | ONE compact `MobileDetailHeader` (back + one-line truncated title + icon actions + one chips row); SplitMasterDetail's generic Back bar suppressed via `detailOwnsMobileHeader` — exactly one back affordance; desktop header unchanged (`hidden md:flex`) | build + tsc; suite green |
| PDF viewer toolbar title (S3, H6) | one line, `truncate`, `min-w-[8rem]` container — never wraps per letter | design-token gate textPx 70 (≤ baseline) |
| PDF viewer keyboard-hint footer | hidden on touch devices (`[@media(hover:none)]:hidden`) | — |
| App header row (§3.5) | forward arrow removed on mobile (dead slot); row height `h-14` on mobile (`h-16` desktop) | ui-primitives ratchet 2200 (down from 2201) |

## Route matrix (status per profile: 412×915 / 390×844 / 360×800 + native-inset)

The authenticated-route matrix requires a seeded staging environment with
a demo login (the e2e suite's public specs run against production, which
is read-only — account-creating specs need `STAGING_URL`; see
playwright.config.ts). The public-page invariants run in CI via
`tests/e2e/layout-viewport.spec.ts` (Pixel 7 + iPhone 13 + native-inset
profiles: no horizontal scroll, no element wider than the viewport, sane
inset floors, real content).

| Route / surface | Status | Evidence / gate |
| --- | --- | --- |
| `/` hub, `/vega`, `/atrium` landings (public) | PASS (CI) | layout-viewport.spec.ts, 3 profiles |
| Login / signup modals | PASS (CI public render) + unit suites | login-modal.spec.ts |
| ALOA panel + Ask/Vox/Court panes | PASS (construction + aloa suites) | aloaFabPanelFrame, aloaCourtMode*, court* suites |
| Court diary / briefing / composer | PASS (construction) | noRawSafeArea sticky guard |
| Document detail (mobile header, S5) | PASS (construction) | tsc + suite |
| PDF viewer | PASS (construction) | design-token gate |
| Dashboard, Matters list, Tasks, Calendar, Contacts list, Messages, Financials, Settings | PASS-by-inheritance (shell-level inset pipeline + nav-reserve; no per-view safe-area classes exist — grep) | `rg "pt-safe|pb-safe|env\(safe" src/components --glob '!**/aloa/**'` (shell-only) |

## DEFERRED (file + reason — never silent)

1. **Detail-view header migration to `MobileDetailHeader`** (§3.6) for
   `src/components/details/MatterDetailView.tsx`, `ContactDetailView.tsx`,
   `PropertyDetailView.tsx`, `InvoiceDetailView.tsx`,
   `ReceiptDetailView.tsx`.
   Reason: each header carries bespoke action sets (workflow toggle, Ask
   ALOA, message/edit/merge/delete clusters) that need per-view slot
   design; DocumentDetailView (the owner's S5 report) shipped first as
   the reference pattern. SplitMasterDetail's `detailOwnsMobileHeader`
   plumbing is in place for all of them. Current mobile state: the generic
   Back bar + each view's own header still stack (2 back affordances) —
   same class of chrome waste as S5, not a content-cropping bug.
2. **Authenticated route matrix run in CI** (§4.1b full matrix: every
   `renderView` case, modal registry entry, detail tabs, Atrium/Komplete,
   onboarding, lock screen, at 360/393/430 + native-inset + gesture-bar-less
   + keyboard-simulated profiles with tap-target ≥44px checks).
   Reason: needs the seeded staging environment + demo-data login
   (`STAGING_URL`); the workflow (`e2e-smoke.yml`) picks up any spec in
   tests/e2e automatically once staging is seeded. The harness scaffold +
   public-page invariants ARE in CI now (layout-viewport.spec.ts).
3. **Modals standardization** (§4.1c `MobileModal` bottom-sheet wrapper).
   Reason: modal-by-modal migration of the `openModal` registry; the
   Z_CLASS ladder is unchanged and no current report names a modal crop.
4. **PDF page area full-width assertion at fit-to-width** (§3.2 second
   half). Reason: needs a PDF fixture in the harness; the toolbar title
   (the reported bug) is fixed and gated.
5. **Owner overlay confirmation** (acceptance rule 7): the Java fix cannot
   be self-certified — after the next APK build, the owner opens the
   diagnostics overlay (5 taps on the latest version chip in Settings →
   What's New) and pastes `--native-safe-top` (~24–48 expected, not
   60–90) and the app-header rect. FINDINGS.md has the pending section.

## CI job

`layout-viewport.spec.ts` runs inside the existing e2e-smoke workflow
(same job as public-smoke.spec.ts — no new workflow needed; the suite is
sequential by design).
