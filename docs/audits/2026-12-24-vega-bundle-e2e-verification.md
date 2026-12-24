# VEGA — Procedural Bundle End-to-End Verification & Production Readiness (2026-12-24)

Owner brief: take the existing VEGA procedural bundle implementation through a
rigorous end-to-end verification and defect-closure exercise. The planner,
DraftPro, QC layer and matter model were NOT rebuilt. This report records what
was actually executed, what was found, what was corrected, and what remains
limited.

## 1. Commits, version and build

- **Starting commit:** `39bac31d385bc7f0afb2bf6df242a70fb32eb3be` (main tip at
  delivery; the round was first executed against `2c9f2294`, then re-applied
  verbatim and re-verified after the working clone was lost and `main` had
  advanced through version bumps, an Atrium test strengthening and a CI
  change — none of which touch the bundle surface).
- **Final code commit:** `b97632d74a103563c79ee935485c84d14851f240` (the round's code commit `c8b83bda` rebased onto `9eef7792` after `main` advanced mid-delivery; content is identical).
- **Delivery HEAD:** this report commit — `git log -1 --format=%H` on `main` at delivery.
- **App version:** `1.0.1200` (`public/version.json`, APK version code 11200,
  build-1670; `package.json` remains `1.0.0`).
- **Production build:** `npm run build` green (Vite build 7.99 s; cache-bust +
  healthy marker ran). The build's generated `public/sitemap.xml` and
  `public/version.json` were restored and are not part of the code commit.

## 2. Starting state and prior coverage

The implementation under test is the persistence + workflow layer delivered in
`f2df0c98`: `convex/proceduralBundles.ts` (bundle/document rows, lawyer
mutations, refresh/QC, DraftPro linkage), `src/legal/bundleWorkflow.ts` (the
pure lifecycle and transition table), `src/agent-system/bundleReview.ts`
(the 12-check bundle QC) and the DraftPro surfaces
(`BundleWorkflowPanel`, `DocumentPacketCard`, `AloaChat`,
`useMatters.handleAddDocumentAndAnalyze`).

Existing coverage at the start: 18 pure workflow tests
(`tests/unit/bundleWorkflow.test.ts`), 18 planner tests
(`tests/agent-system/proceduralBundle.test.ts`), 193 agent-system tests, and
the bundle QC/production suites. The prior audit
(`docs/audits/2026-12-24-vega-bundle-persistence.md`) recorded two honest
gaps: cross-firm isolation was design-reviewed but not executed, and QC facts
flowed only from documents linked through the DraftPro save path.

## 3. What was executed

A new handler-level integration suite,
`tests/integration/proceduralBundles.workflow.test.ts` (23 tests), executes
the REAL Convex mutation/query handlers from `convex/proceduralBundles.ts`
against an in-memory database double. It uses the real planner, the real
transition table and the real bundle QC; only the bearer-session resolver is
mocked (the session itself is outside this feature). This is not a
re-implementation: every assertion runs through the same handlers the client
calls. The pure suite gained 5 regressions (23 total).

### A. Matter integration and tenancy

- A bundle is created from a matter **within the caller's firm**; the bundle
  row and every document row carry `firmId` + `matterId`; the plan, court,
  ruleset and completion snapshot persist.
- A firm-B user can create a bundle on its **own** matter but is refused on a
  firm-A matter; the error reveals nothing about the foreign row.
- Every read/write (`getBundle`, `approveDocument`, `listBundlesForMatter`,
  `listBundlesForFirm`) is firm-scoped and refuses a foreign bundle id with
  the same "Bundle not found" message as a missing id.
- Private matters keep their visibility rule after creation: an unassigned
  user in the same firm cannot read the bundle, record generation, link a
  saved draft, or see the bundle in the firm listing; the assigned user can.
- Archived matters and unresolvable courts are refused at creation.

### B. Persistence and recovery

- Documents, decisions, revision history, completion counts and the derived
  bundle status survive a fresh read of the rows ("navigate away and
  return").
- An interrupted generation (`started` → `failed`) returns the document to
  `pending_generation` with `generationStatus: failed`; the bundle remains
  active and the document stays in the production queue.
- Refused operations (for example approving a document that was only
  generated) leave the bundle in its honest prior state — no partial
  completion.

### C. Document generation and linking

- Generation runs through the system hooks; the DraftPro save path links the
  real `documents` row. The link is stored as the Convex `_id`, not the client
  UUID, so the bundle can actually read the content back.
- Generation never approves: a produced document lands at `generated` with
  `approvedBy: null`.
- Regeneration of an undecided document bumps the version and marks the
  stored QC stale; the prior `documents` row is not deleted, and the
  revision history records the regeneration.
- An approved or excluded document's linked content is **immutable**: a new
  save returns `linked: false` with "reopen or reinstate first" and leaves
  the recorded `documentId` unchanged.
- A document id from another firm is refused and never linked; the QC's
  fact extraction uses the same fail-closed resolver, so it never reads
  cross-tenant content.

### D. Review and approval

- Approve records `approvedBy`, `approvedById`, `approvedAt` and writes
  `procedural_bundle.document_approved`.
- Duplicate approval is refused ("Already approved"); exactly one approval
  audit row exists.
- Return-for-revision (`requestRevision`) voids the approval (the
  bookkeeping is cleared), records the note in the revision history, marks
  QC stale and keeps the document in `nextGeneratable` so it can be
  regenerated and approved again.
- Reopen returns an approved document to `awaiting_review` and clears the
  approval bookkeeping.
- Exclusion requires a stated reason; a REQUIRED document is refused without
  a substantive override justification, and even with one it is recorded as
  `requiredExcluded` and counted as outstanding — the bundle stays
  incomplete.
- A rejected/excluded document is reinstated through a revision request
  (history action `reinstated`); there is no separate terminal "rejected"
  status by design — rejection is modelled as return-for-revision or
  exclusion, both of which are recorded and reversible.

### E. Quality control and completion

- **First run:** a fresh bundle has no stored QC result; `refreshBundle` now
  runs the review when `bundle.qc` is absent. Before the fix the refresh was
  a silent no-op on every new bundle.
- **Staleness:** a change to an underlying document (regeneration) or a
  decision (approval, revision, exclusion, reopen) marks the stored result
  stale; the panel presents it as "pending re-run", never as current.
- **Re-run:** the next refresh re-runs the review against the current linked
  content and approvals, increments `qcVersion`, stamps every document's
  `qcVersionAtReview`, and clears the stale flag.
- **Completion:** the bundle becomes `completed` only when every required
  document is approved and no required exclusion override remains; an
  excluded required document keeps `outstandingMandatory > 0` and
  `readyForLawyerReview` false.

### F. Revision history and audit trail

- `audit_logs` entries exist for create, generation, approval, revision,
  exclusion and refresh, each tied to `firmId`, `actorId`,
  `resource: procedural_bundle`, `resourceId: <bundle>`, the matter in
  metadata, and a timestamp.
- Revision history is append-only through the lawyer mutations; no ordinary
  user operation rewrites or deletes it. The generic document editor can
  create new document rows, but the bundle link is only moved by the gated
  save path, which now refuses decided documents.

## 4. Defects discovered and corrected

| # | Defect | Evidence before | Fix |
| --- | --- | --- | --- |
| D1 | A fresh bundle never ran its first QC. | `refreshBundle` only re-ran when `qcIsStale` was true; a new bundle has `qcVersion 0`, `qcStale false` and no stored result, so `qcIsStale` was false and the refresh was a no-op. | Run the review when `!bundle.qc` as well; integration test "runs the FIRST bundle review on refresh". |
| D2 | Regeneration/approval did not stale the stored QC. | `generation_succeeded` returned `invalidatesQc: false`; `recordDocumentGeneration` ignored the flag entirely; `approve` also returned false. | `generation_succeeded` and `approve` now invalidate; the generation hook applies the bundle `qcStale` patch. Tests cover both. |
| D3 | An approved document's content could be silently replaced. | `linkGeneratedDocument` patched `documentId` on approved/excluded rows ("decision preserved"). | Decided rows return `linked: false`; the recorded content link is immutable until reopen/reinstate. |
| D4 | Cross-firm document link / QC read. | The link mutation stored any `documentId`; `refreshBundle` called `db.get` without a firm check. | `resolveLinkedDocument` resolves either id convention and returns null for a foreign or unresolvable document; both the link and QC paths use it. |
| D5 | System hooks bypassed private-matter visibility. | `recordDocumentGeneration` and `linkGeneratedDocument` checked the bundle's firm but not the matter's visibility. | Both now re-check the owning matter and `scope.canSee` like every other bundle operation. |
| D6 | A revision request stranded the document. | `nextGeneratable` filtered out `needs_revision`. | `needs_revision` stays in the production queue; the revision test asserts it. |
| D7 | The required-exclusion override justification was not persisted. | The mutation stored the short free-text reason in `overrideJustification`, losing the substantive justification. | Persist `input.overrideJustification` verbatim (fallback to the reason only when absent). |
| D8 | Approval bookkeeping survived revision/exclusion. | A revised/excluded approved row kept `approvedBy`/`approvedAt`. | The transition table returns `clearsApproval`; the mutation clears the fields. |
| D9 | The DraftPro save path linked a client UUID the server could not read. | `useMatters` passed `doc.id` (the client UUID); `db.get` failed, so QC facts were always empty. | Pass `doc._id`; the server resolves either convention fail-closed. |
| D10 | Editor regeneration did not clear `needs_revision` or version a re-save. | The link path only handled `pending_generation`/`generating`. | `needs_revision` becomes `generated` with a version bump; an undecided re-save bumps the version and stales QC. |

## 5. Legal references

Method: the register's provisions were checked against a verbatim
transcription of the High Court of Lagos State (Civil Procedure) Rules 2019,
Order 5 (LawGlobal Hub, consulted 2026-12-24) and an independent secondary
summary (Legal500). The official gazetted PDF (oblp.org, ISBN
978-978-971-444-5) could not be retrieved from this session. Nothing was
invented; the register keeps its `partially_verified` ceiling.

| Register entry | Verdict | Action |
| --- | --- | --- |
| `writAccompaniment` — Order 5 Rule 1(2)-(3) | **Verified against the consulted transcription and corroborated by the secondary summary:** the writ travels with a list and copies of the statement of claim, list of witnesses, witnesses' written statements on oath, documents to be relied on, and Pre-Action Protocol Form 01; non-compliance nullifies the action. The official gazetted copy was not consulted. | Provision unchanged; the summary now says the official copy was not retrievable and counsel should confirm against it. |
| `osAccompaniments` — previously "Order 5 Rule 4 (sub-rule unconfirmed)" | **Corrected to explicit UNVERIFIED.** The consulted Rule 4 text is the scope rule (construction of a deed, will, enactment or other written instrument) and contains no accompaniment sub-rule; Rule 5 is titled "Form of Originating Summons". One secondary summary attributes the accompaniments to Rule 4, another citation suggests Rule 5(4); the conflict is unresolved and the official text was not retrievable. | The provision string and the summary now carry an explicit `UNVERIFIED` status and the conflict; no rule number is presented as confirmed. |
| `frontloading` — Order 5 Rule 1(2) (writ proceedings) | The frontloading content is verified as Order 5 Rule 1(2)'s accompaniment list for writ proceedings. The prior "Order 3 Rule 2" attribution matches 2012-edition numbering and could NOT be verified for the 2019 edition. | Kept flagged; the prior attribution is explicitly marked NOT verified for 2019. |

Legal rules remain in `src/legal/proceduralBundle.ts` (`BUNDLE_RULES`), which
`src/legal/bundleWorkflow.ts` does not import: changing a workflow transition
cannot silently alter a legal requirement. The planner's certification stays
`partially_verified` at best.

## 6. Security and permission findings

- Firm isolation is enforced on every handler by `requireFirmUser` plus a
  row-level `firmId` re-check; cross-firm reads/writes are refused without
  revealing whether the row exists. Tested for get, approve, list and create.
- Matter association is resolved server-side within the firm; a foreign
  matter id cannot be used to create a bundle.
- Private-matter visibility is enforced on reads, lawyer decisions and the
  system generation/link hooks (the latter was a gap, now fixed).
- Document decisions are lawyer-only in the transition table; the system
  actor cannot approve, exclude, revise or reopen.
- Audit records carry firm, actor, resource, bundle and matter; the approval
  audit is written exactly once for a successful approval.
- Duplicate decisions are refused; failed/refused operations leave no partial
  completion state.
- The link path refuses cross-firm document ids and never reads their content.

## 7. Tests and gates (exact results)

| Gate | Result |
| --- | --- |
| `npx vitest run` | **8413 passed, 2 skipped** (444 files passed, 2 skipped). Includes the 23 new handler-level integration tests and 5 new pure regressions. |
| `npm run test:agent-system` | **193 passed, 0 failed**. |
| `cd convex && npx tsc --noEmit` | **0 errors**. |
| `NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit` (root) | **0 errors** (the 6 GB heap is required; without it the check OOMs and can look green). |
| `npm run lint` | **0 errors, 80 warnings** (the existing baseline); ui-primitives ratchet held at **2081**; matterVisibility, proceedings/court-order/application/fee/parties writer guards and the Convex-fallback guard all green. |
| `npm run build` | **Green** (7.99 s). |

No existing test was weakened, removed or skipped to obtain these results. The
only changed pins are the legal-reference assertions, which now pin the
explicit `UNVERIFIED` status instead of the withdrawn "Order 5 Rule 4
(sub-rule unconfirmed)" attribution.

## 8. Outstanding limitations

- **No live Convex deployment or browser E2E.** The end-to-end evidence is at
  the handler level against an in-memory database double. It exercises the
  real handlers, planner, transition table and QC, but it does not prove the
  deployed Convex indexes, the React query/mutation wiring, or a real
  browser session. The UI surfaces were inspected, not clicked in a browser.
- **True concurrency is not simulated.** Convex serialises mutations; the
  suite proves that sequential decisions re-read fresh rows and do not lose
  one another, but it does not run two overlapping transactions.
- **Official legal text was not retrieved.** The originating-summons
  accompaniment reference remains explicitly `UNVERIFIED`; the writ reference
  is verified against a secondary verbatim transcription, not the gazetted
  copy. Counsel must confirm both before filing.
- **The client save hooks are best-effort by design.** `useMatters` and
  `AloaChat` swallow link/generation errors so a bundle bookkeeping failure
  never blocks drafting; the server refuses invalid links, and the panel's
  refresh re-resolves links. A refused link is therefore not surfaced as a
  blocking error in the editor.
- **No separate terminal "rejected" status.** Rejection is modelled as
  return-for-revision or exclusion, both recorded and reversible. This is a
  workflow-vocabulary choice, not a missing persistence path.
- **`_generated` API types** for the module regenerate in CI (`ops-codegen`);
  the UI uses the established `(api as any)` cast until then.

## 9. Files changed

- `convex/proceduralBundles.ts` — fail-closed document resolution, private
  matter checks on the system hooks, QC first-run/staleness wiring, decided
  document immutability, override-justification persistence, approval
  clearing.
- `src/legal/bundleWorkflow.ts` — QC invalidation on generation/approval,
  `clearsApproval`, `needs_revision` in the production queue.
- `src/legal/proceduralBundle.ts` — explicit `UNVERIFIED` originating-summons
  reference; official-copy caveat on the writ reference.
- `src/hooks/useMatters.ts` — link the Convex `_id`, not the client UUID.
- `tests/integration/proceduralBundles.workflow.test.ts` — new, 23 tests.
- `tests/unit/bundleWorkflow.test.ts` — 5 new regressions (23 total).
- `tests/agent-system/proceduralBundle.test.ts` — legal-reference pins.
- `docs/audits/2026-12-24-vega-bundle-e2e-verification.md` — this report.

## 10. Production-readiness classification

**VERIFIED WITH LIMITATIONS.**

The complete lawyer workflow was executed at the handler level — matter
association, firm isolation, private-matter visibility, persistence and
recovery, generation and linking, individual approvals/revisions/exclusions,
QC first run/staleness/re-run, completion and audit — and the defects found
were corrected with regression coverage. The limitations are environmental
and legal-source limitations, not unresolved product defects: no live
Convex/browser run, no true concurrency simulation, and the
originating-summons accompaniment rule remains explicitly unverified. The
feature is not classified fully VERIFIED because those limitations mean the
deployed path and the official legal text have not been exercised in this
session.
