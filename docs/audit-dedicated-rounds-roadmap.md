# The Dedicated-Rounds Roadmap — the remaining M/L audit backlog

Date: 2026-12-12 · Register: `PracticePro_Audit_Findings_2026-12-10` (153 findings)
Owner document. Every item below was re-proven against the current tree before this
document was written. Nothing here is speculative; statuses cite the round that proved them.

---

## 0. Where the register stands right now

- **P0 (36 items): closed.** All security-critical items fixed and verified (rounds 90–97).
- **P1 (68):** all fixed except the 6 owner decisions (§1) and the items below.
- **P2 (44) / P3 (5):** the open ones are exactly the 24 items in §2.
- **Live in production already:** the Linked-Matters pill cleanup, the Federal HC
  (Commercial Division) removal, and the review-alert completion flow (round 80 /
  5e7311ec, verified live on 15ca9b3d) — plus the Android notification round (task 96,
  APK build-1406 v1.0.990) and round 97's backlog fixes (cd5a5bb2).
- **Gates at cd5a5bb2:** vitest 5270 + 1 skipped / 0 failed · root tsc 0 · convex tsc 0 ·
  eslint 0 errors (ratchet 2159) · production build green.
- **SEC-14 tail (operational, not code):** the leaked key was removed from the tree;
  the git-history rewrite remains an owner-ops task — do it when the repo can take a
  force-push window.

---

## 1. The six decisions only the owner can make

These cannot be coded without a product/legal call. **Reply with one line per item,
e.g. `TRS-11: A · TRS-15: A · SET-02: A · SET-04: A · SET-05: A · SET-08: B`** and the
next round executes them exactly.

### TRS-11 — The AI data model (who runs the AI)
- **Conflict on record:** the Privacy Policy tells users AI is bring-your-own-key and
  PracticePro "does not route queries", while the same document's processor list and the
  DPA name Google Gemini as a sub-processor running AI on a *platform* key — and the code
  does both (BYOK panel + platform-key fallback).
- **A — Platform key everywhere:** all AI runs on PracticePro's Gemini key; remove the
  BYOK path; Privacy Policy + Terms say so; the DPA keeps the Gemini sub-processor row.
  Smoothest for users (zero setup); requires recording Google's API DPA. Your client
  data touches Google.
- **B — BYOK everywhere:** users must supply their own key; remove the platform
  fallback; the DPA drops Gemini. Strongest privilege story; heavy signup friction.
- **C — Declared split:** keep both paths but every document states exactly which
  features use which path, and platform-key AI requires explicit consent before
  touching matter data.
- **Recommendation: A** (the DPA already commits to it; C is acceptable if you want
  the privilege caveat to stay visible). **Affects OPS-29/R7 — pick this first.**

### TRS-15 — Komplete pricing (how the top tier is sold)
- **State:** `tiers.ts` already encodes the doctrine — ₦2,500,000/year flat, annual only,
  the full Vega Pro + Atrium Pro bundle (₦768K + ₦2.1M = ₦2.868M value; save ₦368K) —
  but the landing page shows no Komplete card and no price.
- **A — Show it:** add the Komplete card to the landing with the annual price and the
  bundle-vs-separate anchor, positioned as the complete legal + property suite.
- **B — Unpriced luxury:** "Talk to us" card; price only on request.
- **C — Reprice first:** change the number, then show it.
- **Recommendation: A.**

### SET-02 — Seat add-ons (how seats are sold)
- **State:** the code's pricing doctrine says **unlimited seats, no add-on cost**
  (`SubscriptionSettings.tsx:315`), yet the settings UI still shows
  "+ Buy Extra Seat (₦4,000)" wired to the same upgrade handler as Upgrade Plan, and
  Enterprise/downgrade flows open a zero-naira bank-transfer modal.
- **A — Finish the unlimited doctrine:** remove the Buy Extra Seat button; route
  Enterprise to contact sales; plain confirm for downgrades.
- **B — Sell seats:** implement a real ₦4,000/seat add-on purchase (checkout,
  proration, entitlement bump) and keep the button.
- **Recommendation: A** (matches the doctrine already written; B buys payment
  plumbing for little revenue at ₦4k/seat).

### SET-04 — Starter entitlements (what a paying Starter firm gets)
- **State:** Atrium Starter kept the plan id `Core` for DB compatibility, so a *paying*
  firm receives Core entitlements: one seat, no resident portal, no AI, no report
  generator.
- **A — Starter = Growth-level features:** every paying firm gets the full feature set;
  Starter is a price/seat-cap tier, not a feature gate (e.g. cap at 2–3 seats).
- **B — Starter is intentionally minimal:** keep the limits, but then the pricing card
  must say exactly that (1 seat, no portal/AI) and you accept the conversion hit.
- **C — Distinct plan id:** new identifier + DB migration + backfill.
- **Recommendation: A** (no migration; honest value; the free tier stays the minimal one).

### SET-05 — Export scope (what "export my data" means)
- **State:** the UI promises "a complete archive (.zip) containing CSV spreadsheets
  and a JSON backup", but the implementation dumps fifteen in-memory tables into one
  JSON file — tenants, ledgers, portal users and audit logs are missing.
- **A — Build the honest full export:** server-side, firm-scoped zip with per-table
  CSVs + JSON, all tables included, admin-triggered, audited (also closes the NDPA
  data-portability gap). M effort.
- **B — Fix the copy only:** state exactly what today's export contains. S effort.
- **Recommendation: A** (B is an acceptable stopgap if A must wait).

### SET-08 — Invite gating (how teammates join)
- **State:** the onboarding wizard tells admins "teammates enter this invite code on
  signup", but Signup has no invite-code field — the code is never consumed. (The
  36-states-with-search fix ships regardless; that part is not a decision.)
- **A — Real invite-code signup:** add the field to Signup, make `signup()` consume
  and validate it; a valid code becomes the gate to join.
- **B — Use the existing in-app flow:** change the wizard copy to point teammates to
  the in-app "Join Existing" flow (it already works); no Signup changes.
- **Recommendation: B** (least new machinery, uses what exists); choose A if you
  want joins hard-gated by code.

---

## 2. The rounds at a glance

| Round | Title | Items | Effort | Owner decision needed? |
|---|---|---|---|---|
| R1 | Server-side identity & matter privacy | APP-02, APP-09, CLT-05 | ≈ L | none — can start now |
| R2 | Cost & upload hardening | OPS-15, OPS-17 | M | none — can start now |
| R3 | Matter-detail dead code & the trust ledger | APP-15, APP-19 | M | none |
| R4 | Atrium data integrity | ATR-17/18/19/21 | ≈ L | none |
| R5 | Hygiene sweep: a11y, copy, dead code, assets | APP-20, OPS-33/31/32, OPS-25 rider; OPS-26 re-proof-then-drop | M | none |
| R6 | Infra sub-rounds (one at a time) | OPS-09 residual, OPS-11, OPS-27, OPS-19 | L total | OPS-19: pick primary edge; CF token |
| R7 | Retention & AI privacy | OPS-28, OPS-29 | M | **needs TRS-11 choice** |
| — | Court-tier completion | OPS-34 | M | needs Nigerian counsel sign-off |

Recommended order: **R1 → R2 → R3 → R5 → R4 → R6 (sub-rounds) → R7**. The S items
(OPS-25/31/32/33) ride along with any round as fillers. Total ≈ 6–8 focused sessions.

Register drift already accounted for:
- **OPS-26** ("126 TypeScript errors") — **closed by drift:** round 97's gate ran root
  `tsc --noEmit` at 0 errors on exactly this tree. Step 0 of its round is a 30-second
  re-proof, then drop it from the plan.
- **OPS-09** — the 285 lint *errors* are gone (eslint 0 errors at cd5a5bb2); the
  remaining debt is the 2,159-*warning* ratchet, so the round becomes a warning
  burn-down campaign, not an error-fix sprint.
- **OPS-25's lockfile half** — OPS-30 already regenerated both lockfiles deliberately
  (npm canonical + bun lockfile-only); the docs/transcripts/screensheets/worklog-size
  half remains.

---

## 3. Round details

### R1 — Server-side identity & matter privacy (the security round)
**Goal:** identity is derived on the server, never accepted as an argument; private
matters are invisible to non-admins on every surface; portal recovery codes are
time-limited and attempt-limited.

- **APP-02 (P1, M)** — `MatterDetailView.tsx:95-100`, `convex/myFunctions.ts:730-754`.
  Private-matter access is checked only when the caller supplies `requestUserId`, and
  that value is client-controlled → private matters are readable by anyone who knows
  the ids. Fix: derive the caller from the verified session server-side; remove
  `requestUserId` from the reader signatures; audit every function that takes an
  identity argument (the same pattern, not just this reader).
- **APP-09 (P1, M)** — `MatterList.tsx:249`, `TimelineView.tsx:64`,
  `DocumentList.tsx:391-403`. Matter/timeline/document lists do not filter private
  matters for non-admins → titles, clients, notes exposed. Fix: enforce visibility in
  the list *queries* (one shared `matterVisibleTo` helper), so every list surface is
  covered by construction, not per-screen patching.
- **CLT-05 (P1, M)** — `convex/myFunctions.ts:1850-1876,1920`, portal login. Recovery
  codes have no attempt limit or expiry; the reset lookup scans only 500 users; MFA
  users are told to use the main app which portal roles cannot access. Fix:
  attempt-limit + expiry on codes, indexed lookup, portal MFA support.

**Tests:** visibility matrix (admin / assignee / non-member × private / public) as unit
tests on the shared helper + source-pinned tests for the removed `requestUserId`
pattern; recovery-code attempt/expiry cases.
**Sequence inside the round:** APP-02 first (it builds the primitive R1 reuses).

### R2 — Cost & upload hardening
- **OPS-15 (P1, M)** — `convex/securityHelpers.ts:34`. Rate limiting exists but is
  used at exactly one call site; login, email, WhatsApp, AI, URL fetch and public forms
  are unthrottled. Fix: wrap every public action that costs money or sends mail with
  per-firm + per-IP limits (reuse the existing limiter; add a source-pinned test that
  enumerates money/mail actions and asserts each is wrapped).
- **OPS-17 (P1, M)** — `convex/myFunctions.ts:4314`. Upload URLs issued with only
  `requireFirmUser`; no MIME/extension/size validation server-side. Fix: validate
  content type + size before issuing; record `contentType` on the row.

Rides R1's convex security helpers — schedule immediately after it.

### R3 — Matter-detail dead code & the trust ledger
- **APP-15 (P2, M)** — `MatterDetailView.tsx:25-27,68`. Six sibling tab components
  (~2,400 lines) imported but never mounted (activity log, filing-deadline notice,
  process tracking…). Fix: mount the two with user demand (activity log, filing
  deadlines), delete the rest. Deleting 2,400 dead lines is a win, not a loss.
- **APP-19 (P2, M)** — `TimelineView.tsx:151-161`, `TrustAccountTab.tsx:67-85,274-293`.
  Timeline sidebar column is empty; trust transactions are hard-deleted with no audit
  trail while balances are computed client-side. Fix: populate or remove the sidebar;
  make the trust ledger **append-only** via the standing D6 recipe
  (widen → migrate → narrow, backfill job, writer guard); compute balances server-side.

### R4 — Atrium data integrity
- **ATR-17 (P2, S)** — `PropertyDetailView.tsx:310,1248`; `types.ts:277`. UI writes
  status `Deleted` outside the PropertyStatus enum and compares against `Deleted`/
  `Muted`, which the type forbids. Fix: typed `archivedAt` / `isMuted` fields (or
  extend the enum) — typed fields preferred (no enum churn).
- **ATR-18 (P2, M)** — `PropertyTrackingView.tsx:178-191`; `convex/portals.ts:20`.
  Managers edit `property.maintenanceHistory` while resident tickets live in
  `maintenance_tickets` — two truths that never reconcile. Fix: the table is the single
  source of truth; the property form reads/writes it.
- **ATR-19 (P2, M)** — `VacancyPipeline.tsx:52-54,237-250`. "Lease Generated" and
  "Closed" create no lease or tenancy; no Lost stage; no error handling on advance.
  Fix: convert on close (real lease + tenancy rows), add Lost, surface failures.
- **ATR-21 (P2, M)** — `PropertyForm.tsx:172,189-225,685-698`. The form's untyped
  state hydrates units by address only and can leave partial saves when a
  `Promise.all` rejects. (The audit's "25 TS errors" half is already covered by the
  tsc-0 gate.) Fix: typed form model, owner-grouped hydration (round 97's ATR-09
  resolver is the building block), sequential or transactional saves.

### R5 — Hygiene sweep (a11y, copy, dead code, assets, repo)
- **APP-20 (P2, M)** — icon-only buttons lack labels, actions are hover-only, modals
  lack dialog role/focus-trap/Escape (`BillingView.tsx:70-74`, `WordProcessor.tsx`,
  `AloaPanel.tsx:50-62`). Fix: aria-labels, visible actions, extend the established
  DockedModal semantics to the stragglers.
- **OPS-33 (P3, S)** — stale labels: "All Caught Up" on a filtered-empty list,
  "Unassigned Matters" on documents, references to the removed Revenue Monitor view,
  an upper typo. Fix the copy.
- **OPS-31 (P3, S)** — landing dead code (ZapIcon, MattersIcon, SearchIcon,
  NAV_LINKS, GhostButton, useScrollParallax). Remove.
- **OPS-32 (P3, S)** — a zero-byte SVG and JPEGs with .png extensions tracked and
  referenced. Fix or replace.
- **OPS-25 (P1, S, rider)** — repo hygiene: move the root's 62 markdown documents
  into `docs/`, delete tool transcripts and audit screenshots, keep one canonical
  lockfile. Run as the filler in any round.
- **OPS-26 (P2)** — verify-closed by the tsc-0 gate; 30-second re-proof then drop.

### R6 — Infra sub-rounds (each gets its own session; never batch two majors)
- **OPS-09 residual (L)** — warning-ratchet burn-down: 2,159 → target 0, campaign by
  rule, `set-state-in-effect` first (it is also the bug class most likely to bite).
  Ratchet steps down exactly like the ui-primitives one (2159 is the ceiling, never up).
- **OPS-11 (M)** — main bundle 2.6 MB / 655 KB gzip; only five routes lazy. Fix:
  route-level lazy loading for the remaining views; load pdfjs only inside the viewer.
- **OPS-27 (L)** — React 18.3, Tailwind 3.4, Vite 5 behind; `@capacitor/app` phantom
  dependency; a Next.js ESLint config in a Vite app. Plan: staged upgrades one major
  at a time, each fully gated; declare or remove the phantom; swap the ESLint config.
- **OPS-19 (M)** — same dist published to Vercel and Cloudflare = two origins that
  can serve different versions. **Owner call inside this round: pick the primary
  edge** (Vercel recommended — the Git integration already serves production), keep
  the other as DNS failover only. Also requires rotating the expired
  CLOUDFLARE_API_TOKEN secret (ops blocker noted since round 53).

### R7 — Retention & AI privacy (needs the TRS-11 decision first)
- **OPS-28 (P2, M)** — no retention or purge policy for security events, rate-limit
  rows, analytics events, feedback → personal data retained indefinitely. Fix: monthly
  purge crons + a documented retention schedule (NDPA hygiene; the schedule itself is
  owner-reviewable).
- **OPS-29 (P2, M)** — PII Shield is an opt-in agent, not a gate; chat/drafting text
  can leave the browser unredacted; no recorded DPA with the model provider. Fix:
  enforce redaction for confidential matters, record the provider DPA — the shape of
  both depends on which TRS-11 model you chose.

### OPS-34 — Court-tier completion (needs Nigerian counsel sign-off)
- `JurisdictionCard.tsx:69,256-258`, `jurisdictionConfig.ts:39` — the court tier list
  omits Sharia Court, Court of Appeal, Supreme Court and NICN, and uses
  judicial-division wording for magistrate captions. Code half ships anytime; the
  captions need counsel verification before they go live.

---

## 4. Standing round mechanics (how every round runs)

1. **Re-prove first.** Register drift is real (OPS-26/09 proved it). Before fixing any
   item, grep the live tree for the finding's pattern; if already fixed upstream,
   record it and move on.
2. **Gates on every commit:** root tsc 0 · convex tsc 0 · vitest ≥ 5270 + 1 skipped
   (grows only) · eslint 0 errors with the ratchet ≤ 2159 (never up) · design-token
   gates green · ADR-0004 ui/Button discipline · production build green.
3. **Schema changes** follow the D6 recipe: widen → migrate (backfill job) → narrow.
   Never a destructive deploy.
4. **Android/res changes** ride the CI APK builds (both flavors build on push).
5. **Ship path:** push main (CI: Tests, E2E, staging, APKs) → production promote via
   the targeted workflows (`vercel-production-deploy.yml` + `convex-production-deploy.yml`,
   blank sha = latest main). The full promote pipeline stays gated on the unprovisioned
   staging-Convex keys — owner one-time setup if you want the single-button promote back.
6. **Worklog:** prepend a Task entry per round; keep the register IDs in the commit
   message.

## 5. Operational tails (not register items — owner action)

- **PAT rotation:** the GitHub token was shared in chat again; rotate it when this
  round's promote is confirmed green.
- **CLOUDFLARE_API_TOKEN:** expired — blocks the mirror target of every promote.
- **SEC-14:** git-history rewrite remains a deliberate ops window.
- **Repo note:** GitHub now serves this repo as `R2deetwo/PracticePro_Suite`
  (PracticeProVEGA 307-redirects to it — pushes/promotes unaffected).
- **Dependabot:** 9 advisories (1 high / 7 moderate / 1 low) remain on the default
  branch — dev-dependency bumps; Dependabot has already opened the cross-spawn +
  vite-8.4.2 PRs. The vite major PR fails CI by design (the OPS-27/R6 staged
  upgrade owns that migration properly — do not force-merge it).
