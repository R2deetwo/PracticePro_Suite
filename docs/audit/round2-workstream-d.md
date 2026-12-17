# Round 2 Workstream D Audit — Matter Status Engine, Applications, Fees, Parties, Rule Packs (D0)

- **Date:** 2026-12-10
- **Base commit:** `98488157` (Round 1 A+B+C live in production — `b2ce4457` healthy on version.json, v1.0.984 / APK build-1400 — plus Task 80 UI polish; workstream C closed with the static sole-writer guard)
- **Method:** deterministic source scans (`rg -n "v.any()" convex/schema.ts`, `rg -n "status|stage" convex/myFunctions.ts`, `rg -c "parties" src/components/forms/MatterForm.tsx`, `rg -n "kobo" convex/ src/utils/`, `rg -n "feeTemplate|FEE_TEMPLATE|feeSchedule|FILING_FEE" convex/ src/`) plus hand-verification of every hit against its calling context; every site below was opened and read before classification.
- **Scope:** the six domains Round 1 explicitly deferred — (1) the matter status machinery, (2) applications (motions/summons) capture, (3) fee templates/entries, (4) litigation parties + external counsel, (5) the legal rule-pack registries, (6) the `v.any()` schema debt — the surface D will build on.
- **Deferred per spec (explicitly NOT this workstream):** court orders (C, shipped), proceedings (B, shipped), private-matter visibility (A, shipped), estate-side charge types (Task 51 registry, untouched), any LLM-composed legal text (the determinism rule).

## The problem in one paragraph

Round 1 gave the firm machine-readable litigation facts: proceedings with the next adjourned date, court orders with computed compliance deadlines, review reminders with completion discipline. But the matter itself is still described by free strings: `matters.stage` is a validated free-text field (max 80 chars, no vocabulary — the workflow system supplies firm-defined stage lists per matter type), applications the firm files are PROSE spread across endorsement notes, diary-event titles, tasks and document names, fees the matter will incur exist only as two billing-model numbers (`hourlyRate` / `fixedFeeAmount`) with no per-item structure, and the parties on the record live in `matters.parties` typed as `v.optional(v.any())` even though the client already carries a strict `LitigationParty` interface nothing on the server enforces. A partner asking "what stage is this matter at, what is filed, what will it cost, who is on record" gets prose and guesswork — and every schema surface that could answer is an untyped `v.any()` the next migration could silently reshape.

## Status/stage machinery today (verified)

| # | Site | What exists | D1 relationship |
| --- | --- | --- | --- |
| S1 | `convex/matterLifecycle.ts` (V3, V-MATTER-1) | `MATTER_STATUSES = ["Active","Closed","Archived"]` + `MATTER_TRANSITIONS` graph + `normalizeMatterStatus`/`validateMatterStatusTransition` enforced on the generic updateItem path (myFunctions.ts:4354, 5683) | **untouched** — the lifecycle state machine is closed and pinned; D1 never writes status |
| S2 | `matters.stage` (schema nullableString) + `validateMatterStage` (matterLifecycle.ts:118 — ≤80 chars, no vocabulary) | free-text stage; the VOCABULARY is firm-owned (workflows supply `default.stages` / `subCategories[...].stages` per matter type — MatterForm.tsx:707-717) | **respected** — D1 does NOT invent a global stage vocabulary that would fight firm-defined workflows; stages stay firm-defined |
| S3 | `matterStageHistory` table + `appendStageHistory` (matterLifecycle.ts:196 — append-only, source-stamped) | the durable stage-change audit trail | **reused** — any D-phase write that moves a stage appends through this helper |
| S4 | `matters.nextAdjournedDate` (B sole writer) + `court_orders` deadlines (C) + `reviewReminder` (Task 80) + `onAppeal`/`parentMatterId` chain (Round 57) | machine-readable litigation facts ALREADY on the matter row | **the raw material** — today every surface re-derives "what is happening on this matter" with its own ad-hoc logic; no single deterministic engine exists |
| S5 | Dashboard widgets, MatterDetailView chips, MatterBriefing (ALOA drawer), portals matters projection | each surface computes its own "status/posture" snippet from the S4 facts | **the drift D1 removes** — one engine, one shape, reader coherence by construction |

**No derived-status engine exists.** Five surfaces read the same four fact fields and independently decide what to say about them.

## Applications capture sites today (all prose — verified)

| # | Site | What happens to an application today | D2 verdict |
| --- | --- | --- | --- |
| A1 | `src/components/aloa/court/OutcomeComposer.tsx` (Court Mode — Record) | "filed application" lands inside the endorsement/case-note prose; the sitting transaction (B1) stores it verbatim | **structure alongside** — same pattern as C1's orders: the structured application row rides the SAME `recordProceeding` transaction, the prose note is NOT replaced |
| A2 | `src/components/forms/EventForm.tsx` + `TaskForm` | a lawyer hand-types "Motion on Notice filed" as a diary event or task — unlinked, unvalidated | **left alone** (retrofitting free-text tasks is out of scope, same verdict as C-audit O6); structured applications become the sanctioned path |
| A3 | `src/utils/proceduralRules.ts` (22 advisory mentions) | the rules library ADVISES which applications to file per matter type (bail, ex parte, garnishee…) — advisory only, no record | **untouched** — advisory guidance is not a record of a filed application |
| A4 | Documents (motion papers, affidavits) | the filed instrument exists as a document row with a fuzzy title | **untouched** — linkage happens by `matterId`, never invented |
| A5 | No `applications` table, no field on matters/events/notes carries application structure | filed, return dates, rulings — all prose | **D2 adds the record** |

## Fees today (verified)

| # | Site | What exists | D3 relationship |
| --- | --- | --- | --- |
| F1 | `matters.hourlyRate` / `fixedFeeAmount` / `billingModel` / `billingPercentage` / `billingBase` | the matter-level billing config — two models, zero per-item structure | **untouched** — billing config is not a fee schedule |
| F2 | `convex/chargeTypes.ts` (Task 51) | the ESTATE-side registry pattern: SYSTEM types + firm custom rows + `assertValidChargeType` write-gate | **the pattern to mirror, on the litigation side** — D3 uses the same registry discipline, never modifies the estate module |
| F3 | `convex/trustAccount.ts` | the KOBO discipline: every balance summed in integer kobo, converted once at the edge (`fromKobo`), ledger-recomputed checks | **the money rule D3 inherits** — amounts stored as integer kobo, no floats, no server-invented figures |
| F4 | `convex/invoiceFence.ts` (V2 financial truth) | the invoice money fence — server-side numbering + authoritative tax/total computation | **untouched** — D3 never bypasses the fence; fee entries are records, not invoices |
| F5 | No fee template registry exists for litigation. Court filing fees, service fees, registration fees — nothing structured; a lawyer's recollection is the only source | | **D3 adds the registry + entries** |

**No fee template table exists. No per-item fee record exists on any litigation surface.**

## Parties + external counsel today (verified)

| # | Site | What exists | D4 relationship |
| --- | --- | --- | --- |
| P1 | `src/types.ts:432` `LitigationParty` | the strict client-side contract: `{ id, name, contactId?, role: 'Claimant'|'Defendant'|'Applicant'|'Respondent'|string, isRepresentative?, capacity?, isRepresented? }` | **the shape D4 adopts verbatim** — the server schema adopts the EXISTING interface, nothing new is invented |
| P2 | `matters.parties` (schema.ts:342) = `v.optional(v.array(v.any()))` | the storage — untyped; whatever the form sends is stored | **D4 narrows** (the widen→migrate→narrow discipline, D6 executes) |
| P3 | `src/components/forms/MatterForm.tsx:506-577` | the editor: claimants/defendants split by role, representative + capacity flags, legacy parties never vanish on edit | **untouched** — the form already writes the P1 shape; D4 makes the SERVER believe it |
| P4 | `users.externalCounselId` (schema.ts:208) + `externalCounselInvites` table (schema.ts:1060 — firm/matter-scoped, accessLevel, expiry, status) | external counsel = invited users on a matter; invite machinery exists | **extended, not rebuilt** — D4 links an external-counsel invite/user to a party as the party's counsel-of-record (read-only linkage, invite state machine untouched) |
| P5 | Round 54 `nominalComplainant` | criminal matters' reporter is explicitly NOT a party | **respected** — the party model never absorbs the nominal complainant |

## Rule packs today (verified)

| # | Site | What exists | D5 relationship |
| --- | --- | --- | --- |
| R1 | `src/legal/cprWindows.ts` | verified response windows (Lagos HC 42d defence, FCT HC 21d, FHC 30d, CoA 3m/14d) — each carries citation + source + `verifyBy: 'counsel'` | **the honesty model** — D5 versions the pack, never edits a window without a new version row |
| R2 | `src/legal/limitationEngine.ts` | statutory limitation periods — typed table + SAFE_STOP + VERIFY discipline | **versioned too** — same pack discipline |
| R3 | `src/utils/courtCalculator.ts` | the day-math engine (Interpretation Act + CPR counting, holiday rollover) — verified, reused by B/C | **untouched** — arithmetic is not a pack |
| R4 | `src/utils/proceduralRules.ts` | the per-matter-type advisory library (next-steps, application guidance) | **versioned** — advisory content changes over time; versions make changes auditable |
| R5 | No version field, no effective-date, no change log anywhere in the legal registries | | **D5 adds versioning** |

## The `v.any()` debt (the widen→migrate→narrow candidates — verified)

91 `v.any()` occurrences in `convex/schema.ts`. The house rule (Round 1 hard rule 4): **new schema forbids `v.any()`**. The existing debt splits into:

- **Matters-row candidates** (schema.ts:306-343): `attorneyNotes` (array of any), `jurisdictionalAnalysis`, `processTracking`, `reviewReminder` (Task 80 added `MatterReviewReminder.completedAt` to the TS interface — the schema still stores any), **`parties`** (array of any — the P1 typed contract EXISTS), `specialtyData`.
- **Firm-config candidates** (schema.ts:37-61): bankAccounts, aiSettings, integrations, taxSettings, settings, practiceProfile, automationSettings — display/config blobs, no cross-surface contracts.
- **Mechanism candidates**: automationRules.actions, intakeForms.fields — plugin-shaped by design.

**D6 narrows exactly one field end-to-end** — `matters.parties` (P1's typed contract makes it the only candidate with a consumer-side interface already pinned by tests) — and ships the widen→migrate→narrow discipline as a repeatable recipe. The rest of the debt is catalogued here, honestly, with no silent promise.

## Enforcement plan (what D1–D6 ship)

- **D1 — the matter status engine.** `src/legal/matterStatusEngine.ts` (pure, typed, unit-tested): ONE deterministic function `deriveMatterPosture(matter, { orders, reviews, nextAdjournedDate, onAppeal })` → the derived posture vocabulary (e.g. `hearing_upcoming`, `order_compliance_due`, `order_overdue`, `review_due`, `review_overdue`, `on_appeal`, `closed`, `archived`, `active_quiet`) with a STRICT precedence ladder (overdue compliance > overdue review > imminent hearing > due review > upcoming hearing > on appeal > quiet). No new writes, no LLM, no invented statuses — the engine only READS the S4 facts. Consumers migrate one surface at a time (dashboard widget → MatterDetailView chips → MatterBriefing → portals projection), each pinned byte-identical by the reader-coherence battery. Status/stage state machine (S1/S2) untouched.
- **D2 — applications sub-records.** `convex/schema.ts` gains `matter_applications` (firmId, matterId, proceedingId linkage, applicationType — firm-authored free text with a seeded common vocabulary, filedOn, returnDate nullable, status pending/decided/withdrawn, outcome nullable, description ≤20000, recordedBy, idempotencyKey; typed nullable validators only — no `v.any()`) + `application_events` (the append-only status chain, MANDATORY reason — the C1 discipline verbatim). `convex/applications.ts`: `recordApplication` (birth transaction, rides or mirrors the B1 guard family), `updateApplicationStatus` (typed transitions, mandatory reason, stale-state rejection, exactly ONE `ctx.db.patch`), `getApplicationsForMatter` (canSee + filterByMatter, non-silent overflow marker). The OutcomeComposer gains the opt-in application capture block (same pattern as the C4 sitting-order capture). Static guard `scripts/checkApplicationWriters.mjs` wired into `npm run lint` after checkCourtOrderWriters.
- **D3 — kobo fee templates/entries.** `convex/schema.ts` gains `fee_templates` (firmId, name, category, amountKobo — INTEGER, description, isActive, seeded EMPTY — the firm authors its own schedule; NO invented court fee amounts, the anti-fabrication rule) and `fee_entries` (firmId, matterId, templateId nullable, label, amountKobo INTEGER, incurredOn, paidOn nullable, notes; money is a record, never a ledger write — F4 untouched). `convex/fees.ts`: `saveFeeTemplate`/`listFeeTemplates`/`recordFeeEntry`/`getFeeEntriesForMatter` — full B1 guard family, kobo-integers validated server-side (reject non-integers, reject negatives), firm ownership, private-matter visibility. Surfaces: the matter card's fee summary + the composer/record surfaces. The estate chargeTypes module is never imported.
- **D4 — LitigationParty server contract + external counsel linkage.** The schema narrows toward the P1 shape (the narrow itself lands in D6 — D4 ships the validator + the writer): `convex/litigationParties.ts` `setMatterParties` (validates EVERY party against the P1 shape server-side, replaces the array atomically, firm ownership + private-matter visibility, appends firmActivity), plus the party↔external-counsel read linkage (an external-counsel invite/user resolved read-only onto the party's counsel field). MatterForm keeps its editor; the server stops trusting it.
- **D5 — versioned rule packs.** `src/legal/rulePackRegistry.ts`: every legal data registry (cprWindows, limitationEngine, proceduralRules) declares `{ packId, version, effectiveFrom, verifyBy, sources[] }` metadata and a frozen pack object; a single `getRulePack(packId, version?)` read path (latest or pinned); the battery pins that pack objects are frozen, versions are monotonic, and every entry still carries its citation. Consumers unchanged by default (they read `latest`); pinned reads available where a computation must be reproducible.
- **D6 — widen→migrate→narrow, executed.** The `matters.parties` migration as the reference implementation of the discipline: WIDEN (schema accepts both the legacy `v.any()` shape and the typed P1 shape), MIGRATE (server-side normalizer `normalizeLitigationParty` applied on read + a one-shot internal backfill mutation), NARROW (validator flipped to reject untyped parties; the `v.any()` replaced by `v.array(litigationPartyValidator)`). Every step gated: the battery runs the normalizer over the legacy fixtures, the guard proves no writer bypasses the typed path, and the migration is idempotent (running twice is a no-op). The recipe is documented for the remaining debt.

## Hard rules this workstream re-commits to

1. Deterministic before generative: posture/application/fee shapes are typed data, never LLM-composed; the status engine only reads stored facts.
2. No invented legal specifics: fee schedules are firm-authored (seeded EMPTY — no hardcoded court fee amounts); application types are firm vocabulary + advisory references only; rule packs keep citations + verifyBy.
3. Money untouched: kobo integers everywhere, no floats, the invoice fence and estate modules never imported or modified.
4. Server-enforced boundaries: the B1 guard family rides every new mutation; private matters refuse recording to invisible callers.
5. Ratchets only move down: no new dependencies, no `variant="bare"`, no new UI primitives debt; every phase lands with tests, tsc under baseline, lint gates green.
