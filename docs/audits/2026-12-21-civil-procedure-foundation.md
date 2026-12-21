# CIVIL PROCEDURE INTELLIGENCE — foundation round (2026-12-21)
## Audit, implemented foundation, coverage matrix and roadmap (VEGA / KOMPLETE + DraftPro)

**Mandate:** build a genuine Civil Procedure Intelligence capability — research the
landscape, turn it into a procedural knowledge system, drive workflows and deadlines
from events, connect it to DraftPro and matter management, and keep counsel in
control. This round establishes the FOUNDATION the rest of the programme builds on,
and implements the first engines for real (not a report-only round).

---

## 1. What already existed (audit inventory)

| Capability | Where | State |
|---|---|---|
| Supreme Court filing windows (Order 4 Rule 15, quoted VERBATIM) + foreclosure | `legal/courtRules.ts` | ✅ verified, tested |
| Court-order deadline engine + CPR windows | `legal/courtOrderDeadlines.ts`, `legal/cprWindows.ts` | ✅ |
| State jurisdictions, court hierarchies, caption formats (36 states) | `utils/jurisdictionConfig.ts` | ✅ |
| Document-type knowledge (court process, affidavit, written address, …) | `draftpro/documentProfiles.ts` | ✅ |
| Party rows with REAL dotted leaders + party groups (braces) — Word export maps to right-tab + dot-leader | `tiptap/extensions/PartyRow.tsx`, `LegalPartiesGroup.tsx` | ✅ |
| Cause-title assembly from templates + ALOA drafting | `legal/drafting/*`, `config/documentTemplateLibrary.ts` | ✅ |
| Matter management, calendar, tasks, documents, ALOA/ARIA | VEGA workspace | ✅ |
| **Structured party/procedural-status model** | — | ⛔ (built this round) |
| **Event/transition engine for party composition** | — | ⛔ (built this round) |
| **Caption composer that understands procedural context** | — | ⛔ (built this round) |
| Jurisdiction-verified rule citations for party procedures | — | ⛔ (disciplined lookup built this round) |

## 2. What shipped in this round (implemented, tested)

1. **`legal/procedural/parties.ts`** — the party model (identity · capacity ·
   role · status · presentation) and the transition engine. The legal rules are
   enforced in code and pinned by tests:
   - filing ≠ granted (a pending application never alters the composition);
   - a grant with modifications applies the ORDERED role, not the asked-for one;
   - a refused/withdrawn application leaves the structure untouched;
   - substitution REPLACES (the replaced party leaves; never an addition);
   - third-party proceedings keep their own identity (never "joinder");
   - a deceased party is never silently replaced — continuation/substitution is
     flagged for counsel; the deceased, the estate and the representative stay
     distinct;
   - a name/description CORRECTION never changes identity;
   - history is append-only (previous → resulting status, reference, date).
2. **`legal/procedural/caption.ts`** — the caption composer: substantive titles,
   joinder motion captions (existing parties in position + the proposed party
   under its own heading), third-party notices, substitution applications,
   estate captions. Output = REAL DraftPro nodes (`partyRow` dotted-leader rows,
   `legalPartiesGroup` braces, genuine `<sup>/<sub>` marks) — no typed dot
   strings, no character braces, no images, no hardcoded party counts.
3. **`legal/procedural/jurisdiction.ts`** — court profiles (Lagos HC, FHC, NICN,
   FCT HC, Court of Appeal, Supreme Court) + `proceduralBasis()` with an honest
   verification discipline: procedural LOGIC is universal; rule CITATIONS are
   per-court and `verified: false` unless the provision is quoted verbatim in
   this repository (currently only SC Order 4 Rule 15). Jurisdictional
   separation is enforced by the lookup, not by hope.
4. **DraftPro `PartyCaptionPanel`** — build parties, record events, review the
   consequential-actions checklist (cause title, pleadings, service, appearance,
   records), preview and INSERT the caption at the cursor. Insertion is explicit;
   a proposed amended title is inserted "FOR COUNSEL'S REVIEW — NOT FILED";
   nothing filed or approved is ever overwritten.

**Tests:** `tests/unit/draftpro/proceduralEngine.test.ts` — 30 tests covering the
brief's fixture list (representative proceedings, estates, pending/granted/
refused/modified joinder, third-party, substitution after death, continuation,
correction, disability capacities, long multiline descriptions, mixed sup/sub)
plus jurisdictional separation and the no-invented-citation rule. Full gates:
tsc 0 · eslint 0 · ratchets held · vitest 383 files / 7,289 passed · build OK.

## 3. Procedural knowledge architecture (the discipline)

- **One home for procedure logic** (`legal/procedural/*`), referenced by engines —
  never embedded in templates, skills or UI components.
- **Verification states**: `verified` (text quoted in the repo, with source) ·
  `instrument-identified` (instrument named, provision not verified) ·
  `unverified`. The engine renders the uncertainty instead of a confident order
  number; `VERIFIED_PROVISIONS` is the explicit allow-list.
- **Versioning**: rule changes touch ONE module; workflows, deadline
  calculations and templates read from it.

## 4. Coverage matrix (courts × party procedures)

| Procedure | Lagos HC | FHC | NICN | FCT HC | CA | SC |
|---|---|---|---|---|---|---|
| Joinder / addition / striking out | logic ✅ · citation unverified | same | same | same | n/a* | n/a* |
| Substitution | logic ✅ · citation unverified | same | same | same | — | — |
| Third-party proceedings | logic ✅ · citation unverified | same | same | same | — | — |
| Continuation after death | logic ✅ · citation unverified | same | same | same | — | — |
| Representation under disability | logic ✅ · capacity model ✅ | same | same | same | — | — |
| Filing windows | — | — | — | — | unverified | **verified** (O.4 R.15) |

\* Appellate party events (substitution on appeal, etc.) are not modelled yet.

## 5. Workflow and dependency model (implemented shape)

`event → transition (pure) → {new record, actions[], warnings[]}` — actions are a
REVIEWABLE checklist; warnings carry what the engine refuses to decide. This is
the same shape the wider lifecycle engine (service → response clocks; defence →
reply/counterclaim; close of pleadings → case management; order → consequential
work) will follow.

## 6. Prioritised roadmap (next rounds)

1. **Deadline engine wiring** — party events emit deadlines from VERIFIED
   provisions only; unverified procedures render "confirm with counsel" instead
   of a date.
2. **Matter integration** — persist `PartyRecord` + history on the matter; the
   litigation workspace shows status, pending applications and the action list.
3. **Service tracking** — record service events per party; clocks start from
   verified service, never from document creation.
4. **Pleading/case-management lifecycle** — close-of-pleadings, CMC obligations.
5. **Rule verification programme** — obtain the Lagos HC CPR 2019, FHC, NICN
   instruments and quote provisions verbatim into the knowledge layer (the
   `courtRules.ts` precedent), turning `unverified` rows green one by one.
6. **DraftPro document templates** — motion/affidavit/written-address skeletons
   driven by the caption engine (the composer already emits real nodes).

## 7. Limitations and unresolved legal questions (explicit)

- **No order numbers are cited** for Lagos/FHC/NICN/FCT party procedures — they
  are not verified in this repository and must be confirmed against the
  instruments before appearing in a filed process.
- Rule EDITIONS for FHC and FCT HC are marked "to be confirmed" rather than
  guessed.
- Appellate party events and consolidation effects are modelled only as a
  flagged event, not as a full transition set.
- The engine does not compute limitation periods, filing fees or service-out
  regimes.
- Counsel confirmation remains required for every consequential action — the
  engine assists, it does not decide.
