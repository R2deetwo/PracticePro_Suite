# Sentry — Action Centre Increment 1 (standalone admin regrouping + Live Operations)

**Date:** 2026-12-24 · **Programme:** the owner's Sentry programme brief (stored verbatim at
`docs/sentry/2026-12-24-sentry-product-strategy-brief.md`) — this round executes its
**Part D §2 + §3** for the STANDALONE admin surface, software-only per the owner's
instruction ("no HW work/testing yet"). Base: `cf314de1` (the woosh deploy-record commit —
no Sentry-layer changes since the 2026-12-20 five-phase productisation).

## What shipped (this round)

1. **The brief is now a standing repo document** — `docs/sentry/2026-12-24-sentry-product-strategy-brief.md`
   (verbatim, with a provenance header). Every future Sentry round starts from it. The
   non-negotiables it fixes are restated there: Sentry is independent; its only PracticePro
   business integration is ATRIUM; **no Sentry↔VEGA integration ever**; hardware-agnostic,
   integration-led; no invented compatibility; no fake integrations.
2. **`SentryAdminSurface` regrouped (Part D §2)** — the nine admin panels no longer render
   as one long vertical stack (§D.6 explicitly forbids that shape). They are grouped under
   security-operations headings with ONE section visible at a time, sticky group navigation
   in the Gatehouse chrome, chips as ui/ `Button` primitives (ADR-0004 held — no raw
   `<button>` in the file), `aria-pressed`/`aria-controls`, and historical anchors kept:
   every section stays MOUNTED with its `sentry-admin-<id>` anchor id and
   `sentry-admin-section-<id>` testid; inactive ones are `hidden`, so `#sentry-admin-<id>`
   deep links are honoured on load and the existing render pins still hold unchanged.
   Groups (adapted to IMPLEMENTED capability — the brief's rule: no empty pages to
   populate navigation):
   - **Operations** — Live Operations (new) · Visitor authorisation & walk-ins · Gatehouse stations (gates)
   - **People** — Hosts — residents & authorised persons · Staff passes
   - **Intelligence** — Reports
   - **Administration** — Facilities & credentials · Plans & billing · Plan & usage · Data requests
   - The brief's SECURITY (incidents/exceptions) and INFRASTRUCTURE (devices/cameras/
     integrations) groups are deliberately ABSENT — no incident model or device layer
     exists yet; nothing is faked into navigation.
3. **`SentryLiveOpsPanel` (Part D §3) — Live Operations as the landing section**, composed
   ONLY from the existing entitlement-gated, firm-scoped, audit-logged endpoints the
   Reports panel already uses (`getSentryDailyReport`, `getSentryOnSite`,
   `getSentrySecurityReport`) via the SAME deliberate-pull pattern (each pull writes its
   audit_logs row — no silent polling). Sections: operational status counters (today) +
   24h failed-access counters, "Needs attention" (denied/rejected/throttled events), the
   on-site register, expected-today (authorised, not arrived — an expected pass is never
   counted as an arrival), recent pass movements, and a standing honesty disclosure:
   gate/device connectivity, incident records and camera integrations are NOT instrumented
   and therefore NOT shown (brief Part B §1: where the system cannot establish a fact it
   says so). Estate scope via the shared `useGatehouseProperties` picker; the reactive
   gatehouse board for operators remains `/sentry` (unchanged).
4. **Render tests extended (append-only)** — `tests/preview/sentryStandaloneRender.test.tsx`
   gains three assertions: Live Ops is the active landing section while all nine historical
   sections stay mounted-hidden; the four real groups render and the fake groups do NOT;
   the Live Ops panel's honest-pull language and standing disclosure render. All eight
   pre-existing assertions pass UNCHANGED (no pins weakened or removed).

## Gates run (all green, this working tree)

- `npx tsc --noEmit` (8 GB heap) — **0 errors** (sandbox OOM note: the default heap aborts;
  CI runners are unaffected)
- `npx tsc -p convex --noEmit` — **0 errors** (no convex files touched this round)
- `npx vitest run` — **440 files / 8,308 tests passed** (2 skipped by design)
- `npm run lint` (eslint + ui-primitives ratchet + writer guards) — **exit 0**, ratchet
  baseline unchanged (2081)
- `npm run build` (production) — **exit 0**

## Explicitly NOT done here (honest ledger)

- **No hardware work of any kind** (owner instruction): no device models, no ONVIF/OSDP,
  no connector runtime — Part C stays design-stage until HW/vendor access exists.
- **No VEGA surface touched** — the boundary holds; nothing in this round imports or
  references VEGA code, routes or data.
- Part D §3 gate-level items (device health), §4 gatehouse-terminal UX, Part E reporting
  depth (footfall/occupancy rollups), Part F mustering, Part G NDPA intake — future
  increments, each landing behind the same gate battery.
- The four existing panels are REUSED untouched; their internals carry their own prior
  coverage. No commercial copy or price was changed.
