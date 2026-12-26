# Atrium Commercial Reset — Pricing Architecture, Calculator Restoration & Source-of-Truth Alignment

> **Document:** `2026-12-22-atrium-commercial-reset.md`
> **Owner brief:** "ATRIUM — Commercial Model, Pricing Architecture, Website & Investor-Readiness Reset"
> **Status: IMPLEMENTED (frontend + backend mirrors + tests). Backend deploy pending (owner-triggered workflow).**
> Evidence: every number below is verified in code and pinned by `tests/unit/atriumCommercialReset.test.ts` (and the updated `securityHardening` / `capacityGate` / `entitlements` / `sentryPhase2Capacity` suites).

---

## 1. What this round did

The brief demanded a business-model reset, not a copy rewrite. Delivered in one pass:

1. **A new, market-checked pricing architecture** (§5) — implemented in `src/constants/tiers.ts` (frontend matrix + the canonical `computeAtriumQuote` engine) and mirrored server-side in `convex/planCatalog.ts` (the webhook's money truth), `convex/tierLimits.ts` (enforced ladder), and `convex/founderMetrics.ts` (platform revenue maths).
2. **The old pricing calculator recovered and reinstated** (§6) — restored from commit `48cb8294` where R21 (`50114874`) had deleted it, rebuilt as `src/sites/atrium/sections/AtriumPricing.tsx` on the canonical engine, wired into the page, nav, footer and FAQ.
3. **Drift killed structurally** — the FAQ, Final CTA, stats band, Komplete-downgrade buttons and the calculator all READ the matrix (or the addon catalogue) instead of holding literals; a parity test suite pins tiers.ts ↔ planCatalog.ts ↔ tierLimits.ts ↔ founderMetrics.ts.
4. **Annual upfront made the primary commercial model** — website, calculator and signup defaults are annual; monthly survives as the deliberate `annual ÷ 10` alternative (existing contracts unaffected).
5. **Anti-punish guarantee made exact** — swept across every portfolio size 1–500 units: no portfolio ever pays more by staying on a lower tier.
6. **Revenue catalogue** (§7) — included vs optional vs future; commissions and per-visitor charges explicitly NOT activated; estate money never PracticePro revenue.
7. **Base-case 3-year commercial model** (Excel, editable) and the **investor-ready business-model document** (Word) — delivered alongside this file (see the owner handoff package).

## 2. Recovered-calculator report (brief Part 6, deliverable 5)

| Question | Answer |
|---|---|
| Original location | `src/components/marketing/atrium/AtriumPricing.tsx` |
| Introduced in | `48cb8294` — "feat(design): Atrium Pass B — 'The Well-Kept Estate' page-specific rebuild" |
| Deleted in | `50114874` — "feat(brand): product identity for Vega & Atrium — tier-free pages" (owner direction R21: "remove all the custom tiers … pricing is sales-led now") |
| Original logic | Tier cards from `getDisplayTiersForProduct('property')` + `formatTierPrice`; slider-based SCE modal (1–500 units, monthly/annual toggle) computing `annual ÷ 12 ÷ units` per tier, overage cost, an "absorbability" gauge against Lagos service-charge benchmarks, best-fit highlighting |
| Used the correct pricing source? | Yes — it read `tiers.ts` (the matrix), so restoration on the same source is faithful |
| Compatible with the new architecture? | Structurally yes; three refinements were required: (a) the hardcoded "Save 20%" badge was **wrong** for Atrium (monthly = annual ÷ 10 ⇒ saves 16.7%); (b) the overage estimate ignored `forcedUpgradeCap`; (c) it predates the annual-first direction |
| Restored without obsolete code? | Yes — rebuilt as `src/sites/atrium/sections/AtriumPricing.tsx` in the current site architecture (`sites/atrium/sections`), design tokens unchanged (`theme-atrium`, paper/emerald/clay, `rounded-2xl`, `Z_CLASS.modal`), the old z-index literal and the wrong badge eliminated |

## 3. Product/value matrix (brief Part 1, deliverable 1)

Verified against the code (entitlement gates, Convex modules, capacity enforcement — `capacity.ts` C-B gates are LIVE since 2026-12-18):

| Capability | Status | Tier treatment | Operating cost | Commercial call |
|---|---|---|---|---|
| Portfolio / property / unit management | Fully implemented | All tiers (capacity-banded 20/60/250) | Low | Included |
| Residents & tenancies | Fully implemented | All tiers (30/90/∞ tenants) | Low | Included |
| Lease tracking, maintenance log | Fully implemented | All tiers | Low | Included |
| Rent + service charge + other fee types | Fully implemented | All tiers; service-charge module Growth+ | Low | Included (rent optional — never forced) |
| Payment tracking, allocation, reconciliation (kobo-exact, deterministic) | Fully implemented | All tiers | Low | Included — the integrity core |
| Receipts, invoices, demand notices | Fully implemented | All tiers | Low | Included |
| Revenue Monitor / defaulter dashboard | Fully implemented | All tiers | Low | Included |
| Residents' Portal | Fully implemented | Growth+ | Medium (hosting, notifications) | Included from Growth — honest boundary |
| WhatsApp notices | Unlimited (fair-use sentinel) | All tiers | Real per-message provider cost | Included; usage packs NOT sold (no artificial credits) |
| ARIA AI (standard) | Implemented | All tiers; uncapped on Pro+ | LLM inference cost | Included at standard; priority capacity is a tier distinction |
| Estate documents / admin generation | Implemented | Pro+ | Low | Included from Pro |
| Sentry Access (VMS) | Standalone product + add-on | Optional add-on ₦7,500/mo (catalogue-sourced) | Medium | Separate product — never per-visitor, never bundled |
| Custom integrations | Implemented (catalogue SKU ₦250,000 one-time) | Optional | Engineering time | Optional paid service |
| Multi-estate workflows | Implemented | All tiers within unit band | Low | Included |
| Roles & permissions | Implemented | All tiers | Low | Included |
| Scheduled jobs, exports, audit logs | Implemented | All tiers | Low | Included |

**Rule enforced in this round:** no ordinary workflow was split into a paid module; nothing advertised is unenforced (the doc-05 publication rule).

## 4. Competitor research (brief Part 2, deliverable 2)

Verified directly (fetched 2026-12-22):

| Competitor | Published pricing (verified) | Billing basis | Notes |
|---|---|---|---|
| **Gate Africa** (gate.africa/pricing) | Basic **₦200,000/yr** (≤200 residents); Standard **₦650,000/yr** (≤5,000 residents); Custom | Per estate, annual/quarterly/monthly | Basic has NO payments or communication tools; Standard adds payments, comms, support. Community/access-first product |
| **EstateLedger** (estateledger.ng) | Starter **₦25,000/mo** (75 units); Growth **₦60,000/mo** (250 units); Business **₦150,000/mo** (unlimited); add-ons ₦8K–₦15K/mo | Per estate, monthly only, **+0.5–1% split-settlement commission on collections** (capped ₦750–₦1,500/payment) | The commission model Atrium deliberately does NOT run (brief Parts 4–5) |
| **Ledge** (ledgeapp.co) | Free ≤5 units; Landlord **₦5,000/mo** incl. 15 units | Per unit, monthly | Landlord rent-tracking scope; "Ledge takes no share of the rent" |
| **Estate security tier** (nokvision, published) | Starter **₦15,000/mo** (50 units); Professional ₦45,000/mo | Per estate, monthly | Visitor-management-first scope |
| **RentPro** (taiwosalamandco survey) | ₦3,000–₦30,000+/mo | Per property/user | Basic rent tracking |
| **PropFizer** | ₦360,000/25 units · ₦1.2M/100 · ₦3.6M/400 (owner-provided research; page could not be fetched on 2026-12-22 — treated as directional, not verified) | Per unit bands, annual | Closest portfolio-management comparable |

**Positioning conclusion:** Atrium's old entry tier (₦490K/10 units ≈ ₦4,083/unit/mo) was priced 3–13× the verified market entry point for its own stated audience. Its mid/pro per-unit economics sat above the closest portfolio comparable (PropFizer) while capping at 100 units. The reset fixes the ladder shape: entry repositioned to the market band, per-unit cost strictly falling with scale, Pro per-unit (₦650/unit/mo at 250 units) below PropFizer's verified-by-owner bands (₦1,000 / ₦750) while holding the absolute premium. Atrium is NOT the cheapest product — it is the operations platform (reconciliation integrity, receipts, portals, AI, documents) priced at a defensible premium over community apps.

## 5. The new pricing architecture (brief Part 3, deliverable 3)

### A. Tier structure — RETAINED (Starter / Growth / Pro / Enterprise)
Names kept (DB ids unchanged: `Core/Growth/Pro/Enterprise`); the ladder shape was the problem, not the labels.

### B. The matrix (all figures live in `src/constants/tiers.ts`; monthly = annual ÷ 10)

| Tier | Annual (primary) | Monthly | Users | Units included | Hard cap | Additional units | Tenants |
|---|---|---|---|---|---|---|---|
| Starter | **₦290,000** | ₦29,000 | 2 | 20 | 35 | ₦2,000/unit/mo (21–35) | 30 |
| Growth | **₦780,000** | ₦78,000 | 5 | 60 | 120 | ₦1,600/unit/mo (61–120) | 90 |
| Pro ★ | **₦1,950,000** | ₦195,000 | Unlimited | 250 | 500 | ₦1,300/unit/mo (251–500) | Unlimited |
| Enterprise | Custom | Custom | Unlimited | 500+ | — | — | Unlimited |

SCE per unit/month at included capacity: Starter ₦1,208 → Growth ₦1,083 → Pro ₦650 (strictly falling — tested).

### C. Overage policy
Hybrid capacity bands (the doc-05 C-B enforced ladder, now with reset numbers): included units → **tracked, allowed, unbilled** overage zone → hard cap forces the upgrade. Overage **billing stays Stage 2** (doc 05 §4 C-C): no charge activates until metering/invoicing/Paystack paths ship; the published rates exist so the calculator can show the maths transparently. The website labels this exactly ("additional-unit billing starts with the first overage invoice — units are tracked until then").

### D. Billing
**Annual upfront is the primary public and commercial model** (website default, calculator default, signup default annual). Monthly retained as the deliberate alternative at annual ÷ 10 (a 20% premium over annual/12). One canonical source: `tiers.ts` ⇄ `planCatalog.ts` (parity pinned by tests; the webhook enforces the catalogue).

### E. Feature allocation
Incremental presentation (`baseLine` "Everything in X, plus:") unchanged; capacity/user lines updated; WhatsApp stays unlimited-with-fair-use on every tier; the Residents' Portal boundary (Growth+) unchanged — a real operational differentiator, not an artificial split.

### The anti-punish rule — now exact (tested over every u ∈ [1,500])
- Starter tops out at ₦650,000/yr (35u) < Growth ₦780,000 — crossover at u≈40.4, cap 35 keeps Starter strictly cheaper everywhere it fits.
- Growth tops out at ₦1,932,000/yr (120u) < Pro ₦1,950,000 — crossover at u≈120.9, cap 120 keeps Growth strictly cheaper everywhere it fits.
- The old ladder VIOLATED this at Starter's cap (25 units on Starter cost ₦976K > Growth ₦965K) — fixed by construction.

## 6. Revenue catalogue (brief Part 4, deliverable 4)

| Revenue source | Included or optional | Pricing basis | Payer | Timing | Status |
|---|---|---|---|---|---|
| Atrium subscription | Included | Per portfolio, annual-first | Estate manager / owner | Annual upfront (monthly optional) | **Live** |
| Guided onboarding (config, registers, go-live) | Optional | One-off, from ₦150,000 | Estate | Before/at go-live | **Sales-led** (Contact Sales; no checkout SKU until fulfilment exists) |
| Full implementation (migration, training, multi-estate) | Optional | One-off, from ₦450,000 | Estate | Contracted per project | **Sales-led** |
| Custom integrations | Optional | One-off ₦250,000 (catalogue SKU, server-verified path) | Estate | On purchase | **Live** (`addonCatalog.custom_integration_setup`) |
| Premium support / dedicated CSM | Optional (Enterprise tier feature) | Custom | Estate | With Enterprise contract | Sales-led |
| Sentry Access | Optional add-on (separate product) | ₦7,500/mo per workspace | Estate | Monthly | **Live** (`addonCatalog.vms`) |
| WhatsApp usage packs | **Not recommended** | — | — | — | Messaging included; provider costs monitored under the fair-use sentinel |
| Collection Operations | **Future opportunity** | Per successfully verified+reconciled payment, IF incremental service justifies it | **The estate** (never the resident) | Future, separately approved | Not activated — no transaction fees, no surcharges, no splits |
| Payment commissions / percentage of collections | **Not recommended** | — | — | — | Deliberately not run (EstateLedger's model); estate money is never PracticePro revenue |

## 7. Payment & revenue integrity (brief Part 5)

Unchanged and re-verified: integer-kobo maths, deterministic allocation, idempotent webhooks, provider-side verification (`planCatalog` rejects tampered amounts — the reset REPRICED the catalogue in the same commit as the matrix, pinned by tests). Estate collections/receivables remain the estate's money; founder metrics (`convex/founderMetrics.ts`) count ONLY subscription + catalogue add-on revenue; deposits/caution monies are beneficiary liabilities. Rent stays optional; service-charge-only estates need no rent data.

## 8. Implementation map (brief Part 10, deliverable 10)

| File | Change |
|---|---|
| `src/constants/tiers.ts` | New Atrium matrix + rationale; `computeAtriumQuote` engine (canonical); `ATRIUM_LIMITS_BY_PLAN` now DERIVED (fixed the stale Pro=unlimited row); header rules annual-first |
| `convex/planCatalog.ts` | Atrium prices 290K/780K/1.95M (+ monthly mirrors); header documents the reset + test pin |
| `convex/tierLimits.ts` | `ATRIUM_LIMITS` 20/60/250 incl., caps 35/120/500, rates 2000/1600/1300; `getMaxUsersForFirm` Atrium Core 1→2 |
| `convex/founderMetrics.ts` | Atrium price maps synced (founder revenue maths) |
| `src/components/settings/SubscriptionSettings.tsx` | Komplete-downgrade buttons read `ATRIUM_TIERS`/`VEGA_TIERS` (two stale literals killed) |
| `src/sites/atrium/sections/AtriumPricing.tsx` | **NEW** — restored pricing band + calculator (§2) |
| `src/sites/atrium/index.tsx` | Band wired (between WhyRunOn and Diaspora), scroll sections + `pricing` |
| `src/sites/atrium/AtriumShell.tsx` | Pricing nav link (desktop/mobile/footer) |
| `src/sites/atrium/sections/AtriumFAQ.tsx` | Cost answer + trial/Sentry answers derive from matrix/addonCatalog |
| `src/sites/atrium/sections/AtriumFinalCTA.tsx` | Price anchor derives from matrix |
| `src/sites/atrium/sections/AtriumStats.tsx` | Unit span stat = enforced ladder (20–500) |
| `tests/unit/atriumCommercialReset.test.ts` | **NEW** — parity, anti-punish sweep, engine boundaries, publication honesty |
| `tests/unit/{securityHardening,capacityGate,entitlements,sentryPhase2Capacity,vmsEntitlement,auditRemediation,websiteRepositioning,tierSavingsBadge}.test.ts`, `tests/preview/paymentGatewayModalRender.test.tsx` | Pins updated to the reset — NO assertions weakened; publication rules kept |

**Quality gates:** `tsc` root ✅ · `tsc` convex ✅ · eslint (touched files) 0/0 ✅ · vitest **7,584 passed / 0 failed** (1 pre-existing skip) ✅ · `vite build` ✅ (7.9s; pre-existing chunk advisories only).

## 9. Existing customers & migration policy (brief Part 10)

No existing contract is silently repriced: subscription ACTIVATION enforces catalogue prices at purchase time; existing firms keep their stored plan entitlements, and the enforced ladder changes apply to CREATION only (nothing existing is blocked, edited or locked — doc 05 rule 3). Any pre-reset customer renews onto the new ladder at their next renewal cycle; a transition discount for a specific account is a founder-approved bank-transfer action, not a code path.

## 10. Remaining activation requirements (external dependencies)

1. **Backend deploy** — `convex/planCatalog.ts` + `convex/tierLimits.ts` changes require the targeted Convex production deploy (GitHub Actions → "Deploy Convex production backend (targeted)"), owner-triggered.
2. **Frontend deploy** — Vercel production deploy (GitHub Actions → "Deploy Vercel production frontend (targeted)"), owner-triggered.
3. **Overage invoicing (Stage 2)** — blocked on Paystack activation ([D14]); until then overage is tracked and unbilled, exactly as published.
4. **Onboarding/implementation SKUs** — intentionally sales-led until a fulfilment path exists; do NOT add them to the self-serve checkout without one.
5. **Price-book governance** — future price changes must change `tiers.ts` + `planCatalog.ts` (+ `founderMetrics.ts`) in ONE commit; the parity suite enforces it.

---

## Status correction (2026-12-26 — appended by the authoritative delivery register; historical text above is unchanged)

The status line at the top of this document ("Backend deploy pending (owner-triggered workflow)") and §10.1/§10.2 are **stale**. The reset shipped through the NORMAL production pipeline: the 2026-12-22 Deploy to Production runs deployed both the Convex backend (`grand-starfish-982`) and the Vercel frontend from `main`, and every production deploy since has carried the reset. The live backend serves the reset catalogue, and `tests/unit/atriumCommercialReset.test.ts` (parity + anti-punish sweep) runs in CI on every push. No owner-triggered targeted deploy is pending. Remaining activation items are unchanged: overage Stage 2 waits on Paystack (D14); onboarding/implementation SKUs stay sales-led.
