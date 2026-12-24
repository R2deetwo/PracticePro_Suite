# Sentry decoupling & Action Centre incidents — increment audit (2026-12-24)

Assignment: "SENTRY PRODUCT DECOUPLING & ACTION CENTRE DELIVERY" (owner brief, pasted 2026-12-24)
Root-cause map: `docs/sentry/2026-12-24-sentry-decoupling-root-cause-map.md`
Base commit: `26aab786` (origin/main, build-1670, v1.0.1200) · This round's commit: see git log (sentry-decoupling)

## What shipped (SW only — no HW work, per the standing rule)

### Increment A — entry-point decoupling (Phases 1–3 of the brief)

| Fix | File | Behaviour after |
|---|---|---|
| Authenticated firm users at `/visitormanagement` resolve INTO Sentry | `src/components/App.tsx` (render intercept, before the /sentry block) + `src/utils/sentryEntry.ts` | `/visitormanagement?app=vega` while signed in → navigate (replace) to `/sentry/admin`; stale `?app=` dropped; Back returns to the origin page. Portal users and anonymous visitors keep the public marketing page |
| Sentry routes never inherit `?app=<workspace-product>` | `src/components/App.tsx` TASK 16 URL-identity effect | `/sentry`, `/sentry/*`, `/visitormanagement` skip the workspace title/`?app=` writer; a stale param is stripped instead |
| `/sentry/admin` owns its tab title | `src/components/sentry/SentryAdminSurface.tsx` | "Sentry Admin — security operations \| PracticePro", restore-on-unmount (same pattern as SentryPortal) |
| Signed-out Sentry deep links survive sign-in | `src/utils/emailActions.ts` | exact `/sentry/admin` added to `SAFE_ACTION_REDIRECTS`; query strings still refused (`/sentry/admin?app=vega` is NOT parked) |

Launcher (brief Phase 3): the Sentry launcher card was ALREADY landed on origin/main by the parallel 2026-12-24 round (`appRegistry.ts` sentry card + `App.tsx` wiring + `tests/unit/sentryLauncherCard.test.ts`, live in build-1670). This round does NOT duplicate it — only verifies it (tests green, card present in the served bundle after deploy).

### Increment B — Sentry incidents (brief Phase 5F, the Action Centre's missing workflow)

- `convex/schema.ts`: new `sentry_incidents` table (firmId, propertyId, category ×7, severity ×3, title ≤120, description ≤2000, status open/investigating/escalated/resolved, optional pass linkage BY ID/code, reporter identity, assignee, escalation/resolution timestamps + note, bounded embedded history ledger) with `by_firm_status` + `by_property_status` indexes.
- `convex/sentryIncidents.ts` (new module):
  - `createIncident` — authorised authors only: a verified firm user of the estate's organisation (`requireFirmUser`, firm mismatch refused) OR a signed-in gatehouse operator (`requireGatehouseOperator`, EXPORTED from visitorManagement.ts — the walk-in proof reused, never duplicated). Rate-limited 10/min/estate. Sentry entitlement asserted (`assertVmsEntitlement`). Pass linkage validated same-estate. Category/severity validated.
  - `listIncidentsForFirm` (query) — session-scoped to the caller's firm; optional status/estate filters; read-only entitlement arm.
  - `listIncidentsForGate` (query) — estate-scoped gate awareness feed behind the SAME operator proof; minimal projection (no history bulk).
  - `updateIncidentStatus` — ADMIN-ONLY server-side (`requireAdmin`); enforced status machine (investigate from open/escalated · escalate from open/investigating · resolve from any unresolved WITH a mandatory ≥3-char note · reopen from resolved); every transition writes the row history ledger + a firm `audit_logs` row.
  - `assignIncident` — ADMIN-ONLY; assignee must be a user of the same organisation.
- `src/components/sentry/SentryIncidentsPanel.tsx` (new): status counters, report form (estate/category/severity/title/description/optional pass code), list with status/severity/category badges, per-row Investigate / Escalate / Resolve(note form) / Reopen / Assign-to-me for Admins, verbatim history ledger, honest empty state. Wired into the admin surface Operations group as `Incidents` (`sentry-admin-section-incidents`); the surface's doc-comment updated (incidents exist; still no automated detection of any kind — no CCTV/camera claims).

## Security & integrity (brief Phase 8)

- Tenant isolation on every read/write: incident firmId always derived server-side (estate row), session firm mismatch refused on create/list/transition/assign; cross-estate pass linkage refused; gate reads estate-scoped.
- Server-side permissions: transitions/closure are `requireAdmin` in Convex — hiding buttons in the UI is never the boundary (a non-admin calling the mutation directly is refused).
- Entitlement: `assertVmsEntitlement`/read-only arm on every function — incidents are a Sentry capability.
- Audit: every material action → embedded history + `audit_logs` (actor, action, from→to, note, via).
- PII: visitors/passes referenced by ID/code only; no duplicated visitor records; nothing beyond the reporter's chosen free text.
- Authorship: never anonymous (firm session or gate session; the legacy anonymous /gatehouse terminal cannot mint incidents — the strict operator proof has no fall-through).

## Tests executed (exact results)

| Gate | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` (NODE_OPTIONS 8 GB) | 0 errors, exit 0 |
| Unit/integration | `npx vitest run` | **446 files passed, 2 skipped; 8,415 tests passed, 2 skipped (8,417 total); 0 failures** |
| Lint + ratchets | `npm run lint` | eslint clean; UI-primitives ratchet HELD (total 2081 = baseline 2081, no growth); all six sole-writer/allowlist guards green |
| Build | `npm run build` | success (8.01 s; pre-existing chunk-size + convex-cycle warnings only) |
| New tests | `tests/unit/sentryEntryResolution.test.ts` (10) + `tests/unit/sentryIncidents.test.ts` (13) | 23/23 pass — entry resolution + launcher contract + the incident journey (create/investigate/escalate/resolve/reopen, admin-only transitions, mandatory resolution note, assignment validation, cross-firm denial, entitlement refusal, gate-operator authorship, scoped reads) |
| Render contract | `tests/preview/sentryStandaloneRender.test.tsx` | 10/10 pass — the incidents section composes behind the same VmsAccessGate; no raw `<button>` in the surface; no workspace chrome |

Nothing was weakened: the only existing-test edits ADD the incidents-section expectations (stub + hidden-section id) to `sentryStandaloneRender.test.tsx`.

## Boundary rules honoured

- No Sentry↔VEGA integration: nothing Vega-facing changed; the launcher card stays hidden on pure Vega; the entry redirect targets Sentry, never the VEGA home.
- Atrium boundary: untouched — the workspace `securityAccess` area remains the Atrium-side integration; no duplicated backend, no second database.
- `/sentry` (CSO portal) and `/gatehouse` (terminal) behaviour unchanged.
- No HW, no devices, no cameras, no automated detection — incidents are human-created records.
- One product-resolution mechanism: `src/utils/sentryEntry.ts` feeds both the render intercept and the URL-identity effect.

## Deployment verification (filled after push)

See the final report — version.json sha/build, served-bundle marker checks for the intercept + incidents section, and the production pipeline status will be recorded in the delivery message.

## Outstanding items

1. **Convex codegen**: `convex/_generated` does not include the new `sentryIncidents` module yet (local codegen needs Convex credentials). The panel uses the established `(api as any).sentryIncidents.*` cast (same pattern as BundleWorkflowPanel); dispatch the `ops-codegen` workflow on a branch, then swap to typed references.
2. **Backend deploy**: the new table + functions ride the production pipeline's `npx convex deploy` on the next main push (same push as this commit) — verify schema applied.
3. Portal users (Tenant/Client) deep-linking `/visitormanagement` keep the pre-existing workspace render (pre-existing behaviour, unchanged — the Sentry product is firm-facing; portal users have no marketing entry point today).
4. Live Operations does not yet surface an unresolved-incidents counter (the Incidents section carries the counts); candidate for the next increment alongside Part E reporting depth.
