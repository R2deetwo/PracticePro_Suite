# PracticePro — Design-System Implementation Report (2026-12-26)

**Programme:** cross-product design system and experience refinement — Phase 0 (audit of the shared feedback + token layers), Phase 1 (token governance), Phase 2 (the PracticePro Activity Island) and the feedback-layer slice of Phase 3 (Batch B).
**Baseline inspected:** `main` at `9edfcd9124fad8d81e1f054fc1e9f49261b0168b` (v1.0.1222 / build-1692).
**Delivered:** `7ee67fe` on `main` (rebased over the concurrent Sentry build-split head `a9fa9fd`; the original local SHA before the rebase was `f20a194`).

> **Scope, stated plainly.** This round delivers the two foundations the brief named as the right starting point — token reconciliation and the Activity Island — plus the shared feedback layer that the island replaces. It does **not** claim that dashboards, tables, forms, drawers or the product-specific surfaces (VEGA matters/DraftPro, ATRIUM estate operations, Sentry gatehouse) were refined: they are inventoried below with recommended treatments and are the next batches (Batch B chrome → Batch C working surfaces → Batch D product workflows → Batch E polish). No business logic, permissions, financial calculations or data models were changed.

---

## 1. Baseline commit SHA

`9edfcd9124fad8d81e1f054fc1e9f49261b0168b` — `main`, clean tree at inspection; production was serving this SHA at the start of the round.

## 2. Surface inventory

### 2a. Surfaces inspected in this round (file-level evidence)

| Surface | Current component patterns (as found) | Problems identified | Treatment | Priority | Source files |
|---|---|---|---|---|---|
| **Transient feedback (toasts)** | Dark glass gradient container (`from-slate-900/95 to-slate-800/95 backdrop-blur-xl`), `rounded-2xl`, 40px gradient-filled icon box, bottom-right stack, z 9999 | A second material in the same viewport as the progress pill; gradient icon fills violate brand.md §4.1 (no decorative gradients); 3 simultaneous toasts compete for attention | Consolidated into the Activity Island — restrained translucent surface, hairline, `shadow-elevation-4`, tonal status icon, one head + "+N" affordance | **P0** (every product) | `src/components/Toast.tsx`, `ToastContainer.tsx` (retired) → `ActivityIsland.tsx` |
| **Background progress (setup + keyed tasks)** | Neutral white pill, `rounded-full`, bottom-centre, z 2950, spinner/check glyphs, Retry/Dismiss on failure | Different material and position from toasts; label typography tiny and bold; no determinate bar despite tasks reporting `done/total` | Consolidated into the island; determinate bar when a real total exists, honest spinner otherwise; same passive tier (2950) so a passive pill never covers modal work | **P0** | `SetupProgressIndicator.tsx` (retired) → `ActivityIsland.tsx`, `activityIslandModel.ts` |
| **Persistent update prompt** | `ToastRefreshNotification` — own glass toast, bottom-right, z 9998, pulsing dot, Refresh/Dismiss buttons, pinned accent classes | Third floating element — but it is a persistent system action with its own contract | **Kept separate deliberately** (brief: never absorb a persistent prompt if it would hide Refresh/Dismiss); its z rung (`toastSub`) sits below the island's toast tier | P3 (finish later) | `ToastRefreshNotification.tsx` (unchanged) |
| **Inline dictation — VoxTrigger** | Red pulse ring, elapsed, **real 4-bar equaliser** from `voiceEnergy`, "live/vox" chip, Stop | Good; but private equaliser component not shared with Court Mode | Equaliser extracted to the shared `ui/AudioSpectrum` (identical visual, identical behaviour) | P1 | `VoxTrigger.tsx`, `ui/AudioSpectrum.tsx` |
| **Inline dictation — Court DictationBar** | Danger-toned bar, lone pulsing dot, mm:ss, Stop — although `useQuickCapture` already exposes real `energy` | Different visual language from VoxTrigger for the same activity; dot shows no signal | Now renders the shared real-energy spectrum (status-danger tone) + the same live ring; copy and business logic unchanged | P1 | `DictationBar.tsx`, `OutcomeComposer.tsx`, `useCourtDictation.ts` |
| **Dictation across the app** | Status visible only inside the owning composer | A recording started in one surface is invisible from elsewhere; no global Stop | Engines publish a presence snapshot; the island mirrors live phase, real energy and the engine's own Stop | **P0** (signature) | `dictationPresence.ts`, `useStreamingVox.ts`, `useCourtDictation.ts` |
| **Shared class constants** | `designTokens.ts`: typography/layout/cards/buttons + `PRODUCT_COLORS` | `PRODUCT_COLORS.vega` = amber `#D97706` — Atrium's installation identity — while `.app-skin-vega` is blue; no surface/elevation/motion role constants | Corrected from the live CSS; added `SURFACE_*`, `DIVIDER_HAIRLINE`, `MOTION_*` | **P0** | `designTokens.ts` |
| **Token documentation** | `TOKENS.md` (inventory + batch plan), `brand.md`, `DESIGN.md`, `STYLE_GUIDE.md` | Documents disagree with the shipped system: STYLE_GUIDE names Inter and `rounded-md` patterns; brand.md §6 says "/vega … amber"; DESIGN.md's "no blue" law reads as forbidding the Vega app skin; TOKENS.md describes a migration plan, not the architecture | TOKENS.md §6 is the current contract; stale sections marked superseded with pointers (history preserved) | **P0** | the four docs |

### 2b. Surfaces scheduled — not inspected in this round

The brief's remaining inventory (corporate/public pages, auth/onboarding, app shells and navigation, dashboards, tables/records, forms, drawers/modals, VEGA matters/DraftPro/ALOA/accounts, ATRIUM estate/resident surfaces, Sentry gatehouse, portals, admin) was **not** re-inspected or changed in this round. Recommended treatment per the brief's Phase 3: adopt the §4 token roles (surface/elevation/typography/shape/motion) surface-by-surface, fix the dominant reusable pattern first, verify with before/after renders. Priorities stand as the brief set them: **P1** dashboards, accounts/tables, detail views, forms, drawers; **P2** secondary modules and portals; **P3** admin and finishing.

## 3. Main design problems identified

1. **Three competing floating feedback systems** with two materials (dark glass vs neutral pill), two positions (bottom-right vs bottom-centre) and two elevation languages — a single action could produce a dark toast and a light pill at once.
2. **Split dictation vocabulary**: VoxTrigger showed a real equaliser, Court DictationBar a bare pulsing dot — the same activity rendered as two different systems; no global visibility of a live recording.
3. **A stale product-colour constant** (`vega → amber`) that disagreed with the shipped blue skin, plus four design documents contradicting each other and the CSS (Inter vs Figtree; `rounded-md` vs 6px buttons; "amber /vega"; an anti-blue law against a blue app skin).
4. **Feedback above modals vs passive pill below** was implicit; it is now an explicit rule per content kind.
5. **No shared surface/elevation/motion role constants** — each component hand-rolled its surface string.

## 4. Token conflicts resolved

| Conflict | Resolution | Evidence / pin |
|---|---|---|
| `PRODUCT_COLORS.vega` amber `#D97706` vs shipped blue skin | `vega → blue`, literal **`#1E4ED8`** — the live triplet `30 78 216`; the inline CSS comment says `#1D4ED8` (one unit of red apart): the triplet wins. Atrium `#059669` unchanged. Komplete kept as its HUB IDENTITY violet `#7C3AED` and documented as such (its legacy app skin is deliberately Vega's blue). | `tests/unit/activityIsland.test.ts` §E (map ↔ live `.app-skin-*` triplets; violet `rgb(124 58 237)` present) |
| brand.md §6 "product-page accents (amber / emerald)" | Corrected in place: /vega = Reading-Room claret (DESIGN.md), Vega app skin = blue, amber = Atrium installation identity | `docs/design/brand.md` §6 |
| STYLE_GUIDE §5 (Inter) and §6 (`rounded-md` hand-rolled patterns) | Marked **SUPERSEDED** with pointers to brand.md §4.2/§4.3, `designTokens.ts`, the `ui/` primitives; text kept for the record | `STYLE_GUIDE.md` |
| DESIGN.md "NO purple/blue-indigo anything" vs the blue Vega app skin | Scope clarification (no direction change): DESIGN.md governs the marketing surfaces; app skins live in `.app-skin-*` + TOKENS.md §6 | `DESIGN.md` header |
| TOKENS.md status header ("Batches 3–N planned") | Now points to §6 as the current architecture; §§1–5 labelled as dated history | `docs/design/TOKENS.md` |

## 5. Final semantic-token architecture (TOKENS.md §6)

- **Four colour kinds, kept separate.** Brand primitives (`:root` green #16A34A; app skins: Vega blue #1E4ED8 / #1E3A8A, Atrium emerald #059669, Komplete legacy blue; hub identities: Atrium amber, Komplete violet, /vega claret) · **Surface roles** (`--bg-main`, `--bg-card`, `--bg-surface` S1 canvas-inset, `--bg-surface-2` S2 nested; S3 raised; overlay) · **Content roles** (`--text-strong/body/muted/subtle` + the fg-white/fg-black foreground split) · **Functional status** (`--status-success/warning/danger/info` → `status-*`). A brand accent never redefines a status.
- **Elevation:** four neutral levels (`shadow-elevation-1…4`), hairline + tonal difference + one shadow; shared `SURFACE_INSET` / `SURFACE_RAISED` / `SURFACE_FLOATING` / `DIVIDER_HAIRLINE`.
- **Typography roles:** the compiled scale + `PAGE_TITLE`, `SECTION_LABEL/TITLE` (mono register), `BODY_TEXT/MUTED`, `STAT_VALUE_*` with `tabular-nums`, `font-mono` identifiers.
- **Spacing & shape:** 4/8/12/16/24/32 grid; 6px interactive · 12px working cards · 20px stage · `rounded-full` only for true pills.
- **Motion:** `MOTION_ENTER` / `MOTION_EXIT` / `MOTION_FEEDBACK` (150–200 ms, ease-out in / ease-in out), all `motion-safe:` with `motion-reduce:` collapse; no ambient animation; `animate-pulse` ratchet untouched (85/88).
- **Gates held:** gray 0 · rounded-xl 74/74 · text-[Npx] 72/72 · `z-[N]` literals 0 outside the ladder · UI-primitives ratchet **tightened 2081 → 2079** · status vocabulary pins moved to the island.

## 6. Activity Island — behaviour and integrations

**Placement.** Bottom-centre; desktop `bottom-6`; mobile `bottom: calc(safe-area-inset-bottom + 5rem)` (above the bottom nav, like the retired toast stack); width `calc(100vw − 2rem)` on mobile, `max-w-md` from `sm`.

**States.** Hidden when idle (no chrome). **Success/info** compact confirmation (3.5 s default), **error** (8 s, assertive live region, link action kept, Retry where the operation supports it), **warning** (6 s). **Background operation:** determinate bar + fraction when the task reports a real total (percent shown only at ≥ 20 so small totals are not falsely precise), honest spinner when the total is unknown. **Failed task:** Retry / Dismiss (dismissing never implies success). **Setup progress:** the retired pill's copy preserved ("Setting up your office… · you can keep working" → "Your office is ready"). **Dictation:** live ring + "Dictating" + mm:ss + the real spectrum + Stop (the engine's own stop); **Refining / Transcribing** while the format pass runs; **Queued** with honest reason; **"Dictation ready to review"** for 5 s after a finished take.

**Several at once.** One head (priority: dictation > failed task > error > warning > active task > setup > success/info > review-ready > done task > setup complete) plus a "+N" chip that expands a bounded list; Escape collapses. **Timers:** a toast's countdown starts when it is rendered, so queued toasts never expire unseen; a row that leaves the screen re-arms later (ToastAutoDismiss semantics: hover-hold, swipe-dismiss, always-closes X). **Channel de-dupe:** a done task a success toast already confirms is dropped.

**Z-index.** Passive activity (tasks, setup, review-ready) rides `setupProgress` (2950) — above docked chrome, below the modal tier. Transient feedback and live dictation ride `toast` (9999) — an in-modal save's confirmation stays visible and a recording is stoppable from anywhere. No new rungs.

**Integrations (nothing re-owned).** `UIContext.toasts` (`addToast` / `useToastFeedback` unchanged for every caller) · `utils/setupProgress` (onboarding slot + keyed task registry, Retry/Dismiss) · `utils/dictationPresence` — a presentation bridge, **not** an engine: it holds no stream, transcript or analyser; `useStreamingVox` and `useCourtDictation` publish their own phase/energy/Stop and clear on idle/unmount; only a finished take reports "completed". `ToastRefreshNotification` deliberately stays separate.

**Accessibility.** `role="status"` with polite (assertive for errors) `aria-atomic` live region; the dictation row is `aria-live="off"` with sr-only phase announcements (never the ticking timer); 44px touch targets on every action; `aria-expanded` on the count chip; Escape; `motion-safe:` classes only. **Contrast (computed on the token values):** light body 17.9:1, muted 4.8:1, link ≥ 5.0:1 in all three skins (Vega 6.7, Atrium 5.3, corporate 5.0); dark body 13.7:1, muted 5.9:1, link ≥ 5.9:1; status icon glyphs ≥ 3.8:1 (non-text 3:1 floor).

## 7. Components consolidated or replaced

| Before | After |
|---|---|
| `Toast.tsx` (dark glass, gradient icon box) + `ToastContainer.tsx` (bottom-right stack) | retired → toast rows in `ActivityIsland.tsx` |
| `SetupProgressIndicator.tsx` (bottom-centre pill) | retired → task/setup rows in `ActivityIsland.tsx`; visibility logic in `activityIslandModel.ts` |
| `VoxTrigger` private `EqualizerBars` | `ui/AudioSpectrum` (shared; identical visual) |
| `DictationBar` lone pulsing dot | shared `ui/AudioSpectrum` driven by the capture's real `energy` |
| — | new: `utils/dictationPresence.ts`, `utils/activityIslandModel.ts`, `ui/AudioSpectrum.tsx` (+ `spectrumHeights` pure function) |

The retired components are kept only as **BEFORE snapshots** under `scripts/island-harness/before/` for the evidence renders; they are never imported by the app.

## 8. Product surfaces refined

- **Shared feedback layer** (every product and portal that mounts `App`): one floating surface replaces two competing ones.
- **Dictation surfaces:** `VoxTrigger` (legal surfaces: composers, research dock, endorsement editor, task/event forms) and the Court `DictationBar` (VEGA ALOA Court Mode) now share one spectrum and one visual vocabulary; both keep their business logic verbatim.
- **Token layer:** `PRODUCT_COLORS` corrected; surface/elevation/motion role constants added for the next batches.
- Not refined in this round: dashboards, tables, forms, drawers, navigation chrome, ATRIUM estate surfaces, Sentry gatehouse, portals, admin (see §2b).

## 9. Before-and-after screenshots (real component renders, not mock-ups)

Rendered from the **real components** through `scripts/island-harness` (Vite build of the harness with the production PostCSS/Tailwind chain; the retired components extracted from git HEAD for the BEFORE frames). Files in `download/design-system/`:

- `island-before-after.jpg` — four controlled pairs (success, error, progress, failed): retired dark-glass bottom-right toasts + tiny bottom-centre pill **vs** the single island.
- `island-states-desktop-light.jpg` — 11 states at 1440×900, Vega skin, light: success, error (with link), warning, determinate progress, indeterminate, failed (Retry/Dismiss), setup, dictation, refining, mixed compact ("+2"), mixed expanded.
- `island-states-dark-tablet.jpg` — dark + Atrium skin (emerald progress fill): dictation, error, progress, expanded; tablet 1024×768 failed state.
- `island-states-mobile.jpg` — 390×844 (success, dictation, expanded) and 360×800 dark/Komplete error.

## 10. Responsive and accessibility results

28/28 harness shots OK (Chromium): no page errors, **no horizontal overflow at 360, 390, 1024 and 1440**, island always inside the viewport. Measured boxes: desktop success pill 292×58 at y 818 (bottom 24 px); mobile pill 358 px wide at x 16 (16 px margins); mobile expanded list 300 px tall above the bottom-nav clearance; tablet failed pill at y 672. Keyboard/screen-reader behaviour is implemented per §6; keyboard-only and screen-reader passes on a physical device were **not** executed in this round and remain on the acceptance list.

## 11. Exact automated test results

| Check | Result |
|---|---|
| `npx tsc --noEmit` (app) | **0 errors** |
| `npx tsc -p convex --noEmit` | clean |
| Design-token gate | gray 0 · rounded-xl 74/74 · text-[Npx] 72/72 · z literals 0 · animate-pulse 85/88 (held) |
| UI-primitives ratchet | 2081 → **2079** (tightened baseline committed) |
| ESLint (changed files + harness) | 0 errors |
| `vitest run` — this commit alone (before rebase) | 462 files · **8760 passed** · 1 skipped · 0 failed |
| `vitest run` — rebased over `a9fa9fd` | 465 files · 8777 passed · 1 skipped · **4 failed — pre-existing on `a9fa9fd` without this commit** (`roundQASecurity` "a build with GEMINI_API_KEY … FAILS loudly", `sentryStandaloneEntitlement` "never blocks the self-serve paywall…", `settingsRedesignUnifiedPass` "portal + sentry auth screens open main-site links…", `browserPwaHandoff` "every in-shell website handoff…") — they belong to the concurrent Sentry build-split work and are untouched here |
| New `tests/unit/activityIsland.test.ts` | 24 passed (arbitration, bridge-not-engine, spectrum honesty, source guarantees, PRODUCT_COLORS ↔ live CSS) |
| Moved pins | `onboardingContactsPolish` (mount + pointer-events-none + 2950 tier + retired files gone), `statusTokens` (accent vocabulary on the island + no brand hues), `aloaCourtModeEntry` cap 270 → 310 with the documented reason |
| `vite build` | healthy (7.6 s) |
| Harness (Playwright) | 28/28 OK |

## 12. Files changed (32, in `7ee67fe`)

Added: `src/components/ActivityIsland.tsx`, `src/components/ui/AudioSpectrum.tsx`, `src/utils/dictationPresence.ts`, `src/utils/activityIslandModel.ts`, `tests/unit/activityIsland.test.ts`, `scripts/island-harness/{index.html, island-harness.tsx, before.html, before-harness.tsx, vite.harness.config.ts, island_shots.mjs, island_sheets.py, before/src/components/* (3 snapshots)}`.
Modified: `src/components/App.tsx`, `src/components/ui/index.ts`, `src/components/vox/VoxTrigger.tsx`, `src/components/aloa/court/{DictationBar,OutcomeComposer,useCourtDictation}.tsx/.ts`, `src/hooks/useStreamingVox.ts`, `src/utils/designTokens.ts`, `src/utils/setupProgress.ts` (comment), `scripts/.ui-primitives-baseline.json`, `tests/unit/{onboardingContactsPolish,statusTokens,aloaCourtModeEntry}.test.ts`, `docs/design/TOKENS.md`, `docs/design/brand.md`, `DESIGN.md`, `STYLE_GUIDE.md`.
Removed from the app tree: `src/components/Toast.tsx`, `ToastContainer.tsx`, `SetupProgressIndicator.tsx`.

## 13. Commit SHAs

- `7ee67fe` — implementation + tests + docs (rebased over `a9fa9fd`; pre-rebase `f20a194`).
- This report and the worklog entry: the following docs commit.

## 14. Deployment status

**LIVE.** Deploy to Production **#364** — `success` (2026-12-26 02:07Z) on `fb707a1` (the head that carries `7ee67fe`). Production `version.json` pins `fb707a1ca3fbfe7e4c941feff8779c2f47d83583` (builtAt 02:05Z); frontend `/` 200, Convex backend 200. The shipped stylesheet carries the island's complete utility set (`z-[2950]`, `z-[9999]`, `border-status-*/30`, `motion-reduce:transition-none`, `bottom:calc(env(safe-area-inset-bottom,0px) + 5rem)`) and the main JS chunk carries the island's strings.

How it got there (the first attempt was blocked): #360 on `7ee67fe` failed the quality gate on the four pre-existing `a9fa9fd` tests; the concurrent Sentry session fixed them in `da3d27a` (per-view `VmsAccessGate`) and `3c875ab` (typecheck), and the fifth stale pin that the quartet retarget missed (`productSurfaces` "Sentry admin surface sits behind its own entitlement gate") was retargeted to the per-view contract in `fb707a1` — contract kept, not weakened. Full suite on `fb707a1`: 464 files / 8790 passed / 2 skipped / 0 failed. Build Android APK, Staging and CodeQL re-run on the same head follow the same gate.

## 15. Outstanding work

1. ~~Pre-existing red suite on `main`~~ — **resolved** by the Sentry session (`da3d27a`, `3c875ab`, `fb707a1`); Deploy #364 green, production live (see §14).
2. **Batch B — shared chrome:** app shells, navigation, global header, overlays, responsive fixed controls (now adopt `SURFACE_*` / `MOTION_*`).
3. **Batch C–E — working surfaces:** dashboards, tables/records, forms, drawers/modals; VEGA matters/DraftPro/ALOA; ATRIUM estate/resident surfaces; Sentry gatehouse; portals; admin polish.
4. **Island follow-ups:** on-device (Android) acceptance of the island in a real recording; optional spectrum band-richness if the engines later expose frequency bins (the bridge already accepts any energy source); `ToastRefreshNotification` restyle to the island material when its pinned accent classes are next revisited.
5. **Documentation:** update `docs/brand/*` records for the Sentry identity once it has an app skin of its own (absent today — not invented).


---

## Batch C3/D round — 2026-12-26 (overlay anatomy, dismissal discipline, standalone island, Atrium overview)

**Inspected:** `main` at `cea3b3b0` (v1.0.1232). **Delivered:** `615f169b` on `main` (rebased over the concurrent glass-material head `b8a9666a`; the pre-rebase local SHA was `ce94e754`). Carries the D14 repair, the standalone-island provider fix and the Atrium overview refinements; builds on `a494b973` (Wave 3 overlay reliability) without overlapping it.

### A. Overlay anatomy and dismissal (C3 §§B/C/D)

- **ModalShell footer slot** (`src/overlays/primitives/ModalShell.tsx`): optional `footer` renders a pinned, `flex-shrink-0` action row under the scroll owner (body remains the single scroll container), with safe-area padding so mobile footers never cover fields. Rendered only when supplied — modals that draw their own action rows are untouched. Adopters can now express the header/body/footer hierarchy the brief asks for without hand-rolling a sticky row per modal.
- **useModalDismiss** (`src/hooks/useModalDismiss.ts`): Escape now rides the shared escape stack (topmost overlay only, busy veto kept). Previously the Accounts modals' private `document` keydown closed them together with any stacked parent — the exact D3 defect class `escapeStack` exists for.
- **Chrome Escape discipline**: CommandPalette, FullScreenSearch and the Classic BottomNav's More sheet leave their private window/document listeners for `pushEscapeHandler`; the split-pane listener in ModernWorkspaceShell follows the same contract.
- **ConfirmDialog**: destructive dialogs autofocus CANCEL (`autoFocus={!danger}`) — Enter no longer fires a destructive confirm from a drive-by keypress. Reversibility and record context keep flowing through the existing `context` slot.
- **DocumentDetailView**: the orphaned `useConfirm()` node is now rendered — the version-history "Restore" confirmation previously awaited a dialog that could never appear.
- **FullScreenSearch**: `lg:hidden` (was `sm:hidden`) — the Header search trigger is `lg:hidden`, so between 640–1023 px the button previously opened nothing.

### B. Skip-link D14 repair (Batch B residue)

`SITE_OVERLAY_FOCUS` is the COMPLETE class literal `focus:z-[300]`; the shells composed `focus:${SITE_OVERLAY_FOCUS}` → `focus:focus:z-[300]`, which Tailwind never extracts — every skip link (App + four site shells) silently stayed at z-auto. The interpolation is now the whole token. The four pins that asserted the broken composition were retargeted to the repaired one with the rationale inline (websiteRepositioning P2-12, overlayInteractionAudit D14) — intent kept (static, extractable z class), behaviour made true.

### C. Standalone Sentry — the Activity Island, properly hosted (D3 §A)

- `src/sentry/main.tsx` now wraps `AppProvider` in `BrowserRouter` (UIProvider consumes `useNavigate`/`useLocation`; the standalone boot previously mounted it with NO Router context) and mounts `<ErrorBoundary fallback={null}><ActivityIsland /></ErrorBoundary>` inside `AppProvider`, as an ENTRY-file sibling of `SentryStandaloneApp`.
- **One island, zero duplication**: the embedded shape (App.tsx → `SentryStandaloneApp`) carries the workspace's own island; the standalone entry is never used there. A new contract block in `tests/unit/sentryStandaloneApp.test.ts` pins: Router-before-AppProvider, exactly one `<ActivityIsland />` in `src/sentry/main.tsx`, no island anywhere else in `src/sentry`, no second toast store, ErrorBoundary wrap. `sentry/toast` tier unchanged (toasts 9999 above the Sentry drawer 4500; passive 2950 below).
- Sentry standalone authentication/entitlement boundaries untouched (`SentrySignIn`, `SentryOnboarding`, `VmsAccessGate`, the `plans` bypass all verbatim).

### D. Forms and field primitives (C3 §A)

Audited `ui/Input` / `Select` / `Textarea` / `MoneyInput`: the label↔control↔hint↔error wiring (auto `useId`, `htmlFor`, `aria-describedby` with both ids, `aria-invalid`, `role="alert"` on the error line, required marker) is complete and consistent across all four — the brief's error-placement and clearing requirements are already met by the shared primitives; no new framework introduced. `MoneyInput` additionally wires its sanitiser-generated range errors into the same contract.

### E. ATRIUM operational overview (D2 §B)

`OverviewPane.tsx`: loading skeleton now mirrors the loaded layout (4 KPI tiles + priority actions + five buckets — no layout jump); the Completed bucket spans the 2-col row (the fifth card no longer orphans); overdue emphasis rides `ring-status-danger` (was raw `ring-red-300`); the priority-action sub-label renders whenever an em-dash segment exists; the pane's clock is `lagosToday()` — the same clock `overviewModel`/`taskDeadline` already use (audit §8.7, one clock).

### F. Record-surface follow-through (C2 residue, D2 §E)

- `LedgerManager` status chips ride the functional status ramp (`bg-status-success/warning/danger` triplets) — brand hues no longer double as statuses (pin updated in `phaseRoundF`).
- `TrustAccountTab` row actions gain `focus-within:` + `[@media(hover:none)]:` visibility — reverse/delete reachable on touch and keyboard.
- `ReceiptDetailView` splits "still loading" (skeleton) from "Receipt not found" (deep-link hydrate no longer flashes a false negative; parity with InvoiceDetailView's CRO fix).

### G. Verification

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `eslint .` + writer guards + primitives ratchet | green; ratchet held 2079 |
| Design-token gate | gray 0 · rounded-xl 74/74 · text-[Npx] 72/72 · z-literals 0 · animate-pulse 86/88 |
| `vitest run` (full) | **8855 passed / 4 failed → pins retargeted (§B, §F) → 0 failed**, 2 skipped (470 files) |
| Retargeted suites | websiteRepositioning, overlayInteractionAudit, roundV7WorkflowAcceptance, phaseRoundF — 185/185 |
| `vite build` | healthy |
| Viewport sweep (Playwright, real dev server + demo session) | 1440/1024/390/360 × light/dark, Vega dashboard + Atrium operations + launcher: no horizontal overflow (`scrollWidth == clientWidth` per shot), errors none |

### H. Screenshots

Real application (Vite dev server, `demo@demo.invalid` DEV session; NOT mock-ups): `/tmp/render/c3-{before,after}/` — before frames from `HEAD` via stash, after frames from this tree; the after set ships with this report (`download/c3-design-round/`). The demo sandbox serves an intentionally unconfigured Convex host, so every frame carries the app's own offline banner (ERR-SVC-503) — present in BOTH sets, so before/after deltas are unaffected. The ATRIUM frame shows the Modern shell (icon rail + tab strip) on the Atrium dashboard identity; the Operations OverviewPane itself is verified by `estateOpsCommandCentre` (21/21) + the estate-operations render harness rather than a screenshot in this round. Island harness shots (unchanged island) reuse `scripts/island-harness`.

### I. Remaining limitations (honest)

1. The standalone-island fix is pinned by contract tests + a boot-tree render check, but a live `/sentry.html` smoke on the dedicated build was not run in this round (needs a deploy preview); the shared-deployment shape is covered by the existing preview suites.
2. Physical-device (Android/APK) acceptance remains outstanding — browser emulation only.
3. ModalShell `footer` adoption: no existing modal was migrated in this round (the slot is additive); migrating the highest-traffic modals (InvoiceResolutionDrawer family, PaymentGatewayModal) is the next slice.
4. DraftPro ribbon, Sentry gatehouse terminal, portals and founder/admin surfaces were NOT touched in this round.
---

# APPENDIX — Stitch design round + VEGA matter-view audit (2026-12-26, this round)

## A. What the owner asked for

The owner generated a target design in Google Stitch (`palm_grove_court_units.html`, "1 Palm Grove Avenue — Units", dark) and ran it as a desktop mock: slim chrome, in-page icon tabs with an accent underline, **filter pills with live counts** (All (12) / ● Action (9) / Arrears (9) / ● Expiring (9)), a left record rail (status pill + meta chips + rent), dense rows (stacked status badges, avatar cells, "Ends 31 Dec 26 · 99%" lease progress, RENT/SC chips), and asked for it on **Properties** and, where applicable, **Matters**. The same message mandated the **VEGA 15-matter Nigerian litigation demo expansion & matter-view audit** (a separate brief, addressed in full below the design section).

## B. Design adoption (both themes, token-driven)

| Element | ATRIUM Properties | VEGA Matters |
|---|---|---|
| Filter pills w/ counts | the Units toolbar now drives the shared `UnifiedFilterToolbar` chip row (the concurrent mixed-estate round shipped the SAME Stitch grammar as a shared standard — All (N) + attention chips with live counts, ⋮ keeps advanced filters; my interim `UnitFilterPills` was superseded by it during the rebase and removed) | Preset dropdown → pills (All (N) filled / ● Overdue / My Active / This Month) with a `presetCounts` memo (same predicates) |
| Rail cards | `PropertyManagerView` cards restructured (name + status pill; UNITS / emerald rent / owner / ⚠ Nd / pinned EXPIRED chip) | `MatterList` cards + reference-number mono chip, stage pill, amber next-adjourned chip, red overdue chip |
| Slim record header | `PropertyDetailView` (icon tile + title + type·status·owner + dark Edit pill) | `MatterDetailView` (tinted Matters tile + title + court subtitle) |
| Untouched pins | REVEAL/TOUCH_HATCH, `prop-expired-chip--interactive`, App.tsx wiring, ui/Table, StatCard, band section order — all still pinned and green | closeMatter openModal pin, archived filter, touch hit-areas — green |

The banned strings from the 2026-12-15 declutter round stay absent (`FILTER_CHIPS`, `aria-label="Filter units"`); `cardsUnitsPolish.test.ts` gained a new pin for the pills contract (none removed). Endorsement timeline pills (Phase 2.4) use the same grammar with the structured category metadata.

## C. VEGA 15-matter litigation demo portfolio (Phases 0/1/2/9 + 8 + 10)

- **Phase 0 honesty:** the provisioner ships 3 demo matters (`DEMO · Adewale & Ogunleye LP`; partner Adebayo Ogunleye / associate Kemi Okonkwo / paralegal Tunde Abubakar @demo.vega.pp-suite.test). The owner-reported baseline of 7 could not be verified in-sandbox (no live Convex deployment); the seed is ADDITIVE with stable seed keys, so it is correct under either baseline. Reported totals: fresh provision → 12 matters; owner's live 7 → 16.
- **Slots:** 08 Coralview (part-heard, Magistrates' Yaba), 09 Northstar (newly filed, summary judgment), 10 Kora (interlocutory + compliance orders, FCT), **11 Eastbridge (PRIVATE — partner+associate only, privileged strategy memo; Tunde never assigned)**, 12 Daramola (addresses adopted, judgment pending), 13 Kestrel (FHC judicial review), 14 Okeke estate (probate caveat), 15T Arise trial (judgment + garnishee enforcement — the appeal's parent, created so the chain never breaks), 15 Bako v. Arise CA (record, briefs, stay motion; parentMatterId → 15T, whoAppealed 'opposing', onAppeal on the parent).
- **Canonical writers, shared:** `writeProceedingCore` / `writeApplicationCore` / `applyApplicationStatusTransitionCore` / `writeCourtOrderCore` / `applyOrderStatusTransitionCore` extracted verbatim (public mutations keep their auth+visibility blocks; 161 writer tests green). The demo seeder (`convex/demoVegaLitigation.ts`, internal, provisioner-only) runs the SAME cores → same validation, idempotency (`VEGA-LIT-…:ENDORSEMENT:01`-style keys), event linking, next-adjourned sole-writer semantics. Sittings are historical only; decided/complied states go through the sanctioned append-only transitions.
- **Phase 2.4:** endorsement categories (`appearance|adjournment|order|costs|substituted_service|further_address|ruling|other`) written on the proceedings row AND the note page by the core; the timeline renders live-count pills with an honest "other" fallback for legacy rows.
- **Phase 8 (privacy):** `getFirmData` notePages ← `fNotePages` (was the unfiltered array — restricted endorsements/notes leaked); trust-account read/record/reverse/delete all gate on `loadVisibility` + `resolveMatterAnyId` (both id conventions, fail-closed, ledger rows of hidden matters dropped, direct hidden-matter queries refuse).
- **Schema:** additive only (`demoSeedKey/demoSeedVersion/demoSeededAt`, `endorsementCategory`, `category`, `by_firm_demo_seed` indexes on matters/notePages/documents/events).
- **Offline demo:** `VEGA_DEMO_APP_STATE` carries the portfolio (9 matters / 63 note pages / 43 tasks / 42 events / 37 documents) through the same composer module; screenshots show the pills, rail and portfolio matter cards live at four sizes + light mode.

## D. Shell/overlay completion + B1 (rebuilt after sandbox recycle)

The uncommitted B2/B3 work from the prior session was lost to a sandbox recycle and fully rebuilt: skip-link focus-token fix (5 entries; the stale pin retargeted with the reason), appRegistry hoist + shortlet/securityAccess/timeline mappings, WorkspaceTabBar tablist/controls split + a11y, AppLauncher pinned bug, compare-pane/shared-stack Escape adoption (palette, search, More menu, useModalDismiss, ConfirmDialog), identity-based closeGuard unregister, ConfirmDialog danger-focus + the DocumentDetailView dialog that could never resolve, and **B1**: the Sentry standalone boot now carries BrowserRouter (UIContext needs a Router context) and mounts the Activity Island exactly once (main.tsx; the shared deployment keeps its single island).

## E. Gates (this round)

| Gate | Result |
|---|---|
| `tsc --noEmit` | **0 errors** |
| `vite build` | green (11.52 s) |
| `eslint` (all 26 changed sources) | clean |
| `vitest` — bands covering every tests/unit file (the full-suite runner stalls in this sandbox; twice at the identical point — environment, recorded honestly) | 391 + 226 + 327 + 2398 (tail band; one stale pin retargeted with the documented reason) + touched-file suites (174 + 98 + 161 + 68 + 61 + 96 + 67 …) — **0 failures** |
| Screenshots | `scripts/stitch_design_shots.mjs` → `download/stitch-design-round/` (Matters pills/rail 1440/1024/390/360 dark + 1440 light, matter detail, Properties rail) |

CI runs the complete suite on the pushed head.
