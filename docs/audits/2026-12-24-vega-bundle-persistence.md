# VEGA — procedural bundle persistence + lawyer-controlled workflow (2026-12-24)

Brief: owner delivery round "VEGA BUNDLE PERSISTENCE + WOOSH EMAIL
INTEGRATION", Part A. Predecessor: `5cb2f26f` (procedural bundle
intelligence — the deterministic planner). Constraint honoured: the
planner, the DraftPro generation engine, the QC layer and the matter
model were NOT rebuilt — this round adds the missing PERSISTENCE and
WORKFLOW layers around them.

## 1. What was already there (established, not rebuilt)

- `src/legal/proceduralBundle.ts` — the deterministic planner: seven
  proceeding types, required/conditional/optional documents with honest
  bases, production order (topological) vs filing/service order kept
  separate, `bundleCompleteness()` (excluded NEVER satisfies a required
  document), explicitly storage-agnostic ("the caller owns persistence").
- `src/agent-system/bundleProduction.ts` — coordinated production (shared
  process context, plan → packet).
- `src/agent-system/bundleReview.ts` — 12 deterministic bundle QC checks.
- DraftPro bundle overview (DocumentPacketCard §bundle) — READ-ONLY
  presentational; planner had NO Convex persistence and NO UI consumer of
  any working action. `firmId`/`matterId` rode the planning context only.

## 2. What this round built

### 2.1 The pure workflow layer — `src/legal/bundleWorkflow.ts` (new)

The deterministic half of persistence (no Convex/React/model calls —
unit-tested, same discipline as the planner):

- Canonical per-document lifecycle: `pending_generation → generating →
  generated → awaiting_review → approved | excluded | needs_revision`
  (+ generation axis: not_started|queued|in_progress|generated|failed).
- The single legal TRANSITION TABLE (`decideTransition`): generation is
  system-driven; approve/exclude/revise/reopen are lawyer-only; approve
  refuses anything not produced ("generation is not approval"); needs_revision
  refuses approval until regeneration; dependencies gate approval exactly
  like the planner's satisfaction rule.
- Exclusion policy (`decideExclusion`): conditional/optional need a stated
  reason; a REQUIRED document is blocked without a substantive override
  justification (≥ 40 chars) — and even then completeness NEVER counts it
  satisfied (`neverDropRequired` carried into persistence).
- `computeCompletion()` — the persistent progress calculation. The
  satisfaction truth comes from the planner's OWN `bundleCompleteness()`
  (reused, never re-derived); counts, required-excluded overrides and the
  outstanding-mandatory tally are layered on top. `deriveBundleStatus()`:
  `completed` is DERIVED, never declared.
- QC invalidation: `qcVersion` on the bundle + `qcVersionAtReview` per
  document — `qcIsStale`/`qcAffectedDocuments` keep a stale QC result from
  ever being presented as current.
- `nextGeneratable()` — production-order queue over the PERSISTED state.

### 2.2 Convex persistence — schema + `convex/proceduralBundles.ts` (new)

Two first-class tables (convex/schema.ts):

- `procedural_bundles` — firmId, matterId (+ matterRef legacy mirror),
  title/description/legalObjective, proceedingType, courtId/courtLabel/
  judicialDivision, ruleset, the full PLAN snapshot (the reviewed plan,
  `plannerVersion` stamped), status ('active'|'completed' — derived),
  the completion snapshot, the stored QC result + qcVersion/qcStale,
  creator identity, timestamps. Indexes: by_firm, by_matter (firmId,
  matterId), by_status, by_created.
- `procedural_bundle_documents` — bundleId, denormalised firmId/matterId
  (fail-closed row-level ownership), docKey, documentType, title,
  productionPosition AND filingPosition (two different concepts, never
  conflated), requirement, basis (the planner's honesty basis verbatim),
  condition, dependsOn, the full lifecycle fields (status,
  generationStatus, version, approvedBy/ById/At, excludedBy/ById/At,
  exclusionReason, overrideJustification, revisionHistory,
  qcVersionAtReview), documentId (link into the EXISTING documents table
  — never a copy), draftKey. Indexes: by_bundle, by_bundle_status,
  by_firm, by_document, by_bundle_key.

Functions (all `requireFirmUser` bearer-session; firm + matter ownership
re-checked server-side on EVERY read/write — an id alone proves nothing;
private matters keep their visibility rule via `loadVisibility`):

- `createBundle` — resolves the matter by either id convention WITHIN the
  firm, refuses archived matters and invisible matters, resolves the court
  (explicit arg → matter.court detection → objective detection; NO court =
  REFUSED — the planner never borrows one court's rules for another),
  plans, `validateBundlePlan()` gates persistence, writes bundle + document
  rows (production/filing positions), computes the completion snapshot,
  audits `procedural_bundle.created`.
- `getBundle` / `listBundlesForMatter` / `listBundlesForFirm` —
  firm-scoped, visibility-scoped, with nextGeneratable + qcStaleNow.
- `recordDocumentGeneration` (started/succeeded/failed — system actions
  from the DraftPro paths) and `linkGeneratedDocument` (by draftKey — the
  DraftPro editor's save path links the produced documents row; decided
  documents keep their decision).
- `approveDocument` / `excludeDocument` / `requestRevision` /
  `reopenDocument` — the lawyer decisions; each runs the pure transition
  table, persists the bookkeeping (approver/excluder identity + timestamp,
  exclusion reason, override justification, revision history), bumps
  qcStale when the decision invalidates QC, recalculates completion +
  derived status, and writes an `audit_logs` entry
  (`procedural_bundle.document_approved` etc.). Refusals come back as the
  table's own reasons — never UI decisions.
- `refreshBundle` — promotes generated docs whose dependencies are
  satisfied to awaiting_review; re-runs the bundle QC (facts extracted
  SERVER-SIDE from the CURRENT linked documents' content via
  `extractDocumentFacts` — never cached scores) when stale; re-stamps
  qcVersionAtReview; recomputes completion.

### 2.3 DraftPro integration (the familiar experience, working actions)

- `src/components/aloa/BundleWorkflowPanel.tsx` (new) — the lawyer's
  working surface for one persisted bundle, INSIDE the existing ALOA/DraftPro
  chat (same ui primitives): per-document rows in production order with
  status/requirement chips, Approve / Request revision / Exclude / Reopen /
  Reinstate actions, exclusion reasons + required-document overrides of
  record visible, revision history, who approved what and when, the
  completion counts + outstanding-mandatory banner ("the bundle is NOT
  complete"), the QC panel with its honest staleness banner + re-run,
  and the "Saved bundles on this matter" resume switcher. Every action is
  a Convex mutation; the panel renders the server's state and reports
  refusals verbatim.
- `DocumentPacketCard` — persistence row: "SAVED TO MATTER — RESUMABLE" +
  "Open bundle workflow", or the "Save as procedural bundle" CTA with a
  matter picker (the chat NEVER guesses the owning matter).
- `AloaChat` — `createBundle` on save; the persisted bundle id rides
  INSIDE the message's toolAction (updateAloaMessage allow-list extended
  with "toolAction") so the saved linkage survives reloads; the
  BundleWorkflowPanel opens from the card; generation hooks
  (started/succeeded/failed) ride the existing packet draft paths
  (best-effort, never a drafting blocker).
- `DraftProEditor` + `useMatters.handleAddDocumentAndAnalyze` — the
  editor's draftKey rides the existing generic documents writer; the
  writer links the produced documents row into its bundle
  (`linkGeneratedDocument`) when the draft IS a bundle draft. Ordinary
  saves are untouched.

### 2.4 Tests

- `tests/unit/bundleWorkflow.test.ts` (new, 18 tests, vitest) — the
  transition table and policies against the REAL Lagos HC writ plan:
  generation ≠ approval; lawyer-only decisions; dependency gating;
  conditional exclusion needs a reason; REQUIRED exclusion blocked
  without a substantive override AND never satisfies completeness;
  revision voids approval; excluded documents reinstate through revision
  requests; reopen invalidates QC; completion calculations (all-approved
  completes; excluded-required stays outstanding); QC staleness; the
  production/filing order distinction.
- Existing suites re-run GREEN: the planner battery (18 tests, updated
  pins only where the register changed — see §3), the full agent-system
  suite (193 tests), draftpro unit tests. No assertion was weakened: the
  two pins that changed track the legal-verification corrections below,
  each ADDING an honesty assertion (`assert.match(rationale,
  /VERIFICATION FLAG/)`).

## 3. Nigerian procedural authority verification (§7 of the brief)

Method: the register's three provisions were checked against a verbatim
transcription of the High Court of Lagos State (Civil Procedure) Rules
2019, Order 5 (LawGlobal Hub, consulted 2026-12-24) plus independent
secondary summaries (Legal500 highlights; Lexology). The official PDF
(oblp.org copy, ISBN 978-978-971-444-5) was not retrievable from this
session — verdicts below say exactly what could and could not be
established. NOTHING was invented; uncertain attributions are FLAGGED in
the register itself, in the rule text counsel sees, and in the tests.

| Register entry (before) | Verdict | Action |
| --- | --- | --- |
| writAccompaniment `Order 5 Rule 1(2)-(3)` | **VERIFIED** — Rule 1(2) requires the writ to be accompanied by a list and copies of (a) statement of claim, (b) list of witnesses, (c) witnesses' written statements on oath, (d) copies of every document to be relied on, (e) Pre-Action Protocol Form 01; Rule 1(3): non-compliance NULLIFIES the action. The old summary undersold this ("statement of claim" only). | Summary rewritten to the verified full content; provision unchanged; source stamped `consultedOn: 2026-12-24`. |
| osAccompaniments `Order 5 Rule 5` | **CONFLICT — FLAGGED.** The consulted transcription titles Order 5 Rule 5 "Form of Originating Summons"; secondary sources conflict (Order 5 Rule 4 vs Order 5 Rule 5(4)) and the authoritative sub-rule text could not be retrieved. | Provision changed to `Order 5 Rule 4 (sub-rule unconfirmed — flagged for legal verification)`; the VERIFICATION FLAG rides the summary counsel actually sees; tests pin the flagged string. |
| frontloading `Order 3 Rule 2` | **NOT VERIFIED FOR THE 2019 EDITION — FLAGGED.** In the consulted 2019 transcription Order 3 is "Applications" and its Rule 2 is a substantial-justice clause; the old attribution matches the 2012-edition numbering. The frontloading CONTENT itself is verified as Order 5 Rule 1(2)'s accompaniment list for writ proceedings. | Provision re-based to `Order 5 Rule 1(2) (writ proceedings) — prior Order 3 Rule 2 attribution NOT verified for the 2019 edition`; VERIFICATION FLAG in the summary; tests updated. |

House discipline preserved: the register stays `instrument_identified`
(a bundle still certifies `partially_verified` at best), no statutory
wording is quoted as verified beyond what was actually consulted, and the
flagged entries say IN THE UI that counsel must confirm against the
official gazetted Rules before filing.

## 4. Acceptance (VEGA requirement, owner brief)

"A lawyer must be able to create a procedural bundle, leave it
incomplete, return later, resume it, approve individual documents, record
justified exclusions and obtain a reliable persistent completion status."

- Create: plan in DraftPro → "Save as procedural bundle to a matter" →
  `createBundle` (firm + matter ownership enforced server-side).
- Leave incomplete: the bundle row + per-document rows persist with
  whatever progress exists; nothing auto-completes.
- Return later: the saved linkage rides the message (survives reloads);
  the panel's matter switcher lists every saved bundle on the matter.
- Approve individually: `approveDocument` — dependency-gated, identity-
  and timestamp-stamped, audited.
- Justified exclusions: conditional/optional with a stated reason;
  REQUIRED only with a substantive override justification, recorded and
  VISIBLE, never satisfying completeness.
- Reliable persistent completion: the snapshot is recomputed and persisted
  on every decision, derived from the planner's own satisfaction rule;
  `completed` only when every required document is APPROVED and no
  required exclusion override is unresolved.

## 5. Honest limits (not claimed as done)

- Cross-firm isolation is enforced by requireFirmUser + firm-indexed
  lookups + row-level firm re-checks; it is covered by design review and
  the pure-layer tests, not by a live Convex integration test (this repo
  has no Convex DB test harness — same gap as the rest of the suite).
- QC facts flow from documents linked via `linkGeneratedDocument` (the
  DraftPro save path, now wired) or recorded by the generation hooks;
  unlinked documents contribute no facts and the QC reports honestly on
  what it could check.
- The _generated API types for the new module regenerate in CI
  (ops-codegen); UI references use the established `(api as any)` cast
  pattern until then.
