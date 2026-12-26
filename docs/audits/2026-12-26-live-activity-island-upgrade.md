# Live-Activity Island Upgrade — Delivery Report (2026-12-26)

The Activity Island upgraded from a compact notification/progress pill into the shared
glassmorphic live-activity surface of PracticePro, per the GLASSMORPHIC ACTIVITY ISLAND &
LIVE-ACTIVITY SYSTEM master brief. The existing island, arbitration model, progress
integrations, voice-presence bridge and toast infrastructure were extended — nothing was
rebuilt, no second notification centre, no competing store.

## 1. Baseline and final SHAs

| | SHA |
|---|---|
| Brief's last inspected baseline | `71142f5` |
| Glass foundation commit (rebased onto `f783402`, pushed first this round) | `dbdd4c6` |
| This round's implementation commit | this commit (see git log / version.json after deploy) |

## 2. Architecture changes

- **NEW `src/contexts/ActivityIslandProvider.tsx`** — the presentation coordinator. It is
  NOT an authoritative store: every operation stays owned by its originating system. It
  subscribes the existing stores (setupProgress tasks/setup, dictationPresence + completion),
  calls the real update hooks (`useVersionCheck`, `useApkVersionCheck` — the one caller in
  the main app), polls the offline-queue module getters on the same 4s cadence the header
  pill has always used, consumes AloaProvider (activity + the current turn's recorded skill
  metadata) and the packet bridge, resolves the active product scope from the URL, and
  arbitrates through the extended `buildIslandItems`.
- **`src/utils/activityIslandModel.ts` extended** — new item kinds (`update`, `sync`,
  `aloa`, `packet`, `banner`), the new priority ladder, product scopes (`scopeOf`,
  `filterByScope`), the reserved payment-undo rung. Existing helpers unchanged.
- **`src/components/ActivityIsland.tsx` rewritten as the presentation** — consumes
  `useActivityIsland()`; glass modal material; framer-motion springs; compact capsule /
  expanded panel with all activities, their actions and detail areas.
- **NEW `src/utils/packetActivityBridge.ts`** — dictationPresence-style presentation bridge
  (publish/subscribe/clear, stable IDs, honest aggregate counts). No engine, no Convex, no
  planner.

## 3. Final priority model (deterministic, unit-tested)

120 live dictation · 115 payment undo (**RESERVED** — no producer exists in the codebase;
documented + tested so a real server-controlled countdown can claim it) · 105 critical
system banner / backend outage · 95 failed operation (task failed, error toast, failed
packet) · 85 needs attention (sync dead-letter/conflicts, warning toast, offline banner) ·
75 persistent update prompt (web/APK) · 70 active workflow (ALOA stage, litigation packet) ·
60 background operation (active task, setup run, queued sync) · 50 success confirmation ·
40 informational. Ties go to the most recent item. Persistent items never expire because
another item becomes the head; dismissal never cancels an underlying operation.

## 4. Glassmorphic material and motion

- `surface-glass-modal` (TOKENS.md §8): near-solid 0.97 tint, 24px backdrop blur +
  controlled saturation, hairline rim in box-shadow, lit inner edge, elevation shadow
  mirroring elevation-4. Fallbacks owned by the CSS layer (`@supports not backdrop-filter`,
  `prefers-reduced-transparency` → solid tint; coarse-pointer derating). Accent-agnostic —
  only neutral variables; VEGA blue / Atrium emerald stay in the app-skin scopes; functional
  accents are the status glyph chips.
- Motion: existing `framer-motion` dependency only. Spring entry (fade + 10px rise +
  0.98 scale settle, stiffness 380 / damping 30), layout morph capsule↔panel, exit via
  AnimatePresence. `useReducedMotion` collapses every path. The island is never animated
  while idle — it is hidden (returns null).

## 5. Update consolidation (web + APK)

- `ToastRefreshNotification` **deleted** (mount + file). The web-update prompt now lives in
  the island (`web-update` stable ID) with the hook's own actions: Refresh Now → `refresh()`
  (Cache API clear + `_refresh` param + location.replace — localStorage never wiped),
  Dismiss → `dismiss()` (sessionStorage dedup untouched). Always-mounted island on all
  routes incl. landing/login/portals = the retired float's exact contract.
- `ApkUpdateBanner` retired from the main app (the founder-admin shell, which has no
  island, keeps its banner). The island's `apk-update` activity is auth-gated exactly like
  the old mount and carries the hook's Download Update (`window.open(apkUrl, '_system')`)
  + Later (`dismiss`). Healthy-build gates 1–4 untouched; `InstallPromptCard` lifecycle
  untouched (still mounted from boot).

## 6. Sync / outbox consolidation

The island's sync activity is built ONLY from the real module getters (`getQueueStats`,
`getLastSyncedAt`, `getReviewItems` — polled 4s): pending / requiresAuth / dead / conflicts
counts, last-synced time, ≤5 dead + ≤5 conflict detail cards with the module's real actions
(`retryDeadItem`, `discardQueueItem`, `resolveConflictApplyMine`, `resolveConflictKeepTheirs`,
`replayQueue({force:true})` as Sync Now). There is no reactive in-flight state in the codebase,
so the copy is honest: "N changes waiting to sync" — never a fabricated "Syncing 45%".
`ConnectionStatus` keeps its header pill (glanceability) — the island adds the operational
detail without a second queue interface. The offline banner is NOT duplicated: the sync
activity owns the offline row; `addBanner`/`dismissBanner` survive for genuinely blocking
surfaces; BannerLayer's float is retired from App.tsx.

## 7. Skill telemetry

The island shows the current turn's REAL recorded skill context
(`aloaMessages.metadata.skills` — the last assistant message carrying it), resolved to human
names + versions through `findSkillSpec` from the registered catalogue. Never a keyword
match, never an unselected skill, never a fabricated queued count. The ALOA execution stage
(AloaProvider activity — real tool-level labels) rides priority 70; it is suppressed while
the ALOA panel is open (the panel owns its own status display). `agentExecutions.skillVersions`
remains structurally empty (no caller passes it today) — reported honestly; the island does
not pretend otherwise.

## 8. Litigation packet integration

- `DocumentPacketCard` publishes its real per-document status machine (idle → opening →
  queued → drafting → ready/opened/error) through the bridge under `packet:local:<jobTitle>`.
- `BundleWorkflowPanel` publishes the SERVER-CONFIRMED manifest (the `getBundle`
  subscription) under `packet:<bundleId>`: document titles, requirement levels
  (required/conditional/optional — a lawyer proposal is never upgraded to "required"),
  production + filing positions kept distinct, review/exclusion/revision state, QC staleness.
- The island's compact row shows honest aggregates ("3 of 7 documents ready"); the expanded
  panel shows the manifest table + skills line + Open workflow (the panel's own action) and
  the QC-stale warning when the server reports it.
- The two-worker drafting limit, popup-safe first-document opening, DraftPro behaviour and
  the existing review/approval gates are untouched — the island is a window, not an actor.

## 9. Additional-context handling and additional filings — NOT BUILT (honest)

The brief's Phase 7E/7F additional-context input and the add-additional-filing flow require
a server extension that does not exist today (`createBundle` is the only manifest-inserting
path; no `addBundleDocument`-style mutation exists). A smallest-safe extension needs its own
audited Convex round: authenticate + firm/matter ownership recheck, deterministic-planner
validation, stable docKey + idempotent update, audit/revision entry, QC-stale marking,
completion recompute. Deliberately not faked in UI state. This is the round's largest
outstanding item.

## 10. Product-scope isolation

Items carry scopes (`scopeOf`): packet → vega; updates/sync/banners/ALOA → platform.
`filterByScope` + the URL-resolved active product (resolveRecoveryAccent: vega/atrium, hub →
platform-only) guarantee a VEGA packet never renders inside ATRIUM or Komplete. Unit-tested
(§F2). Sentry keeps its independent identity — its shell has no island and was untouched.

## 11. Screenshots

`scripts/island-harness/` extended: the REAL island component + the REAL arbitration call
under the provider's contract (the provider's data plumbing stand-in), 30/30 shots OK with
zero horizontal overflow at 1440×900 / 1024×768 / 390×844 / 360×800, light + dark, Vega /
Atrium / Komplete skins, states: toasts (success/error/warning/mixed expanded), tasks
(progress/indeterminate/failed), setup, dictation (recording + refining), web update, APK
update, sync offline, sync needs-attention (compact + expanded), ALOA stage, packet compact +
expanded manifest (light + dark), mobile packet. OLED uses the same dark variables (the
glass tokens track every theme's zinc-900 — verified in the glass round's harness).

## 12. Accessibility findings

Keyboard-reachable expanders (`aria-expanded`), Escape collapses, `role="status"` +
polite/assertive live region (assertive only for error toasts), sr-only dictation phase
announcements (never the ticking timer), 44px touch targets on every control
(`minTouchTarget`), no hover-dependent controls, dismissal never cancels work, passive
activity stays below the modal tier (2950 < 3000), transient feedback + live dictation above
(system chrome). The glass material's worst-case composites are WCAG-pinned by
`glassMaterialTokens.test.ts` (carried over from the foundation round).

## 13. Exact test results

| Gate | Result |
|---|---|
| tsc (`--noEmit`, 7 GB heap) | 0 errors |
| ESLint chain (`npm run lint`) | 0 errors · 82 warnings (identical count to the pre-round head — net zero new) |
| vitest | 474 files · **8,911 passed** · 1 skipped |
| activityIsland.test.ts | 41 tests (24 carried + 17 new §F) |
| task97LandingFixes.test.ts | 11 tests (accent contract updated to the island) |
| Design-token gate | gray=0 · rounded-xl 74/74 · textPx 72/72 · z=0 · animate-pulse 86/88 |
| UI-primitives ratchet | **2079 → 2077 (improved)** — the retired float's two raw buttons; baseline locked |
| Dark-contrast gate | dead=0 · sheets · important/arb/inline/lightfill ratchets held |
| Production build | OK (`npm run build`, version.json healthy) |
| Visual harness | 30/30 shots, no overflow |

## 14. Files changed

| Area | Files |
|---|---|
| New | `src/contexts/ActivityIslandProvider.tsx`, `src/utils/packetActivityBridge.ts` |
| Island | `src/components/ActivityIsland.tsx` (rewrite), `src/utils/activityIslandModel.ts` (extension) |
| Producers | `src/components/aloa/DocumentPacketCard.tsx` (+publish effect), `src/components/aloa/BundleWorkflowPanel.tsx` (+publish effect) |
| Wiring | `src/contexts/AppProvider.tsx` (+provider), `src/components/App.tsx` (floats + BannerLayer mount retired, island always-mounted) |
| Retired | `src/components/ToastRefreshNotification.tsx` (deleted) |
| Harness | `scripts/island-harness/island-harness.tsx`, `scripts/island-harness/island_shots.mjs` |
| Tests | `tests/unit/activityIsland.test.ts` (+§F, updated §A/§D), `tests/unit/task97LandingFixes.test.ts`, `tests/unit/onboardingContactsPolish.test.ts`, `tests/unit/phase3InteractionPolish.test.ts`, `tests/unit/statusTokens.test.ts`, `scripts/.ui-primitives-baseline.json` (2077) |
| Docs | `docs/design/TOKENS.md` (§8b adopter), `worklog.md`, this report |

## 15. Deployment status

Implementation SHAs pushed to `main`: `dbdd4c6` (glass foundation — Deploy to Production
SUCCESS, briefly live before the concurrent `615f169` deploy superseded it; the glass
foundation is in production's lineage), `0d144f3` (live-activity island), `691c9db`
(version marker, `[skip ci]` — which, as the push's HEAD message, suppressed CI for the
whole push event; recorded here so the re-trigger below is explicable). This commit
re-triggered the pipeline (workflow_dispatch after the skip — see above): **CI Tests SUCCESS
+ Deploy to Production SUCCESS on `787685d`**; production `version.json` pins `787685d`
healthy (builtAt 2026-12-26T15:56:51Z). Live-bundle verification: `ActivityIsland-jlqBhrHY-787685de.css`
(495KB chain) carries `surface-glass-modal` + the `prefers-reduced-transparency` fallback;
`ActivityIsland-DW0SpS9k.js` (110KB) carries the `web-update`/`apk-update` activity ids, the
honest sync copy and the manifest marker. No Convex schema/function changes were made — the
backend is untouched.

## 16. Outstanding work

1. **Packet additional-context + additional filings** (§9) — needs the audited Convex
   extension round; the largest deliberate deferral.
2. **Payment-undo adapter (115)** — the rung is defined and reserved; no genuine
   server-controlled countdown source exists in the codebase yet (nothing is fabricated).
3. **OLED-specific screenshots** — OLED uses the same dark token path (theme-tracking via
   variable references, pinned by the glass tests); a dedicated OLED harness skin is cheap
   follow-up.
4. **Android device acceptance** — browser-emulation verified only, per the brief's own
   honesty rule.
