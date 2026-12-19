# Unit Drawer Uniformity, Payment Order & Header Switcher — Round Report

**Date:** 2026-12-19 · **Owner brief:** "PracticePro (Atrium / Komplete) — Unit Drawer Uniformity, Payment Order & Header Switcher" · **Scope:** the Unit Detail drawer's two sub-drawers (Quick Payment / Service Charge tray, unit-scoped New Message composer), the payment drawer's block order, and the unit drawer header. Business logic, queries, mutations, receipt/idempotency guards and the tenancy-ledger recipient resolution untouched.

**Verification basis:** `tsc --noEmit` 0 errors · `eslint` 0 + all writer guards green · ADR-0004 ratchet held at **2122** (the new switcher controls ride `ui/Button` + `ui/Select`; zero raw-element growth) · `vitest` **348 files / 6684 passed** (new: `tests/unit/unitSubDrawerRound.test.ts`, 13 source contracts; `overlayInteractionAudit.test.ts` re-contracted to the primitive) · production `vite build` green · Playwright harness (`scripts/subdrawer-harness.html` + `shoot_subdrawer_harness.py`) measured the shipped CSS across **Light / Dark / OLED Black / Army Green (dark) / Army Green (light)**: panel top = 0, bottom = viewport height, right = viewport width, veil `blur(4px)` at z-4700, panel at z-4701, switcher select fully inside the sticky header in every theme.

---

## 1. Unified sub-drawer surface, motion & backdrop (§1) — FIXED

**Defect.** The Quick Payment tray rendered INLINE inside the Unit Detail drawer subtree as a `position: fixed` panel. A `fixed` element inside a drawer subtree can be silently re-contained by any ancestor carrying a transform, backdrop-filter or GPU compositing hint (the desktop shell applies several; the codebase already documents this class of bug twice — the `.animate-fade-in` `transform: none` fix in `index.css` and the portal-to-body reason comment in `ComposeModal`). The owner screenshot (2026-12-19 14:31 UTC, one minute before the previous overlay round landed) shows the result: the tray starting below the unit drawer's sticky header as an inset box, with no dimmed/blurred focus surface of its own. The New Message pull-out — portalled to `document.body` — never had the problem.

**Fix — one primitive, one interaction model.**
- **NEW `src/overlays/primitives/SubDrawer.tsx`** — the canonical drawer-from-a-drawer surface:
  - portals to `document.body` (edge-to-edge is now structural, not stylistic luck);
  - `absolute right-0 top-0 bottom-0` panel with the exact New Message motion (`animate-in slide-in-from-right duration-300`), resolved instantly under `prefers-reduced-motion` via a new `.sub-drawer-panel` rule in `index.css`;
  - dimmed + blurred veil (`bg-black/50 backdrop-blur-sm`) with click-outside dismissal (`closeOnBackdropClick`, guarded while a send is in flight);
  - named rungs only: `tier="nestedDrawer"` → `Z_CLASS.nestedDrawerVeil`/`nestedDrawer` (4700/4701, strictly above the host drawer at 4501, below `modalPeak`); `tier="drawer"` → 4500/4501;
  - the behaviour contract (focus trap + body scroll lock + topmost-first stacked Escape) is owned HERE — a caller can no longer double-register Escape against the same panel.
- **`QuickPaymentDrawer`** (ServiceChargeBars.tsx) now renders through the primitive (its own veil/panel markup and `useOverlayBehavior` registration removed; `tier` prop unchanged, still `nestedDrawer` when hosted in the unit drawer).
- **`ComposeModal`** drawer presentation now rides the same primitive (`tier="nestedDrawer"`, `closeOnBackdropClick={!loading}`); its centre presentation keeps its own portal shell, and its own escape registration is skipped in drawer mode (one handler per overlay).
- **Safety invariant preserved:** the LOCKED single-resident recipient state on unit-scoped New Message is untouched — recipient still resolved from the authoritative tenancy ledger (`tenancyStatus[active]`), still rendered as the identity card with no search / Select All / Add more; broadcast remains the Notice Board's job. (`tests/unit/overlayInteractionAudit.test.ts` Chunk 3 contracts still pass unchanged.)

## 2. Quick Payment / charge drawer ordering (§2) — FIXED

Block order inside the tray body is now:

1. Current Status summary (status, demanded / paid / outstanding, payment date, receipt)
2. **Record Payment Status** — `PAID ON TIME` / `PAID LATE` / `RECORD OUTSTANDING` (immediately accessible near the top, as required)
3. Receipt card (`Generate Receipt` / `View Issued Receipt`) — settled periods
4. Change Status (explicit correction flow, reason capture) — recorded payments
5. Advance-period note — advance-paid cycles
6. **Payment History · N periods** — still interactive (click-to-switch periods; `onPeriodSelect` untouched)
7. **Partial Payment** ← moved up
8. **Advance Payment** ← moved up — **directly between Partial Payment and Source Record**, as required (still state-valid: hidden for settled cycles, no double-settle)
9. **Source Record**
10. Late Payment Policy

The ordering is annotated in the code (ordering contract comment) and pinned by `tests/unit/unitSubDrawerRound.test.ts` (`Partial → Advance → Source Record`; status actions before Partial; history interactive and below the actions). Receipt issuance, idempotency (`DUPLICATE_RECEIPT` replay), derived-flag stripping and the correction audit trail are byte-identical — assertions for all four are in the round test.

## 3. Unit Detail header unit switcher (§3) — ADDED

`UnitsCardsView` drawer header now carries a compact switcher:
- `‹ / ›` stepping (wraps across the property's units, without leaving the drawer) + a quick unit dropdown (native `select`, keyboard/AT friendly) + a `n of m` position hint in the kicker line;
- **locked while the New Message draft is open** — `composeDrawerOpen` flows `PropertyDetailView` (`!!composePrefill && composePresentation === 'drawer'`) → `UnitsConsole` → `UnitsCardsView`: all three controls disabled with the explanation "Unit switching is locked while the message draft is open — finish or close the message first.", plus an amber `Locked` cue. A draft targets THIS unit's tenancy-resolved resident; switching mid-compose can no longer silently re-target it (the veil already blocked pointer contact — this closes keyboard and assistive-tech paths too);
- switching a unit remounts the detail band (`key={unit.id}`) and resets the drawer scroll to the top — a Quick Payment tray or partial-amount draft can never survive a switch showing the previous unit's period;
- controls ride the `ui/Button` (iconOnly) and `ui/Select` primitives (ADR-0004; ratchet held).

## 4. Acceptance criteria

- [x] Opening Service Charge / Quick Payment and New Message use the same top-aligned slide transition and backdrop blur / click-outside dismissal — one shared primitive; measured edge-to-edge in all five themes.
- [x] `Advance Payment` renders between `Partial Payment` and `Source Record` — source-contract test + rendered harness.
- [x] Header unit switcher steps cleanly across units (wrap, dropdown, scroll reset) and stays safely locked during active message composition.
- [x] Verified across Light, Dark, OLED Black and custom themes (Army Green dark + light) with no clipped controls — Playwright measurements + screenshots in `scripts/harness-shots/`.

## 5. Files changed

| File | Change |
|---|---|
| `src/overlays/primitives/SubDrawer.tsx` | NEW — canonical sub-drawer primitive |
| `src/components/details/ServiceChargeBars.tsx` | Quick Payment tray → SubDrawer; block reorder (§2) |
| `src/components/atrium/ComposeModal.tsx` | drawer presentation → SubDrawer; escape ownership split by mode |
| `src/components/details/units/UnitsCardsView.tsx` | header unit switcher + lock + per-unit remount + scroll reset |
| `src/components/details/units/UnitsConsole.tsx` | `composeDrawerOpen` plumbing |
| `src/components/details/PropertyDetailView.tsx` | lock computed from composer state |
| `src/index.css` | reduced-motion rule for `.sub-drawer-panel` |
| `tests/unit/unitSubDrawerRound.test.ts` | NEW — 13 source contracts (§1/§2/§3) |
| `tests/unit/overlayInteractionAudit.test.ts` | re-contracted to the primitive (behaviour contracts unchanged in substance) |

## 6. Known notes / follow-ups

- The New Message drawer mode and the Quick Payment tray now share a surface; the composer's **centre** presentation (Messages screen, console band) is intentionally untouched.
- Switching units with the Quick Payment tray open closes the tray (per-unit remount) — predictable, and no stale-period hazard; the receipt flow of the previous unit completes asynchronously and untouched (backend-guarded).
- The desktop-shell compositing containment that visibly trapped the old inline tray is eliminated by construction (portal); no shell-specific CSS was needed.
