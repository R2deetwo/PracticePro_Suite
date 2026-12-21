# CIVIL PROCEDURE — round 2 (2026-12-21)
## Rule verification programme: editions confirmed, citations carried with provenance, first lifecycle engines shipped

**Owner flags this round solved** (from the round-1 foundation report §7):
1. "No order numbers are cited for Lagos/FHC/NICN/FCT party procedures."
2. "Rule EDITIONS for FHC and FCT HC are marked 'to be confirmed'."
3. "The wider lifecycle engine (service clocks, close-of-pleadings, CMC, enforcement, appeals) is the roadmap."

All three are now solved **to the extent the open web actually substantiates**, with the
verification discipline intact: a citation is carried at `verified` (text quoted verbatim
in this repo, source consulted) or `instrument-identified` (instrument + number identified
from a named professional source, with the consultation date) — and never higher than the
evidence. What the round could NOT verify is still honestly flagged, but now with
PRECISE gaps instead of blanket ones.

---

## 1. Editions — both "to be confirmed" flags are RESOLVED

| Court | Instrument (now carried in `COURT_PROFILES`) | Evidence |
|---|---|---|
| Lagos HC | High Court of Lagos State (Civil Procedure) Rules **2019** | (confirmed in round 1) |
| **Federal High Court** | Federal High Court (Civil Procedure) Rules **2019** (in force; superseded the 2009 Rules) | FHC's own rules listing + the consulted 2019 full text (LearnedSilk); academic sources confirm commencement 10 May 2019 |
| NICN | NICN (Civil Procedure) Rules **2017** | official court PDF exists (nicnadr.gov.ng); full-text contents consulted (LearnedSilk) |
| **FCT High Court** | High Court of the FCT, Abuja (Civil Procedure) Rules **2025** — commenced **3 March 2025**, replacing the 2018 Rules | Legal 500 analysis + TEMPLARS client alert (Feb 2025) |

## 2. Party-procedure citations — the add-a-party rule is now identified per court

The one party procedure the sources pinned precisely is the **application to add a
party** (motion accompaniments). Per-court citations now live in
`src/legal/procedural/courtProvisions.ts` and surface through `proceduralBasis()` and the
`PartyCaptionPanel` verification table, each WITH its source + consultation date:

| Court | Provision | Level |
|---|---|---|
| Lagos HC 2019 | **Order 15 Rule 17(1)-(2)** (2012 predecessor Order 13 Rule 17(2) quoted verbatim in the same source) | instrument-identified |
| FHC 2019 | **Order 9 Rule 15(1)-(2)** | instrument-identified |
| NICN 2017 | **Order 13 Rule 15(1)-(2)** (corroborated: Order 13 is the parties block in the consulted 2017 contents) | instrument-identified |
| FCT HC 2025 | **Order 13 Rule 19(1)-(2)** (same numbering cited under the 2018 and 2025 Rules) | instrument-identified |

## 3. VERIFIED provisions — FHC Order 3 quoted verbatim, first computable service clock

The FHC 2019 full text was consulted this round; three provisions are quoted VERBATIM
into `courtProvisions.ts` and added to the `VERIFIED_PROVISIONS` allow-list (now 4 entries
with SC Order 4 Rule 15):

- **Order 3 Rule 15** — a writ is valid for service for TWELVE MONTHS from issue;
  extensions not exceeding six months at any one time.
- **Order 3 Rule 17** — at most TWO renewals, for good cause; no originating process
  in force longer than TWO YEARS total.
- **Order 3 Rule 31** — personal service is the default mode.

From these, `computeFederalHcWritValidity()` (in the new `legal/procedural/lifecycle.ts`)
computes a writ's validity end, renewals remaining and the absolute two-year cap —
labelled `basis: 'verified-provision'` with the rule text carried on the result's face.

## 4. The lifecycle engine (scoped, honest) — `src/legal/procedural/lifecycle.ts`

Shipped in this round (pure, deterministic, unit-tested):

- **Service events per party** — clocks start from RECORDED service (date + reference
  required, warnings otherwise), never from document creation.
- **Response clocks** — computed ONLY from (a) a verified provision (none exists for
  response windows yet) or (b) a period counsel explicitly supplies (labelled
  `counsel-supplied`). Otherwise: `dueOn: null`, basis `counsel-confirm-required`.
- **Close of pleadings** — structural computation (last of claim → defence →
  reply/counterclaim), labelled `structural`, refuses until both claim and defence exist.
- **Case-management position** — `counsel-confirm-required` for every court: no CMC
  provision is verified in this repository for any court yet.
- **Inconsistency detection** — timeline × party structure cross-check (service on a
  struck-out/removed party, service on a proposed party scoped to the pending
  application, service referencing a party not on the record). It REPORTS; it never
  applies a legal consequence.

**Roadmap unchanged and explicit:** enforcement and appeals remain future rounds;
appellate party events are still flagged-not-modelled. The remaining UNVERIFIED_TOPICS
list is carried in code (`courtProvisions.ts`) so the next verification round knows
exactly which rows to turn green.

## 5. Verification discipline — what changed in the UI

`PartyCaptionPanel` renders a per-procedure verification table: VERIFIED (green) /
IDENTIFIED (amber, with provision + source + consultation date) / UNVERIFIED (grey,
"no provision verified"). Counsel always sees the provenance of any number before it
reaches a filed process.

## 6. Tests

`tests/unit/draftpro/proceduralLifecycle.test.ts` (17 tests) + the updated jurisdiction
block in `proceduralEngine.test.ts`: edition strings, per-court citations with sources,
jurisdictional separation (a Lagos citation never appears for the FHC), unverified
procedures surface NO number, FHC writ computation (twelve months / two renewals /
two-year cap), counsel-supplied vs refused deadlines, close-of-pleadings, CMC
counsel-confirm, inconsistency detection.

Full gates this round: tsc (app + convex) 0 · eslint 0 (ratchets held, ui-primitives
2121/2121) · vitest 386 files / 7,322 passed / 0 failed · production build OK.
