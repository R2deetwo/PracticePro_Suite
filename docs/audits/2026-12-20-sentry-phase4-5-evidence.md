# SENTRY — Phase 4 (commercial website & onboarding) + Phase 5 (final readiness)
## Evidence report · 2026-12-20

**Programme:** Sentry standalone productisation (audit `2026-12-20-sentry-standalone-productisation-audit.md`,
brief §14-PH4 and §14-PH5). **Authority:** Master Production Delivery Directive — delivery mode, continuous
production promotion, product decisions fixed by the founder (S-DEC-6, S-DEC-7, S-DEC-9, D-S1/D-S3).
**Base commit:** `7dc7fe8f` (the Vite 8 security upgrade round).

---

## 1. What shipped

### Phase 4 — commercial website & onboarding (S-DEC-9 applied)

| Item | Change | Evidence |
|---|---|---|
| Catalogue publication | `convex/sentryTiers.ts` — `published: boolean`; Starter/Growth/Pro published, Enterprise (custom) unpublished | `sentryPhase3Tiers.test.ts` (17 tests) |
| One price funnel | New `src/constants/sentryPlans.ts` re-exports the catalogue + presentation helpers only; no figure of its own, no annual number (S-DEC-5) | `sentryPhase3Tiers.test.ts` "one funnel" |
| Landing redesign | `src/sites/sentry/SentryLanding.tsx` — hero (no QR claim), catalogue-driven pricing cards, Enterprise strip, comparison table (ui/Table primitives) + mobile stacked cards, rewritten two-paths band, updated FAQ, self-serve final CTA | Playwright run below |
| CTAs | Primary "Start 30-day free trial" → `useSignupOpener('sentry')` (signup creates the organisation with a live 30-day trial, Phase 1); "See plans" → pricing; "Book a demo" → product-attributed enquiry drawer; mobile sticky CTA + header CTA updated | `auditRemediation.test.ts` |
| QR claim defect | Hero no longer claims QR passes; comments reworded so the strict "no QR claim" pin cannot be satisfied by prose | `auditRemediation.test.ts` |
| Stale "no self-service" copy | Landing paths + FAQ + `ContactSalesDrawer` note now state the self-serve buying process | `auditRemediation.test.ts` |
| In-app subscribe | New `src/components/sentry/SentryPlansPanel.tsx` on `/sentry/admin` → "Plans & billing": current state, catalogue prices, Subscribe / paid Upgrade / free downgrade, cancel at period end, Paystack inline with server verification | tsc + lint gates |
| Paywall copy retired (S-DEC-9) | `SubscriptionSettings` VmsAddonPanel: "Approval Required" → "Trial available"; primary action is the 30-day trial; "Request Activation" demoted to the guided-setup path; trial "Subscribe" and expired "Re-subscribe" now run a real server-verified Paystack purchase instead of an email dead end; `SecurityAccessView` paywall rewritten the same way | `vmsEntitlement.test.ts` |
| Add-on price truth | Header was "Annual Add-On ₦90,000/yr" while the catalogue bills ₦7,500 **monthly** — now primary "₦7,500/mo" with "₦90,000/yr equivalent" (the derived framing, not an annual plan) | `vmsEntitlement.test.ts` |
| Sentry shell actually built | `vite.config.ts` — `visitormanagement.html` added as a rollup input. Before this, `/visitormanagement.html` never reached `dist/`: the Vercel rewrite could only resolve through the SPA catch-all, so the Sentry `<title>`/OG tags were never served to a crawler | build output + `dist/visitormanagement.html` title/OG verified |

### Phase 5 — final integration / security / production readiness

| Item | Change | Evidence |
|---|---|---|
| S-DEC-6 — global webhook fallback retired | `convex/sentryExternalSync.ts`: inbound requires `X-Sentry-Estate` + a provisioned estate secret (400 without the header, 503 for an unprovisioned estate); outbound skips and audits `skipped_no_estate_secret` instead of signing with the shared global secret | `sentryAccessSecurity.test.ts` (legacy case inverted to REFUSED) · `sentryPhase5Hardening.test.ts` (3) |
| Cross-tenant isolation battery | New `sentryPhase5Isolation.test.ts`: firm A admin vs firm B on estate settings, integration secrets, plan lifecycle, estate creation (both the direct and the confused-deputy attack), plus a positive control; plus a tenancy contract scan over every public Sentry function (args → auth helper → firm binding) | 8 tests |
| Financial integrity — paid upgrades only | `changeSentryPlan` now refuses an upgrade (`SENTRY_PLAN_UPGRADE_REQUIRES_PAYMENT`) — it was a free path to a higher tier; the paid door allows a HIGHER tier as a paid upgrade (verified amount vs the higher catalogue price, `previousPlan` recorded, paid time kept), while a LOWER tier must use the free change control | `sentryPhase3Billing.test.ts` rewritten cases (32 tests) |
| Subject-level erasure / export (S-DEC-7) | New `convex/sentryPrivacy.ts` + `sentry_erasure_requests` table + `subjectErasedAt` on passes/arrival requests: export, request (ledger stores a SHA-256 hash of the canonical contact), apply (PII removed, passes revoked, gate-log facts kept, audit metadata redacted, hash-guarded), refuse (lawful hold). UI: `SentryPrivacyPanel.tsx` → "Data requests" | `sentryPhase5Privacy.test.ts` (8) |
| Landing FAQ claim | "An organisation administrator can request a copy of a named visitor's records or their erasure from Settings" — now true | panel + tests above |
| Device / responsive acceptance | Playwright, headless Chromium against the **built** dist (`vite preview`), three viewports | below |
| Full suites + build | See §2 | below |

---

## 2. Gate results (this round)

| Gate | Command | Result |
|---|---|---|
| Convex typecheck | `npx tsc -p convex --noEmit` | **0 errors** |
| App typecheck | `npx tsc --noEmit` | **0 errors** |
| Lint + ratchets | `npm run lint` | **green** — ui-primitives ratchet held 2121/2121 (no growth), matter/proceedings/courtOrder/application/fee/parties writers all green |
| Unit + component suites | `npx vitest run` | **370 files / 7,102 passed / 0 failed / 1 skipped** |
| Agent system | `npm run test:agent-system` | **133/133 pass** |
| Skills honesty | `npm run eval:skills` | **10/10 skills `tested`, coverage `covered`** |
| Production build | `npm run build` | **success**, `dist/visitormanagement.html` emitted with Sentry title/OG |
| Responsive / device | `node scripts/sentry-phase5-responsive.mjs` | **ALL VIEWPORTS PASS** |

### Responsive run (headless Chromium, built app)

| Viewport | Overflow | Hero | Pricing cards | First price | Comparison rows | QR claim | Stale copy | Console/page errors |
|---|---|---|---|---|---|---|---|---|
| phone 390×844 | 0 px | "Every visitor, expected." | 4 | "₦19,500 / month" | 9 | none | none | 0 / 0 |
| tablet 768×1024 | 0 px | same | 4 | "₦19,500 / month" | 9 | none | none | 0 / 0 |
| desktop 1280×900 | 0 px | same | 4 | "₦19,500 / month" | 9 | none | none | 0 / 0 |

Served `<title>` and `og:title` on every viewport: "Sentry — Visitor Management & Access Control | PracticePro"
(the shell build fix — previously the rewrite could only fall through to the generic SPA shell).

---

## 3. Decisions applied (the founder's register, now resolved)

| ID | Decision | Status |
|---|---|---|
| S-DEC-2 | Publish the four-tier catalogue | **Applied** — three self-serve tiers published from the catalogue; Enterprise stays custom |
| S-DEC-5 | No annual figure until measured | **Applied** — no annual Sentry price anywhere; a test pins its absence on every surface |
| S-DEC-6 | Retire the legacy global webhook secret | **Applied** — inbound refuses it, outbound never signs with it; both audited |
| S-DEC-7 | Per-subject erasure/export or documented retention-only basis | **Applied** — erasure + export + lawful-hold refusal built, retention basis stated in code and here |
| S-DEC-9 | Retire the founder-review paywall copy in favour of self-serve | **Applied** — trial is the primary action; request path kept as the guided-setup secondary |
| D-S1 | Contact-led buying | **Superseded by S-DEC-9** — the landing now self-serves; the enquiry drawer is the demo/Enterprise route |
| ADR-0004 | Raw-table ratchet | **Held** — the comparison table uses the `ui/Table` primitives; the count did not grow |

**A defect found and fixed while delivering Phase 4/5 (recorded, not invented):** `changeSentryPlan` allowed a
free upgrade to a higher tier — an organisation could hold Pro limits while having paid Starter. Phase 5 closed it:
the free path refuses upgrades, and the paid door performs them with the verified amount checked against the higher
catalogue price. This was not in the audit register; it surfaced while wiring the in-app purchase panel and is
now pinned by tests.

---

## 4. Production delivery — three-state classification

| Item | Done | Deployed | Production-verified |
|---|---|---|---|
| Phase 4 landing + pricing + self-serve CTAs | ✅ | see §5 | see §5 |
| In-app plans purchase panel | ✅ | see §5 | see §5 |
| Add-on paywall copy retirement | ✅ | see §5 | see §5 |
| Phase 5 webhook hardening (S-DEC-6) | ✅ | see §5 | see §5 |
| Isolation + privacy backend (S-DEC-7) | ✅ | see §5 | see §5 |
| Sentry shell build fix | ✅ | see §5 | see §5 |

---

## 5. Production promotion record

**Promoted commit:** `ed85e86b209d021e491d6a87c4c1ff0fb0fb5106` (`feat(sentry): Phase 4 commercial site + Phase 5
readiness` + the design-token fix-up). Pushed to `main` after a rebase onto the moving head (the repo's version-bump
bot commits continuously).

| Target | Mechanism | Run | Result |
|---|---|---|---|
| Convex backend | `convex-production-deploy.yml` (workflow_dispatch, latest main) | 50575000151 | **success** — quality gate (Convex tsc, root tsc, identity audit, ui ratchet, unit suite) + deploy + live probe |
| Web (Vercel) | `vercel-production-deploy.yml` (pinned full sha — a short sha fails at checkout, per the worklog operator note) | 50575693711 | **success** |

### Live verification (2026-12-20, after the deploys)

| Probe | Result |
|---|---|
| `https://practice-pro-vega.vercel.app/version.json` | **sha `ed85e86b`, healthy** |
| `GET /visitormanagement` | **`<title>Sentry — Visitor Management & Access Control \| PracticePro</title>`** and the same `og:title` — the Sentry shell is now actually built and served |
| `GET /visitormanagement.html` | **200** |
| `POST /sentry/sync` (signed, no `X-Sentry-Estate`) | **400** — "Missing X-Sentry-Estate header — each estate authenticates with its own sync secret (the global-secret fallback is retired)" → the retired fallback is live (the pre-change code answered 503 here) |
| `sentryPrivacy:exportSentrySubjectData` (empty args) | **200 / ArgumentValidationError: missing `contact`** → the Phase 5 privacy module is deployed and validating |
| Playwright responsive acceptance **against production** (`scripts/sentry-phase5-responsive.mjs`) | **ALL VIEWPORTS PASS** — 0 px overflow at 390/768/1280, 4 pricing headings, "₦19,500 / month" painted, 9 comparison rows, no QR claim, no stale copy, 0 console/page errors, correct title/OG |
| Live pricing/compare screenshots | `scripts/sentry-pricing-shot.mjs` — the catalogue table renders (₦19,500 / ₦39,500 / ₦79,500 per month, Enterprise "Custom quote", 9 dimension rows) |

### Rollback path (kept, never exercised)

- **Backend:** dispatch `convex-production-deploy.yml` with `sha` = an older main commit — the workflow refuses
  anything not on main's history, so a rollback is always a known-good ancestor (`0ad93039` is the last commit
  before this Sentry round).
- **Frontend:** dispatch `vercel-production-deploy.yml` with the same pinned older sha (the same ancestry check).
- **Data:** every change is additive (`sentry_erasure_requests`, optional `subjectErasedAt` on two existing tables).
  No row was deleted or rewritten by the promotion; the retired webhook fallback only refuses traffic that was
  already unauthenticated — any estate still on the legacy secret must provision its own secret from
  Settings → Security & Access (the refusal message says so).

---

## 6. What this round did NOT change

- **Atrium is untouched functionally.** The add-on's economics (₦7,500/month, 30-day trial, up to 50 units) are
  preserved verbatim; only its *presentation* was corrected (monthly price primary, derived annual framing) and its
  paywall copy retired in favour of self-serve. The Atrium suites were part of the full run above.
- **No compliance claim.** Sentry makes no NDPA certification claim anywhere; the erasure workflow documents its
  retention basis instead.
- **No annual price.** S-DEC-5 still holds; no surface invents one.
- **No new auth system, no parallel billing stack, no QR pass** — the audit's deliberate exclusions stand.
- **Offline sync-back** remains unimplemented and unadvertised (the read-only 100-visitor cache claim is unchanged).

---

## 7. Remaining anomalies / next

1. **Vite 8 PR #47** remains a spike decision (build ✓, full compatibility work outstanding) — untouched here.
2. **Atrium rent / tenancy reconciliation / receipt R1–R5 execution** belong to their own workstreams and are not
   part of this Sentry round.
3. **Subject-request channel**: today a visitor's request reaches the organisation out-of-band and an admin applies
   it. A public request intake (with verification) is future work; the ledger already supports it.
4. **Unit economics** for the published prices are still unmeasured (audit §9) — publication rests on enforcement
   being real, not on a measured margin. If WhatsApp/storage costs ever exceed a tier's price, the catalogue is the
   one place to change it.
