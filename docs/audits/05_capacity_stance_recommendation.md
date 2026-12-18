# PracticePro Suite — Capacity Stance Recommendation

> **Document:** `05` (the owner-mandated capacity deep-dive; answers doc 04 §9 [D9] with a recommendation, NOT an implementation)
> **Status (2026-12-18): C-A IMPLEMENTED · C-B DEFERRED (builder's decision) · C-C BLOCKED on [D14] Paystack.** The owner delegated the outstanding decisions ("please decide for me to achieve my objective for the outstanding things"). **No hard limit, gate, or restriction has been added to the product** — C-A loosened one lock and removed fabricated prices; see §6 for the decision record.
> **Evidence:** every claim below was verified against the codebase on 2026-12-18 (file:line references included). The usage-behaviour column of doc 04 stays "inference" until the D15 telemetry accumulates; this document deliberately makes NO claim about how heavily any cap is or isn't hit in practice.

---

## 1. What the owner asked

Before any hard limits, gating, or structural changes tied to "capacity" (unit limits, seat limits, storage, feature entitlements per tier): review how capacity is enforced today, compare it with standard SaaS practice for legal and property-management products, and recommend — in plain English — what makes the most commercial and operational sense for VEGA and ATRIUM. **No arbitrary new restrictions without approval.**

---

## 2. What the code actually does today (verified)

**The single server-enforced capacity mechanism in the entire system is the ATRIUM WhatsApp monthly quota** (`convex/myFunctions.ts` `incrementWhatsAppQuota`, monthly reset cron, `MONTHLY_LIMIT_REACHED` error surfaced in `convex/communications.ts`). The other server-side plan gates are feature flags, not capacity: Vox (Pro+), retainer auto-billing eligibility, VMS add-on entitlement.

**Everything else the pricing surfaces publish is unenforced:**

| Published cap (source) | Enforced anywhere? |
|---|---|
| VEGA seats: 1 (Core) / 5 (Growth) / unlimited (Pro) — `tiers.ts` | **No.** `createUser` inserts verbatim; no invite mutation counts seats. `getMaxUsersForFirm` exists and is read by nobody but the founder dashboard's display maths. |
| VEGA active matters: 10 on Core — `tiers.ts` | **No.** No matter-creation path checks any limit. |
| VEGA case-file storage: 1/20/100 GB — `tiers.ts` | **No.** No counting or blocking mechanism exists anywhere (no storage accounting at all). |
| ATRIUM units ladder: 10 / 25 / 100 included, overage ₦2,700/₦2,100/₦1,600 per unit/month, forced-upgrade caps 25/70/400 — `tiers.ts` + `convex/tierLimits.ts` | **No.** `addUnitToProperty` appends with an auth check only. The overage fields (`overageRate`, `overageStartUnit`, `forcedUpgradeCap`) are referenced by NOTHING — dead config. The ladder is also not published on the public Atrium site (only in-app + README). |
| ATRIUM active tenants: 15 / 40 — `tiers.ts` | **No.** No tenant-count check in any mutation. |
| "Client Portal — up to 20 clients" (Growth feature line) | **No.** `convex/portals.ts` has no tier cap. |
| KOMPLETE "500 GB shared storage" vs `maxCaseFileStorageGb: null` | **Contradiction inside the tier itself** (feature string vs unlimited field). |

**Supporting findings (all verified):**

- **SoftGateModal is dead** — built for exactly this job ("surfaces an upgrade prompt when the user hits a tier limit, e.g. the 11th matter on Core"), registered in no modal registry, imported by nothing.
- **Trial expiry is a silent revert.** The daily cron flips the plan back to Core with no soft-lock banner; a `trialExpiredAt` field is written by the cron but does not exist in the schema and is read by nothing. Entitlements drop the instant `trialEndsAt` passes (up to 24h before the cron flips the record). No grace period.
- **Paid lapse is the opposite — deliberately graceful.** The R12 dunning ladder (`convex/dunning.ts`) runs a 14-day grace period and downgrades SOFT: data is never deleted; downgraded firms see a read-only "Team Collaboration Paused" banner. **This is the correct pattern — it already exists in the product.**
- **Retainer gate drifts in three directions** (`convex/retainerBilling.ts` vs `src/utils/entitlements.ts`): (1) a unified firm on Core passes the server rule but fails the client rule; (2) plan `'Komplete'` on a vega product row passes the client rule and fails the server rule; (3) trials: the client resolves `trialPlan`, the server reads the raw Core plan — so a trialing firm's UI enables the toggle and the server silently force-clears it.
- **Vega Free advertises billing** ("Legal billing & ledger record-keeping" on the public pricing card + FAQ) **while Financials is plan-locked for every Vega-only firm below Pro** — which also locks Growth (₦45,000/mo), a paying tier.
- **Enterprise pricing exists in three conflicting hardcoded places** in `SubscriptionSettings.tsx` (₦120K/₦150K monthly pairs, a ₦4,000/seat button, a ₦5,000,000/yr payment-modal fallback) while `tiers.ts` says "Custom".

---

## 3. What standard SaaS practice looks like (legal & property products)

Across practice-management (Clio, MyCase), property platforms (Buildium, AppFolio, PropertyMe) and general SaaS:

1. **Seats: block the NEW seat, never the existing people.** Standard behaviour is a soft prompt when approaching the seat cap and a hard block only on *inviting* member N+1. Nobody deletes or locks out existing team members for overage — that's an account hostage pattern and it destroys trust.
2. **Storage: warn early (80% → 100%), block new uploads at the cap, never block read access.** Storage is a real cost driver, so the hard stop at upload is normal; but withholding a firm's own case files is not.
3. **Metered, cost-attributable usage: enforce with meters and overage, not with cliffs.** SMS/WhatsApp-style usage is the one place where hard monthly caps + overage pricing are standard — because the cost is directly per-message. ATRIUM's enforced WhatsApp quota is exactly this pattern and it is the model to copy.
4. **Per-object allowances (matters, units, tenants): block creation of the next one, keep everything existing fully working.** The upgrade moment is the creation attempt — the natural, honest sales moment — never a retroactive freeze.
5. **Lapsed/trial-end: soft-lock with a read-only window, never data deletion, ideally a grace period.** Access to existing records survives; creating new records is what gets gated.
6. **Separation of concerns:** what a user can *see* (product visibility / navigation), what a firm is *entitled to* (tier entitlements), and what a role may *do* (admin permissions) are three different systems. Mixing them is what produced the "Free tier sees a Financials lock while its card advertises billing" tangle.

---

## 4. Recommendation (plain English)

### The three principles

1. **Never block access to existing records.** No firm — paying, lapsed, trialing or free — ever loses read access to matters, units, tenancies, documents or money records they already created. The dunning module's "SOFT by design: data is NEVER deleted" rule becomes the written product law for every cap.
2. **The gate goes on CREATION, the prompt goes BEFORE the wall.** Every cap is enforced at the moment of creating the N+1th thing (seat invite, matter, unit, tenant), with a soft prompt earlier (80% of cap). The revival of `SoftGateModal` is the cheapest correct instrument — it was built for this and is already written.
3. **Enforce only what is published, publish only what is enforced.** Today the product has published-but-unenforced caps (honesty gap) and advertised-but-locked features (the inverse gap). Close both in the same pass: every tier card's limits become real, and every advertised feature becomes either usable or de-advertised.

### VEGA (legal)

- **Seats (1 / 5 / unlimited):** enforce as published — soft prompt at 80%, hard block on the invite/creation of the next seat. Existing members keep working forever. *Standard pattern #1; low build; no revenue risk because the cap matches the card.*
- **Storage (1 / 20 / 100 GB):** requires building storage accounting first (none exists). Recommend **deferred until storage accounting is a planned feature**; until then the honest options are (a) remove the GB figures from the tier cards, or (b) implement accounting + warnings + upload-block. Recommendation: **(a) now, (b) when built.**
- **Active matters (10 on Core):** enforce at matter creation via SoftGateModal (the free tier's cap is the Growth conversion moment). Growth and above stay unlimited as published.
- **Financials:** fix the honesty gap **without touching the lock**: reword the Free card to remove billing-ledger wording, OR unlock a read/invoice-only Financials for Core. Recommendation: **reword first** (zero risk), revisit unlock only if Free→Growth conversion data demands it. Separately, Growth paying ₦45,000/mo should not hit the Pro lock — either move the lock down to Growth+ or re-examine what "advanced billing" means for Growth. Recommendation: **Growth gets Financials access** (a paying firm locked out of its money hub is indefensible commercially).
- **Enterprise:** one price, one place — every hardcoded figure in SubscriptionSettings collapses to "Custom" with a contact-sales CTA (this is copy-level, and it is *truth-in-marketing*, not capacity enforcement — recommend doing it in S2 regardless of the rest of this stance).

### ATRIUM (property)

- **The unit ladder (10/25/100 + overage + forced caps):** this is the real revenue mechanism and the published ladder is coherent — **enforce it as published, in two stages**:
  - **Stage 1 (no Paystack needed):** warnings at 80% of included units; block NEW unit creation at `forcedUpgradeCap` (25/70/400) with the upgrade CTA; existing units and all their records keep working. Overage stays *unbilled* for now but is *tracked* (a per-firm overage-units counter on the firm record) so the eventual billing has real data.
  - **Stage 2 (needs [D14] Paystack activation):** actual overage invoicing at ₦2,700/₦2,100/₦1,600 per unit/month beyond `overageStartUnit`. Do not build Stage 2 before the payment rail is live — an uncollectible charge is worse than none.
- **Tenants (15/40):** same creation-time pattern as units; or simplify the published copy to tie the tenant allowance to the unit allowance (the two numbers drifting apart on the cards is confusing).
- **WhatsApp:** already enforced, monthly reset, upgrade CTA on the limit error — **leave exactly as is.** This is the product's proof that the pattern works.

### KOMPLETE (unified)

- Everything unlimited stays unlimited (owner rule: existing unified tenants keep full functionality, D3).
- Fix the internal "500 GB shared storage" vs `null` contradiction by choosing one (recommend: keep the field unlimited, reword the feature string to "Shared storage across legal and property — effectively unlimited") — copy-level.
- Komplete firms inherit the *loosest* of the VEGA/ATRIUM rules for each surface, which is what the code already does via `UNIFIED_TIERS`.

### Trials and lapses (both products)

- Give trial expiry a **7-day read-only grace window** with a clear banner ("Your trial ended — your data is safe; choose a plan to continue"), reusing the dunning banner component. Today's silent revert is the single worst first-impression the product can make on a firm that forgot to upgrade.
- Make `trialExpiredAt` a real schema field (it is already written) so the frontend can actually detect the state.

### What this stance deliberately does NOT do

- Does not add a single new restriction in this round — this document is the recommendation only.
- Does not propose blocking any existing customer's records, data, or daily workflows under any scenario.
- Does not touch the money-integrity layer, the portals, or the WhatsApp enforcement (working; leave alone).
- Does not invent usage numbers: whether any cap is actually hit in practice is exactly what the D15 telemetry + founder metrics will now measure before Stage 1 ships.

---

## 5. Phased implementation plan (each phase gated on owner approval)

| Phase | Contents | Size | Depends on |
|---|---|---|---|
| **C-A — truth fixes (copy-level, zero behaviour change)** | Free-tier card reword; Growth Financials access decision; Enterprise "Custom" everywhere (kill the 3 hardcoded systems); KOMPLETE storage string; tier-card copy alignment with what will be enforced | small | owner nod |
| **C-B — SoftGate revival (VEGA seats + matters, ATRIUM units-at-cap + tenants)** | wire SoftGateModal into creation paths; 80% soft prompts; overage-unit counter (tracked, unbilled); trial-expiry grace window + `trialExpiredAt` schema field | medium | this document approved |
| **C-C — metered overage (ATRIUM)** | real overage invoicing on the unit ladder | medium–large | [D14] Paystack live |

**The one-line answer to [D9]:** enforce the published ATRIUM unit ladder (Stage 1 without billing, Stage 2 with Paystack) and VEGA seats/matters with creation-time gates that never touch existing records; reword instead of enforce wherever enforcement would require building accounting (storage) or would contradict an advertised feature (Free billing copy); and make trial/lapse degradation universally soft — the product already has the right pattern in dunning, it just needs to be applied everywhere.

---

## 6. Decision record — 2026-12-18 (owner delegation: "please decide for me")

The owner delegated the outstanding go/no-go calls. Decisions taken, in order of blast radius:

**C-A — truth fixes: SHIPPED** (commit `63d3679a`, copy-level, nothing newly blocked):

| Item | What changed |
|---|---|
| Vega Free card | No longer advertises "Legal billing & ledger record-keeping" (Financials is locked on Free). The card, the pricing FAQ, the assistant's plan walkthrough and the pricing-band intro all name what Free has and that billing starts with the first paid plan. |
| Growth gets Financials | New entitlement `canUseFinancials` (Vega Growth+, trial-aware; always on for property-capable firms). A firm paying ₦45,000/mo was locked out of its own money hub by the Pro-only lock. Sidebar, BottomNav, CommandPalette and the launcher read the one entitlement. `canUseAdvancedBilling` keeps meaning Pro+. |
| Enterprise "Custom" | The Projected Billing breakdown no longer totals a hardcoded ₦120K/₦150K base + ₦20K–₦50K per module; the never-rendered configurator, its per-module prices, the dead activation handler that opened the payment modal on a fabricated ₦5,000,000 fallback, and the unbilled "+ Buy Extra Seat (₦4,000)" button are all removed. |
| Komplete storage | "500 GB shared storage" (contradicting the tier's own unlimited field) → "Shared storage across legal and property — effectively unlimited"; tier card + upgrade modal. |
| Retainer gate parity (§2 supporting finding) | The server rule disagreed with the client three ways. `convex/tierLimits.canUseRetainerAutoBilling` is now the one trial-aware rule both mirrors read; every product × plan cell is pinned equal. |
| Tier allowances (seats / matters / GB) | **Deliberately kept on the cards.** They are the plan's contractual allowances, not blocked features; stripping them would make the plans indistinguishable while enforcement is not yet built. |

**C-B — SoftGate revival (creation-time enforcement): DEFERRED, deliberately.** Rationale: (1) the D15 telemetry only started accumulating on 2026-12-18 — §4 of this document promised to measure before Stage 1 ships, and no firm's real hit-rate is known yet; (2) a creation-time block on matters/seats/units is the first restriction the product would ever impose on existing behaviour and deserves its own release with a support and rollback plan, not a side-effect of a pricing clean-up; (3) the tenants piece still has an unresolved design choice (own the unit allowance or keep 15/40) and the trial-grace window changes entitlement timing. **Trigger to revisit:** ~4 weeks of `module_open` data plus a founder-dashboard count of firms above each published allowance — or an explicit owner "go". When it ships, the §4 rules bind unchanged: creation-time only, soft prompt at 80%, existing records never touched.

**C-C — metered overage: BLOCKED.** Needs [D14] Paystack activation (owner-side commercial decision, env + checklist). An uncollectible charge is worse than none.

**Trials and lapses (7-day read-only grace): DEFERRED with C-B** — it changes entitlement timing and belongs in the same reviewed release.

*End of doc 05. C-A is live; C-B and C-C remain unimplemented by decision, not by omission.*
