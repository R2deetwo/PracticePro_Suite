# Slice 3 brief — Guest journey completion (non-payment, flag-gated)

Status: PROPOSED · Branch basis: `main` (post Slice 2 release) · Predecessor:
`STAFF-CONSOLE-SLICE.md` (Slice 2 — staff operations console) · Domain ADR:
`docs/adr/ADR-0008-shortlet-product-domain.md` · Gates: `GATES.md`

## Where Shortlet stands after Slice 2

- Stage 1 + Slice 2 backend and workspace UI are merged on `main` and deployed to
  the production backend (`grand-starfish-982`) and frontend
  (`practice-pro-vega.vercel.app`) via the authoritative pipeline.
- Everything ships flag-OFF / fail-closed: public booking (`shortletPublicBooking`
  gated), payments (`shortletPayments` — provider adapter is an interface), staff
  console (`shortletStaffConsole` — per-firm opt-in, Founder/Admin toggle only).
- Reservation engine, pricing, night inventory (OCC anchors), holds, portal tokens,
  services catalogue, owner statements and reporting exist and are tenant-isolated
  (16-test register + live probes 13/13 + G4 integrity 8/8).

## What is NOT engineering work (owner/other tracks — recorded so nobody rebuilds it)

| Gate | Owner of the evidence | Engineering's preparation |
| --- | --- | --- |
| G1 market demand | Owner/sales — ≥10 structured interviews | Demo-ready environment (Slice 3 helps); nothing else |
| G2 design partners | Owner — 3 written commitments | Trial-firm provisioning runbook (exists); demo data script |
| G3 payment model | Owner/legal/accounting — Paystack confirmation | Provider adapter interface already defined; implement ONLY after written confirmation |
| G5 privacy | Counsel — NDPA 2023 position | ID collection stays disabled; portal tokens stay hashed/revocable |
| G6 unit economics | Owner/finance | Reporting already exposes the needed inputs |

Cloud-cron verification of `shortletExpireHolds` (G4 caveat): the cron is registered
on the production deployment; cloud firing behaviour needs dashboard/log access —
precise device-auth steps are in `STAGE1-DELIVERY.md` and stay a ~2-minute owner
one-click action. Not blocking internal operation (public booking OFF ⇒ no holds in
production ⇒ the cron no-ops).

## Proposed Slice 3 scope (engineering, non-payment)

Theme: **complete the guest journey without touching money** — the pieces that make
G1/G2 demos credible and operations self-serve, all behind existing flags.

1. **Guest portal expansion** (`shortletPortal` + `PublicShortletSurfaces`):
   - Stay-details page on the existing hashed reservation-scoped token: listing
     summary, check-in/out times, house rules, Wi-Fi/arrival notes fields on the
     listing (optional fields, additive schema).
   - Service requests FROM the portal (guest-initiated, firm-approval still required
     before anything is charged — charge initiation stays unreachable).
   - Access-reveal audit stays; add "last viewed" to the staff reservation detail.
2. **Listing content completeness** (carries over Stage 1 next-step #3):
   - Photo upload via existing storage (listing media table, additive).
   - SEO metadata fields (title/description) feeding the public surfaces (still
     flag-gated — no public surface activates).
   - Widget fallback UX polish on `/embed/shortlet/:token`.
3. **Staff notification hooks (non-payment)**:
   - Turnover-task created and maintenance-ticket raised → notification through the
     central email registry (`emailRegistry` / provider seam landed on `main`
     2026-12-22); WhatsApp remains out of scope for this slice (separate surface).

## Non-goals (unchanged, brief §32)

Channel management, dynamic pricing, payouts, API/webhooks, custom domains,
corporate accounts, guest native apps — and explicitly: no charge initiation, no
provider integration, no ID-document collection, no public-booking activation.

## Acceptance criteria

- Every new query/mutation: `firmId` tenant-isolated, added to
  `tests/unit/shortletTenantIsolation.test.ts` (register grows; probe count grows).
- Portal additions stay token-scoped and hash-verified; no new unauthenticated
  surface that can read cross-reservation data (identity audit R16 stays clean).
- Flags: no new flag ships ON; nothing public activates; payments untouched.
- Quality gates: Convex tsc 0, root tsc 0, unit suite green (baseline 7,762+),
  ADR-0004 ratchet, design-token gate (gray=0, textPx ≤ 72), identity audit.
- Deployed through the authoritative pipeline; production verification recorded.
