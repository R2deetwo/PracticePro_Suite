# PracticePro Workspace — Round 0 Audit (December 2026)

- **Audited revision:** `main` @ `b1bc25d3` (build-1476, app v1.0.1046), 2026-12-16.
- **Mode:** investigation + Round 1 implementation. No schema changes, no Convex business-logic changes, no product-view duplication.
- **Scope:** the application shell (`src/components/App.tsx`, `Sidebar.tsx`, `Header.tsx`), navigation/product contexts (`UIContext`, `ProductContext`), the overlay system (`src/overlays/*`), and the new workspace layer (`src/workspace/*`, added in this round).
- **Method:** code inspection plus scripted censuses (overlay registries, `fixed inset-0` surfaces, z-index literals, modal architecture tests), with the existing test suite as the baseline (5,634 passing + 1 skipped before this round; 5,675 + 1 skipped after).

## 1. Executive summary

The November Phase 0 audit's Critical finding (UX-01, "92 modal entries catalogued, only 12 live in ModalLayer") **is resolved on `main`**. The codebase now has:

- **One modal pipeline**: `ModalLayer` renders every registered modal through `ModalShell`; the legacy `ModalManager.tsx` and `Modal.tsx` are deleted (pinned by `tests/unit/modalArchitecture.test.ts`).
- **90 registry entries** covering every `ModalType` the app opens (the test suite asserts every opened type has a registry entry or a builder).
- **A governed z-index ladder** (`src/overlays/constants.ts`, `Z_TIERS` / `Z_CLASS`) with a unit test that maps the two 1:1 and pins the ordering invariants. A repo census found **zero** raw `z-[NNNN]` literals outside the tier file.
- **Standard overlay chrome**: `ModalShell` provides focus trap, Escape dismissal, body scroll lock and safe-area handling.

What remained for Round 1 was small and is now closed:

1. Three boot/refresh surfaces carried raw `zIndex: 9999` style literals (`WhatsNew`, `SplashScreen`, `FounderSplashScreen`). They now use governed tiers (a new `splash` rung at 10002 for boot chrome, `refreshBanner` at 10000 for the what's-new popup).
2. `VoidInvoiceModal` rendered at raw `z-50` — below the bottom navigation (1000), the side panel (2000) and every other modal (3000). It now uses `Z_CLASS.modal`.
3. Three component-local dialogs (`SoftGateModal`, `TeamMessageModal`, `ConflictReviewDialog`) implemented inconsistent subsets of the modal chrome contract. They now share `useOverlayBehavior` (focus trap + scroll lock + Escape) and carry `role="dialog"` / `aria-modal="true"`.

## 2. Overlay inventory (updated)

### 2.1 Registry pipeline

| Item | Count | Evidence |
|---|---|---|
| `ModalType` values | 90 + 4 AI aliases | `src/types.ts:85-86` |
| Registry entries | 90 | `src/overlays/registry/modalRegistry.tsx` |
| Entries rendered by `ModalLayer` | all except `onboarding` (`needsSpecialWrapping`) | `ModalLayer.tsx:186+` |
| Legacy pipeline files | 0 (deleted) | `tests/unit/modalArchitecture.test.ts:24-27` |

### 2.2 Standalone overlays (component-local, outside the registry)

A census of `fixed inset-0` found **64 files**. They fall into four groups:

| Group | Examples | Status |
|---|---|---|
| Full-screen views / boot chrome (not overlays) | `SplashScreen`, `OnboardingWizard`, `AloaXView`, `AuthLayout`, portal shells | Intentional; splash now on `Z_TIERS.splash` |
| Standalone dialogs | `SoftGateModal`, `TeamMessageModal`, `ConflictReviewDialog`, `VoidInvoiceModal`, `ReceiptModal`, `OnboardUnitLedgerModal`, `DocumentPreviewModal`, `ComposeModal` | All on governed tiers; the three least-standardised now share `useOverlayBehavior` |
| Drawers / sheets | `DockedModal`, `ServiceChargeBars`, `TrustAccountTab`, `PrintPreviewDrawer` | Deliberate second path (`DockedModal` documents its own Escape behaviour) |
| Marketing / admin surfaces | `src/sites/*`, `src/admin/*` | Separate shells; out of scope for the workspace rounds |

### 2.3 Z-index governance

| Item | Value |
|---|---|
| Named tiers | 54 (`Z_TIERS`) with a 1:1 `Z_CLASS` twin |
| Raw `z-[NNNN]` literals outside `constants.ts` | 0 |
| Raw `zIndex:` style literals outside `constants.ts` | 0 after Round 1 (was 3 boot surfaces) |
| Ordering invariants pinned by tests | modal < modalRaised < modalStack < modalPeak < tooltip < system chrome < crash screen |
| New rung added | `splash: 10002` (boot screen; above diagnostics, below crash screens) |

## 3. Shell architecture inventory

| Component | Role | Workspace implication |
|---|---|---|
| `App.tsx` (`MainContent`) | Renders `Sidebar` + `Header` + view content + `BottomNav`; owns `renderView()` | The Modern branch reuses the exact same `workspaceContent` node, so view subscriptions and state are identical in both modes |
| `Sidebar.tsx` | Product/role/plan-gated navigation, workspace switcher, checklist | Remains the Classic navigation; its gates are mirrored in `appRegistry.resolveWorkspaceApps` |
| `Header.tsx` | Search, notifications, ALOA mic, theme, account menu | Reused verbatim by the Modern shell; the account menu now carries the Classic/Modern switch |
| `UIContext` | `navigateTo(view, id, context)`, history, modal state, toasts | Unchanged — the Modern shell navigates through the same `navigateTo` |
| `ProductContext` | `product`, `isLegal`, `hasPropertyFeatures`, `terminology` | Drives app visibility and the contacts label |
| `CommandPalette` | ⌘K command surface (z-palette) | Future Round 5 evolves this into the command centre; the launcher deliberately shares its z rung |

**Navigation model:** the app is a single-view router (`view` + `selectedId` + history), not a multi-tab workspace. The Modern layer therefore models tabs as *application tabs* synced to the active view (Round 2), leaving record-level tabs, pinning and drag reordering for Round 3.

## 4. Classic vs Modern separation strategy

- **Classic is the default and is unchanged.** `loadWorkspaceMode` returns `classic` unless the user explicitly opted in.
- **The preference is per-user and local** (`practicepro_workspace_mode_<userId>`), the same discipline as theme storage — no schema change, no cross-account leak.
- **Modern is available on every viewport (Round 6); Classic is still the default.** In Round 2 Modern was desktop-only; since the Round 6 cutover the ONE responsive shell serves phones too — the icon rail shows at `md`+ and a fixed h-14 bottom app bar (BottomNav geometry) below it. Phones that never opted in keep the proven BottomNav experience unchanged.
- **Both shells render one content node.** `App.tsx` computes `workspaceContent` once and passes it to either branch; no product view is duplicated or remounted by the switch.
- **Entitlements are resolved once.** `resolveWorkspaceApps` mirrors the Sidebar's product, role and plan gates; hidden apps never reach the rail, tab strip or launcher, and locked apps stay visible with an upgrade affordance.

## 5. Round 1 changes (this commit)

| File | Change |
|---|---|
| `src/overlays/constants.ts` | Added `splash: 10002` tier + `Z_CLASS` twin |
| `src/overlays/primitives/useOverlayBehavior.ts` | New shared hook: focus trap, scroll lock, Escape |
| `src/components/modals/VoidInvoiceModal.tsx` | `z-50` → `Z_CLASS.modal` |
| `src/components/modals/SoftGateModal.tsx` | Shared overlay behaviour + dialog semantics |
| `src/components/modals/TeamMessageModal.tsx` | Shared overlay behaviour + dialog semantics |
| `src/components/modals/ConflictReviewDialog.tsx` | Shared overlay behaviour + dialog semantics |
| `src/components/WhatsNew.tsx` | Raw `9999` → `Z_TIERS.refreshBanner` |
| `src/components/SplashScreen.tsx` | Raw `9999` → `Z_TIERS.splash` |
| `src/admin/FounderSplashScreen.tsx` | Raw `9999` → `Z_TIERS.splash` |
| `tests/unit/zTiers.test.ts` | Existing suite covers the new tier automatically (1:1 mapping) |

## 6. Round 2 changes (this commit)

| File | Change |
|---|---|
| `src/workspace/workspaceMode.ts` | Mode type, per-user storage, labels |
| `src/workspace/WorkspaceModeContext.tsx` | Reactive provider (mounted in `AppProvider`) |
| `src/workspace/appRegistry.ts` | 16-app registry + pure visibility resolver + view mapping + search |
| `src/workspace/appIcons.tsx` | Shared app glyphs |
| `src/workspace/workspacePreferences.ts` | Pinned / recent app persistence |
| `src/workspace/useWorkspaceTabs.ts` | App-level tab model synced to navigation |
| `src/workspace/AppLauncher.tsx` | Searchable launcher with Pinned / Recent / All sections |
| `src/workspace/WorkspaceTabBar.tsx` | App tab strip |
| `src/workspace/ModernWorkspaceShell.tsx` | Icon rail + Header + tab bar + shared content |
| `src/components/App.tsx` | Classic/Modern branch around one content node |
| `src/components/Header.tsx` | Account-menu switch |
| `src/contexts/AppProvider.tsx` | Mounts `WorkspaceModeProvider` |

## 7. Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run` — **5,675 passed, 1 skipped** (baseline 5,634 + 41 new).
- New suites: `workspaceMode`, `appRegistry`, `useWorkspaceTabs`, `workspaceShell`, `modernWorkspaceRender`.
- Production build — see the commit's CI run (feature branch preview).
- **Not yet done:** authenticated runtime inspection of the Modern shell on a preview deployment (Round 2 acceptance requires a manual pass on the Vercel preview before Round 3).

## 8. Known gaps carried forward

Rounds 3–5 shipped the same day (see worklog `workspace-rounds-3-5-promote`):

1. ~~Record-level tabs~~ — **DONE (Round 3)**: detail views get their own tab, separate from the app's list tab; pinning, drag reorder, close others/right, recently-closed restore, 12-tab cap and per-user persistence + one-shot context restoration.
2. ~~Split-screen~~ — **DONE as the Round 4 safe scope**: a resizable compare pane (20–60%, persisted) summarising the most recent record tab that is not active, built ONLY from context state the app already subscribes to (`describeRecord`) — no duplicate view tree, no new subscriptions. Full second-view routing (document + ALOA, matter + matter documents) requires the per-pane workspace state manager and remains queued.
3. ~~Universal command centre~~ — **Round 5 step 1**: the palette now carries 'Switch to Classic/Modern Workspace' and 'Open Application Launcher' (launcher event); record search results already open as record tabs in Modern mode. Deeper palette actions (per-tab targeting, split targeting) queue with per-pane routing.
4. **Dockable ALOA/ARIA panels** — the existing AloaPanel already docks; a formal dock/z-tier contract is queued with per-pane routing.
5. ~~**Mobile Modern shell**~~ — **DONE (Round 6)**: the responsive cutover. `canUseModernWorkspace` no longer excludes phones and the shell gate dropped `!isMobileViewport`; the ONE shell serves every viewport — the icon rail shows at `md`+ and phones get a fixed h-14 bottom app bar (launcher + up to four pinned/recent app slots, locked apps excluded) borrowing the EXACT `Z_CLASS.bottomNav` + `pb-safe` + h-14 geometry the Classic BottomNav contract reserves, so the shared content node's `pb-[calc(3.5rem+var(--safe-bottom))]` padding stays pixel-exact with zero product-view changes. Responsive polish: hover-revealed tab pin/close and launcher pin controls carry the `[@media(hover:none)]` touch hatch (visible on phones, where hover never fires); tab close buttons grow to 24px on touch; the launcher hugs phone widths (5vh top inset, 2-col grid) and names the touch gesture ("Tap outside to close") instead of Esc; the split-pane toggle is `hidden lg:flex` matching the pane's own `hidden lg:flex`. No second shell, no duplicated views — one component, CSS-selected chrome. Capacitor: the CI APK builds compile the same bundle on every push; a physical-device pass remains an owner-side step. Classic remains the default mode.
6. **Launcher pinned/recent preferences are per-device**, not firm-wide — intentional; a firm-level default would need a schema change and is out of scope.
7. **`useOverlayBehavior` adoption** covers the three highest-traffic standalone dialogs; the remaining standalone overlays already sit on governed tiers and can migrate incrementally without behaviour change.
