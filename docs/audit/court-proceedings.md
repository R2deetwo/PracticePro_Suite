# Court-Proceedings Writer Audit — Round 1, Workstream B (B0)

- **Date:** 2026-12-09
- **Base commit:** `846ef32e` (workstream A shipped live, v1.0.979)
- **Method:** deterministic source scan (`grep -rn "nextAdjournedDate" convex/ src/ --include="*.ts" --include="*.tsx"`) plus hand-verification of every hit against the calling context; every WRITE site below was opened and read before being classified.
- **Scope:** every code path that writes `matters.nextAdjournedDate` — plus the proceedings-adjacent readers that consume it (out of scope for changes, verified untouched).
- **Deferred per spec (explicitly NOT this workstream):** court orders + state machines + deadline computation (Workstream C), matter status engine / fee templates / rule packs (Round 2, D), UI polish, and any proceedings UI surface (B ships the table + the transaction; display layers follow).

## The problem in one paragraph

`matters.nextAdjournedDate` — the next court date, the single most safety-critical scheduling field in a litigation practice — is written today from **eight client-side call sites** spread over **five surfaces**, each composing its own multi-step client sequence (note → event → field) through the **generic** `createItem`/`updateItem` mutations. No write path records what happened in court; no write path is transactional (the Court Mode flow explicitly models a *partial-failure retry state* — three writes that can half-land); the endorsement note, the diary row and the matter field can drift apart exactly the way Round 54's `courtDateSync` stopped the field and the *event* from drifting. B replaces the whole family with ONE server-side transaction — `recordProceeding` — that inserts the proceeding row, the endorsement note, the diary event, the field update/clear, and the audit row atomically, and becomes the field's sole writer.

## Writer enumeration (all sites, verified)

| # | Site | Surface | What it writes | Transport | B2 routing verdict |
| --- | --- | --- | --- | --- | --- |
| W1 | `src/components/aloa/court/useOutcomeSave.ts:93` (`handleUpdateMatter(plan.matterPatch)`; plan built by `courtModeUtils.ts:1170` `buildOutcomePlan`) | Court Mode — Record outcome | note (notePages) → event (events) → `nextAdjournedDate` patch — 3 sequential client writes with partial-failure retry | `addItem` + generic `updateItem` | **route** — full proceeding (endorsement text + next date + diary toggle); the 3-step sequence and its retry state collapse into ONE `recordProceeding` call |
| W2 | `src/components/quickcapture/TriageCard.tsx:2476-2480` | Vox capture triage — "Add adjourned date to Diary" | event (via `handleAddEvent`) → `nextAdjournedDate` patch — 2 sequential client writes | `handleAddEvent` + generic `updateItem` | **route** — full proceeding (the endorsement text is already composed on the card; court/judge/orders are in hand) |
| W3 | `src/components/aloa/court/useCourtInlineEdit.ts:88-105` (endorsement-edit sync via `syncMatterNextDate`) | Endorsement editor — "Next Adjourned Date:" line | note update (already saved) → field + linked event move | generic `updateItem`/`addItem` via `courtDateSync` | **route** — amendment proceeding (the edited endorsement text is in hand; `recordProceeding` supersedes the field/event sync leg) |
| W4 | `src/components/aloa/court/useCourtInlineEdit.ts:157-165` (synthesized next-date save via `syncMatterNextDate`) + `:207` (real-hearing move) | Court Mode diary — inline next-date edit | field set/clear + linked event create/move | generic `updateItem`/`addItem` via `courtDateSync` | **route** — administrative re-fix proceeding (no sitting recorded; kind=`refix`, mechanical note) |
| W5 | `src/components/forms/MatterForm.tsx:862` (create; `matterData.nextAdjournedDate = nextAdjournedDate`) | Matter form — create | the initial field value rides the `createItem('matters')` row itself | generic `createItem` | **route** — after `addItem` returns, the form issues ONE `recordProceeding` (kind=`refix`, source=`matter_form`); the created row itself never carries the date |
| W6 | `src/components/forms/MatterForm.tsx:965-976` (edit; `syncMatterNextDate` when the key changes) | Matter form — edit | field + linked event create/move | generic `updateItem`/`addItem` via `courtDateSync` | **route** — administrative re-fix proceeding (source=`matter_form`) |
| W7 | `src/components/forms/EventForm.tsx:353-362` (hearing-date move) | Calendar — edit court hearing | `nextAdjournedDate` follows the moved event when the field pointed at the old day | generic `updateItem` | **route** — administrative re-fix proceeding (source=`event_form`) |
| W8 | `src/utils/courtDateSync.ts:173,203,228,262` (`syncMatterNextDate` — clear/field_set/event_moved/event_created branches) | shared client plumbing (W3/W4/W6 call in here) | the field write + linked event maintenance | generic `updateItem`/`addItem` | **absorb** — the module's guard logic (duplicate-day check, move-in-place, ghost-cancel) moves INTO the server transaction; the client wrapper keeps only the pure plan computation |

**Server-side writers:** none dedicated. The transport for every row above is the generic `createItem` (`myFunctions.ts:4243`) / `updateItem` (`myFunctions.ts:5547`) mutations, which accept arbitrary fields — `nextAdjournedDate` included — from any authenticated firm caller. After B, the generic mutations are NOT restricted (generic table CRUD is out of B's scope); the B4 static guard pins the *source-level* invariant instead: no client site may construct a `nextAdjournedDate` write outside the sanctioned wrapper.

**Test fixtures** (`tests/**`, `scripts/**`) construct the field freely — exempt (not production writers).

## The proceedings-adjacent write context (what one transaction must own)

Today's recording flows leave THREE artifacts per sitting, written by THREE different client calls with no linkage:

1. **the endorsement note** — `notePages` row, `type: 'endorsement'|'user'`, jacket content (Date / Appearances / Endorsement / Next Adjourned Date) computed by `formatEndorsementJacket`/`formatCaseNoteJacket` (pure, deterministic — stays client-side, the server inserts the computed string verbatim);
2. **the diary row** — `events` row, matter-anchored title, Lagos-composed instant (`composeLagosEventDate`, `+01:00`), duplicate-guarded (`already_in_diary`), `courtModeEligible`, provenance `source`;
3. **the field** — `matters.nextAdjournedDate` (+ the Round 54 in-step event maintenance).

`recordProceeding` (B1) makes all three + the `proceedings` row + the `firmActivity` audit row ONE transaction with server-side guards: auth (`requireFirmUser`), firm ownership, private-matter visibility (`loadVisibility` — a hidden private matter refuses the recording), real-calendar date validation, sitting-in-the-past validation, one-sitting-per-day dedupe, and idempotency-key double-submit protection.

## Readers (verified untouched — the read contract does not change)

`convex/myFunctions.ts:830` (matter projection), `convex/proactive.ts:917-1043` (court reminder scans), `convex/legalCourtReminderLogic.ts` (milestone math), `convex/portals.ts:4982` (client portal deadlines), `src/components/aloa/courtModeUtils.ts:72-76` (pseudo-hearing synthesis), `src/components/MatterList.tsx:346`, `src/components/client/ClientDashboard.tsx:490`, `src/utils/legalMessageTemplates.ts:102`, `src/services/voice/draftUtils.ts:164`, `convex/whatsappTemplates.ts:169` (comment only). The new `getProceedingsForMatter` query (B1) joins this list as the proceedings table's visibility-filtered read.

## Enforcement plan (what B1–B4 ship)

- **B1** — `convex/schema.ts` `proceedings` table (dual id conventions, `by_firm` / `by_matter` / `by_firm_idempotency` indexes) + `convex/proceedings.ts`: `recordProceeding` mutation (the sole writer; the five-write transaction) + `getProceedingsForMatter` query (visibility-filtered via `filterByMatter`) + real-handler tests.
- **B2** — the eight writer sites above route through ONE client wrapper around the mutation; every direct `nextAdjournedDate` write in `src/` is deleted (W1–W8); the partial-failure retry machinery in `useOutcomeSave` stands down (one call either lands whole or fails whole, server-verbatim error surfaced).
- **B3** — edge behaviours: clearing the date (concluded / sine die), backdated sittings (sittingDate ≤ today, the Round 22 backdating discipline), same-day dedupe, idempotent double-submit, and reader coherence (the synthesis/reminder readers see the same field values as before).
- **B4** — static guard `scripts/checkProceedingsWriters.mjs` wired into `npm run lint`: every `nextAdjournedDate` write in `src/` must live in the sanctioned wrapper; every write in `convex/` must live in `proceedings.ts` (or the registered test/migration exemptions); master battery.
